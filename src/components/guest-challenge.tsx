import { useEffect, useRef, useState } from 'react';

import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

type Widget = {
  render: (node: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (key: string) => void;
};
let loading: Promise<Widget> | undefined;
function load() {
  return (loading ??= new Promise<Widget>((resolve, reject) => {
    const script = document.createElement('script');
    script.src =
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () =>
      resolve((window as unknown as { turnstile: Widget }).turnstile);
    script.onerror = () => {
      script.remove();
      reject(new Error('verification_unavailable'));
    };
    document.head.appendChild(script);
  }));
}
export function GuestChallenge({
  siteKey,
  action = 'guest_trial',
  onChange,
}: {
  siteKey: string;
  action?: 'guest_trial' | 'reward_claim';
  onChange: (value: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    let remove: (() => void) | undefined,
      live = true;
    const fail = () => {
      if (!live) return;
      onChange('');
      setFailed(true);
    };
    void load()
      .then((api) => {
        if (!live || !ref.current) return;
        const id = api.render(ref.current, {
          sitekey: siteKey,
          action,
          size: 'flexible',
          callback: (token: string) => live && onChange(token),
          'expired-callback': () => live && onChange(''),
          'error-callback': fail,
        });
        remove = () => api.remove(id);
      })
      .catch(() => {
        loading = undefined;
        fail();
      });
    return () => {
      live = false;
      remove?.();
    };
  }, [action, siteKey, onChange, failed]);
  if (failed)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        {m['guest.challenge_failed']()}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setFailed(false)}
        >
          {m['common.error.retry']()}
        </Button>
      </div>
    );
  return <div ref={ref} />;
}
