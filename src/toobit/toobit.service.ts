import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { BinanceKline } from 'src/market/dto/binance-kline.type';

import { BinanceFundingRate } from 'src/market/types/binance-funding-rate.type';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';

import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

import { RedisService } from 'src/redis/redis.service';

@Injectable()
export class ToobitService {
  private readonly logger = new Logger(ToobitService.name);

  private readonly KLINES_CACHE_TTL = 5 * 60;
  private readonly OI_CACHE_TTL = 5 * 60;
  private readonly TICKERS_CACHE_TTL = 60;

  private readonly baseUrl = 'https://api.toobit.com';

  constructor(private readonly redisService: RedisService) {}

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
    const cacheKey = `toobit:klines:${symbol}:${interval}:${startTime}:${endTime}`;

    const cached = await this.redisService.getJson<BinanceKline[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const allKlines: BinanceKline[] = [];
    let currentStartTime = startTime;

    const toobitInterval = this.mapInterval(interval);
    const toobitSymbol = this.toToobitSymbol(symbol);

    while (currentStartTime < endTime) {
      try {
        const response = await axios.get(`${this.baseUrl}/quote/v1/klines`, {
          params: {
            symbol: toobitSymbol,
            interval: toobitInterval,
            startTime: currentStartTime,
            endTime,
            limit,
          },
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
        });

        const data = Array.isArray(response.data)
          ? response.data
          : (response.data?.data ?? response.data?.result ?? []);
        if (!data || data.length === 0) break;

        for (const item of data) {
          const openTime = Number(item[0]);
          allKlines.push([
            openTime,
            item[1],
            item[2],
            item[3],
            item[4],
            item[5],
            openTime + this.getIntervalMs(interval),
            item[7] ?? '0',
            Number(item[8] ?? 0),
            item[9] ?? '0',
            item[10] ?? '0',
            '0',
          ]);
        }

        const lastTimestamp = Number(data[data.length - 1][0]);
        currentStartTime = lastTimestamp + 1;

        if (data.length < limit) break;
      } catch (error) {
        if (axios.isAxiosError(error)) {
          if (error.response?.status === 403) {
            this.logger.warn(
              `Toobit klines: symbol ${symbol} not available (403)`,
            );
          } else if (error.response?.status === 404) {
            this.logger.debug(`Toobit klines: no data for ${symbol} (404)`);
          } else {
            this.logger.warn(
              `Toobit klines fetch failed for ${symbol}: ${error}`,
            );
          }
        } else {
          this.logger.warn(
            `Toobit klines fetch failed for ${symbol}: ${error}`,
          );
        }
        break;
      }
    }

    await this.redisService.setJson(cacheKey, allKlines, this.KLINES_CACHE_TTL);
    return allKlines;
  }

  async getTickers(): Promise<
    Array<{ symbol: string; lastPrice: string; volume24h: string }>
  > {
    const cacheKey = 'toobit:tickers:futures';

    const cached =
      await this.redisService.getJson<
        Array<{ symbol: string; lastPrice: string; volume24h: string }>
      >(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    try {
      const response = await axios.get(
        `${this.baseUrl}/quote/v1/contract/ticker/24hr`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
        },
      );

      const result = Array.isArray(response.data)
        ? response.data
        : (response.data?.data ?? response.data?.result);
      if (!Array.isArray(result)) return [];

      const tickers = result
        .filter((t: Record<string, string>) =>
          String(t.s ?? '').endsWith('-SWAP-USDT'),
        )
        .map((t: Record<string, string>) => ({
          symbol: this.fromToobitSymbol(String(t.s)),
          lastPrice: String(t.c ?? '0'),
          volume24h: String(t.qv ?? t.v ?? '0'),
        }));

      await this.redisService.setJson(cacheKey, tickers, this.TICKERS_CACHE_TTL);
      return tickers;
    } catch (error) {
      this.logger.warn(`Toobit tickers fetch failed: ${error}`);
      return [];
    }
  }

  async getOpenInterest(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    const cacheKey = `toobit:oi:${symbol}:${startTime}:${endTime}`;

    const cached =
      await this.redisService.getJson<BinanceOpenInterest[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const allData: BinanceOpenInterest[] = [];

    try {
      const response = await axios.get(
        `${this.baseUrl}/quote/v1/openInterest`,
        {
          params: {
            symbol: this.toToobitSymbol(symbol),
          },
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
        },
      );

      const list = response.data?.openInterestList as
        | Array<{ size?: string; symbol?: string }>
        | undefined;
      if (Array.isArray(list)) {
        for (const item of list) {
          allData.push({
            symbol,
            sumOpenInterest: String(item.size ?? '0'),
            sumOpenInterestValue: '0',
            timestamp: Date.now(),
          });
        }
      }
    } catch (error) {
      this.logger.warn(`Toobit open interest fetch failed for ${symbol}: ${error}`);
    }

    await this.redisService.setJson(cacheKey, allData, this.OI_CACHE_TTL);
    return allData;
  }

  async getFundingRate(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceFundingRate[]> {
    const toobitSymbol = this.toToobitSymbol(symbol);

    try {
      const response = await axios.get(
        `${this.baseUrl}/api/v1/futures/historyFundingRate`,
        {
          params: {
            symbol: toobitSymbol,
            limit: 1000,
          },
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
        },
      );

      const result = Array.isArray(response.data)
        ? response.data
        : (response.data?.data ?? response.data?.result);
      if (!Array.isArray(result)) return [];

      const rates: BinanceFundingRate[] = result
        .map((item: Record<string, string>) => ({
          symbol,
          fundingRate: String(item.settleRate ?? '0'),
          fundingTime: Number(item.settleTime),
        }))
        .filter(
          (r) =>
            Number.isFinite(r.fundingTime) &&
            r.fundingTime >= startTime &&
            r.fundingTime <= endTime,
        );

      return rates.sort((a, b) => a.fundingTime - b.fundingTime);
    } catch (error) {
      this.logger.warn(
        `Toobit funding rate fetch failed for ${symbol}: ${error}`,
      );
      return [];
    }
  }

  async getLiquidationOrders(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceLiquidationOrder[]> {
    // Toobit exposes no public REST endpoint for liquidation orders.
    return [];
  }

  private toToobitSymbol(symbol: string): string {
    const upper = symbol.toUpperCase();
    if (upper.endsWith('-SWAP-USDT')) return upper;
    if (upper.endsWith('USDT')) return `${upper.slice(0, -4)}-SWAP-USDT`;
    return `${upper}-SWAP-USDT`;
  }

  private fromToobitSymbol(symbol: string): string {
    return symbol.replace('-SWAP-USDT', 'USDT');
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
      '3d': '3d',
      '1w': '1w',
    };
    return map[interval] || interval;
  }

  private getIntervalMs(interval: string): number {
    const map: Record<string, number> = {
      '1m': 1 * 60 * 1000,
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
    };
    return map[interval] || 60 * 60 * 1000;
  }
}
