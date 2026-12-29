import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PlannerDatePickerProps {
  value: string;
  onChange: (nextDate: string) => void;
  todayKey: string;
  summaryForDate?: (date: string) => { total: number; pending: number };
  taskSummaryByDate?: Record<string, { total: number; pending: number }>;
  className?: string;
}

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function parseDateKey(key: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

function formatDateKey(year: number, month: number, day: number): string {
  const d = new Date(year, month - 1, day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function addDaysToKey(baseKey: string, offsetDays: number): string {
  const { year, month, day } = parseDateKey(baseKey);
  return formatDateKey(year, month, day + offsetDays);
}

function getRelativeHint(dateKey: string, todayKey: string): string {
  const a = parseDateKey(dateKey);
  const b = parseDateKey(todayKey);
  const targetMs = new Date(a.year, a.month - 1, a.day).getTime();
  const todayMs = new Date(b.year, b.month - 1, b.day).getTime();
  const diffDays = Math.round((targetMs - todayMs) / 86_400_000);
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '明天';
  if (diffDays === 2) return '后天';
  if (diffDays === -1) return '昨天';
  return WEEKDAY_NAMES[new Date(a.year, a.month - 1, a.day).getDay()];
}

interface CalendarCell {
  key: string;
  day: number;
  inCurrentMonth: boolean;
}

export function buildMonthGrid(year: number, month: number): CalendarCell[] {
  // Monday-first index: Mon=0 ... Sun=6
  const firstOfMonth = new Date(year, month - 1, 1);
  const leadingCount = (firstOfMonth.getDay() + 6) % 7;
  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const dayOffset = i - leadingCount + 1;
    const cellDate = new Date(year, month - 1, dayOffset);
    cells.push({
      key: formatDateKey(
        cellDate.getFullYear(),
        cellDate.getMonth() + 1,
        cellDate.getDate()
      ),
      day: cellDate.getDate(),
      inCurrentMonth:
        cellDate.getFullYear() === year && cellDate.getMonth() + 1 === month,
    });
  }
  return cells;
}

export const PlannerDatePicker: React.FC<PlannerDatePickerProps> = ({
  value,
  onChange,
  todayKey,
  taskSummaryByDate,
  summaryForDate,
  className,
}) => {
  const parsedValue = useMemo(() => parseDateKey(value || todayKey), [value, todayKey]);
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(parsedValue.year);
  const [viewMonth, setViewMonth] = useState(parsedValue.month);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });

  useEffect(() => {
    if (open) {
      setViewYear(parsedValue.year);
      setViewMonth(parsedValue.month);
    }
  }, [open, parsedValue.year, parsedValue.month]);

  useLayoutEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const popoverWidth = 296;
      const popoverHeight = popoverRef.current?.offsetHeight || 344;
      const clampedLeft = Math.max(
        12,
        Math.min(rect.left, window.innerWidth - popoverWidth - 12)
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const openAbove = spaceBelow < popoverHeight + 16 && rect.top > popoverHeight + 16;
      const clampedTop = openAbove
        ? Math.max(12, rect.top - popoverHeight - 6)
        : Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - popoverHeight - 12));

      setCoords({ top: clampedTop, left: clampedLeft });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, viewYear, viewMonth]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const relativeHint = useMemo(
    () => getRelativeHint(value || todayKey, todayKey),
    [value, todayKey]
  );

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth() + 1);
  };

  const handleSelectDate = (nextKey: string) => {
    onChange(nextKey);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const quickPresets = [
    { label: '今天', key: todayKey },
    { label: '明天', key: addDaysToKey(todayKey, 1) },
    { label: '3天后', key: addDaysToKey(todayKey, 3) },
    { label: '下周', key: addDaysToKey(todayKey, 7) },
  ];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`查看日期 ${value || todayKey}`}
        data-testid="planner-due-date-trigger"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'flex h-9 w-full min-w-[172px] cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-card px-3 py-1 text-sm shadow-xs transition-[color,border-color,box-shadow] outline-none hover:border-primary/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30',
          open && 'border-ring ring-[3px] ring-ring/35',
          className
        )}
      >
        <span className="flex items-center gap-2 whitespace-nowrap">
          <Calendar className="size-4 shrink-0 text-primary" />
          <span
            data-testid="planner-due-date-value"
            className="font-mono text-[13.5px] font-semibold tracking-tight text-foreground tabular-nums"
          >
            {value || todayKey}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground whitespace-nowrap">
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
            {relativeHint}
          </span>
          <ChevronDown
            className={cn(
              'size-3.5 opacity-65 transition-transform duration-200',
              open && 'rotate-180'
            )}
          />
        </span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="选择计划日期"
            data-testid="planner-calendar-popover"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-50 w-[296px] rounded-xl border bg-popover p-3.5 text-popover-foreground shadow-float animate-modal-in select-none"
          >
            {/* Month Navigation Header */}
            <div className="mb-2.5 flex items-center justify-between">
              <button
                type="button"
                data-testid="calendar-prev-month"
                aria-label="上个月"
                onClick={() => shiftMonth(-1)}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground"
              >
                <ChevronLeft className="size-4" />
              </button>
              <div
                data-testid="calendar-month-label"
                className="text-sm font-extrabold tracking-tight text-foreground tabular-nums"
              >
                {viewYear} 年 {String(viewMonth).padStart(2, '0')} 月
              </div>
              <button
                type="button"
                data-testid="calendar-next-month"
                aria-label="下个月"
                onClick={() => shiftMonth(1)}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground"
              >
                <ChevronRight className="size-4" />
              </button>
            </div>

            {/* 7-Column Weekday Header */}
            <div className="mb-1 grid grid-cols-7 gap-1 text-center">
              {WEEKDAY_HEADERS.map((wd) => (
                <span
                  key={wd}
                  className="py-1 text-[11px] font-bold text-muted-foreground"
                >
                  {wd}
                </span>
              ))}
            </div>

            {/* Full 6x7 Month Calendar Grid */}
            <div className="grid grid-cols-7 gap-1" data-testid="calendar-days-grid">
              {cells.map((cell) => {
                const isSelected = cell.key === value;
                const isToday = cell.key === todayKey;
                const summary = summaryForDate?.(cell.key) ?? taskSummaryByDate?.[cell.key];
                const hasTasks = Boolean(summary && summary.total > 0);
                return (
                  <button
                    key={cell.key}
                    type="button"
                    data-date-key={cell.key}
                    aria-pressed={isSelected}
                    aria-current={isToday ? 'date' : undefined}
                    aria-label={`${cell.key}，${summary?.total ? `已完成 ${summary.total - summary.pending} / ${summary.total} 项` : '暂无任务'}`}
                    onClick={() => handleSelectDate(cell.key)}
                    className={cn(
                      'relative inline-flex h-8 w-full cursor-pointer items-center justify-center rounded-lg text-xs font-semibold tabular-nums transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isSelected
                        ? 'bg-primary font-extrabold text-primary-foreground shadow-xs'
                        : isToday
                        ? 'bg-primary/12 font-extrabold text-primary ring-1 ring-primary/45 hover:bg-primary/20'
                        : cell.inCurrentMonth
                        ? 'text-foreground hover:bg-muted'
                        : 'text-muted-foreground/45 hover:bg-muted/60 hover:text-muted-foreground'
                    )}
                  >
                    <span>{cell.day}</span>
                    {hasTasks && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'pointer-events-none absolute bottom-1 size-1 rounded-full',
                          isSelected
                            ? 'bg-primary-foreground'
                            : summary!.pending > 0
                            ? 'bg-hard'
                            : 'bg-good'
                        )}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Quick Date Shortcuts */}
            <div className="mt-3 flex items-center justify-between gap-1.5 border-t pt-2.5">
              {quickPresets.map((preset) => {
                const active = value === preset.key;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    data-testid={`calendar-quick-${preset.label}`}
                    onClick={() => handleSelectDate(preset.key)}
                    className={cn(
                      'flex-1 cursor-pointer rounded-md border px-2 py-1 text-[11.5px] font-semibold transition-colors',
                      active
                        ? 'border-primary/45 bg-primary/12 text-brand-ink'
                        : 'border-border bg-subtle text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
