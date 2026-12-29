import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardEditorStudio } from '../src/components/CardEditorStudio';
import { DeckWorkspace } from '../src/components/DeckWorkspace';
import * as parsers from '../src/core/bookParsers';
import * as media from '../src/core/mediaStorage';
import { parseMarkdownToStudyPack } from '../src/core/importer';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { DMplanDatabase, StudyCard } from '../src/types/models';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const noop = () => {};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const byTestId = (id: string) => document.querySelector<HTMLElement>('[data-testid="' + id + '"]')!;
const field = (selector: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)!;
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!;
const click = (el: HTMLElement) => act(async () => el.click());

async function change(el: ReturnType<typeof field>, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

async function editor(initialSubTab: 'create' | 'import' = 'create', editingCard: StudyCard | null = null) {
  const save = vi.fn();
  const error = vi.fn();
  const commit = vi.fn();
  const db = createSeedDatabase();
  const render = (data: DMplanDatabase) => act(async () => root.render(
    <CardEditorStudio db={data} editingCard={editingCard} initialSubTab={initialSubTab}
      onCancelEdit={noop} onSaveCard={save} onImportMarkdownPack={noop}
      onImportBatchCards={noop} onCommitImportPlan={commit} onNotifyError={error} />
  ));
  await render(db);
  return { save, error, commit, db, render };
}

describe('Manual card creation', () => {
  it('drops unused options, keeps the answer on the right choice, and clears the next draft', async () => {
    const { save } = await editor();
    await change(field('#card-editor-type'), 'choice');
    await change(field('#card-editor-front'), '题干');
    const options = () => [...host.querySelectorAll<HTMLInputElement>('input[placeholder^="选项 "]')];
    await change(options()[0], '甲');
    await change(options()[2], '乙');
    await click(options()[1].parentElement!.querySelector<HTMLButtonElement>('button:not([role="checkbox"])')!);
    await click(button('新增选项'));
    expect(options().map((o) => o.placeholder.split(' ')[1])).toEqual(['A', 'B', 'C', 'D']);
    await click(button('保存并加入'));
    expect(save.mock.calls[0][0].options).toMatchObject([
      { label: 'A', text: '甲', isCorrect: true }, { label: 'B', text: '乙', isCorrect: false },
    ]);
    expect(options().map((o) => o.value)).toEqual(['', '', '', '']);
  });

  it('does not save choices without a usable answer or an occlusion without an image and masks', async () => {
    const { save, error } = await editor();
    await change(field('#card-editor-type'), 'choice');
    await change(field('#card-editor-front'), '题干');
    await change(field('input[placeholder^="选项 A"]'), '甲');
    await click(button('保存并加入'));
    await change(field('input[placeholder^="选项 B"]'), '乙');
    await click(host.querySelector<HTMLElement>('[title="设为正确选项"]')!);
    await click(button('保存并加入'));
    await change(field('#card-editor-type'), 'occlusion');
    await click(button('保存并加入'));
    expect(save).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(3);
  });

  it('leaves in-progress text untouched when a deck update rerenders the editor', async () => {
    const { render, db } = await editor('create', createSeedDatabase().cards[0]);
    await change(field('#card-editor-front'), '未提交草稿');
    await render({ ...db, decks: db.decks.slice() });
    expect(field('#card-editor-front').value).toBe('未提交草稿');
  });

  it('waits for the draft image before saving, then leaves the next card empty', async () => {
    let finish!: () => void;
    vi.spyOn(media, 'storeMediaBlob').mockImplementation(async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return { mediaId: 'image', uri: 'dmplan-media://image', displayUrl: '' };
    });
    const { save } = await editor();
    await change(field('#card-editor-front'), '有图的问题');
    const input = byTestId('editor-front-image-input');
    Object.defineProperty(input, 'files', { value: [new File(['x'], '图.png', { type: 'image/png' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await click(button('保存并加入'));
    expect(save).not.toHaveBeenCalled();
    await act(async () => finish());
    await click(button('保存并加入'));
    expect(save.mock.calls[0][0].front).toContain('![图](dmplan-media://image)');
    expect(field('#card-editor-front').value).toBe('');
  });

  it('saves to the visibly selected deck if a previous target no longer exists', async () => {
    const { save, db, render } = await editor();
    await change(field('#card-editor-deck'), db.decks[1].id);
    await change(field('#card-editor-front'), '草稿');
    await render({ ...db, decks: [db.decks[0]] });
    expect(field('#card-editor-deck').value).toBe(db.decks[0].id);
    await click(button('保存并加入'));
    expect(save.mock.calls[0][0].deckId).toBe(db.decks[0].id);
  });
});

describe('Batch import controls', () => {
  it('requires a fresh overwrite selection when the user changes destination', async () => {
    const { db, commit } = await editor('import');
    await change(field('#card-import-mode'), 'tsv');
    await change(field('#card-import-deck'), db.decks[1].id);
    await change(field('textarea'), '提问\t解答');
    await click(byTestId('import-overwrite-leaf-checkbox'));
    expect(byTestId('import-tree-preview').textContent).toContain('覆盖本节旧卡');
    await change(field('#card-import-deck'), db.decks.at(-1)!.id);
    await click(byTestId('confirm-import-btn'));
    expect(commit.mock.calls[0][1]).toEqual({ overwriteLeafDecks: false });
  });

  it('keeps the last PDF and its media reference when removing another queued file', async () => {
    vi.spyOn(parsers, 'parseBrowserFileToBook').mockImplementation(async (file) => ({
      fileName: file.name, format: 'pdf', markdown: '# ' + file.name + '\n\n内容', title: file.name,
      sourceMediaUri: 'dmplan-media://' + file.name, pageCount: 21,
    }));
    const { commit } = await editor('import');
    const input = byTestId('web-import-file-input');
    Object.defineProperty(input, 'files', { value: [new File([], 'a.pdf'), new File([], 'b.pdf')] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await click(host.querySelector<HTMLElement>('[aria-label="移除 a.pdf"]')!);
    await click(byTestId('confirm-import-btn'));
    expect(commit.mock.calls[0][0].documents).toMatchObject([
      { format: 'pdf', sourceMediaUri: 'dmplan-media://b.pdf', pageCount: 21, deckId: '' },
    ]);
  });

  it('does not let a discarded PDF disable automatic cards for pasted Markdown', async () => {
    vi.spyOn(parsers, 'parseBrowserFileToBook').mockResolvedValue({
      fileName: 'a.pdf', format: 'pdf', markdown: '# PDF\n\n内容', title: 'PDF',
    });
    const { commit } = await editor('import');
    const input = byTestId('web-import-file-input');
    Object.defineProperty(input, 'files', { value: [new File([], 'a.pdf')] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await click(button('清空队列'));
    await change(field('textarea'), '## 第一章\n\n- **核心概念**：这是一个可以独立记忆的定义。');
    await click(byTestId('confirm-import-btn'));
    expect(commit.mock.calls[0][0].cards).toMatchObject([{ cardType: 'cloze' }]);
  });
});

async function workspace() {
  const seed = createSeedDatabase();
  const db = createEmptyDatabase();
  db.decks = [
    { ...seed.decks[0], id: 'p', name: '课程', parentId: null },
    { ...seed.decks[0], id: 's', name: '章节', parentId: 'p' },
    { ...seed.decks[0], id: 'other', name: '其他', parentId: null },
  ];
  const link = { id: 'h', quote: '重点', note: '笔记', color: 'sky' as const, createdCardId: 'old' };
  db.documents = [parseMarkdownToStudyPack({ deckId: 's', markdown: '## 章节\n\n重点' }).document];
  db.documents[0].sections[0].highlights = [link, { ...link, id: 'h2', createdCardId: 'stay' }];
  db.cards = [
    { ...seed.cards[0], id: 'old', deckId: 's' },
    { ...seed.cards[0], id: 'stay', deckId: 'other', highlights: [link] },
  ];
  db.reviewLogs = [{ ...seed.reviewLogs[0], cardId: 'old', deckId: 's' }];
  db.lastPostponeSnapshot = {
    id: 'postpone', mode: 'mercy', deckId: 's', deckLabel: '章节', summary: '延后 1 张', createdAt: db.cards[0].createdAt,
    entries: [{ cardId: 'old', previousDue: db.cards[0].createdAt, appliedDue: db.cards[0].fsrs.due }],
  };
  let saved = db;
  const render = (deckId: string) => act(async () => root.render(
    <DeckWorkspace db={db} setDb={(update) => { saved = (typeof update === 'function' ? update(saved) : update)!; }}
      selectedDeckId={deckId} setSelectedDeckId={noop} setEditingCard={noop} setEditorDefaultDeckId={noop}
      onStartSession={noop} onEditCard={noop} onNewCard={noop} onExportText={async () => {}} showToast={noop} />
  ));
  await render('s');
  return { db, render, result: () => saved };
}

describe('Deck workspace', () => {
  it.each(['deck', 'card'])('releases highlight links after %s deletion without losing notes or history', async (mode) => {
    const { db, result } = await workspace();
    if (mode === 'deck') {
      await click(byTestId('deck-menu-btn-p'));
      await click(byTestId('ctx-delete-deck'));
      await click(byTestId('confirm-delete-deck-btn'));
    } else {
      await click(host.querySelector<HTMLElement>('[title="删除卡片"]')!);
    }
    const saved = result();
    expect(saved.cards.map((c) => c.id)).toEqual(['stay']);
    expect(saved.documents[0].deckId).toBe(mode === 'deck' ? '' : 's');
    const [released, kept] = saved.documents[0].sections[0].highlights;
    expect(released.createdCardId).toBeUndefined();
    expect(released.note).toBe('笔记');
    expect(kept.createdCardId).toBe('stay');
    expect(saved.cards[0].highlights![0].createdCardId).toBeUndefined();
    expect(saved.lastPostponeSnapshot).toBeUndefined();
    expect(saved.reviewLogs).toEqual(db.reviewLogs);
    expect(db.documents[0].sections[0].highlights[0].createdCardId).toBe('old');
  });

  it('moves the study history with the card and preserves its source highlight', async () => {
    const { db, result } = await workspace();
    await click(byTestId('card-checkbox-old'));
    await change(field('#batch-move-target-deck'), 'other');
    await click(byTestId('batch-move-submit-btn'));
    expect(result().cards[0]).toMatchObject({ id: 'old', deckId: 'other', fsrs: db.cards[0].fsrs });
    expect(result().reviewLogs[0].deckId).toBe('other');
    expect(result().documents[0].sections[0].highlights[0].createdCardId).toBe('old');
  });

  it('does not move a hidden selection from the previous deck', async () => {
    const { render, result } = await workspace();
    await click(byTestId('card-checkbox-old'));
    await render('other');
    await click(byTestId('card-checkbox-stay'));
    await change(field('#batch-move-target-deck'), 'p');
    await click(byTestId('batch-move-submit-btn'));
    expect(result().cards.map((c) => c.deckId)).toEqual(['s', 'p']);
  });
});
