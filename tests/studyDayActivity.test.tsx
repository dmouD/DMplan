import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckInCalendarView } from '../src/components/CheckInCalendarView';
import { PlannerFocusView } from '../src/components/PlannerFocusView';
import { computeDeckStats, computeHeatmapGrid, computeStreakSummary } from '../src/core/analytics';
import { getNextStudyDayStart, getStudyDayStart, isCardDue, toStudyDateKey } from '../src/core/fsrs';
import { applyPostponePlan, planSmartPostpone, undoLastPostpone } from '../src/core/postpone';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import { scheduleSspMmc } from '../src/core/sspMmc';
import { useStudyClock } from '../src/core/studyClock';

function activity(at: Date, savedHour: number) {
  const seed = createSeedDatabase(at);
  const db = createEmptyDatabase();
  const dateKey = toStudyDateKey(at, savedHour);
  db.decks = [seed.decks[0]];
  db.reviewLogs = [{
    ...seed.reviewLogs[0], deckId: db.decks[0].id, stateBefore: 'review', rating: 3,
    reviewedAt: at.toISOString(), dateKey, durationMs: 2_000,
  }];
  db.focusSessions = [{
    ...seed.focusSessions[0], startedAt: at.toISOString(), dateKey, minutes: 25,
  }];
  return db;
}

describe('学习日统计与顺延', () => {
  it.each([[4, 0, '2028-03-01'], [0, 6, '2028-02-29']] as const)(
    '换日从 %i 点改为 %i 点后，正式复习、专注、热力图和打卡统计按同一学习日汇总',
    (savedHour, currentHour, day) => {
      const now = new Date(2028, 2, 1, 1, 30);
      const db = activity(now, savedHour);
      db.settings.dayRolloverHour = currentHour;
      expect(computeDeckStats(db, null, now).studiedTodayReview).toBe(1);
      expect(computeStreakSummary(db.reviewLogs, db.focusSessions, now, currentHour))
        .toMatchObject({ todayCards: 1, todayMinutes: 25, totalActiveDays: 1 });
      expect(computeHeatmapGrid(db.reviewLogs, db.focusSessions, 1, now, currentHour)[0])
        .toMatchObject({ dateKey: day, count: 1, minutes: 25 });
    }
  );

  it('旧记录时间不可解析时保留日期键，短时学习和纯专注日均点亮热力图', () => {
    const now = new Date(2028, 2, 1, 12);
    const db = activity(now, 4);
    db.reviewLogs[0].reviewedAt = '';
    db.focusSessions[0].startedAt = '';
    db.focusSessions[0].dateKey = '2028-02-29';
    const grid = computeHeatmapGrid(db.reviewLogs, db.focusSessions, 2, now, 4);
    expect(grid[0]).toMatchObject({ count: 0, minutes: 25 });
    expect(grid[0].level).toBeGreaterThan(0);
    expect(grid[1]).toMatchObject({ count: 1, minutes: 1 });
    expect(computeStreakSummary(db.reviewLogs, db.focusSessions, now, 4))
      .toMatchObject({ currentStreak: 2, todayCards: 1, todayMinutes: 1 });
  });

  it('夏令时跳过 02:00 后，次日恢复设置的 02:00 换日线', () => {
    vi.stubEnv('TZ', 'America/New_York');
    try {
      const now = new Date(2028, 2, 12, 12);
      expect(getStudyDayStart(now, 2).getHours()).toBe(3);
      const tomorrow = new Date(2028, 2, 13, 2);
      expect(getNextStudyDayStart(now, 1, 2)).toEqual(tomorrow);
      const card = { ...createSeedDatabase(now).cards[0].fsrs, state: 'review' as const, due: tomorrow.toISOString() };
      expect(isCardDue(card, now, 2)).toBe(false);
      expect(isCardDue(card, tomorrow, 2)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('撤回顺延时保留新回炉的进度，即使其到期时间不变', () => {
    const now = new Date(2028, 2, 1, 1, 30);
    const db = createEmptyDatabase();
    const card = createSeedDatabase(now).cards[0];
    db.decks = createSeedDatabase(now).decks;
    const before = new Date(+now - 60_000);
    card.fsrs = scheduleSspMmc({ current: card.fsrs, rating: 1, now: before, rolloverHour: 4 }).next;
    db.cards = [card, { ...card, id: 'unchanged' }];
    const plan = planSmartPostpone(db, { mode: 'vacation', deckId: null, vacationDays: 2 }, now);
    const applied = applyPostponePlan(db, plan, now).db;
    const due = new Date(2028, 2, 2, 4).toISOString();
    expect(applied.cards[0].fsrs.due).toBe(due);
    applied.cards[0].fsrs = scheduleSspMmc({
      current: applied.cards[0].fsrs, rating: 3, now: new Date(+now + 60_000), isSameDayRepeat: true,
    }).next;
    expect(applied.cards[0].fsrs.due).toBe(due);
    const undone = undoLastPostpone(applied);
    expect(undone).toMatchObject({ restoredCount: 1, skippedReviewedCount: 1 });
    expect(undone.db.cards[0].fsrs.due).toBe(due);
    expect(undone.db.cards[1].fsrs.due).toBe(card.fsrs.due);
    expect(undone.db.lastPostponeSnapshot).toBeUndefined();
  });
});

describe('学习日页面刷新', () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('跨午夜立即切换计划日期，复习仍沿用前一学习日', () => {
    vi.setSystemTime(new Date(2028, 1, 29, 23, 59, 55));
    function Clock() {
      const now = useStudyClock(4);
      return <span>{now.getDate()} / {toStudyDateKey(now, 4)}</span>;
    }
    act(() => root.render(<Clock />));
    act(() => { vi.advanceTimersByTime(5_200); });
    expect(container.textContent).toBe('1 / 2028-02-29');
  });

  it('换日设置变化后，日历的打卡格与今日详情一致', () => {
    const now = new Date(2028, 2, 1, 1, 30);
    vi.setSystemTime(now);
    const db = activity(now, 0);
    const streak = computeStreakSummary(db.reviewLogs, db.focusSessions, now, 4);
    act(() => root.render(<CheckInCalendarView db={db} streak={streak} onStartStudy={() => {}} />));
    expect(container.querySelector('[data-calendar-date="2028-02-29"]')?.getAttribute('data-checked-in')).toBe('true');
    expect(container.textContent).toContain('新学 0 · 复习 1');
    expect(container.textContent).toContain(db.focusSessions[0].note);
  });

  it('换日后无需重新选择，关联牌组的待复习数自动刷新', () => {
    const now = new Date(2028, 2, 1, 3, 59, 55);
    vi.setSystemTime(now);
    const seed = createSeedDatabase(now);
    const db = createEmptyDatabase();
    db.decks = [seed.decks[0]];
    const card = seed.cards[0];
    db.cards = [{ ...card, deckId: db.decks[0].id,
      fsrs: { ...card.fsrs, state: 'review', due: new Date(2028, 2, 1, 4).toISOString() } }];
    act(() => root.render(<PlannerFocusView db={db} onAddTask={() => {}}
      onDeleteTask={() => {}} onToggleTask={() => {}} />));
    const select = container.querySelector<HTMLSelectElement>('#plan-pomodoro select')!;
    act(() => {
      select.value = db.decks[0].id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('待复习 0 张');
    act(() => { vi.advanceTimersByTime(5_200); });
    expect(container.textContent).toContain('待复习 1 张');
  });
});
