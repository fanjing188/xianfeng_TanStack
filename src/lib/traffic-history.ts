export type SearchDailyPoint = {
  day: string;
  clicks: number;
  impressions: number;
};

export type GaDailyPoint = { day: string; sessions: number };

export type SearchHistorySummary = {
  collectedAt: number;
  startDate: string;
  endDate: string;
  partial: boolean;
  rows: SearchDailyPoint[];
};

export type GaHistorySummary = {
  collectedAt: number;
  startDate: string;
  endDate: string;
  partial: boolean;
  rows: GaDailyPoint[];
};

export type TrafficHistoryReport =
  | {
      status: 'not_configured' | 'unavailable' | 'empty';
      provider: 'gsc' | 'ga4';
    }
  | { status: 'ok'; provider: 'gsc'; history: SearchHistorySummary }
  | { status: 'ok'; provider: 'ga4'; history: GaHistorySummary };
