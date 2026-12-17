import { useState, type ReactNode } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useLocation } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import type { ModeratedTaskView } from '@/server/ai-tasks/moderation';
import {
  ArrowRight,
  BadgeCheck,
  CircleAlert,
  Coins,
  History,
  Info,
  LogOut,
  Mail,
  Monitor,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { Link, useRouter } from '@/core/i18n/navigation';
import { apiGet, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { useConfirm } from '@/hooks/use-confirm';
import { ensureVisitor, useVisitor } from '@/hooks/use-visitor';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const Route = createFileRoute('/settings/guest')({
  component: GuestPage,
});
type Choice = { id: string; created: string };

function GuestCard({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <Card className="gap-5 py-5 shadow-sm sm:py-6">
      <CardHeader className="sm:px-6">
        <CardTitle className="flex items-center gap-3">
          <span className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg">
            <Icon aria-hidden="true" className="size-4" />
          </span>
          <h2 className="text-base font-semibold sm:text-lg">{title}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="sm:px-6">{children}</CardContent>
    </Card>
  );
}

function GuestPage() {
  const { data: g } = useVisitor();
  const account = useSession();
  const showHistory =
    !!g?.active && (!account.data?.user || g.linked) && !account.isPending;
  const client = useQueryClient();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const search = useLocation({ select: (location) => location.searchStr });
  const tool = new URLSearchParams(search).get('studio');
  const pricingHref =
    tool && /^[a-z][a-z0-9-]{0,95}$/.test(tool)
      ? `/pricing?studio=${encodeURIComponent(tool)}`
      : '/pricing';

  const [recover, setRecover] = useState(false);
  const [sent, setSent] = useState(false);
  const [keepCurrent, keep] = useState(false);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [page, setPage] = useState(1);
  const history = useQuery({
    queryKey: ['guest-history', page],
    queryFn: () =>
      apiGet<(ModeratedTaskView & { created: string; model: string })[]>(
        '/api/guest?history=1&page=' + page
      ),
    enabled: showHistory && capabilities.tasks,
    refetchInterval: (q) =>
      q.state.data?.some((t) => ['pending', 'processing'].includes(t.status))
        ? 5000
        : false,
  });
  const action = useMutation({
    mutationFn: async (data: {
      action: string;
      email?: string;
      code?: string;
      owner?: string;
      keepCurrent?: boolean;
    }) => {
      if (data.action === 'email' && !data.code && !recover && !g?.active)
        await ensureVisitor();
      return apiPost<{ choices?: Choice[] }>('/api/guest', {
        ...data,
        purpose: recover ? 'recover' : 'bind',
      });
    },
    onSuccess: async (out, d) => {
      if (out.choices) {
        setChoices(out.choices);
        return;
      }
      if (d.action === 'email' && !d.code) {
        setSent(true);
        return;
      }
      client.clear();
      if (d.action === 'email' && !recover) {
        router.push(pricingHref);
        return;
      }
      window.location.reload();
    },
  });
  const form = useForm({
    defaultValues: { email: '', code: '' },
    onSubmit: ({ value }) => {
      if (z.email().safeParse(value.email.trim()).success)
        action.mutate({
          action: 'email',
          email: value.email,
          code: sent ? value.code : undefined,
        });
    },
  });
  const reset = () => {
    setSent(false);
    keep(false);
    setChoices([]);
    form.reset();
    action.reset();
  };
  const errorAlert = action.isError && (
    <div
      role="alert"
      className="border-destructive/25 bg-destructive/10 text-destructive flex items-start gap-2 rounded-lg border px-4 py-3 text-sm"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {m['guest.error']()}
    </div>
  );
  const emailError = action.variables?.action === 'email' && g?.recoverable;

  return (
    <section className="mx-auto max-w-3xl space-y-5 pb-4">
      <div className="space-y-3 pt-2 pb-2 sm:pt-4">
        <h1 className="text-foreground text-3xl font-semibold tracking-tight sm:text-4xl">
          {m['guest.title']()}
        </h1>
        <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed sm:text-base">
          {m['guest.card.details']()}
        </p>
      </div>

      {g && (
        <GuestCard icon={ShieldCheck} title={m['guest.card.status']()}>
          <div className="space-y-4">
            {g.active ? (
              <div className="border-border bg-muted/40 flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4">
                <div className="space-y-1">
                  <p className="text-muted-foreground text-sm font-medium">
                    {m['guest.balance']()}
                  </p>
                  <p className="text-foreground text-3xl leading-none font-semibold tabular-nums">
                    {g.balance}
                  </p>
                </div>
                <Badge
                  variant="secondary"
                  className={
                    g.verified
                      ? 'h-auto min-h-6 bg-emerald-500/10 px-2.5 text-emerald-800 dark:text-emerald-300'
                      : 'h-auto min-h-6 max-w-full shrink px-2.5 whitespace-normal'
                  }
                >
                  {g.verified && <BadgeCheck aria-hidden="true" />}
                  {g.verified
                    ? m['guest.bound']()
                    : m['guest.card.unverified']()}
                </Badge>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                {m['guest.card.inactive']()}
              </p>
            )}
            {g.verified && g.purchase && (
              <Link
                href={pricingHref}
                className={buttonVariants({ size: 'lg' })}
              >
                <Coins aria-hidden="true" />
                {m['guest.buy']()}
              </Link>
            )}
            {g.canLink ? (
              <div>
                <Button
                  variant="outline"
                  className="h-auto min-h-9 max-w-full py-2 whitespace-normal"
                  disabled={action.isPending}
                  onClick={() =>
                    action.mutate({ action: g.linked ? 'unlink' : 'link' })
                  }
                >
                  {g.linked ? m['guest.unlink']() : m['guest.link']()}
                </Button>
              </div>
            ) : g.verified && !g.submit ? (
              <div className="border-border flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <p className="text-muted-foreground text-sm">
                  {m['guest.requireAccount']()}
                </p>
                <Link
                  className={buttonVariants({ variant: 'outline' })}
                  href="/sign-in?callbackUrl=%2Fsettings%2Fguest"
                >
                  {m['guest.signIn']()}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </div>
            ) : null}
          </div>
        </GuestCard>
      )}

      {g && (
        <GuestCard icon={Mail} title={m['guest.card.email']()}>
          {g.recoverable ? (
            <div className="space-y-5">
              <div
                role="group"
                aria-label={m['guest.card.email']()}
                className="bg-muted inline-flex max-w-full flex-wrap gap-1 rounded-lg p-1"
              >
                {g.purchase && !g.verified && (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-pressed={!recover}
                    disabled={action.isPending}
                    className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
                    onClick={() => {
                      reset();
                      setRecover(false);
                    }}
                  >
                    {m['guest.bind']()}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  aria-pressed={recover}
                  disabled={action.isPending}
                  className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
                  onClick={() => {
                    reset();
                    setRecover(true);
                  }}
                >
                  {m['guest.recover']()}
                </Button>
              </div>
              {(recover || (g.purchase && !g.verified)) && (
                <form
                  className="grid gap-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void form.handleSubmit();
                  }}
                >
                  <p className="text-muted-foreground text-sm leading-relaxed">
                    {recover
                      ? m['guest.restoreNote']()
                      : m['guest.emailNote']()}
                  </p>
                  <form.Field name="email">
                    {(f) => (
                      <div className="grid gap-2">
                        <Label htmlFor="guest-email">
                          {m['guest.email']()}
                        </Label>
                        <Input
                          id="guest-email"
                          className="h-10"
                          type="email"
                          required
                          autoComplete="email"
                          disabled={sent}
                          value={f.state.value}
                          onChange={(e) => f.handleChange(e.target.value)}
                        />
                      </div>
                    )}
                  </form.Field>
                  {sent && (
                    <form.Field name="code">
                      {(f) => (
                        <div className="grid gap-2">
                          <Label htmlFor="guest-code">
                            {m['guest.code']()}
                          </Label>
                          <Input
                            id="guest-code"
                            className="h-10 max-w-48 font-mono tracking-widest"
                            required
                            autoComplete="one-time-code"
                            pattern="[0-9]{6}"
                            inputMode="numeric"
                            maxLength={6}
                            value={f.state.value}
                            onChange={(e) => f.handleChange(e.target.value)}
                          />
                        </div>
                      )}
                    </form.Field>
                  )}
                  {!!choices.length && g.active && !g.verified && (
                    <Label className="border-border bg-muted/40 items-start rounded-lg border p-3 leading-relaxed">
                      <input
                        type="checkbox"
                        className="accent-primary mt-1 size-4 shrink-0"
                        checked={keepCurrent}
                        onChange={(e) => keep(e.target.checked)}
                      />
                      {m['guest.keep']()}
                    </Label>
                  )}
                  {!!choices.length && (
                    <ul className="grid gap-2">
                      {choices.map((c) => (
                        <li key={c.id}>
                          <Button
                            type="button"
                            variant="outline"
                            className="h-auto w-full justify-start gap-3 p-3 text-left whitespace-normal"
                            disabled={action.isPending}
                            onClick={() =>
                              action.mutate({
                                action: 'email',
                                ...form.state.values,
                                owner: c.id,
                                keepCurrent,
                              })
                            }
                          >
                            <History
                              aria-hidden="true"
                              className="text-primary size-4"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block">
                                {m['guest.restore']()}
                              </span>
                              <span className="text-muted-foreground block text-xs">
                                {new Date(c.created).toLocaleString()} ·{' '}
                                {c.id.slice(-6)}
                              </span>
                            </span>
                            <ArrowRight aria-hidden="true" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {!choices.length && (
                      <Button
                        disabled={action.isPending}
                        type="submit"
                        size="lg"
                      >
                        {sent ? m['guest.verify']() : m['guest.send']()}
                      </Button>
                    )}
                    {sent && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="lg"
                        disabled={action.isPending}
                        onClick={reset}
                      >
                        {m['guest.reset']()}
                      </Button>
                    )}
                  </div>
                </form>
              )}
              {emailError && errorAlert}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              {m['guest.card.recoveryUnavailable']()}
            </p>
          )}
        </GuestCard>
      )}

      {g && (
        <GuestCard icon={Monitor} title={m['guest.card.session']()}>
          {showHistory ? (
            <div className="space-y-4">
              {capabilities.tasks && (
                <h3 className="text-sm font-medium">{m['guest.history']()}</h3>
              )}
              {history.isSuccess && !history.data.length && (
                <p className="text-muted-foreground text-sm">
                  {m['guest.card.noHistory']()}
                </p>
              )}
              {history.isError && <p role="alert">{m['guest.error']()}</p>}
              {history.data?.map((x) => (
                <article
                  key={x.taskId}
                  className="space-y-2 rounded-xl border p-4"
                >
                  <p className="wrap-anywhere">
                    {x.model} · {x.status} ·{' '}
                    {new Date(x.created).toLocaleString()}
                  </p>
                  {x.result?.texts.map((t, i) => (
                    <p key={i} className="break-words">
                      {t}
                    </p>
                  ))}
                  {x.result?.images.map(
                    (im, i) =>
                      im.url && (
                        <a
                          className="underline"
                          key={i}
                          href={im.url}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {m['guest.result']()} {i + 1}
                        </a>
                      )
                  )}
                </article>
              ))}
              <div className="flex flex-wrap gap-3">
                {page > 1 && (
                  <Button
                    variant="outline"
                    aria-label={m['jobs.previous']()}
                    onClick={() => setPage(page - 1)}
                  >
                    ←
                  </Button>
                )}
                {history.data?.length === 10 && (
                  <Button
                    variant="outline"
                    aria-label={m['jobs.next']()}
                    onClick={() => setPage(page + 1)}
                  >
                    →
                  </Button>
                )}
                {g.verified && (
                  <Button
                    variant="outline"
                    disabled={action.isPending}
                    onClick={() => action.mutate({ action: 'revoke' })}
                  >
                    {m['guest.revoke']()}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={action.isPending}
                  onClick={async () => {
                    if (
                      g.verified ||
                      (await confirm({
                        title: m['guest.logout'](),
                        description: m['guest.local'](),
                        destructive: true,
                      }))
                    ) {
                      action.mutate({ action: 'logout' });
                    }
                  }}
                >
                  <LogOut aria-hidden="true" />
                  {m['guest.logout']()}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              {m['guest.card.noSession']()}
            </p>
          )}
        </GuestCard>
      )}

      {dialog}
      {!emailError && errorAlert}
      <div className="border-border bg-muted/40 text-muted-foreground flex items-start gap-2 rounded-lg border px-4 py-3 text-sm leading-relaxed">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>{m['guest.card.separateNote']()}</p>
      </div>
    </section>
  );
}
