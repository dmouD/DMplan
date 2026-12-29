import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMediaBytes, storeMediaBytes } from '../src/core/mediaStorage';
import {
  openPdfSessionFromBlob, openPdfSessionFromMediaUri, PDF_RANGE_CHUNK_BYTES,
  PDF_RANGE_STREAM_THRESHOLD_BYTES, readDesktopPdfRange,
} from '../src/core/pdfRangeLoader';
import type { DMplanDesktopAPI, LoadMediaChunkResult } from '../src/types/models';

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('../src/core/bookParsers', () => ({
  getPdfJsModule: async () => ({ getDocument, PDFDataRangeTransport: class {} }),
}));

const block = PDF_RANGE_CHUNK_BYTES;
const size = PDF_RANGE_STREAM_THRESHOLD_BYTES + 1;

function desktop(totalSize: number, read: NonNullable<DMplanDesktopAPI['loadMediaChunk']>) {
  window.dmplanAPI = {
    getMediaMeta: async (mediaId: string) => ({ found: true, mediaId, size: totalSize }),
    loadMediaChunk: read,
  } as DMplanDesktopAPI;
  return window.dmplanAPI;
}

afterEach(() => {
  delete window.dmplanAPI;
  vi.restoreAllMocks();
  getDocument.mockReset();
});

describe('PDF 分块读取和异常恢复', () => {
  it.each([
    ['deadbeefabcd2010.pdf', { chunkBase64: 'YQ==' }],
    ['deadbeefabcd2011.pdf', { offset: 1 }],
    ['deadbeefabcd2012.pdf', { totalSize: 7 }],
    ['deadbeefabcd2013.pdf', { mediaId: 'deadbeefabcd2999.pdf' }],
  ] as const)('不把错误分块当作完整文件或缓存，下次可以重新读取 %s %o', async (id, invalid) => {
    const valid: LoadMediaChunkResult = {
      found: true, mediaId: id, offset: 0, totalSize: 3, chunkBase64: 'YWJj',
    };
    let failed = true;
    const api = desktop(3, async () => failed ? { ...valid, ...invalid } : valid);
    await expect(loadMediaBytes(id)).resolves.toBeNull();
    await expect(readDesktopPdfRange(api, id, 0, 3, 3)).resolves.toBeNull();
    failed = false;
    const data = Uint8Array.of(97, 98, 99);
    await expect(readDesktopPdfRange(api, id, 0, 3, 3)).resolves.toEqual(data);
    await expect(loadMediaBytes(id)).resolves.toEqual(data);
  });

  it('加载期间缺失中间分块时结束等待，销毁任务并保留可重试状态', async () => {
    const destroy = vi.fn(async () => {});
    desktop(size, async ({ mediaId, offset, length }) => ({
      found: offset !== block, mediaId, totalSize: size, offset,
      chunkBase64: offset === block ? undefined : btoa('a'.repeat(length)),
    }));
    getDocument.mockImplementation(({ range }) => {
      queueMicrotask(() => range.requestDataRange(block, block + 2));
      return { promise: new Promise(() => {}), destroy };
    });
    await expect(openPdfSessionFromMediaUri('deadbeefabcd2001.pdf')).rejects.toThrow(/PDF/);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(getDocument).toHaveBeenCalledTimes(1);
  }, 2000);

  it('翻页失败通知阅读器，正常退出后未完成的读取不再报错或二次销毁', async () => {
    const notify = vi.fn();
    const destroy = vi.fn(async () => {});
    let range: { requestDataRange: (begin: number, end: number) => void };
    desktop(size, async ({ mediaId, offset, length }) => {
      if (offset === block) throw new Error('unavailable');
      return { found: true, mediaId, totalSize: size, offset, chunkBase64: btoa('b'.repeat(length)) };
    });
    getDocument.mockImplementation(opts => {
      range = opts.range;
      return { promise: Promise.resolve({}), destroy };
    });
    const session = await openPdfSessionFromMediaUri('deadbeefabcd2002.pdf', notify);
    range!.requestDataRange(block, block + 2);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    await session!.destroy();
    expect(destroy).toHaveBeenCalledTimes(1);
    const second = await openPdfSessionFromMediaUri('deadbeefabcd2003.pdf', notify);
    range!.requestDataRange(block, block + 2);
    await second!.destroy();
    await new Promise(r => setTimeout(r, 0));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(2);
  });

  it('PDF.js 接管缓冲区后仍有正确的文件长度，重新打开不会拿到已分离的数组', async () => {
    const bytes = Uint8Array.of(37, 80, 68, 70);
    const saved = await storeMediaBytes(bytes, 'test.pdf');
    getDocument.mockImplementation(({ data }) => {
      structuredClone(data.buffer, { transfer: [data.buffer] });
      return { promise: Promise.resolve({}), destroy: vi.fn() };
    });
    expect((await openPdfSessionFromMediaUri(saved.uri))?.byteSize).toBe(4);
    expect((await openPdfSessionFromMediaUri(saved.uri))?.byteSize).toBe(4);
    expect((await openPdfSessionFromBlob(new Blob(['%PDF'])))?.byteSize).toBe(4);
  });
});
