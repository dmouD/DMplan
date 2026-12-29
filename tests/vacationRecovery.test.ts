import { describe, expect, it } from 'vitest';
import { buildStudyQueue, computeDeckStats, computeReviewForecast } from '../src/core/analytics';
import { getNextStudyDayStart, toStudyDateKey } from '../src/core/fsrs';
import { applyPostponePlan, planSmartPostpone, undoLastPostpone } from '../src/core/postpone';
import { createSeedDatabase } from '../src/core/seedData';
import { getTodayReviewProgress } from '../src/core/sspMmc';
import { migrateDatabaseIfNeeded } from '../src/core/storage';
import { selectOnlyDueDecks } from '../src/core/studyScope';

const now = new Date(2026, 11, 15, 11);
const due = (days: number) => getNextStudyDayStart(now, days, 4).toISOString();
const vacation = { mode: 'vacation', deckId: null, vacationDays: 1 } as const;

function withPendingRepeat(dueInDays: number, partial = false) {
  const db = createSeedDatabase(now);
  db.settings.dayRolloverHour = 4;
  const deck = { ...db.decks[0], dailyReviewLimit: 1 };
  db.decks = [deck];
  const original = db.cards[0];
  const card = {
    ...original, deckId: deck.id, cardType: 'basic' as const,
    fsrs: {
      ...original.fsrs, state: 'review' as const, due: due(dueInDays), scheduledDays: dueInDays,
      mastered: false, suspended: false, lastReview: new Date(+now - 1000).toISOString(),
    },
  };
  db.cards = [card];
  const first = {
    ...db.reviewLogs[0], id: 'forgot', deckId: deck.id, cardId: card.id, rating: 1 as const,
    stateBefore: 'review' as const, isPractice: false, isSameDayConsolidation: false,
    reviewedAt: new Date(+now - 60_000).toISOString(), dateKey: toStudyDateKey(now, 4),
  };
  db.reviewLogs = [first];
  if (partial) db.reviewLogs.push({
    ...first, id: 'first-repeat', rating: 3, isSameDayConsolidation: true,
    reviewedAt: card.fsrs.lastReview,
  });
  return db;
}

describe('假期休眠与当日回炉', () => {
  it.each([false, true])('仅暂停今日的回炉，保留远期日期、已用配额和历史，重载后可撤销（已巩固一次 %s）', (partial) => {
    const db = withPendingRepeat(5, partial);
    const before = structuredClone(db);
    const plan = planSmartPostpone(db, vacation, now);
    expect(plan).toMatchObject({ affectedCount: 1, dueTodayBefore: 1, dueTodayAfter: 0 });
    expect(plan.buckets[0]).toMatchObject({ beforeCount: 1, afterCount: 0 });
    expect(plan.buckets[5]).toMatchObject({ beforeCount: 1, afterCount: 1, addedCount: 0 });
    const applied = applyPostponePlan(db, plan, now).db;
    expect(db).toEqual(before);
    expect(applied.cards[0].fsrs.due).toBe(due(5));
    expect(applied.reviewLogs).toEqual(before.reviewLogs);
    const saved = migrateDatabaseIfNeeded(JSON.parse(JSON.stringify(applied)));
    expect(computeDeckStats(saved, null, now)).toMatchObject({
      consolidationCount: 0, dueCount: 0, studiedTodayReview: 1,
    });
    expect(buildStudyQueue(saved, null, 'smart', now)).toEqual([]);
    expect(selectOnlyDueDecks(saved.decks, saved.cards, saved.reviewLogs, now, 4)[0].studyExcluded).toBe(true);
    expect(computeReviewForecast(saved.cards, 6, now, 4, saved.reviewLogs).map((b) => b.dueCount))
      .toEqual([0, 0, 0, 0, 0, 1]);
    expect(planSmartPostpone(saved, vacation, now).affectedCount).toBe(0);
    const restored = undoLastPostpone(saved);
    expect(restored.restoredCount).toBe(1);
    expect(restored.db.cards).toEqual(before.cards);
    expect(buildStudyQueue(restored.db, null, 'smart', now)).toHaveLength(1);
    expect(getTodayReviewProgress(restored.db.reviewLogs, now, 4).consolidationsLeft.get(db.cards[0].id))
      .toBe(partial ? 1 : 2);
  });

  it('顺延到假期后的正式复习与暂停回炉只计一张，复工不重放昨天的回炉', () => {
    const db = withPendingRepeat(1);
    const plan = planSmartPostpone(db, { ...vacation, vacationDays: 2 }, now);
    expect(plan.affectedCount).toBe(1);
    const saved = applyPostponePlan(db, plan, now).db;
    expect(saved.cards[0].fsrs.due).toBe(due(2));
    expect(buildStudyQueue(saved, null, 'smart', now)).toHaveLength(0);
    expect(buildStudyQueue(saved, null, 'smart', new Date(due(1)))).toHaveLength(0);
    expect(buildStudyQueue(saved, null, 'smart', new Date(due(2)))).toHaveLength(1);
    expect(computeDeckStats(saved, null, new Date(due(2))).consolidationCount).toBe(0);
    expect(undoLastPostpone(saved).db.cards).toEqual(db.cards);
  });

  it('排除的牌组保持回炉，另一个牌组的顺延不会覆盖先前生效的暂停', () => {
    const db = withPendingRepeat(1);
    const excluded = { ...db.decks[0], id: 'excluded', studyExcluded: true };
    db.decks.push(excluded);
    db.cards.push({ ...db.cards[0], id: 'second', deckId: excluded.id });
    db.reviewLogs.push({ ...db.reviewLogs[0], id: 'forgot-2', cardId: 'second', deckId: excluded.id });
    const first = applyPostponePlan(db, planSmartPostpone(db, vacation, now), now).db;
    expect(first.cards[1]).toBe(db.cards[1]);
    const all = { ...first, decks: first.decks.map((d) => ({ ...d, studyExcluded: false })) };
    expect(buildStudyQueue(all, null, 'smart', now).map((c) => c.id)).toEqual(['second']);
    const another = planSmartPostpone(all, { ...vacation, deckId: excluded.id }, now);
    const both = applyPostponePlan(all, another, now).db;
    expect(buildStudyQueue(both, null, 'smart', now)).toHaveLength(0);
    expect(buildStudyQueue(undoLastPostpone(both).db, null, 'smart', now).map((c) => c.id))
      .toEqual(['second']);
  });
});
