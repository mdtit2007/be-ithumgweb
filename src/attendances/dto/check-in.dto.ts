import { ApiProperty } from '@nestjs/swagger';
import { AdminCheckIn } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export const CHECK_IN_CHOICES = [AdminCheckIn.PRESENT, AdminCheckIn.ABSENT] as const;
export type CheckInChoice = (typeof CHECK_IN_CHOICES)[number];

export class CheckInItemDto {
  @ApiProperty({ example: '0b6f3c1e-5b7a-4a0e-9d57-3f6c2c1d9a10' })
  @IsUUID('4')
  userId!: string;

  @ApiProperty({ enum: CHECK_IN_CHOICES, example: 'PRESENT' })
  @IsIn(CHECK_IN_CHOICES)
  adminCheckIn!: CheckInChoice;
}

export class CheckInDto {
  @ApiProperty({ type: [CheckInItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique((item: CheckInItemDto) => item.userId, {
    message: 'items must not contain duplicate userId',
  })
  @ValidateNested({ each: true })
  @Type(() => CheckInItemDto)
  items!: CheckInItemDto[];
}
