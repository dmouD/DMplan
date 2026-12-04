import React from 'react';
import { ChevronsUp, Flag, Minus } from 'lucide-react';
import { PlanTask } from '../types/models';
import { cn } from '@/lib/utils';

export type TaskPriority = PlanTask['priority'];

interface PriorityMeta {
  label: string;
  shortLabel: string;
  rank: number;
  Icon: React.ComponentType<{ className?: string }>;
  /** Left accent stripe on task rows */
  accentClass: string;
  /** Badge / pill colors */
  badgeClass: string;
  /** Selected segment colors in the creation picker */
  segmentActiveClass: string;
  /** Small indicator dot */
  dotClass: string;
  /** Extra row tint for emphasis (only high priority) */
  rowClass: string;
}

export const PRIORITY_META: Record<TaskPriority, PriorityMeta> = {
  high: {
    label: '高优先级',
    shortLabel: '高',
    rank: 0,
    Icon: ChevronsUp,
    accentClass: 'bg-again',
    badgeClass: 'border-again/35 bg-again-soft text-again',
    segmentActiveClass: 'border-again/45 bg-again-soft text-again shadow-xs',
    dotClass: 'bg-again',
    rowClass: 'border-again/25',
  },
  medium: {
    label: '中优先级',
    shortLabel: '中',
    rank: 1,
    Icon: Flag,
    accentClass: 'bg-hard',
    badgeClass: 'border-hard/35 bg-hard-soft text-hard',
    segmentActiveClass: 'border-hard/45 bg-hard-soft text-hard shadow-xs',
    dotClass: 'bg-hard',
    rowClass: '',
  },
  low: {
    label: '常规',
    shortLabel: '常规',
    rank: 2,
    Icon: Minus,
    accentClass: 'bg-muted-foreground/35',
    badgeClass: 'border-border bg-muted text-muted-foreground',
    segmentActiveClass: 'border-foreground/20 bg-muted text-foreground shadow-xs',
    dotClass: 'bg-muted-foreground/60',
    rowClass: '',
  },
};

export const PRIORITY_ORDER: TaskPriority[] = ['high', 'medium', 'low'];

export function getPriorityMeta(priority: TaskPriority | undefined): PriorityMeta {
  return PRIORITY_META[priority ?? 'medium'] ?? PRIORITY_META.medium;
}

/**
 * Orders tasks for display: unfinished first, then high → medium → 常规,
 * then earliest due date. Original order breaks remaining ties (stable sort).
 */
export function sortTasksByPriority<T extends PlanTask>(tasks: T[]): T[] {
  return tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => {
      if (a.task.completed !== b.task.completed) return a.task.completed ? 1 : -1;
      const rankDiff = getPriorityMeta(a.task.priority).rank - getPriorityMeta(b.task.priority).rank;
      if (rankDiff !== 0) return rankDiff;
      if (a.task.dueDate !== b.task.dueDate) return a.task.dueDate < b.task.dueDate ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ task }) => task);
}

export const TaskPriorityBadge: React.FC<{
  priority: TaskPriority | undefined;
  className?: string;
}> = ({ priority, className }) => {
  const meta = getPriorityMeta(priority);
  const { Icon } = meta;
  return (
    <span
      data-testid="task-priority-badge"
      data-priority={priority ?? 'medium'}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-none font-semibold whitespace-nowrap',
        meta.badgeClass,
        className
      )}
    >
      <Icon className="size-3" />
      <span>{meta.label}</span>
    </span>
  );
};

/** Absolutely positioned left accent stripe; parent must be `relative overflow-hidden`. */
export const TaskPriorityStripe: React.FC<{
  priority: TaskPriority | undefined;
  muted?: boolean;
}> = ({ priority, muted }) => (
  <span
    aria-hidden="true"
    className={cn(
      'absolute inset-y-0 left-0 w-1',
      getPriorityMeta(priority).accentClass,
      muted && 'opacity-35'
    )}
  />
);

export const TaskPriorityPicker: React.FC<{
  value: TaskPriority;
  onChange: (value: TaskPriority) => void;
  className?: string;
}> = ({ value, onChange, className }) => (
  <div
    role="radiogroup"
    aria-label="任务优先级"
    data-testid="task-priority-picker"
    className={cn(
      'grid h-9 grid-cols-[1fr_1fr_1.3fr] gap-1 rounded-md border border-input bg-card p-1 shadow-xs',
      className
    )}
  >
    {PRIORITY_ORDER.map((p) => {
      const meta = PRIORITY_META[p];
      const active = value === p;
      return (
        <button
          key={p}
          type="button"
          role="radio"
          aria-checked={active}
          title={meta.label}
          data-priority-option={p}
          onClick={() => onChange(p)}
          className={cn(
            'inline-flex min-w-0 items-center justify-center gap-1 rounded-[5px] border border-transparent px-1 text-xs font-semibold whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
            active && meta.segmentActiveClass
          )}
        >
          <span className={cn('size-2 shrink-0 rounded-full', meta.dotClass)} />
          <span>{meta.shortLabel}</span>
        </button>
      );
    })}
  </div>
);
