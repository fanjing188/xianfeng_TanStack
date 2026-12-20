import type { TrafficRange } from './traffic-types';

export type GaSection<T> =
  | { status: 'empty' | 'unavailable' }
  | { status: 'ready' | 'partial'; rows: T[] };

export type GaSessionSource = {
  source: string;
  medium: string;
  landing: string;
  sessions: number;
};

export type GaReport = { range: TrafficRange; group?: string } & (
  | { status: 'not_configured' | 'invalid_group' | 'unavailable' }
  | { status: 'ready'; sessions: GaSection<GaSessionSource> }
);
