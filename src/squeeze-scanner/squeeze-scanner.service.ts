import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import {
  SqueezeScannerGateway,
  type ScanProgress,
} from './squeeze-scanner.gateway';
import type {
  SqueezeScanParams,
  SqueezeScanResult,
  SqueezeSignal,
} from './types/squeeze.types';

const BINANCE_FAPI = 'https://fapi.binance.com';
const DEFAULT_MIN_ABS_FUNDING_PCT = 0.05;
const DEFAULT_MIN_PRICE_CHANGE_PCT = 1;

interface BinancePremium {
  symbol: string;
  markPrice: string;
  lastFundingRate: string;
  nextFundingTime?: number;
}

interface BinanceTicker24h {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
}

interface RawRow {
  symbol: string;
  base: string;
  price: number;
  fundingRate: number;
  priceChange24h: number;
  nextFundingTime: number | null;
}

@Injectable()
export class SqueezeScannerService {
  private readonly logger = new Logger(SqueezeScannerService.name);
  private readonly cancelledScans = new Set<string>();

  constructor(
    private readonly httpService: HttpService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly gateway: SqueezeScannerGateway,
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

  private async fetchRows(): Promise<RawRow[]> {
    const [premiumRes, tickerRes] = await Promise.all([
      firstValueFrom(
        this.httpService.get<BinancePremium[]>(
          `${BINANCE_FAPI}/fapi/v1/premiumIndex`,
          { timeout: 15000 },
        ),
      ),
      firstValueFrom(
        this.httpService.get<BinanceTicker24h[]>(
          `${BINANCE_FAPI}/fapi/v1/ticker/24hr`,
          { timeout: 15000 },
        ),
      ),
    ]);

    const premiumList = Array.isArray(premiumRes.data) ? premiumRes.data : [];
    const tickerList = Array.isArray(tickerRes.data) ? tickerRes.data : [];

    const tickerMap = new Map<string, BinanceTicker24h>();
    for (const t of tickerList) {
      if (t?.symbol) tickerMap.set(t.symbol.toUpperCase(), t);
    }

    const rows: RawRow[] = [];
    for (const item of premiumList) {
      if (!item.symbol?.endsWith('USDT')) continue;
      const price = Number(item.markPrice) || 0;
      const fundingRate = Number(item.lastFundingRate);
      if (price <= 0 || !Number.isFinite(fundingRate)) continue;
      const ticker = tickerMap.get(item.symbol.toUpperCase());
      const priceChange24h = ticker
        ? Number(ticker.priceChangePercent) || 0
        : 0;
      rows.push({
        symbol: item.symbol,
        base: item.symbol.slice(0, -4),
        price,
        fundingRate,
        priceChange24h,
        nextFundingTime: item.nextFundingTime ?? null,
      });
    }
    return rows;
  }

  async scan(params: SqueezeScanParams = {}): Promise<SqueezeScanResult> {
    const exchange = 'binance';
    const side = params.side ?? 'ALL';
    const minAbsFundingPct =
      params.minAbsFundingPct !== undefined &&
      Number.isFinite(Number(params.minAbsFundingPct))
        ? Math.abs(Number(params.minAbsFundingPct))
        : DEFAULT_MIN_ABS_FUNDING_PCT;
    const minPriceChangePct =
      params.minPriceChangePct !== undefined &&
      Number.isFinite(Number(params.minPriceChangePct))
        ? Math.abs(Number(params.minPriceChangePct))
        : DEFAULT_MIN_PRICE_CHANGE_PCT;
    const scanId = params.scanId ?? `scan_${Date.now()}`;
    const startTime = Date.now();

    const symbolFilter = params.symbols
      ? params.symbols
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      : null;

    this.emit(scanId, {
      type: 'progress',
      processed: 0,
      total: 0,
      matches: 0,
      filtered: 0,
      rate: 0,
      elapsed: 0,
      eta: 0,
      message: `Squeeze scan started (minFunding=${minAbsFundingPct}%, minPriceChange=${minPriceChangePct}%, side=${side})`,
    });

    let rows: RawRow[] = [];
    try {
      rows = await this.fetchRows();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to fetch squeeze data: ${msg}`);
      this.emit(scanId, {
        type: 'error',
        processed: 0,
        total: 0,
        matches: 0,
        filtered: 0,
        rate: 0,
        elapsed: 0,
        eta: 0,
        message: `Failed to fetch squeeze data: ${msg}`,
      });
      return {
        timestamp: new Date().toISOString(),
        exchange,
        minAbsFundingPct,
        minPriceChangePct,
        side,
        totalScanned: 0,
        matches: [],
        cancelled: false,
      };
    }

    let dbSymbols: string[] = [];
    try {
      const stored = await this.futuresSymbolsService.getStoredSymbols();
      dbSymbols = stored.symbols
        .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
        .map((s) => s.symbol.toUpperCase());
    } catch (err) {
      this.logger.warn(
        `Failed to read symbols from database: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (symbolFilter && symbolFilter.length > 0) {
      const allowed = new Set(symbolFilter);
      rows = rows.filter((r) => allowed.has(r.symbol));
    } else if (dbSymbols.length > 0) {
      const allowed = new Set(dbSymbols);
      rows = rows.filter((r) => allowed.has(r.symbol));
    }

    const total = rows.length;
    const matches: SqueezeSignal[] = [];
    let processed = 0;
    let filtered = 0;
    let cancelled = false;

    for (const row of rows) {
      if (this.cancelledScans.has(scanId)) {
        cancelled = true;
        this.logger.log(`Squeeze scan ${scanId} cancelled`);
        break;
      }

      const fundingRatePct = row.fundingRate * 100;
      let type: 'LONG_SQUEEZE' | 'SHORT_SQUEEZE' | null = null;

      if (
        fundingRatePct >= minAbsFundingPct &&
        row.priceChange24h <= -minPriceChangePct
      ) {
        type = 'LONG_SQUEEZE';
      } else if (
        fundingRatePct <= -minAbsFundingPct &&
        row.priceChange24h >= minPriceChangePct
      ) {
        type = 'SHORT_SQUEEZE';
      }

      const sideOk =
        side === 'ALL' ||
        (side === 'LONG' && type === 'LONG_SQUEEZE') ||
        (side === 'SHORT' && type === 'SHORT_SQUEEZE');

      const isMatch = sideOk && type !== null;

      processed++;
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = processed / (elapsed || 1);
      const eta = rate > 0 ? (total - processed) / rate : 0;

      if (isMatch && type) {
        const signal: SqueezeSignal = {
          symbol: row.symbol,
          price: row.price,
          fundingRate: row.fundingRate,
          fundingRatePct,
          priceChange24h: row.priceChange24h,
          type,
          score:
            Math.round(
              (Math.abs(fundingRatePct) * 10 + Math.abs(row.priceChange24h)) *
                100,
            ) / 100,
          nextFundingTime: row.nextFundingTime,
        };
        matches.push(signal);
        this.emit(scanId, {
          type: 'debug',
          processed,
          total,
          matches: matches.length,
          filtered,
          rate,
          elapsed,
          eta,
          message: `[${row.symbol}] ✅ ${type} funding ${fundingRatePct >= 0 ? '+' : ''}${fundingRatePct.toFixed(4)}% price ${row.priceChange24h >= 0 ? '+' : ''}${row.priceChange24h.toFixed(2)}%`,
          details: { symbol: row.symbol, reason: 'match_found', signal },
        });
      } else {
        filtered++;
        this.emit(scanId, {
          type: 'debug',
          processed,
          total,
          matches: matches.length,
          filtered,
          rate,
          elapsed,
          eta,
          message: `[${row.symbol}] ✗ funding ${fundingRatePct >= 0 ? '+' : ''}${fundingRatePct.toFixed(4)}% price ${row.priceChange24h >= 0 ? '+' : ''}${row.priceChange24h.toFixed(2)}% filtered`,
          details: { symbol: row.symbol, reason: 'filtered_out' },
        });
      }

      if (processed % 25 === 0 || processed === total) {
        this.emit(scanId, {
          type: 'progress',
          processed,
          total,
          matches: matches.length,
          filtered,
          rate,
          elapsed,
          eta,
          message: `Progress: ${processed}/${total} | Matches: ${matches.length}`,
        });
      }
    }

    matches.sort((a, b) => b.score - a.score);

    const elapsed = (Date.now() - startTime) / 1000;
    this.emit(scanId, {
      type: 'complete',
      processed,
      total,
      matches: matches.length,
      filtered,
      rate: processed / (elapsed || 1),
      elapsed,
      eta: 0,
      message: cancelled
        ? `Scan cancelled — ${processed}/${total} checked, ${matches.length} matches`
        : `Scan complete — ${processed}/${total} checked, ${matches.length} matches`,
    });

    return {
      timestamp: new Date().toISOString(),
      exchange,
      minAbsFundingPct,
      minPriceChangePct,
      side,
      totalScanned: total,
      matches,
      cancelled,
    };
  }
}