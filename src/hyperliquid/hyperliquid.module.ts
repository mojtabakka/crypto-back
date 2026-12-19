import { Module } from '@nestjs/common';

import { RedisModule } from 'src/redis/redis.module';

import { HyperliquidService } from './hyperliquid.service';

@Module({
  imports: [RedisModule],
  providers: [HyperliquidService],
  exports: [HyperliquidService],
})
export class HyperliquidModule {}
