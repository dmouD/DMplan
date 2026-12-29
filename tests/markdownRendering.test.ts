import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { RichContent } from '../src/components/RichContent';
import { extractClozeItems, renderRichMarkdown, type RenderMarkdownOptions } from '../src/core/markdown';
import { markdownCodeRanges, maskMarkdownCode } from '../src/core/markdownSyntax';
import { parseMarkdownToStudyPack } from '../src/core/importer';

function render(source: string, options?: RenderMarkdownOptions) {
  const result = renderRichMarkdown(source, options);
  const root = document.createElement('div');
  root.innerHTML = result.html;
  return { root, ...result };
}

describe('Math groups and hidden answers', () => {
  it.each(['{{c3::1+8+2}}', '{{c3::1+8+2::帧长}}', '{{{c3::1+8+2::帧长}}}', '{ {{c3::1+8+2::帧长}} }'])(
    'keeps the denominator of the 110 bps card in both states for %s', (denominator) => {
      const md = [
        '### 专项挖空：串行异步通信起止帧与有效传输率计算',
        '1 位 {{c1::低::起始位电平极性}} 起始位、8 位数据位和 2 位 {{c2::高::终止位电平极性}} 终止位，波特率 110 bps。',
        String.raw`$$R_{\text{有效}\,} = 110 \times \frac{8}${denominator} = 80\text{ bps}$$`,
      ].join('\n\n');
      const { generatedCards: [card] } = parseMarkdownToStudyPack({ markdown: md, deckId: '通信' });
      const masked = render(card.front);
      expect(masked.clozes.map((item) => item.groupIndex)).toEqual([1, 2, 3]);
      const answer = masked.clozes.find((item) => item.groupIndex === 3)!;
      expect(masked.clozes).toHaveLength(3);
      expect(answer.answer).toBe('1+8+2');
      expect(masked.root.querySelector('.katex-error')).toBeNull();
      expect(masked.root.querySelector('.mfrac .boxpad')?.textContent).toContain(denominator.includes('帧长') ? '帧长' : '填空');
      expect(masked.html).not.toContain('1+8+2');
      expect(masked.root.querySelector('[data-dmplan-tex]')).toBeNull();
      const partial = render(card.front, { revealedClozeKeys: new Set([answer.key]) });
      expect(partial.root.querySelectorAll('.is-masked')).toHaveLength(2);
      expect(partial.root.querySelector('.mfrac')?.textContent).toContain('1+8+2');
      expect(partial.root.querySelector('.katex-error')).toBeNull();
      const revealed = render(card.front, { revealAllCloze: true });
      expect(revealed.root.querySelector('.katex-error, .has-masked-cloze, .is-masked')).toBeNull();
      expect(revealed.root.querySelector('[data-dmplan-tex]')?.getAttribute('data-dmplan-tex')).toContain('1+8+2');
      expect(revealed.html).not.toContain('c3::');
    }
  );

  it('recognizes ordinary TeX groups, escaped dollar signs and grouped blanks', () => {
    const source = String.raw`$\frac{{x+1}}{y}$，$a^{{n+1}}$，$\text{\$10}$，$x^{{c1::2::指数}}$，$a_{{c2::k}}$`;
    const result = render(source);
    expect(result.clozes.map((x) => x.answer)).toEqual(['2', 'k']);
    expect(extractClozeItems(source)).toEqual(result.clozes);
    expect(result.root.querySelectorAll('.katex')).toHaveLength(5);
    expect(result.root.querySelector('.katex-error')).toBeNull();
    expect(render(source, { revealAllCloze: true }).root.querySelector('.katex-error')).toBeNull();
  });

  it('preserves shorthand answers after an equals sign and hinted blanks inside formulas', () => {
    const md = String.raw`$x={{11}}$ 与 $\frac{8}{{11::帧长}}$`;
    const masked = render(md);
    expect(masked.clozes.map((item) => item.answer)).toEqual(['11', '11']);
    expect(masked.root.querySelector('.mfrac .boxpad')?.textContent).toContain('帧长');
    expect(render(md, { revealAllCloze: true }).root.querySelector('.katex-error')).toBeNull();
  });

  it('keeps adjacent inline equations from swallowing a later table and display equation', () => {
    const md = [
      '相邻两项 $x_1$$x_2$ 相乘。', '',
      '| 模式 | 结果 |', '| --- | --- |', '| 比值 | $x_1/x_2$ |', '',
      '$$R=\\frac{8}{{c1::11::总长}}$$',
    ].join('\n');
    for (const revealAllCloze of [false, true]) {
      const { root, clozes } = render(md, { revealAllCloze });
      expect(root.querySelector('.katex-error')).toBeNull();
      expect(root.querySelectorAll('p .dmplan-math-inline')).toHaveLength(2);
      expect(root.querySelector('td .dmplan-math-inline')).toBeTruthy();
      expect(root.querySelector('.dmplan-math-block .mfrac')).toBeTruthy();
      expect(clozes.map((item) => item.answer)).toEqual(['11']);
    }
  });

  it('handles runs of inline equations without stealing a display opener after a price', () => {
    const { root } = render('价格 $5，计算式$$x=5$$。另有 $a$$b$$\\text{\\$5}$。');
    expect(root.textContent).toContain('价格 $5，计算式');
    expect(root.querySelector('.dmplan-math-block')?.getAttribute('data-dmplan-tex')).toBe('x=5');
    expect([...root.querySelectorAll('.dmplan-math-inline')].map((el) => el.getAttribute('data-dmplan-tex')))
      .toEqual(['a', 'b', '\\text{\\$5}']);
    expect(root.querySelector('.katex-error')).toBeNull();
  });

  it('uses a separate clickable target for each blank even when a fraction reverses DOM order', () => {
    const md = String.raw`$$\frac{{{c1::314::分子}}}{{{c2::256::分母}}}$$`;
    const onToggleClozeKey = vi.fn();
    const host = document.createElement('div');
    const pane = createRoot(host);
    try {
      flushSync(() => pane.render(createElement(RichContent, { markdown: md, onToggleClozeKey })));
      const keys = Array.from(host.querySelectorAll<HTMLElement>('[data-cloze-key]'));
      expect(keys).toHaveLength(2);
      keys.find((el) => el.textContent?.includes('分母'))!.click();
      expect(onToggleClozeKey).toHaveBeenCalledWith('c2-1');
      const partial = render(md, { revealedClozeKeys: new Set(['c2-1']) });
      expect(partial.root.querySelector('.katex-error')).toBeNull();
      expect(partial.root.querySelector('.mfrac')?.textContent).toContain('256');
      expect(partial.html).not.toContain('314');
      expect(partial.root.querySelector('[data-dmplan-tex]')).toBeNull();
    } finally {
      pane.unmount();
    }
  });

  it('keeps outline text readable and stable without the answer in its title or id', () => {
    const md = '# A & B · `vector<int>` · $x={{c1::12345::结果}}$';
    const masked = render(md);
    expect(masked.toc[0].text).toBe('A & B · vector<int> · x=[填空]');
    expect(masked.html).not.toContain('12345');
    expect(render(md, { revealAllCloze: true }).toc).toEqual(masked.toc);
  });
});

describe('Markdown blocks in cards and books', () => {
  it.each([
    ['$$\\frac{8}{{c1::11::总长}}$$', '.dmplan-math-block .mfrac'],
    ['\\[\na=b\n\\]', '.dmplan-math-block .katex'],
    ['```js\nconst a = 1;\n```', '.dmplan-codeblock pre code'],
  ])('ends a table before a standalone block without a blank line (%s)', (block, selector) => {
    const md = ['| 参数 | 数值 |', '| --- | --- |', '| 速率 | $$a=b$$ |', block, '后续正文'].join('\n');
    for (const revealAllCloze of [false, true]) {
      const { root } = render(md, { revealAllCloze });
      expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
      expect(root.querySelector('td .dmplan-math-block')).toBeTruthy();
      expect(root.querySelector(':scope > ' + selector)).toBeTruthy();
      expect(root.lastElementChild?.outerHTML).toBe('<p>后续正文</p>');
      expect(root.querySelector('.katex-error, p:empty')).toBeNull();
    }
  });

  it('keeps standalone equations before horizontal rules in the imported card body', () => {
    const body = ['推导', '$$', 'R=\\frac{8}{{c1::11::总长}}', '$$', '---', '解析'].join('\n');
    const md = ['## 速率', '', body, '', '补充 $x$', '---', '后续正文'].join('\n');
    const { document, generatedCards } = parseMarkdownToStudyPack({ markdown: md, deckId: '通信' });
    expect(document.markdown).toBe(md);
    expect(document.sections.map((sec) => [sec.heading, sec.content])).toEqual([
      ['速率', body], ['补充 $x$', '后续正文'],
    ]);
    expect(generatedCards.map((card) => card.cardType)).toEqual(['cloze']);
    expect(generatedCards[0].front).toContain(body);
    const { root, toc } = render(md);
    expect(toc.map((item) => item.text)).toEqual(['速率', '补充 x']);
    expect(root.querySelector('.dmplan-math-block + hr')).toBeTruthy();
    expect(root.querySelector('.mfrac .boxpad')?.textContent).toContain('总长');
  });

  it('keeps block boundaries in a quoted table, without exposing comments or parsing code examples', () => {
    const md = [
      '<!--', '$$hidden$$', '-->', '',
      '> [!NOTE]', '> | 项 | 数值 |', '> | --- | --- |', '> | a | $1$ |',
      '> $$', '> a=1', '> $$', '> 说明', '',
      '```md', '$$example$$', '---', '```',
    ].join('\n');
    const { root } = render(md);
    const note = root.querySelector('.dmplan-callout-note')!;
    expect(note.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(note.querySelector('.dmplan-table-scroll + .dmplan-math-block')?.getAttribute('data-dmplan-tex')).toBe('a=1');
    expect(note.lastElementChild?.lastElementChild?.textContent).toBe('说明');
    expect(root.textContent).not.toContain('hidden');
    expect(root.textContent).not.toContain('-->');
    expect(root.querySelector('pre code')?.textContent).toBe('$$example$$\n---');
  });

  it('ignores draft clozes and unmatched math markers in hidden comments', () => {
    const md = [
      '<!-- {{c8::旧答案}} 移除前的公式起始符 $$ -->', '',
      '## 新题', '', '$$R=\\frac{8}{{c1::11::总长}}$$', '', '正文 {{c2::80}}',
      '', '`<!-- {{c3::示例}} -->`',
    ].join('\n');
    const { root, clozes } = render(md);
    expect(clozes.map((item) => item.answer)).toEqual(['11', '80']);
    expect(extractClozeItems(md)).toEqual(clozes);
    expect(root.querySelector('.mfrac .boxpad')?.textContent).toContain('总长');
    expect(root.querySelector('code')?.textContent).toBe('<!-- {{c3::示例}} -->');
    for (const { key } of clozes) expect(root.querySelector('[data-cloze-key="' + key + '"]')).toBeTruthy();
  });

  it('keeps pipes, formulas and clozes in the intended table row in both states', () => {
    const md = [
      '| 参数 | 表达式 | 数据 |',
      '| :-- | :--: | --: |',
      '| `a|b` | $|x|$ | 1 |',
      '| 速率 | $$110\\times\\frac{8}{{{c1::11::总长}}}$$ | 80 bps |',
      '| 范围 | {{c2::A|B::选项}} | 第一行<br>第二行 |',
    ].join('\n');
    for (const revealAllCloze of [false, true]) {
      const { root } = render(md, { revealAllCloze });
      const rows = root.querySelectorAll<HTMLTableRowElement>('.dmplan-table-scroll tbody tr');
      expect(rows).toHaveLength(3);
      for (const row of rows) expect([...row.cells].map((el) => el.getAttribute('align'))).toEqual(['left', 'center', 'right']);
      expect(rows[0].querySelector('code')?.textContent).toBe('a|b');
      expect(rows[1].querySelector('.mfrac')).toBeTruthy();
      expect(rows[2].querySelector('br')).toBeTruthy();
      expect(rows[2].cells[1].textContent).toBe(revealAllCloze ? 'A|B' : '[选项]');
      expect(root.querySelector('.katex-error')).toBeNull();
    }
  });

  it('removes the GFM escape of code pipes only inside table cells', () => {
    const code = '`a\\|b`';
    const { root } = render(['| 示例 | 结果 |', '| --- | --- |', `| ${code} | A\\|B |`, '', code].join('\n'));
    expect(root.querySelector('td code')?.textContent).toBe('a|b');
    expect(root.querySelector('td:last-child')?.textContent).toBe('A|B');
    expect(root.querySelector('p code')?.textContent).toBe('a\\|b');
  });

  it('preserves the list, callout, quoted code and the heading immediately below', () => {
    const md = [
      '1. 第一步', '   $$x=1$$', '2. 第二步', '',
      '> [!NOTE]', '> $$', '> y=2', '> $$', '> 后文',
      '# 标题', '**加粗**', '',
      '> ```py', '> print(1)', '> ```', '',
      '> [!TIP] **自定义**', '> 测试',
    ].join('\r\n');
    const { root, toc } = render(md);
    expect(root.querySelectorAll('ol')).toHaveLength(1);
    expect(root.querySelectorAll('ol li')).toHaveLength(2);
    expect(root.querySelector('ol li .dmplan-math-block')).toBeTruthy();
    expect(root.querySelector('.dmplan-callout-note .katex-html')?.textContent).not.toContain('>');
    expect(root.querySelector('.dmplan-callout-note')?.textContent).toContain('后文');
    expect(toc[0].text).toBe('标题');
    expect(root.querySelector('strong')?.textContent).toBe('加粗');
    expect(root.querySelector('blockquote pre code')?.textContent).toBe('print(1)');
    expect(root.querySelector('.dmplan-callout-tip .dmplan-callout-title')?.textContent).toBe('自定义');
  });

  it('protects code with variable delimiters, indentation and escaped openers', () => {
    const code = 'print("$x$ {{value}}")';
    const md = [
      '~~~python', code, '~~~', '',
      '````md', '```js', code, '```', '````', '',
      '    ' + code, '', '``fn(`expr`)``', '', '\\`字面量\\` {{c1::`npm install`::命令}}',
    ].join('\n');
    const { root, clozes } = render(md, { revealAllCloze: true });
    expect(root.querySelectorAll('pre code')).toHaveLength(3);
    expect(root.querySelectorAll('pre code')[1].textContent).toBe('```js\n' + code + '\n```');
    expect(root.querySelector('pre .katex, pre [data-cloze-key]')).toBeNull();
    expect(root.querySelector('.dmplan-inline-code')?.textContent).toBe('fn(`expr`)');
    expect(clozes).toHaveLength(1);
    expect(clozes[0].answer).toBe('`npm install`');
    expect(extractClozeItems(md)[0].answer).toBe('`npm install`');
    expect(extractClozeItems('{{c1::$x$::变量}}')[0].answer).toBe('$x$');
    expect(maskMarkdownCode(md)).toHaveLength(md.length);
    expect(markdownCodeRanges('`x`\r\n~~~js\r\nfoo\r\n~~~').map((x) => x.kind)).toEqual(['inline', 'fence']);
  });

  it('keeps indented examples after headings or in quotes and avoids empty block paragraphs', () => {
    const code = 'print("$x$ {{name}}")';
    const md = ['## 示例', '    ' + code, '', '>     ' + code, '>     next()', '', '$$a=b$$'].join('\n');
    const { root, clozes } = render(md);
    expect(root.querySelector('pre code')?.textContent).toBe(code);
    expect(root.querySelector('blockquote pre code')?.textContent).toBe(code + '\nnext()');
    expect(clozes).toHaveLength(0);
    expect(root.querySelectorAll('.katex')).toHaveLength(1);
    expect(root.querySelector('p:empty')).toBeNull();
  });

  it('keeps technical text, quantities and math ranges outside deletion spans', () => {
    const { root } = render('CPU**（中央处理器）**的功能，GPU**（图形处理器）**的功能。2.5kW~4kW、3kW~5kW。$a$~$b$ 与 $c$~$d$。~~删去~~');
    expect([...root.querySelectorAll('strong')].map((x) => x.textContent)).toEqual(['（中央处理器）', '（图形处理器）']);
    expect([...root.querySelectorAll('del')].map((x) => x.textContent)).toEqual(['删去']);
  });
});
