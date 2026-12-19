import {
  Entity,
  Column,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('chart_layouts')
export class ChartLayoutEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ length: 50 })
  symbol: string;

  // JSON-serialized array of indicator instances (kind + params + styles).
  @Column({ type: 'text' })
  indicators: string;

  @UpdateDateColumn()
  updatedAt: Date;
}
