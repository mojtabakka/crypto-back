import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { ExchangeService, ExchangeName } from 'src/exchange/exchange.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { LiquidationService } from 'src/liquidation/liquidation.service';
import { LiquidationDto } from 'src/market/dto/liquidation.dto';
import { NotificationGateway } from 'src/notification/notification.gateway';
import {
  SafeSellDirection,
  SafeSellSeverity,
  SafeSellSignalEntity,
} from './entities/safe-sell-signal.entity';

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
const MIN_SCORE = 30;
const DEDUPE_WINDOW_MS = 30 * 60 * 1000;
const RETENTION_MS = 3 * 24 * HOUR_MS;
const DEFAULT_LIMIT = 40;

interface SignalCandidate {
  symbol: string;
  exchange: ExchangeName;
  direction: SafeSellDirection;
  severity: SafeSellSeverity;
  priceChange1h: number;
  priceChange4h: number;
  volumeChange1h: number;
  oiChange1h: number;
  fundingRate: number;
  longLiquidationChange: number;
  shortLiquidationChange: number;
  safeSellScore: number;
  currentPrice: number;
  reasons: string[];
}

export interface SafeSellScanResult {
  signals: SafeSellSignalEntity[];
  scanned: number;
  found: number;
  duration: number;
  timestamp: string;
}

@Injectable()
export class SafeSellService {
  private readonly logger = new Logger(SafeSellService.name);

  constructor(
    @InjectRepository(SafeSellSignalEntity)
    private readonly signalRepository: Repository<SafeSellSignalEntity>,
    private readonly exchangeService: ExchangeService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly liquidationService: LiquidationService,
    private readonly notificationGateway: NotificationGateway,
  ) {}

  private normalizeExchange(exchange?: string): ExchangeName {
    const value = (exchange ?? 'binance').toLowerCase() as ExchangeName;
    return SUPPORTED_EXCHANGES.includes(value) ? value : 'binance';
  }

  async getSignals(
    exchange?: string,
    symbol?: string,
    limit = 100,
  ): Promise<SafeSellSignalEntity[]> {
    const normalized = this.normalizeExchange(exchange);
    const query = this.signalRepository
      .createQueryBuilder('signal')
      .where('signal.exchange = :exchange', { exchange: normalized })
      .andWhere("signal.symbol <> ''")
      .orderBy('signal.safeSellScore', 'DESC')
      .addOrderBy('signal.detectedAt', 'DESC')
      .take(Math.min(Math.max(limit, 1), 500));

    if (symbol && symbol.trim()) {
      query.andWhere('signal.symbol = :symbol', {
        symbol: symbol.trim().toUpperCase(),
      });
    }

    return query.getMany();
  }

  async scan(exchange?: string, limit = DEFAULT_LIMIT): Promise<SafeSellScanResult> {
    const startTime = Date.now();
    const normalized = this.normalizeExchange(exchange);
    this.logger.log(`Starting safe-sell scan on ${normalized}...`);

    const symbols = await this.getScanSymbols(
      normalized,
      Math.min(Math.max(limit, 1), 150),
    );

    const liqMap = await this.loadLiquidations(normalized, startTime - HOUR_MS);

    const candidates: SignalCandidate[] = [];
    const batchSize = 8;
    for (let i = 0; i < symbols.length; i += batchSize) {
      const batch = symbols.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map((symbol) =>
          this.analyzeSymbol(symbol, normalized, liqMap).catch(() => null),
        ),
      );
      for (const result of results) {
        if (result) candidates.push(result);
      }
    }

    const saved: SafeSellSignalEntity[] = [];
    for (const candidate of candidates) {
      const entity = await this.persistCandidate(candidate);
      if (entity) {
        saved.push(entity);
        this.notificationGateway.sendSafeSellSignal({
          symbol: entity.symbol,
          exchange: entity.exchange,
          direction: entity.direction,
          severity: entity.severity,
          safeSellScore: Number(entity.safeSellScore),
          priceChange1h: Number(entity.priceChange1h),
          priceChange4h: Number(entity.priceChange4h),
          currentPrice: Number(entity.currentPrice),
          reasons: candidate.reasons,
          message: `${entity.symbol} safe-sell ${entity.severity} (${Number(entity.safeSellScore).toFixed(0)})`,
          timestamp: new Date().toISOString(),
        });
      }
    }

    saved.sort((a, b) => Number(b.safeSellScore) - Number(a.safeSellScore));
    await this.cleanupOldSignals();

    const duration = Date.now() - startTime;
    this.logger.log(
      `Safe-sell scan complete on ${normalized}: scanned ${symbols.length}, found ${saved.length} in ${duration}ms`,
    );

    return {
      signals: saved,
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
      if (fromTickers.length > 0) return fromTickers;
    } catch (error) {
      this.logger.warn(`Tickers fetch failed on ${exchange}: ${error}`);
    }

    try {
      const stored = await this.futuresSymbolsService.getStoredSymbols();
      return stored.symbols
        .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
        .map((s) => s.symbol)
        .slice(0, limit);
    } catch (error) {
      this.logger.warn(`Stored symbols read failed: ${error}`);
      return [];
    }
  }

  private async loadLiquidations(
    exchange: ExchangeName,
    windowStart: number,
  ): Promise<Map<string, { longValue: number; shortValue: number }>> {
    const map = new Map<string, { longValue: number; shortValue: number }>();
    if (exchange !== 'binance') return map;

    try {
      const live: LiquidationDto[] =
        await this.liquidationService.getAllRecent(windowStart);
      for (const item of live) {
        const symbol = item.symbol?.toUpperCase();
        const value = Number(item.value) || 0;
        if (!symbol || value <= 0) continue;
        const entry = map.get(symbol) ?? { longValue: 0, shortValue: 0 };
        if (item.side === 'LONG') entry.longValue += value;
        else entry.shortValue += value;
        map.set(symbol, entry);
      }
    } catch (error) {
      this.logger.warn(`Liquidation read failed: ${error}`);
    }
    return map;
  }

  private async analyzeSymbol(
    symbol: string,
    exchange: ExchangeName,
    liqMap: Map<string, { longValue: number; shortValue: number }>,
  ): Promise<SignalCandidate | null> {
    const endTime = Date.now();
    const klines = await this.exchangeService.getFuturesKlines(
      symbol,
      '1h',
      endTime - 49 * HOUR_MS,
      endTime,
      49,
      exchange,
    );
    if (klines.length < 6) return null;
    const closed = klines.slice(0, -1);
    if (closed.length < 6) return null;

    const close = closed.map((k) => Number(k[4]));
    const volume = closed.map((k) => Number(k[5]));
    const last = closed.length - 1;
    const currentPrice = close[last];
    if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;

    const priceChange1h = this.percent(close[last], close[last - 1]);
    const priceChange4h = this.percent(close[last], close[Math.max(0, last - 4)]);
    const priceChange24h = this.percent(close[last], close[Math.max(0, last - 24)]);

    const vol1h = volume[last];
    const recentVols = volume.slice(Math.max(0, last - 12), last);
    const avgVol =
      recentVols.reduce((s, v) => s + v, 0) / Math.max(recentVols.length, 1);
    const volumeChange1h = avgVol > 0 ? ((vol1h - avgVol) / avgVol) * 100 : 0;

    // Safe sell is a post-pump warning: skip symbols that did not pump before
    // fetching heavier data (OI, funding, liquidations).
    const pumped = priceChange24h >= 3 || priceChange4h >= 2;
    if (!pumped) return null;

    // Open interest change over the last hour.
    let oiChange1h = 0;
    try {
      const oi = await this.exchangeService.getOpenInterest(
        symbol,
        endTime - 2 * HOUR_MS,
        endTime,
        exchange,
      );
      if (oi.length >= 2) {
        const latest = Number(oi[oi.length - 1].sumOpenInterest);
        const target = oi[oi.length - 1].timestamp - HOUR_MS;
        let previous = Number(oi[0].sumOpenInterest);
        for (const point of oi) {
          if (point.timestamp <= target) previous = Number(point.sumOpenInterest);
        }
        oiChange1h = this.percent(latest, previous);
      }
    } catch {
      /* ignore */
    }

    let fundingRate = 0;
    try {
      const funding = await this.exchangeService.getFundingRate(
        symbol,
        endTime - 24 * HOUR_MS,
        endTime,
        exchange,
      );
      if (funding.length > 0) {
        fundingRate = Number(funding[funding.length - 1].fundingRate) || 0;
      }
    } catch {
      /* ignore */
    }

    const liq = liqMap.get(symbol.toUpperCase());
    const longLiquidationChange = liq?.longValue ?? 0;
    const shortLiquidationChange = liq?.shortValue ?? 0;

    // Signs of weakness: stall, OI drop, crowded funding, long liquidations.
    const weakening =
      priceChange1h <= 0 ||
      oiChange1h <= -2 ||
      fundingRate >= 0.0003 ||
      longLiquidationChange > shortLiquidationChange;
    if (!weakening) return null;

    let score = 0;
    score += Math.min(Math.max(priceChange24h, 0) * 1.2, 25);
    if (priceChange1h < 0) score += Math.min(-priceChange1h * 5, 15);
    if (priceChange4h < priceChange24h * 0.6) score += 10;
    if (oiChange1h < 0) score += Math.min(-oiChange1h * 2, 15);
    if (fundingRate > 0.0001) score += Math.min(fundingRate * 5000, 15);
    if (longLiquidationChange > shortLiquidationChange)
      score += Math.min((longLiquidationChange - shortLiquidationChange) / 10000, 10);
    if (volumeChange1h > 50) score += Math.min(volumeChange1h / 10, 10);
    score = Math.round(Math.min(Math.max(score, 0), 100) * 100) / 100;

    if (score < MIN_SCORE) return null;

    const reasons: string[] = [];
    if (priceChange24h >= 3) {
      reasons.push(`پامپ ۲۴ ساعته: +${priceChange24h.toFixed(2)}%`);
    }
    if (priceChange1h < 0) {
      reasons.push(`ضعف قیمت ۱ ساعته: ${priceChange1h.toFixed(2)}%`);
    }
    if (oiChange1h < 0) {
      reasons.push(`کاهش OI یک ساعته: ${oiChange1h.toFixed(2)}%`);
    }
    if (fundingRate > 0.0001) {
      reasons.push(`فاندینگ مثبت بالا: ${(fundingRate * 100).toFixed(4)}%`);
    }
    if (longLiquidationChange > 0) {
      reasons.push(
        `لیکویید لانگ بیشتر از شورت: $${Math.round(longLiquidationChange).toLocaleString()} در برابر $${Math.round(shortLiquidationChange).toLocaleString()}`,
      );
    }
    if (volumeChange1h > 50) {
      reasons.push(`حجم ۱ ساعته ${volumeChange1h.toFixed(0)}% بیشتر از میانگین`);
    }

    let direction: SafeSellDirection = 'NEUTRAL';
    if (longLiquidationChange > shortLiquidationChange) direction = 'LONG';
    else if (shortLiquidationChange > longLiquidationChange) direction = 'SHORT';
    else direction = priceChange1h < 0 ? 'LONG' : 'SHORT';

    return {
      symbol,
      exchange,
      direction,
      severity: this.severityFor(score),
      priceChange1h,
      priceChange4h,
      volumeChange1h,
      oiChange1h,
      fundingRate,
      longLiquidationChange,
      shortLiquidationChange,
      safeSellScore: score,
      currentPrice,
      reasons,
    };
  }

  private percent(current: number, previous: number): number {
    if (!Number.isFinite(previous) || previous <= 0) return 0;
    return ((current - previous) / previous) * 100;
  }

  private severityFor(score: number): SafeSellSeverity {
    if (score >= 75) return 'EXTREME';
    if (score >= 55) return 'HIGH';
    if (score >= 35) return 'MEDIUM';
    return 'LOW';
  }

  private async persistCandidate(
    candidate: SignalCandidate,
  ): Promise<SafeSellSignalEntity | null> {
    try {
      const detectedAt = Date.now();
      const existing = await this.signalRepository.findOne({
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
        direction: candidate.direction,
        severity: candidate.severity,
        priceChange1h: candidate.priceChange1h,
        priceChange4h: candidate.priceChange4h,
        volumeChange1h: candidate.volumeChange1h,
        oiChange1h: candidate.oiChange1h,
        fundingRate: candidate.fundingRate,
        longLiquidationChange: candidate.longLiquidationChange,
        shortLiquidationChange: candidate.shortLiquidationChange,
        safeSellScore: candidate.safeSellScore,
        currentPrice: candidate.currentPrice,
        detectedAt,
        reasons: JSON.stringify(candidate.reasons),
      };

      if (existing) {
        await this.signalRepository.update(existing.id, payload);
        return { ...existing, ...payload } as SafeSellSignalEntity;
      }

      const entity = this.signalRepository.create(payload);
      return await this.signalRepository.save(entity);
    } catch (error) {
      this.logger.warn(
        `Failed to save safe-sell signal for ${candidate.symbol}: ${error}`,
      );
      return null;
    }
  }

  private async cleanupOldSignals(): Promise<void> {
    try {
      await this.signalRepository.delete({
        detectedAt: LessThan(Date.now() - RETENTION_MS),
      });
    } catch {
      /* ignore */
    }
  }
}
