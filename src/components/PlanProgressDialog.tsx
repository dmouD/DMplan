import { useState } from 'react';
import type { PlanTask } from '../types/models';
import { getPlanBacklog, getPlanDay, setPlanAmount, togglePlanStep } from '../core/planSchedule';
import type { PlanOccurrence } from '../core/planView';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { cn } from '@/lib/utils';

interface ProgressProps {
  row: PlanOccurrence;
  onSave: (task: PlanTask) => void;
  onClose: () => void;
}

export function PlanAmountDialog({ row, onSave, onClose }: ProgressProps) {
  // A date rollover while the dialog is open must not redirect yesterday's entry.
  const [{ date, target }] = useState(() => ({ date: row.date, target: row.day.target }));
  const [value, setValue] = useState(String(row.day.amount));
  const number = Number(value);
  const valid = value.trim() && Number.isSafeInteger(number) && number >= 0 && number <= Number.MAX_SAFE_INTEGER;
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="mr-4 break-all">记录进度 · {row.title}</DialogTitle>
          <DialogDescription>{date} · 建议 {target} {row.day.unit}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={event => {
            event.preventDefault();
            if (valid) {
              onSave(setPlanAmount(row.source, date, number));
              onClose();
            }
          }}
        >
          <Label htmlFor="plan-amount">当日已完成总量（{row.day.unit}）</Label>
          <div className="flex items-center gap-2">
            <Input autoFocus id="plan-amount" type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1}
              required value={value} onFocus={e => e.target.select()} onChange={e => setValue(e.target.value)} />
            <Button type="button" variant="outline" onClick={() => setValue(String(target))}>
              按建议填入
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">保存后会替换这一天的数量，填 0 可清空。</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>取消</Button>
            <Button type="submit" disabled={!valid}>保存进度</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PlanSteps({ task, date, checked, onSave, disabled }: {
  task: PlanTask;
  date: string;
  checked: string[];
  onSave: (task: PlanTask) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-1.5">
      {task.plan?.steps?.map(step => (
        <label key={step.id} className="flex cursor-pointer items-center gap-2 py-0.5 text-sm">
          <Checkbox checked={checked.includes(step.id)} disabled={disabled}
            onCheckedChange={() => onSave(togglePlanStep(task, date, step.id))} />
          <span className={cn('break-all', checked.includes(step.id) && 'text-muted-foreground line-through')}>
            {step.title}
          </span>
        </label>
      ))}
    </div>
  );
}

export function PlanBacklogDialog({ row, onSave, onClose }: ProgressProps) {
  const [offset, setOffset] = useState(0);
  const pageSize = 7;
  const lastOffset = Math.max(0, Math.floor((row.day.missedDays - 1) / pageSize) * pageSize);
  const page = Math.min(lastOffset, offset);
  const backlog = getPlanBacklog(row.source, row.date, pageSize, page);
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="mr-4 break-all">补录 · {row.title}</DialogTitle>
          <DialogDescription>
            {row.date} 之前还有 {row.day.missedDays} 次未完成。补录会更新对应日期的记录。
          </DialogDescription>
        </DialogHeader>
        {backlog.map(date => (
          <div role="group" aria-label={date} className="flex flex-wrap items-start justify-between gap-2 border-b pb-2.5" key={date}>
            <span className="text-sm font-medium tabular-nums">{date}</span>
            {row.plan?.tracking === 'check' ? (
              <Button variant="outline" size="xs" aria-label={`补打卡 · ${date}`} onClick={() => onSave(setPlanAmount(row.source, date, 1))}>
                补打卡
              </Button>
            ) : (
              <PlanSteps task={row.source} date={date} checked={getPlanDay(row.source, date).checkedSteps} onSave={onSave} />
            )}
          </div>
        ))}
        {!backlog.length && <p className="text-sm text-good">之前的任务都已完成。</p>}
        <DialogFooter>
          {lastOffset > 0 && <>
            <Button variant="outline" disabled={page === 0} onClick={() => setOffset(page - pageSize)}>上一页</Button>
            <Button variant="outline" disabled={page === lastOffset} onClick={() => setOffset(page + pageSize)}>下一页</Button>
          </>}
          <Button onClick={onClose}>完成</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
