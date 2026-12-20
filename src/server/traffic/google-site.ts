import { trafficPages } from '@/product/traffic';

import { envConfigs } from '@/config';

export function googleSiteOrigin(appUrl = envConfigs.app_url) {
  const url = new URL(appUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password
  ) {
    throw new Error('invalid_google_site_origin');
  }
  return url.origin;
}

export const googleReportPaths = [...new Set(trafficPages)].filter((path) =>
  /^\/(?!\/)[^?#\\]*$/.test(path)
);
