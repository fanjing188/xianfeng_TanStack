import { sitePathAccess } from '@/product/access';
import { capabilities } from '@/product/capabilities';

import type { AdminOperation } from '@/lib/admin-operations';

import { AdminError } from './types';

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
