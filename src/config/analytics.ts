import { discoveryPages } from '@/product/navigation';

import { envConfigs } from '@/config';
import { safeEmbedSetting } from '@/lib/embed-ids';
import { ADMIN_RETURN_PARAM } from '@/lib/redirect';

// Keep only non-identifying event names emitted by the site's product flow.
export const clarityEvents = new Set(['tool_open', 'download', 'plan_select']);

export function googleAnalyticsId(id?: string) {
  return safeEmbedSetting(
    'google_analytics_id',
    id ?? envConfigs.public_tool_analytics_id
  );
}

export function googleAnalyticsPage(visible: string, search: string) {
  const path =
    visible.replace(/^\/(en|zh)(?=\/|$)/, '').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  if (
    params.getAll(ADMIN_RETURN_PARAM).includes('1') ||
    (path.startsWith('/blog/') && params.has('preview'))
  ) {
    return undefined;
  }
  return discoveryPages.find((page) => (page.path || '/') === path);
}
