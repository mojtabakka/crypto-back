import { Module } from '@nestjs/common';
import { MultiExchangeKlineModule } from 'src/exchange/multi-exchange-kline.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { IchimokuChikouBreakoutService } from './ichimoku-chikou-breakout.service';
import { IchimokuChikouBreakoutController } from './ichimoku-chikou-breakout.controller';
import { IchimokuChikouBreakoutGateway } from './ichimoku-chikou-breakout.gateway';
import { IchimokuChikouBreakoutWatcherService } from './ichimoku-chikou-breakout-watcher.service';

@Module({
  imports: [MultiExchangeKlineModule, FuturesSymbolsModule],
  providers: [
    IchimokuChikouBreakoutService,
    IchimokuChikouBreakoutGateway,
    IchimokuChikouBreakoutWatcherService,
  ],
  controllers: [IchimokuChikouBreakoutController],
  exports: [
    IchimokuChikouBreakoutService,
    IchimokuChikouBreakoutGateway,
    IchimokuChikouBreakoutWatcherService,
  ],
})
export class IchimokuChikouBreakoutModule {}
