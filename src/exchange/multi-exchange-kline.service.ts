import { Injectable, Logger } from '@nestjs/common';

import { BinanceService } from 'src/binance/binance.service';
import { BybitService } from 'src/bybit/bybit.service';
import { OkxService } from 'src/okx/okx.service';
import { MexcService } from 'src/mexc/mexc.service';
import { ToobitService } from 'src/toobit/toobit.service';
import { OurbitService } from 'src/ourbit/ourbit.service';
import { LbankService } from 'src/lbank/lbank.service';
import { HyperliquidService } from 'src/hyperliquid/hyperliquid.service';
import { CoinbaseService } from 'src/coinbase/coinbase.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { RedisService } from 'src/redis/redis.service';

import { BinanceKline } from 'src/market/dto/binance-kline.type';

export type SupportedExchange =
  | 'binance'
  | 'bybit'
  | 'mexc'
  | 'toobit'
  | 'ourbit'
  | 'lbank'
  | 'okx'
  | 'hyperliquid'
  | 'coinbase';

@Injectable()
export class MultiExchangeKlineService {
  private readonly logger = new Logger(MultiExchangeKlineService.name);

  constructor(
    private readonly binanceService: BinanceService,
    private readonly bybitService: BybitService,
    private readonly okxService: OkxService,
    private readonly mexcService: MexcService,
    private readonly toobitService: ToobitService,
    private readonly ourbitService: OurbitService,
    private readonly lbankService: LbankService,
    private readonly hyperliquidService: HyperliquidService,
    private readonly coinbaseService: CoinbaseService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly redisService: RedisService,
  ) {}

  async getUsdtSymbols(exchange: string = 'binance'): Promise<string[]> {
    const normalized = (exchange || 'binance').toLowerCase();

    if (normalized === 'binance') {
      const stored = await this.futuresSymbolsService.getStoredSymbols();
      return stored.symbols
        .filter(
          (s) =>
            s.quoteAsset === 'USDT' &&
            s.status === 'TRADING' &&
            s.contractType === 'PERPETUAL',
        )
        .map((s) => s.symbol);
    }

    const tickers = await this.getTickersForExchange(normalized);
    const symbols = tickers
      .filter((t) => t.symbol.endsWith('USDT'))
      .sort((a, b) => Number(b.volume24h || 0) - Number(a.volume24h || 0))
      .map((t) => t.symbol);

    return [...new Set(symbols)];
  }

  private async getTickersForExchange(
    exchange: string,
  ): Promise<Array<{ symbol: string; lastPrice: string; volume24h: string }>> {
    switch (exchange) {
      case 'bybit':
        return this.bybitService.getTickers();
      case 'okx':
        return this.okxService.getTickers();
      case 'toobit':
        return this.toobitService.getTickers();
      case 'ourbit':
        return this.ourbitService.getTickers();
      case 'lbank':
        return this.lbankService.getTickers();
      case 'hyperliquid':
        return this.hyperliquidService.getTickers();
      case 'coinbase':
        return this.coinbaseService.getTickers();
      case 'mexc':
      case 'mex':
        return this.mexcService.getTickers();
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

  async getFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
    exchange: SupportedExchange = 'binance',
  ): Promise<BinanceKline[]> {
    const cacheKey = `klines:${exchange}:${symbol}:${interval}:${startTime}:${endTime}:${limit}`;
    const cached = await this.redisService.getJson<BinanceKline[]>(cacheKey);
    if (cached) return cached;

    let result: BinanceKline[];
    const fetchRaw = async (): Promise<BinanceKline[]> => {
      switch (exchange) {
      case 'bybit':
        return this.bybitService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
      case 'okx':
        return this.okxService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
      case 'mexc':
        return this.mexcService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
      case 'toobit':
        return this.toobitService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
      case 'ourbit':
        return this.ourbitService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
      case 'lbank':
        return this.lbankService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
      case 'hyperliquid':
        return this.hyperliquidService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
      case 'coinbase':
        return this.coinbaseService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
      case 'binance':
      default:
        return this.binanceService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          endTime,
          limit,
        );
    }
    };
    result = await fetchRaw();
    if (result) {
      await this.redisService.setJson(cacheKey, result, 60);
    }
    return result ?? [];
  }

  async getKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
    exchange: SupportedExchange = 'binance',
  ): Promise<BinanceKline[]> {
    return this.getFuturesKlines(
      symbol,
      interval,
      startTime,
      endTime,
      limit,
      exchange,
    );
  }
}
