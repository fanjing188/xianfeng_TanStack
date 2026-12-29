import type { ReactNode } from 'react';
import {
  Ban,
  Check,
  CircleDashed,
  Clock3,
  Dot,
  Minus,
  Play,
  TriangleAlert,
  X,
} from 'lucide-react';

import type { StepOutcome } from '@/lib/task-timeline';
import { m } from '@/paraglide/messages.js';

const neutral = 'bg-muted text-muted-foreground';
const active = 'bg-blue-500/10 text-blue-800 dark:text-blue-300';
const outcomes = {
  passed: [
    Check,
    'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300',
    () => m['jobs.step.passed'](),
  ],
  failed: [
    X,
    'bg-destructive/10 text-destructive dark:text-red-300',
    () => m['jobs.step.failed'](),
  ],
  unconfirmed: [
    TriangleAlert,
    'bg-amber-500/15 text-amber-900 dark:text-amber-200',
    () => m['jobs.step.unconfirmed'](),
  ],
  started: [Play, active, () => m['jobs.step.started']()],
  processing: [CircleDashed, active, () => m['jobs.step.processing']()],
  waiting: [Clock3, active, () => m['jobs.step.waiting']()],
  skipped: [Minus, neutral, () => m['jobs.step.skipped']()],
  canceled: [Ban, neutral, () => m['jobs.step.canceled']()],
  recorded: [Dot, neutral, () => m['jobs.step.recorded']()],
} as const;

export function StepBadge({ outcome }: { outcome: StepOutcome }) {
  const [, color, label] = outcomes[outcome];
  return (
    <span
      className={'shrink-0 rounded-md px-2 py-1 text-xs font-medium ' + color}
    >
      {label()}
    </span>
  );
}

export function TaskStep({
  title,
  outcome,
  time,
  action,
  children,
}: {
  title: string;
  outcome: StepOutcome;
  time: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const [Icon, color] = outcomes[outcome];
  return (
    <li className="before:border-border relative min-w-0 ps-8 pb-4 text-sm wrap-anywhere before:absolute before:start-2.5 before:top-6 before:bottom-0 before:border-s last:pb-0 last:before:hidden">
      <span
        className={
          'absolute start-0 top-0.5 grid size-5 place-items-center rounded-full ' +
          color
        }
      >
        <Icon className="size-3.5" strokeWidth={2.5} aria-hidden />
      </span>
      <div className="flex items-start justify-between gap-2">
        <span className="pt-0.5 font-medium">{title}</span>
        <StepBadge outcome={outcome} />
      </div>
      {children}
      <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center justify-between gap-x-2 text-xs tabular-nums">
        {time}
        {action}
      </div>
    </li>
  );
}
