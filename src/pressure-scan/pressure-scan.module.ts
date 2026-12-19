import { Module } from '@nestjs/common';
import { PressureScanService } from './pressure-scan.service';
import { PressureScanController } from './pressure-scan.controller';
import { PressureScanGateway } from './pressure-scan.gateway';
import { ExchangeModule } from '../exchange/exchange.module';
import { FuturesSymbolsModule } from '../futures-symbols/futures-symbols.module';

@Module({
  imports: [ExchangeModule, FuturesSymbolsModule],
  providers: [PressureScanService, PressureScanGateway],
  controllers: [PressureScanController],
  exports: [PressureScanService, PressureScanGateway],
})
export class PressureScanModule {}
