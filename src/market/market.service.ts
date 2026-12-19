import { Injectable } from '@nestjs/common';

import {
  ExchangeService,
  type ExchangeName,
} from 'src/exchange/exchange.service';

import { LiquidationService } from 'src/liquidation/liquidation.service';

// ==========================================
// Mappers
// ==========================================

import { mapBinanceKlineToCandle } from './mappers/market-candle.mapper';
import { mapOpenInterest } from './mappers/open-interest.mapper';
import { mapFundingRate } from './mappers/funding-rate.mapper';

// ==========================================
// DTOs
// ==========================================

import { MarketCandleDto } from './dto/market-candle.dto';
import { OpenInterestDto } from './dto/open-interest.dto';
import { FundingRateDto } from './dto/funding-rate.dto';
import { MarketRange } from './dto/market-range.dto';
import { MarketChartData } from './dto/market-chart.dto';
import type { MarketResponseDto } from './dto/market-response.dto';

// ==========================================
// Utils
// ==========================================

import { getRangeMilliseconds } from './utils/range.util';

// ==========================================
// Signals
// ==========================================

import { buildMarketSnapshots } from './signals/build-market-snapshots';

import type { BinanceLiquidationOrder } from './types/binance-liquidation.type';

import { buildMarketWindows } from './signals/build-market-windows';

import { analyzeMarketWindow } from './signals/analyze-market-window';

import { SignalDetector } from './signals/signal-detector';

import { buildMarketStates } from './signals/build-market-states';

import type { SignalResult } from './signals/signal-result';

// ==========================================
// Market Candle
// ==========================================

export interface MarketCandle {
  time: number;

  open: number;
  high: number;
  low: number;
  close: number;

  volume: number;
  quoteVolume: number;

  trades: number;
}

// ==========================================
// Liquidation Heatmap
// ==========================================

export interface LiquidationHeatmapBucket {
  price: number;
  priceLow: number;
  priceHigh: number;
  heat: number;
  volume: number;
  longLiquidation: number;
  shortLiquidation: number;
  totalLiquidation: number;
  intensity: 'LOW' | 'MEDIUM' | 'HIGH' | 'EXTREME';
}

export interface LiquidationHeatmapZone {
  priceLow: number;
  priceHigh: number;
  price: number;
  heat: number;
  side: 'LONG' | 'SHORT' | 'MIXED';
  totalLiquidation: number;
  intensity: 'LOW' | 'MEDIUM' | 'HIGH' | 'EXTREME';
}

export interface LiquidationHeatmapResponse {
  symbol: string;
  exchange: string;
  range: string;
  interval: string;
  currentPrice: number;
  low: number;
  high: number;
  buckets: LiquidationHeatmapBucket[];
  topZones: LiquidationHeatmapZone[];
  totalVolume: number;
  totalLiquidation: number;
  actualLiquidationOrders: number;
  source: 'estimated' | 'combined';
}

// ==========================================
// Market Service
// ==========================================

@Injectable()
export class MarketService {
  private readonly signalDetector = new SignalDetector();

  constructor(
    private readonly exchangeService: ExchangeService,
    private readonly liquidationService: LiquidationService,
  ) {}

  // =====================================================
  // Get Market Candles
  // =====================================================

  async getMarketData(
    symbol: string,
    interval: string,
    range: string,
    exchange?: string,
    startTimeOverride?: number,
    endTimeOverride?: number,
  ): Promise<MarketCandleDto[]> {
    let startTime: number;
    let endTime: number;

    if (
      startTimeOverride != null &&
      endTimeOverride != null &&
      Number.isFinite(startTimeOverride) &&
      Number.isFinite(endTimeOverride)
    ) {
      startTime = startTimeOverride;
      endTime = endTimeOverride;
    } else {
      const rangeTimes = getTimeRange(range);
      startTime = rangeTimes.startTime;
      endTime = rangeTimes.endTime;
    }

    const klines = await this.exchangeService.getKlines(
      symbol,
      interval,
      startTime,
      endTime,
      1000,
      (exchange?.toLowerCase() as ExchangeName) || 'binance',
    );

    return klines.map(mapBinanceKlineToCandle);
  }

  /**
   * Backfills the full candle history (from the symbol's listing date) into the
   * DB for a given interval. getKlinesWithCache fetches from Binance in pages,
   * stores them, and returns what it has; on repeat runs it is served from DB.
   */
  async backfillHistory(symbol: string, interval: string, exchange?: string): Promise<{ stored: number; oldest: number | null; newest: number | null }> {
    const klines = await this.exchangeService.getKlines(
      symbol,
      interval,
      0,
      Date.now(),
      1000,
      (exchange?.toLowerCase() as ExchangeName) || 'binance',
    );

    const times = klines.map((k) => Number(k[0]));
    return {
      stored: klines.length,
      oldest: times.length ? Math.min(...times) : null,
      newest: times.length ? Math.max(...times) : null,
    };
  }

  // =====================================================
  // Get Open Interest
  // =====================================================

  async getOpenInterest(
    symbol: string,
    range: string,
  ): Promise<OpenInterestDto[]> {
    const { startTime, endTime } = getTimeRange(range);

    const data = await this.exchangeService.getOpenInterest(
      symbol,
      startTime,
      endTime,
    );

    return data.map(mapOpenInterest);
  }

  // =====================================================
  // Get Funding Rate
  // =====================================================

  async getFundingRate(
    symbol: string,
    range: string,
  ): Promise<FundingRateDto[]> {
    const { startTime, endTime } = getTimeRange(range);

    const data = await this.exchangeService.getFundingRate(
      symbol,
      startTime,
      endTime,
    );

    return data.map(mapFundingRate);
  }

  // =====================================================
  // Liquidation Heatmap
  // =====================================================

  async getLiquidationHeatmap(
    symbol: string,
    exchange: ExchangeName = 'binance',
    range: MarketRange = '24h',
    interval = '1h',
  ): Promise<LiquidationHeatmapResponse> {
    const endTime = Date.now();
    const startTime = endTime - getRangeMilliseconds(range);

    const withTimeout = async <T>(promise: Promise<T>, fallback: T): Promise<T> => {
      let timer: NodeJS.Timeout | undefined;
      try {
        return await Promise.race([
          promise.catch(() => fallback),
          new Promise<T>((resolve) => {
            timer = setTimeout(() => resolve(fallback), 12000);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    let klines = await withTimeout(
      this.exchangeService.getFuturesKlines(
        symbol,
        interval,
        startTime,
        endTime,
        1000,
        exchange,
      ),
      [],
    );
    if (!klines.length) {
      klines = await withTimeout(
        this.exchangeService.getKlines(
          symbol,
          interval,
          startTime,
          endTime,
          1000,
          exchange,
        ),
        [],
      );
    }

    const candles = klines
      .map((k) => ({
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
        quoteVolume: Number(k[7]),
      }))
      .filter(
        (c) =>
          Number.isFinite(c.high) &&
          Number.isFinite(c.low) &&
          Number.isFinite(c.close) &&
          c.high > 0 &&
          c.low > 0 &&
          c.close > 0,
      );

    if (candles.length === 0) {
      return {
        symbol,
        exchange,
        range,
        interval,
        currentPrice: 0,
        low: 0,
        high: 0,
        buckets: [],
        topZones: [],
        totalVolume: 0,
        totalLiquidation: 0,
        actualLiquidationOrders: 0,
        source: 'estimated',
      };
    }

    const currentPrice = candles[candles.length - 1].close;
    const minLow = Math.min(...candles.map((c) => c.low));
    const maxHigh = Math.max(...candles.map((c) => c.high));
    const low = Math.max(
      Math.min(minLow * 0.95, currentPrice * 0.88),
      currentPrice * 0.01,
    );
    const high = Math.max(maxHigh * 1.05, currentPrice * 1.12, low * 1.01);

    const bucketCount = 40;
    const width = (high - low) / bucketCount;
    const priceLow: number[] = [];
    const priceHigh: number[] = [];
    const prices: number[] = [];
    const volumes = new Array<number>(bucketCount).fill(0);
    const longLiq = new Array<number>(bucketCount).fill(0);
    const shortLiq = new Array<number>(bucketCount).fill(0);

    for (let i = 0; i < bucketCount; i++) {
      priceLow.push(low + i * width);
      priceHigh.push(low + (i + 1) * width);
      prices.push(low + (i + 0.5) * width);
    }

    const bucketIndex = (price: number): number => {
      if (price < low || price > high) return -1;
      const idx = Math.floor((price - low) / width);
      return Math.min(Math.max(idx, 0), bucketCount - 1);
    };

    let totalVolume = 0;
    for (const candle of candles) {
      const quoteVolume =
        Number.isFinite(candle.quoteVolume) && candle.quoteVolume > 0
          ? candle.quoteVolume
          : candle.volume * candle.close;
      totalVolume += quoteVolume;

      const from = Math.max(candle.low, low);
      const to = Math.min(candle.high, high);
      if (to <= from) {
        const idx = bucketIndex(candle.close);
        if (idx >= 0) volumes[idx] += quoteVolume;
        continue;
      }
      const span = candle.high - candle.low || 1e-9;
      const firstIdx = Math.max(0, Math.floor((from - low) / width));
      const lastIdx = Math.min(
        bucketCount - 1,
        Math.floor((to - low) / width),
      );
      for (let i = firstIdx; i <= lastIdx; i++) {
        const overlap =
          Math.min(to, priceHigh[i]) - Math.max(from, priceLow[i]);
        if (overlap <= 0) continue;
        volumes[i] += quoteVolume * (overlap / span);
      }
    }

    // Actual recent liquidation orders when the exchange has a public feed.
    const actualOrders: Array<{
      price: number;
      value: number;
      side: 'LONG' | 'SHORT';
    }> = [];

    if (exchange === 'binance' || exchange === 'okx' || exchange === 'ourbit') {
      try {
        const orders = await withTimeout(
          this.exchangeService
            .getLiquidationOrders(symbol, startTime, endTime, exchange)
            .catch(() => []),
          [],
        );
        for (const order of orders) {
          const price = Number(order.averagePrice || order.price || 0);
          const qty = Number(order.executedQty || order.origQty || 0);
          const value = price * qty;
          if (!Number.isFinite(value) || value <= 0) continue;
          actualOrders.push({
            price,
            value,
            side: order.side === 'BUY' ? 'SHORT' : 'LONG',
          });
        }
      } catch {
        /* ignore */
      }
    }

    if (exchange === 'binance') {
      try {
        const live = await withTimeout(
          this.liquidationService.getLiquidations(symbol, range),
          [],
        );
        for (const item of live) {
          const price = Number(item.price);
          const value = Number(item.value);
          if (!Number.isFinite(value) || value <= 0) continue;
          actualOrders.push({
            price,
            value,
            side: item.side === 'LONG' ? 'LONG' : 'SHORT',
          });
        }
      } catch {
        /* ignore */
      }
    }

    for (const order of actualOrders) {
      const idx = bucketIndex(order.price);
      if (idx < 0) continue;
      if (order.side === 'LONG') longLiq[idx] += order.value;
      else shortLiq[idx] += order.value;
    }

    // Estimated leverage liquidation bands around the current price.
    const baseEstimate = Math.max(totalVolume * 0.002, 0);
    const tiers = [
      { leverage: 5, weight: 0.5 },
      { leverage: 10, weight: 0.9 },
      { leverage: 20, weight: 1.2 },
      { leverage: 25, weight: 1.1 },
      { leverage: 50, weight: 0.8 },
      { leverage: 100, weight: 0.5 },
    ];
    for (const tier of tiers) {
      const estValue = baseEstimate * tier.weight;
      const longPrice = currentPrice * (1 - 1 / tier.leverage);
      const shortPrice = currentPrice * (1 + 1 / tier.leverage);
      const longIdx = bucketIndex(longPrice);
      if (longIdx >= 0) longLiq[longIdx] += estValue;
      const shortIdx = bucketIndex(shortPrice);
      if (shortIdx >= 0) shortLiq[shortIdx] += estValue;
    }

    const totals = longLiq.map((v, i) => v + shortLiq[i]);
    const maxVolume = Math.max(...volumes, 1e-9);
    const maxLiquidation = Math.max(...totals, 1e-9);

    const intensityFor = (
      heat: number,
    ): LiquidationHeatmapBucket['intensity'] => {
      if (heat >= 75) return 'EXTREME';
      if (heat >= 50) return 'HIGH';
      if (heat >= 25) return 'MEDIUM';
      return 'LOW';
    };

    const buckets: LiquidationHeatmapBucket[] = [];
    for (let i = 0; i < bucketCount; i++) {
      const heat =
        Math.round(
          ((volumes[i] / maxVolume) * 35 +
            (totals[i] / maxLiquidation) * 65) *
            100,
        ) / 100;
      buckets.push({
        price: prices[i],
        priceLow: priceLow[i],
        priceHigh: priceHigh[i],
        heat,
        volume: volumes[i],
        longLiquidation: longLiq[i],
        shortLiquidation: shortLiq[i],
        totalLiquidation: totals[i],
        intensity: intensityFor(heat),
      });
    }

    const topZones: LiquidationHeatmapZone[] = [...buckets]
      .filter((b) => b.heat > 0)
      .sort((a, b) => b.heat - a.heat)
      .slice(0, 5)
      .map((b) => ({
        priceLow: b.priceLow,
        priceHigh: b.priceHigh,
        price: b.price,
        heat: b.heat,
        side:
          b.shortLiquidation > b.longLiquidation * 1.2
            ? 'SHORT'
            : b.longLiquidation > b.shortLiquidation * 1.2
              ? 'LONG'
              : 'MIXED',
        totalLiquidation: b.totalLiquidation,
        intensity: b.intensity,
      }));

    return {
      symbol,
      exchange,
      range,
      interval,
      currentPrice,
      low,
      high,
      buckets,
      topZones,
      totalVolume,
      totalLiquidation: totals.reduce((sum, v) => sum + v, 0),
      actualLiquidationOrders: actualOrders.length,
      source: actualOrders.length > 0 ? 'combined' : 'estimated',
    };
  }

  // =====================================================
  // Full Market Analysis
  // =====================================================

  async getSignals(
    symbol: string,
    range: MarketRange,
    exchange: ExchangeName = 'binance',
  ): Promise<MarketResponseDto> {
    // =================================================
    // 1. Time Range
    // =================================================

    const rangeMs = getRangeMilliseconds(range);

    const endTime = Date.now();

    const startTime = endTime - rangeMs;

    // =================================================
    // 2. Klines
    // =================================================

    const klines = await this.exchangeService.getKlines(
      symbol,
      '15m',
      startTime,
      endTime,
      1000,
      exchange,
    );

    // =================================================
    // 3. Open Interest
    // =================================================

    const openInterest = await this.exchangeService.getOpenInterest(
      symbol,
      startTime,
      endTime,
      exchange,
    );

    // =================================================
    // 4. Funding Rate
    // =================================================

    const funding = await this.exchangeService.getFundingRate(
      symbol,
      startTime,
      endTime,
      exchange,
    );

    // =================================================
    // 5. Liquidations
    // =================================================

    const liquidations = await this.exchangeService.getLiquidationOrders(
      symbol,
      startTime,
      endTime,
      exchange,
    );

    // اگر API لیکوئیداسیون ندارد، از WebSocket استفاده کن
    if (!liquidations.length) {
      const liveLiquidations = await this.liquidationService.getLiquidations(
        symbol,
        '24h',
      );

      const liveOrders: BinanceLiquidationOrder[] = liveLiquidations.map(
        (item) => ({
          symbol: item.symbol,
          side: item.side === 'LONG' ? 'SELL' : 'BUY',
          price: String(item.price),
          origQty: String(item.quantity),
          executedQty: String(item.quantity),
          averagePrice: String(item.price),
          status: 'FILLED',
          timeInForce: 'GTC',
          type: 'MARKET',
          clientOrderId: `ws-${item.time}`,
          lastUpdateTime: item.time,
        }),
      );

      liquidations.push(...liveOrders);
    }

    // =================================================
    // 6. Build Snapshots
    // =================================================

    const snapshots = buildMarketSnapshots(
      klines,
      openInterest,
      funding,
      liquidations,
    );

    // =================================================
    // 6. Build Windows
    // =================================================

    const windows = buildMarketWindows(snapshots, 4);

    // =================================================
    // 7. Analyze Windows
    // =================================================

    const analyses = windows.map(analyzeMarketWindow);

    // =================================================
    // 8. Detect Signals
    // =================================================

    const signals: SignalResult[] = [];

    for (const analysis of analyses) {
      const detectedSignals = this.signalDetector.analyze(analysis);

      signals.push(...detectedSignals);
    }

    // =================================================
    // 9. Build Market States
    // =================================================

    const states = buildMarketStates(analyses, signals);

    // =================================================
    // 10. Chart Data
    // =================================================

    const chart: MarketChartData = {
      price: snapshots.map((snapshot) => ({
        time: snapshot.time,

        value: snapshot.price,
      })),

      openInterest: snapshots.map((snapshot) => ({
        time: snapshot.time,

        value: snapshot.openInterest,
      })),

      volume: snapshots.map((snapshot) => ({
        time: snapshot.time,

        value: snapshot.volume,
      })),

      funding: snapshots.map((snapshot) => ({
        time: snapshot.time,

        value: snapshot.fundingRate,
      })),
    };

    // =================================================
    // 11. Latest Market Analysis
    // =================================================

    const latestAnalysis =
      analyses.length > 0 ? analyses[analyses.length - 1] : null;

    // =================================================
    // 12. Current Market Summary
    // =================================================

    const market = {
      score: latestAnalysis ? latestAnalysis.score.score : 0,

      bias: latestAnalysis ? latestAnalysis.bias.bias : 'NEUTRAL',
    };

    // =================================================
    // 13. Response
    // =================================================

    const response: MarketResponseDto = {
      symbol,

      range,

      startTime,

      endTime,

      // ---------------------------------------------
      // Chart
      // ---------------------------------------------

      chart,

      // ---------------------------------------------
      // Current Market Summary
      // ---------------------------------------------

      market,

      // ---------------------------------------------
      // Signals
      // ---------------------------------------------

      signals,

      // ---------------------------------------------
      // Historical Market States
      // ---------------------------------------------

      states,
    };

    return response;
  }
}

// =========================================================
// Time Range
// =========================================================

function getTimeRange(range: string) {
  const endTime = Date.now();

  if (range === 'all' || range === 'max') {
    return { startTime: 0, endTime };
  }

  const UNIT_MS: Record<string, number> = {
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
    M: 30 * 24 * 60 * 60 * 1000,
    y: 365 * 24 * 60 * 60 * 1000,
  };

  const match = /^(\d+)(h|d|w|M|y)$/.exec(range);
  if (match) {
    const amount = parseInt(match[1], 10);
    const unitMs = UNIT_MS[match[2]];
    if (unitMs) {
      return { startTime: endTime - amount * unitMs, endTime };
    }
  }

  throw new Error(`Unsupported range: ${range}`);
}
