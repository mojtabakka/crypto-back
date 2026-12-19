import { Injectable, Logger } from '@nestjs/common';

import { BinanceService } from 'src/binance/binance.service';
import { OkxService } from 'src/okx/okx.service';
import { BybitService } from 'src/bybit/bybit.service';
import { MexcService } from 'src/mexc/mexc.service';
import { ToobitService } from 'src/toobit/toobit.service';
import { OurbitService } from 'src/ourbit/ourbit.service';
import { LbankService } from 'src/lbank/lbank.service';
import { HyperliquidService } from 'src/hyperliquid/hyperliquid.service';
import { CoinbaseService } from 'src/coinbase/coinbase.service';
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
  | 'lbank'
  | 'hyperliquid'
  | 'coinbase';

export interface ExchangeTicker {
  symbol: string;
  lastPrice: string;
  volume24h: string;
}

/** Candle duration in ms for a Binance-style interval (e.g. "15m", "4h", "1d"). */
function intervalToMs(interval: string): number | null {
  const m = /^(\d+)(m|h|d|w|M)$/.exec(interval);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const unit: Record<string, number> = {
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
    M: 2_592_000_000,
  };
  return unit[m[2]] ? n * unit[m[2]] : null;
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
    private readonly hyperliquidService: HyperliquidService,
    private readonly coinbaseService: CoinbaseService,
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
      case 'hyperliquid':
        return this.hyperliquidService;
      case 'coinbase':
        return this.coinbaseService;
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
      case 'hyperliquid':
        return this.hyperliquidService.getTickers();
      case 'coinbase':
        return this.coinbaseService.getTickers();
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

  /** Background refreshes that are already running, keyed by symbol:interval. */
  private readonly activeRefreshes = new Set<string>();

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
      const newestCached = cachedKlines[cachedKlines.length - 1][0];
      const stepMs = intervalToMs(interval);

      // The newest cached candle is the one that is still forming (or just
      // closed): return the DB data now and update it from the exchange in the
      // background. Only wait for the exchange when whole candles are missing.
      const tailIsFresh = stepMs !== null && newestCached + stepMs >= endTime;

      if (tailIsFresh) {
        this.scheduleBackgroundRefresh(
          symbol,
          interval,
          cachedKlines,
          startTime,
          endTime,
          limit,
        );
        return cachedKlines;
      }

      // Stale tail: fetch only the missing recent candles now (priority queue,
      // one quick request in most cases) and let gaps fill in the background.
      const tail = await this.fetchKlinesForRange(
        symbol,
        interval,
        newestCached,
        endTime,
        limit,
        true,
      );
      this.scheduleBackgroundRefresh(
        symbol,
        interval,
        cachedKlines,
        startTime,
        endTime,
        limit,
      );

      return this.mergeKlines(cachedKlines, tail);
    }

    const klines = await this.binanceService.getFuturesKlines(
      symbol,
      interval,
      startTime,
      endTime,
      limit,
      true,
    );
    if (klines.length > 0) {
      await this.klineService.saveKlines(symbol, interval, klines);
    }
    return klines;
  }

  /** Builds the missing ranges (older than cache, interior gaps) and fetches them. */
  private async refreshMissingKlines(
    symbol: string,
    interval: string,
    cachedKlines: BinanceKline[],
    startTime: number,
    endTime: number,
    limit: number,
  ): Promise<void> {
    const oldestCached = cachedKlines[0][0];
    const newestCached = cachedKlines[cachedKlines.length - 1][0];
    const missingRanges: Array<{ start: number; end: number }> = [];

    if (startTime < oldestCached) {
      missingRanges.push({ start: startTime, end: oldestCached - 1 });
    }

    // Always refresh the recent tail starting at the last stored candle, so the
    // currently-forming candle and any just-closed candle are live (not frozen).
    missingRanges.push({ start: newestCached, end: endTime });

    // Fill interior gaps: the DB may be missing whole stretches in the middle
    // (e.g. a day that was never backfilled), which shows up as blank chart areas.
    const stepMs = intervalToMs(interval);
    if (stepMs !== null) {
      for (let i = 1; i < cachedKlines.length; i++) {
        const prev = cachedKlines[i - 1][0];
        const cur = cachedKlines[i][0];
        if (cur - prev > stepMs * 1.5) {
          missingRanges.push({ start: prev, end: cur });
        }
      }
    }

    for (const range of missingRanges) {
      await this.fetchKlinesForRange(
        symbol,
        interval,
        range.start,
        range.end,
        limit,
        false,
      );
    }
  }

  private scheduleBackgroundRefresh(
    symbol: string,
    interval: string,
    cachedKlines: BinanceKline[],
    startTime: number,
    endTime: number,
    limit: number,
  ): void {
    const key = `${symbol}:${interval}`;
    if (this.activeRefreshes.has(key)) return;
    this.activeRefreshes.add(key);

    void this.refreshMissingKlines(
      symbol,
      interval,
      cachedKlines,
      startTime,
      endTime,
      limit,
    )
      .catch((e) => {
        this.logger.warn(
          `klines background refresh failed for ${symbol}/${interval}: ${e}`,
        );
      })
      .finally(() => {
        this.activeRefreshes.delete(key);
      });
  }

  private async fetchKlinesForRange(
    symbol: string,
    interval: string,
    start: number,
    end: number,
    limit: number,
    priority: boolean,
  ): Promise<BinanceKline[]> {
    try {
      const klines = await this.binanceService.getFuturesKlines(
        symbol,
        interval,
        start,
        end,
        limit,
        priority,
      );
      if (klines.length > 0) {
        await this.klineService.saveKlines(symbol, interval, klines);
      }
      return klines;
    } catch (e) {
      this.logger.warn(
        `klines fetch failed for ${symbol}/${interval}: ${e}`,
      );
      return [];
    }
  }

  private mergeKlines(
    cachedKlines: BinanceKline[],
    freshKlines: BinanceKline[],
  ): BinanceKline[] {
    // Merge by openTime; freshly fetched candles win over cached ones.
    const byTime = new Map<number, BinanceKline>();
    for (const k of cachedKlines) byTime.set(k[0], k);
    for (const k of freshKlines) byTime.set(k[0], k);

    return [...byTime.values()].sort((a, b) => a[0] - b[0]);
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
