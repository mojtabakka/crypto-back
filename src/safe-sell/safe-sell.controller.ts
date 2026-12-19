import { Controller, Get, Query } from '@nestjs/common';
import { SafeSellService } from './safe-sell.service';

@Controller('safe-sell')
export class SafeSellController {
  constructor(private readonly safeSellService: SafeSellService) {}

  @Get('signals')
  async getSignals(
    @Query('exchange') exchange?: string,
    @Query('symbol') symbol?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? parseInt(limit, 10) : 100;
    return this.safeSellService.getSignals(
      exchange,
      symbol,
      Number.isFinite(parsedLimit) ? parsedLimit : 100,
    );
  }

  @Get('scan')
  async scan(
    @Query('exchange') exchange?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? parseInt(limit, 10) : undefined;
    return this.safeSellService.scan(
      exchange,
      Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    );
  }
}
