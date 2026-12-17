import { useEffect, useRef } from 'react';
import { useLocation, useRouter } from '@tanstack/react-router';

import { envConfigs } from '@/config';
import { clarityPage, publicAnalyticsUrl } from '@/config/clarity';
import {
  clarityAllowed,
  clarityCommand,
  startClarity,
  stopClarity,
} from '@/lib/analytics';
import { readCookieConsent, type CookieConsent } from '@/lib/cookie-consent';
import { safeEmbedSetting } from '@/lib/embed-ids';

export function Clarity({
  projectId,
  consent,
}: {
  projectId: string;
  consent: CookieConsent;
}) {
  const router = useRouter();
  const href = useLocation({ select: (location) => location.href });
  const last = useRef('');
  useEffect(() => {
    if (!projectId) {
      stopClarity();
      return;
    }
    const id = safeEmbedSetting('clarity_project_id', projectId);
    const page = clarityPage(window.location.pathname);
    const allowed = (url: URL) =>
      clarityAllowed(
        publicAnalyticsUrl(url),
        envConfigs.app_url,
        document.referrer
      ) && !!clarityPage(url.pathname);
    if (
      !id ||
      consent !== 'accepted' ||
      !page ||
      !allowed(new URL(location.href)) ||
      !startClarity(id)
    ) {
      last.current = '';
      stopClarity();
      return;
    }
    // Discard the recorder's document before rendering a private destination.
    const unblock = router.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ nextLocation, action }) => {
        const target = new URL(nextLocation.href, location.href);
        if (allowed(target)) return false;
        if (target.origin === location.origin) {
          if (action === 'PUSH') location.assign(target.href);
          else location.replace(target.href);
        }
        return true;
      },
    });
    if (last.current !== location.pathname) {
      last.current = location.pathname;
      clarityCommand('set', 'page_type', page.page_type);
      if (page.tool_type) clarityCommand('set', 'tool_type', page.tool_type);
      if (page.event) clarityCommand('event', page.event);
    }
    const checkConsent = () => {
      if (readCookieConsent(true) !== 'accepted') stopClarity();
    };
    window.addEventListener('pageshow', checkConsent);
    window.addEventListener('focus', checkConsent);
    return () => {
      window.removeEventListener('pageshow', checkConsent);
      window.removeEventListener('focus', checkConsent);
      unblock();
    };
  }, [projectId, consent, href, router]);
  return null;
}
