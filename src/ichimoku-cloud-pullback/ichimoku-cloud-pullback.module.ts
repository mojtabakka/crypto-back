import { Module } from '@nestjs/common';
import { MultiExchangeKlineModule } from 'src/exchange/multi-exchange-kline.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { VolumeMarketCapModule } from 'src/volume-marketcap/volume-marketcap.module';
import { IchimokuCloudPullbackService } from './ichimoku-cloud-pullback.service';
import { IchimokuCloudPullbackController } from './ichimoku-cloud-pullback.controller';
import { IchimokuCloudPullbackGateway } from './ichimoku-cloud-pullback.gateway';

@Module({
  imports: [
    MultiExchangeKlineModule,
    FuturesSymbolsModule,
    VolumeMarketCapModule,
  ],
  providers: [IchimokuCloudPullbackService, IchimokuCloudPullbackGateway],
  controllers: [IchimokuCloudPullbackController],
  exports: [IchimokuCloudPullbackService, IchimokuCloudPullbackGateway],
})
export class IchimokuCloudPullbackModule {}
