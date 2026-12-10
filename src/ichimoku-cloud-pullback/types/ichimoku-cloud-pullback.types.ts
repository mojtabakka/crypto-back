export type PullbackType = 'CLOUD_TOP' | 'INSIDE_CLOUD' | 'CLOUD_BOTTOM';

export interface IchimokuCloudPullbackSignal {
  symbol: string;
  price: number;
  tenkan: number;
  kijun: number;
  spanA: number;
  spanB: number;
  cloudTop: number;
  cloudBottom: number;
  pullbackType: PullbackType;
  priceDistanceToCloudPct: number;
  wasAboveCloud: boolean;
  barsSinceAboveCloud: number | null;
  barsSincePullback: number;
  bounceProbabilityPct: number;
  signal: 'BUY';
  score: number;
  volumeRatio: number;
  marketCap: number;
  volume24h: number;
}

export interface IchimokuCloudPullbackScanResult {
  timestamp: string;
  interval: string;
  exchange: string;
  totalScanned: number;
  matches: IchimokuCloudPullbackSignal[];
}

export interface IchimokuCloudPullbackScanParams {
  symbols?: string;
  limit?: number;
  interval?: string;
  exchange?: string;
  scanId?: string;
}
