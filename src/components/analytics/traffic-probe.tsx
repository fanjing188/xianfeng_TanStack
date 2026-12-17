import { useEffect } from 'react';
import { useLocation } from '@tanstack/react-router';
import { trafficPages } from '@/product/traffic';

import { startPageProbe } from '@/lib/client-traffic-probe';

const paths = new Set(trafficPages);

export function TrafficProbe() {
  const pathname = useLocation({ select: (location) => location.pathname });

  useEffect(() => {
    if (
      !paths.has(
        pathname.replace(/^\/(?:zh|en)(?=\/|$)/, '').replace(/\/+$/, '') || '/'
      )
    )
      return;
    return startPageProbe(pathname);
  }, [pathname]);

  return null;
}
