import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';

import { OurbitService } from './ourbit.service';
import { RedisModule } from 'src/redis/redis.module';

@Module({
  imports: [HttpModule, RedisModule],
  providers: [OurbitService],
  exports: [OurbitService],
})
export class OurbitModule {}
