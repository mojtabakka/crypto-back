import { Module } from '@nestjs/common';
import { MultiExchangeKlineModule } from 'src/exchange/multi-exchange-kline.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { VolumeMarketCapModule } from 'src/volume-marketcap/volume-marketcap.module';
import { IchimokuBullishBreakoutService } from './ichimoku-bullish-breakout.service';
import { IchimokuBullishBreakoutController } from './ichimoku-bullish-breakout.controller';

@Module({
  imports: [
    MultiExchangeKlineModule,
    FuturesSymbolsModule,
    VolumeMarketCapModule,
  ],
  providers: [IchimokuBullishBreakoutService],
  controllers: [IchimokuBullishBreakoutController],
  exports: [IchimokuBullishBreakoutService],
})
export class IchimokuBullishBreakoutModule {}
