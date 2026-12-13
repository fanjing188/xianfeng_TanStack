import { publicTools, toolCopy } from '@/product/tools';
import { ArrowUpRight, FileText, Image, Ruler, Wrench } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';
import { getLocale } from '@/paraglide/runtime.js';

import { Footer } from './footer';
import { Header } from './header';

export function ToolDirectory() {
  const locale = getLocale();
  const zh = locale === 'zh';
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="mx-auto w-full max-w-[var(--tool-max-width)] flex-1 px-4 py-[var(--tool-section)] sm:px-6">
        <h1 className="text-[length:var(--tool-title)] leading-tight font-semibold tracking-tight text-balance break-words">
          {envConfigs.app_name}
        </h1>
        <p className="text-muted-foreground mt-4 max-w-xl text-lg text-pretty">
          {envConfigs.app_description}
        </p>
        {publicTools.length > 0 ? (
          <section
            className="mt-10 grid gap-[var(--tool-gap)] md:grid-cols-2"
            aria-label={zh ? '工具目录' : 'Tools'}
          >
            {publicTools.map((tool) => {
              const copy = toolCopy(tool, locale);
              const Icon =
                (
                  { image: Image, text: FileText, conversion: Ruler } as Record<
                    string,
                    typeof Wrench
                  >
                )[tool.category] ?? Wrench;
              return (
                <Link
                  href={tool.path}
                  key={tool.id}
                  className="group bg-card hover:border-primary/40 focus-visible:ring-ring min-w-0 rounded-xl border p-[var(--tool-padding)] transition duration-[var(--tool-duration)] hover:shadow-[var(--tool-shadow)] focus-visible:ring-2"
                >
                  <div className="text-primary flex items-center justify-between">
                    <Icon className="size-6" aria-hidden />
                    <ArrowUpRight
                      className="text-muted-foreground group-hover:text-primary size-5"
                      aria-hidden
                    />
                  </div>
                  <h2 className="mt-6 text-xl font-semibold break-words">
                    {copy.title}
                  </h2>
                  <p className="text-muted-foreground mt-2 text-sm leading-relaxed text-pretty">
                    {copy.description}
                  </p>
                </Link>
              );
            })}
          </section>
        ) : (
          <p className="text-muted-foreground mt-12 border-t pt-6">
            {zh ? '暂无公开工具。' : 'No public tools yet.'}
          </p>
        )}
      </main>
      <Footer />
    </div>
  );
}
