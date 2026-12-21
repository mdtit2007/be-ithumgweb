import { PartialType } from '@nestjs/swagger';
import { CreateEventDto } from './create-event.dto';

/**
 * Tất cả field đều optional; chỉ field gửi lên mới được so sánh/cập nhật.
 * Kế thừa toàn bộ rule validate từ CreateEventDto.
 */
export class UpdateEventDto extends PartialType(CreateEventDto) {}
