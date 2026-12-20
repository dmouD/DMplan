import type { ReviewLogEntry, StudyCard } from '../types/models';
import type { DeckNode } from './analytics';

export interface ReviewCounts {
  total: number;
  reviewed: number;
}

export interface DeckReviewProgressOptions {
  /** Decks excluded from the active study scope are omitted from `all` and `byDeckId`, while preserved in `rawAll` and `rawByDeckId`. */
  excludedDeckIds?: ReadonlySet<string>;
}

/** Lifetime coverage uses each card's current deck, including suspended cards. */
export function computeDeckReviewProgress(
  cards: readonly StudyCard[],
  reviewLogs: readonly ReviewLogEntry[],
  deckTree: readonly DeckNode[],
  options?: DeckReviewProgressOptions
): {
  all: ReviewCounts;
  byDeckId: Map<string, ReviewCounts>;
  rawAll: ReviewCounts;
  rawByDeckId: Map<string, ReviewCounts>;
} {
  const excludedDeckIds = options?.excludedDeckIds;
  const hasExcluded = Boolean(excludedDeckIds && excludedDeckIds.size > 0);

  const all: ReviewCounts = { total: 0, reviewed: 0 };
  const rawAll: ReviewCounts = { total: cards.length, reviewed: 0 };
  const byDeckId = new Map<string, ReviewCounts>();
  const rawByDeckId = new Map<string, ReviewCounts>();
  const nodes = [...deckTree];
  for (const node of nodes) {
    byDeckId.set(node.id, { total: 0, reviewed: 0 });
    rawByDeckId.set(node.id, { total: 0, reviewed: 0 });
    for (const child of node.children) nodes.push(child);
  }

  // Index the smaller side. A new collection may have very few logs, while a
  // long history can contain years of repeats or cards that no longer exist.
  const history = reviewLogs.length < cards.length ? new Set<string>() : null;
  const unresolved = new Map<string, StudyCard>();
  if (history) {
    for (const log of reviewLogs) history.add(log.cardId);
  }
  for (const card of cards) {
    const { id, deckId, fsrs } = card;
    const isExcluded = hasExcluded && excludedDeckIds!.has(deckId);
    const rawCounts = rawByDeckId.get(deckId);
    if (rawCounts) rawCounts.total++;
    const scopedCounts = !isExcluded ? byDeckId.get(deckId) : undefined;
    if (!isExcluded) {
      all.total++;
      if (scopedCounts) scopedCounts.total++;
    }

    if (fsrs.mastered || fsrs.reps > 0 || fsrs.lastReview || history?.has(id)) {
      rawAll.reviewed++;
      if (rawCounts) rawCounts.reviewed++;
      if (!isExcluded) {
        all.reviewed++;
        if (scopedCounts) scopedCounts.reviewed++;
      }
    } else if (!history) {
      unresolved.set(id, card);
    }
  }
  if (unresolved.size) {
    for (const { cardId } of reviewLogs) {
      const card = unresolved.get(cardId);
      if (!card) continue;
      unresolved.delete(cardId);
      const isExcluded = hasExcluded && excludedDeckIds!.has(card.deckId);
      rawAll.reviewed++;
      const rawCounts = rawByDeckId.get(card.deckId);
      if (rawCounts) rawCounts.reviewed++;
      if (!isExcluded) {
        all.reviewed++;
        const scopedCounts = byDeckId.get(card.deckId);
        if (scopedCounts) scopedCounts.reviewed++;
      }
      if (!unresolved.size) break;
    }
  }

  // Parents precede children in nodes. Merge in reverse so every child already
  // includes all its descendants, even when the source decks were unordered.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    const parent = byDeckId.get(node.id)!;
    const rawParent = rawByDeckId.get(node.id)!;
    for (const child of node.children) {
      const counts = byDeckId.get(child.id)!;
      parent.total += counts.total;
      parent.reviewed += counts.reviewed;
      const rawCounts = rawByDeckId.get(child.id)!;
      rawParent.total += rawCounts.total;
      rawParent.reviewed += rawCounts.reviewed;
    }
  }
  return { all, byDeckId, rawAll, rawByDeckId };
}
