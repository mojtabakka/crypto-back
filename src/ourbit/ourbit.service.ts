import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { BinanceKline } from 'src/market/dto/binance-kline.type';
import { BinanceFundingRate } from 'src/market/types/binance-funding-rate.type';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';
import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

import { RedisService } from 'src/redis/redis.service';

@Injectable()
export class OurbitService {
  private readonly logger = new Logger(OurbitService.name);

  private readonly KLINES_CACHE_TTL = 5 * 60;
  private readonly OI_CACHE_TTL = 5 * 60;
  private readonly FUNDING_CACHE_TTL = 5 * 60;
  private readonly TICKERS_CACHE_TTL = 60;

  private readonly baseUrl = 'https://futures.ourbit.com';

  constructor(private readonly redisService: RedisService) {}

  private toOurbitSymbol(symbol: string): string {
    const upper = symbol.toUpperCase();
    if (upper.includes('_')) return upper;
    for (const quote of ['USDT', 'USDC', 'USD']) {
      if (upper.endsWith(quote)) {
        return `${upper.slice(0, -quote.length)}_${quote}`;
      }
    }
    return upper;
  }

  private fromOurbitSymbol(symbol: string): string {
    return symbol.replace('_', '');
  }

  private mapInterval(interval: string): string {
    const map: Record<string, string> = {
      '1m': 'Min1',
      '5m': 'Min5',
      '15m': 'Min15',
      '30m': 'Min30',
      '1h': 'Min60',
      '4h': 'Hour4',
      '8h': 'Hour8',
      '1d': 'Day1',
      '1w': 'Week1',
      '1M': 'Month1',
    };
    return map[interval] || 'Min15';
  }

  private intervalMs(interval: string): number {
    const map: Record<string, number> = {
      '1m': 60 * 1000,
      '5m': 5 * 60 * 1000,
      '15m': 15 * 60 * 1000,
      '30m': 30 * 60 * 1000,
      '1h': 60 * 60 * 1000,
      '4h': 4 * 60 * 60 * 1000,
      '8h': 8 * 60 * 60 * 1000,
      '1d': 24 * 60 * 60 * 1000,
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
    const cacheKey = `ourbit:klines:${symbol}:${interval}:${startTime}:${endTime}`;
    const cached = await this.redisService.getJson<BinanceKline[]>(cacheKey);
    if (cached && cached.length > 0) return cached;

    const allKlines: BinanceKline[] = [];
    const ourbitSymbol = this.toOurbitSymbol(symbol);
    const ourbitInterval = this.mapInterval(interval);
    const intervalMs = this.intervalMs(interval);
    const intervalSec = Math.floor(intervalMs / 1000);

    let currentStart = Math.floor(startTime / 1000);
    const endSec = Math.floor(endTime / 1000);
    const maxPages = 10;

    for (let page = 0; page < maxPages && currentStart < endSec; page++) {
      try {
        const response = await axios.get(
          `${this.baseUrl}/api/v1/contract/kline/${ourbitSymbol}`,
          {
            params: {
              interval: ourbitInterval,
              start: currentStart,
              end: endSec,
            },
            headers: { 'User-Agent': 'Mozilla/5.0' },
            timeout: 15000,
          },
        );

        const data = response.data?.data;
        if (!data || !Array.isArray(data.time) || data.time.length === 0) break;

        const times: number[] = data.time;
        for (let i = 0; i < times.length; i++) {
          const openTime = times[i] * 1000;
          allKlines.push([
            openTime,
            String(data.open[i]),
            String(data.high[i]),
            String(data.low[i]),
            String(data.close[i]),
            String(data.vol[i] ?? 0),
            openTime + intervalMs,
            String(data.amount[i] ?? 0),
            0,
            '0',
            '0',
            '0',
          ]);
        }

        if (times.length < limit) break;
        currentStart = times[times.length - 1] + intervalSec;
      } catch (error) {
        this.logger.warn(`Ourbit klines fetch failed for ${symbol}: ${error}`);
        break;
      }
    }

    if (allKlines.length > 0) {
      await this.redisService.setJson(
        cacheKey,
        allKlines,
        this.KLINES_CACHE_TTL,
      );
    }
    return allKlines;
  }

  async getTickers(): Promise<
    Array<{ symbol: string; lastPrice: string; volume24h: string }>
  > {
    const cacheKey = 'ourbit:tickers:futures';

    const cached =
      await this.redisService.getJson<
        Array<{ symbol: string; lastPrice: string; volume24h: string }>
      >(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    try {
      const response = await axios.get(
        `${this.baseUrl}/api/v1/contract/ticker`,
        {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          timeout: 15000,
        },
      );

      const data = response.data?.data as
        | Array<{ symbol: string; lastPrice?: number; volume24?: number; amount24?: number }>
        | undefined;
      if (!Array.isArray(data)) return [];

      const tickers = data
        .filter((t) => String(t.symbol).endsWith('_USDT'))
        .map((t) => ({
          symbol: this.fromOurbitSymbol(String(t.symbol)),
          lastPrice: String(t.lastPrice ?? '0'),
          volume24h: String(t.amount24 ?? t.volume24 ?? '0'),
        }));

      await this.redisService.setJson(
        cacheKey,
        tickers,
        this.TICKERS_CACHE_TTL,
      );
      return tickers;
    } catch (error) {
      this.logger.warn(`Ourbit tickers fetch failed: ${error}`);
      return [];
    }
  }

  async getOpenInterest(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    const cacheKey = `ourbit:oi:${symbol}:${startTime}:${endTime}`;
    const cached =
      await this.redisService.getJson<BinanceOpenInterest[]>(cacheKey);
    if (cached && cached.length > 0) return cached;

    const result: BinanceOpenInterest[] = [];
    const ourbitSymbol = this.toOurbitSymbol(symbol);

    try {
      const response = await axios.get(
        `${this.baseUrl}/api/activity/contract/tradingData/overview/holding/${ourbitSymbol}`,
        {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          timeout: 15000,
        },
      );

      const details = response.data?.data?.details;
      const times: number[] = details?.times ?? [];
      const prices: number[] = details?.prices ?? [];
      const holdings: number[] = details?.holdings ?? [];

      for (let i = 0; i < times.length; i++) {
        const timestamp = Number(times[i]) * 1000;
        if (!Number.isFinite(timestamp)) continue;
        if (timestamp < startTime || timestamp > endTime) continue;

        const price = Number(prices[i] ?? 0);
        const usd = Number(holdings[i] ?? 0);
        result.push({
          symbol,
          sumOpenInterest: String(price > 0 ? usd / price : usd),
          sumOpenInterestValue: String(usd),
          timestamp,
        });
      }

      if (result.length === 0) {
        const overview = response.data?.data?.overview;
        if (overview?.holdingUSD !== undefined) {
          result.push({
            symbol,
            sumOpenInterest: String(overview.holdingCoin ?? overview.holdingUSD),
            sumOpenInterestValue: String(overview.holdingUSD),
            timestamp: Number(overview.timestamp) || Date.now(),
          });
        }
      }
    } catch (error) {
      this.logger.warn(`Ourbit open interest fetch failed for ${symbol}: ${error}`);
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
    const cacheKey = `ourbit:funding:${symbol}:${startTime}:${endTime}`;
    const cached =
      await this.redisService.getJson<BinanceFundingRate[]>(cacheKey);
    if (cached && cached.length > 0) return cached;

    const ourbitSymbol = this.toOurbitSymbol(symbol);

    try {
      const response = await axios.get(
        `${this.baseUrl}/api/v1/contract/funding_rate/history`,
        {
          params: { symbol: ourbitSymbol, page: 1 },
          headers: { 'User-Agent': 'Mozilla/5.0' },
          timeout: 15000,
        },
      );

      const list = response.data?.data?.resultList as
        | Array<{ fundingRate?: number; settleTime?: number }>
        | undefined;
      if (!Array.isArray(list) || list.length === 0) return [];

      const rates: BinanceFundingRate[] = list
        .map((item) => ({
          symbol,
          fundingRate: String(item.fundingRate ?? 0),
          fundingTime: Number(item.settleTime),
        }))
        .filter((r) => Number.isFinite(r.fundingTime));

      const inRange = rates.filter(
        (r) => r.fundingTime >= startTime && r.fundingTime <= endTime,
      );
      const result = (
        inRange.length > 0 ? inRange : rates.slice(0, 1)
      ).sort((a, b) => a.fundingTime - b.fundingTime);

      if (result.length > 0) {
        await this.redisService.setJson(
          cacheKey,
          result,
          this.FUNDING_CACHE_TTL,
        );
      }
      return result;
    } catch (error) {
      this.logger.warn(`Ourbit funding rate fetch failed for ${symbol}: ${error}`);
      return [];
    }
  }

  async getLiquidationOrders(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceLiquidationOrder[]> {
    const cacheKey = `ourbit:liq:${symbol}:${startTime}:${endTime}`;
    const cached =
      await this.redisService.getJson<BinanceLiquidationOrder[]>(cacheKey);
    if (cached && cached.length > 0) return cached;

    const ourbitSymbol = this.toOurbitSymbol(symbol);
    const orders: BinanceLiquidationOrder[] = [];

    try {
      const response = await axios.get(
        `${this.baseUrl}/api/activity/contract/tradingData/overview/liquidation/${ourbitSymbol}`,
        {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          timeout: 15000,
        },
      );

      const details = response.data?.data?.details;
      const times: number[] = details?.times ?? [];
      const prices: number[] = details?.prices ?? [];
      const longSide: number[] = details?.longSide ?? [];
      const shortSide: number[] = details?.shortSide ?? [];

      for (let i = 0; i < times.length; i++) {
        const timestamp = Number(times[i]) * 1000;
        if (!Number.isFinite(timestamp)) continue;
        if (timestamp < startTime || timestamp > endTime) continue;

        const price = Number(prices[i] ?? 0);
        if (price <= 0) continue;

        const longUsd = Number(longSide[i] ?? 0);
        const shortUsd = Number(shortSide[i] ?? 0);

        if (longUsd > 0) {
          orders.push(
            this.toLiquidationOrder(symbol, 'SELL', price, longUsd, timestamp),
          );
        }
        if (shortUsd > 0) {
          orders.push(
            this.toLiquidationOrder(symbol, 'BUY', price, shortUsd, timestamp),
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `Ourbit liquidation fetch failed for ${symbol}: ${error}`,
      );
    }

    if (orders.length > 0) {
      await this.redisService.setJson(cacheKey, orders, this.OI_CACHE_TTL);
    }
    return orders;
  }

  private toLiquidationOrder(
    symbol: string,
    side: 'BUY' | 'SELL',
    price: number,
    valueUsd: number,
    time: number,
  ): BinanceLiquidationOrder {
    const qty = valueUsd / price;
    return {
      symbol,
      side,
      price: String(price),
      origQty: String(qty),
      executedQty: String(qty),
      averagePrice: String(price),
      status: 'FILLED',
      timeInForce: 'GTC',
      type: 'LIMIT',
      clientOrderId: `ourbit-${side}-${time}`,
      lastUpdateTime: time,
    };
  }
}
