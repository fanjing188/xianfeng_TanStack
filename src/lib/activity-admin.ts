import { z } from 'zod';

import type { Reward } from './rewards';

export const signupKeys = [
  'initial_credits_enabled',
  'initial_credits_amount',
  'initial_credits_valid_days',
  'initial_credits_description',
] as const;
export function signupValues(c: Record<string, string>) {
  return {
    initial_credits_enabled: c.initial_credits_enabled ?? 'false',
    initial_credits_amount: c.initial_credits_amount || '0',
    initial_credits_valid_days: c.initial_credits_valid_days || '0',
    initial_credits_description: c.initial_credits_description ?? '',
  };
}
const number = z
  .string()
  .regex(/^\d+$/)
  .refine((v) => Number(v) <= 2147483647);
export const signupSchema = z
  .object({
    initial_credits_enabled: z.enum(['true', 'false']),
    initial_credits_amount: number,
    initial_credits_valid_days: number.refine((v) => Number(v) <= 365000),
    initial_credits_description: z.string(),
  })
  .refine(
    (v) =>
      v.initial_credits_enabled === 'false' ||
      Number(v.initial_credits_amount) > 0
  );
export function campaignStatus(
  c: { status: string; start: string; end: string },
  now: number,
  total: boolean,
  daily: boolean
) {
  if (c.status === 'draft') return 'draft';
  if (c.status === 'ended' || Date.parse(c.end) <= now) return 'ended';
  if (c.status === 'paused') return 'paused';
  if (Date.parse(c.start) > now) return 'scheduled';
  return total ? 'cap' : daily ? 'day' : 'active';
}

export function rewardState(item: Reward, now: number) {
  return campaignStatus(
    item,
    now,
    item.totalCap - item.issued < item.amount,
    item.dailyCap - item.today < item.amount
  );
}
