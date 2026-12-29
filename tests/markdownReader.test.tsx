import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReaderStudio } from '../src/components/ReaderStudio';
import { parseMarkdownToStudyPack } from '../src/core/importer';
import { createEmptyDatabase } from '../src/core/seedData';

describe('Markdown 阅读与全文批注', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onHighlight = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    onHighlight.mockClear();
  });

  afterEach(async () => {
    window.getSelection()?.removeAllRanges();
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function openBook(markdown: string) {
    const db = createEmptyDatabase();
    db.settings.enable3DBookshelf = false;
    const { document: book } = parseMarkdownToStudyPack({ markdown, fileName: '讲义.md', deckId: 'd' });
    db.documents.push(book);
    await act(async () => {
      root.render(
        <ReaderStudio
          db={db}
          onToggleSectionDone={vi.fn()}
          onAddHighlightCard={onHighlight}
          onDeleteDocument={vi.fn()}
          onOpenMarkdownImporter={vi.fn()}
          onStartPassageSession={vi.fn()}
        />
      );
    });
    return book;
  }

  async function toggleWholeBook() {
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-toggle-whole-doc-btn"]')!.click();
    });
  }

  it('同一节的跨节引用在精读和全文两种模式都能显示，不向已保存的正文追加定义', async () => {
    const prose = '参见[课件][ref] 和 ![插图][fig]。';
    const book = await openBook([
      '# 讲义', '', '## 开头', prose, '', '## 结尾', '谢谢阅读。', '',
      '[ref]: https://example.test/notes', '[fig]: https://example.test/figure.png',
    ].join('\n'));
    for (const pane of ['section', 'whole-doc']) {
      if (pane === 'whole-doc') await toggleWholeBook();
      const el = container.querySelector(`[data-testid="reader-${pane}-pane"]`)!;
      expect(el.querySelector('a')?.getAttribute('href')).toBe('https://example.test/notes');
      expect(el.querySelector('img')?.getAttribute('src')).toBe('https://example.test/figure.png');
    }
    expect(book.sections[0].content).toBe(prose);
  });

  it('全文模式下点击目录链接时滚动到当前面板里的中文标题', async () => {
    await openBook(['# 讲义', '', '[速查](#速率-表)', '', '## 速率 表', '', '传输率的定义。'].join('\n'));
    await toggleWholeBook();
    const pane = container.querySelector('[data-testid="reader-whole-doc-pane"]')!;
    const target = pane.querySelector('h2')!;
    target.scrollIntoView = vi.fn();
    await act(async () => { pane.querySelector('a')!.click(); });
    expect(target.scrollIntoView).toHaveBeenCalledOnce();
  });

  it.each(['说明', '**说明**', '说明 `Map<T>`', '说明 $x_i$'])(
    '同名或带格式的标题“%s”下划线归属实际选中的第二节',
    async (heading) => {
      const book = await openBook([
        '# 课程', '## 上级标题', '### 说明', '', '目标段落', '', '> ## 引用标题', '',
        `### ${heading}`, '', '目标段落',
      ].join('\n'));
      expect(book.sections).toHaveLength(2);
      await toggleWholeBook();
      const pane = container.querySelector('[data-testid="reader-whole-doc-pane"]')!;
      const paragraphs = [...pane.querySelectorAll('p')].filter((node) => node.textContent === '目标段落');
      const range = document.createRange();
      range.selectNodeContents(paragraphs[1].firstChild!);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      await act(async () => { paragraphs[1].dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid^="hl-color-btn-"]')!.click();
      });
      expect(onHighlight).toHaveBeenCalledWith(expect.objectContaining({
        sectionId: book.sections[1].id,
        quote: '目标段落',
      }));
    }
  );
});
