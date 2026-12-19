export interface FundingExtremeScanParams {
  symbols?: string;
  limit?: number;
  exchange?: string;
  minAbsPct?: number;
  side?: 'ALL' | 'HIGH' | 'LOW';
  scanId?: string;
}

export interface FundingExtremeSignal {
  symbol: string;
  price: number;
  fundingRate: number;
  fundingRatePct: number;
  direction: 'HIGH' | 'LOW';
  nextFundingTime: number | null;
  score: number;
}

export interface FundingExtremeScanResult {
  timestamp: string;
  exchange: string;
  minAbsPct: number;
  side: 'ALL' | 'HIGH' | 'LOW';
  totalScanned: number;
  matches: FundingExtremeSignal[];
  cancelled: boolean;
}
