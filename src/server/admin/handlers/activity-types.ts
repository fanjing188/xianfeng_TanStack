import { z } from 'zod';

import {
  activityTypeUsage,
  readActivityTypesRegistry,
  writeActivityTypesRegistry,
} from '@/core/activity-types';
import { AtomicGuardError } from '@/core/db/atomic';
import { getAllConfigs } from '@/modules/config/service';
import { signupActive } from '@/lib/activity-admin';
import {
  activityTypeCommandSchema,
  builtinActivityTypeId,
  builtinActivityTypes,
  isBuiltinActivityTypeId,
  type ActivityEngineAccess,
  type ActivityTypesReport,
} from '@/lib/activity-types';
import { respData, respErr } from '@/lib/resp';

import {
  activityEngineAccess,
  activityTypeEngineHeader,
  activityTypesCacheControl,
} from '../activity-type-access';
import type { AdminHandlerContext } from '../types';

const headers = { 'Cache-Control': activityTypesCacheControl };

async function report(
  engines: ActivityEngineAccess[]
): Promise<ActivityTypesReport> {
  const readable = new Set(
    engines.filter(({ canRead }) => canRead).map(({ key }) => key)
  );
  const [{ revision, items }, usage, signup] = await Promise.all([
    readActivityTypesRegistry(),
    activityTypeUsage(readable),
    readable.has('signup_bonus') ? getAllConfigs() : undefined,
  ]);
  if (signup)
    usage.set(builtinActivityTypeId('signup_bonus'), {
      usageCount: 1,
      activeUsageCount: Number(signupActive(signup, Date.now())),
    });
  return {
    revision,
    engines,
    items: [
      ...builtinActivityTypes,
      ...items.map((type) => ({
        ...type,
        builtin: false,
        riskCapable: engines.some(
          ({ key, riskCapable }) => key === type.engine && riskCapable
        ),
        usageCount: 0,
        activeUsageCount: 0,
      })),
    ]
      .filter(({ engine }) => readable.has(engine))
      .map((type) => ({ ...type, ...usage.get(type.id) })),
  };
}

const deny = () => respErr('Forbidden', { status: 403, headers });
const conflict = (message: string) =>
  respErr(message, { status: 409, headers });

export async function read({ actor }: AdminHandlerContext) {
  const engines = activityEngineAccess(actor);
  if (!engines.some(({ canRead }) => canRead)) return deny();
  return respData(await report(engines), { headers });
}

export async function write({ request, actor }: AdminHandlerContext) {
  const engines = activityEngineAccess(actor);
  if (!engines.some(({ canWrite }) => canWrite)) return deny();
  const input = await request.json();
  if (typeof input?.id === 'string' && isBuiltinActivityTypeId(input.id))
    return conflict('activity_type_builtin');
  const command = activityTypeCommandSchema.parse(input);
  const current = await readActivityTypesRegistry();
  const engine =
    command.action === 'create'
      ? command.type.engine
      : current.items.find(({ id }) => id === command.id)?.engine;
  if (!engine) return conflict('activity_type_not_found');
  if (!engines.some(({ key, canWrite }) => key === engine && canWrite))
    return deny();

  try {
    await writeActivityTypesRegistry(command, current);
  } catch (error) {
    if (error instanceof AtomicGuardError) return conflict(error.message);
    if (error instanceof z.ZodError)
      return respErr('Invalid activity type defaults', {
        status: 400,
        headers,
      });
    throw error;
  }
  return respData(await report(engines), {
    headers: { ...headers, [activityTypeEngineHeader]: engine },
  });
}
