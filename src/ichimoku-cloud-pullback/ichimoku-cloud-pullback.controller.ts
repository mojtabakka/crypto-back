import { Controller, Get, Post, Query } from '@nestjs/common';
import { IchimokuCloudPullbackService } from './ichimoku-cloud-pullback.service';
import type { IchimokuCloudPullbackScanResult } from './types/ichimoku-cloud-pullback.types';

@Controller('ichimoku-cloud-pullback')
export class IchimokuCloudPullbackController {
  constructor(private readonly scanner: IchimokuCloudPullbackService) {}

  @Get('scan')
  async scan(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
  ): Promise<IchimokuCloudPullbackScanResult> {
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
}
