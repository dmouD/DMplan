import { describe, expect, it } from 'vitest';
import { buildStudyQueue } from '../src/core/analytics';
import { createInitialFSRSState, toStudyDateKey } from '../src/core/fsrs';
import { createSeedDatabase } from '../src/core/seedData';
import {
  estimatePersonalMemoryFactor,
  getTodayReviewProgress,
  lookupSspOptimalSchedule,
} from '../src/core/sspMmc';
import type { ReviewLogEntry, StudyCard } from '../src/types/models';

describe('Study queue and scheduler equivalence', () => {
  const now = new Date(2026, 11, 15, 10);

  it('keeps the original Bellman solutions across the grid and terminal boundary', () => {
    for (const [h, d, optimalRetention, intervalDays, expectedRemainingCost] of [
      [0.25, 1, 0.78, 1, 128.7],
      [8, 7, 0.94, 1, 116.6],
      [64, 12, 0.94, 6, 98.5],
      [359.999, 18, 0.94, 32, 13.8],
      [360, 1, 0.84, 91, 0],
    ]) {
      expect(lookupSspOptimalSchedule(h, d)).toEqual({
        optimalRetention, intervalDays, expectedRemainingCost,
      });
    }
  });

  it('uses the last 120 non-new ratings and observes in-place edits', () => {
    const sample = createSeedDatabase(now).reviewLogs[0];
    const logs = Array.from({ length: 300 }, (_, i): ReviewLogEntry => ({
      ...sample,
      stateBefore: i % 2 === 0 ? 'new' : 'review',
      rating: i >= 84 ? 3 : 1,
    }));
    expect(estimatePersonalMemoryFactor(logs)).toBe(1.055); // 108/120
    logs[299].rating = 1;
    expect(estimatePersonalMemoryFactor(logs)).toBe(1.046);
    expect(estimatePersonalMemoryFactor(logs.slice(0, 15))).toBe(1);
  });

  it('keeps imported offsets, date-key fallback and out-of-order logs when skipping old timestamps', () => {
    const sample = createSeedDatabase(now).reviewLogs[0];
    const logs: ReviewLogEntry[] = [
      { ...sample, cardId: 'utc', reviewedAt: now.toISOString(), dateKey: '2000-01-01' },
      { ...sample, cardId: 'old', reviewedAt: '2000-01-01T01:00:00.000Z', dateKey: '2000-01-01' },
      { ...sample, cardId: 'offset', reviewedAt: now.toISOString().replace('Z', '+00:00'), dateKey: '' },
      { ...sample, cardId: 'legacy', reviewedAt: 'invalid', dateKey: toStudyDateKey(now) },
    ];
    const seen = () => [...getTodayReviewProgress(logs, now).consolidationsLeft.keys()];
    expect(seen()).toEqual(['utc', 'offset', 'legacy']);
    logs[1].reviewedAt = now.toISOString();
    expect(seen()).toEqual(['utc', 'old', 'offset', 'legacy']);
  });

  it('preserves root order on ties, shared subtree limits and uneven new-card rotation', () => {
    const db = createSeedDatabase(now);
    const [first, child, second] = db.decks;
    first.dailyReviewLimit = 2;
    first.dailyNewLimit = 3;
    second.dailyNewLimit = 1;
    const make = (id: string, deckId: string, state: StudyCard['fsrs']['state']): StudyCard => ({
      ...db.cards[0], id, deckId, fsrs: { ...createInitialFSRSState(now), state },
    });
    db.reviewLogs = [];
    db.cards = [
      make('second', second.id, 'review'),
      make('child', child.id, 'review'),
      make('extra', first.id, 'review'),
      make('urgent', first.id, 'learning'),
      make('b1', second.id, 'new'),
      make('a1', child.id, 'new'),
      make('a2', first.id, 'new'),
      make('b2', second.id, 'new'),
      make('a3', child.id, 'new'),
    ];
    const ids = (deck: string | null) => buildStudyQueue(db, deck, 'smart', now).map((c) => c.id);
    expect(ids(null)).toEqual(['urgent', 'child', 'second', 'a1', 'b1', 'a2', 'a3']);
    expect(ids(first.id)).toEqual(['urgent', 'child', 'a1', 'a2', 'a3']);
  });
});
