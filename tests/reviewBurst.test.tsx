import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudySessionModal } from '../src/components/StudySessionModal';
import { createSeedDatabase } from '../src/core/seedData';
import { createInitialFSRSState } from '../src/core/fsrs';
import type { Rating, StudyCard } from '../src/types/models';

describe('Fast review input', () => {
  let host: HTMLDivElement;
  let root: Root;
  const rate = vi.fn((card: StudyCard, rating: Rating) => ({
    updatedCard: card, logId: `log-${card.id}`, sameDayConsolidations: rating < 3 ? 1 : 0,
  }));
  const undo = vi.fn();
  const master = vi.fn();
  const key = (key: string, repeat = false) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, cancelable: true }));
  };
  const progress = () => host.querySelector('[data-testid="study-session-progress-count"]')?.textContent;
  const pending = () => host.querySelector('[data-testid="study-session-consolidating-badge"]')?.textContent;
  const reveal = () => act(() => { key(' '); });
  const button = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('button.rating-btn'))
    .find((el) => el.textContent?.includes(label))!;
  const mount = (count: number, cardType: 'basic' | 'cloze' = 'basic') => {
    const db = createSeedDatabase();
    db.settings.schedulerAlgorithm = 'ssp-mmc';
    db.cards = Array.from({ length: count }, (_, i) => ({
      ...db.cards[0], id: `card-${i}`, cardType, back: '答案',
      front: cardType === 'cloze' ? `问题 ${i} {{c1::答案${i}::线索}}` : `问题 ${i}`,
      fsrs: createInitialFSRSState(new Date()),
    }));
    db.reviewLogs = [];
    act(() => root.render(<StudySessionModal
      db={db} initialQueue={db.cards} mode="smart" deckTitle="模拟连续评分"
      onRateCard={rate} onUndoLastRating={undo} onMasterCard={master} onToggleStar={vi.fn()}
      onQuickExtractCard={vi.fn()} onClose={vi.fn()} onRecordFocusMinutes={vi.fn()}
    />));
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it('counts four passed and four pending out of eight even with three inputs per pass', () => {
    mount(8);
    for (let i = 0; i < 8; i++) {
      reveal();
      const btn = button(i < 4 ? '认识' : '模糊');
      act(() => {
        btn.click();
        if (i < 4) {
          key('1');
          btn.click();
        }
      });
    }
    expect(progress()).toBe('4 / 8');
    expect(pending()).toBe('待回炉 4');
    expect(host.querySelector('[data-testid="study-session-progress-bar"]')?.getAttribute('aria-valuenow')).toBe('50');
    expect(rate.mock.calls.map(([card]) => card.id)).toEqual(Array.from({ length: 8 }, (_, i) => `card-${i}`));
    for (let i = 0; i < 4; i++) {
      reveal();
      act(() => { key('1'); key('1'); });
      if (i < 3) {
        expect(progress()).toBe(`${i + 5} / 8`);
        expect(pending()).toBe(`待回炉 ${3 - i}`);
      }
    }
    expect(rate).toHaveBeenCalledTimes(12);
    expect(host.textContent).toContain('短时回炉巩固全部完成');
  });

  it('ignores modified shortcuts and clicks from the previous card sharing a cloze key', () => {
    mount(2, 'cloze');
    reveal();
    const blank = host.querySelector<HTMLElement>('[data-cloze-key]')!;
    expect(blank.textContent).toContain('答案0');
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', ctrlKey: true })); });
    expect(rate).not.toHaveBeenCalled();
    act(() => { key('1'); blank.click(); });
    expect(progress()).toBe('1 / 2');
    expect(host.querySelector('[data-cloze-key]')?.textContent).toBe('[线索]');
    expect(host.textContent).not.toContain('答案1');
  });

  it('accepts a single repeat insertion, undo and mastery per displayed step', () => {
    mount(3);
    reveal();
    act(() => { key('2'); key('2'); key('2'); });
    expect(pending()).toBe('待回炉 1');
    expect(rate).toHaveBeenCalledTimes(1);
    act(() => { key('z'); key('z'); });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(pending()).toBeUndefined();
    expect(progress()).toBe('0 / 3');
    expect(host.textContent).toContain('问题 0');
    const mastered = host.querySelector<HTMLButtonElement>('button[title^="彻底标熟"]')!;
    act(() => { mastered.click(); mastered.click(); });
    expect(master).toHaveBeenCalledTimes(1);
    expect(progress()).toBe('1 / 3');
    expect(host.textContent).toContain('问题 1');
    reveal();
    act(() => { key('1', true); });
    expect(rate).toHaveBeenCalledTimes(1);
    act(() => { key('1'); });
    expect(rate).toHaveBeenCalledTimes(2);
    expect(progress()).toBe('2 / 3');
    act(() => { key('z', true); });
    expect(progress()).toBe('2 / 3');
    act(() => { key('z'); });
    expect(progress()).toBe('1 / 3');
    expect(host.textContent).toContain('问题 1');
  });
});
