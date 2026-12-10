import { Module } from '@nestjs/common';
import { MultiExchangeKlineModule } from 'src/exchange/multi-exchange-kline.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { IchimokuLaggingSpanService } from './ichimoku-lagging-span.service';
import { IchimokuLaggingSpanController } from './ichimoku-lagging-span.controller';
import { IchimokuLaggingSpanGateway } from './ichimoku-lagging-span.gateway';

@Module({
  imports: [MultiExchangeKlineModule, FuturesSymbolsModule],
  providers: [IchimokuLaggingSpanService, IchimokuLaggingSpanGateway],
  controllers: [IchimokuLaggingSpanController],
  exports: [IchimokuLaggingSpanService, IchimokuLaggingSpanGateway],
})
export class IchimokuLaggingSpanModule {}
