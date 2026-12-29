import { revalidateLogic, useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { tDynamic } from '@/core/i18n/dynamic';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';

const levels = ['success', 'warning', 'error', 'pending'] as const;
export type LogLevel = (typeof levels)[number];

export const levelName = {
  success: () => tDynamic('admin.logs.level.success'),
  warning: () => tDynamic('admin.logs.level.warning'),
  error: () => tDynamic('admin.logs.level.error'),
  pending: () => tDynamic('admin.logs.level.pending'),
};

const day = z.union([z.iso.date(), z.literal('')]);
const filterSchema = z.object({
  level: z.enum(['', ...levels]),
  start: day,
  end: day,
  source: z.string(),
  actor: z.string(),
  q: z.string(),
});

const defaults: z.infer<typeof filterSchema> = {
  level: '',
  start: '',
  end: '',
  source: '',
  actor: '',
  q: '',
};

export type LogFilters = Partial<
  Record<'level' | 'from' | 'until' | 'source' | 'actor' | 'q', string>
>;

function localDay(date: string, dayOffset = 0) {
  const time = new Date(date + 'T00:00:00');
  time.setDate(time.getDate() + dayOffset);
  return String(time.getTime());
}

export function LogFilterForm({
  onApply,
}: {
  onApply: (filters: LogFilters) => void;
}) {
  const form = useForm({
    defaultValues: defaults,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: filterSchema.refine(
        ({ start, end }) => !start || !end || start <= end,
        { message: m['admin.logs.invalid_range']() }
      ),
    },
    onSubmit: ({ value }) => {
      onApply({
        level: value.level || undefined,
        from: value.start ? localDay(value.start) : undefined,
        until: value.end ? localDay(value.end, 1) : undefined,
        source: value.source.trim() || undefined,
        actor: value.actor.trim() || undefined,
        q: value.q.trim() || undefined,
      });
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
      className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3"
    >
      <form.Field name="level">
        {(field) => (
          <Field>
            <FieldLabel htmlFor="log-level">
              {m['admin.logs.level']()}
            </FieldLabel>
            <select
              id="log-level"
              className="border-input bg-background focus-visible:ring-ring h-8 w-full min-w-0 rounded-lg border px-2.5 text-sm focus-visible:ring-2 focus-visible:outline-none"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) =>
                field.handleChange(event.target.value as LogLevel | '')
              }
            >
              <option value="">{m['admin.logs.all_levels']()}</option>
              {levels.map((level) => (
                <option key={level} value={level}>
                  {levelName[level]()}
                </option>
              ))}
            </select>
          </Field>
        )}
      </form.Field>
      <form.Field name="start">
        {(field) => (
          <TextField
            field={field}
            label={m['admin.logs.start']()}
            type="date"
          />
        )}
      </form.Field>
      <form.Field name="end">
        {(field) => (
          <TextField field={field} label={m['admin.logs.end']()} type="date" />
        )}
      </form.Field>
      <form.Field name="source">
        {(field) => (
          <TextField field={field} label={m['admin.logs.source']()} />
        )}
      </form.Field>
      <form.Field name="actor">
        {(field) => <TextField field={field} label={m['admin.logs.actor']()} />}
      </form.Field>
      <form.Field name="q">
        {(field) => (
          <TextField
            field={field}
            label={m['admin.logs.keyword']()}
            type="search"
          />
        )}
      </form.Field>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-full">
        <Button type="submit" size="sm">
          {m['admin.logs.apply']()}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            form.reset();
            onApply({});
          }}
        >
          {m['admin.logs.reset']()}
        </Button>
        <form.Subscribe selector={(state) => state.errors}>
          {(errors) =>
            errors.length > 0 && (
              <p role="alert" className="text-destructive text-sm">
                {m['admin.logs.invalid_range']()}
              </p>
            )
          }
        </form.Subscribe>
      </div>
    </form>
  );
}
