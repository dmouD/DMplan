import { describe, expect, it } from 'vitest';
import { buildDeckTree } from '../src/core/analytics';
import { computeDeckReviewProgress } from '../src/core/deckReviewProgress';
import { createInitialFSRSState } from '../src/core/fsrs';
import { createSeedDatabase } from '../src/core/seedData';
import type { ReviewLogEntry, StudyCard } from '../src/types/models';

const now = new Date(2026, 11, 17, 10);
const seed = createSeedDatabase(now);
const deck = (id: string, parentId: string | null = null) => ({
  ...seed.decks[0], id, parentId, dailyNewLimit: 0, dailyReviewLimit: 0,
});
const tree = buildDeckTree([
  deck('leaf', 'child'), deck('root'), deck('child', 'root'), deck('empty', 'root'), deck('other'),
]);
const card = (id: string, deckId: string, state: Partial<StudyCard['fsrs']> = {}): StudyCard => ({
  ...seed.cards[0], id, deckId, fsrs: { ...createInitialFSRSState(now), ...state },
});
const log = (id: string, cardId: string): ReviewLogEntry => ({
  ...seed.reviewLogs[0], id, cardId, deckId: 'other',
  reviewedAt: '2025-01-01T10:00:00.000Z', dateKey: '2025-01-01',
});

describe('Lifetime deck review progress', () => {
  it('sums direct cards and all descendants, including suspended and manually mastered cards', () => {
    const cards = [
      card('mastered', 'root', { mastered: true }),
      card('paused', 'child', { suspended: true }),
      card('old', 'leaf', { suspended: true, reps: 2 }),
      card('new', 'leaf'),
      card('imported', 'other', { lastReview: now.toISOString() }),
    ];
    const { all, byDeckId } = computeDeckReviewProgress(cards, [], tree);
    expect(all).toEqual({ total: 5, reviewed: 3 });
    expect(byDeckId.get('root')).toEqual({ total: 4, reviewed: 2 });
    expect(byDeckId.get('child')).toEqual({ total: 3, reviewed: 1 });
    expect(byDeckId.get('leaf')).toEqual({ total: 2, reviewed: 1 });
    expect(byDeckId.get('empty')).toEqual({ total: 0, reviewed: 0 });
    expect(byDeckId.get('other')).toEqual({ total: 1, reviewed: 1 });
  });

  it.each([0, 20])('credits historical ratings once in the current deck with %i extra repeats', (repeats) => {
    const cards = [
      card('moved', 'leaf', { suspended: true }), card('known', 'child', { reps: 1 }),
      card('fresh', 'root'), card('unrated', 'other'), card('another', 'other'),
    ];
    const logs = [
      log('initial', 'moved'), log('deleted-card', 'gone'), log('duplicate', 'known'),
      { ...log('repeat', 'moved'), isSameDayConsolidation: true },
      ...Array.from({ length: repeats }, (_, i) => log(String(i), 'moved')),
    ];
    const { all, byDeckId } = computeDeckReviewProgress(cards, logs, tree);
    expect(all).toEqual({ total: 5, reviewed: 2 });
    expect(byDeckId.get('root')).toEqual({ total: 3, reviewed: 2 });
    expect(byDeckId.get('child')).toEqual({ total: 2, reviewed: 2 });
    expect(byDeckId.get('leaf')).toEqual({ total: 1, reviewed: 1 });
    expect(byDeckId.get('other')).toEqual({ total: 2, reviewed: 0 });
  });

  it('counts orphaned cards only in the library and drops them once deleted', () => {
    const logs = [log('first', 'orphan')];
    const result = computeDeckReviewProgress([card('orphan', 'gone')], logs, tree);
    expect(result.all).toEqual({ total: 1, reviewed: 1 });
    expect(result.byDeckId.has('gone')).toBe(false);
    expect(result.byDeckId.get('other')).toEqual({ total: 0, reviewed: 0 });
    expect(computeDeckReviewProgress([], logs, []).all).toEqual({ total: 0, reviewed: 0 });
  });
});
