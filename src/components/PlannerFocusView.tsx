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
  Undo2,
  Unlock,
} from 'lucide-react';
import { DMplanDatabase, PlanTask, PostponeMode } from '../types/models';
import { buildDeckTree, computeDeckStats, DeckNode } from '../core/analytics';
import { toLocalDateKey } from '../core/fsrs';
import { planSmartPostpone, PostponePlanOptions } from '../core/postpone';
import { useStudyClock } from '../core/studyClock';
import {
  computeDeckSelectionMap,
  countDirectCardsByDeck,
  summarizeStudyScope,
} from '../core/studyScope';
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
  initialPostponeMode?: PostponeMode;
  onAddTask: (task: Omit<PlanTask, 'id' | 'createdAt'>) => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onRecordFocusSession?: (params: {
    minutes: number;
    mode: 'pomodoro' | 'immersive' | 'reading';
    linkedDeckId?: string;
    note?: string;
  }) => void;
  onPostponeAllDue?: (days: number) => void;
  onApplySmartPostpone?: (options: PostponePlanOptions) => void;
  onUndoLastPostpone?: () => void;
  onStartDeckStudy?: (deckId: string) => void;
}

export const PlannerFocusView: React.FC<PlannerFocusViewProps> = ({
  db,
  pomodoro: externalPomodoro,
  initialPostponeMode,
  onAddTask,
  onToggleTask,
  onDeleteTask,
  onRecordFocusSession,
  onPostponeAllDue,
  onApplySmartPostpone,
  onUndoLastPostpone,
  onStartDeckStudy,
}) => {
  const liveNow = useStudyClock(db.settings.dayRolloverHour);
  const todayKey = toLocalDateKey(liveNow);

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

  // Local UI state for emergency exit dialog & smart workload relief controls
  const [abandonDialogOpen, setAbandonDialogOpen] = useState(false);
  const [postponeMode, setPostponeMode] = useState<PostponeMode>(
    initialPostponeMode ?? 'vacation'
  );
  const [postponeSwitchDir, setPostponeSwitchDir] = useState<'left' | 'right' | null>(
    null
  );
  const [postponeDeckId, setPostponeDeckId] = useState<string>('');
  const [postponeDays, setPostponeDays] = useState(1);
  const [keepTodayLimit, setKeepTodayLimit] = useState(35);
  const [mercySpreadDays, setMercySpreadDays] = useState(5);

  const handleSelectPostponeMode = (nextMode: PostponeMode) => {
    if (nextMode === postponeMode) return;
    setPostponeSwitchDir(nextMode === 'mercy' ? 'right' : 'left');
    setPostponeMode(nextMode);
  };

  React.useEffect(() => {
    if (initialPostponeMode && initialPostponeMode !== postponeMode) {
      setPostponeSwitchDir(initialPostponeMode === 'mercy' ? 'right' : 'left');
      setPostponeMode(initialPostponeMode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPostponeMode]);

  const { flattenedDeckOptions, scopeSummary } = useMemo(() => {
    const tree = buildDeckTree(db.decks);
    const selMap = computeDeckSelectionMap(tree, countDirectCardsByDeck(db.cards));
    const sum = summarizeStudyScope(tree, selMap);
    const out: Array<{ id: string; label: string }> = [];
    const walk = (nodes: DeckNode[]) => {
      for (const n of nodes) {
        const indent = n.depth > 0 ? `${'　'.repeat(n.depth)}└ ` : '';
        const suffix = n.children.length > 0 ? '（含子章节）' : '';
        const excludedTag = selMap.get(n.id)?.state === 'unchecked' ? ' · 未纳入复习' : '';
        out.push({ id: n.id, label: `${indent}${n.name}${suffix}${excludedTag}` });
        if (n.children.length > 0) walk(n.children);
      }
    };
    walk(tree);
    return { flattenedDeckOptions: out, scopeSummary: sum };
  }, [db.decks, db.cards]);

  const currentPostponeOptions = useMemo<PostponePlanOptions>(
    () => ({
      mode: postponeMode,
      deckId: postponeDeckId || null,
      vacationDays: postponeDays,
      keepTodayLimit,
      spreadDays: mercySpreadDays,
    }),
    [postponeMode, postponeDeckId, postponeDays, keepTodayLimit, mercySpreadDays]
  );

  const postponePreview = useMemo(
    () => planSmartPostpone(db, currentPostponeOptions, liveNow),
    [db, currentPostponeOptions, liveNow]
  );

  const previewBuckets7 = useMemo(
    () => postponePreview.buckets.slice(0, 7),
    [postponePreview.buckets]
  );
  const previewChartMax = useMemo(
    () =>
      Math.max(
        4,
        ...previewBuckets7.map((b) => Math.max(b.beforeCount, b.afterCount))
      ),
    [previewBuckets7]
  );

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

          {/* Smart Workload Relief: Vacation Freeze & Backlog Mercy Card */}
          <Card id="workload-postpone-card" className="gap-4 py-5">
            <CardHeader className="pb-0">
              <CardTitle className="flex items-center gap-2 text-[15.5px] font-bold">
                <Coffee className="size-[18px] text-chart-3" />
                复习压力调节 · 智能顺延与抗雪崩削峰
              </CardTitle>
              <CardDescription className="text-[12.5px] leading-relaxed">
                不篡改真实记忆半衰期与历史记录；支持假期零打扰休眠，或按预测遗忘风险将超额积压柔和平摊到未来多天。
              </CardDescription>
            </CardHeader>

            <CardContent className="flex flex-col gap-3.5">
              {/* Dual Mode Segmented Switch with Smooth Sliding Glider */}
              <div
                role="tablist"
                aria-label="复习压力调节模式"
                data-testid="postpone-mode-tabs"
                className="relative grid grid-cols-2 gap-1 rounded-xl border bg-muted/80 p-1 select-none"
              >
                <span
                  aria-hidden="true"
                  data-testid="postpone-mode-glider"
                  style={{
                    width: 'calc(50% - 6px)',
                    transform:
                      postponeMode === 'vacation'
                        ? 'translate3d(0, 0, 0)'
                        : 'translate3d(calc(100% + 4px), 0, 0)',
                  }}
                  className="pointer-events-none absolute top-1 bottom-1 left-1 z-0 rounded-lg bg-card shadow-sm ring-1 ring-border/80 transition-[transform,box-shadow] duration-[360ms] ease-smooth will-change-transform"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={postponeMode === 'vacation'}
                  data-testid="postpone-mode-vacation"
                  onClick={() => handleSelectPostponeMode('vacation')}
                  className={cn(
                    'relative z-10 cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors duration-200',
                    postponeMode === 'vacation'
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  假期休眠顺延
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={postponeMode === 'mercy'}
                  data-testid="postpone-mode-mercy"
                  onClick={() => handleSelectPostponeMode('mercy')}
                  className={cn(
                    'relative z-10 cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors duration-200',
                    postponeMode === 'mercy'
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  积压智能削峰
                </button>
              </div>

              {/* Target Deck Scope */}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="postpone-deck-select" className="text-xs text-muted-foreground">
                  作用牌组范围
                </Label>
                <NativeSelect
                  id="postpone-deck-select"
                  data-testid="postpone-deck-select"
                  className="select-field"
                  value={postponeDeckId}
                  onChange={(e) => setPostponeDeckId(e.target.value)}
                >
                  <NativeSelectOption value="">
                    {scopeSummary.allIncluded
                      ? '全部知识牌组（全局统一调配）'
                      : `全部已选复习牌组（已排除 ${scopeSummary.excludedDecks} 项）`}
                  </NativeSelectOption>
                  {flattenedDeckOptions.map((opt) => (
                    <NativeSelectOption key={opt.id} value={opt.id}>
                      {opt.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>

              {/* Mode-Specific Controls with Directional Slide Transition */}
              <div
                key={postponeMode}
                className={cn(
                  postponeSwitchDir === 'right' && 'agent-panel-from-right',
                  postponeSwitchDir === 'left' && 'agent-panel-from-left'
                )}
              >
              {postponeMode === 'vacation' ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">休假免打扰天数（1 ~ 60 天）</span>
                    <span className="font-semibold text-foreground tabular-nums">
                      休眠 {postponeDays} 天后复工
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { days: 1, label: '1 天' },
                      { days: 2, label: '2 天' },
                      { days: 3, label: '3 天' },
                      { days: 7, label: '7 天长假' },
                    ].map((preset) => (
                      <button
                        key={preset.days}
                        type="button"
                        data-testid={`postpone-preset-${preset.days}`}
                        onClick={() => setPostponeDays(preset.days)}
                        className={cn(
                          'cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors',
                          postponeDays === preset.days
                            ? 'border-primary bg-primary/12 text-primary'
                            : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                        )}
                      >
                        {preset.label}
                      </button>
                    ))}
                    <div className="ml-auto flex items-center gap-1.5">
                      <Input
                        type="number"
                        min={1}
                        max={60}
                        aria-label="自定义休假天数"
                        data-testid="postpone-vacation-days-input"
                        value={postponeDays}
                        onChange={(e) => {
                          const raw = parseInt(e.target.value, 10);
                          if (Number.isFinite(raw)) {
                            setPostponeDays(Math.max(1, Math.min(60, raw)));
                          }
                        }}
                        className="h-7 w-16 px-2 text-center text-xs tabular-nums"
                      />
                      <span className="text-xs text-muted-foreground">天</span>
                    </div>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                    将历史逾期积压卡与未来 {postponeDays} 天内到期卡推迟至复工后并自动平摊防爆仓；远期稳固卡保持原计划不动。
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">今日优先保留张数（先救易忘卡）</span>
                      <div className="flex items-center gap-1">
                        <Input
                          type="number"
                          min={0}
                          max={500}
                          aria-label="今日保留复习张数"
                          data-testid="postpone-mercy-keep-input"
                          value={keepTodayLimit}
                          onChange={(e) => {
                            const raw = parseInt(e.target.value, 10);
                            if (Number.isFinite(raw)) {
                              setKeepTodayLimit(Math.max(0, Math.min(500, raw)));
                            }
                          }}
                          className="h-7 w-16 px-2 text-center text-xs tabular-nums"
                        />
                        <span className="text-xs text-muted-foreground">张</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[0, 20, 35, 50, 80].map((cap) => (
                        <button
                          key={cap}
                          type="button"
                          data-testid={`mercy-keep-preset-${cap}`}
                          onClick={() => setKeepTodayLimit(cap)}
                          className={cn(
                            'cursor-pointer rounded-lg border px-2 py-1 text-xs font-semibold transition-colors',
                            keepTodayLimit === cap
                              ? 'border-primary bg-primary/12 text-primary'
                              : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                          )}
                        >
                          {cap === 0 ? '今日清零' : `留 ${cap} 张`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="postpone-mercy-spread"
                      className="text-xs text-muted-foreground"
                    >
                      超额稳固卡向后平摊窗口
                    </Label>
                    <NativeSelect
                      id="postpone-mercy-spread"
                      data-testid="postpone-mercy-spread-select"
                      className="select-field w-36"
                      value={mercySpreadDays}
                      onChange={(e) => setMercySpreadDays(Number(e.target.value))}
                    >
                      <NativeSelectOption value={3}>未来 3 天均衡</NativeSelectOption>
                      <NativeSelectOption value={5}>未来 5 天均衡</NativeSelectOption>
                      <NativeSelectOption value={7}>未来 7 天均衡</NativeSelectOption>
                      <NativeSelectOption value={14}>未来 14 天均衡</NativeSelectOption>
                    </NativeSelect>
                  </div>
                </div>
              )}
              </div>

              {/* Live Before/After Impact & 7-Day Load Preview */}
              <div
                data-testid="postpone-live-preview"
                className="flex flex-col gap-2.5 rounded-xl border bg-subtle/60 p-3 text-xs"
              >
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-card px-2 py-1.5">
                    <div className="text-[11px] text-muted-foreground">今日待复习</div>
                    <div
                      data-testid="postpone-preview-today-delta"
                      className="mt-0.5 font-bold text-foreground tabular-nums"
                    >
                      {postponePreview.dueTodayBefore} →{' '}
                      <span className="text-primary">{postponePreview.dueTodayAfter}</span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-card px-2 py-1.5">
                    <div className="text-[11px] text-muted-foreground">本次调配</div>
                    <div
                      data-testid="postpone-preview-affected"
                      className="mt-0.5 font-bold text-foreground tabular-nums"
                    >
                      {postponePreview.affectedCount} 张
                    </div>
                  </div>
                  <div className="rounded-lg bg-card px-2 py-1.5">
                    <div className="text-[11px] text-muted-foreground">保护远期卡</div>
                    <div
                      data-testid="postpone-preview-protected"
                      className="mt-0.5 font-bold text-muted-foreground tabular-nums"
                    >
                      {postponePreview.protectedFutureCount} 张不动
                    </div>
                  </div>
                </div>

                {/* Mini 7-day bar strip */}
                <div className="grid grid-cols-7 gap-1.5 pt-1">
                  {previewBuckets7.map((b) => {
                    const barPct =
                      b.afterCount === 0
                        ? 0
                        : Math.max(12, Math.round((b.afterCount / previewChartMax) * 100));
                    return (
                      <div
                        key={b.dateKey}
                        title={`${b.shortLabel} (${b.dateKey})：调配前 ${b.beforeCount} 张 → 调配后 ${b.afterCount} 张`}
                        className="flex flex-col items-center gap-1"
                      >
                        <span className="text-[10.5px] font-semibold text-foreground tabular-nums">
                          {b.isVacationOffDay && b.afterCount === 0 ? '休' : b.afterCount}
                        </span>
                        <div className="flex h-10 w-full items-end rounded-md bg-muted/80 p-0.5">
                          <div
                            style={{ height: `${barPct}%` }}
                            className={cn(
                              'w-full rounded-sm transition-all',
                              b.addedCount > 0
                                ? 'bg-primary'
                                : b.afterCount > 0
                                ? 'bg-primary/45'
                                : 'bg-transparent'
                            )}
                          />
                        </div>
                        <span className="text-[10px] text-muted-foreground">
                          {b.shortLabel}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Execute & Review-Safe Undo Actions */}
              <Button
                type="button"
                data-testid="postpone-apply-btn"
                disabled={postponePreview.affectedCount === 0}
                onClick={() => {
                  if (onApplySmartPostpone) {
                    onApplySmartPostpone(currentPostponeOptions);
                  } else if (onPostponeAllDue) {
                    onPostponeAllDue(postponeDays);
                  }
                }}
                className="w-full"
              >
                <span>
                  {postponePreview.affectedCount === 0
                    ? '当前范围内无需顺延或削峰'
                    : postponeMode === 'vacation'
                    ? `执行休眠顺延（调配 ${postponePreview.affectedCount} 张卡片）`
                    : `执行智能削峰（平摊 ${postponePreview.affectedCount} 张稳固卡）`}
                </span>
              </Button>

              {db.lastPostponeSnapshot && onUndoLastPostpone && (
                <div
                  data-testid="postpone-undo-banner"
                  className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-card px-3 py-2 text-xs"
                >
                  <span className="line-clamp-1 text-muted-foreground">
                    上次调配：{db.lastPostponeSnapshot.deckLabel}（
                    {db.lastPostponeSnapshot.entries.length} 张）
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    data-testid="postpone-undo-btn"
                    onClick={onUndoLastPostpone}
                    className="shrink-0 text-primary"
                  >
                    <Undo2 className="size-3.5" />
                    <span>撤回上次顺延</span>
                  </Button>
                </div>
              )}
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
