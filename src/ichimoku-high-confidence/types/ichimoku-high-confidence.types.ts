export interface IchimokuHighConfidenceSignal {
  symbol: string;
  price: number;
  interval: string;
  exchange: string;

  // Core Ichimoku values (from primary timeframe)
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
  chikou: number;

  // Multi-timeframe confirmations
  weeklyBreakout: boolean;
  dailyBreakout: boolean;
  fourHourBreakout: boolean;
  breakoutCount: number;

  // TK Cross
  tkCrossType: 'bullish' | 'bearish' | null;
  tkCrossBarsAgo: number;
  tkCrossPrice: number;

  // Cloud Touch
  priceDistanceToCloudBottomPct: number;
  wasAboveCloud: boolean;
  barsSinceAboveCloud: number | null;

  // Confirmation filters
  futureCloudGreen: boolean;
  futureCloudTop: number;
  futureCloudBottom: number;
  tenkanSlope: number;
  kijunSlope: number;
  chikouAbovePrice26: boolean;
  volumeRatio: number;
  cloudThicknessPct: number;

  // Scoring
  score: number;
  validity: 'STRONG' | 'MODERATE' | 'WEAK';
  validityReasons: string[];

  // Market data
  marketCap: number;
  volume24h: number;

  // Entry/Exit levels
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  riskRewardRatio: number;

  signal: 'BUY' | 'SELL';
  timestamp: string;
}

export interface IchimokuHighConfidenceScanParams {
  symbols?: string;
  limit?: number;
  exchange?: string;
  minScore?: number;
  minVolumeRatio?: number;
  requireFutureCloud?: boolean;
  requireChikouConfirm?: boolean;
  scanId?: string;
}

export interface IchimokuHighConfidenceScanResult {
  timestamp: string;
  exchange: string;
  totalScanned: number;
  matches: IchimokuHighConfidenceSignal[];
  summary: {
    strong: number;
    moderate: number;
    weak: number;
  };
}

export interface TimeframeAnalysis {
  interval: string;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
  price: number;
  priceAboveCloud: boolean;
  priceBelowCloud: boolean;
  tkCrossType: 'bullish' | 'bearish' | null;
  tkCrossBarsAgo: number;
  tkCrossPrice: number;
  futureCloudGreen: boolean;
  futureCloudTop: number;
  futureCloudBottom: number;
  tenkanSlope: number;
  kijunSlope: number;
  chikouAbovePrice26: boolean;
  volumeRatio: number;
  cloudThicknessPct: number;
  hasBreakout: boolean;
  priceDistanceToCloudBottomPct: number;
  wasAboveCloud: boolean;
  barsSinceAboveCloud: number | null;
  chikou: number;
}
