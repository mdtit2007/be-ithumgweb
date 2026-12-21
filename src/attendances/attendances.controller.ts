import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { EventAttendance, Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AttendancesService, AttendanceList } from './attendances.service';
import { CheckInDto } from './dto/check-in.dto';
import { RsvpDto } from './dto/rsvp.dto';
import { AttendanceFilter } from './enums/attendance-filter.enum';

const eventIdPipe = new ParseUUIDPipe({ version: '4' });

@ApiTags('Attendances')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('events/:eventId')
export class AttendancesController {
  constructor(private readonly attendancesService: AttendancesService) {}

  @Post('rsvp')
  @Roles(Role.MEMBER)
  @ApiOperation({ summary: 'Member xác nhận tham gia (YES | NO | LATE) trước khi sự kiện diễn ra' })
  rsvp(
    @Param('eventId', eventIdPipe) eventId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: RsvpDto,
  ): Promise<EventAttendance> {
    return this.attendancesService.rsvp(eventId, userId, dto);
  }

  @Get('attendances')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Danh sách điểm danh của sự kiện' })
  @ApiQuery({ name: 'filter', enum: AttendanceFilter, required: false, description: 'Mặc định: confirmed' })
  list(
    @Param('eventId', eventIdPipe) eventId: string,
    @Query(
      'filter',
      new DefaultValuePipe(AttendanceFilter.CONFIRMED),
      new ParseEnumPipe(AttendanceFilter),
    )
    filter: AttendanceFilter,
  ): Promise<AttendanceList> {
    return this.attendancesService.list(eventId, filter);
  }

  @Patch('attendances')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Admin điểm danh hàng loạt (cho đến khi sự kiện kết thúc)' })
  checkIn(
    @Param('eventId', eventIdPipe) eventId: string,
    @Body() dto: CheckInDto,
  ): Promise<EventAttendance[]> {
    return this.attendancesService.checkIn(eventId, dto);
  }
}
