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
  const deck = { ...seed.decks[0], dailyNewLimit: 2 };
  db.decks = [
    { ...deck, id: 'math', name: '数学' },
    { ...deck, id: 'algebra', name: '代数', parentId: 'math' },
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
    card('algebra', '方程题'), card('math', '几何题'), card('algebra', '超出新卡限额'),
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

describe('Study deck progress', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ now, toFake: ['Date'] });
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
  const start = async (scope: 'math' | 'all', db = makeDatabase()) => {
    localStorage.setItem(storageKey, JSON.stringify(db));
    await act(async () => { root.render(<App />); });
    if (scope === 'math') {
      const math = container.querySelector('[aria-label="数学 掌握度"]')!.closest('[data-slot="card"]')!;
      await click('开始本组', math);
    } else {
      await click('开始学习与复习');
    }
    await act(async () => { await vi.dynamicImportSettled(); });
  };
  const rate = async (label: '模糊' | '认识') => {
    await click('显示答案与解析');
    await click(label, container.querySelector('.study-overlay')!);
  };
  const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent?.replace(/\s/g, '');
  const progress = (name: string, done: number, total: number, remainingPct: number) => {
    const content = text(name === '全部牌组' ? 'study-all-progress' : 'study-deck-progress');
    expect(content).toContain(name);
    expect(content).toContain(`已复习${done}/${total}张`);
    expect(content).toContain(`剩余${total - done}张`);
    expect(content).toContain(`${remainingPct}%`);
  };

  it('includes descendants and paused cards beyond the daily queue, counting the first rating and mastery once', async () => {
    await start('math');
    expect(text('study-session-progress-count')).toBe('0/2');
    progress('数学', 2, 6, 66.7);
    progress('全部牌组', 3, 8, 62.5);

    await rate('模糊');
    expect(text('study-session-progress-count')).toBe('0/2');
    expect(text('study-session-consolidating-badge')).toBe('待回炉1');
    progress('数学', 3, 6, 50);
    progress('全部牌组', 4, 8, 50);
    await click('撤回');
    progress('数学', 2, 6, 66.7);
    progress('全部牌组', 3, 8, 62.5);

    await rate('模糊');
    await click('标熟');
    expect(text('study-session-progress-count')).toBe('1/2');
    progress('数学', 4, 6, 33.3);
    progress('全部牌组', 5, 8, 37.5);
    await rate('认识');
    expect(container.textContent).toContain('完成并返回看板');
    progress('数学', 4, 6, 33.3);
    progress('全部牌组', 5, 8, 37.5);
  });

  it('follows the current card’s deck in a mixed session, including when undo switches back', async () => {
    await start('all');
    expect(text('study-session-progress-count')).toBe('0/3');
    progress('代数', 1, 4, 75);
    progress('全部牌组', 3, 8, 62.5);
    await rate('认识');
    progress('历史', 1, 2, 50);
    progress('全部牌组', 4, 8, 50);
    await click('撤回');
    progress('代数', 1, 4, 75);
    progress('全部牌组', 3, 8, 62.5);
  });

  it('counts a scheduled review on a later day once and restores progress when undoing from completion', async () => {
    const db = makeDatabase();
    db.decks[0].dailyNewLimit = 1;
    const old = db.cards.find((c) => c.id === '代数旧卡')!;
    old.fsrs.due = new Date(2026, 11, 17, 4).toISOString();
    old.fsrs.scheduledDays = 1;
    await start('math', db);
    expect(container.querySelector('.study-overlay')?.textContent).toContain(old.front);
    await rate('认识');
    expect(text('study-session-progress-count')).toBe('1/2');
    progress('数学', 2, 6, 66.7);
    progress('全部牌组', 3, 8, 62.5);
    await rate('认识');
    expect(container.textContent).toContain('完成并返回看板');
    progress('数学', 3, 6, 50);
    progress('全部牌组', 4, 8, 50);
    for (const count of ['1/2', '0/2']) {
      await click('撤回');
      expect(text('study-session-progress-count')).toBe(count);
      progress('数学', 2, 6, 66.7);
      progress('全部牌组', 3, 8, 62.5);
    }
  });
});
