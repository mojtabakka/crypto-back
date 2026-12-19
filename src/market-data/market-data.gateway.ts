import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { BinanceService } from 'src/binance/binance.service';

interface SubscribePayload {
  symbol: string;
  interval?: string;
}

function normalizeSymbol(raw: string): string {
  const s = (raw ?? '').toUpperCase().trim();
  if (!s) return '';
  return s.endsWith('USDT') ? s : `${s}USDT`;
}

@WebSocketGateway({ namespace: '/market-data', cors: { origin: '*' } })
export class MarketDataGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(MarketDataGateway.name);

  @WebSocketServer()
  server: Server;

  private intervals = new Map<string, NodeJS.Timeout>();
  private clients = new Map<string, Set<Socket>>();

  constructor(private readonly binance: BinanceService) {}

  handleConnection(client: Socket) {
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
    for (const [key, set] of this.clients.entries()) {
      set.delete(client);
      if (set.size === 0) {
        const iv = this.intervals.get(key);
        if (iv) clearInterval(iv);
        this.intervals.delete(key);
        this.clients.delete(key);
      }
    }
  }

  @SubscribeMessage('subscribe')
  handleSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: SubscribePayload,
  ): void {
    const symbol = normalizeSymbol(data?.symbol ?? '');
    const interval = data?.interval ?? '15m';
    if (!symbol) return;

    const key = `${symbol}:${interval}`;
    if (!this.clients.has(key)) {
      this.clients.set(key, new Set());
    }
    this.clients.get(key)!.add(client);

    if (!this.intervals.has(key)) {
      const iv = setInterval(async () => {
        try {
          const ticker = await this.binance.get24hrTicker(symbol);
          const price = ticker ? Number(ticker.lastPrice) : null;
          const payload = {
            symbol,
            interval,
            price,
            priceChangePercent: ticker?.priceChangePercent ?? 0,
            time: Date.now(),
          };
          const set = this.clients.get(key);
          if (set) {
            for (const c of set) {
              c.emit('update', payload);
            }
          }
        } catch (e) {
          this.logger.warn(`poll failed for ${key}: ${e}`);
        }
      }, 5000);
      this.intervals.set(key, iv);
    }

    void this.binance.get24hrTicker(symbol).then((ticker) => {
      client.emit('update', {
        symbol,
        interval,
        price: ticker ? Number(ticker.lastPrice) : null,
        priceChangePercent: ticker?.priceChangePercent ?? 0,
        time: Date.now(),
      });
    });
  }

  @SubscribeMessage('unsubscribe')
  handleUnsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: SubscribePayload,
  ): void {
    const symbol = normalizeSymbol(data?.symbol ?? '');
    const interval = data?.interval ?? '15m';
    const key = `${symbol}:${interval}`;
    const set = this.clients.get(key);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      const iv = this.intervals.get(key);
      if (iv) clearInterval(iv);
      this.intervals.delete(key);
      this.clients.delete(key);
    }
  }
}