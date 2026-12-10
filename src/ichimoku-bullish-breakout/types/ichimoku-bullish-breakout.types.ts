export interface IchimokuBullishBreakoutSignal {
  symbol: string;
  price: number;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
  futureCloudTop: number;
  futureCloudBottom: number;
  chikouValue: number;
  tkCrossBarsAgo: number;
  chikouBarsAgo: number;
  signal: 'BUY';
  strength: 'STRONG' | 'NORMAL';
  marketCap: number;
  volume24h: number;
}

export interface IchimokuBullishBreakoutScanResult {
  timestamp: string;
  interval: string;
  exchange: string;
  totalScanned: number;
  matches: IchimokuBullishBreakoutSignal[];
}

export interface IchimokuBullishBreakoutScanParams {
  symbols?: string;
  limit?: number;
  interval?: string;
  exchange?: string;
  minVolumeRatio?: number;
}
