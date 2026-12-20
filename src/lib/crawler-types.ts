export type CrawlerEvent = {
  id: string;
  observedAt: string;
  host: string;
  safePath: string;
  hasQuery: number;
  kind: string;
  family: string;
  proof: string;
  method: string;
  statusCode: number;
  durationMs: number | null;
  isHtml: number;
};

export type CrawlerEventsResponse = {
  enabled: boolean;
  dropped: number;
  failed: number;
  lastSuccess: string | null;
  startedAt: string;
  host: string;
  asOf: string;
  since: string;
  items: CrawlerEvent[];
  total: number;
  page: number;
  pageSize: number;
  metrics: {
    count: number;
    last: number | null;
    medianMs: number | null;
    truncated: boolean;
  } | null;
  releases: {
    at: string;
    path: string;
    kind: string;
    revision: string;
    first: number | null;
    first200: number | null;
    waitMs: number | null;
    state: string;
  }[];
};
