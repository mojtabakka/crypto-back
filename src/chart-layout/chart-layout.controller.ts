import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ChartLayoutService } from './chart-layout.service';

@Controller('chart-layout')
export class ChartLayoutController {
  constructor(private readonly service: ChartLayoutService) {}

  @Get(':symbol')
  get(@Param('symbol') symbol: string): Promise<unknown[]> {
    return this.service.get(symbol);
  }

  @Put(':symbol')
  save(
    @Param('symbol') symbol: string,
    @Body() body: { indicators: unknown[] },
  ): Promise<void> {
    return this.service.save(symbol, body?.indicators ?? []);
  }
}
