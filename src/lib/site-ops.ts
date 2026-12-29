import { z } from 'zod';

export const opsRevision = z.strictObject({
  revision: z.number().int().min(0).max(2147483646),
});
export const stepIds = [
  'brand',
  'login',
  'mail',
  'storage',
  'payment',
  'diagnose',
  'backup',
  'deploy',
  'domain',
  'submit',
  'review',
] as const;
export type Step = (typeof stepIds)[number];
export const stages: Step[][] = [
  ['brand', 'login', 'mail', 'storage', 'payment'],
  ['diagnose', 'backup'],
  ['deploy', 'domain'],
  ['submit', 'review'],
];
export const prerequisites: Partial<Record<Step, Step[]>> = {
  login: ['brand'],
  mail: ['brand'],
  storage: ['brand'],
  payment: ['brand'],
  diagnose: ['brand', 'login', 'mail', 'storage', 'payment'],
  backup: ['diagnose'],
  deploy: ['backup'],
  domain: ['deploy'],
  submit: ['domain'],
  review: ['submit'],
};
export const optionalSteps: Step[] = [
  'login',
  'mail',
  'storage',
  'payment',
  'submit',
  'review',
];
export const onboardingUpdate = opsRevision.extend({
  step: z.enum(stepIds),
  action: z.enum(['done', 'skip', 'restore']),
});
export type Decision = z.infer<typeof onboardingUpdate>;
export type Progress = {
  steps: Partial<Record<Step, 'done' | 'skip'>>;
  history: (Decision & { at: number })[];
};
export function blocked(progress: Progress, step: Step): Step | undefined {
  for (const id of prerequisites[step] ?? []) {
    const prior = blocked(progress, id);
    if (prior) return prior;
    if (!progress.steps[id]) return id;
  }
}
export function decide(progress: Progress, input: Decision): Progress {
  const { step, action } = input;
  if (
    action === 'restore'
      ? !progress.steps[step]
      : progress.steps[step] ||
        blocked(progress, step) ||
        (action === 'skip' && !optionalSteps.includes(step))
  )
    throw Error('invalid_step');
  const steps = { ...progress.steps };
  if (action === 'restore') delete steps[step];
  else steps[step] = action;
  return {
    steps,
    history: [{ ...input, at: Date.now() }, ...progress.history].slice(0, 100),
  };
}
export type ProviderReceipt = {
  state:
    | 'submitted'
    | 'received'
    | 'pending'
    | 'fetched'
    | 'missing'
    | 'failed'
    | 'retry'
    | 'blocked'
    | 'unknown'
    | 'off';
  code?: string;
  status?: number;
  submittedAt?: number;
  fetchedAt?: number;
  pages?: number;
  errors?: number;
  warnings?: number;
  indexed?: number;
  crawled?: number;
  clicks?: number;
  impressions?: number;
  observedAt?: number;
};
export type Provider = 'indexNow' | 'google' | 'bing';
export type Health = Record<
  'payment' | 'login' | 'mail' | 'storage' | 'domain',
  boolean | null
>;
export type Receipts = Partial<
  Record<Provider, ProviderReceipt & { attempts: number; next?: number }>
>;
export type Overview = {
  automatic: boolean;
  paused: boolean;
  health?: Health;
  count?: number;
  receipts: Receipts;
  history: { at: number; action: string; receipts: Receipts }[];
};
