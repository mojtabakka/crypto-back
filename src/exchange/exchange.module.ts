import { Module } from '@nestjs/common';

import { ExchangeService } from './exchange.service';
import { ExchangeCircuitBreakerController } from './exchange-circuit-breaker.controller';
import { BinanceModule } from 'src/binance/binance.module';
import { HyperliquidModule } from 'src/hyperliquid/hyperliquid.module';
import { CoinbaseModule } from 'src/coinbase/coinbase.module';
import { OkxModule } from 'src/okx/okx.module';
import { BybitModule } from 'src/bybit/bybit.module';
import { MexcModule } from 'src/mexc/mexc.module';
import { ToobitModule } from 'src/toobit/toobit.module';
import { OurbitModule } from 'src/ourbit/ourbit.module';
import { LbankModule } from 'src/lbank/lbank.module';
import { KlineModule } from 'src/kline/kline.module';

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
    HyperliquidModule,
    CoinbaseModule,
  ],
  controllers: [ExchangeCircuitBreakerController],
  providers: [ExchangeService],
  exports: [ExchangeService],
})
export class ExchangeModule {}
