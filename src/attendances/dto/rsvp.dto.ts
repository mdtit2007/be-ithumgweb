import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RsvpStatus } from '@prisma/client';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { TrimToNull } from '../../common/decorators/trim.decorator';

/** Member chỉ được chọn YES | NO | LATE (PENDING là trạng thái mặc định, không được gửi lên). */
export const RSVP_CHOICES = [RsvpStatus.YES, RsvpStatus.NO, RsvpStatus.LATE] as const;
export type RsvpChoice = (typeof RSVP_CHOICES)[number];

export class RsvpDto {
  @ApiProperty({ enum: RSVP_CHOICES, example: 'NO' })
  @IsIn(RSVP_CHOICES)
  rsvpStatus!: RsvpChoice;

  @ApiPropertyOptional({
    nullable: true,
    minLength: 10,
    description: 'Bắt buộc khi NO. Với LATE: tuỳ chọn nhưng nếu có thì >= 10 ký tự. Bỏ qua khi YES.',
    example: 'Tôi có lịch công tác đột xuất.',
  })
  @TrimToNull()
  @ValidateIf(
    (o: RsvpDto) =>
      o.rsvpStatus === RsvpStatus.NO ||
      (o.rsvpStatus === RsvpStatus.LATE && o.rsvpReason != null),
  )
  @IsNotEmpty()
  @IsString()
  @MinLength(10)
  rsvpReason?: string | null;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 1440,
    description: 'Bắt buộc khi LATE (phút).',
    example: 15,
  })
  @ValidateIf((o: RsvpDto) => o.rsvpStatus === RsvpStatus.LATE)
  @IsInt()
  @Min(1)
  @Max(1440)
  expectedLateMinutes?: number;
}
