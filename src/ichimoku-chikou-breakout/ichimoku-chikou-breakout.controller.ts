import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { IchimokuChikouBreakoutService } from './ichimoku-chikou-breakout.service';
import { IchimokuChikouBreakoutWatcherService } from './ichimoku-chikou-breakout-watcher.service';
import type {
  ChikouWatchState,
  IchimokuChikouBreakoutScanResult,
} from './types/ichimoku-chikou-breakout.types';

@Controller('ichimoku-chikou-breakout')
export class IchimokuChikouBreakoutController {
  constructor(
    private readonly scanner: IchimokuChikouBreakoutService,
    private readonly watcher: IchimokuChikouBreakoutWatcherService,
  ) {}

  @Get('scan')
  async scan(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('intervals') intervals?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('direction') direction?: string,
    @Query('maxBarsAgo') maxBarsAgo?: string,
    @Query('scanId') scanId?: string,
  ): Promise<IchimokuChikouBreakoutScanResult> {
    return this.scanner.scan({
      symbols,
      limit: limit ? Number(limit) : undefined,
      intervals,
      interval,
      exchange,
      direction,
      maxBarsAgo: maxBarsAgo ? Number(maxBarsAgo) : undefined,
      scanId,
    });
  }

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.scanner.cancel(scanId);
  }

  @Get('watchlist')
  watchlist(): ChikouWatchState {
    return this.watcher.getState();
  }

  @Post('watchlist/check')
  checkWatchlist(): Promise<ChikouWatchState> {
    return this.watcher.checkAll(true);
  }

  @Post('watchlist/clear')
  clearWatchlist(): ChikouWatchState {
    return this.watcher.clear();
  }

  @Post('watchlist/cancel')
  cancelWatchlist(): ChikouWatchState {
    return this.watcher.cancel();
  }

  @Post('watchlist/interval')
  setInterval(@Body() body: { intervalMs?: number }): ChikouWatchState {
    return this.watcher.setIntervalMs(Number(body?.intervalMs));
  }

  @Post('watchlist/alerts/clear')
  clearAlerts(): ChikouWatchState {
    return this.watcher.clearAlerts();
  }

  @Post('watchlist/alerts/delete')
  deleteAlerts(@Body() body: { ids?: string[] }): ChikouWatchState {
    return this.watcher.deleteAlerts(Array.isArray(body?.ids) ? body.ids : []);
  }
}
