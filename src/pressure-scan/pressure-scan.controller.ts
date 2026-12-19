import { Controller, Get, Post, Query } from '@nestjs/common';
import { PressureScanService } from './pressure-scan.service';
import type { PressureScanResult } from './types/pressure-scan.types';

@Controller('pressure-scan')
export class PressureScanController {
  constructor(private readonly scanner: PressureScanService) {}

  @Get()
  async scan(
    @Query('limit') limit?: string,
    @Query('scanId') scanId?: string,
  ): Promise<PressureScanResult> {
    return this.scanner.scan({
      limit: limit ? Number(limit) : undefined,
      scanId,
    });
  }

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.scanner.cancel(scanId);
  }
}