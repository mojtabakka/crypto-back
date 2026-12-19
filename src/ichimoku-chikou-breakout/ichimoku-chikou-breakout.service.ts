import { Injectable, Logger } from '@nestjs/common';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import {
  IchimokuChikouBreakoutGateway,
  ScanProgress,
} from './ichimoku-chikou-breakout.gateway';
import { IchimokuChikouBreakoutWatcherService } from './ichimoku-chikou-breakout-watcher.service';
import type {
  ChikouBreakDirection,
  IchimokuChikouBreakoutScanParams,
  IchimokuChikouBreakoutScanResult,
  IchimokuChikouBreakoutSignal,
} from './types/ichimoku-chikou-breakout.types';

type SupportedExchange = 'binance' | 'bybit' | 'mexc' | 'toobit' | 'okx';

const LOOKBACK_DAYS = 200;
const MIN_CANDLES = 100;
const DEFAULT_INTERVALS = ['1h', '4h', '1d'];
const DEFAULT_MAX_BARS_AGO = 10;
const CHIKOU_SHIFT = 26;

const INTERVAL_LOOKBACK_DAYS: Record<string, number> = {
  '1m': 3,
  '3m': 5,
  '5m': 10,
  '15m': 20,
  '30m': 30,
  '1h': 60,
  '2h': 80,
  '4h': 100,
  '6h': 120,
  '8h': 140,
  '12h': 160,
  '1d': 200,
  '3d': 250,
  '1w': 300,
};

interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

@Injectable()
export class IchimokuChikouBreakoutService {
  private readonly logger = new Logger(IchimokuChikouBreakoutService.name);
  private readonly cancelledScans = new Set<string>();

  constructor(
    private readonly klineService: MultiExchangeKlineService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly gateway: IchimokuChikouBreakoutGateway,
    private readonly watcher: IchimokuChikouBreakoutWatcherService,
  ) {}

  cancel(scanId: string): { cancelled: boolean; scanId: string } {
    this.cancelledScans.add(scanId);
    setTimeout(() => this.cancelledScans.delete(scanId), 60000);
    return { cancelled: true, scanId };
  }

  private generateScanId(): string {
    return `scan_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  private emitProgress(scanId: string, progress: Omit<ScanProgress, 'scanId'>): void {
    this.gateway.broadcastProgress(scanId, { ...progress, scanId });
  }

  private resolveIntervals(params: IchimokuChikouBreakoutScanParams): string[] {
    const raw = params.intervals ?? params.interval ?? '';
    const list = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return list.length > 0 ? list : DEFAULT_INTERVALS;
  }

  async scan(
    params: IchimokuChikouBreakoutScanParams = {},
  ): Promise<IchimokuChikouBreakoutScanResult> {
    let symbols: string[];

    if (params.symbols) {
      symbols = params.symbols
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
    } else {
      symbols = await this.getStoredUsdtSymbols(params.exchange);
    }

    const limit = params.limit ? Number(params.limit) : 0;
    const targetSymbols = limit > 0 ? symbols.slice(0, limit) : symbols;

    const intervals = this.resolveIntervals(params);
    const exchange = (params.exchange as SupportedExchange) ?? 'binance';
    const direction = (params.direction ?? 'all').toLowerCase();
    const maxBarsAgo =
      params.maxBarsAgo && Number(params.maxBarsAgo) > 0
        ? Number(params.maxBarsAgo)
        : DEFAULT_MAX_BARS_AGO;
    const scanId = (params as any).scanId ?? this.generateScanId();

    this.logger.log(
      `Chikou breakout scan started for ${targetSymbols.length} symbols (${intervals.join(',')}, exchange=${exchange}, direction=${direction}, maxBarsAgo=${maxBarsAgo})`,
    );

    this.emitProgress(scanId, {
      type: 'progress',
      processed: 0,
      total: targetSymbols.length,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: `Chikou breakout scan started for ${targetSymbols.length} symbols (${intervals.join(',')}, exchange=${exchange})`,
    });

    const concurrency = 5;
    const matches: IchimokuChikouBreakoutSignal[] = [];
    const startTime = Date.now();
    let processed = 0;
    let filtered = 0;

    for (let i = 0; i < targetSymbols.length; i += concurrency) {
      if (this.cancelledScans.has(scanId)) {
        this.logger.log(`Scan ${scanId} cancelled by request`);
        break;
      }
      const batch = targetSymbols.slice(i, i + concurrency);
      const results = await Promise.all(
        batch.map((sym) =>
          this.evaluateSymbol(sym, intervals, exchange, direction, maxBarsAgo),
        ),
      );
      if (this.cancelledScans.has(scanId)) {
        this.logger.log(`Scan ${scanId} cancelled by request after batch`);
        break;
      }
      results.forEach((signals, idx) => {
        const sym = batch[idx];
        if (signals.length > 0) {
          matches.push(...signals);
          this.emitProgress(scanId, {
            type: 'debug',
            processed,
            total: targetSymbols.length,
            matches: matches.length,
            filtered,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: `[${exchange}] [${sym}] ✅ ACCEPTED (${signals.length})`,
            details: { symbol: sym, reason: 'match_found', signal: signals[0] },
          });
        } else {
          filtered++;
          this.emitProgress(scanId, {
            type: 'debug',
            processed,
            total: targetSymbols.length,
            matches: matches.length,
            filtered,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: `[${exchange}] [${sym}] ✗ filtered out`,
            details: { symbol: sym, reason: 'filtered_out' },
          });
        }
      });
      processed += batch.length;
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = processed / (elapsed || 1);
      const eta = rate > 0 ? (targetSymbols.length - processed) / rate : 0;
      this.emitProgress(scanId, {
        type: 'progress',
        processed,
        total: targetSymbols.length,
        matches: matches.length,
        filtered,
        rate,
        elapsed,
        eta,
        message: `Progress: ${processed}/${targetSymbols.length} | Matches: ${matches.length} | Filtered: ${filtered}`,
      });
    }

    matches.sort(
      (a, b) => a.barsAgo - b.barsAgo || a.symbol.localeCompare(b.symbol),
    );

    this.watcher.saveSignals(matches, exchange);

    const wasCancelled = this.cancelledScans.has(scanId);
    this.cancelledScans.delete(scanId);

    this.emitProgress(scanId, {
      type: 'complete',
      processed: wasCancelled ? processed : targetSymbols.length,
      total: targetSymbols.length,
      matches: matches.length,
      filtered,
      rate: targetSymbols.length / ((Date.now() - startTime) / 1000 || 1),
      elapsed: (Date.now() - startTime) / 1000,
      eta: 0,
      message: wasCancelled
        ? `Scan cancelled after ${processed}/${targetSymbols.length} symbols | Matches: ${matches.length}`
        : `Scan complete! ${targetSymbols.length} symbols | Matches: ${matches.length}`,
      details: wasCancelled ? { reason: 'cancelled' } : undefined,
    });

    return {
      timestamp: new Date().toISOString(),
      intervals,
      exchange,
      totalScanned: targetSymbols.length,
      matches,
    };
  }

  async evaluateSymbol(
    symbol: string,
    intervals: string[],
    exchange: SupportedExchange,
    direction: string,
    maxBarsAgo: number,
  ): Promise<IchimokuChikouBreakoutSignal[]> {
    const found: IchimokuChikouBreakoutSignal[] = [];

    for (const interval of intervals) {
      try {
        const now = Date.now();
        const lookbackDays = INTERVAL_LOOKBACK_DAYS[interval] ?? LOOKBACK_DAYS;
        const startTime = now - lookbackDays * 24 * 60 * 60 * 1000;

        const klines = await this.klineService.getFuturesKlines(
          symbol,
          interval,
          startTime,
          now,
          1000,
          exchange,
        );

        if (!klines || klines.length < MIN_CANDLES) continue;

        const candles: Candle[] = klines.map((k) => ({
          openTime: k[0],
          open: parseFloat(k[1]),
          high: parseFloat(k[2]),
          low: parseFloat(k[3]),
          close: parseFloat(k[4]),
        }));

        const signal = this.computeChikouBreak(
          symbol,
          interval,
          candles,
          maxBarsAgo,
        );
        if (!signal) continue;
        if (direction === 'bullish' && signal.direction !== 'BULLISH') continue;
        if (direction === 'bearish' && signal.direction !== 'BEARISH') continue;
        found.push(signal);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Chikou breakout evaluation failed for ${symbol} ${interval} on ${exchange}: ${msg}`,
        );
      }
    }

    return found;
  }

  private computeChikouBreak(
    symbol: string,
    timeframe: string,
    candles: Candle[],
    maxBarsAgo: number,
  ): IchimokuChikouBreakoutSignal | null {
    const n = candles.length;
    if (n < MIN_CANDLES) return null;

    const closes = candles.map((c) => c.close);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const openTimes = candles.map((c) => c.openTime);

    // Chikou Span at chart position j has the value close[j + 26].
    const lastChikouPos = n - 1 - CHIKOU_SHIFT;
    if (lastChikouPos < 1) return null;

    // Find the most recent candle (within maxBarsAgo) whose high/low box
    // still contains the Chikou Span, and where Chikou has stayed inside
    // that box from that candle up to the latest closed candle.
    let chosenJ = -1;
    const limit = Math.min(maxBarsAgo, lastChikouPos);
    for (let j = lastChikouPos; j >= lastChikouPos - limit + 1 && j >= 1; j--) {
      const boxHigh = highs[j];
      const boxLow = lows[j];
      if (!Number.isFinite(boxHigh) || !Number.isFinite(boxLow)) continue;
      let insideAll = true;
      for (let k = j; k <= lastChikouPos; k++) {
        const chikouAtK = closes[k + CHIKOU_SHIFT];
        if (chikouAtK < boxLow || chikouAtK > boxHigh) {
          insideAll = false;
          break;
        }
      }
      if (insideAll) {
        chosenJ = j;
        break;
      }
    }

    if (chosenJ < 0) return null;

    const boxHigh = highs[chosenJ];
    const boxLow = lows[chosenJ];
    const barsAgo = lastChikouPos - chosenJ;
    const currentChikou = closes[n - 1];

    // Still inside the box at the most recent position.
    const stillActive = currentChikou >= boxLow && currentChikou <= boxHigh;
    if (!stillActive) return null;

    // Direction hint: which side of the box the Chikou leans toward.
    const mid = (boxHigh + boxLow) / 2;
    const direction: ChikouBreakDirection =
      currentChikou >= mid ? 'BULLISH' : 'BEARISH';

    return {
      symbol,
      timeframe,
      direction,
      price: closes[n - 1],
      chikouValue: currentChikou,
      crossPrice: mid,
      crossCandleHigh: boxHigh,
      crossCandleLow: boxLow,
      crossTime: openTimes[chosenJ + CHIKOU_SHIFT] ?? openTimes[n - 1],
      crossCandleTime: openTimes[chosenJ],
      crossIndex: chosenJ,
      barsAgo,
      stillActive,
    };
  }

  async getStoredUsdtSymbols(exchange?: string): Promise<string[]> {
    return this.klineService.getUsdtSymbols(exchange);
  }
}
