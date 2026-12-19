export interface OiIncreasingSignal {
  symbol: string;
  price: number;
  oiStart: number;
  oiEnd: number;
  oiChangePct: number;
  timeframe: string;
}

export interface OiIncreasingScanResult {
  timestamp: string;
  timeframe: string;
  exchange: string;
  totalScanned: number;
  matches: OiIncreasingSignal[];
  cancelled?: boolean;
}

export interface OiIncreasingScanParams {
  timeframe?: '1h' | '4h' | string;
  limit?: number;
  exchange?: string;
  minChangePct?: number;
  scanId?: string;
}