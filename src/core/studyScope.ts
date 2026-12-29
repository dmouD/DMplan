import type { Deck, ReviewLogEntry, StudyCard } from '../types/models';
import { buildDeckTree, DeckNode, getDescendantDeckIds } from './analytics';
import { getNextStudyDayStart, isIntradayLearningStep, normalizeRolloverHour } from './fsrs';
import { getTodayReviewProgress } from './sspMmc';

export type DeckSelectionState = 'checked' | 'unchecked' | 'indeterminate';

export interface DeckSubtreeSelectionInfo {
  state: DeckSelectionState;
  /** Number of selected descendant/leaf items in this subtree. */
  selectedLeafCount: number;
  /** Total selectable leaf items in this subtree. */
  totalLeafCount: number;
  /** Number of selected direct child subtrees (for parent deck badges). */
  selectedDirectChildren: number;
  /** Number of direct children on this node. */
  totalDirectChildren: number;
  /** True if this node or any descendant is currently included in study. */
  hasSelectedNode: boolean;
}

export interface StudyScopeSummary {
  totalDecks: number;
  includedDecks: number;
  excludedDecks: number;
  totalRoots: number;
  activeRoots: number;
  excludedRoots: number;
  partialRoots: number;
  allIncluded: boolean;
  noneIncluded: boolean;
}

export function isDeckIncludedInStudy(deck: Pick<Deck, 'studyExcluded'>): boolean {
  return !deck.studyExcluded;
}

export function getIncludedDeckIds(decks: readonly Deck[]): Set<string> {
  const included = new Set<string>();
  for (const d of decks) {
    if (!d.studyExcluded) included.add(d.id);
  }
  return included;
}

/** Keep the SSP preview and saved interval on the same daily workload. */
export function getStudyBalanceCards(decks: readonly Deck[], cards: StudyCard[]): StudyCard[] {
  const includedIds = getIncludedDeckIds(decks);
  return includedIds.size === decks.length ? cards : cards.filter((card) => includedIds.has(card.deckId));
}

export function getExcludedDeckIds(decks: readonly Deck[]): Set<string> {
  const excluded = new Set<string>();
  for (const d of decks) {
    if (d.studyExcluded) excluded.add(d.id);
  }
  return excluded;
}

export function countDirectCardsByDeck(cards: readonly StudyCard[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of cards) {
    counts.set(c.deckId, (counts.get(c.deckId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Compute tri-state selection info for every node in a deck tree.
 * - Leaf nodes reflect `!node.studyExcluded`.
 * - Parent nodes with 0 direct cards derive their visual state from their children.
 * - Parent nodes with direct cards combine their own status with all children.
 */
export function computeDeckSelectionMap(
  deckTree: readonly DeckNode[],
  directCardCountByDeckId?: ReadonlyMap<string, number>
): Map<string, DeckSubtreeSelectionInfo> {
  const result = new Map<string, DeckSubtreeSelectionInfo>();

  const visit = (node: DeckNode): DeckSubtreeSelectionInfo => {
    const selfIncluded = !node.studyExcluded;
    if (node.children.length === 0) {
      const info: DeckSubtreeSelectionInfo = {
        state: selfIncluded ? 'checked' : 'unchecked',
        selectedLeafCount: selfIncluded ? 1 : 0,
        totalLeafCount: 1,
        selectedDirectChildren: 0,
        totalDirectChildren: 0,
        hasSelectedNode: selfIncluded,
      };
      result.set(node.id, info);
      return info;
    }

    let selectedLeafCount = 0;
    let totalLeafCount = 0;
    let selectedDirectChildren = 0;
    let allChildrenChecked = true;
    let allChildrenUnchecked = true;
    let hasSelectedChild = false;

    for (const child of node.children) {
      const childInfo = visit(child);
      selectedLeafCount += childInfo.selectedLeafCount;
      totalLeafCount += childInfo.totalLeafCount;
      if (childInfo.hasSelectedNode) {
        hasSelectedChild = true;
        selectedDirectChildren += 1;
      }
      if (childInfo.state !== 'checked') allChildrenChecked = false;
      if (childInfo.state !== 'unchecked') allChildrenUnchecked = false;
    }

    const hasDirectCards = (directCardCountByDeckId?.get(node.id) ?? 0) > 0;
    let state: DeckSelectionState;
    if (hasDirectCards) {
      if (selfIncluded && allChildrenChecked) {
        state = 'checked';
      } else if (!selfIncluded && allChildrenUnchecked) {
        state = 'unchecked';
      } else {
        state = 'indeterminate';
      }
    } else {
      if (allChildrenChecked) {
        state = 'checked';
      } else if (allChildrenUnchecked) {
        state = 'unchecked';
      } else {
        state = 'indeterminate';
      }
    }

    const hasSelectedNode = hasDirectCards
      ? selfIncluded || hasSelectedChild
      : hasSelectedChild;

    const info: DeckSubtreeSelectionInfo = {
      state,
      selectedLeafCount,
      totalLeafCount,
      selectedDirectChildren,
      totalDirectChildren: node.children.length,
      hasSelectedNode,
    };
    result.set(node.id, info);
    return info;
  };

  for (const root of deckTree) {
    visit(root);
  }
  return result;
}

/**
 * Sync container-only ancestors (0 direct cards) after any descendant's exclusion flag changes,
 * so a pure folder deck never stays marked `studyExcluded: true` when children are re-enabled
 * or `studyExcluded: false` when every child is unchecked.
 */
function syncEmptyContainerAncestors(
  decks: Deck[],
  directCardCountByDeckId: ReadonlyMap<string, number>,
  nowIso: string
): Deck[] {
  const tree = buildDeckTree(decks);
  const patchById = new Map<string, boolean>();

  const walk = (node: DeckNode): { allExcluded: boolean; allIncluded: boolean } => {
    if (node.children.length === 0) {
      const excluded = Boolean(node.studyExcluded);
      return { allExcluded: excluded, allIncluded: !excluded };
    }
    let allExcluded = true;
    let allIncluded = true;
    for (const child of node.children) {
      const sub = walk(child);
      if (!sub.allExcluded) allExcluded = false;
      if (!sub.allIncluded) allIncluded = false;
    }
    const hasDirectCards = (directCardCountByDeckId.get(node.id) ?? 0) > 0;
    if (!hasDirectCards) {
      const desiredExcluded = allExcluded;
      if (Boolean(node.studyExcluded) !== desiredExcluded) {
        patchById.set(node.id, desiredExcluded);
      }
      return { allExcluded, allIncluded };
    }
    const selfExcluded = Boolean(node.studyExcluded);
    return {
      allExcluded: selfExcluded && allExcluded,
      allIncluded: !selfExcluded && allIncluded,
    };
  };

  for (const root of tree) {
    walk(root);
  }

  if (patchById.size === 0) return decks;
  return decks.map((d) => {
    const nextExcluded = patchById.get(d.id);
    if (nextExcluded === undefined) return d;
    return {
      ...d,
      studyExcluded: nextExcluded || undefined,
      updatedAt: nowIso,
    };
  });
}

/**
 * Set `studyExcluded` on `targetDeckId` and all of its descendant decks,
 * and synchronize empty container ancestors.
 */
export function setDeckSubtreeStudyExcluded(
  decks: readonly Deck[],
  targetDeckId: string,
  excluded: boolean,
  directCardCountByDeckId?: ReadonlyMap<string, number>,
  nowIso: string = new Date().toISOString()
): Deck[] {
  const affected = getDescendantDeckIds([...decks], targetDeckId);
  if (affected.size === 0) return [...decks];

  const updated = decks.map((d) => {
    if (!affected.has(d.id)) return d;
    if (Boolean(d.studyExcluded) === excluded) return d;
    return {
      ...d,
      studyExcluded: excluded || undefined,
      updatedAt: nowIso,
    };
  });

  return syncEmptyContainerAncestors(
    updated,
    directCardCountByDeckId ?? new Map<string, number>(),
    nowIso
  );
}

/**
 * Standard tri-state toggle:
 * - `'checked'` -> uncheck entire subtree (`excluded = true`)
 * - `'unchecked'` or `'indeterminate'` -> check entire subtree (`excluded = false`)
 */
export function toggleDeckSubtreeStudyIncluded(
  decks: readonly Deck[],
  targetDeckId: string,
  directCardCountByDeckId?: ReadonlyMap<string, number>,
  nowIso: string = new Date().toISOString()
): { decks: Deck[]; nextIncluded: boolean } {
  const tree = buildDeckTree([...decks]);
  const selectionMap = computeDeckSelectionMap(tree, directCardCountByDeckId);
  const current = selectionMap.get(targetDeckId);
  const nextIncluded = current ? current.state !== 'checked' : true;
  return {
    decks: setDeckSubtreeStudyExcluded(
      decks,
      targetDeckId,
      !nextIncluded,
      directCardCountByDeckId,
      nowIso
    ),
    nextIncluded,
  };
}

export function setAllDecksStudyExcluded(
  decks: readonly Deck[],
  excluded: boolean,
  nowIso: string = new Date().toISOString()
): Deck[] {
  return decks.map((d) =>
    Boolean(d.studyExcluded) === excluded
      ? d
      : {
          ...d,
          studyExcluded: excluded || undefined,
          updatedAt: nowIso,
        }
  );
}

/**
 * Select only decks that currently have at least one due review or pending same-day consolidation.
 * Empty container ancestors are synced automatically.
 */
export function selectOnlyDueDecks(
  decks: readonly Deck[],
  cards: readonly StudyCard[],
  reviewLogs: readonly ReviewLogEntry[],
  now: Date = new Date(),
  rolloverHour?: number
): Deck[] {
  const normalizedRollover = normalizeRolloverHour(rolloverHour);
  const nowMs = now.getTime();
  const nextDayMs = getNextStudyDayStart(now, 1, normalizedRollover).getTime();
  const progress = getTodayReviewProgress(reviewLogs, now, normalizedRollover, cards);
  const dueDeckIds = new Set<string>();

  for (const c of cards) {
    if (c.fsrs.suspended || c.fsrs.mastered) continue;
    const waiting =
      isIntradayLearningStep(c.fsrs) && Date.parse(c.fsrs.due) > nowMs;
    if (waiting) continue;
    if (progress.consolidationPositions.has(c.id)) {
      dueDeckIds.add(c.deckId);
      continue;
    }
    if (c.fsrs.state === 'new') continue;
    const dueMs = Date.parse(c.fsrs.due);
    if (!Number.isFinite(dueMs)) continue;
    const isDue = isIntradayLearningStep(c.fsrs)
      ? dueMs <= nowMs
      : dueMs < nextDayMs;
    if (isDue) {
      dueDeckIds.add(c.deckId);
    }
  }

  const nowIso = now.toISOString();
  const directCounts = countDirectCardsByDeck(cards);
  const updated = decks.map((d) => {
    const excluded = !dueDeckIds.has(d.id);
    if (Boolean(d.studyExcluded) === excluded) return d;
    return {
      ...d,
      studyExcluded: excluded || undefined,
      updatedAt: nowIso,
    };
  });

  return syncEmptyContainerAncestors(updated, directCounts, nowIso);
}

/**
 * Determine whether a newly created child deck under `parentId` should inherit `studyExcluded: true`.
 * Only returns `true` when the parent (and its entire existing subtree) is fully excluded.
 */
export function shouldNewChildInheritExcluded(
  decks: readonly Deck[],
  parentId: string | null | undefined,
  directCardCountByDeckId?: ReadonlyMap<string, number>
): boolean {
  if (!parentId) return false;
  const tree = buildDeckTree([...decks]);
  const selectionMap = computeDeckSelectionMap(tree, directCardCountByDeckId);
  const parentSel = selectionMap.get(parentId);
  if (!parentSel) return false;
  return parentSel.state === 'unchecked';
}

export function summarizeStudyScope(
  deckTree: readonly DeckNode[],
  selectionMap: ReadonlyMap<string, DeckSubtreeSelectionInfo>
): StudyScopeSummary {
  let totalDecks = 0;
  let includedDecks = 0;
  let excludedDecks = 0;

  const walk = (nodes: readonly DeckNode[]) => {
    for (const n of nodes) {
      totalDecks += 1;
      const sel = selectionMap.get(n.id);
      if (sel ? sel.hasSelectedNode : !n.studyExcluded) {
        includedDecks += 1;
      } else {
        excludedDecks += 1;
      }
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(deckTree);

  let activeRoots = 0;
  let excludedRoots = 0;
  let partialRoots = 0;
  let allIncluded = true;

  for (const root of deckTree) {
    const sel = selectionMap.get(root.id);
    const state = sel?.state ?? (root.studyExcluded ? 'unchecked' : 'checked');
    if (state === 'unchecked') {
      excludedRoots += 1;
      allIncluded = false;
    } else if (state === 'indeterminate') {
      activeRoots += 1;
      partialRoots += 1;
      allIncluded = false;
    } else {
      activeRoots += 1;
    }
  }

  return {
    totalDecks,
    includedDecks,
    excludedDecks,
    totalRoots: deckTree.length,
    activeRoots,
    excludedRoots,
    partialRoots,
    allIncluded,
    noneIncluded: deckTree.length > 0 && activeRoots === 0,
  };
}
