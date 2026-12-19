import { Controller, Get, Post, Query } from '@nestjs/common';
import { IchimokuCombinedService } from './ichimoku-combined.service';
import type { IchimokuCombinedScanResult } from './types/ichimoku-combined.types';

@Controller('ichimoku-combined')
export class IchimokuCombinedController {
  constructor(private readonly scanner: IchimokuCombinedService) {}

  @Get('scan')
  async scan(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
  ): Promise<IchimokuCombinedScanResult> {
    return this.scanner.scan({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      scanId,
    });
  }

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.scanner.cancel(scanId);
  }

  @Get('backtest')
  async backtest(
    @Query('symbol') symbol?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('forwardBars') forwardBars?: string,
  ) {
    if (!symbol) {
      return { error: 'symbol is required' };
    }
    return this.scanner.backtest({
      symbol,
      interval,
      exchange,
      forwardBars: forwardBars ? Number(forwardBars) : undefined,
    });
  }
}
