import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import type { ModeratedTaskView } from '@/server/ai-tasks/moderation';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { Link, useRouter } from '@/core/i18n/navigation';
import { apiGet, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { ensureVisitor, useVisitor } from '@/hooks/use-visitor';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export const Route = createFileRoute('/settings/guest')({
  component: GuestPage,
});
type Choice = { id: string; created: string };
function GuestPage() {
  const { data: g } = useVisitor();
  const account = useSession();
  const showHistory =
    !!g?.active && (!account.data?.user || g.linked) && !account.isPending;
  const client = useQueryClient();
  const router = useRouter();
  const [recover, setRecover] = useState(false);
  const [sent, setSent] = useState(false);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [page, setPage] = useState(1);
  const [keepCurrent, keep] = useState(false);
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
        router.push('/pricing');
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
  return (
    <section className="mx-auto max-w-2xl space-y-6 py-6">
      <h1 className="text-2xl font-semibold">{m['guest.title']()}</h1>
      {g?.active && (
        <p>
          {m['guest.balance']()} <strong>{g.balance}</strong> ·{' '}
          {g.verified ? m['guest.bound']() : m['guest.local']()}
        </p>
      )}
      {g?.canLink ? (
        <Button
          disabled={action.isPending}
          onClick={() =>
            action.mutate({ action: g.linked ? 'unlink' : 'link' })
          }
        >
          {g.linked ? m['guest.unlink']() : m['guest.link']()}
        </Button>
      ) : g?.verified && !g.submit ? (
        <p>
          {m['guest.requireAccount']()}{' '}
          <Link
            className="underline"
            href="/sign-in?callbackUrl=%2Fsettings%2Fguest"
          >
            {m['guest.signIn']()}
          </Link>
        </p>
      ) : null}
      {g?.recoverable && (
        <div className="space-y-4 rounded-xl border p-5">
          <div className="flex flex-wrap gap-3">
            {g.purchase && !g.verified && (
              <Button
                variant={recover ? 'outline' : 'default'}
                onClick={() => {
                  reset();
                  setRecover(false);
                }}
              >
                {m['guest.bind']()}
              </Button>
            )}
            <Button
              variant={recover ? 'default' : 'outline'}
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
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void form.handleSubmit();
              }}
            >
              <p className="text-muted-foreground text-sm">
                {recover ? m['guest.restoreNote']() : m['guest.emailNote']()}
              </p>
              <form.Field name="email">
                {(f) => (
                  <label>
                    {m['guest.email']()}
                    <Input
                      type="email"
                      required
                      autoComplete="email"
                      disabled={sent}
                      value={f.state.value}
                      onChange={(e) => f.handleChange(e.target.value)}
                    />
                  </label>
                )}
              </form.Field>
              {sent && (
                <form.Field name="code">
                  {(f) => (
                    <label>
                      {m['guest.code']()}
                      <Input
                        required
                        autoComplete="one-time-code"
                        pattern="[0-9]{6}"
                        inputMode="numeric"
                        value={f.state.value}
                        onChange={(e) => f.handleChange(e.target.value)}
                      />
                    </label>
                  )}
                </form.Field>
              )}
              {!!choices.length && g.active && !g.verified && (
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={keepCurrent}
                    onChange={(e) => keep(e.target.checked)}
                  />
                  {m['guest.keep']()}
                </label>
              )}
              {!choices.length ? (
                <Button disabled={action.isPending} type="submit">
                  {sent ? m['guest.verify']() : m['guest.send']()}
                </Button>
              ) : (
                choices.map((c) => (
                  <Button
                    type="button"
                    key={c.id}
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
                    {m['guest.restore']()} ·{' '}
                    {new Date(c.created).toLocaleString()} · {c.id.slice(-6)}
                  </Button>
                ))
              )}
              {sent && (
                <Button type="button" variant="ghost" onClick={reset}>
                  {m['guest.reset']()}
                </Button>
              )}
            </form>
          )}
        </div>
      )}
      {action.isError && <p role="alert">{m['guest.error']()}</p>}
      {g?.verified && g.purchase && (
        <Link className={buttonVariants()} href="/pricing">
          {m['guest.buy']()}
        </Link>
      )}
      {showHistory && g && (
        <>
          <h2 className="text-lg font-medium">{m['guest.history']()}</h2>
          {history.isError && <p role="alert">{m['guest.error']()}</p>}
          {history.data?.map((x) => (
            <article key={x.taskId} className="space-y-2 rounded-xl border p-4">
              <p>
                {x.model} · {x.status} · {new Date(x.created).toLocaleString()}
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
              <Button variant="outline" onClick={() => setPage(page - 1)}>
                ←
              </Button>
            )}
            {history.data?.length === 10 && (
              <Button variant="outline" onClick={() => setPage(page + 1)}>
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
              onClick={() => {
                if (g.verified || window.confirm(m['guest.local']()))
                  action.mutate({ action: 'logout' });
              }}
            >
              {m['guest.logout']()}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
