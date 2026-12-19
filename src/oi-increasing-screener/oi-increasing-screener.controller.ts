import { Controller, Get, Post, Query } from '@nestjs/common';
import { OiIncreasingScreenerService } from './oi-increasing-screener.service';
import type { OiIncreasingScanResult } from './oi-increasing-screener.types';

@Controller('oi-increasing-screener')
export class OiIncreasingScreenerController {
  constructor(private readonly screener: OiIncreasingScreenerService) {}

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.screener.cancel(scanId);
  }

  @Get('send-to-telegram')
  async sendToTelegram(
    @Query('timeframe') timeframe?: string,
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('minChangePct') minChangePct?: string,
    @Query('chatId') chatId?: string,
    @Query('scanId') scanId?: string,
  ) {
    return this.screener.sendToTelegram({
      timeframe,
      limit: limit ? Number(limit) : undefined,
      exchange,
      minChangePct: minChangePct ? Number(minChangePct) : undefined,
      scanId,
      chatId: chatId || '',
    });
  }

  @Get('scan')
  async scan(
    @Query('timeframe') timeframe?: string,
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('minChangePct') minChangePct?: string,
    @Query('scanId') scanId?: string,
  ): Promise<OiIncreasingScanResult> {
    return this.screener.scan({
      timeframe,
      limit: limit ? Number(limit) : undefined,
      exchange,
      minChangePct: minChangePct ? Number(minChangePct) : undefined,
      scanId,
    });
  }
}