import { Module } from '@nestjs/common';
import { MarketSignalModule } from 'src/market-signal/market-signal.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { MultiExchangeKlineModule } from 'src/exchange/multi-exchange-kline.module';
import { FourFormulaScannerService } from './four-formula-scanner.service';
import { FourFormulaScannerController } from './four-formula-scanner.controller';
import { FourFormulaScannerGateway } from './four-formula-scanner.gateway';

@Module({
  imports: [
    MarketSignalModule,
    FuturesSymbolsModule,
    MultiExchangeKlineModule,
  ],
  providers: [FourFormulaScannerService, FourFormulaScannerGateway],
  controllers: [FourFormulaScannerController],
  exports: [FourFormulaScannerService, FourFormulaScannerGateway],
})
export class FourFormulaScannerModule {}
