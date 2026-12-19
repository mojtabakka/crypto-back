import { Injectable, Logger } from '@nestjs/common';
import { withRetry } from 'src/common/utils/retry';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { VolumeMarketCapService } from 'src/volume-marketcap/volume-marketcap.service';
import { IchimokuCombinedGateway, ScanProgress } from './ichimoku-combined.gateway';
import type {
  IchimokuCombinedScanParams,
  IchimokuCombinedScanResult,
  IchimokuCombinedSignal,
} from './types/ichimoku-combined.types';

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
export class IchimokuCombinedService {
  private readonly logger = new Logger(IchimokuCombinedService.name);
  private readonly cancelledScans = new Set<string>();

  constructor(
    private readonly klineService: MultiExchangeKlineService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly volumeMarketCapService: VolumeMarketCapService,
    private readonly gateway: IchimokuCombinedGateway,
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
    params: IchimokuCombinedScanParams = {},
  ): Promise<IchimokuCombinedScanResult> {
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
    const scanId = params.scanId ?? this.generateScanId();

    this.logger.log(
      `Ichimoku combined scan started for ${targetSymbols.length} symbols (${interval}, exchange=${exchange})`,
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
      message: `Ichimoku combined scan started for ${targetSymbols.length} symbols (${interval}, exchange=${exchange})`,
    });

    const marketData =
      await this.volumeMarketCapService.getCoinMarketMap(exchange);

    const concurrency = 10;
    const matches: IchimokuCombinedSignal[] = [];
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
          return this.evaluateSymbol(sym, interval, exchange, marketData, scanId);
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

    this.gateway.clearBuffer(scanId);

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
    marketData: Map<string, { marketCap: number; volume24h: number }>,
    scanId?: string,
  ): Promise<IchimokuCombinedSignal | null> {
    try {
      const now = Date.now();
      const lookbackDays = INTERVAL_LOOKBACK_DAYS[interval] ?? LOOKBACK_DAYS;
      const startTime = now - lookbackDays * 24 * 60 * 60 * 1000;

      const klines = await this.fetchFuturesKlines(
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

      const signal = this.computeCombined(symbol, candles, marketData);
      return signal;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Ichimoku combined evaluation failed for ${symbol} on ${exchange}`,
        msg,
      );
      return null;
    }
  }

  private async fetchFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit: number,
    exchange: SupportedExchange,
  ) {
    const tryExchange = async (ex: SupportedExchange) =>
      withRetry(
        () =>
          this.klineService.getFuturesKlines(
            symbol,
            interval,
            startTime,
            endTime,
            limit,
            ex,
          ),
        { retries: 2, baseDelayMs: 400, label: `klines ${symbol} ${ex}` },
      );
    try {
      return await tryExchange(exchange);
    } catch (err) {
      if (exchange === 'binance') {
        this.logger.warn(
          `Binance klines failed for ${symbol}, falling back to bybit`,
        );
        try {
          return await tryExchange('bybit');
        } catch {
          throw err;
        }
      }
      throw err;
    }
  }

  private computeCombined(
    symbol: string,
    candles: {
      openTime: number;
      open: number;
      high: number;
      low: number;
      close: number;
    }[],
    marketData: Map<string, { marketCap: number; volume24h: number }>,
  ): IchimokuCombinedSignal | null {
    const n = candles.length;
    if (n < MIN_CANDLES) return null;

    const closes = candles.map((c) => c.close);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);

    const last = n - 1;

    // ============ Ichimoku Cloud ============
    // Tenkan-sen (9): (max high + min low) / 2 over last 9
    const tenkan = this.computeTenkanKijun(highs, lows, 8);
    // Kijun-sen (26): over last 26
    const kijun = this.computeTenkanKijun(highs, lows, 25);

    // Cloud at current candle comes from values plotted 26 periods ago
    const cloudIndex = last - 26;
    if (cloudIndex < 25) return null;

    const spanA = (tenkan[cloudIndex] + kijun[cloudIndex]) / 2;
    const spanBStart = cloudIndex - 51;
    if (spanBStart < 0) return null;

    const spanB =
      (this.highest(highs, spanBStart, cloudIndex) +
        this.lowest(lows, spanBStart, cloudIndex)) /
      2;

    const price = closes[last];
    const cloudTop = Math.max(spanA, spanB);
    const cloudBottom = Math.min(spanA, spanB);

    // Condition 1: Price above cloud
    const priceAboveCloud = price > cloudTop;
    if (!priceAboveCloud) return null;

    // ============ Lagging Span (Chikou) bullish breakout ============
    // Chikou plotted at chart position i = close[i + 26]
    const lastChikouPos = n - 27;
    if (lastChikouPos < 0) return null;

    const currentChikouValue = closes[last];
    const currentPriceHigh = highs[lastChikouPos];
    const isCurrentlyBullish = currentChikouValue > currentPriceHigh;
    if (!isCurrentlyBullish) return null;

    // Find most recent upward crossover
    let mostRecentCross: {
      barsAgo: number;
      chikouValue: number;
      crossPriceHigh: number;
    } | null = null;

    for (let j = 1; j <= lastChikouPos; j++) {
      const aboveNow = closes[j + 26] > highs[j];
      const aboveBefore = closes[j + 25] > highs[j - 1];
      if (aboveNow && !aboveBefore) {
        mostRecentCross = {
          barsAgo: lastChikouPos - j,
          chikouValue: closes[j + 26],
          crossPriceHigh: highs[j],
        };
      }
    }

    const marketInfo = marketData.get(symbol) ?? { marketCap: 0, volume24h: 0 };

    return {
      symbol,
      price,
      tenkan: tenkan[last],
      kijun: kijun[last],
      spanA,
      spanB,
      cloudTop,
      cloudBottom,
      chikouValue: currentChikouValue,
      crossPriceHigh: mostRecentCross?.crossPriceHigh ?? currentPriceHigh,
      barsAgo: mostRecentCross?.barsAgo ?? 0,
      signal: 'BUY',
      score: 0,
      volumeRatio: 0,
      oiChangePct: 0,
      fundingRate: 0,
      priceChangePct: 0,
      marketCap: marketInfo.marketCap,
      volume24h: marketInfo.volume24h,
    };
  }

  private computeTenkanKijun(
    highs: number[],
    lows: number[],
    lookback: number,
  ): number[] {
    const n = highs.length;
    const result: number[] = Array.from({ length: n }, () => NaN);

    for (let i = lookback; i < n; i++) {
      const hh = this.highest(highs, i - lookback, i);
      const ll = this.lowest(lows, i - lookback, i);
      result[i] = (hh + ll) / 2;
    }

    return result;
  }

  private highest(arr: number[], start: number, end: number): number {
    let max = arr[start];
    for (let i = start + 1; i <= end; i++) {
      if (arr[i] > max) max = arr[i];
    }
    return max;
  }

  private lowest(arr: number[], start: number, end: number): number {
    let min = arr[start];
    for (let i = start + 1; i <= end; i++) {
      if (arr[i] < min) min = arr[i];
    }
    return min;
  }

  async backtest(params: {
    symbol: string;
    interval?: string;
    exchange?: string;
    forwardBars?: number;
  }): Promise<{
    symbol: string;
    interval: string;
    exchange: string;
    forwardBars: number;
    totalSignals: number;
    wins: number;
    losses: number;
    timeouts: number;
    winRate: number;
    avgReturn: number;
  }> {
    const symbol = params.symbol.toUpperCase();
    const interval = params.interval ?? '1d';
    const exchange = (params.exchange as SupportedExchange) ?? 'binance';
    const forwardBars = params.forwardBars ?? 10;

    const now = Date.now();
    const lookbackDays = INTERVAL_LOOKBACK_DAYS[interval] ?? 200;
    const startTime = now - lookbackDays * 24 * 60 * 60 * 1000;

    const klines = await this.fetchFuturesKlines(
      symbol,
      interval,
      startTime,
      now,
      1000,
      exchange,
    );

    const empty = {
      symbol,
      interval,
      exchange,
      forwardBars,
      totalSignals: 0,
      wins: 0,
      losses: 0,
      timeouts: 0,
      winRate: 0,
      avgReturn: 0,
    };

    if (!klines || klines.length < MIN_CANDLES + forwardBars) {
      return empty;
    }

    const candles = klines.map((k) => ({
      openTime: k[0],
      open: parseFloat(k[1]),
      high: parseFloat(k[2]),
      low: parseFloat(k[3]),
      close: parseFloat(k[4]),
    }));

    const n = candles.length;
    let wins = 0;
    let losses = 0;
    let timeouts = 0;
    let totalReturn = 0;
    let totalSignals = 0;

    for (let i = MIN_CANDLES; i < n - forwardBars; i++) {
      const slice = candles.slice(0, i + 1);
      const sig = this.computeCombined(symbol, slice, new Map());
      if (!sig) continue;

      const entry = candles[i].close;
      const target = entry * 1.05;
      const stopLevel = Math.min(sig.cloudBottom, entry * 0.97);

      totalSignals++;
      let outcome: 'win' | 'loss' | 'timeout' = 'timeout';
      let ret = 0;
      for (let j = 1; j <= forwardBars; j++) {
        const c = candles[i + j];
        if (c.high >= target) {
          outcome = 'win';
          ret = ((target - entry) / entry) * 100;
          break;
        }
        if (c.low <= stopLevel) {
          outcome = 'loss';
          ret = ((stopLevel - entry) / entry) * 100;
          break;
        }
      }
      if (outcome === 'timeout') {
        const lastClose = candles[i + forwardBars].close;
        ret = ((lastClose - entry) / entry) * 100;
      }

      if (outcome === 'win') wins++;
      else if (outcome === 'loss') losses++;
      else timeouts++;
      totalReturn += ret;
    }

    return {
      symbol,
      interval,
      exchange,
      forwardBars,
      totalSignals,
      wins,
      losses,
      timeouts,
      winRate: totalSignals ? (wins / totalSignals) * 100 : 0,
      avgReturn: totalSignals ? totalReturn / totalSignals : 0,
    };
  }

  async getStoredUsdtSymbols(exchange?: string): Promise<string[]> {
    return this.klineService.getUsdtSymbols(exchange);
  }
}
