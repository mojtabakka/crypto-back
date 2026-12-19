import { Module } from '@nestjs/common';
import { ExchangeModule } from 'src/exchange/exchange.module';
import { NotificationModule } from 'src/notification/notification.module';
import { OiIncreasingScreenerService } from './oi-increasing-screener.service';
import { OiIncreasingScreenerController } from './oi-increasing-screener.controller';
import { OiIncreasingScreenerGateway } from './oi-increasing-screener.gateway';

@Module({
  imports: [ExchangeModule, NotificationModule],
  providers: [OiIncreasingScreenerService, OiIncreasingScreenerGateway],
  controllers: [OiIncreasingScreenerController],
  exports: [OiIncreasingScreenerService, OiIncreasingScreenerGateway],
})
export class OiIncreasingScreenerModule {}