import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ExchangeModule } from 'src/exchange/exchange.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { DumpDetectorController } from './dump-detector.controller';
import { DumpDetectorService } from './dump-detector.service';
import { DumpAlertEntity } from './entities/dump-alert.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([DumpAlertEntity]),
    ExchangeModule,
    FuturesSymbolsModule,
  ],
  controllers: [DumpDetectorController],
  providers: [DumpDetectorService],
  exports: [DumpDetectorService],
})
export class DumpDetectorModule {}
