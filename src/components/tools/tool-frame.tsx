import type { ReactNode } from 'react';
import { publicTools, toolCopy } from '@/product/tools';

import { Link, useCurrentLocale } from '@/core/i18n/navigation';
import { cn } from '@/lib/utils';

export function ToolFrame({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const locale = useCurrentLocale();
  const current = publicTools.find((tool) => tool.id === id);
  const faq = current && toolCopy(current, locale).faq;
  const related = publicTools.filter((t) => t.id !== id).slice(0, 3);
  return (
    <main
      data-testid={`tool-${id}`}
      className="mx-auto w-full max-w-[var(--tool-max-width,72rem)] px-4 py-[var(--tool-section)] sm:px-6"
    >
      {related.length > 0 && (
        <Link
          className="text-muted-foreground hover:text-foreground mb-6 inline-block text-sm"
          href="/"
        >
          {locale === 'zh' ? '← 所有工具' : '← All tools'}
        </Link>
      )}
      <header className="mb-[var(--tool-gap,1.5rem)] space-y-2">
        <h1 className="text-[length:var(--tool-title)] leading-tight font-semibold tracking-tight break-words">
          {title}
        </h1>
        <p className="text-muted-foreground max-w-prose text-sm leading-relaxed sm:text-base">
          {description}
        </p>
      </header>
      <section className="min-w-0 space-y-[var(--tool-gap,1rem)]">
        {children}
      </section>
      {!!faq?.length && (
        <section aria-labelledby="tool-faq" className="mt-8 space-y-3">
          <h2 id="tool-faq" className="text-xl font-semibold">
            {locale === 'zh' ? '常见问题' : 'Frequently asked questions'}
          </h2>
          {faq.map(({ question, answer }) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </section>
      )}
      {related.length > 0 && (
        <nav
          className="mt-8 flex flex-wrap gap-4 border-t pt-5 text-sm"
          aria-label={locale === 'zh' ? '更多工具' : 'More tools'}
        >
          {related.map((tool) => (
            <Link
              className="underline-offset-4 hover:underline"
              key={tool.id}
              href={tool.path}
            >
              {toolCopy(tool, locale).title}
            </Link>
          ))}
        </nav>
      )}
    </main>
  );
}

export function ToolField({
  htmlFor,
  label,
  children,
}: {
  htmlFor: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <label htmlFor={htmlFor} className="block text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}

export function ToolNotice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      role={error ? 'alert' : 'status'}
      data-testid={error ? 'tool-error' : 'tool-status'}
      className={cn(
        'rounded-lg border px-3 py-2 text-sm',
        error
          ? 'border-destructive/30 text-destructive'
          : 'bg-muted text-muted-foreground'
      )}
    >
      {children}
    </div>
  );
}

export function ToolStats({
  items,
}: {
  items: readonly { label: string; value: string | number }[];
}) {
  return (
    <dl
      data-testid="tool-result"
      aria-live="polite"
      className="grid grid-cols-2 gap-3"
    >
      {items.map(({ label, value }) => (
        <div key={label} className="bg-muted/40 min-w-0 rounded-lg border p-3">
          <dt className="text-muted-foreground text-sm">{label}</dt>
          <dd className="mt-1 text-xl font-semibold break-words tabular-nums">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
