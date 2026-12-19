import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ChartLayoutEntity } from './entities/chart-layout.entity';

@Injectable()
export class ChartLayoutService {
  constructor(
    @InjectRepository(ChartLayoutEntity)
    private readonly repo: Repository<ChartLayoutEntity>,
  ) {}

  async get(symbol: string): Promise<unknown[]> {
    const row = await this.repo.findOne({ where: { symbol } });
    if (!row) return [];
    try {
      const parsed = JSON.parse(row.indicators);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async save(symbol: string, indicators: unknown[]): Promise<void> {
    const json = JSON.stringify(Array.isArray(indicators) ? indicators : []);
    const existing = await this.repo.findOne({ where: { symbol } });
    if (existing) {
      existing.indicators = json;
      await this.repo.save(existing);
    } else {
      await this.repo.save(this.repo.create({ symbol, indicators: json }));
    }
  }
}
