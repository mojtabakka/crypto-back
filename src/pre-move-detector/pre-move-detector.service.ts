import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { WebSocket } from 'ws';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { ExchangeService, ExchangeName } from 'src/exchange/exchange.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { LiquidationService } from 'src/liquidation/liquidation.service';
import { BinanceLiquidationOrder } from 'src/market/types/binance-liquidation.type';
import { LiquidationDto } from 'src/market/dto/liquidation.dto';
import {
  PreMoveSignalEntity,
  PreMoveStrength,
  PreMoveType,
} from './entities/pre-move-signal.entity';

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

/**
 * Exchanges that expose a public REST endpoint for liquidation orders.
 * For the other exchanges the scan still runs without errors; it simply has
 * no public liquidation feed to read.
 */
const REST_LIQUIDATION_EXCHANGES = new Set<ExchangeName>(['okx', 'ourbit']);

const WINDOW_MS = 30 * 60 * 1000;
const DEFAULT_LIMIT = 40;
const MIN_CONFIDENCE = 40;
const MIN_TOTAL_LIQ_USD = 5000;
const DEDUPE_WINDOW_MS = 30 * 60 * 1000;
const RETENTION_MS = 3 * 24 * 60 * 60 * 1000;

interface LiqStats {
  symbol: string;
  longValue: number;
  shortValue: number;
  longCount: number;
  shortCount: number;
  seen: Set<string>;
}

interface BybitLiquidation {
  time: number;
  symbol: string;
  side: 'LONG' | 'SHORT';
  price: number;
  quantity: number;
  value: number;
}

interface SignalCandidate {
  symbol: string;
  exchange: ExchangeName;
  type: PreMoveType;
  strength: PreMoveStrength;
  confidence: number;
  currentPrice: number | null;
  longLiqValue: number;
  shortLiqValue: number;
  longLiqCount: number;
  shortLiqCount: number;
  imbalanceRatio: number;
  windowMs: number;
  reasons: string[];
}

export interface PreMoveScanResult {
  signals: PreMoveSignalEntity[];
  scanned: number;
  found: number;
  duration: number;
  timestamp: string;
}

@Injectable()
export class PreMoveDetectorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PreMoveDetectorService.name);
  private bybitSocket?: WebSocket;
  private bybitReconnectTimer?: NodeJS.Timeout;
  private bybitPingTimer?: NodeJS.Timeout;
  private bybitLiquidations: BybitLiquidation[] = [];
  private destroyed = false;

  constructor(
    @InjectRepository(PreMoveSignalEntity)
    private readonly signalRepository: Repository<PreMoveSignalEntity>,
    private readonly exchangeService: ExchangeService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly liquidationService: LiquidationService,
  ) {}

  onModuleInit() {
    // Delay startup so the normal REST boot load finishes first.
    setTimeout(() => {
      if (!this.destroyed) void this.connectBybitLiquidations();
    }, 5000);
  }

  onModuleDestroy() {
    this.destroyed = true;
    if (this.bybitReconnectTimer) clearTimeout(this.bybitReconnectTimer);
    if (this.bybitPingTimer) clearInterval(this.bybitPingTimer);
    this.bybitSocket?.close();
  }

  private async connectBybitLiquidations(): Promise<void> {
    try {
      const tickers = await this.exchangeService.getTickers('bybit');
      const symbols = tickers
        .filter((t) => t.symbol.toUpperCase().endsWith('USDT'))
        .sort((a, b) => Number(b.volume24h) - Number(a.volume24h))
        .slice(0, 100)
        .map((t) => t.symbol.toUpperCase());

      const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
      this.bybitSocket = ws;

      ws.on('open', () => {
        if (symbols.length > 0) {
          ws.send(
            JSON.stringify({
              op: 'subscribe',
              args: symbols.map((s) => `allLiquidation.${s}`),
            }),
          );
        }
        this.bybitPingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ op: 'ping' }));
          }
        }, 20000);
        this.logger.log(
          `Bybit liquidation WebSocket connected (${symbols.length} symbols)`,
        );
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            topic?: string;
            data?: Array<{
              T?: number;
              s?: string;
              S?: string;
              v?: string;
              p?: string;
            }>;
          };
          if (!msg.topic?.startsWith('allLiquidation.') || !msg.data) return;
          for (const item of msg.data) {
            const price = Number(item.p);
            const quantity = Number(item.v);
            const value = price * quantity;
            if (!item.s || !Number.isFinite(value) || value <= 0) continue;
            this.bybitLiquidations.push({
              time: Number(item.T) || Date.now(),
              symbol: item.s.toUpperCase(),
              // Bybit: Buy means a long position was liquidated.
              side: item.S === 'Buy' ? 'LONG' : 'SHORT',
              price,
              quantity,
              value,
            });
          }
          const cutoff = Date.now() - 2 * 60 * 60 * 1000;
          if (this.bybitLiquidations.length > 5000) {
            this.bybitLiquidations = this.bybitLiquidations.filter(
              (l) => l.time >= cutoff,
            );
          }
        } catch {
          /* ignore malformed message */
        }
      });

      ws.on('close', () => {
        if (this.bybitPingTimer) clearInterval(this.bybitPingTimer);
        if (this.destroyed) return;
        this.bybitReconnectTimer = setTimeout(
          () => void this.connectBybitLiquidations(),
          5000,
        );
      });

      ws.on('error', (error) => {
        this.logger.warn(`Bybit liquidation WebSocket error: ${error}`);
      });
    } catch (error) {
      this.logger.warn(`Bybit liquidation connect failed: ${error}`);
    }
  }

  private normalizeExchange(exchange?: string): ExchangeName {
    const value = (exchange ?? 'binance').toLowerCase() as ExchangeName;
    return SUPPORTED_EXCHANGES.includes(value) ? value : 'binance';
  }

  async getSignals(
    exchange?: string,
    minConfidence = MIN_CONFIDENCE,
    type?: string,
    limit = 80,
  ): Promise<PreMoveSignalEntity[]> {
    const normalized = this.normalizeExchange(exchange);
    const safeLimit = Math.min(Math.max(limit, 1), 300);

    const query = this.signalRepository
      .createQueryBuilder('signal')
      .where('signal.exchange = :exchange', { exchange: normalized })
      .andWhere('signal.symbol <> :empty', { empty: '' })
      .andWhere('signal.confidence >= :minConfidence', { minConfidence })
      .orderBy('signal.confidence', 'DESC')
      .addOrderBy('signal.detectedAt', 'DESC')
      .take(safeLimit);

    if (type && (type === 'PUMP' || type === 'DUMP')) {
      query.andWhere('signal.type = :type', { type });
    }

    return query.getMany();
  }

  async scan(
    exchange?: string,
    limit = DEFAULT_LIMIT,
  ): Promise<PreMoveScanResult> {
    const startTime = Date.now();
    const normalized = this.normalizeExchange(exchange);
    this.logger.log(`Starting pre-move scan on ${normalized}...`);

    const safeLimit = Math.min(Math.max(limit, 1), 200);
    const tickers = await this.getTickersSafe(normalized);
    const priceMap = new Map<string, number>();
    for (const ticker of tickers) {
      const price = Number(ticker.lastPrice);
      if (Number.isFinite(price) && price > 0) {
        priceMap.set(ticker.symbol.toUpperCase(), price);
      }
    }

    const symbols = await this.getScanSymbols(normalized, safeLimit, tickers);
    const windowStart = startTime - WINDOW_MS;
    const statsMap = new Map<string, LiqStats>();

    // Binance live WebSocket liquidations cover every symbol at once.
    if (normalized === 'binance') {
      try {
        const live = await this.liquidationService.getAllRecent(windowStart);
        this.addLiveLiquidations(live, statsMap);
      } catch (error) {
        this.logger.warn(`Live liquidation read failed: ${error}`);
      }
    }

    // Bybit has no REST liquidation history; use its live stream.
    if (normalized === 'bybit') {
      this.addBybitLiquidations(windowStart, statsMap);
    }

    // Binance removed the allForceOrders REST endpoint, so Binance uses the
    // live WebSocket feed above only.
    if (REST_LIQUIDATION_EXCHANGES.has(normalized)) {
      const batchSize = 10;
      for (let i = 0; i < symbols.length; i += batchSize) {
        const batch = symbols.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map((symbol) =>
            this.exchangeService
              .getLiquidationOrders(
                symbol,
                windowStart,
                startTime,
                normalized,
              )
              .catch(() => [] as BinanceLiquidationOrder[]),
          ),
        );
        results.forEach((orders, index) => {
          const symbol = batch[index];
          this.addRestLiquidations(symbol, orders, statsMap);
        });
      }
    }

    const candidates: SignalCandidate[] = [];
    for (const stats of statsMap.values()) {
      const candidate = this.buildCandidate(
        stats,
        normalized,
        priceMap.get(stats.symbol.toUpperCase()) ?? null,
      );
      if (candidate) candidates.push(candidate);
    }

    const saved: PreMoveSignalEntity[] = [];
    for (const candidate of candidates) {
      const entity = await this.persistCandidate(candidate);
      if (entity) saved.push(entity);
    }

    saved.sort((a, b) => Number(b.confidence) - Number(a.confidence));

    await this.cleanupOldSignals();

    const duration = Date.now() - startTime;
    this.logger.log(
      `Pre-move scan complete on ${normalized}: scanned ${symbols.length}, found ${saved.length} in ${duration}ms`,
    );

    return {
      signals: saved,
      scanned: symbols.length,
      found: saved.length,
      duration,
      timestamp: new Date().toISOString(),
    };
  }

  private async getTickersSafe(exchange: ExchangeName) {
    try {
      return await this.exchangeService.getTickers(exchange);
    } catch (error) {
      this.logger.warn(`Tickers fetch failed on ${exchange}: ${error}`);
      return [];
    }
  }

  private async getScanSymbols(
    exchange: ExchangeName,
    limit: number,
    tickers: Array<{ symbol: string; volume24h: string }>,
  ): Promise<string[]> {
    const fromTickers = tickers
      .filter((t) => t.symbol.toUpperCase().endsWith('USDT'))
      .filter((t) => Number(t.volume24h) > 0)
      .sort((a, b) => Number(b.volume24h) - Number(a.volume24h))
      .map((t) => t.symbol)
      .slice(0, limit);

    if (fromTickers.length > 0) return fromTickers;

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

  private addLiveLiquidations(
    liquidations: LiquidationDto[],
    statsMap: Map<string, LiqStats>,
  ): void {
    for (const item of liquidations) {
      const symbol = item.symbol?.toUpperCase();
      if (!symbol) continue;
      const value = Number(item.value) || 0;
      if (value <= 0) continue;
      const stats = this.getStats(statsMap, symbol);
      const side = item.side === 'LONG' ? 'LONG' : 'SHORT';
      const key = `${side}:${item.time}:${item.price}:${item.quantity}`;
      if (stats.seen.has(key)) continue;
      stats.seen.add(key);
      if (side === 'LONG') {
        stats.longValue += value;
        stats.longCount += 1;
      } else {
        stats.shortValue += value;
        stats.shortCount += 1;
      }
    }
  }

  private addBybitLiquidations(
    windowStart: number,
    statsMap: Map<string, LiqStats>,
  ): void {
    for (const item of this.bybitLiquidations) {
      if (item.time < windowStart) continue;
      const stats = this.getStats(statsMap, item.symbol);
      const side = item.side;
      const key = `bybit:${side}:${item.time}:${item.price}:${item.quantity}`;
      if (stats.seen.has(key)) continue;
      stats.seen.add(key);
      if (side === 'LONG') {
        stats.longValue += item.value;
        stats.longCount += 1;
      } else {
        stats.shortValue += item.value;
        stats.shortCount += 1;
      }
    }
  }

  private addRestLiquidations(
    symbol: string,
    orders: BinanceLiquidationOrder[],
    statsMap: Map<string, LiqStats>,
  ): void {
    if (!orders || orders.length === 0) return;
    const statSymbol = symbol.toUpperCase();
    const stats = this.getStats(statsMap, statSymbol);
    for (const order of orders) {
      const price = Number(order.averagePrice || order.price || 0);
      const qty = Number(order.executedQty || order.origQty || 0);
      const value = price * qty;
      if (!Number.isFinite(value) || value <= 0) continue;
      // SELL order closes a long position; BUY order closes a short position.
      const side = order.side === 'BUY' ? 'SHORT' : 'LONG';
      const time = Number(order.lastUpdateTime) || 0;
      const key = `${side}:${time}:${order.price}:${order.origQty}`;
      if (stats.seen.has(key)) continue;
      stats.seen.add(key);
      if (side === 'LONG') {
        stats.longValue += value;
        stats.longCount += 1;
      } else {
        stats.shortValue += value;
        stats.shortCount += 1;
      }
    }
  }

  private getStats(map: Map<string, LiqStats>, symbol: string): LiqStats {
    let stats = map.get(symbol);
    if (!stats) {
      stats = {
        symbol,
        longValue: 0,
        shortValue: 0,
        longCount: 0,
        shortCount: 0,
        seen: new Set<string>(),
      };
      map.set(symbol, stats);
    }
    return stats;
  }

  private buildCandidate(
    stats: LiqStats,
    exchange: ExchangeName,
    currentPrice: number | null,
  ): SignalCandidate | null {
    const total = stats.longValue + stats.shortValue;
    if (total < MIN_TOTAL_LIQ_USD) return null;

    const dominantIsShort = stats.shortValue > stats.longValue;
    const dominantValue = dominantIsShort ? stats.shortValue : stats.longValue;
    const minorValue = dominantIsShort ? stats.longValue : stats.shortValue;
    const dominantCount = dominantIsShort
      ? stats.shortCount
      : stats.longCount;
    const minorCount = dominantIsShort ? stats.longCount : stats.shortCount;

    const imbalanceRatio = dominantValue / Math.max(minorValue, 1);
    if (imbalanceRatio < 1.5) return null;

    const imbalanceScore = Math.min((imbalanceRatio - 1) * 25, 45);
    const volumeScore = Math.min((total / 60000) * 30, 30);
    const countScore = Math.min(
      Math.max(dominantCount - minorCount, 0) * 2,
      15,
    );
    const baseScore = 10;
    const confidence =
      Math.round(
        Math.min(
          Math.max(
            baseScore + imbalanceScore + volumeScore + countScore,
            0,
          ),
          100,
        ) * 100,
      ) / 100;

    if (confidence < MIN_CONFIDENCE) return null;

    const type: PreMoveType = dominantIsShort ? 'PUMP' : 'DUMP';
    const reasons: string[] = [
      dominantIsShort
        ? `لیکوییدیشن شورت‌ها: $${(stats.shortValue / 1000).toFixed(1)}k در ۳۰ دقیقه`
        : `لیکوییدیشن لانگ‌ها: $${(stats.longValue / 1000).toFixed(1)}k در ۳۰ دقیقه`,
      `لیکوییدیشن سمت مقابل: $${(minorValue / 1000).toFixed(1)}k`,
      `عدم تعادل لیکوییدیشن ${imbalanceRatio.toFixed(1)} برابر`,
      dominantIsShort
        ? 'تخلیه شورت‌ها می‌تواند فشار خرید ایجاد کند'
        : 'تخلیه لانگ‌ها می‌تواند فشار فروش ایجاد کند',
    ];

    return {
      symbol: stats.symbol,
      exchange,
      type,
      strength: this.strengthFor(confidence),
      confidence,
      currentPrice,
      longLiqValue: stats.longValue,
      shortLiqValue: stats.shortValue,
      longLiqCount: stats.longCount,
      shortLiqCount: stats.shortCount,
      imbalanceRatio,
      windowMs: WINDOW_MS,
      reasons,
    };
  }

  private strengthFor(confidence: number): PreMoveStrength {
    if (confidence >= 85) return 'EXTREME';
    if (confidence >= 65) return 'STRONG';
    if (confidence >= 50) return 'MODERATE';
    return 'WEAK';
  }

  private async persistCandidate(
    candidate: SignalCandidate,
  ): Promise<PreMoveSignalEntity | null> {
    try {
      const detectedAt = Date.now();
      const existing = await this.signalRepository.findOne({
        where: {
          symbol: candidate.symbol,
          exchange: candidate.exchange,
          type: candidate.type,
          detectedAt: MoreThanOrEqual(detectedAt - DEDUPE_WINDOW_MS),
        },
        order: { detectedAt: 'DESC' },
      });

      const payload = {
        symbol: candidate.symbol,
        exchange: candidate.exchange,
        type: candidate.type,
        strength: candidate.strength,
        confidence: candidate.confidence,
        currentPrice: candidate.currentPrice,
        longLiqValue: candidate.longLiqValue,
        shortLiqValue: candidate.shortLiqValue,
        longLiqCount: candidate.longLiqCount,
        shortLiqCount: candidate.shortLiqCount,
        imbalanceRatio: candidate.imbalanceRatio,
        windowMs: candidate.windowMs,
        detectedAt,
        reasons: JSON.stringify(candidate.reasons),
      };

      if (existing) {
        await this.signalRepository.update(existing.id, payload);
        return { ...existing, ...payload } as PreMoveSignalEntity;
      }

      const entity = this.signalRepository.create(payload);
      return await this.signalRepository.save(entity);
    } catch (error) {
      this.logger.warn(
        `Failed to save pre-move signal for ${candidate.symbol}: ${error}`,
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
