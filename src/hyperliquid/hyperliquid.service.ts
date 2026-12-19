import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { BinanceKline } from 'src/market/dto/binance-kline.type';

import { BinanceFundingRate } from 'src/market/types/binance-funding-rate.type';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';

import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

import { RedisService } from 'src/redis/redis.service';

interface HyperliquidAssetContext {
  funding: string;
  openInterest: string;
  prevDayPx: string;
  dayNtlVlm: string;
  markPx: string;
  oraclePx: string;
}

interface HyperliquidMeta {
  universe: Array<{ name: string; isDelisted?: boolean }>;
}

interface HyperliquidCandle {
  t: number;
  T: number;
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
  n: number;
}

interface HyperliquidFunding {
  coin: string;
  fundingRate: string;
  premium: string;
  time: number;
}

@Injectable()
export class HyperliquidService {
  private readonly logger = new Logger(HyperliquidService.name);

  private readonly KLINES_CACHE_TTL = 5 * 60;
  private readonly TICKERS_CACHE_TTL = 60;

  private readonly baseUrl = 'https://api.hyperliquid.xyz/info';

  constructor(private readonly redisService: RedisService) {}

  /**
   * Hyperliquid uses one POST endpoint for every query.
   */
  private async post<T>(body: unknown): Promise<T | null> {
    try {
      const response = await axios.post<T>(this.baseUrl, body, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 15000,
      });

      return response.data ?? null;
    } catch (error) {
      this.logger.warn(`Hyperliquid request failed (${JSON.stringify(body)}): ${error}`);

      return null;
    }
  }

  async getFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
  ): Promise<BinanceKline[]> {
    const cacheKey = `hyperliquid:klines:${symbol}:${interval}:${startTime}:${endTime}`;

    const cached = await this.redisService.getJson<BinanceKline[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const data = await this.post<HyperliquidCandle[]>({
      type: 'candleSnapshot',
      req: {
        coin: this.toCoin(symbol),
        interval: this.mapInterval(interval),
        startTime,
        endTime,
      },
    });

    if (!Array.isArray(data)) {
      return [];
    }

    const klines: BinanceKline[] = data
      .sort((a, b) => a.t - b.t)
      .map((candle) => {
        const volume = Number(candle.v ?? 0);
        const close = Number(candle.c ?? 0);

        return [
          candle.t,
          candle.o,
          candle.h,
          candle.l,
          candle.c,
          candle.v,
          candle.T,
          String(volume * close),
          Number(candle.n ?? 0),
          '0',
          '0',
          '0',
        ] as unknown as BinanceKline;
      });

    const sliced = klines.slice(-limit);

    await this.redisService.setJson(cacheKey, sliced, this.KLINES_CACHE_TTL);

    return sliced;
  }

  async getKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
  ): Promise<BinanceKline[]> {
    return this.getFuturesKlines(symbol, interval, startTime, endTime, limit);
  }

  async getTickers(): Promise<
    Array<{ symbol: string; lastPrice: string; volume24h: string }>
  > {
    const cacheKey = 'hyperliquid:tickers:futures';

    const cached =
      await this.redisService.getJson<
        Array<{ symbol: string; lastPrice: string; volume24h: string }>
      >(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const data = await this.post<[HyperliquidMeta, HyperliquidAssetContext[]]>({
      type: 'metaAndAssetCtxs',
    });

    if (!Array.isArray(data) || data.length < 2) {
      return [];
    }

    const [meta, contexts] = data;

    const tickers: Array<{
      symbol: string;
      lastPrice: string;
      volume24h: string;
    }> = [];

    for (let i = 0; i < meta.universe.length; i++) {
      const asset = meta.universe[i];
      const context = contexts[i];

      if (!asset || asset.isDelisted || !context) {
        continue;
      }

      tickers.push({
        symbol: `${asset.name}USDT`,
        lastPrice: String(context.markPx ?? '0'),
        volume24h: String(context.dayNtlVlm ?? '0'),
      });
    }

    await this.redisService.setJson(cacheKey, tickers, this.TICKERS_CACHE_TTL);

    return tickers;
  }

  /**
   * Hyperliquid gives the current open interest only. There is no public
   * history endpoint, so a single point is returned.
   */
  async getOpenInterest(
    _symbol: string,
    _startTime: number,
    _endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    const symbol = _symbol;
    const contexts = await this.getAssetContexts();

    const index = contexts?.universe.findIndex(
      (item) => item.name === this.toCoin(symbol) && !item.isDelisted,
    );

    if (index === undefined || index < 0) {
      return [];
    }

    const context = contexts?.contexts[index];

    if (!context) {
      return [];
    }

    const openInterest = Number(context.openInterest ?? 0);
    const price = Number(context.markPx ?? 0);

    if (!(openInterest > 0)) {
      return [];
    }

    return [
      {
        symbol,
        sumOpenInterest: String(openInterest),
        sumOpenInterestValue: String(openInterest * price),
        timestamp: Date.now(),
      },
    ];
  }

  async getFundingRate(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceFundingRate[]> {
    const data = await this.post<HyperliquidFunding[]>({
      type: 'fundingHistory',
      coin: this.toCoin(symbol),
      startTime,
      endTime,
    });

    if (!Array.isArray(data)) {
      return [];
    }

    return data
      .map((item) => ({
        symbol,
        fundingRate: String(item.fundingRate ?? '0'),
        fundingTime: Number(item.time),
      }))
      .filter(
        (item) =>
          Number.isFinite(item.fundingTime) &&
          item.fundingTime >= startTime &&
          item.fundingTime <= endTime,
      )
      .sort((a, b) => a.fundingTime - b.fundingTime);
  }

  async getLiquidationOrders(
    _symbol: string,
    _startTime: number,
    _endTime: number,
  ): Promise<BinanceLiquidationOrder[]> {
    // Hyperliquid exposes no public REST endpoint for liquidation history.
    return [];
  }

  private cachedContexts:
    | { universe: Array<{ name: string; isDelisted?: boolean }>; contexts: HyperliquidAssetContext[] }
    | undefined;

  private cachedContextsAt = 0;

  private async getAssetContexts(): Promise<
    | {
        universe: Array<{ name: string; isDelisted?: boolean }>;
        contexts: HyperliquidAssetContext[];
      }
    | undefined
  > {
    if (this.cachedContexts && Date.now() - this.cachedContextsAt < 60_000) {
      return this.cachedContexts;
    }

    const data = await this.post<[HyperliquidMeta, HyperliquidAssetContext[]]>({
      type: 'metaAndAssetCtxs',
    });

    if (!Array.isArray(data) || data.length < 2) {
      return undefined;
    }

    this.cachedContexts = { universe: data[0].universe, contexts: data[1] };
    this.cachedContextsAt = Date.now();

    return this.cachedContexts;
  }

  private toCoin(symbol: string): string {
    const upper = symbol.toUpperCase();

    for (const suffix of ['USDT', 'USDC', 'USD']) {
      if (upper.endsWith(suffix) && upper.length > suffix.length) {
        return upper.slice(0, -suffix.length);
      }
    }

    return upper;
  }

  private mapInterval(interval: string): string {
    const allowed = new Set([
      '1m',
      '3m',
      '5m',
      '15m',
      '30m',
      '1h',
      '2h',
      '4h',
      '8h',
      '12h',
      '1d',
      '3d',
      '1w',
      '1M',
    ]);

    return allowed.has(interval) ? interval : '1h';
  }
}
