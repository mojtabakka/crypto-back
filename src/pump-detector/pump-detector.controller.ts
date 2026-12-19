import { Controller, Get, Query } from '@nestjs/common';
import { PumpDetectorService } from './pump-detector.service';

@Controller('pump-detector')
export class PumpDetectorController {
  constructor(private readonly pumpDetectorService: PumpDetectorService) {}

  @Get('alerts')
  async getAlerts(
    @Query('exchange') exchange?: string,
    @Query('minScore') minScore?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedMinScore = minScore ? Number(minScore) : undefined;
    const parsedLimit = limit ? parseInt(limit, 10) : 100;
    return this.pumpDetectorService.getAlerts(
      exchange,
      Number.isFinite(parsedMinScore) ? parsedMinScore : undefined,
      parsedLimit,
    );
  }

  @Get('scan')
  async scan(
    @Query('exchange') exchange?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? parseInt(limit, 10) : undefined;
    return this.pumpDetectorService.scan(
      exchange,
      Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    );
  }
}
