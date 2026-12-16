import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { createInitialFSRSState } from '../src/core/fsrs';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { StudyCard } from '../src/types/models';

const storageKey = 'dmplan_database_v1';
const now = new Date(2026, 11, 17, 10);

function makeDatabase() {
  const db = createEmptyDatabase();
  db.settings.autoCheckUpdates = false;
  const seed = createSeedDatabase(now);
  const deck = { ...seed.decks[0], description: '', dailyNewLimit: 2 };
  db.decks = [
    { ...deck, id: 'math', name: '数学' },
    { ...deck, id: 'algebra', name: '代数', parentId: 'math' },
    { ...deck, id: 'linear', name: '线性代数', parentId: 'algebra' },
    { ...deck, id: 'history', name: '历史' },
  ];
  const card = (deckId: string, front: string, state: Partial<StudyCard['fsrs']> = {}): StudyCard => ({
    id: front, deckId, front, back: '答案', cardType: 'basic', tags: [],
    createdAt: deck.createdAt, updatedAt: now.toISOString(),
    fsrs: { ...createInitialFSRSState(now), ...state },
  });
  const reviewed = {
    state: 'review' as const, reps: 1, stability: 8, scheduledDays: 8,
    lastReview: new Date(2026, 11, 16, 10).toISOString(), due: new Date(2026, 11, 24, 4).toISOString(),
  };
  db.cards = [
    card('algebra', '方程题'), card('math', '几何题'), card('linear', '超出新卡限额'),
    card('algebra', '暂停新卡', { suspended: true }), card('algebra', '代数旧卡', reviewed),
    card('math', '直接标熟', { mastered: true }), card('history', '朝代题'),
    card('history', '暂停旧卡', { ...reviewed, suspended: true }),
  ];
  db.reviewLogs = db.cards.filter((c) => c.fsrs.reps).map(({ id, deckId }) => ({
    ...seed.reviewLogs[1], id: 'log-' + id, cardId: id, deckId,
    reviewedAt: reviewed.lastReview, dateKey: '2026-12-16',
  }));
  return db;
}

describe('Cumulative review progress on Today', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ now, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    localStorage.removeItem(storageKey);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const click = async (label: string, scope: Element = container) => {
    const button = Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.includes(label));
    expect(button, label).toBeTruthy();
    await act(async () => { button!.click(); });
  };
  const mount = async (db = makeDatabase()) => {
    localStorage.setItem(storageKey, JSON.stringify(db));
    await act(async () => { root.render(<App />); });
  };
  const overlay = () => container.querySelector('.study-overlay')!;
  const expectSessionOnly = () => {
    expect(overlay().querySelector('[data-testid="study-all-progress"], [data-testid="study-deck-progress"]')).toBeNull();
  };
  const mathCard = () => container.querySelector('[data-deck-id="math"][data-testid="study-deck-progress"]')!
    .closest('[data-slot="card"]')!;
  const start = async (scope: 'math' | 'all') => {
    if (scope === 'math') {
      await click('开始本组', mathCard());
    } else {
      await click('开始学习与复习');
    }
    await act(async () => { await vi.dynamicImportSettled(); });
    expectSessionOnly();
  };
  const leave = async (label: '退出' | '完成并返回看板') => {
    await click(label, overlay());
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(overlay()).toBeNull();
  };
  const rate = async (label: '模糊' | '认识') => {
    await click('显示答案与解析', overlay());
    await click(label, overlay());
  };
  const text = (id: string) => overlay().querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\s/g, '');
  const labels = { all: '全部牌组', math: '数学', algebra: '代数', linear: '线性代数', history: '历史' };
  const progress = (id: keyof typeof labels, done: number, total: number, remainingPct: number) => {
    const row = id === 'all' ? '[data-testid="study-all-progress"]'
      : `[data-testid="study-deck-progress"][data-deck-id="${id}"]`;
    const bar = container.querySelector(`${row} [role="progressbar"]`);
    expect(bar?.getAttribute('aria-label')).toBe(`${labels[id]}累计已复习`);
    expect(bar?.getAttribute('aria-valuetext')).toBe(
      `已复习 ${done} / ${total} 张，剩余 ${total - done} 张（${remainingPct}%）`
    );
  };

  it('shows every deck on Today, including paused cards and descendants beyond the daily queue', async () => {
    await mount();
    expect(container.querySelectorAll('[data-testid="study-deck-progress"]')).toHaveLength(4);
    expect(mathCard().textContent?.match(/数学/g)).toHaveLength(1);
    progress('math', 2, 6, 66.7);
    for (const details of mathCard().querySelectorAll('details')) {
      await act(async () => { details.querySelector('summary')!.click(); });
      expect(details.open).toBe(true);
    }
    progress('algebra', 1, 4, 75);
    progress('linear', 0, 1, 100);
    progress('history', 1, 2, 50);
    progress('all', 3, 8, 62.5);
  });

  it('keeps only round progress in study and counts mastery and a repeated card once on return', async () => {
    await mount();
    await start('math');
    expect(text('study-session-progress-count')).toBe('0/2');
    await rate('模糊');
    expect(text('study-session-progress-count')).toBe('0/2');
    expect(text('study-session-consolidating-badge')).toBe('待回炉1');
    await click('标熟', overlay());
    expect(text('study-session-progress-count')).toBe('1/2');
    await rate('认识');
    expectSessionOnly();
    await leave('完成并返回看板');
    progress('algebra', 2, 4, 50);
    progress('math', 4, 6, 33.3);
    progress('all', 5, 8, 37.5);
  });

  it('credits a first rating before consolidation while leaving unrelated decks unchanged', async () => {
    await mount();
    await start('all');
    expect(text('study-session-progress-count')).toBe('0/3');
    await rate('模糊');
    await click('撤回', overlay());
    expect(text('study-session-consolidating-badge')).toBeUndefined();
    await leave('退出');
    progress('algebra', 1, 4, 75);
    progress('all', 3, 8, 62.5);

    await start('all');
    await rate('模糊');
    await leave('退出');
    progress('algebra', 2, 4, 50);
    progress('math', 3, 6, 50);
    progress('history', 1, 2, 50);
    progress('all', 4, 8, 50);
  });

  it('counts a scheduled review on a later day once and restores progress when undoing from completion', async () => {
    const db = makeDatabase();
    db.decks[0].dailyNewLimit = 1;
    const old = db.cards.find((c) => c.id === '代数旧卡')!;
    old.fsrs.due = new Date(2026, 11, 17, 4).toISOString();
    old.fsrs.scheduledDays = 1;
    await mount(db);
    await start('math');
    expect(overlay().textContent).toContain(old.front);
    await rate('认识');
    expect(text('study-session-progress-count')).toBe('1/2');
    await rate('认识');
    expect(overlay().textContent).toContain('完成并返回看板');
    for (const count of ['1/2', '0/2']) {
      await click('撤回', overlay());
      expect(text('study-session-progress-count')).toBe(count);
    }
    await rate('认识');
    await leave('退出');
    progress('algebra', 1, 4, 75);
    progress('math', 2, 6, 66.7);
    progress('all', 3, 8, 62.5);
  });
});
