import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { BinanceKline } from 'src/market/dto/binance-kline.type';

import { BinanceFundingRate } from 'src/market/types/binance-funding-rate.type';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';

import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

import { RedisService } from 'src/redis/redis.service';

@Injectable()
export class OkxService {
  private readonly logger = new Logger(OkxService.name);

  private readonly FUNDING_CACHE_TTL = 7 * 24 * 60 * 60;
  private readonly KLINES_CACHE_TTL = 5 * 60;
  private readonly OI_CACHE_TTL = 5 * 60;

  private readonly baseUrl = 'https://www.okx.com';

  constructor(private readonly redisService: RedisService) {}

  async getKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 100,
  ): Promise<BinanceKline[]> {
    return this.getFuturesKlines(symbol, interval, startTime, endTime, limit);
  }

  async getFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 100,
  ): Promise<BinanceKline[]> {
    const cacheKey = `okx:klines:${symbol}:${interval}:${startTime}:${endTime}`;

    const cached = await this.redisService.getJson<BinanceKline[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const allKlines: BinanceKline[] = [];
    const pageLimit = Math.min(limit, 300);

    const okxInterval = this.mapInterval(interval);
    const instId = symbol.replace('USDT', '-USDT-SWAP');

    // OKX pagination: `after` returns candles OLDER than the given ts and
    // responses are newest-first, so walk backwards from endTime to startTime.
    let cursor = endTime;

    while (cursor > startTime) {
      try {
        const response = await axios.get(
          `${this.baseUrl}/api/v5/market/candles`,
          {
            params: {
              instId,
              bar: okxInterval,
              after: cursor,
              limit: pageLimit,
            },
            headers: {
              'User-Agent': 'Mozilla/5.0',
            },
          },
        );

        const data = response.data?.data;
        if (!data || data.length === 0) break;

        for (const item of data) {
          allKlines.push([
            Number(item[0]),
            item[1],
            item[2],
            item[3],
            item[4],
            item[5],
            Number(item[0]) + this.getIntervalMs(interval),
            item[6],
            0,
            item[7],
            item[8],
            '0',
          ]);
        }

        const oldestTimestamp = Number(data[data.length - 1][0]);
        if (data.length < pageLimit) break;
        cursor = oldestTimestamp;
      } catch (error) {
        this.logger.warn(`OKX klines fetch failed for ${symbol}: ${error}`);
        break;
      }
    }

    allKlines.sort((a, b) => a[0] - b[0]);

    await this.redisService.setJson(cacheKey, allKlines, this.KLINES_CACHE_TTL);
    return allKlines;
  }

  async getOpenInterest(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    const cacheKey = `okx:oi:${symbol}:${startTime}:${endTime}`;

    const cached =
      await this.redisService.getJson<BinanceOpenInterest[]>(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    const allData: BinanceOpenInterest[] = [];
    const ccy = symbol.replace('USDT', '');

    // OKX public open-interest is a single snapshot; rubik provides history.
    try {
      const response = await axios.get(
        `${this.baseUrl}/api/v5/rubik/stat/contracts/open-interest-volume`,
        {
          params: {
            ccy,
            period: '5m',
          },
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
          timeout: 15000,
        },
      );

      const data = response.data?.data as
        | Array<[string, string, string]>
        | undefined;
      if (Array.isArray(data)) {
        for (const item of data) {
          const timestamp = Number(item[0]);
          if (timestamp < startTime || timestamp > endTime) {
            continue;
          }

          allData.push({
            symbol,
            sumOpenInterest: item[1],
            sumOpenInterestValue: item[1],
            timestamp,
          });
        }
      }
    } catch (error) {
      this.logger.warn(
        `OKX open interest fetch failed for ${symbol}: ${error}`,
      );
    }

    allData.sort((a, b) => Number(a.timestamp) - Number(b.timestamp));

    await this.redisService.setJson(cacheKey, allData, this.OI_CACHE_TTL);
    return allData;
  }

  async getFundingRate(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceFundingRate[]> {
    const apiData: BinanceFundingRate[] = [];
    const instId = symbol.replace('USDT', '-USDT-SWAP');

    try {
      const response = await axios.get(
        `${this.baseUrl}/api/v5/public/funding-rate`,
        {
          params: {
            instType: 'SWAP',
            instId,
          },
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
        },
      );

      const data = response.data?.data;
      if (data) {
        for (const item of data) {
          const fundingRate: BinanceFundingRate = {
            symbol,
            fundingRate: item.fundingRate,
            fundingTime: Number(item.fundingTime),
          };
          apiData.push(fundingRate);

          const cacheKey = `okx:funding:${symbol}:${item.fundingTime}`;
          await this.redisService.setJson(
            cacheKey,
            fundingRate,
            this.FUNDING_CACHE_TTL,
          );
        }
      }
    } catch (error) {
      this.logger.warn(`OKX funding rate fetch failed for ${symbol}: ${error}`);
    }

    const redisData: BinanceFundingRate[] = [];
    const step = 8 * 60 * 60 * 1000;

    for (let t = startTime; t <= endTime; t += step) {
      const cacheKey = `okx:funding:${symbol}:${t}`;
      const cached =
        await this.redisService.getJson<BinanceFundingRate>(cacheKey);
      if (cached) {
        redisData.push(cached);
      }
    }

    const merged = new Map<number, BinanceFundingRate>();
    for (const item of apiData) {
      merged.set(item.fundingTime, item);
    }
    for (const item of redisData) {
      if (!merged.has(item.fundingTime)) {
        merged.set(item.fundingTime, item);
      }
    }

    return Array.from(merged.values()).sort(
      (a, b) => a.fundingTime - b.fundingTime,
    );
  }

  async getLiquidationOrders(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceLiquidationOrder[]> {
    try {
      const instId = symbol.replace('USDT', '-USDT-SWAP');
      const instFamily = symbol.replace('USDT', '-USDT');

      const response = await axios.get(
        `${this.baseUrl}/api/v5/public/liquidation-orders`,
        {
          params: {
            instType: 'SWAP',
            instFamily,
            state: 'filled',
            limit: '100',
          },
          headers: {
            'User-Agent': 'Mozilla/5.0',
          },
        },
      );

      const data = response.data?.data;
      if (!data || data.length === 0) return [];

      const orders: BinanceLiquidationOrder[] = [];
      for (const item of data) {
        if (item.instId && item.instId !== instId) continue;
        const details = item.details;
        if (details && details.length > 0) {
          for (const detail of details) {
            const ts = Number(detail.ts);
            if (!Number.isFinite(ts) || ts < startTime || ts > endTime) {
              continue;
            }
            orders.push({
              symbol,
              side: detail.side === 'buy' ? 'BUY' : 'SELL',
              price: detail.bkPx,
              origQty: detail.sz,
              executedQty: detail.sz,
              averagePrice: detail.bkPx,
              status: 'FILLED',
              timeInForce: 'GTC',
              type: 'MARKET',
              clientOrderId: `okx-${detail.ts}`,
              lastUpdateTime: ts,
            });
          }
        }
      }

      return orders;
    } catch (error) {
      this.logger.debug(`OKX liquidation fetch failed for ${symbol}: ${error}`);
      return [];
    }
  }

  private mapInterval(interval: string): string {
    const map: Record<string, string> = {
      '1m': '1m',
      '3m': '3m',
      '5m': '5m',
      '15m': '15m',
      '30m': '30m',
      '1h': '1H',
      '2h': '2H',
      '4h': '4H',
      '6h': '6H',
      '12h': '12H',
      '1d': '1D',
      '3d': '3D',
      '1w': '1W',
    };
    return map[interval] || interval;
  }

  async getTickers(): Promise<
    Array<{ symbol: string; lastPrice: string; volume24h: string }>
  > {
    const cacheKey = 'okx:tickers:swap';

    const cached =
      await this.redisService.getJson<
        Array<{ symbol: string; lastPrice: string; volume24h: string }>
      >(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    try {
      const response = await axios.get(`${this.baseUrl}/api/v5/market/tickers`, {
        params: { instType: 'SWAP' },
        headers: {
          'User-Agent': 'Mozilla/5.0',
        },
        timeout: 15000,
      });

      const data = response.data?.data as
        | Array<{
            instId: string;
            last: string;
            vol24h?: string;
            volCcy24h?: string;
          }>
        | undefined;
      if (!Array.isArray(data)) return [];

      const tickers = data
        .filter((t) => String(t.instId).endsWith('-USDT-SWAP'))
        .map((t) => ({
          symbol: String(t.instId).replace('-USDT-SWAP', 'USDT'),
          lastPrice: String(t.last ?? '0'),
          volume24h: String(t.volCcy24h ?? t.vol24h ?? '0'),
        }));

      await this.redisService.setJson(cacheKey, tickers, 60);
      return tickers;
    } catch (error) {
      this.logger.warn(`OKX tickers fetch failed: ${error}`);
      return [];
    }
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
