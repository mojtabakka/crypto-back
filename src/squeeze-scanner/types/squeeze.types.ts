export interface SqueezeScanParams {
  symbols?: string;
  limit?: number;
  exchange?: string;
  minAbsFundingPct?: number;
  minPriceChangePct?: number;
  side?: 'ALL' | 'LONG' | 'SHORT';
  scanId?: string;
}

export interface SqueezeSignal {
  symbol: string;
  price: number;
  fundingRate: number;
  fundingRatePct: number;
  priceChange24h: number;
  type: 'LONG_SQUEEZE' | 'SHORT_SQUEEZE';
  score: number;
  nextFundingTime: number | null;
}

export interface SqueezeScanResult {
  timestamp: string;
  exchange: string;
  minAbsFundingPct: number;
  minPriceChangePct: number;
  side: 'ALL' | 'LONG' | 'SHORT';
  totalScanned: number;
  matches: SqueezeSignal[];
  cancelled: boolean;
}