import { Module } from '@nestjs/common';

import { RedisModule } from 'src/redis/redis.module';

import { CoinbaseService } from './coinbase.service';

@Module({
  imports: [RedisModule],
  providers: [CoinbaseService],
  exports: [CoinbaseService],
})
export class CoinbaseModule {}
