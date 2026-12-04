import {
  Deck,
  DMplanDatabase,
  FocusSession,
  ReviewLogEntry,
  StudyCard,
  StudySessionMode,
} from '../types/models';
import { computeRetrievability, isCardDue, toLocalDateKey } from './fsrs';

export interface DeckNode extends Deck {
  children: DeckNode[];
  depth: number;
}

export interface DeckDailyStats {
  deckId: string;
  totalCards: number;
  dueCount: number;
  newAvailableCount: number;
  learningCount: number;
  masteredCount: number;
  passageCount: number;
  studiedTodayNew: number;
  studiedTodayReview: number;
  averageRetention: number; // 0..100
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
  if (!rootDeckId) {
    return new Set(decks.map((d) => d.id));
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

export function computeDeckStats(
  db: DMplanDatabase,
  deckId: string | null,
  now: Date = new Date()
): DeckDailyStats {
  const scopeIds = getDescendantDeckIds(db.decks, deckId);
  const todayKey = toLocalDateKey(now);

  const cards = db.cards.filter((c) => scopeIds.has(c.deckId) && !c.fsrs.suspended);
  const todayLogs = db.reviewLogs.filter(
    (l) => l.dateKey === todayKey && scopeIds.has(l.deckId)
  );

  const newCardsSeenToday = new Set(
    todayLogs.filter((l) => l.stateBefore === 'new').map((l) => l.cardId)
  ).size;
  const reviewsToday = todayLogs.filter((l) => l.stateBefore !== 'new').length;

  // Aggregate daily limits across leaf/target decks
  const rootDeck = deckId ? db.decks.find((d) => d.id === deckId) : null;
  const topDecks = db.decks.filter((d) => !d.parentId);
  const dailyNewLimit = rootDeck
    ? rootDeck.dailyNewLimit
    : topDecks.length > 0
    ? topDecks.reduce((acc, d) => acc + d.dailyNewLimit, 0)
    : 30;
  const dailyReviewLimit = rootDeck
    ? rootDeck.dailyReviewLimit
    : topDecks.length > 0
    ? topDecks.reduce((acc, d) => acc + d.dailyReviewLimit, 0)
    : 200;

  const unseenCards = cards.filter((c) => c.fsrs.state === 'new' && !c.fsrs.mastered);
  const dueCards = cards.filter((c) => isCardDue(c.fsrs, now));
  const learningCount = cards.filter(
    (c) =>
      !c.fsrs.mastered &&
      (c.fsrs.state === 'learning' || c.fsrs.state === 'relearning')
  ).length;
  const masteredCount = cards.filter(
    (c) => Boolean(c.fsrs.mastered) || c.fsrs.stability >= 21
  ).length;
  const passageCount = cards.filter((c) => c.cardType === 'passage').length;

  const remainingNewQuota = Math.max(0, dailyNewLimit - newCardsSeenToday);
  const remainingReviewQuota = Math.max(0, dailyReviewLimit - reviewsToday);

  // Average predicted retrievability across active learned cards
  const activeLearned = cards.filter(
    (c) => c.fsrs.state !== 'new' && c.fsrs.stability > 0
  );
  let avgRetention = 100;
  if (activeLearned.length > 0) {
    const sum = activeLearned.reduce((acc, c) => {
      const elapsed = c.fsrs.lastReview
        ? Math.max(0, (now.getTime() - new Date(c.fsrs.lastReview).getTime()) / 86_400_000)
        : 0;
      return acc + computeRetrievability(elapsed, c.fsrs.stability);
    }, 0);
    avgRetention = Math.round((sum / activeLearned.length) * 100);
  }

  return {
    deckId: deckId || 'all',
    totalCards: cards.length,
    dueCount: Math.min(dueCards.length, remainingReviewQuota),
    newAvailableCount: Math.min(unseenCards.length, remainingNewQuota),
    learningCount,
    masteredCount,
    passageCount,
    studiedTodayNew: newCardsSeenToday,
    studiedTodayReview: reviewsToday,
    averageRetention: avgRetention,
  };
}

/**
 * Build an ordered study session queue:
 * 1. Urgent learning / relearning cards due now
 * 2. Interleaved due review cards + new cards (within daily quota)
 */
export function buildStudyQueue(
  db: DMplanDatabase,
  deckId: string | null,
  mode: StudySessionMode,
  now: Date = new Date()
): StudyCard[] {
  const scopeIds = getDescendantDeckIds(db.decks, deckId);
  const eligible = db.cards.filter(
    (c) => scopeIds.has(c.deckId) && !c.fsrs.suspended && !c.fsrs.mastered
  );

  if (mode === 'passage') {
    const passages = eligible.filter((c) => c.cardType === 'passage');
    return passages.sort(
      (a, b) => new Date(a.fsrs.due).getTime() - new Date(b.fsrs.due).getTime()
    );
  }

  if (mode === 'cram') {
    // Prioritize starred, relearning, high difficulty, then due order
    return [...eligible].sort((a, b) => {
      if (Boolean(b.starred) !== Boolean(a.starred)) return b.starred ? 1 : -1;
      if (b.fsrs.lapses !== a.fsrs.lapses) return b.fsrs.lapses - a.fsrs.lapses;
      return (b.fsrs.difficulty || 5) - (a.fsrs.difficulty || 5);
    });
  }

  const stats = computeDeckStats(db, deckId, now);
  const dueCards = eligible
    .filter((c) => isCardDue(c.fsrs, now))
    .sort((a, b) => {
      const aUrgent = a.fsrs.state === 'relearning' || a.fsrs.state === 'learning' ? 0 : 1;
      const bUrgent = b.fsrs.state === 'relearning' || b.fsrs.state === 'learning' ? 0 : 1;
      if (aUrgent !== bUrgent) return aUrgent - bUrgent;
      return new Date(a.fsrs.due).getTime() - new Date(b.fsrs.due).getTime();
    })
    .slice(0, stats.dueCount);

  const newCards = eligible
    .filter((c) => c.fsrs.state === 'new')
    .slice(0, stats.newAvailableCount);

  if (mode === 'review-only') return dueCards;
  if (mode === 'new-only') return newCards;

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
  return interleaved;
}

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  totalActiveDays: number;
  todayCards: number;
  todayMinutes: number;
}

export function computeStreakSummary(
  reviewLogs: ReviewLogEntry[],
  focusSessions: FocusSession[],
  now: Date = new Date()
): StreakSummary {
  const activeDates = new Set<string>();
  for (const log of reviewLogs) activeDates.add(log.dateKey);
  for (const fs of focusSessions) activeDates.add(fs.dateKey);

  const todayKey = toLocalDateKey(now);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const yesterdayKey = toLocalDateKey(yesterday);

  let currentStreak = 0;
  if (activeDates.has(todayKey) || activeDates.has(yesterdayKey)) {
    const cursor = activeDates.has(todayKey) ? new Date(now) : yesterday;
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

  const todayLogs = reviewLogs.filter((l) => l.dateKey === todayKey);
  const reviewMinutes = todayLogs.reduce((acc, l) => acc + l.durationMs, 0) / 60_000;
  const focusMinutes = focusSessions
    .filter((f) => f.dateKey === todayKey)
    .reduce((acc, f) => acc + f.minutes, 0);

  return {
    currentStreak,
    longestStreak: Math.max(longestStreak, currentStreak),
    totalActiveDays: activeDates.size,
    todayCards: todayLogs.length,
    todayMinutes: Math.max(
      todayLogs.length > 0 ? 1 : 0,
      Math.round(reviewMinutes + focusMinutes)
    ),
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
  now: Date = new Date()
): HeatmapCell[] {
  const countByDate = new Map<string, number>();
  const msByDate = new Map<string, number>();

  for (const l of reviewLogs) {
    countByDate.set(l.dateKey, (countByDate.get(l.dateKey) || 0) + 1);
    msByDate.set(l.dateKey, (msByDate.get(l.dateKey) || 0) + l.durationMs);
  }
  for (const f of focusSessions) {
    countByDate.set(f.dateKey, (countByDate.get(f.dateKey) || 0) + Math.ceil(f.minutes / 3));
    msByDate.set(f.dateKey, (msByDate.get(f.dateKey) || 0) + f.minutes * 60_000);
  }

  const cells: HeatmapCell[] = [];
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const dt = new Date(now.getTime() - offset * 86_400_000);
    const dk = toLocalDateKey(dt);
    const count = countByDate.get(dk) || 0;
    const minutes = Math.round((msByDate.get(dk) || 0) / 60_000);
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (count >= 45) level = 4;
    else if (count >= 25) level = 3;
    else if (count >= 10) level = 2;
    else if (count >= 1) level = 1;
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
  now: Date = new Date()
): ForecastBar[] {
  const active = cards.filter(
    (c) => !c.fsrs.suspended && !c.fsrs.mastered && c.fsrs.state !== 'new'
  );
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const buckets = new Array<number>(days).fill(0);
  for (const c of active) {
    const dueTime = new Date(c.fsrs.due).getTime();
    const diffDays = Math.floor((dueTime - todayStart) / 86_400_000);
    if (diffDays <= 0) {
      buckets[0] += 1;
    } else if (diffDays < days) {
      buckets[diffDays] += 1;
    }
  }

  return buckets.map((cnt, i) => {
    const dt = new Date(todayStart + i * 86_400_000);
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
