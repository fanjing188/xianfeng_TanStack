import { capabilities } from '@/product/capabilities';

import { matchPermission } from '@/core/auth/rbac';
import {
  activityEngines,
  type ActivityEngineDefinition,
} from '@/config/activity-engines';
import type { ActivityEngineAccess } from '@/lib/activity-types';

import type { AdminActor } from './types';

export const activityTypesCacheControl = 'private, no-store';
export const activityTypeEngineHeader = 'X-Activity-Type-Engine';

export function activityEngineAccess(
  actor: AdminActor
): ActivityEngineAccess[] {
  const has = (permission: string) =>
    matchPermission(permission, actor.permissions);
  function canWrite(engine: ActivityEngineDefinition) {
    switch (engine.key) {
      case 'guest_trial':
        return has(engine.writePermission);
      case 'daily_checkin':
      case 'once_claim':
        return has(engine.writePermission) || has('admin.rewards.update');
      case 'pack_bonus':
        return (
          has(engine.readPermission) &&
          (actor.permissions.includes('*') ||
            actor.permissions.includes(engine.writePermission))
        );
      case 'signup_bonus':
        return false;
    }
  }
  const available = activityEngines.filter(({ key }) => {
    if (key === 'guest_trial') return true;
    if (key === 'pack_bonus')
      return capabilities.credits && capabilities.billing;
    return capabilities.credits;
  });
  return available.map((engine) => ({
    ...engine,
    canRead:
      has(engine.readPermission) ||
      (engine.riskCapable && has('admin.activity-risk.read')),
    canWrite: canWrite(engine),
  }));
}
