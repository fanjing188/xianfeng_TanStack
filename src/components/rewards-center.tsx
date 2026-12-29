import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, CheckCircle2, Gift } from 'lucide-react';

import { tDynamic } from '@/core/i18n/dynamic';
import { Link, useCurrentLocale } from '@/core/i18n/navigation';
import { localizedRewardTitle } from '@/lib/activity-admin';
import { ApiError, apiGet } from '@/lib/api-client';
import type { Receipt } from '@/lib/rewards';
import { m } from '@/paraglide/messages.js';
import { useClaim, useRewards } from '@/hooks/use-rewards';
import { useUserFeatures } from '@/hooks/use-user-features';
import { Button } from '@/components/ui/button';

import { ActivityTime } from './activity-time';
import { CheckinStamps } from './checkin-stamps';
import { GuestChallenge } from './guest-challenge';

export function RewardsCenter({
  history = false,
  onEvent,
}: {
  history?: boolean;
  onEvent?: (event: 'claim' | 'error') => void;
}) {
  const { query, key } = useRewards(),
    claim = useClaim(),
    locale = useCurrentLocale(),
    zh = locale === 'zh';
  const [page, setPage] = useState(1);
  const [token, setToken] = useState('');
  const errorCode = claim.error instanceof ApiError ? claim.error.message : '';
  const challengeKey =
    errorCode === 'challenge_required' && claim.error instanceof ApiError
      ? (claim.error.data as { siteKey?: unknown } | undefined)?.siteKey
      : undefined;
  const challengedId =
    typeof challengeKey === 'string' && challengeKey
      ? claim.variables?.id
      : undefined;
  const data = query.data,
    eligible = data?.identity === 'eligible';
  const features = useUserFeatures();
  const showBalance = eligible && features.loaded && features.credits;
  const balance = useQuery({
    queryKey: ['credits-balance', key[0]],
    queryFn: () => apiGet<{ balance: number }>('/api/credits'),
    enabled: showBalance,
    staleTime: 10000,
  });
  const log = useQuery({
    queryKey: ['reward-history', ...key, page],
    queryFn: () => apiGet<Receipt[]>('/api/rewards/history?page=' + page),
    enabled: eligible && history,
  });
  if (query.isError)
    return (
      <Button onClick={() => void query.refetch()}>
        {m['rewards.refresh']()}
      </Button>
    );
  if (!data) return <p>{m['rewards.loading']()}</p>;
  return (
    <div
      className="space-y-4 text-sm [overflow-wrap:anywhere]"
      data-clarity-mask="true"
    >
      {showBalance && balance.data && (
        <p className="flex items-center justify-between border-b pb-3">
          {m['rewards.balance']()}
          <strong className="text-xl tabular-nums">
            {balance.data.balance}
          </strong>
        </p>
      )}
      {!data.offers.length && <p>{m['rewards.none']()}</p>}
      {data.offers.map((o) => (
        <article
          key={o.id}
          className="bg-card space-y-3 rounded-2xl border p-4"
        >
          {o.image && (
            <img
              className="max-h-40 w-full rounded-xl object-cover"
              alt=""
              src={o.image}
            />
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground flex items-center gap-2 text-xs">
              {o.kind === 'daily' ? (
                <CalendarCheck size={16} />
              ) : (
                <Gift size={16} />
              )}
              {tDynamic('rewards.' + o.kind)}
            </span>
            <strong className="text-primary">
              +{o.amount}{' '}
              {o.amount === 1 ? m['rewards.credit']() : m['rewards.credits']()}
            </strong>
          </div>
          <h3 className="text-lg font-semibold">{zh ? o.zh : o.en}</h3>
          <p>{zh ? o.descriptionZh : o.descriptionEn}</p>
          {o.stamps && <CheckinStamps {...o.stamps} locale={locale} />}
          <div className="text-muted-foreground space-y-1 text-xs">
            {o.end && (
              <p>
                {m['rewards.ends']()} ·{' '}
                <ActivityTime instant={o.end} locale={locale} />
              </p>
            )}
            {o.reset && (
              <p>
                {m['rewards.reset']()} ·{' '}
                <ActivityTime instant={o.reset} locale={locale} />
              </p>
            )}
            <p>
              {o.expiresAt ? (
                <>
                  {m['rewards.expires']()} ·{' '}
                  <ActivityTime instant={o.expiresAt} locale={locale} />
                </>
              ) : (
                m['rewards.forever']()
              )}
            </p>
          </div>
          {o.state !== 'available' ? (
            <p role="status" className="flex items-center gap-2 font-medium">
              {o.state === 'claimed' && <CheckCircle2 size={16} />}
              {tDynamic('rewards.' + o.state)}
            </p>
          ) : eligible ? (
            <>
              {challengedId === o.id && typeof challengeKey === 'string' && (
                <div className="space-y-2">
                  <p role="status">{m['ops.v5.publicVerify']()}</p>
                  <GuestChallenge
                    key={claim.submittedAt}
                    action="reward_claim"
                    siteKey={challengeKey}
                    onChange={setToken}
                  />
                </div>
              )}
              <Button
                className="w-full"
                disabled={claim.isPending || (challengedId === o.id && !token)}
                data-testid="reward-claim"
                onClick={() => {
                  const submittedToken =
                    challengedId === o.id ? token : undefined;
                  setToken('');
                  claim.mutate(
                    { id: o.id, token: submittedToken },
                    {
                      onSuccess: () => {
                        setPage(1);
                        onEvent?.('claim');
                      },
                      onError: () => onEvent?.('error'),
                    }
                  );
                }}
              >
                {m['rewards.claim']()} +{o.amount}
              </Button>
            </>
          ) : data.identity === 'verify' ? (
            <p>{m['rewards.verify']()}</p>
          ) : (
            <Link
              className="font-medium underline"
              href={
                data.identity === 'guest'
                  ? '/settings/guest'
                  : '/sign-in?callbackUrl=%2Fsettings%2Frewards'
              }
            >
              {tDynamic('rewards.' + data.identity)}
            </Link>
          )}
        </article>
      ))}
      {claim.isError && !challengedId && (
        <p role="alert">
          {errorCode === 'activity_risk_blocked'
            ? m['rewards.risk_blocked']()
            : errorCode === 'activity_risk_unavailable' ||
                errorCode === 'activity_risk_changed'
              ? m['rewards.risk_unavailable']()
              : m['rewards.failed']()}
        </p>
      )}
      {!history && eligible && (
        <Link className="block text-center underline" href="/settings/rewards">
          {m['rewards.history']()}
        </Link>
      )}
      {history && eligible && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{m['rewards.history']()}</h2>
          {log.isError && (
            <Button onClick={() => void log.refetch()}>
              {m['rewards.refresh']()}
            </Button>
          )}
          {log.data?.map((r) => (
            <div
              key={r.id}
              className="flex justify-between gap-3 border-b pb-3"
            >
              <div>
                {localizedRewardTitle(r.title, locale)}
                <p className="text-muted-foreground text-xs">
                  <ActivityTime instant={r.claimedAt} locale={locale} />
                </p>
                {r.expiresAt && (
                  <small>
                    {m['rewards.expires']()} ·{' '}
                    <ActivityTime instant={r.expiresAt} locale={locale} />
                  </small>
                )}
              </div>
              <strong>+{r.amount}</strong>
            </div>
          ))}
          {page > 1 && (
            <Button variant="outline" onClick={() => setPage(page - 1)}>
              {m['rewards.prev']()}
            </Button>
          )}
          {log.data?.length === 25 && (
            <Button variant="outline" onClick={() => setPage(page + 1)}>
              {m['rewards.next']()}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
