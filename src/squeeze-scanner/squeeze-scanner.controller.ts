import { Controller, Get, Post, Query } from '@nestjs/common';
import { SqueezeScannerService } from './squeeze-scanner.service';
import type { SqueezeScanResult } from './types/squeeze.types';

@Controller('squeeze-scan')
export class SqueezeScannerController {
  constructor(private readonly scanner: SqueezeScannerService) {}

  @Get()
  async scan(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('minAbsFundingPct') minAbsFundingPct?: string,
    @Query('minPriceChangePct') minPriceChangePct?: string,
    @Query('side') side?: 'ALL' | 'LONG' | 'SHORT',
    @Query('scanId') scanId?: string,
  ): Promise<SqueezeScanResult> {
    return this.scanner.scan({
      symbols,
      limit: limit ? Number(limit) : undefined,
      exchange,
      minAbsFundingPct:
        minAbsFundingPct !== undefined ? Number(minAbsFundingPct) : undefined,
      minPriceChangePct:
        minPriceChangePct !== undefined ? Number(minPriceChangePct) : undefined,
      side,
      scanId,
    });
  }

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.scanner.cancel(scanId);
  }
}