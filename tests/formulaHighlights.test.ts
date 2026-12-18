import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RichContent } from '../src/components/RichContent';
import {
  applyPassageHighlights,
  extractSelectionAnchorFromRoot,
  unwrapExistingHighlights,
} from '../src/core/domHighlighter';
import { renderRichMarkdown } from '../src/core/markdown';
import type { PassageHighlight } from '../src/types/models';

const cpu = [
  '设某程序包含指令条数为 $\\mathrm{IC}$ ，平均每条指令消耗的时钟周期数为 $\\mathrm{CPI}$，CPU 主频为 $f$（时钟周期 $T_c=1/f$），则该程序的 CPU 执行时间核心公式为：',
  '$$\\mathrm{CPU}\\text{ 执行时间} = {{c1::\\frac{\\mathrm{IC}\\times\\mathrm{CPI}}{f}::核心公式}}$$',
].join('\n\n');

// Select only the visible glyphs, never KaTeX's duplicate MathML or TeX source.
function displayIc(root: HTMLElement, index: number, block = 0) {
  const formula = root.querySelectorAll('.katex-display .katex-html')[block];
  const walker = document.createTreeWalker(formula, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue === 'IC' && index-- === 0) return node;
  }
  throw new Error('Expected visible IC in the display formula');
}

function annotate(root: HTMLElement, index: number, id: string, block = 0): PassageHighlight {
  const range = document.createRange();
  range.selectNodeContents(displayIc(root, index, block));
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const { rect, headingHint, ...anchor } = extractSelectionAnchorFromRoot(root, selection)!;
  selection.removeAllRanges();
  expect(anchor.quote).toBe('IC');
  return { ...anchor, id, color: 'emerald', note: '指令条数' };
}

describe('Annotations on rendered KaTeX formulas', () => {
  let host: HTMLElement;
  beforeEach(() => { host = document.body.appendChild(document.createElement('div')); });
  afterEach(() => { host.remove(); });

  it('keeps a saved note on the revealed numerator and off the inline IC when masked', () => {
    const pane = createRoot(host);
    const onClickHighlight = vi.fn();
    const render = (revealAllCloze: boolean, highlights: PassageHighlight[] = []) => {
      flushSync(() => pane.render(createElement(RichContent, {
        markdown: cpu, revealAllCloze, highlights, onClickHighlight,
      })));
      return host.querySelector<HTMLElement>('.dmplan-prose')!;
    };
    try {
      const saved = JSON.parse(JSON.stringify(annotate(render(true), 0, 'numerator')));
      const masked = render(false, [saved]);
      expect(masked.querySelector('[data-hl-id]')).toBeNull();
      const revealed = render(true, [saved]);
      expect(revealed.querySelectorAll('mark[data-hl-id]')).toHaveLength(1);
      const mark = revealed.querySelector<HTMLElement>('.katex-html .mfrac mark')!;
      expect(mark.textContent).toBe('IC');
      mark.click();
      expect(onClickHighlight).toHaveBeenCalledWith('numerator', expect.anything());
      expect(render(false, [saved]).querySelector('[data-hl-id]')).toBeNull();
    } finally {
      pane.unmount();
    }
  });

  it('distinguishes repeated IC terms with a note badge already present and unwraps cleanly', () => {
    host.innerHTML = renderRichMarkdown('$$\\mathrm{IC}+\\mathrm{IC}+\\mathrm{IC}$$').html;
    const original = host.innerHTML;
    const markIds = () => [0, 1, 2].map((i) =>
      displayIc(host, i).parentElement?.closest('mark')?.getAttribute('data-hl-id')
    );
    const second = annotate(host, 1, 'second');
    applyPassageHighlights(host, [second]);
    expect(markIds()).toEqual([undefined, 'second', undefined]);
    expect(host.querySelector('.dmplan-hl-note-dot')).toBeTruthy();
    const third = annotate(host, 2, 'third');
    applyPassageHighlights(host, [second, third]);
    expect(markIds()).toEqual([undefined, 'second', 'third']);
    expect(host.querySelectorAll('.dmplan-hl-note-dot')).toHaveLength(2);
    unwrapExistingHighlights(host);
    expect(host.innerHTML).toBe(original);
  });

  it('keeps the selected occurrence when an identical formula is still hidden', () => {
    const formula = '$$a={{c1::\\mathrm{IC}::变量}}$$';
    const markdown = [formula, formula].join('\n\n');
    host.innerHTML = renderRichMarkdown(markdown, { revealedClozeKeys: new Set(['c1-1']) }).html;
    const note = annotate(host, 0, 'second', 1);
    host.innerHTML = renderRichMarkdown(markdown, { revealAllCloze: true }).html;
    applyPassageHighlights(host, [note]);
    const blocks = host.querySelectorAll('.katex-display');
    expect(blocks[0].querySelector('mark')).toBeNull();
    expect(blocks[1].querySelector('mark')?.textContent).toBe('IC');
    host.innerHTML = renderRichMarkdown(markdown, { revealedClozeKeys: new Set(['c1-0']) }).html;
    applyPassageHighlights(host, [note]);
    expect(host.querySelector('mark')).toBeNull();
  });

  it('keeps overlapping marks on a single text node independent of insertion order', () => {
    const original = '<p>0123456789</p>';
    host.innerHTML = original;
    const notes: PassageHighlight[] = [
      { id: 'a', color: 'emerald', quote: '12345' },
      { id: 'b', color: 'amber', quote: '345678' },
      { id: 'c', color: 'rose', quote: '6789' },
    ];
    for (const order of [notes, [...notes].reverse()]) {
      applyPassageHighlights(host, order);
      for (const { id, quote } of notes) {
        const parts = host.querySelectorAll(`mark[data-hl-id="${id}"]`);
        expect(Array.from(parts, (n) => n.textContent).join('')).toBe(quote);
      }
      unwrapExistingHighlights(host);
      expect(host.innerHTML).toBe(original);
    }
  });

  it('recovers a pre-fix formula note using the original browser selection context', () => {
    // Edge stores the denominator before the numerator in the DOM text stream.
    const note = Object.freeze({
      id: 'legacy', color: 'emerald' as const, quote: 'IC', note: '指令条数',
      prefix: '序的 CPU 执行时间核心公式为：\nCPU\u00a0执行时间=f',
      suffix: '×CPI\u200b\u200b\n',
    });
    const pane = createRoot(host);
    try {
      for (const revealAllCloze of [false, true, false]) {
        flushSync(() => pane.render(createElement(RichContent, {
          markdown: cpu, revealAllCloze, highlights: [note],
        })));
        expect(host.querySelector('mark')?.textContent).toBe(revealAllCloze ? 'IC' : undefined);
        expect(host.querySelector('.dmplan-math-inline mark')).toBeNull();
      }
    } finally {
      pane.unmount();
    }
  });
});
