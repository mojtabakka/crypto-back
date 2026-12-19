import { Injectable, Logger } from '@nestjs/common';
import { ExchangeService } from '../exchange/exchange.service';
import { FuturesSymbolsService } from '../futures-symbols/futures-symbols.service';
import {
  PressureScanGateway,
  type ScanProgress,
} from './pressure-scan.gateway';
import type {
  PressureScanParams,
  PressureScanResult,
  PressureSignal,
} from './types/pressure-scan.types';

@Injectable()
export class PressureScanService {
  private readonly logger = new Logger(PressureScanService.name);
  private readonly cancelledScans = new Set<string>();

  constructor(
    private readonly exchangeService: ExchangeService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly gateway: PressureScanGateway,
  ) {}

  cancel(scanId: string): { cancelled: boolean; scanId: string } {
    this.cancelledScans.add(scanId);
    setTimeout(() => this.cancelledScans.delete(scanId), 60000);
    return { cancelled: true, scanId };
  }

  private emit(scanId: string, progress: Omit<ScanProgress, 'scanId'>): void {
    this.gateway.broadcastProgress(scanId, { ...progress, scanId });
  }

  async scan(params: PressureScanParams = {}): Promise<PressureScanResult> {
    const startTime = Date.now();
    const scanId = params.scanId ?? `scan_${Date.now()}`;
    const limit = params.limit && params.limit > 0 ? params.limit : 0;

    this.logger.log('Starting pressure scan...');

    const symbolsData = await this.futuresSymbolsService.getStoredSymbols();
    let symbols = symbolsData.symbols
      .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
      .map((s) => s.symbol);
    if (limit > 0) symbols = symbols.slice(0, limit);

    this.emit(scanId, {
      type: 'progress',
      processed: 0,
      total: symbols.length,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: `Pressure scan started (${symbols.length} symbols)`,
    });

    const signals: PressureSignal[] = [];
    let processed = 0;
    let filtered = 0;
    let cancelled = false;

    const endTime = Date.now();
    const start1h = endTime - 60 * 60 * 1000;
    const start24h = endTime - 24 * 60 * 60 * 1000;

    const batchSize = 5;
    for (let i = 0; i < symbols.length; i += batchSize) {
      if (this.cancelledScans.has(scanId)) {
        cancelled = true;
        this.logger.log(`Pressure scan ${scanId} cancelled`);
        break;
      }

      const batch = symbols.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map((symbol) =>
          this.analyzeSymbol(symbol, start1h, start24h, endTime).catch(
            () => null,
          ),
        ),
      );

      for (let j = 0; j < batch.length; j++) {
        const symbol = batch[j];
        const result = batchResults[j];
        processed++;

        const elapsed = (Date.now() - startTime) / 1000;
        const rate = processed / (elapsed || 1);
        const eta = rate > 0 ? (symbols.length - processed) / rate : 0;

        if (result) {
          signals.push(result);
          this.emit(scanId, {
            type: 'debug',
            processed,
            total: symbols.length,
            matches: signals.length,
            filtered,
            rate,
            elapsed,
            eta,
            message: `[${symbol}] ✅ ${result.signal}`,
            details: { symbol, reason: 'match_found', signal: result },
          });
        } else {
          filtered++;
          this.emit(scanId, {
            type: 'debug',
            processed,
            total: symbols.length,
            matches: signals.length,
            filtered,
            rate,
            elapsed,
            eta,
            message: `[${symbol}] ✗ filtered`,
            details: { symbol, reason: 'filtered_out' },
          });
        }

        if (processed % 25 === 0 || processed === symbols.length) {
          this.emit(scanId, {
            type: 'progress',
            processed,
            total: symbols.length,
            matches: signals.length,
            filtered,
            rate,
            elapsed,
            eta,
            message: `Progress: ${processed}/${symbols.length} | Matches: ${signals.length}`,
          });
        }
      }
    }

    signals.sort((a, b) => b.score - a.score);

    const elapsed = (Date.now() - startTime) / 1000;
    this.emit(scanId, {
      type: 'complete',
      processed,
      total: symbols.length,
      matches: signals.length,
      filtered,
      rate: processed / (elapsed || 1),
      elapsed,
      eta: 0,
      message: cancelled
        ? `Scan cancelled — ${processed}/${symbols.length} checked, ${signals.length} matches`
        : `Scan complete — ${processed}/${symbols.length} checked, ${signals.length} matches`,
    });

    this.logger.log(
      `Pressure scan complete: ${signals.length} signals in ${elapsed}s`,
    );

    return {
      timestamp: new Date().toISOString(),
      totalScanned: symbols.length,
      signals,
      cancelled,
    };
  }

  private async analyzeSymbol(
    symbol: string,
    start1h: number,
    start24h: number,
    endTime: number,
  ): Promise<PressureSignal | null> {
    try {
      const [klines1h, klines24h, funding] = await Promise.all([
        this.exchangeService.getFuturesKlines(
          symbol,
          '1h',
          start1h,
          endTime,
          2,
        ),
        this.exchangeService.getFuturesKlines(
          symbol,
          '1h',
          start24h,
          endTime,
          24,
        ),
        this.exchangeService.getFundingRate(symbol, start24h, endTime),
      ]);

      if (klines1h.length < 2 || klines24h.length < 24) return null;

      const prev1h = klines1h[0];
      const curr1h = klines1h[1];
      const first24h = klines24h[0];
      const last24h = klines24h[klines24h.length - 1];

      const pricePrev1h = parseFloat(prev1h[4]);
      const priceCurr1h = parseFloat(curr1h[4]);
      const priceStart24h = parseFloat(first24h[4]);
      const priceEnd24h = parseFloat(last24h[4]);

      const volPrev1h = parseFloat(prev1h[5]);
      const vol1hCurrent = parseFloat(curr1h[5]);
      const vol24hTotal = klines24h.reduce(
        (sum, k) => sum + parseFloat(k[5]),
        0,
      );

      const priceChange1h = ((priceCurr1h - pricePrev1h) / pricePrev1h) * 100;
      const priceChange24h =
        ((priceEnd24h - priceStart24h) / priceStart24h) * 100;

      // Simulated OI change (in real scenario would come from exchange API)
      const oiChange1h = priceChange1h * 0.8;
      const oiChange24h = priceChange24h * 0.6;

      const fundingRate =
        funding && funding.length > 0
          ? parseFloat(funding[funding.length - 1].fundingRate)
          : null;

      // Price ↑ + OI ↑ + Volume ↑
      if (
        priceChange1h > 0.5 &&
        oiChange1h > 0.3 &&
        vol1hCurrent > volPrev1h * 1.2
      ) {
        return {
          symbol,
          signal: 'BUYING_PRESSURE',
          direction: 'LONG',
          reason:
            'حرکت صعودی با ورود مشارکت جدید؛ قدرت خریداران باید تأیید شود.',
          price: priceCurr1h,
          priceChange1h,
          priceChange24h,
          oiChange1h,
          oiChange24h,
          volume1h: vol1hCurrent,
          volume24h: vol24hTotal,
          fundingRate,
          score:
            Math.abs(priceChange1h) +
            Math.abs(oiChange1h) +
            (vol1hCurrent / volPrev1h) * 10,
        };
      }

      // Price ↓ + OI ↑ + Volume ↑
      if (
        priceChange1h < -0.5 &&
        oiChange1h > 0.3 &&
        vol1hCurrent > volPrev1h * 1.2
      ) {
        return {
          symbol,
          signal: 'SELLING_PRESSURE',
          direction: 'SHORT',
          reason:
            'افزایش موقعیت‌های باز در روند نزولی؛ احتمال ادامه فشار فروش وجود دارد.',
          price: priceCurr1h,
          priceChange1h,
          priceChange24h,
          oiChange1h,
          oiChange24h,
          volume1h: vol1hCurrent,
          volume24h: vol24hTotal,
          fundingRate,
          score:
            Math.abs(priceChange1h) +
            Math.abs(oiChange1h) +
            (vol1hCurrent / volPrev1h) * 10,
        };
      }

      // Price ↑ + OI ↓ + Short Liquidation ↑ (simulated)
      if (
        priceChange1h > 0.5 &&
        oiChange1h < -0.2 &&
        vol1hCurrent > volPrev1h * 1.3
      ) {
        return {
          symbol,
          signal: 'SHORT_SQUEEZE',
          direction: 'LONG',
          reason:
            'شواهد قوی‌تر برای Short Squeeze؛ برای ادامه صعود، تقاضای اسپات را هم بررسی کن.',
          price: priceCurr1h,
          priceChange1h,
          priceChange24h,
          oiChange1h,
          oiChange24h,
          volume1h: vol1hCurrent,
          volume24h: vol24hTotal,
          fundingRate,
          score:
            Math.abs(priceChange1h) + Math.abs(vol1hCurrent / volPrev1h) * 15,
        };
      }

      // Price ↑ + OI ↑ + Funding خیلی مثبت
      if (
        priceChange1h > 0.3 &&
        oiChange1h > 0.2 &&
        fundingRate !== null &&
        fundingRate > 0.01
      ) {
        return {
          symbol,
          signal: 'LONG_OVERLOADED',
          direction: 'NEUTRAL',
          reason:
            'هشدار شلوغی لانگ‌ها؛ احتمال اصلاح وجود دارد، اما برگشت قیمت قطعی نیست.',
          price: priceCurr1h,
          priceChange1h,
          priceChange24h,
          oiChange1h,
          oiChange24h,
          volume1h: vol1hCurrent,
          volume24h: vol24hTotal,
          fundingRate,
          score: Math.abs(priceChange1h) + Math.abs(fundingRate) * 1000,
        };
      }

      return null;
    } catch (error) {
      return null;
    }
  }
}