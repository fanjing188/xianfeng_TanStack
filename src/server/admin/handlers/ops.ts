import { z } from 'zod';

import { AtomicGuardError } from '@/core/db/atomic';
import { readState, saveState } from '@/modules/site-ops/service';
import { respData, respErr, respOk } from '@/lib/resp';
import { decide, onboardingUpdate, type Progress } from '@/lib/site-ops';

import { overview, runOps, type Action } from '../../ops/run';
import type { AdminHandlerContext } from '../types';

const opsActionInput = z.object({
  revision: z.number().int().nonnegative(),
  automatic: z.boolean().optional(),
});

export function opsHandler(
  action: Action | 'read' | 'onboarding.read' | 'onboarding.write'
) {
  return async ({ request }: AdminHandlerContext) => {
    try {
      if (action === 'onboarding.read' || action === 'onboarding.write') {
        const row = await readState('onboarding');
        const progress: Progress = row
          ? JSON.parse(row.data)
          : { steps: {}, history: [] };
        const revision = row?.revision ?? 0;
        if (action === 'onboarding.read')
          return respData({ ...progress, revision });
        const input = onboardingUpdate.parse(await request.json());
        if (input.revision !== revision)
          return respErr('ops_conflict', { status: 409 });
        const next = decide(progress, input);
        await saveState('onboarding', revision, next);
      } else if (action === 'read') {
        const { revision, data, busy } = await overview();
        return respData({ ...data, revision, busy });
      } else {
        const { revision, automatic } = opsActionInput.parse(
          await request.json()
        );
        await runOps(action, revision, automatic);
      }
      return respOk();
    } catch (error) {
      if (error instanceof z.ZodError || error instanceof SyntaxError)
        return respErr('invalid_input', { status: 400 });
      if (error instanceof AtomicGuardError)
        return respErr('ops_conflict', { status: 409 });
      if (error instanceof Error && error.message === 'invalid_step')
        return respErr('invalid_step', { status: 409 });
      return respErr('ops_unavailable', { status: 503 });
    }
  };
}
