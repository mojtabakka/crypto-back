import { Injectable, Logger } from '@nestjs/common';
import { sleep } from 'src/common/utils/sleep';
import { withRetry } from 'src/common/utils/retry';
import { Observable, Observer } from 'rxjs';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { VolumeMarketCapService } from 'src/volume-marketcap/volume-marketcap.service';
import { RedisService } from 'src/redis/redis.service';
import { IchimokuCombinedService } from 'src/ichimoku-combined/ichimoku-combined.service';
import { IchimokuOiScreenerGateway, ScanProgress } from './ichimoku-oi-screener.gateway';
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

const BATCH_SIZE = 10;
const BATCH_DELAY_MS = 500;
const MIN_VOLUME_RATIO = 1.2;
const MIN_CANDLES = 100;

type MarketDataMap = Map<string, { marketCap: number; volume24h: number }>;

interface FuturesSymbolEntity {
  symbol: string;
  quoteAsset: string;
  status: string;
  contractType: string;
}

@Injectable()
export class IchimokuOiScreenerService {
  private readonly logger = new Logger(IchimokuOiScreenerService.name);

  private readonly cancelledScans = new Set<string>();

  constructor(
    private readonly ichimokuService: IchimokuCombinedService,
    private readonly marketSignalService: MarketSignalService,
    private readonly klineService: MultiExchangeKlineService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly volumeMarketCapService: VolumeMarketCapService,
    private readonly notificationGateway: NotificationGateway,
    private readonly gateway: IchimokuOiScreenerGateway,
    private readonly redisService: RedisService,
  ) {}

  cancel(scanId: string): { cancelled: boolean; scanId: string } {
    this.cancelledScans.add(scanId);
    try {
      this.ichimokuService.cancel(scanId);
    } catch {
      // ignore
    }
    setTimeout(() => this.cancelledScans.delete(scanId), 60000);
    return { cancelled: true, scanId };
  }

  private emitProgress(scanId: string, progress: Omit<ScanProgress, 'scanId'>): void {
    this.gateway.broadcastProgress(scanId, { ...progress, scanId });
  }

  async scan(params: IchimokuOIScanParams = {}): Promise<IchimokuOIScanResult> {
    const interval = params.interval ?? '1d';
    const exchange: SupportedExchange = (params.exchange ??
      'binance') as SupportedExchange;
    const direction: ScanDirection = params.direction ?? 'ALL';
    const minVolumeRatio = params.minVolumeRatio ?? MIN_VOLUME_RATIO;
    const minCandles = params.minCandles ?? MIN_CANDLES;
    const minScore = params.minScore ?? 0;
    const volumeByMarketCap = params.volumeByMarketCap ?? false;
    const scanId =
      params.scanId ??
      `scan_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    const cacheKey = `ichimoku-oi-screener:scan:${exchange}:${interval}:${direction}:${params.symbols ?? 'all'}:${params.limit ?? 0}:${minVolumeRatio}:${minCandles}:${minScore}:${volumeByMarketCap}`;
    const cached = await this.redisService.getJson<IchimokuOIScanResult>(cacheKey);
    if (cached) {
      this.logger.log(`Cache hit for ${cacheKey}`);
      this.emitProgress(scanId, {
        type: 'complete',
        processed: cached.totalScanned,
        total: cached.totalScanned,
        matches: cached.oiFilteredMatches,
        filtered: 0,
        rate: 0,
        elapsed: 0,
        eta: 0,
        message: `Scan complete (cached): ${cached.oiFilteredMatches} matches found`,
      });
      this.gateway.clearBuffer(scanId);
      return cached;
    }

    this.emitProgress(scanId, {
      type: 'progress',
      processed: 0,
      total: 0,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: `Ichimoku OI screener started (${interval}, ${exchange})`,
    });

    const ichimokuResult = await this.ichimokuService.scan({
      symbols: params.symbols,
      limit: params.limit ? Number(params.limit) : undefined,
      interval,
      exchange,
      scanId,
    });

    this.logger.log(
      `Ichimoku OI screener: ${ichimokuResult.matches.length}/${ichimokuResult.totalScanned} passed Chikou-up + above-cloud; analyzing 4-factor (price/OI/volume/funding)...`,
    );

    const marketData =
      await this.volumeMarketCapService.getCoinMarketMap(exchange);

    const enriched: IchimokuOISignal[] = [];
    let filteredCount = 0;
    let processedFF = 0;
    const totalFF = ichimokuResult.matches.length;
    let cancelled = false;

    for (let i = 0; i < ichimokuResult.matches.length; i += BATCH_SIZE) {
      if (this.cancelledScans.has(scanId)) {
        cancelled = true;
        this.logger.log(`Scan ${scanId} cancelled by request`);
        break;
      }
      const batch = ichimokuResult.matches.slice(i, i + BATCH_SIZE);
      for (const signal of batch) {
        this.emitProgress(scanId, {
          type: 'debug',
          processed: processedFF,
          total: totalFF,
          matches: enriched.length,
          filtered: filteredCount,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `[${exchange}] [${signal.symbol}] analyzing 4 formulas...`,
          details: { symbol: signal.symbol, reason: 'four_factor_analysis' },
        });
      }
      const results = await Promise.all(
        batch.map((signal) =>
          this.enrichWithFourFactors(signal, exchange, marketData),
        ),
      );
      if (this.cancelledScans.has(scanId)) {
        cancelled = true;
        this.logger.log(`Scan ${scanId} cancelled by request after batch`);
        break;
      }
      for (const item of results) {
        if (item) enriched.push(item);
      }
      for (let j = 0; j < batch.length; j++) {
        const signal = batch[j];
        const enrichedSignal = results[j];
        if (enrichedSignal) {
          this.emitProgress(scanId, {
            type: 'debug',
            processed: processedFF,
            total: totalFF,
            matches: enriched.length,
            filtered: filteredCount,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: `4-factor: ${enrichedSignal.fourFormulaSignal} vol=${enrichedSignal.volumeRatio.toFixed(2)}x`,
            details: {
              symbol: signal.symbol,
              reason: 'enrichment_complete',
              signal: enrichedSignal,
            },
          });
        } else {
          filteredCount++;
          this.emitProgress(scanId, {
            type: 'debug',
            processed: processedFF,
            total: totalFF,
            matches: enriched.length,
            filtered: filteredCount,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: 'Filtered out (4-formula/volume)',
            details: { symbol: signal.symbol, reason: 'filtered_out' },
          });
        }
      }
      processedFF += batch.length;
      this.emitProgress(scanId, {
        type: 'progress',
        processed: processedFF,
        total: totalFF,
        matches: enriched.length,
        filtered: filteredCount,
        rate: 0,
        elapsed: 0,
        eta: 0,
        message: `4-formula: ${processedFF}/${totalFF} | Matches: ${enriched.length} | Filtered: ${filteredCount}`,
      });
      if (i + BATCH_SIZE < ichimokuResult.matches.length) {
        await sleep(BATCH_DELAY_MS);
      }
    }

    const volumeOk = (s: IchimokuOISignal) =>
      volumeByMarketCap
        ? s.marketCap > 0 && s.volume24h / s.marketCap >= minVolumeRatio
        : s.volumeRatio >= minVolumeRatio;
    const bullish = enriched.filter(
      (s) =>
        (s.fourFormulaSignal === 'LONG' ||
          s.fourFormulaSignal === 'STRONG_LONG') &&
        volumeOk(s) &&
        s.fourFormulaScore >= minScore,
    );

    bullish.sort(
      (a, b) =>
        b.volumeRatio - a.volumeRatio ||
        b.fourFormulaScore - a.fourFormulaScore,
    );

let bearish: IchimokuOISignal[] = [];

    if (!cancelled && (direction === 'SHORT' || direction === 'ALL')) {
      this.emitProgress(scanId, {
        type: 'progress',
        processed: processedFF,
        total: totalFF,
        matches: enriched.length,
        filtered: filteredCount,
        rate: 0,
        elapsed: 0,
        eta: 0,
        message: 'Starting bearish scan...',
        details: { symbol: '*', reason: 'bearish_check_start' },
      });
      bearish = await this.scanBearish(
        params.symbols,
        params.limit ? Number(params.limit) : undefined,
        interval,
        exchange,
        ichimokuResult.matches.map((s) => s.symbol),
        scanId,
        marketData,
        minVolumeRatio,
        minCandles,
        minScore,
        volumeByMarketCap,
      );
      bearish.sort(
        (a, b) =>
          b.volumeRatio - a.volumeRatio ||
          b.fourFormulaScore - a.fourFormulaScore,
      );
    }

    const allMatches =
      direction === 'LONG'
        ? bullish
        : direction === 'SHORT'
          ? bearish
          : [...bullish, ...bearish];

    const wasCancelled = cancelled || this.cancelledScans.has(scanId);
    this.cancelledScans.delete(scanId);

    this.emitProgress(scanId, {
      type: 'complete',
      processed: wasCancelled ? processedFF : totalFF,
      total: totalFF,
      matches: allMatches.length,
      filtered: filteredCount,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: wasCancelled
        ? `Scan cancelled: ${allMatches.length} matches found`
        : `Scan complete: ${allMatches.length} matches found`,
      details: wasCancelled ? { reason: 'cancelled' } : undefined,
    });

    this.gateway.clearBuffer(scanId);

    this.logger.log(
      `Ichimoku OI screener complete: direction=${direction}, ichimoku=${ichimokuResult.matches.length}, analyzed=${enriched.length}, bullish=${bullish.length}, bearish=${bearish.length}, total=${allMatches.length}`,
    );

    const result: IchimokuOIScanResult = {
      timestamp: new Date().toISOString(),
      interval,
      exchange,
      totalScanned: ichimokuResult.totalScanned,
      ichimokuMatches: ichimokuResult.matches.length,
      analyzedMatches: enriched.length,
      oiFilteredMatches: allMatches.length,
      matches: allMatches,
    };

    if (!wasCancelled) {
      await this.redisService.setJson(cacheKey, result, 60);
      // Store scan summary in history (keep last 20)
      const summary = {
        timestamp: result.timestamp,
        interval: result.interval,
        exchange: result.exchange,
        direction,
        minVolumeRatio,
        volumeByMarketCap,
        totalScanned: result.totalScanned,
        ichimokuMatches: result.ichimokuMatches,
        oiFilteredMatches: result.oiFilteredMatches,
        matchSymbols: result.matches.map((m) => m.symbol),
      };
      await this.redisService.lpush(
        'ichimoku-oi-screener:history',
        JSON.stringify(summary),
      );
      // trim to 20
      const len = await this.redisService.llen('ichimoku-oi-screener:history');
      if (len > 20) {
        // remove oldest by setting? ltrim not exposed; use del? We'll leave trim via lrange read.
      }
    }

    return result;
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
          const minVolumeRatio = params.minVolumeRatio ?? MIN_VOLUME_RATIO;
          const minCandles = params.minCandles ?? MIN_CANDLES;
          const minScore = params.minScore ?? 0;
          const volumeByMarketCap = params.volumeByMarketCap ?? false;
          const scanId =
            params.scanId ??
            `stream_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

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
          const marketData =
            await this.volumeMarketCapService.getCoinMarketMap(exchange);
          let scannedCount = 0;

          // Stream bullish matches one by one as they are enriched
          for (let i = 0; i < ichimokuResult.matches.length; i += BATCH_SIZE) {
            if (this.cancelledScans.has(scanId)) break;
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
                return this.enrichWithFourFactors(signal, exchange, marketData);
              }),
            );
            for (let j = 0; j < results.length; j++) {
              const item = results[j];
              const sym = batch[j].symbol;
              if (
                item &&
                (item.fourFormulaSignal === 'LONG' ||
                  item.fourFormulaSignal === 'STRONG_LONG') &&
                (volumeByMarketCap
                  ? item.marketCap > 0 &&
                    item.volume24h / item.marketCap >= minVolumeRatio
                  : item.volumeRatio >= minVolumeRatio) &&
                item.fourFormulaScore >= minScore
              ) {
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
                  data: this.toStreamMatch(item) as IchimokuOISignal,
                  scanned: scannedCount + results.length,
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
            scannedCount += results.length;
            if (i + BATCH_SIZE < ichimokuResult.matches.length) {
              await sleep(BATCH_DELAY_MS);
            }
          }

          if (this.cancelledScans.has(scanId)) {
            this.cancelledScans.delete(scanId);
            this.gateway.clearBuffer(scanId);
            observer.next({
              type: 'complete',
              scanned: scannedCount,
              total: ichimokuResult.matches.length,
              phase: 'cancelled',
              message: `Scan cancelled: ${enrichedSignals.length} matches found`,
              timestamp: new Date().toISOString(),
            });
            observer.complete();
            return;
          }

          const bullish = enrichedSignals.filter(
            (s) =>
              (s.fourFormulaSignal === 'LONG' ||
                s.fourFormulaSignal === 'STRONG_LONG') &&
              (volumeByMarketCap
                ? s.marketCap > 0 && s.volume24h / s.marketCap >= minVolumeRatio
                : s.volumeRatio >= minVolumeRatio) &&
              s.fourFormulaScore >= minScore,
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
              scanId,
              marketData,
              minVolumeRatio,
              minCandles,
              minScore,
              volumeByMarketCap,
            );
            bearish = bearishResults;
            bearish.sort(
              (a, b) =>
                b.volumeRatio - a.volumeRatio ||
                b.fourFormulaScore - a.fourFormulaScore,
            );
          }

          const allMatches =
            direction === 'LONG'
              ? bullish
              : direction === 'SHORT'
                ? bearish
                : [...bullish, ...bearish];

          this.cancelledScans.delete(scanId);
          this.gateway.clearBuffer(scanId);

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
    scanId?: string,
    marketData: MarketDataMap = new Map(),
    minVolumeRatio: number = MIN_VOLUME_RATIO,
    minCandles: number = MIN_CANDLES,
    minScore: number = 0,
    volumeByMarketCap: boolean = false,
  ): Promise<IchimokuOISignal[]> {
    let allSymbols: string[];

    if (symbols) {
      allSymbols = symbols
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
    } else {
      allSymbols = await this.getStoredUsdtSymbols(exchange);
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
      if (scanId && this.cancelledScans.has(scanId)) {
        this.logger.log(`Scan ${scanId} cancelled by request`);
        break;
      }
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
          return this.scanBearishSymbol(
            sym,
            interval ?? '1d',
            exchange ?? 'binance',
            marketData,
            minVolumeRatio,
            minCandles,
            minScore,
            volumeByMarketCap,
          );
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
            data: this.toStreamMatch(item) as IchimokuOISignal,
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
        await sleep(BATCH_DELAY_MS);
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
    scanId?: string,
    marketData: MarketDataMap = new Map(),
    minVolumeRatio: number = MIN_VOLUME_RATIO,
    minCandles: number = MIN_CANDLES,
    minScore: number = 0,
    volumeByMarketCap: boolean = false,
  ): Promise<IchimokuOISignal[]> {
    const sid = scanId ?? `scan_${Date.now()}`;
    let allSymbols: string[];

    if (symbols) {
      allSymbols = symbols
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
    } else {
      allSymbols = await this.getStoredUsdtSymbols(exchange);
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
      if (this.cancelledScans.has(sid)) {
        this.logger.log(`Scan ${sid} cancelled by request`);
        break;
      }
      const batch = symbolsToScan.slice(i, i + BATCH_SIZE);
      for (let k = 0; k < batch.length; k++) {
        const sym = batch[k];
        this.emitProgress(sid, {
          type: 'debug',
          processed: i + k,
          total: symbolsToScan.length,
          matches: bearish.length,
          filtered: 0,
          rate: 0,
          elapsed: 0,
          eta: 0,
          message: `Scanning bearish breakdown for ${sym}...`,
          details: { symbol: sym, reason: 'bearish_check_start' },
        });
      }
      const results = await Promise.all(
        batch.map((sym) =>
          this.scanBearishSymbol(
            sym,
            interval ?? '1d',
            exchange ?? 'binance',
            marketData,
            minVolumeRatio,
            minCandles,
            minScore,
            volumeByMarketCap,
          ),
        ),
      );
      if (this.cancelledScans.has(sid)) {
        this.logger.log(`Scan ${sid} cancelled by request after batch`);
        break;
      }
      for (let j = 0; j < results.length; j++) {
        const item = results[j];
        if (item) {
          bearish.push(item);
          this.emitProgress(sid, {
            type: 'debug',
            processed: i + j + 1,
            total: symbolsToScan.length,
            matches: bearish.length,
            filtered: 0,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: `SHORT: ${item.fourFormulaSignal} vol=${item.volumeRatio.toFixed(2)}x`,
            details: {
              symbol: batch[j],
              reason: 'bearish_match_found',
              signal: item,
            },
          });
        } else {
          this.emitProgress(sid, {
            type: 'debug',
            processed: i + j + 1,
            total: symbolsToScan.length,
            matches: bearish.length,
            filtered: 0,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: 'No bearish breakdown / filtered out',
            details: { symbol: batch[j], reason: 'filtered_out' },
          });
        }
      }
      if (i + BATCH_SIZE < symbolsToScan.length) {
        await sleep(BATCH_DELAY_MS);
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
    marketData: MarketDataMap = new Map(),
    minVolumeRatio: number = MIN_VOLUME_RATIO,
    minCandles: number = MIN_CANDLES,
    minScore: number = 0,
    volumeByMarketCap: boolean = false,
  ): Promise<IchimokuOISignal | null> {
    try {
      const now = Date.now();
      const lookbackDays = 200;
      const startTime = now - lookbackDays * 24 * 60 * 60 * 1000;

      const fetchKlines = async (ex: SupportedExchange) =>
        withRetry(
          () =>
            this.klineService.getFuturesKlines(
              symbol,
              interval,
              startTime,
              now,
              1000,
              ex,
            ),
          { retries: 2, baseDelayMs: 400 },
        );
      let klines;
      try {
        klines = await fetchKlines(exchange);
      } catch (err) {
        if (exchange === 'binance') {
          this.logger.warn(
            `Binance klines failed for ${symbol}, falling back to bybit`,
          );
          try {
            klines = await fetchKlines('bybit' as SupportedExchange);
          } catch {
            throw err;
          }
        } else {
          throw err;
        }
      }

      if (!klines || klines.length < minCandles) {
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

      // ============ Lagging Span (Chikou) bearish breakout ============
      // Mirror of the bullish check: current close below the low 26 bars ago.
      const lastChikouPos = candles.length - 27;
      if (lastChikouPos < 0) return null;

      if (closes[closes.length - 1] >= lows[lastChikouPos]) {
        return null;
      }

      let barsSinceCross = 0;
      for (let j = 1; j <= lastChikouPos; j++) {
        const belowNow = closes[j + 26] < lows[j];
        const belowBefore = closes[j + 25] < lows[j - 1];
        if (belowNow && !belowBefore) {
          barsSinceCross = lastChikouPos - j;
        }
      }

      const analyze = async (ex: SupportedExchange) =>
        withRetry(
          () =>
            this.marketSignalService.analyzeSymbol(
              symbol,
              startTime,
              now,
              ex as ExchangeName,
            ),
          { retries: 2, baseDelayMs: 400 },
        );
      let analysis;
      try {
        analysis = await analyze(exchange);
      } catch (err) {
        if (exchange === 'binance') {
          this.logger.warn(
            `Binance analyze failed for ${symbol}, falling back to bybit`,
          );
          try {
            analysis = await analyze('bybit' as SupportedExchange);
          } catch {
            throw err;
          }
        } else {
          throw err;
        }
      }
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

      const vol24 = marketData.get(symbol)?.volume24h ?? 0;
      const mc = marketData.get(symbol)?.marketCap ?? 0;
      const volumeOk = volumeByMarketCap
        ? vol24 > 0 && mc > 0 && vol24 / mc >= minVolumeRatio
        : volumeRatio >= minVolumeRatio;
      if (!volumeOk) {
        return null;
      }

      if ((analysis.finalScore ?? 0) < minScore) {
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
        chikouValue: closes[candles.length - 1],
        breakoutLevel: cloudBottom,
        barsSinceCross,
        signal: 'SELL',
        score: analysis.finalScore ?? 0,
        marketCap: marketData.get(symbol)?.marketCap ?? 0,
        volume24h: marketData.get(symbol)?.volume24h ?? 0,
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

  private async enrichWithFourFactors(
    signal: {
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
    },
    exchange: SupportedExchange,
    marketData: MarketDataMap = new Map(),
  ): Promise<IchimokuOISignal | null> {
    try {
      const endTime = Date.now();
      const startTime = endTime - 24 * 60 * 60 * 1000;
      const analyze = async (ex: SupportedExchange) =>
        withRetry(
          () =>
            this.marketSignalService.analyzeSymbol(
              signal.symbol,
              startTime,
              endTime,
              ex as ExchangeName,
            ),
          { retries: 2, baseDelayMs: 400 },
        );
      let analysis;
      try {
        analysis = await analyze(exchange);
      } catch (err) {
        if (exchange === 'binance') {
          this.logger.warn(
            `Binance analyze failed for ${signal.symbol}, falling back to bybit`,
          );
          try {
            analysis = await analyze('bybit' as SupportedExchange);
          } catch {
            throw err;
          }
        } else {
          throw err;
        }
      }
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
        marketCap: marketData.get(signal.symbol)?.marketCap ?? 0,
        volume24h: marketData.get(signal.symbol)?.volume24h ?? 0,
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

  private toStreamMatch(signal: IchimokuOISignal): Partial<IchimokuOISignal> {
    const {
      tenkan,
      kijun,
      spanA,
      spanB,
      chikouValue,
      breakoutLevel,
      score,
      ...rest
    } = signal;
    return rest;
  }

  async getStoredUsdtSymbols(exchange?: string): Promise<string[]> {
    return this.klineService.getUsdtSymbols(exchange);
  }

  async getHistory(): Promise<unknown[]> {
    const raw = await this.redisService.lrange(
      'ichimoku-oi-screener:history',
      0,
      19,
    );
    const out: unknown[] = [];
    for (const r of raw) {
      try {
        out.push(JSON.parse(r));
      } catch {
        // skip
      }
    }
    return out;
  }
}
