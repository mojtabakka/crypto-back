import { Module } from '@nestjs/common';
import { ExchangeModule } from 'src/exchange/exchange.module';
import { FundingRateScreenerService } from './funding-rate-screener.service';
import { FundingRateScreenerController } from './funding-rate-screener.controller';

@Module({
  imports: [ExchangeModule],
  providers: [FundingRateScreenerService],
  controllers: [FundingRateScreenerController],
  exports: [FundingRateScreenerService],
})
export class FundingRateScreenerModule {}
