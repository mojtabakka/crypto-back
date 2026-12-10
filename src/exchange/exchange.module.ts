import { Module } from '@nestjs/common';

import { ExchangeService } from './exchange.service';
import { BinanceModule } from 'src/binance/binance.module';
import { KlineModule } from 'src/kline/kline.module';
import { OkxModule } from 'src/okx/okx.module';
import { BybitModule } from 'src/bybit/bybit.module';
import { MexcModule } from 'src/mexc/mexc.module';
import { ToobitModule } from 'src/toobit/toobit.module';
import { OurbitModule } from 'src/ourbit/ourbit.module';
import { LbankModule } from 'src/lbank/lbank.module';

@Module({
  imports: [
    BinanceModule,
    KlineModule,
    OkxModule,
    BybitModule,
    MexcModule,
    ToobitModule,
    OurbitModule,
    LbankModule,
  ],
  providers: [ExchangeService],
  exports: [ExchangeService],
})
export class ExchangeModule {}
