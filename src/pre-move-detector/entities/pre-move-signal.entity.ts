import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type PreMoveType = 'PUMP' | 'DUMP';
export type PreMoveStrength = 'WEAK' | 'MODERATE' | 'STRONG' | 'EXTREME';

@Entity('pre_move_signals')
export class PreMoveSignalEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 30 })
  symbol: string;

  @Index()
  @Column({ type: 'varchar', length: 20, default: 'binance' })
  exchange: string;

  @Index()
  @Column({ type: 'varchar', length: 10 })
  type: PreMoveType;

  @Column({ type: 'varchar', length: 10, default: 'WEAK' })
  strength: PreMoveStrength;

  @Index()
  @Column({ type: 'decimal', precision: 6, scale: 2, default: 0 })
  confidence: number;

  @Column({ type: 'decimal', precision: 20, scale: 8, nullable: true })
  currentPrice: number | null;

  @Column({ type: 'decimal', precision: 20, scale: 2, default: 0 })
  longLiqValue: number;

  @Column({ type: 'decimal', precision: 20, scale: 2, default: 0 })
  shortLiqValue: number;

  @Column({ type: 'int', default: 0 })
  longLiqCount: number;

  @Column({ type: 'int', default: 0 })
  shortLiqCount: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  imbalanceRatio: number;

  @Column({
    type: 'bigint',
    transformer: {
      to: (value: number) => value,
      from: (value: string | number) => Number(value),
    },
  })
  windowMs: number;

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
