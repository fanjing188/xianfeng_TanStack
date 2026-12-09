import { tDynamic } from '@/core/i18n/dynamic';
import { m } from '@/paraglide/messages.js';

export function adminRbacLabel(value: string) {
  const key = `admin.rbac.defaults.${value.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  const label = tDynamic(key);
  return label === key ? value : label;
}

export function adminPermissionTitle({
  title,
  code,
}: {
  title: string;
  code: string;
}) {
  const [, resource, action] = code.split('.');
  if (resource && action && title === `${resource}: ${action}`) {
    return m['admin.error.permission_code']({ code });
  }
  return adminRbacLabel(title);
}
