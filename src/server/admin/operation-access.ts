import { capabilities } from '@/product/capabilities';

import type { AdminOperation } from '@/lib/admin-operations';
import { sitePathAccess } from '@/lib/site-access';

import { activityEngineAccess } from './activity-type-access';
import { canOperate } from './auth';
import { AdminError, type AdminActor } from './types';

// Reading a user profile does not grant access to records owned by other
// modules. Use the same decision for lists, summaries and timeline events.
export function userRecordAccess(actor: AdminActor, flags = capabilities) {
  return {
    orders: flags.billing && canOperate(actor, 'admin.payments.read'),
    subscriptions:
      flags.billing && canOperate(actor, 'admin.subscriptions.read'),
    credits: flags.credits && canOperate(actor, 'admin.credits.read'),
    tasks: flags.tasks && canOperate(actor, 'admin.tasks.read'),
    tickets: flags.tickets && canOperate(actor, 'admin.tickets.read'),
  };
}

export function operationEnabled(
  operation: AdminOperation,
  flags = capabilities
) {
  return sitePathAccess(operation.path, flags) === 'allowed';
}

export function requireOperationEnabled(
  operation: AdminOperation,
  flags = capabilities
) {
  if (!operationEnabled(operation, flags))
    throw new AdminError('Unknown operation', 404);
}

export function providerTestEnabled(group: string, flags = capabilities) {
  if (!flags.admin) return false;
  if (
    ['stripe', 'creem', 'paypal', 'alipay', 'wechat', 'waffo'].includes(group)
  )
    return flags.billing;
  if (['r2', 's3'].includes(group)) return flags.storage;
  if (
    [
      'openai',
      'anthropic',
      'replicate',
      'fal',
      'apimart',
      'kie',
      'gemini',
      'moderation',
    ].includes(group)
  )
    return flags.ai;
  return true;
}

export function canUseOperation(operation: AdminOperation, actor: AdminActor) {
  if (!canOperate(actor, operation.permission)) return false;
  if (operation.name.startsWith('ops_'))
    return canOperate(
      actor,
      operation.name.startsWith('ops_onboarding_')
        ? 'admin.ops.onboarding.read'
        : 'admin.ops.read'
    );
  if (operation.name === 'activities_signup_save')
    return flagsForSignup(actor, true);
  if (operation.name.startsWith('activities_signup_'))
    return flagsForSignup(actor, false);
  if (operation.name.startsWith('activities_v2_')) {
    if (!canOperate(actor, 'admin.activities.read')) return false;
    const reading = operation.readOnly;
    return (
      (capabilities.auth &&
        canOperate(actor, 'admin.guest.read') &&
        (reading ||
          (canOperate(actor, 'admin.promotions.write') &&
            (operation.name !== 'activities_v2_enable' ||
              canOperate(actor, 'admin.promotions.publish'))))) ||
      (capabilities.credits &&
        canOperate(actor, 'admin.rewards.read') &&
        (reading ||
          ((canOperate(actor, 'admin.rewards.create') ||
            canOperate(actor, 'admin.rewards.update')) &&
            (operation.name !== 'activities_v2_enable' ||
              canOperate(actor, 'admin.rewards.publish')))))
    );
  }
  if (operation.name === 'activity_types_read')
    return activityEngineAccess(actor).some(({ canRead }) => canRead);
  if (operation.name === 'activity_types_write')
    return activityEngineAccess(actor).some(({ canWrite }) => canWrite);
  return true;
}

function flagsForSignup(actor: AdminActor, write: boolean) {
  return (
    capabilities.credits &&
    canOperate(actor, 'admin.settings.read') &&
    (!write || canOperate(actor, 'admin.settings.write'))
  );
}
