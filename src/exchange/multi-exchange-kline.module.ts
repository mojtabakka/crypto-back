import { Module } from '@nestjs/common';
import { BinanceModule } from 'src/binance/binance.module';
import { BybitModule } from 'src/bybit/bybit.module';
import { OkxModule } from 'src/okx/okx.module';
import { MexcModule } from 'src/mexc/mexc.module';
import { ToobitModule } from 'src/toobit/toobit.module';
import { OurbitModule } from 'src/ourbit/ourbit.module';
import { LbankModule } from 'src/lbank/lbank.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';

import { MultiExchangeKlineService } from './multi-exchange-kline.service';

@Module({
  imports: [
    BinanceModule,
    BybitModule,
    OkxModule,
    MexcModule,
    ToobitModule,
    OurbitModule,
    LbankModule,
    FuturesSymbolsModule,
  ],
  providers: [MultiExchangeKlineService],
  exports: [MultiExchangeKlineService],
})
export class MultiExchangeKlineModule {}
