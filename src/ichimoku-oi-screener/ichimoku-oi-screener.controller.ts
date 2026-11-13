import { Controller, Get, Query, Sse } from '@nestjs/common';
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
  ): Promise<{ matches: any[]; totalScanned: number }> {
    const result = await this.screener.scan({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      direction,
    });
    return { matches: result.matches, totalScanned: result.totalScanned };
  }

  @Sse('scan/stream')
  scanStream(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('interval') interval?: string,
    @Query('exchange') exchange?: string,
    @Query('direction') direction?: ScanDirection,
  ): Observable<StreamMessage> {
    return this.screener.scanStream({
      symbols,
      limit: limit ? Number(limit) : undefined,
      interval,
      exchange,
      direction,
    });
  }
}
