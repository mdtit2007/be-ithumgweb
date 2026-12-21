import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminCheckIn,
  Event,
  EventAttendance,
  FinalStatus,
  Role,
  RsvpStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CheckInDto } from './dto/check-in.dto';
import { RsvpDto } from './dto/rsvp.dto';
import { AttendanceFilter } from './enums/attendance-filter.enum';
import { calculateFinalStatus } from './utils/calculate-final-status';

export interface AttendanceItem {
  userId: string;
  fullName: string;
  email: string;
  rsvpStatus: RsvpStatus;
  rsvpReason: string | null;
  expectedLateMinutes: number | null;
  adminCheckIn: AdminCheckIn;
  finalStatus: FinalStatus;
}

export interface AttendanceList {
  filter: AttendanceFilter;
  total: number;
  items: AttendanceItem[];
}

@Injectable()
export class AttendancesService {
  constructor(private readonly prisma: PrismaService) {}

  // ───────────────────────────── RSVP (MEMBER) ─────────────────────────────

  async rsvp(eventId: string, userId: string, dto: RsvpDto): Promise<EventAttendance> {
    const event = await this.getEventOrThrow(eventId);

    if (new Date() >= event.startTime) {
      throw new BadRequestException(
        'Sự kiện đã diễn ra, không thể xác nhận hoặc thay đổi trạng thái tham gia',
      );
    }

    // Chuẩn hoá: chỉ giữ dữ liệu phù hợp với trạng thái đã chọn.
    const rsvpStatus = dto.rsvpStatus;
    const rsvpReason = rsvpStatus === RsvpStatus.YES ? null : (dto.rsvpReason ?? null);
    const expectedLateMinutes =
      rsvpStatus === RsvpStatus.LATE ? (dto.expectedLateMinutes ?? null) : null;

    return this.prisma.$transaction(async (tx) => {
      const where = { eventId_userId: { eventId, userId } };
      const existing = await tx.eventAttendance.findUnique({ where });

      // Nếu Admin đã điểm danh trước đó thì finalStatus phải được tính lại theo RSVP mới.
      const finalStatus =
        existing && existing.adminCheckIn !== AdminCheckIn.UNCHECKED
          ? calculateFinalStatus(rsvpStatus, existing.adminCheckIn)
          : undefined;

      return tx.eventAttendance.upsert({
        where,
        create: { eventId, userId, rsvpStatus, rsvpReason, expectedLateMinutes },
        update: {
          rsvpStatus,
          rsvpReason,
          expectedLateMinutes,
          ...(finalStatus && { finalStatus }),
        },
      });
    });
  }

  // ───────────────────────────── LIST (ADMIN) ─────────────────────────────

  async list(eventId: string, filter: AttendanceFilter): Promise<AttendanceList> {
    await this.getEventOrThrow(eventId);

    const items =
      filter === AttendanceFilter.ALL
        ? await this.listAllMembers(eventId)
        : await this.listConfirmed(eventId);

    return { filter, total: items.length, items };
  }

  private async listConfirmed(eventId: string): Promise<AttendanceItem[]> {
    const rows = await this.prisma.eventAttendance.findMany({
      where: {
        eventId,
        rsvpStatus: { in: [RsvpStatus.YES, RsvpStatus.LATE] },
      },
      include: { user: { select: { fullName: true, email: true } } },
      orderBy: { user: { fullName: 'asc' } },
    });

    return rows.map(({ user, ...a }) => ({
      userId: a.userId,
      fullName: user.fullName,
      email: user.email,
      rsvpStatus: a.rsvpStatus,
      rsvpReason: a.rsvpReason,
      expectedLateMinutes: a.expectedLateMinutes,
      adminCheckIn: a.adminCheckIn,
      finalStatus: a.finalStatus,
    }));
  }

  /** Toàn bộ MEMBER, left-join attendance của sự kiện; ai chưa RSVP -> PENDING. */
  private async listAllMembers(eventId: string): Promise<AttendanceItem[]> {
    const members = await this.prisma.user.findMany({
      where: { role: Role.MEMBER },
      select: {
        id: true,
        fullName: true,
        email: true,
        attendances: { where: { eventId } },
      },
      orderBy: { fullName: 'asc' },
    });

    return members.map((m) => {
      const a = m.attendances[0];
      return {
        userId: m.id,
        fullName: m.fullName,
        email: m.email,
        rsvpStatus: a?.rsvpStatus ?? RsvpStatus.PENDING,
        rsvpReason: a?.rsvpReason ?? null,
        expectedLateMinutes: a?.expectedLateMinutes ?? null,
        adminCheckIn: a?.adminCheckIn ?? AdminCheckIn.UNCHECKED,
        finalStatus: a?.finalStatus ?? FinalStatus.PENDING,
      };
    });
  }

  // ───────────────────────────── CHECK-IN (ADMIN) ─────────────────────────────

  async checkIn(eventId: string, dto: CheckInDto): Promise<EventAttendance[]> {
    const event = await this.getEventOrThrow(eventId);

    if (new Date() > event.endTime) {
      throw new BadRequestException('Sự kiện đã kết thúc, không thể điểm danh');
    }

    const userIds = dto.items.map((i) => i.userId);

    // All-or-nothing: mọi bước đọc/ghi nằm trong 1 transaction.
    return this.prisma.$transaction(async (tx) => {
      const members = await tx.user.findMany({
        where: { id: { in: userIds }, role: Role.MEMBER },
        select: { id: true },
      });
      if (members.length !== userIds.length) {
        const valid = new Set(members.map((m) => m.id));
        const invalid = userIds.filter((id) => !valid.has(id));
        throw new BadRequestException(
          `Không tìm thấy thành viên (MEMBER) với id: ${invalid.join(', ')}`,
        );
      }

      const existing = await tx.eventAttendance.findMany({
        where: { eventId, userId: { in: userIds } },
        select: { userId: true, rsvpStatus: true },
      });
      const rsvpByUser = new Map(existing.map((a) => [a.userId, a.rsvpStatus]));

      const results: EventAttendance[] = [];
      for (const { userId, adminCheckIn } of dto.items) {
        const finalStatus = calculateFinalStatus(
          rsvpByUser.get(userId) ?? RsvpStatus.PENDING,
          adminCheckIn,
        );

        results.push(
          await tx.eventAttendance.upsert({
            where: { eventId_userId: { eventId, userId } },
            create: { eventId, userId, adminCheckIn, finalStatus },
            update: { adminCheckIn, finalStatus },
          }),
        );
      }
      return results;
    });
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private async getEventOrThrow(eventId: string): Promise<Event> {
    const event = await this.prisma.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException('Sự kiện không tồn tại');
    return event;
  }
}
