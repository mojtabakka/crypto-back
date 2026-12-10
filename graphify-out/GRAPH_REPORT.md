# Graph Report - backend  (2026-11-11)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 1614 nodes · 4124 edges · 72 communities (53 shown, 19 thin omitted)
- Extraction: 93% EXTRACTED · 7% INFERRED · 0% AMBIGUOUS · INFERRED: 279 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `3ff159c0`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- TVLAnalysisResult
- ProtocolDataService
- MarketScannerService
- IchimokuScannerService
- VolumeProfileEntity
- ExchangeName
- NewListingsService
- package.json
- NewsService
- app.module.ts
- TelegramService
- SymbolOiLiveMonitorService
- WatchlistEntity
- futures-symbols.service.ts
- @nestjs/common
- ichimoku-oi-screener.service.ts
- dependencies
- ichimoku-breakout.service.ts
- LiquidationService
- BinanceService
- timeframe-market-analysis.ts
- ichimoku-chikou-pullback.service.ts
- .setJson
- CoinGlassService
- ichimoku-lagging-screener.service.ts
- ichimoku-tk-cross.service.ts
- ichimoku-cloud-bottom-touch.service.ts
- ichimoku-combined.service.ts
- exchange.service.ts
- ichimoku-base-conversion.service.ts
- compilerOptions
- market-signal.service.ts
- SignalResult
- ichimoku-lagging-span.service.ts
- volume-marketcap.service.ts
- market-scanner.service.ts
- funding-rate-screener.service.ts
- ExchangeService
- signal-detector.ts
- new-listings.service.ts
- market.service.ts
- market-analysis.ts
- FuturesSymbolsService
- .analyze
- BinanceKline
- scripts
- MarketController
- RedisService
- jest
- AppService
- MexcService
- eslint.config.mjs
- market.controller.ts
- pressure-scan.module.ts
- OkxService
- signal-score-engine.ts
- nest-cli.json
- main.ts
- IchimokuLaggingSignalEntity
- market-candle.mapper.ts
- funding-rate.mapper.ts
- open-interest.mapper.ts
- allowBuilds
- tsconfig.build.json
- news.module.ts
- symbol-oi-live-monitor.service.ts
- source-map-support@^0.5.21
- MarketModule
- SymbolOiLiveMonitorModule
- SymbolOiMonitorModule
- ToobitModule

## God Nodes (most connected - your core abstractions)
1. `@nestjs/common` - 127 edges
2. `MarketScannerService` - 41 edges
3. `FuturesSymbolsService` - 38 edges
4. `RedisService` - 36 edges
5. `IchimokuScannerService` - 29 edges
6. `BinanceKline` - 29 edges
7. `ProtocolDataService` - 28 edges
8. `ExchangeService` - 28 edges
9. `BinanceService` - 27 edges
10. `MultiExchangeKlineService` - 26 edges

## Surprising Connections (you probably didn't know these)
- `SignalDetector` --references--> `SignalCode`  [EXTRACTED]
  src/market/signals/signal-detector.ts → src/market/signals/signal-code.ts
- `MarketResponseDto` --references--> `SignalResult`  [EXTRACTED]
  src/market/dto/market-response.dto.ts → src/market/signals/signal-result.ts
- `MarketState` --references--> `SignalResult`  [EXTRACTED]
  src/market/signals/market-state.ts → src/market/signals/signal-result.ts
- `MarketResponseDto` --references--> `MarketState`  [EXTRACTED]
  src/market/dto/market-response.dto.ts → src/market/signals/market-state.ts
- `analyzeMarketSeries()` --calls--> `analyzeMarket()`  [EXTRACTED]
  src/market/signals/analyze-market-series.ts → src/market/signals/analyze-market.ts

## Import Cycles
- None detected.

## Communities (72 total, 19 thin omitted)

### Community 0 - "TVLAnalysisResult"
Cohesion: 0.06
Nodes (23): rxjs@^7.8.1, rxjs, TVLAnalysisController, TVLAnalysisModule, TVLAnalyzerService, TVLService, DefiLlamaProtocol, TVLAnalysisResult (+15 more)

### Community 1 - "ProtocolDataService"
Cohesion: 0.08
Nodes (23): ProtocolAnalysisController, ProtocolAnalysisModule, ProtocolAnalyzerService, makeDetail(), makeSeries(), makeTvlSeries(), CoinGeckoCoin, DefiLlamaFeesSummary (+15 more)

### Community 2 - "MarketScannerService"
Cohesion: 0.09
Nodes (4): FuturesSymbolsController, FuturesSymbolsResponse, MarketScannerController, MarketScannerService

### Community 3 - "IchimokuScannerService"
Cohesion: 0.09
Nodes (23): IchimokuScannerController, Candle, CloudPoint, FuturesSymbol, IchimokuScannerService, IchimokuSnapshot, INTERVAL_LOOKBACK_DAYS, SupportedExchange (+15 more)

### Community 4 - "VolumeProfileEntity"
Cohesion: 0.06
Nodes (5): VolumeProfileEntity, VolumeProfileController, VolumeProfileScannerController, VolumeProfileScannerService, VolumeProfileService

### Community 5 - "ExchangeName"
Cohesion: 0.07
Nodes (10): ExchangeName, FourFormulaScannerController, FourFormulaScannerService, FourFormulaScanParams, FourFormulaScanResult, FourFormulaSignal, LongShortDirection, LongShortSignalEntity (+2 more)

### Community 6 - "NewListingsService"
Cohesion: 0.07
Nodes (5): ListingStatus, NewListingEntity, NewListingsController, NewListingsService, NotificationGateway

### Community 7 - "package.json"
Cohesion: 0.06
Nodes (45): author, description, devDependencies, eslint@^9.18.0, eslint-config-prettier@^10.0.1, @eslint/eslintrc@^3.2.0, jest@^30.0.0, @nestjs/cli@^11.0.0 (+37 more)

### Community 8 - "NewsService"
Cohesion: 0.11
Nodes (16): @nestjs/swagger, NewsController, FeedSource, NewsService, mockParseURL, CryptoEventItem, CryptoEventResponse, CryptoNewsItem (+8 more)

### Community 9 - "app.module.ts"
Cohesion: 0.12
Nodes (15): MultiExchangeKlineModule, FourFormulaScannerModule, FuturesSymbolsModule, IchimokuBaseConversionModule, IchimokuBreakoutModule, IchimokuChikouPullbackModule, IchimokuCloudBottomTouchModule, IchimokuCombinedModule (+7 more)

### Community 10 - "TelegramService"
Cohesion: 0.09
Nodes (4): IchimokuCombinedSchedulerController, IchimokuCombinedSchedulerService, TelegramController, TelegramService

### Community 11 - "SymbolOiLiveMonitorService"
Cohesion: 0.10
Nodes (9): @nestjs/websockets@^11.2.3, @nestjs/websockets, SymbolOiLiveMonitorGateway, SymbolOiLiveMonitorService, LiveOIClassification, LiveOIDirection, LiveOIStatus, LiveOMonitorSubscribe (+1 more)

### Community 12 - "WatchlistEntity"
Cohesion: 0.10
Nodes (4): WatchlistEntity, WatchlistController, WatchlistModule, WatchlistService

### Community 13 - "futures-symbols.service.ts"
Cohesion: 0.13
Nodes (11): @nestjs/typeorm, typeorm, BinanceFinanceFuturesSymbol, BinanceFuturesSymbol, KlineEntity, KlineModule, VolumeProfileSignal, VolumeProfileModule (+3 more)

### Community 14 - "@nestjs/common"
Cohesion: 0.17
Nodes (9): @nestjs/axios, @nestjs/common, BinanceModule, BybitModule, ExchangeModule, LiquidationModule, MexcModule, OkxModule (+1 more)

### Community 15 - "ichimoku-oi-screener.service.ts"
Cohesion: 0.14
Nodes (11): SupportedExchange, IchimokuOiScreenerController, Candle, FuturesSymbolEntity, IchimokuOiScreenerService, INTERVAL_LOOKBACK_DAYS, FourFormulaSignal, IchimokuOIScanParams (+3 more)

### Community 16 - "dependencies"
Cohesion: 0.07
Nodes (30): dependencies, axios@^1.19.0, class-transformer@^0.5.1, mysql2@^3.24.2, @nestjs/axios@^4.0.1, @nestjs/common@^11.0.1, @nestjs/core@^11.0.1, @nestjs/platform-express@^11.0.1 (+22 more)

### Community 17 - "ichimoku-breakout.service.ts"
Cohesion: 0.14
Nodes (9): IchimokuBreakoutController, Candle, FuturesSymbol, IchimokuBreakoutService, INTERVAL_LOOKBACK_DAYS, SupportedExchange, IchimokuBreakoutScanParams, IchimokuBreakoutScanResult (+1 more)

### Community 18 - "LiquidationService"
Cohesion: 0.12
Nodes (7): @nestjs/testing@^11.0.1, @nestjs/testing, BinanceLiquidationEvent, LiquidationService, PersistedLiquidation, LiquidationDto, MarketService

### Community 19 - "BinanceService"
Cohesion: 0.14
Nodes (7): BinanceService, SymbolOiMonitorController, SymbolOiMonitorService, SymbolOIClassification, SymbolOIDirection, SymbolOIMonitorParams, SymbolOIStatus

### Community 20 - "timeframe-market-analysis.ts"
Cohesion: 0.17
Nodes (15): analyzeMarket(), analyzeMarketSeries(), MarketWindow, calculateMarketBias(), MarketSnapshot, calculateFundingScore(), calculateMarketScore(), calculateOpenInterestScore() (+7 more)

### Community 21 - "ichimoku-chikou-pullback.service.ts"
Cohesion: 0.15
Nodes (8): IchimokuChikouPullbackController, FuturesSymbol, IchimokuChikouPullbackService, INTERVAL_LOOKBACK_DAYS, SupportedExchange, IchimokuChikouPullbackScanParams, IchimokuChikouPullbackScanResult, IchimokuChikouPullbackSignal

### Community 23 - "CoinGlassService"
Cohesion: 0.14
Nodes (6): CoinGlassController, CoinGlassModule, CoinGlassScanResult, CoinGlassService, CoinGlassSignal, CoinGlassSymbolData

### Community 24 - "ichimoku-lagging-screener.service.ts"
Cohesion: 0.15
Nodes (10): IchimokuLaggingScreenerController, Candle, FuturesSymbolEntity, IchimokuLaggingScreenerService, INTERVAL_LOOKBACK_DAYS, FourFormulaSignal, IchimokuLaggingScanParams, IchimokuLaggingScanResult (+2 more)

### Community 25 - "ichimoku-tk-cross.service.ts"
Cohesion: 0.15
Nodes (8): IchimokuTkCrossController, FuturesSymbol, IchimokuTkCrossService, INTERVAL_LOOKBACK_DAYS, SupportedExchange, IchimokuTkCrossScanParams, IchimokuTkCrossScanResult, IchimokuTkCrossSignal

### Community 26 - "ichimoku-cloud-bottom-touch.service.ts"
Cohesion: 0.15
Nodes (8): IchimokuCloudBottomTouchController, FuturesSymbol, IchimokuCloudBottomTouchService, INTERVAL_LOOKBACK_DAYS, SupportedExchange, IchimokuCloudBottomTouchScanParams, IchimokuCloudBottomTouchScanResult, IchimokuCloudBottomTouchSignal

### Community 27 - "ichimoku-combined.service.ts"
Cohesion: 0.15
Nodes (8): IchimokuCombinedController, FuturesSymbol, IchimokuCombinedService, INTERVAL_LOOKBACK_DAYS, SupportedExchange, IchimokuCombinedScanParams, IchimokuCombinedScanResult, IchimokuCombinedSignal

### Community 28 - "exchange.service.ts"
Cohesion: 0.32
Nodes (9): axios, BybitTicker, calculateLiquidations(), findLatestFundingRate(), findLatestOpenInterest(), mapMarketSnapshots(), BinanceFundingRate, BinanceLiquidationOrder (+1 more)

### Community 29 - "ichimoku-base-conversion.service.ts"
Cohesion: 0.16
Nodes (8): IchimokuBaseConversionController, FuturesSymbol, IchimokuBaseConversionService, INTERVAL_LOOKBACK_DAYS, SupportedExchange, IchimokuBaseConversionScanParams, IchimokuBaseConversionScanResult, IchimokuBaseConversionSignal

### Community 30 - "compilerOptions"
Cohesion: 0.09
Nodes (22): compilerOptions, allowSyntheticDefaultImports, baseUrl, declaration, emitDecoratorMetadata, esModuleInterop, experimentalDecorators, forceConsistentCasingInFileNames (+14 more)

### Community 31 - "market-signal.service.ts"
Cohesion: 0.20
Nodes (7): MarketSignalController, MarketSignalService, MarketSnapshot, Timeframe, TimeframeWindow, TimeframeConfig, TimeframeWindowBuilder

### Community 32 - "SignalResult"
Cohesion: 0.19
Nodes (12): buildMarketEvents(), createEvent(), MarketEvent, MultiTimeframeAnalysis, Signal, TimeframeAnalysis, MultiTimeframeAnalyzer, getPrimarySignal() (+4 more)

### Community 33 - "ichimoku-lagging-span.service.ts"
Cohesion: 0.17
Nodes (8): IchimokuLaggingSpanController, FuturesSymbol, IchimokuLaggingSpanService, INTERVAL_LOOKBACK_DAYS, SupportedExchange, IchimokuLaggingSpanScanParams, IchimokuLaggingSpanScanResult, IchimokuLaggingSpanSignal

### Community 34 - "volume-marketcap.service.ts"
Cohesion: 0.14
Nodes (8): CoinGeckoMarketCoin, LongSqueezeAssessment, VolumeMarketCapMatch, VolumeMarketCapScanResult, VolumeMarketCapController, BinanceOpenInterest, BinancePremiumIndex, SupportedExchange

### Community 35 - "market-scanner.service.ts"
Cohesion: 0.14
Nodes (9): @nestjs/schedule, IchimokuCombinedSchedulerModule, PullbackResult, PullbackSignal, ReapproachSignal, ScannerResult, SymbolSignal, NotificationModule (+1 more)

### Community 36 - "funding-rate-screener.service.ts"
Cohesion: 0.19
Nodes (6): FundingRateScreenerController, FundingRateScreenerModule, FundingRateScreenerService, FundingRateScanParams, FundingRateScanResult, FundingRateSignal

### Community 37 - "ExchangeService"
Cohesion: 0.16
Nodes (3): ExchangeService, PressureScanController, PressureScanService

### Community 38 - "signal-detector.ts"
Cohesion: 0.21
Nodes (14): SignalCode, SIGNAL_REGISTRY, SignalDefinition, SignalLevel, detectHealthyBullish(), detectLongFlush(), detectLongPump(), detectLongWarning() (+6 more)

### Community 39 - "new-listings.service.ts"
Cohesion: 0.16
Nodes (4): FuturesSymbolEntity, NewListingsModule, TradingViewNewsItem, TradingViewNewsResponse

### Community 40 - "market.service.ts"
Cohesion: 0.26
Nodes (11): MarketChartData, MarketChartPoint, MarketRange, MarketResponseDto, MarketCandle, analyzeMarketWindow(), buildMarketSnapshots(), buildMarketStates() (+3 more)

### Community 41 - "market-analysis.ts"
Cohesion: 0.24
Nodes (7): BaseMarketAnalysis, MarketAnalysis, MarketBiasResult, MarketState, ScoreResult, SignalDetector, Movement

### Community 42 - "FuturesSymbolsService"
Cohesion: 0.25
Nodes (3): MultiExchangeKlineService, FuturesSymbolsService, VolumeMarketCapService

### Community 43 - ".analyze"
Cohesion: 0.23
Nodes (4): Positioning, ScoreNormalizer, LiquidationData, TimeframeAnalyzer

### Community 45 - "scripts"
Cohesion: 0.15
Nodes (13): scripts, build, format, lint, start, start:debug, start:dev, start:prod (+5 more)

### Community 48 - "jest"
Cohesion: 0.18
Nodes (11): jest, collectCoverageFrom, coverageDirectory, moduleFileExtensions, moduleNameMapper, rootDir, testEnvironment, testRegex (+3 more)

### Community 51 - "eslint.config.mjs"
Cohesion: 0.22
Nodes (8): @eslint/js@^9.18.0, eslint-plugin-prettier@^5.2.2, globals@^17.0.0, typescript-eslint@^8.20.0, @eslint/js, eslint-plugin-prettier, globals, typescript-eslint

### Community 52 - "market.controller.ts"
Cohesion: 0.28
Nodes (3): class-validator@^0.15.1, class-validator, MarketQueryDto

### Community 53 - "pressure-scan.module.ts"
Cohesion: 0.25
Nodes (4): MarketScannerModule, PressureScanModule, PressureScanResult, PressureSignal

### Community 55 - "signal-score-engine.ts"
Cohesion: 0.48
Nodes (6): applySignalAdjustment(), calculateSignalScore(), clamp(), getFundingScore(), getMovementScore(), SignalScoreResult

### Community 56 - "nest-cli.json"
Cohesion: 0.33
Nodes (5): collection, compilerOptions, deleteOutDir, $schema, sourceRoot

### Community 59 - "market-candle.mapper.ts"
Cohesion: 0.47
Nodes (3): MarketCandleDto, mapBinanceKlineToCandle(), getTimeRange()

### Community 62 - "allowBuilds"
Cohesion: 0.50
Nodes (3): allowBuilds, esbuild, unrs-resolver

### Community 63 - "tsconfig.build.json"
Cohesion: 0.50
Nodes (3): ./tsconfig.json, exclude, extends

## Knowledge Gaps
- **1 isolated node(s):** `./tsconfig.json`
  These have ≤1 connection - possible missing edges. (Counts symbols only; 378 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **19 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `@nestjs/common` connect `@nestjs/common` to `TVLAnalysisResult`, `ProtocolDataService`, `IchimokuScannerService`, `ExchangeName`, `package.json`, `NewsService`, `app.module.ts`, `SymbolOiLiveMonitorService`, `WatchlistEntity`, `futures-symbols.service.ts`, `ichimoku-oi-screener.service.ts`, `dependencies`, `ichimoku-breakout.service.ts`, `LiquidationService`, `BinanceService`, `ichimoku-chikou-pullback.service.ts`, `CoinGlassService`, `ichimoku-lagging-screener.service.ts`, `ichimoku-tk-cross.service.ts`, `ichimoku-cloud-bottom-touch.service.ts`, `ichimoku-combined.service.ts`, `exchange.service.ts`, `ichimoku-base-conversion.service.ts`, `market-signal.service.ts`, `ichimoku-lagging-span.service.ts`, `volume-marketcap.service.ts`, `market-scanner.service.ts`, `funding-rate-screener.service.ts`, `signal-detector.ts`, `new-listings.service.ts`, `market.service.ts`, `AppService`, `market.controller.ts`, `pressure-scan.module.ts`, `main.ts`, `news.module.ts`, `symbol-oi-live-monitor.service.ts`?**
  _High betweenness centrality (0.539) - this node is a cross-community bridge._
- **What connects `./tsconfig.json` to the rest of the system?**
  _1 weakly-connected nodes found - possible missing edges._
- **Should `TVLAnalysisResult` be split into smaller, more focused modules?**
  _Cohesion score 0.057318894697535476 - nodes in this community are weakly interconnected._
- **Why does `NewListingEntity` connect `NewListingsService` to `app.module.ts`, `new-listings.service.ts`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Should `ProtocolDataService` be split into smaller, more focused modules?**
  _Cohesion score 0.07740384615384616 - nodes in this community are weakly interconnected._
- **Why does `MarketScannerService` connect `MarketScannerService` to `market-scanner.service.ts`, `ExchangeName`, `NewListingsService`, `ExchangeService`, `@nestjs/common`, `pressure-scan.module.ts`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Should `MarketScannerService` be split into smaller, more focused modules?**
  _Cohesion score 0.08778424114225278 - nodes in this community are weakly interconnected._