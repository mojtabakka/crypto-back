import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { KlineService } from './kline.service';
import { KlineEntity } from './entities/kline.entity';
import { KlineBackfillService } from './kline-backfill.service';
import { KlineBackfillController } from './kline-backfill.controller';
import { BinanceModule } from 'src/binance/binance.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([KlineEntity]),
    BinanceModule,
    FuturesSymbolsModule,
  ],
  providers: [KlineService, KlineBackfillService],
  controllers: [KlineBackfillController],
  exports: [KlineService, KlineBackfillService],
})
export class KlineModule {}
