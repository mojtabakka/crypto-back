import { Injectable, Logger } from '@nestjs/common';
import { sleep } from 'src/common/utils/sleep';
import { MarketSignalService } from 'src/market-signal/market-signal.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import type { ExchangeName } from 'src/exchange/exchange.service';
import {
  FourFormulaScannerGateway,
  type ScanProgress,
} from './four-formula-scanner.gateway';
import type {
  FourFormulaScanParams,
  FourFormulaScanResult,
  FourFormulaSignal,
} from './types/four-formula-scanner.types';

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 800;
const LOOKBACK_HOURS = 24;
const DEFAULT_MIN_SCORE = 0;

@Injectable()
export class FourFormulaScannerService {
  private readonly logger = new Logger(FourFormulaScannerService.name);
  private readonly cancelledScans = new Set<string>();

  constructor(
    private readonly marketSignalService: MarketSignalService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly klineService: MultiExchangeKlineService,
    private readonly gateway: FourFormulaScannerGateway,
  ) {}

  cancel(scanId: string): { cancelled: boolean; scanId: string } {
    this.cancelledScans.add(scanId);
    setTimeout(() => this.cancelledScans.delete(scanId), 60000);
    return { cancelled: true, scanId };
  }

  private emit(
    scanId: string,
    progress: Omit<ScanProgress, 'scanId'>,
  ): void {
    this.gateway.broadcastProgress(scanId, { ...progress, scanId });
  }

  async scan(
    params: FourFormulaScanParams = {},
  ): Promise<FourFormulaScanResult> {
    const exchange = (params.exchange ?? 'binance') as ExchangeName;
    const interval = '1h';
    const direction = params.direction ?? 'ALL';
    const minScore = Number(params.minScore ?? DEFAULT_MIN_SCORE);
    const limit = params.limit ? Number(params.limit) : 0;
    const scanId =
      params.scanId ??
      `scan_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const startTimeMs = Date.now();

    const now = Date.now();
    const startTime = now - LOOKBACK_HOURS * 60 * 60 * 1000;
    const endTime = now;

    let symbols: string[];
    if (params.symbols) {
      symbols = params.symbols
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
    } else {
      symbols = await this.klineService.getUsdtSymbols(exchange);
    }

    if (limit > 0) {
      symbols = symbols.slice(0, limit);
    }

    this.logger.log(
      `Four-formula scan started for ${symbols.length} symbols (${interval}, exchange=${exchange}, direction=${direction}, minScore=${minScore})`,
    );

    this.emit(scanId, {
      type: 'progress',
      processed: 0,
      total: symbols.length,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: `Four-formula scan started (${symbols.length} symbols, ${exchange})`,
    });

    const matches: FourFormulaSignal[] = [];
    let analyzed = 0;
    let processed = 0;
    let filtered = 0;
    let cancelled = false;

    try {
      for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
        if (this.cancelledScans.has(scanId)) {
          cancelled = true;
          this.logger.log(`Four-formula scan ${scanId} cancelled`);
          break;
        }

        const batch = symbols.slice(i, i + BATCH_SIZE);

        for (const sym of batch) {
          this.emit(scanId, {
            type: 'debug',
            processed,
            total: symbols.length,
            matches: matches.length,
            filtered,
            rate: 0,
            elapsed: 0,
            eta: 0,
            message: `[${sym}] checking...`,
            details: { symbol: sym, reason: 'checking' },
          });
        }

        const results = await Promise.all(
          batch.map((sym) =>
            this.evaluateSymbol(sym, startTime, endTime, exchange),
          ),
        );

        for (let j = 0; j < batch.length; j++) {
          const sym = batch[j];
          const signal = results[j];
          processed++;

          const elapsed = (Date.now() - startTimeMs) / 1000;
          const rate = processed / (elapsed || 1);
          const eta = rate > 0 ? (symbols.length - processed) / rate : 0;

          let accepted = false;
          if (signal) {
            analyzed++;
            if (signal.signal !== 'NEUTRAL' && signal.score >= minScore) {
              if (direction === 'ALL') {
                accepted = true;
              } else if (
                direction === 'LONG' &&
                signal.signal.includes('LONG')
              ) {
                accepted = true;
              } else if (
                direction === 'SHORT' &&
                signal.signal.includes('SHORT')
              ) {
                accepted = true;
              }
            }
          }

          if (accepted && signal) {
            matches.push(signal);
            this.emit(scanId, {
              type: 'debug',
              processed,
              total: symbols.length,
              matches: matches.length,
              filtered,
              rate,
              elapsed,
              eta,
              message: `[${sym}] ✅ ${signal.signal} (score ${signal.score.toFixed(1)})`,
              details: { symbol: sym, reason: 'match_found', signal },
            });
          } else {
            filtered++;
            this.emit(scanId, {
              type: 'debug',
              processed,
              total: symbols.length,
              matches: matches.length,
              filtered,
              rate,
              elapsed,
              eta,
              message: `[${sym}] ✗ filtered`,
              details: { symbol: sym, reason: 'filtered_out' },
            });
          }
        }

        this.emit(scanId, {
          type: 'progress',
          processed,
          total: symbols.length,
          matches: matches.length,
          filtered,
          rate: processed / (((Date.now() - startTimeMs) / 1000) || 1),
          elapsed: (Date.now() - startTimeMs) / 1000,
          eta: 0,
          message: `Progress: ${processed}/${symbols.length} | Matches: ${matches.length} | Filtered: ${filtered}`,
        });

        if (i + BATCH_SIZE < symbols.length) {
          await sleep(BATCH_DELAY_MS);
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.emit(scanId, {
        type: 'error',
        processed,
        total: symbols.length,
        matches: matches.length,
        filtered,
        rate: 0,
        elapsed: (Date.now() - startTimeMs) / 1000,
        eta: 0,
        message: `Scan error: ${msg}`,
      });
      this.cancelledScans.delete(scanId);
      this.gateway.clearBuffer(scanId);
      throw error;
    }

    matches.sort((a, b) => b.score - a.score || b.volumeRatio - a.volumeRatio);

    const wasCancelled = cancelled || this.cancelledScans.has(scanId);
    this.cancelledScans.delete(scanId);

    const totalElapsed = (Date.now() - startTimeMs) / 1000;
    this.emit(scanId, {
      type: 'complete',
      processed,
      total: symbols.length,
      matches: matches.length,
      filtered,
      rate: processed / (totalElapsed || 1),
      elapsed: totalElapsed,
      eta: 0,
      message: wasCancelled
        ? `Scan cancelled — ${processed}/${symbols.length} checked, ${matches.length} matches`
        : `Scan complete — ${processed}/${symbols.length} checked, ${matches.length} matches`,
      details: wasCancelled ? { reason: 'cancelled' } : undefined,
    });
    this.gateway.clearBuffer(scanId);

    return {
      timestamp: new Date().toISOString(),
      interval,
      exchange,
      totalScanned: symbols.length,
      analyzed,
      matches,
    };
  }

  private async evaluateSymbol(
    symbol: string,
    startTime: number,
    endTime: number,
    exchange: ExchangeName,
  ): Promise<FourFormulaSignal | null> {
    try {
      const analysis = await this.marketSignalService.analyzeSymbol(
        symbol,
        startTime,
        endTime,
        exchange,
      );

      const tf1h =
        analysis.timeframes.find((t) => t.timeframe === '1h') ??
        analysis.timeframes[analysis.timeframes.length - 1];

      if (!tf1h) return null;

      return {
        symbol,
        signal: analysis.finalSignal,
        score: analysis.finalScore,
        confidence: analysis.confidence,
        priceChange: tf1h.priceChange,
        oiChange: tf1h.oiChange,
        volumeRatio: tf1h.volumeRatio,
        fundingRate: tf1h.fundingRate,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.debug(
        `Four-formula evaluation skipped for ${symbol}: ${msg}`,
      );
      return null;
    }
  }

}
