import { Injectable, Logger } from '@nestjs/common';
import { MultiExchangeKlineService } from 'src/exchange/multi-exchange-kline.service';
import { FuturesSymbolsService } from 'src/futures-symbols/futures-symbols.service';
import { VolumeMarketCapService } from 'src/volume-marketcap/volume-marketcap.service';
import type { SupportedExchange } from 'src/exchange/multi-exchange-kline.service';

export interface IchimokuBullishBreakoutSignal {
  symbol: string;
  price: number;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
  futureCloudTop: number;
  futureCloudBottom: number;
  chikouValue: number;
  tkCrossBarsAgo: number;
  chikouBarsAgo: number;
  signal: 'BUY';
  strength: 'STRONG' | 'NORMAL';
  marketCap: number;
  volume24h: number;
}

export interface IchimokuBullishBreakoutScanParams {
  symbols?: string;
  limit?: number;
  interval?: string;
  exchange?: string;
  minVolumeRatio?: number;
}

export interface IchimokuBullishBreakoutScanResult {
  timestamp: string;
  interval: string;
  exchange: string;
  totalScanned: number;
  matches: IchimokuBullishBreakoutSignal[];
}

const LOOKBACK_DAYS = 200;
const MIN_CANDLES = 100;
const TENKAN_PERIOD = 9;
const KIJUN_PERIOD = 26;
const SPAN_B_PERIOD = 52;

const INTERVAL_LOOKBACK_DAYS: Record<string, number> = {
  '1m': 3,
  '3m': 5,
  '5m': 10,
  '15m': 20,
  '30m': 30,
  '1h': 60,
  '2h': 80,
  '4h': 100,
  '6h': 120,
  '8h': 140,
  '12h': 160,
  '1d': 200,
  '3d': 250,
  '1w': 300,
};

interface FuturesSymbol {
  symbol: string;
  quoteAsset: string;
  status: string;
  contractType: string;
}

interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

@Injectable()
export class IchimokuBullishBreakoutService {
  private readonly logger = new Logger(IchimokuBullishBreakoutService.name);

  constructor(
    private readonly klineService: MultiExchangeKlineService,
    private readonly futuresSymbolsService: FuturesSymbolsService,
    private readonly volumeMarketCapService: VolumeMarketCapService,
  ) {}

  async scan(
    params: IchimokuBullishBreakoutScanParams = {},
  ): Promise<IchimokuBullishBreakoutScanResult> {
    let symbols: string[];

    if (params.symbols) {
      symbols = params.symbols
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
    } else {
      symbols = await this.getStoredUsdtSymbols(params.exchange);
    }

    const limit = params.limit ? Number(params.limit) : 0;
    const targetSymbols = limit > 0 ? symbols.slice(0, limit) : symbols;

    const interval = params.interval ?? '1d';
    const exchange = ((params.exchange as string)?.toLowerCase() ??
      'binance') as SupportedExchange;

    this.logger.log(
      `Ichimoku Bullish Breakout scan started for ${targetSymbols.length} symbols (${interval}, exchange=${exchange})`,
    );

    const marketData =
      await this.volumeMarketCapService.getCoinMarketMap(exchange);

    const concurrency = 5;
    const matches: IchimokuBullishBreakoutSignal[] = [];

    for (let i = 0; i < targetSymbols.length; i += concurrency) {
      const batch = targetSymbols.slice(i, i + concurrency);
      const results = await Promise.all(
        batch.map((sym) =>
          this.evaluateSymbol(sym, interval, exchange, marketData),
        ),
      );
      for (const signal of results) {
        if (signal) matches.push(signal);
      }
    }

    matches.sort((a, b) => {
      if (a.strength !== b.strength) {
        return a.strength === 'STRONG' ? -1 : 1;
      }
      return a.tkCrossBarsAgo - b.tkCrossBarsAgo;
    });

    return {
      timestamp: new Date().toISOString(),
      interval,
      exchange,
      totalScanned: targetSymbols.length,
      matches,
    };
  }

  async evaluateSymbol(
    symbol: string,
    interval: string,
    exchange: SupportedExchange,
    marketData: Map<string, { marketCap: number; volume24h: number }>,
  ): Promise<IchimokuBullishBreakoutSignal | null> {
    try {
      const now = Date.now();
      const lookbackDays = INTERVAL_LOOKBACK_DAYS[interval] ?? LOOKBACK_DAYS;
      const startTime = now - lookbackDays * 24 * 60 * 60 * 1000;

      const klines = await this.fetchFuturesKlines(
        symbol,
        interval,
        startTime,
        now,
        1000,
        exchange,
      );

      if (!klines || klines.length < MIN_CANDLES) {
        return null;
      }

      const candles = klines.map((k) => ({
        openTime: k[0],
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
      }));

      return this.computeBullishBreakout(symbol, candles, marketData);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Ichimoku bullish breakout evaluation failed for ${symbol} on ${exchange}`,
        msg,
      );
      return null;
    }
  }

  private async fetchFuturesKlines(
    symbol: string,
    interval: string,
    startTime: number,
    endTime: number,
    limit: number,
    exchange: SupportedExchange,
  ) {
    return this.klineService.getFuturesKlines(
      symbol,
      interval,
      startTime,
      endTime,
      limit,
      exchange,
    );
  }

  private computeBullishBreakout(
    symbol: string,
    candles: Candle[],
    marketData: Map<string, { marketCap: number; volume24h: number }>,
  ): IchimokuBullishBreakoutSignal | null {
    const n = candles.length;
    if (n < MIN_CANDLES) return null;

    const closes = candles.map((c) => c.close);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);

    const last = n - 1;

    // ============ Ichimoku Components ============
    const tenkanSeries = this.computeTenkanKijun(highs, lows, TENKAN_PERIOD);
    const kijunSeries = this.computeTenkanKijun(highs, lows, KIJUN_PERIOD);

    const tenkan = tenkanSeries[last];
    const kijun = kijunSeries[last];
    if (isNaN(tenkan) || isNaN(kijun)) return null;

    // Cloud at current candle (plotted 26 periods ago)
    const cloudIndex = last - KIJUN_PERIOD;
    if (cloudIndex < KIJUN_PERIOD - 1) return null;

    const spanA = (tenkanSeries[cloudIndex] + kijunSeries[cloudIndex]) / 2;
    const spanBStart = cloudIndex - (SPAN_B_PERIOD - 1);
    if (spanBStart < 0) return null;

    const spanB =
      (this.highest(highs, spanBStart, cloudIndex) +
        this.lowest(lows, spanBStart, cloudIndex)) /
      2;

    const price = closes[last];
    const cloudTop = Math.max(spanA, spanB);
    const cloudBottom = Math.min(spanA, spanB);

    // ============ Condition 1: Price above cloud ============
    if (price <= cloudTop) return null;

    // ============ Condition 2: Chikou span above price 26 periods ago ============
    const lastChikouPos = n - 27;
    if (lastChikouPos < 0) return null;

    const currentChikouValue = closes[last];
    const currentPriceHigh = highs[lastChikouPos];
    if (currentChikouValue <= currentPriceHigh) return null;

    // Find most recent Chikou bullish cross
    let chikouBarsAgo = 0;
    for (let j = 1; j <= lastChikouPos; j++) {
      const aboveNow = closes[j + 26] > highs[j];
      const aboveBefore = closes[j + 25] > highs[j - 1];
      if (aboveNow && !aboveBefore) {
        chikouBarsAgo = lastChikouPos - j;
        break;
      }
    }

    // ============ Condition 3: Tenkan crossed above Kijun (TK Cross bullish) ============
    let tkCrossBarsAgo = -1;
    for (let i = last; i >= TENKAN_PERIOD; i--) {
      const tenkanNow = tenkanSeries[i];
      const kijunNow = kijunSeries[i];
      const tenkanPrev = tenkanSeries[i - 1];
      const kijunPrev = kijunSeries[i - 1];

      if (
        !isNaN(tenkanNow) &&
        !isNaN(kijunNow) &&
        !isNaN(tenkanPrev) &&
        !isNaN(kijunPrev)
      ) {
        const crossUp = tenkanPrev <= kijunPrev && tenkanNow > kijunNow;
        if (crossUp) {
          tkCrossBarsAgo = last - i;
          break;
        }
      }
    }

    if (tkCrossBarsAgo < 0) return null; // No bullish TK cross found

    // ============ Condition 4: No resistance ahead (future cloud is green) ============
    // Future cloud is 26 periods ahead of current price
    const futureCloudIndex = last;
    if (futureCloudIndex < KIJUN_PERIOD - 1) return null;

    const futureSpanA =
      (tenkanSeries[futureCloudIndex] + kijunSeries[futureCloudIndex]) / 2;
    const futureSpanBStart = futureCloudIndex - (SPAN_B_PERIOD - 1);
    if (futureSpanBStart < 0) return null;

    const futureSpanB =
      (this.highest(highs, futureSpanBStart, futureCloudIndex) +
        this.lowest(lows, futureSpanBStart, futureCloudIndex)) /
      2;

    const futureCloudTop = Math.max(futureSpanA, futureSpanB);
    const futureCloudBottom = Math.min(futureSpanA, futureSpanB);

    // Future cloud must be green (spanA > spanB) = bullish
    const futureCloudGreen = futureSpanA > futureSpanB;
    if (!futureCloudGreen) return null;

    // Also check: price should be above future cloud bottom (no resistance)
    // Or at least not deep into future cloud
    if (price < futureCloudBottom) return null;

    // ============ Strength assessment ============
    // STRONG: TK cross recent (< 5 bars), Chikou cross recent (< 10 bars), price well above cloud
    const priceAboveCloudPct = ((price - cloudTop) / cloudTop) * 100;
    const isStrong =
      tkCrossBarsAgo <= 5 && chikouBarsAgo <= 10 && priceAboveCloudPct > 2;

    const marketInfo = marketData.get(symbol) ?? { marketCap: 0, volume24h: 0 };

    return {
      symbol,
      price,
      tenkan,
      kijun,
      spanA,
      spanB,
      cloudTop,
      cloudBottom,
      futureCloudTop,
      futureCloudBottom,
      chikouValue: currentChikouValue,
      tkCrossBarsAgo,
      chikouBarsAgo,
      signal: 'BUY',
      strength: isStrong ? 'STRONG' : 'NORMAL',
      marketCap: marketInfo.marketCap,
      volume24h: marketInfo.volume24h,
    };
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

  async getStoredUsdtSymbols(exchange?: string): Promise<string[]> {
    return this.klineService.getUsdtSymbols(exchange);
  }
}
