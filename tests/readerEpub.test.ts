import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEpubBytesToBook } from '../src/core/bookParsers';
import * as media from '../src/core/mediaStorage';

function archive(chapters: Record<string, string>, extra: Record<string, string> = {}) {
  const paths = Object.keys(chapters);
  return zipSync({
    'OPS/book.opf': strToU8(`<package>
      <manifest>${paths.map((path, i) =>
        `<item id="s${i}" href="${encodeURIComponent(path)}" media-type="application/xhtml+xml"/>`
      ).join('')}</manifest>
      <spine>${paths.map((_, i) => `<itemref idref="s${i}"/>`).join('')}</spine>
    </package>`),
    ...Object.fromEntries(Object.entries({ ...chapters, ...extra })
      .map(([path, text]) => [`OPS/${path}`, strToU8(text)])),
  });
}

describe('EPUB 章节导入', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(['100%.xhtml', '标题#2.xhtml', '原文%20.xhtml'])('仅解码一次指向 %s 的清单链接', async path => {
    const data = archive({ [path]: '<p>章节正文</p>' }, {
      '标题': '<p>同名前缀</p>', '原文 .xhtml': '<p>不同文件</p>',
    });
    const book = await parseEpubBytesToBook(data, '笔记.epub');
    expect(book.markdown).toContain('章节正文');
  });

  it('无显式封面的扫描书保留全部图片章节，即使第一幅图片也用作书架封面', async () => {
    vi.spyOn(media, 'storeMediaBytes').mockImplementation(async (_, path) => ({
      uri: `dmplan-media://${path}`, mediaId: path!, displayUrl: '',
    }));
    const data = archive({
      '1.xhtml': '<img alt="上" src="page1.png">',
      '2.xhtml': '<img alt="下" src="page2.png">',
    }, { 'page1.png': '1', 'page2.png': '2' });
    const book = await parseEpubBytesToBook(data, '图册.epub');
    expect(book.coverImageUri).toBe('dmplan-media://OPS/page1.png');
    expect(book.markdown).toContain('![上](dmplan-media://OPS/page1.png)');
    expect(book.markdown).toContain('![下](dmplan-media://OPS/page2.png)');
  });
});
