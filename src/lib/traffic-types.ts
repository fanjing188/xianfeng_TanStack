export const rollingRanges = ['24h', '7d', '30d'] as const;
export type RollingRange = (typeof rollingRanges)[number];
export const trafficRanges = ['today', ...rollingRanges] as const;
export type TrafficRange = (typeof trafficRanges)[number];

export function utcDayStart(now: number) {
  return Math.floor(now / 86_400_000) * 86_400_000;
}
export type CrawlerStatus = '2xx' | '3xx' | '4xx' | '5xx';
export type TrafficClass =
  | 'human_engaged'
  | 'human_passive'
  | 'bot_search'
  | 'bot_ai'
  | 'bot_preview'
  | 'bot_automated'
  | 'suspected_bot';
export type TrafficTier = Exclude<
  TrafficClass,
  'bot_search' | 'bot_ai' | 'bot_preview'
>;
export type DwellBucket = 'none' | 'under_3s' | '3_15s' | '15_60s' | 'over_60s';
export type DeviceType = 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown';

export type TrafficBeaconPayload = {
  path: string;
  stage: 'load' | 'engage';
  dwellMs: number;
  visible: boolean;
  webdriver: boolean;
  outerZero: boolean;
  softwareWebgl: boolean;
  pointerMoved: boolean;
  scrolled: boolean;
  keyPressed: boolean;
  touched: boolean;
  businessAction?: string;
  noLanguages: boolean;
  hasChromeRuntime?: boolean;
  firstInteractionMs?: number | null;
  screenWidth?: number;
  screenHeight?: number;
  referrerHost?: string;
};

type TrafficCounts = {
  humanEngaged: number;
  humanPassive: number;
  botSearch: number;
  botAi: number;
  botPreview: number;
  botAutomated: number;
  suspectedBot: number;
};
type RangeResponse = { range: TrafficRange; since: string };
type PageCount = { pathGroup: string; requests: number };

/** Human requests by observed UTC hour. Both periods exclude the ongoing hour. */
export type TodayCoverage = {
  hours: number;
  currentHours: number;
  previousHours: number;
  previousHumans: Record<string, number>;
};

export type TrafficOverviewResponse = RangeResponse & {
  todayComparison?: TodayCoverage & { previous: TrafficCounts };
  totals: TrafficCounts & {
    requests: number;
    uniqueVisitors: number;
    humanTotal: number;
    botTotal: number;
    humanShare: number | null;
    engagedShare: number | null;
  };
  series: (TrafficCounts & { bucket: string })[];
  topPages: (PageCount & {
    humanTotal: number;
    humanEngaged: number;
    botSearch: number;
    botAi: number;
    botAutomated: number;
  })[];
  topCountries: {
    country: string;
    humanTotal: number;
    botTotal: number;
    requests: number;
  }[];
  topSources: {
    sourceHost: string;
    humanTotal: number;
    humanEngaged: number;
    botTotal: number;
  }[];
  devices: { deviceType: DeviceType; humanTotal: number; botTotal: number }[];
};

type BotFamilyCounts = {
  botFamily: string;
  requests: number;
  status2xx: number;
  status4xx: number;
  status5xx: number;
};

type BotFamilySummary = BotFamilyCounts & {
  status3xx: number;
  lastHour: string | null;
  llmsTxtHits: number;
};

export type TrafficBotsResponse = RangeResponse & {
  samplesSince: string;
  pageBots: (BotFamilyCounts & {
    pathGroup: string;
    status3xx: number;
    lastHour: string;
    trafficClass: 'bot_search' | 'bot_ai';
  })[];
  searchBots: (BotFamilySummary & { topPaths: string[] })[];
  aiBots: (BotFamilySummary & { llmsHits: number; topPaths: string[] })[];
  previewAndTools: BotFamilySummary[];
  automatedThreats: BotFamilySummary[];
  suspiciousNetworks: {
    networkHash: string;
    requests: number;
    avgScore: number;
    maxScore: number;
    asn: string;
    country: string;
    topReasons: string[];
    lastSeen: string;
    trafficClass: TrafficClass;
  }[];
};

export type TrafficFunnelResponse = RangeResponse & {
  steps: {
    totalRequests: number;
    humanVisitors: number;
    humanEngaged: number;
    guestTrials: number;
    signups: number;
    checkouts: number;
    paid: number;
  };
  bySource: {
    source: string;
    humanVisitors: number;
    humanEngaged: number;
    signups: number;
    paid: number;
  }[];
  byLanding: {
    pathGroup: string;
    humanVisitors: number;
    humanEngaged: number;
  }[];
};

export type TrafficSample = {
  id: string;
  networkHash: string;
  path: string;
  pathGroup: string;
  statusCode: number;
  trafficClass: TrafficClass;
  botFamily: string;
  score: number;
  reasons: string[];
  country: string;
  asn: string;
  sourceHost: string;
  utmSource: string;
  deviceType: DeviceType;
  jsVerified: boolean;
  humanEngaged: boolean;
  dwellBucket: DwellBucket;
  createdAt: string;
};
export type TrafficSamplesResponse = {
  items: TrafficSample[];
  total: number;
  page: number;
  pageSize: number;
};

export type CrawlerSamplesResponse = Omit<TrafficSamplesResponse, 'items'> & {
  asOf: string;
  items: Pick<
    TrafficSample,
    | 'id'
    | 'createdAt'
    | 'botFamily'
    | 'trafficClass'
    | 'pathGroup'
    | 'statusCode'
  >[];
};
