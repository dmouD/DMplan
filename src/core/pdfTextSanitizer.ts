import type { PassageHighlight, ReadingDocument, ReadingSection } from '../types/models';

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
    for (const enc of ['utf-8', 'gb18030', 'big5'] as const) {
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
 * Escapes leading `#` characters inside PDF-extracted body text (`# 矩阵乘积` -> `\# 矩阵乘积`)
 * so Python / Shell / C preprocessor comments in PDF pages are NEVER mistaken for Markdown headings
 * and split into bogus chapters by `parseMarkdownToStudyPack`.
 */
export function escapeMarkdownHeadingsInPdfBody(raw: string): string {
  if (!raw) return '';
  return raw.replace(/^([ \t]*)#(#*[ \t]+)/gm, '$1\\#$2');
}

/**
 * Infers clean visual outline depth (`2` = top-level Chapter `##`, `3` = numbered Sub-section `###`)
 * from a PDF bookmark heading such as `第1章 神经网络的复习` (2) vs `1.2 神经网络的推理` / `A.1 sigmoid函数` (3).
 */
export function inferPdfSectionLevel(heading: string, explicitLevel?: number): 2 | 3 {
  if (explicitLevel && explicitLevel >= 3) return 3;
  const normalized = String(heading || '')
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
  if (/^(?:[A-Z]|\d+)\.\d+(?:\.\d+)*\b/i.test(normalized)) {
    return 3;
  }
  return 2;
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

const FRONT_MATTER_BOILERPLATE_HEADING_RE =
  /^(?:封面|扉页|扉頁|书名页?|書名頁?|版权(?:页|声明|信息)?|版權(?:頁|聲明|信息)?|数字版权声明|目录|目錄|总目录|目录及概述|简介|簡介|作译者介绍|本书附赠资源兑换方法|contents|table\s+of\s+contents|toc|cover(?:\s+page)?|title\s*page|copyright|(?:封面与扉页|前言与导读)\s*[(\uff08]第\s*1[^)\uff09]*页[)\uff09])$/i;

const MIRROR_DOMAIN_WATERMARK_TRAIL_RE =
  /\s*[(\[（【][^)\]）】]*(?:z-lib(?:rary)?|1lib|singlelogin|annas-archive|libgen|b-ok|zlib|zlibrary|ebookee|it-ebooks|allitebooks)[^)\]）】]*[)\]）】]\s*$/i;

const EDITION_OR_VOLUME_DESCRIPTOR_RE =
  /(?:第[一二三四五六七八九十百零\d]+\s*[版册卷季部篇辑印]|(?:\d+(?:st|nd|rd|th)?\s*)?ed(?:ition)?\.?\b|vol(?:ume)?\.?\s*\d+|part\s*\d+|上册|下册|中册|全[一二三四五六七八九十\d]*册|中文版|英文版|双语版|影印版|修订版|珍藏版|典藏版|彩图版|全彩版|高清版|扫描版|文字版|完整版|精校版|译本|原书第|\b(?:19|20)\d{2}\b|pdf|epub|mobi|azw3)/i;

/**
 * Returns true when a PDF `/Info` `Title` is printer-spooler / typesetting garbage
 * (such as `Microsoft Word - titlepage.doc`, `cover.indd`, `C:\book\ch1.doc`, or `Untitled`).
 */
export function isJunkPdfMetadataTitle(rawTitle: string): boolean {
  const t = String(rawTitle || '')
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
  if (!t || t.length < 2) return true;
  if (isGarbledPdfTextFragment(t)) return true;

  // Virtual PDF printer & Office / DTP spooler job names (e.g. "Microsoft Word - titlepage.doc")
  if (
    /^(?:microsoft\s+(?:word|powerpoint|excel|visio|office|outlook|publisher)|acrobat\s+distiller|adobe\s+(?:indesign|illustrator|photoshop|acrobat|framemaker)|quarkxpress|wps\s*(?:文字|演示|表格|文档|office)|foxit|camscanner|扫描全能王|pdf\s*(?:creator|factory|print|maker)|pscript5?\.dll)\b/i.test(
      t
    )
  ) {
    return true;
  }

  // Raw source / typesetting filenames with file extensions (e.g. "titlepage.doc", "book.dvi", "cover.indd")
  if (
    /\.(?:docx?|pptx?|xlsx?|rtf|odt|indd|qxd|fm|dvi|tex|ps|eps|prn|plt|tmp|bak|bmp|jpe?g|png|tiff?|pdf|html?|xml|md|txt)$/i.test(
      t
    )
  ) {
    return true;
  }

  // Local filesystem paths embedded by legacy PostScript drivers
  if (
    /^[A-Za-z]:[\\/]/.test(t) ||
    /(?:^|[\s"'])(?:\/Users\/|\/home\/|\\Users\\|\\Documents and Settings\\)/i.test(t)
  ) {
    return true;
  }

  // Generic placeholder, TOC, or front-matter section titles (e.g. Calibre/GitBook "Table of Contents", "SUMMARY", "README")
  if (
    /^(?:untitled(?:\s*[-_]?\s*\d+)?|noname|no\s*title|document\s*\d*|doc\s*\d*|book\s*\d*|slide\s*\d+|presentation\s*\d*|page\s*\d+|title\s*page|titlepage|front\s*matter|cover(?:\s*page)?|table\s+of\s+contents|contents|toc|summary|index|readme|introduction|preface|foreword|acknowledg(?:e)?ments?|appendix|bibliography|references|glossary|colophon|copyright(?:\s+page|\s+notice)?|dedication|about\s+the\s+authors?|(?:chapter|part|section|unit|lecture)\s+\d+|gitbook|calibre|sphinx|jupyter(?:\s+notebook)?|未知(?:书名|标题)?|未命名(?:文档)?|新建\s*(?:microsoft|wps|文本文档|文档).*|演示文稿\s*\d*|工作簿\s*\d*|封面|扉页|扉頁|书名页?|書名頁?|目录|目錄|总目录|简介|簡介|前言|序|序言|导读|導讀|概述|索引|附录|参考文献|致谢|版权(?:页|声明|信息)?|版權(?:頁|聲明|信息)?)$/i.test(
      t
    )
  ) {
    return true;
  }

  // Pure numbers/punctuation or opaque hex hash strings without readable letters/CJK
  if (!/[A-Za-z\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/.test(t)) {
    return true;
  }
  if (/^[0-9a-f_-]{12,}$/i.test(t)) {
    return true;
  }

  return false;
}

/**
 * Returns true when a PDF `/Info` `Author` is a generic OS login / OEM account placeholder
 * (such as `user`, `Administrator`, `Windows 用户`, `Microsoft Office User`, or `DESKTOP-XXXX`).
 */
export function isJunkPdfMetadataAuthor(rawAuthor: string): boolean {
  const a = String(rawAuthor || '')
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
  if (!a) return true;
  if (/^[A-Za-z0-9_.-]$/.test(a)) return true;
  if (isGarbledPdfTextFragment(a)) return true;

  if (
    /^(?:user|users|admin|administrator|owner|guest|root|system|default|pc|my\s*pc|mypc|laptop|desktop|computer|workstation|windows\s*用户|windows\s*user|microsoft\s*(?:office\s*)?user|office\s*user|wps\s*user|adobe\s*user|acrobat|distiller|hp|dell|lenovo|thinkpad|asus|acer|msi|huawei|xiaomi|macbook|imac|apple|unknown|unnamed|anonymous|none|null|nil|n\/a|na|author|creator|editor|test|temp)$/i.test(
      a
    )
  ) {
    return true;
  }

  if (/^(?:win|desktop|laptop|user|admin|pc)-[a-z0-9_-]{3,}$/i.test(a)) {
    return true;
  }

  if (
    /\.(?:docx?|pptx?|xlsx?|indd|pdf|exe|dll)$/i.test(a) ||
    /^microsoft\s+/i.test(a)
  ) {
    return true;
  }

  return false;
}

/**
 * Extracts a clean book title and optional author from an ebook filename (or mirror-watermarked title),
 * stripping trailing mirror domain watermarks like `(z-library.sk, 1lib.sk, z-lib.sk)` and separating
 * trailing `(作者)` (e.g. `STL源码剖析 (侯捷)`) while keeping edition markers like `（第六版）` in the title.
 */
export function parseCleanBookFilenameMeta(
  rawName: string,
  options?: { isFileName?: boolean; extractAuthor?: boolean }
): { title: string; author?: string; hadMirrorWatermark: boolean } {
  const isFileName = options?.isFileName ?? true;
  let working = String(rawName || '').trim();
  if (isFileName) {
    working = working.replace(/\.(?:mdx|md|markdown|pdf|epub|txt)$/i, '').trim();
  }

  let hadMirrorWatermark = false;
  while (MIRROR_DOMAIN_WATERMARK_TRAIL_RE.test(working)) {
    hadMirrorWatermark = true;
    working = working.replace(MIRROR_DOMAIN_WATERMARK_TRAIL_RE, '').trim();
  }

  let extractedAuthor: string | undefined;
  if (options?.extractAuthor || hadMirrorWatermark) {
    const trailingParenMatch = working.match(
      /^(.+?)\s*[(\uff08]([^()\uff08\uff09]{2,64})[)\uff09]\s*$/
    );
    if (trailingParenMatch) {
      const candidateTitle = trailingParenMatch[1].trim();
      const candidateAuthor = trailingParenMatch[2]
        .replace(/\s*,\s*/g, ', ')
        .trim();
      if (
        candidateTitle.length >= 2 &&
        /[A-Za-z\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/.test(candidateAuthor) &&
        !EDITION_OR_VOLUME_DESCRIPTOR_RE.test(candidateAuthor) &&
        !isJunkPdfMetadataAuthor(candidateAuthor)
      ) {
        working = candidateTitle;
        extractedAuthor = candidateAuthor;
      }
    }
  }

  return {
    title: working,
    author: extractedAuthor,
    hadMirrorWatermark,
  };
}

const HAS_CJK_OR_KANA_HANGUL_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/u;

/**
 * Returns true when the cleaned filename title should win over the PDF internal `/Info` `Title`:
 * - `pdfMetaTitle` is missing or flagged as spooler/TOC/placeholder junk; OR
 * - `fileTitle` is a descriptive CJK book name (e.g. `利用Python进行数据分析 原书第2版`) whereas
 *   `pdfMetaTitle` has zero CJK characters (pure ASCII template/English string).
 */
export function shouldPreferFilenameTitleOverPdfMeta(
  fileTitle: string,
  pdfMetaTitle: string
): boolean {
  const cleanMeta = String(pdfMetaTitle || '').trim();
  const cleanFile = String(fileTitle || '').trim();
  if (!cleanMeta || isJunkPdfMetadataTitle(cleanMeta)) {
    return true;
  }
  if (
    cleanFile &&
    !isJunkPdfMetadataTitle(cleanFile) &&
    HAS_CJK_OR_KANA_HANGUL_RE.test(cleanFile) &&
    !HAS_CJK_OR_KANA_HANGUL_RE.test(cleanMeta)
  ) {
    return true;
  }
  return false;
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
  const extractSectionProse = (secContent: string): string => {
    const cleaned = isPdf ? sanitizePdfExtractedText(secContent) : secContent;
    return cleaned
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\*\*\[第\s*\d+\s*页\]\*\*/g, '')
      .replace(/^>\s*(?:当前页段|本节位于|本章起始于|已离线载入)[^\n]*$/gm, '')
      .replace(/[#>*`[\]()!\\-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  // Skip front-cover / title-page / copyright / TOC OCR fragments when real preface/chapter sections exist
  const skipFrontBoilerplate = doc.sections.length > 2;
  for (let i = 0; i < Math.min(doc.sections.length, 12); i++) {
    const sec = doc.sections[i];
    if (!sec) continue;
    const normHeading = decodePdfPossibleMojibake(sec.heading || '')
      .replace(/[\u3000\s]+/g, '')
      .trim();
    if (skipFrontBoilerplate && FRONT_MATTER_BOILERPLATE_HEADING_RE.test(normHeading)) {
      continue;
    }
    const plain = extractSectionProse(sec.content || '');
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
 * Automatically sanitizes already-imported PDF documents in `dmplan-store.json` on load:
 * 1. Folds bogus marker-less Python/Shell `# comment` sections (e.g. `矩阵乘积>>> A = np.array...`)
 *    back into their enclosing real PDF bookmark section while preserving 100% of notes & highlights.
 * 2. Strips unmapped CID glyph garbage (`第 3 页 හංෲ...n`) and recovers Latin-1 bookmark mojibake.
 * 3. Normalizes chapter (`level: 2`) vs numbered sub-section (`1.2 ...`, `level: 3`) indentation.
 */
export function sanitizeLegacyPdfDocument(doc: ReadingDocument): ReadingDocument {
  if (!isPdfDocumentLike(doc)) {
    return doc;
  }

  const fileMeta = parseCleanBookFilenameMeta(doc.sourceFileName || '', {
    isFileName: true,
    extractAuthor: true,
  });
  const decodedTitle = decodePdfPossibleMojibake(doc.title || '');
  const titleMeta = parseCleanBookFilenameMeta(decodedTitle, {
    isFileName: false,
    extractAuthor: false,
  });

  const cleanTitle = !shouldPreferFilenameTitleOverPdfMeta(
    fileMeta.title,
    decodedTitle
  )
    ? titleMeta.hadMirrorWatermark && titleMeta.title
      ? titleMeta.title
      : decodedTitle
    : fileMeta.title || doc.title || '未命名 PDF 文档';

  const decodedAuthor = doc.author ? decodePdfPossibleMojibake(doc.author) : '';
  const cleanAuthor =
    decodedAuthor && !isJunkPdfMetadataAuthor(decodedAuthor)
      ? decodedAuthor
      : titleMeta.author || fileMeta.author || undefined;

  let changed = cleanTitle !== doc.title || cleanAuthor !== doc.author;
  let remappedLastSectionId = doc.lastSectionId;

  const rawSections = Array.isArray(doc.sections) ? doc.sections : [];
  const hasAnyPageMarker = rawSections.some(
    (s) => extractPdfPageMarker(s?.content || '') !== null
  );

  const mergedSections: ReadingSection[] = [];

  for (let idx = 0; idx < rawSections.length; idx++) {
    const sec = rawSections[idx];
    const markerPage = extractPdfPageMarker(sec.content || '');

    // Any marker-less section inside a page-marked PDF document was split out by an unescaped `# comment`
    // line in the extracted page text (e.g. Python `# 矩阵乘积`, `# 初始化权重和偏置`). Fold it back!
    if (hasAnyPageMarker && markerPage === null && mergedSections.length > 0) {
      changed = true;
      const parent = mergedSections[mergedSections.length - 1];
      const extraHashes = '#'.repeat(Math.max(0, Math.min(2, (sec.level || 1) - 1)));
      const commentHeading = (sec.heading || '').trim();
      const restoredCommentLine = commentHeading
        ? `\\#${extraHashes} ${commentHeading}`
        : '';
      const cleanedBogusBody = escapeMarkdownHeadingsInPdfBody(
        sanitizePdfExtractedText(sec.content || '')
      );
      const foldedChunk = [restoredCommentLine, cleanedBogusBody]
        .filter(Boolean)
        .join('\n\n');

      if (foldedChunk) {
        parent.content = `${parent.content.trimEnd()}\n\n${foldedChunk}`;
      }
      if (sec.note?.trim()) {
        parent.note = parent.note?.trim()
          ? `${parent.note.trim()}\n\n${sec.note.trim()}`
          : sec.note.trim();
        parent.noteUpdatedAt = sec.noteUpdatedAt || parent.noteUpdatedAt;
      }
      if (Array.isArray(sec.highlights) && sec.highlights.length > 0) {
        const movedHighlights: PassageHighlight[] = sec.highlights.map((hl) => ({
          ...hl,
          sectionId: parent.id,
        }));
        parent.highlights = [...(parent.highlights || []), ...movedHighlights];
      }
      if (remappedLastSectionId === sec.id) {
        remappedLastSectionId = parent.id;
      }
      continue;
    }

    const decodedHeading = decodePdfPossibleMojibake(sec.heading || '')
      .replace(/[\u3000\s]+/g, ' ')
      .trim();
    const cleanHeading =
      decodedHeading && !isGarbledPdfTextFragment(decodedHeading)
        ? decodedHeading
        : markerPage
        ? `第 ${markerPage} 页`
        : `第 ${idx + 1} 节`;

    const cleanLevel = inferPdfSectionLevel(
      cleanHeading,
      sec.level >= 3 ? 3 : 2
    );

    let nextContent = escapeMarkdownHeadingsInPdfBody(
      sanitizePdfExtractedText(sec.content || '')
    );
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

    if (
      cleanHeading !== sec.heading ||
      cleanLevel !== sec.level ||
      nextContent !== sec.content
    ) {
      changed = true;
    }

    mergedSections.push({
      ...sec,
      heading: cleanHeading,
      level: cleanLevel,
      content: nextContent,
      highlights: Array.isArray(sec.highlights) ? sec.highlights : [],
    });
  }

  if (
    mergedSections.length > 0 &&
    (!remappedLastSectionId ||
      !mergedSections.some((s) => s.id === remappedLastSectionId))
  ) {
    remappedLastSectionId = mergedSections[0].id;
    if (remappedLastSectionId !== doc.lastSectionId) {
      changed = true;
    }
  }

  if (!changed) {
    return doc;
  }

  const rebuiltMarkdown = [
    `# ${cleanTitle}`,
    ...mergedSections.map(
      (s) => `${s.level >= 3 ? '###' : '##'} ${s.heading}\n\n${s.content}`
    ),
  ].join('\n\n');

  return {
    ...doc,
    title: cleanTitle,
    author: cleanAuthor,
    sections: mergedSections,
    lastSectionId: remappedLastSectionId,
    markdown: rebuiltMarkdown,
  };
}
