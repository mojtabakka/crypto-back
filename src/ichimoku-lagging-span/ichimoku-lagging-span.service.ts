import { Injectable, Logger } from '@nestjs/common';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { IchimokuLaggingSpanGateway, ScanProgress } from './ichimoku-lagging-span.gateway';
import type {
  IchimokuLaggingSpanScanParams,
  IchimokuLaggingSpanScanResult,
  IchimokuLaggingSpanSignal,
} from './types/ichimoku-lagging-span.types';

type SupportedExchange = 'binance' | 'bybit' | 'mexc' | 'toobit' | 'okx';

const LOOKBACK_DAYS = 200;
const MIN_CANDLES = 100;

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

interface FuturesSymbol {
  symbol: string;
  quoteAsset: string;
  status: string;
  contractType: string;
}

@Injectable()
export class IchimokuLaggingSpanService {
  private readonly logger = new Logger(IchimokuLaggingSpanService.name);
  private readonly cancelledScans = new Set<string>();

  constructor(
    private readonly klineService: MultiExchangeKlineService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly gateway: IchimokuLaggingSpanGateway,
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

  async scan(
    params: IchimokuLaggingSpanScanParams = {},
  ): Promise<IchimokuLaggingSpanScanResult> {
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

    const interval = params.interval ?? '1d';
    const exchange = (params.exchange as SupportedExchange) ?? 'binance';
    const scanId = (params as any).scanId ?? this.generateScanId();

    this.logger.log(
      `Ichimoku lagging-span scan started for ${targetSymbols.length} symbols (${interval}, exchange=${exchange})`,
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
      message: `Ichimoku lagging-span scan started for ${targetSymbols.length} symbols (${interval}, exchange=${exchange})`,
    });

    const concurrency = 5;
    const matches: IchimokuLaggingSpanSignal[] = [];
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
        batch.map((sym) => {
          this.logger.log(`[${exchange}] scanning ${sym}`);
          return this.evaluateSymbol(sym, interval, exchange);
        }),
      );
      if (this.cancelledScans.has(scanId)) {
        this.logger.log(`Scan ${scanId} cancelled by request after batch`);
        break;
      }
      results.forEach((signal, idx) => {
        const sym = batch[idx];
        if (signal) {
          matches.push(signal);
          this.emitProgress(scanId, {
            type: 'debug',
            processed,
            total: targetSymbols.length,
            matches: matches.length,
            filtered,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: `[${exchange}] [${signal.symbol}] ✅ ACCEPTED`,
            details: { symbol: signal.symbol, reason: 'match_found', signal },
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

    matches.sort((a, b) => a.barsAgo - b.barsAgo);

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
      interval,
      exchange,
      totalScanned: targetSymbols.length,
      matches,
    };
  }

  async evaluateSymbol(
    symbol: string,
    interval: string,
    exchange: SupportedExchange,
  ): Promise<IchimokuLaggingSpanSignal | null> {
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

      if (!klines || klines.length < MIN_CANDLES) {
        return null;
      }

      const candles = klines.map((k) => ({
        openTime: k[0],
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
      }));

      const signal = this.computeLaggingSpanExit(symbol, candles);
      return signal;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Ichimoku lagging-span evaluation failed for ${symbol}`,
        msg,
      );
      return null;
    }
  }

  private computeLaggingSpanExit(
    symbol: string,
    candles: {
      openTime: number;
      open: number;
      high: number;
      low: number;
      close: number;
    }[],
  ): IchimokuLaggingSpanSignal | null {
    const n = candles.length;
    if (n < MIN_CANDLES) return null;

    const closes = candles.map((c) => c.close);
    const highs = candles.map((c) => c.high);
    const openTimes = candles.map((c) => c.openTime);

    // Chikou Span plotted at chart position i has value close[i + 26].
    // Valid chart positions: i where i + 26 <= n - 1  =>  i <= n - 27.
    const lastChikouPos = n - 27;
    if (lastChikouPos < 0) return null;

    // Current bullish check: Chikou value at last position = closes[n - 1]
    // vs price at that chart position = highs[lastChikouPos].
    const currentChikouValue = closes[n - 1];
    const currentPriceHigh = highs[lastChikouPos];
    const isCurrentlyBullish = currentChikouValue > currentPriceHigh;

    if (!isCurrentlyBullish) return null;

    // Find the most recent upward crossover across the whole valid range.
    // Crossover at position j: Chikou[j] > high[j] AND Chikou[j-1] <= high[j-1]
    // Chikou[j] = closes[j + 26]; Chikou[j-1] = closes[j + 25]
    let mostRecentCross: {
      j: number;
      barsAgo: number;
      chikouValue: number;
      crossPriceHigh: number;
      crossTime: number;
    } | null = null;

    for (let j = 1; j <= lastChikouPos; j++) {
      const chikouAboveNow = closes[j + 26] > highs[j];
      const chikouAboveBefore = closes[j + 25] > highs[j - 1];

      if (chikouAboveNow && !chikouAboveBefore) {
        mostRecentCross = {
          j,
          barsAgo: lastChikouPos - j,
          chikouValue: closes[j + 26],
          crossPriceHigh: highs[j],
          crossTime: openTimes[j + 26],
        };
      }
    }

    return {
      symbol,
      price: closes[n - 1],
      chikouValue: currentChikouValue,
      crossCandleIndex: mostRecentCross?.j ?? lastChikouPos,
      crossTime: mostRecentCross?.crossTime ?? openTimes[n - 1],
      crossPriceHigh: mostRecentCross?.crossPriceHigh ?? currentPriceHigh,
      barsAgo: mostRecentCross?.barsAgo ?? 0,
      signal: 'BUY',
    };
  }

  async getStoredUsdtSymbols(exchange?: string): Promise<string[]> {
    return this.klineService.getUsdtSymbols(exchange);
  }
}
