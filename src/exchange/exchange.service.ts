import { Injectable, Logger } from '@nestjs/common';

import { BinanceService } from 'src/binance/binance.service';
import { OkxService } from 'src/okx/okx.service';
import { BybitService } from 'src/bybit/bybit.service';
import { MexcService } from 'src/mexc/mexc.service';
import { ToobitService } from 'src/toobit/toobit.service';
import { OurbitService } from 'src/ourbit/ourbit.service';
import { LbankService } from 'src/lbank/lbank.service';
import { KlineService } from 'src/kline/kline.service';
import { BinanceKline } from 'src/market/dto/binance-kline.type';
import { BinanceFundingRate } from 'src/market/types/binance-funding-rate.type';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';
import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

export type ExchangeName =
  | 'binance'
  | 'okx'
  | 'bybit'
  | 'mexc'
  | 'mex'
  | 'toobit'
  | 'ourbit'
  | 'lbank';

export interface ExchangeTicker {
  symbol: string;
  lastPrice: string;
  volume24h: string;
}

@Injectable()
export class ExchangeService {
  private readonly logger = new Logger(ExchangeService.name);

  constructor(
    private readonly binanceService: BinanceService,
    private readonly okxService: OkxService,
    private readonly bybitService: BybitService,
    private readonly mexcService: MexcService,
    private readonly toobitService: ToobitService,
    private readonly ourbitService: OurbitService,
    private readonly lbankService: LbankService,
    private readonly klineService: KlineService,
  ) {}

  private getService(exchange: ExchangeName = 'binance') {
    switch (exchange) {
      case 'okx':
        return this.okxService;
      case 'bybit':
        return this.bybitService;
      case 'mexc':
      case 'mex':
        return this.mexcService;
      case 'toobit':
        return this.toobitService;
      case 'ourbit':
        return this.ourbitService;
      case 'lbank':
        return this.lbankService;
      default:
        return this.binanceService;
    }
  }

  async getTickers(
    exchange: ExchangeName = 'binance',
  ): Promise<ExchangeTicker[]> {
    switch (exchange) {
      case 'okx':
        return this.okxService.getTickers();
      case 'bybit':
        return this.bybitService.getTickers();
      case 'mexc':
      case 'mex':
        return this.mexcService.getTickers();
      case 'toobit':
        return this.toobitService.getTickers();
      case 'ourbit':
        return this.ourbitService.getTickers();
      case 'lbank':
        return this.lbankService.getTickers();
      default: {
        const tickers = await this.binanceService.getTickers();
        return tickers.map((t) => ({
          symbol: t.symbol,
          lastPrice: t.lastPrice,
          volume24h: t.volume,
        }));
      }
    }
  }

  async getKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
    exchange: ExchangeName = 'binance',
  ): Promise<BinanceKline[]> {
    if (exchange !== 'binance') {
      const svc = this.getService(exchange);
      return svc.getKlines(symbol, interval, startTime, endTime, limit);
    }
    return this.getKlinesWithCache(symbol, interval, startTime, endTime, limit);
  }

  async getFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
    exchange: ExchangeName = 'binance',
  ): Promise<BinanceKline[]> {
    if (exchange !== 'binance') {
      const svc = this.getService(exchange);
      return svc.getFuturesKlines(symbol, interval, startTime, endTime, limit);
    }
    return this.getKlinesWithCache(symbol, interval, startTime, endTime, limit);
  }

  private async getKlinesWithCache(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit: number,
  ): Promise<BinanceKline[]> {
    const cachedKlines = await this.klineService.getKlines(
      symbol,
      interval,
      startTime,
      endTime,
    );

    if (cachedKlines.length > 0) {
      const oldestCached = cachedKlines[0][0];
      const newestCached = cachedKlines[cachedKlines.length - 1][0];

      const missingRanges: Array<{ start: number; end: number }> = [];

      if (startTime < oldestCached) {
        missingRanges.push({ start: startTime, end: oldestCached - 1 });
      }

      if (endTime > newestCached) {
        missingRanges.push({ start: newestCached + 1, end: endTime });
      }

      if (missingRanges.length === 0) {
        return cachedKlines;
      }

      const missingKlines: BinanceKline[] = [];
      for (const range of missingRanges) {
        const newKlines = await this.binanceService.getFuturesKlines(
          symbol,
          interval,
          range.start,
          range.end,
          limit,
        );
        if (newKlines.length > 0) {
          missingKlines.push(...newKlines);
          await this.klineService.saveKlines(symbol, interval, newKlines);
        }
      }

      const allKlines = [...cachedKlines, ...missingKlines];
      allKlines.sort((a, b) => a[0] - b[0]);
      return allKlines;
    }

    const klines = await this.binanceService.getFuturesKlines(
      symbol,
      interval,
      startTime,
      endTime,
      limit,
    );
    if (klines.length > 0) {
      await this.klineService.saveKlines(symbol, interval, klines);
    }
    return klines;
  }

  async getOpenInterest(
    symbol: string,
    startTime: number,
    endTime: number,
    exchange: ExchangeName = 'binance',
  ): Promise<BinanceOpenInterest[]> {
    const svc = this.getService(exchange);
    return svc.getOpenInterest(symbol, startTime, endTime);
  }

  async getFundingRate(
    symbol: string,
    startTime: number,
    endTime: number,
    exchange: ExchangeName = 'binance',
  ): Promise<BinanceFundingRate[]> {
    const svc = this.getService(exchange);
    return svc.getFundingRate(symbol, startTime, endTime);
  }

  async getLiquidationOrders(
    symbol: string,
    startTime: number,
    endTime: number,
    exchange: ExchangeName = 'binance',
  ): Promise<BinanceLiquidationOrder[]> {
    const svc = this.getService(exchange);
    return svc.getLiquidationOrders(symbol, startTime, endTime);
  }
}
