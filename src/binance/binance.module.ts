import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TypeOrmModule } from '@nestjs/typeorm';

import { BinanceService } from './binance.service';
import { RedisModule } from 'src/redis/redis.module';
import { OpenInterestSnapshotEntity } from 'src/open-interest-history/entities/open-interest-snapshot.entity';

@Module({
  imports: [
    HttpModule,
    RedisModule,
    TypeOrmModule.forFeature([OpenInterestSnapshotEntity]),
  ],
  providers: [BinanceService],
  exports: [BinanceService],
})
export class BinanceModule {}
