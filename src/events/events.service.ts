import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { appConfig } from 'src/config/env';
import { RedisService } from 'src/redis/redis.service';

import {
  CryptoEvent,
  CryptoEventType,
  UpcomingEventsQuery,
  UpcomingEventsResult,
} from './events.types';

interface CoinMarketCalEvent {
  id: string;
  url?: string;
  title: string;
  description?: string | null;
  date?: string | null;
  dateEnd?: string | null;
  displayedDate?: string | null;
  coins?: Array<{ symbol?: string | null; name?: string | null }>;
  impact?: number | null;
}

interface BybitAnnouncement {
  title: string;
  description?: string;
  url?: string;
  dateTimestamp?: number;
  publishTime?: number;
}

interface OkxAnnouncement {
  title: string;
  url?: string;
  pTime?: string;
  businessPTime?: string;
}

interface BinanceArticle {
  id: number;
  code?: string;
  title: string;
  releaseDate?: number;
}

interface KucoinArticle {
  id: number;
  title: string;
  summary?: string;
  path?: string;
  first_publish_at?: number;
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const TYPE_KEYWORDS: Array<[CryptoEventType, string[]]> = [
  ['UNLOCK', ['unlock', 'token unlock', 'vesting', 'cliff']],
  ['DELISTING', ['delist', 'delisting', 'removal of', 'will remove']],
  ['AIRDROP', ['airdrop', 'snapshot for']],
  ['MAINNET', ['mainnet', 'main net']],
  ['UPGRADE', ['upgrade', 'hard fork', 'halving', 'migration', 'migrate']],
  [
    'LISTING',
    [
      'will list',
      'lists ',
      'listing',
      'gets listed',
      'to be listed',
      'new listing',
      'perpetual',
      'pre-market',
      'will add',
      'adds ',
    ],
  ],
];

/** Words that look like a ticker but are not. */
const NOT_SYMBOLS = new Set([
  'THE',
  'AND',
  'FOR',
  'WILL',
  'NEW',
  'NOW',
  'USDT',
  'USD',
  'USDС',
  'BTC',
  'ETH',
  'SPOT',
  'FUTURES',
  'PERPETUAL',
  'CONTRACT',
  'CONTRACTS',
  'TRADING',
  'LISTING',
  'LISTED',
  'ADD',
  'ADDS',
  'LAUNCH',
  'LAUNCHES',
  'MAINNET',
  'UPGRADE',
  'TOKEN',
  'CONVERT',
  'PRE',
  'MARKET',
  'EARN',
  'MARGIN',
  'LOAN',
  'VIP',
  'BUY',
  'CRYPTO',
  'AIRDROP',
  'UNLOCK',
  'DELIST',
  'OKX',
  'BYBIT',
  'BINANCE',
  'KUCOIN',
  'COINBASE',
]);

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  private readonly CACHE_TTL = 10 * 60;
  private readonly CACHE_KEY = 'events:upcoming';

  private readonly CMC_URL = 'https://api.coinmarketcal.com/v2/events';
  private readonly CMC_KEY = appConfig.news.coinMarketCalApiKey;

  constructor(private readonly redisService: RedisService) {}

  async getUpcoming(query: UpcomingEventsQuery = {}): Promise<UpcomingEventsResult> {
    const days = Math.min(Math.max(query.days ?? 30, 1), 90);
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 300);

    const cacheKey = `${this.CACHE_KEY}:${days}`;

    let cached = await this.redisService.getJson<CryptoEvent[]>(cacheKey);

    if (!cached || cached.length === 0) {
      cached = await this.collect(days);

      if (cached.length > 0) {
        await this.redisService.setJson(cacheKey, cached, this.CACHE_TTL);
      }
    }

    const now = Date.now();

    let events = cached.filter(
      (event) => (event.dateEnd ?? event.date) >= now - 24 * 60 * 60 * 1000,
    );

    if (query.type && query.type.toUpperCase() !== 'ALL') {
      const wanted = query.type.toUpperCase();

      events = events.filter((event) => event.type === wanted);
    }

    if (query.symbol) {
      const wanted = query.symbol.replace(/USDT$/i, '').toUpperCase();

      events = events.filter((event) => event.symbol === wanted);
    }

    // Events already running sort by their end date, so the next step comes first.
    const sortKey = (event: CryptoEvent) =>
      event.date >= now ? event.date : (event.dateEnd ?? event.date);

    events.sort((a, b) => sortKey(a) - sortKey(b));

    return {
      events: events.slice(0, limit),
      total: events.length,
      days,
      sources: this.sourceNames(cached),
      warnings: [],
    };
  }

  private sourceNames(events: CryptoEvent[]): string[] {
    return Array.from(new Set(events.map((event) => event.source)));
  }

  private async collect(days: number): Promise<CryptoEvent[]> {
    const results = await Promise.allSettled([
      this.fetchCoinMarketCal(days),
      this.fetchBybitListings(),
      this.fetchOkxListings(),
      this.fetchBinanceListings(),
      this.fetchKucoinListings(),
      this.fetchAirdropTracker(days),
    ]);

    const names = [
      'CoinMarketCal',
      'Bybit announcements',
      'OKX announcements',
      'Binance announcements',
      'KuCoin announcements',
      'AirdropTracker',
    ];

    const events: CryptoEvent[] = [];

    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        events.push(...result.value);
      } else {
        this.logger.warn(`${names[index]} failed: ${result.reason}`);
      }
    });

    // The same listing often shows up in the news and on the exchange page.
    const unique = new Map<string, CryptoEvent>();

    for (const event of events) {
      const key = `${event.symbol ?? ''}|${event.title.toLowerCase().slice(0, 60)}`;

      if (!unique.has(key)) {
        unique.set(key, event);
      }
    }

    return Array.from(unique.values());
  }

  private async fetchCoinMarketCal(days: number): Promise<CryptoEvent[]> {
    const start = new Date();
    const end = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

    const response = await axios.get<{ data?: CoinMarketCalEvent[] }>(
      this.CMC_URL,
      {
        params: {
          // The API accepts at most 100 events per call.
          limit: 100,
          dateRangeStart: this.toDateOnly(start),
          dateRangeEnd: this.toDateOnly(end),
        },
        headers: { 'x-api-key': this.CMC_KEY },
        timeout: 15000,
      },
    );

    return (response.data?.data ?? []).map((item) => {
      const symbol = item.coins?.[0]?.symbol
        ? item.coins[0].symbol.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
        : null;

      return {
        id: `cmc-${item.id}`,
        symbol,
        title: item.title,
        type: this.classify(`${item.title} ${item.description ?? ''}`),
        date: this.parseIso(item.date) ?? Date.now(),
        dateEnd: this.parseIso(item.dateEnd),
        source: 'CoinMarketCal',
        url: item.url ?? null,
        impact: item.impact ?? null,
        description: item.description ?? null,
      };
    });
  }

  private async fetchBybitListings(): Promise<CryptoEvent[]> {
    const response = await axios.get<{
      result?: { list?: BybitAnnouncement[] };
    }>('https://api.bybit.com/v5/announcements/index', {
      params: { locale: 'en-US', limit: 30, type: 'new_crypto' },
      headers: { 'User-Agent': UA },
      timeout: 15000,
    });

    return (response.data?.result?.list ?? []).map((item, index) => ({
      id: `bybit-${index}-${item.dateTimestamp ?? ''}`,
      symbol: this.extractSymbol(item.title),
      title: item.title,
      type: this.classify(item.title),
      date: item.dateTimestamp ?? item.publishTime ?? Date.now(),
      dateEnd: null,
      source: 'Bybit',
      url: item.url ?? null,
      impact: null,
      description: item.description || null,
    }));
  }

  private async fetchOkxListings(): Promise<CryptoEvent[]> {
    const response = await axios.get<{
      data?: Array<{ details?: OkxAnnouncement[] }>;
    }>('https://www.okx.com/api/v5/support/announcements', {
      params: { annType: 'announcements-new-listings', page: 1 },
      headers: { 'User-Agent': UA },
      timeout: 15000,
    });

    const details = (response.data?.data ?? []).flatMap(
      (group) => group.details ?? [],
    );

    return details.map((item) => ({
      id: `okx-${item.pTime ?? item.title}`,
      symbol: this.extractSymbol(item.title),
      title: item.title,
      type: this.classify(item.title),
      date: Number(item.businessPTime ?? item.pTime ?? Date.now()),
      dateEnd: null,
      source: 'OKX',
      url: item.url ?? null,
      impact: null,
      description: null,
    }));
  }

  private async fetchBinanceListings(): Promise<CryptoEvent[]> {
    const response = await axios.get<{
      data?: { catalogs?: Array<{ articles?: BinanceArticle[] }> };
    }>('https://www.binance.com/bapi/composite/v1/public/cms/article/list/query', {
      params: { type: 1, pageNo: 1, pageSize: 20, catalogId: 48 },
      headers: { 'User-Agent': UA },
      timeout: 15000,
    });

    const articles = (response.data?.data?.catalogs ?? []).flatMap(
      (catalog) => catalog.articles ?? [],
    );

    return articles.map((item) => ({
      id: `binance-${item.id}`,
      symbol: this.extractSymbol(item.title),
      title: item.title,
      type: this.classify(item.title),
      date: item.releaseDate ?? Date.now(),
      dateEnd: null,
      source: 'Binance',
      url: item.code
        ? `https://www.binance.com/en/support/announcement/${item.code}`
        : null,
      impact: null,
      description: null,
    }));
  }

  private async fetchKucoinListings(): Promise<CryptoEvent[]> {
    const response = await axios.get<{ items?: KucoinArticle[] }>(
      'https://www.kucoin.com/_api/cms/articles',
      {
        params: { page: 1, pageSize: 20, category: 'listing', lang: 'en_US' },
        headers: { 'User-Agent': UA },
        timeout: 15000,
      },
    );

    return (response.data?.items ?? []).map((item) => ({
      id: `kucoin-${item.id}`,
      symbol: this.extractSymbol(item.title),
      title: item.title,
      type: this.classify(`${item.title} ${item.summary ?? ''}`),
      date: (item.first_publish_at ?? 0) * 1000 || Date.now(),
      dateEnd: null,
      source: 'KuCoin',
      url: item.path ? `https://www.kucoin.com${item.path}` : null,
      impact: null,
      description: item.summary || null,
    }));
  }

  private async fetchAirdropTracker(days: number): Promise<CryptoEvent[]> {
    const end = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const url = `https://api.airdroptracker.io/api/v1/airdrops/calendar.ics?days=${days}`;

    const response = await axios.get<string>(url, {
      headers: { 'User-Agent': UA, Accept: 'text/calendar' },
      timeout: 15000,
      responseType: 'text',
    });

    const text = response.data ?? '';
    const events: CryptoEvent[] = [];

    // Simple ICS parser: split into VEVENT blocks.
    const blocks = text.split('BEGIN:VEVENT');
    for (let i = 1; i < blocks.length; i++) {
      const block = blocks[i].split('END:VEVENT')[0];
      const get = (key: string): string | null => {
        const match = block.match(new RegExp(`^${key}(?:;[^:]*)?:(.*)$`, 'm'));
        return match ? match[1].trim() : null;
      };

      const uid = get('UID');
      const summary = get('SUMMARY');
      const description = get('DESCRIPTION');
      const eventUrl = get('URL');
      const dtStart = get('DTSTART');

      if (!summary || !dtStart) {
        continue;
      }

      // DTSTART may be YYYYMMDD or YYYYMMDDTHHMMSSZ
      const dateStr = dtStart.replace(/[^0-9]/g, '').slice(0, 8);
      if (dateStr.length !== 8) {
        continue;
      }
      const year = Number(dateStr.slice(0, 4));
      const month = Number(dateStr.slice(4, 6)) - 1;
      const day = Number(dateStr.slice(6, 8));
      const date = Date.UTC(year, month, day);

      if (date > end.getTime()) {
        continue;
      }

      events.push({
        id: `airdroptracker-${uid ?? summary}`,
        symbol: this.extractSymbol(summary),
        title: summary,
        type: 'AIRDROP',
        date,
        dateEnd: null,
        source: 'AirdropTracker',
        url: eventUrl,
        impact: null,
        description: description || null,
      });
    }

    return events;
  }

  private classify(text: string): CryptoEventType {
    const lower = text.toLowerCase();

    for (const [type, words] of TYPE_KEYWORDS) {
      if (words.some((word) => lower.includes(word))) {
        return type;
      }
    }

    return 'OTHER';
  }

  private extractSymbol(title: string): string | null {
    const patterns = [
      /\(([A-Z0-9]{2,12})\)/,
      /([A-Z0-9]{2,12})\s+(?:perpetual|futures|usdt|gets listed|will be listed|to be listed|listing)/i,
      /(?:lists|list|adds|add|listed|listing)\s+([A-Z0-9]{2,12})\b/i,
      /\b([A-Z0-9]{2,12})USDT\b/,
    ];

    for (const pattern of patterns) {
      const match = title.match(pattern);

      if (!match?.[1]) {
        continue;
      }

      const symbol = match[1].toUpperCase().replace(/USDT$/, '');

      if (symbol.length >= 2 && !NOT_SYMBOLS.has(symbol)) {
        return symbol;
      }
    }

    return null;
  }

  private parseIso(value?: string | null): number | null {
    if (!value) {
      return null;
    }

    const time = new Date(value).getTime();

    return Number.isNaN(time) ? null : time;
  }

  private toDateOnly(date: Date): string {
    return date.toISOString().slice(0, 10);
  }
}
