import { AdminCheckIn, FinalStatus, RsvpStatus } from '@prisma/client';

/**
 * Tính trạng thái cuối cùng từ RSVP của Member và kết quả điểm danh của Admin.
 *
 * - Admin chưa điểm danh (UNCHECKED)  -> PENDING
 * - Admin điểm danh PRESENT           -> PRESENT (kể cả khi Member chưa RSVP)
 * - Admin điểm danh ABSENT:
 *     + Member đã báo NO              -> EXCUSED_ABSENT   (vắng có phép)
 *     + PENDING / YES / LATE          -> UNEXCUSED_ABSENT (vắng không phép)
 */
export function calculateFinalStatus(
  rsvpStatus: RsvpStatus,
  adminCheckIn: AdminCheckIn,
): FinalStatus {
  switch (adminCheckIn) {
    case AdminCheckIn.PRESENT:
      return FinalStatus.PRESENT;
    case AdminCheckIn.ABSENT:
      return rsvpStatus === RsvpStatus.NO
        ? FinalStatus.EXCUSED_ABSENT
        : FinalStatus.UNEXCUSED_ABSENT;
    case AdminCheckIn.UNCHECKED:
    default:
      return FinalStatus.PENDING;
  }
}
