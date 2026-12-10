import { Controller, Get, Query } from '@nestjs/common';
import { IchimokuHighConfidenceService } from './ichimoku-high-confidence.service';
import type {
  IchimokuHighConfidenceScanParams,
  IchimokuHighConfidenceScanResult,
} from './types/ichimoku-high-confidence.types';

@Controller('ichimoku-high-confidence')
export class IchimokuHighConfidenceController {
  constructor(
    private readonly highConfidenceService: IchimokuHighConfidenceService,
  ) {}

  @Get('scan')
  async scan(
    @Query() params: IchimokuHighConfidenceScanParams,
  ): Promise<IchimokuHighConfidenceScanResult> {
    return this.highConfidenceService.scan(params);
  }

  @Get('scan/symbol/:symbol')
  async scanSymbol(
    @Query('symbol') symbol: string,
    @Query('exchange') exchange?: string,
    @Query('minScore') minScore?: number,
  ): Promise<IchimokuHighConfidenceScanResult> {
    return this.highConfidenceService.scan({
      symbols: symbol,
      exchange,
      minScore,
    });
  }
}
