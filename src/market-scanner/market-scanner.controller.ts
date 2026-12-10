import { Controller, Get, Post, Query } from '@nestjs/common';
import { MarketScannerService } from './market-scanner.service';
import type { ExchangeName } from 'src/exchange/exchange.service';

@Controller('market-scanner')
export class MarketScannerController {
  constructor(private readonly marketScannerService: MarketScannerService) {}

  @Post('cancel')
  cancel(@Query('scanId') scanId: string) {
    return this.marketScannerService.cancel(scanId);
  }

  private parseExchange(exchange?: string): ExchangeName {
    return (exchange?.toLowerCase() || 'binance') as ExchangeName;
  }

  private parseEma(ema?: string): number {
    const n = parseInt(ema ?? '50', 10);
    return isNaN(n) || n <= 0 ? 50 : n;
  }

  @Get()
  async scanMarket(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanMarket(parsedLimit, this.parseExchange(exchange), scanId);
  }

  @Get('pullbacks')
  async scanPullbacks(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
    @Query('ema') ema?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForPullbacks(parsedLimit, this.parseExchange(exchange), scanId, this.parseEma(ema));
  }

  @Get('reapproach')
  async scanReapproach(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
    @Query('ema') ema?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForReapproach(parsedLimit, this.parseExchange(exchange), scanId, this.parseEma(ema));
  }

  @Get('weekly-pullbacks')
  async scanWeeklyPullbacks(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
    @Query('ema') ema?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForPullbacksWeekly(parsedLimit, this.parseExchange(exchange), scanId, this.parseEma(ema));
  }

  @Get('weekly-reapproach')
  async scanWeeklyReapproach(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
    @Query('ema') ema?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForReapproachWeekly(parsedLimit, this.parseExchange(exchange), scanId, this.parseEma(ema));
  }

  @Get('4h-pullbacks')
  async scan4hPullbacks(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
    @Query('ema') ema?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForPullbacks4h(parsedLimit, this.parseExchange(exchange), scanId, this.parseEma(ema));
  }

  @Get('4h-reapproach')
  async scan4hReapproach(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
    @Query('ema') ema?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForReapproach4h(parsedLimit, this.parseExchange(exchange), scanId, this.parseEma(ema));
  }

  @Get('monthly-pullbacks')
  async scanMonthlyPullbacks(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
    @Query('ema') ema?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForPullbacksMonthly(parsedLimit, this.parseExchange(exchange), scanId, this.parseEma(ema));
  }

  @Get('monthly-reapproach')
  async scanMonthlyReapproach(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
    @Query('ema') ema?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForReapproachMonthly(parsedLimit, this.parseExchange(exchange), scanId, this.parseEma(ema));
  }

  @Get('weekly-above-ema50')
  async scanWeeklyAboveEma50(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '30', 10);
    return this.marketScannerService.scanForWeeklyAboveEma50(parsedLimit, this.parseExchange(exchange), scanId);
  }

  @Get('daily-above-ema50-long')
  async scanDailyAboveEma50Long(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForDailyAboveEma50WithLong(parsedLimit, this.parseExchange(exchange), scanId);
  }

  @Get('weekly-above-ema50-long')
  async scanWeeklyAboveEma50Long(
    @Query('limit') limit?: string,
    @Query('exchange') exchange?: string,
    @Query('scanId') scanId?: string,
  ) {
    const parsedLimit = parseInt(limit ?? '20', 10);
    return this.marketScannerService.scanForWeeklyAboveEma50WithLong(parsedLimit, this.parseExchange(exchange), scanId);
  }
}
