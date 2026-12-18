import type { ReviewLogEntry, StudyCard } from '../types/models';
import type { DeckNode } from './analytics';

export interface ReviewCounts {
  total: number;
  reviewed: number;
}

/** Lifetime coverage uses each card's current deck, including suspended cards. */
export function computeDeckReviewProgress(
  cards: readonly StudyCard[],
  reviewLogs: readonly ReviewLogEntry[],
  deckTree: readonly DeckNode[]
): { all: ReviewCounts; byDeckId: Map<string, ReviewCounts> } {
  const all = { total: cards.length, reviewed: 0 };
  const byDeckId = new Map<string, ReviewCounts>();
  const nodes = [...deckTree];
  for (const node of nodes) {
    byDeckId.set(node.id, { total: 0, reviewed: 0 });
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
    const counts = byDeckId.get(deckId);
    if (counts) counts.total++;
    if (fsrs.mastered || fsrs.reps > 0 || fsrs.lastReview || history?.has(id)) {
      all.reviewed++;
      if (counts) counts.reviewed++;
    } else if (!history) {
      unresolved.set(id, card);
    }
  }
  if (unresolved.size) {
    for (const { cardId } of reviewLogs) {
      const card = unresolved.get(cardId);
      if (!card) continue;
      unresolved.delete(cardId);
      all.reviewed++;
      const counts = byDeckId.get(card.deckId);
      if (counts) counts.reviewed++;
      if (!unresolved.size) break;
    }
  }

  // Parents precede children in nodes. Merge in reverse so every child already
  // includes all its descendants, even when the source decks were unordered.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    const parent = byDeckId.get(node.id)!;
    for (const child of node.children) {
      const counts = byDeckId.get(child.id)!;
      parent.total += counts.total;
      parent.reviewed += counts.reviewed;
    }
  }
  return { all, byDeckId };
}
