import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ExchangeModule } from 'src/exchange/exchange.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { FundingExtremeScannerService } from './funding-extreme-scanner.service';
import { FundingExtremeScannerController } from './funding-extreme-scanner.controller';
import { FundingExtremeScannerGateway } from './funding-extreme-scanner.gateway';

@Module({
  imports: [HttpModule, ExchangeModule, FuturesSymbolsModule],
  providers: [FundingExtremeScannerService, FundingExtremeScannerGateway],
  controllers: [FundingExtremeScannerController],
  exports: [FundingExtremeScannerService, FundingExtremeScannerGateway],
})
export class FundingExtremeScannerModule {}
