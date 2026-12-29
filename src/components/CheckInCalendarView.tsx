import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
  Layers,
  Play,
  Sparkles,
  Timer,
  Trophy,
} from 'lucide-react';
import { DMplanDatabase } from '../types/models';
import { activityDayResolver, StreakSummary } from '../core/analytics';
import { getStudyDayStart, toLocalDateKey, toStudyDateKey } from '../core/fsrs';
import { useStudyClock } from '../core/studyClock';
import { AnimatedNumber } from './AnimatedNumber';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

interface CheckInCalendarViewProps {
  db: DMplanDatabase;
  streak: StreakSummary;
  onStartStudy: () => void;
}

interface DayCheckInRecord {
  dateKey: string;
  totalReviews: number;
  newCards: number;
  reviewCards: number;
  focusMinutes: number;
  totalMinutes: number;
  deckIds: Set<string>;
  focusNotes: string[];
}

const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function formatMonthDayKey(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function getWeekdayChinese(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const names = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  return names[dt.getDay()] || '';
}

export const CheckInCalendarView: React.FC<CheckInCalendarViewProps> = ({
  db,
  streak,
  onStartStudy,
}) => {
  const liveNow = useStudyClock(db.settings.dayRolloverHour);
  const studyToday = getStudyDayStart(liveNow, db.settings.dayRolloverHour);
  const todayKey = toStudyDateKey(liveNow, db.settings.dayRolloverHour);

  const [viewYear, setViewYear] = useState<number>(studyToday.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(studyToday.getMonth()); // 0..11
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);
  const prevTodayKeyRef = useRef<string>(todayKey);

  useEffect(() => {
    if (prevTodayKeyRef.current !== todayKey) {
      const wasOnPrevToday = selectedDateKey === prevTodayKeyRef.current;
      prevTodayKeyRef.current = todayKey;
      if (wasOnPrevToday) {
        setViewYear(studyToday.getFullYear());
        setViewMonth(studyToday.getMonth());
        setSelectedDateKey(todayKey);
      }
    }
  }, [todayKey, selectedDateKey, studyToday]);

  // Aggregate daily check-in records across all reviewLogs and focusSessions
  const recordsByDate = useMemo(() => {
    const map = new Map<string, DayCheckInRecord>();

    const ensure = (dk: string): DayCheckInRecord => {
      let rec = map.get(dk);
      if (!rec) {
        rec = {
          dateKey: dk,
          totalReviews: 0,
          newCards: 0,
          reviewCards: 0,
          focusMinutes: 0,
          totalMinutes: 0,
          deckIds: new Set<string>(),
          focusNotes: [],
        };
        map.set(dk, rec);
      }
      return rec;
    };

    const reviewMsByDate = new Map<string, number>();
    const dayOf = activityDayResolver(db.settings.dayRolloverHour);

    for (const log of db.reviewLogs) {
      const rec = ensure(dayOf(log));
      rec.totalReviews += 1;
      if (log.stateBefore === 'new') {
        rec.newCards += 1;
      } else {
        rec.reviewCards += 1;
      }
      if (log.deckId) rec.deckIds.add(log.deckId);
      reviewMsByDate.set(rec.dateKey, (reviewMsByDate.get(rec.dateKey) || 0) + log.durationMs);
    }

    for (const fs of db.focusSessions) {
      const rec = ensure(dayOf(fs));
      rec.focusMinutes += fs.minutes;
      if (fs.linkedDeckId) rec.deckIds.add(fs.linkedDeckId);
      if (fs.note) rec.focusNotes.push(fs.note);
    }

    for (const [dk, rec] of map.entries()) {
      const revMins = (reviewMsByDate.get(dk) || 0) / 60_000;
      rec.totalMinutes = Math.max(
        rec.totalReviews > 0 || rec.focusMinutes > 0 ? 1 : 0,
        Math.round(revMins + rec.focusMinutes)
      );
    }

    return map;
  }, [db.reviewLogs, db.focusSessions, db.settings.dayRolloverHour]);

  const deckNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of db.decks) {
      m.set(d.id, d.name);
    }
    return m;
  }, [db.decks]);

  // Build calendar cells for (viewYear, viewMonth) with Monday-first alignment
  const { daysInMonth, leadingEmptyCount, dayCells, monthCheckedDays, monthTotalCards } =
    useMemo(() => {
      const firstDay = new Date(viewYear, viewMonth, 1);
      const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate();
      // JS getDay(): 0=Sun, 1=Mon ... 6=Sat -> Monday-first offset: 0..6
      const mondayOffset = (firstDay.getDay() + 6) % 7;

      let checkedCount = 0;
      let cardsSum = 0;
      const cells: {
        day: number;
        dateKey: string;
        record: DayCheckInRecord | null;
        isCheckedIn: boolean;
        isToday: boolean;
        isFuture: boolean;
      }[] = [];

      for (let d = 1; d <= totalDays; d++) {
        const dk = formatMonthDayKey(viewYear, viewMonth, d);
        const rec = recordsByDate.get(dk) || null;
        const isCheckedIn = Boolean(rec && (rec.totalReviews > 0 || rec.focusMinutes > 0));
        if (isCheckedIn) checkedCount += 1;
        if (rec) cardsSum += rec.totalReviews;
        cells.push({
          day: d,
          dateKey: dk,
          record: rec,
          isCheckedIn,
          isToday: dk === todayKey,
          isFuture: dk > todayKey,
        });
      }

      return {
        daysInMonth: totalDays,
        leadingEmptyCount: mondayOffset,
        dayCells: cells,
        monthCheckedDays: checkedCount,
        monthTotalCards: cardsSum,
      };
    }, [viewYear, viewMonth, recordsByDate, todayKey]);

  const monthCompletionPct =
    daysInMonth > 0 ? Math.min(100, Math.round((monthCheckedDays / daysInMonth) * 100)) : 0;

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goCurrentMonth = () => {
    const curStudy = getStudyDayStart(new Date(), db.settings.dayRolloverHour);
    setViewYear(curStudy.getFullYear());
    setViewMonth(curStudy.getMonth());
    setSelectedDateKey(toLocalDateKey(curStudy));
  };

  const selectedRecord = recordsByDate.get(selectedDateKey) || null;
  const selectedCheckedIn = Boolean(
    selectedRecord && (selectedRecord.totalReviews > 0 || selectedRecord.focusMinutes > 0)
  );
  const selectedDeckNames = selectedRecord
    ? Array.from(selectedRecord.deckIds)
        .map((id) => deckNameById.get(id))
        .filter((n): n is string => Boolean(n))
    : [];

  return (
    <div className="mx-auto flex w-full max-w-[1220px] flex-col gap-6">
      {/* Top Streak & Check-in KPIs */}
      <div className="stagger-children grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="py-4">
          <CardContent className="flex flex-col gap-1 px-5">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>当前连续坚持</span>
              <Flame className="size-4 text-amber-500" />
            </div>
            <div className="mt-1 text-3xl font-extrabold tracking-tight text-amber-500 tabular-nums">
              <AnimatedNumber value={streak.currentStreak} />{' '}
              <span className="text-sm font-semibold text-muted-foreground">天</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {recordsByDate.has(todayKey) ? '今日已完成打卡' : '今日完成一次学习即可续签'}
            </div>
          </CardContent>
        </Card>

        <Card className="py-4">
          <CardContent className="flex flex-col gap-1 px-5">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>历史最长连签</span>
              <Trophy className="size-4 text-primary" />
            </div>
            <div className="mt-1 text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
              <AnimatedNumber value={streak.longestStreak} />{' '}
              <span className="text-sm font-semibold text-muted-foreground">天</span>
            </div>
            <div className="text-xs text-muted-foreground">最高连续不断签纪录</div>
          </CardContent>
        </Card>

        <Card className="py-4">
          <CardContent className="flex flex-col gap-1.5 px-5">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>
                {viewMonth + 1} 月打卡天数
              </span>
              <CalendarDays className="size-4 text-primary" />
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold tracking-tight text-primary tabular-nums">
                <AnimatedNumber value={monthCheckedDays} />
              </span>
              <span className="text-sm font-medium text-muted-foreground">/ {daysInMonth} 天</span>
            </div>
            <Progress value={monthCompletionPct} className="h-1.5" />
          </CardContent>
        </Card>

        <Card className="py-4">
          <CardContent className="flex flex-col gap-1 px-5">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>累计打卡总天数</span>
              <Sparkles className="size-4 text-sky-500" />
            </div>
            <div className="mt-1 text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
              <AnimatedNumber value={streak.totalActiveDays} />{' '}
              <span className="text-sm font-semibold text-muted-foreground">天</span>
            </div>
            <div className="text-xs text-muted-foreground">
              本月累计复习 {monthTotalCards} 张卡片
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Main Calendar + Day Inspector */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)]">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0 pb-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg font-bold">
                <CalendarDays className="size-5 text-primary" />
                <span>
                  {viewYear} 年 {viewMonth + 1} 月 · 学习打卡日历
                </span>
              </CardTitle>
              <CardDescription className="mt-1">
                完成任意闪卡复习或专注计时即自动点亮当日打卡印记，点击日期可查看当日学习详情。
              </CardDescription>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                onClick={goPrevMonth}
                title="上个月"
                aria-label="上个月"
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={goCurrentMonth}
              >
                回到本月
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                onClick={goNextMonth}
                title="下个月"
                aria-label="下个月"
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </CardHeader>

          <CardContent className="flex flex-col gap-3">
            {/* Weekday Header */}
            <div className="grid grid-cols-7 gap-2 text-center text-xs font-semibold text-muted-foreground">
              {WEEKDAY_LABELS.map((w) => (
                <div key={w} className="py-1.5">
                  {w}
                </div>
              ))}
            </div>

            {/* Day Grid */}
            <div className="grid grid-cols-7 gap-2">
              {Array.from({ length: leadingEmptyCount }).map((_, idx) => (
                <div
                  key={`empty_${idx}`}
                  aria-hidden="true"
                  className="min-h-[82px] rounded-xl border border-dashed border-border/40 bg-muted/20"
                />
              ))}

              {dayCells.map((cell) => {
                const isSelected = selectedDateKey === cell.dateKey;
                const highIntensity =
                  (cell.record?.totalReviews || 0) >= 20 ||
                  (cell.record?.totalMinutes || 0) >= 25;

                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    data-calendar-date={cell.dateKey}
                    data-checked-in={cell.isCheckedIn ? 'true' : 'false'}
                    onClick={() => setSelectedDateKey(cell.dateKey)}
                    className={cn(
                      'group relative flex min-h-[82px] flex-col justify-between gap-1 rounded-xl border p-2 text-left transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                      cell.isCheckedIn
                        ? highIntensity
                          ? 'border-primary/55 bg-primary/16 hover:bg-primary/22 dark:bg-primary/22 dark:hover:bg-primary/28'
                          : 'border-primary/35 bg-primary/10 hover:bg-primary/16 dark:bg-primary/14 dark:hover:bg-primary/20'
                        : cell.isFuture
                        ? 'border-border/50 bg-subtle/40 text-muted-foreground/65 hover:bg-subtle'
                        : 'border-border bg-card hover:border-primary/30 hover:bg-accent/50',
                      cell.isToday && 'ring-2 ring-primary/65 ring-offset-1 ring-offset-background',
                      isSelected && 'border-primary shadow-sm ring-2 ring-primary'
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className={cn(
                          'text-sm leading-none font-bold tabular-nums',
                          cell.isCheckedIn
                            ? 'text-brand-ink'
                            : cell.isToday
                            ? 'text-primary'
                            : 'text-foreground'
                        )}
                      >
                        {cell.day}
                      </span>

                      {cell.isCheckedIn ? (
                        highIntensity ? (
                          <Flame className="size-3.5 shrink-0 text-amber-500" />
                        ) : (
                          <CheckCircle2 className="size-3.5 shrink-0 text-primary" />
                        )
                      ) : cell.isToday ? (
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-amber-600 dark:text-amber-400">
                          今日
                        </span>
                      ) : null}
                    </div>

                    {cell.isCheckedIn && cell.record ? (
                      <div className="flex flex-col gap-1">
                        <span
                          className="inline-flex w-fit items-center whitespace-nowrap rounded-full bg-primary/18 px-1.5 py-0.5 text-[10px] leading-none font-bold text-brand-ink"
                          title="已完成打卡"
                        >
                          已打卡
                        </span>
                        <span className="whitespace-nowrap text-[11px] leading-none font-medium text-brand-ink/85 tabular-nums">
                          {cell.record.totalReviews > 0
                            ? `${cell.record.totalReviews} 卡`
                            : `${cell.record.totalMinutes} 分钟`}
                        </span>
                      </div>
                    ) : (
                      <div className="whitespace-nowrap text-[11px] leading-none text-muted-foreground/60">
                        {cell.isFuture ? '待到来' : '未打卡'}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Legend */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
              <div className="flex flex-wrap items-center gap-4">
                <span className="flex items-center gap-1.5">
                  <span className="size-3 rounded-sm border bg-card" />
                  <span>未打卡</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-3 rounded-sm border border-primary/40 bg-primary/12" />
                  <span>已完成打卡</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Flame className="size-3.5 text-amber-500" />
                  <span>深度打卡（≥20 卡或 ≥25 分钟）</span>
                </span>
              </div>
              <span>共点亮 {streak.totalActiveDays} 个学习日</span>
            </div>
          </CardContent>
        </Card>

        {/* Right Side: Selected Date Details */}
        <Card className="flex flex-col justify-between">
          <div>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <Badge variant={selectedCheckedIn ? 'soft' : 'outline'}>
                  {selectedCheckedIn ? '当日已完成打卡' : '当日暂无打卡记录'}
                </Badge>
                {selectedDateKey === todayKey && (
                  <Badge variant="secondary">今天</Badge>
                )}
              </div>
              <CardTitle className="mt-2 text-xl font-extrabold tabular-nums">
                {selectedDateKey}
              </CardTitle>
              <CardDescription>{getWeekdayChinese(selectedDateKey)}</CardDescription>
            </CardHeader>

            <CardContent className="flex flex-col gap-4">
              {selectedCheckedIn && selectedRecord ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border bg-subtle p-3.5">
                      <div className="text-xs text-muted-foreground">复习与新学卡片</div>
                      <div className="mt-1 text-2xl font-extrabold text-primary tabular-nums">
                        {selectedRecord.totalReviews}{' '}
                        <span className="text-xs font-normal text-muted-foreground">张</span>
                      </div>
                      <div className="mt-1 text-[11.5px] text-muted-foreground">
                        新学 {selectedRecord.newCards} · 复习 {selectedRecord.reviewCards}
                      </div>
                    </div>

                    <div className="rounded-xl border bg-subtle p-3.5">
                      <div className="text-xs text-muted-foreground">累计专注时长</div>
                      <div className="mt-1 flex items-baseline gap-1 text-2xl font-extrabold text-foreground tabular-nums">
                        <Timer className="size-4 self-center text-amber-500" />
                        <span>{selectedRecord.totalMinutes}</span>
                        <span className="text-xs font-normal text-muted-foreground">分钟</span>
                      </div>
                      <div className="mt-1 text-[11.5px] text-muted-foreground">
                        含番茄钟与沉浸复习时长
                      </div>
                    </div>
                  </div>

                  {selectedDeckNames.length > 0 && (
                    <div className="rounded-xl border bg-card p-3.5">
                      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                        <Layers className="size-3.5 text-primary" />
                        <span>当日涉猎牌组</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedDeckNames.map((name) => (
                          <Badge key={name} variant="secondary">
                            {name}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedRecord.focusNotes.length > 0 && (
                    <div className="rounded-xl border bg-card p-3.5">
                      <div className="mb-2 text-xs font-semibold text-muted-foreground">
                        专注学习记录
                      </div>
                      <ul className="space-y-1.5 text-xs text-foreground/90">
                        {selectedRecord.focusNotes.slice(0, 4).map((note, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary" />
                            <span>{note}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed bg-subtle/60 px-5 py-10 text-center">
                  <CalendarDays className="size-9 text-muted-foreground/50" />
                  <div className="text-sm font-semibold text-foreground">
                    {selectedDateKey > todayKey
                      ? '这一天尚未到来'
                      : '这一天还没有留下学习打卡记录'}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {selectedDateKey === todayKey
                      ? '现在开始完成 1 张卡片复习或 1 轮番茄专注，即可立即点亮今日打卡徽章！'
                      : '保持每日微量复习，SSP-MMC 动态规划会自动为你平滑每日记忆负荷。'}
                  </p>
                </div>
              )}
            </CardContent>
          </div>

          <div className="p-6 pt-0">
            <Button type="button" className="w-full" size="lg" onClick={onStartStudy}>
              <Play className="size-4" fill="currentColor" />
              <span>
                {recordsByDate.has(todayKey) ? '继续今日巩固复习' : '立即开始学习完成今日打卡'}
              </span>
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
};
