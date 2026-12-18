import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { RichContent } from '../src/components/RichContent';
import { applyPassageHighlights, unwrapExistingHighlights } from '../src/core/domHighlighter';
import { parseMarkdownToStudyPack } from '../src/core/importer';
import { renderRichMarkdown } from '../src/core/markdown';

describe('Markdown in Chinese study cards', () => {
  it('reuses plain fronts across reveal states without retaining oversized book markup', () => {
    const front = '无需挖空的公式 $a+b$';
    const first = renderRichMarkdown(front);
    expect(renderRichMarkdown(front, { revealAllCloze: true })).toBe(first);
    const book = '章节正文'.repeat(70_000);
    const rendered = renderRichMarkdown(book);
    expect(renderRichMarkdown(book) === rendered).toBe(false);
    expect(renderRichMarkdown(front)).toBe(first);
  });

  it('keeps imported card source intact and renders emphasis and numeric ranges', () => {
    const markdown = [
      '### 专项挖空',
      '',
      '执行阶段（步 6~7），随后在步 8~9 出现关键分叉。',
      '',
      '1. **网络操作系统（NOS）**的本质是资源共享，用户 {{c1::可感知::NOS用户感知特点}}。',
      '2. **分布式操作系统（DOS）**的本质是统一，用户 {{c2::不可感知::DOS用户感知特点}}。',
    ].join('\n');
    const { generatedCards } = parseMarkdownToStudyPack({ markdown, deckId: 'cs' });
    expect(generatedCards).toHaveLength(1);
    expect(generatedCards[0].front).toBe(markdown);
    const { html, clozes } = renderRichMarkdown(generatedCards[0].front);
    expect(html).toContain('执行阶段（步 6~7），随后在步 8~9 出现关键分叉。');
    expect(html).not.toContain('<del>');
    expect(html).toContain('<strong>网络操作系统（NOS）</strong>的本质');
    expect(html).toContain('<strong>分布式操作系统（DOS）</strong>的本质');
    expect(clozes).toHaveLength(2);
    expect(html).toContain('[NOS用户感知特点]');
  });

  it('uses the same rules inside headings, callouts and revealed answers', () => {
    const md = [
      '# 对比**“系统”**的区别',
      '',
      '> [!TIP]',
      '> 比较**（甲）**与**（乙）**的第 1~2 步和第 3~4 步。',
      '',
      '{{c1::**取数（Load）**的步 6~7 和 8~9::步骤}}',
    ].join('\n');
    const masked = renderRichMarkdown(md);
    expect(masked.toc[0].text).toBe('对比“系统”的区别');
    expect(masked.html).toContain('比较<strong>（甲）</strong>与<strong>（乙）</strong>的第 1~2 步和第 3~4 步。');
    expect(masked.html).not.toContain('取数');
    const revealed = renderRichMarkdown(md, { revealAllCloze: true });
    expect(revealed.html).toContain('<strong>取数（Load）</strong>的步 6~7 和 8~9');
  });

  it('retains intended deletion, escapes, code, links, and math', () => {
    const { html } = renderRichMarkdown([
      '~~删除~~ 6~7，8~9 ~划去~ ~~6~7 和 8~9~~',
      '',
      '\\*\\*原文（NOS）\\*\\*的 `**示例（DOS）**的 6~7 和 8~9`',
      '',
      '[链接](https://example.org/6~7/8~9) 与 $a~b~c$',
    ].join('\n'));
    expect(html).toContain('<del>删除</del> 6~7，8~9 <del>划去</del> <del>6~7 和 8~9</del>');
    expect(html).toContain('**原文（NOS）**的');
    expect(html).toContain('**示例（DOS）**的 6~7 和 8~9</code>');
    expect(html).toContain('href="https://example.org/6~7/8~9"');
    expect(html).toContain('class="katex"');
  });

  it('preserves percentages and negative ranges and closes bold before a Latin letter', () => {
    const { html } = renderRichMarkdown([
      '湿度 40%~60%，温度 20~25℃，-6~-3 和 -2~-1。',
      '用**“方法”**A，再用**正常**流程。',
      '~~删除~~ ~划去~ ~~40%~60% 和 -6~-3~~',
      '`用**“方法”**A，40%~60% 和 -6~-3`',
      '[参考](https://example.org/40~60/-6~-3) 与 $x~y$',
    ].join('\n\n'));
    expect(html).toContain('湿度 40%~60%，温度 20~25℃，-6~-3 和 -2~-1。');
    expect(html).toContain('用<strong>“方法”</strong>A，再用<strong>正常</strong>流程。');
    expect(html).toContain('<del>删除</del> <del>划去</del> <del>40%~60% 和 -6~-3</del>');
    expect(html).toContain('用**“方法”**A，40%~60% 和 -6~-3</code>');
    expect(html).toContain('href="https://example.org/40~60/-6~-3"');
    expect(html).toContain('class="katex"');
  });
});

describe('Highlights saved with the old Markdown delimiters', () => {
  function renderPassage(markdown: string) {
    const root = document.createElement('div');
    root.innerHTML = renderRichMarkdown(markdown).html;
    const legacyHtml = vi.fn(() => renderRichMarkdown(markdown, { legacyDelimiters: true }).html);
    const markedText = (id: string) =>
      Array.from(root.querySelectorAll(`mark[data-hl-id="${id}"]`), (mark) => mark.textContent).join('');
    return { root, legacyHtml, markedText };
  }

  it('makes the restored annotation clickable in a pre-rendered reading pane', () => {
    const host = document.createElement('div');
    const pane = createRoot(host);
    const markdown = '用**网络（NOS）**的示例。';
    const onClickHighlight = vi.fn();
    try {
      flushSync(() => pane.render(createElement(RichContent, {
        markdown,
        renderedHtml: renderRichMarkdown(markdown).html,
        highlights: [{ id: 'saved', quote: markdown, color: 'sky', note: '旧批注' }],
        onClickHighlight,
      })));
      host.querySelector<HTMLElement>('.dmplan-hl-note-dot')!.click();
      expect(onClickHighlight).toHaveBeenCalledWith('saved', expect.anything());
    } finally {
      pane.unmount();
    }
  });

  it('recovers both kinds of old quotes without editing them or re-rendering per annotation', () => {
    const bold = '**网络操作系统（NOS）**的本质是资源共享。';
    const steps = '执行阶段（步 6~7），随后在步 8~9 出现关键分叉。';
    const { root, legacyHtml, markedText } = renderPassage([bold, steps, '普通段落的划线'].join('\n\n'));
    const original = root.innerHTML;
    const old = Object.freeze({
      id: 'steps', color: 'amber' as const, quote: '执行阶段（步 67），随后在步 89 出现关键分叉。', note: '重点',
    });
    applyPassageHighlights(root, [
      { id: 'bold', quote: bold, color: 'sky' },
      old,
      { id: 'plain', quote: '普通段落的划线', color: 'rose' },
    ], false, legacyHtml);
    expect(legacyHtml).toHaveBeenCalledTimes(1);
    expect(markedText('bold')).toBe('网络操作系统（NOS）的本质是资源共享。');
    expect(markedText('steps')).toBe(steps);
    expect(markedText('plain')).toBe('普通段落的划线');
    expect(root.querySelector('.dmplan-hl-note-dot')?.getAttribute('title')).toBe('重点');
    unwrapExistingHighlights(root);
    expect(root.innerHTML).toBe(original);
  });

  it('uses context to separate a collapsed range from a real 67 and repeated passages', () => {
    const phrase = '**网络（NOS）**的定义。';
    const { root, legacyHtml, markedText } = renderPassage([
      '真实数量是67个。步骤范围是6~7，接下来8~9步。',
      '第一处：' + phrase,
      '第二处：' + phrase,
    ].join('\n\n'));
    applyPassageHighlights(root, [
      { id: 'literal', quote: '67', color: 'rose' },
      { id: 'range', quote: '67', prefix: '步骤范围是', suffix: '，接下来89步。', color: 'amber' },
      { id: 'second', quote: phrase, prefix: '第二处：', color: 'sky' },
      { id: 'unknown', quote: phrase, color: 'sky' },
    ], false, legacyHtml);
    expect(markedText('literal')).toBe('67');
    expect(markedText('range')).toBe('6~7');
    expect(markedText('second')).toBe('网络（NOS）的定义。');
    expect(root.querySelector('mark[data-hl-id="second"]')?.closest('p')?.textContent).toContain('第二处');
    expect(markedText('unknown')).toBe('');
  });

  it('keeps exact text fast and never invents a range from digits or code', () => {
    const plain = renderPassage('这里只有真实的 67。');
    applyPassageHighlights(plain.root, [{ id: 'real', quote: '67', color: 'sky' }], false, plain.legacyHtml);
    expect(plain.markedText('real')).toBe('67');
    expect(plain.legacyHtml).not.toHaveBeenCalled();

    const { root, legacyHtml } = renderPassage('6~7 和 8~9。\n\n`代码 1~2 和 3~4`');
    applyPassageHighlights(root, [
      { id: 'unknown', quote: '67', color: 'amber' },
      { id: 'code', quote: '代码 12 和 34', color: 'rose' },
    ], false, legacyHtml);
    expect(root.querySelector('mark')).toBeNull();
  });
});
