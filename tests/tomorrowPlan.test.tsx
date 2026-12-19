import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { computeAllDeckStatsMap } from '../src/core/analytics';
import { createInitialFSRSState, toStudyDateKey } from '../src/core/fsrs';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { ReviewLogEntry, StudyCard } from '../src/types/models';

const now = new Date(2026, 11, 31, 10);
const tomorrow = new Date(2027, 0, 1, 4);
const later = new Date(2027, 0, 2, 4);
const due = (when: Date) => ({ state: 'review' as const, scheduledDays: 1, due: when.toISOString() });

function setup(at = now) {
  const db = createEmptyDatabase();
  db.settings.autoCheckUpdates = false;
  db.settings.dayRolloverHour = 4;
  const seed = createSeedDatabase(at);
  const [root, child, other] = seed.decks;
  db.decks = [root, child, other];
  const add = (fsrs: Partial<StudyCard['fsrs']> = {}, deck = root) => {
    const id = 'card-' + db.cards.length;
    const card: StudyCard = {
      id, deckId: deck.id, front: id, back: '答案', tags: [], cardType: 'basic',
      createdAt: at.toISOString(), updatedAt: at.toISOString(),
      fsrs: { ...createInitialFSRSState(at), ...fsrs },
    };
    db.cards.push(card);
    return card;
  };
  const record = (card: StudyCard, fields: Partial<ReviewLogEntry> = {}) => {
    db.reviewLogs.push({
      ...seed.reviewLogs[0], id: 'log-' + db.reviewLogs.length, cardId: card.id,
      deckId: card.deckId, rating: 3, stateBefore: 'review', stateAfter: card.fsrs.state,
      reviewedAt: at.toISOString(), dateKey: toStudyDateKey(at, db.settings.dayRolloverHour),
      isSameDayConsolidation: false, ...fields,
    });
  };
  return { db, root, child, other, add, record, snapshot: () => computeAllDeckStatsMap(db, at) };
}

describe('Tomorrow’s study plan', () => {
  it('reserves today’s remaining slots, carries the overflow and excludes practice and repeats from quotas', () => {
    const { root, child, add, record, snapshot } = setup();
    root.dailyReviewLimit = 4;
    root.dailyNewLimit = 3;
    record(add(due(later)), { stateBefore: 'new' });
    const completed = add(due(later), child);
    record(completed, { rating: 2 });
    record(completed, { isSameDayConsolidation: true });
    for (let i = 0; i < 5; i++) add(due(now), child);
    for (let i = 0; i < 4; i++) add();
    record(add(due(tomorrow)), { isPractice: true, rating: 1 });

    const { globalStats, tomorrowPlan } = snapshot();
    expect(globalStats).toMatchObject({ dueCount: 3, newAvailableCount: 2, consolidationCount: 0 });
    // 5 due - 3 today + 1 tomorrow. Of 4 unseen cards, 2 are planned today.
    expect(tomorrowPlan).toEqual({ dateKey: '2027-01-01', reviewCount: 3, newCount: 2 });
  });

  it('caps each root independently, including descendants, even when another deck has spare slots', () => {
    const { root, child, other, add, snapshot } = setup();
    root.dailyReviewLimit = 2;
    root.dailyNewLimit = 1;
    for (let i = 0; i < 5; i++) {
      add(due(tomorrow), child);
      add({}, child);
    }
    add(due(tomorrow), other);
    add({}, other);
    expect(snapshot().tomorrowPlan).toMatchObject({ reviewCount: 3, newCount: 1 });
    root.dailyReviewLimit = root.dailyNewLimit = 0;
    expect(snapshot().tomorrowPlan).toMatchObject({ reviewCount: 1, newCount: 0 });
  });

  it('retains scheduled reviews during a repeat without carrying same-day repeats forward', () => {
    const { root, add, record, snapshot } = setup();
    root.dailyReviewLimit = 3;
    record(add(due(tomorrow)), { rating: 1 });
    record(add(due(later)), { rating: 2 });
    add(due(now));
    add({ ...due(tomorrow), suspended: true });
    add({ ...due(tomorrow), mastered: true });
    add({ ...due(tomorrow), due: 'invalid' });
    add({ suspended: true });
    add({ mastered: true });
    root.dailyNewLimit = 1;
    const { globalStats, tomorrowPlan } = snapshot();
    expect(globalStats).toMatchObject({ dueCount: 3, consolidationCount: 2 });
    expect(tomorrowPlan).toMatchObject({ reviewCount: 1, newCount: 0 });
  });

  it('keeps counts whole and nonnegative for imported limits and an empty library', () => {
    const { root, add, snapshot } = setup();
    expect(snapshot().tomorrowPlan).toMatchObject({ reviewCount: 0, newCount: 0 });
    root.dailyNewLimit = root.dailyReviewLimit = 2.5;
    for (let i = 0; i < 3; i++) {
      add();
      add(due(now));
    }
    expect(snapshot().tomorrowPlan).toMatchObject({ reviewCount: 1, newCount: 1 });
    root.dailyNewLimit = root.dailyReviewLimit = -1;
    expect(snapshot().tomorrowPlan).toMatchObject({ reviewCount: 0, newCount: 0 });
  });

  it('uses the configured study day before dawn and includes only steps within its boundaries', () => {
    const { db, root, add, snapshot } = setup(new Date(2027, 0, 1, 5, 55));
    db.settings.dayRolloverHour = 6;
    root.dailyReviewLimit = 5;
    const start = new Date(2027, 0, 1, 6).getTime();
    const end = new Date(2027, 0, 2, 6).getTime();
    const step = (ms: number) => add({ state: 'learning', scheduledDays: 0, due: new Date(ms).toISOString() });
    step(start - 1);
    step(start);
    add(due(new Date(end - 1)));
    add(due(new Date(end)));
    expect(snapshot().globalStats.dueCount).toBe(0);
    expect(snapshot().tomorrowPlan).toEqual({ dateKey: '2027-01-01', reviewCount: 2, newCount: 0 });
    for (let i = 0; i < 5; i++) add(due(now));
    expect(snapshot().tomorrowPlan.reviewCount).toBe(3);
  });

  it('updates after an actual FSRS rating, undo and rollover without reopening Today', async () => {
    const at = new Date(2027, 0, 1, 3, 58);
    const { db, add } = setup(at);
    db.settings.schedulerAlgorithm = 'fsrs';
    add();
    add();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ now: at, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const container = document.body.appendChild(document.createElement('div'));
    const app = createRoot(container);
    const check = (date: string, reviews: number) => {
      const row = container.querySelector('[role="group"][aria-label="明日预计"]');
      expect(row?.querySelector('time')?.dateTime).toBe(date);
      expect(row?.textContent?.replace(/\s/g, '')).toContain(`复习${reviews}张新学0张`);
    };
    const click = async (label: string) => {
      const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes(label));
      expect(button, label).toBeTruthy();
      await act(async () => { button!.click(); });
    };
    try {
      localStorage.setItem('dmplan_database_v1', JSON.stringify(db));
      await act(async () => { app.render(<App />); });
      check('2027-01-01', 0);
      for (const undo of [true, false]) {
        await click('开始学习与复习');
        await act(async () => { await vi.dynamicImportSettled(); });
        await click('显示答案与解析');
        await click('模糊'); // The 15-minute FSRS step crosses the 04:00 rollover.
        if (undo) await click('撤回');
        await click('退出');
        await act(async () => { vi.advanceTimersByTime(250); });
        check('2027-01-01', undo ? 0 : 1);
      }
      await act(async () => { vi.advanceTimersByTime(2 * 60_000); });
      check('2027-01-02', 0);
    } finally {
      await act(async () => { app.unmount(); });
      container.remove();
      localStorage.removeItem('dmplan_database_v1');
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
