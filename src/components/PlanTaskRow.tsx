import { useState } from 'react';
import { BookOpen, Check, ChevronDown, ClipboardList, Layers, Pencil, Timer, Trash2 } from 'lucide-react';
import type { PlanTask } from '../types/models';
import { isAutomatic, isRecurring, nearestPlanDate, scheduleLabel, type PlanOccurrence } from '../core/planView';
import { setPlanAmount } from '../core/planSchedule';
import { PlanAmountDialog, PlanBacklogDialog, PlanSteps } from './PlanProgressDialog';
import { getPriorityMeta, TaskCheckIcon, TaskPriorityBadge, TaskPriorityStripe, TaskTitleText } from './TaskPriority';
import { Button } from './ui/button';
import { Progress } from './ui/progress';
import { cn } from '@/lib/utils';

export interface PlanActions {
  onToggleTask: (id: string) => void;
  onUpdateTask?: (task: PlanTask) => void;
  onStartDeckStudy?: (deckId: string) => void;
  onOpenReaderDoc?: (docId: string) => void;
  onFocusPlan?: (task: PlanTask) => void;
}

interface PlanTaskRowProps extends PlanActions {
  row: PlanOccurrence;
  today: string;
  className?: string;
  deckName?: string;
  onEdit?: (task: PlanTask) => void;
  onDelete?: (task: PlanTask) => void;
  onSelectDate?: (date: string) => void;
}

const policyLabels = { skip: '漏做跳过', carry: '漏做累积', redistribute: '漏做均摊' };

function PlanStatus({ row, today }: { row: PlanOccurrence; today: string }) {
  const { day, plan, metrics, date } = row;
  if (!plan) return null;
  if (metrics?.unavailable) {
    return <p className="text-xs text-hard">{metrics.unavailable}</p>;
  }
  const recurring = isRecurring(row);
  const check = plan.tracking === 'check';
  const steps = plan.tracking === 'subtasks';
  const counted = !check && !steps;
  const label = date === today ? '今日' : '当日';
  const progress = !check && day.goal && day.goal > 0 ? day.total / day.goal : null;
  return (
    <div className="space-y-2 text-xs text-muted-foreground tabular-nums">
      {metrics?.sourceName && (
        <p className="break-all">{metrics.sourceName} · 自动统计</p>
      )}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {!day.active ? (
          <span>{date < plan.startDate ? '尚未开始' : plan.endDate && date > plan.endDate ? '已结束' : '休息日'}</span>
        ) : counted && !(day.overallComplete && day.target === 0 && !day.amount) ? (
          <span className="font-semibold text-brand-ink">
            {day.overallComplete && day.target === 0 ? `${label} ${day.amount} ${day.unit}` : plan.schedule === 'range'
              ? `${label} ${day.amount} ${day.unit} · 建议 ${day.target} ${day.unit}`
              : `${label} ${day.amount} / ${day.target} ${day.unit}`}
          </span>
        ) : steps ? <span>{recurring ? label : ''}已完成 {day.checkedSteps.length} / {plan.steps?.length} 项</span> : null}
        {counted && plan.schedule !== 'once' && (
          <span>累计 {day.total}{day.goal !== null && ` / ${day.goal}`} {day.unit}</span>
        )}
        {recurring && (
          <>
            <span>达标 {day.doneDays} / {day.scheduled} 天</span>
            <span>连续 {day.streak} 次</span>
            <span>{policyLabels[plan.missed]}</span>
          </>
        )}
        {day.overallComplete ? (
          <span className="inline-flex items-center gap-0.5 font-semibold text-good"><Check className="size-3" />计划已完成</span>
        ) : (
          <>
            {day.completed && <span className="font-semibold text-good">{label}达标</span>}
            {day.daysLeft !== null && day.daysLeft > 0 && plan.schedule !== 'once' && (
              <span>还剩 {day.daysLeft} 天</span>
            )}
          </>
        )}
      </div>
      {progress !== null && !recurring && plan.schedule !== 'once' && (
        <Progress value={Math.min(100, progress * 100)} aria-label="计划总进度" className="h-1.5" />
      )}
      {plan.tracking === 'deck' && <p>每日建议仅供参考，学习上限保持不变。</p>}
      {plan.tracking === 'focus' && <p>完成番茄钟后自动计入。</p>}
    </div>
  );
}

export function PlanTaskRow({
  row, today, className, deckName, onEdit, onDelete, onToggleTask, onUpdateTask, onSelectDate,
  onStartDeckStudy, onOpenReaderDoc, onFocusPlan,
}: PlanTaskRowProps) {
  const { source, day, date, plan, completed, metrics } = row;
  const [dialog, setDialog] = useState<'amount' | 'backlog'>();
  const [showSteps, setShowSteps] = useState(true);
  const tracking = plan?.tracking ?? 'check';
  const canRecord = !plan || (day.active && date <= today && Boolean(onUpdateTask));
  const check = tracking === 'check';
  const quantity = tracking === 'quantity';
  const steps = tracking === 'subtasks';
  const manual = !isAutomatic(row);
  const interactive = steps || (manual && canRecord);
  const strikeTitle = plan?.schedule === 'range' ? day.overallComplete : completed;
  const span = plan && plan.schedule !== 'once'
    ? `${scheduleLabel(source)} · ${plan.startDate}${plan.endDate ? ' 至 ' + plan.endDate : ' 起'}`
    : `单次 · ${source.dueDate}`;
  const action = steps ? (showSteps ? '收起子任务' : '展开子任务')
    : quantity ? '记录进度' : completed ? '撤销完成' : '标记完成';
  const clickTitle = () => {
    if (steps) setShowSteps(!showSteps);
    else if (!plan) onToggleTask(row.id);
    else if (quantity) setDialog('amount');
    else if (check) onUpdateTask?.(setPlanAmount(source, date, completed ? 0 : 1));
  };
  const canLink = !metrics?.unavailable && (!plan || (day.active && date === today));
  const startDeck = canLink && tracking !== 'focus' && row.linkedDeckId && onStartDeckStudy;
  const read = canLink && row.linkedDocId && onOpenReaderDoc;
  const focus = canLink && tracking === 'focus' && onFocusPlan;
  const Icon = tracking === 'deck' ? Layers : tracking === 'focus' ? Timer : tracking === 'reading' ? BookOpen : ClipboardList;
  return (
    <div
      data-testid={onEdit ? 'planner-task-row' : 'today-task-row'}
      data-task-flip-id={row.id}
      data-completed={String(completed)}
      data-priority={row.priority}
      className={cn(
        'relative min-w-0 space-y-2 overflow-hidden rounded-lg border bg-subtle py-3 pr-3 pl-4 transition-[background-color,border-color] duration-300 ease-smooth',
        !completed && getPriorityMeta(row.priority).rowClass, className
      )}
    >
      <TaskPriorityStripe priority={row.priority} muted={completed} />
      <div className="flex items-start gap-1">
        <button type="button" disabled={!interactive}
          title={row.title}
          aria-pressed={interactive && check ? completed : undefined}
          aria-label={interactive ? `${action} · ${row.title}` : row.title}
          aria-expanded={steps ? showSteps : undefined}
          onClick={clickTitle}
          className="group/task flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default">
          {check || completed ? <TaskCheckIcon completed={completed} className="mt-0.5" />
            : <Icon className="mt-0.5 size-[18px] shrink-0 text-brand-ink" />}
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <TaskTitleText title={row.title} completed={strikeTitle} />
              <TaskPriorityBadge priority={row.priority} className={completed ? 'opacity-60' : undefined} />
              {steps && <ChevronDown className={cn('size-3.5 shrink-0', showSteps && 'rotate-180')} />}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
              {span}{!plan && deckName ? ` · ${deckName}` : ''}
              {!onEdit && !plan && ` · ${row.estimatedMinutes} min`}
            </span>
          </span>
        </button>
        {onEdit && (
          <Button size="icon-xs" variant="ghost" aria-label={`编辑计划 · ${row.title}`} title="编辑计划"
            className="text-muted-foreground" onClick={() => onEdit(source)}><Pencil /></Button>
        )}
        {onDelete && (
          <Button size="icon-xs" variant="ghost" aria-label={`删除计划 · ${row.title}`} title="删除计划"
            className="text-muted-foreground hover:bg-again-soft hover:text-again" onClick={() => onDelete(source)}><Trash2 /></Button>
        )}
      </div>
      {row.note && <p className="text-xs leading-relaxed break-all whitespace-pre-wrap text-muted-foreground">{row.note}</p>}
      <PlanStatus row={row} today={today} />
      {steps && showSteps && onUpdateTask && (
        <PlanSteps task={source} date={date} checked={day.checkedSteps} onSave={onUpdateTask} disabled={!canRecord} />
      )}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {plan && date > today && day.active && manual && <span className="text-xs text-muted-foreground">到当天可记录</span>}
        {plan && !day.active && onSelectDate && (
          <Button variant="outline" size="xs" onClick={() => onSelectDate(nearestPlanDate(source, today, metrics))}>
            查看日历
          </Button>
        )}
        {quantity && canRecord && <Button size="xs" variant="soft" onClick={clickTitle}>记录进度</Button>}
        {day.makeupDays > 0 && canRecord && (
          <Button size="xs" variant="outline" onClick={() => setDialog('backlog')}>
            补录 · 建议补 {day.makeupDays} 次
          </Button>
        )}
        {startDeck && <Button size="xs" variant="soft" onClick={() => startDeck(row.linkedDeckId!)}><Layers />去复习</Button>}
        {read && <Button size="xs" variant="soft" onClick={() => read(row.linkedDocId!)}><BookOpen />精读文档</Button>}
        {focus && <Button size="xs" variant="soft" onClick={() => focus(source)}><Timer />去专注</Button>}
      </div>
      {dialog === 'amount' && onUpdateTask && (
        <PlanAmountDialog row={row} onSave={onUpdateTask} onClose={() => setDialog(undefined)} />
      )}
      {dialog === 'backlog' && onUpdateTask && (
        <PlanBacklogDialog row={row} onSave={onUpdateTask} onClose={() => setDialog(undefined)} />
      )}
    </div>
  );
}
