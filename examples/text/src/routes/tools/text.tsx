import { useForm } from '@tanstack/react-form';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { toolHead } from '@/product/head';
import { z } from 'zod';

import { useCurrentLocale } from '@/core/i18n/navigation';
import { ApiError, apiPost } from '@/lib/api-client';
import {
  EmptyState,
  ErrorState,
  ParameterPanel,
  ProcessingState,
  ResultPanel,
  ToolField,
  ToolFrame,
  ToolStats,
  ToolWorkspace,
} from '@/components/tools';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import type { TextStats } from '../api/tools/text';

export function ToolPage() {
  const zh = useCurrentLocale() === 'zh';
  const stats = useMutation({
    mutationFn: (text: string) =>
      apiPost<TextStats>('/api/tools/text', { text }),
  });
  const form = useForm({
    defaultValues: { text: '' },
    validators: { onSubmit: z.object({ text: z.string().min(1).max(20_000) }) },
    onSubmit: ({ value }) => stats.mutate(value.text),
  });
  const rateLimited =
    stats.error instanceof ApiError && stats.error.message === 'rate_limited';

  return (
    <ToolFrame
      id="text"
      title={zh ? '文本统计' : 'Text statistics'}
      description={
        zh
          ? '将文本提交到本站服务器，统计字符、词语、行数和 UTF-8 字节数。'
          : 'Send text to this site to count characters, words, lines, and UTF-8 bytes.'
      }
    >
      <ToolWorkspace
        layout="split"
        result={
          <ResultPanel
            title={zh ? '统计结果' : 'Statistics'}
            busy={stats.isPending}
          >
            {stats.isPending && (
              <ProcessingState
                title={zh ? '正在统计文本…' : 'Counting text…'}
              />
            )}
            {!stats.isPending && !stats.isError && !stats.data && (
              <EmptyState
                title={
                  zh
                    ? '提交文本后查看统计'
                    : 'Submit text to see its statistics'
                }
              />
            )}
            {stats.isError && (
              <ErrorState>
                {rateLimited
                  ? zh
                    ? '请求过于频繁，请稍后重试。'
                    : 'Too many requests. Try again shortly.'
                  : zh
                    ? '无法统计文本，请检查输入后重试。'
                    : 'Unable to count the text. Check the input and try again.'}
              </ErrorState>
            )}
            {stats.data && (
              <ToolStats
                items={[
                  {
                    label: zh ? '字符' : 'Characters',
                    value: stats.data.characters,
                  },
                  { label: zh ? '词语' : 'Words', value: stats.data.words },
                  { label: zh ? '行数' : 'Lines', value: stats.data.lines },
                  {
                    label: zh ? 'UTF-8 字节' : 'UTF-8 bytes',
                    value: stats.data.bytes,
                  },
                ]}
              />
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
            <form.Field name="text">
              {(field) => (
                <ToolField
                  htmlFor="tool-text-input"
                  label={zh ? '待统计文本' : 'Text to count'}
                >
                  <Textarea
                    id="tool-text-input"
                    data-testid="tool-input"
                    className="min-h-36"
                    value={field.state.value}
                    onChange={(event) => {
                      field.handleChange(event.target.value);
                      stats.reset();
                    }}
                    onBlur={field.handleBlur}
                    maxLength={20_000}
                    disabled={stats.isPending}
                    required
                  />
                </ToolField>
              )}
            </form.Field>
            <Button
              type="submit"
              data-testid="tool-submit"
              className="min-h-10"
              disabled={stats.isPending}
            >
              {stats.isPending
                ? zh
                  ? '统计中…'
                  : 'Counting…'
                : zh
                  ? '统计文本'
                  : 'Count text'}
            </Button>
          </form>
        </ParameterPanel>
      </ToolWorkspace>
    </ToolFrame>
  );
}

export const Route = createFileRoute('/tools/text')({
  head: () => toolHead('text'),
  component: ToolPage,
});
