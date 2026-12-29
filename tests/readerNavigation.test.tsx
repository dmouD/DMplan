import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReaderWorkspace } from '../src/components/ReaderWorkspace';
import * as media from '../src/core/mediaStorage';
import { createEmptyDatabase } from '../src/core/seedData';
import type { DMplanDatabase, ReadingDocument } from '../src/types/models';

function book(id: string, pages?: number[]): ReadingDocument {
  const sections = (pages || [1, 2]).map((page, index) => ({
    id: `${id}-s${index}`,
    heading: `${id} 第 ${index + 1} 节`,
    content: (pages ? `<!-- dmplan-pdf-page: ${page} -->\n\n` : '') + `${id} 正文 ${index}`,
    note: `${id} 笔记 ${index}`,
    level: 2, completed: false, highlights: [],
  }));
  return {
    id, title: id, deckId: '', sections, lastSectionId: sections[0].id,
    createdAt: '2026-07-01T00:00:00Z', updatedAt: '2026-07-01T00:00:00Z',
    markdown: sections.map(s => `## ${s.heading}\n\n${s.content}`).join('\n\n'),
    ...(pages ? {
      format: 'pdf', sourceMediaUri: 'dmplan-media://0123456789abcdef.pdf',
      pageCount: 12, lastPdfPage: 1, pdfOutlineVersion: 2,
    } : {}),
  };
}

describe('精读工作台的书签和批注归属', () => {
  let container: HTMLDivElement;
  let root: Root;
  let db: DMplanDatabase;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(media, 'loadMediaBytes').mockResolvedValue(new Uint8Array([1]));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    db = createEmptyDatabase();
    db.settings.enable3DBookshelf = false;
  });
  afterEach(async () => {
    window.getSelection()?.removeAllRanges();
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function Harness({ initialDocId }: { initialDocId: string }) {
    const [data, setDb] = useState<DMplanDatabase | null>(db);
    db = data!;
    return <ReaderWorkspace db={db} setDb={setDb} initialDocId={initialDocId}
      onSelectDoc={vi.fn()} onOpenImporter={vi.fn()} onStartSession={vi.fn()}
      onExportText={vi.fn()} showToast={vi.fn()} />;
  }

  function mount(initialDocId = db.documents[0].id) {
    return act(async () => root.render(<Harness initialDocId={initialDocId} />));
  }
  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  const click = (el: HTMLElement) => act(async () => el.click());
  const jump = (heading: string) => click(Array.from(container.querySelectorAll('button'))
    .find(b => b.textContent?.startsWith(heading))!);
  const selectText = (el: Element) => act(async () => {
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  const selectSection = (id: string) => act(async () => {
    const menu = container.querySelector<HTMLSelectElement>('[aria-label="切换当前精读小节"]')!;
    menu.value = id;
    menu.dispatchEvent(new Event('change', { bubbles: true }));
  });

  it('窄屏下拉框切换小节后，继续阅读仍然打开已选章节', async () => {
    db.documents = [book('甲')];
    await mount();
    await selectSection('甲-s1');
    await click(byId('reader-continue-reading-card'));
    expect(byId('reader-section-pane').textContent).toContain('甲 正文 1');
    expect(db.documents[0].lastSectionId).toBe('甲-s1');
  });

  it('外部切书时恢复目标书的书签和随章笔记', async () => {
    db.documents = [book('甲'), { ...book('乙'), lastSectionId: '乙-s1' }];
    await mount('甲');
    await mount('乙');
    expect((byId('reader-section-note-textarea') as HTMLTextAreaElement).value).toBe('乙 笔记 1');
  });

  it('切换书籍后保存正在编辑的划线想法，仍归属原书原章节', async () => {
    db.documents = [book('甲'), book('乙')];
    await mount();
    await selectText(byId('reader-section-pane').querySelector('p')!);
    await click(byId('hl-open-note-btn'));
    await act(async () => {
      const input = byId('hl-note-textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '原书批注');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(byId('reader-doc-item-乙').querySelector('button')!);
    await click(byId('hl-save-note-btn'));
    expect(db.documents[1].sections[0].highlights).toHaveLength(0);
    expect(db.documents[0].sections[0].highlights[0]).toMatchObject({
      quote: '甲 正文 0', note: '原书批注', sectionId: '甲-s0',
    });
  });

  it('目录跳转后继续翻页，切换重排再返回画布不能重复执行旧跳转', async () => {
    db.documents = [book('甲', [1, 4])];
    await mount();
    await jump('甲 第 2 节');
    await click(byId('pdf-next-page-btn'));
    expect(db.documents[0].lastPdfPage).toBe(5);
    await click(byId('reader-pdf-mode-reflow'));
    await click(byId('reader-pdf-mode-canvas'));
    expect(byId('pdf-canvas-reader').dataset.currentPage).toBe('5');
    expect(db.documents[0].lastPdfPage).toBe(5);
  });

  it('同页多节目录保留用户明确选中的章节书签', async () => {
    db.documents = [book('甲', [1, 4, 4])];
    await mount();
    await jump('甲 第 2 节');
    expect(db.documents[0].lastPdfPage).toBe(4);
    expect(db.documents[0].lastSectionId).toBe('甲-s1');
    await click(byId('pdf-next-page-btn'));
    expect(db.documents[0].lastSectionId).toBe('甲-s1');
  });

  it('跨章双页 PDF 中，右页生成的闪卡和划线归到右页章节', async () => {
    db.documents = [{ ...book('甲', [1, 2]), pdfPageLayout: 'double' }];
    await mount();
    await selectText(byId('pdf-jsdom-stage-right').querySelector('span')!);
    await click(byId('pdf-selection-bar').querySelectorAll('button')[1]);
    expect(db.cards[0].sourceSectionId).toBe('甲-s1');
    expect(db.documents[0].sections[1].highlights).toHaveLength(1);
    expect(db.documents[0].sections[0].highlights).toHaveLength(0);
  });

  it('跨章双页 PDF 摘录右页时，笔记面板显示实际写入的章节', async () => {
    db.documents = [{ ...book('甲', [1, 2]), pdfPageLayout: 'double' }];
    await mount();
    await selectText(byId('pdf-jsdom-stage-right').querySelector('span')!);
    await click(byId('pdf-selection-bar').querySelector('button')!);
    expect(db.documents[0].sections[0].note).toBe('甲 笔记 0');
    const note = db.documents[0].sections[1].note;
    expect(note).toContain('第 2 页摘录');
    expect((byId('reader-section-note-textarea') as HTMLTextAreaElement).value).toBe(note);
  });

  it('配图上传中切换小节，不将原笔记的图片写进新笔记', async () => {
    let finish!: (data: Awaited<ReturnType<typeof media.storeMediaBlob>>) => void;
    vi.spyOn(media, 'storeMediaBlob').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    db.documents = [book('甲')];
    await mount();
    await act(async () => {
      const input = byId('reader-section-note-img-input');
      Object.defineProperty(input, 'files', { value: [new File(['img'], '配图.png', { type: 'image/png' })] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await selectSection('甲-s1');
    await act(async () => finish({ mediaId: 'image', uri: 'dmplan-media://image.png', displayUrl: '' }));
    expect(db.documents[0].sections[1].note).toBe('甲 笔记 1');
    expect(db.documents[0].sections[0].note).toContain('![配图](dmplan-media://image.png)');
  });
});
