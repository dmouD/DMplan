import type { ReadingDocument } from '../types/models';

/**
 * Standard offline PDF.js `getDocument` parameters supplying bundled Adobe CJK `.bcmap` tables
 * (`Adobe-GB1`, `UniGB-UTF16-H`, `GBK-EUC-H`, `Adobe-Japan1`, etc.) and standard fonts in WebView/browser.
 */
export function getPdfDocumentInitDefaults(): {
  cMapUrl?: string;
  cMapPacked?: boolean;
  standardFontDataUrl?: string;
  useSystemFonts: boolean;
} {
  const isHeadlessTest =
    typeof window === 'undefined' ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || ''));
  if (isHeadlessTest) {
    return { useSystemFonts: true };
  }
  return {
    cMapUrl: './pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './pdfjs/standard_fonts/',
    useSystemFonts: true,
  };
}

/**
 * Recovers UTF-8 or GB18030/GBK strings that legacy PDF generators stuffed byte-for-byte into Latin-1
 * (`U+0080..U+00FF` with zero codepoints `> 0x00FF`) inside `/Info` metadata or `/Outlines` bookmarks.
 */
export function decodePdfPossibleMojibake(raw: string): string {
  // IMPORTANT: Do NOT call `.trim()` before Latin-1 byte extraction because JS `.trim()` strips
  // `U+00A0` (NBSP), which is a valid trailing UTF-8 byte in hundreds of CJK chars (e.g. `习` = E4 B9 A0)!
  const asciiTrimmed = String(raw || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
  if (!asciiTrimmed) return '';

  let hasHighLatin1 = 0;
  let hasAboveLatin1 = false;
  for (let i = 0; i < asciiTrimmed.length; i++) {
    const code = asciiTrimmed.charCodeAt(i);
    if (code > 0xff) {
      hasAboveLatin1 = true;
      break;
    }
    if (code >= 0x80) {
      hasHighLatin1 += 1;
    }
  }

  if (!hasAboveLatin1 && hasHighLatin1 >= 2 && typeof TextDecoder !== 'undefined') {
    const bytes = new Uint8Array(asciiTrimmed.length);
    for (let i = 0; i < asciiTrimmed.length; i++) {
      bytes[i] = asciiTrimmed.charCodeAt(i) & 0xff;
    }
    for (const enc of ['utf-8', 'gb18030'] as const) {
      try {
        const decoded = new TextDecoder(enc, { fatal: true }).decode(bytes).trim();
        if (decoded && /[\u4e00-\u9fff\u3040-\u30ff]/.test(decoded)) {
          return decoded;
        }
      } catch {
        // Try next encoding
      }
    }
  }
  return asciiTrimmed.trim();
}

// Unmapped Identity-H CID subset fonts emit raw glyph indices into control chars, PUA, replacement chars,
// orphan combining diacritics, or exotic low-CID Unicode blocks (e.g. Sinhala U+0D80..U+0DFF `හංෲ...n`).
// Deliberately excludes ASCII, Latin Extended, Greek (math α/β/θ/Σ), Cyrillic, Math/Technical symbols, CJK, and Hangul Syllables.
const UNMAPPED_CID_GARBAGE_CHAR_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u02B0-\u036F\u0530-\u1EFF\u2FF0-\u2FFF\uA000-\uABFF\uE000-\uF8FF\uFB00-\uFDFF\uFE20-\uFE2F\uFFF0-\uFFFF□▯]/u;

const READABLE_STUDY_CHAR_RE =
  /[A-Za-z0-9\u00C0-\u024F\u0370-\u04FF\u3000-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF01-\uFF5E]/u;

/**
 * Returns true when a PDF-extracted text line or paragraph is predominantly unmapped CID font
 * glyph garbage (such as `හංෲ...n` from subsetted vector/logo fonts lacking `/ToUnicode`).
 */
export function isGarbledPdfTextFragment(raw: string): boolean {
  const stripped = String(raw || '')
    .replace(/\*\*\[第\s*\d+\s*页\]\*\*/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  if (!stripped) return false;

  let readable = 0;
  let garbage = 0;
  let nonSpace = 0;

  for (const ch of stripped) {
    if (/\s/.test(ch)) continue;
    nonSpace += 1;
    if (UNMAPPED_CID_GARBAGE_CHAR_RE.test(ch)) {
      garbage += 1;
    } else if (READABLE_STUDY_CHAR_RE.test(ch)) {
      readable += 1;
    }
  }

  if (nonSpace === 0) return false;
  if (garbage > 0 && readable === 0) return true;
  if (garbage >= 2 && garbage / nonSpace >= 0.16) return true;
  if (garbage >= 1 && nonSpace <= 12 && readable <= 2) return true;
  return false;
}

/**
 * Cleans PDF-extracted Markdown by stripping control/PUA/replacement glyphs and discarding
 * lines/paragraphs produced by unmapped CID subset fonts (as well as orphan `**[第 N 页]**` stubs).
 */
export function sanitizePdfExtractedText(raw: string): string {
  if (!raw) return '';
  const cleanedChars = raw.replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uE000-\uF8FF\uFFF0-\uFFFF]/g,
    ''
  );
  const blocks = cleanedChars.split(/\n{2,}/);
  const kept: string[] = [];

  for (const blk of blocks) {
    const t = blk.trim();
    if (!t) continue;
    if (/^<!--\s*dmplan-pdf-page:\s*\d+\s*-->$/i.test(t)) {
      kept.push(t);
      continue;
    }
    if (/^\*\*\[第\s*\d+\s*页\]\*\*$/.test(t)) {
      kept.push(t);
      continue;
    }
    const cleanLines = t
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => {
        const lt = l.trim();
        if (!lt) return false;
        if (/^<!--\s*dmplan-pdf-page:\s*\d+\s*-->$/i.test(lt)) return true;
        if (/^\*\*\[第\s*\d+\s*页\]\*\*$/.test(lt)) return true;
        return !isGarbledPdfTextFragment(lt);
      });
    if (cleanLines.length > 0) {
      kept.push(cleanLines.join('\n'));
    }
  }

  // Drop orphan `**[第 N 页]**` headers that have no surviving prose block after them
  const finalBlocks: string[] = [];
  for (let i = 0; i < kept.length; i++) {
    const cur = kept[i];
    if (/^\*\*\[第\s*\d+\s*页\]\*\*$/.test(cur)) {
      const next = kept[i + 1];
      if (
        !next ||
        /^\*\*\[第\s*\d+\s*页\]\*\*$/.test(next) ||
        /^<!--\s*dmplan-pdf-page:\s*\d+\s*-->$/i.test(next)
      ) {
        continue;
      }
    }
    finalBlocks.push(cur);
  }

  return finalBlocks.join('\n\n').trim();
}

export function extractPdfPageMarker(sectionContent: string): number | null {
  const m = String(sectionContent || '').match(/<!--\s*dmplan-pdf-page:\s*(\d+)\s*-->/i);
  if (!m) return null;
  const page = parseInt(m[1], 10);
  return Number.isFinite(page) && page >= 1 ? page : null;
}

function isPdfDocumentLike(doc: Pick<ReadingDocument, 'format' | 'sourceFileName'>): boolean {
  if (doc.format === 'pdf') return true;
  return /\.pdf$/i.test((doc.sourceFileName || '').trim());
}

/**
 * Generates a clean, human-readable preview summary for any ReadingDocument on the 3D Bookshelf,
 * guaranteeing zero unmapped-font mojibake (even on legacy pre-imported PDF books).
 */
export function buildCleanDocumentSummaryPreview(doc: ReadingDocument): string {
  if (doc.docNote?.trim()) {
    return doc.docNote.trim();
  }
  const isPdf = isPdfDocumentLike(doc);
  for (let i = 0; i < Math.min(doc.sections.length, 8); i++) {
    const rawContent = doc.sections[i]?.content || '';
    const cleaned = isPdf ? sanitizePdfExtractedText(rawContent) : rawContent;
    const plain = cleaned
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\*\*\[第\s*\d+\s*页\]\*\*/g, '')
      .replace(/^>\s*(?:当前页段|本节位于|已离线载入)[^\n]*$/gm, '')
      .replace(/[#>*`[\]()!-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (plain.length >= 10 && !isGarbledPdfTextFragment(plain)) {
      return plain.slice(0, 140);
    }
  }

  if (doc.sections.length > 1) {
    const sampleHeadings = doc.sections
      .map((s) => decodePdfPossibleMojibake(s.heading))
      .filter((h) => h && !isGarbledPdfTextFragment(h))
      .slice(0, 4);
    if (sampleHeadings.length > 0) {
      return `收录「${sampleHeadings.join('」「')}」等共 ${doc.sections.length} 个目录小节 · 点击左侧「继续沉浸精读」开启高清阅读与随书笔记。`;
    }
  }

  return '点击左侧「继续沉浸精读与随书笔记」，即可边读原版页面边在右侧吸顶笔记栏记录公式推导与读书心得。';
}

/**
 * Automatically sanitizes already-imported PDF documents in `dmplan-store.json` on load
 * so legacy books with unmapped CID glyph garbage (`第 3 页 හංෲ...n`) or Latin-1 bookmark
 * mojibake become clean immediately without requiring the user to delete and re-import.
 */
export function sanitizeLegacyPdfDocument(doc: ReadingDocument): ReadingDocument {
  if (!isPdfDocumentLike(doc)) {
    return doc;
  }

  const fallbackName = (doc.sourceFileName || '')
    .replace(/\.pdf$/i, '')
    .trim();
  const decodedTitle = decodePdfPossibleMojibake(doc.title || '');
  const cleanTitle =
    decodedTitle && !isGarbledPdfTextFragment(decodedTitle)
      ? decodedTitle
      : fallbackName || doc.title || '未命名 PDF 文档';

  const decodedAuthor = doc.author ? decodePdfPossibleMojibake(doc.author) : '';
  const cleanAuthor =
    decodedAuthor && !isGarbledPdfTextFragment(decodedAuthor)
      ? decodedAuthor
      : undefined;

  let changed = cleanTitle !== doc.title || cleanAuthor !== doc.author;

  const nextSections = (Array.isArray(doc.sections) ? doc.sections : []).map((sec, idx) => {
    const markerPage = extractPdfPageMarker(sec.content || '');
    const decodedHeading = decodePdfPossibleMojibake(sec.heading || '');
    const cleanHeading =
      decodedHeading && !isGarbledPdfTextFragment(decodedHeading)
        ? decodedHeading
        : markerPage
        ? `第 ${markerPage} 页`
        : `第 ${idx + 1} 节`;

    let nextContent = sanitizePdfExtractedText(sec.content || '');
    const bodyWithoutMarker = nextContent
      .replace(/^<!--\s*dmplan-pdf-page:\s*\d+\s*-->\s*/i, '')
      .trim();

    if (!bodyWithoutMarker) {
      const prefix = markerPage ? `<!-- dmplan-pdf-page: ${markerPage} -->\n\n` : '';
      const pageDesc = markerPage ? `（第 ${markerPage} 页起）` : '';
      nextContent = `${prefix}> 当前页段${pageDesc}主要为扫描图像或矢量版式，已默认启用高清「原版页面画布」呈现，可在右侧笔记栏随时记录推导与截图。`;
    } else if (markerPage && !/^<!--\s*dmplan-pdf-page:/i.test(nextContent)) {
      nextContent = `<!-- dmplan-pdf-page: ${markerPage} -->\n\n${nextContent}`;
    }

    if (cleanHeading !== sec.heading || nextContent !== sec.content) {
      changed = true;
    }

    return {
      ...sec,
      heading: cleanHeading,
      content: nextContent,
    };
  });

  if (!changed) {
    return doc;
  }

  const rebuiltMarkdown = [
    `# ${cleanTitle}`,
    ...nextSections.map((s) => `## ${s.heading}\n\n${s.content}`),
  ].join('\n\n');

  return {
    ...doc,
    title: cleanTitle,
    author: cleanAuthor,
    sections: nextSections,
    markdown: rebuiltMarkdown,
  };
}
