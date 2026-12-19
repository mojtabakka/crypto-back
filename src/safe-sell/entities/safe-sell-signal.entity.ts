import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type SafeSellSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'EXTREME';
export type SafeSellDirection = 'LONG' | 'SHORT' | 'NEUTRAL';

@Entity('safe_sell_signals')
export class SafeSellSignalEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 30 })
  symbol: string;

  @Index()
  @Column({ type: 'varchar', length: 20, default: 'binance' })
  exchange: string;

  @Column({ type: 'varchar', length: 10, default: 'NEUTRAL' })
  direction: SafeSellDirection;

  @Column({ type: 'varchar', length: 10, default: 'LOW' })
  severity: SafeSellSeverity;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  priceChange1h: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  priceChange4h: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  volumeChange1h: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  oiChange1h: number;

  @Column({ type: 'decimal', precision: 12, scale: 6, default: 0 })
  fundingRate: number;

  @Column({ type: 'decimal', precision: 20, scale: 2, default: 0 })
  longLiquidationChange: number;

  @Column({ type: 'decimal', precision: 20, scale: 2, default: 0 })
  shortLiquidationChange: number;

  @Index()
  @Column({ type: 'decimal', precision: 6, scale: 2, default: 0 })
  safeSellScore: number;

  @Column({ type: 'decimal', precision: 20, scale: 8, default: 0 })
  currentPrice: number;

  @Index()
  @Column({
    type: 'bigint',
    transformer: {
      to: (value: number) => value,
      from: (value: string | number) => Number(value),
    },
  })
  detectedAt: number;

  @Column({ type: 'text', nullable: true })
  reasons: string | null;

  @Index()
  @CreateDateColumn()
  createdAt: Date;
}
