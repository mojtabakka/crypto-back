import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';

import { RawData, WebSocket } from 'ws';

import { LiquidationDto } from '../market/dto/liquidation.dto';
import { RedisService } from 'src/redis/redis.service';

interface BinanceLiquidationEvent {
  E: number;

  o: {
    s: string;
    S: string;
    q: string;
    p: string;
    ap?: string;
    z?: string;
  };
}

interface PersistedLiquidation {
  time: number;
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  price: number;
  value: number;
}

@Injectable()
export class LiquidationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LiquidationService.name);

  private socket?: WebSocket;

  private liquidations: LiquidationDto[] = [];

  private readonly REDIS_TTL = 7 * 24 * 60 * 60; // 7 days

  private readonly MAX_INMEMORY = 1000;

  constructor(private readonly redisService: RedisService) {}

  onModuleInit() {
    this.connect();
  }

  onModuleDestroy() {
    this.socket?.close();
  }

  private connect() {
    // Binance moved market streams to the /market route. The legacy /ws path
    // still connects but sends no data.
    this.socket = new WebSocket(
      'wss://fstream.binance.com/market/ws/!forceOrder@arr',
    );

    this.socket.on('open', () => {
      this.logger.log('Binance Liquidation WebSocket connected');
    });

    this.socket.on('message', (message: RawData) => {
      let text: string;

      if (Array.isArray(message)) {
        text = Buffer.concat(message.map((m) => Buffer.from(m))).toString();
      } else {
        text = Buffer.from(new Uint8Array(message)).toString();
      }

      void this.handleMessage(text);
    });

    this.socket.on('close', () => {
      this.logger.warn('Liquidation WebSocket disconnected');

      setTimeout(() => this.connect(), 5000);
    });

    this.socket.on('error', (error) => {
      this.logger.error('Liquidation WebSocket error:', error);
    });
  }

  private async handleMessage(message: string) {
    let parsed: BinanceLiquidationEvent | BinanceLiquidationEvent[];
    try {
      parsed = JSON.parse(message) as
        | BinanceLiquidationEvent
        | BinanceLiquidationEvent[];
    } catch {
      return;
    }

    const events = Array.isArray(parsed) ? parsed : [parsed];

    for (const data of events) {
      const order = data?.o;

      if (!order || !order.s || typeof order.s !== 'string') {
        continue;
      }

      const quantity = Number(order.z || order.q);

      const price = Number(order.ap || order.p);

      if (
        !Number.isFinite(quantity) ||
        !Number.isFinite(price) ||
        quantity <= 0 ||
        price <= 0
      ) {
        continue;
      }

      const liquidation: LiquidationDto = {
        time: Number(data.E) || Date.now(),

        symbol: order.s.toUpperCase(),

        side: order.S === 'SELL' ? 'LONG' : 'SHORT',

        quantity,

        price,

        value: quantity * price,
      };

      this.liquidations.push(liquidation);

      await this.persist(liquidation);

      this.cleanup();
    }
  }

  // ==========================================
  // Redis Persistence
  // ==========================================

  private async persist(liquidation: LiquidationDto): Promise<void> {
    const key = `liquidation:${liquidation.symbol}`;

    const entry = JSON.stringify({
      time: liquidation.time,
      symbol: liquidation.symbol,
      side: liquidation.side,
      quantity: liquidation.quantity,
      price: liquidation.price,
      value: liquidation.value,
    });

    await this.redisService.lpush(key, entry);

    const len = await this.redisService.llen(key);

    if (len > this.MAX_INMEMORY) {
      const serializedList = await this.redisService.lrange(
        key,
        this.MAX_INMEMORY,
        -1,
      );

      for (const raw of serializedList) {
        await this.redisService.lrem(key, 1, raw);
      }
    }
  }

  // ==========================================
  // Cleanup
  // ==========================================

  private cleanup() {
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;

    this.liquidations = this.liquidations.filter((item) => item.time >= cutoff);
  }

  // ==========================================
  // Get Liquidations (In-Memory + Redis)
  // ==========================================

  async getAllRecent(sinceMs: number): Promise<LiquidationDto[]> {
    return this.liquidations.filter((item) => item.time >= sinceMs);
  }

  async getLiquidations(
    symbol: string,
    range: string,
  ): Promise<LiquidationDto[]> {
    const now = Date.now();

    const durations: Record<string, number> = {
      '24h': 24 * 60 * 60 * 1000,

      '48h': 48 * 60 * 60 * 1000,

      '7d': 7 * 24 * 60 * 60 * 1000,
    };

    const duration = durations[range];

    if (!duration) {
      throw new Error(`Unsupported range: ${range}`);
    }

    const start = now - duration;

    // ========================================
    // 1. In-Memory Data (live WebSocket)
    // ========================================

    const inMemory = this.liquidations.filter(
      (item) => item.symbol === symbol && item.time >= start,
    );

    // ========================================
    // 2. Redis Data (persisted historical)
    // ========================================

    const redisKey = `liquidation:${symbol}`;

    const redisRaw = await this.redisService.lrange(redisKey, 0, -1);

    const redisData: LiquidationDto[] = [];

    for (const raw of redisRaw) {
      try {
        const parsed = JSON.parse(raw) as PersistedLiquidation;

        if (parsed.symbol === symbol && parsed.time >= start) {
          redisData.push({
            time: parsed.time,
            symbol: parsed.symbol,
            side: parsed.side,
            quantity: parsed.quantity,
            price: parsed.price,
            value: parsed.value,
          });
        }
      } catch {
        continue;
      }
    }

    // ========================================
    // 3. Merge (deduplicate by time)
    // ========================================

    const seen = new Set(inMemory.map((item) => item.time));

    const merged = [...inMemory];

    for (const item of redisData) {
      if (!seen.has(item.time)) {
        merged.push(item);
        seen.add(item.time);
      }
    }

    return merged.sort((a, b) => a.time - b.time);
  }
}
