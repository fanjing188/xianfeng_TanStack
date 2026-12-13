import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { toolHead } from '@/product/head';
import type { ModeratedTaskView } from '@/server/ai-tasks/moderation';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { Link, useCurrentLocale } from '@/core/i18n/navigation';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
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
  const zh = useCurrentLocale() === 'zh';
  const { data: session, isPending: sessionLoading } = useSession();
  const userId = session?.user.id;
  const [task, setTask] = useState<{ taskId: string; ownerId: string }>();
  const [outcome, setOutcome] = useState<'success' | 'failure'>('success');
  const submit = useMutation({
    mutationFn: (prompt: string) =>
      apiPost<{ taskId: string }>(endpoint, { prompt, outcome }),
  });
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
    staleTime: Infinity,
    gcTime: 0,
  });
  const form = useForm({
    defaultValues: { prompt: '' },
    validators: {
      onSubmit: z.object({ prompt: z.string().trim().min(1).max(500) }),
    },
    onSubmit: ({ value }) => {
      if (!userId) return;
      setTask(undefined);
      submit.mutate(value.prompt, {
        onSuccess: (data) => setTask({ ...data, ownerId: userId }),
      });
    },
  });
  const busy = submit.isPending || result.isFetching;
  const image = result.data?.result?.images[0];
  const failure = result.data?.status === 'failed';
  const error = submit.error ?? result.error;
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
                  {zh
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
                    {zh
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
                  disabled={busy}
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
