import { Injectable, Logger } from '@nestjs/common';
import { KlineService } from './kline.service';
import { BinanceService } from 'src/binance/binance.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { BinanceKline } from 'src/market/dto/binance-kline.type';

export const BACKFILL_INTERVALS = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1M',
];

export interface BackfillStatus {
  running: boolean;
  stopRequested: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  currentSymbol: string | null;
  currentInterval: string | null;
  totalPairs: number;
  donePairs: number;
  pagesFetched: number;
  candlesSaved: number;
  errors: number;
  lastError: string | null;
}

interface StartOptions {
  symbols?: string[];
  intervals?: string[];
  limit?: number;
}

const PAGE_SIZE = 1000;

export function intervalToMs(interval: string): number | null {
  const m = /^(\d+)(m|h|d|w|M)$/.exec(interval);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  switch (m[2]) {
    case 'm':
      return n * 60_000;
    case 'h':
      return n * 3_600_000;
    case 'd':
      return n * 86_400_000;
    case 'w':
      return n * 604_800_000;
    case 'M':
      return n * 2_592_000_000;
    default:
      return null;
  }
}

/**
 * Fills missing Binance futures candles in the `klines` table for every symbol
 * stored in the database, in every timeframe. It is resumable: on each run it
 * only fetches what is older than the oldest stored candle and newer than the
 * newest one, page by page.
 */
@Injectable()
export class KlineBackfillService {
  private readonly logger = new Logger(KlineBackfillService.name);

  private status: BackfillStatus = this.idleStatus();
  private stopRequested = false;

  constructor(
    private readonly klineService: KlineService,
    private readonly binanceService: BinanceService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
  ) {}

  private idleStatus(): BackfillStatus {
    return {
      running: false,
      stopRequested: false,
      startedAt: null,
      finishedAt: null,
      currentSymbol: null,
      currentInterval: null,
      totalPairs: 0,
      donePairs: 0,
      pagesFetched: 0,
      candlesSaved: 0,
      errors: 0,
      lastError: null,
    };
  }

  getStatus(): BackfillStatus {
    return { ...this.status, stopRequested: this.stopRequested };
  }

  stop(): BackfillStatus {
    this.stopRequested = true;
    return this.getStatus();
  }

  start(options: StartOptions = {}): BackfillStatus {
    if (this.status.running) return this.getStatus();

    this.stopRequested = false;
    this.status = {
      ...this.idleStatus(),
      running: true,
      startedAt: new Date().toISOString(),
    };

    void this.run(options).catch((err) => {
      this.status.errors += 1;
      this.status.lastError = String(err);
      this.logger.error(`Backfill failed: ${err}`);
    });

    return this.getStatus();
  }

  private async run(options: StartOptions): Promise<void> {
    try {
      const stored = await this.futuresSymbolsService.getStoredSymbols();
      let symbols = stored.symbols
        .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
        .map((s) => ({
          symbol: s.symbol.toUpperCase(),
          onboardDate: s.onboardDate ? Number(s.onboardDate) : 0,
        }));

      if (options.symbols?.length) {
        const wanted = new Set(options.symbols.map((s) => s.toUpperCase()));
        symbols = symbols.filter((s) => wanted.has(s.symbol));
      }
      if (options.limit && options.limit > 0) {
        symbols = symbols.slice(0, options.limit);
      }

      let intervals = BACKFILL_INTERVALS;
      if (options.intervals?.length) {
        const wanted = options.intervals.filter((i) =>
          BACKFILL_INTERVALS.includes(i),
        );
        if (wanted.length) intervals = wanted;
      }

      this.status.totalPairs = symbols.length * intervals.length;
      this.logger.log(
        `Kline backfill started: ${symbols.length} symbols × ${intervals.length} intervals`,
      );

      for (const { symbol, onboardDate } of symbols) {
        for (const interval of intervals) {
          if (this.stopRequested) return;

          this.status.currentSymbol = symbol;
          this.status.currentInterval = interval;

          try {
            await this.backfillPair(symbol, interval, onboardDate);
          } catch (err) {
            this.status.errors += 1;
            this.status.lastError = `${symbol} ${interval}: ${err}`;
            this.logger.warn(`Backfill failed for ${symbol}/${interval}: ${err}`);
          } finally {
            this.status.donePairs += 1;
          }

          // Let the event loop breathe between pairs.
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
    } finally {
      this.status.running = false;
      this.status.finishedAt = new Date().toISOString();
      this.status.currentSymbol = null;
      this.status.currentInterval = null;
      this.logger.log(
        `Kline backfill finished: ${this.status.candlesSaved} candles saved in ${this.status.pagesFetched} pages`,
      );
    }
  }

  private async backfillPair(
    symbol: string,
    interval: string,
    onboardDate: number,
  ): Promise<void> {
    const intervalMs = intervalToMs(interval);
    if (!intervalMs) return;

    const pageSpan = intervalMs * PAGE_SIZE;
    const now = Date.now();

    const oldest = await this.klineService.getOldestOpenTime(symbol, interval);
    const newest = await this.klineService.getLatestOpenTime(symbol, interval);

    if (oldest == null || newest == null) {
      // Empty in DB: fetch forward from the symbol's listing date to now.
      // Binance futures launched in Sep 2019; use that as the fallback.
      const listingBase = onboardDate > 0 ? onboardDate : Date.UTC(2019, 8, 1);
      const listingTime =
        Math.floor(listingBase / intervalMs) * intervalMs - intervalMs;
      let cursor = Math.max(0, listingTime);
      let guard = 0;

      while (!this.stopRequested && cursor <= now && guard < 100000) {
        guard += 1;
        const end = Math.min(now, cursor + pageSpan - 1);
        const page = await this.fetchPage(symbol, interval, cursor, end);
        if (!page.length) break;

        await this.save(symbol, interval, page);
        const lastOpen = Number(page[page.length - 1][0]);
        const nextCursor = lastOpen + 1;
        if (nextCursor <= cursor) break;
        cursor = nextCursor;
        if (page.length < PAGE_SIZE || lastOpen + intervalMs > now) break;
      }
      return;
    }

    // Fill older history (before the oldest stored candle).
    const oldestBefore = oldest;
    let cursorEnd = oldest;
    let guard = 0;
    while (!this.stopRequested && guard < 100000) {
      guard += 1;
      let start = cursorEnd - pageSpan;
      if (onboardDate > 0) {
        const floor = Math.max(0, onboardDate - intervalMs * 2);
        if (start <= floor) start = floor;
      }
      if (start < 0) start = 0;
      if (start >= cursorEnd) break;

      const page = await this.fetchPage(symbol, interval, start, cursorEnd - 1);
      if (!page.length) break;

      await this.save(symbol, interval, page);
      const firstOpen = Number(page[0][0]);
      if (firstOpen <= start || (onboardDate > 0 && firstOpen <= onboardDate)) break;
      if (firstOpen >= oldestBefore) break;
      if (page.length < PAGE_SIZE) {
        // Reached the listing date.
        cursorEnd = firstOpen;
        break;
      }
      if (firstOpen >= cursorEnd) break;
      cursorEnd = firstOpen;
      if (cursorEnd <= 0) break;
    }

    // Fill the recent tail (newer than the newest stored candle).
    let cursor = newest + 1;
    guard = 0;
    while (!this.stopRequested && cursor <= now && guard < 100000) {
      guard += 1;
      const end = Math.min(now, cursor + pageSpan - 1);
      const page = await this.fetchPage(symbol, interval, cursor, end);
      if (!page.length) break;

      await this.save(symbol, interval, page);
      const lastOpen = Number(page[page.length - 1][0]);
      const nextCursor = lastOpen + 1;
      if (nextCursor <= cursor) break;
      cursor = nextCursor;
      if (page.length < PAGE_SIZE || lastOpen + intervalMs > now) break;
    }
  }

  private async fetchPage(
    symbol: string,
    interval: string,
    start: number,
    end: number,
  ): Promise<BinanceKline[]> {
    const page = await this.binanceService.getFuturesKlinesPage(
      symbol,
      interval,
      start,
      end,
      PAGE_SIZE,
    );
    if (page.length) {
      this.status.pagesFetched += 1;
    }
    return page;
  }

  private async save(
    symbol: string,
    interval: string,
    page: BinanceKline[],
  ): Promise<void> {
    await this.klineService.saveKlines(symbol, interval, page);
    this.status.candlesSaved += page.length;
  }
}
