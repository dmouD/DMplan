import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-none font-semibold whitespace-nowrap transition-opacity duration-300 ease-smooth',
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
      'absolute inset-y-0 left-0 w-1 transition-opacity duration-300 ease-smooth',
      getPriorityMeta(priority).accentClass,
      muted && 'opacity-35'
    )}
  />
);

/** Animated circular checkbox with spring pop + SVG stroke-dashoffset draw on completion. */
export const TaskCheckIcon: React.FC<{
  completed: boolean;
  className?: string;
}> = ({ completed, className }) => {
  const prevCompletedRef = useRef<boolean>(completed);
  const [popping, setPopping] = useState(false);

  useEffect(() => {
    const wasCompleted = prevCompletedRef.current;
    prevCompletedRef.current = completed;
    if (!wasCompleted && completed) {
      setPopping(true);
      const timer = window.setTimeout(() => setPopping(false), 400);
      return () => window.clearTimeout(timer);
    }
    setPopping(false);
    return undefined;
  }, [completed]);

  return (
    <span
      aria-hidden="true"
      data-testid="task-check-icon"
      data-completed={completed ? 'true' : 'false'}
      className={cn(
        'relative inline-flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.75px] transition-[border-color,background-color,transform] duration-250 ease-smooth',
        completed
          ? 'border-good bg-good/14 text-good'
          : 'border-muted-foreground/65 bg-transparent text-transparent group-hover/task:border-good/70',
        popping && 'task-check-pop',
        className
      )}
    >
      <svg
        viewBox="0 0 18 18"
        fill="none"
        className="size-full"
      >
        <path
          d="M5 9.3L7.7 12L13.1 6.4"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={completed ? 0 : 1}
          className={cn(
            'transition-[stroke-dashoffset,opacity] duration-300 ease-smooth motion-reduce:transition-none',
            completed ? 'opacity-100 delay-[35ms]' : 'opacity-0'
          )}
        />
      </svg>
    </span>
  );
};

/** Task title with smooth left-to-right animated strikethrough sweep line. */
export const TaskTitleText: React.FC<{
  title: string;
  completed: boolean;
  className?: string;
}> = ({ title, completed, className }) => {
  const prevCompletedRef = useRef<boolean>(completed);
  const [sweeping, setSweeping] = useState(false);

  useEffect(() => {
    const wasCompleted = prevCompletedRef.current;
    prevCompletedRef.current = completed;
    if (!wasCompleted && completed) {
      setSweeping(true);
      const timer = window.setTimeout(() => setSweeping(false), 450);
      return () => window.clearTimeout(timer);
    }
    setSweeping(false);
    return undefined;
  }, [completed]);

  return (
    <span
      data-testid="task-title-text"
      data-completed={completed ? 'true' : 'false'}
      className={cn(
        'relative inline-flex max-w-full min-w-0 items-center text-sm font-semibold transition-colors duration-300 ease-smooth',
        completed ? 'text-muted-foreground/75' : 'text-foreground',
        className
      )}
    >
      <span className="min-w-0 truncate">{title}</span>
      <span
        aria-hidden="true"
        data-testid="task-strikethrough-line"
        data-active={completed ? 'true' : 'false'}
        style={{
          transform: completed
            ? 'translateY(-50%) scaleX(1)'
            : 'translateY(-50%) scaleX(0)',
        }}
        className={cn(
          'pointer-events-none absolute top-1/2 -right-0.5 -left-0.5 h-[2px] origin-left rounded-full transition-[transform,background-color,opacity] duration-350 ease-smooth motion-reduce:transition-none',
          completed
            ? sweeping
              ? 'scale-x-100 bg-good opacity-100'
              : 'scale-x-100 bg-foreground/55 opacity-100 dark:bg-foreground/60'
            : 'scale-x-0 bg-good opacity-0'
        )}
      />
    </span>
  );
};

/**
 * FLIP vertical reorder + completion flash choreography for sorted task lists.
 * Prevents CSS enter-animation restarts on existing rows when `sortTasksByPriority` moves them,
 * and smoothly glides rows from their old Y position to their new Y position.
 */
export function useTaskListFlip(tasks: ReadonlyArray<Pick<PlanTask, 'id' | 'completed'>>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevRectsRef = useRef<Map<string, number>>(new Map());
  const prevCompletedRef = useRef<Map<string, boolean>>(new Map());
  const mountedIdsRef = useRef<Set<string>>(new Set());
  const [flashingIds, setFlashingIds] = useState<Record<string, boolean>>({});

  const signature = tasks.map((t) => `${t.id}:${t.completed ? 1 : 0}`).join('|');

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const children = Array.from(
      container.querySelectorAll<HTMLElement>('[data-task-flip-id]')
    );
    const nextRects = new Map<string, number>();
    const newlyCompleted: string[] = [];

    for (const el of children) {
      const id = el.dataset.taskFlipId;
      if (!id) continue;
      nextRects.set(id, el.getBoundingClientRect().top);
    }

    for (const t of tasks) {
      const wasCompleted = prevCompletedRef.current.get(t.id);
      if (wasCompleted === false && t.completed) {
        newlyCompleted.push(t.id);
      }
      prevCompletedRef.current.set(t.id, t.completed);
      mountedIdsRef.current.add(t.id);
    }

    if (newlyCompleted.length > 0) {
      setFlashingIds((prev) => {
        const next = { ...prev };
        for (const id of newlyCompleted) next[id] = true;
        return next;
      });
      const timer = window.setTimeout(() => {
        setFlashingIds((prev) => {
          const next = { ...prev };
          for (const id of newlyCompleted) delete next[id];
          return next;
        });
      }, 540);
      // Clean up timer if unmounted, without cancelling FLIP below
      void timer;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!prefersReducedMotion && prevRectsRef.current.size > 0) {
      const newlyCompletedSet = new Set(newlyCompleted);
      const movedEls: Array<{ el: HTMLElement; isToggled: boolean }> = [];

      for (const el of children) {
        const id = el.dataset.taskFlipId;
        if (!id) continue;
        const prevTop = prevRectsRef.current.get(id);
        const nextTop = nextRects.get(id);
        if (prevTop === undefined || nextTop === undefined) continue;
        const deltaY = prevTop - nextTop;
        if (Math.abs(deltaY) < 1) continue;

        const isToggled = newlyCompletedSet.has(id);
        el.style.transition = 'none';
        el.style.transform = `translateY(${deltaY}px)`;
        el.style.zIndex = isToggled ? '2' : '1';
        movedEls.push({ el, isToggled });
      }

      if (movedEls.length > 0) {
        // Force synchronous layout before playing FLIP transform back to 0
        void container.offsetHeight;
        const raf = window.requestAnimationFrame(() => {
          for (const { el, isToggled } of movedEls) {
            const delayMs = isToggled ? 95 : 45;
            el.style.transition = `transform 400ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms`;
            el.style.transform = 'translateY(0)';
          }
        });
        const cleanupTimer = window.setTimeout(() => {
          for (const { el } of movedEls) {
            el.style.transition = '';
            el.style.transform = '';
            el.style.zIndex = '';
          }
        }, 540);
        prevRectsRef.current = nextRects;
        return () => {
          window.cancelAnimationFrame(raf);
          window.clearTimeout(cleanupTimer);
        };
      }
    }

    prevRectsRef.current = nextRects;
    return undefined;
  }, [signature, tasks]);

  const getRowAnimClass = (taskId: string) =>
    cn(
      !mountedIdsRef.current.has(taskId) && 'list-row-enter',
      flashingIds[taskId] && 'task-row-complete-flash'
    );

  return { containerRef, getRowAnimClass };
}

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
