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
import type {
  ChikouWatchAlert,
  ChikouWatchLog,
} from './types/ichimoku-chikou-breakout.types';

export interface ScanProgress {
  type: 'progress' | 'complete' | 'error' | 'debug';
  scanId: string;
  processed: number;
  total: number;
  matches: number;
  filtered: number;
  rate: number;
  elapsed: number;
  eta: number;
  message: string;
  details?: {
    symbol?: string;
    reason?: string;
    signal?: unknown;
  };
}

@WebSocketGateway({
  namespace: '/ichimoku-chikou-breakout',
  cors: { origin: '*' },
})
export class IchimokuChikouBreakoutGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(IchimokuChikouBreakoutGateway.name);

  @WebSocketServer()
  server: Server;

  private wsNotReadyLogged = false;
  private scanBuffers = new Map<string, ScanProgress[]>();
  private readonly maxBufferSize = 2000;

  handleConnection(client: Socket) {
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('subscribe_scan')
  handleSubscribeScan(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { scanId?: string },
  ): void {
    const scanId = data?.scanId;
    if (!scanId) return;

    void client.join(scanId);
    const buffer = this.scanBuffers.get(scanId);
    if (buffer && buffer.length > 0) {
      buffer.forEach((event) => {
        client.emit('scan_progress', { ...event, scanId });
      });
    }
  }

  @SubscribeMessage('unsubscribe_scan')
  handleUnsubscribeScan(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { scanId?: string },
  ): void {
    const scanId = data?.scanId;
    if (!scanId) return;
    void client.leave(scanId);
  }

  broadcastAlert(alert: ChikouWatchAlert): void {
    if (!this.server) {
      this.logger.warn('Socket.io server not initialized yet, skipping alert');
      return;
    }
    this.server.emit('watch_alert', alert);
  }

  broadcastLog(log: ChikouWatchLog): void {
    if (!this.server) return;
    this.server.emit('watch_log', log);
  }

  broadcastCheckStart(payload: { pending: number; manual: boolean }): void {
    if (!this.server) return;
    this.server.emit('watch_check_start', payload);
  }

  broadcastProgress(scanId: string, progress: ScanProgress): void {
    const buffer = this.scanBuffers.get(scanId) ?? [];
    buffer.push(progress);
    if (buffer.length > this.maxBufferSize) {
      buffer.shift();
    }
    this.scanBuffers.set(scanId, buffer);

    if (!this.server) {
      if (!this.wsNotReadyLogged) {
        this.logger.warn(
          'Socket.io server not initialized yet, skipping broadcast',
        );
        this.wsNotReadyLogged = true;
      }
      return;
    }
    this.wsNotReadyLogged = false;
    this.server.to(scanId).emit('scan_progress', { ...progress, scanId });
  }
}
