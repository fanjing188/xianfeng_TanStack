import { useEffect, useState } from 'react';
import { useHydrated } from '@tanstack/react-router';

import { usePathname } from '@/core/i18n/navigation';
import {
  saveCookieConsent,
  subscribeCookieSettingsOpen,
  type CookieConsent as CookieConsentValue,
} from '@/lib/cookie-consent';
import { m } from '@/paraglide/messages.js';
import { useCookieConsent } from '@/hooks/use-cookie-consent';
import { CookieConsentBanner } from '@/components/cookie-consent-banner';

/**
 * Cookie consent banner. Shown until the visitor accepts or rejects, and again
 * whenever something calls openCookieSettings() (the footer link does).
 * When automatic display is off, only the footer can open this dialog.
 */
export function CookieConsent({
  initial,
  autoShow,
  clarity = false,
}: {
  initial: CookieConsentValue;
  autoShow: boolean;
  clarity?: boolean;
}) {
  const consent = useCookieConsent(initial, clarity);
  const pathname = usePathname();
  const ready = useHydrated();
  const [reopened, setReopened] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(
    () =>
      subscribeCookieSettingsOpen(() => {
        setDismissed(false);
        setReopened(true);
      }),
    []
  );

  // Admins run the site; they don't need the visitor-facing banner.
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/');
  if (!ready || isAdmin || dismissed || (!reopened && (!autoShow || consent)))
    return null;

  const choose = (value: 'accepted' | 'rejected') => {
    saveCookieConsent(value, clarity);
    setReopened(false);
  };

  return (
    <CookieConsentBanner
      title={m['common.cookie_consent.title']()}
      description={[
        m['common.cookie_consent.description'](),
        clarity && m['common.cookie_consent.clarity'](),
      ]
        .filter(Boolean)
        .join(' ')}
      acceptLabel={m['common.cookie_consent.accept']()}
      rejectLabel={m['common.cookie_consent.reject']()}
      closeLabel={m['common.cookie_consent.close']()}
      policyPrefix={m['common.cookie_consent.policy_prefix']()}
      policyLabel={m['common.cookie_consent.policy']()}
      policyHref="/privacy-policy"
      onAccept={() => choose('accepted')}
      onReject={() => choose('rejected')}
      onClose={() => {
        setDismissed(true);
        setReopened(false);
      }}
    />
  );
}
