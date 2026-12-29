import { unzipSync } from 'fflate';
import { markdownImageTag, parseJsxAttr } from './markdownSyntax';
import {
  protectMarkdownCode,
  rewriteCompanionImages,
  splitMarkdownFrontmatter,
  trimMarkdownEdges,
} from './markdownImport';
import {
  BookFormat,
  ImportedFile,
  ReadingDocument,
  ReadingSection,
  SpineThemeKey,
} from '../types/models';
import {
  base64ToUint8,
  normalizeMediaExtAndMime,
  storeMediaBlob,
  storeMediaBytes,
} from './mediaStorage';
import {
  OpenedPdfSession,
  openPdfSessionFromBlob,
  openPdfSessionFromMediaUri,
} from './pdfRangeLoader';
import {
  buildCleanDocumentSummaryPreview,
  decodePdfPossibleMojibake,
  escapeMarkdownHeadingsInPdfBody,
  extractPdfPageMarker,
  getPdfDocumentInitDefaults,
  inferPdfSectionLevel,
  isGarbledPdfTextFragment,
  isJunkPdfMetadataAuthor,
  isJunkPdfMetadataTitle,
  parseCleanBookFilenameMeta,
  sanitizeLegacyPdfDocument,
  sanitizePdfExtractedText,
  shouldPreferFilenameTitleOverPdfMeta,
} from './pdfTextSanitizer';

export {
  buildCleanDocumentSummaryPreview,
  decodePdfPossibleMojibake,
  escapeMarkdownHeadingsInPdfBody,
  extractPdfPageMarker,
  getPdfDocumentInitDefaults,
  inferPdfSectionLevel,
  isGarbledPdfTextFragment,
  isJunkPdfMetadataAuthor,
  isJunkPdfMetadataTitle,
  parseCleanBookFilenameMeta,
  sanitizeLegacyPdfDocument,
  sanitizePdfExtractedText,
  shouldPreferFilenameTitleOverPdfMeta,
};

export interface SpineThemePalette {
  key: SpineThemeKey;
  label: string;
  spineBg: string;
  spineEdgeDark: string;
  spineHighlight: string;
  spineText: string;
  spineMuted: string;
  coverPaperBg: string;
  coverFrameBorder: string;
  coverAccent: string;
  badgeBg: string;
}

export const BOOK_SPINE_THEMES: Record<SpineThemeKey, SpineThemePalette> = {
  emerald: {
    key: 'emerald',
    label: '薄荷翠绿',
    spineBg: 'linear-gradient(90deg, #0b5d46 0%, #118464 18%, #0e7256 82%, #084735 100%)',
    spineEdgeDark: '#06392b',
    spineHighlight: 'rgba(236,253,245,0.2)',
    spineText: '#f0fdf8',
    spineMuted: 'rgba(240,253,248,0.72)',
    coverPaperBg: '#ffffff',
    coverFrameBorder: '#12ad7f',
    coverAccent: '#0f9f73',
    badgeBg: '#12ad7f',
  },
  teal: {
    key: 'teal',
    label: '孔雀松石',
    spineBg: 'linear-gradient(90deg, #0f4c5c 0%, #16697a 18%, #125a69 82%, #0a3844 100%)',
    spineEdgeDark: '#082c36',
    spineHighlight: 'rgba(236,254,255,0.18)',
    spineText: '#f0fdfa',
    spineMuted: 'rgba(240,253,250,0.7)',
    coverPaperBg: '#ffffff',
    coverFrameBorder: '#16697a',
    coverAccent: '#0e7490',
    badgeBg: '#0e7490',
  },
  navy: {
    key: 'navy',
    label: '深海靛蓝',
    spineBg: 'linear-gradient(90deg, #162b49 0%, #21406b 18%, #1c365b 82%, #102038 100%)',
    spineEdgeDark: '#0c182b',
    spineHighlight: 'rgba(239,246,255,0.18)',
    spineText: '#f1f5f9',
    spineMuted: 'rgba(241,245,249,0.7)',
    coverPaperBg: '#ffffff',
    coverFrameBorder: '#21406b',
    coverAccent: '#1d4ed8',
    badgeBg: '#21406b',
  },
  ocean: {
    key: 'ocean',
    label: '晴空蔚蓝',
    spineBg: 'linear-gradient(90deg, #124670 0%, #1b649e 18%, #165587 82%, #0d3556 100%)',
    spineEdgeDark: '#0a2942',
    spineHighlight: 'rgba(224,242,254,0.2)',
    spineText: '#f0f9ff',
    spineMuted: 'rgba(240,249,255,0.72)',
    coverPaperBg: '#ffffff',
    coverFrameBorder: '#0284c7',
    coverAccent: '#0284c7',
    badgeBg: '#0284c7',
  },
  slate: {
    key: 'slate',
    label: '青黛岩灰',
    spineBg: 'linear-gradient(90deg, #243242 0%, #33465c 18%, #2b3b4e 82%, #192430 100%)',
    spineEdgeDark: '#131b24',
    spineHighlight: 'rgba(248,250,252,0.16)',
    spineText: '#f8fafc',
    spineMuted: 'rgba(248,250,252,0.68)',
    coverPaperBg: '#ffffff',
    coverFrameBorder: '#33465c',
    coverAccent: '#334155',
    badgeBg: '#33465c',
  },
  indigo: {
    key: 'indigo',
    label: '星云靛紫',
    spineBg: 'linear-gradient(90deg, #2b2658 0%, #3f377f 18%, #352f6d 82%, #1f1b42 100%)',
    spineEdgeDark: '#171433',
    spineHighlight: 'rgba(238,242,255,0.18)',
    spineText: '#f5f3ff',
    spineMuted: 'rgba(245,243,255,0.7)',
    coverPaperBg: '#ffffff',
    coverFrameBorder: '#4f46e5',
    coverAccent: '#4f46e5',
    badgeBg: '#4338ca',
  },
  forest: {
    key: 'forest',
    label: '松林森绿',
    spineBg: 'linear-gradient(90deg, #173b30 0%, #225747 18%, #1d4a3c 82%, #102b23 100%)',
    spineEdgeDark: '#0c201a',
    spineHighlight: 'rgba(236,253,245,0.17)',
    spineText: '#f0fdf4',
    spineMuted: 'rgba(240,253,244,0.7)',
    coverPaperBg: '#ffffff',
    coverFrameBorder: '#225747',
    coverAccent: '#15803d',
    badgeBg: '#225747',
  },
  amber: {
    key: 'amber',
    label: '琥珀暖金',
    spineBg: 'linear-gradient(90deg, #6d4414 0%, #965f1d 18%, #805018 82%, #52320e 100%)',
    spineEdgeDark: '#40270a',
    spineHighlight: 'rgba(254,243,199,0.2)',
    spineText: '#fffbeb',
    spineMuted: 'rgba(255,251,235,0.72)',
    coverPaperBg: '#ffffff',
    coverFrameBorder: '#b45309',
    coverAccent: '#b45309',
    badgeBg: '#b45309',
  },
};

const LEGACY_SPINE_MAP: Record<string, SpineThemeKey> = {
  burgundy: 'indigo',
  ochre: 'amber',
  terracotta: 'ocean',
  plum: 'indigo',
};

export const SPINE_THEME_KEYS = Object.keys(BOOK_SPINE_THEMES) as SpineThemeKey[];

export const BOOK_FORMAT_META: Record<
  BookFormat,
  { label: string; badgeClass: string; dotColor: string }
> = {
  md: {
    label: 'MD',
    badgeClass:
      'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    dotColor: '#10b981',
  },
  mdx: {
    label: 'MDX',
    badgeClass:
      'border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300',
    dotColor: '#8b5cf6',
  },
  pdf: {
    label: 'PDF',
    badgeClass:
      'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300',
    dotColor: '#f43f5e',
  },
  epub: {
    label: 'EPUB',
    badgeClass:
      'border-amber-500/35 bg-amber-500/14 text-amber-700 dark:text-amber-300',
    dotColor: '#f59e0b',
  },
};

export function inferBookFormat(
  docOrFileName?: Pick<ReadingDocument, 'format' | 'sourceFileName' | 'sourceMediaUri'> | string | null
): BookFormat {
  if (!docOrFileName) return 'md';
  if (typeof docOrFileName === 'string') {
    const lower = docOrFileName.trim().toLowerCase();
    if (lower.endsWith('.mdx')) return 'mdx';
    if (lower.endsWith('.pdf')) return 'pdf';
    if (lower.endsWith('.epub')) return 'epub';
    return 'md';
  }
  if (
    docOrFileName.format === 'md' ||
    docOrFileName.format === 'mdx' ||
    docOrFileName.format === 'pdf' ||
    docOrFileName.format === 'epub'
  ) {
    return docOrFileName.format;
  }
  if (docOrFileName.sourceMediaUri?.toLowerCase().endsWith('.pdf')) {
    return 'pdf';
  }
  return inferBookFormat(docOrFileName.sourceFileName || '');
}

export function pickDeterministicSpineKey(seed: string): SpineThemeKey {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const idx = (hash >>> 0) % SPINE_THEME_KEYS.length;
  return SPINE_THEME_KEYS[idx];
}

export function resolveBookSpineTheme(
  item: { id: string; title?: string; name?: string; spineColor?: string }
): SpineThemePalette {
  const rawKey = item.spineColor || '';
  if (rawKey && rawKey in BOOK_SPINE_THEMES) {
    return BOOK_SPINE_THEMES[rawKey as SpineThemeKey];
  }
  if (rawKey && rawKey in LEGACY_SPINE_MAP) {
    return BOOK_SPINE_THEMES[LEGACY_SPINE_MAP[rawKey]];
  }
  const label = item.title || item.name || '';
  return BOOK_SPINE_THEMES[pickDeterministicSpineKey(`${item.id}::${label}`)];
}

export interface NormalizedBookSource {
  fileName: string;
  format: BookFormat;
  title: string;
  author?: string;
  coverImageUri?: string;
  spineColor?: SpineThemeKey;
  sourceMediaUri?: string;
  pageCount?: number;
  markdown: string;
}

function stripBookExt(fileName: string): string {
  return fileName
    .replace(/\.(mdx|md|markdown|pdf|epub|txt)$/i, '')
    .trim();
}

const CALLOUT_TAG_MAP: Record<string, { kind: string; defaultTitle: string }> = {
  callout: { kind: 'NOTE', defaultTitle: '核心提示' },
  note: { kind: 'NOTE', defaultTitle: '笔记说明' },
  info: { kind: 'NOTE', defaultTitle: '补充信息' },
  tip: { kind: 'TIP', defaultTitle: '学习技巧' },
  hint: { kind: 'TIP', defaultTitle: '解题提示' },
  important: { kind: 'IMPORTANT', defaultTitle: '重要结论' },
  warning: { kind: 'WARNING', defaultTitle: '易错警示' },
  caution: { kind: 'CAUTION', defaultTitle: '特别注意' },
  danger: { kind: 'CAUTION', defaultTitle: '高危陷阱' },
  alert: { kind: 'WARNING', defaultTitle: '重点提醒' },
};

/**
 * Normalizes `.mdx` (or `.md`) content into clean DMplan Markdown while preserving
 * fenced code blocks, `$KaTeX$`, inline `<svg>`, and `deck:` frontmatter directives.
 */
export function normalizeMdxToMarkdown(
  rawSource: string,
  fileName = 'document.mdx'
): {
  markdown: string;
  title?: string;
  author?: string;
  coverImageUri?: string;
} {
  const { block: frontmatterBlock, yaml, body } = splitMarkdownFrontmatter(rawSource);
  let fmTitle: string | undefined;
  let fmAuthor: string | undefined;
  let fmCover: string | undefined;

  if (yaml) {
    const grabYaml = (keys: string[]): string | undefined => {
      const re = new RegExp(
        `^[ \\t]*(?:${keys.join('|')})[ \\t]*[:：][ \\t]*(.+)$`,
        'im'
      );
      const m = yaml.match(re);
      return m ? m[1].trim().replace(/^["']+|["']+$/g, '').trim() || undefined : undefined;
    };
    fmTitle = grabYaml(['title', '标题', '书名']);
    fmAuthor = grabYaml(['author', 'creator', '作者']);
    fmCover = grabYaml(['cover', 'coverImage', 'image', '封面']);
  }

  // Shield examples before checking for MDX, including inline TypeScript generics.
  const code = protectMarkdownCode(body);
  let safeBody = code.text;

  const isMdx = /\.mdx$/i.test(fileName);
  const isBinaryBook = /\.(?:pdf|epub)$/i.test(fileName);
  // Only a named binding list can span multiple lines. Do not consume prose
  // between an "import" example and an unrelated later "from" line.
  const esmImport = /^[ \t]*import[ \t]+(?:(?:[\w$]+(?:[ \t]*,[ \t]*)?)?(?:\{[^{}]*\}|\*[ \t]+as[ \t]+[\w$]+)?[ \t]+from[ \t]+)?['"][^'"\n]+['"];?[ \t]*$/gm;
  const hasExplicitMdxSyntax =
    !isBinaryBook &&
    (esmImport.test(safeBody) ||
      /^[ \t]*export\s+(?:const|let|var|function|default)\s+/m.test(safeBody) ||
      /<(?:Callout|Note|Info|Tip|Hint|Important|Warning|Caution|Danger|Alert|Card|Tab|TabItem|Step|Details|Accordion|Image)\b/.test(
        safeBody
      ));
  if (!isBinaryBook && (isMdx || hasExplicitMdxSyntax)) {
    // 1. Strip MDX JSX block comments {/* ... */}
    safeBody = safeBody.replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

    // 2. Strip top-level ESM import/export statements (preserving exported Markdown content if any)
    safeBody = safeBody.replace(esmImport, '');
    safeBody = safeBody.replace(
      /^[ \t]*export\s+(?:const|let|var|function|default)\s+[^\n;]+;?[ \t]*$/gm,
      ''
    );

    // 3. Convert JSX <img src="..." alt="..." /> or <Image ... /> into Markdown image syntax
    safeBody = safeBody.replace(
      markdownImageTag,
      (full, attrs: string) => {
        // MDX also permits static template literals such as src={`a.svg`}.
        const original = code.restore(attrs);
        const src = parseJsxAttr(original, 'src');
        if (!src) return full;
        const title = parseJsxAttr(original, 'title');
        const alt = parseJsxAttr(original, 'alt') || title || '插图';
        const dest = /\s/.test(src) ? `<${src}>` : src;
        return `![${alt}](${dest}${title ? ' "' + title.replaceAll('"', '\\"') + '"' : ''})`;
      }
    );

    // 4. Convert MDX Callout / Admonition / Alert components into GitHub-flavored callouts
    const calloutNames = Object.keys(CALLOUT_TAG_MAP).join('|');
    const calloutRegex = new RegExp(
      `<(${calloutNames})\\b([^>]*)>([\\s\\S]*?)<\\/\\1>`,
      'gi'
    );
    safeBody = safeBody.replace(
      calloutRegex,
      (_m, rawTag: string, attrs: string, inner: string) => {
        const meta = CALLOUT_TAG_MAP[rawTag.toLowerCase()] || {
          kind: 'NOTE',
          defaultTitle: '提示',
        };
        const attrType = (parseJsxAttr(attrs, 'type') || parseJsxAttr(attrs, 'variant') || '').toLowerCase();
        const mappedKind =
          attrType === 'warning' || attrType === 'warn'
            ? 'WARNING'
            : attrType === 'error' || attrType === 'danger'
            ? 'CAUTION'
            : attrType === 'tip' || attrType === 'success'
            ? 'TIP'
            : attrType === 'important'
            ? 'IMPORTANT'
            : meta.kind;
        const customTitle = parseJsxAttr(attrs, 'title') || meta.defaultTitle;
        const cleanInner = inner
          .trim()
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n');
        return `\n> [!${mappedKind}] **${customTitle}**\n${cleanInner}\n`;
      }
    );

    // 5. Convert <Card title="...">, <Tab title="...">, <TabItem label="...">, <Step title="...">, <Details summary="...">
    safeBody = safeBody.replace(
      /<(Card|Tab|TabItem|Step|Details|Accordion)\b([^>]*)>([\s\S]*?)<\/\1>/g,
      (_m, _tag: string, attrs: string, inner: string) => {
        const heading =
          parseJsxAttr(attrs, 'title') ||
          parseJsxAttr(attrs, 'label') ||
          parseJsxAttr(attrs, 'summary') ||
          parseJsxAttr(attrs, 'value');
        const trimmedInner = inner.trim();
        if (heading) {
          return `\n### ${heading}\n\n${trimmedInner}\n`;
        }
        return `\n${trimmedInner}\n`;
      }
    );

    // 6. Unwrap remaining PascalCase MDX layout tags (<Tabs>, <Cards>, <Steps>, <Bleed>, etc.) while keeping inner Markdown
    safeBody = safeBody.replace(/<\/?[A-Z][A-Za-z0-9.]*(?:\s+[^>]*)?\/?>/g, '');
  }

  // Ensure frontmatter `title` becomes H1 if body lacks a leading H1
  const trimmedBody = trimMarkdownEdges(safeBody);
  const visibleBody = trimmedBody.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const hasH1 = /^ {0,3}#[ \t]+.+/m.test(visibleBody) || /[^\n]\n {0,3}=+[ \t]*$/m.test(visibleBody);
  const withTitle =
    fmTitle && !hasH1 ? `# ${fmTitle}\n\n${trimmedBody}` : trimmedBody;

  const restoredBody = code.restore(withTitle);
  const finalMarkdown = trimMarkdownEdges(frontmatterBlock + restoredBody);

  // Detect cover image from frontmatter or first embedded dmplan-media / data:image link
  let coverImageUri: string | undefined;
  if (
    fmCover &&
    (/^(?:dmplan-media:\/\/|data:image\/)/i.test(fmCover) || /^https?:\/\//i.test(fmCover))
  ) {
    coverImageUri = fmCover;
  } else {
    const firstImgMatch = visibleBody.match(
      /!\[[^\]]*\]\(((?:dmplan-media:\/\/|data:image\/)[^)\s]+)\)/i
    );
    if (firstImgMatch) {
      coverImageUri = firstImgMatch[1];
    }
  }

  return {
    markdown: finalMarkdown,
    title: fmTitle,
    author: fmAuthor,
    coverImageUri,
  };
}

// ============================================================================
// EPUB Offline Archive Parser (ZIP -> OPF -> NCX/Nav -> XHTML Chapters & Cover)
// ============================================================================

function normalizeZipPath(rawPath: string): string {
  // ZIP keys are literal filenames. Only an href carries URL escaping or a fragment.
  const clean = rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  const parts: string[] = [];
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

function resolveRelativeZipPath(baseFilePath: string, relativeHref: string): string {
  if (/^(?:https?:|data:|mailto:|dmplan-media:)/i.test(relativeHref.trim())) {
    return relativeHref.trim();
  }
  const baseDir = baseFilePath.includes('/')
    ? baseFilePath.slice(0, baseFilePath.lastIndexOf('/') + 1)
    : '';
  const path = relativeHref.split(/[?#]/, 1)[0];
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // Some publishers leave literal percent signs unescaped.
  }
  return normalizeZipPath(decoded.startsWith('/') ? decoded : baseDir + decoded);
}

function findZipEntryCaseInsensitive(
  entries: Record<string, Uint8Array>,
  targetPath: string
): Uint8Array | null {
  const norm = normalizeZipPath(targetPath);
  if (entries[norm]) return entries[norm];
  const lower = norm.toLowerCase();
  for (const [k, v] of Object.entries(entries)) {
    if (normalizeZipPath(k).toLowerCase() === lower) {
      return v;
    }
  }
  return null;
}

function convertXhtmlDomToMarkdown(
  doc: Document,
  imageResolver: (rawSrc: string) => string | null
): { heading: string | null; bodyMarkdown: string } {
  let detectedHeading: string | null = null;

  const serializeInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (tag === 'script' || tag === 'style' || tag === 'noscript') return '';
    if (tag === 'br') return '\n';
    if (tag === 'img' || tag === 'image') {
      const rawSrc =
        el.getAttribute('src') ||
        el.getAttribute('xlink:href') ||
        el.getAttribute('href') ||
        '';
      const resolved = rawSrc ? imageResolver(rawSrc) : null;
      if (!resolved) return '';
      const alt = (el.getAttribute('alt') || el.getAttribute('title') || '书中插图').trim();
      return `\n\n![${alt}](${resolved})\n\n`;
    }

    const inner = Array.from(el.childNodes).map(serializeInline).join('');
    if (!inner.trim()) return inner;

    if (tag === 'strong' || tag === 'b') return `**${inner.trim()}**`;
    if (tag === 'em' || tag === 'i') return `*${inner.trim()}*`;
    if (tag === 'code') return `\`${inner.trim()}\``;
    if (tag === 'sup') return `<sup>${inner.trim()}</sup>`;
    if (tag === 'sub') return `<sub>${inner.trim()}</sub>`;
    if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        return `[${inner.trim()}](${href})`;
      }
      return inner;
    }
    return inner;
  };

  const blocks: string[] = [];

  const walkBlock = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || '').trim();
      if (txt) blocks.push(txt);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (tag === 'script' || tag === 'style' || tag === 'head' || tag === 'nav') {
      return;
    }

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      if (!detectedHeading && level <= 3) {
        detectedHeading = text;
        // Skip repeating the primary chapter heading at the very start of the body
        if (blocks.length === 0) return;
      }
      const mdHashes = '#'.repeat(Math.min(4, Math.max(2, level + 1)));
      blocks.push(`${mdHashes} ${text}`);
      return;
    }

    if (tag === 'pre') {
      const codeText = (el.textContent || '').replace(/\r\n/g, '\n').trimEnd();
      if (codeText.trim()) {
        blocks.push(`\`\`\`\n${codeText}\n\`\`\``);
      }
      return;
    }

    if (tag === 'blockquote') {
      const quoteText = Array.from(el.childNodes)
        .map(serializeInline)
        .join('')
        .trim();
      if (quoteText) {
        blocks.push(
          quoteText
            .split('\n')
            .map((l) => `> ${l.trim()}`)
            .join('\n')
        );
      }
      return;
    }

    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(el.children).filter(
        (c) => c.tagName.toLowerCase() === 'li'
      );
      const lines = items
        .map((li, idx) => {
          const itemText = Array.from(li.childNodes)
            .map(serializeInline)
            .join('')
            .replace(/\s*\n\s*/g, ' ')
            .trim();
          if (!itemText) return '';
          return tag === 'ol' ? `${idx + 1}. ${itemText}` : `- ${itemText}`;
        })
        .filter(Boolean);
      if (lines.length > 0) blocks.push(lines.join('\n'));
      return;
    }

    if (tag === 'table') {
      const rows = Array.from(el.querySelectorAll('tr')).map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          (cell.textContent || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
        )
      );
      const nonEmptyRows = rows.filter((r) => r.some(Boolean));
      if (nonEmptyRows.length > 0) {
        const colCount = Math.max(...nonEmptyRows.map((r) => r.length));
        const padRow = (r: string[]) => {
          const padded = [...r];
          while (padded.length < colCount) padded.push('');
          return `| ${padded.join(' | ')} |`;
        };
        const header = padRow(nonEmptyRows[0]);
        const divider = `| ${Array(colCount).fill('---').join(' | ')} |`;
        const rest = nonEmptyRows.slice(1).map(padRow);
        blocks.push([header, divider, ...rest].join('\n'));
      }
      return;
    }

    if (tag === 'hr') {
      blocks.push('---');
      return;
    }

    if (tag === 'img' || tag === 'image' || tag === 'svg') {
      if (tag === 'svg') {
        blocks.push(el.outerHTML);
        return;
      }
      const imgMd = serializeInline(el).trim();
      if (imgMd) blocks.push(imgMd);
      return;
    }

    if (tag === 'p' || tag === 'figcaption' || tag === 'dt' || tag === 'dd') {
      const para = Array.from(el.childNodes).map(serializeInline).join('').trim();
      if (para) blocks.push(para);
      return;
    }

    // Container element (div, section, article, body, figure, main, aside...)
    const hasBlockChildren = Array.from(el.children).some((child) =>
      /^(?:div|section|article|main|aside|header|footer|p|h[1-6]|ul|ol|pre|blockquote|table|figure|dl|hr)$/i.test(
        child.tagName
      )
    );
    if (hasBlockChildren) {
      for (const child of Array.from(el.childNodes)) {
        walkBlock(child);
      }
    } else {
      const text = Array.from(el.childNodes).map(serializeInline).join('').trim();
      if (text) blocks.push(text);
    }
  };

  const root = doc.body || doc.documentElement;
  if (root) {
    for (const child of Array.from(root.childNodes)) {
      walkBlock(child);
    }
  }

  const bodyMarkdown = blocks
    .map((b) => b.trim())
    .filter(Boolean)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { heading: detectedHeading, bodyMarkdown };
}

export async function parseEpubBytesToBook(
  epubBytes: Uint8Array,
  fileName: string
): Promise<NormalizedBookSource> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(epubBytes);
  } catch {
    throw new Error(`EPUB 文件「${fileName}」解压失败，请确认文件未损坏且未添加 DRM 加密`);
  }

  const decoder = new TextDecoder('utf-8');
  const parser = new DOMParser();

  // 1. Locate OPF package path from META-INF/container.xml (or scan for *.opf)
  let opfPath = '';
  const containerRaw = findZipEntryCaseInsensitive(entries, 'META-INF/container.xml');
  if (containerRaw) {
    const containerXml = parser.parseFromString(
      decoder.decode(containerRaw),
      'application/xml'
    );
    const rootfile = containerXml.querySelector('rootfile');
    opfPath = rootfile?.getAttribute('full-path') || '';
  }
  if (!opfPath) {
    const fallbackKey = Object.keys(entries).find((k) => /\.opf$/i.test(k));
    if (fallbackKey) opfPath = fallbackKey;
  }
  let opfBytes = opfPath ? findZipEntryCaseInsensitive(entries, opfPath) : null;
  if (!opfBytes && opfPath) {
    opfPath = resolveRelativeZipPath('', opfPath);
    opfBytes = findZipEntryCaseInsensitive(entries, opfPath);
  }
  if (!opfBytes) {
    throw new Error(`EPUB 文件「${fileName}」缺少有效的 OPF 书籍清单或受 DRM 保护`);
  }

  const opfDoc = parser.parseFromString(decoder.decode(opfBytes), 'application/xml');

  const queryLocalText = (localName: string): string => {
    const all = Array.from(opfDoc.getElementsByTagName('*'));
    const found = all.find(
      (el) =>
        el.localName?.toLowerCase() === localName.toLowerCase() ||
        el.tagName.toLowerCase().endsWith(`:${localName.toLowerCase()}`) ||
        el.tagName.toLowerCase() === localName.toLowerCase()
    );
    return (found?.textContent || '').trim();
  };

  const epubFileMeta = parseCleanBookFilenameMeta(fileName, {
    isFileName: true,
    extractAuthor: true,
  });
  const rawEpubTitle = queryLocalText('title');
  const rawEpubAuthor = queryLocalText('creator');
  const bookTitle =
    (rawEpubTitle && !isJunkPdfMetadataTitle(rawEpubTitle) ? rawEpubTitle : '') ||
    epubFileMeta.title ||
    stripBookExt(fileName) ||
    '未命名电子书';
  const bookAuthor =
    (rawEpubAuthor && !isJunkPdfMetadataAuthor(rawEpubAuthor)
      ? rawEpubAuthor
      : '') ||
    epubFileMeta.author ||
    undefined;

  // 2. Build manifest map: id -> { href, zipPath, mediaType, properties }
  interface ManifestItem {
    id: string;
    href: string;
    zipPath: string;
    mediaType: string;
    properties: string;
  }
  const manifestById = new Map<string, ManifestItem>();
  const manifestByPath = new Map<string, ManifestItem>();

  for (const itemEl of Array.from(opfDoc.getElementsByTagName('*')).filter(
    (el) => el.localName === 'item' || el.tagName.toLowerCase().endsWith(':item')
  )) {
    const id = itemEl.getAttribute('id') || '';
    const href = itemEl.getAttribute('href') || '';
    if (!id || !href) continue;
    const zipPath = resolveRelativeZipPath(opfPath, href);
    const mediaType = (itemEl.getAttribute('media-type') || '').toLowerCase();
    const properties = (itemEl.getAttribute('properties') || '').toLowerCase();
    const record: ManifestItem = { id, href, zipPath, mediaType, properties };
    manifestById.set(id, record);
    manifestByPath.set(zipPath.toLowerCase(), record);
  }

  // Helper to persist an embedded image inside the EPUB ZIP once (deduplicated)
  const storedZipImageCache = new Map<string, string>();
  const persistZipImage = async (zipPath: string): Promise<string | null> => {
    const key = normalizeZipPath(zipPath).toLowerCase();
    if (storedZipImageCache.has(key)) {
      return storedZipImageCache.get(key)!;
    }
    const imgBytes = findZipEntryCaseInsensitive(entries, zipPath);
    if (!imgBytes || imgBytes.length === 0) return null;
    const manifestItem = manifestByPath.get(key);
    const meta =
      normalizeMediaExtAndMime(manifestItem?.mediaType || '') ||
      normalizeMediaExtAndMime(zipPath);
    if (!meta || meta.ext === '.pdf') return null;
    try {
      const saved = await storeMediaBytes(imgBytes, zipPath, meta.mime);
      storedZipImageCache.set(key, saved.uri);
      return saved.uri;
    } catch {
      return null;
    }
  };

  // 3. Extract EPUB Cover Image if available
  let coverImageUri: string | undefined;
  let coverManifest: ManifestItem | undefined = Array.from(manifestById.values()).find(
    (m) => m.properties.split(/\s+/).includes('cover-image')
  );
  if (!coverManifest) {
    const coverMeta = Array.from(opfDoc.getElementsByTagName('*')).find(
      (el) =>
        (el.localName === 'meta' || el.tagName.toLowerCase() === 'meta') &&
        (el.getAttribute('name') || '').toLowerCase() === 'cover'
    );
    const coverId = coverMeta?.getAttribute('content') || '';
    if (coverId && manifestById.has(coverId)) {
      coverManifest = manifestById.get(coverId);
    }
  }
  if (!coverManifest) {
    coverManifest = Array.from(manifestById.values()).find(
      (m) =>
        m.mediaType.startsWith('image/') &&
        (/cover/i.test(m.id) || /cover/i.test(m.href))
    );
  }
  if (coverManifest) {
    const uri = await persistZipImage(coverManifest.zipPath);
    if (uri) coverImageUri = uri;
  }

  // 4. Parse TOC titles from EPUB3 nav or EPUB2 NCX (maps normalized zipPath -> chapter title)
  const tocTitleByZipPath = new Map<string, string>();
  const navItem = Array.from(manifestById.values()).find((m) =>
    m.properties.split(/\s+/).includes('nav')
  );
  if (navItem) {
    const navBytes = findZipEntryCaseInsensitive(entries, navItem.zipPath);
    if (navBytes) {
      const navDoc = parser.parseFromString(decoder.decode(navBytes), 'text/html');
      for (const a of Array.from(navDoc.querySelectorAll('nav a[href], a[href]'))) {
        const href = a.getAttribute('href') || '';
        const label = (a.textContent || '').replace(/\s+/g, ' ').trim();
        if (!href || !label) continue;
        const targetZip = resolveRelativeZipPath(navItem.zipPath, href).toLowerCase();
        if (!tocTitleByZipPath.has(targetZip)) {
          tocTitleByZipPath.set(targetZip, label);
        }
      }
    }
  }
  if (tocTitleByZipPath.size === 0) {
    const ncxItem = Array.from(manifestById.values()).find(
      (m) => m.mediaType.includes('dtbncx') || /\.ncx$/i.test(m.href)
    );
    if (ncxItem) {
      const ncxBytes = findZipEntryCaseInsensitive(entries, ncxItem.zipPath);
      if (ncxBytes) {
        const ncxDoc = parser.parseFromString(
          decoder.decode(ncxBytes),
          'application/xml'
        );
        for (const np of Array.from(ncxDoc.getElementsByTagName('*')).filter(
          (el) => el.localName === 'navPoint' || el.tagName.toLowerCase() === 'navpoint'
        )) {
          const textEl = Array.from(np.getElementsByTagName('*')).find(
            (el) => el.localName === 'text' || el.tagName.toLowerCase() === 'text'
          );
          const contentEl = Array.from(np.getElementsByTagName('*')).find(
            (el) => el.localName === 'content' || el.tagName.toLowerCase() === 'content'
          );
          const label = (textEl?.textContent || '').replace(/\s+/g, ' ').trim();
          const src = contentEl?.getAttribute('src') || '';
          if (label && src) {
            const targetZip = resolveRelativeZipPath(ncxItem.zipPath, src).toLowerCase();
            if (!tocTitleByZipPath.has(targetZip)) {
              tocTitleByZipPath.set(targetZip, label);
            }
          }
        }
      }
    }
  }

  // 5. Walk spine items in reading order and convert XHTML -> Markdown sections
  const spineRefs = Array.from(opfDoc.getElementsByTagName('*'))
    .filter((el) => el.localName === 'itemref' || el.tagName.toLowerCase().endsWith(':itemref'))
    .filter((el) => (el.getAttribute('linear') || 'yes').toLowerCase() !== 'no')
    .map((el) => el.getAttribute('idref') || '')
    .filter(Boolean);

  const chapterBlocks: string[] = [`# ${bookTitle}`];
  let chapterIndex = 0;
  const declaredCover = coverImageUri;

  for (const idref of spineRefs) {
    const item = manifestById.get(idref);
    if (!item) continue;
    if (
      !item.mediaType.includes('html') &&
      !item.mediaType.includes('xml') &&
      !/\.(x?html?|xml)$/i.test(item.zipPath)
    ) {
      continue;
    }
    if (item.properties.split(/\s+/).includes('nav')) continue;

    const rawHtmlBytes = findZipEntryCaseInsensitive(entries, item.zipPath);
    if (!rawHtmlBytes) continue;
    const rawHtml = decoder.decode(rawHtmlBytes);
    const chapterDoc = parser.parseFromString(rawHtml, 'text/html');

    // Pre-persist all images referenced inside this XHTML chapter
    const localImgMap = new Map<string, string>();
    for (const imgEl of Array.from(chapterDoc.querySelectorAll('img, image'))) {
      const rawSrc =
        imgEl.getAttribute('src') ||
        imgEl.getAttribute('xlink:href') ||
        imgEl.getAttribute('href') ||
        '';
      if (!rawSrc || /^(?:https?:|data:|dmplan-media:)/i.test(rawSrc)) continue;
      const targetZip = resolveRelativeZipPath(item.zipPath, rawSrc);
      const uri = await persistZipImage(targetZip);
      if (uri) {
        localImgMap.set(rawSrc, uri);
        if (!coverImageUri) coverImageUri = uri;
      }
    }

    const { heading: domHeading, bodyMarkdown } = convertXhtmlDomToMarkdown(
      chapterDoc,
      (rawSrc) => {
        if (/^(?:https?:|data:|dmplan-media:)/i.test(rawSrc)) return rawSrc;
        return localImgMap.get(rawSrc) ?? null;
      }
    );

    // Only remove a wrapper for the actual cover. Scanned books can consist
    // entirely of images, with the first page doubling as a shelf thumbnail.
    if (chapterIndex === 0 && spineRefs.length > 1 && declaredCover &&
        /^!\[[^\]]*\]\([^)]+\)$/.test(bodyMarkdown) &&
        bodyMarkdown.endsWith(`](${declaredCover})`)) {
      continue;
    }
    if (!bodyMarkdown.trim()) continue;

    chapterIndex += 1;
    const tocTitle = tocTitleByZipPath.get(item.zipPath.toLowerCase());
    const finalHeading =
      tocTitle ||
      domHeading ||
      (chapterDoc.title || '').trim() ||
      `第 ${chapterIndex} 章`;

    chapterBlocks.push(`## ${finalHeading}\n\n${bodyMarkdown}`);
  }

  if (chapterBlocks.length === 1) {
    chapterBlocks.push(
      `## 全书正文\n\n> 该 EPUB 未包含可读文本章节，请检查源文件是否受 DRM 加密保护。`
    );
  }

  return {
    fileName,
    format: 'epub',
    title: bookTitle,
    author: bookAuthor,
    coverImageUri,
    markdown: chapterBlocks.join('\n\n'),
  };
}

// ============================================================================
// PDF Offline Parser &Lazy PDF.js Loader (Cover + Bookmarks + Reflow Sections)
// ============================================================================

let cachedPdfJsPromise: Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> | null =
  null;

export async function getPdfJsModule() {
  if (!cachedPdfJsPromise) {
    cachedPdfJsPromise = (async () => {
      // Polyfill minimal DOMMatrix in headless Vitest/jsdom environments before loading pdf.mjs
      if (typeof globalThis.DOMMatrix === 'undefined') {
        class MinimalDOMMatrix {
          a = 1;
          b = 0;
          c = 0;
          d = 1;
          e = 0;
          f = 0;
          multiplySelf() {
            return this;
          }
          preMultiplySelf() {
            return this;
          }
          translateSelf() {
            return this;
          }
          scaleSelf() {
            return this;
          }
          rotateSelf() {
            return this;
          }
          invertSelf() {
            return this;
          }
        }
        (globalThis as unknown as { DOMMatrix: unknown }).DOMMatrix = MinimalDOMMatrix;
      }

      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const isHeadlessJsdom =
        typeof window === 'undefined' ||
        (typeof navigator !== 'undefined' &&
          /jsdom/i.test(navigator.userAgent || ''));
      if (
        !isHeadlessJsdom &&
        typeof Worker !== 'undefined' &&
        !pdfjs.GlobalWorkerOptions.workerPort &&
        !pdfjs.GlobalWorkerOptions.workerSrc
      ) {
        try {
          const dedicatedWorker = new Worker(
            new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url),
            { type: 'module' }
          );
          pdfjs.GlobalWorkerOptions.workerPort = dedicatedWorker;
        } catch (err) {
          console.warn('[DMplan] Dedicated PDF Worker init fallback:', err);
        }
      }
      return pdfjs;
    })();
  }
  return cachedPdfJsPromise;
}

function reconstructPdfPageMarkdown(
  items: Array<{ str?: string; transform?: number[]; height?: number; hasEOL?: boolean }>
): string {
  const lines: Array<{ y: number; h: number; text: string }> = [];
  let currentLine = '';
  let lastY: number | null = null;
  let lastH = 12;

  for (const item of items) {
    const str = item.str ?? '';
    if (!str && !item.hasEOL) continue;
    const y = Array.isArray(item.transform) ? Number(item.transform[5] ?? 0) : 0;
    const h = Number(item.height || lastH || 12);

    if (lastY !== null && Math.abs(y - lastY) > Math.max(4, h * 0.48)) {
      if (currentLine.trim()) {
        lines.push({ y: lastY, h: lastH, text: currentLine.trim() });
      }
      currentLine = str;
    } else {
      const needSpace =
        currentLine.length > 0 &&
        !currentLine.endsWith(' ') &&
        !str.startsWith(' ') &&
        /[A-Za-z0-9]$/.test(currentLine) &&
        /^[A-Za-z0-9]/.test(str);
      currentLine += (needSpace ? ' ' : '') + str;
    }
    lastY = y;
    if (h > 0) lastH = h;

    if (item.hasEOL && currentLine.trim()) {
      lines.push({ y, h: lastH, text: currentLine.trim() });
      currentLine = '';
      lastY = null;
    }
  }
  if (currentLine.trim() && lastY !== null) {
    lines.push({ y: lastY, h: lastH, text: currentLine.trim() });
  }

  if (lines.length === 0) return '';

  // Merge wrapped prose lines into paragraphs while keeping code/comment lines separate
  const isCodeOrCommentLine = (txt: string): boolean =>
    /^(?:#+\s+|>>>\s*|\.\.\.\s*|(?:def|class|import|from|for|while|if|elif|else|return|try|except|with)\b|self\.[A-Za-z_]|[A-Za-z_][A-Za-z0-9_.,\s]*=\s*[^\s=]|[\[{]\s*\d+[:,\s])/.test(
      txt.trim()
    );

  const paragraphs: string[] = [];
  let buf = lines[0].text;
  let bufIsCode = isCodeOrCommentLine(lines[0].text);
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const cur = lines[i];
    const curIsCode = isCodeOrCommentLine(cur.text);
    const verticalGap = Math.abs(prev.y - cur.y);
    const isLargeGap = verticalGap > Math.max(prev.h, cur.h) * 1.75;
    const endsSentence = /[。！？.!?:：；;]$/.test(buf.trim());
    const looksLikeBulletOrHeading =
      /^(?:[-•*▪]|\d+[.)、]|第[一二三四五六七八九十百\d]+[章节篇部分])\s*/.test(cur.text);

    if (
      isLargeGap ||
      bufIsCode ||
      curIsCode ||
      looksLikeBulletOrHeading ||
      (endsSentence && cur.text.length < 42)
    ) {
      paragraphs.push(buf.trim());
      buf = cur.text;
      bufIsCode = curIsCode;
    } else {
      const joiner =
        /[A-Za-z0-9]$/.test(buf) && /^[A-Za-z0-9]/.test(cur.text) ? ' ' : '';
      buf += joiner + cur.text;
    }
  }
  if (buf.trim()) paragraphs.push(buf.trim());

  // Escape leading `#` so Python / Shell / C preprocessor comments in PDF body NEVER split chapters!
  return escapeMarkdownHeadingsInPdfBody(
    sanitizePdfExtractedText(paragraphs.join('\n\n'))
  );
}

async function renderPdfFirstPageCover(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfDoc: any,
  fileName: string
): Promise<string | undefined> {
  if (
    typeof document === 'undefined' ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || ''))
  ) {
    return undefined;
  }
  try {
    const page = await pdfDoc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetWidth = 480;
    const scale = Math.min(2, Math.max(0.75, targetWidth / Math.max(1, baseViewport.width)));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, canvas, viewport }).promise;

    // Trim excessive blank white bottom margin (common in Calibre/GitBook A4 PDFs where the cover banner sits at the top)
    let exportCanvas = canvas;
    try {
      const { width: cw, height: ch } = canvas;
      const imgData = ctx.getImageData(0, 0, cw, ch).data;
      let lastNonWhiteRow = -1;
      let firstNonWhiteRow = ch;
      for (let y = 0; y < ch; y++) {
        const rowOffset = y * cw * 4;
        for (let x = 4; x < cw - 4; x += 2) {
          const idx = rowOffset + x * 4;
          if (imgData[idx] < 248 || imgData[idx + 1] < 248 || imgData[idx + 2] < 248) {
            if (y < firstNonWhiteRow) firstNonWhiteRow = y;
            lastNonWhiteRow = y;
            break;
          }
        }
      }
      const contentH = lastNonWhiteRow - firstNonWhiteRow + 1;
      const bottomBlankRatio = (ch - 1 - lastNonWhiteRow) / Math.max(1, ch);
      if (
        lastNonWhiteRow > 0 &&
        contentH >= ch * 0.22 &&
        bottomBlankRatio >= 0.24
      ) {
        const cropTop = Math.max(0, firstNonWhiteRow - 10);
        const cropBottom = Math.min(ch, lastNonWhiteRow + 12);
        const cropH = cropBottom - cropTop;
        if (cropH >= 120 && cropH < ch * 0.85) {
          const cropped = document.createElement('canvas');
          cropped.width = cw;
          cropped.height = cropH;
          const cctx = cropped.getContext('2d');
          if (cctx) {
            cctx.fillStyle = '#ffffff';
            cctx.fillRect(0, 0, cw, cropH);
            cctx.drawImage(canvas, 0, cropTop, cw, cropH, 0, 0, cw, cropH);
            exportCanvas = cropped;
          }
        }
      }
    } catch {
      // Fall back to full uncropped page canvas
    }

    const blob: Blob | null = await new Promise((resolve) =>
      exportCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.86)
    );
    if (!blob) return undefined;
    const saved = await storeMediaBlob(blob, `${stripBookExt(fileName)}-cover.jpg`);
    return saved.uri;
  } catch {
    return undefined;
  }
}

export interface ExtractedPdfOutlineChapter {
  title: string;
  startPage: number;
  level: 2 | 3;
}

export async function collectOutlineChaptersFromPdfDoc(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfDoc: any,
  pageCount: number
): Promise<ExtractedPdfOutlineChapter[]> {
  interface RawOutlineNode {
    title: string;
    startPage: number;
    depth: number;
    order: number;
  }
  const chapters: RawOutlineNode[] = [];
  let seq = 0;

  try {
    const outline = await pdfDoc.getOutline();
    if (Array.isArray(outline) && outline.length > 0) {
      // Unwrap single root book-title wrapper bookmark if the entire outline sits under 1 root node
      const rootNodes =
        outline.length === 1 &&
        Array.isArray(outline[0]?.items) &&
        outline[0].items.length >= 2
          ? outline[0].items
          : outline;

      const MAX_OUTLINE_CHAPTERS = 240;
      const outlineDeadline =
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 1800;
      const nowClock = () =>
        typeof performance !== 'undefined' ? performance.now() : Date.now();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const resolveSingleNodePage = async (node: any): Promise<number | null> => {
        try {
          let dest = node.dest;
          if (typeof dest === 'string') {
            dest = await pdfDoc.getDestination(dest);
          }
          if (Array.isArray(dest) && dest[0]) {
            const pageIdx = await pdfDoc.getPageIndex(dest[0]);
            const pageNum = pageIdx + 1;
            if (pageNum >= 1 && pageNum <= pageCount) {
              return pageNum;
            }
          }
        } catch {
          // Skip unresolvable bookmark destination
        }
        return null;
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const collectOutline = async (nodes: any[], depth: number) => {
        const BATCH_SIZE = 12;
        for (let offset = 0; offset < nodes.length; offset += BATCH_SIZE) {
          if (
            chapters.length >= MAX_OUTLINE_CHAPTERS ||
            (chapters.length >= 12 && nowClock() > outlineDeadline)
          ) {
            break;
          }
          const slice = nodes.slice(offset, offset + BATCH_SIZE);
          const resolvedBatch = await Promise.all(
            slice.map(async (node) => {
              const title = decodePdfPossibleMojibake(String(node?.title || ''))
                .replace(/[\u3000\s]+/g, ' ')
                .trim();
              if (!title || isGarbledPdfTextFragment(title)) {
                return { node, title: '', pageNum: null };
              }
              const pageNum = await resolveSingleNodePage(node);
              return { node, title, pageNum };
            })
          );

          for (const item of resolvedBatch) {
            if (chapters.length >= MAX_OUTLINE_CHAPTERS) break;
            if (item.title && item.pageNum !== null) {
              chapters.push({
                title: item.title,
                startPage: item.pageNum,
                depth,
                order: seq++,
              });
            }
            if (
              depth < 1 &&
              Array.isArray(item.node?.items) &&
              item.node.items.length > 0 &&
              chapters.length < MAX_OUTLINE_CHAPTERS
            ) {
              await collectOutline(item.node.items, depth + 1);
            }
          }
        }
      };
      await collectOutline(rootNodes, 0);
    }
  } catch {
    // Ignore outline extraction failures
  }

  // Stable sort by startPage while preserving parent-before-child outline order on the same page!
  chapters.sort((a, b) => a.startPage - b.startPage || a.order - b.order);

  const normKey = (s: string) => s.replace(/[\u3000\s]+/g, '').toLowerCase();
  const uniqueChapters: ExtractedPdfOutlineChapter[] = [];
  for (const ch of chapters) {
    const prev = uniqueChapters[uniqueChapters.length - 1];
    // Deduplicate ONLY identical duplicate bookmark entries (same page AND same normalized title);
    // NEVER drop `1.1 ...` just because `第1章 ...` starts on the exact same page!
    if (
      prev &&
      prev.startPage === ch.startPage &&
      normKey(prev.title) === normKey(ch.title)
    ) {
      continue;
    }
    const level: 2 | 3 =
      ch.depth >= 1 || inferPdfSectionLevel(ch.title) >= 3 ? 3 : 2;
    uniqueChapters.push({
      title: ch.title,
      startPage: ch.startPage,
      level,
    });
  }

  if (uniqueChapters.length > 0 && uniqueChapters[0].startPage > 1) {
    uniqueChapters.unshift({
      title:
        uniqueChapters[0].startPage === 2
          ? '封面与扉页 (第 1 页)'
          : `前言与导读 (第 1–${uniqueChapters[0].startPage - 1} 页)`,
      startPage: 1,
      level: 2,
    });
  }

  return uniqueChapters;
}

/**
 * Non-destructively upgrades an already-imported legacy PDF book (`pdfOutlineVersion !== 2`)
 * by reading its real PDF `/Outlines` bookmark tree via 256 KB range transport (< 50ms) and
 * restoring any missing same-page sub-sections (`1.1`, `2.1`, `3.1`, etc.) + `L2`/`L3` hierarchy
 * while preserving 100% of existing notes, highlights, and completion flags.
 */
export async function repairLegacyPdfOutlineFromMedia(
  doc: ReadingDocument
): Promise<Partial<ReadingDocument> | null> {
  if (!doc.sourceMediaUri || doc.pdfOutlineVersion === 2) {
    return null;
  }

  const sanitizedDoc = sanitizeLegacyPdfDocument(doc);
  let session: OpenedPdfSession | null = null;
  try {
    session = await openPdfSessionFromMediaUri(sanitizedDoc.sourceMediaUri!);
    if (!session) {
      return null;
    }
    const pageCount: number = session.pdfDoc.numPages || sanitizedDoc.pageCount || 1;
    const outlineChapters = await collectOutlineChaptersFromPdfDoc(
      session.pdfDoc,
      pageCount
    );
    if (outlineChapters.length === 0) {
      return {
        sections: sanitizedDoc.sections,
        markdown: sanitizedDoc.markdown,
        lastSectionId: sanitizedDoc.lastSectionId,
        pdfOutlineVersion: 2,
      };
    }

    const normKey = (s: string) => s.replace(/[\u3000\s]+/g, '').toLowerCase();
    const existingPool = [...sanitizedDoc.sections];
    const usedIds = new Set<string>();

    const takeExistingMatch = (
      startPage: number,
      title: string,
      allowPageOnlyFallback: boolean
    ): ReadingSection | null => {
      const targetNorm = normKey(title);
      for (const sec of existingPool) {
        if (usedIds.has(sec.id)) continue;
        const mp = extractPdfPageMarker(sec.content);
        if (mp === startPage && normKey(sec.heading) === targetNorm) {
          usedIds.add(sec.id);
          return sec;
        }
      }
      if (allowPageOnlyFallback) {
        for (const sec of existingPool) {
          if (usedIds.has(sec.id)) continue;
          const mp = extractPdfPageMarker(sec.content);
          if (mp === startPage) {
            usedIds.add(sec.id);
            return sec;
          }
        }
      }
      return null;
    };

    // Pass 1: exact (startPage, title) matches
    const matchedByIdx: Array<ReadingSection | null> = outlineChapters.map((ch) =>
      takeExistingMatch(ch.startPage, ch.title, false)
    );
    // Pass 2: fallback startPage match for single-bookmark pages (e.g. front-matter range title difference)
    for (let i = 0; i < outlineChapters.length; i++) {
      if (!matchedByIdx[i]) {
        const samePageCount = outlineChapters.filter(
          (c) => c.startPage === outlineChapters[i].startPage
        ).length;
        if (samePageCount === 1) {
          matchedByIdx[i] = takeExistingMatch(
            outlineChapters[i].startPage,
            outlineChapters[i].title,
            true
          );
        }
      }
    }

    const repairedSections: ReadingSection[] = [];
    for (let i = 0; i < outlineChapters.length; i++) {
      const ch = outlineChapters[i];
      const nextCh = outlineChapters[i + 1];
      const sharesPageWithChild = Boolean(nextCh && nextCh.startPage === ch.startPage);
      const endPage = nextCh
        ? Math.max(ch.startPage, nextCh.startPage - 1)
        : pageCount;
      const existing = matchedByIdx[i];

      if (existing) {
        repairedSections.push({
          ...existing,
          heading: ch.title,
          level: ch.level,
        });
      } else {
        const defaultBody = sharesPageWithChild
          ? `<!-- dmplan-pdf-page: ${ch.startPage} -->\n\n> 本章起始于第 ${ch.startPage} 页，具体小节请见下方目录或在上方「原版页面画布」直接翻阅。`
          : `<!-- dmplan-pdf-page: ${ch.startPage} -->\n\n> 本节位于第 ${ch.startPage}${
              endPage > ch.startPage ? `–${endPage}` : ''
            } 页，请在上方「原版页面画布」视图中直接翻阅高清原页并在右侧记录随章笔记。`;

        repairedSections.push({
          id: `sec_pdf_${ch.startPage}_${i}`,
          heading: ch.title,
          level: ch.level,
          content: defaultBody,
          completed: false,
          highlights: [],
        });
      }
    }

    // If a parent chapter (`第1章`, p.24) held pages 24..30 reflow prose because `1.1` (p.24) was previously dropped,
    // transfer the prose body down to `1.1` when the parent has zero DOM highlights so nothing is duplicated or lost!
    for (let i = 0; i + 1 < repairedSections.length; i++) {
      const parentSec = repairedSections[i];
      const childSec = repairedSections[i + 1];
      if (
        matchedByIdx[i] &&
        !matchedByIdx[i + 1] &&
        outlineChapters[i].startPage === outlineChapters[i + 1].startPage &&
        parentSec.level === 2 &&
        childSec.level === 3 &&
        (parentSec.highlights?.length ?? 0) === 0
      ) {
        const startP = outlineChapters[i].startPage;
        const parentBodyWithoutMarker = parentSec.content
          .replace(/^<!--\s*dmplan-pdf-page:\s*\d+\s*-->\s*/i, '')
          .trim();
        if (parentBodyWithoutMarker && !parentBodyWithoutMarker.startsWith('> ')) {
          childSec.content = parentSec.content;
          parentSec.content = `<!-- dmplan-pdf-page: ${startP} -->\n\n> 本章起始于第 ${startP} 页，具体小节请见下方目录或在上方「原版页面画布」直接翻阅。`;
        }
      }
    }

    // Preserve any leftover user notes/highlights from unmatched legacy sections just in case
    for (const orphan of existingPool) {
      if (usedIds.has(orphan.id)) continue;
      if (!orphan.note?.trim() && !(orphan.highlights?.length > 0)) continue;
      const mp = extractPdfPageMarker(orphan.content) ?? 1;
      let target = repairedSections[0];
      for (const cand of repairedSections) {
        const cmp = extractPdfPageMarker(cand.content);
        if (cmp !== null && cmp <= mp) {
          target = cand;
        }
      }
      if (target) {
        if (orphan.note?.trim()) {
          target.note = target.note?.trim()
            ? `${target.note.trim()}\n\n${orphan.note.trim()}`
            : orphan.note.trim();
        }
        if (orphan.highlights?.length) {
          target.highlights = [
            ...(target.highlights || []),
            ...orphan.highlights.map((h) => ({ ...h, sectionId: target.id })),
          ];
        }
      }
    }

    const nextLastSectionId =
      sanitizedDoc.lastSectionId &&
      repairedSections.some((s) => s.id === sanitizedDoc.lastSectionId)
        ? sanitizedDoc.lastSectionId
        : repairedSections[0]?.id ?? null;

    const rebuiltMarkdown = [
      `# ${sanitizedDoc.title}`,
      ...repairedSections.map(
        (s) => `${s.level >= 3 ? '###' : '##'} ${s.heading}\n\n${s.content}`
      ),
    ].join('\n\n');

    return {
      title: sanitizedDoc.title,
      author: sanitizedDoc.author,
      pageCount,
      sections: repairedSections,
      lastSectionId: nextLastSectionId,
      markdown: rebuiltMarkdown,
      pdfOutlineVersion: 2,
    };
  } catch {
    return null;
  } finally {
    if (session) {
      await session.destroy();
    }
  }
}
export interface ParsePdfOptions {
  /** Pre-persisted `dmplan-media://...` URI when Go `ImportFile` or chunked `storeMediaBlob` already saved the PDF. */
  existingMediaUri?: string;
  /** When true, transfers `pdfBytes` directly to the PDF.js worker without duplicating a 500 MB `Uint8Array`. */
  allowDetachBuffer?: boolean;
}

async function extractNormalizedBookFromPdfDoc(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfDoc: any,
  pdfByteSize: number,
  fileName: string,
  sourceMediaUri: string
): Promise<NormalizedBookSource> {
  const fileMeta = parseCleanBookFilenameMeta(fileName, {
    isFileName: true,
    extractAuthor: true,
  });
  const fallbackTitle = fileMeta.title || stripBookExt(fileName) || '未命名 PDF 文档';
  let bookTitle = fallbackTitle;
  let bookAuthor: string | undefined = fileMeta.author;
  let coverImageUri: string | undefined;
  const pageCount: number = pdfDoc.numPages || 1;
  const sectionBlocks: string[] = [];

  // Metadata (filter out virtual printer / Office spooler job names like "Microsoft Word - titlepage.doc" and OS usernames like "user")
  try {
    const meta = await pdfDoc.getMetadata();
    const info = (meta?.info || {}) as Record<string, unknown>;
    const rawTitle =
      typeof info.Title === 'string' ? decodePdfPossibleMojibake(info.Title) : '';
    const rawAuthor =
      typeof info.Author === 'string' ? decodePdfPossibleMojibake(info.Author) : '';
    if (
      rawTitle &&
      !shouldPreferFilenameTitleOverPdfMeta(fileMeta.title, rawTitle)
    ) {
      const cleanedMetaTitle = parseCleanBookFilenameMeta(rawTitle, {
        isFileName: false,
        extractAuthor: false,
      });
      bookTitle = cleanedMetaTitle.title || rawTitle;
    }
    if (rawAuthor && !isJunkPdfMetadataAuthor(rawAuthor)) {
      bookAuthor = rawAuthor;
    }
  } catch {
    // Ignore optional PDF Info metadata errors
  }

  // First-page cover thumbnail
  coverImageUri = await renderPdfFirstPageCover(pdfDoc, fileName);

  // Outline bookmarks -> hierarchical chapter & sub-section start pages
  const uniqueChapters: ExtractedPdfOutlineChapter[] =
    await collectOutlineChaptersFromPdfDoc(pdfDoc, pageCount);

  if (uniqueChapters.length === 0) {
    const pagesPerSection = pageCount <= 16 ? 1 : pageCount <= 80 ? 5 : 10;
    for (let start = 1; start <= pageCount; start += pagesPerSection) {
      const end = Math.min(pageCount, start + pagesPerSection - 1);
      uniqueChapters.push({
        title: start === end ? `第 ${start} 页` : `第 ${start}–${end} 页`,
        startPage: start,
        level: 2,
      });
    }
  }

  // Lightweight reflow text sampling: short handouts (<=16 pages, <=8 MB) extract all pages quickly;
  // large textbooks sample only the first <=8 pages (<=450 ms budget) for bookshelf summary preview
  // while Canvas Reader renders 100% of pages on demand via 256 KB range transport!
  const isCompactHandout = pageCount <= 16 && pdfByteSize <= 8 * 1024 * 1024;
  const pageBudget = isCompactHandout ? pageCount : 8;
  const timeBudgetMs = isCompactHandout ? 1200 : 450;
  const maxExtractPages = Math.min(pageCount, pageBudget);
  const extractDeadline = performance.now() + timeBudgetMs;
  const pageTextMap = new Map<number, string>();
  let lastScannedPage = 0;
  for (let p = 1; p <= maxExtractPages; p++) {
    if (p > 6 && performance.now() > extractDeadline) {
      break;
    }
    try {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();
      const pageMd = reconstructPdfPageMarkdown(
        (textContent.items || []) as Array<{
          str?: string;
          transform?: number[];
          height?: number;
          hasEOL?: boolean;
        }>
      );
      if (pageMd.trim()) {
        pageTextMap.set(p, pageMd.trim());
      }
    } catch {
      // Ignore single-page text extraction errors
    }
    lastScannedPage = p;
    if (p === 8 && pageTextMap.size === 0 && pdfByteSize > 10 * 1024 * 1024) {
      break;
    }
  }

  for (let i = 0; i < uniqueChapters.length; i++) {
    const curCh = uniqueChapters[i];
    const nextCh = uniqueChapters[i + 1];
    const startPage = curCh.startPage;
    const sharesPageWithNext = Boolean(nextCh && nextCh.startPage === startPage);
    const endPage = nextCh
      ? Math.max(startPage, nextCh.startPage - 1)
      : pageCount;
    const pageChunks: string[] = [];
    if (!sharesPageWithNext) {
      for (let p = startPage; p <= Math.min(endPage, lastScannedPage); p++) {
        const txt = pageTextMap.get(p);
        if (txt) {
          pageChunks.push(
            endPage > startPage ? `**[第 ${p} 页]**\n\n${txt}` : txt
          );
        }
      }
    }
    const body = sharesPageWithNext
      ? `> 本章起始于第 ${startPage} 页，具体小节请见下方目录或在上方「原版页面画布」直接翻阅。`
      : pageChunks.length > 0
      ? pageChunks.join('\n\n')
      : startPage > lastScannedPage
      ? `> 本节位于第 ${startPage}${endPage > startPage ? `–${endPage}` : ''} 页，请在上方「原版页面画布」视图中直接翻阅高清原页并在右侧记录随章笔记。`
      : `> 当前页段（第 ${startPage}${endPage > startPage ? `–${endPage}` : ''} 页）主要为扫描图像或矢量版式，已默认启用高清「原版页面画布」呈现，可在右侧笔记栏随时记录推导与截图。`;

    const headingHashes = curCh.level >= 3 ? '###' : '##';
    sectionBlocks.push(
      `${headingHashes} ${curCh.title}\n\n<!-- dmplan-pdf-page: ${startPage} -->\n\n${body}`
    );
  }

  const fullMarkdown = [`# ${bookTitle}`, ...sectionBlocks].join('\n\n');
  return {
    fileName,
    format: 'pdf',
    title: bookTitle,
    author: bookAuthor,
    coverImageUri,
    sourceMediaUri,
    pageCount,
    markdown: fullMarkdown,
  };
}

function buildFallbackPdfBookSource(
  fileName: string,
  sourceMediaUri: string
): NormalizedBookSource {
  const fileMeta = parseCleanBookFilenameMeta(fileName, {
    isFileName: true,
    extractAuthor: true,
  });
  const bookTitle = fileMeta.title || stripBookExt(fileName) || '未命名 PDF 文档';
  const section = `## 全文原版阅览\n\n<!-- dmplan-pdf-page: 1 -->\n\n> 已离线载入 PDF 文档《${bookTitle}》，可在「原版页面画布」视图中浏览页面并在右侧吸顶笔记栏记录精读笔记。`;
  return {
    fileName,
    format: 'pdf',
    title: bookTitle,
    author: fileMeta.author,
    sourceMediaUri,
    pageCount: 1,
    markdown: `# ${bookTitle}\n\n${section}`,
  };
}

function withPdfImportTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  onTimeoutFallback: () => T
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve(onTimeoutFallback());
    }, timeoutMs);
    work.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function parsePdfSessionToBook(
  sessionPromise: Promise<OpenedPdfSession | null>,
  fileName: string,
  sourceMediaUri: string
): Promise<NormalizedBookSource> {
  let session: OpenedPdfSession | null = null;
  const run = async (): Promise<NormalizedBookSource> => {
    try {
      session = await sessionPromise;
      if (!session) {
        return buildFallbackPdfBookSource(fileName, sourceMediaUri);
      }
      return await extractNormalizedBookFromPdfDoc(
        session.pdfDoc,
        session.byteSize,
        fileName,
        sourceMediaUri
      );
    } catch {
      return buildFallbackPdfBookSource(fileName, sourceMediaUri);
    } finally {
      if (session) {
        await session.destroy();
      }
    }
  };

  return withPdfImportTimeout(run(), 8_000, () => {
    if (session) {
      void session.destroy();
      session = null;
    }
    return buildFallbackPdfBookSource(fileName, sourceMediaUri);
  });
}

export async function parsePdfBytesToBook(
  pdfBytes: Uint8Array,
  fileName: string,
  options?: ParsePdfOptions
): Promise<NormalizedBookSource> {
  const pdfByteSize = pdfBytes.byteLength;
  const sourceMediaUri = options?.existingMediaUri
    ? options.existingMediaUri
    : (await storeMediaBytes(pdfBytes, fileName, 'application/pdf')).uri;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let loadingTask: any = null;
  try {
    const pdfjs = await getPdfJsModule();
    loadingTask = pdfjs.getDocument({
      ...getPdfDocumentInitDefaults(),
      data: options?.allowDetachBuffer ? pdfBytes : pdfBytes.slice(),
    });
    const pdfDoc = await loadingTask.promise;
    return await extractNormalizedBookFromPdfDoc(
      pdfDoc,
      pdfByteSize,
      fileName,
      sourceMediaUri
    );
  } catch {
    return buildFallbackPdfBookSource(fileName, sourceMediaUri);
  } finally {
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore destroy errors
      }
    }
  }
}

// ============================================================================
// Unified Entry: Parse Desktop ImportedFile or Browser/Dropped File
// ============================================================================

export async function parseImportedDesktopFileToBook(
  file: ImportedFile
): Promise<NormalizedBookSource> {
  const format = inferBookFormat(file.name);
  if (format === 'epub') {
    const bytes = file.dataBase64
      ? base64ToUint8(file.dataBase64)
      : new TextEncoder().encode(file.content);
    return parseEpubBytesToBook(bytes, file.name);
  }
  if (format === 'pdf') {
    if (file.mediaUri && !file.dataBase64) {
      // Stream via 256 KB on-demand PDFDataRangeTransport — never loads 100–500 MB into JS RAM!
      return parsePdfSessionToBook(
        openPdfSessionFromMediaUri(file.mediaUri),
        file.name,
        file.mediaUri
      );
    }
    const bytes = file.dataBase64
      ? base64ToUint8(file.dataBase64)
      : new TextEncoder().encode(file.content);
    return parsePdfBytesToBook(bytes, file.name, {
      existingMediaUri: file.mediaUri,
      allowDetachBuffer: true,
    });
  }
  const normalized = normalizeMdxToMarkdown(file.content, file.name);
  const fileMeta = parseCleanBookFilenameMeta(file.name, {
    isFileName: true,
    extractAuthor: true,
  });
  return {
    fileName: file.name,
    format,
    title: normalized.title || fileMeta.title || stripBookExt(file.name) || '未命名文档',
    author: normalized.author || fileMeta.author,
    coverImageUri: normalized.coverImageUri,
    markdown: normalized.markdown,
  };
}

function readBlobAsUint8(blob: Blob): Promise<Uint8Array> {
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

function readBlobAsText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') {
    return blob.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob, 'utf-8');
  });
}

export async function parseBrowserFileToBook(
  file: File,
  companionImageMap?: Map<string, string>
): Promise<NormalizedBookSource> {
  const format = inferBookFormat(file.name);
  if (format === 'epub') {
    const bytes = await readBlobAsUint8(file);
    return parseEpubBytesToBook(bytes, file.name);
  }
  if (format === 'pdf') {
    const saved = await storeMediaBlob(file, file.name);
    return parsePdfSessionToBook(
      openPdfSessionFromBlob(file),
      file.name,
      saved.uri
    );
  }
  let rawText = await readBlobAsText(file);
  if (companionImageMap && companionImageMap.size > 0) {
    rawText = rewriteCompanionImages(rawText, companionImageMap);
  }
  const normalized = normalizeMdxToMarkdown(rawText, file.name);
  const fileMeta = parseCleanBookFilenameMeta(file.name, {
    isFileName: true,
    extractAuthor: true,
  });
  return {
    fileName: file.name,
    format,
    title: normalized.title || fileMeta.title || stripBookExt(file.name) || '未命名文档',
    author: normalized.author || fileMeta.author,
    coverImageUri: normalized.coverImageUri,
    markdown: normalized.markdown,
  };
}
