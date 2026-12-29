import { useMemo, useState, type FormEvent } from 'react';
import { CalendarPlus, CircleAlert, PencilLine, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { buildDeckTree, type DeckNode } from '../core/analytics';
import { toLocalDateKey } from '../core/fsrs';
import { getPlanMetrics } from '../core/planLinks';
import { addPlanDays, countPlanDays, getPlanDay, isValidPlanDate } from '../core/planSchedule';
import type {
  DMplanDatabase, MissedPolicy, PlanDefinition, PlanMetrics, PlanSchedule, PlanTask, PlanTracking,
} from '../types/models';
import { newStep, PlanChoices, PlanSteps, scheduleOptions, trackingOptions } from './PlanEditorFields';
import { TaskPriorityPicker } from './TaskPriority';

interface PlanEditorProps {
  db: DMplanDatabase;
  date: string;
  task?: PlanTask;
  initialSchedule?: PlanSchedule;
  onSave: (task: Omit<PlanTask, 'id' | 'createdAt'>) => void;
  onClose: () => void;
}

const weekdayNames = ['一', '二', '三', '四', '五', '六', '日'];
const missedHints: Record<MissedPolicy, string> = {
  skip: '漏做的部分留在当天，之后照常进行。',
  carry: '漏做的部分全部加到下一个计划日。',
  redistribute: '把漏做的部分均摊到剩余的计划日。',
};
const maxTarget = 9_999_999;

function preview(task: PlanTask & { plan: PlanDefinition }, metrics?: PlanMetrics) {
  const { schedule, startDate, endDate, tracking, weekdays, steps, target, unit } = task.plan;
  const days = endDate ? countPlanDays(task.plan, startDate, endDate) : null;
  if (schedule === 'range' && tracking === 'check') return `${days} 天内任选一天打卡一次`;
  if (schedule === 'range' && tracking !== 'subtasks') {
    const today = toLocalDateKey();
    const date = today < startDate ? startDate : today > endDate! ? endDate! : today;
    const day = getPlanDay(task, date, metrics);
    const progress = `${day.total} / ${day.goal} ${day.unit}`;
    if (day.overallComplete) return `${progress} · 已达成目标`;
    if (today > endDate!) return `${progress} · 区间已结束`;
    return `${progress} · ${today < startDate ? '首日' : '今天'}建议 ${day.target} ${day.unit}`;
  }
  const goal = tracking === 'subtasks' ? `完成 ${steps?.length} 个子任务`
    : tracking === 'check' ? '打卡一次' : `${target} ${unit}`;
  if (schedule === 'once') return `${startDate} · ${goal}`;
  if (schedule === 'range') return `${days} 天内${goal}`;
  const frequency = schedule === 'daily' ? '每天' : `每周${weekdays?.map(day => weekdayNames[day - 1]).join('、')}`;
  const action = tracking === 'check' ? '手动打卡' : `每次${tracking === 'subtasks' ? '' : ' '}${goal}`;
  return `${frequency} · ${days === null ? '长期执行' : `共 ${days} 次`} · ${action}`;
}

export function PlanEditorDialog({ db, date, task, initialSchedule = 'range', onSave, onClose }: PlanEditorProps) {
  const original = task?.plan;
  const [title, setTitle] = useState(task?.title ?? '');
  const [priority, setPriority] = useState<PlanTask['priority']>(task?.priority ?? 'medium');
  const [note, setNote] = useState(task?.note ?? '');
  const [schedule, setSchedule] = useState<PlanSchedule>(original?.schedule ?? (task ? 'once' : initialSchedule));
  const [startDate, setStartDate] = useState(original?.startDate ?? task?.dueDate ?? date);
  const [duration, setDuration] = useState(30);
  const [customEnd, setCustomEnd] = useState(original?.schedule === 'once' ? undefined : original?.endDate);
  const [bounded, setBounded] = useState(Boolean(original?.endDate && ['daily', 'weekly'].includes(original.schedule)));
  const [weekdays, setWeekdays] = useState(original?.weekdays ?? [1, 2, 3, 4, 5]);
  const [tracking, setTracking] = useState<PlanTracking>(original?.tracking ?? 'check');
  const [quantity, setQuantity] = useState(String(original?.tracking === 'quantity' ? original.target ?? '' : ''));
  const [unit, setUnit] = useState(original?.tracking === 'quantity' ? original.unit ?? '次' : '次');
  const [minutes, setMinutes] = useState(String(original?.tracking === 'focus' ? original.target : db.settings.focusDurationMinutes || 25));
  const [steps, setSteps] = useState(() => original?.steps?.length ? original.steps : [newStep()]);
  const [deckId, setDeckId] = useState(task?.linkedDeckId ?? '');
  const [docId, setDocId] = useState(task?.linkedDocId ?? '');
  const [policy, setPolicy] = useState<MissedPolicy>(original?.missed ?? 'skip');
  const [submitted, setSubmitted] = useState(false);

  const history = useMemo(() => {
    const source = task?.plan ? getPlanMetrics(db, task) : undefined;
    const records = task?.plan?.records ?? {};
    const dates = [...Object.keys(records), ...Object.keys(source?.amounts ?? {})];
    return {
      locked: Boolean(task?.completed || dates.length || source?.initial),
      lastDate: dates.sort().at(-1),
      stepIds: new Set(Object.values(records).flatMap(record => record.stepIds ?? [])),
    };
  }, [task, db]);

  const decks = useMemo(() => {
    const options: { id: string; label: string }[] = [];
    function visit(nodes: DeckNode[], prefix: string) {
      for (const node of nodes) {
        const label = prefix + node.name;
        options.push({ id: node.id, label });
        visit(node.children, `${label} / `);
      }
    }
    visit(buildDeckTree(db.decks), '');
    return options;
  }, [db.decks]);

  const recurring = schedule === 'daily' || schedule === 'weekly';
  const range = schedule === 'range';
  const suggestedEnd = isValidPlanDate(startDate) ? addPlanDays(startDate, duration - 1) || '9999-12-31' : '';
  const endDate = schedule === 'once' ? startDate : range || bounded
    ? customEnd ?? (history.lastDate && history.lastDate > suggestedEnd ? history.lastDate : suggestedEnd) : undefined;
  const needsTarget = tracking === 'quantity' || tracking === 'focus';
  const library = tracking === 'deck' || tracking === 'reading';
  const automatic = library || tracking === 'focus';
  const target = Number(tracking === 'focus' ? minutes : quantity);
  const missed = range && (needsTarget || library) ? 'redistribute'
    : recurring && (endDate || policy !== 'redistribute') ? policy : 'skip';

  // Construct a fresh definition so hidden fields from earlier choices cannot leak into the saved plan.
  const plan = useMemo<PlanDefinition>(() => ({
    schedule, startDate, tracking, missed,
    ...(endDate !== undefined && { endDate }),
    ...(schedule === 'weekly' && { weekdays }),
    ...(needsTarget && { target, unit: tracking === 'focus' ? '分钟' : unit.trim() }),
    ...(tracking === 'subtasks' && { steps: steps.map(step => ({ ...step, title: step.title.trim() })) }),
    ...(!automatic && original?.records && { records: original.records }),
  }), [schedule, startDate, endDate, weekdays, tracking, missed, target, unit, needsTarget, steps, original, automatic]);

  const candidate = useMemo(() => ({
    id: task?.id ?? '', createdAt: task?.createdAt ?? '', title: task?.title ?? '',
    dueDate: endDate || startDate, priority, completed: task?.completed ?? false,
    estimatedMinutes: task?.estimatedMinutes ?? 25, plan,
    linkedDeckId: tracking === 'deck' || tracking === 'focus' ? deckId || undefined : undefined,
    linkedDocId: tracking === 'reading' ? docId || undefined : undefined,
  }), [task, plan, endDate, startDate, priority, tracking, deckId, docId]);
  const metrics = useMemo(() => automatic ? getPlanMetrics(db, candidate) : undefined, [automatic, db, candidate]);

  function validate(): [string, string] | undefined {
    if (submitted && !title.trim()) return ['plan-title', '请填写计划名称'];
    // The first completed pomodoro can lock a plan while its draft is still open.
    if (history.locked && original && (
      schedule !== original.schedule || startDate !== original.startDate || tracking !== original.tracking ||
      (schedule === 'weekly' && weekdays.join() !== original.weekdays?.join()) ||
      (tracking === 'quantity' && unit !== original.unit) ||
      (tracking === 'subtasks' && [...history.stepIds].some(id => !steps.some(step => step.id === id))) ||
      ((tracking === 'focus' || tracking === 'deck') && deckId !== (task?.linkedDeckId ?? '')) ||
      (tracking === 'reading' && docId !== (task?.linkedDocId ?? ''))
    )) return ['plan-title', '编辑期间新增了进度，请关闭后重新编辑'];
    if (!isValidPlanDate(startDate)) return ['plan-start', schedule === 'once' ? '请选择任务日期' : '请选择开始日期'];
    if (endDate !== undefined) {
      if (!isValidPlanDate(endDate)) return ['plan-end', '请选择结束日期'];
      if (endDate < startDate) return ['plan-end', '结束日期不能早于开始日期'];
      if (history.lastDate && endDate < history.lastDate) return ['plan-end', `请保留 ${history.lastDate} 的进度记录`];
    }
    if (schedule === 'weekly') {
      if (!weekdays.length) return ['plan-day-1', '每周至少选择一天'];
      if (!countPlanDays(plan, startDate, endDate ?? '9999-12-31')) return ['plan-end', '日期区间内没有选中的星期，请调整日期或重复日'];
    }
    if (needsTarget && (!Number.isSafeInteger(target) || target < 1 || target > maxTarget)) {
      return ['plan-target', '目标请填 1 至 9999999 的整数'];
    }
    if (tracking === 'quantity' && !unit.trim()) return ['plan-unit', '请填写数量单位，如道、公里、次'];
    if (tracking === 'subtasks') {
      const blank = steps.findIndex(step => !step.title.trim());
      if (blank !== -1) return [`plan-step-${blank}`, `请填写第 ${blank + 1} 个子任务`];
    }
    if (tracking === 'deck' && !deckId) return ['plan-source', decks.length ? '请选择要学习的牌组' : '请先在牌组中添加卡片'];
    if (tracking === 'reading' && !docId) return ['plan-source', db.documents.length ? '请选择要阅读的书籍' : '请先在书架导入书籍'];
    if (metrics?.unavailable) return ['plan-source', metrics.unavailable];
  }

  const recalculatesHistory = history.locked && original && (
    original.target !== plan.target || original.missed !== missed ||
    original.steps?.length !== plan.steps?.length ||
    (original.endDate !== endDate && missed === 'redistribute')
  );
  const issue = validate();
  const invalid = (id: string) => submitted && issue?.[0] === id;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!title.trim() || issue) {
      document.getElementById(!title.trim() ? 'plan-title' : issue![0])?.focus();
      return;
    }
    const wasManual = !original || !['deck', 'focus', 'reading'].includes(original.tracking);
    const preserveSingleCheck = original?.schedule === 'once' && original.tracking === 'check';
    onSave({
      title: title.trim(), priority, dueDate: candidate.dueDate,
      completed: candidate.completed, estimatedMinutes: candidate.estimatedMinutes,
      ...(note.trim() && { note: note.trim() }),
      ...(automatic && candidate.linkedDeckId && { linkedDeckId: candidate.linkedDeckId }),
      ...(automatic && candidate.linkedDocId && { linkedDocId: candidate.linkedDocId }),
      ...(!automatic && wasManual && task?.linkedDeckId && { linkedDeckId: task.linkedDeckId }),
      ...(!automatic && wasManual && task?.linkedDocId && { linkedDocId: task.linkedDocId }),
      ...(schedule === 'once' && tracking === 'check' && !preserveSingleCheck ? {} : { plan }),
    });
  }

  const HeaderIcon = task ? PencilLine : CalendarPlus;
  const sourceIsBook = tracking === 'reading';
  const sources = sourceIsBook ? db.documents.map(doc => ({ id: doc.id, label: doc.title })) : decks;
  const sourceId = sourceIsBook ? docId : deckId;
  const sourceLabel = sourceIsBook ? '关联书籍' : tracking === 'focus' ? '筛选牌组（可选）' : '关联牌组';
  const sourcePrompt = sourceIsBook ? '选择书籍' : tracking === 'focus' ? '全部番茄钟' : '选择牌组';
  const trackingHint = !range ? '牌组和阅读需选择日期区间' : undefined;

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-card p-0 sm:max-w-[680px]"
      >
        <DialogHeader className="flex-row items-center gap-3 border-b px-6 py-4 text-left">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-brand-ink">
            <HeaderIcon className="size-5" />
          </span>
          <div className="space-y-1.5 pr-6">
            <DialogTitle>{task ? '编辑计划' : '新建计划'}</DialogTitle>
            <DialogDescription className="text-xs">
              {history.locked ? `已有进度，频率、开始日期和完成方式${automatic ? '及关联来源' : ''}已锁定。变更请另建计划。` : '安排执行日期，再选择如何记录进度。'}
            </DialogDescription>
          </div>
        </DialogHeader>
        <form className="flex min-h-0 flex-col" noValidate onSubmit={submit}>
          <div className="space-y-4 overflow-y-auto overscroll-contain px-6 py-5">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_184px]">
              <div className="space-y-2">
                <Label htmlFor="plan-title">计划名称</Label>
                <Input
                  id="plan-title" placeholder="例如，完成高数第一轮复习" required autoComplete="off"
                  value={title} onChange={event => setTitle(event.target.value)} aria-invalid={invalid('plan-title')}
                />
              </div>
              <div className="space-y-2">
                <div className="text-sm leading-none font-medium">优先级</div>
                <TaskPriorityPicker value={priority} onChange={setPriority} />
              </div>
            </div>

            <PlanChoices
              name="schedule" label="执行频率" options={scheduleOptions} className="grid-cols-2 sm:grid-cols-4"
              locked={history.locked} value={schedule}
              onChange={next => {
                if (next !== 'range' && library) setTracking('check');
                setSchedule(next);
              }}
            />
            <div className={cn('grid gap-3', schedule !== 'once' && 'sm:grid-cols-2', range && 'sm:grid-cols-[1fr_1fr_auto]')}>
              <div className="min-w-0 space-y-2">
                <Label htmlFor="plan-start">{schedule === 'once' ? '任务日期' : '开始日期'}</Label>
                <Input
                  id="plan-start" type="date" max="9999-12-31" value={startDate} disabled={history.locked}
                  onChange={e => setStartDate(e.target.value)} aria-invalid={invalid('plan-start')}
                />
              </div>
              {schedule !== 'once' && (
                <div className="min-w-0 space-y-2">
                  <div className="flex h-3.5 items-center justify-between">
                    <Label htmlFor={endDate !== undefined ? 'plan-end' : 'plan-bounded'}>结束日期</Label>
                    {recurring && <Switch id="plan-bounded" size="sm" aria-label="设置结束日期" checked={bounded} onCheckedChange={setBounded} />}
                  </div>
                  {endDate !== undefined ? (
                    <Input
                      type="date" id="plan-end" value={endDate} min={history.lastDate ?? startDate} max="9999-12-31"
                      onChange={event => setCustomEnd(event.target.value)} aria-invalid={invalid('plan-end')}
                    />
                  ) : (
                    <Button type="button" variant="outline" className="w-full justify-start font-normal text-muted-foreground" onClick={() => setBounded(true)}>
                      长期执行，不设截止
                    </Button>
                  )}
                </div>
              )}
              {range && (
                <div className="flex items-end gap-1">
                  {[7, 30, 90].map(days => {
                    const last = addPlanDays(startDate, days - 1);
                    return (
                      <Button
                        key={days} type="button" size="sm" className="h-9 px-2 text-xs"
                        variant={endDate === last ? 'soft' : 'outline'}
                        disabled={!last || Boolean(history.lastDate && last < history.lastDate)}
                        onClick={() => { setDuration(days); setCustomEnd(undefined); }}
                      >{days} 天</Button>
                    );
                  })}
                </div>
              )}
            </div>
            {schedule === 'weekly' && (
              <div role="group" aria-label="每周重复日" className="grid grid-cols-7 gap-1.5">
                {weekdayNames.map((name, i) => {
                  const day = i + 1;
                  const selected = weekdays.includes(day);
                  return (
                    <Button
                      key={day} id={`plan-day-${day}`} type="button" size="sm" aria-pressed={selected}
                      disabled={history.locked} variant={selected ? 'soft' : 'outline'}
                      onClick={() => setWeekdays(selected ? weekdays.filter(item => item !== day) : [...weekdays, day].sort())}
                      className="px-0 text-xs"
                    >周{name}</Button>
                  );
                })}
              </div>
            )}

            <PlanChoices
              name="tracking" label="完成方式" options={trackingOptions} className="grid-cols-3 sm:grid-cols-6"
              value={tracking} onChange={setTracking} locked={history.locked} hint={trackingHint}
              unavailable={value => !range && (value === 'deck' || value === 'reading')}
            />
            {(needsTarget || automatic) && (
              <div className={cn('grid gap-3', needsTarget && 'sm:grid-cols-2')}>
                {needsTarget && (
                  <div className="space-y-2">
                    <Label htmlFor="plan-target">{recurring ? '每次目标' : '总目标'}{tracking === 'focus' && '（分钟）'}</Label>
                    <Input
                      type="number" inputMode="numeric" min="1" max={maxTarget} step="1" placeholder="填写目标数量"
                      id="plan-target" value={tracking === 'focus' ? minutes : quantity} aria-invalid={invalid('plan-target')}
                      onChange={e => tracking === 'focus' ? setMinutes(e.target.value) : setQuantity(e.target.value)}
                    />
                  </div>
                )}
                {tracking === 'quantity' && (
                  <div className="space-y-2">
                    <Label htmlFor="plan-unit">单位</Label>
                    <Input id="plan-unit" disabled={history.locked} value={unit} placeholder="道、页、次…" onChange={e => setUnit(e.target.value)} aria-invalid={invalid('plan-unit')} />
                  </div>
                )}
                {automatic && (
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="plan-source">{sourceLabel}</Label>
                    <NativeSelect
                      id="plan-source" value={sourceId} disabled={history.locked}
                      onChange={e => sourceIsBook ? setDocId(e.target.value) : setDeckId(e.target.value)}
                      aria-invalid={invalid('plan-source')}
                    >
                      <NativeSelectOption value="">{sourcePrompt}</NativeSelectOption>
                      {sourceId && !sources.some(source => source.id === sourceId) && (
                        <NativeSelectOption value={sourceId} disabled>{sourceIsBook ? '原书籍已移除' : '原牌组已移除'}</NativeSelectOption>
                      )}
                      {sources.map(source => <NativeSelectOption key={source.id} value={source.id}>{source.label}</NativeSelectOption>)}
                    </NativeSelect>
                  </div>
                )}
              </div>
            )}
            {tracking === 'subtasks' && (
              <PlanSteps steps={steps} onChange={setSteps} protectedIds={history.stepIds} invalidField={submitted ? issue?.[0] : undefined} />
            )}
            {(automatic || (range && needsTarget)) && (
              <p className="text-xs leading-5 text-muted-foreground">
                {tracking === 'deck' && '总数包含子牌组、未纳入复习的牌组和暂停卡。已学或标熟的卡片只计一次，学习限额不变。暂停或排除的卡片需恢复学习或手动标熟。'}
                {tracking === 'reading' && '计入已读进度。PDF 按原版视图的最远阅读页统计，其他书籍按标记为已精读的章节统计。'}
                {tracking === 'focus' && '只统计已完成的番茄钟。筛选牌组后也会统计其子牌组。'}
                {range && '剩余目标按剩余天数均摊。'}
              </p>
            )}
            {recurring && (
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="plan-missed">漏做时</Label>
                <NativeSelect
                  id="plan-missed" size="sm" containerClassName="w-44" value={missed}
                  onChange={event => setPolicy(event.target.value as MissedPolicy)}
                >
                  <NativeSelectOption value="skip">跳过，不顺延</NativeSelectOption>
                  <NativeSelectOption value="carry">顺延到下次</NativeSelectOption>
                  <NativeSelectOption value="redistribute" disabled={!endDate}>
                    {endDate ? '均摊到剩余日期' : '均摊需设置结束日期'}
                  </NativeSelectOption>
                </NativeSelect>
                <p className="text-xs text-muted-foreground">{missedHints[missed]}</p>
              </div>
            )}
            {recalculatesHistory && (
              <p role="status" className="rounded-lg bg-hard-soft p-2.5 text-xs leading-relaxed text-hard">
                保存后会按新规则重算历史达标天数和建议量。已记录的实际进度会保留。
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor="plan-note">备注<span className="text-xs font-normal text-muted-foreground">可选</span></Label>
              <Textarea id="plan-note" value={note} placeholder="补充执行细节或提醒自己…" className="min-h-12" onChange={e => setNote(e.target.value)} />
            </div>
          </div>

          <DialogFooter className="shrink-0 items-center border-t bg-muted/25 px-6 py-3.5 sm:gap-4">
            <div className="min-w-0 flex-1 text-xs leading-5 wrap-anywhere" aria-live="polite">
              {issue ? (
                <p role={submitted ? 'alert' : undefined} className={cn('flex items-center gap-2', submitted ? 'text-again' : 'text-muted-foreground')}>
                  <CircleAlert className="size-4 shrink-0" />{issue[1]}
                </p>
              ) : (
                <p className="flex items-center gap-2 font-medium text-brand-ink" data-testid="plan-preview">
                  <Sparkles className="size-4 shrink-0" /><span className="line-clamp-2">{preview(candidate, metrics)}</span>
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <DialogClose asChild><Button type="button" variant="outline">取消</Button></DialogClose>
              <Button type="submit">{task ? '保存修改' : '创建计划'}</Button>
            </div>
          </DialogFooter>
        </form>
        <DialogClose asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭" className="absolute top-5 right-5 text-muted-foreground"><X /></Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
