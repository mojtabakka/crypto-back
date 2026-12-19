import { Module } from '@nestjs/common';
import { IchimokuCombinedModule } from 'src/ichimoku-combined/ichimoku-combined.module';
import { BinanceModule } from 'src/binance/binance.module';
import { MarketSignalModule } from 'src/market-signal/market-signal.module';
import { MultiExchangeKlineModule } from 'src/exchange/multi-exchange-kline.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { VolumeMarketCapModule } from 'src/volume-marketcap/volume-marketcap.module';
import { NotificationModule } from 'src/notification/notification.module';
import { RedisModule } from 'src/redis/redis.module';
import { IchimokuOiScreenerService } from './ichimoku-oi-screener.service';
import { IchimokuOiScreenerController } from './ichimoku-oi-screener.controller';
import { IchimokuOiScreenerGateway } from './ichimoku-oi-screener.gateway';

@Module({
  imports: [
    IchimokuCombinedModule,
    BinanceModule,
    MarketSignalModule,
    MultiExchangeKlineModule,
    FuturesSymbolsModule,
    VolumeMarketCapModule,
    NotificationModule,
    RedisModule,
  ],
  providers: [IchimokuOiScreenerService, IchimokuOiScreenerGateway],
  controllers: [IchimokuOiScreenerController],
  exports: [IchimokuOiScreenerService, IchimokuOiScreenerGateway],
})
export class IchimokuOiScreenerModule {}
