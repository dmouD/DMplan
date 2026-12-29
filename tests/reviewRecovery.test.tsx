import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
// Preload the lazy module before installing fake timers.
import '../src/components/StudySessionModal';
import { buildStudyQueue, computeDeckStats } from '../src/core/analytics';
import { createInitialFSRSState, toStudyDateKey } from '../src/core/fsrs';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { DMplanDatabase, StudyCard } from '../src/types/models';

const at = (hour: number, minute = 0) => new Date(2026, 11, 15, hour, minute);
const storageKey = 'dmplan_database_v1';
const question = '换日复习测试题';
const modes = ['智能规划', '仅复习到期卡', '长文精读专场', '星标与难点强训', '加练'] as const;
const mixedModes = ['长文精读专场', '星标与难点强训'] as const;
const starredPassage = { cardType: 'passage', starred: true } as const;

describe('Scheduled study, voluntary practice and recovery', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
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

  const mount = async (
    now: Date, algorithm: 'ssp-mmc' | 'fsrs', fsrs = createInitialFSRSState(now),
    { cardCount = 1, prepare, ...options }: Partial<Pick<StudyCard, 'cardType' | 'starred'>> & {
      cardCount?: number;
      prepare?: (db: DMplanDatabase) => void;
    } = {},
    includeFuture = false
  ) => {
    vi.setSystemTime(now);
    const db = createEmptyDatabase();
    db.settings.dayRolloverHour = 4;
    db.settings.schedulerAlgorithm = algorithm;
    db.settings.autoCheckUpdates = false;
    db.decks = [{ ...createSeedDatabase(now).decks[0], dailyReviewLimit: 1 }];
    db.cards = Array.from({ length: cardCount }, (_, index) => ({
      id: index ? `card-${index}` : 'card', deckId: db.decks[0].id, cardType: 'basic', front: question, back: '答案',
      tags: [], createdAt: now.toISOString(), updatedAt: now.toISOString(), fsrs, ...options,
    }));
    if (includeFuture) {
      db.cards.push({
        ...db.cards[0], id: 'extra', front: '计划外测试题',
        fsrs: { ...fsrs, state: 'review', reps: 1, scheduledDays: 2, due: new Date(+now + 172800000).toISOString() },
      });
    }
    prepare?.(db);
    localStorage.setItem(storageKey, JSON.stringify(db));
    await act(async () => { root.render(<App />); });
  };
  const saved = (): DMplanDatabase => JSON.parse(localStorage.getItem(storageKey)!);
  const advanceTo = async (time: Date) => {
    await act(async () => { vi.advanceTimersByTime(time.getTime() - Date.now()); });
  };
  const click = async (label: string, selector = 'button') => {
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>(selector))
      .find((b) => b.textContent?.includes(label));
    expect(button, label).toBeTruthy();
    await act(async () => { button!.click(); });
  };
  const start = async (mode: typeof modes[number] = '智能规划') => {
    const selector = '[data-testid="today-mode-tablist"] [role="tab"]';
    await click(mode, selector);
    if (mode === '加练') {
      const fifth = container.querySelectorAll(selector)[4];
      expect(fifth?.textContent).toBe('加练');
      expect(fifth.getAttribute('aria-selected')).toBe('true');
    }
    await click(mode === '加练' ? '开始加练' : '开始学习与复习');
    expect(container.querySelector('.study-overlay')).toBeTruthy();
  };
  const expectPlanComplete = () => {
    expect(container.querySelector('.study-overlay h2')?.textContent).toContain('已完成今日的复习和学习');
    expect(container.querySelector('.study-overlay')?.textContent).not.toContain(question);
  };
  const grade = async (label: '忘记' | '模糊' | '认识' | '熟知') => {
    expect(container.querySelector('.study-overlay')?.textContent).toContain(question);
    await click('显示答案与解析');
    await click(label, '.rating-btn');
  };
  const exit = async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      vi.advanceTimersByTime(250);
    });
    expect(container.querySelector('.study-overlay')).toBeNull();
  };

  it.each(['ssp-mmc', 'fsrs'] as const)('saves each rating only once across rapid inputs, consolidation and undo (%s)', async (algorithm) => {
    await mount(at(11), algorithm, undefined, { cardCount: 8 });
    await start();
    const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    const progress = () => container.querySelector('[data-testid="study-session-progress-count"]')?.textContent;
    const pending = () => container.querySelector('[data-testid="study-session-consolidating-badge"]')?.textContent;
    const passKey = algorithm === 'ssp-mmc' ? '1' : '3';
    const burst = async (key: string) => {
      await act(async () => { press(' '); });
      const button = container.querySelectorAll<HTMLButtonElement>('.rating-btn')[Number(key) - 1];
      await act(async () => {
        button.click();
        press(key);
        button.click();
      });
    };
    for (let i = 0; i < 8; i++) await burst(i < 4 ? passKey : '2');
    expect(progress()).toBe('4 / 8');
    expect(pending()).toBe('待回炉 4');
    await act(async () => { vi.advanceTimersByTime(250); });
    const first = saved().reviewLogs;
    expect(first).toHaveLength(8);
    expect(new Set(first.map((log) => log.cardId)).size).toBe(8);

    for (let i = 0; i < 4; i++) await burst(passKey);
    expect(container.querySelector('.study-overlay')?.textContent).toContain('全部完成');
    await act(async () => { press('z'); press('z'); });
    expect(progress()).toBe('7 / 8');
    expect(pending()).toBe('待回炉 1');
    await burst(passKey);
    await exit();
    const final = saved().reviewLogs;
    expect(final).toHaveLength(12);
    expect(final.filter((log) => log.isSameDayConsolidation)).toHaveLength(4);
  });

  it('advances the first scheduled SSP review after voluntary practice', async () => {
    const now = at(10);
    const due = at(4).toISOString();
    await mount(now, 'ssp-mmc', {
      ...createInitialFSRSState(now), state: 'review', difficulty: 5, stability: 3,
      lastReview: new Date(2026, 11, 14, 10).toISOString(), scheduledDays: 1, reps: 1, due,
    });
    await start('加练');
    await grade('认识');
    await exit();
    expect(saved().cards[0].fsrs).toMatchObject({ due, reps: 1 });
    expect(computeDeckStats(saved(), null)).toMatchObject({ studiedTodayReview: 0, dueCount: 1 });

    await start('仅复习到期卡');
    await grade('认识');
    await exit();
    const db = saved();
    expect(db.cards[0].fsrs.reps).toBe(2);
    expect(Date.parse(db.cards[0].fsrs.due)).toBeGreaterThan(Date.now());
    expect(db.reviewLogs.map((log) => log.isSameDayConsolidation)).toEqual([true, false]);
    expect(computeDeckStats(db, null)).toMatchObject({ studiedTodayReview: 1, dueCount: 0 });
    await start('仅复习到期卡');
    expectPlanComplete();
  });

  it.each([false, true])('previews the same balanced SSP interval that is saved (other deck excluded: %s)', async (excluded) => {
    const now = at(10);
    await mount(now, 'ssp-mmc', {
      ...createInitialFSRSState(now), state: 'review', reps: 1, difficulty: 5, stability: 1,
      scheduledDays: 4, lastReview: new Date(2026, 11, 11, 10).toISOString(),
    }, {
      prepare(db) {
        // The unbalanced 5-day interval moves to day 4 when day 5 has two more reviews.
        db.decks.push({ ...db.decks[0], id: 'other', studyExcluded: excluded });
        for (const id of ['one', 'two']) {
          db.cards.push({
            ...db.cards[0], id, deckId: 'other',
            fsrs: { ...db.cards[0].fsrs, due: new Date(2026, 11, 20, 4).toISOString() },
          });
        }
      },
    });
    await start();
    await click('显示答案与解析');
    const preview = container.querySelector('.rating-btn.rate-3')?.textContent;
    await click('认识', '.rating-btn');
    await exit();
    const days = saved().cards[0].fsrs.scheduledDays;
    expect(days).toBe(excluded ? 5 : 4);
    expect(preview).toContain(`${days} 天`);
  });

  it('graduates an FSRS minute step resumed under SSP without charging an extra review', async () => {
    await mount(at(10), 'fsrs');
    await start();
    await grade('忘记');
    await exit();
    const step = saved().cards[0].fsrs;
    await click('数据与设置', '[data-nav-id="settings"]');
    const scheduler = container.querySelector<HTMLSelectElement>('#setting-scheduler')!;
    await act(async () => {
      scheduler.value = 'ssp-mmc';
      scheduler.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click('今日学习', '[data-nav-id="today"]');
    await advanceTo(new Date(step.due));
    await start('仅复习到期卡');
    await grade('认识');
    await grade('认识');
    await click('撤回');
    await click('撤回');
    await exit();
    expect(saved().cards[0].fsrs).toEqual(step);
    await start('仅复习到期卡');
    await grade('认识');
    await grade('认识');
    await exit();

    const db = saved();
    expect(db.reviewLogs.map((log) => log.isSameDayConsolidation)).toEqual([false, true, true]);
    expect(computeDeckStats(db, null)).toMatchObject({
      studiedTodayNew: 1, studiedTodayReview: 0, dueCount: 0, consolidationCount: 0,
    });
    expect(Date.parse(db.cards[0].fsrs.due)).toBeGreaterThan(Date.now());
    await start('仅复习到期卡');
    expectPlanComplete();
  });

  it.each(mixedModes)('keeps repeats before optional practice and undoes across the boundary in %s', async (mode) => {
    await mount(at(10), 'ssp-mmc', undefined, starredPassage, true);
    await start(mode);
    const screen = () => container.querySelector('.study-overlay')?.textContent;
    await grade('忘记');
    expect(screen()).toContain('还需答出 2 次');
    await grade('认识');
    expect(screen()).toContain('还需答出 1 次');
    await grade('认识');
    expect(screen()).toContain('计划外测试题');
    expect(screen()).toContain('加练 · 不改变正式复习计划');
    await click('显示答案与解析');
    await click('熟知', '.rating-btn');
    expect(screen()).toContain('完成并返回看板');
    await click('撤回');
    expect(screen()).toContain('计划外测试题');
    await click('撤回');
    expect(screen()).toContain('还需答出 1 次');
    await grade('认识');
    expect(screen()).toContain('计划外测试题');
    await click('显示答案与解析');
    await click('熟知', '.rating-btn');
    await exit();
    expect(saved().reviewLogs.map((log) => [!!log.isPractice, log.isSameDayConsolidation]))
      .toEqual([[false, false], [false, true], [false, true], [true, true]]);
  });

  it.each(mixedModes)('grades planned cards normally in %s and allows extra practice once the plan is done', async (mode) => {
    await mount(at(10), 'ssp-mmc', undefined, starredPassage);
    await start(mode);
    await grade('认识');
    await exit();
    const planned = saved();
    expect(planned.cards[0].fsrs.reps).toBe(1);
    expect(planned.reviewLogs[0].isPractice).not.toBe(true);
    expect(planned.reviewLogs[0].isSameDayConsolidation).toBe(false);
    expect(computeDeckStats(planned, null)).toMatchObject({ studiedTodayNew: 1, dueCount: 0 });

    for (const entry of ['智能规划', '仅复习到期卡'] as const) {
      await start(entry);
      expectPlanComplete();
      await exit();
    }
    await start(mode);
    await grade('熟知');
    await exit();
    const db = saved();
    expect(db.cards[0].fsrs).toEqual(planned.cards[0].fsrs);
    expect(db.reviewLogs).toHaveLength(2);
    expect(db.reviewLogs[1]).toMatchObject({ isPractice: true, isSameDayConsolidation: true });
    expect(computeDeckStats(db, null)).toMatchObject({ studiedTodayNew: 1, studiedTodayReview: 0, dueCount: 0 });
  });

  it.each(['ssp-mmc', 'fsrs'] as const)('logs practice and updates lifetime coverage without changing the %s plan', async (algorithm) => {
    await mount(at(10), algorithm);
    const original = saved().cards[0].fsrs;
    const coverage = () => container.querySelector('[data-testid="study-all-progress"] [role="progressbar"]')
      ?.getAttribute('aria-valuetext');
    expect(coverage()).toContain('已复习 0 / 1 张');
    for (const [label, rating, repeats] of [['忘记', 1, 2], ['模糊', 2, 1], ['熟知', 4, 0]] as const) {
      await start('加练');
      await grade(label);
      const overlay = container.querySelector('.study-overlay')?.textContent;
      expect(overlay).toContain(repeats ? `还需答出 ${repeats} 次` : '本轮加练已完成');
      await exit();
      const db = saved();
      expect(db.cards[0].fsrs).toEqual(original);
      expect(db.reviewLogs.at(-1)).toMatchObject({
        rating, isPractice: true, isSameDayConsolidation: true, stateBefore: 'new', stateAfter: 'new',
      });
      expect(computeDeckStats(db, null)).toMatchObject({
        studiedTodayNew: 0, studiedTodayReview: 0, newAvailableCount: 1, consolidationCount: 0,
      });
      expect(coverage()).toContain('已复习 1 / 1 张');
    }
    expect(saved().reviewLogs).toHaveLength(3);
    await start();
    expect(container.querySelector('[data-testid="study-session-consolidating-badge"]')).toBeNull();
    await grade('认识');
    await exit();
    expect(saved().cards[0].fsrs.reps).toBe(1);
    expect(computeDeckStats(saved(), null)).toMatchObject({ studiedTodayNew: 1, newAvailableCount: 0 });
  });

  it.each(['ssp-mmc', 'fsrs'] as const)('keeps both pending %s repeats when the card is answered in practice', async (algorithm) => {
    await mount(at(10), algorithm);
    await start();
    await grade('忘记');
    await exit();
    const scheduled = saved().cards[0].fsrs;
    if (algorithm === 'fsrs') await advanceTo(new Date(scheduled.due));
    await start('加练');
    await grade('熟知');
    await exit();
    expect(saved().cards[0].fsrs).toEqual(scheduled);
    await start('仅复习到期卡');
    expect(container.querySelector('.study-overlay')?.textContent).toContain('还需答出 2 次');
    await grade('认识');
    expect(container.querySelector('.study-overlay')?.textContent).toContain('还需答出 1 次');
  });

  it('treats a pending SSP card as a first review after rollover in an open session', async () => {
    await mount(at(3, 58), 'ssp-mmc');
    await start();
    await grade('忘记');
    expect(container.textContent).toContain('还需答出 2 次');
    expect(container.querySelector('[data-testid="study-session-consolidating-badge"]')?.textContent).toBe('待回炉 1');
    await advanceTo(at(4, 1));
    expect(container.querySelector('[data-testid="study-session-consolidating-badge"]')).toBeNull();
    expect(saved().cards[0].fsrs.due).toBe(at(4).toISOString());
    await grade('认识');
    expect(container.textContent).toContain('短时回炉巩固全部完成');
    await exit();
    const db = saved();
    expect(db.cards[0].fsrs.reps).toBe(2);
    expect(Date.parse(db.cards[0].fsrs.due)).toBeGreaterThan(Date.now());
    expect(db.reviewLogs.map((log) => log.isSameDayConsolidation)).toEqual([false, false]);
    await start('仅复习到期卡');
    expectPlanComplete();
  });

  it('keeps a starred passage out of all five modes until the FSRS step is due across rollover', async () => {
    const checkTodayAndForecast = async (count: number) => {
      expect(container.textContent).toContain(`待复习 ${count}`);
      await click('记忆统计', '[data-nav-id="stats"]');
      const today = container.querySelector('[title*="：预计到期"]');
      expect(today?.getAttribute('title')).toBe(`${toStudyDateKey(new Date(), 4)}：预计到期 ${count} 张`);
      await click('今日学习', '[data-nav-id="today"]');
    };
    await mount(at(3, 58), 'fsrs', undefined, starredPassage);
    await start();
    await grade('忘记');
    await exit();
    expect(saved().cards[0].fsrs.due).toBe(at(4, 3).toISOString());
    for (const time of [at(3, 59), at(4, 1)]) {
      await advanceTo(time);
      await checkTodayAndForecast(0);
      for (const mode of modes) {
        await start(mode);
        const overlay = container.querySelector('.study-overlay')?.textContent;
        expect(overlay, mode).not.toContain(question);
        expect(overlay, mode).toContain('等待回炉');
        expect(overlay, mode).toContain('04:03');
        await exit();
      }
    }
    await start();
    await advanceTo(at(4, 3));
    expect(container.querySelector('.study-overlay')?.textContent).toContain('04:03');
    expect(container.querySelector('.study-overlay')?.textContent).not.toContain('已完成今日');
    await exit();
    await checkTodayAndForecast(1);
    await start();
    expect(container.querySelector('[data-testid="study-session-progress-count"]')?.textContent).toBe('0 / 1');
    await grade('认识');
    expect(container.textContent).toContain('短时回炉巩固全部完成');
  });
});

it('keeps the earlier repeat first when both become ready while studying another deck', () => {
  const now = at(10);
  const db = createSeedDatabase(now);
  const [one, two] = db.decks.filter((deck) => deck.parentId === null);
  const sampleLog = db.reviewLogs[0];
  db.reviewLogs = [];
  db.cards = ['A', 'B', 'X', 'Y', 'Z'].map((id, i): StudyCard => ({
    ...db.cards[0], id, deckId: i < 2 ? one.id : two.id,
    fsrs: { ...createInitialFSRSState(now), state: i < 2 ? 'learning' : 'review',
      scheduledDays: 1, due: new Date(2026, 11, 16, 4).toISOString() },
  }));
  const record = (i: number) => {
    const card = db.cards[i];
    db.reviewLogs.push({
      ...sampleLog, id: 'log-' + card.id, cardId: card.id, deckId: card.deckId,
      rating: i < 2 ? 1 : 3, stateBefore: 'new', stateAfter: card.fsrs.state,
      reviewedAt: at(9, i).toISOString(), dateKey: toStudyDateKey(now, 4),
    });
  };
  const queue = () => buildStudyQueue(db, one.id, 'smart', now).map((card) => card.id);
  [0, 1, 2, 3].forEach(record);
  expect(queue()).toEqual(['A', 'B']);
  record(4);
  expect(queue()).toEqual(['A', 'B']);
});

it('keeps the live insertion order when several repeat slots overlap', () => {
  const now = at(10);
  const db = createSeedDatabase(now);
  const deckId = db.decks[0].id;
  const sample = db.reviewLogs[0];
  db.cards = Array.from('ABCDEFG', (id, i): StudyCard => ({
    ...db.cards[0], id, deckId,
    fsrs: i < 5 ? {
      ...createInitialFSRSState(now), state: i < 3 ? 'learning' : 'review',
      scheduledDays: 1, due: new Date(2026, 11, 16, 4).toISOString(),
    } : createInitialFSRSState(now),
  }));
  // A goes behind B,C,D,E. B is then inserted before A, and C between B and A.
  db.reviewLogs = ([2, 1, 1, 3, 3] as const).map((rating, i) => ({
    ...sample, id: 'answer-' + i, cardId: db.cards[i].id, deckId, rating,
    reviewedAt: at(9, i).toISOString(), dateKey: toStudyDateKey(now, 4),
  }));
  const order = () => buildStudyQueue(db, deckId, 'smart', now).map((card) => card.id);
  expect(order()).toEqual(['B', 'C', 'A', 'F', 'G']);
  db.reviewLogs.push({ ...db.reviewLogs[4], id: 'other', cardId: 'outside' });
  expect(order().slice(0, 3)).toEqual(['B', 'C', 'A']);
});
