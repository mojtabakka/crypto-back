import { Module } from '@nestjs/common';
import { MarketDataGateway } from './market-data.gateway';
import { BinanceModule } from 'src/binance/binance.module';

@Module({
  imports: [BinanceModule],
  providers: [MarketDataGateway],
  exports: [MarketDataGateway],
})
export class MarketDataModule {}