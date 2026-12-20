import { z } from 'zod';

import { signupActive } from './activity-admin';

const hour = 3_600_000;
const instant = z.iso.datetime({ offset: true });

function timestamp(value: string) {
  return instant.safeParse(value).success ? Date.parse(value) : NaN;
}

export function activityTiming(state: string, end: string, now: number) {
  const remaining = timestamp(end) - now;
  const archived = state === 'ended' || remaining <= 0;
  let warning: 24 | 72 | null = null;
  if (!archived && state !== 'draft' && state !== 'disabled') {
    if (remaining <= 24 * hour) warning = 24;
    else if (remaining <= 72 * hour) warning = 72;
  }
  return { archived, warning };
}

export function signupTiming(config: Record<string, string>, now: number) {
  const start = config.initial_credits_start ?? '';
  const end = config.initial_credits_end ?? '';
  const startTime = timestamp(start);
  const state = signupActive(config, now)
    ? 'enabled'
    : startTime > now && signupActive(config, startTime)
      ? 'scheduled'
      : 'disabled';
  const timing = activityTiming(state, end, now);
  return {
    start,
    end,
    state: timing.archived ? ('ended' as const) : state,
    ...timing,
  };
}
