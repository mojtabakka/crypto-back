import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { SqueezeScannerService } from './squeeze-scanner.service';
import { SqueezeScannerController } from './squeeze-scanner.controller';
import { SqueezeScannerGateway } from './squeeze-scanner.gateway';

@Module({
  imports: [HttpModule, FuturesSymbolsModule],
  providers: [SqueezeScannerService, SqueezeScannerGateway],
  controllers: [SqueezeScannerController],
  exports: [SqueezeScannerService, SqueezeScannerGateway],
})
export class SqueezeScannerModule {}