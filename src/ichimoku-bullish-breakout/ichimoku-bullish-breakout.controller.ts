import { Controller, Get, Query } from '@nestjs/common';
import { IchimokuBullishBreakoutService } from './ichimoku-bullish-breakout.service';
import type { IchimokuBullishBreakoutScanResult } from './types/ichimoku-bullish-breakout.types';

@Controller('ichimoku-bullish-breakout')
export class IchimokuBullishBreakoutController {
  constructor(private readonly service: IchimokuBullishBreakoutService) {}

  @Get('scan')
  async scan(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('minVolumeRatio') minVolumeRatio?: string,
  ): Promise<IchimokuBullishBreakoutScanResult> {
    return this.service.scan({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      minVolumeRatio: minVolumeRatio ? Number(minVolumeRatio) : undefined,
    });
  }
}
