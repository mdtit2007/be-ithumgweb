import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { BulkDeleteEventsDto } from './dto/bulk-delete-events.dto';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import {
  DeleteEventsResult,
  EventsService,
  EventWithStatus,
} from './events.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });

@ApiTags('Events')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('events')
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Get()
  @Roles(Role.ADMIN, Role.MEMBER)
  @ApiOperation({
    summary: 'Danh sách sự kiện (kèm status: UPCOMING | ONGOING | ENDED)',
    description: 'Đang/sắp diễn ra trước (gần nhất lên đầu), sau đó là sự kiện đã kết thúc (mới nhất lên đầu).',
  })
  findAll(): Promise<EventWithStatus[]> {
    return this.eventsService.findAll();
  }

  // Khai báo TRƯỚC `:id` để 'bulk' không bị hiểu là id.
  @Delete('bulk')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Xoá nhiều sự kiện (all-or-nothing, chỉ sự kiện chưa diễn ra)' })
  removeMany(
    @Body() dto: BulkDeleteEventsDto,
    @CurrentUser('id') actorId: string,
  ): Promise<DeleteEventsResult> {
    return this.eventsService.removeMany(dto.ids, actorId);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.MEMBER)
  @ApiOperation({ summary: 'Chi tiết sự kiện (kèm status)' })
  findOne(@Param('id', uuidPipe) id: string): Promise<EventWithStatus> {
    return this.eventsService.findOne(id);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Tạo sự kiện' })
  create(
    @Body() dto: CreateEventDto,
    @CurrentUser('id') actorId: string,
  ): Promise<EventWithStatus> {
    return this.eventsService.create(dto, actorId);
  }

  @Put(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Cập nhật sự kiện chưa diễn ra' })
  update(
    @Param('id', uuidPipe) id: string,
    @Body() dto: UpdateEventDto,
    @CurrentUser('id') actorId: string,
  ): Promise<EventWithStatus> {
    return this.eventsService.update(id, dto, actorId);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Xoá 1 sự kiện chưa diễn ra' })
  remove(
    @Param('id', uuidPipe) id: string,
    @CurrentUser('id') actorId: string,
  ): Promise<DeleteEventsResult> {
    return this.eventsService.remove(id, actorId);
  }
}
