import { useRef } from 'react';
import {
  BookOpen, CalendarCheck, CalendarDays, CalendarRange, CircleCheck, Hash,
  Layers, ListChecks, Plus, Repeat, Timer, X, type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { PlanSchedule, PlanStep, PlanTracking } from '../types/models';

type Option<T extends string> = [T, string, LucideIcon];

export const scheduleOptions: Option<PlanSchedule>[] = [
  ['once', '单次任务', CalendarCheck],
  ['range', '日期区间', CalendarRange],
  ['daily', '每日任务', Repeat],
  ['weekly', '每周重复', CalendarDays],
];

export const trackingOptions: Option<PlanTracking>[] = [
  ['check', '手动打卡', CircleCheck],
  ['quantity', '数量目标', Hash],
  ['subtasks', '子任务', ListChecks],
  ['deck', '牌组学习', Layers],
  ['focus', '番茄专注', Timer],
  ['reading', '阅读进度', BookOpen],
];

export function PlanChoices<T extends string>({
  name, label, value, options, onChange, locked, unavailable, hint, className,
}: {
  name: string;
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  locked: boolean;
  unavailable?: (value: T) => boolean;
  hint?: string;
  className: string;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 w-full text-sm leading-none font-medium">
        {label}
        {hint && <span className="ml-3 text-xs font-normal text-muted-foreground">{hint}</span>}
      </legend>
      <div className={cn('grid gap-1.5', className)}>
        {options.map(([key, text, Icon]) => (
          <label key={key} className="relative">
            <input
              className="peer sr-only"
              type="radio"
              name={name}
              checked={value === key}
              value={key}
              onChange={() => onChange(key)}
              disabled={locked || unavailable?.(key)}
            />
            <span className={cn(
              'flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-input text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors',
              'peer-enabled:hover:bg-muted peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50',
              'peer-checked:border-primary/50 peer-checked:bg-primary/10 peer-checked:text-brand-ink',
              'peer-disabled:cursor-default', value !== key && 'peer-disabled:opacity-45',
            )}>
              <Icon className="size-3.5" aria-hidden="true" />
              {text}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function newStep(): PlanStep {
  return { id: `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`, title: '' };
}

export function PlanSteps({
  steps, protectedIds, onChange, invalidField,
}: {
  steps: PlanStep[];
  protectedIds: Set<string>;
  onChange: (steps: PlanStep[]) => void;
  invalidField?: string;
}) {
  const focusNext = useRef<string | null>(null);
  const add = () => {
    const next = newStep();
    focusNext.current = next.id;
    onChange([...steps, next]);
  };

  return (
    <div className="space-y-2">
      {steps.map(({ id, title }, index) => (
        <div key={id} className="flex items-center gap-2">
          <span className="w-5 text-center text-xs text-muted-foreground tabular-nums">{index + 1}</span>
          <Input
            ref={(input) => {
              if (input && focusNext.current === id) {
                focusNext.current = null;
                input.focus();
              }
            }}
            id={`plan-step-${index}`}
            aria-label={`子任务 ${index + 1}`}
            aria-invalid={invalidField === `plan-step-${index}`}
            placeholder="填写子任务，按回车继续添加"
            value={title}
            onChange={(e) => onChange(steps.map(step => step.id === id ? { id, title: e.target.value } : step))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (!title.trim()) return;
              if (index === steps.length - 1) add();
              else document.getElementById(`plan-step-${index + 1}`)?.focus();
            }}
          />
          <Button
            type="button" variant="ghost" size="icon-sm"
            aria-label={`移除子任务 ${index + 1}`}
            title={protectedIds.has(id) ? '已打卡的子任务可以改名，需保留记录' : '移除子任务'}
            disabled={steps.length === 1 || protectedIds.has(id)}
            onClick={() => onChange(steps.filter(step => step.id !== id))}
          >
            <X />
          </Button>
        </div>
      ))}
      <Button type="button" size="sm" variant="soft" onClick={add}><Plus />添加子任务</Button>
    </div>
  );
}
