import { useState } from 'react';
import { CheckCircle2, Palette } from 'lucide-react';

import { useCurrentLocale } from '@/core/i18n/navigation';
import { ThemeToggle } from '@/components/theme-toggle';
import {
  EmptyState,
  ErrorState,
  FileUploader,
  ParameterPanel,
  ProcessingState,
  ResultActions,
  ResultPanel,
  ToolField,
  ToolWorkspace,
} from '@/components/tools';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const layouts = ['single', 'split', 'upload'] as const;
const states = ['empty', 'processing', 'success', 'error'] as const;

export default function DesignPreview() {
  const zh = useCurrentLocale() === 'zh';
  const [layout, setLayout] = useState<(typeof layouts)[number]>('split');
  const [state, setState] = useState<(typeof states)[number]>('empty');
  const [file, setFile] = useState<File>();
  const [name, setName] = useState('Studio');
  const reset = () => {
    setState('empty');
    setFile(undefined);
    setName('Studio');
  };
  const start = () => setState('processing');
  const titles = zh
    ? ['单栏', '左右工作台', '上传']
    : ['Single', 'Split', 'Upload'];
  const labels = zh
    ? ['等待输入', '处理中', '已完成', '出错']
    : ['Empty', 'Processing', 'Success', 'Error'];
  return (
    <main
      data-testid="design-preview"
      className="mx-auto max-w-[var(--tool-max-width)] space-y-8 px-4 py-[var(--tool-section)] sm:px-6"
    >
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-primary flex items-center gap-2 text-sm font-medium">
            <Palette size={16} /> {zh ? '仅开发环境' : 'Development only'}
          </p>
          <h1 className="mt-3 text-[length:var(--tool-title)] font-semibold tracking-tight">
            {zh ? '设计预览' : 'Design preview'}
          </h1>
          <p className="text-muted-foreground mt-2 text-sm">
            {zh
              ? '切换布局和状态，预览当前产品的样式。文件仅在本地使用。'
              : 'Try layouts and states with the current theme. Files stay on this device.'}
          </p>
        </div>
        <ThemeToggle />
      </header>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        {[
          'primary',
          'background',
          'foreground',
          'card',
          'ring',
          'success',
          'warning',
          'destructive',
        ].map((token) => (
          <div key={token}>
            <div
              className="h-14 rounded-lg border"
              style={{ backgroundColor: 'var(--' + token + ')' }}
            />
            <code className="mt-2 block text-xs">{token}</code>
          </div>
        ))}
      </section>
      <section className="flex flex-wrap items-baseline gap-x-8 gap-y-2 border-y py-4">
        <h2 className="text-xl font-semibold">
          {zh ? '标题与正文' : 'Typography'}
        </h2>
        <span>{zh ? '工具说明' : 'Body text'}</span>
        <span className="text-muted-foreground text-sm">
          {zh ? '辅助提示' : 'Helper text'}
        </span>
        <span className="font-mono tabular-nums">1,024.50</span>
        <Button disabled>{zh ? '不可用' : 'Disabled'}</Button>
      </section>
      <div className="flex flex-wrap justify-between gap-3">
        <div
          role="group"
          aria-label={zh ? '布局' : 'Layout'}
          className="flex flex-wrap gap-1"
        >
          {layouts.map((item, i) => (
            <Button
              key={item}
              data-preview-layout={item}
              aria-pressed={layout === item}
              variant={layout === item ? 'default' : 'ghost'}
              onClick={() => setLayout(item)}
            >
              {titles[i]}
            </Button>
          ))}
        </div>
        <div
          role="group"
          aria-label={zh ? '状态' : 'State'}
          className="flex flex-wrap gap-1"
        >
          {states.map((item, i) => (
            <Button
              key={item}
              data-preview-state={item}
              aria-pressed={state === item}
              variant={state === item ? 'outline' : 'ghost'}
              onClick={() => setState(item)}
            >
              {labels[i]}
            </Button>
          ))}
        </div>
      </div>
      <ToolWorkspace
        layout={layout}
        upload={
          layout === 'upload' ? (
            <FileUploader
              label={zh ? '选择或拖入图片' : 'Choose or drop an image'}
              accept="image/*"
              file={file}
              onSelect={(value) => {
                setFile(value);
                setState('empty');
              }}
              onReject={() => setState('error')}
            />
          ) : null
        }
        result={
          <ResultPanel
            title={zh ? '预览结果' : 'Preview'}
            busy={state === 'processing'}
            actions={
              <ResultActions>
                <Button variant="outline" onClick={reset}>
                  {zh ? '重置' : 'Reset'}
                </Button>
              </ResultActions>
            }
          >
            {state === 'empty' && (
              <EmptyState title={zh ? '等待输入' : 'Waiting for input'} />
            )}
            {state === 'processing' && (
              <ProcessingState
                title={zh ? '正在处理示例' : 'Processing sample'}
                cancel={{ label: zh ? '取消' : 'Cancel', onClick: reset }}
              />
            )}
            {state === 'error' && (
              <ErrorState
                retry={{ label: zh ? '重试' : 'Retry', onClick: start }}
              >
                {zh ? '示例处理失败。' : 'Sample processing failed.'}
              </ErrorState>
            )}
            {state === 'success' && (
              <p
                role="status"
                className="flex items-center gap-2 text-[color:var(--success)]"
              >
                <CheckCircle2 className="shrink-0" />
                <span className="break-all">
                  {file?.name || name} · {labels[2]}
                </span>
              </p>
            )}
          </ResultPanel>
        }
      >
        <ParameterPanel
          title={zh ? '参数' : 'Parameters'}
          footer={
            <Button
              onClick={start}
              disabled={state === 'processing' || !name.trim()}
            >
              {zh ? '模拟处理' : 'Simulate processing'}
            </Button>
          }
        >
          <ToolField
            label={zh ? '示例名称' : 'Sample name'}
            htmlFor="sample-name"
          >
            <Input
              id="sample-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </ToolField>
        </ParameterPanel>
      </ToolWorkspace>
    </main>
  );
}
