import { Controller, Get, Post, Query } from '@nestjs/common';
import { KlineBackfillService } from './kline-backfill.service';

@Controller('klines/backfill')
export class KlineBackfillController {
  constructor(private readonly backfillService: KlineBackfillService) {}

  @Post('start')
  start(
    @Query('symbols') symbols?: string,
    @Query('intervals') intervals?: string,
    @Query('limit') limit?: string,
  ) {
    return this.backfillService.start({
      symbols: symbols
        ? symbols.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined,
      intervals: intervals
        ? intervals.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('status')
  status() {
    return this.backfillService.getStatus();
  }

  @Post('stop')
  stop() {
    return this.backfillService.stop();
  }
}
