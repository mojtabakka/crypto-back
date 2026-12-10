import { Injectable, Logger } from '@nestjs/common';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { VolumeMarketCapService } from 'src/volume-marketcap/volume-marketcap.service';
import {
  IchimokuHighConfidenceGateway,
  ScanProgress,
} from './ichimoku-high-confidence.gateway';
import type {
  IchimokuHighConfidenceScanParams,
  IchimokuHighConfidenceScanResult,
  IchimokuHighConfidenceSignal,
  TimeframeAnalysis,
} from './types/ichimoku-high-confidence.types';

type SupportedExchange = 'binance' | 'bybit' | 'mexc' | 'toobit' | 'okx';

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

interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

@Injectable()
export class IchimokuHighConfidenceService {
  private readonly logger = new Logger(IchimokuHighConfidenceService.name);

  constructor(
    private readonly klineService: MultiExchangeKlineService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly volumeMarketCapService: VolumeMarketCapService,
    private readonly gateway: IchimokuHighConfidenceGateway,
  ) {}

  private generateScanId(): string {
    return `scan_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  private emitProgress(scanId: string, progress: ScanProgress): void {
    this.gateway.broadcastProgress(scanId, progress);
  }

  async scan(
    params: IchimokuHighConfidenceScanParams = {},
  ): Promise<IchimokuHighConfidenceScanResult> {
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

    const exchange = ((params.exchange as string)?.toLowerCase() ??
      'binance') as SupportedExchange;
    const minScore = params.minScore ?? 75;
    const minVolumeRatio = params.minVolumeRatio ?? 1.2;
    const requireFutureCloud = params.requireFutureCloud ?? true;
    const requireChikouConfirm = params.requireChikouConfirm ?? true;

    const scanId = params.scanId ?? this.generateScanId();

    this.emitProgress(scanId, {
      type: 'progress',
      scanId,
      processed: 0,
      total: targetSymbols.length,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: `High Confidence Ichimoku scan started for ${targetSymbols.length} symbols (exchange=${exchange}, minScore=${minScore})`,
    });

    const marketData =
      await this.volumeMarketCapService.getCoinMarketMap(exchange);

    const concurrency = 5;
    const matches: IchimokuHighConfidenceSignal[] = [];
    const startTime = Date.now();
    const logInterval = Math.max(1, Math.floor(targetSymbols.length / 20)); // Log ~20 times
    let processed = 0;
    let filtered = 0;

    for (let i = 0; i < targetSymbols.length; i += concurrency) {
      const batch = targetSymbols.slice(i, i + concurrency);
      const results = await Promise.all(
        batch.map((sym) => {
          this.logger.log(`[${exchange}] scanning ${sym}`);
          return this.evaluateSymbol(
            sym,
            exchange,
            marketData,
            minScore,
            minVolumeRatio,
            requireFutureCloud,
            requireChikouConfirm,
            scanId,
          );
        }),
      );
      results.forEach((signal, idx) => {
        const sym = batch[idx];
        if (signal) {
          matches.push(signal);
          this.emitProgress(scanId, {
            type: 'debug',
            scanId,
            processed,
            total: targetSymbols.length,
            matches: matches.length,
            filtered,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: `[${exchange}] [${sym}] ✅ ACCEPTED`,
            details: { symbol: sym, reason: 'match_found', signal },
          });
        } else {
          filtered++;
          this.emitProgress(scanId, {
            type: 'debug',
            scanId,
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

      // Progress logging
      if (
        i % (concurrency * logInterval) === 0 ||
        i + concurrency >= targetSymbols.length
      ) {
        const elapsed = (Date.now() - startTime) / 1000;
        const rate = processed / elapsed;
        const eta = rate > 0 ? (targetSymbols.length - processed) / rate : 0;
        const pct = ((processed / targetSymbols.length) * 100).toFixed(1);

        this.emitProgress(scanId, {
          type: 'progress',
          scanId,
          processed,
          total: targetSymbols.length,
          matches: matches.length,
          filtered,
          rate,
          elapsed,
          eta,
          message: `Progress: ${processed}/${targetSymbols.length} (${pct}%) | Matches: ${matches.length} | Filtered: ${filtered} | Rate: ${rate.toFixed(1)} sym/s | Elapsed: ${elapsed.toFixed(0)}s | ETA: ${eta.toFixed(0)}s`,
        });
      }
    }

    matches.sort((a, b) => b.score - a.score);

    const totalElapsed = (Date.now() - startTime) / 1000;
    const summary = {
      strong: matches.filter((m) => m.validity === 'STRONG').length,
      moderate: matches.filter((m) => m.validity === 'MODERATE').length,
      weak: matches.filter((m) => m.validity === 'WEAK').length,
    };

    this.emitProgress(scanId, {
      type: 'complete',
      scanId,
      processed: targetSymbols.length,
      total: targetSymbols.length,
      matches: matches.length,
      filtered,
      rate: targetSymbols.length / totalElapsed,
      elapsed: totalElapsed,
      eta: 0,
      message: `Scan complete! ${targetSymbols.length} symbols in ${totalElapsed.toFixed(1)}s | Matches: ${matches.length} (Strong: ${summary.strong}, Moderate: ${summary.moderate}, Weak: ${summary.weak}) | Filtered: ${filtered} | Rate: ${(targetSymbols.length / totalElapsed).toFixed(1)} sym/s`,
    });

    // Clear buffer after scan completes
    this.gateway.clearBuffer(scanId);

    return {
      timestamp: new Date().toISOString(),
      exchange,
      totalScanned: targetSymbols.length,
      matches,
      summary,
    };
  }

  private async evaluateSymbol(
    symbol: string,
    exchange: SupportedExchange,
    marketData: Map<string, { marketCap: number; volume24h: number }>,
    minScore: number,
    minVolumeRatio: number,
    requireFutureCloud: boolean,
    requireChikouConfirm: boolean,
    scanId: string,
  ): Promise<IchimokuHighConfidenceSignal | null> {
    try {
      // Log start of symbol evaluation
      this.emitProgress(scanId, {
        type: 'debug',
        scanId,
        processed: 0,
        total: 0,
        matches: 0,
        filtered: 0,
        rate: 0,
        elapsed: 0,
        eta: 0,
        message: `[${exchange}] [${symbol}] Starting analysis...`,
        details: { symbol, reason: 'start_analysis' },
      });

      // Analyze across 3 timeframes: 1w, 1d, 4h
      const timeframes: Array<'1w' | '1d' | '4h'> = ['1w', '1d', '4h'];
      const analyses: TimeframeAnalysis[] = [];

      for (const interval of timeframes) {
        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `[${exchange}] [${symbol}] Analyzing ${interval} timeframe...`,
          details: { symbol, reason: `analyzing_${interval}` },
        });

        const analysis = await this.analyzeTimeframe(
          symbol,
          interval,
          exchange,
        );
        if (!analysis) {
          this.emitProgress(scanId, {
            type: 'debug',
            scanId,
            processed: 0,
            total: 0,
            matches: 0,
            filtered: 0,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: `[${exchange}] [${symbol}] Insufficient data for ${interval}`,
            details: { symbol, reason: 'insufficient_data' },
          });
          return null; // Not enough data
        }
        analyses.push(analysis);

        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `[${exchange}] [${symbol}] ${interval} done: priceAboveCloud=${analysis.priceAboveCloud}, hasBreakout=${analysis.hasBreakout}, tkCross=${analysis.tkCrossType}, futureCloudGreen=${analysis.futureCloudGreen}`,
          details: { symbol, reason: `${interval}_complete` },
        });
      }

      const primary = analyses.find((a) => a.interval === '1d')!;
      const weekly = analyses.find((a) => a.interval === '1w')!;
      const fourHour = analyses.find((a) => a.interval === '4h')!;

      // Must have at least 2 timeframes showing breakout
      const breakoutCount =
        (weekly.hasBreakout ? 1 : 0) +
        (primary.hasBreakout ? 1 : 0) +
        (fourHour.hasBreakout ? 1 : 0);

      if (breakoutCount < 2) {
        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `${symbol}: Breakout count ${breakoutCount} < 2`,
          details: { symbol, reason: 'breakout_count_low' },
        });
        return null;
      }

      // Get detailed 1d analysis for entry/exit levels
      const dailyDetail = await this.getDetailedAnalysis(
        symbol,
        '1d',
        exchange,
      );
      if (!dailyDetail) {
        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `${symbol}: No detailed analysis`,
          details: { symbol, reason: 'no_detailed_analysis' },
        });
        return null;
      }

      // Volume filter
      if (dailyDetail.volumeRatio < minVolumeRatio) {
        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `${symbol}: Volume ratio ${dailyDetail.volumeRatio.toFixed(2)}x < ${minVolumeRatio}`,
          details: { symbol, reason: 'volume_ratio_low' },
        });
        return null;
      }

      // Future Cloud filter
      if (requireFutureCloud && !dailyDetail.futureCloudGreen) {
        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `${symbol}: Future cloud not green`,
          details: { symbol, reason: 'future_cloud_not_green' },
        });
        return null;
      }

      // Chikou filter
      if (requireChikouConfirm && !dailyDetail.chikouAbovePrice26) {
        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `${symbol}: Chikou not confirming`,
          details: { symbol, reason: 'chikou_not_confirming' },
        });
        return null;
      }

      // Calculate entry, SL, TP levels
      const { entryPrice, stopLoss, takeProfit1, takeProfit2, takeProfit3 } =
        this.calculateLevels(dailyDetail);

      const riskRewardRatio =
        stopLoss > 0 ? (takeProfit1 - entryPrice) / (entryPrice - stopLoss) : 0;

      if (riskRewardRatio < 1.5) {
        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `${symbol}: R:R ${riskRewardRatio.toFixed(2)} < 1.5`,
          details: { symbol, reason: 'risk_reward_low' },
        });
        return null; // Minimum 1:1.5 R:R
      }

      // Final scoring
      const { score, validity, validityReasons } = this.calculateFinalScore(
        dailyDetail,
        analyses,
        breakoutCount,
      );

      if (score < minScore) {
        this.emitProgress(scanId, {
          type: 'debug',
          scanId,
          processed: 0,
          total: 0,
          matches: 0,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `${symbol}: Score ${score} < ${minScore}`,
          details: { symbol, reason: 'score_low' },
        });
        return null;
      }

      this.emitProgress(scanId, {
        type: 'debug',
        scanId,
        processed: 0,
        total: 0,
        matches: 0,
        filtered: 0,
        rate: 0,
        elapsed: 0,
        eta: 0,
        message: `[${exchange}] [${symbol}] ✅ MATCH! Score=${score}, Validity=${validity}, R:R=${riskRewardRatio.toFixed(2)}, Entry=${entryPrice.toFixed(4)}, SL=${stopLoss.toFixed(4)}`,
        details: {
          symbol,
          reason: 'match_found',
          score,
          validity,
          riskRewardRatio,
        },
      });

      this.logger.debug(
        `${symbol}: MATCH! Score=${score}, Validity=${validity}, R:R=${riskRewardRatio.toFixed(2)}`,
      );

      const marketInfo = marketData.get(symbol) ?? {
        marketCap: 0,
        volume24h: 0,
      };

      return {
        symbol,
        price: dailyDetail.price,
        interval: '1d',
        exchange,
        tenkan: dailyDetail.tenkan,
        kijun: dailyDetail.kijun,
        spanA: dailyDetail.spanA,
        spanB: dailyDetail.spanB,
        cloudTop: dailyDetail.cloudTop,
        cloudBottom: dailyDetail.cloudBottom,
        chikou: dailyDetail.chikou,
        weeklyBreakout: weekly.hasBreakout,
        dailyBreakout: primary.hasBreakout,
        fourHourBreakout: fourHour.hasBreakout,
        breakoutCount,
        tkCrossType: dailyDetail.tkCrossType,
        tkCrossBarsAgo: dailyDetail.tkCrossBarsAgo,
        tkCrossPrice: dailyDetail.tkCrossPrice,
        priceDistanceToCloudBottomPct:
          dailyDetail.priceDistanceToCloudBottomPct,
        wasAboveCloud: dailyDetail.wasAboveCloud,
        barsSinceAboveCloud: dailyDetail.barsSinceAboveCloud,
        futureCloudGreen: dailyDetail.futureCloudGreen,
        futureCloudTop: dailyDetail.futureCloudTop,
        futureCloudBottom: dailyDetail.futureCloudBottom,
        tenkanSlope: dailyDetail.tenkanSlope,
        kijunSlope: dailyDetail.kijunSlope,
        chikouAbovePrice26: dailyDetail.chikouAbovePrice26,
        volumeRatio: dailyDetail.volumeRatio,
        cloudThicknessPct: dailyDetail.cloudThicknessPct,
        score,
        validity,
        validityReasons,
        marketCap: marketInfo.marketCap,
        volume24h: marketInfo.volume24h,
        entryPrice,
        stopLoss,
        takeProfit1,
        takeProfit2,
        takeProfit3,
        riskRewardRatio,
        signal: 'BUY',
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.debug(`Evaluation error for ${symbol}: ${msg}`);
      return null;
    }
  }

  private async analyzeTimeframe(
    symbol: string,
    interval: string,
    exchange: SupportedExchange,
  ): Promise<TimeframeAnalysis | null> {
    try {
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

      if (!klines || klines.length < MIN_CANDLES) return null;

      const candles: Candle[] = klines.map((k) => ({
        openTime: k[0],
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
      }));

      return this.computeTimeframeAnalysis(candles, interval);
    } catch (error) {
      this.logger.debug(`Timeframe ${interval} failed for ${symbol}: ${error}`);
      return null;
    }
  }

  private computeTimeframeAnalysis(
    candles: Candle[],
    interval: string,
  ): TimeframeAnalysis {
    const n = candles.length;
    const closes = candles.map((c) => c.close);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);

    const last = n - 1;

    const tenkanSeries = this.computeTenkanKijun(highs, lows, 9);
    const kijunSeries = this.computeTenkanKijun(highs, lows, 26);

    const lastTenkan = tenkanSeries[last];
    const lastKijun = kijunSeries[last];

    const cloudIndex = last - 26;
    if (cloudIndex < 25) {
      return this.emptyAnalysis(interval);
    }

    const spanA = (tenkanSeries[cloudIndex] + kijunSeries[cloudIndex]) / 2;
    const spanBStart = cloudIndex - 51;
    if (spanBStart < 0) {
      return this.emptyAnalysis(interval);
    }

    const spanB =
      (this.highest(highs, spanBStart, cloudIndex) +
        this.lowest(lows, spanBStart, cloudIndex)) /
      2;

    const price = closes[last];
    const cloudTop = Math.max(spanA, spanB);
    const cloudBottom = Math.min(spanA, spanB);

    // TK Cross detection
    let tkCrossType: 'bullish' | 'bearish' | null = null;
    let tkCrossBarsAgo = 0;
    let tkCrossPrice = price;

    for (let i = last; i >= Math.max(1, last - 10); i--) {
      const prevTenkan = tenkanSeries[i - 1];
      const prevKijun = kijunSeries[i - 1];
      const currTenkan = tenkanSeries[i];
      const currKijun = kijunSeries[i];

      if (
        isNaN(prevTenkan) ||
        isNaN(prevKijun) ||
        isNaN(currTenkan) ||
        isNaN(currKijun)
      )
        continue;

      if (prevTenkan <= prevKijun && currTenkan > currKijun) {
        tkCrossType = 'bullish';
        tkCrossBarsAgo = last - i;
        tkCrossPrice = closes[i];
        break;
      }
      if (prevTenkan >= prevKijun && currTenkan < currKijun) {
        tkCrossType = 'bearish';
        tkCrossBarsAgo = last - i;
        tkCrossPrice = closes[i];
        break;
      }
    }

    // Future Cloud (26 periods ahead)
    const futureCloudIndex = last;
    const futureSpanA =
      (tenkanSeries[futureCloudIndex] + kijunSeries[futureCloudIndex]) / 2;
    const futureSpanBStart = futureCloudIndex - 51;
    let futureCloudGreen = false;
    let futureCloudTop = 0;
    let futureCloudBottom = 0;

    if (futureSpanBStart >= 0) {
      const futureSpanB =
        (this.highest(highs, futureSpanBStart, futureCloudIndex) +
          this.lowest(lows, futureSpanBStart, futureCloudIndex)) /
        2;
      futureCloudTop = Math.max(futureSpanA, futureSpanB);
      futureCloudBottom = Math.min(futureSpanA, futureSpanB);
      futureCloudGreen = futureSpanA > futureSpanB;
    }

    // Slopes
    const tenkanSlope = this.calculateSlope(tenkanSeries, last, 3);
    const kijunSlope = this.calculateSlope(kijunSeries, last, 3);

    // Chikou
    const chikouPos = n - 27;
    const chikouAbovePrice26 =
      chikouPos >= 0 && closes[last] > highs[chikouPos];

    // Volume
    const volumeRatio = this.calculateVolumeRatio(candles);

    // Cloud thickness
    const cloudThicknessPct =
      cloudTop > 0 ? ((cloudTop - cloudBottom) / cloudTop) * 100 : 0;

    // Breakout check
    const hasBreakout = price > cloudTop;

    // Price distance to cloud bottom
    const priceDistanceToCloudBottomPct =
      cloudBottom > 0 ? ((price - cloudBottom) / cloudBottom) * 100 : 0;

    // Was above cloud recently
    let wasAboveCloud = false;
    let barsSinceAboveCloud: number | null = null;
    for (let j = last - 1; j >= Math.max(0, last - 50); j--) {
      const cloudIdxJ = j - 26;
      if (cloudIdxJ < 25) continue;
      const spanA_j = (tenkanSeries[cloudIdxJ] + kijunSeries[cloudIdxJ]) / 2;
      const spanBStart_j = cloudIdxJ - 51;
      if (spanBStart_j < 0) continue;
      const spanB_j =
        (this.highest(highs, spanBStart_j, cloudIdxJ) +
          this.lowest(lows, spanBStart_j, cloudIdxJ)) /
        2;
      const cloudTop_j = Math.max(spanA_j, spanB_j);
      if (closes[j] > cloudTop_j) {
        wasAboveCloud = true;
        barsSinceAboveCloud = last - j;
        break;
      }
    }

    // Chikou value
    const chikou = chikouPos >= 0 ? closes[last] : 0;

    return {
      interval,
      tenkan: lastTenkan,
      kijun: lastKijun,
      spanA,
      spanB,
      cloudTop,
      cloudBottom,
      price,
      priceAboveCloud: price > cloudTop,
      priceBelowCloud: price < cloudBottom,
      tkCrossType,
      tkCrossBarsAgo,
      tkCrossPrice,
      futureCloudGreen,
      futureCloudTop,
      futureCloudBottom,
      tenkanSlope,
      kijunSlope,
      chikouAbovePrice26,
      volumeRatio,
      cloudThicknessPct,
      hasBreakout,
      priceDistanceToCloudBottomPct,
      wasAboveCloud,
      barsSinceAboveCloud,
      chikou,
    };
  }

  private async getDetailedAnalysis(
    symbol: string,
    interval: string,
    exchange: SupportedExchange,
  ): Promise<TimeframeAnalysis | null> {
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

    if (!klines || klines.length < MIN_CANDLES) return null;

    const candles: Candle[] = klines.map((k) => ({
      openTime: k[0],
      open: parseFloat(k[1]),
      high: parseFloat(k[2]),
      low: parseFloat(k[3]),
      close: parseFloat(k[4]),
      volume: parseFloat(k[5]),
    }));

    return this.computeTimeframeAnalysis(candles, interval);
  }

  private calculateLevels(daily: TimeframeAnalysis): {
    entryPrice: number;
    stopLoss: number;
    takeProfit1: number;
    takeProfit2: number;
    takeProfit3: number;
  } {
    const price = daily.price;
    const cloudBottom = daily.cloudBottom;
    const cloudTop = daily.cloudTop;
    const tenkan = daily.tenkan;
    const kijun = daily.kijun;

    // Entry: current price or slight pullback to Tenkan/Kijun
    let entryPrice = price;
    if (price > tenkan && price > kijun) {
      entryPrice = Math.min(tenkan, kijun); // Enter on pullback to faster line
    }

    // Stop Loss: below cloud bottom or recent swing low
    const stopLoss = Math.min(cloudBottom * 0.995, kijun * 0.99);

    // Take Profits based on cloud height and ATR-like measure
    const cloudHeight = cloudTop - cloudBottom;
    const takeProfit1 = entryPrice + cloudHeight * 0.5;
    const takeProfit2 = entryPrice + cloudHeight * 1.0;
    const takeProfit3 = entryPrice + cloudHeight * 1.618;

    return { entryPrice, stopLoss, takeProfit1, takeProfit2, takeProfit3 };
  }

  private calculateFinalScore(
    daily: TimeframeAnalysis,
    analyses: TimeframeAnalysis[],
    breakoutCount: number,
  ): {
    score: number;
    validity: 'STRONG' | 'MODERATE' | 'WEAK';
    validityReasons: string[];
  } {
    let score = 0;
    const reasons: string[] = [];

    // Base: Multi-timeframe breakout
    if (breakoutCount === 3) {
      score += 30;
      reasons.push('Breakout on all 3 timeframes (1w+1d+4h)');
    } else if (breakoutCount === 2) {
      score += 20;
      reasons.push('Breakout on 2 of 3 timeframes');
    }

    // TK Cross freshness
    if (daily.tkCrossType === 'bullish') {
      if (daily.tkCrossBarsAgo === 0) {
        score += 25;
        reasons.push('Fresh bullish TK cross (current bar)');
      } else if (daily.tkCrossBarsAgo <= 2) {
        score += 15;
        reasons.push(
          `Recent bullish TK cross (${daily.tkCrossBarsAgo} bars ago)`,
        );
      } else if (daily.tkCrossBarsAgo <= 5) {
        score += 8;
        reasons.push(`TK cross ${daily.tkCrossBarsAgo} bars ago`);
      }
    }

    // Price position
    if (daily.priceAboveCloud) {
      score += 15;
      reasons.push('Price above cloud (bullish)');
    } else if (daily.price > daily.cloudBottom) {
      score += 5;
      reasons.push('Price inside cloud (neutral)');
    }

    // Future Cloud confirmation
    if (daily.futureCloudGreen) {
      score += 20;
      reasons.push('Future cloud green (bullish confirmation)');
    } else {
      score -= 10;
      reasons.push('Future cloud red (against signal)');
    }

    // Slope confirmation
    if (daily.tenkanSlope > 0 && daily.kijunSlope > 0) {
      score += 15;
      reasons.push('Both Tenkan & Kijun rising');
    } else if (daily.tenkanSlope > 0) {
      score += 8;
      reasons.push('Tenkan rising');
    } else {
      reasons.push('Lines flat/falling');
    }

    // Chikou confirmation
    if (daily.chikouAbovePrice26) {
      score += 15;
      reasons.push('Chikou above price 26 bars ago');
    } else {
      score -= 10;
      reasons.push('Chikou against signal');
    }

    // Volume confirmation
    if (daily.volumeRatio >= 2.0) {
      score += 15;
      reasons.push(`Very high volume (${daily.volumeRatio.toFixed(2)}x)`);
    } else if (daily.volumeRatio >= 1.5) {
      score += 10;
      reasons.push(`High volume (${daily.volumeRatio.toFixed(2)}x)`);
    } else if (daily.volumeRatio >= 1.2) {
      score += 5;
      reasons.push(`Above avg volume (${daily.volumeRatio.toFixed(2)}x)`);
    } else {
      score -= 5;
      reasons.push(`Low volume (${daily.volumeRatio.toFixed(2)}x)`);
    }

    // Cloud thickness
    if (daily.cloudThicknessPct > 5) {
      score += 5;
      reasons.push('Thick cloud (strong S/R)');
    } else if (daily.cloudThicknessPct > 2) {
      score += 2;
      reasons.push('Moderate cloud thickness');
    }

    // Cloud Bottom Touch bonus (first touch)
    if (
      daily.wasAboveCloud &&
      daily.barsSinceAboveCloud !== null &&
      daily.barsSinceAboveCloud <= 10 &&
      daily.priceDistanceToCloudBottomPct <= 1.5
    ) {
      score += 10;
      reasons.push('First touch of cloud bottom after breakout');
    }

    // Clamp score
    score = Math.max(0, Math.min(100, score));

    let validity: 'STRONG' | 'MODERATE' | 'WEAK';
    if (score >= 80) validity = 'STRONG';
    else if (score >= 55) validity = 'MODERATE';
    else validity = 'WEAK';

    return { score, validity, validityReasons: reasons };
  }

  private emptyAnalysis(interval: string): TimeframeAnalysis {
    return {
      interval,
      tenkan: 0,
      kijun: 0,
      spanA: 0,
      spanB: 0,
      cloudTop: 0,
      cloudBottom: 0,
      price: 0,
      priceAboveCloud: false,
      priceBelowCloud: false,
      tkCrossType: null,
      tkCrossBarsAgo: 0,
      tkCrossPrice: 0,
      futureCloudGreen: false,
      futureCloudTop: 0,
      futureCloudBottom: 0,
      tenkanSlope: 0,
      kijunSlope: 0,
      chikouAbovePrice26: false,
      volumeRatio: 1,
      cloudThicknessPct: 0,
      hasBreakout: false,
      priceDistanceToCloudBottomPct: 0,
      wasAboveCloud: false,
      barsSinceAboveCloud: null,
      chikou: 0,
    };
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

  private calculateSlope(
    series: number[],
    index: number,
    lookback: number,
  ): number {
    if (index < lookback) return 0;
    const current = series[index];
    const past = series[index - lookback];
    if (isNaN(current) || isNaN(past) || past === 0) return 0;
    const diff = current - past;
    if (diff > past * 0.001) return 1;
    if (diff < -past * 0.001) return -1;
    return 0;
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

  private calculateVolumeRatio(candles: Candle[]): number {
    const n = candles.length;
    if (n < 20) return 1;
    const currentVolume = candles[n - 1].volume;
    const avgVolume =
      candles.slice(n - 20, n - 1).reduce((sum, c) => sum + c.volume, 0) / 19;
    return avgVolume > 0 ? currentVolume / avgVolume : 1;
  }

  private async getStoredUsdtSymbols(exchange?: string): Promise<string[]> {
    return this.klineService.getUsdtSymbols(exchange);
  }
}
