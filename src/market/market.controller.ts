import { Controller, Get, Param, Post, Query } from '@nestjs/common';

import { MarketService } from './market.service';

import { MarketQueryDto } from './dto/market-query.dto';
import { MarketSymbolDto } from './dto/market-symbol.dto';

import { LiquidationService } from 'src/liquidation/liquidation.service';
import type { ExchangeName } from 'src/exchange/exchange.service';

import type { MarketRange } from './dto/market-range.dto';
import type { MarketResponseDto } from './dto/market-response.dto';

@Controller('market')
export class MarketController {
  constructor(
    private readonly marketService: MarketService,

    private readonly liquidationService: LiquidationService,
  ) {}

  // =====================================================
  // Market Candles
  // =====================================================

  @Get(':symbol')
  getMarket(
    @Param() params: MarketSymbolDto,

    @Query() query: MarketQueryDto,

    @Query('exchange') exchange?: string,
  ): Promise<{ time: number; volume: number }[]> {
    return this.marketService.getMarketData(
      params.symbol,

      query.interval,

      query.range ?? '30d',

      exchange,

      query.startTime ? Number(query.startTime) : undefined,

      query.endTime ? Number(query.endTime) : undefined,
    );
  }

  // =====================================================
  // Backfill full candle history (from listing) into DB
  // =====================================================

  @Post(':symbol/backfill')
  backfill(
    @Param('symbol') symbol: string,
    @Query('interval') interval = '1d',
    @Query('exchange') exchange?: string,
  ) {
    return this.marketService.backfillHistory(symbol, interval, exchange);
  }

  // =====================================================
  // Open Interest
  // =====================================================

  @Get(':symbol/open-interest')
  async getOpenInterest(
    @Param('symbol') symbol: string,

    @Query('range')
    range: string,
  ) {
    return this.marketService.getOpenInterest(
      symbol,

      range,
    );
  }

  // =====================================================
  // Funding Rate
  // =====================================================

  @Get(':symbol/funding-rate')
  async getFundingRate(
    @Param('symbol') symbol: string,

    @Query('range')
    range: string,
  ) {
    return this.marketService.getFundingRate(
      symbol,

      range,
    );
  }

  // =====================================================
  // Liquidations
  // =====================================================

  @Get(':symbol/liquidations')
  async getLiquidations(
    @Param('symbol') symbol: string,

    @Query('range')
    range: string,
  ) {
    return this.liquidationService.getLiquidations(
      symbol,

      range,
    );
  }

  // =====================================================
  // Liquidation Heatmap
  // =====================================================

  @Get(':symbol/liquidation-heatmap')
  async getLiquidationHeatmap(
    @Param('symbol') symbol: string,
    @Query('exchange') exchange: ExchangeName = 'binance',
    @Query('range') range: MarketRange = '24h',
    @Query('interval') interval = '1h',
  ) {
    return this.marketService.getLiquidationHeatmap(
      symbol,
      exchange,
      range,
      interval,
    );
  }

  // =====================================================
  // Market Signals
  // =====================================================

  @Get(':symbol/signals')
  async getSignals(
    @Param('symbol') symbol: string,

    @Query('range')
    range: MarketRange = '24h',

    @Query('exchange')
    exchange: ExchangeName = 'binance',
  ): Promise<MarketResponseDto> {
    return this.marketService.getSignals(
      symbol,

      range,

      exchange,
    );
  }
}
