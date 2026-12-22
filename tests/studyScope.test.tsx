// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  }
}
import { App } from '../src/App';
import {
  buildDeckTree,
  buildStudySession,
  computeAllDeckStatsMap,
  computeReviewForecast,
} from '../src/core/analytics';
import { computeDeckReviewProgress } from '../src/core/deckReviewProgress';
import { createInitialFSRSState, toStudyDateKey } from '../src/core/fsrs';
import { applyPostponePlan, planSmartPostpone } from '../src/core/postpone';
import { createEmptyDatabase } from '../src/core/seedData';
import { migrateDatabaseIfNeeded } from '../src/core/storage';
import {
  computeDeckSelectionMap,
  countDirectCardsByDeck,
  getExcludedDeckIds,
  getIncludedDeckIds,
  selectOnlyDueDecks,
  setAllDecksStudyExcluded,
  setDeckSubtreeStudyExcluded,
  shouldNewChildInheritExcluded,
  summarizeStudyScope,
  toggleDeckSubtreeStudyIncluded,
} from '../src/core/studyScope';
import type {
  Deck,
  DMplanDatabase,
  DMplanDesktopAPI,
  ReviewLogEntry,
  StudyCard,
} from '../src/types/models';

const NOW = new Date(2026, 11, 20, 10, 0, 0);
const YESTERDAY = new Date(2026, 11, 19, 10, 0, 0);
const TOMORROW = new Date(2026, 11, 21, 4, 0, 0);
const LATER = new Date(2026, 11, 25, 4, 0, 0);

function makeDeck(overrides: Partial<Deck> & { id: string; name: string }): Deck {
  const iso = NOW.toISOString();
  return {
    parentId: null,
    description: `${overrides.name} 简介`,
    icon: 'Layers',
    accentColor: '#14B886',
    dailyNewLimit: 20,
    dailyReviewLimit: 100,
    desiredRetention: 0.9,
    createdAt: iso,
    updatedAt: iso,
    ...overrides,
  };
}

function makeCard(
  id: string,
  deckId: string,
  overrides: Partial<StudyCard> = {},
  fsrsOverrides: Partial<StudyCard['fsrs']> = {}
): StudyCard {
  const iso = NOW.toISOString();
  return {
    id,
    deckId,
    cardType: 'basic',
    title: `标题-${id}`,
    front: `问题-${id}`,
    back: `答案-${id}`,
    tags: [],
    createdAt: iso,
    updatedAt: iso,
    ...overrides,
    fsrs: {
      ...createInitialFSRSState(NOW),
      ...fsrsOverrides,
    },
  };
}

function makeLog(
  id: string,
  card: StudyCard,
  overrides: Partial<ReviewLogEntry> = {}
): ReviewLogEntry {
  return {
    id,
    cardId: card.id,
    deckId: card.deckId,
    rating: 1,
    stateBefore: card.fsrs.state,
    stateAfter: 'relearning',
    stabilityBefore: card.fsrs.stability,
    stabilityAfter: 0.5,
    difficultyAfter: 6,
    scheduledDays: 1,
    durationMs: 4000,
    reviewedAt: NOW.toISOString(),
    dateKey: toStudyDateKey(NOW, 4),
    isSameDayConsolidation: false,
    ...overrides,
  };
}

function buildMultiSubjectDb(): {
  db: DMplanDatabase;
  osRoot: Deck;
  osCh1: Deck;
  osCh2: Deck;
  mathRoot: Deck;
} {
  const db = createEmptyDatabase();
  db.settings.autoCheckUpdates = false;
  db.settings.dayRolloverHour = 4;

  const osRoot = makeDeck({ id: 'deck_os', name: '操作系统', dailyNewLimit: 10, dailyReviewLimit: 50 });
  const osCh1 = makeDeck({ id: 'deck_os_ch1', name: '第1章 进程管理', parentId: 'deck_os' });
  const osCh2 = makeDeck({ id: 'deck_os_ch2', name: '第2章 内存管理', parentId: 'deck_os' });
  const mathRoot = makeDeck({
    id: 'deck_math',
    name: '离散数学',
    accentColor: '#3B82F6',
    dailyNewLimit: 10,
    dailyReviewLimit: 50,
  });

  db.decks = [osRoot, osCh1, osCh2, mathRoot];
  db.cards = [
    // OS Ch1: 1 due review + 1 new + 1 tomorrow review + 1 passage
    makeCard('os1_due', osCh1.id, { starred: true }, { state: 'review', reps: 2, stability: 4, due: YESTERDAY.toISOString(), lastReview: YESTERDAY.toISOString() }),
    makeCard('os1_new', osCh1.id, {}, { state: 'new' }),
    makeCard('os1_tmr', osCh1.id, {}, { state: 'review', reps: 3, stability: 5, due: TOMORROW.toISOString(), lastReview: YESTERDAY.toISOString() }),
    makeCard('os1_pass', osCh1.id, { cardType: 'passage' }, { state: 'review', reps: 1, stability: 3, due: LATER.toISOString(), lastReview: YESTERDAY.toISOString() }),
    // OS Ch2: 2 due reviews + 1 new
    makeCard('os2_due1', osCh2.id, {}, { state: 'review', reps: 2, stability: 4, due: YESTERDAY.toISOString(), lastReview: YESTERDAY.toISOString() }),
    makeCard('os2_due2', osCh2.id, { starred: true }, { state: 'review', reps: 2, stability: 4, due: YESTERDAY.toISOString(), lastReview: YESTERDAY.toISOString() }),
    makeCard('os2_new', osCh2.id, {}, { state: 'new' }),
    // Math: 2 due reviews + 2 new + 1 tomorrow review + 1 passage
    makeCard('math_due1', mathRoot.id, { starred: true }, { state: 'review', reps: 2, stability: 4, due: YESTERDAY.toISOString(), lastReview: YESTERDAY.toISOString() }),
    makeCard('math_due2', mathRoot.id, {}, { state: 'review', reps: 3, stability: 12, due: YESTERDAY.toISOString(), lastReview: YESTERDAY.toISOString() }),
    makeCard('math_new1', mathRoot.id, {}, { state: 'new' }),
    makeCard('math_new2', mathRoot.id, {}, { state: 'new' }),
    makeCard('math_tmr', mathRoot.id, {}, { state: 'review', reps: 2, stability: 6, due: TOMORROW.toISOString(), lastReview: YESTERDAY.toISOString() }),
    makeCard('math_pass', mathRoot.id, { cardType: 'passage' }, { state: 'review', reps: 1, stability: 3, due: LATER.toISOString(), lastReview: YESTERDAY.toISOString() }),
  ];

  return { db, osRoot, osCh1, osCh2, mathRoot };
}

describe('Study scope tree selection & core filtering', () => {
  it('supports tri-state cascading across multi-level hierarchies and syncs empty parent containers', () => {
    const { db, osRoot, osCh1, osCh2, mathRoot } = buildMultiSubjectDb();
    const directCounts = countDirectCardsByDeck(db.cards);

    // 1. Uncheck one child (osCh2) -> parent osRoot becomes indeterminate
    const decks1 = setDeckSubtreeStudyExcluded(db.decks, osCh2.id, true, directCounts);
    const sel1 = computeDeckSelectionMap(buildDeckTree(decks1), directCounts);
    expect(sel1.get(osCh1.id)?.state).toBe('checked');
    expect(sel1.get(osCh2.id)?.state).toBe('unchecked');
    expect(sel1.get(osRoot.id)?.state).toBe('indeterminate');
    expect(sel1.get(osRoot.id)?.selectedLeafCount).toBe(1);
    expect(sel1.get(osRoot.id)?.totalLeafCount).toBe(2);

    // 2. Uncheck remaining child (osCh1) -> empty parent osRoot automatically becomes unchecked
    const decks2 = setDeckSubtreeStudyExcluded(decks1, osCh1.id, true, directCounts);
    const sel2 = computeDeckSelectionMap(buildDeckTree(decks2), directCounts);
    expect(sel2.get(osRoot.id)?.state).toBe('unchecked');
    expect(decks2.find((d) => d.id === osRoot.id)?.studyExcluded).toBe(true);
    expect(shouldNewChildInheritExcluded(decks2, osRoot.id, directCounts)).toBe(true);
    expect(shouldNewChildInheritExcluded(decks2, mathRoot.id, directCounts)).toBe(false);

    // 3. Re-enable only osCh1 -> osRoot becomes indeterminate again (and studyExcluded cleared)
    const decks3 = setDeckSubtreeStudyExcluded(decks2, osCh1.id, false, directCounts);
    const sel3 = computeDeckSelectionMap(buildDeckTree(decks3), directCounts);
    expect(sel3.get(osRoot.id)?.state).toBe('indeterminate');
    expect(shouldNewChildInheritExcluded(decks3, osRoot.id, directCounts)).toBe(false);

    // 4. Clicking indeterminate parent toggles entire subtree ON (checked)
    const toggled = toggleDeckSubtreeStudyIncluded(decks3, osRoot.id, directCounts);
    expect(toggled.nextIncluded).toBe(true);
    const sel4 = computeDeckSelectionMap(buildDeckTree(toggled.decks), directCounts);
    expect(sel4.get(osRoot.id)?.state).toBe('checked');
    expect(sel4.get(osCh1.id)?.state).toBe('checked');
    expect(sel4.get(osCh2.id)?.state).toBe('checked');

    // 5. Clicking fully checked parent cascades OFF to all descendants
    const toggledOff = toggleDeckSubtreeStudyIncluded(toggled.decks, osRoot.id, directCounts);
    expect(toggledOff.nextIncluded).toBe(false);
    expect(toggledOff.decks.find((d) => d.id === osCh1.id)?.studyExcluded).toBe(true);
    expect(toggledOff.decks.find((d) => d.id === osCh2.id)?.studyExcluded).toBe(true);
  });

  it('keeps parent indeterminate when parent has direct cards and all children are unchecked', () => {
    const { db, osRoot, osCh1, osCh2 } = buildMultiSubjectDb();
    db.cards.push(makeCard('os_direct', osRoot.id, {}, { state: 'new' }));
    const directCounts = countDirectCardsByDeck(db.cards);

    let next = setDeckSubtreeStudyExcluded(db.decks, osCh1.id, true, directCounts);
    next = setDeckSubtreeStudyExcluded(next, osCh2.id, true, directCounts);
    const sel = computeDeckSelectionMap(buildDeckTree(next), directCounts);
    expect(sel.get(osRoot.id)?.state).toBe('indeterminate');
    expect(next.find((d) => d.id === osRoot.id)?.studyExcluded).toBeFalsy();
  });

  it('excludes unchecked decks and sub-chapters from globalStats, tomorrowPlan, cumulative progress, 14-day forecast, and global postpone', () => {
    const { db, osRoot, osCh2, mathRoot } = buildMultiSubjectDb();
    const directCounts = countDirectCardsByDeck(db.cards);
    // Exclude mathRoot completely AND osCh2 sub-chapter
    db.decks = setDeckSubtreeStudyExcluded(db.decks, mathRoot.id, true, directCounts);
    db.decks = setDeckSubtreeStudyExcluded(db.decks, osCh2.id, true, directCounts);

    const snap = computeAllDeckStatsMap(db, NOW);
    // Only osCh1 remains included: 1 due, 1 new, 1 tomorrow review, 0 tomorrow new
    expect(snap.globalStats.dueCount).toBe(1);
    expect(snap.globalStats.newAvailableCount).toBe(1);
    expect(snap.globalStats.totalCards).toBe(4);
    expect(snap.tomorrowPlan.reviewCount).toBe(1);
    expect(snap.tomorrowPlan.newCount).toBe(0);

    // Real active totals remain intact for DecksView & collapsed excluded deck cards
    expect(snap.activeTotalByDeckId.get(mathRoot.id)).toBe(6);
    expect(snap.activeTotalByDeckId.get(osCh2.id)).toBe(3);
    expect(snap.activeTotalByDeckId.get(osRoot.id)).toBe(7);

    // Cumulative review progress excludes unselected decks in `all` & parent `byDeckId`, while preserving `rawByDeckId`
    const excludedIds = getExcludedDeckIds(db.decks);
    const prog = computeDeckReviewProgress(db.cards, db.reviewLogs, snap.deckTree, {
      excludedDeckIds: excludedIds,
    });
    expect(prog.all).toEqual({ total: 4, reviewed: 3 }); // os1_due, os1_tmr, os1_pass reviewed; os1_new unseen
    expect(prog.byDeckId.get(osRoot.id)).toEqual({ total: 4, reviewed: 3 });
    expect(prog.rawByDeckId.get(mathRoot.id)).toEqual({ total: 6, reviewed: 4 });
    expect(prog.rawByDeckId.get(osCh2.id)).toEqual({ total: 3, reviewed: 2 });

    // 14-day review forecast with includedDeckIds excludes mathRoot & osCh2
    const includedIds = getIncludedDeckIds(db.decks);
    const forecast = computeReviewForecast(db.cards, 14, NOW, 4, db.reviewLogs, includedIds);
    expect(forecast[0].dueCount).toBe(1); // today: only os1_due
    expect(forecast[1].dueCount).toBe(1); // tomorrow: only os1_tmr

    // Global postpone/mercy only moves included decks, never touches excluded decks' due timestamps
    const mathDueBefore = db.cards.find((c) => c.id === 'math_due1')!.fsrs.due;
    const os2DueBefore = db.cards.find((c) => c.id === 'os2_due1')!.fsrs.due;
    const plan = planSmartPostpone(db, { mode: 'vacation', deckId: null, vacationDays: 3 }, NOW);
    expect(plan.deckLabel).toBe('全部已选牌组');
    expect(plan.updates.map((u) => u.cardId)).toEqual(['os1_due', 'os1_tmr']);
    const applied = applyPostponePlan(db, plan, NOW);
    expect(applied.db.cards.find((c) => c.id === 'math_due1')!.fsrs.due).toBe(mathDueBefore);
    expect(applied.db.cards.find((c) => c.id === 'os2_due1')!.fsrs.due).toBe(os2DueBefore);

    // Explicit single-deck postpone on an excluded deck still honors explicit choice
    const explicitPlan = planSmartPostpone(
      db,
      { mode: 'vacation', deckId: mathRoot.id, vacationDays: 2 },
      NOW
    );
    expect(explicitPlan.updates.some((u) => u.cardId === 'math_due1')).toBe(true);
  });

  it('isolates all 5 global study modes and unfinished same-day consolidations from excluded decks, and supports partial parent + temporary spot-check', () => {
    const { db, osRoot, osCh1, osCh2, mathRoot } = buildMultiSubjectDb();
    // Add an unfinished same-day consolidation on math_due1 (rated Again today)
    const mathDueCard = db.cards.find((c) => c.id === 'math_due1')!;
    db.reviewLogs.push(makeLog('log_math_again', mathDueCard, { rating: 1 }));

    // Exclude mathRoot and osCh2
    const directCounts = countDirectCardsByDeck(db.cards);
    db.decks = setDeckSubtreeStudyExcluded(db.decks, mathRoot.id, true, directCounts);
    db.decks = setDeckSubtreeStudyExcluded(db.decks, osCh2.id, true, directCounts);

    // Global modes (smart, review-only, passage, starred, cram) must ONLY contain osCh1 cards
    for (const mode of ['smart', 'review-only', 'passage', 'starred', 'cram'] as const) {
      const { queue } = buildStudySession(db, null, mode, NOW);
      expect(queue.length).toBeGreaterThan(0);
      expect(queue.every((c) => c.deckId === osCh1.id)).toBe(true);
    }

    // Partially selected parent deck studies ONLY its selected sub-decks (osCh1), even with allowExcludedSingleDeck
    const partialSession = buildStudySession(db, osRoot.id, 'smart', NOW, {
      allowExcludedSingleDeck: true,
    });
    expect(partialSession.queue.length).toBeGreaterThan(0);
    expect(partialSession.queue.every((c) => c.deckId === osCh1.id)).toBe(true);

    // Fully excluded deck returns empty by default, but allows temporary single-deck spot-check when requested
    expect(buildStudySession(db, mathRoot.id, 'smart', NOW).queue).toEqual([]);
    const spotCheck = buildStudySession(db, mathRoot.id, 'smart', NOW, {
      allowExcludedSingleDeck: true,
    });
    expect(spotCheck.queue.length).toBeGreaterThan(0);
    expect(spotCheck.queue.every((c) => c.deckId === mathRoot.id)).toBe(true);
    // Spot-check never mutates studyExcluded or card scheduling
    expect(db.decks.find((d) => d.id === mathRoot.id)?.studyExcluded).toBe(true);

    // Re-enabling mathRoot restores its pending consolidation and untouched FSRS state
    db.decks = setDeckSubtreeStudyExcluded(db.decks, mathRoot.id, false, directCounts);
    const restored = buildStudySession(db, mathRoot.id, 'review-only', NOW);
    expect(restored.queue.some((c) => c.id === 'math_due1')).toBe(true);
    expect(db.cards.find((c) => c.id === 'math_due1')!.fsrs.suspended).toBeFalsy();
  });

  it('selectOnlyDueDecks picks only decks with due/consolidation cards and migrateDatabaseIfNeeded persists studyExcluded', () => {
    const { db, osCh1, osCh2, mathRoot } = buildMultiSubjectDb();
    // Make mathRoot have NO due cards (all future or new)
    db.cards = db.cards.map((c) =>
      c.deckId === mathRoot.id && c.fsrs.state !== 'new'
        ? { ...c, fsrs: { ...c.fsrs, due: LATER.toISOString() } }
        : c
    );

    const dueOnlyDecks = selectOnlyDueDecks(db.decks, db.cards, db.reviewLogs, NOW, 4);
    expect(dueOnlyDecks.find((d) => d.id === osCh1.id)?.studyExcluded).toBeFalsy();
    expect(dueOnlyDecks.find((d) => d.id === osCh2.id)?.studyExcluded).toBeFalsy();
    expect(dueOnlyDecks.find((d) => d.id === mathRoot.id)?.studyExcluded).toBe(true);

    const summary = summarizeStudyScope(
      buildDeckTree(dueOnlyDecks),
      computeDeckSelectionMap(buildDeckTree(dueOnlyDecks), countDirectCardsByDeck(db.cards))
    );
    expect(summary.activeRoots).toBe(1);
    expect(summary.excludedRoots).toBe(1);
    expect(summary.allIncluded).toBe(false);

    // Persistence migration preserves studyExcluded: true and omits false
    const migrated = migrateDatabaseIfNeeded({ ...db, decks: dueOnlyDecks });
    expect(migrated.decks.find((d) => d.id === mathRoot.id)?.studyExcluded).toBe(true);
    expect('studyExcluded' in migrated.decks.find((d) => d.id === osCh1.id)!).toBe(false);

    // Clearing all decks sets noneIncluded
    const cleared = setAllDecksStudyExcluded(dueOnlyDecks, true);
    const clearedSummary = summarizeStudyScope(
      buildDeckTree(cleared),
      computeDeckSelectionMap(buildDeckTree(cleared), countDirectCardsByDeck(db.cards))
    );
    expect(clearedSummary.noneIncluded).toBe(true);
  });
});

describe('Study scope UI end-to-end flow', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    delete window.dmplanAPI;
    vi.restoreAllMocks();
  });

  async function mountAppWithDb(initialDb: DMplanDatabase) {
    let savedJson: string | null = null;
    const mockApi: DMplanDesktopAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'mock',
        storeFilePath: 'mock/store.json',
        appVersion: '1.1.7',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => JSON.stringify(initialDb)),
      saveDatabase: vi.fn(async (json: string) => {
        savedJson = json;
        return { ok: true, path: 'mock/store.json' };
      }),
      openDataFolder: vi.fn(async () => 'mock'),
      exportFile: vi.fn(async () => ({ canceled: true })),
      importFile: vi.fn(async () => ({ canceled: true, files: [] })),
    };
    window.dmplanAPI = mockApi;

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    return {
      getSavedDb: () => (savedJson ? (JSON.parse(savedJson) as DMplanDatabase) : null),
    };
  }

  it('partitions unselected decks in TodayHub, supports multi-level tree scope dialog, empty-scope messaging, and DecksView temporary spot-check', async () => {
    const { db, osRoot, osCh2, mathRoot } = buildMultiSubjectDb();
    await mountAppWithDb(db);

    // Initially both root decks are in active queue, no excluded section
    expect(container!.querySelector(`[data-testid="today-deck-card-${osRoot.id}"]`)).not.toBeNull();
    expect(container!.querySelector(`[data-testid="today-deck-card-${mathRoot.id}"]`)).not.toBeNull();
    expect(container!.querySelector('[data-testid="excluded-decks-section"]')).toBeNull();
    expect(container!.textContent).toContain('全部牌组 · 累计进度');

    // 1. Uncheck mathRoot directly on its TodayHub card
    const mathCheckbox = container!.querySelector<HTMLButtonElement>(
      `[data-testid="today-deck-checkbox-${mathRoot.id}"]`
    );
    expect(mathCheckbox).not.toBeNull();
    await act(async () => {
      mathCheckbox!.click();
    });

    // mathRoot moves to bottom collapsible excluded section, global progress switches to 已选牌组
    expect(container!.querySelector(`[data-testid="today-deck-card-${mathRoot.id}"]`)).toBeNull();
    expect(container!.querySelector('[data-testid="excluded-decks-section"]')).not.toBeNull();
    expect(container!.textContent).toContain('未纳入复习计划（1）');
    expect(container!.textContent).toContain('已选牌组 · 累计进度');

    // Expand excluded section: has 1-click 加入复习 and NO 开始本组 button inside excluded card
    const toggleExcluded = container!.querySelector<HTMLButtonElement>(
      '[data-testid="excluded-decks-toggle"]'
    );
    await act(async () => {
      toggleExcluded!.click();
    });
    const excludedCard = container!.querySelector(`[data-testid="excluded-deck-card-${mathRoot.id}"]`);
    expect(excludedCard).not.toBeNull();
    expect(excludedCard!.textContent).not.toContain('开始本组');
    expect(excludedCard!.querySelector(`[data-testid="today-deck-include-${mathRoot.id}"]`)).not.toBeNull();

    // 2. Open StudyScopeDialog, expand osRoot, and uncheck osCh2 -> osRoot becomes indeterminate (已选 1/2 节)
    const scopeBtn = container!.querySelector<HTMLButtonElement>('[data-testid="today-study-scope-btn"]');
    expect(scopeBtn).not.toBeNull();
    await act(async () => {
      scopeBtn!.click();
    });
    const expandOs = document.body.querySelector<HTMLButtonElement>(
      `[data-testid="scope-dialog-expand-${osRoot.id}"]`
    );
    expect(expandOs).not.toBeNull();
    await act(async () => {
      expandOs!.click();
    });
    const ch2Box = document.body.querySelector<HTMLButtonElement>(
      `[data-testid="scope-dialog-checkbox-${osCh2.id}"]`
    );
    expect(ch2Box).not.toBeNull();
    await act(async () => {
      ch2Box!.click();
    });

    const osDialogBox = document.body.querySelector<HTMLButtonElement>(
      `[data-testid="scope-dialog-checkbox-${osRoot.id}"]`
    );
    expect(osDialogBox?.getAttribute('aria-checked')).toBe('mixed');

    // Close dialog via "完成"
    const doneBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '完成'
    );
    await act(async () => {
      doneBtn!.click();
    });

    const partialBadge = container!.querySelector(
      `[data-testid="today-deck-partial-badge-${osRoot.id}"]`
    );
    expect(partialBadge?.textContent).toContain('已选 1/2 节');

    // 3. Clear all decks via scope dialog -> shows no-scope banner and StudySessionModal shows clear message
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="today-study-scope-btn"]')!.click();
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="scope-clear-all-btn"]')!.click();
    });
    const doneBtn2 = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '完成'
    );
    await act(async () => {
      doneBtn2!.click();
    });
    expect(container!.querySelector('[data-testid="today-no-scope-banner"]')).not.toBeNull();

    // Start global study when 0 decks selected -> shows "当前未选择任何复习牌组" (not "已完成今日的复习和学习")
    const startGlobalBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('开始学习与复习')
    );
    await act(async () => {
      startGlobalBtn!.click();
    });
    await waitFor(() => document.body.textContent?.includes('当前未选择任何复习牌组') ?? false);
    expect(document.body.textContent).toContain('当前未选择任何复习牌组');

    // Close study modal
    const backBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('返回主页') || b.textContent?.includes('退出')
    );
    expect(backBtn).toBeDefined();
    await act(async () => {
      backBtn!.click();
    });
    await waitFor(() => !document.body.textContent?.includes('当前未选择任何复习牌组'));

    // 4. Switch to DecksView -> select excluded mathRoot -> shows 未纳入日常复习 badge & allows 临时单学
    const decksNav = container!.querySelector<HTMLButtonElement>('[data-nav-id="decks"]');
    await act(async () => {
      decksNav!.click();
    });
    await waitFor(() => Boolean(container!.querySelector(`[data-testid="deck-tree-node-${mathRoot.id}"]`)));
    const mathTreeBtn = Array.from(
      container!.querySelectorAll(`[data-testid="deck-tree-node-${mathRoot.id}"] button`)
    ).find((b) => b.textContent?.includes('离散数学'));
    expect(mathTreeBtn).not.toBeNull();
    await act(async () => {
      (mathTreeBtn as HTMLButtonElement).click();
    });

    expect(container!.querySelector('[data-testid="deck-header-excluded-badge"]')).not.toBeNull();
    const spotCheckBtn = container!.querySelector<HTMLButtonElement>(
      '[data-testid="decks-start-study-btn"]'
    );
    expect(spotCheckBtn?.textContent).toContain('临时单学');

    await act(async () => {
      spotCheckBtn!.click();
    });
    await waitFor(() => document.body.textContent?.includes('问题-math_') ?? false);
    // Study modal opens with mathRoot card content rather than empty message
    expect(document.body.textContent).toContain('问题-math_');

    // Close spot-check modal and verify mathRoot is STILL excluded
    const closeSpotBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('退出') || b.textContent?.includes('返回主页')
    );
    expect(closeSpotBtn).toBeDefined();
    await act(async () => {
      closeSpotBtn!.click();
    });
    await waitFor(() => !document.body.textContent?.includes('问题-math_'));
    expect(container!.querySelector('[data-testid="deck-header-excluded-badge"]')).not.toBeNull();

    // 5. Re-include mathRoot from DecksView header toggle -> badge disappears & returns to TodayHub active queue
    const headerToggle = container!.querySelector<HTMLButtonElement>(
      '[data-testid="deck-header-toggle-scope-btn"]'
    );
    expect(headerToggle).not.toBeNull();
    await act(async () => {
      headerToggle!.click();
    });
    expect(container!.querySelector('[data-testid="deck-header-excluded-badge"]')).toBeNull();

    // Verify right-click context menu also offers 移出复习计划
    const mathMenuBtn = container!.querySelector<HTMLButtonElement>(
      `[data-testid="deck-menu-btn-${mathRoot.id}"]`
    );
    expect(mathMenuBtn).not.toBeNull();
    await act(async () => {
      mathMenuBtn!.click();
    });
    const ctxToggle = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="ctx-toggle-study-scope"]'
    );
    expect(ctxToggle?.textContent).toContain('移出复习计划');
    // Toggle off via context menu, then back on via header button
    await act(async () => {
      ctxToggle!.click();
    });
    expect(container!.querySelector('[data-testid="deck-header-excluded-badge"]')).not.toBeNull();
    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>('[data-testid="deck-header-toggle-scope-btn"]')!
        .click();
    });
    expect(container!.querySelector('[data-testid="deck-header-excluded-badge"]')).toBeNull();

    // Switch back to TodayHub -> mathRoot is back in active queue
    const todayNav = container!.querySelector<HTMLButtonElement>('[data-nav-id="today"]');
    await act(async () => {
      todayNav!.click();
    });
    expect(container!.querySelector(`[data-testid="today-deck-card-${mathRoot.id}"]`)).not.toBeNull();
  });
});
