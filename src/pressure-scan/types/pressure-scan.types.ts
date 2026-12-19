export interface PressureScanParams {
  limit?: number;
  exchange?: string;
  scanId?: string;
}

export interface PressureSignal {
  symbol: string;
  signal: 'BUYING_PRESSURE' | 'SELLING_PRESSURE' | 'SHORT_SQUEEZE' | 'LONG_OVERLOADED';
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  reason: string;
  price: number;
  priceChange1h: number;
  priceChange24h: number;
  oiChange1h: number;
  oiChange24h: number;
  volume1h: number;
  volume24h: number;
  fundingRate: number | null;
  score: number;
}

export interface PressureScanResult {
  timestamp: string;
  totalScanned: number;
  signals: PressureSignal[];
  cancelled: boolean;
}