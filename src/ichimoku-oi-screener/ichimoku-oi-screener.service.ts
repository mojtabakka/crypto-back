import { Injectable, Logger } from '@nestjs/common';
import { Observable, Observer } from 'rxjs';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { VolumeMarketCapService } from 'src/volume-marketcap/volume-marketcap.service';
import { IchimokuCombinedService } from 'src/ichimoku-combined/ichimoku-combined.service';
import { MarketSignalService } from 'src/market-signal/market-signal.service';
import { NotificationGateway } from 'src/notification/notification.gateway';
import { SupportedExchange } from 'src/exchange/multi-exchange-kline.service';
import { ExchangeName } from 'src/exchange/exchange.service';
import type {
  FourFormulaSignal,
  IchimokuOIScanParams,
  IchimokuOIScanResult,
  IchimokuOISignal,
  OIClassification,
  ScanDirection,
  StreamMessage,
} from './types/ichimoku-oi-screener.types';

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 1000;
const MIN_VOLUME_RATIO = 1.2;
const MIN_CANDLES = 100;

interface FuturesSymbolEntity {
  symbol: string;
  quoteAsset: string;
  status: string;
  contractType: string;
}

@Injectable()
export class IchimokuOiScreenerService {
  private readonly logger = new Logger(IchimokuOiScreenerService.name);

  constructor(
    private readonly ichimokuService: IchimokuCombinedService,
    private readonly marketSignalService: MarketSignalService,
    private readonly klineService: MultiExchangeKlineService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly volumeMarketCapService: VolumeMarketCapService,
    private readonly notificationGateway: NotificationGateway,
  ) {}

  async scan(params: IchimokuOIScanParams = {}): Promise<IchimokuOIScanResult> {
    const interval = params.interval ?? '1d';
    const exchange: SupportedExchange = (params.exchange ??
      'binance') as SupportedExchange;
    const direction: ScanDirection = params.direction ?? 'ALL';

    if (exchange !== 'binance') {
      this.logger.log(
        `Ichimoku OI screener currently analyzes 4-factor data best on binance; got ${exchange}, using binance analysis.`,
      );
    }

    const ichimokuResult = await this.ichimokuService.scan({
      symbols: params.symbols,
      limit: params.limit ? Number(params.limit) : undefined,
      interval,
      exchange,
    });

    this.logger.log(
      `Ichimoku OI screener: ${ichimokuResult.matches.length}/${ichimokuResult.totalScanned} passed Chikou-up + above-cloud; analyzing 4-factor (price/OI/volume/funding)...`,
    );

    const enriched: IchimokuOISignal[] = [];

    for (let i = 0; i < ichimokuResult.matches.length; i += BATCH_SIZE) {
      const batch = ichimokuResult.matches.slice(i, i + BATCH_SIZE);
      for (const signal of batch) {
        this.notificationGateway.sendIchimokuOiScanProgress({
          symbol: signal.symbol,
          status: 'scanning',
          phase: 'four_formula',
          message: 'Analyzing 4 formulas...',
          timestamp: new Date().toISOString(),
        });
      }
      const results = await Promise.all(
        batch.map((signal) => this.enrichWithFourFactors(signal)),
      );
      for (const item of results) {
        if (item) enriched.push(item);
      }
      for (const signal of batch) {
        const enrichedSignal = results.find((r) => r?.symbol === signal.symbol);
        this.notificationGateway.sendIchimokuOiScanProgress({
          symbol: signal.symbol,
          status: enrichedSignal ? 'passed' : 'filtered_out',
          phase: 'four_formula',
          fourFormulaSignal: enrichedSignal?.fourFormulaSignal,
          volumeRatio: enrichedSignal?.volumeRatio,
          price: enrichedSignal?.price,
          data: enrichedSignal,
          message: enrichedSignal
            ? `4-factor: ${enrichedSignal.fourFormulaSignal} vol=${enrichedSignal.volumeRatio.toFixed(2)}x`
            : 'Filtered out (4-formula/volume)',
          timestamp: new Date().toISOString(),
        });
      }
      if (i + BATCH_SIZE < ichimokuResult.matches.length) {
        await this.sleep(BATCH_DELAY_MS);
      }
    }

    const bullish = enriched.filter(
      (s) =>
        (s.fourFormulaSignal === 'LONG' ||
          s.fourFormulaSignal === 'STRONG_LONG') &&
        s.volumeRatio >= MIN_VOLUME_RATIO,
    );

    bullish.sort(
      (a, b) =>
        b.volumeRatio - a.volumeRatio ||
        b.fourFormulaScore - a.fourFormulaScore,
    );

let bearish: IchimokuOISignal[] = [];

    if (direction === 'SHORT' || direction === 'ALL') {
      this.notificationGateway.sendIchimokuOiScanProgress({
        symbol: '*',
        status: 'scanning',
        phase: 'bearish',
        message: 'Starting bearish scan...',
        timestamp: new Date().toISOString(),
      });
      bearish = await this.scanBearish(
        params.symbols,
        params.limit ? Number(params.limit) : undefined,
        interval,
        exchange,
        ichimokuResult.matches.map((s) => s.symbol),
      );
      bearish.sort(
        (a, b) =>
          b.volumeRatio - a.volumeRatio ||
          b.fourFormulaScore - a.fourFormulaScore,
      );
    }

    const allMatches =
      direction === 'LONG' ? bullish : [...bullish, ...bearish];

    this.notificationGateway.sendIchimokuOiScanProgress({
      symbol: '*',
      status: 'passed',
      phase: 'complete',
      message: `Scan complete: ${allMatches.length} matches found`,
      timestamp: new Date().toISOString(),
    });

    this.logger.log(
      `Ichimoku OI screener complete: direction=${direction}, ichimoku=${ichimokuResult.matches.length}, analyzed=${enriched.length}, bullish=${bullish.length}, bearish=${bearish.length}, total=${allMatches.length}`,
    );

    return {
      timestamp: new Date().toISOString(),
      interval,
      exchange: 'binance',
      totalScanned: ichimokuResult.totalScanned,
      ichimokuMatches: ichimokuResult.matches.length,
      analyzedMatches: enriched.length,
      oiFilteredMatches: allMatches.length,
      matches: allMatches,
    };
  }

  scanStream(params: IchimokuOIScanParams = {}): Observable<StreamMessage> {
    return new Observable<StreamMessage>((observer) => {
      let heartbeat: NodeJS.Timeout;

      const startHeartbeat = () => {
        heartbeat = setInterval(() => {
          observer.next({
            type: 'progress',
            phase: 'heartbeat',
            message: 'still scanning...',
            timestamp: new Date().toISOString(),
          });
        }, 15000);
      };

      const stopHeartbeat = () => {
        if (heartbeat) clearInterval(heartbeat);
      };

      void (async () => {
        try {
          const interval = params.interval ?? '1d';
          const exchange: SupportedExchange = (params.exchange ??
            'binance') as SupportedExchange;
          const direction: ScanDirection = params.direction ?? 'ALL';

          observer.next({
            type: 'progress',
            phase: 'ichimoku',
            scanned: 0,
            total: 0,
            message: 'Running Ichimoku scan...',
            timestamp: new Date().toISOString(),
          });

          startHeartbeat();

          const ichimokuResult = await this.ichimokuService.scan({
            symbols: params.symbols,
            limit: params.limit ? Number(params.limit) : undefined,
            interval,
            exchange,
          });

          stopHeartbeat();

          observer.next({
            type: 'progress',
            phase: 'ichimoku',
            scanned: ichimokuResult.totalScanned,
            total: ichimokuResult.totalScanned,
            message: `Ichimoku scan complete: ${ichimokuResult.matches.length} matches`,
            timestamp: new Date().toISOString(),
          });

          const enrichedSignals: IchimokuOISignal[] = [];

          // Stream bullish matches one by one as they are enriched
          for (let i = 0; i < ichimokuResult.matches.length; i += BATCH_SIZE) {
            const batch = ichimokuResult.matches.slice(i, i + BATCH_SIZE);
            const results = await Promise.all(
              batch.map(async (signal) => {
                this.notificationGateway.sendIchimokuOiScanProgress({
                  symbol: signal.symbol,
                  status: 'scanning',
                  phase: 'four_formula',
                  message: `Analyzing ${signal.symbol}...`,
                  timestamp: new Date().toISOString(),
                });
                return this.enrichWithFourFactors(signal);
              }),
            );
            for (let j = 0; j < results.length; j++) {
              const item = results[j];
              const sym = batch[j].symbol;
              if (item) {
                enrichedSignals.push(item);
                this.notificationGateway.sendIchimokuOiScanProgress({
                  symbol: item.symbol,
                  status: 'passed',
                  phase: 'four_formula',
                  fourFormulaSignal: item.fourFormulaSignal,
                  volumeRatio: item.volumeRatio,
                  price: item.price,
                  data: item,
                  message: `${item.symbol} passed all filters`,
                  timestamp: new Date().toISOString(),
                });
                observer.next({
                  type: 'match',
                  data: item,
                  scanned: i + results.length,
                  total: ichimokuResult.matches.length,
                  phase: 'bullish',
                  timestamp: new Date().toISOString(),
                });
              } else {
                this.notificationGateway.sendIchimokuOiScanProgress({
                  symbol: sym,
                  status: 'filtered_out',
                  phase: 'four_formula',
                  message: `${sym} filtered out (4-factor or volume filter)`,
                  timestamp: new Date().toISOString(),
                });
              }
            }
            if (i + BATCH_SIZE < ichimokuResult.matches.length) {
              await this.sleep(BATCH_DELAY_MS);
            }
          }

          const bullish = enrichedSignals.filter(
            (s) =>
              (s.fourFormulaSignal === 'LONG' ||
                s.fourFormulaSignal === 'STRONG_LONG') &&
              s.volumeRatio >= MIN_VOLUME_RATIO,
          );
          bullish.sort(
            (a, b) =>
              b.volumeRatio - a.volumeRatio ||
              b.fourFormulaScore - a.fourFormulaScore,
          );

          let bearish: IchimokuOISignal[] = [];

          if (direction === 'SHORT' || direction === 'ALL') {
            observer.next({
              type: 'progress',
              phase: 'bearish',
              message: 'Starting bearish scan...',
              timestamp: new Date().toISOString(),
            });

            const bearishResults = await this.scanBearishStream(
              params.symbols,
              params.limit ? Number(params.limit) : undefined,
              interval,
              exchange,
              ichimokuResult.matches.map((s) => s.symbol),
              observer,
            );
            bearish = bearishResults;
            bearish.sort(
              (a, b) =>
                b.volumeRatio - a.volumeRatio ||
                b.fourFormulaScore - a.fourFormulaScore,
            );
          }

          const allMatches =
            direction === 'LONG' ? bullish : [...bullish, ...bearish];

          observer.next({
            type: 'complete',
            scanned: ichimokuResult.totalScanned,
            total: ichimokuResult.totalScanned,
            phase: 'complete',
            message: `Scan complete: ${allMatches.length} matches found`,
            timestamp: new Date().toISOString(),
          });

          observer.complete();
        } catch (error) {
          stopHeartbeat();
          const msg = error instanceof Error ? error.message : String(error);
          observer.next({
            type: 'error',
            message: msg,
            timestamp: new Date().toISOString(),
          });
          observer.error(error);
        }
      })();

      return () => stopHeartbeat();
    });
  }

  private async scanBearishStream(
    symbols?: string,
    limit?: number,
    interval?: string,
    exchange?: SupportedExchange,
    excludeSymbols: string[] = [],
    observer?: Observer<StreamMessage>,
  ): Promise<IchimokuOISignal[]> {
    let allSymbols: string[];

    if (symbols) {
      allSymbols = symbols
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
    } else {
      allSymbols = await this.getStoredUsdtSymbols();
    }

    const limitNum = limit ? Number(limit) : 0;
    const targetSymbols =
      limitNum > 0 ? allSymbols.slice(0, limitNum) : allSymbols;

    const symbolsToScan = targetSymbols.filter(
      (s) => !excludeSymbols.includes(s),
    );

    this.logger.log(
      `Ichimoku OI bearish scan: scanning ${symbolsToScan.length} symbols for bearish breakdown (interval=${interval}, exchange=${exchange})`,
    );

    const bearish: IchimokuOISignal[] = [];

    for (let i = 0; i < symbolsToScan.length; i += BATCH_SIZE) {
      const batch = symbolsToScan.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (sym) => {
          this.notificationGateway.sendIchimokuOiScanProgress({
            symbol: sym,
            status: 'scanning',
            phase: 'bearish',
            message: `Scanning bearish breakdown for ${sym}...`,
            timestamp: new Date().toISOString(),
          });
          return this.scanBearishSymbol(sym, interval ?? '1d', exchange ?? 'binance');
        }),
      );
      for (let j = 0; j < results.length; j++) {
        const item = results[j];
        if (item) {
          bearish.push(item);
          this.notificationGateway.sendIchimokuOiScanProgress({
            symbol: batch[j],
            status: 'passed',
            phase: 'bearish',
            fourFormulaSignal: item.fourFormulaSignal,
            volumeRatio: item.volumeRatio,
            price: item.price,
            data: item,
            message: `SHORT: ${item.fourFormulaSignal} vol=${item.volumeRatio.toFixed(2)}x`,
            timestamp: new Date().toISOString(),
          });
          observer?.next({
            type: 'match',
            data: item,
            scanned: i + results.length,
            total: symbolsToScan.length,
            phase: 'bearish',
            timestamp: new Date().toISOString(),
          });
        } else {
          this.notificationGateway.sendIchimokuOiScanProgress({
            symbol: batch[j],
            status: 'filtered_out',
            phase: 'bearish',
            message: 'No bearish breakdown / filtered out',
            timestamp: new Date().toISOString(),
          });
        }
      }
      if (i + BATCH_SIZE < symbolsToScan.length) {
        await this.sleep(BATCH_DELAY_MS);
      }
    }

    return bearish;
  }

  private async scanBearish(
    symbols?: string,
    limit?: number,
    interval?: string,
    exchange?: SupportedExchange,
    excludeSymbols: string[] = [],
  ): Promise<IchimokuOISignal[]> {
    let allSymbols: string[];

    if (symbols) {
      allSymbols = symbols
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
    } else {
      allSymbols = await this.getStoredUsdtSymbols();
    }

    const limitNum = limit ? Number(limit) : 0;
    const targetSymbols =
      limitNum > 0 ? allSymbols.slice(0, limitNum) : allSymbols;

    const symbolsToScan = targetSymbols.filter(
      (s) => !excludeSymbols.includes(s),
    );

    this.logger.log(
      `Ichimoku OI bearish scan: scanning ${symbolsToScan.length} symbols for bearish breakdown (interval=${interval}, exchange=${exchange})`,
    );

    const bearish: IchimokuOISignal[] = [];

    for (let i = 0; i < symbolsToScan.length; i += BATCH_SIZE) {
      const batch = symbolsToScan.slice(i, i + BATCH_SIZE);
      for (const sym of batch) {
        this.notificationGateway.sendIchimokuOiScanProgress({
          symbol: sym,
          status: 'scanning',
          phase: 'bearish',
          message: 'Scanning bearish breakdown...',
          timestamp: new Date().toISOString(),
        });
      }
      const results = await Promise.all(
        batch.map((sym) =>
          this.scanBearishSymbol(sym, interval ?? '1d', exchange ?? 'binance'),
        ),
      );
      for (let j = 0; j < results.length; j++) {
        const item = results[j];
        if (item) {
          bearish.push(item);
          this.notificationGateway.sendIchimokuOiScanProgress({
            symbol: batch[j],
            status: 'passed',
            phase: 'bearish',
            fourFormulaSignal: item.fourFormulaSignal,
            volumeRatio: item.volumeRatio,
            price: item.price,
            data: item,
            message: `SHORT: ${item.fourFormulaSignal} vol=${item.volumeRatio.toFixed(2)}x`,
            timestamp: new Date().toISOString(),
          });
        } else {
          this.notificationGateway.sendIchimokuOiScanProgress({
            symbol: batch[j],
            status: 'filtered_out',
            phase: 'bearish',
            message: 'No bearish breakdown / filtered out',
            timestamp: new Date().toISOString(),
          });
        }
      }
      if (i + BATCH_SIZE < symbolsToScan.length) {
        await this.sleep(BATCH_DELAY_MS);
      }
    }

    bearish.sort(
      (a, b) =>
        b.volumeRatio - a.volumeRatio ||
        b.fourFormulaScore - a.fourFormulaScore,
    );

    return bearish;
  }

  private async scanBearishSymbol(
    symbol: string,
    interval: string,
    exchange: SupportedExchange,
  ): Promise<IchimokuOISignal | null> {
    try {
      const now = Date.now();
      const lookbackDays = 200;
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
        volume: parseFloat(k[5]),
      }));

      const lastCandle = candles[candles.length - 1];
      const price = lastCandle.close;

      const closes = candles.map((c) => c.close);
      const highs = candles.map((c) => c.high);
      const lows = candles.map((c) => c.low);

      const cloudIndex = candles.length - 1 - 26;
      if (cloudIndex < 25) return null;

      const tenkan = this.computeTenkanKijun(highs, lows, 9);
      const kijun = this.computeTenkanKijun(highs, lows, 26);

      const spanA = (tenkan[cloudIndex] + kijun[cloudIndex]) / 2;
      const spanBStart = cloudIndex - 51;
      if (spanBStart < 0) return null;

      const spanB =
        (this.highest(highs, spanBStart, cloudIndex) +
          this.lowest(lows, spanBStart, cloudIndex)) /
        2;

      const cloudTop = Math.max(spanA, spanB);
      const cloudBottom = Math.min(spanA, spanB);

      if (price >= cloudBottom) {
        return null;
      }

      const analysis = await this.marketSignalService.analyzeSymbol(
        symbol,
        startTime,
        now,
        exchange as ExchangeName,
      );
      const tf1h =
        analysis.timeframes.find((t) => t.timeframe === '1h') ??
        analysis.timeframes[analysis.timeframes.length - 1];

      const priceChangePct = tf1h?.priceChange ?? 0;
      const oiChangePct = tf1h?.oiChange ?? 0;
      const volumeRatio = tf1h?.volumeRatio ?? 0;
      const fundingRate = tf1h?.fundingRate ?? 0;
      const fourFormulaSignal = this.normalizeSignal(analysis.finalSignal);
      const classification = this.classify(priceChangePct, oiChangePct);

      if (
        fourFormulaSignal !== 'SHORT' &&
        fourFormulaSignal !== 'STRONG_SHORT'
      ) {
        return null;
      }

      if (volumeRatio < MIN_VOLUME_RATIO) {
        return null;
      }

      return {
        symbol,
        price,
        priceChangePct,
        oiChangePct,
        volumeRatio,
        fundingRate,
        classification,
        fourFormulaSignal,
        fourFormulaScore: analysis.finalScore ?? 0,
        tenkan: tenkan[candles.length - 1],
        kijun: kijun[candles.length - 1],
        spanA,
        spanB,
        cloudTop,
        cloudBottom,
        chikouValue: closes[candles.length - 2],
        breakoutLevel: cloudBottom,
        barsSinceCross: 0,
        signal: 'SELL',
        score: analysis.finalScore ?? 0,
        marketCap: 0,
        volume24h: 0,
        targetPrice1: price * 0.95,
        targetPrice2: price * 0.85,
        stopLoss: cloudTop,
        targetProfit1Pct: ((price - price * 0.95) / price) * 100,
        targetProfit2Pct: ((price - price * 0.85) / price) * 100,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Ichimoku bearish scan failed for ${symbol}: ${msg}`);
      return null;
    }
  }

  private async enrichWithFourFactors(signal: {
    symbol: string;
    price: number;
    tenkan: number;
    kijun: number;
    spanA: number;
    spanB: number;
    cloudTop: number;
    cloudBottom: number;
    chikouValue: number;
    crossPriceHigh: number;
    barsAgo: number;
  }): Promise<IchimokuOISignal | null> {
    try {
      const endTime = Date.now();
      const startTime = endTime - 24 * 60 * 60 * 1000;
      const analysis = await this.marketSignalService.analyzeSymbol(
        signal.symbol,
        startTime,
        endTime,
        'binance',
      );
      const tf1h =
        analysis.timeframes.find((t) => t.timeframe === '1h') ??
        analysis.timeframes[analysis.timeframes.length - 1];

      const priceChangePct = tf1h?.priceChange ?? 0;
      const oiChangePct = tf1h?.oiChange ?? 0;
      const volumeRatio = tf1h?.volumeRatio ?? 0;
      const fundingRate = tf1h?.fundingRate ?? 0;
      const fourFormulaSignal = this.normalizeSignal(analysis.finalSignal);
      const classification = this.classify(priceChangePct, oiChangePct);

      return {
        symbol: signal.symbol,
        price: signal.price,
        priceChangePct,
        oiChangePct,
        volumeRatio,
        fundingRate,
        classification,
        fourFormulaSignal,
        fourFormulaScore: analysis.finalScore ?? 0,
        tenkan: signal.tenkan,
        kijun: signal.kijun,
        spanA: signal.spanA,
        spanB: signal.spanB,
        cloudTop: signal.cloudTop,
        cloudBottom: signal.cloudBottom,
        chikouValue: signal.chikouValue,
        breakoutLevel: signal.crossPriceHigh,
        barsSinceCross: signal.barsAgo,
        signal: 'BUY',
        score: analysis.finalScore ?? 0,
        marketCap: 0,
        volume24h: 0,
        targetPrice1: signal.cloudTop * 1.05,
        targetPrice2: signal.cloudTop * 1.15,
        stopLoss: signal.cloudBottom,
        targetProfit1Pct:
          ((signal.cloudTop * 1.05 - signal.price) / signal.price) * 100,
        targetProfit2Pct:
          ((signal.cloudTop * 1.15 - signal.price) / signal.price) * 100,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `4-factor enrichment failed for ${signal.symbol}: ${msg}`,
      );
      return null;
    }
  }

  private normalizeSignal(signal: string): FourFormulaSignal {
    if (
      signal === 'STRONG_LONG' ||
      signal === 'LONG' ||
      signal === 'NEUTRAL' ||
      signal === 'SHORT' ||
      signal === 'STRONG_SHORT'
    ) {
      return signal;
    }
    return 'NEUTRAL';
  }

  private classify(
    priceChangePct: number,
    oiChangePct: number,
  ): OIClassification {
    const priceUp = priceChangePct > 0;
    const priceDown = priceChangePct < 0;
    const oiUp = oiChangePct > 0;
    const oiDown = oiChangePct < 0;

    if (priceUp && oiUp) return 'LONG_BUILDUP';
    if (priceUp && oiDown) return 'SHORT_COVERING';
    if (priceDown && oiDown) return 'LONG_LIQUIDATION';
    if (priceDown && oiUp) return 'SHORT_BUILDUP';

    return 'NEUTRAL';
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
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

  private async getStoredUsdtSymbols(): Promise<string[]> {
    const stored = await this.futuresSymbolsService.getStoredSymbols();
    const symbols: string[] = [];
    for (const s of stored.symbols as FuturesSymbolEntity[]) {
      if (
        s.quoteAsset === 'USDT' &&
        s.status === 'TRADING' &&
        s.contractType === 'PERPETUAL'
      ) {
        symbols.push(s.symbol);
      }
    }
    return symbols;
  }
}
