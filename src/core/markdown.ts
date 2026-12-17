import katex from 'katex';
import { marked, Tokenizer } from 'marked';
import DOMPurify from 'dompurify';
import {
  getCachedMediaUrl,
  isValidMediaId,
  sanitizeSvgDataUrl,
  sanitizeSvgMarkup,
  subscribeMediaHydration,
} from './mediaStorage';

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

export interface ClozeTokenInfo {
  key: string;       // e.g. 'c1-0'
  groupIndex: number;// e.g. 1 for c1
  answer: string;
  hint?: string;
}

export interface RenderMarkdownOptions {
  revealAllCloze?: boolean;
  revealedClozeKeys?: Set<string>;
  activeClozeGroup?: number | null;
  /** Reconstruct the text that a pre-1.1.6 selection was made against. */
  legacyDelimiters?: boolean;
}

export interface RenderedMarkdownResult {
  html: string;
  toc: TocItem[];
  clozes: ClozeTokenInfo[];
}

// Identify the original TeX, including its cloze tokens, without putting
// the hidden answer into the rendered page. Equal formulas share a key.
function formulaKey(tex: string, display: boolean): string {
  let hash = 2166136261;
  for (let i = 0; i < tex.length; i++) {
    hash = Math.imul(hash ^ tex.charCodeAt(i), 16777619);
  }
  return `${display ? 'd' : 'i'}-${tex.length}-${(hash >>> 0).toString(36)}`;
}

class StudyMarkdownTokenizer extends Tokenizer {
  override emStrong(src: string, maskedSrc: string, prevChar = '') {
    if (src.startsWith('**') && src[2] !== '*') {
      // Chinese prose needs no spaces around **“词语”** or **系统（NOS）**.
      // Only adjust Marked's delimiter checks, never the content or escaped markers.
      if (/\p{Script=Han}/u.test(prevChar)) prevChar = '';
      const start = maskedSrc.length - src.length;
      const end = maskedSrc.indexOf('**', start + 2);
      if (
        end > start + 2 &&
        /[\p{L}\p{Nd}]/u.test(maskedSrc[end + 2] ?? '') &&
        /[\p{P}\p{S}]/u.test(maskedSrc[end - 1])
      ) {
        // End the span before the next word, including mixed text such as **“方法”**A.
        const raw = src.slice(0, end + 2 - start);
        const token = super.emStrong(raw, maskedSrc.slice(start, end + 2), prevChar);
        if (token) return token;
      }
    }
    return super.emStrong(src, maskedSrc, prevChar);
  }

  override inlineText(src: string) {
    const token = super.inlineText(src);
    // Consume a numeric range separator with the preceding text, before GFM
    // can pair ranges such as 40%~60% and -6~-3 as strikethrough.
    if (
      token &&
      src[token.raw.length] === '~' &&
      /\p{Nd}[%％‰℃℉°]?$/u.test(token.raw) &&
      /^[+＋−－-]?\p{Nd}/u.test(src.slice(token.raw.length + 1, token.raw.length + 4))
    ) {
      token.raw += '~';
      token.text += '~';
    }
    return token;
  }
}

function slugifyHeading(raw: string, index: number): string {
  const clean = raw
    .replace(/<[^>]+>/g, '')
    .replace(/[^\w\u4e00-\u9fa5\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase();
  return clean ? `sec-${clean}-${index}` : `sec-${index}`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface ParsedClozeMatch {
  groupIndex: number;
  answer: string;
  hint?: string;
}

function isEscapedAt(str: string, idx: number): boolean {
  let backslashes = 0;
  for (let i = idx - 1; i >= 0 && str[i] === '\\'; i--) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function replaceClozeTokens(
  source: string,
  replacer: (match: ParsedClozeMatch) => string
): string {
  let out = '';
  let cursor = 0;

  while (cursor < source.length) {
    const start = source.indexOf('{{', cursor);
    if (start === -1) {
      out += source.slice(cursor);
      break;
    }

    out += source.slice(cursor, start);

    const afterOpen = source.slice(start + 2);
    const prefixMatch = /^c(\d+)::/.exec(afterOpen);
    const groupIndex = prefixMatch ? parseInt(prefixMatch[1], 10) : 1;
    const bodyStart = start + 2 + (prefixMatch ? prefixMatch[0].length : 0);

    let i = bodyStart;
    let braceDepth = 0;
    let lastTopLevelSep = -1;
    let closeEnd = -1;

    while (i < source.length) {
      const ch = source[i];
      if (!isEscapedAt(source, i)) {
        if (ch === '{') {
          braceDepth += 1;
          i += 1;
          continue;
        }
        if (ch === '}') {
          if (braceDepth > 0) {
            braceDepth -= 1;
            i += 1;
            continue;
          }
          if (source[i + 1] === '}') {
            closeEnd = i + 2;
            break;
          }
        }
        if (braceDepth === 0 && ch === ':' && source[i + 1] === ':') {
          lastTopLevelSep = i;
          i += 2;
          continue;
        }
      }
      i += 1;
    }

    if (closeEnd === -1) {
      out += '{{';
      cursor = start + 2;
      continue;
    }

    const closeStart = closeEnd - 2;
    const ansRaw =
      lastTopLevelSep !== -1
        ? source.slice(bodyStart, lastTopLevelSep)
        : source.slice(bodyStart, closeStart);
    const hintRaw =
      lastTopLevelSep !== -1
        ? source.slice(lastTopLevelSep + 2, closeStart)
        : undefined;

    if (!ansRaw) {
      out += source.slice(start, closeEnd);
      cursor = closeEnd;
      continue;
    }

    out += replacer({
      groupIndex,
      answer: ansRaw.trim(),
      hint: hintRaw !== undefined && hintRaw.trim() !== '' ? hintRaw.trim() : undefined,
    });
    cursor = closeEnd;
  }

  return out;
}

/** Extract all cloze tokens from source text without full HTML render. */
export function extractClozeItems(source: string): ClozeTokenInfo[] {
  const items: ClozeTokenInfo[] = [];
  let seq = 0;
  replaceClozeTokens(source, ({ groupIndex, answer, hint }) => {
    items.push({
      key: `c${groupIndex}-${seq}`,
      groupIndex,
      answer,
      hint,
    });
    seq += 1;
    return '';
  });
  return items;
}

const MAX_MARKDOWN_CACHE_ENTRIES = 36;
// Keep a single large book (or its expanded KaTeX markup) from evicting the card cache.
const MAX_MARKDOWN_CACHE_CHARS = 2 * 1024 * 1024;
const MAX_MARKDOWN_ENTRY_CHARS = MAX_MARKDOWN_CACHE_CHARS / 4;
const markdownRenderCache = new Map<string, RenderedMarkdownResult>();
let cachedChars = 0;

function evictMarkdown(key: string, value: RenderedMarkdownResult) {
  markdownRenderCache.delete(key);
  cachedChars -= key.length + value.html.length;
}

// Automatically clear cached HTML containing unhydrated media placeholders when media finishes loading
subscribeMediaHydration(() => {
  for (const [k, v] of markdownRenderCache.entries()) {
    if (v.html.includes('data-dmplan-media=')) {
      evictMarkdown(k, v);
    }
  }
});

function getMarkdownCacheKey(
  rawSource: string,
  options: RenderMarkdownOptions
): string | null {
  if (options.legacyDelimiters || rawSource.length > MAX_MARKDOWN_ENTRY_CHARS) return null;
  // Revealing an ordinary card doesn't change its front.
  if (!rawSource.includes('{{')) return rawSource;
  if (options.activeClozeGroup != null) return null;
  if (options.revealedClozeKeys && options.revealedClozeKeys.size > 0) return null;
  return `${options.revealAllCloze ? '1' : '0'}\u0000${rawSource}`;
}

/**
 * Full clean-room Markdown + KaTeX + Cloze + GitHub Alert renderer.
 * Tokenizes code & LaTeX BEFORE Markdown parsing so underscores/asterisks inside
 * math formulas (e.g. $S_{t+1}, A_t$) are never corrupted by Markdown emphasis.
 */
export function renderRichMarkdown(
  rawSource: string,
  options: RenderMarkdownOptions = {}
): RenderedMarkdownResult {
  if (!rawSource || !rawSource.trim()) {
    return { html: '', toc: [], clozes: [] };
  }

  const cacheKey = getMarkdownCacheKey(rawSource, options);
  if (cacheKey !== null) {
    const cached = markdownRenderCache.get(cacheKey);
    if (cached) {
      // Refresh LRU order
      markdownRenderCache.delete(cacheKey);
      markdownRenderCache.set(cacheKey, cached);
      return cached;
    }
  }

  const codeVault: string[] = [];
  const codePlainVault: string[] = [];
  const svgVault: string[] = [];
  const mathVault: string[] = [];
  const mathPlainVault: string[] = [];
  const clozeVault: string[] = [];
  const clozes: ClozeTokenInfo[] = [];

  const vaultSafeSvgFigure = (rawSvg: string): string | null => {
    const cleanSvg = sanitizeSvgMarkup(rawSvg);
    if (!cleanSvg) return null;
    const idx = svgVault.length;
    svgVault.push(
      `<figure class="dmplan-svg-figure" data-zoomable="svg" title="点击放大查看矢量图">${cleanSvg}</figure>`
    );
    return `\n@@DMPLAN_SVG_${idx}@@\n`;
  };

  // 1a. Intercept ```svg / ```xml-svg fenced vector diagram blocks BEFORE generic code blocks!
  let working = rawSource.replace(
    /```[ \t]*(svg|xml-svg)[ \t]*\r?\n([\s\S]*?)```/gi,
    (fullMatch, _lang: string, body: string) => {
      const vaulted = vaultSafeSvgFigure(body);
      return vaulted ?? fullMatch;
    }
  );

  // 1b. Protect remaining fenced code blocks and inline code spans
  working = working.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_m, langRaw: string, codeBody: string) => {
    const lang = (langRaw || '').trim().split(/\s+/)[0] || 'text';
    const idx = codeVault.length;
    const html = `<div class="dmplan-codeblock"><div class="dmplan-codeblock-bar"><span class="dmplan-code-lang">${escapeHtml(
      lang
    )}</span></div><pre><code class="language-${escapeHtml(lang)}">${escapeHtml(
      codeBody.replace(/\n$/, '')
    )}</code></pre></div>`;
    codeVault.push(html);
    codePlainVault.push(codeBody.trim());
    return `\n@@DMPLAN_CODE_${idx}@@\n`;
  });

  working = working.replace(/`([^`\n]+)`/g, (_m, inlineCode: string) => {
    const idx = codeVault.length;
    codeVault.push(`<code class="dmplan-inline-code">${escapeHtml(inlineCode)}</code>`);
    codePlainVault.push(inlineCode);
    return `@@DMPLAN_CODE_${idx}@@`;
  });

  // 1c. Protect raw inline <svg>...</svg> blocks outside code fences so breaks:true & '#' colors never corrupt them
  working = working.replace(/<svg[\s>][\s\S]*?<\/svg>/gi, (rawSvgMatch) => {
    const vaulted = vaultSafeSvgFigure(rawSvgMatch);
    return vaulted ?? escapeHtml(rawSvgMatch);
  });

  // 1d. Vault dmplan-media:// local media images & data:image/svg+xml Markdown/HTML images safely
  const vaultMediaImageTag = (rawHref: string, altText: string, titleText?: string): string | null => {
    const trimmed = rawHref.trim();
    const titleAttr = titleText ? ` title="${escapeHtml(titleText)}"` : ' title="点击放大查看图片"';
    const safeAlt = escapeHtml(altText || '插图');

    if (/^dmplan-media:\/\//i.test(trimmed)) {
      const mediaId = trimmed.slice('dmplan-media://'.length).trim().toLowerCase();
      if (!isValidMediaId(mediaId)) return null;
      const cachedUrl = getCachedMediaUrl(mediaId);
      const srcAttr = cachedUrl ? ` src="${escapeHtml(cachedUrl)}"` : '';
      const idx = svgVault.length;
      svgVault.push(
        `<figure class="dmplan-img-figure" data-zoomable="img"><img${srcAttr} data-dmplan-media="${escapeHtml(
          mediaId
        )}" alt="${safeAlt}"${titleAttr} class="dmplan-media-img" loading="lazy" /></figure>`
      );
      return `@@DMPLAN_SVG_${idx}@@`;
    }

    if (/^data:image\/svg\+xml/i.test(trimmed)) {
      const safeDataUrl = sanitizeSvgDataUrl(trimmed);
      if (!safeDataUrl) return null;
      const idx = svgVault.length;
      svgVault.push(
        `<figure class="dmplan-img-figure" data-zoomable="img"><img src="${escapeHtml(
          safeDataUrl
        )}" alt="${safeAlt}"${titleAttr} class="dmplan-media-img" loading="lazy" /></figure>`
      );
      return `@@DMPLAN_SVG_${idx}@@`;
    }

    return null;
  };

  working = working.replace(
    /!\[([^\]]*)\]\(([^)\n]+)\)/g,
    (fullMatch, alt: string, innerTarget: string) => {
      const trimmedInner = innerTarget.trim();
      let href = trimmedInner;
      let imgTitle: string | undefined;
      const titleMatch = /^(\S+)\s+["']([^"']*)["']$/.exec(trimmedInner);
      if (titleMatch) {
        href = titleMatch[1];
        imgTitle = titleMatch[2];
      }
      const vaulted = vaultMediaImageTag(href, alt, imgTitle);
      return vaulted ?? fullMatch;
    }
  );

  working = working.replace(
    /<img\b([^>]*?)>/gi,
    (fullMatch, attrs: string) => {
      const srcMatch = /\bsrc\s*=\s*(["'])([^"']+)\1/i.exec(attrs);
      if (!srcMatch) return fullMatch;
      const altMatch = /\balt\s*=\s*(["'])([^"']*)\1/i.exec(attrs);
      const vaulted = vaultMediaImageTag(srcMatch[2], altMatch ? altMatch[2] : '');
      return vaulted ?? fullMatch;
    }
  );

  let clozeSeq = 0;

  const storeMath = (tex: string, displayMode: boolean): string => {
    const idx = mathVault.length;
    let firstMaskedKey: string | null = null;
    mathPlainVault.push(
      tex
        .replace(/\\pi\b/g, 'π')
        .replace(/\\gamma\b/g, 'γ')
        .replace(/\\alpha\b/g, 'α')
        .replace(/\\beta\b/g, 'β')
        .replace(/\\theta\b/g, 'θ')
        .replace(/[\\{}]/g, '')
        .trim()
    );

    // Support {{c1::formula::hint}} written directly inside $...$ or $$...$$ math blocks!
    const processedTex = replaceClozeTokens(tex, ({ groupIndex, answer, hint }) => {
      const key = `c${groupIndex}-${clozeSeq}`;
      clozeSeq += 1;
      clozes.push({ key, groupIndex, answer, hint });

      const isRevealed =
        Boolean(options.revealAllCloze) ||
        Boolean(options.revealedClozeKeys?.has(key));

      if (isRevealed) {
        return `{\\color{#14b886}\\underline{${answer}}}`;
      }
      if (!firstMaskedKey) firstMaskedKey = key;
      const safeHint = (hint || '填空').replace(/[{}\\$&#^_%~]/g, '');
      return `\\boxed{\\color{#14b886}\\text{[ ${safeHint} ]}}`;
    });

    try {
      const rendered = katex.renderToString(processedTex.trim(), {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
      const mathAttrs = ` data-dmplan-math="${formulaKey(tex.trim(), displayMode)}"`;
      const interactiveAttrs = firstMaskedKey
        ? ` data-cloze-key="${firstMaskedKey}" style="cursor:pointer" title="点击揭晓公式填空"`
        : '';
      mathVault.push(
        displayMode
          ? `<div class="dmplan-math-block${firstMaskedKey ? ' has-masked-cloze' : ''}"${mathAttrs}${interactiveAttrs}>${rendered}</div>`
          : `<span class="dmplan-math-inline${firstMaskedKey ? ' has-masked-cloze' : ''}"${mathAttrs}${interactiveAttrs}>${rendered}</span>`
      );
    } catch {
      mathVault.push(`<code>${escapeHtml(processedTex)}</code>`);
    }
    return displayMode ? `\n@@DMPLAN_MATH_${idx}@@\n` : `@@DMPLAN_MATH_${idx}@@`;
  };

  // 2. Protect display math $$...$$ and \[...\]
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => storeMath(tex, true));
  working = working.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) => storeMath(tex, true));

  // 3. Protect inline math $...$ and \(...\)
  working = working.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) => storeMath(tex, false));
  working = working.replace(
    /(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$/g,
    (_m, prefix: string, tex: string) => `${prefix}${storeMath(tex, false)}`
  );

  const tokenizer = options.legacyDelimiters ? new Tokenizer() : new StudyMarkdownTokenizer();

  // 4. Parse Cloze deletions {{c1::answer::hint}} or {{answer}} outside math blocks
  working = replaceClozeTokens(working, ({ groupIndex, answer, hint }) => {
    const key = `c${groupIndex}-${clozeSeq}`;
    clozeSeq += 1;
    clozes.push({ key, groupIndex, answer, hint });

    const isRevealed =
      Boolean(options.revealAllCloze) ||
      Boolean(options.revealedClozeKeys?.has(key));
    const isFocusedGroup =
      options.activeClozeGroup == null || options.activeClozeGroup === groupIndex;

    const idx = clozeVault.length;
    if (isRevealed) {
      const ansInline = marked.parseInline(answer, { async: false, tokenizer });
      clozeVault.push(
        `<span class="dmplan-cloze is-revealed" data-cloze-key="${key}" data-cloze-group="${groupIndex}">${ansInline}</span>`
      );
    } else {
      const placeholder = hint ? `[${escapeHtml(hint)}]` : '[ ··· ]';
      clozeVault.push(
        `<button type="button" class="dmplan-cloze is-masked ${
          isFocusedGroup ? 'is-target' : ''
        }" data-cloze-key="${key}" data-cloze-group="${groupIndex}" title="点击揭晓填空答案">${placeholder}</button>`
      );
    }
    return `@@DMPLAN_CLOZE_${idx}@@`;
  });

  // 5. Transform GitHub-style Alerts (> [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING], > [!CAUTION])
  working = working.replace(
    /^>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n((?:>.*(?:\n|$))*)/gm,
    (_m, kindRaw: string, bodyLines: string) => {
      const kind = kindRaw.toLowerCase();
      const labels: Record<string, string> = {
        note: '知识注解 · NOTE',
        tip: '学习技巧 · TIP',
        important: '核心考点 · IMPORTANT',
        warning: '易错提醒 · WARNING',
        caution: '关键红线 · CAUTION',
      };
      const innerMd = bodyLines.replace(/^>[ \t]?/gm, '');
      const innerHtml = marked.parse(innerMd, { async: false, tokenizer });
      return `\n<div class="dmplan-callout dmplan-callout-${kind}"><div class="dmplan-callout-title">${
        labels[kind] || kindRaw
      }</div><div class="dmplan-callout-body">${innerHtml}</div></div>\n`;
    }
  );

  // 6. Parse Markdown and collect TOC headings
  const toc: TocItem[] = [];
  const renderer = new marked.Renderer();
  let headingCounter = 0;
  renderer.heading = ({ tokens, depth }) => {
    const inner = renderer.parser.parseInline(tokens);
    // Restore readable math/code plain text for TOC display
    const plainText = inner
      .replace(/@@DMPLAN_MATH_(\d+)@@/g, (_m, i) => mathPlainVault[Number(i)] ?? '')
      .replace(/@@DMPLAN_CODE_(\d+)@@/g, (_m, i) => codePlainVault[Number(i)] ?? '')
      .replace(/@@DMPLAN_CLOZE_(\d+)@@/g, '[填空]')
      .replace(/<[^>]+>/g, '')
      .trim();
    const id = slugifyHeading(plainText, headingCounter++);
    if (depth <= 3 && plainText) {
      toc.push({ id, text: plainText, level: depth });
    }
    return `<h${depth} id="${id}" class="dmplan-heading dmplan-h${depth}">${inner}</h${depth}>`;
  };

  let html = marked.parse(working, {
    async: false,
    gfm: true,
    breaks: true,
    tokenizer,
    renderer,
  }) as string;

  // 7. Restore Cloze -> Math -> Code vaults (order matters because Cloze answers may contain Math/Code!)
  html = html.replace(/@@DMPLAN_CLOZE_(\d+)@@/g, (_m, i) => clozeVault[Number(i)] ?? '');
  html = html.replace(/@@DMPLAN_MATH_(\d+)@@/g, (_m, i) => mathVault[Number(i)] ?? '');
  html = html.replace(/@@DMPLAN_CODE_(\d+)@@/g, (_m, i) => codeVault[Number(i)] ?? '');

  // 8. Sanitize HTML while preserving KaTeX MathML/HTML classes and data-cloze attributes,
  // then restore pre-sanitized SVG diagrams & validated local media figures.
  let cleanHtml = DOMPurify.sanitize(html, {
    ADD_TAGS: [
      'semantics',
      'mrow',
      'mi',
      'mo',
      'mn',
      'msup',
      'msub',
      'msubsup',
      'mfrac',
      'msqrt',
      'mroot',
      'mtable',
      'mtr',
      'mtd',
      'mtext',
      'mspace',
      'mover',
      'munder',
      'munderover',
      'annotation',
      'math',
      'svg',
      'path',
      'line',
      'rect',
      'circle',
      'g',
    ],
    ADD_ATTR: [
      'data-dmplan-math',
      'data-cloze-key',
      'data-cloze-group',
      'aria-hidden',
      'style',
      'viewBox',
      'd',
      'fill',
      'stroke',
      'stroke-width',
      'xmlns',
      'encoding',
      'mathvariant',
      'columnalign',
    ],
  });

  if (svgVault.length > 0) {
    cleanHtml = cleanHtml.replace(
      /(?:<p>\s*)?@@DMPLAN_SVG_(\d+)@@(?:\s*<\/p>)?/g,
      (_m, i) => svgVault[Number(i)] ?? ''
    );
  }

  const result: RenderedMarkdownResult = { html: cleanHtml, toc, clozes };
  if (cacheKey !== null && cacheKey.length + cleanHtml.length <= MAX_MARKDOWN_ENTRY_CHARS) {
    const chars = cacheKey.length + cleanHtml.length;
    while (markdownRenderCache.size >= MAX_MARKDOWN_CACHE_ENTRIES ||
           cachedChars + chars > MAX_MARKDOWN_CACHE_CHARS) {
      const oldest = markdownRenderCache.entries().next().value;
      if (!oldest) break;
      evictMarkdown(...oldest);
    }
    markdownRenderCache.set(cacheKey, result);
    cachedChars += chars;
  }
  return result;
}
