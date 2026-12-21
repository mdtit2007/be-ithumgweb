import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Trim, TrimToNull } from '../../common/decorators/trim.decorator';

export class CreateEventDto {
  @ApiProperty({ example: 'Họp CLB tháng 1', maxLength: 200 })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ example: 'Tổng kết hoạt động quý 4 và kế hoạch quý 1.', minLength: 10 })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(10)
  description!: string;

  @ApiProperty({ example: '2027-01-10T09:00:00+07:00', description: 'ISO 8601, nên kèm múi giờ' })
  @IsNotEmpty()
  @IsISO8601({ strict: true })
  startTime!: string;

  @ApiProperty({ example: '2027-01-10T11:00:00+07:00', description: 'ISO 8601, phải sau startTime' })
  @IsNotEmpty()
  @IsISO8601({ strict: true })
  endTime!: string;

  @ApiPropertyOptional({ example: 'Phòng họp A2', nullable: true, maxLength: 255 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  location?: string | null;
}
