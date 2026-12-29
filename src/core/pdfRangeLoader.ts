import { getPdfJsModule } from './bookParsers';
import { getPdfDocumentInitDefaults } from './pdfTextSanitizer';
import {
  readExactMediaChunk,
  extractMediaIdFromUri,
  loadMediaBytes,
} from './mediaStorage';
import { getDesktopAPI } from './storage';
import { DMplanDesktopAPI } from '../types/models';

/** 256 KB range slice size — balances low IPC round-trips with minimal memory footprint. */
export const PDF_RANGE_CHUNK_BYTES = 256 * 1024;
/** PDFs above 2 MB automatically switch to on-demand `PDFDataRangeTransport` streaming. */
export const PDF_RANGE_STREAM_THRESHOLD_BYTES = 2 * 1024 * 1024;
/** Bounded 96-block (~24 MB max) in-memory LRU cache across recently viewed PDF range blocks. */
const MAX_CACHED_RANGE_BLOCKS = 96;

const rangeBlockLru = new Map<string, Uint8Array>();
const inFlightBlockReads = new Map<string, Promise<Uint8Array | null>>();

function getLruBlock(key: string): Uint8Array | undefined {
  const hit = rangeBlockLru.get(key);
  if (!hit) return undefined;
  // Refresh LRU recency
  rangeBlockLru.delete(key);
  rangeBlockLru.set(key, hit);
  return hit;
}

function putLruBlock(key: string, data: Uint8Array): void {
  if (rangeBlockLru.has(key)) {
    rangeBlockLru.delete(key);
  }
  rangeBlockLru.set(key, data);
  while (rangeBlockLru.size > MAX_CACHED_RANGE_BLOCKS) {
    const oldestKey = rangeBlockLru.keys().next().value;
    if (oldestKey === undefined) break;
    rangeBlockLru.delete(oldestKey);
  }
}

async function fetchDesktopAlignedBlock(
  desktopAPI: DMplanDesktopAPI,
  mediaId: string,
  blockIndex: number,
  totalSize: number
): Promise<Uint8Array | null> {
  const blockStart = blockIndex * PDF_RANGE_CHUNK_BYTES;
  if (blockStart >= totalSize) return new Uint8Array(0);
  const blockLen = Math.min(PDF_RANGE_CHUNK_BYTES, totalSize - blockStart);
  const cacheKey = `${mediaId}:${totalSize}:${blockStart}`;

  const cached = getLruBlock(cacheKey);
  if (cached) return cached;

  const inflight = inFlightBlockReads.get(cacheKey);
  if (inflight) return inflight;

  const reqPromise = (async (): Promise<Uint8Array | null> => {
    try {
      const bytes = await readExactMediaChunk(
        desktopAPI, { mediaId, offset: blockStart, length: blockLen }, totalSize
      );
      if (!bytes) return null;
      putLruBlock(cacheKey, bytes);
      return bytes;
    } catch {
      return null;
    } finally {
      inFlightBlockReads.delete(cacheKey);
    }
  })();

  inFlightBlockReads.set(cacheKey, reqPromise);
  return reqPromise;
}

/**
 * Reads an arbitrary byte slice `[begin, end)` from a desktop-stored PDF using aligned
 * 256 KB cached blocks so repeated page flips & Focus Mode toggles hit RAM in 0 ms.
 */
export async function readDesktopPdfRange(
  desktopAPI: DMplanDesktopAPI,
  mediaId: string,
  begin: number,
  end: number,
  totalSize: number
): Promise<Uint8Array | null> {
  const clampedBegin = Math.max(0, Math.min(totalSize, begin));
  const clampedEnd = Math.max(clampedBegin, Math.min(totalSize, end));
  const totalWanted = clampedEnd - clampedBegin;
  if (totalWanted === 0) return new Uint8Array(0);

  const firstBlock = Math.floor(clampedBegin / PDF_RANGE_CHUNK_BYTES);
  const lastBlock = Math.floor((clampedEnd - 1) / PDF_RANGE_CHUNK_BYTES);

  if (firstBlock === lastBlock) {
    const block = await fetchDesktopAlignedBlock(
      desktopAPI,
      mediaId,
      firstBlock,
      totalSize
    );
    if (!block) return null;
    const relStart = clampedBegin - firstBlock * PDF_RANGE_CHUNK_BYTES;
    return block.slice(relStart, relStart + totalWanted);
  }

  const blocks = await Promise.all(
    Array.from({ length: lastBlock - firstBlock + 1 }, (_, idx) =>
      fetchDesktopAlignedBlock(desktopAPI, mediaId, firstBlock + idx, totalSize)
    )
  );
  if (blocks.some((b) => b === null)) return null;

  const out = new Uint8Array(totalWanted);
  let writePos = 0;
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i]!;
    const blkGlobalStart = (firstBlock + i) * PDF_RANGE_CHUNK_BYTES;
    const sliceStart = Math.max(0, clampedBegin - blkGlobalStart);
    const sliceEnd = Math.min(blk.length, clampedEnd - blkGlobalStart);
    if (sliceEnd > sliceStart) {
      const sub = blk.subarray(sliceStart, sliceEnd);
      out.set(sub, writePos);
      writePos += sub.length;
    }
  }
  return writePos === totalWanted ? out : null;
}

function readBlobRange(blob: Blob, begin: number, end: number): Promise<Uint8Array> {
  const sliced = blob.slice(begin, end);
  if (typeof sliced.arrayBuffer === 'function') {
    return sliced.arrayBuffer().then((ab) => new Uint8Array(ab));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(
        reader.result instanceof ArrayBuffer
          ? new Uint8Array(reader.result)
          : new Uint8Array(0)
      );
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(sliced);
  });
}

export interface OpenedPdfSession {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  loadingTask: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfDoc: any;
  byteSize: number;
  mode: 'range' | 'memory';
  destroy: () => Promise<void>;
}

type PdfJs = Awaited<ReturnType<typeof getPdfJsModule>>;

async function openMemorySession(pdfjs: PdfJs, data: Uint8Array): Promise<OpenedPdfSession> {
  // The worker takes ownership of the ArrayBuffer during getDocument.
  const byteSize = data.byteLength;
  const loadingTask = pdfjs.getDocument({ ...getPdfDocumentInitDefaults(), data });
  const destroy = async () => { await loadingTask.destroy().catch(() => {}); };
  try {
    const pdfDoc = await loadingTask.promise;
    return { loadingTask, pdfDoc, byteSize, mode: 'memory', destroy };
  } catch (error) {
    await destroy();
    throw error;
  }
}

/** A missing range would otherwise leave PDF.js waiting forever for onDataRange. */
async function openRangeSession(
  pdfjs: PdfJs,
  byteSize: number,
  initialData: Uint8Array,
  read: (begin: number, end: number) => Promise<Uint8Array | null>,
  onReadError?: () => void
): Promise<OpenedPdfSession | null> {
  let aborted = false;
  let opened = false;
  let readFailed = false;
  let rejectRead!: (reason: Error) => void;
  const readError = new Promise<never>((_, reject) => { rejectRead = reject; });
  class RangeTransport extends pdfjs.PDFDataRangeTransport {
    constructor() {
      super(byteSize, initialData, true);
    }

    override requestDataRange(begin: number, end: number): void {
      if (aborted) return;
      const limit = Math.min(end, byteSize);
      void read(begin, limit).then(chunk => {
        if (aborted) return;
        if (!chunk || chunk.length !== limit - begin) throw new Error('Incomplete PDF data');
        this.onDataRange(begin, chunk);
      }).catch(() => {
        if (aborted) return;
        readFailed = true;
        aborted = true;
        if (opened) {
          void destroy();
          onReadError?.();
        } else {
          rejectRead(new Error('PDF 分块读取失败，请检查原文件后重试。'));
        }
      });
    }

    override abort(): void {
      aborted = true;
    }
  }

  const loadingTask = pdfjs.getDocument({
    ...getPdfDocumentInitDefaults(),
    range: new RangeTransport(),
    rangeChunkSize: PDF_RANGE_CHUNK_BYTES,
    disableAutoFetch: true,
    disableStream: true,
  });
  let destruction: Promise<void> | undefined;
  function destroy(): Promise<void> {
    aborted = true;
    return destruction ??= loadingTask.destroy().catch(() => {});
  }
  try {
    const pdfDoc = await Promise.race([loadingTask.promise, readError]);
    opened = true;
    return { loadingTask, pdfDoc, byteSize, mode: 'range', destroy };
  } catch (error) {
    await destroy();
    // A malformed cross-reference table can require a full scan. A failed
    // file read cannot be repaired by loading hundreds of MB into memory.
    if (readFailed) throw error;
    return null;
  }
}

/** Open large desktop PDFs using aligned ranges and prefetch the last block for the trailer. */
export async function openPdfSessionFromMediaUri(
  sourceMediaUri: string,
  onReadError?: () => void
): Promise<OpenedPdfSession | null> {
  const cleanId = extractMediaIdFromUri(sourceMediaUri);
  if (!cleanId) return null;

  const pdfjs = await getPdfJsModule();
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.getMediaMeta && desktopAPI.loadMediaChunk) {
    const meta = await desktopAPI.getMediaMeta(cleanId);
    if (!meta.found || meta.size <= 0) return null;
    if (meta.size > PDF_RANGE_STREAM_THRESHOLD_BYTES) {
      const read = (begin: number, end: number) =>
        readDesktopPdfRange(desktopAPI, cleanId, begin, end, meta.size);
      const tail = Math.floor((meta.size - 1) / PDF_RANGE_CHUNK_BYTES);
      const [initial] = await Promise.all([
        read(0, PDF_RANGE_CHUNK_BYTES),
        fetchDesktopAlignedBlock(desktopAPI, cleanId, tail, meta.size),
      ]);
      if (!initial) throw new Error('PDF 首页数据读取失败，请检查原文件后重试。');
      const session = await openRangeSession(pdfjs, meta.size, initial, read, onReadError);
      if (session) return session;
    }
  }

  const bytes = await loadMediaBytes(sourceMediaUri);
  return bytes?.length ? openMemorySession(pdfjs, bytes) : null;
}

/** Open large dropped or selected files with Blob.slice so they need not fit in memory. */
export async function openPdfSessionFromBlob(
  blob: Blob
): Promise<OpenedPdfSession | null> {
  if (blob.size <= 0) return null;
  const pdfjs = await getPdfJsModule();
  const read = (begin: number, end: number) => readBlobRange(blob, begin, end);
  if (blob.size > PDF_RANGE_STREAM_THRESHOLD_BYTES) {
    const initial = await read(0, PDF_RANGE_CHUNK_BYTES);
    if (initial.length !== PDF_RANGE_CHUNK_BYTES) throw new Error('PDF 首页数据不完整。');
    const session = await openRangeSession(pdfjs, blob.size, initial, read);
    if (session) return session;
  }
  const bytes = await read(0, blob.size);
  if (bytes.length !== blob.size) throw new Error('PDF 文件数据不完整。');
  return openMemorySession(pdfjs, bytes);
}
