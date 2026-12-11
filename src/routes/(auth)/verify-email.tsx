import { useEffect, useMemo, useRef, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { authClient, useSession } from '@/core/auth/client';
import { Link, useRouter } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';
import {
  ADMIN_RETURN_PARAM,
  authReturnHref,
  readAdminReturnPath,
} from '@/lib/redirect';
import { m } from '@/paraglide/messages.js';
import { deLocalizeHref } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

const RESEND_COOLDOWN_SECONDS = 60;

function safeDecodeCallbackUrl(raw?: string | null) {
  if (!raw) return '/';
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded.startsWith('/')) return decoded;
    return '/';
  } catch {
    return '/';
  }
}

function stripLocalePrefix(path: string) {
  if (!path?.startsWith('/')) return '/';
  return deLocalizeHref(path);
}

function getCooldownKey(email?: string | null) {
  return `verify-email:lastSentAt:${String(email || '').toLowerCase()}`;
}

function getCooldownRemainingSeconds(email?: string | null) {
  if (typeof window === 'undefined') return 0;
  if (!email) return 0;
  const raw = window.localStorage.getItem(getCooldownKey(email));
  const last = raw ? Number(raw) : 0;
  if (!last || Number.isNaN(last)) return 0;
  const elapsedSeconds = Math.floor((Date.now() - last) / 1000);
  return Math.max(0, RESEND_COOLDOWN_SECONDS - elapsedSeconds);
}

function markSentNow(email?: string | null) {
  if (typeof window === 'undefined') return;
  if (!email) return;
  try {
    window.localStorage.setItem(getCooldownKey(email), String(Date.now()));
  } catch {}
}

function VerifyEmailPage() {
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const [email, setEmail] = useState<string | null>(null);
  const [authSearch, setAuthSearch] = useState<URLSearchParams | null>(null);
  const [loading, setLoading] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const lastSessionCheckAtRef = useRef(0);
  const callbackUrl = authSearch?.get('callbackUrl');
  const adminReturnPath = readAdminReturnPath(authSearch);
  const paramsReady = authSearch !== null;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const e = params.get('email');
    const sent = params.get('sent');

    setEmail(e);
    setAuthSearch(params);

    if (sent === '1') {
      if (getCooldownRemainingSeconds(e) === 0) {
        markSentNow(e);
      }
      setCooldownSeconds(getCooldownRemainingSeconds(e));
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('sent');
        window.history.replaceState({}, '', url.toString());
      } catch {}
    } else {
      setCooldownSeconds(getCooldownRemainingSeconds(e));
    }
  }, []);

  // If user lands here without context, send to sign-in.
  useEffect(() => {
    if (paramsReady && !email && !callbackUrl) {
      router.replace('/sign-in');
    }
  }, [paramsReady, email, callbackUrl, router]);

  const nextUrl =
    authSearch?.get(ADMIN_RETURN_PARAM) === '1'
      ? (adminReturnPath ?? '/')
      : stripLocalePrefix(safeDecodeCallbackUrl(callbackUrl));

  const signInPath = useMemo(() => {
    const query = new URLSearchParams();
    query.set('callbackUrl', nextUrl || '/');
    if (adminReturnPath) query.set(ADMIN_RETURN_PARAM, '1');
    return `/sign-in?${query.toString()}`;
  }, [adminReturnPath, nextUrl]);

  const nextHref = authReturnHref(nextUrl, adminReturnPath);

  const hardNavigateToNextUrl = () => {
    if (typeof window === 'undefined') return;
    window.location.assign(nextHref);
  };

  const checkSessionAndRedirect = async () => {
    const now = Date.now();
    if (now - lastSessionCheckAtRef.current < 800) return;
    lastSessionCheckAtRef.current = now;
    try {
      const { data } = await authClient.getSession();
      if (data?.user) {
        hardNavigateToNextUrl();
      }
    } catch {}
  };

  // Cooldown ticker
  useEffect(() => {
    if (!paramsReady) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds(getCooldownRemainingSeconds(email));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [email, paramsReady]);

  // If session exists, redirect to next.
  useEffect(() => {
    if (paramsReady && !isPending && session?.user) {
      hardNavigateToNextUrl();
    }
  }, [paramsReady, isPending, session?.user, nextHref]);

  // Brief polling on mount: detect verification link → cookie → session.
  useEffect(() => {
    if (!paramsReady) return;
    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 12;
    const tick = async () => {
      if (cancelled) return;
      attempts += 1;
      await checkSessionAndRedirect();
      if (attempts >= maxAttempts) return;
      const { data } = await authClient.getSession();
      if (!data?.user) {
        window.setTimeout(tick, 1000);
      }
    };
    void tick();
    return () => {
      cancelled = true;
    };
  }, [paramsReady, nextHref]);

  // Cross-tab sync: re-check session on focus / visibility change.
  useEffect(() => {
    if (!paramsReady) return;
    const onFocus = () => void checkSessionAndRedirect();
    const onVisibility = () => {
      if (document.visibilityState === 'visible')
        void checkSessionAndRedirect();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [paramsReady, nextHref]);

  const handleResend = async () => {
    if (!email) {
      toast.error(m['common.sign.verify_email_email_required']());
      return;
    }
    if (loading) return;
    if (getCooldownRemainingSeconds(email) > 0) return;

    try {
      setLoading(true);
      const result = await authClient.sendVerificationEmail({
        email,
        callbackURL: nextHref,
      });
      if (result?.error) {
        toast.error(
          result.error.message || m['common.sign.verify_email_send_failed']()
        );
        return;
      }
      markSentNow(email);
      setCooldownSeconds(getCooldownRemainingSeconds(email));
    } catch (e: any) {
      toast.error(e?.message || m['common.sign.verify_email_send_failed']());
    } finally {
      setLoading(false);
    }
  };

  const handleContinue = () => {
    if (session?.user) {
      hardNavigateToNextUrl();
      return;
    }
    void (async () => {
      await checkSessionAndRedirect();
      const { data } = await authClient.getSession();
      if (data?.user) {
        hardNavigateToNextUrl();
      } else {
        // User hasn't verified yet — show a toast instead of redirecting
        toast.error(m['common.sign.verify_email_not_verified_yet']());
      }
    })();
  };

  return (
    <div className="bg-muted flex min-h-svh flex-col items-center justify-center gap-6 p-6 md:p-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Link href="/" className="self-center font-serif text-lg italic">
          {envConfigs.app_name}
        </Link>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg md:text-xl">
              {m['common.sign.verify_email_page_title']()}
            </CardTitle>
            <CardDescription className="text-xs md:text-sm">
              {m['common.sign.verify_email_page_description']()}
              {email ? ` ${email}` : ''}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3">
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={loading || cooldownSeconds > 0}
                onClick={handleResend}
              >
                {loading ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : cooldownSeconds > 0 ? (
                  m['common.sign.resend_verification_countdown']({
                    seconds: cooldownSeconds,
                  })
                ) : (
                  m['common.sign.resend_verification']()
                )}
              </Button>

              <Button
                type="button"
                className="w-full"
                disabled={isPending}
                onClick={handleContinue}
              >
                {isPending ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  m['common.sign.verify_email_continue']()
                )}
              </Button>

              <Button
                type="button"
                variant="ghost"
                className="w-full"
                onClick={() => router.push(signInPath)}
              >
                {m['common.sign.back_to_sign_in']()}
              </Button>
            </div>
          </CardContent>
          <CardFooter>
            <p className="text-muted-foreground w-full text-center text-xs">
              {m['common.sign.verify_email_tip']()}
            </p>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}

export const Route = createFileRoute('/(auth)/verify-email')({
  component: VerifyEmailPage,
});
