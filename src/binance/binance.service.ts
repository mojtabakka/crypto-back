import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import axios from 'axios';

import { sleep } from 'src/common/utils/sleep';

import { BinanceKline } from 'src/market/dto/binance-kline.type';

import { BinanceFundingRate } from 'src/market/types/binance-funding-rate.type';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';

import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

import { RedisService } from 'src/redis/redis.service';

import { OpenInterestSnapshotEntity } from 'src/open-interest-history/entities/open-interest-snapshot.entity';

// ==========================================
// Service
// ==========================================

@Injectable()
export class BinanceService {
  private readonly logger = new Logger(BinanceService.name);

  // Cache TTLs
  private readonly FUNDING_CACHE_TTL = 7 * 24 * 60 * 60; // 7 days
  private readonly KLINES_CACHE_TTL = 5 * 60; // 5 minutes
  private readonly OI_CACHE_TTL = 5 * 60; // 5 minutes
  private readonly TICKERS_CACHE_TTL = 60; // 1 minute

  // Rate limiting: be conservative to avoid Binance IP bans.
  // 1200 requests per minute keeps us well under the 2400 weight/min limit
  // and leaves headroom for the futures forceOrders / OI endpoints.
  private readonly MAX_REQUESTS_PER_MINUTE = 1200;
  private readonly REQUEST_INTERVAL_MS = 60000 / 1200; // 50ms between requests
  private lastRequestTime = 0;
  private requestQueue: Array<{
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
    fn: () => Promise<unknown>;
  }> = [];
  private isProcessingQueue = false;
  // Cap concurrent in-flight calls so one slow exchange request cannot stall
  // everything queued behind it (each call also has a network timeout).
  private readonly MAX_CONCURRENT_REQUESTS = 4;
  private activeRequests = 0;

  constructor(
    private readonly redisService: RedisService,

    // Our own OI history, longer than the 30 days Binance keeps.
    @InjectRepository(OpenInterestSnapshotEntity)
    private readonly oiHistoryRepository: Repository<OpenInterestSnapshotEntity>,
  ) {}

  async rateLimit<T>(fn: () => Promise<T>, priority = false): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const item = {
        resolve: resolve as (value: unknown) => void,
        reject,
        fn: fn as () => Promise<unknown>,
      };
      // Priority items (chart data) go to the front so they do not wait
      // behind a long backlog of scanner requests.
      if (priority) this.requestQueue.unshift(item);
      else this.requestQueue.push(item);
      void this.processQueue();
    });
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessingQueue || this.requestQueue.length === 0) {
      return;
    }

    this.isProcessingQueue = true;

    try {
      while (this.requestQueue.length > 0) {
        // Wait for a free slot instead of blocking the queue on one slow call.
        if (this.activeRequests >= this.MAX_CONCURRENT_REQUESTS) {
          await sleep(20);
          continue;
        }

        const now = Date.now();
        const timeSinceLastRequest = now - this.lastRequestTime;

        if (timeSinceLastRequest < this.REQUEST_INTERVAL_MS) {
          await sleep(this.REQUEST_INTERVAL_MS - timeSinceLastRequest);
        }

        const item = this.requestQueue.shift();
        if (!item) break;

        this.lastRequestTime = Date.now();
        this.activeRequests++;
        void item
          .fn()
          .then(
            (result) => item.resolve(result),
            (error) => item.reject(error),
          )
          .finally(() => {
            this.activeRequests--;
          });
      }
    } finally {
      this.isProcessingQueue = false;
    }
  }

  // ========================================
  // Binance API URLs
  // ========================================

  private readonly spotBaseUrl = 'https://api.binance.com';

  private readonly futuresBaseUrl = 'https://fapi.binance.com';

  // ==========================================
  // Spot Klines
  // ==========================================

  async getKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
    priority = false,
  ): Promise<BinanceKline[]> {
    const allKlines: BinanceKline[] = [];

    let currentStartTime = startTime;

    while (currentStartTime < endTime) {
      const response = await this.rateLimit(
        () =>
          axios.get<BinanceKline[]>(`${this.spotBaseUrl}/api/v3/klines`, {
            params: {
              symbol,
              interval,
              startTime: currentStartTime,
              endTime,
              limit,
            },
            timeout: 15000,
          }),
        priority,
      );

      const klines = response.data;

      if (klines.length === 0) {
        break;
      }

      allKlines.push(...klines);

      const lastKline = klines[klines.length - 1];

      const lastOpenTime = lastKline[0];

      currentStartTime = lastOpenTime + 1;

      if (klines.length < limit) {
        break;
      }
    }

    return allKlines;
  }

  // ==========================================
  // Futures Klines
  // ==========================================

  async getFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit = 1000,
    priority = false,
  ): Promise<BinanceKline[]> {
    const cacheKey = `klines:${symbol}:${interval}:${startTime}:${endTime}`;

    const cached = await this.redisService.getJson<BinanceKline[]>(cacheKey);

    if (cached && cached.length > 0) {
      return cached;
    }

    const allKlines: BinanceKline[] = [];

    let currentStartTime = startTime;

    while (currentStartTime < endTime) {
      const response = await this.rateLimit(
        () =>
          axios.get<BinanceKline[]>(`${this.futuresBaseUrl}/fapi/v1/klines`, {
            params: {
              symbol,
              interval,
              startTime: currentStartTime,
              endTime,
              limit,
            },
            timeout: 15000,
          }),
        priority,
      );

      const klines = response.data;

      if (klines.length === 0) {
        break;
      }

      allKlines.push(...klines);

      const lastKline = klines[klines.length - 1];

      const lastOpenTime = lastKline[0];

      currentStartTime = lastOpenTime + 1;

      if (klines.length < limit) {
        break;
      }
    }

    await this.redisService.setJson(cacheKey, allKlines, this.KLINES_CACHE_TTL);

    return allKlines;
  }

  // ==========================================
  // Futures Klines — single page
  // ==========================================

  /**
   * Fetch at most `limit` candles (one Binance request) in [startTime, endTime].
   * Used by the backfill job so it can save page by page and stay resumable.
   */
  async getFuturesKlinesPage(
    symbol: string,
    interval: string,
    startTime: number | null,
    endTime: number,
    limit = 1000,
  ): Promise<BinanceKline[]> {
    try {
      const params: Record<string, string | number> = {
        symbol,
        interval,
        endTime,
        limit,
      };
      if (startTime != null && startTime > 0) params.startTime = startTime;

      const response = await this.rateLimit(() =>
        axios.get<BinanceKline[]>(`${this.futuresBaseUrl}/fapi/v1/klines`, {
          params,
          timeout: 15000,
        }),
      );

      return Array.isArray(response.data) ? response.data : [];
    } catch (error) {
      this.logger.warn(
        `Binance klines page failed for ${symbol}/${interval}: ${error}`,
      );
      return [];
    }
  }

  // ==========================================
  // Futures Open Interest
  // ==========================================

  async getOpenInterest(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    const cacheKey = `oi:${symbol}:${startTime}:${endTime}`;

    const cached =
      await this.redisService.getJson<BinanceOpenInterest[]>(cacheKey);

    if (cached && cached.length > 0) {
      return cached;
    }

    /*
     * Binance OI history returns at most 500 records per request.
     * With a 5m period that covers only ~41 hours, so older ranges
     * used to be cut off. To keep long history we fetch in two parts:
     *
     *   1. The recent part with 5m resolution, so the 15m / 1h / 4h
     *      windows keep enough data points.
     *   2. The older part with the coarsest period that still fits in
     *      500 records.
     *
     * Both parts are merged and sorted by time.
     */

    /*
     * Binance keeps only the last 30 days of OI history. Ranges older
     * than that are rejected with -1130, so clamp the start.
     */

    const clampedStartTime = Math.max(
      startTime,
      endTime - BinanceService.OI_MAX_LOOKBACK_MS,
    );

    const recentStart = Math.max(
      clampedStartTime,
      endTime - BinanceService.OI_MAX_RECORDS * BinanceService.OI_FINE_PERIOD_MS,
    );

    /*
     * Rows saved by OpenInterestHistoryService cover the range that the
     * exchange has already dropped. They are 5 minute points, so they
     * are better than a coarse API fetch.
     */

    const stored = await this.getStoredOpenInterest(
      symbol,
      startTime,
      recentStart,
    );

    const recent = await this.fetchOIRange(
      symbol,
      '5m',
      recentStart,
      endTime,
    );

    // Only ask for a coarse older part when our own storage has a gap.
    let coarse: BinanceOpenInterest[] = [];

    if (recentStart > clampedStartTime) {
      const storedCoversGap =
        stored.length > 0 &&
        Number(stored[0].timestamp) <=
          clampedStartTime + BinanceService.OI_COVERAGE_TOLERANCE_MS;

      if (!storedCoversGap) {
        coarse = await this.fetchOIRange(
          symbol,
          BinanceService.pickOIPeriod(recentStart - clampedStartTime),
          clampedStartTime,
          recentStart,
        );
      }
    }

    const merged = new Map<number, BinanceOpenInterest>();

    // Stored 5m points overwrite the coarse API points on the same time.
    for (const item of [...coarse, ...stored, ...recent]) {
      merged.set(Number(item.timestamp), item);
    }

    const data = Array.from(merged.values()).sort(
      (a, b) => Number(a.timestamp) - Number(b.timestamp),
    );

    await this.redisService.setJson(cacheKey, data, this.OI_CACHE_TTL);

    return data;
  }

  // ==========================================
  // Open Interest Helpers
  // ==========================================

  private static readonly OI_MAX_RECORDS = 500;

  private static readonly OI_FINE_PERIOD_MS = 5 * 60 * 1000;

  /** Binance returns OI history for the last 30 days only. */
  private static readonly OI_MAX_LOOKBACK_MS = 29 * 24 * 60 * 60 * 1000;

  /** Stored history may start a bit after the requested start. */
  private static readonly OI_COVERAGE_TOLERANCE_MS = 12 * 60 * 60 * 1000;

  /** Periods accepted by Binance openInterestHist, finest first. */
  private static readonly OI_PERIODS: Array<{ label: string; ms: number }> = [
    { label: '5m', ms: 5 * 60 * 1000 },
    { label: '15m', ms: 15 * 60 * 1000 },
    { label: '30m', ms: 30 * 60 * 1000 },
    { label: '1h', ms: 60 * 60 * 1000 },
    { label: '2h', ms: 2 * 60 * 60 * 1000 },
    { label: '4h', ms: 4 * 60 * 60 * 1000 },
    { label: '6h', ms: 6 * 60 * 60 * 1000 },
    { label: '12h', ms: 12 * 60 * 60 * 1000 },
    { label: '1d', ms: 24 * 60 * 60 * 1000 },
  ];

  /**
   * Pick the finest period that keeps the range inside the 500-record
   * limit.
   */
  private static pickOIPeriod(spanMs: number): string {
    for (const period of BinanceService.OI_PERIODS) {
      if (spanMs / period.ms <= BinanceService.OI_MAX_RECORDS) {
        return period.label;
      }
    }

    return BinanceService.OI_PERIODS[BinanceService.OI_PERIODS.length - 1]
      .label;
  }

  private async getStoredOpenInterest(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    if (endTime <= startTime) {
      return [];
    }

    try {
      const rows = await this.oiHistoryRepository
        .createQueryBuilder('oi')
        .where('oi.symbol = :symbol', { symbol })
        .andWhere('oi.time >= :startTime', { startTime })
        .andWhere('oi.time < :endTime', { endTime })
        .orderBy('oi.time', 'ASC')
        .getMany();

      return rows.map((row) => ({
        symbol: row.symbol,
        sumOpenInterest: String(row.openInterest),
        sumOpenInterestValue: String(row.openInterestValue),
        timestamp: Number(row.time),
      }));
    } catch (error) {
      this.logger.warn(`Stored OI read failed for ${symbol}: ${error}`);

      return [];
    }
  }

  /**
   * Current open interest of many symbols, in base asset units.
   *
   * Each call costs one light request (weight 1). The collector runs
   * every 5 minutes, so a small concurrency is safe and much faster
   * than the serial rate limiter used by the scanners.
   */
  async getCurrentOpenInterests(
    symbols: string[],
    concurrency = 10,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();

    let index = 0;

    const worker = async (): Promise<void> => {
      while (index < symbols.length) {
        const symbol = symbols[index++];

        try {
          const response = await axios.get<{ openInterest: string }>(
            `${this.futuresBaseUrl}/fapi/v1/openInterest`,
            { params: { symbol }, timeout: 10000 },
          );

          const value = Number(response.data?.openInterest ?? 0);

          if (Number.isFinite(value) && value > 0) {
            result.set(symbol, value);
          }
        } catch (error) {
          this.logger.warn(`Current OI fetch failed for ${symbol}: ${error}`);
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(concurrency, symbols.length) },
      () => worker(),
    );

    await Promise.all(workers);

    return result;
  }

  private async fetchOIRange(
    symbol: string,
    period: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    const periodMs =
      BinanceService.OI_PERIODS.find((item) => item.label === period)?.ms ??
      BinanceService.OI_FINE_PERIOD_MS;

    // Clamp so the API never rejects the range with -1130.
    const clampedStartTime = Math.max(
      startTime,
      endTime - BinanceService.OI_MAX_LOOKBACK_MS,
      endTime - BinanceService.OI_MAX_RECORDS * periodMs,
    );

    if (clampedStartTime >= endTime) {
      return [];
    }

    try {
      const response = await this.rateLimit(() =>
        axios.get<BinanceOpenInterest[]>(
          `${this.futuresBaseUrl}/futures/data/openInterestHist`,
          {
            params: {
              symbol,
              period,
              startTime: clampedStartTime,
              endTime,
              limit: BinanceService.OI_MAX_RECORDS,
            },
            timeout: 15000,
          },
        ),
      );

      return Array.isArray(response.data) ? response.data : [];
    } catch (error) {
      this.logger.warn(
        `OI history fetch failed for ${symbol} (${period}): ${error}`,
      );

      return [];
    }
  }

  // ==========================================
  // Futures Funding Rate
  // ==========================================
  //
  // Funding rates update only every 8 hours on Binance.
  // We cache each entry in Redis so that future requests
  // can supplement API responses with historically cached
  // data, preventing gaps where fundingRate = 0.

  async getFundingRate(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceFundingRate[]> {
    // ========================================
    // 1. Fetch from API
    // ========================================

    const apiData: BinanceFundingRate[] = [];

    try {
      const response = await this.rateLimit(() =>
        axios.get<BinanceFundingRate[]>(
          `${this.futuresBaseUrl}/fapi/v1/fundingRate`,
          {
            params: {
              symbol,
              startTime,
              endTime,
              limit: 1000,
            },
            timeout: 15000,
          },
        ),
      );

      if (Array.isArray(response.data)) {
        apiData.push(...response.data);
      }
    } catch (error) {
      this.logger.warn(
        `Funding rate API call failed for ${symbol}; relying on cache`,
        error,
      );
    }

    // ========================================
    // 2. Cache new entries in Redis
    // ========================================

    for (const rate of apiData) {
      const cacheKey = `funding:${symbol}:${rate.fundingTime}`;
      await this.redisService.setJson(cacheKey, rate, this.FUNDING_CACHE_TTL);
    }

    // ========================================
    // 3. Supplement with cached data from Redis
    // ========================================

    const redisData: BinanceFundingRate[] = [];

    const step = 8 * 60 * 60 * 1000; // 8h funding interval

    for (let t = startTime; t <= endTime; t += step) {
      const cacheKey = `funding:${symbol}:${t}`;

      const cached =
        await this.redisService.getJson<BinanceFundingRate>(cacheKey);

      if (cached) {
        redisData.push(cached);
      }
    }

    // ========================================
    // 4. Merge (deduplicate by fundingTime)
    // ========================================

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

  // ==========================================
  // Futures Liquidation Orders
  // ==========================================

  async getLiquidationOrders(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceLiquidationOrder[]> {
    try {
      const response = await this.rateLimit(() =>
        axios.get<BinanceLiquidationOrder[]>(
          `${this.futuresBaseUrl}/fapi/v1/allForceOrders`,
          {
            params: {
              symbol,
              startTime,
              endTime,
              limit: 1000,
            },
            timeout: 15000,
          },
        ),
      );

      return Array.isArray(response.data) ? response.data : [];
    } catch (error) {
      if (
        axios.isAxiosError(error) &&
        (error.response?.status === 400 || error.response?.status === 404)
      ) {
        this.logger.warn(
          'Binance liquidation endpoint unavailable for this range; falling back to WebSocket data.',
        );

        return [];
      }

      throw error;
    }
  }

  async getTickers(): Promise<
    Array<{ symbol: string; volume: string; lastPrice: string }>
  > {
    const cacheKey = 'binance:tickers:futures';

    const cached =
      await this.redisService.getJson<
        Array<{ symbol: string; volume: string; lastPrice: string }>
      >(cacheKey);
    if (cached && cached.length > 0) {
      return cached;
    }

    try {
      const response = await axios.get<
        Array<{ symbol: string; volume: string; lastPrice: string }>
      >(`${this.futuresBaseUrl}/fapi/v1/ticker/24hr`, {
        timeout: 15000,
      });

      const data = response.data ?? [];
      await this.redisService.setJson(cacheKey, data, this.TICKERS_CACHE_TTL);
      return data;
    } catch (error) {
      this.logger.warn(`Binance tickers fetch failed: ${error}`);
      return [];
    }
  }

  async get24hrTicker(
    symbol: string,
  ): Promise<{ priceChangePercent: number; lastPrice: string } | null> {
    const cacheKey = `ticker24h:${symbol}`;

    const cached = await this.redisService.getJson<{
      priceChangePercent: number;
      lastPrice: string;
    }>(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      const response = await this.rateLimit(() =>
        axios.get<{
          symbol: string;
          priceChangePercent: string;
          lastPrice: string;
        }>(`${this.futuresBaseUrl}/fapi/v1/ticker/24hr`, {
          params: { symbol },
          timeout: 15000,
        }),
      );

      const data = response.data;
      if (!data) return null;

      const result = {
        priceChangePercent: Number(data.priceChangePercent ?? 0),
        lastPrice: data.lastPrice ?? '0',
      };

      await this.redisService.setJson(cacheKey, result, this.TICKERS_CACHE_TTL);
      return result;
    } catch (error) {
      this.logger.warn(
        `Binance 24hr ticker fetch failed for ${symbol}: ${error}`,
      );
      return null;
    }
  }
}
