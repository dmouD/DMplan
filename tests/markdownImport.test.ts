import { describe, expect, it } from 'vitest';
import { normalizeMdxToMarkdown, parseBrowserFileToBook } from '../src/core/bookParsers';
import { parseDelimitedCards, parseMarkdownToStudyPack, planHierarchicalImport } from '../src/core/importer';
import { renderRichMarkdown } from '../src/core/markdown';
import { rewriteCompanionImages } from '../src/core/markdownImport';

function pack(markdown: string, fileName = '讲义.md') {
  return parseMarkdownToStudyPack({ markdown, fileName, deckId: 'd' });
}

function render(markdown: string) {
  const root = document.createElement('div');
  root.innerHTML = renderRichMarkdown(markdown, { revealAllCloze: true }).html;
  return root;
}

describe('Markdown 章节与精读制卡', () => {
  it('仅按文档顶层标题分节，保留嵌套围栏、引用、注释与代码内容', () => {
    const body = [
      '~~~py', '# 注释', 'print("$x$")', '~~~', '',
      '````md', '```js', '# 示例', '```', '````', '',
      '<!--', '# 隐藏标题', '-->', '',
      '> ## 引文中的标题', '> 引用的正文',
    ].join('\n');
    const markdown = ['## 示例', body, '', '  ## 结尾 ##', '', '    print("ok")', '    print("more")'].join('\n');
    const doc = pack(markdown).document;
    expect(doc.title).toBe('讲义');
    expect(doc.markdown).toBe(markdown);
    expect(doc.sections.map((s) => s.heading)).toEqual(['示例', '结尾']);
    expect(doc.sections[0].content).toBe(body);
    expect(doc.sections[1].content).toBe('    print("ok")\n    print("more")');
    expect(render(doc.sections[1].content).querySelector('pre code')?.textContent)
      .toContain('print("ok")\nprint("more")');
  });

  it('保留水平线之间的普通正文，并按 Setext 标题分节', () => {
    const raw = '---\n\n引言\n\n第一段正文\n\n---\n\n末段';
    expect(pack(raw).document.markdown).toBe(raw);
    const intro = '---\n提示：请先读下文。\n这是正文。\n---\n\n末段';
    expect(pack(intro).document.markdown).toBe(intro);
    const setext = pack('课程名\n===\n\n概述\n\n第二讲\n---\n\n正文');
    expect(setext.document.title).toBe('课程名');
    expect(setext.document.sections.map((s) => s.heading)).toEqual(['课程名', '第二讲']);
  });

  it('识别 BOM、CRLF 和牌组元数据，保留开头第一行代码的缩进', () => {
    const raw = '\uFEFF---\r\ntitle: 题解\r\ndeck: 课程 / 章节\r\n---\r\n\r\n    x = 1\r\n    y = x';
    const imported = pack(raw);
    expect(imported.document.title).toBe('题解');
    expect(imported.declaredDeckPath).toBe('课程 / 章节');
    expect(imported.document.sections[0].content).toBe('    x = 1\n    y = x');
    const batch = planHierarchicalImport({
      items: [{ fileName: '题解.md', content: raw }], existingDecks: [], mountParentId: null,
    });
    expect(batch.allResultDecks.map((deck) => deck.name)).toEqual(['课程', '章节']);
    expect(pack('#deck: 题解\n    print(42)').document.markdown).toBe('    print(42)');
  });

  it('隐藏的标题不会占用书名，开篇注释不会生成空白阅读任务', () => {
    const raw = '---\ntitle: 正式书名\n---\n<!--\n# 初稿\n-->\n\n## 第一讲\n\n正文';
    const book = pack(raw).document;
    expect(book.markdown.startsWith('# 正式书名')).toBe(true);
    expect(book.sections.map((s) => s.heading)).toEqual(['第一讲']);
  });

  it('代码、注释和普通 TeX 嵌套花括号不会生成挖空或概念卡', () => {
    const sample = [
      '## 示例', '', '`{{name}}` 和 $\\frac{{1}}{{2}}$', '',
      '<!-- {{c1::注释}} -->', '', '~~~vue', '<p>{{ label }}</p>',
      '- **错误定义**：这是围栏里的代码示例。', '~~~', '',
      '- **有效定义**：真实定义保留 `code` 内容。',
    ].join('\n');
    const result = pack(sample);
    expect(result.generatedCards.map((c) => c.cardType)).toEqual(['passage', 'cloze']);
    expect(result.generatedCards[0].checkpoints).toHaveLength(1);
    expect(result.generatedCards[0].checkpoints?.[0]).toContain('有效定义');
    expect(result.generatedCards[1].front).toContain('真实定义保留 `code` 内容');
    expect(pack(sample + '\n\n$y={{c1::x}}$').generatedCards.map((c) => c.cardType)).toEqual(['cloze']);
    expect(parseDelimitedCards({ content: '`{{name}}`\t模板\n{{c1::真题}}\t答案', deckId: 'd' })
      .map((c) => c.cardType)).toEqual(['basic', 'cloze']);
  });

  it('跨节引用链接和插图保留在长文复习卡中，不把文末定义单独制卡', () => {
    const prose = '[讲义][ref] 与 ![图][图例] 使用文末定义。' + '同一份文档的正文。'.repeat(4);
    const source = [
      '## 课程', '', prose, '', '## 引用', '',
      '[ref]: https://example.test/notes "课件"',
      '[图例]: https://example.test/figure.png',
      '[无关]: https://example.test/other',
    ].join('\n');
    const result = pack(source);
    expect(result.document.sections).toHaveLength(1);
    expect(result.document.sections[0].content).toBe(prose);
    expect(result.generatedCards).toHaveLength(1);
    const front = result.generatedCards[0].front;
    expect(front).not.toContain('[无关]:');
    const el = render(front);
    expect(el.querySelector('a')?.getAttribute('href')).toBe('https://example.test/notes');
    expect(el.querySelector('img')?.getAttribute('src')).toBe('https://example.test/figure.png');
  });
});

describe('MDX 正文与伴随图片', () => {
  it('不转换行内 JSX 示例，不删除泛型，也不误删散文中的 import 和 from', () => {
    const example = '示例 `Array<T>` 和 ``<Image src="a.png" />`` 以及 `<Card>`。';
    expect(pack(example).document.markdown).toBe(example);
    expect(pack(example, '讲义.mdx').document.markdown).toBe(example);
    const prose = 'import numpy as np\n\n这里是一段正文。\n\nfrom "archive"';
    expect(pack(prose).document.markdown).toBe(prose);
    const html = '<details>\n<summary>说明</summary>\n\n正文\n\n</details>';
    expect(pack(html).document.markdown).toBe(html);
  });

  it('MDX 提示框中的整段围栏都留在引用内，后续章节正常分节', () => {
    const source = [
      'import {', '  Note,', '} from "ui";',
      '## 代码', '', '<Note title="提示">', '```py', '# 注释', 'print("ok")', '```',
      '</Note>', '', '## 结尾', '正文',
    ].join('\n');
    const normalized = normalizeMdxToMarkdown(source, '讲义.mdx').markdown;
    expect(normalized).not.toContain('from "ui"');
    expect(normalized).toContain('> ```py\n> # 注释\n> print("ok")\n> ```');
    const doc = pack(normalized, '讲义.mdx').document;
    expect(doc.sections.map((s) => s.heading)).toEqual(['代码', '结尾']);
    const callout = render(doc.sections[0].content).querySelector('.dmplan-callout-note');
    expect(callout?.querySelector('.dmplan-callout-title')?.textContent).toBe('提示');
    expect(callout?.querySelector('pre code')?.textContent).toContain('# 注释');
  });

  it.each(['讲义.md', '讲义.mdx'])('本地插图使用 src，保留带比较符的说明，忽略 data-src (%s)', (name) => {
    const uri = 'dmplan-media://1234567890abcdef.svg';
    const tag = '<img data-src="missing.svg" alt="A > B" src="diagram.svg" title="示意图" />';
    const source = rewriteCompanionImages(tag, new Map([['diagram.svg', uri]]));
    const image = render(pack(source, name).document.markdown).querySelector('img');
    expect(image?.getAttribute('data-dmplan-media')).toBe('1234567890abcdef.svg');
    expect(image?.getAttribute('alt')).toBe('A > B');
    expect(image?.getAttribute('title')).toBe('示意图');
  });

  it('伴随图片支持空格、括号、百分号、标题、引用式图片与 JSX，仅重写本地正文', async () => {
    const uri = 'dmplan-media://1234567890abcdef.svg';
    const files = new Map([['图 (1).svg', uri], ['20%.svg', uri], ['a.svg', uri]]);
    const source = [
      '![a](<图 (1).svg> "标题")', '![b](图%20(1).svg)', '![c](20%.svg)',
      '![d](missing%.svg)', '![e](https://example.test/a.svg)', '![f][ID]', '',
      '<Image src={"a.svg"} alt="g" />', '', '<img src="a.svg" alt="h" />',
      '', '<Image src={`a.svg`} alt="j" />', '', '\\![字面量](a.svg)',
      '', '`![示例](a.svg)`', '', '~~~md', '![围栏](a.svg)', '~~~', '',
      '[id]: <图 (1).svg> "引用"',
    ].join('\n');
    const result = await parseBrowserFileToBook(new File([source], '讲义.mdx'), files);
    expect(result.markdown).toContain(`![a](${uri} "标题")`);
    for (const alt of ['b', 'c', 'g', 'h', 'j']) expect(result.markdown).toContain(`![${alt}](${uri})`);
    expect(result.markdown).toContain('\\![字面量](a.svg)');
    expect(result.markdown).toContain(`![f](${uri} "引用")`);
    expect(result.markdown).toContain('![d](missing%.svg)');
    expect(result.markdown).toContain('![e](https://example.test/a.svg)');
    expect(result.markdown).toContain('`![示例](a.svg)`');
    expect(result.markdown).toContain('~~~md\n![围栏](a.svg)\n~~~');
    expect(rewriteCompanionImages('![id][] ![id]\n\n[id]: a.svg', files))
      .toContain(`![id](${uri}) ![id](${uri})`);
  });
});
