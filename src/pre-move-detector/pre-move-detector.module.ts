import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ExchangeModule } from 'src/exchange/exchange.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { LiquidationModule } from 'src/liquidation/liquidation.module';
import { PreMoveDetectorController } from './pre-move-detector.controller';
import { PreMoveDetectorService } from './pre-move-detector.service';
import { PreMoveSignalEntity } from './entities/pre-move-signal.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([PreMoveSignalEntity]),
    ExchangeModule,
    FuturesSymbolsModule,
    LiquidationModule,
  ],
  controllers: [PreMoveDetectorController],
  providers: [PreMoveDetectorService],
  exports: [PreMoveDetectorService],
})
export class PreMoveDetectorModule {}
