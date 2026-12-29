import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './ui/button';
import { addPlanDays, addPlanMonths } from '../core/planSchedule';
import { buildMonthGrid, PlannerDatePicker } from './PlannerDatePicker';
import { cn } from '@/lib/utils';

interface PlanCalendarProps {
  date: string;
  today: string;
  monthly: boolean;
  onChange: (date: string) => void;
  summary: (date: string) => { total: number; pending: number };
}

const weekdays = ['一', '二', '三', '四', '五', '六', '日'];

export function PlanCalendar({ date, today, monthly, onChange, summary }: PlanCalendarProps) {
  const [year, month] = date.split('-').map(Number);
  const weekday = (new Date(date).getUTCDay() + 6) % 7;
  const cells = monthly ? buildMonthGrid(year, month) : weekdays.map((_, i) => {
    const key = addPlanDays(date, i - weekday);
    return { key, day: Number(key.slice(-2)), inCurrentMonth: true };
  });
  const previous = monthly ? addPlanMonths(date, -1) : addPlanDays(date, -7);
  const next = monthly ? addPlanMonths(date, 1) : addPlanDays(date, 7);

  return (
    <section aria-label={monthly ? '计划月历' : '本周计划'} className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="mr-auto">
          <PlannerDatePicker value={date} todayKey={today} onChange={onChange} summaryForDate={summary} />
        </div>
        {date !== today && (
          <Button variant="ghost" size="xs" data-testid="planner-back-today-btn" onClick={() => onChange(today)}>
            回到今天
          </Button>
        )}
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" aria-label={monthly ? '上个月' : '上一周'} disabled={!previous} onClick={() => onChange(previous)}>
            <ChevronLeft />
          </Button>
          <Button variant="outline" size="icon-sm" aria-label={monthly ? '下个月' : '下一周'} disabled={!next} onClick={() => onChange(next)}>
            <ChevronRight />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {monthly && weekdays.map((name) => (
          <span key={name} className="pb-1 text-xs text-muted-foreground">{name}</span>
        ))}
        {cells.map((cell, i) => {
          if (!cell.key) return <span key={i} />;
          const { pending, total } = summary(cell.key);
          const selected = cell.key === date;
          const current = cell.key === today;
          const done = total - pending;
          const label = total ? `已完成 ${done} / ${total} 项` : '暂无任务';
          return (
            <button
              key={cell.key}
              type="button"
              aria-pressed={selected}
              aria-current={current ? 'date' : undefined}
              aria-label={`${cell.key}，${label}`}
              title={`${cell.key} · ${label}`}
              data-plan-date={cell.key}
              className={cn(
                'flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg py-1.5 tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected ? 'bg-primary text-primary-foreground shadow-xs' :
                  'bg-subtle hover:bg-muted',
                !selected && current && 'bg-primary/10 text-brand-ink ring-1 ring-primary/40',
                !selected && !cell.inCurrentMonth && 'text-muted-foreground/70'
              )}
              onClick={() => onChange(cell.key)}
            >
              {!monthly && <span className="text-[11px] opacity-80">{weekdays[i]}</span>}
              <span className="text-sm leading-4 font-semibold">{cell.day}</span>
              {monthly ? (
                <span className={cn(
                  'h-3 text-[10px] leading-3',
                  !selected && (pending ? 'text-muted-foreground' : 'text-good')
                )}>{total ? `${done}/${total}` : ''}</span>
              ) : (
                <span className={cn('size-1 rounded-full', total > 0 &&
                  (selected ? 'bg-primary-foreground' : pending ? 'bg-hard' : 'bg-good'))} />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
