import { useEffect } from 'react';
import { useLocation, useRouter } from '@tanstack/react-router';

import { googleAnalyticsPage } from '@/config/analytics';
import { type CookieConsent } from '@/lib/cookie-consent';
import {
  pauseGoogleAnalytics,
  viewGoogleAnalyticsPage,
} from '@/lib/google-analytics';

export function GoogleAnalytics({
  measurementId,
  site,
  consent,
  clarity,
}: {
  measurementId: string;
  site: string;
  consent: CookieConsent;
  clarity: boolean;
}) {
  const router = useRouter();
  const { pathname, searchStr } = useLocation();
  useEffect(() => {
    if (!measurementId || consent !== 'accepted') return;
    return router.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ nextLocation }) => {
        const target = new URL(nextLocation.href, window.location.href);
        if (
          target.origin !== window.location.origin ||
          !googleAnalyticsPage(target.pathname, target.search)
        )
          pauseGoogleAnalytics();
        return false;
      },
    });
  }, [measurementId, consent, router]);

  useEffect(() => {
    const page = googleAnalyticsPage(pathname, searchStr);
    if (!measurementId || !page || consent !== 'accepted') {
      pauseGoogleAnalytics();
      return;
    }
    // Keep the browser's published locale, even when the router omits it.
    const view = () => {
      const url = window.location;
      if (googleAnalyticsPage(url.pathname, url.search) !== page) {
        pauseGoogleAnalytics();
        return;
      }
      viewGoogleAnalyticsPage(
        measurementId,
        site,
        url.pathname,
        page.title,
        clarity
      );
    };
    // The router may render before writing the browser history entry.
    if (
      googleAnalyticsPage(window.location.pathname, window.location.search) ===
      page
    ) {
      view();
      return;
    }
    const frame = window.requestAnimationFrame(view);
    return () => window.cancelAnimationFrame(frame);
  }, [measurementId, site, pathname, searchStr, consent, clarity]);
  return null;
}
