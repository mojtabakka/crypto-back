import { Controller, Get, Post, Query } from '@nestjs/common';
import { FundingExtremeScannerService } from './funding-extreme-scanner.service';
import type { FundingExtremeScanResult } from './types/funding-extreme.types';

@Controller('funding-extreme-scan')
export class FundingExtremeScannerController {
  constructor(private readonly scanner: FundingExtremeScannerService) {}

  @Get()
  async scan(
    @Query('symbols') symbols?: string,
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('minAbsPct') minAbsPct?: string,
    @Query('side') side?: 'ALL' | 'HIGH' | 'LOW',
    @Query('scanId') scanId?: string,
  ): Promise<FundingExtremeScanResult> {
    return this.scanner.scan({
      symbols,
      limit: limit ? Number(limit) : undefined,
      exchange,
      minAbsPct: minAbsPct !== undefined ? Number(minAbsPct) : undefined,
      side,
      scanId,
    });
  }

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.scanner.cancel(scanId);
  }
}
