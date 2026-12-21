import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsUUID,
} from 'class-validator';

export class BulkDeleteEventsDto {
  @ApiProperty({
    type: [String],
    example: ['0b6f3c1e-5b7a-4a0e-9d57-3f6c2c1d9a10'],
    description: 'Danh sách id sự kiện cần xoá (1–100 phần tử, không trùng)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  ids!: string[];
}
