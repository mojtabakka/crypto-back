export interface IchimokuCandle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface IchimokuValues {
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  chikou: number;
}

export interface IchimokuConditions {
  priceAboveCloud: boolean;
  tenkanAboveKijun: boolean;
  chikouAbovePrice26: boolean;
  chikouClean: boolean;
  breakoutCandleClosed: boolean;
}

export interface IchimokuSignal {
  symbol: string;
  price: number;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  chikou: number;
  signal: 'BUY' | 'NEUTRAL';
  conditions: IchimokuConditions;
  cloudTop: number;
  cloudBottom: number;
}

export interface IchimokuScanResult {
  timestamp: string;
  interval: string;
  exchange: string;
  totalScanned: number;
  matches: IchimokuSignal[];
}

export interface IchimokuScanParams {
  symbols?: string;
  limit?: number;
  interval?: string;
  exchange?: string;
  scanId?: string;
}

export interface IchimokuNearCloudBottomSignal {
  symbol: string;
  price: number;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
  distanceToCloudBottomPct: number;
  position: 'ABOVE_CLOUD' | 'INSIDE_CLOUD' | 'BELOW_CLOUD';
  signal: 'NEAR_CLOUD_BOTTOM';
}

export interface IchimokuNearCloudBottomScanResult {
  timestamp: string;
  interval: string;
  exchange: string;
  thresholdPct: number;
  totalScanned: number;
  matches: IchimokuNearCloudBottomSignal[];
}

export interface IchimokuNearCloudBottomScanParams {
  symbols?: string;
  limit?: number;
  interval?: string;
  exchange?: string;
  thresholdPct?: number;
}

export interface IchimokuThickCloudPullbackSignal {
  symbol: string;
  price: number;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
  cloudThicknessPct: number;
  /** BULLISH: broke above the cloud earlier and pulled back down. BEARISH: broke below and pulled back up. */
  direction: 'BULLISH' | 'BEARISH';
  cloudEdge: 'TOP' | 'BOTTOM';
  breakoutBarsAgo: number;
  breakoutPrice: number;
  pullbackTouchType:
    | 'CLOSE_ABOVE_BOTTOM'
    | 'CLOSE_BELOW_TOP'
    | 'WICK_TOUCH'
    | 'INSIDE_NEAR_BOTTOM'
    | 'INSIDE_NEAR_TOP';
  distanceToCloudEdgePct: number;
  signal: 'THICK_CLOUD_PULLBACK';
}

export interface IchimokuThickCloudPullbackScanResult {
  timestamp: string;
  interval: string;
  exchange: string;
  minCloudThicknessPct: number;
  touchTolerancePct: number;
  totalScanned: number;
  matches: IchimokuThickCloudPullbackSignal[];
}

export interface IchimokuKumoTwistSignal {
  symbol: string;
  price: number;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
  twistBarsFromCurrent: number; // negative = in past cloud bars relative to current index, positive = ahead in series
  twistCloudMid: number;
  twistThicknessPct: number;
  twistLocation: 'ABOVE_PRICE' | 'BELOW_PRICE';
  maxThicknessNearTwistPct: number;
  signal: 'KUMO_TWIST';
}

export interface IchimokuKumoTwistScanResult {
  timestamp: string;
  interval: string;
  exchange: string;
  lookbackBars: number;
  totalScanned: number;
  matches: IchimokuKumoTwistSignal[];
}

export interface IchimokuKumoTwistScanParams {
  symbols?: string;
  limit?: number;
  interval?: string;
  exchange?: string;
  lookbackBars?: number;
}

export interface IchimokuThickCloudPullbackScanParams {
  symbols?: string;
  limit?: number;
  interval?: string;
  exchange?: string;
  minCloudThicknessPct?: number;
  touchTolerancePct?: number;
  breakoutLookbackBars?: number;
  scanId?: string;
}
