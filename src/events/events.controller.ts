import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { EventsService } from './events.service';
import { UpcomingEventsResult } from './events.types';

@ApiTags('events')
@Controller('events')
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Get('upcoming')
  @ApiOperation({
    summary: 'Upcoming crypto events (listings, unlocks, launches)',
  })
  @ApiQuery({ name: 'days', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'type', required: false, type: String })
  @ApiQuery({ name: 'symbol', required: false, type: String })
  getUpcoming(
    @Query('days') days?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string,
    @Query('symbol') symbol?: string,
  ): Promise<UpcomingEventsResult> {
    return this.eventsService.getUpcoming({
      days: Number(days) || undefined,
      limit: Number(limit) || undefined,
      type,
      symbol,
    });
  }
}
