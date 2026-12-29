import DOMPurify from 'dompurify';
import { rewriteCompanionImages } from './markdownImport';
import { DMplanDesktopAPI, LoadMediaChunkRequest, SaveMediaResult } from '../types/models';
import { getDesktopAPI } from './storage';

const MEDIA_ID_REGEX = /^[a-f0-9]{16,64}\.(svg|png|jpe?g|gif|webp|bmp|avif|pdf)$/i;
const IDB_NAME = 'dmplan_media_db_v1';
const IDB_STORE = 'media_blobs';

/** Single PDF file limit: 500 MB (streamed in 8 MB slices across IPC / stored natively as binary in IndexedDB). */
export const MAX_PDF_MEDIA_BYTES = 500 * 1024 * 1024;
/** Single raster/vector image limit: 20 MB. */
export const MAX_IMAGE_MEDIA_BYTES = 20 * 1024 * 1024;
/** Streaming chunk size (8 MB binary -> ~10.67 MB Base64 per IPC frame, far below V8's ~512 MB string ceiling). */
export const MEDIA_STREAM_CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_INLINE_BACKUP_MEDIA_BYTES = 50 * 1024 * 1024;

/** Synchronous in-memory cache mapping `<mediaId>` -> safe `blob:` or `data:` URL. */
const memoryMediaUrlCache = new Map<string, string>();
/** Fallback in-memory stores for environments without IndexedDB (e.g. jsdom). */
const memoryDataUrlFallback = new Map<string, string>();
const memoryBinaryFallback = new Map<string, Uint8Array>();
const inFlightLoads = new Map<string, Promise<string | null>>();
const mediaListeners = new Set<() => void>();

export function subscribeMediaHydration(listener: () => void): () => void {
  mediaListeners.add(listener);
  return () => {
    mediaListeners.delete(listener);
  };
}

function notifyMediaHydrated() {
  for (const fn of mediaListeners) {
    fn();
  }
}

export function isValidMediaId(raw: string): boolean {
  return MEDIA_ID_REGEX.test(raw.trim());
}

export function getCachedMediaUrl(mediaId: string): string | null {
  const clean = mediaId.trim().toLowerCase();
  return memoryMediaUrlCache.get(clean) ?? null;
}

export function normalizeMediaExtAndMime(
  fileNameOrMime: string
): { ext: string; mime: string } | null {
  const lower = fileNameOrMime.trim().toLowerCase().split(';')[0].trim();
  if (lower.endsWith('.svg') || lower === 'svg' || lower === 'image/svg+xml') {
    return { ext: '.svg', mime: 'image/svg+xml' };
  }
  if (lower.endsWith('.png') || lower === 'png' || lower === 'image/png') {
    return { ext: '.png', mime: 'image/png' };
  }
  if (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower === 'jpg' ||
    lower === 'jpeg' ||
    lower === 'image/jpeg'
  ) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  if (lower.endsWith('.gif') || lower === 'gif' || lower === 'image/gif') {
    return { ext: '.gif', mime: 'image/gif' };
  }
  if (lower.endsWith('.webp') || lower === 'webp' || lower === 'image/webp') {
    return { ext: '.webp', mime: 'image/webp' };
  }
  if (lower.endsWith('.bmp') || lower === 'bmp' || lower === 'image/bmp') {
    return { ext: '.bmp', mime: 'image/bmp' };
  }
  if (lower.endsWith('.avif') || lower === 'avif' || lower === 'image/avif') {
    return { ext: '.avif', mime: 'image/avif' };
  }
  if (lower.endsWith('.pdf') || lower === 'pdf' || lower === 'application/pdf') {
    return { ext: '.pdf', mime: 'application/pdf' };
  }
  return null;
}

export function extractMediaIdFromUri(uriOrId: string): string | null {
  const trimmed = String(uriOrId || '').trim();
  if (!trimmed) return null;
  const raw = trimmed.toLowerCase().startsWith('dmplan-media://')
    ? trimmed.slice('dmplan-media://'.length)
    : trimmed;
  const clean = raw.split(/[?#]/)[0].trim().toLowerCase();
  return isValidMediaId(clean) ? clean : null;
}

/**
 * Strictly sanitizes raw SVG XML while preserving full diagram elements
 * (`<text>`, `<polygon>`, `<defs>`, `<marker>`, `<linearGradient>`, geometry & typography attrs)
 * and blocking `<script>`, `<foreignObject>`, event handlers, and external URLs.
 */
export function sanitizeSvgMarkup(rawSvg: string): string {
  const trimmed = rawSvg.trim();
  const svgStart = trimmed.search(/<svg[\s>]/i);
  if (svgStart === -1) return '';
  const candidate = trimmed.slice(svgStart);

  let clean = DOMPurify.sanitize(candidate, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['use'],
    FORBID_TAGS: [
      'script',
      'foreignObject',
      'iframe',
      'object',
      'embed',
      'audio',
      'video',
    ],
    FORBID_ATTR: [
      'onload',
      'onerror',
      'onclick',
      'ondblclick',
      'onmousedown',
      'onmouseup',
      'onmouseover',
      'onmousemove',
      'onmouseout',
      'onmouseenter',
      'onmouseleave',
      'onfocus',
      'onblur',
      'onkeydown',
      'onkeyup',
      'onkeypress',
    ],
  });

  // Strip external network href/xlink:href inside SVG <use> / <image> so diagrams stay 100% offline-safe
  clean = clean.replace(
    /\s(?:xlink:)?href\s*=\s*(["'])\s*(?:https?:|javascript:|\/\/)[^"']*\1/gi,
    ''
  );

  if (!/<svg[\s>]/i.test(clean)) return '';

  // Synthesize viewBox from width/height when missing so wide SVGs scale responsively
  clean = clean.replace(/<svg\b([^>]*)>/i, (fullOpen, attrs: string) => {
    let nextAttrs = attrs;
    if (!/\bxmlns\s*=/i.test(nextAttrs)) {
      nextAttrs += ' xmlns="http://www.w3.org/2000/svg"';
    }
    if (!/\bviewBox\s*=/i.test(nextAttrs)) {
      const wMatch = /\bwidth\s*=\s*["']?\s*(\d+(?:\.\d+)?)(?:px)?\s*["']?/i.exec(nextAttrs);
      const hMatch = /\bheight\s*=\s*["']?\s*(\d+(?:\.\d+)?)(?:px)?\s*["']?/i.exec(nextAttrs);
      if (wMatch && hMatch) {
        nextAttrs += ` viewBox="0 0 ${wMatch[1]} ${hMatch[1]}"`;
      }
    }
    if (/\bclass\s*=\s*["']/i.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(
        /\bclass\s*=\s*(["'])([^"']*)\1/i,
        (_m, q, cls) => `class=${q}${cls} dmplan-inline-svg${q}`
      );
    } else {
      nextAttrs += ' class="dmplan-inline-svg"';
    }
    return `<svg${nextAttrs}>`;
  });

  return clean;
}

export function svgMarkupToSafeDataUrl(rawSvg: string): string | null {
  const clean = sanitizeSvgMarkup(rawSvg);
  if (!clean) return null;
  return `data:image/svg+xml;utf8,${encodeURIComponent(clean)}`;
}

export function sanitizeSvgDataUrl(rawDataUrl: string): string | null {
  const trimmed = rawDataUrl.trim();
  if (!/^data:image\/svg\+xml/i.test(trimmed)) return null;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx === -1) return null;
  const meta = trimmed.slice(0, commaIdx).toLowerCase();
  const payload = trimmed.slice(commaIdx + 1);

  try {
    let decodedSvg = '';
    if (meta.includes(';base64')) {
      const bin = atob(payload.replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      decodedSvg = new TextDecoder('utf-8').decode(bytes);
    } else {
      decodedSvg = decodeURIComponent(payload);
    }
    return svgMarkupToSafeDataUrl(decodedSvg);
  } catch {
    return null;
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToUint8(b64Raw: string): Uint8Array {
  let clean = b64Raw.trim();
  const comma = clean.indexOf(',');
  if (comma !== -1 && clean.slice(0, comma).toLowerCase().startsWith('data:')) {
    clean = clean.slice(comma + 1);
  }
  const binary = atob(clean.replace(/\s+/g, ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function computeContentHashHex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const view: BufferSource =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : new Uint8Array(bytes);
    const digest = await crypto.subtle.digest('SHA-256', view);
    const arr = Array.from(new Uint8Array(digest).slice(0, 16));
    return arr.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Deterministic 128-bit FNV-like fallback when SubtleCrypto is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ b, 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ b, 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ b, 0x27d4eb2f) >>> 0;
  }
  return [h1, h2, h3, h4]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function openMediaIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveBrowserMedia(
  entries: [string, string | Uint8Array][],
  insertOnly = false
): Promise<void> {
  if (!entries.length) return;
  const db = await openMediaIdb();
  if (!db) {
    for (const [id, value] of entries) {
      if (typeof value === 'string') memoryDataUrlFallback.set(id, value);
      else memoryBinaryFallback.set(id, value);
    }
    return;
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('附件写入失败'));
      const store = tx.objectStore(IDB_STORE);
      try {
        for (const [id, value] of entries) {
          if (insertOnly) store.add(value, id);
          else store.put(value, id);
        }
      } catch (err) {
        tx.abort();
        reject(err);
      }
    });
  } finally {
    db.close();
  }
}

async function idbGetBytes(mediaId: string): Promise<Uint8Array | null> {
  // PDF.js can transfer the returned buffer to its worker. Keep the stored copy usable.
  const binary = memoryBinaryFallback.get(mediaId);
  if (binary) return binary.slice();
  if (memoryDataUrlFallback.has(mediaId)) {
    const raw = memoryDataUrlFallback.get(mediaId);
    return raw ? base64ToUint8(raw) : null;
  }
  const db = await openMediaIdb();
  if (!db) return null;
  const val = await new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(mediaId);
    req.onsuccess = () => resolve(req.result ?? null);
    tx.onabort = () => reject(tx.error ?? new Error('附件读取失败'));
  }).finally(() => db.close());
  if (!val) return null;
  if (val instanceof Uint8Array) return val;
  if (val instanceof ArrayBuffer) return new Uint8Array(val);
  if (typeof Blob !== 'undefined' && val instanceof Blob) {
    return new Uint8Array(await val.arrayBuffer());
  }
  if (typeof val === 'string') {
    return base64ToUint8(val);
  }
  return null;
}

async function idbExportAll(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [k, v] of memoryDataUrlFallback.entries()) {
    if (v.length <= MAX_INLINE_BACKUP_MEDIA_BYTES * 1.4) {
      out[k] = v;
    }
  }
  for (const [k, bytes] of memoryBinaryFallback.entries()) {
    if (bytes.length > 0 && bytes.length <= MAX_INLINE_BACKUP_MEDIA_BYTES) {
      const mime = normalizeMediaExtAndMime(k)?.mime || 'application/octet-stream';
      out[k] = `data:${mime};base64,${uint8ToBase64(bytes)}`;
    }
  }
  const db = await openMediaIdb();
  if (!db) return out;
  return await new Promise<Record<string, string>>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    tx.onabort = () => reject(tx.error ?? new Error('附件导出失败'));
    tx.oncomplete = () => resolve(out);
    const store = tx.objectStore(IDB_STORE);
    const keysReq = store.getAllKeys();
    keysReq.onsuccess = () => {
      const keys = keysReq.result || [];
      for (const k of keys) {
        const keyStr = String(k);
        const valReq = store.get(k);
        valReq.onsuccess = () => {
          const res = valReq.result;
          if (isValidMediaId(keyStr)) {
            if (typeof res === 'string' && res.length <= MAX_INLINE_BACKUP_MEDIA_BYTES * 1.4) {
              out[keyStr] = res;
            } else if (
              res instanceof Uint8Array &&
              res.length > 0 &&
              res.length <= MAX_INLINE_BACKUP_MEDIA_BYTES
            ) {
              const mime =
                normalizeMediaExtAndMime(keyStr)?.mime || 'application/octet-stream';
              out[keyStr] = `data:${mime};base64,${uint8ToBase64(res)}`;
            } else if (
              res instanceof ArrayBuffer &&
              res.byteLength > 0 &&
              res.byteLength <= MAX_INLINE_BACKUP_MEDIA_BYTES
            ) {
              const mime =
                normalizeMediaExtAndMime(keyStr)?.mime || 'application/octet-stream';
              out[keyStr] = `data:${mime};base64,${uint8ToBase64(new Uint8Array(res))}`;
            }
          }
        };
      }
    };
  }).finally(() => db.close());
}

function cacheBytesAsDisplayUrl(
  mediaId: string,
  bytes: Uint8Array,
  mimeType: string
): string | null {
  const cleanId = mediaId.trim().toLowerCase();
  if (mimeType === 'image/svg+xml' || cleanId.endsWith('.svg')) {
    const svgText = new TextDecoder('utf-8').decode(bytes);
    const safeDataUrl = svgMarkupToSafeDataUrl(svgText);
    if (!safeDataUrl) return null;
    memoryMediaUrlCache.set(cleanId, safeDataUrl);
    return safeDataUrl;
  }
  if (
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof navigator !== 'undefined' &&
    !/jsdom/i.test(navigator.userAgent || '')
  ) {
    try {
      const blob = new Blob([bytes.slice().buffer], { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      memoryMediaUrlCache.set(cleanId, blobUrl);
      return blobUrl;
    } catch {
      // Fall through to data URL
    }
  }
  const dataUrl = `data:${mimeType};base64,${uint8ToBase64(bytes)}`;
  memoryMediaUrlCache.set(cleanId, dataUrl);
  return dataUrl;
}

function canUseChunkedDesktopUpload(api: DMplanDesktopAPI | null): boolean {
  return Boolean(
    api &&
      typeof api.beginMediaUpload === 'function' &&
      typeof api.appendMediaChunk === 'function' &&
      typeof api.commitMediaUpload === 'function'
  );
}

async function uploadDesktopMediaChunked(
  desktopAPI: DMplanDesktopAPI,
  totalBytes: number,
  fileName: string,
  mimeType: string,
  readSlice: (offset: number, length: number) => Promise<Uint8Array> | Uint8Array
): Promise<SaveMediaResult> {
  const session = await desktopAPI.beginMediaUpload!({
    fileName,
    mimeType,
    expectedBytes: totalBytes,
  });
  try {
    for (let offset = 0; offset < totalBytes; offset += MEDIA_STREAM_CHUNK_BYTES) {
      const length = Math.min(MEDIA_STREAM_CHUNK_BYTES, totalBytes - offset);
      const chunkBytes = await readSlice(offset, length);
      await desktopAPI.appendMediaChunk!({
        uploadId: session.uploadId,
        chunkBase64: uint8ToBase64(chunkBytes),
      });
    }
    return await desktopAPI.commitMediaUpload!(session.uploadId);
  } catch (err) {
    try {
      await desktopAPI.abortMediaUpload?.(session.uploadId);
    } catch {
      // Ignore secondary cleanup error
    }
    throw err;
  }
}

function readSubBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer().then((ab) => new Uint8Array(ab));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(
        reader.result instanceof ArrayBuffer
          ? new Uint8Array(reader.result)
          : new Uint8Array()
      );
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Persists an image/SVG/PDF File or Blob into `%APPDATA%\DMplan\media\` (or IndexedDB in browser mode),
 * populates the synchronous display cache for images, and returns `{ mediaId, uri, displayUrl }`.
 * Large PDFs (up to 500 MB) stream in 8 MB `Blob.slice` frames without allocating oversized Base64 strings.
 */
export async function storeMediaBlob(
  blob: Blob,
  fileNameHint?: string
): Promise<{ mediaId: string; uri: string; displayUrl: string }> {
  const meta =
    normalizeMediaExtAndMime(blob.type || '') ||
    normalizeMediaExtAndMime(fileNameHint || '');
  if (!meta) {
    throw new Error('不支持的图片格式（支持 SVG / PNG / JPG / GIF / WebP）');
  }
  if (blob.size === 0) {
    throw new Error('文件内容为空');
  }
  const maxBytes =
    meta.mime === 'application/pdf' ? MAX_PDF_MEDIA_BYTES : MAX_IMAGE_MEDIA_BYTES;
  if (blob.size > maxBytes) {
    throw new Error(
      meta.mime === 'application/pdf'
        ? '单个 PDF 文件不能超过 500 MB'
        : '单张图片不能超过 20 MB'
    );
  }

  const desktopAPI = getDesktopAPI();
  if (
    meta.mime === 'application/pdf' &&
    blob.size > MEDIA_STREAM_CHUNK_BYTES &&
    canUseChunkedDesktopUpload(desktopAPI)
  ) {
    const res = await uploadDesktopMediaChunked(
      desktopAPI!,
      blob.size,
      fileNameHint || `asset${meta.ext}`,
      meta.mime,
      (offset, length) => readSubBlobBytes(blob.slice(offset, offset + length))
    );
    notifyMediaHydrated();
    return { mediaId: res.mediaId, uri: res.uri, displayUrl: '' };
  }

  const rawBytes = new Uint8Array(await readSubBlobBytes(blob));
  return storeMediaBytes(rawBytes, fileNameHint, blob.type || undefined);
}

/**
 * Persists raw image/SVG/PDF bytes into `%APPDATA%\DMplan\media\` (or IndexedDB in browser mode),
 * populates the synchronous display cache (for images), and returns `{ mediaId, uri, displayUrl }`.
 */
export async function storeMediaBytes(
  inputBytes: Uint8Array,
  fileNameHint?: string,
  mimeHint?: string
): Promise<{ mediaId: string; uri: string; displayUrl: string }> {
  const meta =
    normalizeMediaExtAndMime(mimeHint || '') ||
    normalizeMediaExtAndMime(fileNameHint || '');
  if (!meta) {
    throw new Error('不支持的媒体格式（支持 SVG / PNG / JPG / GIF / WebP / PDF）');
  }

  let rawBytes = inputBytes;
  if (rawBytes.length === 0) {
    throw new Error('文件内容为空');
  }
  const maxBytes =
    meta.mime === 'application/pdf' ? MAX_PDF_MEDIA_BYTES : MAX_IMAGE_MEDIA_BYTES;
  if (rawBytes.length > maxBytes) {
    throw new Error(
      meta.mime === 'application/pdf'
        ? '单个 PDF 文件不能超过 500 MB'
        : '单张图片不能超过 20 MB'
    );
  }

  // Sanitize SVG before persisting so stored SVG assets are always clean
  if (meta.mime === 'image/svg+xml') {
    const rawSvgText = new TextDecoder('utf-8').decode(rawBytes);
    const cleanSvg = sanitizeSvgMarkup(rawSvgText);
    if (!cleanSvg) {
      throw new Error('SVG 内容无效或为空');
    }
    rawBytes = new TextEncoder().encode(cleanSvg);
  }

  const desktopAPI = getDesktopAPI();

  if (
    rawBytes.length > MEDIA_STREAM_CHUNK_BYTES &&
    canUseChunkedDesktopUpload(desktopAPI)
  ) {
    const res = await uploadDesktopMediaChunked(
      desktopAPI!,
      rawBytes.length,
      fileNameHint || `asset${meta.ext}`,
      meta.mime,
      (offset, length) => rawBytes.subarray(offset, offset + length)
    );
    const displayUrl =
      meta.mime === 'application/pdf'
        ? ''
        : cacheBytesAsDisplayUrl(res.mediaId, rawBytes, res.mimeType || meta.mime) || '';
    notifyMediaHydrated();
    return { mediaId: res.mediaId, uri: res.uri, displayUrl };
  }

  if (desktopAPI?.saveMedia) {
    const b64 = uint8ToBase64(rawBytes);
    const res = await desktopAPI.saveMedia({
      fileName: fileNameHint || `asset${meta.ext}`,
      mimeType: meta.mime,
      dataBase64: b64,
    });
    const displayUrl =
      meta.mime === 'application/pdf'
        ? ''
        : cacheBytesAsDisplayUrl(res.mediaId, rawBytes, res.mimeType || meta.mime) || '';
    notifyMediaHydrated();
    return { mediaId: res.mediaId, uri: res.uri, displayUrl };
  }

  const hashHex = await computeContentHashHex(rawBytes);
  const mediaId = `${hashHex}${meta.ext}`;
  if (meta.mime === 'application/pdf' || rawBytes.length > MEDIA_STREAM_CHUNK_BYTES) {
    await saveBrowserMedia([[mediaId, rawBytes]]);
    notifyMediaHydrated();
    return { mediaId, uri: `dmplan-media://${mediaId}`, displayUrl: '' };
  }

  const b64 = uint8ToBase64(rawBytes);
  const dataUrl = `data:${meta.mime};base64,${b64}`;
  await saveBrowserMedia([[mediaId, dataUrl]]);
  const displayUrl = cacheBytesAsDisplayUrl(mediaId, rawBytes, meta.mime) || dataUrl;
  notifyMediaHydrated();
  return { mediaId, uri: `dmplan-media://${mediaId}`, displayUrl };
}

/** Both callers clamp the request to EOF and stay below the desktop IPC limit. */
export async function readExactMediaChunk(
  api: DMplanDesktopAPI, request: LoadMediaChunkRequest, totalSize: number
): Promise<Uint8Array | null> {
  const res = await api.loadMediaChunk?.(request);
  if (!res?.found || !res.chunkBase64 || res.mediaId !== request.mediaId ||
      res.offset !== request.offset || res.totalSize !== totalSize) return null;
  const bytes = base64ToUint8(res.chunkBase64);
  return bytes.length === request.length ? bytes : null;
}

/**
 * Loads raw binary bytes (`Uint8Array`) for a `dmplan-media://<mediaId>` URI or `<mediaId>`,
 * streaming in 8 MB slices across IPC when the asset exceeds 8 MB (supports up to 500 MB PDFs).
 */
export async function loadMediaBytes(uriOrMediaId: string): Promise<Uint8Array | null> {
  const cleanId = extractMediaIdFromUri(uriOrMediaId);
  if (!cleanId) return null;

  try {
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
      if (meta.size > MEDIA_STREAM_CHUNK_BYTES || typeof desktopAPI.loadMedia !== 'function') {
        const out = new Uint8Array(meta.size);
        let offset = 0;
        while (offset < meta.size) {
          const length = Math.min(MEDIA_STREAM_CHUNK_BYTES, meta.size - offset);
          const decoded = await readExactMediaChunk(
            desktopAPI, { mediaId: cleanId, offset, length }, meta.size
          );
          if (!decoded) return null;
          out.set(decoded, offset);
          offset += decoded.length;
        }
        return out;
      }
    }

    if (desktopAPI?.loadMedia) {
      const res = await desktopAPI.loadMedia(cleanId);
      if (res.found && res.dataBase64) {
        return base64ToUint8(res.dataBase64);
      }
    }

    return await idbGetBytes(cleanId);
  } catch {
    return null;
  }
}

/** Resolves `mediaId` (`<hash>.<ext>`) to a renderable `blob:` or safe `data:` URL. */
export async function resolveMediaUrl(mediaId: string): Promise<string | null> {
  const cleanId = mediaId.trim().toLowerCase();
  if (!isValidMediaId(cleanId)) return null;

  const cached = memoryMediaUrlCache.get(cleanId);
  if (cached) return cached;

  const existingPromise = inFlightLoads.get(cleanId);
  if (existingPromise) return existingPromise;

  const promise = (async (): Promise<string | null> => {
    try {
      const bytes = await loadMediaBytes(cleanId);
      if (bytes && bytes.length > 0) {
        const mime =
          normalizeMediaExtAndMime(cleanId)?.mime || 'application/octet-stream';
        const url = cacheBytesAsDisplayUrl(cleanId, bytes, mime);
        if (url) notifyMediaHydrated();
        return url;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlightLoads.delete(cleanId);
    }
  })();

  inFlightLoads.set(cleanId, promise);
  return promise;
}

export async function exportAllMediaBundle(): Promise<Record<string, string>> {
  const desktopAPI = getDesktopAPI();
  return desktopAPI?.exportAllMedia ? desktopAPI.exportAllMedia() : idbExportAll();
}

export async function importMediaBundle(
  bundle: Record<string, string> | undefined | null
): Promise<number> {
  if (!bundle) return 0;
  const cleanBundle: Record<string, string> = {};
  for (const [key, value] of Object.entries(bundle)) {
    const id = key.trim().toLowerCase();
    if (!isValidMediaId(id) || Object.hasOwn(cleanBundle, id) || typeof value !== 'string' || !value.trim()) {
      throw new Error('备份中的附件无效或重复');
    }
    cleanBundle[id] = value;
  }
  const entries = Object.entries(cleanBundle);
  if (entries.length === 0) return 0;

  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.importMediaBatch) {
    const count = await desktopAPI.importMediaBatch(cleanBundle);
    if (count !== entries.length) throw new Error('部分附件无法导入，已保留当前学习库。');
  } else {
    const additions: [string, string][] = [];
    for (const [id, value] of entries) {
      const bytes = base64ToUint8(value);
      if (!bytes.length) throw new Error('备份中的附件为空');
      const previous = await idbGetBytes(id);
      if (!previous) additions.push([id, value]);
      else if (previous.length !== bytes.length || !previous.every((b, i) => b === bytes[i])) {
        throw new Error('备份中的附件与本机同名文件内容不同');
      }
    }
    // One transaction, with add() so a parallel write cannot be overwritten.
    await saveBrowserMedia(additions, true);
  }

  // Hydrate memory cache immediately so restored cards render images without waiting
  for (const [k, v] of entries) {
    if (k.endsWith('.pdf') || memoryMediaUrlCache.has(k)) continue;
    try {
      const bytes = base64ToUint8(v);
      const mime = normalizeMediaExtAndMime(k)?.mime || 'image/png';
      cacheBytesAsDisplayUrl(k, bytes, mime);
    } catch {
      // Ignore malformed entry
    }
  }
  notifyMediaHydrated();
  return entries.length;
}

/**
 * In Browser fallback mode (`<input type="file" multiple>`), if the user selects
 * both `.md` files and companion local image files (`.svg`, `.png`, `.jpg`, `.webp`),
 * stores the companion images and rewrites matching relative image links inside the `.md` text.
 */
export async function ingestWebFilesWithCompanionImages(
  fileList: File[]
): Promise<Array<{ name: string; content: string }>> {
  const textFiles: File[] = [];
  const imageFiles: File[] = [];

  for (const f of fileList) {
    const meta = normalizeMediaExtAndMime(f.name) || normalizeMediaExtAndMime(f.type);
    if (meta && meta.ext !== '.pdf') {
      imageFiles.push(f);
    } else {
      textFiles.push(f);
    }
  }

  const uriByBasename = new Map<string, string>();
  for (const img of imageFiles) {
    try {
      const stored = await storeMediaBlob(img, img.name);
      uriByBasename.set(img.name.toLowerCase(), stored.uri);
    } catch {
      // Ignore invalid companion image
    }
  }

  const readTextFiles = await Promise.all(
    textFiles.map(
      (file) =>
        new Promise<{ name: string; content: string }>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve({
              name: file.name,
              content: typeof reader.result === 'string' ? reader.result : '',
            });
          reader.onerror = () => reject(reader.error);
          reader.readAsText(file, 'utf-8');
        })
    )
  );

  if (uriByBasename.size === 0) return readTextFiles;

  return readTextFiles.map((item) => {
    if (!/\.(md|mdx|markdown)$/i.test(item.name)) return item;
    return { ...item, content: rewriteCompanionImages(item.content, uriByBasename) };
  });
}
