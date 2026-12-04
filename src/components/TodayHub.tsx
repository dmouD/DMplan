import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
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
  buildDeckTree,
  computeDeckStats,
  StreakSummary,
} from '../core/analytics';
import { toLocalDateKey } from '../core/fsrs';
import { AnimatedNumber } from './AnimatedNumber';
import {
  getPriorityMeta,
  sortTasksByPriority,
  TaskPriorityBadge,
  TaskPriorityStripe,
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
}) => {
  const [selectedMode, setSelectedMode] = useState<StudySessionMode>('smart');
  const { globalStats, deckRoots, rootStatsMap } = useMemo(() => {
    const viewDb = {
      decks: db.decks,
      cards: db.cards,
      reviewLogs: db.reviewLogs,
    } as DMplanDatabase;
    const roots = buildDeckTree(db.decks);
    const map = new Map<string, ReturnType<typeof computeDeckStats>>();
    for (const r of roots) {
      map.set(r.id, computeDeckStats(viewDb, r.id));
    }
    return {
      globalStats: computeDeckStats(viewDb, null),
      deckRoots: roots,
      rootStatsMap: map,
    };
  }, [db.decks, db.cards, db.reviewLogs]);
  const todayKey = toLocalDateKey(new Date());
  const todayTasks = useMemo(
    () => sortTasksByPriority(db.tasks.filter((t) => t.dueDate <= todayKey)),
    [db.tasks, todayKey]
  );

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
    { id: 'smart', label: '智能规划（到期 + 新学）', desc: '按最佳遗忘临界点穿插复习与新卡' },
    { id: 'review-only', label: '仅复习到期卡', desc: '优先清空今日待复习负荷' },
    { id: 'passage', label: '长文精读专场', desc: '大段推导 / README 章节沉浸式精读自测' },
    { id: 'cram', label: '星标与难点强训', desc: '考前主动突击高难度与星标卡片' },
  ];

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
        <div className="min-w-0">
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

          <div className="stagger-children mt-5 mb-6 grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-3">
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

          <Tabs
            value={selectedMode}
            onValueChange={(v) => setSelectedMode(v as StudySessionMode)}
            className="mb-5"
          >
            <TabsList
              aria-label="学习模式"
              className="h-auto max-w-full flex-wrap justify-start gap-1 group-data-[orientation=horizontal]/tabs:h-auto"
            >
              {modeOptions.map((m) => (
                <TabsTrigger
                  key={m.id}
                  value={m.id}
                  title={m.desc}
                  className="h-8 flex-none px-3 text-[13px] data-[state=active]:text-brand-ink"
                >
                  {m.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="xl"
              onClick={() => onStartSession(null, selectedMode)}
            >
              <Play fill="currentColor" />
              <span>开始学习与复习</span>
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

                  {deck.children.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {deck.children.map((ch) => (
                        <Badge
                          key={ch.id}
                          variant="outline"
                          className="rounded-md bg-subtle font-normal text-muted-foreground"
                        >
                          子牌组 · {ch.name}
                        </Badge>
                      ))}
                    </div>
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
            <div className="flex flex-col gap-2.5">
              {todayTasks.map((task) => (
                <div
                  key={task.id}
                  data-priority={task.priority}
                  className={cn(
                    'list-row-enter relative flex items-center justify-between gap-3 overflow-hidden rounded-lg border bg-subtle py-[11px] pr-3.5 pl-4 transition-colors hover:bg-muted',
                    !task.completed && getPriorityMeta(task.priority).rowClass
                  )}
                >
                  <TaskPriorityStripe priority={task.priority} muted={task.completed} />
                  <button
                    type="button"
                    onClick={() => onToggleTask(task.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md bg-transparent p-0 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    {task.completed ? (
                      <CheckCircle2 className="size-[19px] shrink-0 text-good" />
                    ) : (
                      <Circle className="size-[19px] shrink-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'truncate text-sm font-semibold',
                            task.completed
                              ? 'text-muted-foreground line-through'
                              : 'text-foreground'
                          )}
                        >
                          {task.title}
                        </span>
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
