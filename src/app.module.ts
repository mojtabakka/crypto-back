import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { databaseConfig } from './config/database.config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MarketModule } from './market/market.module';
import { MarketDataModule } from './market-data/market-data.module';
import { ExchangeModule } from './exchange/exchange.module';
import { MultiExchangeKlineModule } from './exchange/multi-exchange-kline.module';
import { LiquidationModule } from './liquidation/liquidation.module';
import { MarketSignalModule } from './market-signal/market-signal.module';
import { MarketScannerModule } from './market-scanner/market-scanner.module';
import { RedisModule } from './redis/redis.module';
import { NewsModule } from './news/news.module';
import { FuturesSymbolsModule } from './futures-symbols/futures-symbols.module';
import { WatchlistModule } from './watchlist/watchlist.module';
import { LogsModule } from './logs/logs.module';
import { EventsModule } from './events/events.module';
import { NotificationModule } from './notification/notification.module';
import { KlineModule } from './kline/kline.module';
import { ChartLayoutModule } from './chart-layout/chart-layout.module';
import { VolumeProfileModule } from './volume-profile/volume-profile.module';
import { VolumeProfileScannerModule } from './volume-profile/volume-profile-scanner.module';
import { NewListingsModule } from './new-listings/new-listings.module';
import { TVLAnalysisModule } from './tvl-analysis/tvl-analysis.module';
import { TVLValidationModule } from './tvl-validation/tvl-validation.module';
import { ProtocolAnalysisModule } from './protocol-analysis/protocol-analysis.module';
import { CoinGlassModule } from './coinglass/coinglass.module';
import { PressureScanModule } from './pressure-scan/pressure-scan.module';
import { VolumeMarketCapModule } from './volume-marketcap/volume-marketcap.module';
import { IchimokuScannerModule } from './ichimoku-scanner/ichimoku.module';
import { IchimokuLaggingSpanModule } from './ichimoku-lagging-span/ichimoku-lagging-span.module';
import { IchimokuChikouBreakoutModule } from './ichimoku-chikou-breakout/ichimoku-chikou-breakout.module';
import { IchimokuCombinedModule } from './ichimoku-combined/ichimoku-combined.module';
import { IchimokuCombinedSchedulerModule } from './ichimoku-combined-scheduler/ichimoku-combined-scheduler.module';
import { IchimokuBaseConversionModule } from './ichimoku-base-conversion/ichimoku-base-conversion.module';
import { IchimokuChikouPullbackModule } from './ichimoku-chikou-pullback/ichimoku-chikou-pullback.module';
import { IchimokuCloudPullbackModule } from './ichimoku-cloud-pullback/ichimoku-cloud-pullback.module';
import { IchimokuHighConfidenceModule } from './ichimoku-high-confidence/ichimoku-high-confidence.module';
import { IchimokuOiScreenerModule } from './ichimoku-oi-screener/ichimoku-oi-screener.module';
import { IchimokuCloudBottomTouchModule } from './ichimoku-cloud-bottom-touch/ichimoku-cloud-bottom-touch.module';
import { IchimokuBreakoutModule } from './ichimoku-breakout/ichimoku-breakout.module';
import { IchimokuBullishScanModule } from './ichimoku-bullish-scan/ichimoku-bullish-scan.module';
import { IchimokuBullishBreakoutModule } from './ichimoku-bullish-breakout/ichimoku-bullish-breakout.module';
import { IchimokuTkCrossModule } from './ichimoku-tk-cross/ichimoku-tk-cross.module';
import { FourFormulaScannerModule } from './four-formula-scanner/four-formula-scanner.module';
import { SymbolOiLiveMonitorModule } from './symbol-oi-live-monitor/symbol-oi-live-monitor.module';
import { FundingRateScreenerModule } from './funding-rate-screener/funding-rate-screener.module';
import { FundingExtremeScannerModule } from './funding-extreme-scanner/funding-extreme-scanner.module';
import { SqueezeScannerModule } from './squeeze-scanner/squeeze-scanner.module';
import { OiIncreasingScreenerModule } from './oi-increasing-screener/oi-increasing-screener.module';
import { IchimokuLaggingScreenerModule } from './ichimoku-lagging-screener/ichimoku-lagging-screener.module';
import { OpenInterestHistoryModule } from './open-interest-history/open-interest-history.module';
import { PumpDetectorModule } from './pump-detector/pump-detector.module';
import { DumpDetectorModule } from './dump-detector/dump-detector.module';
import { PreMoveDetectorModule } from './pre-move-detector/pre-move-detector.module';
import { SafeSellModule } from './safe-sell/safe-sell.module';

@Module({
  imports: [
    TypeOrmModule.forRoot(databaseConfig),
    ScheduleModule.forRoot(),
    RedisModule,
    MarketModule,
    MarketDataModule,
    ExchangeModule,
    MultiExchangeKlineModule,
    LiquidationModule,
    MarketSignalModule,
    MarketScannerModule,
    NewsModule,
    FuturesSymbolsModule,
    WatchlistModule,
    LogsModule,
    EventsModule,
    NotificationModule,
    KlineModule,
    ChartLayoutModule,
    VolumeProfileModule,
    VolumeProfileScannerModule,
    NewListingsModule,
    TVLAnalysisModule,
    TVLValidationModule,
    ProtocolAnalysisModule,
    CoinGlassModule,
    PressureScanModule,
    VolumeMarketCapModule,
    IchimokuScannerModule,
    IchimokuLaggingSpanModule,
    IchimokuChikouBreakoutModule,
    IchimokuCombinedModule,
    IchimokuCombinedSchedulerModule,
    IchimokuBaseConversionModule,
    IchimokuChikouPullbackModule,
    IchimokuCloudPullbackModule,
    IchimokuHighConfidenceModule,
    IchimokuOiScreenerModule,
    SymbolOiLiveMonitorModule,
    OpenInterestHistoryModule,
    FundingRateScreenerModule,
    FundingExtremeScannerModule,
    SqueezeScannerModule,
    OiIncreasingScreenerModule,
    IchimokuLaggingScreenerModule,
    IchimokuCloudBottomTouchModule,
    IchimokuBreakoutModule,
    IchimokuTkCrossModule,
    FourFormulaScannerModule,
    IchimokuBullishScanModule,
    IchimokuBullishBreakoutModule,
    PumpDetectorModule,
    DumpDetectorModule,
    PreMoveDetectorModule,
    SafeSellModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
