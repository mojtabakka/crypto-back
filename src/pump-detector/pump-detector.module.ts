import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ExchangeModule } from 'src/exchange/exchange.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { PumpDetectorController } from './pump-detector.controller';
import { PumpDetectorService } from './pump-detector.service';
import { PumpAlertEntity } from './entities/pump-alert.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([PumpAlertEntity]),
    ExchangeModule,
    FuturesSymbolsModule,
  ],
  controllers: [PumpDetectorController],
  providers: [PumpDetectorService],
  exports: [PumpDetectorService],
})
export class PumpDetectorModule {}
