import { z } from 'zod';

// This is a server-written snapshot, separate from user-supplied task options.
// No full URLs, query strings, referrers, reservation data or policy details.
export const taskPagePath = z
  .string()
  .max(191)
  .regex(/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/);
export const taskEntrySchema = z.strictObject({
  tool: z.string().regex(/^[a-z0-9_-]{1,96}$/i),
  page: taskPagePath.optional(),
  guest: z.enum(['trial', 'paid']).optional(),
  campaign: z
    .strictObject({
      id: z.string().regex(/^[\w-]{1,96}$/),
      name: z.string().trim().min(1).max(80),
    })
    .optional(),
});
export type TaskEntry = z.infer<typeof taskEntrySchema>;
export type PublicTaskEntry = Omit<TaskEntry, 'campaign'>;

export function readTaskEntry(parameters: string | null, withCampaign = false) {
  if (!parameters) return;
  try {
    const entry = taskEntrySchema.safeParse(JSON.parse(parameters)?.entry).data;
    if (!entry) return;
    const { campaign, ...origin } = entry;
    return withCampaign && origin.guest === 'trial' && campaign
      ? { ...origin, campaign }
      : origin;
  } catch {
    return;
  }
}
