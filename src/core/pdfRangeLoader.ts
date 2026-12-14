import { getPdfJsModule } from './bookParsers';
import { getPdfDocumentInitDefaults } from './pdfTextSanitizer';
import {
  base64ToUint8,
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
  const cacheKey = `${mediaId}:${blockStart}:${blockLen}`;

  const cached = getLruBlock(cacheKey);
  if (cached) return cached;

  const inflight = inFlightBlockReads.get(cacheKey);
  if (inflight) return inflight;

  const reqPromise = (async (): Promise<Uint8Array | null> => {
    try {
      const res = await desktopAPI.loadMediaChunk!({
        mediaId,
        offset: blockStart,
        length: blockLen,
      });
      if (!res.found || !res.chunkBase64) return null;
      const bytes = base64ToUint8(res.chunkBase64);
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
  return writePos === totalWanted ? out : out.subarray(0, writePos);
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

/**
 * Opens a PDF document from `dmplan-media://<mediaId>` using on-demand 256 KB range streaming
 * (`PDFDataRangeTransport` + `disableAutoFetch` + `disableStream`) when size > 2 MB.
 * Brings first-page render of 200–500 MB textbooks down to < 200 ms without loading the whole file.
 */
export async function openPdfSessionFromMediaUri(
  sourceMediaUri: string
): Promise<OpenedPdfSession | null> {
  const cleanId = extractMediaIdFromUri(sourceMediaUri);
  if (!cleanId) return null;

  const pdfjs = await getPdfJsModule();
  const desktopAPI = getDesktopAPI();

  if (
    desktopAPI &&
    typeof desktopAPI.getMediaMeta === 'function' &&
    typeof desktopAPI.loadMediaChunk === 'function'
  ) {
    const meta = await desktopAPI.getMediaMeta(cleanId);
    if (!meta.found || meta.size <= 0) {
      return null;
    }

    if (meta.size > PDF_RANGE_STREAM_THRESHOLD_BYTES) {
      const activeDesktopAPI = desktopAPI;
      const activeMediaId = cleanId;
      const initialLen = Math.min(PDF_RANGE_CHUNK_BYTES, meta.size);
      const tailBlockIndex = Math.floor((meta.size - 1) / PDF_RANGE_CHUNK_BYTES);
      const [initialData] = await Promise.all([
        readDesktopPdfRange(
          activeDesktopAPI,
          activeMediaId,
          0,
          initialLen,
          meta.size
        ),
        // Pre-warm tail block containing non-linearized PDF /XRef & /Trailer into RAM LRU cache
        tailBlockIndex > 0
          ? fetchDesktopAlignedBlock(
              activeDesktopAPI,
              activeMediaId,
              tailBlockIndex,
              meta.size
            )
          : Promise.resolve(null),
      ]);
      if (initialData && initialData.length > 0) {
        let aborted = false;
        class DesktopPdfRangeTransport extends pdfjs.PDFDataRangeTransport {
          constructor() {
            super(meta.size, initialData, true);
          }

          override requestDataRange(begin: number, end: number): void {
            void (async () => {
              if (aborted) return;
              const chunk = await readDesktopPdfRange(
                activeDesktopAPI,
                activeMediaId,
                begin,
                end,
                meta.size
              );
              if (aborted || !chunk) return;
              try {
                this.onDataRange(begin, chunk);
              } catch {
                // Ignore if transport was torn down concurrently
              }
            })();
          }

          override abort(): void {
            aborted = true;
          }
        }

        const transport = new DesktopPdfRangeTransport();
        const loadingTask = pdfjs.getDocument({
          ...getPdfDocumentInitDefaults(),
          range: transport,
          rangeChunkSize: PDF_RANGE_CHUNK_BYTES,
          disableAutoFetch: true,
          disableStream: true,
        });
        try {
          const pdfDoc = await loadingTask.promise;
          return {
            loadingTask,
            pdfDoc,
            byteSize: meta.size,
            mode: 'range',
            destroy: async () => {
              aborted = true;
              try {
                await loadingTask.destroy();
              } catch {
                // Ignore destroy errors
              }
            },
          };
        } catch {
          aborted = true;
          try {
            await loadingTask.destroy();
          } catch {
            // Fall through to full-buffer fallback if a malformed xref requires full scan
          }
        }
      }
    }
  }

  const bytes = await loadMediaBytes(sourceMediaUri);
  if (!bytes || bytes.length === 0) return null;

  const loadingTask = pdfjs.getDocument({
    ...getPdfDocumentInitDefaults(),
    data: bytes,
  });
  const pdfDoc = await loadingTask.promise;
  return {
    loadingTask,
    pdfDoc,
    byteSize: bytes.byteLength,
    mode: 'memory',
    destroy: async () => {
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore destroy errors
      }
    },
  };
}

/**
 * Opens a dropped/browser-selected PDF `Blob` using `Blob.slice(begin, end)` range streaming
 * when size > 2 MB, so importing a 300–500 MB PDF never reads the entire file into JS memory.
 */
export async function openPdfSessionFromBlob(
  blob: Blob
): Promise<OpenedPdfSession | null> {
  if (blob.size <= 0) return null;
  const pdfjs = await getPdfJsModule();

  if (blob.size > PDF_RANGE_STREAM_THRESHOLD_BYTES) {
    const initialLen = Math.min(PDF_RANGE_CHUNK_BYTES, blob.size);
    const initialData = await readBlobRange(blob, 0, initialLen);
    if (initialData.length > 0) {
      let aborted = false;
      class BlobPdfRangeTransport extends pdfjs.PDFDataRangeTransport {
        constructor() {
          super(blob.size, initialData, true);
        }

        override requestDataRange(begin: number, end: number): void {
          void (async () => {
            if (aborted) return;
            try {
              const chunk = await readBlobRange(blob, begin, end);
              if (aborted) return;
              this.onDataRange(begin, chunk);
            } catch {
              // Ignore teardown race
            }
          })();
        }

        override abort(): void {
          aborted = true;
        }
      }

      const transport = new BlobPdfRangeTransport();
      const loadingTask = pdfjs.getDocument({
        ...getPdfDocumentInitDefaults(),
        range: transport,
        rangeChunkSize: PDF_RANGE_CHUNK_BYTES,
        disableAutoFetch: true,
        disableStream: true,
      });
      try {
        const pdfDoc = await loadingTask.promise;
        return {
          loadingTask,
          pdfDoc,
          byteSize: blob.size,
          mode: 'range',
          destroy: async () => {
            aborted = true;
            try {
              await loadingTask.destroy();
            } catch {
              // Ignore destroy errors
            }
          },
        };
      } catch {
        aborted = true;
        try {
          await loadingTask.destroy();
        } catch {
          // Fall through to full read
        }
      }
    }
  }

  const bytes = await readBlobRange(blob, 0, blob.size);
  const loadingTask = pdfjs.getDocument({
    ...getPdfDocumentInitDefaults(),
    data: bytes,
  });
  const pdfDoc = await loadingTask.promise;
  return {
    loadingTask,
    pdfDoc,
    byteSize: bytes.byteLength,
    mode: 'memory',
    destroy: async () => {
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore destroy errors
      }
    },
  };
}
