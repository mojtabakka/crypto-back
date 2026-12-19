export type CryptoEventType =
  | 'LISTING'
  | 'DELISTING'
  | 'UNLOCK'
  | 'MAINNET'
  | 'UPGRADE'
  | 'AIRDROP'
  | 'OTHER';

export interface CryptoEvent {
  id: string;
  symbol: string | null;
  title: string;
  type: CryptoEventType;
  /** Event start in milliseconds. */
  date: number;
  dateEnd: number | null;
  source: string;
  url: string | null;
  impact: number | null;
  description: string | null;
}

export interface UpcomingEventsResult {
  events: CryptoEvent[];
  total: number;
  days: number;
  sources: string[];
  warnings: string[];
}

export interface UpcomingEventsQuery {
  days?: number;
  limit?: number;
  type?: string;
  symbol?: string;
}
