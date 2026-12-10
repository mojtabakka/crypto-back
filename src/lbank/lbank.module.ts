import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';

import { LbankService } from './lbank.service';
import { RedisModule } from 'src/redis/redis.module';

@Module({
  imports: [HttpModule, RedisModule],
  providers: [LbankService],
  exports: [LbankService],
})
export class LbankModule {}
