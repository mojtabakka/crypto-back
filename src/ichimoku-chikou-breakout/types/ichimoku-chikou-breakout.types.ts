export type ChikouBreakDirection = 'BULLISH' | 'BEARISH';

export interface IchimokuChikouBreakoutSignal {
  symbol: string;
  timeframe: string;
  direction: ChikouBreakDirection;
  price: number;
  chikouValue: number;
  crossPrice: number;
  crossCandleHigh: number;
  crossCandleLow: number;
  crossTime: number;
  crossCandleTime: number;
  crossIndex: number;
  barsAgo: number;
  stillActive: boolean;
}

export interface IchimokuChikouBreakoutScanResult {
  timestamp: string;
  intervals: string[];
  exchange: string;
  totalScanned: number;
  matches: IchimokuChikouBreakoutSignal[];
}

export interface IchimokuChikouBreakoutScanParams {
  symbols?: string;
  limit?: number;
  intervals?: string;
  interval?: string;
  exchange?: string;
  direction?: string;
  maxBarsAgo?: number;
  scanId?: string;
}

export interface ChikouWatchItem {
  id: string;
  symbol: string;
  timeframe: string;
  direction: ChikouBreakDirection;
  boxHigh: number;
  boxLow: number;
  crossCandleTime: number;
  exchange: string;
  savedAt: number;
  triggered: boolean;
  triggeredAt?: number;
  triggeredPrice?: number;
  triggeredCandleHigh?: number;
  triggeredCandleLow?: number;
}

export interface ChikouWatchAlert {
  id: string;
  symbol: string;
  timeframe: string;
  direction: ChikouBreakDirection;
  boxHigh: number;
  boxLow: number;
  price: number;
  candleHigh: number;
  candleLow: number;
  candleTime: number;
  triggeredAt: number;
  message: string;
}

export interface ChikouWatchLog {
  id: string;
  at: number;
  manual: boolean;
  pending: number;
  triggered: number;
  message: string;
}

export interface ChikouWatchState {
  items: ChikouWatchItem[];
  alerts: ChikouWatchAlert[];
  logs: ChikouWatchLog[];
  lastCheckAt: number | null;
  checking: boolean;
  enabled: boolean;
  intervalMs: number;
}
