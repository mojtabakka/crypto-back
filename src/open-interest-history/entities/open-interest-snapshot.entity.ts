import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
} from 'typeorm';

/**
 * MySQL returns bigint as string. Convert it back to a number so the
 * rest of the code can use timestamps directly.
 */
const bigintToNumber = {
  to: (value: number) => value,
  from: (value: string | number) => Number(value),
};

/**
 * One open interest point per symbol, per 5 minute bucket.
 * Binance keeps only 30 days of OI history, so we keep our own copy.
 */
@Entity('open_interest_snapshots')
@Index(['symbol', 'time'], { unique: true })
export class OpenInterestSnapshotEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ length: 30 })
  symbol: string;

  @Index()
  @Column({ type: 'bigint', transformer: bigintToNumber })
  time: number;

  @Column({ type: 'double' })
  openInterest: number;

  @Column({ type: 'double' })
  openInterestValue: number;
}
