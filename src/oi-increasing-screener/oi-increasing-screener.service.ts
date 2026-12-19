import { Injectable, Logger } from '@nestjs/common';
import { TelegramService } from '../notification/telegram.service';
import { ExchangeService } from 'src/exchange/exchange.service';
import type { ExchangeName } from 'src/exchange/exchange.service';
import { OiIncreasingScreenerGateway } from './oi-increasing-screener.gateway';
import type { ScanProgress } from './oi-increasing-screener.gateway';
import type {
  OiIncreasingScanParams,
  OiIncreasingScanResult,
  OiIncreasingSignal,
} from './oi-increasing-screener.types';

function parseTimeframeToMs(tf: string): number {
  const m = String(tf).trim().toLowerCase().match(/^(\d+)(m|h|d)$/);
  if (!m) return 60 * 60 * 1000;
  const n = Number(m[1]);
  const unit = m[2];
  if (unit === 'm') return n * 60 * 1000;
  if (unit === 'h') return n * 60 * 60 * 1000;
  if (unit === 'd') return n * 24 * 60 * 60 * 1000;
  return 60 * 60 * 1000;
}

@Injectable()
export class OiIncreasingScreenerService {
  private readonly logger = new Logger(OiIncreasingScreenerService.name);
  private readonly cancelled = new Set<string>();

  constructor(
    private readonly exchangeService: ExchangeService,
    private readonly telegram: TelegramService,
    private readonly gateway: OiIncreasingScreenerGateway,
  ) {}

  cancel(scanId: string): { cancelled: boolean; scanId: string } {
    this.cancelled.add(scanId);
    return { cancelled: true, scanId };
  }

  private broadcast(
    scanId: string | undefined,
    progress: Omit<ScanProgress, 'scanId'>,
  ): void {
    if (!scanId) return;
    this.gateway.broadcastProgress(scanId, { ...progress, scanId });
  }

  async scan(
    params: OiIncreasingScanParams = {},
  ): Promise<OiIncreasingScanResult> {
    const timeframe = params.timeframe ?? '1h';
    const exchange = ((params.exchange as string) || 'binance').toLowerCase() as ExchangeName;
    const lookbackMs = parseTimeframeToMs(timeframe);
    const minChangePct = params.minChangePct ?? 0;
    const scanId = params.scanId;

    const now = Date.now();
    const startTime = now - lookbackMs;

    this.logger.log(
      `OI increasing screener: timeframe=${timeframe} exchange=${exchange}`,
    );

    let tickers: { symbol: string; lastPrice: string }[] = [];
    try {
      tickers = await this.exchangeService.getTickers(exchange);
    } catch (error) {
      this.logger.warn(`getTickers failed: ${error}`);
      return {
        timestamp: new Date().toISOString(),
        timeframe,
        exchange,
        totalScanned: 0,
        matches: [],
      };
    }

    let symbols = tickers
      .map((t) => t.symbol)
      .filter((s) => s.endsWith('USDT'));
    if (params.limit && params.limit > 0) {
      symbols = symbols.slice(0, params.limit);
    }
    const priceBySymbol = new Map(tickers.map((t) => [t.symbol, t.lastPrice]));

    const matches: OiIncreasingSignal[] = [];
    const total = symbols.length;
    let processed = 0;
    const startedAt = Date.now();
    let wasCancelled = false;

    this.broadcast(scanId, {
      type: 'progress',
      processed: 0,
      total,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: `Starting scan of ${total} symbols (window ${timeframe})`,
    });

    for (const symbol of symbols) {
      if (scanId && this.cancelled.has(scanId)) {
        wasCancelled = true;
        break;
      }

      processed++;
      const elapsedMs = Date.now() - startedAt;
      const rate = processed / Math.max(elapsedMs / 1000, 0.001);
      const eta = processed > 0 ? (elapsedMs / processed) * (total - processed) / 1000 : 0;

      this.broadcast(scanId, {
        type: 'progress',
        processed,
        total,
        matches: matches.length,
        filtered: processed - matches.length,
        rate,
        elapsed: elapsedMs / 1000,
        eta,
        message: `Checking ${symbol}`,
        details: { symbol, reason: 'checking' },
      });

      try {
        const oiData = await this.exchangeService.getOpenInterest(
          symbol,
          startTime,
          now,
          exchange,
        );
        if (!oiData || oiData.length < 2) continue;

        const first = Number(oiData[0].sumOpenInterest);
        const last = Number(oiData[oiData.length - 1].sumOpenInterest);
        if (!Number.isFinite(first) || first <= 0) continue;

        const changePct = ((last - first) / first) * 100;
        if (changePct < minChangePct) continue;

        matches.push({
          symbol,
          price: Number(priceBySymbol.get(symbol) || 0),
          oiStart: first,
          oiEnd: last,
          oiChangePct: changePct,
          timeframe,
        });

        this.broadcast(scanId, {
          type: 'progress',
          processed,
          total,
          matches: matches.length,
          filtered: processed - matches.length,
          rate,
          elapsed: elapsedMs / 1000,
          eta,
          message: `${symbol} rising OI ${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%`,
          details: { symbol, reason: 'accepted' },
        });
      } catch (error) {
        this.logger.warn(
          `OI fetch failed for ${symbol}: ${error instanceof Error ? error.message : error}`,
        );
        this.broadcast(scanId, {
          type: 'progress',
          processed,
          total,
          matches: matches.length,
          filtered: processed - matches.length,
          rate,
          elapsed: elapsedMs / 1000,
          eta,
          message: `${symbol} error: ${error instanceof Error ? error.message : String(error)}`,
          details: { symbol, reason: 'error' },
        });
      }
    }

    matches.sort((a, b) => b.oiChangePct - a.oiChangePct);

    if (scanId) this.cancelled.delete(scanId);

    const elapsedMs = Date.now() - startedAt;
    this.broadcast(scanId, {
      type: 'complete',
      processed,
      total,
      matches: matches.length,
      filtered: processed - matches.length,
      rate: processed / Math.max(elapsedMs / 1000, 0.001),
      elapsed: elapsedMs / 1000,
      eta: 0,
      message: wasCancelled
        ? `Scan cancelled after ${processed} of ${total} symbols`
        : `Completed: ${matches.length} coins with rising OI out of ${processed} symbols`,
    });

    this.logger.log(
      `OI increasing screener complete: ${matches.length}/${processed} symbols with rising OI`,
    );

    return {
      timestamp: new Date().toISOString(),
      timeframe,
      exchange,
      totalScanned: total,
      matches,
      cancelled: wasCancelled,
    };
  }

  async sendToTelegram(
    params: OiIncreasingScanParams & { chatId: string },
  ): Promise<
    OiIncreasingScanResult & { sent: boolean; telegramError?: string }
  > {
    const result = await this.scan(params);
    if (result.cancelled) {
      this.logger.warn('Telegram not sent: scan cancelled');
      return { ...result, sent: false, telegramError: 'Scan cancelled' };
    }
    const destinations = (params.chatId || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (destinations.length === 0) {
      this.logger.warn('Telegram not sent: chat ID is empty');
      return {
        ...result,
        sent: false,
        telegramError: 'Telegram chat ID is empty',
      };
    }
    const invalid = destinations.find((d) => !/^-?\d+$/.test(d));
    if (invalid) {
      this.logger.warn(
        `Telegram not sent: chat ID is not a number ("${invalid}")`,
      );
      return {
        ...result,
        sent: false,
        telegramError:
          'Telegram chat ID must be a number, not a username. Send /start to the bot to get it.',
      };
    }
    let allSent = true;
    let firstError: string | undefined;
    for (const dest of destinations) {
      const { sent, error } = await this.telegram.sendOiIncreasingSignals(
        dest,
        result.timeframe,
        result.exchange,
        result,
      );
      if (!sent) {
        allSent = false;
        firstError = firstError ?? error;
      }
    }
    this.logger.log(
      `Telegram OI report chat=${destinations.join(',')} matches=${result.matches.length} sent=${allSent}${firstError ? ` error=${firstError}` : ''}`,
    );
    return { ...result, sent: allSent, telegramError: firstError };
  }
}
