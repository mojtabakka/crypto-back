import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ExchangeModule } from 'src/exchange/exchange.module';
import { FuturesSymbolsModule } from 'src/futures-symbols/futures-symbols.module';
import { LiquidationModule } from 'src/liquidation/liquidation.module';
import { NotificationModule } from 'src/notification/notification.module';
import { SafeSellController } from './safe-sell.controller';
import { SafeSellService } from './safe-sell.service';
import { SafeSellSignalEntity } from './entities/safe-sell-signal.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([SafeSellSignalEntity]),
    ExchangeModule,
    FuturesSymbolsModule,
    LiquidationModule,
    NotificationModule,
  ],
  controllers: [SafeSellController],
  providers: [SafeSellService],
  exports: [SafeSellService],
})
export class SafeSellModule {}
