import { Controller, Get, Post } from '@nestjs/common';

@Controller('exchange')
export class ExchangeCircuitBreakerController {
  @Get('circuit-breakers')
  getStatus(): Record<string, never> {
    return {};
  }

  @Post('circuit-breakers/reset')
  reset(): { ok: true } {
    return { ok: true };
  }
}