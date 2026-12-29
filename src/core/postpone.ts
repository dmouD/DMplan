import {
  DMplanDatabase,
  PostponeMode,
  PostponeUndoSnapshot,
  StudyCard,
} from '../types/models';
import {
  computeRetrievability,
  getNextStudyDayStart,
  getStudyDayStart,
  isCardDue,
  isIntradayLearningStep,
  normalizeRolloverHour,
  toLocalDateKey,
} from './fsrs';
import { computeDhpRecallProb, getCardHalflife, getTodayReviewProgress } from './sspMmc';
import { buildDeckTree, getDescendantDeckIds } from './analytics';

export interface PostponePlanOptions {
  mode: PostponeMode;
  /** `null` = all decks, or specific `deck.id` (automatically includes descendant sub-decks). */
  deckId: string | null;
  /** Mode `'vacation'`: study days off starting today (`1..60`). */
  vacationDays?: number;
  /** Mode `'mercy'`: max due review cards to keep on today (`0..500`). */
  keepTodayLimit?: number;
  /** Mode `'mercy'`: future study days window (`1..14`) to water-fill excess cards across. */
  spreadDays?: number;
}

export interface PostponeCardUpdate {
  cardId: string;
  previousDue: string;
  nextDue: string;
  targetDayOffset: number;
  consolidationPausedUntil?: string;
}

export interface PostponeDayBucket {
  dayOffset: number;
  dateKey: string;
  shortLabel: string;
  beforeCount: number;
  afterCount: number;
  addedCount: number;
  isVacationOffDay: boolean;
}

export interface PostponePlanPreview {
  mode: PostponeMode;
  deckId: string | null;
  deckLabel: string;
  vacationDays: number;
  keepTodayLimit: number;
  spreadDays: number;
  returnSpreadDays: number;
  dueTodayBefore: number;
  dueTodayAfter: number;
  affectedCount: number;
  protectedFutureCount: number;
  peakDailyAfter: number;
  updates: PostponeCardUpdate[];
  buckets: PostponeDayBucket[];
}

function computeElapsedDaysAt(card: StudyCard, nowMs: number): number {
  if (card.fsrs.lastReview) {
    const lastMs = Date.parse(card.fsrs.lastReview);
    if (Number.isFinite(lastMs)) {
      return Math.max(0, (nowMs - lastMs) / 86_400_000);
    }
  }
  return Math.max(0, card.fsrs.elapsedDays || 0);
}

function computeProjectedRecall(
  card: StudyCard,
  nowMs: number,
  extraDays: number,
  useFSRS: boolean
): number {
  const totalElapsed = computeElapsedDaysAt(card, nowMs) + Math.max(0.5, extraDays);
  if (useFSRS) {
    const stability = Math.max(0.1, card.fsrs.stability || 0.5);
    return computeRetrievability(totalElapsed, stability);
  }
  const halflife = getCardHalflife(card.fsrs);
  return computeDhpRecallProb(totalElapsed, halflife);
}

/**
 * Ranks cards from MOST fragile (review earliest / keep today) to MOST sturdy (safest to postpone furthest).
 * Never mutates memory parameters (`lastReview`, `stability`, `halflife`, `difficulty`).
 */
function sortCardsByFragility(
  cards: StudyCard[],
  nowMs: number,
  horizonDays: number,
  useFSRS: boolean
): StudyCard[] {
  const scored = cards.map((card) => {
    const tier =
      card.fsrs.state === 'learning' || card.fsrs.state === 'relearning' ? 0 : 1;
    const projectedRecall = computeProjectedRecall(card, nowMs, horizonDays, useFSRS);
    const halflife = getCardHalflife(card.fsrs);
    const dueMs = Date.parse(card.fsrs.due) || 0;
    return { card, tier, projectedRecall, halflife, dueMs };
  });

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (Math.abs(a.projectedRecall - b.projectedRecall) > 1e-6) {
      return a.projectedRecall - b.projectedRecall;
    }
    if (Math.abs(a.halflife - b.halflife) > 1e-6) {
      return a.halflife - b.halflife;
    }
    return a.dueMs - b.dueMs;
  });

  return scored.map((s) => s.card);
}

/**
 * Discrete water-filling load balancer with monotonic fragility assignment:
 * 1. Computes per-day slot quotas across `[startOffset .. startOffset + windowDays - 1]` so peak daily load
 *    (`existingLoad[d] + quota[d]`) is provably minimized.
 * 2. Fills earlier day quotas with more fragile cards and later day quotas with sturdier high-halflife cards.
 */
function waterFillAssignDays(
  fragileSortedCards: StudyCard[],
  startOffset: number,
  windowDays: number,
  existingByOffset: Map<number, number>
): Array<{ card: StudyCard; dayOffset: number }> {
  if (fragileSortedCards.length === 0) return [];
  const span = Math.max(1, windowDays);
  const baseLoads = new Array<number>(span);
  const quotas = new Array<number>(span).fill(0);

  for (let i = 0; i < span; i++) {
    baseLoads[i] = existingByOffset.get(startOffset + i) || 0;
  }

  for (let k = 0; k < fragileSortedCards.length; k++) {
    let bestIdx = 0;
    let bestLoad = baseLoads[0] + quotas[0];
    for (let i = 1; i < span; i++) {
      const candidateLoad = baseLoads[i] + quotas[i];
      if (candidateLoad < bestLoad) {
        bestLoad = candidateLoad;
        bestIdx = i;
      }
    }
    quotas[bestIdx] += 1;
  }

  const assignments: Array<{ card: StudyCard; dayOffset: number }> = [];
  let cursor = 0;
  for (let i = 0; i < span; i++) {
    const count = quotas[i];
    const dayOffset = startOffset + i;
    for (let j = 0; j < count && cursor < fragileSortedCards.length; j++) {
      assignments.push({ card: fragileSortedCards[cursor++], dayOffset });
    }
  }
  return assignments;
}

function computeScopeReviewCapacity(
  db: Pick<DMplanDatabase, 'decks'>,
  deckId: string | null,
  activeScopeIds?: ReadonlySet<string>
): number {
  if (deckId !== null) {
    const target = db.decks.find((d) => d.id === deckId);
    return Math.max(20, target?.dailyReviewLimit || 60);
  }
  const roots = buildDeckTree(db.decks);
  const sum = roots.reduce((acc, r) => {
    if (activeScopeIds) {
      const ids = getDescendantDeckIds(db.decks, r.id);
      let hasIncluded = false;
      for (const id of ids) {
        if (activeScopeIds.has(id)) {
          hasIncluded = true;
          break;
        }
      }
      if (!hasIncluded) return acc;
    }
    return acc + Math.max(0, r.dailyReviewLimit || 0);
  }, 0);
  return Math.max(25, sum || 80);
}

/**
 * Pure planner computing exact before/after load distribution and card `due` updates
 * for both Vacation Freeze (`'vacation'`) and Smart Backlog Mercy (`'mercy'`).
 */
export function planSmartPostpone(
  db: Pick<DMplanDatabase, 'decks' | 'cards'> & {
    settings?: Partial<DMplanDatabase['settings']>;
    reviewLogs?: DMplanDatabase['reviewLogs'];
  },
  options: PostponePlanOptions,
  now: Date = new Date()
): PostponePlanPreview {
  const rolloverHour = normalizeRolloverHour(db.settings?.dayRolloverHour);
  const useFSRS = db.settings?.schedulerAlgorithm === 'fsrs';
  const nowMs = now.getTime();

  const mode: PostponeMode = options.mode === 'mercy' ? 'mercy' : 'vacation';
  const vacationDays = Math.max(
    1,
    Math.min(60, Math.floor(options.vacationDays ?? 1))
  );
  const keepTodayLimit = Math.max(
    0,
    Math.min(500, Math.floor(options.keepTodayLimit ?? 35))
  );
  const spreadDays = Math.max(
    1,
    Math.min(14, Math.floor(options.spreadDays ?? 5))
  );

  const excludedDeckIds = new Set<string>();
  for (const d of db.decks) {
    if (d.studyExcluded) excludedDeckIds.add(d.id);
  }

  const deckLabel =
    options.deckId === null
      ? excludedDeckIds.size > 0
        ? '全部已选牌组'
        : '全部知识牌组'
      : db.decks.find((d) => d.id === options.deckId)?.name || '选定牌组';

  let scopeIds: Set<string>;
  if (options.deckId === null) {
    scopeIds = new Set<string>();
    for (const d of db.decks) {
      if (!excludedDeckIds.has(d.id)) scopeIds.add(d.id);
    }
  } else {
    const rawScopeIds = getDescendantDeckIds(db.decks, options.deckId);
    const includedSubtree = new Set<string>();
    for (const id of rawScopeIds) {
      if (!excludedDeckIds.has(id)) includedSubtree.add(id);
    }
    // If a parent deck is partially selected, act on its selected sub-decks;
    // if user explicitly picked a fully excluded deck from dropdown, honor that explicit target.
    scopeIds = includedSubtree.size > 0 ? includedSubtree : rawScopeIds;
  }

  // Active learned cards in scope (never touch 'new', 'mastered', or 'suspended' cards!)
  const eligible = db.cards.filter((c) => {
    if (!scopeIds.has(c.deckId)) return false;
    if (c.fsrs.state === 'new' || c.fsrs.mastered || c.fsrs.suspended) return false;
    return Number.isFinite(Date.parse(c.fsrs.due));
  });

  const todayStart = getStudyDayStart(now, rolloverHour);
  const todayUtc = Date.UTC(
    todayStart.getFullYear(),
    todayStart.getMonth(),
    todayStart.getDate()
  );
  const nextStudyDayStartMs = getNextStudyDayStart(now, 1, rolloverHour).getTime();

  const getStudyDayOffsetFromDueMs = (dueMs: number): number => {
    if (dueMs < nextStudyDayStartMs) return 0;
    const dueStudyStart = getStudyDayStart(new Date(dueMs), rolloverHour);
    const dueUtc = Date.UTC(
      dueStudyStart.getFullYear(),
      dueStudyStart.getMonth(),
      dueStudyStart.getDate()
    );
    return Math.max(1, Math.round((dueUtc - todayUtc) / 86_400_000));
  };

  const pending = mode === 'vacation' && db.reviewLogs
    ? getTodayReviewProgress(db.reviewLogs, now, rolloverHour, eligible).consolidationPositions
    : undefined;
  const pauseUntil = getNextStudyDayStart(now, vacationDays, rolloverHour);
  const pauseIds = new Set<string>();
  const beforeByOffset = new Map<number, number>();
  let dueTodayBefore = 0;
  for (const c of eligible) {
    const dueMs = Date.parse(c.fsrs.due);
    const offset = getStudyDayOffsetFromDueMs(dueMs);
    beforeByOffset.set(offset, (beforeByOffset.get(offset) || 0) + 1);
    if (offset === 0 && isCardDue(c.fsrs, now, rolloverHour)) dueTodayBefore += 1;
    if (pending?.has(c.id) && !(isIntradayLearningStep(c.fsrs) && dueMs > nowMs)) {
      pauseIds.add(c.id);
      // A pending repeat and a later scheduled review are separate loads.
      // If both are today, the card only appears once in today's queue.
      if (offset > 0) {
        dueTodayBefore += 1;
        beforeByOffset.set(0, (beforeByOffset.get(0) || 0) + 1);
      }
    }
  }

  let cardsToMove: StudyCard[] = [];
  let startTargetOffset = 1;
  let targetWindowDays = 1;
  let protectedFutureCount = 0;

  if (mode === 'vacation') {
    const resumeStartMs = pauseUntil.getTime();
    const inVacationWindow = eligible.filter(
      (c) => Date.parse(c.fsrs.due) < resumeStartMs
    );
    protectedFutureCount = Math.max(0, eligible.length - inVacationWindow.length);
    cardsToMove = sortCardsByFragility(
      inVacationWindow,
      nowMs,
      vacationDays,
      useFSRS
    );

    const scopeCap = computeScopeReviewCapacity(db, options.deckId, scopeIds);
    const softDailyTarget = Math.max(
      20,
      Math.min(120, Math.round(scopeCap * 0.65))
    );
    targetWindowDays =
      cardsToMove.length <= softDailyTarget
        ? 1
        : Math.min(10, Math.max(2, Math.ceil(cardsToMove.length / softDailyTarget)));
    startTargetOffset = vacationDays;
  } else {
    const dueNowCards = eligible.filter((c) =>
      isCardDue(c.fsrs, now, rolloverHour)
    );
    const sortedDue = sortCardsByFragility(dueNowCards, nowMs, 1, useFSRS);
    cardsToMove = sortedDue.slice(keepTodayLimit);
    protectedFutureCount = Math.max(0, eligible.length - dueNowCards.length);
    startTargetOffset = 1;
    targetWindowDays = spreadDays;
  }

  const movingIdSet = new Set(cardsToMove.map((c) => c.id));
  const untouchedByOffset = new Map<number, number>();
  let dueTodayAfter = 0;
  for (const c of eligible) {
    if (movingIdSet.has(c.id)) continue;
    const dueMs = Date.parse(c.fsrs.due);
    const offset = getStudyDayOffsetFromDueMs(dueMs);
    untouchedByOffset.set(offset, (untouchedByOffset.get(offset) || 0) + 1);
    if (offset === 0 && isCardDue(c.fsrs, now, rolloverHour)) {
      dueTodayAfter += 1;
    }
  }

  const assignments = waterFillAssignDays(
    cardsToMove,
    startTargetOffset,
    targetWindowDays,
    untouchedByOffset
  );

  const addedByOffset = new Map<number, number>();
  const updates: PostponeCardUpdate[] = assignments.map(({ card, dayOffset }) => {
    addedByOffset.set(dayOffset, (addedByOffset.get(dayOffset) || 0) + 1);
    const nextDue = getNextStudyDayStart(
      now,
      dayOffset,
      rolloverHour
    ).toISOString();
    return {
      cardId: card.id,
      previousDue: card.fsrs.due,
      nextDue,
      targetDayOffset: dayOffset,
      ...(pauseIds.has(card.id) && { consolidationPausedUntil: pauseUntil.toISOString() }),
    };
  });
  // An SSP card can already be scheduled outside the vacation. Only pause
  // today's outstanding repeat for it, leaving the future date untouched.
  if (pauseIds.size) {
    for (const card of eligible) {
      if (!pauseIds.has(card.id) || movingIdSet.has(card.id)) continue;
      updates.push({
        cardId: card.id,
        previousDue: card.fsrs.due,
        nextDue: card.fsrs.due,
        targetDayOffset: getStudyDayOffsetFromDueMs(Date.parse(card.fsrs.due)),
        consolidationPausedUntil: pauseUntil.toISOString(),
      });
    }
  }

  const previewSpan = Math.max(
    7,
    Math.min(14, startTargetOffset + targetWindowDays + 1)
  );
  const buckets: PostponeDayBucket[] = [];
  let peakDailyAfter = 0;

  for (let i = 0; i < previewSpan; i++) {
    const dt = new Date(
      todayStart.getFullYear(),
      todayStart.getMonth(),
      todayStart.getDate() + i,
      todayStart.getHours(),
      0,
      0,
      0
    );
    const beforeCount = beforeByOffset.get(i) || 0;
    const addedCount = addedByOffset.get(i) || 0;
    const afterCount = (untouchedByOffset.get(i) || 0) + addedCount;
    if (afterCount > peakDailyAfter) peakDailyAfter = afterCount;
    buckets.push({
      dayOffset: i,
      dateKey: toLocalDateKey(dt),
      shortLabel:
        i === 0 ? '今天' : i === 1 ? '明天' : `${dt.getMonth() + 1}/${dt.getDate()}`,
      beforeCount,
      afterCount,
      addedCount,
      isVacationOffDay: mode === 'vacation' && i < vacationDays,
    });
  }

  return {
    mode,
    deckId: options.deckId,
    deckLabel,
    vacationDays,
    keepTodayLimit,
    spreadDays,
    returnSpreadDays: targetWindowDays,
    dueTodayBefore,
    dueTodayAfter,
    affectedCount: updates.length,
    protectedFutureCount,
    peakDailyAfter,
    updates,
    buckets,
  };
}

/**
 * Applies a computed `PostponePlanPreview` to `DMplanDatabase` and records a review-safe Undo snapshot.
 */
export function applyPostponePlan(
  db: DMplanDatabase,
  plan: PostponePlanPreview,
  now: Date = new Date()
): { db: DMplanDatabase; appliedCount: number; summary: string } {
  if (plan.updates.length === 0) {
    return { db, appliedCount: 0, summary: '当前范围内没有需要顺延或削峰的卡片' };
  }

  const updateMap = new Map(plan.updates.map((u) => [u.cardId, u]));
  const nextCards = db.cards.map((c) => {
    const u = updateMap.get(c.id);
    if (!u) return c;
    return {
      ...c,
      fsrs: {
        ...c.fsrs,
        due: u.nextDue,
        ...(u.consolidationPausedUntil && { consolidationPausedUntil: u.consolidationPausedUntil }),
      },
    };
  });

  const paused = plan.updates.filter((u) => u.consolidationPausedUntil).length;
  const shifted = plan.updates.filter((u) => u.nextDue !== u.previousDue).length;
  const vacationActions = [
    paused && `暂停今日回炉 ${paused} 张`,
    shifted && (plan.returnSpreadDays > 1
      ? `${shifted} 张卡片平摊至复工后 ${plan.returnSpreadDays} 天`
      : `${shifted} 张卡片顺延至复工日`),
  ].filter(Boolean).join('，');
  const summary =
    plan.mode === 'vacation'
      ? `已开启 ${plan.vacationDays} 天休眠（${plan.deckLabel}），${vacationActions}`
      : `已完成智能削峰（${plan.deckLabel}）：今日保留 ${plan.dueTodayAfter} 张急需巩固卡，${plan.updates.length} 张稳固卡已平摊至未来 ${plan.spreadDays} 天`;

  const snapshot: PostponeUndoSnapshot = {
    id: `postpone_${now.getTime().toString(36)}`,
    mode: plan.mode,
    deckId: plan.deckId,
    deckLabel: plan.deckLabel,
    createdAt: now.toISOString(),
    summary,
    entries: plan.updates.map((u) => ({
      cardId: u.cardId,
      previousDue: u.previousDue,
      appliedDue: u.nextDue,
      ...(u.consolidationPausedUntil && { consolidationPausedUntil: u.consolidationPausedUntil }),
    })),
  };

  const nextDb: DMplanDatabase = {
    ...db,
    cards: nextCards,
    lastPostponeSnapshot: snapshot,
    settings:
      plan.mode === 'vacation'
        ? {
            ...db.settings,
            vacationPostponeDays: plan.vacationDays,
          }
        : db.settings,
  };

  return {
    db: nextDb,
    appliedCount: plan.updates.length,
    summary,
  };
}

/**
 * Reverts the last postpone/mercy batch while safely skipping any card that the user
 * has already reviewed or rescheduled since the snapshot was taken.
 */
export function undoLastPostpone(db: DMplanDatabase): {
  db: DMplanDatabase;
  restoredCount: number;
  skippedReviewedCount: number;
} {
  const snap = db.lastPostponeSnapshot;
  if (!snap || snap.entries.length === 0) {
    return { db, restoredCount: 0, skippedReviewedCount: 0 };
  }

  const entryMap = new Map(snap.entries.map((e) => [e.cardId, e]));
  const appliedAt = Date.parse(snap.createdAt);
  let restoredCount = 0;
  let skippedReviewedCount = 0;

  const nextCards = db.cards.map((c) => {
    const entry = entryMap.get(c.id);
    if (!entry) return c;
    // An SSP-MMC same-day repeat updates lastReview but preserves the due date.
    if (c.fsrs.due !== entry.appliedDue ||
        (entry.consolidationPausedUntil && c.fsrs.consolidationPausedUntil !== entry.consolidationPausedUntil) ||
        (c.fsrs.lastReview && Date.parse(c.fsrs.lastReview) > appliedAt)) {
      skippedReviewedCount += 1;
      return c;
    }
    restoredCount += 1;
    const fsrs = { ...c.fsrs, due: entry.previousDue };
    if (entry.consolidationPausedUntil) delete fsrs.consolidationPausedUntil;
    return { ...c, fsrs };
  });

  const { lastPostponeSnapshot: _removed, ...restDb } = db;
  return {
    db: {
      ...restDb,
      cards: nextCards,
    },
    restoredCount,
    skippedReviewedCount,
  };
}
