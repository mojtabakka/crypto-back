import { Controller, Get, Query } from '@nestjs/common';
import { DumpDetectorService } from './dump-detector.service';

@Controller('dump-detector')
export class DumpDetectorController {
  constructor(private readonly dumpDetectorService: DumpDetectorService) {}

  @Get('alerts')
  async getAlerts(
    @Query('exchange') exchange?: string,
    @Query('minScore') minScore?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedMinScore = minScore ? Number(minScore) : undefined;
    const parsedLimit = limit ? parseInt(limit, 10) : 100;
    return this.dumpDetectorService.getAlerts(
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
    return this.dumpDetectorService.scan(
      exchange,
      Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    );
  }
}
