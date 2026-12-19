import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { Cron } from '@nestjs/schedule';

import { BinanceService } from 'src/binance/binance.service';
import { BinanceOpenInterest } from 'src/market/types/binance-open-interest.type';

import { OpenInterestSnapshotEntity } from './entities/open-interest-snapshot.entity';

/** Storage bucket. Binance OI history is per 5 minutes. */
export const OI_BUCKET_MS = 5 * 60 * 1000;

/** Keep one year of data. */
const RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

const INSERT_CHUNK = 500;

/**
 * Every round costs one request per symbol, and the requests share the
 * rate limiter with the scanners. Keep the list small.
 */
const MAX_SYMBOLS = 250;

@Injectable()
export class OpenInterestHistoryService {
  private readonly logger = new Logger(OpenInterestHistoryService.name);

  private isCollecting = false;

  constructor(
    @InjectRepository(OpenInterestSnapshotEntity)
    private readonly repository: Repository<OpenInterestSnapshotEntity>,
    private readonly binanceService: BinanceService,
  ) {}

  // ==========================================
  // Collect
  // ==========================================

  /**
   * Binance keeps about 30 days of OI history. Saving the current OI
   * every 5 minutes builds a longer history over time.
   */
  @Cron('*/5 * * * *', { timeZone: 'UTC' })
  async collect(): Promise<void> {
    if (this.isCollecting) {
      this.logger.warn('OI collection is still running; skip this round');

      return;
    }

    this.isCollecting = true;

    try {
      const tickers = await this.binanceService.getTickers();

      const priceBySymbol = new Map<string, number>();
      const quoteVolumeBySymbol = new Map<string, number>();

      for (const item of tickers) {
        const price = Number(item.lastPrice);
        const volume = Number(item.volume);

        if (!item.symbol.endsWith('USDT') || !(price > 0)) {
          continue;
        }

        priceBySymbol.set(item.symbol, price);
        quoteVolumeBySymbol.set(
          item.symbol,
          Number.isFinite(volume) ? volume * price : 0,
        );
      }

      // Most traded symbols first: they are the ones the scanners look at.
      const symbols: string[] = Array.from(priceBySymbol.keys())
        .sort(
          (a, b) =>
            (quoteVolumeBySymbol.get(b) ?? 0) -
            (quoteVolumeBySymbol.get(a) ?? 0),
        )
        .slice(0, MAX_SYMBOLS);

      if (symbols.length === 0) {
        return;
      }

      // Same 5 minute bucket for the whole round.
      const time = Math.floor(Date.now() / OI_BUCKET_MS) * OI_BUCKET_MS;

      const openInterestBySymbol =
        await this.binanceService.getCurrentOpenInterests(symbols);

      const rows: OpenInterestSnapshotEntity[] = [];

      for (const symbol of symbols) {
        const openInterest = openInterestBySymbol.get(symbol) ?? 0;
        const price = priceBySymbol.get(symbol) ?? 0;

        if (!openInterest || !price) {
          continue;
        }

        rows.push(
          this.repository.create({
            symbol,
            time,
            openInterest,
            openInterestValue: openInterest * price,
          }),
        );
      }

      await this.saveRows(rows);

      this.logger.log(`Saved ${rows.length} OI snapshots`);
    } catch (error) {
      this.logger.warn(`OI collection failed: ${error}`);
    } finally {
      this.isCollecting = false;
    }
  }

  private async saveRows(rows: OpenInterestSnapshotEntity[]): Promise<void> {
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      const chunk = rows.slice(i, i + INSERT_CHUNK);

      await this.repository
        .createQueryBuilder()
        .insert()
        .into(OpenInterestSnapshotEntity)
        .values(chunk)
        .orIgnore()
        .execute();
    }
  }

  // ==========================================
  // Read
  // ==========================================

  /**
   * Stored OI points in [startTime, endTime), oldest first.
   * Returns an empty list when the database has no data.
   */
  async getRange(
    symbol: string,
    startTime: number,
    endTime: number,
  ): Promise<BinanceOpenInterest[]> {
    if (endTime <= startTime) {
      return [];
    }

    try {
      const rows = await this.repository
        .createQueryBuilder('oi')
        .where('oi.symbol = :symbol', { symbol })
        .andWhere('oi.time >= :startTime', { startTime })
        .andWhere('oi.time < :endTime', { endTime })
        .orderBy('oi.time', 'ASC')
        .getMany();

      return rows.map((row) => ({
        symbol: row.symbol,
        sumOpenInterest: String(row.openInterest),
        sumOpenInterestValue: String(row.openInterestValue),
        timestamp: row.time,
      }));
    } catch (error) {
      this.logger.warn(`Stored OI read failed for ${symbol}: ${error}`);

      return [];
    }
  }

  // ==========================================
  // Cleanup
  // ==========================================

  @Cron('0 3 * * *', { timeZone: 'UTC' })
  async cleanup(): Promise<void> {
    try {
      const cutoff = Date.now() - RETENTION_MS;

      await this.repository.delete({ time: LessThan(cutoff) });
    } catch (error) {
      this.logger.warn(`OI cleanup failed: ${error}`);
    }
  }
}
