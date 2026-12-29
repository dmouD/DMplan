import { describe, expect, it } from 'vitest';
import { buildStudyQueue, buildStudySession, computeStreakSummary } from '../src/core/analytics';
import { createInitialFSRSState, scheduleFSRS, toStudyDateKey } from '../src/core/fsrs';
import { createSeedDatabase } from '../src/core/seedData';
import { computeEmpiricalForgettingPoints } from '../src/core/sspMmc';
import type { Rating, StudyCard, StudySessionMode } from '../src/types/models';

const now = new Date(2026, 11, 17, 10);
const tomorrow = new Date(2026, 11, 18, 4).toISOString();
const modes = ['smart', 'review-only', 'passage', 'starred', 'cram'] as const;

function setup() {
  const db = createSeedDatabase(now);
  const [root, child, other] = db.decks;
  const sample = db.reviewLogs[0];
  db.reviewLogs = [];
  db.cards = [];
  const add = (id: string, fsrs: Partial<StudyCard['fsrs']> = {}, deckId = root.id) => {
    const card: StudyCard = {
      id, deckId, cardType: 'passage', starred: true, front: id, back: '', tags: [],
      createdAt: now.toISOString(), updatedAt: now.toISOString(),
      fsrs: { ...createInitialFSRSState(now), ...fsrs },
    };
    db.cards.push(card);
    return card;
  };
  const record = (card: StudyCard, rating: Rating, time = now) => {
    db.reviewLogs.push({
      ...sample, id: String(db.reviewLogs.length), cardId: card.id, deckId: card.deckId,
      rating, stateBefore: 'review', stateAfter: card.fsrs.state, isSameDayConsolidation: false,
      reviewedAt: time.toISOString(), dateKey: toStudyDateKey(time, 4),
    });
    return db.reviewLogs.at(-1)!;
  };
  const ids = (mode: StudySessionMode, scope: string | null = null, at = now) =>
    buildStudyQueue(db, scope, mode, at).map((c) => c.id);
  const session = (mode: StudySessionMode, scope: string | null = null) =>
    buildStudySession(db, scope, mode, now);
  return { db, root, child, other, add, record, ids, session };
}

describe('Planned study and voluntary practice', () => {
  it('offers eligible cards outside today’s quotas in practice, in order of stars, lapses and difficulty', () => {
    const { root, child, other, add, ids, session } = setup();
    root.dailyNewLimit = root.dailyReviewLimit = 0;
    add('ordinary').starred = false;
    add('future star', { state: 'review', due: tomorrow, scheduledDays: 1 });
    add('suspended', { suspended: true });
    add('mastered', { mastered: true });
    add('outside', { state: 'review', due: tomorrow, scheduledDays: 1 }, other.id);
    add('difficult', { state: 'review', difficulty: 9, scheduledDays: 1 }, child.id).starred = false;
    add('lapsed', { state: 'review', lapses: 1, scheduledDays: 1 }).starred = false;

    expect(ids('smart')).toEqual([]);
    expect(ids('review-only')).toEqual([]);
    expect(ids('cram', root.id)).toEqual(['future star', 'lapsed', 'difficult', 'ordinary']);
    expect(ids('cram')).toEqual(['future star', 'outside', 'lapsed', 'difficult', 'ordinary']);
    for (const mode of ['passage', 'starred', 'cram'] as const) {
      expect(session(mode).practiceIds).toEqual(new Set(ids('cram')));
    }
  });

  it('prioritizes the smart plan before today’s completed cards and remaining practice', () => {
    const { root, child, other, add, record, ids, session } = setup();
    root.dailyNewLimit = 1;
    root.dailyReviewLimit = 2;
    const first = add('first new', {}, child.id);
    first.cardType = 'basic';
    const due = { state: 'review', scheduledDays: 1 } as const;
    add('due', due).starred = false;
    add('excess review', due, child.id);
    add('excess new');
    add('future', { ...due, due: tomorrow });
    const done = add('completed', { ...due, due: tomorrow });
    done.starred = false;
    record(done, 2);
    record(done, 3).isSameDayConsolidation = true;
    add('outside', {}, other.id);

    expect(ids('smart', root.id)).toEqual(['due', 'first new']);
    expect(ids('passage', root.id)).toEqual([
      'due', 'completed', 'excess review', 'excess new', 'future',
    ]);
    expect(ids('starred', root.id)).toEqual([
      'first new', 'due', 'completed', 'excess review', 'excess new', 'future',
    ]);
    for (const mode of ['passage', 'starred'] as const) {
      const extra = new Set(['completed', 'excess review', 'excess new', 'future']);
      expect(session(mode, root.id).practiceIds).toEqual(extra);
      expect(session(mode).practiceIds).toEqual(extra);
      expect(ids(mode)).toContain('outside');
    }
    for (const mode of ['smart', 'review-only', 'new-only'] as const) {
      expect(session(mode).practiceIds.size).toBe(0);
    }
  });

  it('puts stars and difficult cards first within a training group, including a past forgotten new card', () => {
    const { add, record, ids } = setup();
    const due = { state: 'review', scheduledDays: 1 } as const;
    add('ordinary', { ...due, difficulty: 6.9 }).starred = false;
    const forgotten = add('forgotten', { ...due, difficulty: 2 });
    forgotten.starred = false;
    record(forgotten, 1, new Date(2026, 11, 16, 10)).stateBefore = 'new';
    add('difficult', { ...due, difficulty: 7 }).starred = false;
    add('star');
    expect(ids('starred')).toEqual(['star', 'difficult', 'forgotten', 'ordinary']);
    expect(ids('cram')).toEqual(['star', 'difficult', 'forgotten', 'ordinary']);
  });

  it('orders practice independently of unfinished scheduled repeats', () => {
    const { root, add, record, ids, session } = setup();
    root.dailyReviewLimit = 0;
    const pending = { state: 'relearning', due: tomorrow, scheduledDays: 1 } as const;
    record(add('A', pending), 1);
    record(add('B', pending), 2);
    for (const id of ['C', 'D', 'E', 'F']) add(id).starred = false;
    expect(ids('smart')).toEqual(['C', 'D', 'A', 'E', 'B', 'F']);
    expect(ids('cram')).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    expect(ids('review-only')).toEqual(['A', 'B']);
    add('extra', { state: 'review', scheduledDays: 1, due: tomorrow });
    for (const mode of ['passage', 'starred'] as const) {
      expect(ids(mode)).toEqual(['C', 'D', 'A', 'E', 'B', 'F', 'extra']);
      expect(session(mode).practiceIds).toEqual(new Set(['extra']));
    }
  });

  it('keeps a short scheduled repeat ahead of all practice after the rest of the plan is done', () => {
    const { add, record, ids, session } = setup();
    const later = { state: 'review', due: tomorrow, scheduledDays: 1 } as const;
    add('future star', later);
    const done = add('rated today', later);
    done.starred = false;
    record(done, 3);
    const repeat = add('repeat', { ...later, state: 'relearning' });
    repeat.starred = false;
    record(repeat, 2);

    for (const mode of ['passage', 'starred'] as const) {
      expect(ids(mode)).toEqual(['repeat', 'rated today', 'future star']);
      expect(session(mode).practiceIds).toEqual(new Set(['rated today', 'future star']));
    }
    record(repeat, 3).isSameDayConsolidation = true;
    expect(ids('smart')).toEqual([]);
    for (const mode of ['passage', 'starred'] as const) {
      expect(ids(mode)).toEqual(['rated today', 'repeat', 'future star']);
      expect(session(mode).practiceIds).toEqual(new Set(ids(mode)));
    }
  });

  it('excludes minute-based FSRS steps in all modes until the exact due time, even across rollover', () => {
    const { db, add, record, ids } = setup();
    db.settings.schedulerAlgorithm = 'fsrs';
    const start = new Date(2026, 11, 17, 3, 58);
    const card = add('waiting', scheduleFSRS(createInitialFSRSState(start), 1, 0.9, start, 4).next);
    record(card, 1, start).stateBefore = 'new';
    const ready = new Date(card.fsrs.due);
    for (const mode of modes) {
      expect(ids(mode, null, start)).toEqual([]);
      expect(ids(mode, null, new Date(ready.getTime() - 1))).toEqual([]);
      expect(ids(mode, null, ready)).toEqual(['waiting']);
    }
  });

  it('keeps practice time and active days without advancing today’s completed count', () => {
    const { db, add, record } = setup();
    const practice = record(add('extra'), 3);
    practice.isPractice = true;
    practice.durationMs = 1_000;
    const summary = () => computeStreakSummary(db.reviewLogs, [], now, 4);
    expect(summary()).toMatchObject({ todayCards: 0, todayMinutes: 1, currentStreak: 1, totalActiveDays: 1 });
    practice.durationMs = 120_000;
    record(add('planned'), 3).durationMs = 60_000;
    expect(summary()).toMatchObject({ todayCards: 1, todayMinutes: 3 });
  });

  it('ignores practice when reconstructing missing elapsed times for the recall curve', () => {
    const { db, add, record } = setup();
    const card = add('review');
    record(card, 3, new Date(+now - 5 * 86_400_000)).stateBefore = 'new';
    const practice = record(card, 1, new Date(+now - 86_400_000));
    practice.isPractice = true;
    practice.isSameDayConsolidation = true;
    const review = record(card, 3);
    delete review.elapsedDays;
    expect(computeEmpiricalForgettingPoints(db.reviewLogs)).toEqual([
      { dayBucket: 5, meanElapsedDays: 5, empiricalRetention: 100, sampleCount: 1 },
    ]);
  });
});
