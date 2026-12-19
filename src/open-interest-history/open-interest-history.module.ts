import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { BinanceModule } from 'src/binance/binance.module';

import { OpenInterestSnapshotEntity } from './entities/open-interest-snapshot.entity';
import { OpenInterestHistoryService } from './open-interest-history.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([OpenInterestSnapshotEntity]),
    BinanceModule,
  ],
  providers: [OpenInterestHistoryService],
  exports: [OpenInterestHistoryService],
})
export class OpenInterestHistoryModule {}
