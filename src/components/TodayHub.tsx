import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  Flame,
  Layers,
  Play,
  Plus,
  Sparkles,
  Timer,
  Upload,
} from 'lucide-react';
import { DMplanDatabase, StudySessionMode } from '../types/models';
import {
  computeAllDeckStatsMap,
  computeDeckStats,
  StreakSummary,
} from '../core/analytics';
import { toLocalDateKey } from '../core/fsrs';
import { useStudyClock } from '../core/studyClock';
import { computeDeckReviewProgress } from '../core/deckReviewProgress';
import { ChildDeckProgress, StudyDeckProgress } from './StudyDeckProgress';
import { AnimatedNumber } from './AnimatedNumber';
import {
  getPriorityMeta,
  sortTasksByPriority,
  TaskCheckIcon,
  TaskPriorityBadge,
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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

interface TodayHubProps {
  db: DMplanDatabase;
  streak: StreakSummary;
  onStartSession: (deckId: string | null, mode: StudySessionMode) => void;
  onOpenReaderDoc: (docId?: string) => void;
  onOpenImporter: () => void;
  onOpenNewCard: (deckId?: string) => void;
  onToggleTask: (taskId: string) => void;
  onOpenCalendar?: () => void;
  onOpenWorkloadRelief?: () => void;
}

export const TodayHub: React.FC<TodayHubProps> = ({
  db,
  streak,
  onStartSession,
  onOpenReaderDoc,
  onOpenImporter,
  onOpenNewCard,
  onToggleTask,
  onOpenCalendar,
  onOpenWorkloadRelief,
}) => {
  const [selectedMode, setSelectedMode] = useState<StudySessionMode>('smart');
  const modeBarRef = useRef<HTMLDivElement | null>(null);
  const [modeGlider, setModeGlider] = useState({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });
  const [gliderAnimated, setGliderAnimated] = useState(false);

  const handleSelectMode = (next: StudySessionMode) => {
    if (next === selectedMode) return;
    setGliderAnimated(true);
    setSelectedMode(next);
  };

  useLayoutEffect(() => {
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const bar = modeBarRef.current;
      const activeBtn = bar?.querySelector<HTMLElement>(
        `[data-mode-id="${selectedMode}"]`
      );
      if (!bar || !activeBtn || activeBtn.offsetWidth === 0) return;
      setModeGlider((prev) =>
        prev.left === activeBtn.offsetLeft &&
        prev.top === activeBtn.offsetTop &&
        prev.width === activeBtn.offsetWidth &&
        prev.height === activeBtn.offsetHeight
          ? prev
          : {
              left: activeBtn.offsetLeft,
              top: activeBtn.offsetTop,
              width: activeBtn.offsetWidth,
              height: activeBtn.offsetHeight,
            }
      );
    };

    measure();

    const bar = modeBarRef.current;
    let observer: ResizeObserver | null = null;
    if (bar && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(bar);
    }
    window.addEventListener('resize', measure);
    document.fonts?.ready?.then(measure).catch(() => {});

    return () => {
      disposed = true;
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [selectedMode]);

  useEffect(() => {
    if (modeGlider.width === 0 || gliderAnimated) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => setGliderAnimated(true));
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [modeGlider.width, gliderAnimated]);
  const liveNow = useStudyClock(db.settings.dayRolloverHour);
  const { decks, cards, reviewLogs, settings } = db;
  const { globalStats, tomorrowPlan, deckTree: deckRoots, statsByDeckId: rootStatsMap } = useMemo(
    () => computeAllDeckStatsMap({ decks, cards, reviewLogs, settings }, liveNow),
    [decks, cards, reviewLogs, settings, liveNow]
  );
  const reviewProgress = useMemo(
    () => computeDeckReviewProgress(cards, reviewLogs, deckRoots),
    [cards, reviewLogs, deckRoots]
  );
  const todayKey = toLocalDateKey(liveNow);
  const todayTasks = useMemo(
    () => sortTasksByPriority(db.tasks.filter((t) => t.dueDate === todayKey)),
    [db.tasks, todayKey]
  );
  const { containerRef: todayTasksRef, getRowAnimClass: getTodayRowAnimClass } =
    useTaskListFlip(todayTasks);

  const totalPlannedToday =
    globalStats.dueCount +
    globalStats.newAvailableCount +
    streak.todayCards;
  const completionPct =
    totalPlannedToday > 0
      ? Math.min(100, Math.round((streak.todayCards / totalPlannedToday) * 100))
      : 0;

  const estMinutes =
    globalStats.dueCount + globalStats.newAvailableCount === 0
      ? 0
      : Math.max(
          1,
          Math.ceil(globalStats.dueCount * 0.35 + globalStats.newAvailableCount * 0.7)
        );

  const modeOptions: { id: StudySessionMode; label: string; desc: string }[] = [
    { id: 'smart', label: '智能规划', desc: '按最佳遗忘临界点穿插复习与新卡' },
    { id: 'review-only', label: '仅复习到期卡', desc: '优先清空今日待复习负荷' },
    { id: 'passage', label: '长文精读专场', desc: '今日长文优先，计划外的长文只记加练' },
    { id: 'starred', label: '星标与难点强训', desc: '今日任务优先，优先练习星标和难点卡，计划外只记加练' },
    { id: 'cram', label: '加练', desc: '全部可练卡，星标与难点优先，评分不改变正式计划' },
  ];

  const handleModeKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIndex = (index + 1) % modeOptions.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIndex = (index - 1 + modeOptions.length) % modeOptions.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = modeOptions.length - 1;
    }
    if (nextIndex === null) return;
    e.preventDefault();
    const nextMode = modeOptions[nextIndex].id;
    handleSelectMode(nextMode);
    modeBarRef.current
      ?.querySelector<HTMLButtonElement>(`[data-mode-id="${nextMode}"]`)
      ?.focus();
  };

  // SVG Ring calculation
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  // Ring sweeps in from 0 on mount for a smooth entrance
  const [ringReady, setRingReady] = useState(false);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setRingReady(true));
    return () => window.cancelAnimationFrame(id);
  }, []);
  const dashOffset = ringReady
    ? circumference - (completionPct / 100) * circumference
    : circumference;

  const completedTaskCount = todayTasks.filter((t) => t.completed).length;

  const kpis: { label: string; value: number; suffix?: string; className?: string }[] = [
    { label: '今日待复习', value: globalStats.dueCount, className: 'text-again' },
    { label: '今日计划新学', value: globalStats.newAvailableCount, className: 'text-easy' },
    { label: '今日已完成', value: streak.todayCards, className: 'text-primary' },
    { label: '预测记忆保留率', value: globalStats.averageRetention, suffix: '%' },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
      {/* Hero Overview Card */}
      <Card className="hero-glow grid items-center gap-7 border-primary/35 bg-linear-to-br from-card from-40% to-primary/10 px-6 py-7 shadow-card sm:px-[30px] lg:grid-cols-[1.35fr_1fr]">
        <div className="@container/summary min-w-0">
          <Badge
            variant="soft"
            className="mb-2.5 h-auto gap-1.5 px-3 py-1 text-[12.5px] font-semibold whitespace-normal [&>svg]:size-3.5"
          >
            <Sparkles />
            <span>
              {db.cards.length === 0
                ? '纯净空白工作区已就绪 · 请新建牌组或导入笔记开启抗遗忘规划'
                : db.settings.schedulerAlgorithm === 'fsrs'
                ? `FSRS 抗遗忘动态规划已就绪 · 预计约 ${estMinutes} 分钟完成`
                : `SSP-MMC 随机最短路径抗遗忘规划已就绪 · 预计约 ${estMinutes} 分钟完成`}
            </span>
          </Badge>

          <h2 className="mb-1.5 text-[26px] leading-tight font-extrabold tracking-tight text-foreground">
            用最少的时间，稳固最核心的知识体系
          </h2>
          <p className="text-sm text-muted-foreground">
            闪卡快刷与长文公式精读，一键进入专注记忆流。
          </p>

          <div className="stagger-children mt-5 mb-3 grid grid-cols-1 gap-3 @min-[252px]/summary:grid-cols-2 @min-[516px]/summary:grid-cols-4">
            {kpis.map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-xl border bg-card/80 px-3.5 py-3 shadow-xs backdrop-blur-sm"
              >
                <div
                  className={cn(
                    'text-[26px] leading-tight font-extrabold tracking-tight tabular-nums',
                    kpi.className
                  )}
                >
                  <AnimatedNumber value={kpi.value} suffix={kpi.suffix} />
                </div>
                <div className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">{kpi.label}</div>
              </div>
            ))}
          </div>

          <div
            role="group"
            aria-label="明日预计"
            title="按今天完成剩余计划估算。复习包含超出今日额度的积压，新学扣除今日计划。两项按各牌组每日上限计算，随评分更新。"
            className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl border bg-card/80 px-3.5 py-2 text-sm shadow-xs"
          >
            <div className="flex items-center gap-2">
              <CalendarDays aria-hidden="true" className="size-4 text-primary" />
              <span className="font-semibold">明日预计</span>
              <time dateTime={tomorrowPlan.dateKey} className="text-xs text-muted-foreground tabular-nums">
                {tomorrowPlan.dateKey.slice(5).replace('-', '/')}
              </time>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 text-muted-foreground tabular-nums">
              <span className="whitespace-nowrap">
                复习 <strong className="text-base font-extrabold text-again">{tomorrowPlan.reviewCount}</strong> 张
              </span>
              <span className="border-l pl-4 whitespace-nowrap">
                新学 <strong className="text-base font-extrabold text-easy">{tomorrowPlan.newCount}</strong> 张
              </span>
            </div>
          </div>

          {onOpenWorkloadRelief && globalStats.dueCount >= 20 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/8 px-3.5 py-2 text-xs">
              <span className="text-muted-foreground">
                今日待复习积压较多（
                <strong className="font-bold text-foreground tabular-nums">
                  {globalStats.dueCount}
                </strong>{' '}
                张），可按记忆稳固度一键平摊至未来数天
              </span>
              <button
                type="button"
                data-testid="today-smart-postpone-shortcut"
                onClick={onOpenWorkloadRelief}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-semibold text-primary hover:underline"
              >
                <span>积压减负 · 智能削峰 →</span>
              </button>
            </div>
          )}

          <div className="@container/modes mb-5">
            <div
              ref={modeBarRef}
              role="tablist"
              aria-label="学习模式"
              data-testid="today-mode-tablist"
              className="relative inline-flex max-w-full grid-cols-6 items-center gap-1 rounded-xl border border-border/85 @max-[540px]/modes:grid bg-muted/90 p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)] select-none dark:border-border dark:bg-muted/75 dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.32)]"
            >
              <span
                aria-hidden="true"
                data-testid="today-mode-glider"
                className={cn(
                  'pointer-events-none absolute top-0 left-0 z-0 rounded-[9px] bg-linear-to-r from-good to-primary ring-1 ring-primary/60 shadow-[0_4px_14px_-2px_color-mix(in_srgb,var(--primary)_50%,transparent),inset_0_1px_0_rgba(255,255,255,0.28)] will-change-transform dark:from-primary dark:to-emerald-400 dark:ring-emerald-300/45 dark:shadow-[0_4px_16px_-2px_color-mix(in_srgb,var(--primary)_45%,transparent),inset_0_1px_0_rgba(255,255,255,0.35)]',
                  gliderAnimated &&
                    'transition-[transform,width,height] duration-[360ms] ease-smooth motion-reduce:transition-none'
                )}
                style={{
                  width: modeGlider.width,
                  height: modeGlider.height,
                  transform: `translate3d(${modeGlider.left}px, ${modeGlider.top}px, 0)`,
                  opacity: modeGlider.width > 0 ? 1 : 0,
                }}
              />
              {modeOptions.map((m, idx) => {
                const isActive = selectedMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    id={`today-mode-tab-${m.id}`}
                    aria-selected={isActive}
                    tabIndex={isActive ? 0 : -1}
                    data-mode-id={m.id}
                    data-state={isActive ? 'active' : 'inactive'}
                    title={m.desc}
                    onClick={() => handleSelectMode(m.id)}
                    onKeyDown={(e) => handleModeKeyDown(e, idx)}
                    className={cn(
                      'relative z-10 inline-flex h-8 flex-none cursor-pointer items-center justify-center rounded-[9px] px-3 text-[13px] whitespace-nowrap @max-[580px]/modes:px-2 @max-[540px]/modes:px-1 @max-[340px]/modes:text-xs outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-offset-1 focus-visible:ring-offset-background',
                      idx < 3 ? 'col-span-2' : 'col-span-3',
                      isActive
                        ? cn(
                            'font-semibold text-primary-foreground',
                            modeGlider.width === 0 &&
                              'bg-linear-to-r from-good to-primary shadow-sm dark:from-primary dark:to-emerald-400'
                          )
                        : 'font-medium text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {m.id === 'smart' ? (
                      <>{m.label}<span className="@max-[540px]/modes:sr-only">（到期 + 新学）</span></>
                    ) : m.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="xl"
              onClick={() => onStartSession(null, selectedMode)}
            >
              <Play fill="currentColor" />
              <span>{selectedMode === 'cram' ? '开始加练' : '开始学习与复习'}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xl"
              className="font-medium"
              onClick={() => onOpenReaderDoc()}
            >
              <BookOpen />
              <span>长文精读</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xl"
              className="font-medium"
              onClick={onOpenImporter}
            >
              <Upload />
              <span>导入笔记</span>
            </Button>
          </div>
        </div>

        {/* Right Side Progress Ring & Streak Summary */}
        <div className="flex flex-col items-center justify-center gap-3.5 rounded-2xl border bg-card px-5 py-6 shadow-xs">
          <div className="relative size-[136px]">
            <svg width="136" height="136" viewBox="0 0 136 136">
              <circle
                cx="68"
                cy="68"
                r={radius}
                fill="none"
                stroke="var(--muted)"
                strokeWidth="11"
              />
              <circle
                cx="68"
                cy="68"
                r={radius}
                fill="none"
                stroke="var(--primary)"
                strokeWidth="11"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                transform="rotate(-90 68 68)"
                className="progress-ring-value"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[26px] font-extrabold tabular-nums">
                <AnimatedNumber value={completionPct} suffix="%" duration={1000} />
              </span>
              <span className="text-[11.5px] text-muted-foreground">今日目标进度</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 text-[13px] text-muted-foreground">
            <button
              type="button"
              data-testid="hero-streak-btn"
              onClick={onOpenCalendar}
              title="点击查看学习打卡日历"
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 transition-all duration-150 hover:border-amber-500/55 hover:bg-amber-500/18 active:scale-95"
            >
              <Flame className="size-[15px] text-amber-500" />
              <span>
                连续坚持{' '}
                <strong className="text-foreground tabular-nums">
                  {streak.currentStreak}
                </strong>{' '}
                天
              </span>
            </button>
            <span className="flex items-center gap-1.5">
              <Timer className="size-[15px] text-primary" />
              今日专注{' '}
              <strong className="text-foreground tabular-nums">{streak.todayMinutes}</strong> 分钟
            </span>
          </div>
          <StudyDeckProgress counts={reviewProgress.all} />
        </div>
      </Card>

      {/* Deck Cards Section */}
      <section className="flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 text-[16.5px] font-bold">
            <Layers className="size-[17px] text-primary" />
            我的牌组队列
          </h3>
          <Button type="button" variant="outline" onClick={() => onOpenNewCard()}>
            <Plus />
            <span>新建知识卡片</span>
          </Button>
        </div>

        {deckRoots.length === 0 ? (
          <Card className="py-0">
            <Empty className="gap-4 md:p-10">
              <EmptyHeader className="max-w-[520px]">
                <EmptyMedia variant="icon" className="bg-primary/10 text-primary">
                  <Layers />
                </EmptyMedia>
                <EmptyTitle className="text-base font-bold">当前为纯净空白工作区</EmptyTitle>
                <EmptyDescription className="text-[13.5px] leading-relaxed">
                  尚未创建任何牌组或卡片。你可以立即新建第一张卡片（将自动创建默认牌组），或导入本地 README.md / Markdown 笔记自动拆分章节与概念闪卡。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent className="max-w-none flex-row flex-wrap justify-center gap-2.5">
                <Button type="button" onClick={() => onOpenNewCard()}>
                  <Plus />
                  <span>新建第一张卡片</span>
                </Button>
                <Button type="button" variant="outline" onClick={onOpenImporter}>
                  <Upload />
                  <span>导入 README / Markdown</span>
                </Button>
              </EmptyContent>
            </Empty>
          </Card>
        ) : (
          <div className="stagger-children grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
            {deckRoots.map((deck) => {
              const st = rootStatsMap.get(deck.id) ?? computeDeckStats(db, deck.id);
              const masteryPct =
                st.totalCards > 0
                  ? Math.round((st.masteredCount / st.totalCards) * 100)
                  : 0;
              return (
                <Card
                  key={deck.id}
                  className="gap-3.5 px-5 py-[18px] shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-float"
                >
                  <div className="flex gap-2.5">
                    <span
                      className="mt-[5px] size-3 shrink-0 rounded-[4px]"
                      style={{ background: deck.accentColor }}
                    />
                    <div className="min-w-0">
                      <div className="text-[15.5px] font-bold">{deck.name}</div>
                      <div className="mt-[3px] text-[12.5px] leading-[1.45] text-muted-foreground">
                        {deck.description}
                      </div>
                    </div>
                  </div>

                  <StudyDeckProgress deck={deck} counts={reviewProgress.byDeckId.get(deck.id)!} />
                  {deck.children.length > 0 && (
                    <ChildDeckProgress decks={deck.children} byDeckId={reviewProgress.byDeckId} />
                  )}

                  <div className="mt-auto flex flex-col gap-2 border-t pt-2.5">
                    <div className="flex items-center gap-3.5 text-[12.5px] text-muted-foreground">
                      <span>
                        待复习{' '}
                        <strong className="text-again tabular-nums">{st.dueCount}</strong>
                      </span>
                      <span>
                        新卡{' '}
                        <strong className="text-easy tabular-nums">
                          {st.newAvailableCount}
                        </strong>
                      </span>
                      <span>
                        长文精读{' '}
                        <strong className="text-foreground tabular-nums">{st.passageCount}</strong>
                      </span>
                      <span className="ml-auto tabular-nums">掌握 {masteryPct}%</span>
                    </div>
                    <Progress
                      value={masteryPct}
                      className="h-1.5 bg-muted"
                      aria-label={`${deck.name} 掌握度`}
                    />
                  </div>

                  <div className="flex gap-2">
                    <Button
                      type="button"
                      className="flex-1"
                      onClick={() => onStartSession(deck.id, 'smart')}
                    >
                      <Play className="size-3.5" fill="currentColor" />
                      <span>开始本组</span>
                    </Button>
                    {st.passageCount > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => onStartSession(deck.id, 'passage')}
                        title="仅打开本组的大段推导/README精读卡"
                      >
                        <BookOpen className="size-3.5" />
                        <span>大段精读</span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => onOpenNewCard(deck.id)}
                      title="向该牌组添加新卡"
                    >
                      <Plus />
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Today's Study Plan Checklist */}
      <Card className="gap-4 py-5">
        <CardHeader className="px-5 sm:px-6">
          <CardTitle className="text-base font-bold">今日学习行动清单</CardTitle>
          <CardDescription className="text-[12.5px]">
            将阶段目标与具体牌组、长文精读文档直接联动
          </CardDescription>
          <CardAction>
            <Badge variant="soft" className="tabular-nums">
              已完成 {completedTaskCount} / {todayTasks.length}
            </Badge>
          </CardAction>
        </CardHeader>

        <CardContent className="px-5 sm:px-6">
          {todayTasks.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-3 text-[13.5px] text-muted-foreground">
              暂无今日学习行动项，可在左侧「计划与专注」中添加阶段目标。
            </div>
          ) : (
            <div ref={todayTasksRef} className="flex flex-col gap-2.5">
              {todayTasks.map((task) => (
                <div
                  key={task.id}
                  data-task-flip-id={task.id}
                  data-completed={task.completed ? 'true' : 'false'}
                  data-priority={task.priority}
                  className={cn(
                    getTodayRowAnimClass(task.id),
                    'relative flex items-center justify-between gap-3 overflow-hidden rounded-lg border bg-subtle py-[11px] pr-3.5 pl-4 transition-[background-color,border-color,opacity] duration-300 ease-smooth hover:bg-muted',
                    !task.completed && getPriorityMeta(task.priority).rowClass
                  )}
                >
                  <TaskPriorityStripe priority={task.priority} muted={task.completed} />
                  <button
                    type="button"
                    onClick={() => onToggleTask(task.id)}
                    className="group/task flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md bg-transparent p-0 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <TaskCheckIcon completed={task.completed} className="size-[19px]" />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <TaskTitleText title={task.title} completed={task.completed} />
                        <TaskPriorityBadge
                          priority={task.priority}
                          className={task.completed ? 'opacity-50' : undefined}
                        />
                      </div>
                      {task.note && (
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {task.note}
                        </div>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {task.estimatedMinutes} min
                    </span>
                    {task.linkedDocId && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => onOpenReaderDoc(task.linkedDocId)}
                      >
                        精读文档
                      </Button>
                    )}
                    {task.linkedDeckId && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => onStartSession(task.linkedDeckId!, 'smart')}
                      >
                        去复习
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
