import { Controller, Get, Post, Query, Sse } from '@nestjs/common';
import { Observable } from 'rxjs';
import { IchimokuOiScreenerService } from './ichimoku-oi-screener.service';
import type {
  ScanDirection,
  StreamMessage,
} from './types/ichimoku-oi-screener.types';

@Controller('ichimoku-oi-screener')
export class IchimokuOiScreenerController {
  constructor(private readonly screener: IchimokuOiScreenerService) {}

  @Get('scan')
  async scan(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('direction') direction?: ScanDirection,
    @Query('scanId') scanId?: string,
    @Query('minVolumeRatio') minVolumeRatio?: string,
    @Query('minCandles') minCandles?: string,
    @Query('minScore') minScore?: string,
    @Query('volumeByMarketCap') volumeByMarketCap?: string,
  ): Promise<{ matches: any[]; totalScanned: number }> {
    const result = await this.screener.scan({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      direction,
      scanId,
      minVolumeRatio: minVolumeRatio ? Number(minVolumeRatio) : undefined,
      minCandles: minCandles ? Number(minCandles) : undefined,
      minScore: minScore ? Number(minScore) : undefined,
      volumeByMarketCap: volumeByMarketCap === 'true',
    });
    return { matches: result.matches, totalScanned: result.totalScanned };
  }

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.screener.cancel(scanId);
  }

  @Get('history')
  async history() {
    const raw = await this.screener.getHistory();
    return raw;
  }

  @Sse('scan/stream')
  scanStream(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('direction') direction?: ScanDirection,
    @Query('scanId') scanId?: string,
    @Query('minVolumeRatio') minVolumeRatio?: string,
    @Query('minCandles') minCandles?: string,
    @Query('minScore') minScore?: string,
    @Query('volumeByMarketCap') volumeByMarketCap?: string,
  ): Observable<StreamMessage> {
    return this.screener.scanStream({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      direction,
      scanId,
      minVolumeRatio: minVolumeRatio ? Number(minVolumeRatio) : undefined,
      minCandles: minCandles ? Number(minCandles) : undefined,
      minScore: minScore ? Number(minScore) : undefined,
      volumeByMarketCap: volumeByMarketCap === 'true',
    });
  }
}
