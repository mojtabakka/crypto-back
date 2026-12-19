import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { RedisService } from '../redis/redis.service';
import { ExchangeService } from 'src/exchange/exchange.service';
import type { ExchangeName } from 'src/exchange/exchange.service';
import type {
  VolumeMarketCapMatch,
  VolumeMarketCapScanResult,
  LongSqueezeAssessment,
} from './types/volume-marketcap.types';

const BINANCE_FAPI = 'https://fapi.binance.com';
const BINANCE_SPOT = 'https://api.binance.com';
const BINANCE_PRODUCTS =
  'https://www.binance.com/bapi/asset/v2/public/asset-service/product/get-products?includeEtf=true';

interface BinancePremiumIndex {
  symbol: string;
  markPrice: string;
  lastFundingRate: string;
}

interface BinanceOpenInterest {
  symbol: string;
  openInterest: string;
}

interface BinanceMiniTicker {
  symbol: string;
  openPrice: string;
  lastPrice: string;
  quoteVolume: string;
  priceChangePercent?: string;
}

interface BinanceProduct {
  s: string;
  st: string;
  b: string;
  q: string;
  an: string;
  c: string;
  qv: string;
  cs: number | null;
}

interface ExchangeCoin {
  symbol: string;
  name: string;
  price: number;
  volume24h: number;
  priceChange24h: number | null;
  circulatingSupply: number | null;
}

export type SupportedExchange =
  | 'binance'
  | 'bybit'
  | 'mexc'
  | 'toobit'
  | 'ourbit'
  | 'lbank'
  | 'okx'
  | 'hyperliquid'
  | 'coinbase';

@Injectable()
export class VolumeMarketCapService {
  private readonly logger = new Logger(VolumeMarketCapService.name);

  private readonly COIN_MARKET_CACHE_KEY = 'vmc:coin-market-map';
  private readonly COIN_MARKET_CACHE_TTL = 60 * 60; // 1 hour
  private readonly EXCHANGE_CACHE_TTL = 300; // 5 minutes

  constructor(
    private readonly httpService: HttpService,
    private readonly redisService: RedisService,
    private readonly exchangeService: ExchangeService,
  ) {}

  private async resolveBinanceSymbol(symbol: string): Promise<string | null> {
    const usdtSymbol = `${symbol.toUpperCase()}USDT`;
    try {
      const response = await firstValueFrom(
        this.httpService.get<BinancePremiumIndex>(
          `${BINANCE_FAPI}/fapi/v1/premiumIndex`,
          { params: { symbol: usdtSymbol }, timeout: 5000 },
        ),
      );
      if (response.data?.symbol) return usdtSymbol;
    } catch {
      // symbol may not exist on Binance futures
    }
    return null;
  }

  private async fetchBinanceProducts(
    forceRefresh: boolean,
  ): Promise<BinanceProduct[]> {
    const cacheKey = 'vmc:binance:products';
    if (!forceRefresh) {
      const cached =
        await this.redisService.getJson<BinanceProduct[]>(cacheKey);
      if (cached && Array.isArray(cached) && cached.length > 0) return cached;
    }

    try {
      const response = await firstValueFrom(
        this.httpService.get<{ data?: BinanceProduct[] }>(BINANCE_PRODUCTS, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          timeout: 15000,
        }),
      );
      const list = Array.isArray(response.data?.data) ? response.data.data : [];
      if (list.length > 0) {
        try {
          await this.redisService.setJson(
            cacheKey,
            list,
            this.EXCHANGE_CACHE_TTL,
          );
        } catch {
          // ignore cache write errors
        }
        return list;
      }
    } catch (err) {
      this.logger.warn(
        `Binance products failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const stale = await this.redisService.getJson<BinanceProduct[]>(cacheKey);
    return stale && Array.isArray(stale) ? stale : [];
  }

  private async fetchBinanceSpotTickers(
    forceRefresh: boolean,
  ): Promise<BinanceMiniTicker[]> {
    const cacheKey = 'vmc:binance:spot24hr';
    if (!forceRefresh) {
      const cached =
        await this.redisService.getJson<BinanceMiniTicker[]>(cacheKey);
      if (cached && Array.isArray(cached) && cached.length > 0) return cached;
    }

    try {
      const response = await firstValueFrom(
        this.httpService.get<BinanceMiniTicker[]>(
          `${BINANCE_SPOT}/api/v3/ticker/24hr`,
          { params: { type: 'MINI' }, timeout: 15000 },
        ),
      );
      const list = Array.isArray(response.data) ? response.data : [];
      if (list.length > 0) {
        try {
          await this.redisService.setJson(
            cacheKey,
            list,
            this.EXCHANGE_CACHE_TTL,
          );
        } catch {
          // ignore cache write errors
        }
        return list;
      }
    } catch (err) {
      this.logger.warn(
        `Binance spot tickers failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const stale = await this.redisService.getJson<BinanceMiniTicker[]>(cacheKey);
    return stale && Array.isArray(stale) ? stale : [];
  }

  private tickerChangePct(t: BinanceMiniTicker): number {
    if (t.priceChangePercent !== undefined) {
      return Number(t.priceChangePercent) || 0;
    }
    const open = Number(t.openPrice) || 0;
    const last = Number(t.lastPrice) || 0;
    return open > 0 ? ((last - open) / open) * 100 : 0;
  }

  private async fetchExchangeCoins(
    exchange: ExchangeName,
    forceRefresh: boolean,
  ): Promise<ExchangeCoin[]> {
    const products = await this.fetchBinanceProducts(forceRefresh);
    const supplyMap = new Map<string, number>();
    const nameMap = new Map<string, string>();
    for (const p of products) {
      if (p.q !== 'USDT') continue;
      if (p.cs && Number(p.cs) > 0) supplyMap.set(p.b.toUpperCase(), Number(p.cs));
      if (p.an) nameMap.set(p.b.toUpperCase(), p.an);
    }

    if (exchange === 'binance') {
      const tickers = await this.fetchBinanceSpotTickers(forceRefresh);
      const coins: ExchangeCoin[] = [];
      for (const t of tickers) {
        if (!t.symbol.endsWith('USDT')) continue;
        const base = t.symbol.slice(0, -4).toUpperCase();
        const price = Number(t.lastPrice) || 0;
        const volume24h = Number(t.quoteVolume) || 0;
        if (price <= 0 || volume24h <= 0) continue;
        coins.push({
          symbol: base,
          name: nameMap.get(base) ?? base,
          price,
          volume24h,
          priceChange24h: this.tickerChangePct(t),
          circulatingSupply: supplyMap.get(base) ?? null,
        });
      }
      return coins;
    }

    // Other exchanges: volume/price from the selected exchange, supply from exchange product list.
    const tickers = await this.exchangeService.getTickers(exchange);
    const spotChange = new Map<string, number>();
    try {
      const binanceTickers = await this.fetchBinanceSpotTickers(forceRefresh);
      for (const t of binanceTickers) {
        if (t.symbol.endsWith('USDT')) {
          spotChange.set(
            t.symbol.slice(0, -4).toUpperCase(),
            this.tickerChangePct(t),
          );
        }
      }
    } catch {
      // change is optional
    }

    const seen = new Set<string>();
    const coins: ExchangeCoin[] = [];
    for (const t of tickers) {
      const symbol = t.symbol.toUpperCase();
      if (!symbol.endsWith('USDT')) continue;
      const base = symbol.slice(0, -4);
      if (seen.has(base)) continue;
      const price = Number(t.lastPrice) || 0;
      let volume24h = Number(t.volume24h) || 0;
      if (price <= 0 || volume24h <= 0) continue;
      // Many exchange tickers report base-asset volume; convert to USDT if it looks small.
      if (volume24h < 1_000_000 && price > 0) volume24h = volume24h * price;
      seen.add(base);
      coins.push({
        symbol: base,
        name: nameMap.get(base) ?? base,
        price,
        volume24h,
        priceChange24h: spotChange.has(base) ? spotChange.get(base)! : null,
        circulatingSupply: supplyMap.get(base) ?? null,
      });
    }
    return coins;
  }

  private async assessLongSqueeze(
    symbol: string,
    marketCap: number,
    volume24h: number,
    circulatingSupply: number | null,
    binanceSymbol?: string,
  ): Promise<LongSqueezeAssessment> {
    const cacheKey = `vmc:squeeze:${symbol.toUpperCase()}`;
    const cached = await this.redisService.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as LongSqueezeAssessment;
      } catch {
        // ignore parse errors, refetch
      }
    }

    const resolved = binanceSymbol ?? (await this.resolveBinanceSymbol(symbol));
    if (!resolved) {
      const result: LongSqueezeAssessment = {
        level: 'UNKNOWN',
        score: 0,
        reason: 'No Binance futures data',
      };
      await this.redisService.set(cacheKey, JSON.stringify(result), 300);
      return result;
    }

    let fundingRate = 0;
    let openInterest = 0;

    try {
      const premium = await firstValueFrom(
        this.httpService.get<BinancePremiumIndex>(
          `${BINANCE_FAPI}/fapi/v1/premiumIndex`,
          { params: { symbol: resolved }, timeout: 5000 },
        ),
      );
      fundingRate = parseFloat(premium.data.lastFundingRate) || 0;
    } catch {
      fundingRate = 0;
    }

    try {
      const oi = await firstValueFrom(
        this.httpService.get<BinanceOpenInterest>(
          `${BINANCE_FAPI}/fapi/v1/openInterest`,
          { params: { symbol: resolved }, timeout: 5000 },
        ),
      );
      openInterest = parseFloat(oi.data.openInterest) || 0;
    } catch {
      openInterest = 0;
    }

    const oiToSupply =
      circulatingSupply && circulatingSupply > 0
        ? openInterest / circulatingSupply
        : 0;
    const volToMcap = marketCap > 0 ? volume24h / marketCap : 0;
    const fundingPct = fundingRate * 100;

    let level: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN' = 'UNKNOWN';
    let score = 0;
    const reasons: string[] = [];

    if (fundingPct > 0.01) {
      score += 30;
      reasons.push(`Funding ${fundingPct.toFixed(3)}% (bullish)`);
    } else if (fundingPct < -0.01) {
      score -= 20;
      reasons.push(`Funding ${fundingPct.toFixed(3)}% (bearish)`);
    }

    if (oiToSupply > 0.05) {
      score += 25;
      reasons.push(`OI/Supply ${(oiToSupply * 100).toFixed(1)}%`);
    } else if (oiToSupply > 0.02) {
      score += 10;
      reasons.push(`OI/Supply ${(oiToSupply * 100).toFixed(1)}%`);
    }

    if (volToMcap > 1) {
      score += 25;
      reasons.push(`Vol/MCap ${volToMcap.toFixed(2)}x`);
    } else if (volToMcap > 0.5) {
      score += 10;
      reasons.push(`Vol/MCap ${volToMcap.toFixed(2)}x`);
    }

    if (score >= 50) level = 'HIGH';
    else if (score >= 25) level = 'MEDIUM';
    else if (score >= 0) level = 'LOW';

    const result: LongSqueezeAssessment = {
      level,
      score,
      reason: reasons.length ? reasons.join(', ') : 'Neutral conditions',
    };

    await this.redisService.set(cacheKey, JSON.stringify(result), 300);
    return result;
  }

  async scan(
    minRatio: number,
    minMarketCap: number,
    limit: number,
    pages: number,
    forceRefresh: boolean,
    includeSqueeze: boolean,
    exchange: ExchangeName = 'binance',
  ): Promise<VolumeMarketCapScanResult> {
    void pages;
    const safeLimit = Math.min(Math.max(limit || 25, 1), 200);

    const coins = await this.fetchExchangeCoins(exchange, forceRefresh);
    const totalScanned = coins.length;

    const candidates = coins
      .map((coin) => {
        const marketCap = (coin.circulatingSupply ?? 0) * coin.price;
        return {
          coin,
          marketCap,
          volume24h: coin.volume24h,
          ratio: marketCap > 0 ? coin.volume24h / marketCap : 0,
        };
      })
      .filter(({ coin, marketCap, ratio }) => {
        if (marketCap <= 0 || coin.volume24h <= 0) return false;
        if (marketCap < minMarketCap) return false;
        return ratio >= minRatio;
      })
      .sort((a, b) => b.ratio - a.ratio)
      .slice(0, safeLimit);

    const matches: VolumeMarketCapMatch[] = await Promise.all(
      candidates.map(async ({ coin, marketCap, volume24h, ratio }) => {
        const match: VolumeMarketCapMatch = {
          id: coin.symbol,
          symbol: coin.symbol,
          name: coin.name,
          image: `https://bin.bnbstatic.com/static/assets/logos/${coin.symbol}.png`,
          price: coin.price || null,
          marketCap,
          volume24h,
          ratio,
          marketCapRank: null,
          priceChange24h: coin.priceChange24h,
          circulatingSupply: coin.circulatingSupply,
        };
        if (includeSqueeze) {
          match.longSqueeze = await this.assessLongSqueeze(
            coin.symbol,
            marketCap,
            volume24h,
            coin.circulatingSupply,
          );
        }
        return match;
      }),
    );

    return {
      timestamp: new Date().toISOString(),
      totalScanned,
      pagesFetched: 1,
      criteria: { minRatio, minMarketCap },
      matches,
    };
  }

  async getCoinMarketMap(
    exchange: SupportedExchange = 'binance',
  ): Promise<Map<string, { marketCap: number; volume24h: number }>> {
    const cacheKey = `${this.COIN_MARKET_CACHE_KEY}:${exchange}`;

    const cached =
      await this.redisService.getJson<
        Record<string, { marketCap: number; volume24h: number }>
      >(cacheKey);
    if (cached) {
      return new Map(Object.entries(cached));
    }

    const map = new Map<string, { marketCap: number; volume24h: number }>();
    try {
      const coins = await this.fetchExchangeCoins(
        exchange as ExchangeName,
        false,
      );
      for (const coin of coins) {
        map.set(coin.symbol, {
          marketCap: (coin.circulatingSupply ?? 0) * coin.price,
          volume24h: coin.volume24h,
        });
      }
    } catch {
      // ignore errors, return empty map
    }

    try {
      await this.redisService.setJson(
        cacheKey,
        Object.fromEntries(map),
        this.COIN_MARKET_CACHE_TTL,
      );
    } catch {
      // ignore cache write errors
    }

    return map;
  }
}
