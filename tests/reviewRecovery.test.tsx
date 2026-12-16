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

describe('Review recovery at the study-day boundary', () => {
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

  const mount = async (now: Date, algorithm: 'ssp-mmc' | 'fsrs', fsrs = createInitialFSRSState(now)) => {
    vi.setSystemTime(now);
    const db = createEmptyDatabase();
    db.settings.dayRolloverHour = 4;
    db.settings.schedulerAlgorithm = algorithm;
    db.settings.autoCheckUpdates = false;
    db.decks = [{ ...createSeedDatabase(now).decks[0], dailyReviewLimit: 1 }];
    db.cards = [{
      id: 'card', deckId: db.decks[0].id, cardType: 'basic', front: question, back: '答案',
      tags: [], createdAt: now.toISOString(), updatedAt: now.toISOString(), fsrs,
    }];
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
  const start = async (mode?: '星标与难点强训' | '仅复习到期卡') => {
    if (mode) await click(mode);
    await click('开始学习与复习');
  };
  const grade = async (label: '忘记' | '认识') => {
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

  it('advances the first scheduled SSP review after voluntary practice', async () => {
    const now = at(10);
    const due = at(4).toISOString();
    await mount(now, 'ssp-mmc', {
      ...createInitialFSRSState(now), state: 'review', difficulty: 5, stability: 3,
      lastReview: new Date(2026, 11, 14, 10).toISOString(), scheduledDays: 1, reps: 1, due,
    });
    await start('星标与难点强训');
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
    expect(container.textContent).toContain('当前队列已全部清空');
  });

  it('treats a pending SSP card as a first review after rollover in an open session', async () => {
    await mount(at(3, 58), 'ssp-mmc');
    await start();
    await grade('忘记');
    expect(container.textContent).toContain('还需答出 2 次');
    await advanceTo(at(4, 1));
    expect(saved().cards[0].fsrs.due).toBe(at(4).toISOString());
    await grade('认识');
    expect(container.textContent).toContain('短时回炉巩固全部完成');
    await exit();
    const db = saved();
    expect(db.cards[0].fsrs.reps).toBe(2);
    expect(Date.parse(db.cards[0].fsrs.due)).toBeGreaterThan(Date.now());
    expect(db.reviewLogs.map((log) => log.isSameDayConsolidation)).toEqual([false, false]);
    await start('仅复习到期卡');
    expect(container.textContent).toContain('当前队列已全部清空');
  });

  it('keeps the FSRS wait across rollover even when smart study falls back to practice', async () => {
    const checkTodayAndForecast = async (count: number) => {
      expect(container.textContent).toContain(`待复习 ${count}`);
      await click('记忆统计', '[data-nav-id="stats"]');
      const today = container.querySelector('[title*="：预计到期"]');
      expect(today?.getAttribute('title')).toBe(`${toStudyDateKey(new Date(), 4)}：预计到期 ${count} 张`);
      await click('今日学习', '[data-nav-id="today"]');
    };
    await mount(at(3, 58), 'fsrs');
    await start();
    await grade('忘记');
    await exit();
    expect(saved().cards[0].fsrs.due).toBe(at(4, 3).toISOString());
    for (const time of [at(3, 59), at(4, 1)]) {
      await advanceTo(time);
      await checkTodayAndForecast(0);
      await start();
      expect(container.textContent, time.toTimeString()).not.toContain(question);
      await exit();
    }
    await advanceTo(at(4, 3));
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
