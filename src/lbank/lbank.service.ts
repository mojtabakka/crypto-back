import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { BinanceKline } from 'src/market/dto/binance-kline.type';
import { BinanceFundingRate } from 'src/market/types/binance-funding-rate.type';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';
import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

import { RedisService } from 'src/redis/redis.service';

interface LbankTickerRaw {
  s: string;
  t?: string;
  c?: string;
  v?: string;
  u?: string;
  m?: string;
  oi?: string;
  f?: string;
  n?: string;
}

@Injectable()
export class LbankService {
  private readonly logger = new Logger(LbankService.name);

  private readonly KLINES_CACHE_TTL = 5 * 60;
  private readonly OI_CACHE_TTL = 5 * 60;
  private readonly FUNDING_CACHE_TTL = 5 * 60;
  private readonly TICKERS_CACHE_TTL = 60;

  private readonly baseUrl = 'https://openapi.lbank.com';

  constructor(private readonly redisService: RedisService) {}

  private headers() {
    return {
      'Content-Type': 'application/json',
      'ex-timestamp': (BigInt(Date.now()) * 1_000_000n).toString(),
      'User-Agent': 'Mozilla/5.0',
    };
  }

  private post<T>(path: string, body: Record<string, unknown>) {
    return axios.post<T>(`${this.baseUrl}${path}`, body, {
      headers: this.headers(),
      timeout: 20000,
    });
  }

  private toLbankSymbol(symbol: string): string {
    const upper = symbol.toUpperCase();
    if (upper.endsWith('-SWAP-USDT')) return upper.replace('-SWAP-USDT', 'USDT');
    return upper.replace(/[-_]/g, '');
  }

  private mapInterval(interval: string): string {
    const map: Record<string, string> = {
      '1m': '1m',
      '3m': '3m',
      '5m': '5m',
      '15m': '15m',
      '30m': '30m',
      '1h': '1h',
      '2h': '2h',
      '4h': '4h',
      '6h': '6h',
      '8h': '8h',
      '12h': '12h',
      '1d': '1d',
      '1w': '1w',
      '1M': '1o',
    };
    return map[interval] || interval;
  }

  private intervalMs(interval: string): number {
    const map: Record<string, number> = {
      '1m': 60 * 1000,
      '3m': 3 * 60 * 1000,
      '5m': 5 * 60 * 1000,
      '15m': 15 * 60 * 1000,
      '30m': 30 * 60 * 1000,
      '1h': 60 * 60 * 1000,
      '2h': 2 * 60 * 60 * 1000,
      '4h': 4 * 60 * 60 * 1000,
      '6h': 6 * 60 * 60 * 1000,
      '8h': 8 * 60 * 60 * 1000,
      '12h': 12 * 60 * 60 * 1000,
      '1d': 24 * 60 * 60 * 1000,
      '3d': 3 * 24 * 60 * 60 * 1000,
      '1w': 7 * 24 * 60 * 60 * 1000,
      '1M': 30 * 24 * 60 * 60 * 1000,
    };
    return map[interval] || 15 * 60 * 1000;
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

  async getFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
  ): Promise<BinanceKline[]> {
    const cacheKey = `lbank:klines:${symbol}:${interval}:${startTime}:${endTime}`;
    const cached = await this.redisService.getJson<BinanceKline[]>(cacheKey);
    if (cached && cached.length > 0) return cached;

    let klines: BinanceKline[];

    // LBank has no 3d granularity; build it from daily candles.
    if (interval === '3d') {
      const daily = await this.fetchKlines(
        symbol,
        '1d',
        startTime - 3 * 24 * 60 * 60 * 1000,
        endTime,
      );
      klines = this.aggregate(daily, 3, 3 * 24 * 60 * 60 * 1000).filter(
        (k) => k[0] >= startTime && k[0] <= endTime,
      );
    } else {
      klines = await this.fetchKlines(symbol, interval, startTime, endTime);
    }

    if (klines.length > 0) {
      await this.redisService.setJson(cacheKey, klines, this.KLINES_CACHE_TTL);
    }
    return klines;
  }

  private async fetchKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceKline[]> {
    const lbankSymbol = this.toLbankSymbol(symbol);
    const lbankInterval = this.mapInterval(interval);
    const candleMs = this.intervalMs(interval);
    const pageLimit = 1000;
    const maxPages = 10;

    const all: BinanceKline[] = [];
    let currentStart = startTime;

    for (let page = 0; page < maxPages && currentStart <= endTime; page++) {
      try {
        const response = await this.post<{
          data?: {
            list?: Array<{
              timestamp: string;
              open: string;
              high: string;
              low: string;
              close: string;
              qty: string;
              amount: string;
            }>;
          };
        }>('/api/v3/market/kline', {
          category: 'linear',
          symbol: lbankSymbol,
          interval: lbankInterval,
          startTime: currentStart,
          limit: pageLimit,
        });

        const list = response.data?.data?.list;
        if (!Array.isArray(list) || list.length === 0) break;

        for (const item of list) {
          const openTime = Number(item.timestamp);
          all.push([
            openTime,
            String(item.open),
            String(item.high),
            String(item.low),
            String(item.close),
            String(item.qty ?? 0),
            openTime + candleMs,
            String(item.amount ?? 0),
            0,
            '0',
            '0',
            '0',
          ]);
        }

        const lastTs = Number(list[list.length - 1].timestamp);
        if (lastTs >= endTime || list.length < pageLimit) break;
        currentStart = lastTs + candleMs;
      } catch (error) {
        this.logger.warn(`LBank klines fetch failed for ${symbol}: ${error}`);
        break;
      }
    }

    const sorted = all
      .filter((k) => k[0] >= startTime && k[0] <= endTime)
      .sort((a, b) => a[0] - b[0]);

    const deduped: BinanceKline[] = [];
    for (const k of sorted) {
      if (deduped.length === 0 || k[0] > deduped[deduped.length - 1][0]) {
        deduped.push(k);
      }
    }
    return deduped;
  }

  private aggregate(
    klines: BinanceKline[],
    groupSize: number,
    candleMs: number,
  ): BinanceKline[] {
    const remainder = klines.length % groupSize;
    const aligned = remainder > 0 ? klines.slice(remainder) : klines;
    const result: BinanceKline[] = [];

    for (let i = 0; i < aligned.length; i += groupSize) {
      const group = aligned.slice(i, i + groupSize);
      if (group.length === 0) continue;
      const first = group[0];
      const last = group[group.length - 1];
      let high = -Infinity;
      let low = Infinity;
      let volume = 0;
      let quoteVolume = 0;
      for (const k of group) {
        high = Math.max(high, Number(k[2]));
        low = Math.min(low, Number(k[3]));
        volume += Number(k[5]);
        quoteVolume += Number(k[7]);
      }
      const openTime = first[0];
      result.push([
        openTime,
        first[1],
        String(high),
        String(low),
        last[4],
        String(volume),
        openTime + candleMs,
        String(quoteVolume),
        0,
        '0',
        '0',
        '0',
      ]);
    }
    return result;
  }

  async getTickers(): Promise<
    Array<{ symbol: string; lastPrice: string; volume24h: string }>
  > {
    const cacheKey = 'lbank:tickers:futures';

    const cached =
      await this.redisService.getJson<
        Array<{ symbol: string; lastPrice: string; volume24h: string }>
      >(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    try {
      const list = await this.fetchTickersRaw();
      const tickers = list
        .filter((t) => String(t.s).endsWith('USDT'))
        .map((t) => ({
          symbol: String(t.s),
          lastPrice: String(t.c ?? '0'),
          volume24h: String(t.u ?? t.v ?? '0'),
        }));

      await this.redisService.setJson(
        cacheKey,
        tickers,
        this.TICKERS_CACHE_TTL,
      );
      return tickers;
    } catch (error) {
      this.logger.warn(`LBank tickers fetch failed: ${error}`);
      return [];
    }
  }

  private async fetchTickersRaw(): Promise<LbankTickerRaw[]> {
    const cacheKey = 'lbank:tickers:raw';
    const cached =
      await this.redisService.getJson<LbankTickerRaw[]>(cacheKey);
    if (cached && cached.length > 0) return cached;

    const response = await this.post<{
      data?: { list?: LbankTickerRaw[] };
    }>('/api/v3/market/tickers-full', {
      category: 'linear',
    });

    const list = response.data?.data?.list;
    if (!Array.isArray(list)) return [];

    await this.redisService.setJson(cacheKey, list, this.TICKERS_CACHE_TTL);
    return list;
  }

  async getOpenInterest(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    const cacheKey = `lbank:oi:${symbol}:${startTime}:${endTime}`;
    const cached =
      await this.redisService.getJson<BinanceOpenInterest[]>(cacheKey);
    if (cached && cached.length > 0) return cached;

    const result: BinanceOpenInterest[] = [];

    try {
      const list = await this.fetchTickersRaw();
      const lbankSymbol = this.toLbankSymbol(symbol);
      const ticker = list.find((t) => t.s === lbankSymbol);

      if (ticker && ticker.oi !== undefined && ticker.oi !== '') {
        const oi = Number(ticker.oi);
        const price = Number(ticker.m ?? ticker.c ?? 0);
        result.push({
          symbol,
          sumOpenInterest: String(oi),
          sumOpenInterestValue: String(price > 0 ? oi * price : 0),
          timestamp: Number(ticker.t) || Date.now(),
        });
      }
    } catch (error) {
      this.logger.warn(`LBank open interest fetch failed for ${symbol}: ${error}`);
    }

    if (result.length > 0) {
      await this.redisService.setJson(cacheKey, result, this.OI_CACHE_TTL);
    }
    return result;
  }

  async getFundingRate(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceFundingRate[]> {
    const cacheKey = `lbank:funding:${symbol}:${startTime}:${endTime}`;
    const cached =
      await this.redisService.getJson<BinanceFundingRate[]>(cacheKey);
    if (cached && cached.length > 0) return cached;

    try {
      const response = await this.post<{
        data?: {
          list?: Array<{ capitalRate?: string; fdRtTime?: string }>;
        };
      }>('/api/v3/market/funding-history', {
        symbol: this.toLbankSymbol(symbol),
        startTimeMs: startTime,
        endTimeMs: endTime,
        pageIndex: 1,
        size: 100,
      });

      const list = response.data?.data?.list;
      if (!Array.isArray(list)) return [];

      const rates: BinanceFundingRate[] = list
        .map((item) => ({
          symbol,
          fundingRate: String(item.capitalRate ?? '0'),
          fundingTime: Number(item.fdRtTime),
        }))
        .filter(
          (r) =>
            Number.isFinite(r.fundingTime) &&
            r.fundingTime >= startTime &&
            r.fundingTime <= endTime,
        )
        .sort((a, b) => a.fundingTime - b.fundingTime);

      if (rates.length > 0) {
        await this.redisService.setJson(
          cacheKey,
          rates,
          this.FUNDING_CACHE_TTL,
        );
      }
      return rates;
    } catch (error) {
      this.logger.warn(`LBank funding rate fetch failed for ${symbol}: ${error}`);
      return [];
    }
  }

  async getLiquidationOrders(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceLiquidationOrder[]> {
    // LBank exposes no public liquidation-orders endpoint.
    return [];
  }
}
