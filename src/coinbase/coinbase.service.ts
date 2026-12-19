import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { BinanceKline } from 'src/market/dto/binance-kline.type';

import { BinanceFundingRate } from 'src/market/types/binance-funding-rate.type';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';

import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

import { RedisService } from 'src/redis/redis.service';

interface CoinbaseProduct {
  product_id: string;
  price: string;
  volume_24h: string;
  status: string;
}

interface CoinbaseCandle {
  start: string;
  low: string;
  high: string;
  open: string;
  close: string;
  volume: string;
}

/** Coinbase Advanced Trade granularity names. */
const GRANULARITY_MS: Record<string, number> = {
  ONE_MINUTE: 60 * 1000,
  FIVE_MINUTE: 5 * 60 * 1000,
  FIFTEEN_MINUTE: 15 * 60 * 1000,
  THIRTY_MINUTE: 30 * 60 * 1000,
  ONE_HOUR: 60 * 60 * 1000,
  TWO_HOUR: 2 * 60 * 60 * 1000,
  SIX_HOUR: 6 * 60 * 60 * 1000,
  ONE_DAY: 24 * 60 * 60 * 1000,
};

@Injectable()
export class CoinbaseService {
  private readonly logger = new Logger(CoinbaseService.name);

  private readonly KLINES_CACHE_TTL = 5 * 60;
  private readonly TICKERS_CACHE_TTL = 60;

  private readonly baseUrl = 'https://api.coinbase.com/api/v3/brokerage/market';

  /**
   * One call must cover fewer than 350 candles, so the range is split
   * into chunks of this size.
   */
  private readonly MAX_CANDLES_PER_CALL = 340;

  constructor(private readonly redisService: RedisService) {}

  async getFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
  ): Promise<BinanceKline[]> {
    const cacheKey = `coinbase:klines:${symbol}:${interval}:${startTime}:${endTime}:${limit}`;

    const cached = await this.redisService.getJson<BinanceKline[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const intervalMs = this.getIntervalMs(interval);
    const source = this.resolveSource(interval);

    // Coinbase has no 4h candle, so 4h is built from 2h rows and so on.
    const effectiveStart = Math.max(startTime, endTime - limit * intervalMs);

    const rows: CoinbaseCandle[] = [];

    let cursor = effectiveStart;

    while (cursor < endTime && rows.length < limit * source.factor) {
      const batch = await this.fetchCandles(
        symbol,
        source.granularity,
        cursor,
        endTime,
      );

      if (batch.length === 0) {
        break;
      }

      rows.push(...batch);

      const lastStart = Number(batch[batch.length - 1].start) * 1000;

      if (lastStart <= cursor) {
        break;
      }

      cursor = lastStart + 1;


    }

    // Chunks may share an edge candle, so drop repeats by start time.
    const unique = new Map<number, CoinbaseCandle>();

    for (const row of rows) {
      unique.set(Number(row.start), row);
    }

    const klines = this.aggregate(
      Array.from(unique.values()).sort(
        (a, b) => Number(a.start) - Number(b.start),
      ),
      intervalMs,
      source.factor,
      limit,
    );

    await this.redisService.setJson(cacheKey, klines, this.KLINES_CACHE_TTL);

    return klines;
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

  private async fetchCandles(
    symbol: string,
    granularity: string,
    startTime: number,
    endTime: number,
  ): Promise<CoinbaseCandle[]> {
    const granularityMs = GRANULARITY_MS[granularity] ?? 60 * 60 * 1000;
    const chunkEnd = Math.min(
      endTime,
      startTime + granularityMs * this.MAX_CANDLES_PER_CALL,
    );

    try {
      const response = await axios.get<{ candles: CoinbaseCandle[] }>(
        `${this.baseUrl}/products/${this.toProductId(symbol)}/candles`,
        {
          params: {
            granularity,
            start: Math.floor(startTime / 1000),
            end: Math.floor(chunkEnd / 1000),
          },
          timeout: 15000,
        },
      );

      const candles = response.data?.candles ?? [];

      // The endpoint answers newest first.
      return [...candles].sort((a, b) => Number(a.start) - Number(b.start));
    } catch (error) {
      this.logger.warn(
        `Coinbase candles fetch failed for ${symbol} (${granularity}): ${error}`,
      );

      return [];
    }
  }

  private aggregate(
    rows: CoinbaseCandle[],
    intervalMs: number,
    factor: number,
    limit: number,
  ): BinanceKline[] {
    if (rows.length === 0) {
      return [];
    }

    if (factor === 1) {
      return rows.slice(-limit).map((row) => this.toKline(row, intervalMs));
    }

    const buckets = new Map<number, CoinbaseCandle[]>();

    for (const row of rows) {
      const time = Number(row.start) * 1000;
      const bucket = Math.floor(time / intervalMs) * intervalMs;

      const list = buckets.get(bucket);

      if (list) {
        list.push(row);
      } else {
        buckets.set(bucket, [row]);
      }
    }

    const klines: BinanceKline[] = [];

    for (const [bucket, list] of Array.from(buckets.entries()).sort(
      (a, b) => a[0] - b[0],
    )) {
      const open = Number(list[0].open);
      const close = Number(list[list.length - 1].close);
      const high = Math.max(...list.map((item) => Number(item.high)));
      const low = Math.min(...list.map((item) => Number(item.low)));
      const volume = list.reduce((total, item) => total + Number(item.volume), 0);

      klines.push(
        this.buildKline(bucket, open, high, low, close, volume, intervalMs),
      );
    }

    return klines.slice(-limit);
  }

  private toKline(row: CoinbaseCandle, intervalMs: number): BinanceKline {
    return this.buildKline(
      Number(row.start) * 1000,
      Number(row.open),
      Number(row.high),
      Number(row.low),
      Number(row.close),
      Number(row.volume),
      intervalMs,
    );
  }

  private buildKline(
    openTime: number,
    open: number,
    high: number,
    low: number,
    close: number,
    volume: number,
    intervalMs: number,
  ): BinanceKline {
    return [
      openTime,
      String(open),
      String(high),
      String(low),
      String(close),
      String(volume),
      openTime + intervalMs,
      String(volume * close),
      0,
      '0',
      '0',
      '0',
    ] as unknown as BinanceKline;
  }

  async getTickers(): Promise<
    Array<{ symbol: string; lastPrice: string; volume24h: string }>
  > {
    const cacheKey = 'coinbase:tickers';

    const cached =
      await this.redisService.getJson<
        Array<{ symbol: string; lastPrice: string; volume24h: string }>
      >(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    try {
      const response = await axios.get<{ products: CoinbaseProduct[] }>(
        `${this.baseUrl}/products`,
        { params: { limit: 1000 }, timeout: 15000 },
      );

      const products = response.data?.products ?? [];

      const tickers = products
        .filter(
          (product) =>
            product.status !== 'offline' &&
            /-USDT?$/.test(product.product_id),
        )
        .map((product) => ({
          // Other services use the "BTCUSDT" shape, so keep it here too.
          symbol: `${product.product_id.split('-')[0].toUpperCase()}USDT`,
          lastPrice: String(product.price ?? '0'),
          volume24h: String(
            Number(product.volume_24h ?? 0) * Number(product.price ?? 0),
          ),
        }));

      await this.redisService.setJson(cacheKey, tickers, this.TICKERS_CACHE_TTL);

      return tickers;
    } catch (error) {
      this.logger.warn(`Coinbase tickers fetch failed: ${error}`);

      return [];
    }
  }

  /**
   * Coinbase gives no public open interest for its futures.
   */
  async getOpenInterest(
    _symbol: string,
    _startTime: number,
    _endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    return [];
  }

  /**
   * Coinbase US futures have no public funding rate endpoint.
   */
  async getFundingRate(
    _symbol: string,
    _startTime: number,
    _endTime: number,
  ): Promise<BinanceFundingRate[]> {
    return [];
  }

  async getLiquidationOrders(
    _symbol: string,
    _startTime: number,
    _endTime: number,
  ): Promise<BinanceLiquidationOrder[]> {
    return [];
  }

  /**
   * "BTCUSDT" becomes "BTC-USD". The USDT and USDC markets are thin, so
   * the USD market is used for price.
   */
  private toProductId(symbol: string): string {
    const upper = symbol.toUpperCase();

    for (const suffix of ['USDT', 'USDC', 'USD']) {
      if (upper.endsWith(suffix) && upper.length > suffix.length) {
        return `${upper.slice(0, -suffix.length)}-USD`;
      }
    }

    return upper.includes('-') ? upper : `${upper}-USD`;
  }

  private resolveSource(interval: string): {
    granularity: string;
    factor: number;
  } {
    switch (interval) {
      case '1m':
        return { granularity: 'ONE_MINUTE', factor: 1 };
      case '5m':
        return { granularity: 'FIVE_MINUTE', factor: 1 };
      case '15m':
        return { granularity: 'FIFTEEN_MINUTE', factor: 1 };
      case '30m':
        return { granularity: 'THIRTY_MINUTE', factor: 1 };
      case '1h':
        return { granularity: 'ONE_HOUR', factor: 1 };
      case '2h':
        return { granularity: 'TWO_HOUR', factor: 1 };
      case '4h':
        return { granularity: 'TWO_HOUR', factor: 2 };
      case '6h':
        return { granularity: 'SIX_HOUR', factor: 1 };
      case '12h':
        return { granularity: 'SIX_HOUR', factor: 2 };
      case '1d':
        return { granularity: 'ONE_DAY', factor: 1 };
      case '3d':
        return { granularity: 'ONE_DAY', factor: 3 };
      case '1w':
        return { granularity: 'ONE_DAY', factor: 7 };
      default:
        return { granularity: 'ONE_HOUR', factor: 1 };
    }
  }

  private getIntervalMs(interval: string): number {
    const map: Record<string, number> = {
      '1m': 60 * 1000,
      '5m': 5 * 60 * 1000,
      '15m': 15 * 60 * 1000,
      '30m': 30 * 60 * 1000,
      '1h': 60 * 60 * 1000,
      '2h': 2 * 60 * 60 * 1000,
      '4h': 4 * 60 * 60 * 1000,
      '6h': 6 * 60 * 60 * 1000,
      '12h': 12 * 60 * 60 * 1000,
      '1d': 24 * 60 * 60 * 1000,
      '3d': 3 * 24 * 60 * 60 * 1000,
      '1w': 7 * 24 * 60 * 60 * 1000,
    };

    return map[interval] ?? 60 * 60 * 1000;
  }
}
