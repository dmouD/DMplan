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

import {
  type ClozeTokenInfo,
  codeParts,
  extractClozeItems,
  markdownCodeRanges,
  markdownComment,
  markdownImageTag,
  markdownMathRanges,
  parseJsxAttr,
  replaceClozeTokens,
  replaceRanges,
} from './markdownSyntax';
export { type ClozeTokenInfo, extractClozeItems };

export interface TocItem {
  id: string;
  text: string;
  level: number;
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
      if (/\p{Script=Han}/u.test(prevChar) ||
          (/[\p{L}\p{Nd}]/u.test(prevChar) && /[“‘【「《（]/u.test(src[2]))) prevChar = '';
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
      /\p{Nd}(?:[a-zA-ZμΩ]{1,6}|[%％‰℃℉°])?$/u.test(token.raw) &&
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

  const vaultSafeSvgFigure = (rawSvg: string): string | null => {
    const cleanSvg = sanitizeSvgMarkup(rawSvg);
    if (!cleanSvg) return null;
    const idx = svgVault.length;
    svgVault.push(
      `<figure class="dmplan-svg-figure" data-zoomable="svg" title="点击放大查看矢量图">${cleanSvg}</figure>`
    );
    return `@@DMPLAN_SVG_${idx}@@`;
  };

  // Keep the original container prefix and line boundaries. Inserting blank
  // lines here would split quotes, list items and GFM table rows.
  const source = rawSource.replace(/\r\n?/g, '\n');
  let working = replaceRanges(source, markdownCodeRanges(source), (range, raw) => {
    const { prefix, language, body } = codeParts(range, raw);
    if (/^(svg|xml-svg)$/i.test(language)) {
      const figure = vaultSafeSvgFigure(body);
      if (figure) return prefix + figure;
    }
    const lang = escapeHtml(language || 'text');
    const idx = codeVault.length;
    codeVault.push(range.kind === 'inline'
      ? `<code class="dmplan-inline-code">${escapeHtml(body)}</code>`
      : `<div class="dmplan-codeblock"><div class="dmplan-codeblock-bar"><span class="dmplan-code-lang">${lang}</span></div><pre><code class="language-${lang}">${escapeHtml(body)}</code></pre></div>`);
    codePlainVault.push(body);
    return `${prefix}@@DMPLAN_CODE_${idx}@@`;
  });

  // Retain the comment's Markdown block boundary while ignoring its draft
  // formulas and clozes. Code examples are already protected above.
  working = working.replace(markdownComment, '<!---->');

  // Protect raw SVG outside fences from Markdown line breaks.
  working = working.replace(/<svg[\s>][\s\S]*?<\/svg>/gi, (rawSvgMatch) => {
    const vaulted = vaultSafeSvgFigure(rawSvgMatch);
    return vaulted ?? escapeHtml(rawSvgMatch);
  });

  // Protect local images and sanitized SVG images.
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
    markdownImageTag,
    (fullMatch, attrs: string) => {
      const src = parseJsxAttr(attrs, 'src');
      if (!src) return fullMatch;
      return vaultMediaImageTag(src, parseJsxAttr(attrs, 'alt') ?? '', parseJsxAttr(attrs, 'title') ?? undefined)
        ?? fullMatch;
    }
  );

  let clozeSeq = 0;

  const storeMath = (tex: string, displayMode: boolean): string => {
    const idx = mathVault.length;
    let blankCount = 0;
    const masked = new Set<string>();
    const outline = replaceClozeTokens(tex, () => {
      blankCount++;
      return '[填空]';
    }, true);
    mathPlainVault.push(
      outline
        .replace(/\\pi\b/g, 'π')
        .replace(/\\gamma\b/g, 'γ')
        .replace(/\\alpha\b/g, 'α')
        .replace(/\\beta\b/g, 'β')
        .replace(/\\theta\b/g, 'θ')
        .replace(/[\\{}]/g, '')
        .trim()
    );

    const processedTex = replaceClozeTokens(tex, ({ groupIndex, answer, hint }) => {
      const key = `c${groupIndex}-${clozeSeq++}`;
      if (options.revealAllCloze || options.revealedClozeKeys?.has(key)) {
        return `{\\color{#14b886}\\underline{${answer}}}`;
      }
      masked.add(key);
      const safeHint = (hint || '填空').replace(/[{}\\$&#^_%~]/g, '');
      // Always produce a complete TeX group. In \frac{8}{{c1::11}} the
      // replacement is itself the denominator. The same applies to ^ and _.
      const box = `\\boxed{\\color{#14b886}\\text{[ ${safeHint} ]}}`;
      return blankCount > 1 ? `{\\htmlData{cloze-key=${key}}{${box}}}` : `{${box}}`;
    }, true);

    try {
      const rendered = katex.renderToString(processedTex.trim(), {
        displayMode,
        throwOnError: false,
        strict: false,
        // Only the generated, per-blank click target is needed. Keep all other
        // HTML commands and any non-generated attributes disabled.
        trust: blankCount > 1 ? (ctx) =>
          ctx.command === '\\htmlData' && 'attributes' in ctx &&
          Object.keys(ctx.attributes).length === 1 && masked.has(ctx.attributes['data-cloze-key'])
          : false,
      });
      const mathKey = formulaKey(tex.trim(), displayMode);
      const cleanTex = masked.size ? null : replaceClozeTokens(tex, ({ answer }) => `{${answer}}`, true);
      const mathAttrs = ` data-dmplan-math="${mathKey}"` +
        (cleanTex == null ? '' : ` data-dmplan-tex="${escapeHtml(cleanTex.trim())}"`);
      const interactiveAttrs = masked.size && blankCount === 1
        ? ` data-cloze-key="${[...masked][0]}" style="cursor:pointer" title="点击揭晓公式填空"`
        : '';

      mathVault.push(
        displayMode
          ? `<div class="dmplan-math-block${masked.size ? ' has-masked-cloze' : ''}"${mathAttrs}${interactiveAttrs}>${rendered}</div>`
          : `<span class="dmplan-math-inline${masked.size ? ' has-masked-cloze' : ''}"${mathAttrs}${interactiveAttrs}>${rendered}</span>`
      );
    } catch {
      mathVault.push(`<code>${escapeHtml(processedTex)}</code>`);
    }
    return `@@DMPLAN_MATH_${idx}@@`;
  };

  working = replaceRanges(working, markdownMathRanges(working), ({ tex, display }) => storeMath(tex, display));
  if (!options.legacyDelimiters) {
    working = working.replace(/(@@DMPLAN_MATH_\d+@@)~(?=@@DMPLAN_MATH_\d+@@)/g, '$1\\~');
  }

  const tokenizer = options.legacyDelimiters ? new Tokenizer() : new StudyMarkdownTokenizer();

  // Parse prose blanks after protecting math and code inside the answer.
  working = replaceClozeTokens(working, ({ groupIndex, answer, hint }) => {
    const key = `c${groupIndex}-${clozeSeq++}`;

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

  // A plain placeholder can become a table row or a Setext heading. Only
  // standalone blocks need a block-level marker. A one-line HTML comment
  // ends at its own line and preserves surrounding quotes and list items.
  working = working.replace(
    /^((?: {0,3}>[ \t]?)*[ \t]*)(@@DMPLAN_(MATH|CODE)_(\d+)@@)[ \t]*$/gm,
    (line, prefix, token, type, i) => {
      const content = (type === 'MATH' ? mathVault : codeVault)[Number(i)];
      return content?.startsWith('<div') ? prefix + '<!--dmplan-block:' + token + '-->' : line;
    }
  );

  const toc: TocItem[] = [];
  const renderer = new marked.Renderer();
  const defaultImage = renderer.image.bind(renderer);
  renderer.image = (image) =>
    vaultMediaImageTag(image.href, image.text, image.title ?? undefined) ?? defaultImage(image);

  const defaultTable = renderer.table.bind(renderer);
  renderer.table = (table) => {
    // Marked normally removes the table escape in `a\|b`. Protected code
    // spans bypass its cell splitter, so apply that rule to these spans only.
    const body = defaultTable(table).replace(/@@DMPLAN_CODE_(\d+)@@/g, (match, i) =>
      codeVault[Number(i)]?.replace(/\\\|/g, '|') ?? match
    );
    return `<div class="dmplan-table-scroll">${body}</div>\n`;
  };

  // Let Marked decide where the quote ends. This preserves lists, tables and
  // the next heading even when the author did not insert a blank line.
  const labels = {
    note: '知识注解 · NOTE',
    tip: '学习技巧 · TIP',
    important: '核心考点 · IMPORTANT',
    warning: '易错提醒 · WARNING',
    caution: '关键红线 · CAUTION',
  };
  const defaultQuote = renderer.blockquote.bind(renderer);
  renderer.blockquote = (quote) => {
    const header = quote.text.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\*\*([^\n]+?)\*\*)?[ \t]*(?:\n|$)/i);
    const [first, ...rest] = quote.tokens;
    if (!header || first?.type !== 'paragraph' || !first.tokens) return defaultQuote(quote);
    const kind = header[1].toLowerCase() as keyof typeof labels;
    const br = first.tokens.findIndex((token) => token.type === 'br');
    if (br !== -1) rest.unshift({ ...first, tokens: first.tokens.slice(br + 1) });
    const title = header[2] ? escapeHtml(header[2]) : labels[kind];
    return `<div class="dmplan-callout dmplan-callout-${kind}"><div class="dmplan-callout-title">${title}</div><div class="dmplan-callout-body">${renderer.parser.parse(rest)}</div></div>\n`;
  };

  let headingCounter = 0;
  renderer.heading = ({ tokens, depth }) => {
    const inner = renderer.parser.parseInline(tokens);
    // Restore readable math/code plain text for TOC display
    const text = /[<&]/.test(inner)
      ? DOMPurify.sanitize(inner, { RETURN_DOM_FRAGMENT: true }).textContent ?? ''
      : inner;
    const plainText = text
      .replace(/@@DMPLAN_MATH_(\d+)@@/g, (_m, i) => mathPlainVault[Number(i)] ?? '')
      .replace(/@@DMPLAN_CODE_(\d+)@@/g, (_m, i) => codePlainVault[Number(i)] ?? '')
      .replace(/@@DMPLAN_CLOZE_(\d+)@@/g, '[填空]')
      .replace(/@@DMPLAN_SVG_(\d+)@@/g, '[插图]')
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

  html = html.replace(/<!--dmplan-block:(@@DMPLAN_(?:MATH|CODE)_\d+@@)-->/g, '$1');

  // A block restored inside a paragraph would leave empty paragraphs on
  // both sides. Keep paragraph wrappers for ordinary inline code and math.
  html = html.replace(/<p>\s*(@@DMPLAN_(MATH|CODE|SVG)_(\d+)@@)\s*<\/p>/g, (p, token, type, i) => {
    const content = (type === 'MATH' ? mathVault : codeVault)[Number(i)];
    return type === 'SVG' || content?.startsWith('<div') ? token : p;
  });
  // Restore in this order because cloze answers may contain math or code.
  html = html.replace(/@@DMPLAN_CLOZE_(\d+)@@/g, (_m, i) => clozeVault[Number(i)] ?? '');
  html = html.replace(/@@DMPLAN_MATH_(\d+)@@/g, (_m, i) => mathVault[Number(i)] ?? '');
  html = html.replace(/@@DMPLAN_CODE_(\d+)@@/g, (_m, i) => codeVault[Number(i)] ?? '');

  // Sanitize HTML while preserving KaTeX MathML/HTML classes and data-cloze attributes,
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
      /@@DMPLAN_SVG_(\d+)@@/g,
      (_m, i) => svgVault[Number(i)] ?? ''
    );
  }

  // Supply original Markdown answers in source order, never internal placeholders.
  const clozes = clozeSeq ? extractClozeItems(source) : [];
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
