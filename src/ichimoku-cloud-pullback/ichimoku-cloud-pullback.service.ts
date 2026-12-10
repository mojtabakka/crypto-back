import { Injectable, Logger } from '@nestjs/common';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { VolumeMarketCapService } from 'src/volume-marketcap/volume-marketcap.service';
import {
  IchimokuCloudPullbackGateway,
  ScanProgress,
} from './ichimoku-cloud-pullback.gateway';
import type {
  IchimokuCloudPullbackScanParams,
  IchimokuCloudPullbackScanResult,
  IchimokuCloudPullbackSignal,
  PullbackType,
} from './types/ichimoku-cloud-pullback.types';

type SupportedExchange = 'binance' | 'bybit' | 'mexc' | 'toobit' | 'okx';

const LOOKBACK_DAYS = 200;
const MIN_CANDLES = 100;
const CLOUD_TOLERANCE_PCT = 1.5; // Price within 1.5% of cloud counts as "pullback to cloud"
const ABOVE_CLOUD_LOOKBACK_BARS = 30; // Look back this many bars to confirm price was above cloud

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

interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

@Injectable()
export class IchimokuCloudPullbackService {
  private readonly logger = new Logger(IchimokuCloudPullbackService.name);

  private readonly cancelledScans = new Set<string>();

  private readonly runningScans = new Map<
    string,
    Promise<IchimokuCloudPullbackScanResult>
  >();

  private readonly completedScans = new Map<
    string,
    { result: IchimokuCloudPullbackScanResult; expiresAt: number }
  >();

  private static readonly COMPLETED_TTL_MS = 10 * 60 * 1000;

  constructor(
    private readonly klineService: MultiExchangeKlineService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly volumeMarketCapService: VolumeMarketCapService,
    private readonly gateway: IchimokuCloudPullbackGateway,
  ) {}

  private generateScanId(): string {
    return `scan_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  /**
   * Request cancellation of a running scan by its scanId.
   * Returns true if the scan was currently marked as running/cancellable.
   */
  cancel(scanId: string): { cancelled: boolean; scanId: string } {
    this.cancelledScans.add(scanId);
    // Safety net: drop stale markers if the scan never observed them.
    setTimeout(
      () => this.cancelledScans.delete(scanId),
      10 * 60 * 1000,
    ).unref();
    this.logger.log(`Cancellation requested for scan ${scanId}`);
    this.emitProgress(scanId, {
      type: 'debug',
      processed: 0,
      total: 0,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: `Cancellation requested for scan ${scanId}. Stopping after current batch...`,
      details: { reason: 'cancel_requested' },
    });
    return { cancelled: true, scanId };
  }

  private emitProgress(
    scanId: string,
    progress: Omit<ScanProgress, 'scanId'>,
  ): void {
    this.gateway.broadcastProgress(scanId, { ...progress, scanId });
  }

  private logDebug(
    scanId: string,
    symbol: string,
    reason: string,
    message: string,
  ): void {
    this.logger.log(message);
    this.emitProgress(scanId, {
      type: 'debug',
      processed: 0,
      total: 0,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message,
      details: { symbol, reason },
    });
  }

  async scan(
    params: IchimokuCloudPullbackScanParams = {},
  ): Promise<IchimokuCloudPullbackScanResult> {
    const scanId = params.scanId ?? this.generateScanId();

    // If the client reconnects (e.g. page refresh) with the same scanId, do not
    // start a second scan: attach to the one already running, or return the
    // result it produced if it finished in the meantime.
    if (params.scanId) {
      const running = this.runningScans.get(scanId);
      if (running) {
        this.logger.log(`Attaching to already running scan ${scanId}`);
        return running;
      }

      const completed = this.completedScans.get(scanId);
      if (completed && completed.expiresAt > Date.now()) {
        this.logger.log(`Returning cached result for finished scan ${scanId}`);
        return completed.result;
      }
      if (completed) {
        this.completedScans.delete(scanId);
      }
    }

    const promise = this.executeScan(params, scanId);
    this.runningScans.set(scanId, promise);

    try {
      const result = await promise;
      this.completedScans.set(scanId, {
        result,
        expiresAt: Date.now() + IchimokuCloudPullbackService.COMPLETED_TTL_MS,
      });
      return result;
    } finally {
      this.runningScans.delete(scanId);
    }
  }

  private async executeScan(
    params: IchimokuCloudPullbackScanParams,
    scanId: string,
  ): Promise<IchimokuCloudPullbackScanResult> {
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

    // Default to 4h as requested
    const interval = params.interval ?? '4h';
    const exchange = ((params.exchange as string)?.toLowerCase() ??
      'binance') as SupportedExchange;

    // Clear any stale cancellation from a previous run with the same scanId
    this.cancelledScans.delete(scanId);

    this.logger.log(
      `Ichimoku Cloud Pullback scan started: ${targetSymbols.length} symbols, interval=${interval}, exchange=${exchange}, scanId=${scanId}`,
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
      message: `Ichimoku Cloud Pullback scan started for ${targetSymbols.length} symbols (${interval}, exchange=${exchange})`,
    });

    const marketData =
      await this.volumeMarketCapService.getCoinMarketMap(exchange);

    const concurrency = 5;
    const matches: IchimokuCloudPullbackSignal[] = [];
    const startTime = Date.now();
    const logInterval = Math.max(1, Math.floor(targetSymbols.length / 20));
    let processed = 0;
    let filtered = 0;
    let currentBatch: string[] = [];

    // Per-second heartbeat: emit which symbols are being worked on right now
    const heartbeat = setInterval(() => {
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = processed / elapsed;
      const eta = rate > 0 ? (targetSymbols.length - processed) / rate : 0;
      const pct = ((processed / targetSymbols.length) * 100).toFixed(1);
      this.emitProgress(scanId, {
        type: 'debug',
        processed,
        total: targetSymbols.length,
        matches: matches.length,
        filtered,
        rate,
        elapsed,
        eta,
        message:
          `[${elapsed.toFixed(0)}s] Working on: ${currentBatch.join(', ') || '-'} | ` +
          `Done: ${processed}/${targetSymbols.length} (${pct}%) | Matches: ${matches.length}`,
        details: { reason: 'heartbeat' },
      });
    }, 1000);

    try {
      for (let i = 0; i < targetSymbols.length; i += concurrency) {
        if (this.cancelledScans.has(scanId)) {
          this.logger.log(
            `Scan ${scanId} cancelled by request at ${processed}/${targetSymbols.length}`,
          );
          break;
        }

        const batch = targetSymbols.slice(i, i + concurrency);
        currentBatch = batch;
        const results = await Promise.all(
          batch.map((sym) => {
            this.logger.log(`[${exchange}] scanning ${sym}`);
            return this.evaluateSymbol(sym, interval, exchange, marketData, scanId);
          }),
        );
        if (this.cancelledScans.has(scanId)) {
          this.logger.log(
            `Scan ${scanId} cancelled by request after batch at ${processed}/${targetSymbols.length}`,
          );
          currentBatch = [];
          break;
        }
        for (const signal of results) {
          if (signal) {
            matches.push(signal);
          } else {
            filtered++;
          }
        }
        processed += batch.length;

        if (
          i % (concurrency * logInterval) === 0 ||
          i + concurrency >= targetSymbols.length
        ) {
          const elapsed = (Date.now() - startTime) / 1000;
          const rate = processed / elapsed;
          const eta = rate > 0 ? (targetSymbols.length - processed) / rate : 0;
          const pct = ((processed / targetSymbols.length) * 100).toFixed(1);
          this.logger.log(
            `Cloud Pullback progress: ${processed}/${targetSymbols.length} (${pct}%) | Matches: ${matches.length} | Filtered: ${filtered} | Rate: ${rate.toFixed(1)} sym/s | ETA: ${eta.toFixed(0)}s`,
          );

          this.emitProgress(scanId, {
            type: 'progress',
            processed,
            total: targetSymbols.length,
            matches: matches.length,
            filtered,
            rate,
            elapsed,
            eta,
            message: `Progress: ${processed}/${targetSymbols.length} (${pct}%) | Matches: ${matches.length} | Filtered: ${filtered} | Rate: ${rate.toFixed(1)} sym/s | ETA: ${eta.toFixed(0)}s`,
          });
        }
      }
    } finally {
      clearInterval(heartbeat);
    }

    matches.sort((a, b) => b.score - a.score);

    const cancelled = this.cancelledScans.delete(scanId);
    const totalElapsed = (Date.now() - startTime) / 1000;

    if (cancelled) {
      this.logger.log(
        `Cloud Pullback scan cancelled: ${processed}/${targetSymbols.length} symbols in ${totalElapsed.toFixed(1)}s | Matches: ${matches.length} | Filtered: ${filtered}`,
      );
      this.emitProgress(scanId, {
        type: 'complete',
        processed,
        total: targetSymbols.length,
        matches: matches.length,
        filtered,
        rate: processed / totalElapsed,
        elapsed: totalElapsed,
        eta: 0,
        message: `Scan cancelled after ${processed}/${targetSymbols.length} symbols in ${totalElapsed.toFixed(1)}s | Matches: ${matches.length} | Filtered: ${filtered}`,
        details: { reason: 'cancelled' },
      });

      this.gateway.clearBuffer(scanId);

      return {
        timestamp: new Date().toISOString(),
        interval,
        exchange,
        totalScanned: processed,
        matches,
      };
    }

    this.logger.log(
      `Cloud Pullback scan complete: ${targetSymbols.length} symbols in ${totalElapsed.toFixed(1)}s | Matches: ${matches.length} | Filtered: ${filtered} | Rate: ${(targetSymbols.length / totalElapsed).toFixed(1)} sym/s`,
    );

    this.emitProgress(scanId, {
      type: 'complete',
      processed: targetSymbols.length,
      total: targetSymbols.length,
      matches: matches.length,
      filtered,
      rate: targetSymbols.length / totalElapsed,
      elapsed: totalElapsed,
      eta: 0,
      message: `Scan complete! ${targetSymbols.length} symbols in ${totalElapsed.toFixed(1)}s | Matches: ${matches.length} | Filtered: ${filtered} | Rate: ${(targetSymbols.length / totalElapsed).toFixed(1)} sym/s`,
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
    scanId: string,
  ): Promise<IchimokuCloudPullbackSignal | null> {
    try {
      this.logDebug(
        scanId,
        symbol,
        'start_analysis',
        `[${exchange}] [${symbol}] Checking ${interval} candles for cloud pullback`,
      );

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
        this.logDebug(
          scanId,
          symbol,
          'insufficient_data',
          `[${exchange}] [${symbol}] Insufficient candles: ${klines?.length ?? 0}/${MIN_CANDLES}`,
        );
        return null;
      }

      const candles: Candle[] = klines.map((k) => ({
        openTime: k[0],
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
      }));

      const signal = this.computeCloudPullback(
        symbol,
        candles,
        marketData,
        scanId,
      );
      if (signal) {
        this.logDebug(
          scanId,
          symbol,
          'match_found',
          `[${exchange}] [${symbol}] ✅ ACCEPTED — type=${signal.pullbackType}, score=${signal.score}, barsSinceAboveCloud=${signal.barsSinceAboveCloud}`,
        );
        this.emitProgress(scanId, {
          type: 'debug',
          processed: 0, total: 0, matches: 0, filtered: 0,
          rate: 0, elapsed: 0, eta: 0,
          message: `[${exchange}] [${symbol}] ✅ ACCEPTED`,
          details: { symbol, reason: 'match_found', signal },
        });
      } else {
        this.logDebug(scanId, symbol, 'filtered_out', `[${exchange}] [${symbol}] ✗ rejected`);
      }
      return signal;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Ichimoku Cloud Pullback evaluation failed for ${symbol} on ${exchange}`,
        msg,
      );
      this.logDebug(
        scanId,
        symbol,
        'evaluation_error',
        `[${exchange}] [${symbol}] ✗ Error: ${msg}`,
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
    return this.klineService.getFuturesKlines(
      symbol,
      interval,
      startTime,
      endTime,
      limit,
      exchange,
    );
  }

  private computeCloudAt(
    highs: number[],
    lows: number[],
    tenkan: number[],
    kijun: number[],
    index: number,
  ): {
    spanA: number;
    spanB: number;
    cloudTop: number;
    cloudBottom: number;
  } | null {
    const cloudIndex = index - 26;
    if (cloudIndex < 25) return null;

    const spanA = (tenkan[cloudIndex] + kijun[cloudIndex]) / 2;
    const spanBStart = cloudIndex - 51;
    if (spanBStart < 0) return null;

    const spanB =
      (this.highest(highs, spanBStart, cloudIndex) +
        this.lowest(lows, spanBStart, cloudIndex)) /
      2;

    return {
      spanA,
      spanB,
      cloudTop: Math.max(spanA, spanB),
      cloudBottom: Math.min(spanA, spanB),
    };
  }

  private computeCloudPullback(
    symbol: string,
    candles: Candle[],
    marketData: Map<string, { marketCap: number; volume24h: number }>,
    scanId: string,
  ): IchimokuCloudPullbackSignal | null {
    const n = candles.length;
    if (n < MIN_CANDLES) return null;

    const closes = candles.map((c) => c.close);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);

    const last = n - 1;

    const tenkan = this.computeTenkanKijun(highs, lows, 8);
    const kijun = this.computeTenkanKijun(highs, lows, 25);

    const cloud = this.computeCloudAt(highs, lows, tenkan, kijun, last);
    if (!cloud) {
      this.logDebug(
        scanId,
        symbol,
        'cloud_not_computable',
        `[${symbol}] Not enough data to compute cloud`,
      );
      return null;
    }

    const { spanA, spanB, cloudTop, cloudBottom } = cloud;
    const price = closes[last];

    // Distance to cloud: positive above cloudTop, negative below cloudBottom
    let priceDistanceToCloudPct: number;
    if (price > cloudTop) {
      priceDistanceToCloudPct = ((price - cloudTop) / cloudTop) * 100;
    } else if (price < cloudBottom) {
      priceDistanceToCloudPct = ((price - cloudBottom) / cloudBottom) * 100;
    } else {
      priceDistanceToCloudPct = 0; // inside cloud
    }

    // Condition 1: price must currently be at/near the cloud (pullback zone)
    const tolerance = cloudTop * (CLOUD_TOLERANCE_PCT / 100);
    const inPullbackZone =
      price <= cloudTop + tolerance && price >= cloudBottom - tolerance;
    if (!inPullbackZone) {
      this.logDebug(
        scanId,
        symbol,
        'not_in_pullback_zone',
        `[${symbol}] Price ${price.toFixed(4)} not in pullback zone (cloud ${cloudBottom.toFixed(4)}-${cloudTop.toFixed(4)})`,
      );
      return null;
    }

    // Condition 2: price must have been ABOVE the cloud recently (wasAboveCloud)
    let barsSinceAboveCloud: number | null = null;
    for (
      let j = last - 1;
      j >= Math.max(0, last - ABOVE_CLOUD_LOOKBACK_BARS);
      j--
    ) {
      const c = this.computeCloudAt(highs, lows, tenkan, kijun, j);
      if (!c) continue;
      if (closes[j] > c.cloudTop) {
        barsSinceAboveCloud = last - j;
        break;
      }
    }

    if (barsSinceAboveCloud === null) {
      this.logDebug(
        scanId,
        symbol,
        'never_above_cloud',
        `[${symbol}] Was not above cloud in last ${ABOVE_CLOUD_LOOKBACK_BARS} bars`,
      );
      return null;
    }

    // Classify pullback type based on where price sits relative to cloud
    let pullbackType: PullbackType;
    if (price >= cloudTop - tolerance) {
      pullbackType = 'CLOUD_TOP';
    } else if (price <= cloudBottom + tolerance) {
      pullbackType = 'CLOUD_BOTTOM';
    } else {
      pullbackType = 'INSIDE_CLOUD';
    }

    // barsSincePullback: how many consecutive bars price has been at/inside cloud
    let barsSincePullback = 0;
    for (let j = last; j >= 0; j--) {
      const c = this.computeCloudAt(highs, lows, tenkan, kijun, j);
      if (!c) break;
      const t = c.cloudTop * (CLOUD_TOLERANCE_PCT / 100);
      const inZone =
        closes[j] <= c.cloudTop + t && closes[j] >= c.cloudBottom - t;
      if (inZone) {
        barsSincePullback++;
      } else {
        break;
      }
    }

    // Volume ratio (current vs 20-bar average)
    const currentVolume = candles[last].volume;
    const avgVolume =
      candles.slice(Math.max(0, n - 20)).reduce((sum, c) => sum + c.volume, 0) /
      Math.min(n, 20);
    const volumeRatio = avgVolume > 0 ? currentVolume / avgVolume : 1;

    // Score (0-100)
    let score = 0;
    // Closer to cloud = higher
    score += Math.max(0, 10 - Math.abs(priceDistanceToCloudPct)) * 4;
    // More recent above-cloud = higher
    if (barsSinceAboveCloud <= 5) score += 30;
    else if (barsSinceAboveCloud <= 10) score += 25;
    else if (barsSinceAboveCloud <= 20) score += 15;
    else score += 5;
    // Fresh pullback (1-3 bars) preferred
    if (barsSincePullback <= 3) score += 20;
    else if (barsSincePullback <= 6) score += 10;
    // Volume confirmation
    if (volumeRatio >= 1.5) score += 10;
    else if (volumeRatio >= 1.2) score += 5;
    score = Math.max(0, Math.min(100, score));

    // Bounce probability (0-100)
    let bounceProbability = Math.max(
      0,
      100 - Math.abs(priceDistanceToCloudPct) * 20,
    );
    if (barsSinceAboveCloud <= 10) bounceProbability += 20;
    else if (barsSinceAboveCloud <= 20) bounceProbability += 10;
    if (barsSincePullback <= 3) bounceProbability += 15;
    if (volumeRatio >= 1.5) bounceProbability += 10;
    else if (volumeRatio >= 1.2) bounceProbability += 5;
    bounceProbability = Math.max(0, Math.min(100, bounceProbability));

    const marketInfo = marketData.get(symbol) ?? { marketCap: 0, volume24h: 0 };

    this.logDebug(
      scanId,
      symbol,
      'pullback_detected',
      `[${symbol}] Pullback detected: type=${pullbackType}, dist=${priceDistanceToCloudPct.toFixed(2)}%, barsSinceAboveCloud=${barsSinceAboveCloud}, barsSincePullback=${barsSincePullback}`,
    );

    return {
      symbol,
      price,
      tenkan: tenkan[last],
      kijun: kijun[last],
      spanA,
      spanB,
      cloudTop,
      cloudBottom,
      pullbackType,
      priceDistanceToCloudPct,
      wasAboveCloud: true,
      barsSinceAboveCloud,
      barsSincePullback,
      bounceProbabilityPct: bounceProbability,
      signal: 'BUY',
      score,
      volumeRatio,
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

  async getStoredUsdtSymbols(exchange?: string): Promise<string[]> {
    return this.klineService.getUsdtSymbols(exchange);
  }
}
