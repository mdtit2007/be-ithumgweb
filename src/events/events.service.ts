import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Event, EventAction, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import { EventStatus } from './enums/event-status.enum';

export type EventWithStatus = Event & { status: EventStatus };

export interface DeleteEventsResult {
  deletedCount: number;
  ids: string[];
}

const ONE_HOUR_MS = 60 * 60 * 1000;

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ───────────────────────────── READ ─────────────────────────────

  /**
   * Thứ tự: sự kiện đang/sắp diễn ra trước (gần nhất lên đầu),
   * sau đó đến sự kiện đã kết thúc (mới kết thúc gần đây nhất lên đầu).
   */
  async findAll(): Promise<EventWithStatus[]> {
    const now = new Date();

    const [active, ended] = await Promise.all([
      this.prisma.event.findMany({
        where: { endTime: { gt: now } },
        orderBy: { startTime: 'asc' },
      }),
      this.prisma.event.findMany({
        where: { endTime: { lte: now } },
        orderBy: { startTime: 'desc' },
      }),
    ]);

    return [...active, ...ended].map((e) => this.withStatus(e, now));
  }

  async findOne(id: string): Promise<EventWithStatus> {
    const event = await this.prisma.event.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại');
    return this.withStatus(event);
  }

  // ───────────────────────────── CREATE ─────────────────────────────

  async create(dto: CreateEventDto, actorId: string): Promise<EventWithStatus> {
    try {
      const now = new Date();
      const startTime = new Date(dto.startTime);
      const endTime = new Date(dto.endTime);

      await this.assertTitleAvailable(dto.title);
      this.assertStartFarEnough(startTime, now);
      this.assertEndAfterStart(startTime, endTime);

      const event = await this.prisma.$transaction(async (tx) => {
        const created = await tx.event.create({
          data: {
            title: dto.title,
            description: dto.description,
            startTime,
            endTime,
            location: dto.location ?? null,
            createdById: actorId,
          },
        });

        await tx.eventLog.create({
          data: {
            eventId: created.id,
            actorId,
            action: EventAction.CREATE,
            newData: this.snapshot(created),
          },
        });

        return created;
      });

      return this.withStatus(event);
    } catch (error) {
      this.rethrow(error, 'Không thể đăng tải, nhập lại sau');
    }
  }

  // ───────────────────────────── UPDATE ─────────────────────────────

  async update(
    id: string,
    dto: UpdateEventDto,
    actorId: string,
  ): Promise<EventWithStatus> {
    try {
      const now = new Date();

      const event = await this.prisma.event.findUnique({ where: { id } });
      if (!event) throw new NotFoundException('Sự kiện không tồn tại');

      if (now >= event.startTime) {
        throw new BadRequestException(
          'Sự kiện đã diễn ra hoặc kết thúc, không thể chỉnh sửa',
        );
      }

      // --- So sánh payload với dữ liệu cũ, chỉ giữ lại field thực sự thay đổi ---
      const data: Prisma.EventUpdateInput = {};
      let newStart: Date | undefined;
      let newEnd: Date | undefined;

      if (dto.title !== undefined && dto.title !== event.title) {
        data.title = dto.title;
      }
      if (dto.description !== undefined && dto.description !== event.description) {
        data.description = dto.description;
      }
      if (dto.location !== undefined && (dto.location ?? null) !== event.location) {
        data.location = dto.location ?? null;
      }
      if (dto.startTime !== undefined) {
        const parsed = new Date(dto.startTime);
        if (parsed.getTime() !== event.startTime.getTime()) {
          newStart = parsed;
          data.startTime = parsed;
        }
      }
      if (dto.endTime !== undefined) {
        const parsed = new Date(dto.endTime);
        if (parsed.getTime() !== event.endTime.getTime()) {
          newEnd = parsed;
          data.endTime = parsed;
        }
      }

      if (Object.keys(data).length === 0) {
        throw new BadRequestException('Thông tin không có thay đổi');
      }

      // --- Business rules về thời gian ---
      if (newStart) this.assertStartFarEnough(newStart, now);
      if (newStart || newEnd) {
        this.assertEndAfterStart(
          newStart ?? event.startTime,
          newEnd ?? event.endTime,
        );
      }

      if (data.title !== undefined) {
        await this.assertTitleAvailable(String(data.title), id);
      }

      // --- Update + ghi log trong cùng 1 transaction ---
      const updated = await this.prisma.$transaction(async (tx) => {
        const result = await tx.event.update({ where: { id }, data });

        await tx.eventLog.create({
          data: {
            eventId: id,
            actorId,
            action: EventAction.UPDATE,
            oldData: this.snapshot(event),
            newData: this.snapshot(result),
          },
        });

        return result;
      });

      return this.withStatus(updated);
    } catch (error) {
      this.rethrow(error, 'Không thể cập nhật, vui lòng thử lại sau');
    }
  }

  // ───────────────────────────── DELETE ─────────────────────────────

  remove(id: string, actorId: string): Promise<DeleteEventsResult> {
    return this.removeMany([id], actorId);
  }

  /**
   * All-or-nothing: nếu bất kỳ id nào không tồn tại / đã diễn ra, hoặc DB lỗi,
   * toàn bộ transaction được rollback và không bản ghi nào bị xoá.
   */
  async removeMany(ids: string[], actorId: string): Promise<DeleteEventsResult> {
    const uniqueIds = [...new Set(ids)];

    try {
      await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        const events = await tx.event.findMany({
          where: { id: { in: uniqueIds } },
        });

        if (events.length !== uniqueIds.length) {
          const found = new Set(events.map((e) => e.id));
          const missing = uniqueIds.filter((x) => !found.has(x));
          throw new NotFoundException(
            `Sự kiện không tồn tại: ${missing.join(', ')}`,
          );
        }

        const started = events.filter((e) => now >= e.startTime);
        if (started.length > 0) {
          const titles = started.map((e) => `"${e.title}"`).join(', ');
          throw new BadRequestException(
            `Không thể xóa sự kiện đã diễn ra hoặc kết thúc: ${titles}`,
          );
        }

        await tx.eventLog.createMany({
          data: events.map((e) => ({
            eventId: e.id,
            actorId,
            action: EventAction.DELETE,
            oldData: this.snapshot(e),
          })),
        });

        await tx.event.deleteMany({ where: { id: { in: uniqueIds } } });
      });

      return { deletedCount: uniqueIds.length, ids: uniqueIds };
    } catch (error) {
      this.rethrow(error, 'Thao tác thất bại, vui lòng thử lại');
    }
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private computeStatus(event: Pick<Event, 'startTime' | 'endTime'>, now: Date): EventStatus {
    if (now < event.startTime) return EventStatus.UPCOMING;
    if (now < event.endTime) return EventStatus.ONGOING;
    return EventStatus.ENDED;
  }

  private withStatus(event: Event, now: Date = new Date()): EventWithStatus {
    return { ...event, status: this.computeStatus(event, now) };
  }

  private async assertTitleAvailable(title: string, excludeId?: string): Promise<void> {
    const existing = await this.prisma.event.findUnique({
      where: { title },
      select: { id: true },
    });
    if (existing && existing.id !== excludeId) {
      throw new ConflictException('Tiêu đề sự kiện đã tồn tại');
    }
  }

  private assertStartFarEnough(startTime: Date, now: Date): void {
    if (startTime.getTime() < now.getTime() + ONE_HOUR_MS) {
      throw new BadRequestException(
        'Thời gian bắt đầu phải sau thời điểm hiện tại ít nhất 1 giờ',
      );
    }
  }

  private assertEndAfterStart(startTime: Date, endTime: Date): void {
    if (endTime.getTime() <= startTime.getTime()) {
      throw new BadRequestException('Thời gian kết thúc phải sau thời gian bắt đầu');
    }
  }

  /** Ảnh chụp dữ liệu event (Date -> ISO string) để lưu vào EventLog (Json). */
  private snapshot(event: Event): Prisma.InputJsonObject {
    return {
      id: event.id,
      title: event.title,
      description: event.description,
      startTime: event.startTime.toISOString(),
      endTime: event.endTime.toISOString(),
      location: event.location,
      createdById: event.createdById,
    };
  }

  /**
   * Giữ nguyên HttpException đã throw; race condition của Prisma được map về
   * lỗi nghiệp vụ; mọi lỗi còn lại -> 500 với message thân thiện.
   */
  private rethrow(error: unknown, fallbackMessage: string): never {
    if (error instanceof HttpException) throw error;

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException('Tiêu đề sự kiện đã tồn tại');
      }
      if (error.code === 'P2025') {
        throw new NotFoundException('Sự kiện không tồn tại');
      }
    }

    this.logger.error(
      fallbackMessage,
      error instanceof Error ? error.stack : String(error),
    );
    throw new InternalServerErrorException(fallbackMessage);
  }
}
