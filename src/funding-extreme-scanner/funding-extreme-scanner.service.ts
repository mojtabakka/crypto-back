import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { ExchangeService } from 'src/exchange/exchange.service';
import type { ExchangeName } from 'src/exchange/exchange.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import {
  FundingExtremeScannerGateway,
  type ScanProgress,
} from './funding-extreme-scanner.gateway';
import type {
  FundingExtremeScanParams,
  FundingExtremeScanResult,
  FundingExtremeSignal,
} from './types/funding-extreme.types';

const BINANCE_FAPI = 'https://fapi.binance.com';
const BYBIT_API = 'https://api.bybit.com';
const DEFAULT_MIN_ABS_PCT = 0.05; // 0.05% funding rate

interface BinancePremium {
  symbol: string;
  markPrice: string;
  lastFundingRate: string;
  nextFundingTime?: number;
}

interface BybitTicker {
  symbol: string;
  markPrice?: string;
  lastPrice?: string;
  fundingRate?: string;
  nextFundingTime?: string;
}

interface RawFundingRow {
  symbol: string;
  base: string;
  price: number;
  fundingRate: number;
  nextFundingTime: number | null;
}

@Injectable()
export class FundingExtremeScannerService {
  private readonly logger = new Logger(FundingExtremeScannerService.name);
  private readonly cancelledScans = new Set<string>();

  constructor(
    private readonly httpService: HttpService,
    private readonly exchangeService: ExchangeService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly gateway: FundingExtremeScannerGateway,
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

  private async fetchBinanceRows(): Promise<RawFundingRow[]> {
    const res = await firstValueFrom(
      this.httpService.get<BinancePremium[]>(`${BINANCE_FAPI}/fapi/v1/premiumIndex`, {
        timeout: 15000,
      }),
    );
    const list = Array.isArray(res.data) ? res.data : [];
    const rows: RawFundingRow[] = [];
    for (const item of list) {
      if (!item.symbol?.endsWith('USDT')) continue;
      const price = Number(item.markPrice) || 0;
      const fundingRate = Number(item.lastFundingRate);
      if (price <= 0 || !Number.isFinite(fundingRate)) continue;
      rows.push({
        symbol: item.symbol,
        base: item.symbol.slice(0, -4),
        price,
        fundingRate,
        nextFundingTime: item.nextFundingTime ?? null,
      });
    }
    return rows;
  }

  private async fetchBybitRows(): Promise<RawFundingRow[]> {
    const res = await firstValueFrom(
      this.httpService.get<{ result?: { list?: BybitTicker[] } }>(
        `${BYBIT_API}/v5/market/tickers`,
        { params: { category: 'linear' }, timeout: 15000 },
      ),
    );
    const list = res.data?.result?.list ?? [];
    const rows: RawFundingRow[] = [];
    for (const item of list) {
      if (!item.symbol?.endsWith('USDT')) continue;
      const price = Number(item.markPrice || item.lastPrice) || 0;
      const fundingRate = Number(item.fundingRate);
      if (price <= 0 || !Number.isFinite(fundingRate)) continue;
      rows.push({
        symbol: item.symbol,
        base: item.symbol.slice(0, -4),
        price,
        fundingRate,
        nextFundingTime: item.nextFundingTime
          ? Number(item.nextFundingTime)
          : null,
      });
    }
    return rows;
  }

  private async fetchPerSymbolRows(
    exchange: ExchangeName,
    symbolsFilter: string[] | null,
  ): Promise<RawFundingRow[]> {
    const tickers = await this.exchangeService.getTickers(exchange);
    let symbols = tickers
      .map((t) => t.symbol)
      .filter((s) => s.endsWith('USDT'));
    if (symbolsFilter && symbolsFilter.length > 0) {
      const allowed = new Set(symbolsFilter);
      symbols = symbols.filter((s) => allowed.has(s));
    }
    const priceMap = new Map(
      tickers.map((t) => [t.symbol, Number(t.lastPrice) || 0]),
    );

    const start = Date.now() - 24 * 60 * 60 * 1000;
    const end = Date.now();
    const rows: RawFundingRow[] = [];
    for (let i = 0; i < symbols.length; i += 5) {
      const batch = symbols.slice(i, i + 5);
      const results = await Promise.all(
        batch.map(async (symbol) => {
          try {
            const data = await this.exchangeService.getFundingRate(
              symbol,
              start,
              end,
              exchange,
            );
            if (!data || data.length === 0) return null;
            const latest = data[data.length - 1];
            const fundingRate = Number(latest.fundingRate);
            if (!Number.isFinite(fundingRate)) return null;
            return {
              symbol,
              base: symbol.slice(0, -4),
              price: priceMap.get(symbol) ?? 0,
              fundingRate,
              nextFundingTime: latest.fundingTime ?? null,
            } as RawFundingRow;
          } catch {
            return null;
          }
        }),
      );
      for (const r of results) {
        if (r) rows.push(r);
      }
    }
    return rows;
  }

  async scan(
    params: FundingExtremeScanParams = {},
  ): Promise<FundingExtremeScanResult> {
    // The database stores Binance USDT futures symbols; use Binance funding data for all of them.
    const exchange: ExchangeName = 'binance';
    const side = params.side ?? 'ALL';
    const minAbsPct =
      params.minAbsPct !== undefined && Number.isFinite(Number(params.minAbsPct))
        ? Math.abs(Number(params.minAbsPct))
        : DEFAULT_MIN_ABS_PCT;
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
      message: `Funding extreme scan started (exchange=${exchange}, minAbs=${minAbsPct}%, side=${side})`,
    });

    let rows: RawFundingRow[] = [];
    try {
      if (exchange === 'binance') {
        rows = await this.fetchBinanceRows();
      } else if (exchange === 'bybit') {
        rows = await this.fetchBybitRows();
      } else {
        rows = await this.fetchPerSymbolRows(exchange, symbolFilter);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to fetch funding data: ${msg}`);
      this.emit(scanId, {
        type: 'error',
        processed: 0,
        total: 0,
        matches: 0,
        filtered: 0,
        rate: 0,
        elapsed: 0,
        eta: 0,
        message: `Failed to fetch funding data: ${msg}`,
      });
      return {
        timestamp: new Date().toISOString(),
        exchange,
        minAbsPct,
        side,
        totalScanned: 0,
        matches: [],
        cancelled: false,
      };
    }

    // Apply the scan to every active USDT symbol stored in the database.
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
    const matches: FundingExtremeSignal[] = [];
    let processed = 0;
    let filtered = 0;
    let cancelled = false;

    for (const row of rows) {
      if (this.cancelledScans.has(scanId)) {
        cancelled = true;
        this.logger.log(`Funding extreme scan ${scanId} cancelled`);
        break;
      }

      const fundingRatePct = row.fundingRate * 100;
      const direction: 'HIGH' | 'LOW' = fundingRatePct >= 0 ? 'HIGH' : 'LOW';
      const sideOk =
        side === 'ALL' ||
        (side === 'HIGH' && direction === 'HIGH') ||
        (side === 'LOW' && direction === 'LOW');
      const isMatch = sideOk && Math.abs(fundingRatePct) >= minAbsPct;

      processed++;
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = processed / (elapsed || 1);
      const eta = rate > 0 ? (total - processed) / rate : 0;

      if (isMatch) {
        const signal: FundingExtremeSignal = {
          symbol: row.symbol,
          price: row.price,
          fundingRate: row.fundingRate,
          fundingRatePct,
          direction,
          nextFundingTime: row.nextFundingTime,
          score: Math.abs(fundingRatePct),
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
          message: `[${exchange}] [${row.symbol}] ✅ funding ${fundingRatePct >= 0 ? '+' : ''}${fundingRatePct.toFixed(4)}% (${direction})`,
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
          message: `[${exchange}] [${row.symbol}] ✗ funding ${fundingRatePct >= 0 ? '+' : ''}${fundingRatePct.toFixed(4)}% filtered`,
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

    matches.sort((a, b) => Math.abs(b.fundingRatePct) - Math.abs(a.fundingRatePct));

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
      minAbsPct,
      side,
      totalScanned: total,
      matches,
      cancelled,
    };
  }
}
