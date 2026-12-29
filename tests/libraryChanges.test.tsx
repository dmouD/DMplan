import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import '../src/components/CardEditorStudio';
import '../src/components/DeckWorkspace';
import '../src/components/StudySessionModal';
import { createInitialFSRSState } from '../src/core/fsrs';
import { planHierarchicalImport } from '../src/core/importer';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { DMplanDatabase } from '../src/types/models';

const key = 'dmplan_database_v1';

describe('跨工作区保存', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 12, 10));
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); });
    localStorage.removeItem(key);
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  async function start(db: DMplanDatabase) {
    db.settings.autoCheckUpdates = false;
    db.settings.autoStartFocusOnStudy = false;
    localStorage.setItem(key, JSON.stringify(db));
    await act(async () => { root.render(<App />); });
  }
  async function click(selector: string, label = '') {
    const el = [...host.querySelectorAll<HTMLElement>(selector)].find(b => b.textContent?.includes(label));
    expect(el, selector + label).toBeTruthy();
    await act(async () => { el!.click(); });
  }
  async function saved(): Promise<DMplanDatabase> {
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    return JSON.parse(localStorage.getItem(key)!);
  }
  it('编辑卡片期间完成复习再改牌组，保留最新星标、调度并迁移复习日志', async () => {
    const db = createEmptyDatabase();
    const deck = createSeedDatabase().decks[0];
    db.decks = [deck, { ...deck, id: 'destination', name: '目标牌组' }];
    const iso = new Date().toISOString();
    db.cards = [{
      id: 'q1', cardType: 'basic', deckId: deck.id, front: '例题', back: '答案', tags: [],
      fsrs: createInitialFSRSState(new Date()), createdAt: iso, updatedAt: iso,
    }];
    await start(db);
    await click('[data-nav-id="decks"]');
    await click('button[title="编辑卡片"]');
    await click('header button', '开始学习');
    await click('[title="星标重点"]');
    await click('button', '显示答案与解析');
    await click('.rating-btn', '认识');
    await click('button', '完成并返回看板');
    await act(async () => { vi.advanceTimersByTime(250); });
    const reviewed = (await saved()).cards[0];
    expect(reviewed.fsrs.reps).toBeGreaterThan(0);
    expect(reviewed.starred).toBe(true);
    await act(async () => {
      const deckInput = host.querySelector<HTMLSelectElement>('#card-editor-deck')!;
      deckInput.value = 'destination';
      deckInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click('button', '保存卡片修改');
    const after = await saved();
    expect(after.cards[0].deckId).toBe('destination');
    expect.soft(after.cards[0].fsrs).toEqual(reviewed.fsrs);
    expect.soft(after.cards[0].starred).toBe(true);
    expect(after.reviewLogs.map(log => log.deckId)).toEqual(['destination']);
  });

  it('批量覆盖旧卡保留同名原文和笔记，并解除已删除挖空卡的引用', async () => {
    const content = ['---', 'deck: 知识库 / 第一章', '---', '# 第一章', '', '## 重点', '',
      '### 专项挖空：题目', '', '答案是 {{c1::甲}}。'].join('\n');
    const before = planHierarchicalImport({
      items: [{ fileName: 'README.md', content }], existingDecks: [], mountParentId: null,
      hierarchical: true, now: new Date(2026, 6, 10),
    });
    const db = createEmptyDatabase();
    db.decks = before.allResultDecks;
    db.documents = before.documents;
    db.cards = before.cards;
    const original = db.documents[0];
    original.docNote = '旧文档的阅读笔记';
    original.sections[0].highlights = [{
      id: 'quote', quote: '甲', color: 'amber', createdCardId: db.cards[0].id,
    }];
    await start(db);
    await click('[data-testid="header-import-btn"]');
    await act(async () => {
      const input = host.querySelector<HTMLTextAreaElement>('textarea.textarea-field')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, content.replace('甲', '乙'));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('[data-testid="import-overwrite-leaf-checkbox"]');
    await click('[data-testid="confirm-import-btn"]');
    const after = await saved();
    expect(after.cards.some(c => c.front.includes('乙'))).toBe(true);
    expect(after.cards.some(c => c.id === db.cards[0].id)).toBe(false);
    const kept = after.documents.find(d => d.id === original.id);
    expect(kept?.docNote).toBe(original.docNote);
    expect(kept?.sections[0].highlights[0]).toMatchObject({ id: 'quote', quote: '甲' });
    expect(kept?.sections[0].highlights[0].createdCardId).toBeUndefined();
    expect(after.documents).toHaveLength(2);
  });

  it('番茄钟到点后跨学习日唤醒仍按到点时间记账', async () => {
    const db = createEmptyDatabase();
    db.settings.dayRolloverHour = 4;
    db.settings.focusDurationMinutes = 25;
    vi.setSystemTime(new Date(2026, 6, 12, 3, 30));
    await start(db);
    await click('[data-nav-id="planner"]');
    await click('[data-testid="pomodoro-start-btn"]');
    await act(async () => {
      vi.setSystemTime(new Date(2026, 6, 12, 4, 15));
      window.dispatchEvent(new Event('focus'));
    });
    const after = await saved();
    expect(after.focusSessions).toHaveLength(1);
    expect(after.focusSessions[0]).toMatchObject({
      dateKey: '2026-07-11', minutes: 25, startedAt: new Date(2026, 6, 12, 3, 55).toISOString(),
    });
  });
});
