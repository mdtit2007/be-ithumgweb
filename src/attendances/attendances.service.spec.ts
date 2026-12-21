import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminCheckIn, FinalStatus, RsvpStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AttendancesService } from './attendances.service';
import { CheckInDto } from './dto/check-in.dto';
import { AttendanceFilter } from './enums/attendance-filter.enum';
import { calculateFinalStatus } from './utils/calculate-final-status';

const NOW = new Date('2027-01-10T10:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const at = (offsetMs: number): Date => new Date(NOW.getTime() + offsetMs);

describe('calculateFinalStatus (truth table)', () => {
  const { PENDING, YES, NO, LATE } = RsvpStatus;
  const { PRESENT, ABSENT, UNCHECKED } = AdminCheckIn;

  // [rsvpStatus, adminCheckIn, expected]
  const cases: Array<[RsvpStatus, AdminCheckIn, FinalStatus]> = [
    // Admin điểm danh PRESENT -> luôn PRESENT (kể cả khi Member không xác nhận)
    [PENDING, PRESENT, FinalStatus.PRESENT],
    [YES, PRESENT, FinalStatus.PRESENT],
    [NO, PRESENT, FinalStatus.PRESENT],
    [LATE, PRESENT, FinalStatus.PRESENT],
    // Admin điểm danh ABSENT -> chỉ NO mới là vắng có phép
    [PENDING, ABSENT, FinalStatus.UNEXCUSED_ABSENT],
    [YES, ABSENT, FinalStatus.UNEXCUSED_ABSENT],
    [NO, ABSENT, FinalStatus.EXCUSED_ABSENT],
    [LATE, ABSENT, FinalStatus.UNEXCUSED_ABSENT],
    // Chưa điểm danh -> PENDING
    [PENDING, UNCHECKED, FinalStatus.PENDING],
    [YES, UNCHECKED, FinalStatus.PENDING],
    [NO, UNCHECKED, FinalStatus.PENDING],
    [LATE, UNCHECKED, FinalStatus.PENDING],
  ];

  it.each(cases)('rsvp=%s + adminCheckIn=%s -> %s', (rsvp, checkIn, expected) => {
    expect(calculateFinalStatus(rsvp, checkIn)).toBe(expected);
  });

  it('covers every (RsvpStatus x AdminCheckIn) combination', () => {
    expect(cases).toHaveLength(
      Object.keys(RsvpStatus).length * Object.keys(AdminCheckIn).length,
    );
  });
});

describe('AttendancesService', () => {
  let service: AttendancesService;

  const prisma = {
    event: { findUnique: jest.fn() },
    user: { findMany: jest.fn() },
    eventAttendance: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      upsert: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const upcomingEvent = { id: 'e1', startTime: at(2 * HOUR), endTime: at(4 * HOUR) };
  const ongoingEvent = { id: 'e2', startTime: at(-1 * HOUR), endTime: at(1 * HOUR) };
  const endedEvent = { id: 'e3', startTime: at(-5 * HOUR), endTime: at(-3 * HOUR) };

  beforeAll(() => {
    jest.useFakeTimers({ now: NOW });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );

    const moduleRef = await Test.createTestingModule({
      providers: [AttendancesService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(AttendancesService);
  });

  describe('rsvp', () => {
    it('throws 404 when the event does not exist', async () => {
      prisma.event.findUnique.mockResolvedValue(null);
      await expect(service.rsvp('x', 'u1', { rsvpStatus: 'YES' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it.each([
      ['ongoing', ongoingEvent],
      ['ended', endedEvent],
    ])('rejects RSVP when the event is %s', async (_label, event) => {
      prisma.event.findUnique.mockResolvedValue(event);
      await expect(service.rsvp(event.id, 'u1', { rsvpStatus: 'YES' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.eventAttendance.upsert).not.toHaveBeenCalled();
    });

    it('rejects RSVP exactly at startTime (now < startTime is required)', async () => {
      prisma.event.findUnique.mockResolvedValue({ ...upcomingEvent, startTime: NOW });
      await expect(service.rsvp('e1', 'u1', { rsvpStatus: 'YES' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('upserts by (eventId, userId) and clears reason/minutes for YES', async () => {
      prisma.event.findUnique.mockResolvedValue(upcomingEvent);
      prisma.eventAttendance.findUnique.mockResolvedValue(null);
      prisma.eventAttendance.upsert.mockResolvedValue({ id: 'a1' });

      await service.rsvp('e1', 'u1', {
        rsvpStatus: 'YES',
        rsvpReason: 'should be ignored',
        expectedLateMinutes: 10,
      });

      expect(prisma.eventAttendance.upsert).toHaveBeenCalledWith({
        where: { eventId_userId: { eventId: 'e1', userId: 'u1' } },
        create: {
          eventId: 'e1',
          userId: 'u1',
          rsvpStatus: 'YES',
          rsvpReason: null,
          expectedLateMinutes: null,
        },
        update: { rsvpStatus: 'YES', rsvpReason: null, expectedLateMinutes: null },
      });
    });

    it('stores reason and minutes for LATE', async () => {
      prisma.event.findUnique.mockResolvedValue(upcomingEvent);
      prisma.eventAttendance.findUnique.mockResolvedValue(null);
      prisma.eventAttendance.upsert.mockResolvedValue({ id: 'a1' });

      await service.rsvp('e1', 'u1', {
        rsvpStatus: 'LATE',
        expectedLateMinutes: 20,
        rsvpReason: 'kẹt xe trên đường',
      });

      const arg = prisma.eventAttendance.upsert.mock.calls[0][0];
      expect(arg.create).toMatchObject({
        rsvpStatus: 'LATE',
        expectedLateMinutes: 20,
        rsvpReason: 'kẹt xe trên đường',
      });
    });

    it('recomputes finalStatus if Admin already checked the member in', async () => {
      prisma.event.findUnique.mockResolvedValue(upcomingEvent);
      prisma.eventAttendance.findUnique.mockResolvedValue({
        adminCheckIn: AdminCheckIn.ABSENT,
      });
      prisma.eventAttendance.upsert.mockResolvedValue({ id: 'a1' });

      await service.rsvp('e1', 'u1', { rsvpStatus: 'YES' });

      expect(prisma.eventAttendance.upsert.mock.calls[0][0].update.finalStatus).toBe(
        FinalStatus.UNEXCUSED_ABSENT,
      );
    });
  });

  describe('list', () => {
    it('"all" returns every MEMBER and defaults to PENDING when no RSVP exists', async () => {
      prisma.event.findUnique.mockResolvedValue(upcomingEvent);
      prisma.user.findMany.mockResolvedValue([
        { id: 'u1', fullName: 'An', email: 'an@x.com', attendances: [] },
        {
          id: 'u2',
          fullName: 'Binh',
          email: 'binh@x.com',
          attendances: [
            {
              rsvpStatus: RsvpStatus.NO,
              rsvpReason: 'bận việc gia đình',
              expectedLateMinutes: null,
              adminCheckIn: AdminCheckIn.UNCHECKED,
              finalStatus: FinalStatus.PENDING,
            },
          ],
        },
      ]);

      const res = await service.list('e1', AttendanceFilter.ALL);

      expect(res.total).toBe(2);
      expect(res.items[0]).toMatchObject({ userId: 'u1', rsvpStatus: 'PENDING', adminCheckIn: 'UNCHECKED' });
      expect(res.items[1]).toMatchObject({ userId: 'u2', rsvpStatus: 'NO', rsvpReason: 'bận việc gia đình' });
    });

    it('"confirmed" only queries YES and LATE', async () => {
      prisma.event.findUnique.mockResolvedValue(upcomingEvent);
      prisma.eventAttendance.findMany.mockResolvedValue([]);

      await service.list('e1', AttendanceFilter.CONFIRMED);

      expect(prisma.eventAttendance.findMany.mock.calls[0][0].where).toEqual({
        eventId: 'e1',
        rsvpStatus: { in: [RsvpStatus.YES, RsvpStatus.LATE] },
      });
    });
  });

  describe('checkIn', () => {
    const dto = (items: CheckInDto['items']): CheckInDto => ({ items });

    it('rejects when the event has ended (now > endTime)', async () => {
      prisma.event.findUnique.mockResolvedValue(endedEvent);
      await expect(
        service.checkIn('e3', dto([{ userId: 'u1', adminCheckIn: 'PRESENT' }])),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('still allows check-in exactly at endTime (now <= endTime)', async () => {
      prisma.event.findUnique.mockResolvedValue({ ...ongoingEvent, endTime: NOW });
      prisma.user.findMany.mockResolvedValue([{ id: 'u1' }]);
      prisma.eventAttendance.findMany.mockResolvedValue([]);
      prisma.eventAttendance.upsert.mockResolvedValue({});

      await expect(
        service.checkIn('e2', dto([{ userId: 'u1', adminCheckIn: 'PRESENT' }])),
      ).resolves.toHaveLength(1);
    });

    it('rejects unknown / non-MEMBER userIds before writing anything', async () => {
      prisma.event.findUnique.mockResolvedValue(ongoingEvent);
      prisma.user.findMany.mockResolvedValue([{ id: 'u1' }]);

      await expect(
        service.checkIn(
          'e2',
          dto([
            { userId: 'u1', adminCheckIn: 'PRESENT' },
            { userId: 'admin-id', adminCheckIn: 'ABSENT' },
          ]),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.eventAttendance.upsert).not.toHaveBeenCalled();
    });

    it('computes finalStatus per member from their existing RSVP', async () => {
      prisma.event.findUnique.mockResolvedValue(ongoingEvent);
      prisma.user.findMany.mockResolvedValue([{ id: 'yes' }, { id: 'no' }, { id: 'none' }]);
      prisma.eventAttendance.findMany.mockResolvedValue([
        { userId: 'yes', rsvpStatus: RsvpStatus.YES },
        { userId: 'no', rsvpStatus: RsvpStatus.NO },
      ]);
      prisma.eventAttendance.upsert.mockResolvedValue({});

      await service.checkIn(
        'e2',
        dto([
          { userId: 'yes', adminCheckIn: 'ABSENT' },
          { userId: 'no', adminCheckIn: 'ABSENT' },
          { userId: 'none', adminCheckIn: 'PRESENT' }, // chưa RSVP -> PENDING + PRESENT
        ]),
      );

      const finalByUser = Object.fromEntries(
        prisma.eventAttendance.upsert.mock.calls.map(
          ([arg]: [{ create: { userId: string }; update: { finalStatus: FinalStatus } }]) => [
            arg.create.userId,
            arg.update.finalStatus,
          ],
        ),
      );
      expect(finalByUser).toEqual({
        yes: FinalStatus.UNEXCUSED_ABSENT,
        no: FinalStatus.EXCUSED_ABSENT,
        none: FinalStatus.PRESENT,
      });
    });
  });
});
