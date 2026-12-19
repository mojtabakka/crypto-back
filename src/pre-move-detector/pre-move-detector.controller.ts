import { Controller, Get, Query } from '@nestjs/common';
import { PreMoveDetectorService } from './pre-move-detector.service';

@Controller('pre-move-detector')
export class PreMoveDetectorController {
  constructor(
    private readonly preMoveDetectorService: PreMoveDetectorService,
  ) {}

  @Get('signals')
  async getSignals(
    @Query('exchange') exchange?: string,
    @Query('minConfidence') minConfidence?: string,
    @Query('type') type?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedMinConfidence = minConfidence ? Number(minConfidence) : undefined;
    const parsedLimit = limit ? parseInt(limit, 10) : undefined;
    return this.preMoveDetectorService.getSignals(
      exchange,
      Number.isFinite(parsedMinConfidence) ? parsedMinConfidence : undefined,
      type,
      Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    );
  }

  @Get('scan')
  async scan(
    @Query('exchange') exchange?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? parseInt(limit, 10) : undefined;
    return this.preMoveDetectorService.scan(
      exchange,
      Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    );
  }
}
