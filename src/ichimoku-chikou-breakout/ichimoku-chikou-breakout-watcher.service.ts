import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { CronJob } from 'cron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { IchimokuChikouBreakoutGateway } from './ichimoku-chikou-breakout.gateway';
import type {
  ChikouWatchAlert,
  ChikouWatchItem,
  ChikouWatchLog,
  ChikouWatchState,
  IchimokuChikouBreakoutSignal,
} from './types/ichimoku-chikou-breakout.types';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const DATA_DIR = join(process.cwd(), 'data');
const STATE_FILE = join(DATA_DIR, 'chikou-watchlist.json');
const MAX_ALERTS = 100;
const MAX_LOGS = 100;
const MAX_ITEMS = 1000;
const CONCURRENCY = 5;

interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

interface PersistedState {
  items: ChikouWatchItem[];
  alerts: ChikouWatchAlert[];
  logs?: ChikouWatchLog[];
  lastCheckAt: number | null;
  enabled?: boolean;
  intervalMs?: number;
}

@Injectable()
export class IchimokuChikouBreakoutWatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(
    IchimokuChikouBreakoutWatcherService.name,
  );
  private items: ChikouWatchItem[] = [];
  private alerts: ChikouWatchAlert[] = [];
  private logs: ChikouWatchLog[] = [];
  private lastCheckAt: number | null = null;
  private checking = false;
  private enabled = true;
  private intervalMs = CHECK_INTERVAL_MS;
  private cronJob: CronJob | null = null;

  constructor(
    private readonly klineService: MultiExchangeKlineService,
    private readonly gateway: IchimokuChikouBreakoutGateway,
  ) {}

  onModuleInit(): void {
    this.load();
    this.logger.log(
      `Chikou watchlist loaded: ${this.items.length} items, ${this.items.filter((i) => !i.triggered).length} waiting for box break`,
    );
    this.startCron();
  }

  onModuleDestroy(): void {
    if (this.cronJob) {
      this.cronJob.stop();
      this.cronJob = null;
    }
  }

  private cronExpression(ms: number): string {
    const minutes = Math.max(1, Math.round(ms / 60000));
    if (minutes >= 60) return '0 * * * *';
    return `*/${minutes} * * * *`;
  }

  private startCron(): void {
    if (this.cronJob) {
      this.cronJob.stop();
      this.cronJob = null;
    }
    const expr = this.cronExpression(this.intervalMs);
    this.cronJob = new CronJob(
      expr,
      () => {
        this.tick().catch((error) => {
          const msg = error instanceof Error ? error.message : String(error);
          this.logger.warn(`Scheduled Chikou check failed: ${msg}`);
        });
      },
      null,
      true,
      null,
      null,
      false,
    );
    try {
      this.cronJob.start();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`Chikou cron start failed: ${msg}`);
    }
    this.logger.log(`Chikou cron scheduled: ${expr}`);
  }

  private async tick(): Promise<void> {
    this.logger.log('Chikou cron tick started');
    if (!this.enabled) {
      this.logger.log('Chikou cron tick skipped: monitoring disabled');
      return;
    }
    try {
      await this.checkAll(false);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Scheduled Chikou check failed: ${msg}`);
    }
  }

  private load(): void {
    try {
      if (!existsSync(STATE_FILE)) return;
      const parsed = JSON.parse(
        readFileSync(STATE_FILE, 'utf-8'),
      ) as PersistedState;
      this.items = Array.isArray(parsed.items)
        ? parsed.items.filter((i) => !i.triggered)
        : [];
      this.alerts = Array.isArray(parsed.alerts) ? parsed.alerts : [];
      this.logs = Array.isArray(parsed.logs) ? parsed.logs : [];
      this.lastCheckAt = parsed.lastCheckAt ?? null;
      this.enabled = parsed.enabled !== false;
      if (Number.isFinite(parsed.intervalMs) && (parsed.intervalMs as number) >= 60000) {
        this.intervalMs = parsed.intervalMs as number;
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to load Chikou watchlist file: ${msg}`);
    }
  }

  private persist(): void {
    try {
      if (!existsSync(DATA_DIR)) {
        mkdirSync(DATA_DIR, { recursive: true });
      }
      const state: PersistedState = {
        items: this.items,
        alerts: this.alerts,
        logs: this.logs,
        lastCheckAt: this.lastCheckAt,
        enabled: this.enabled,
        intervalMs: this.intervalMs,
      };
      writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to save Chikou watchlist file: ${msg}`);
    }
  }

  getState(): ChikouWatchState {
    return {
      items: this.items,
      alerts: this.alerts,
      logs: this.logs,
      lastCheckAt: this.lastCheckAt,
      checking: this.checking,
      enabled: this.enabled,
      intervalMs: this.intervalMs,
    };
  }

  saveSignals(
    signals: IchimokuChikouBreakoutSignal[],
    exchange: string,
  ): void {
    if (signals.length === 0) return;
    let changed = false;

    // A new scan re-arms the watcher after a cancel.
    if (!this.enabled) {
      this.enabled = true;
      changed = true;
    }

    for (const signal of signals) {
      const boxHigh =
        signal.crossCandleHigh !== undefined
          ? signal.crossCandleHigh
          : signal.crossPrice;
      const boxLow =
        signal.crossCandleLow !== undefined
          ? signal.crossCandleLow
          : signal.crossPrice;
      const crossCandleTime = signal.crossCandleTime ?? signal.crossTime;
      if (!Number.isFinite(boxHigh) || !Number.isFinite(boxLow)) continue;

      const id = `${signal.symbol}-${signal.timeframe}`;
      const existingIndex = this.items.findIndex((i) => i.id === id);

      if (existingIndex >= 0) {
        const existing = this.items[existingIndex];
        if (
          existing.crossCandleTime === crossCandleTime &&
          existing.direction === signal.direction
        ) {
          // Same setup already saved; keep its triggered state.
          continue;
        }
        this.items[existingIndex] = {
          id,
          symbol: signal.symbol,
          timeframe: signal.timeframe,
          direction: signal.direction,
          boxHigh,
          boxLow,
          crossCandleTime,
          exchange,
          savedAt: Date.now(),
          triggered: false,
        };
        changed = true;
        continue;
      }

      this.items.push({
        id,
        symbol: signal.symbol,
        timeframe: signal.timeframe,
        direction: signal.direction,
        boxHigh,
        boxLow,
        crossCandleTime,
        exchange,
        savedAt: Date.now(),
        triggered: false,
      });
      changed = true;
    }

    if (changed) {
      if (this.items.length > MAX_ITEMS) {
        this.items = this.items.slice(-MAX_ITEMS);
      }
      this.persist();
      this.logger.log(
        `Chikou watchlist updated: ${this.items.length} items saved`,
      );
    }
  }

  clear(): ChikouWatchState {
    this.items = [];
    this.alerts = [];
    this.persist();
    return this.getState();
  }

  clearAlerts(): ChikouWatchState {
    this.alerts = [];
    this.persist();
    return this.getState();
  }

  deleteAlerts(ids: string[]): ChikouWatchState {
    const set = new Set(ids);
    this.alerts = this.alerts.filter((a) => !set.has(a.id));
    this.persist();
    return this.getState();
  }

  cancel(): ChikouWatchState {
    this.enabled = false;
    this.persist();
    this.logger.log('Chikou watchlist monitoring cancelled by user');
    return this.getState();
  }

  setIntervalMs(ms: number): ChikouWatchState {
    if (Number.isFinite(ms) && ms >= 60000) {
      this.intervalMs = ms;
      this.persist();
      this.startCron();
      this.logger.log(`Chikou watchlist interval changed to ${ms} ms`);
    }
    return this.getState();
  }

  async checkAll(manual = false): Promise<ChikouWatchState> {
    if (this.checking) return this.getState();
    if (!this.enabled && !manual) return this.getState();
    this.checking = true;
    const pending = this.items.filter((i) => !i.triggered);

    if (manual) {
      this.logger.log(
        `Manual Chikou watchlist check started (${pending.length} pending)`,
      );
    } else {
      this.logger.log(
        `Chikou watchlist check started (${pending.length} pending)`,
      );
    }

    this.gateway.broadcastCheckStart({ pending: pending.length, manual });

    let triggeredCount = 0;
    const triggeredSymbols: string[] = [];
    try {
      for (let i = 0; i < pending.length; i += CONCURRENCY) {
        const batch = pending.slice(i, i + CONCURRENCY);
        const alertResults = await Promise.all(
          batch.map((item) => this.checkItem(item)),
        );
        for (const alert of alertResults) {
          if (!alert) continue;
          triggeredCount++;
          triggeredSymbols.push(`${alert.symbol} ${alert.timeframe}`);
          this.alerts.unshift(alert);
          if (this.alerts.length > MAX_ALERTS) {
            this.alerts = this.alerts.slice(0, MAX_ALERTS);
          }
          this.gateway.broadcastAlert(alert);
          this.logger.log(`ALERT: ${alert.message}`);
        }
      }
    } finally {
      const now = Date.now();
      this.lastCheckAt = now;
      this.checking = false;
      const log: ChikouWatchLog = {
        id: `log-${now}`,
        at: now,
        manual,
        pending: pending.length,
        triggered: triggeredCount,
        message:
          triggeredCount > 0
            ? `بررسی ${manual ? 'دستی' : 'خودکار'}: ${pending.length} مورد بررسی شد، ${triggeredCount} شکست پیدا شد (${triggeredSymbols.join('، ')})`
            : `بررسی ${manual ? 'دستی' : 'خودکار'}: ${pending.length} مورد بررسی شد، شکستی پیدا نشد`,
      };
      this.logs.unshift(log);
      if (this.logs.length > MAX_LOGS) {
        this.logs = this.logs.slice(0, MAX_LOGS);
      }
      this.gateway.broadcastLog(log);
      this.persist();
    }

    if (triggeredCount > 0) {
      this.logger.log(
        `Chikou watchlist check found ${triggeredCount} box break(s)`,
      );
    } else {
      this.logger.log('Chikou watchlist check finished: no box break');
    }
    return this.getState();
  }

  private async checkItem(item: ChikouWatchItem): Promise<ChikouWatchAlert | null> {
    try {
      const now = Date.now();
      const klines = await this.klineService.getFuturesKlines(
        item.symbol,
        item.timeframe,
        item.crossCandleTime,
        now,
        1000,
        item.exchange as any,
      );
      if (!klines || klines.length === 0) return null;

      const candles: Candle[] = klines.map((k) => ({
        openTime: k[0],
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
      }));

      // Only candles after the broken candle count. Drop the last candle
      // because it may still be forming.
      const after = candles
        .filter((c) => c.openTime > item.crossCandleTime)
        .slice(0, -1);

      // Only the most recent closed candle matters: notify only when the
      // latest candle has actually broken out of the box. If price is still
      // inside the box, do not notify.
      const latest = after.length > 0 ? after[after.length - 1] : null;
      let triggerCandle: Candle | null = null;
      let triggerDirection: ChikouWatchItem['direction'] = item.direction;
      if (latest) {
        if (latest.close > item.boxHigh) {
          triggerCandle = latest;
          triggerDirection = 'BULLISH';
        } else if (latest.close < item.boxLow) {
          triggerCandle = latest;
          triggerDirection = 'BEARISH';
        }
      }

      if (!triggerCandle) return null;

      // Remove the broken item from the pending watchlist.
      const idx = this.items.findIndex((i) => i.id === item.id);
      if (idx >= 0) this.items.splice(idx, 1);

      const dirWord =
        triggerDirection === 'BULLISH' ? 'بالای سقف باکس' : 'زیر کف باکس';
      return {
        id: `${item.id}-${triggerCandle.openTime}`,
        symbol: item.symbol,
        timeframe: item.timeframe,
        direction: triggerDirection,
        boxHigh: item.boxHigh,
        boxLow: item.boxLow,
        price: triggerCandle.close,
        candleHigh: triggerCandle.high,
        candleLow: triggerCandle.low,
        candleTime: triggerCandle.openTime,
        triggeredAt: Date.now(),
        message: `${item.symbol} (${item.timeframe}) کندل شکستهشده را ${dirWord} شکست | قیمت: ${triggerCandle.close}`,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Chikou watchlist check failed for ${item.symbol} ${item.timeframe}: ${msg}`,
      );
      return null;
    }
  }
}
