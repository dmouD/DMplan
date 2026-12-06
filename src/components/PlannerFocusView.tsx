import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarPlus,
  ClipboardList,
  Coffee,
  Lock,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import { DMplanDatabase, PlanTask } from '../types/models';
import { computeDeckStats } from '../core/analytics';
import { toLocalDateKey } from '../core/fsrs';
import { PomodoroController, usePomodoro } from '../core/usePomodoro';
import { PlannerDatePicker } from './PlannerDatePicker';
import {
  getPriorityMeta,
  sortTasksByPriority,
  TaskCheckIcon,
  TaskPriority,
  TaskPriorityBadge,
  TaskPriorityPicker,
  TaskPriorityStripe,
  TaskTitleText,
  useTaskListFlip,
} from './TaskPriority';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

interface PlannerFocusViewProps {
  db: DMplanDatabase;
  pomodoro?: PomodoroController;
  onAddTask: (task: Omit<PlanTask, 'id' | 'createdAt'>) => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onRecordFocusSession?: (params: {
    minutes: number;
    mode: 'pomodoro' | 'immersive' | 'reading';
    linkedDeckId?: string;
    note?: string;
  }) => void;
  onPostponeAllDue: (days: number) => void;
  onStartDeckStudy?: (deckId: string) => void;
}

export const PlannerFocusView: React.FC<PlannerFocusViewProps> = ({
  db,
  pomodoro: externalPomodoro,
  onAddTask,
  onToggleTask,
  onDeleteTask,
  onRecordFocusSession,
  onPostponeAllDue,
  onStartDeckStudy,
}) => {
  const todayKey = toLocalDateKey(new Date());

  // Fallback local Pomodoro controller when mounted standalone (e.g. unit tests)
  const fallbackPomodoro = usePomodoro({
    defaultDurationMinutes: db.settings.focusDurationMinutes || 25,
    resolveDeckName: (deckId) => db.decks.find((d) => d.id === deckId)?.name,
    onComplete: (params) => onRecordFocusSession?.(params),
  });
  const pomodoro = externalPomodoro ?? fallbackPomodoro;

  // Task creation state
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(todayKey);
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [estimatedMinutes] = useState(25);
  const [linkedDeckId, setLinkedDeckId] = useState('');

  // Local UI state for emergency exit dialog & vacation postpone selector
  const [abandonDialogOpen, setAbandonDialogOpen] = useState(false);
  const [postponeDays, setPostponeDays] = useState(1);

  const {
    presetMinutes,
    secondsLeft,
    running,
    strictLock,
    isStrictlyLocked,
    focusDeckId,
    focusNote,
    lastCompletedSummary,
    selectPreset,
    toggleRunning,
    reset,
    abandon,
    setStrictLock,
    setFocusDeckId,
    setFocusNote,
  } = pomodoro;

  const selectedFocusDeck = useMemo(
    () => db.decks.find((d) => d.id === focusDeckId) ?? null,
    [db.decks, focusDeckId]
  );

  const taskSummaryByDate = useMemo(() => {
    const map: Record<string, { total: number; pending: number }> = {};
    for (const t of db.tasks) {
      const entry = (map[t.dueDate] ??= { total: 0, pending: 0 });
      entry.total += 1;
      if (!t.completed) entry.pending += 1;
    }
    return map;
  }, [db.tasks]);

  const sortedTasks = useMemo(
    () => sortTasksByPriority(db.tasks.filter((t) => t.dueDate === dueDate)),
    [db.tasks, dueDate]
  );
  const completedDayTaskCount = useMemo(
    () => sortedTasks.filter((t) => t.completed).length,
    [sortedTasks]
  );
  const { containerRef: plannerTasksRef, getRowAnimClass: getPlannerRowAnimClass } =
    useTaskListFlip(sortedTasks);

  const selectedFocusDeckStats = useMemo(() => {
    if (!selectedFocusDeck) return null;
    return computeDeckStats(db, selectedFocusDeck.id);
  }, [db, selectedFocusDeck]);

  const handleConfirmAbandon = () => {
    setAbandonDialogOpen(false);
    abandon();
  };

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddTask({
      title: title.trim(),
      dueDate,
      priority,
      completed: false,
      estimatedMinutes,
      linkedDeckId: linkedDeckId || undefined,
    });
    setTitle('');
  };

  const totalSeconds = Math.max(1, presetMinutes * 60);
  const progressRatio = Math.min(1, Math.max(0, (totalSeconds - secondsLeft) / totalSeconds));
  const ringRadius = 112;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - progressRatio);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        {/* Left: Study Plan Manager */}
        <Card className="gap-5">
          <CardHeader>
            <CardTitle className="text-[17px] font-bold">阶段学习与复习日程规划</CardTitle>
            <CardAction className="flex items-center gap-1.5">
              {dueDate !== todayKey && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid="planner-back-today-btn"
                  onClick={() => setDueDate(todayKey)}
                  className="h-6 px-2 text-xs text-primary hover:text-primary"
                >
                  回到今天
                </Button>
              )}
              <Badge variant="soft" className="tabular-nums">
                {dueDate === todayKey ? '今日' : dueDate} · {completedDayTaskCount}/{sortedTasks.length}
              </Badge>
            </CardAction>
          </CardHeader>

          <CardContent className="flex flex-col gap-5">
            <form
              onSubmit={handleCreateTask}
              className="flex flex-col gap-2.5 rounded-xl border bg-subtle p-3.5"
            >
              <Input
                className="input-field bg-card"
                placeholder="新增学习计划，例如：精读 EKF 状态协方差推导并刷完 20 张卡片..."
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(184px,1fr)_minmax(184px,1.05fr)]">
                <PlannerDatePicker
                  value={dueDate}
                  onChange={setDueDate}
                  todayKey={todayKey}
                  taskSummaryByDate={taskSummaryByDate}
                />
                <TaskPriorityPicker value={priority} onChange={setPriority} />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                <NativeSelect
                  className="select-field bg-card"
                  value={linkedDeckId}
                  onChange={(e) => setLinkedDeckId(e.target.value)}
                >
                  <NativeSelectOption value="">关联学科牌组（可选）</NativeSelectOption>
                  {db.decks.map((d) => (
                    <NativeSelectOption key={d.id} value={d.id}>
                      {d.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button type="submit" className="shrink-0">
                  <CalendarPlus />
                  <span>添加计划</span>
                </Button>
              </div>
            </form>

            {sortedTasks.length === 0 ? (
              <Empty className="border p-6 md:p-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ClipboardList />
                  </EmptyMedia>
                  <EmptyDescription>
                    {dueDate === todayKey
                      ? '今日暂无学习计划，在上方添加第一条吧'
                      : `${dueDate} 当天暂无学习计划，可在上方直接添加`}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div ref={plannerTasksRef} className="flex flex-col gap-2">
                {sortedTasks.map((task) => {
                  const deckName = db.decks.find((d) => d.id === task.linkedDeckId)?.name;
                  return (
                    <div
                      key={task.id}
                      data-testid="planner-task-row"
                      data-task-flip-id={task.id}
                      data-completed={task.completed ? 'true' : 'false'}
                      data-priority={task.priority}
                      className={cn(
                        getPlannerRowAnimClass(task.id),
                        'relative flex items-center justify-between gap-2.5 overflow-hidden rounded-lg border bg-subtle py-2.5 pr-2 pl-4 transition-[background-color,border-color,opacity] duration-300 ease-smooth hover:bg-muted',
                        !task.completed && getPriorityMeta(task.priority).rowClass
                      )}
                    >
                      <TaskPriorityStripe priority={task.priority} muted={task.completed} />
                      <button
                        type="button"
                        onClick={() => onToggleTask(task.id)}
                        className="group/task flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        <TaskCheckIcon completed={task.completed} />
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <TaskTitleText title={task.title} completed={task.completed} />
                            <TaskPriorityBadge
                              priority={task.priority}
                              className={task.completed ? 'opacity-50' : undefined}
                            />
                          </div>
                          <div
                            className={cn(
                              'mt-0.5 text-xs text-muted-foreground transition-opacity duration-300',
                              task.completed && 'opacity-75'
                            )}
                          >
                            截止：{task.dueDate}
                            {deckName ? ` · 联动牌组：${deckName}` : ''}
                          </div>
                        </div>
                      </button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-again hover:bg-again-soft hover:text-again"
                        onClick={() => onDeleteTask(task.id)}
                        title="删除任务"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Pomodoro Timer + Vacation Workload Balancer */}
        <div className="flex flex-col gap-6">
          <Card className="hero-glow items-center text-center">
            <CardContent className="flex w-full flex-col items-center">
              <div className="flex items-center gap-2">
                <Badge variant="soft">沉浸番茄专注钟</Badge>
                {strictLock && (
                  <Badge
                    variant="outline"
                    className="gap-1 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  >
                    <Lock className="size-3" />
                    <span>强制锁就绪</span>
                  </Badge>
                )}
              </div>

              <div
                data-testid="pomodoro-clock"
                className="mt-4 mb-4 text-[54px] leading-none font-extrabold tracking-[0.03em] tabular-nums"
              >
                {mm}:{ss}
              </div>

              <div className="mb-4 flex flex-wrap justify-center gap-2">
                {[15, 25, 45, 60].map((m) => (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    className="rounded-full"
                    variant={presetMinutes === m ? 'default' : 'outline'}
                    aria-pressed={presetMinutes === m}
                    disabled={isStrictlyLocked}
                    onClick={() => selectPreset(m)}
                  >
                    {m} 分钟
                  </Button>
                ))}
              </div>

              <div className="mb-4 flex w-full flex-col gap-2 text-left">
                <NativeSelect
                  className="select-field"
                  value={focusDeckId}
                  disabled={isStrictlyLocked}
                  onChange={(e) => setFocusDeckId(e.target.value)}
                >
                  <NativeSelectOption value="">
                    选择本次专注关联的学科牌组（可选 · 用于打卡归类与快捷复习）
                  </NativeSelectOption>
                  {db.decks.map((d) => (
                    <NativeSelectOption key={d.id} value={d.id}>
                      {d.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>

                {selectedFocusDeck && selectedFocusDeckStats && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/[0.06] px-3 py-2 text-xs">
                    <span className="flex items-center gap-1.5 font-medium text-foreground">
                      <BookOpen className="size-3.5 shrink-0 text-primary" />
                      <span>
                        已关联「<strong>{selectedFocusDeck.name}</strong>」· 待复习{' '}
                        <strong className="tabular-nums">{selectedFocusDeckStats.dueCount}</strong> 张 · 完成后计入该牌组打卡
                      </span>
                    </span>
                    {onStartDeckStudy && !isStrictlyLocked && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="h-6 px-2 text-primary hover:text-primary"
                        onClick={() => onStartDeckStudy(selectedFocusDeck.id)}
                      >
                        <Play className="size-3" fill="currentColor" />
                        <span>直接去刷该牌组</span>
                      </Button>
                    )}
                  </div>
                )}

                <Input
                  className="input-field"
                  disabled={isStrictlyLocked}
                  placeholder="专注目标备注（如：手推卡尔曼滤波增益公式）"
                  value={focusNote}
                  onChange={(e) => setFocusNote(e.target.value)}
                />
              </div>

              {/* Strict Focus Lock Switch */}
              <div
                className={cn(
                  'mb-5 flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors',
                  strictLock
                    ? 'border-amber-500/45 bg-amber-500/[0.08]'
                    : 'border-border bg-subtle/70'
                )}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <div
                    className={cn(
                      'mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg transition-colors',
                      strictLock
                        ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {strictLock ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
                  </div>
                  <div className="min-w-0">
                    <Label
                      htmlFor="pomodoro-strict-lock"
                      className="cursor-pointer text-xs font-bold text-foreground"
                    >
                      开启强制专注锁
                    </Label>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                      开启计时后全屏锁定当前界面，倒计时结束前禁止切换其他页面。
                    </p>
                  </div>
                </div>
                <Switch
                  id="pomodoro-strict-lock"
                  data-testid="pomodoro-strict-lock"
                  checked={strictLock}
                  disabled={isStrictlyLocked}
                  onCheckedChange={(checked) => setStrictLock(checked === true)}
                />
              </div>

              <div className="flex flex-wrap justify-center gap-2.5">
                <Button
                  type="button"
                  size="xl"
                  data-testid="pomodoro-start-btn"
                  onClick={toggleRunning}
                >
                  {running ? (
                    <Pause />
                  ) : strictLock ? (
                    <Lock />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                  <span>
                    {running
                      ? '暂停计时'
                      : strictLock
                      ? '锁定并开始专注'
                      : '开始专注'}
                  </span>
                </Button>
                <Button
                  type="button"
                  size="xl"
                  variant="outline"
                  disabled={isStrictlyLocked}
                  onClick={reset}
                >
                  <RotateCcw />
                  <span>重置</span>
                </Button>
              </div>

              {running && !strictLock && (
                <p className="mt-3 text-xs text-muted-foreground">
                  后台持续计时中 · 可自由切换去复习卡片或精读，倒计时不会中断
                </p>
              )}

              {lastCompletedSummary && (
                <div className="mt-4 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-left text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                    <Sparkles className="size-3.5 shrink-0" />
                    <span>
                      已完成 {lastCompletedSummary.minutes} 分钟番茄专注，已记入今日打卡！
                    </span>
                  </span>
                  {lastCompletedSummary.deckId && onStartDeckStudy && (
                    <Button
                      type="button"
                      size="xs"
                      onClick={() => onStartDeckStudy(lastCompletedSummary.deckId!)}
                    >
                      <Play className="size-3" fill="currentColor" />
                      <span>立即复习「{lastCompletedSummary.deckName}」</span>
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Workload / Vacation Postpone Card */}
          <Card className="gap-4 py-5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15.5px] font-bold">
                <Coffee className="size-[18px] text-chart-3" />
                复习压力调节 · 假期免堆积顺延
              </CardTitle>
              <CardDescription className="text-[12.5px] leading-relaxed">
                遇到考试周、出差或休息日导致卡片堆积时，可将所有在学卡片的计划复习时间整体向后平移，避免任务雪崩带来畏难情绪。
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex gap-2">
                <NativeSelect
                  className="select-field"
                  value={postponeDays}
                  onChange={(e) => setPostponeDays(Number(e.target.value))}
                >
                  <NativeSelectOption value={1}>整体顺延 1 天</NativeSelectOption>
                  <NativeSelectOption value={2}>整体顺延 2 天</NativeSelectOption>
                  <NativeSelectOption value={3}>整体顺延 3 天</NativeSelectOption>
                  <NativeSelectOption value={7}>整体顺延 7 天（长假模式）</NativeSelectOption>
                </NativeSelect>
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => onPostponeAllDue(postponeDays)}
                >
                  执行顺延
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Full-Viewport Strict Focus Lock Overlay */}
      {isStrictlyLocked && (
        <div
          data-testid="pomodoro-lock-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="番茄钟强制专注锁定中"
          className="fixed inset-0 z-[45] flex flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top,color-mix(in_srgb,var(--primary)_14%,var(--background))_0%,var(--background)_70%)] px-6 py-10 text-center backdrop-blur-2xl animate-fade-in select-none"
        >
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/12 px-4 py-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
            <ShieldCheck className="size-4" />
            <span>强制专注锁生效中 · 倒计时结束前已禁止切换其他界面</span>
          </div>

          {/* Animated Circular Progress Ring + Giant Countdown */}
          <div className="relative flex size-[268px] items-center justify-center">
            <svg
              aria-hidden="true"
              className="absolute inset-0 size-full -rotate-90"
              viewBox="0 0 268 268"
            >
              <circle
                cx="134"
                cy="134"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="8"
                className="text-muted/70"
              />
              <circle
                cx="134"
                cy="134"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="text-primary transition-[stroke-dashoffset] duration-700 ease-out"
              />
            </svg>
            <div className="relative flex flex-col items-center">
              <div className="text-[64px] leading-none font-black tracking-tight tabular-nums text-foreground">
                {mm}:{ss}
              </div>
              <div className="mt-2 font-mono text-xs font-semibold text-muted-foreground tabular-nums">
                专注进度 {Math.round(progressRatio * 100)}% · 目标 {presetMinutes} 分钟
              </div>
            </div>
          </div>

          {/* Active Goal & Linked Deck Info */}
          <div className="mt-7 flex max-w-md flex-col items-center gap-2.5">
            {selectedFocusDeck && (
              <Badge variant="soft" className="gap-1.5 px-3 py-1 text-xs">
                <BookOpen className="size-3.5" />
                <span>当前专注牌组：{selectedFocusDeck.name}</span>
              </Badge>
            )}
            <p className="text-sm font-medium text-muted-foreground">
              {focusNote.trim() || '保持心流，远离干扰，完成本轮倒计时后将自动解锁并记录今日打卡。'}
            </p>
          </div>

          {/* High-Friction Emergency Exit Trigger */}
          <div className="mt-10">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="pomodoro-abandon-trigger"
              onClick={() => setAbandonDialogOpen(true)}
              className="text-xs text-muted-foreground/75 hover:bg-again-soft/60 hover:text-again"
            >
              <AlertTriangle className="size-3.5" />
              <span>紧急提前终止（不计入本次专注记录）</span>
            </Button>
          </div>
        </div>
      )}

      {/* Secondary Confirmation Dialog for Emergency Unlock */}
      <Dialog open={abandonDialogOpen} onOpenChange={setAbandonDialogOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold text-again">
              <AlertTriangle className="size-4" />
              <span>确认提前终止强制专注？</span>
            </DialogTitle>
            <DialogDescription className="pt-1 leading-relaxed">
              当前仍剩余 <strong className="font-mono text-foreground">{mm}:{ss}</strong>。如果现在提前解锁，本次专注将被视为放弃，<strong>不会计入今日专注时长与学习打卡</strong>。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:justify-end">
            <Button
              type="button"
              onClick={() => setAbandonDialogOpen(false)}
            >
              继续保持专注
            </Button>
            <Button
              type="button"
              variant="destructive"
              data-testid="pomodoro-confirm-abandon-btn"
              onClick={handleConfirmAbandon}
            >
              确认放弃并解锁
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
