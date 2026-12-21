import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEventDto } from './dto/create-event.dto';
import { EventsService } from './events.service';

const NOW = new Date('2027-01-10T10:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const at = (offsetMs: number): Date => new Date(NOW.getTime() + offsetMs);
const iso = (offsetMs: number): string => at(offsetMs).toISOString();

let seq = 0;
const makeEvent = (overrides: Record<string, unknown> = {}) => ({
  id: `event-${++seq}`,
  title: `Event ${seq}`,
  description: 'Mô tả sự kiện đủ dài',
  startTime: at(5 * HOUR),
  endTime: at(7 * HOUR),
  location: null,
  createdById: 'admin-1',
  createdAt: at(-HOUR),
  updatedAt: at(-HOUR),
  ...overrides,
});

describe('EventsService', () => {
  let service: EventsService;

  const prisma = {
    event: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
    },
    eventLog: { create: jest.fn(), createMany: jest.fn() },
    $transaction: jest.fn(),
  };

  beforeAll(() => {
    jest.useFakeTimers({ now: NOW });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );

    const moduleRef = await Test.createTestingModule({
      providers: [EventsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(EventsService);
  });

  // ───────────────────────────── create ─────────────────────────────
  describe('create', () => {
    const validDto = (overrides: Partial<CreateEventDto> = {}): CreateEventDto => ({
      title: 'Họp CLB',
      description: 'Tổng kết hoạt động quý 4',
      startTime: iso(2 * HOUR),
      endTime: iso(3 * HOUR),
      ...overrides,
    });

    beforeEach(() => {
      prisma.event.findUnique.mockResolvedValue(null); // title chưa tồn tại
      prisma.event.create.mockImplementation(({ data }: { data: object }) =>
        Promise.resolve(makeEvent(data as Record<string, unknown>)),
      );
      prisma.eventLog.create.mockResolvedValue({});
    });

    it('rejects startTime earlier than now + 1h', async () => {
      const dto = validDto({ startTime: iso(HOUR - 1000), endTime: iso(3 * HOUR) });
      await expect(service.create(dto, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.event.create).not.toHaveBeenCalled();
    });

    it('rejects a startTime in the past', async () => {
      const dto = validDto({ startTime: iso(-HOUR), endTime: iso(HOUR) });
      await expect(service.create(dto, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts startTime exactly now + 1h (boundary, >=)', async () => {
      const dto = validDto({ startTime: iso(HOUR), endTime: iso(2 * HOUR) });
      const res = await service.create(dto, 'admin-1');
      expect(res.status).toBe('UPCOMING');
      expect(prisma.eventLog.create.mock.calls[0][0].data).toMatchObject({
        action: 'CREATE',
        actorId: 'admin-1',
      });
    });

    it.each([
      ['equals startTime', () => iso(2 * HOUR)],
      ['is before startTime', () => iso(2 * HOUR - 1000)],
    ])('rejects endTime that %s', async (_label, endTime) => {
      const dto = validDto({ startTime: iso(2 * HOUR), endTime: endTime() });
      await expect(service.create(dto, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws ConflictException for a duplicate title', async () => {
      prisma.event.findUnique.mockResolvedValue({ id: 'existing' });
      await expect(service.create(validDto(), 'admin-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.event.create).not.toHaveBeenCalled();
    });

    it('maps a DB failure to InternalServerErrorException with the friendly message', async () => {
      prisma.event.create.mockRejectedValue(new Error('connection lost'));

      const promise = service.create(validDto(), 'admin-1');
      await expect(promise).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(promise).rejects.toMatchObject({
        message: 'Không thể đăng tải, nhập lại sau',
      });
    });

    it('keeps HttpExceptions thrown from validation untouched (not turned into 500)', async () => {
      const dto = validDto({ startTime: iso(10 * 60 * 1000) });
      const err = await service.create(dto, 'admin-1').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err).not.toBeInstanceOf(InternalServerErrorException);
    });
  });

  // ───────────────────────────── update ─────────────────────────────
  describe('update', () => {
    it('throws 404 when the event does not exist', async () => {
      prisma.event.findUnique.mockResolvedValue(null);
      await expect(service.update('x', { title: 'A new title' }, 'admin-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('rejects editing an event that has already started', async () => {
      prisma.event.findUnique.mockResolvedValue(
        makeEvent({ startTime: at(-HOUR), endTime: at(HOUR) }),
      );
      await expect(service.update('e', { title: 'Another' }, 'admin-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects an update where nothing changed: "Thông tin không có thay đổi"', async () => {
      const event = makeEvent({ location: 'Phòng A' });
      prisma.event.findUnique.mockResolvedValue(event);

      const promise = service.update(
        event.id,
        {
          title: event.title,
          description: event.description,
          location: 'Phòng A',
          // cùng thời điểm nhưng khác định dạng chuỗi -> vẫn là "không đổi"
          startTime: event.startTime.toISOString().replace('Z', '+00:00'),
          endTime: event.endTime.toISOString(),
        },
        'admin-1',
      );

      await expect(promise).rejects.toBeInstanceOf(BadRequestException);
      await expect(promise).rejects.toMatchObject({ message: 'Thông tin không có thay đổi' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('treats an empty payload as "no changes"', async () => {
      prisma.event.findUnique.mockResolvedValue(makeEvent());
      await expect(service.update('e', {}, 'admin-1')).rejects.toMatchObject({
        message: 'Thông tin không có thay đổi',
      });
    });

    it('rejects a new startTime earlier than now + 1h', async () => {
      prisma.event.findUnique.mockResolvedValue(makeEvent());
      await expect(
        service.update('e', { startTime: iso(30 * 60 * 1000), endTime: iso(3 * HOUR) }, 'admin-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a new startTime that is not before endTime', async () => {
      prisma.event.findUnique.mockResolvedValue(makeEvent()); // end = +7h
      await expect(
        service.update('e', { startTime: iso(8 * HOUR) }, 'admin-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects renaming to a title that belongs to another event', async () => {
      const event = makeEvent();
      prisma.event.findUnique
        .mockResolvedValueOnce(event) // lookup theo id
        .mockResolvedValueOnce({ id: 'someone-else' }); // lookup theo title
      await expect(service.update(event.id, { title: 'Taken' }, 'admin-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('updates and writes an EventLog (UPDATE) with oldData/newData in one transaction', async () => {
      const event = makeEvent({ title: 'Old title' });
      const updated = { ...event, title: 'New title', location: 'Hall B' };
      prisma.event.findUnique
        .mockResolvedValueOnce(event)
        .mockResolvedValueOnce(null); // title mới chưa ai dùng
      prisma.event.update.mockResolvedValue(updated);
      prisma.eventLog.create.mockResolvedValue({});

      const res = await service.update(
        event.id,
        { title: 'New title', location: 'Hall B' },
        'admin-1',
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      // chỉ field thay đổi được ghi
      expect(prisma.event.update).toHaveBeenCalledWith({
        where: { id: event.id },
        data: { title: 'New title', location: 'Hall B' },
      });
      const log = prisma.eventLog.create.mock.calls[0][0].data;
      expect(log).toMatchObject({ eventId: event.id, actorId: 'admin-1', action: 'UPDATE' });
      expect(log.oldData.title).toBe('Old title');
      expect(log.newData.title).toBe('New title');
      expect(res.title).toBe('New title');
    });

    it('maps a DB failure to InternalServerErrorException with the friendly message', async () => {
      prisma.event.findUnique.mockResolvedValueOnce(makeEvent()).mockResolvedValueOnce(null);
      prisma.event.update.mockRejectedValue(new Error('connection lost'));

      const promise = service.update('e', { title: 'Brand new title' }, 'admin-1');
      await expect(promise).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(promise).rejects.toMatchObject({
        message: 'Không thể cập nhật, vui lòng thử lại sau',
      });
    });
  });

  // ───────────────────────────── delete ─────────────────────────────
  describe('removeMany', () => {
    const upcoming1 = makeEvent({ id: 'u1', title: 'Upcoming 1' });
    const upcoming2 = makeEvent({ id: 'u2', title: 'Upcoming 2' });
    const ongoing = makeEvent({
      id: 'o1',
      title: 'Ongoing one',
      startTime: at(-HOUR),
      endTime: at(HOUR),
    });

    it('deletes nothing when the selection contains an ongoing event', async () => {
      prisma.event.findMany.mockResolvedValue([upcoming1, upcoming2, ongoing]);

      const promise = service.removeMany(['u1', 'u2', 'o1'], 'admin-1');

      await expect(promise).rejects.toBeInstanceOf(BadRequestException);
      await expect(promise).rejects.toMatchObject({
        message: expect.stringContaining('Ongoing one'),
      });
      expect(prisma.eventLog.createMany).not.toHaveBeenCalled();
      expect(prisma.event.deleteMany).not.toHaveBeenCalled();
    });

    it('deletes nothing when the selection contains an ended event', async () => {
      const ended = makeEvent({ id: 'x1', startTime: at(-5 * HOUR), endTime: at(-3 * HOUR) });
      prisma.event.findMany.mockResolvedValue([upcoming1, ended]);
      await expect(service.removeMany(['u1', 'x1'], 'admin-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.event.deleteMany).not.toHaveBeenCalled();
    });

    it('throws 404 and deletes nothing when some ids do not exist', async () => {
      prisma.event.findMany.mockResolvedValue([upcoming1]);
      await expect(service.removeMany(['u1', 'ghost'], 'admin-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.event.deleteMany).not.toHaveBeenCalled();
    });

    it('deletes all selected upcoming events and logs DELETE for each', async () => {
      prisma.event.findMany.mockResolvedValue([upcoming1, upcoming2]);
      prisma.eventLog.createMany.mockResolvedValue({ count: 2 });
      prisma.event.deleteMany.mockResolvedValue({ count: 2 });

      const res = await service.removeMany(['u1', 'u2', 'u1'], 'admin-1'); // trùng id -> dedupe

      expect(res).toEqual({ deletedCount: 2, ids: ['u1', 'u2'] });
      expect(prisma.event.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['u1', 'u2'] } } });
      const logs = prisma.eventLog.createMany.mock.calls[0][0].data;
      expect(logs).toHaveLength(2);
      expect(logs.every((l: { action: string }) => l.action === 'DELETE')).toBe(true);
    });

    it('returns "Thao tác thất bại, vui lòng thử lại" (500) when the DB fails mid-transaction', async () => {
      prisma.event.findMany.mockResolvedValue([upcoming1, upcoming2]);
      prisma.eventLog.createMany.mockResolvedValue({ count: 2 });
      prisma.event.deleteMany.mockRejectedValue(new Error("Can't reach database server"));

      const promise = service.removeMany(['u1', 'u2'], 'admin-1');

      await expect(promise).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(promise).rejects.toMatchObject({
        message: 'Thao tác thất bại, vui lòng thử lại',
      });
    });

    it('returns the same 500 message when the transaction itself cannot start', async () => {
      prisma.$transaction.mockRejectedValue(new Error('P1001'));
      await expect(service.removeMany(['u1'], 'admin-1')).rejects.toMatchObject({
        message: 'Thao tác thất bại, vui lòng thử lại',
      });
    });
  });

  describe('remove (single)', () => {
    it('delegates to the bulk flow and 404s for a missing event', async () => {
      prisma.event.findMany.mockResolvedValue([]);
      await expect(service.remove('ghost', 'admin-1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // ───────────────────────────── read ─────────────────────────────
  describe('status & ordering', () => {
    it('computes UPCOMING / ONGOING / ENDED (boundaries: start inclusive, end exclusive)', async () => {
      const events = [
        makeEvent({ title: 'upcoming', startTime: at(HOUR), endTime: at(2 * HOUR) }),
        makeEvent({ title: 'starts-now', startTime: NOW, endTime: at(HOUR) }),
        makeEvent({ title: 'ends-now', startTime: at(-HOUR), endTime: NOW }),
      ];
      const byTitle = async (title: string) => {
        prisma.event.findUnique.mockResolvedValue(events.find((e) => e.title === title));
        return (await service.findOne('any')).status;
      };

      expect(await byTitle('upcoming')).toBe('UPCOMING');
      expect(await byTitle('starts-now')).toBe('ONGOING');
      expect(await byTitle('ends-now')).toBe('ENDED');
    });

    it('lists active events first, then ended ones', async () => {
      const active = [makeEvent({ title: 'a' })];
      const ended = [makeEvent({ title: 'z', startTime: at(-5 * HOUR), endTime: at(-3 * HOUR) })];
      prisma.event.findMany.mockResolvedValueOnce(active).mockResolvedValueOnce(ended);

      const res = await service.findAll();
      expect(res.map((e) => `${e.title}:${e.status}`)).toEqual(['a:UPCOMING', 'z:ENDED']);
    });

    it('findOne throws 404 for an unknown id', async () => {
      prisma.event.findUnique.mockResolvedValue(null);
      await expect(service.findOne('x')).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
