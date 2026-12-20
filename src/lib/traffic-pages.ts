import type { TrafficRange } from './traffic-types';

type TrafficPageCounts = {
  requests: number;
  humanTotal: number;
  humanEngaged: number;
  botSearch: number;
  botAi: number;
  other: number;
};

export type TrafficPagesResponse = {
  range: TrafficRange;
  /** Inclusive UTC hour bucket at the start of the window. */
  since: string;
  /** All observed path groups in the window, regardless of filter. */
  pages: ({ pathGroup: string } & TrafficPageCounts)[];
  /** Observed UTC hours; pathGroup is '*' if unfiltered. */
  hours: ({
    bucket: string;
    humanVisitors: number;
    pathGroup: string;
  } & TrafficPageCounts)[];
  /** Top 200 by requests in the selected scope; '' means no attributed source. */
  sources: ({ sourceHost: string } & TrafficPageCounts)[];
  sourcesTruncated: boolean;
  /** Positive human request totals per UTC hour for the returned sources only. */
  channelHours: { bucket: string; sourceHost: string; humanTotal: number }[];
};
