import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { toolHead } from '@/product/head';
import type { ModeratedTaskView } from '@/server/ai-tasks/moderation';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { Link, useCurrentLocale } from '@/core/i18n/navigation';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { announceTasks } from '@/hooks/use-owner-task';
import { ensureVisitor, useVisitor } from '@/hooks/use-visitor';
import { GuestChallenge } from '@/components/guest-challenge';
import {
  EmptyState,
  ErrorState,
  ParameterPanel,
  ProcessingState,
  ResultPanel,
  ToolField,
  ToolFrame,
  ToolWorkspace,
} from '@/components/tools';
import { Button, buttonVariants } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

const endpoint = '/api/tools/ai';

const notices: Record<string, [string, string]> = {
  sign_in_required: [
    'Your session has expired. Sign in to continue.',
    '登录状态已失效，请登录后继续。',
  ],
  insufficient_credits: [
    'You need at least one credit to run this demo.',
    '体验此演示至少需要 1 积分。',
  ],
  rate_limited: [
    'Too many requests. Try again shortly.',
    '请求过于频繁，请稍后重试。',
  ],
  invalid_input: [
    'Enter a prompt between 1 and 500 characters.',
    '请输入 1 至 500 个字符的提示词。',
  ],
};

export function ToolPage() {
  const client = useQueryClient();
  const zh = useCurrentLocale() === 'zh';
  const { data: session, isPending: sessionLoading } = useSession();
  const guest = useVisitor();
  const trial = !!guest.data?.linked || (!session?.user && guest.data?.submit);
  const userId = session?.user.id ?? (trial ? 'visitor' : undefined);
  const [token, setToken] = useState('');
  const [paid, setPaid] = useState(false);
  const [widget, next] = useState(0);
  const quota = useQuery({
    queryKey: ['guest-quote'],
    enabled: !!trial,
    retry: false,
    queryFn: async () => {
      if (!guest.data?.active) await ensureVisitor();
      void guest.refetch();
      return apiGet<{ remaining: number; verify: boolean }>(
        endpoint + '?quote=1'
      );
    },
    refetchOnWindowFocus: false,
  });
  const free = trial && !paid && !guest.data?.linked;

  const [task, setTask] = useState<{
    taskId: string;
    ownerId: string;
    free?: boolean;
  }>();
  const [outcome, setOutcome] = useState<'success' | 'failure'>('success');
  const submit = useMutation({
    mutationFn: (prompt: string) =>
      apiPost<{ taskId: string }>(endpoint, {
        prompt,
        outcome,
        ...(trial ? { paid: !free, token } : {}),
      }),
    onSettled: () => {
      if (trial) {
        setToken('');
        next((n) => n + 1);
        void quota.refetch();
      }
    },
  });
  // The quote omits risk thresholds. A submission can require verification.
  const challengeRequired =
    submit.error instanceof ApiError &&
    submit.error.message === 'challenge_required';
  const verify = free && (quota.data?.verify || challengeRequired);
  const taskId = task?.ownerId === userId ? task?.taskId : undefined;
  const result = useQuery({
    queryKey: ['tool-ai-task', userId, taskId],
    enabled: Boolean(userId && taskId),
    queryFn: ({ signal }) =>
      apiGet<ModeratedTaskView>(
        `${endpoint}?id=${encodeURIComponent(taskId!)}`,
        { signal }
      ),
    refetchOnWindowFocus: false,
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.status === 'processing' ||
      q.state.data?.status === 'pending'
        ? 2000
        : false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const form = useForm({
    defaultValues: { prompt: '' },
    validators: {
      onSubmit: z.object({ prompt: z.string().trim().min(1).max(500) }),
    },
    onSubmit: ({ value }) => {
      if (!userId || (verify && !token)) return;
      setTask(undefined);
      submit.mutate(value.prompt, {
        onSuccess: (data) => {
          announceTasks(client);
          setTask({ ...data, ownerId: userId, free: !!free });
        },
      });
    },
  });
  const active =
    result.data?.status === 'processing' || result.data?.status === 'pending';
  const busy = submit.isPending || result.isFetching || active;
  const image = result.data?.result?.images[0];
  const failure = result.data?.status === 'failed';
  const error = challengeRequired
    ? result.error
    : (submit.error ?? result.error);
  const notice = error instanceof ApiError ? notices[error.message] : undefined;

  return (
    <ToolFrame
      id="ai"
      title={zh ? '模拟图片生成' : 'Image generation demo'}
      description={
        zh
          ? '体验任务提交和积分结算。成功返回示例图片并扣 1 积分，模拟失败自动退回。'
          : 'Try task submission and credit settlement. Success returns a sample image for one credit. Simulated failure returns the credit.'
      }
    >
      {sessionLoading || !userId ? (
        <ToolWorkspace>
          <ParameterPanel>
            {sessionLoading ? (
              <ProcessingState
                title={zh ? '正在检查登录状态…' : 'Checking your session…'}
              />
            ) : (
              <EmptyState
                title={
                  zh ? '登录后提交生成任务' : 'Sign in to submit an image task'
                }
                action={
                  <Link
                    href="/sign-in?callbackUrl=%2Ftools%2Fai"
                    data-testid="tool-sign-in"
                    className={buttonVariants({ className: 'min-h-10' })}
                  >
                    {zh ? '登录后体验' : 'Sign in to try'}
                  </Link>
                }
              />
            )}
          </ParameterPanel>
        </ToolWorkspace>
      ) : (
        <ToolWorkspace
          layout="split"
          result={
            <ResultPanel title={zh ? '生成结果' : 'Image result'} busy={busy}>
              {busy && (
                <ProcessingState
                  title={zh ? '正在处理任务…' : 'Processing the task…'}
                />
              )}
              {active && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => {
                    setTask(undefined);
                    announceTasks(client);
                  }}
                >
                  {m['jobs.background']()}
                </Button>
              )}
              {!busy && !error && !failure && !image && (
                <EmptyState
                  title={
                    zh
                      ? '提交后查看生成结果'
                      : 'Submit a task to see the result'
                  }
                />
              )}
              {error && (
                <ErrorState
                  retry={
                    result.isError && !submit.isError && taskId
                      ? {
                          label: zh ? '重试读取' : 'Retry lookup',
                          onClick: () => {
                            void result.refetch();
                          },
                        }
                      : undefined
                  }
                >
                  {notice?.[zh ? 1 : 0] ??
                    (zh
                      ? '无法读取任务结果，请稍后重试。'
                      : 'Unable to retrieve the task result. Try again shortly.')}
                </ErrorState>
              )}
              {taskId && (
                <p
                  className="text-muted-foreground text-sm break-all"
                  data-testid="tool-task-id"
                >
                  {zh ? '任务编号' : 'Task ID'} {taskId}
                </p>
              )}
              {failure && (
                <ErrorState>
                  {task?.free
                    ? zh
                      ? '模拟失败，已返还次数。'
                      : 'Trial restored.'
                    : zh
                      ? '模拟生成失败，已返还 1 积分。'
                      : 'The simulated task failed. One credit was returned.'}
                </ErrorState>
              )}
              {image && (
                <figure data-testid="tool-result" className="space-y-2">
                  <img
                    src={image.url}
                    alt={zh ? '模拟生成的山景' : 'Simulated mountain landscape'}
                    width={384}
                    height={240}
                    className="h-auto w-full max-w-sm rounded-lg border"
                  />
                  <figcaption className="text-muted-foreground text-sm">
                    {task?.free
                      ? zh
                        ? '已完成免费体验。'
                        : 'Trial complete.'
                      : zh
                        ? '已完成，消耗 1 积分。'
                        : 'Completed. One credit was used.'}
                  </figcaption>
                </figure>
              )}
            </ResultPanel>
          }
        >
          <ParameterPanel>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
              }}
            >
              <form.Field name="prompt">
                {(field) => (
                  <ToolField
                    htmlFor="tool-ai-prompt"
                    label={zh ? '提示词' : 'Prompt'}
                  >
                    <Textarea
                      id="tool-ai-prompt"
                      data-testid="tool-input"
                      value={field.state.value}
                      onChange={(event) =>
                        field.handleChange(event.target.value)
                      }
                      onBlur={field.handleBlur}
                      maxLength={500}
                      disabled={busy}
                      aria-invalid={field.state.meta.errors.length > 0}
                      required
                    />
                    {field.state.meta.errors.length > 0 && (
                      <ErrorState>
                        {notices.invalid_input[zh ? 1 : 0]}
                      </ErrorState>
                    )}
                  </ToolField>
                )}
              </form.Field>
              {trial && (
                <div className="grid gap-3 text-sm">
                  <strong data-testid="guest-remaining">
                    {m['guest.free']()} · {quota.data?.remaining ?? 0}
                  </strong>
                  {!guest.data?.verified && <p>{m['guest.local']()}</p>}
                  {guest.data?.active && (
                    <Link className="underline" href="/settings/guest">
                      {m['guest.title']()}
                    </Link>
                  )}
                  {guest.data?.purchase && (
                    <Link className="underline" href="/pricing">
                      {m['guest.buy']()}
                    </Link>
                  )}
                  {guest.data?.linked ? (
                    <p>{m['guest.linkedTask']()}</p>
                  ) : (
                    !!guest.data?.balance && (
                      <label>
                        <input
                          type="checkbox"
                          checked={paid}
                          disabled={busy}
                          onChange={(e) => setPaid(e.target.checked)}
                        />{' '}
                        {m['guest.paid']()}
                      </label>
                    )
                  )}
                  {free &&
                    (quota.isError ||
                      (submit.isError && !challengeRequired) ||
                      (verify && !guest.data?.siteKey) ||
                      quota.data?.remaining === 0) && (
                      <p>{m['guest.risk']()}</p>
                    )}
                  {verify && guest.data?.siteKey && (
                    <>
                      <p role="status">{m['ops.v5.publicVerify']()}</p>
                      <GuestChallenge
                        key={widget}
                        siteKey={guest.data.siteKey}
                        onChange={setToken}
                      />
                    </>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex min-h-10 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary size-4"
                    data-testid="tool-simulate-failure"
                    checked={outcome === 'failure'}
                    disabled={busy}
                    onChange={(event) =>
                      setOutcome(event.target.checked ? 'failure' : 'success')
                    }
                  />
                  {zh ? '模拟生成失败' : 'Simulate a failure'}
                </label>
                <Button
                  type="submit"
                  data-testid="tool-submit"
                  className="min-h-10"
                  disabled={
                    busy ||
                    Boolean(
                      free &&
                      (quota.isError ||
                        quota.isFetching ||
                        !quota.data?.remaining ||
                        (verify && !token))
                    )
                  }
                >
                  {busy
                    ? zh
                      ? '处理中…'
                      : 'Working…'
                    : zh
                      ? '提交生成任务'
                      : 'Submit image task'}
                </Button>
              </div>
            </form>
          </ParameterPanel>
        </ToolWorkspace>
      )}
    </ToolFrame>
  );
}

export const Route = createFileRoute('/tools/ai')({
  head: () => toolHead('ai'),
  component: ToolPage,
});
