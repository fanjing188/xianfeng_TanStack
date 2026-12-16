import { useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';

import { tDynamic } from '@/core/i18n/dynamic';
import { imageTools as registry } from '@/config/ai-tools';
import { modelKey, validModel, type ImageMode } from '@/lib/ai-tools';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type Values = Record<string, string>;
function title(key: string) {
  return tDynamic('admin.aiTools.tool.' + key);
}
function modeName(mode: ImageMode) {
  return mode === 'smart'
    ? m['admin.aiTools.smart']()
    : m['admin.aiTools.professional']();
}
export function ImageToolSettings({
  configs,
  saved,
  onChange,
}: {
  configs: Values;
  saved: Values;
  onChange: (name: string, value: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const query = search.trim().toLowerCase();
  function input(name: string, label: string, placeholder: string) {
    const value = configs[name] ?? '';
    return (
      <div className="min-w-0 space-y-1">
        <Input
          id={name}
          aria-label={label}
          autoComplete="off"
          spellCheck={false}
          maxLength={128}
          placeholder={placeholder}
          value={value}
          aria-invalid={!validModel(value)}
          onChange={(e) => onChange(name, e.target.value)}
        />
        {!validModel(value) && (
          <p role="alert" className="text-destructive text-xs">
            {m['admin.aiTools.invalid']()}
          </p>
        )}
      </div>
    );
  }
  // Show the full impact even when a search hides some tools. Draft text may be incomplete.
  function preview(values: Values, key: string, mode: ImageMode) {
    try {
      return registry.resolve(values, key, mode).model;
    } catch {
      return m['admin.aiTools.invalid']();
    }
  }
  const rows = registry.tools.map((tool) => {
    const entries = tool.modes.map((mode) => {
      const name = modelKey(tool.key, mode);
      const model = preview(configs, tool.key, mode);
      const previous = preview(saved, tool.key, mode);
      return {
        mode,
        name,
        model,
        custom: Boolean(configs[name]?.trim()),
        previous,
        changed: model !== previous,
      };
    });
    return { tool, entries, label: title(tool.key) };
  });
  const affected = rows.filter((row) =>
    row.entries.some((entry) => entry.changed)
  );
  const visible = rows.filter(
    ({ tool, label, entries }) =>
      (filter === 'all' ||
        entries.some((e) => e.custom === (filter === 'custom'))) &&
      [label, tool.id, ...entries.flatMap((e) => [e.model, e.previous])].some(
        (text) => text.toLowerCase().includes(query)
      )
  );
  const shared = m['admin.aiTools.shared']();
  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-3 rounded-lg border p-4">
        <h3 className="font-medium">{shared}</h3>
        <p className="text-muted-foreground text-sm">
          {m['admin.aiTools.help']()}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {registry.modes.map((mode) => {
            const name = modelKey('shared', mode);
            return (
              <div key={mode} className="min-w-0 space-y-1">
                <label className="text-sm font-medium" htmlFor={name}>
                  {modeName(mode)}
                </label>
                {input(
                  name,
                  shared + ' · ' + modeName(mode),
                  registry.defaults[mode]!
                )}
              </div>
            );
          })}
        </div>
      </div>
      {affected.length > 0 && (
        <p
          role="status"
          className="bg-muted rounded-lg p-3 text-sm break-words"
        >
          {m['admin.aiTools.impact']()} ({affected.length}) ·{' '}
          {affected.map((r) => r.label).join(' / ')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 grow basis-48">
          <Search
            className="text-muted-foreground absolute top-2 left-2.5 size-4"
            aria-hidden
          />
          <Input
            type="search"
            className="pl-8"
            aria-label={m['admin.aiTools.search']()}
            placeholder={m['admin.aiTools.search']()}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex gap-1">
          {(
            [
              ['all', m['admin.aiTools.all']()],
              ['inherit', m['admin.aiTools.inherit']()],
              ['custom', m['admin.aiTools.custom']()],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              type="button"
              size="sm"
              aria-pressed={filter === id}
              variant={filter === id ? 'secondary' : 'ghost'}
              onClick={() => setFilter(id)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      <div className="divide-y rounded-lg border">
        {!visible.length && (
          <p className="text-muted-foreground p-4 text-sm">
            {m['admin.aiTools.none']()}
          </p>
        )}
        {visible.map(({ tool, label, entries }) => (
          <details key={tool.key} className="group/tool min-w-0">
            <summary className="flex cursor-pointer list-none items-center gap-3 p-3 [&::-webkit-details-marker]:hidden">
              <div className="grid min-w-0 flex-1 items-center gap-2 sm:grid-cols-[1fr_2fr]">
                <div className="min-w-0">
                  <div className="font-medium break-words">{label}</div>
                  <div className="text-muted-foreground text-xs break-all">
                    {tool.id}
                  </div>
                </div>
                <div className="space-y-1">
                  {entries.map(({ mode, model, custom }) => (
                    <div
                      key={mode}
                      className="flex flex-wrap items-baseline gap-x-2 text-sm"
                    >
                      <span className="text-muted-foreground">
                        {modeName(mode)}
                      </span>
                      <span className="min-w-0 break-all">{model}</span>
                      <span className="text-muted-foreground text-xs">
                        {custom
                          ? m['admin.aiTools.custom']()
                          : m['admin.aiTools.inherit']() +
                            ' · ' +
                            (tool.inherit ? title(tool.inherit) : shared)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <ChevronDown
                className="size-4 shrink-0 group-open/tool:rotate-180"
                aria-hidden
              />
            </summary>
            <div className="bg-muted/30 grid gap-3 border-t p-3 sm:grid-cols-2">
              {entries.map(({ mode, name, custom, model }) => (
                <div className="min-w-0 space-y-1" key={name}>
                  <div className="flex min-h-7 items-center justify-between gap-2">
                    <label className="text-sm" htmlFor={name}>
                      {modeName(mode)}
                    </label>
                    {custom && (
                      <Button
                        size="sm"
                        type="button"
                        variant="ghost"
                        onClick={() => onChange(name, '')}
                      >
                        {m['admin.aiTools.reset']()}
                      </Button>
                    )}
                  </div>
                  {input(name, label + ' · ' + modeName(mode), model)}
                </div>
              ))}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
