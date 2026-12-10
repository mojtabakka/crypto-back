import { Module } from '@nestjs/common';
import { IchimokuHighConfidenceService } from './ichimoku-high-confidence.service';
import { IchimokuHighConfidenceController } from './ichimoku-high-confidence.controller';
import { IchimokuHighConfidenceGateway } from './ichimoku-high-confidence.gateway';
import { MultiExchangeKlineModule } from 'src/exchange/multi-exchange-kline.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { VolumeMarketCapModule } from 'src/volume-marketcap/volume-marketcap.module';

@Module({
  imports: [
    MultiExchangeKlineModule,
    FuturesSymbolsModule,
    VolumeMarketCapModule,
  ],
  controllers: [IchimokuHighConfidenceController],
  providers: [IchimokuHighConfidenceService, IchimokuHighConfidenceGateway],
  exports: [IchimokuHighConfidenceService],
})
export class IchimokuHighConfidenceModule {}
