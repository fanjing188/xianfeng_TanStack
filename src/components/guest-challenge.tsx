import { useEffect, useRef } from 'react';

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
    script.onerror = reject;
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
  useEffect(() => {
    let remove: (() => void) | undefined,
      live = true;
    void load()
      .then((api) => {
        if (!live || !ref.current) return;
        const id = api.render(ref.current, {
          sitekey: siteKey,
          action,
          size: 'flexible',
          callback: onChange,
          'expired-callback': () => onChange(''),
          'error-callback': () => onChange(''),
        });
        remove = () => api.remove(id);
      })
      .catch(() => {
        loading = undefined;
        onChange('');
      });
    return () => {
      live = false;
      remove?.();
    };
  }, [action, siteKey, onChange]);
  return <div ref={ref} />;
}
