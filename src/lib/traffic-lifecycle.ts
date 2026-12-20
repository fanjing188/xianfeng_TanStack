export const lifecycleDays = [7, 14, 28, 56] as const;
export type LifecycleDays = (typeof lifecycleDays)[number];
export type LifecycleRow = {
  pathGroup: string;
  firstHour: string;
  until: string;
  complete: boolean;
  firstHuman: string | null;
  firstSearch: string | null;
  firstAi: string | null;
  humanTotal: number;
  humanEngaged: number;
  requests: number;
  botSearch: number;
  botAi: number;
  searchReferrals: number;
  aiReferrals: number;
  topSource: string | null;
};
export type PageLifecycle = {
  days: LifecycleDays;
  asOf: string;
  rows: LifecycleRow[];
};
