import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { ExchangeService, ExchangeName } from 'src/exchange/exchange.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import {
  DumpAlertEntity,
  DumpSeverity,
} from './entities/dump-alert.entity';

const SUPPORTED_EXCHANGES: ExchangeName[] = [
  'binance',
  'okx',
  'bybit',
  'mexc',
  'toobit',
  'ourbit',
  'lbank',
  'hyperliquid',
  'coinbase',
];

const HOUR_MS = 60 * 60 * 1000;
const MIN_SCORE = 25;
const DEDUPE_WINDOW_MS = 30 * 60 * 1000;
const RETENTION_MS = 3 * 24 * HOUR_MS;
const DEFAULT_LIMIT = 150;

interface AlertCandidate {
  symbol: string;
  exchange: ExchangeName;
  severity: DumpSeverity;
  priceChange1h: number;
  priceChange4h: number;
  priceChange24h: number;
  volumeChange1h: number;
  volumeChange24h: number;
  dumpScore: number;
  currentPrice: number;
  reasons: string[];
}

export interface DumpScanResult {
  alerts: DumpAlertEntity[];
  scanned: number;
  found: number;
  duration: number;
  timestamp: string;
}

@Injectable()
export class DumpDetectorService {
  private readonly logger = new Logger(DumpDetectorService.name);

  constructor(
    @InjectRepository(DumpAlertEntity)
    private readonly alertRepository: Repository<DumpAlertEntity>,
    private readonly exchangeService: ExchangeService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
  ) {}

  private normalizeExchange(exchange?: string): ExchangeName {
    const value = (exchange ?? 'binance').toLowerCase() as ExchangeName;
    return SUPPORTED_EXCHANGES.includes(value) ? value : 'binance';
  }

  async getAlerts(
    exchange?: string,
    minScore = MIN_SCORE,
    limit = 100,
  ): Promise<DumpAlertEntity[]> {
    const normalized = this.normalizeExchange(exchange);
    return this.alertRepository
      .createQueryBuilder('alert')
      .where('alert.exchange = :exchange', { exchange: normalized })
      .andWhere("alert.symbol <> ''")
      .andWhere('alert.dumpScore >= :minScore', { minScore })
      .orderBy('alert.dumpScore', 'DESC')
      .addOrderBy('alert.detectedAt', 'DESC')
      .take(Math.min(Math.max(limit, 1), 500))
      .getMany();
  }

  async scan(exchange?: string, limit = DEFAULT_LIMIT): Promise<DumpScanResult> {
    const startTime = Date.now();
    const normalized = this.normalizeExchange(exchange);
    this.logger.log(`Starting dump scan on ${normalized}...`);

    const symbols = await this.getScanSymbols(normalized, limit);
    const candidates: AlertCandidate[] = [];

    const batchSize = 8;
    for (let i = 0; i < symbols.length; i += batchSize) {
      const batch = symbols.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map((symbol) =>
          this.analyzeSymbol(symbol, normalized).catch(() => null),
        ),
      );
      for (const result of results) {
        if (result) candidates.push(result);
      }
    }

    const saved: DumpAlertEntity[] = [];
    for (const candidate of candidates) {
      const alert = await this.persistCandidate(candidate);
      if (alert) saved.push(alert);
    }

    saved.sort((a, b) => Number(b.dumpScore) - Number(a.dumpScore));

    await this.cleanupOldAlerts();

    const duration = Date.now() - startTime;
    this.logger.log(
      `Dump scan complete on ${normalized}: scanned ${symbols.length}, found ${saved.length} in ${duration}ms`,
    );

    return {
      alerts: saved,
      scanned: symbols.length,
      found: saved.length,
      duration,
      timestamp: new Date().toISOString(),
    };
  }

  private async getScanSymbols(
    exchange: ExchangeName,
    limit: number,
  ): Promise<string[]> {
    try {
      const tickers = await this.exchangeService.getTickers(exchange);
      const fromTickers = tickers
        .filter((t) => t.symbol.toUpperCase().endsWith('USDT'))
        .filter((t) => Number(t.volume24h) > 0)
        .sort((a, b) => Number(b.volume24h) - Number(a.volume24h))
        .map((t) => t.symbol)
        .slice(0, limit);

      if (fromTickers.length > 0) {
        return fromTickers;
      }
    } catch (error) {
      this.logger.warn(`Tickers fetch failed on ${exchange}: ${error}`);
    }

    const stored = await this.futuresSymbolsService.getStoredSymbols();
    return stored.symbols
      .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
      .map((s) => s.symbol)
      .slice(0, limit);
  }

  private async analyzeSymbol(
    symbol: string,
    exchange: ExchangeName,
  ): Promise<AlertCandidate | null> {
    const endTime = Date.now();
    const startTime = endTime - 49 * HOUR_MS;

    const klines = await this.exchangeService.getFuturesKlines(
      symbol,
      '1h',
      startTime,
      endTime,
      49,
      exchange,
    );

    if (klines.length < 6) return null;

    // Use closed candles only; the last candle can still be forming.
    const closed = klines.slice(0, -1);
    if (closed.length < 6) return null;

    const close = closed.map((k) => Number(k[4]));
    const volume = closed.map((k) => Number(k[5]));
    const lastIndex = closed.length - 1;

    const currentPrice = close[lastIndex];
    if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;

    const priceChange1h = this.percentChange(
      close[lastIndex],
      close[lastIndex - 1],
    );
    const priceChange4h = this.percentChange(
      close[lastIndex],
      close[Math.max(0, lastIndex - 4)],
    );
    const priceChange24h = this.percentChange(
      close[lastIndex],
      close[Math.max(0, lastIndex - 24)],
    );

    const volume1h = volume[lastIndex];
    const recentVolumes = volume.slice(
      Math.max(0, lastIndex - 12),
      lastIndex,
    );
    const avgVolume1h =
      recentVolumes.reduce((sum, v) => sum + v, 0) /
      Math.max(recentVolumes.length, 1);
    const volumeChange1h =
      avgVolume1h > 0 ? ((volume1h - avgVolume1h) / avgVolume1h) * 100 : 0;

    const last24 = volume.slice(Math.max(0, lastIndex - 23), lastIndex + 1);
    const prev24 = volume.slice(Math.max(0, lastIndex - 47), lastIndex - 23);
    const sumLast24 = last24.reduce((sum, v) => sum + v, 0);
    const sumPrev24 = prev24.reduce((sum, v) => sum + v, 0);
    const volumeChange24h =
      sumPrev24 > 0 ? ((sumLast24 - sumPrev24) / sumPrev24) * 100 : 0;

    const score = this.computeDumpScore({
      priceChange1h,
      priceChange4h,
      priceChange24h,
      volumeChange1h,
      volumeChange24h,
    });

    if (score < MIN_SCORE) return null;

    // Only dump alerts: the price must be moving down.
    if (priceChange1h >= 0 && priceChange24h >= 0) return null;

    const reasons: string[] = [];
    if (priceChange1h < 0) {
      reasons.push(`کاهش قیمت ۱ ساعته: ${priceChange1h.toFixed(2)}%`);
    }
    if (priceChange4h < 0) {
      reasons.push(`کاهش قیمت ۴ ساعته: ${priceChange4h.toFixed(2)}%`);
    }
    if (priceChange24h < 0) {
      reasons.push(`کاهش قیمت ۲۴ ساعته: ${priceChange24h.toFixed(2)}%`);
    }
    if (volumeChange1h > 20) {
      reasons.push(
        `حجم ۱ ساعته ${volumeChange1h.toFixed(0)}% بیشتر از میانگین`,
      );
    }
    if (volumeChange24h > 20) {
      reasons.push(
        `حجم ۲۴ ساعته ${volumeChange24h.toFixed(0)}% بیشتر از روز قبل`,
      );
    }

    return {
      symbol,
      exchange,
      severity: this.severityFor(score),
      priceChange1h,
      priceChange4h,
      priceChange24h,
      volumeChange1h,
      volumeChange24h,
      dumpScore: score,
      currentPrice,
      reasons,
    };
  }

  private percentChange(current: number, previous: number): number {
    if (!Number.isFinite(previous) || previous <= 0) return 0;
    return ((current - previous) / previous) * 100;
  }

  private computeDumpScore(m: {
    priceChange1h: number;
    priceChange4h: number;
    priceChange24h: number;
    volumeChange1h: number;
    volumeChange24h: number;
  }): number {
    let score = 0;

    const drop1h = m.priceChange1h < 0 ? -m.priceChange1h : 0;
    const drop4h = m.priceChange4h < 0 ? -m.priceChange4h : 0;
    const drop24h = m.priceChange24h < 0 ? -m.priceChange24h : 0;

    if (drop1h > 0) {
      score += Math.min(drop1h * 5, 25);
    }
    if (drop4h > 0) {
      score += Math.min(drop4h * 2, 15);
    }
    if (drop24h > 0) {
      score += Math.min(drop24h, 10);
    }
    if (m.volumeChange1h > 0) {
      score += Math.min(m.volumeChange1h / 4, 25);
    }
    if (m.volumeChange24h > 0) {
      score += Math.min(m.volumeChange24h / 5, 15);
    }
    if (drop1h > 3) score += 10;

    return Math.round(Math.min(Math.max(score, 0), 100) * 100) / 100;
  }

  private severityFor(score: number): DumpSeverity {
    if (score >= 75) return 'EXTREME';
    if (score >= 55) return 'HIGH';
    if (score >= 35) return 'MEDIUM';
    return 'LOW';
  }

  private async persistCandidate(
    candidate: AlertCandidate,
  ): Promise<DumpAlertEntity | null> {
    try {
      const detectedAt = Date.now();
      const existing = await this.alertRepository.findOne({
        where: {
          symbol: candidate.symbol,
          exchange: candidate.exchange,
          detectedAt: MoreThanOrEqual(detectedAt - DEDUPE_WINDOW_MS),
        },
        order: { detectedAt: 'DESC' },
      });

      const payload = {
        symbol: candidate.symbol,
        exchange: candidate.exchange,
        severity: candidate.severity,
        priceChange1h: candidate.priceChange1h,
        priceChange4h: candidate.priceChange4h,
        priceChange24h: candidate.priceChange24h,
        volumeChange1h: candidate.volumeChange1h,
        volumeChange24h: candidate.volumeChange24h,
        dumpScore: candidate.dumpScore,
        currentPrice: candidate.currentPrice,
        detectedAt,
        reasons: JSON.stringify(candidate.reasons),
      };

      if (existing) {
        await this.alertRepository.update(existing.id, payload);
        return { ...existing, ...payload } as DumpAlertEntity;
      }

      const entity = this.alertRepository.create(payload);
      return await this.alertRepository.save(entity);
    } catch (error) {
      this.logger.warn(
        `Failed to save dump alert for ${candidate.symbol}: ${error}`,
      );
      return null;
    }
  }

  private async cleanupOldAlerts(): Promise<void> {
    try {
      await this.alertRepository.delete({
        detectedAt: LessThan(Date.now() - RETENTION_MS),
      });
    } catch {
      /* ignore */
    }
  }
}
