import {
  Deck,
  DMplanDatabase,
  FocusSession,
  ReviewLogEntry,
  StudyCard,
  StudySessionMode,
} from '../types/models';
import {
  computeRetrievability,
  getNextStudyDayStart,
  getStudyDayStart,
  isIntradayLearningStep,
  normalizeRolloverHour,
  toLocalDateKey,
} from './fsrs';
import { getTodayReviewProgress } from './sspMmc';

export interface DeckNode extends Deck {
  children: DeckNode[];
  depth: number;
}

export interface DeckDailyStats {
  deckId: string;
  totalCards: number;
  dueCount: number;
  consolidationCount: number; // Included in dueCount, exempt from the daily limit
  newAvailableCount: number;
  learningCount: number;
  masteredCount: number;
  passageCount: number;
  studiedTodayNew: number;
  studiedTodayReview: number;
  averageRetention: number; // 0..100
}

export interface AllDeckStatsSnapshot {
  deckTree: DeckNode[];
  globalStats: DeckDailyStats;
  tomorrowPlan: { dateKey: string; reviewCount: number; newCount: number };
  readyConsolidationIds: Set<string>;
  statsByDeckId: Map<string, DeckDailyStats>;
  activeTotalByDeckId: Map<string, number>;
  directTotalByDeckId: Map<string, number>;
}

export function buildDeckTree(decks: Deck[]): DeckNode[] {
  const map = new Map<string, DeckNode>();
  for (const d of decks) {
    map.set(d.id, { ...d, children: [], depth: 0 });
  }
  const attachedParent = new Map<string, string>();
  const createsCycle = (childId: string, parentId: string): boolean => {
    if (childId === parentId) return true;
    const visited = new Set<string>([childId]);
    let curr: string | undefined = parentId;
    while (curr !== undefined) {
      if (visited.has(curr)) return true;
      visited.add(curr);
      curr = attachedParent.get(curr);
    }
    return false;
  };
  const roots: DeckNode[] = [];
  for (const node of map.values()) {
    if (
      node.parentId &&
      map.has(node.parentId) &&
      !createsCycle(node.id, node.parentId)
    ) {
      const parent = map.get(node.parentId)!;
      attachedParent.set(node.id, node.parentId);
      node.depth = parent.depth + 1;
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const visited = new Set<string>();
  const fixDepth = (nodes: DeckNode[], depth: number) => {
    for (const n of nodes) {
      if (visited.has(n.id)) continue;
      visited.add(n.id);
      n.depth = depth;
      fixDepth(n.children, depth + 1);
    }
  };
  fixDepth(roots, 0);
  return roots;
}

export function getDescendantDeckIds(decks: Deck[], rootDeckId: string | null): Set<string> {
  if (rootDeckId === null) {
    return new Set(decks.map((d) => d.id));
  }
  if (!rootDeckId.trim() || !decks.some((d) => d.id === rootDeckId)) {
    return new Set<string>();
  }
  const result = new Set<string>([rootDeckId]);
  let added = true;
  while (added) {
    added = false;
    for (const d of decks) {
      if (d.parentId && result.has(d.parentId) && !result.has(d.id)) {
        result.add(d.id);
        added = true;
      }
    }
  }
  return result;
}

export function canReparentDeck(
  decks: Deck[],
  deckId: string,
  nextParentId: string | null
): boolean {
  const deck = decks.find((d) => d.id === deckId);
  if (!deck) return false;
  const curParent = deck.parentId ?? null;
  const targetParent = nextParentId ?? null;
  if (curParent === targetParent) return false;
  if (targetParent === null) return true;
  if (deckId === targetParent) return false;
  if (!decks.some((d) => d.id === targetParent)) return false;
  const descendants = getDescendantDeckIds(decks, deckId);
  return !descendants.has(targetParent);
}

export interface ComputeDeckStatsOptions {
  /** When true (default), decks marked `studyExcluded` are omitted from study/review quotas & forecasts. */
  respectStudyScope?: boolean;
}

export interface BuildStudySessionOptions {
  /** Allow explicit single-deck study when the targeted deck & subtree are fully excluded from daily study. */
  allowExcludedSingleDeck?: boolean;
}

export function computeDeckStats(
  db: Pick<DMplanDatabase, 'decks' | 'cards' | 'reviewLogs'> & {
    settings?: Partial<DMplanDatabase['settings']>;
  },
  deckId: string | null,
  now: Date = new Date(),
  options?: ComputeDeckStatsOptions
): DeckDailyStats {
  if (deckId === null) {
    return computeAllDeckStatsMap(db, now, undefined, options).globalStats;
  }
  const snap = computeAllDeckStatsMap(db, now, undefined, options);
  const exact = snap.statsByDeckId.get(deckId);
  if (exact) {
    return exact;
  }
  return {
    deckId: deckId || 'none',
    totalCards: 0,
    dueCount: 0,
    consolidationCount: 0,
    newAvailableCount: 0,
    learningCount: 0,
    masteredCount: 0,
    passageCount: 0,
    studiedTodayNew: 0,
    studiedTodayReview: 0,
    averageRetention: 100,
  };
}

interface RawDeckAcc {
  directAllCount: number;
  rawActiveTotal: number;
  activeTotal: number;
  unseenCount: number;
  dueRawCount: number;
  dueLaterTodayCount: number;
  dueTomorrowCount: number;
  consolidationCount: number;
  learningCount: number;
  masteredCount: number;
  passageCount: number;
  activeLearnedCount: number;
  retentionSum: number;
  seenNewCardIds: Set<string> | null;
  seenReviewCardIds: Set<string> | null;
}

function createRawDeckAcc(): RawDeckAcc {
  return {
    directAllCount: 0,
    rawActiveTotal: 0,
    activeTotal: 0,
    unseenCount: 0,
    dueRawCount: 0,
    dueLaterTodayCount: 0,
    dueTomorrowCount: 0,
    consolidationCount: 0,
    learningCount: 0,
    masteredCount: 0,
    passageCount: 0,
    activeLearnedCount: 0,
    retentionSum: 0,
    seenNewCardIds: null,
    seenReviewCardIds: null,
  };
}

function mergeRawDeckAcc(target: RawDeckAcc, child: RawDeckAcc): void {
  target.rawActiveTotal += child.rawActiveTotal;
  target.activeTotal += child.activeTotal;
  target.unseenCount += child.unseenCount;
  target.dueRawCount += child.dueRawCount;
  target.dueLaterTodayCount += child.dueLaterTodayCount;
  target.dueTomorrowCount += child.dueTomorrowCount;
  target.consolidationCount += child.consolidationCount;
  target.learningCount += child.learningCount;
  target.masteredCount += child.masteredCount;
  target.passageCount += child.passageCount;
  target.activeLearnedCount += child.activeLearnedCount;
  target.retentionSum += child.retentionSum;
  if (child.seenNewCardIds && child.seenNewCardIds.size > 0) {
    if (!target.seenNewCardIds) {
      target.seenNewCardIds = new Set(child.seenNewCardIds);
    } else {
      for (const id of child.seenNewCardIds) target.seenNewCardIds.add(id);
    }
  }
  if (child.seenReviewCardIds && child.seenReviewCardIds.size > 0) {
    if (!target.seenReviewCardIds) {
      target.seenReviewCardIds = new Set(child.seenReviewCardIds);
    } else {
      for (const id of child.seenReviewCardIds) target.seenReviewCardIds.add(id);
    }
  }
}

function countUniqueReviewsExcludingTodayNew(acc: RawDeckAcc): number {
  if (!acc.seenReviewCardIds || acc.seenReviewCardIds.size === 0) return 0;
  if (!acc.seenNewCardIds || acc.seenNewCardIds.size === 0) {
    return acc.seenReviewCardIds.size;
  }
  let count = 0;
  for (const id of acc.seenReviewCardIds) {
    if (!acc.seenNewCardIds.has(id)) count += 1;
  }
  return count;
}

function finalizeDeckStatsFromAcc(
  deckId: string,
  acc: RawDeckAcc,
  dailyNewLimit: number,
  dailyReviewLimit: number
): DeckDailyStats {
  const newCardsSeenToday = acc.seenNewCardIds ? acc.seenNewCardIds.size : 0;
  const reviewCardsSeenToday = countUniqueReviewsExcludingTodayNew(acc);
  const remainingNewQuota = Math.max(0, dailyNewLimit - newCardsSeenToday);
  const remainingReviewQuota = Math.max(0, dailyReviewLimit - reviewCardsSeenToday);
  const avgRetention =
    acc.activeLearnedCount > 0
      ? Math.round((acc.retentionSum / acc.activeLearnedCount) * 100)
      : 100;

  return {
    deckId,
    totalCards: acc.activeTotal,
    dueCount: Math.min(acc.dueRawCount, remainingReviewQuota) + acc.consolidationCount,
    consolidationCount: acc.consolidationCount,
    newAvailableCount: Math.min(acc.unseenCount, remainingNewQuota),
    learningCount: acc.learningCount,
    masteredCount: acc.masteredCount,
    passageCount: acc.passageCount,
    studiedTodayNew: newCardsSeenToday,
    studiedTodayReview: reviewCardsSeenToday,
    averageRetention: avgRetention,
  };
}

function isWaitingForLearningStep(card: StudyCard, now: Date, dueMs?: number): boolean {
  return isIntradayLearningStep(card.fsrs) && (dueMs ?? Date.parse(card.fsrs.due)) > now.getTime();
}

/** For active non-new cards, return the due timestamp only when the step is ready. */
function scheduledDueTime(card: StudyCard, nowMs: number, nextDayMs: number): number | null {
  const due = Date.parse(card.fsrs.due);
  const ready = isIntradayLearningStep(card.fsrs) ? due <= nowMs : due < nextDayMs;
  return ready ? due : null;
}

// A study queue can only take whole cards, including for imported fractional limits.
function wholeCardCount(value: number): number {
  return Math.max(0, Math.floor(value) || 0);
}

/**
 * Single-pass O(D + N + L) bottom-up aggregation for all decks and global summary.
 * Eliminates O(D^2 + D * N) redundant scans when thousands of cards and deep deck trees exist.
 */
export function computeAllDeckStatsMap(
  db: Pick<DMplanDatabase, 'decks' | 'cards' | 'reviewLogs'> & {
    settings?: Partial<DMplanDatabase['settings']>;
  },
  now: Date = new Date(),
  progress = getTodayReviewProgress(db.reviewLogs, now, db.settings?.dayRolloverHour, db.cards),
  options?: ComputeDeckStatsOptions
): AllDeckStatsSnapshot {
  const respectStudyScope = options?.respectStudyScope ?? true;
  const deckTree = buildDeckTree(db.decks);
  const rolloverHour = normalizeRolloverHour(db.settings?.dayRolloverHour);
  const nowMs = now.getTime();
  const tomorrowStart = getNextStudyDayStart(now, 1, rolloverHour);
  const nextStudyDayStartMs = tomorrowStart.getTime();
  const dayAfterStartMs = getNextStudyDayStart(now, 2, rolloverHour).getTime();
  const readyConsolidationIds = new Set<string>();
  const excludedDeckIds = new Set<string>();

  const directAccByDeck = new Map<string, RawDeckAcc>();
  for (const d of db.decks) {
    directAccByDeck.set(d.id, createRawDeckAcc());
    if (respectStudyScope && d.studyExcluded) {
      excludedDeckIds.add(d.id);
    }
  }

  for (const c of db.cards) {
    const acc = directAccByDeck.get(c.deckId);
    if (!acc) continue;
    acc.directAllCount += 1;
    if (c.fsrs.suspended) continue;

    acc.rawActiveTotal += 1;
    if (excludedDeckIds.has(c.deckId)) continue;

    acc.activeTotal += 1;
    const isMastered = Boolean(c.fsrs.mastered);
    if (!isMastered) {
      const pending = progress.consolidationPositions.has(c.id);
      const dueMs = c.fsrs.state === 'new' ? null : Date.parse(c.fsrs.due);
      const waiting = dueMs !== null && isWaitingForLearningStep(c, now, dueMs);
      // A repeat uses no quota today, but its scheduled review can still fall tomorrow.
      if (dueMs !== null && dueMs >= nextStudyDayStartMs && dueMs < dayAfterStartMs) {
        acc.dueTomorrowCount += 1;
      }
      if (pending) {
        if (!waiting) {
          readyConsolidationIds.add(c.id);
          acc.consolidationCount += 1;
        }
      } else if (dueMs === null) {
        acc.unseenCount += 1;
      } else if (dueMs < nextStudyDayStartMs) {
        if (waiting) acc.dueLaterTodayCount += 1;
        else acc.dueRawCount += 1;
      }
    }
    if (c.fsrs.state !== 'new') {
      if (
        !isMastered &&
        (c.fsrs.state === 'learning' || c.fsrs.state === 'relearning')
      ) {
        acc.learningCount += 1;
      }
      if (c.fsrs.stability > 0) {
        const elapsed = c.fsrs.lastReview
          ? Math.max(0, (nowMs - Date.parse(c.fsrs.lastReview)) / 86_400_000)
          : 0;
        acc.retentionSum += computeRetrievability(elapsed, c.fsrs.stability);
        acc.activeLearnedCount += 1;
      }
    }

    if (isMastered || c.fsrs.stability >= 21) {
      acc.masteredCount += 1;
    }
    if (c.cardType === 'passage') {
      acc.passageCount += 1;
    }
  }

  for (const l of progress.firstReviews) {
    if (excludedDeckIds.has(l.deckId)) continue;
    const acc = directAccByDeck.get(l.deckId);
    if (!acc) continue;
    if (l.stateBefore === 'new') {
      if (!acc.seenNewCardIds) acc.seenNewCardIds = new Set();
      acc.seenNewCardIds.add(l.cardId);
    } else {
      if (!acc.seenReviewCardIds) acc.seenReviewCardIds = new Set();
      acc.seenReviewCardIds.add(l.cardId);
    }
  }

  const statsByDeckId = new Map<string, DeckDailyStats>();
  const activeTotalByDeckId = new Map<string, number>();
  const directTotalByDeckId = new Map<string, number>();

  for (const [id, acc] of directAccByDeck) {
    directTotalByDeckId.set(id, acc.directAllCount);
  }

  const rollupNode = (node: DeckNode): RawDeckAcc => {
    const base = directAccByDeck.get(node.id) ?? createRawDeckAcc();
    const combined: RawDeckAcc = {
      ...base,
      seenNewCardIds: base.seenNewCardIds ? new Set(base.seenNewCardIds) : null,
      seenReviewCardIds: base.seenReviewCardIds
        ? new Set(base.seenReviewCardIds)
        : null,
    };
    for (const child of node.children) {
      const childAcc = rollupNode(child);
      mergeRawDeckAcc(combined, childAcc);
    }
    activeTotalByDeckId.set(node.id, combined.rawActiveTotal);
    statsByDeckId.set(
      node.id,
      finalizeDeckStatsFromAcc(
        node.id,
        combined,
        node.dailyNewLimit,
        node.dailyReviewLimit
      )
    );
    return combined;
  };

  const globalAcc = createRawDeckAcc();
  let globalDueCapped = 0;
  let globalNewCapped = 0;
  const tomorrowPlan = { dateKey: toLocalDateKey(tomorrowStart), reviewCount: 0, newCount: 0 };
  for (const root of deckTree) {
    const rootAcc = rollupNode(root);
    mergeRawDeckAcc(globalAcc, rootAcc);
    const rootSt = statsByDeckId.get(root.id);
    if (rootSt) {
      globalDueCapped += rootSt.dueCount;
      globalNewCapped += rootSt.newAvailableCount;

      // Assume today's remaining quota is used by day end, including steps that
      // unlock later. Leave future ratings unknown until they are recorded.
      const reviewLimit = wholeCardCount(root.dailyReviewLimit);
      const newLimit = wholeCardCount(root.dailyNewLimit);
      const todayQuota = Math.max(0, reviewLimit - rootSt.studiedTodayReview);
      const backlog = Math.max(0, rootAcc.dueRawCount + rootAcc.dueLaterTodayCount - todayQuota);
      const newRemaining = rootAcc.unseenCount - wholeCardCount(rootSt.newAvailableCount);
      tomorrowPlan.reviewCount += Math.min(reviewLimit, rootAcc.dueTomorrowCount + backlog);
      tomorrowPlan.newCount += Math.min(newLimit, newRemaining);
    }
  }

  const globalNewSeenToday = globalAcc.seenNewCardIds
    ? globalAcc.seenNewCardIds.size
    : 0;
  const globalReviewsToday = countUniqueReviewsExcludingTodayNew(globalAcc);
  const globalAvgRetention =
    globalAcc.activeLearnedCount > 0
      ? Math.round((globalAcc.retentionSum / globalAcc.activeLearnedCount) * 100)
      : 100;

  // Global dueCount & newAvailableCount strictly sum each root deck's own quota-capped actionable count
  // so 0-card or low-card decks can NEVER leak unused dailyNewLimit quota into other subjects!
  const globalStats: DeckDailyStats = {
    deckId: 'all',
    totalCards: globalAcc.activeTotal,
    dueCount: globalDueCapped,
    consolidationCount: globalAcc.consolidationCount,
    newAvailableCount: globalNewCapped,
    learningCount: globalAcc.learningCount,
    masteredCount: globalAcc.masteredCount,
    passageCount: globalAcc.passageCount,
    studiedTodayNew: globalNewSeenToday,
    studiedTodayReview: globalReviewsToday,
    averageRetention: globalAvgRetention,
  };

  return {
    deckTree,
    globalStats,
    tomorrowPlan,
    readyConsolidationIds,
    statsByDeckId,
    activeTotalByDeckId,
    directTotalByDeckId,
  };
}

function byPracticePriority(a: StudyCard, b: StudyCard): number {
  if (Boolean(b.starred) !== Boolean(a.starred)) return b.starred ? 1 : -1;
  if (b.fsrs.lapses !== a.fsrs.lapses) return b.fsrs.lapses - a.fsrs.lapses;
  return (b.fsrs.difficulty || 5) - (a.fsrs.difficulty || 5);
}

function trainingOrder(logs: ReviewLogEntry[]) {
  // Forgetting a new card does not necessarily increment its lapse counter.
  const forgotten = new Set<string>();
  for (const log of logs) {
    if (log.rating === 1) forgotten.add(log.cardId);
  }
  const priority = (card: StudyCard) => {
    if (card.starred) return 2;
    return card.fsrs.lapses > 0 || card.fsrs.difficulty >= 7 || forgotten.has(card.id) ? 1 : 0;
  };
  return (a: StudyCard, b: StudyCard) => priority(b) - priority(a) || byPracticePriority(a, b);
}

export function buildStudyQueue(
  db: DMplanDatabase,
  deckId: string | null,
  mode: StudySessionMode,
  now: Date = new Date(),
  options?: BuildStudySessionOptions
): StudyCard[] {
  return buildStudySession(db, deckId, mode, now, options).queue;
}

/**
 * Build an ordered study session queue:
 * 1. Urgent learning / relearning cards due now
 * 2. Interleaved due review cards + new cards (within daily quota)
 * 3. Restore unfinished repeats at the remaining spacing from today's ratings
 * 4. In mixed modes, identify additional cards that must not change the schedule
 */
export function buildStudySession(
  db: DMplanDatabase,
  deckId: string | null,
  mode: StudySessionMode,
  now: Date = new Date(),
  options?: BuildStudySessionOptions
): { queue: StudyCard[]; practiceIds: Set<string> } {
  const rolloverHour = normalizeRolloverHour(db.settings?.dayRolloverHour);
  const excludedDeckIds = new Set<string>();
  for (const d of db.decks) {
    if (d.studyExcluded) excludedDeckIds.add(d.id);
  }

  let scopeIds: Set<string>;
  let respectStudyScope = true;
  if (deckId === null) {
    scopeIds = new Set<string>();
    for (const d of db.decks) {
      if (!excludedDeckIds.has(d.id)) scopeIds.add(d.id);
    }
  } else {
    const rawScopeIds = getDescendantDeckIds(db.decks, deckId);
    const includedScopeIds = new Set<string>();
    for (const id of rawScopeIds) {
      if (!excludedDeckIds.has(id)) includedScopeIds.add(id);
    }
    if (includedScopeIds.size > 0) {
      scopeIds = includedScopeIds;
    } else if (options?.allowExcludedSingleDeck) {
      scopeIds = rawScopeIds;
      respectStudyScope = false;
    } else {
      return { queue: [], practiceIds: new Set<string>() };
    }
  }
  if (scopeIds.size === 0) {
    return { queue: [], practiceIds: new Set<string>() };
  }
  const progress = mode === 'cram' ? null : getTodayReviewProgress(db.reviewLogs, now, rolloverHour, db.cards);
  const pending = new Map<string, StudyCard>();
  const regular: StudyCard[] = [];
  const practiceIds = new Set<string>();

  // A minute-based learning step can cross rollover and outlive its rating log's study day.
  // Check the timestamp before any queue, including voluntary practice, can admit it.
  for (const c of db.cards) {
    if (!scopeIds.has(c.deckId) || c.fsrs.suspended || c.fsrs.mastered) continue;
    if (isWaitingForLearningStep(c, now)) continue;
    if (progress?.consolidationPositions.has(c.id)) {
      if (mode !== 'passage' || c.cardType === 'passage') pending.set(c.id, c);
    } else {
      regular.push(c);
    }
  }
  // Scheduled repeats are eligible for practice but keep their spacing only in scheduled sessions.
  if (!progress) {
    for (const card of regular) practiceIds.add(card.id);
    return { queue: regular.sort(trainingOrder(db.reviewLogs)), practiceIds };
  }

  const resumeConsolidations = (queue: StudyCard[]) => {
    // Several cards can exhaust their gap while studying a different deck. Repeated
    // splices at zero would reverse their order and shift the whole queue each time.
    const ready: StudyCard[] = [];
    for (const id of progress.overdue) {
      const card = pending.get(id);
      if (card) ready.push(card);
    }
    for (const [id, position] of progress.consolidationPositions) {
      const card = pending.get(id);
      if (card && !progress.overdue.has(id)) queue.splice(Math.max(0, position - ready.length), 0, card);
    }
    return ready.length ? ready.concat(queue) : queue;
  };

  const snap = computeAllDeckStatsMap(db, now, progress, { respectStudyScope });
  const nowMs = now.getTime();
  const nextDayMs = getNextStudyDayStart(now, 1, rolloverHour).getTime();
  type DueItem = { card: StudyCard; due: number; priority: number };
  type Bucket = { dueLimit: number; newLimit: number; due: DueItem[]; fresh: StudyCard[] };
  const buckets: Bucket[] = [];
  const bucketByDeck = new Map<string, Bucket>();
  const makeBucket = (stats: DeckDailyStats): Bucket => {
    const bucket: Bucket = {
      dueLimit: mode === 'new-only' ? 0 : stats.dueCount - stats.consolidationCount,
      newLimit: mode === 'review-only' ? 0 : stats.newAvailableCount,
      due: [],
      fresh: [],
    };
    buckets.push(bucket);
    return bucket;
  };

  // Register each descendant once, then distribute cards in database order.
  // Root order resolves ties and determines the round-robin order of new cards.
  if (deckId === null) {
    const register = (node: DeckNode, bucket: Bucket) => {
      bucketByDeck.set(node.id, bucket);
      for (const child of node.children) register(child, bucket);
    };
    for (const root of snap.deckTree) {
      const stats = snap.statsByDeckId.get(root.id);
      if (stats) register(root, makeBucket(stats));
    }
  } else {
    const stats = snap.statsByDeckId.get(deckId);
    if (!stats) return { queue: [], practiceIds };
    const bucket = makeBucket(stats);
    for (const id of scopeIds) bucketByDeck.set(id, bucket);
  }

  for (const card of regular) {
    const bucket = bucketByDeck.get(card.deckId);
    if (!bucket) continue;
    if (card.fsrs.state === 'new') {
      if (bucket.fresh.length + 1 <= bucket.newLimit) bucket.fresh.push(card);
    } else if (bucket.dueLimit > 0) {
      const due = scheduledDueTime(card, nowMs, nextDayMs);
      if (due === null) continue;
      const priority = card.fsrs.state === 'learning' || card.fsrs.state === 'relearning' ? 0 : 1;
      bucket.due.push({ card, due, priority });
    }
  }

  const byUrgency = (a: DueItem, b: DueItem) => a.priority - b.priority || a.due - b.due;
  const duePool = buckets.flatMap((bucket) => bucket.due.sort(byUrgency).slice(0, bucket.dueLimit));
  if (buckets.length > 1) duePool.sort(byUrgency);
  const dueCards = duePool.map((item) => item.card);
  if (mode === 'review-only') return { queue: resumeConsolidations(dueCards), practiceIds };

  const newCards: StudyCard[] = [];
  const active = buckets.filter((bucket) => bucket.fresh.length > 0);
  for (let cursor = 0; active.length; cursor++) {
    let remaining = 0;
    for (const bucket of active) {
      newCards.push(bucket.fresh[cursor]);
      if (cursor + 1 < bucket.fresh.length) active[remaining++] = bucket;
    }
    active.length = remaining;
  }
  if (mode === 'new-only') return { queue: newCards, practiceIds };

  if (mode === 'passage' || mode === 'starred') {
    // Fill the same quotas as smart study before filtering by card type. Keep
    // repeats in the scheduled group so practice never delays a required repeat.
    const planned = new Set(dueCards.concat(newCards));
    const scheduled: StudyCard[] = [];
    const reviewedToday: StudyCard[] = [];
    const other: StudyCard[] = [];
    for (const card of regular) {
      if (mode === 'passage' && card.cardType !== 'passage') continue;
      if (planned.has(card)) {
        scheduled.push(card);
      } else {
        practiceIds.add(card.id);
        if (progress.consolidationsLeft.has(card.id)) reviewedToday.push(card);
        else other.push(card);
      }
    }
    const compare = mode === 'starred'
      ? trainingOrder(db.reviewLogs)
      : (a: StudyCard, b: StudyCard) => Date.parse(a.fsrs.due) - Date.parse(b.fsrs.due);
    const queue = resumeConsolidations(scheduled.sort(compare))
      .concat(reviewedToday.sort(compare), other.sort(compare));
    return { queue, practiceIds };
  }

  // 'smart': Interleave 3 due reviews per 1 new card (balanced rhythm)
  const interleaved: StudyCard[] = [];
  let di = 0;
  let ni = 0;
  while (di < dueCards.length || ni < newCards.length) {
    for (let k = 0; k < 3 && di < dueCards.length; k++) {
      interleaved.push(dueCards[di++]);
    }
    if (ni < newCards.length) {
      interleaved.push(newCards[ni++]);
    }
  }
  return { queue: resumeConsolidations(interleaved), practiceIds };
}

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  totalActiveDays: number;
  todayCards: number;
  todayMinutes: number;
}

// Match the queue's current rollover even if an older setting produced dateKey.
// Consecutive records usually share a day, so reuse its exact local boundaries.
export function activityDayResolver(rolloverHour?: number) {
  let start = 0;
  let end = 0;
  let key = '';
  return (record: ReviewLogEntry | FocusSession) => {
    const time = Date.parse('reviewedAt' in record ? record.reviewedAt : record.startedAt);
    if (!Number.isFinite(time)) return record.dateKey;
    if (time < start || time >= end) {
      const day = getStudyDayStart(new Date(time), rolloverHour);
      start = day.getTime();
      end = getNextStudyDayStart(day, 1, rolloverHour).getTime();
      key = toLocalDateKey(day);
    }
    return key;
  };
}

export function computeStreakSummary(
  reviewLogs: ReviewLogEntry[],
  focusSessions: FocusSession[],
  now: Date = new Date(),
  rolloverHour?: number
): StreakSummary {
  const studyDayStart = getStudyDayStart(now, rolloverHour);
  const todayKey = toLocalDateKey(studyDayStart);
  const dayOf = activityDayResolver(rolloverHour);
  const activeDates = new Set<string>();
  let todayCards = 0;
  let studiedToday = false;
  let reviewMs = 0;
  let focusMinutes = 0;
  for (const log of reviewLogs) {
    const key = dayOf(log);
    activeDates.add(key);
    if (key === todayKey) {
      studiedToday = true;
      if (!log.isPractice) todayCards++;
      reviewMs += log.durationMs;
    }
  }
  for (const fs of focusSessions) {
    const key = dayOf(fs);
    activeDates.add(key);
    if (key === todayKey) focusMinutes += fs.minutes;
  }

  const yesterday = new Date(
    studyDayStart.getFullYear(),
    studyDayStart.getMonth(),
    studyDayStart.getDate() - 1,
    studyDayStart.getHours(),
    0,
    0,
    0
  );
  const yesterdayKey = toLocalDateKey(yesterday);

  let currentStreak = 0;
  if (activeDates.has(todayKey) || activeDates.has(yesterdayKey)) {
    const cursor = activeDates.has(todayKey) ? new Date(studyDayStart) : yesterday;
    while (activeDates.has(toLocalDateKey(cursor))) {
      currentStreak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
  }

  // Longest streak
  const sortedDates = Array.from(activeDates).sort();
  let longestStreak = 0;
  let run = 0;
  let prevMs: number | null = null;
  for (const dk of sortedDates) {
    const [y, m, d] = dk.split('-').map(Number);
    const ms = Date.UTC(y, m - 1, d);
    if (prevMs !== null && Math.round((ms - prevMs) / 86_400_000) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) longestStreak = run;
    prevMs = ms;
  }

  return {
    currentStreak,
    longestStreak: Math.max(longestStreak, currentStreak),
    totalActiveDays: activeDates.size,
    todayCards,
    todayMinutes: Math.max(studiedToday || focusMinutes > 0 ? 1 : 0, Math.round(reviewMs / 60_000 + focusMinutes)),
  };
}

export interface HeatmapCell {
  dateKey: string;
  count: number;
  minutes: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export function computeHeatmapGrid(
  reviewLogs: ReviewLogEntry[],
  focusSessions: FocusSession[],
  totalDays = 168, // 24 weeks = 168 days
  now: Date = new Date(),
  rolloverHour?: number
): HeatmapCell[] {
  const countByDate = new Map<string, number>();
  const msByDate = new Map<string, number>();
  const focusWeightByDate = new Map<string, number>();
  const dayOf = activityDayResolver(rolloverHour);

  for (const l of reviewLogs) {
    const key = dayOf(l);
    countByDate.set(key, (countByDate.get(key) || 0) + 1);
    msByDate.set(key, (msByDate.get(key) || 0) + l.durationMs);
  }
  for (const f of focusSessions) {
    const key = dayOf(f);
    // Focus contributes to the colour scale, never to the number of reviews.
    focusWeightByDate.set(key, (focusWeightByDate.get(key) || 0) + Math.ceil(f.minutes / 3));
    msByDate.set(key, (msByDate.get(key) || 0) + f.minutes * 60_000);
  }

  const todayStart = getStudyDayStart(now, rolloverHour);
  const cells: HeatmapCell[] = [];
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const dt = new Date(
      todayStart.getFullYear(),
      todayStart.getMonth(),
      todayStart.getDate() - offset,
      todayStart.getHours(),
      0,
      0,
      0
    );
    const dk = toLocalDateKey(dt);
    const count = countByDate.get(dk) || 0;
    const weight = count + (focusWeightByDate.get(dk) || 0);
    const minutes = Math.max(weight > 0 ? 1 : 0, Math.round((msByDate.get(dk) || 0) / 60_000));
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (weight >= 45) level = 4;
    else if (weight >= 25) level = 3;
    else if (weight >= 10) level = 2;
    else if (weight >= 1) level = 1;
    cells.push({ dateKey: dk, count, minutes, level });
  }
  return cells;
}

export interface ForecastBar {
  dateKey: string;
  shortLabel: string;
  dueCount: number;
}

export function computeReviewForecast(
  cards: StudyCard[],
  days = 14,
  now: Date = new Date(),
  rolloverHour?: number,
  reviewLogs: ReviewLogEntry[] = [],
  includedDeckIds?: ReadonlySet<string>
): ForecastBar[] {
  const { consolidationPositions } = getTodayReviewProgress(reviewLogs, now, rolloverHour, cards);
  const todayStartDate = getStudyDayStart(now, rolloverHour);
  const todayUtcDay = Date.UTC(
    todayStartDate.getFullYear(),
    todayStartDate.getMonth(),
    todayStartDate.getDate()
  );
  const nextStudyDayStart = getNextStudyDayStart(now, 1, rolloverHour).getTime();

  const buckets = new Array<number>(days).fill(0);
  for (const c of cards) {
    if (includedDeckIds && !includedDeckIds.has(c.deckId)) continue;
    if (c.fsrs.suspended || c.fsrs.mastered) continue;
    // A same-day repeat and a future scheduled review can both be outstanding.
    const pending = consolidationPositions.has(c.id);
    if (pending && !isWaitingForLearningStep(c, now)) buckets[0] += 1;
    if (c.fsrs.state === 'new') continue;
    const dueTime = Date.parse(c.fsrs.due);
    if (!Number.isFinite(dueTime)) continue;
    if (dueTime < nextStudyDayStart) {
      if (!pending && !isWaitingForLearningStep(c, now)) buckets[0] += 1;
    } else {
      const dueStudyStart = getStudyDayStart(new Date(dueTime), rolloverHour);
      const dueUtcDay = Date.UTC(
        dueStudyStart.getFullYear(),
        dueStudyStart.getMonth(),
        dueStudyStart.getDate()
      );
      const diffDays = Math.round((dueUtcDay - todayUtcDay) / 86_400_000);
      if (diffDays >= 1 && diffDays < days) {
        buckets[diffDays] += 1;
      }
    }
  }

  return buckets.map((cnt, i) => {
    const dt = new Date(
      todayStartDate.getFullYear(),
      todayStartDate.getMonth(),
      todayStartDate.getDate() + i,
      todayStartDate.getHours(),
      0,
      0,
      0
    );
    const dk = toLocalDateKey(dt);
    const shortLabel =
      i === 0 ? '今天' : i === 1 ? '明天' : `${dt.getMonth() + 1}/${dt.getDate()}`;
    return { dateKey: dk, shortLabel, dueCount: cnt };
  });
}

export interface MaturityBreakdown {
  unseen: number;
  learning: number;
  young: number;
  mature: number;
  mastered: number;
  total: number;
}

export function computeMaturityBreakdown(cards: StudyCard[]): MaturityBreakdown {
  let unseen = 0;
  let learning = 0;
  let young = 0;
  let mature = 0;
  let mastered = 0;

  for (const c of cards) {
    if (c.fsrs.mastered) {
      mastered += 1;
    } else if (c.fsrs.state === 'new') {
      unseen += 1;
    } else if (c.fsrs.state === 'learning' || c.fsrs.state === 'relearning') {
      learning += 1;
    } else if (c.fsrs.stability >= 21) {
      mature += 1;
    } else {
      young += 1;
    }
  }
  return {
    unseen,
    learning,
    young,
    mature,
    mastered,
    total: cards.length,
  };
}

export interface ForgettingCurveSeries {
  label: string;
  stability: number;
  color: string;
  points: { day: number; retention: number }[];
}

export function buildForgettingCurveSeries(maxDays = 30): ForgettingCurveSeries[] {
  const tiers = [
    { label: '初学记忆 (S = 1.5天)', stability: 1.5, color: '#F43F5E' },
    { label: '短期巩固 (S = 5天)', stability: 5, color: '#F59E0B' },
    { label: '中期强化 (S = 14天)', stability: 14, color: '#3B82F6' },
    { label: '长效抗遗忘 (S = 45天)', stability: 45, color: '#14B886' },
  ];

  return tiers.map((tier) => {
    const points: { day: number; retention: number }[] = [];
    for (let d = 0; d <= maxDays; d += 1) {
      points.push({
        day: d,
        retention: Number((computeRetrievability(d, tier.stability) * 100).toFixed(1)),
      });
    }
    return { ...tier, points };
  });
}
