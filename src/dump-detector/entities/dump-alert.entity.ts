import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type DumpSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'EXTREME';

@Entity('dump_alerts')
export class DumpAlertEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 30 })
  symbol: string;

  @Index()
  @Column({ type: 'varchar', length: 20, default: 'binance' })
  exchange: string;

  @Column({ type: 'varchar', length: 10, default: 'LOW' })
  severity: DumpSeverity;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  priceChange1h: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  priceChange4h: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  priceChange24h: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  volumeChange1h: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  volumeChange24h: number;

  @Index()
  @Column({ type: 'decimal', precision: 6, scale: 2, default: 0 })
  dumpScore: number;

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
