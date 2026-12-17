import { z } from 'zod';

const amount = z.int().positive().max(1_000_000_000);
export const rewardConfig = z
  .object({
    kind: z.enum(['daily', 'once']),
    en: z.string().trim().min(1).max(90),
    zh: z.string().trim().min(1).max(90),
    descriptionEn: z.string().max(600),
    descriptionZh: z.string().max(600),
    image: z
      .string()
      .max(500)
      .regex(/^$|^\/[a-zA-Z0-9_/-][a-zA-Z0-9_./-]*\.(png|webp|jpe?g|avif)$/i)
      .refine((v) => !v.startsWith('//') && !v.includes('..')),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    offset: z.int().min(-720).max(840),
    amount,
    dailyCap: amount,
    totalCap: amount,
    sort: z.int().min(0).max(9999),
    expiry: z.enum(['today', 'days', 'fixed', 'forever']),
    days: z.int().min(1).max(3650),
    until: z.union([z.iso.datetime(), z.literal('')]),
  })
  .strict()
  .refine(
    (c) =>
      Date.parse(c.start) < Date.parse(c.end) &&
      c.dailyCap >= c.amount &&
      c.totalCap >= c.amount &&
      (c.expiry !== 'fixed' || Date.parse(c.until) >= Date.parse(c.end))
  );
export type RewardConfig = z.infer<typeof rewardConfig>;
export const rewardRef = z
  .object({ id: z.uuid(), revision: z.int().positive() })
  .strict();
export const rewardEdit = rewardRef.extend({ config: rewardConfig });
export type RewardStatus = 'draft' | 'active' | 'paused' | 'ended';
export type Reward = RewardConfig & {
  id: string;
  revision: number;
  status: RewardStatus;
  issued: number;
  today: number;
  claims: number;
  people: number;
  spent: number;
  expired: number;
  remaining: number;
};
export type Offer = {
  id: string;
  kind: RewardConfig['kind'];
  en: string;
  zh: string;
  descriptionEn: string;
  descriptionZh: string;
  image: string;
  amount: number;
  end: string;
  expiresAt: string | null;
  reset: string | null;
  state: 'claimed' | 'available' | 'empty' | 'tomorrow';
};
export type Rewards = {
  identity: 'login' | 'guest' | 'verify' | 'eligible';
  offers: Offer[];
  refreshAt: string | null;
};
export type Receipt = {
  id: string;
  title: string;
  amount: number;
  claimedAt: string;
  expiresAt: string | null;
  remaining: number;
  userId?: string;
};
