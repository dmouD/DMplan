import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardEditorStudio } from '../src/components/CardEditorStudio';
import { ReaderWorkspace } from '../src/components/ReaderWorkspace';
import { StudySessionModal } from '../src/components/StudySessionModal';
import {
  applyPassageHighlights,
  cardMarkdownFromHighlight,
  extractSelectionAnchorFromRoot,
} from '../src/core/domHighlighter';
import { parseMarkdownToStudyPack } from '../src/core/importer';
import { renderRichMarkdown } from '../src/core/markdown';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { StudyCard } from '../src/types/models';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const db = createSeedDatabase();
const noop = () => {};

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  window.getSelection()?.removeAllRanges();
  await act(async () => root.unmount());
  host.remove();
});

function button(label: string) {
  return [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!;
}

async function click(node: HTMLElement) {
  expect(node).toBeTruthy();
  await act(async () => node.click());
}

async function edit(front: string, fields: Partial<StudyCard> = {}) {
  const card: StudyCard = { ...db.cards[0], cardType: 'basic', front, back: '', ...fields };
  const save = vi.fn();
  const error = vi.fn();
  await act(async () => root.render(
    <CardEditorStudio
      db={db} editingCard={card} onSaveCard={save} onCancelEdit={noop}
      onImportMarkdownPack={noop} onImportBatchCards={noop} onNotifyError={error}
    />
  ));
  const textarea = host.querySelector<HTMLTextAreaElement>('#card-editor-front')!;
  async function cloze(text: string) {
    const start = textarea.value.indexOf(text);
    expect(start).toBeGreaterThanOrEqual(0);
    textarea.setSelectionRange(start, start + text.length);
    await click(button('一键挖空'));
  }
  return { save, error, cloze, textarea };
}

describe('Markdown in the card editor', () => {
  it('keeps a selected denominator in its TeX group and previews the actual answer', async () => {
    const { cloze, save } = await edit('$$110\\times\\frac{8}{1+8+2}$$');
    await cloze('1+8+2');
    const preview = host.querySelector<HTMLElement>('.dmplan-prose')!;
    expect(preview.querySelector('.mfrac')).toBeTruthy();
    expect(preview.querySelector('.katex-error')).toBeNull();
    expect(preview.innerHTML).not.toContain('1+8+2');
    await click(button('预览揭晓态'));
    expect(preview.querySelector('.mfrac')?.textContent).toContain('1+8+2');
    expect(preview.textContent).not.toContain('c1::');
    await click(button('保存卡片修改'));
    expect(renderRichMarkdown(save.mock.calls[0][0].front).clozes[0].answer).toBe('1+8+2');
  });

  it('preserves a C++ scoped name and lets users reveal individual answers in preview', async () => {
    const { cloze } = await edit('使用 std::vector 和 {{c1::列表}}');
    await cloze('std::vector');
    const preview = host.querySelector<HTMLElement>('.dmplan-prose')!;
    expect(preview.textContent).not.toContain('vector');
    await click(preview.querySelector<HTMLElement>('.dmplan-cloze.is-masked')!);
    expect(preview.querySelector('.is-revealed')?.textContent).toBe('std::vector');
    expect(preview.querySelectorAll('.is-masked')).toHaveLength(1);
    await click(button('预览揭晓态'));
    await click(button('预览遮蔽态'));
    expect(preview.querySelectorAll('.is-masked')).toHaveLength(2);
  });

  it('wraps a complete inline code span and leaves literal fenced examples alone', async () => {
    const source = '先执行 `npm install`\n\n```js\n{{c9::example}}\n```';
    const { cloze, textarea, error } = await edit(source);
    await cloze('example');
    await cloze('install');
    expect(error).toHaveBeenCalledTimes(2);
    expect(textarea.value).toBe(source);
    await cloze('npm install');
    expect(textarea.value).toContain('{{c1::`npm install`}}');
    await click(button('预览揭晓态'));
    expect(host.querySelector('.is-revealed code')?.textContent).toBe('npm install');
  });

  it('refuses a second cloze inside an existing one without rewriting the source', async () => {
    const source = '题目 {{c1::原答案}} 和 $x^2$';
    const { cloze, textarea, error } = await edit(source);
    await cloze('原答案');
    await cloze('x^2$');
    expect(error).toHaveBeenCalledTimes(2);
    expect(textarea.value).toBe(source);
  });

  it('round-trips indented code, notes, annotations and the source section on save', async () => {
    const fields = {
      front: '    first\n    second', back: '    line', sourceDocId: 'doc', sourceSectionId: 'sec',
      passageNote: '我的 **笔记** 与 $x$',
      highlights: [{ id: 'first', color: 'amber' as const, quote: 'first' }],
    };
    const { save } = await edit(fields.front, { ...fields, cardType: 'passage' });
    await click(button('保存卡片修改'));
    expect(save).toHaveBeenCalledWith(expect.objectContaining(fields), true);
  });
});

function select(node: Node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

describe('Making cards from selected Markdown', () => {
  it('converts a full fraction from the reading pane without changing its highlight anchor', async () => {
    const data = createEmptyDatabase();
    const pack = parseMarkdownToStudyPack({ deckId: 'math', markdown: '## 数学\n\n$\\frac{1}{2}$' });
    data.documents = [pack.document];
    let saved = data;
    await act(async () => root.render(
      <ReaderWorkspace
        db={data} initialDocId={pack.document.id} onSelectDoc={noop} onOpenImporter={noop}
        setDb={(fn) => { saved = (typeof fn === 'function' ? fn(saved) : fn)!; }}
        onStartSession={noop} onExportText={async () => {}} showToast={noop}
      />
    ));
    const pane = host.querySelector<HTMLElement>('[data-testid="reader-section-pane"]')!;
    const formula = pane.querySelector<HTMLElement>('.katex-html')!;
    const selection = select(formula);
    const original = extractSelectionAnchorFromRoot(pane, selection)!;
    await act(async () => pane.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })));
    await click(document.querySelector<HTMLElement>('[data-testid="hl-extract-cloze-btn"]')!);
    expect(saved.cards).toHaveLength(1);
    expect(saved.cards[0].front).toContain('\\frac{1}{2}');
    expect(renderRichMarkdown(saved.cards[0].front).html).not.toContain('mfrac');
    expect(renderRichMarkdown(saved.cards[0].front, { revealAllCloze: true }).html).toContain('mfrac');
    const [hl] = saved.documents[0].sections[0].highlights;
    expect(hl.quote).toBe(original.quote);
    expect(hl.mathAnchor).toEqual(original.mathAnchor);
    expect(hl).not.toHaveProperty('cardMarkdown');
    applyPassageHighlights(pane, [hl]);
    expect(cardMarkdownFromHighlight(pane, hl.id)).toContain('\\frac{1}{2}');
  });

  it('keeps revealed text and superscripts, blocks masked answers, and ignores nested titles', () => {
    const md = '## 第一节\n\n## 第二节\n\n> ### 引用\n\n太阳{{c1::东}}升{{c2::西}}落，$x^2$';
    for (const revealAllCloze of [false, true]) {
      host.innerHTML = renderRichMarkdown(md, { revealAllCloze }).html;
      const anchor = extractSelectionAnchorFromRoot(host, select(host.querySelector('p')!))!;
      expect(anchor.headingIndex).toBe(1);
      if (revealAllCloze) {
        expect(anchor.cardMarkdown).toContain('太阳东升西落');
        expect(anchor.cardMarkdown).toContain('x^2');
      } else {
        expect(anchor.cardMarkdown).toBeNull();
      }
    }
  });

  it('reuses the original TeX and literal code when converting an existing mixed highlight', () => {
    const md = '示例 `[内容](url)`、$x^2$ 及 $\\frac{8}{{{c1::1+8+2}}}$。';
    host.innerHTML = renderRichMarkdown(md, { revealAllCloze: true }).html;
    const anchor = extractSelectionAnchorFromRoot(host, select(host.querySelector('p')!))!;
    applyPassageHighlights(host, [{ ...anchor, id: 'mixed', color: 'amber', note: '注释' }]);
    const source = cardMarkdownFromHighlight(host, 'mixed')!;
    expect(source).not.toContain('c1::');
    expect(source).not.toContain('注');
    const front = `{{c1::${source}::摘录}}`;
    expect(renderRichMarkdown(front).html).not.toContain('1+8+2');
    const output = document.createElement('div');
    output.innerHTML = renderRichMarkdown(front, { revealAllCloze: true }).html;
    expect(output.querySelector('code')?.textContent).toBe('[内容](url)');
    expect(output.querySelectorAll('.katex-html')).toHaveLength(2);
    expect(output.querySelector('.mfrac')?.textContent).toContain('1+8+2');
  });

  it('lets a partial formula be annotated without silently turning its glyphs into an answer', async () => {
    const card: StudyCard = { ...db.cards[0], cardType: 'passage', front: '$\\frac{123}{456}$' };
    const error = vi.fn();
    const onAdd = vi.fn();
    await act(async () => root.render(
      <StudySessionModal
        db={{ ...db, cards: [card] }} initialQueue={[card]} mode="passage" deckTitle="算术"
        onRateCard={vi.fn()} onUndoLastRating={noop} onToggleStar={noop} onMasterCard={noop}
        onQuickExtractCard={noop} onAddPassageHighlight={onAdd} onNotifyError={error}
        onRecordFocusMinutes={noop} onClose={noop}
      />
    ));
    const numerator = [...host.querySelectorAll<HTMLElement>('.katex-html span')]
      .find((el) => el.textContent === '123')!;
    select(numerator);
    await act(async () => numerator.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })));
    await click(document.querySelector<HTMLElement>('[data-testid="hl-extract-cloze-btn"]')!);
    expect(onAdd).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('完整公式'));
    await click(document.querySelector<HTMLElement>('[data-testid="hl-color-btn-amber"]')!);
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ quote: '123', color: 'amber' }));
  });
});
