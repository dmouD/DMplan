// Lightweight source scanners shared by the importer, the editor and the renderer.
// All offsets are UTF-16 indices into the original string. End positions are exclusive.
export interface MarkdownCodeRange {
  start: number;
  end: number;
  kind: 'inline' | 'fence' | 'indent';
}

export interface MarkdownMathRange {
  start: number;
  end: number;
  tex: string;
  display: boolean;
}

export interface ClozeTokenInfo {
  key: string;
  groupIndex: number;
  answer: string;
  hint?: string;
}

// Keep quoted comparison signs in alt text and match src independently of data-src.
export const markdownImageTag = /<(?:img|Image)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
export const markdownComment = /(?<!\\)<!--[\s\S]*?(?:-->|$)/g;

export function parseJsxAttr(attrs: string, name: string): string | null {
  const attributes = /(?:^|\s)([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(["'`])([\s\S]*?)\4\s*\})/g;
  for (const match of attrs.matchAll(attributes)) {
    if (match[1].toLowerCase() === name) return (match[2] ?? match[3] ?? match[5]).trim() || null;
  }
  return null;
}

function isEscapedAt(source: string, at: number): boolean {
  let backslashes = 0;
  while (at > 0 && source[--at] === '\\') backslashes++;
  return backslashes % 2 === 1;
}

const quotePrefix = /^(?: {0,3}>[ \t]?)*/;
const fenceStart = /^( {0,3}(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?)(`{3,}|~{3,})(.*)$/;
const indented = /^(?: {4}|\t)/;

// Inline code ends only at a run of the same width. Index each paragraph's runs
// once so a long document with unmatched ticks does not trigger repeated rescans.
function inlineRanges(source: string, start: number, end: number, ranges: MarkdownCodeRange[]) {
  const part = source.slice(start, end);
  if (!part.includes('`')) return;
  const runs = part.matchAll(/`+|\r?\n[ \t]*\r?\n/g);
  const open = new Map<number, number>();
  const spans = new Map<number, number>();
  for (const match of runs) {
    const ticks = match[0];
    if (ticks[0] !== '`') {
      open.clear();
      continue;
    }
    const pos = start + match.index;
    const prev = open.get(ticks.length);
    if (prev != null) spans.set(prev, pos + ticks.length);
    open.set(ticks.length, pos);
  }
  let cursor = start;
  for (const match of part.matchAll(/`+/g)) {
    const pos = start + match.index;
    if (pos < cursor || isEscapedAt(source, pos)) continue;
    const close = spans.get(pos);
    if (close == null) continue;
    ranges.push({ start: pos, end: close, kind: 'inline' });
    cursor = close;
  }
}

export function markdownCodeRanges(source: string): MarkdownCodeRange[] {
  if (!/`|~~~|(?:^|>)(?: {4}|\t)/m.test(source)) return [];
  const ranges: MarkdownCodeRange[] = [];
  let plainStart = 0;
  let canIndent = true;
  let previousQuotes = 0;
  let fence: { start: number; marker: string; quotes: number } | undefined;
  let indent: { start: number; end: number; quotes: number } | undefined;
  const block = (start: number, end: number, kind: 'fence' | 'indent') => {
    inlineRanges(source, plainStart, start, ranges);
    ranges.push({ start, end, kind });
    plainStart = end;
  };
  let prevEnd = 0;
  for (let start = 0; start < source.length; ) {
    const newline = source.indexOf('\n', start);
    const next = newline < 0 ? source.length : newline + 1;
    const end = newline < 0 ? next : source[newline - 1] === '\r' ? newline - 1 : newline;
    const line = source.slice(start, end);
    const prefix = line.match(quotePrefix)![0];
    const content = line.slice(prefix.length);
    const quotes = prefix.split('>').length - 1;
    if (fence && quotes < fence.quotes) {
      block(fence.start, prevEnd, 'fence');
      fence = undefined;
    }
    if (fence) {
      const closing = (fence.quotes ? content : line).match(/^ {0,3}(`+|~+)[ \t]*$/);
      if (closing && quotes === fence.quotes && closing[1].startsWith(fence.marker)) {
        block(fence.start, end, 'fence');
        fence = undefined;
        canIndent = true;
      }
    } else {
      const empty = !content.trim();
      if (indent && (quotes !== indent.quotes || (!empty && !indented.test(content)))) {
        block(indent.start, indent.end, 'indent');
        indent = undefined;
      }
      if (!empty && (canIndent || indent || quotes !== previousQuotes) && indented.test(content)) {
        indent = { start: indent?.start ?? start, end, quotes };
      } else if (!empty) {
        const match = content.match(fenceStart);
        if (match && !(match[2][0] === '`' && match[3].includes('`'))) {
          fence = { start, marker: match[2], quotes };
        }
      }
      canIndent = empty || /^ {0,3}#{1,6}(?:[ \t]|$)/.test(content);
    }
    previousQuotes = quotes;
    prevEnd = end;
    start = next;
  }
  if (indent) block(indent.start, indent.end, 'indent');
  if (fence) block(fence.start, source.length, 'fence');
  inlineRanges(source, plainStart, source.length, ranges);
  return ranges;
}

// Keep old math blanks such as x={{11}} or {{11::帧长}}. In an argument
// position, e.g. \frac{{1}}{{2}} or a^{{n+1}}, the braces belong to TeX.
function isMathShorthand(source: string, start: number): boolean {
  if (source[start + 2] === '{') return false;
  let prev = start - 1;
  while (prev >= 0 && /\s/.test(source[prev])) prev--;
  return prev < 0 || /[=+\-*/,;<>]/.test(source[prev]) || /^[^{}]*::/.test(source.slice(start + 2));
}

export function replaceClozeTokens(
  source: string,
  replacer: (match: Omit<ClozeTokenInfo, 'key'>, index: number) => string,
  math = false,
  original = source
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
    // Triple braces occur naturally in \frac{8}{<cloze>} and x^{<cloze>}.
    // Keep the outer TeX brace and only consume the explicit inner token.
    if (isEscapedAt(source, start) || (math && !prefixMatch && !isMathShorthand(source, start))) {
      out += '{';
      cursor = start + 1;
      continue;
    }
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
        ? original.slice(bodyStart, lastTopLevelSep)
        : original.slice(bodyStart, closeStart);
    const hintRaw =
      lastTopLevelSep !== -1
        ? original.slice(lastTopLevelSep + 2, closeStart)
        : undefined;

    if (!ansRaw.trim()) {
      out += source.slice(start, closeEnd);
      cursor = closeEnd;
      continue;
    }

    out += replacer({
      groupIndex,
      answer: ansRaw.trim(),
      hint: hintRaw !== undefined && hintRaw.trim() !== '' ? hintRaw.trim() : undefined,
    }, start);
    cursor = closeEnd;
  }

  return out;
}

/** Extract without loading KaTeX, DOMPurify or the HTML renderer on import. */
export function extractClozeItems(source: string): ClozeTokenInfo[] {
  if (!source.includes('{{')) return [];
  const codeSafe = maskMarkdownCodeAndComments(source);
  const math = markdownMathRanges(codeSafe);
  const items: (ClozeTokenInfo & { offset: number })[] = [];
  const collect = (input: string, base: number, formula: boolean) => {
    replaceClozeTokens(input, (match, start) => {
      const offset = base + start;
      const key = `c${match.groupIndex}-${items.length}`;
      items.push({ ...match, key, offset });
      return '';
    }, formula, formula ? input : source);
  };
  const text = replaceRanges(codeSafe, math, (range, raw) => {
    collect(range.tex, range.start, true);
    return raw.replace(/[^\n\r]/g, ' ');
  });
  collect(text, 0, false);
  return items.sort((a, b) => a.offset - b.offset).map(({ offset, ...item }) => item);
}

export function replaceRanges<T extends { start: number; end: number }>(
  source: string,
  ranges: T[],
  transform: (range: T, raw: string) => string
): string {
  let cursor = 0;
  let out = '';
  for (const range of ranges) {
    out += source.slice(cursor, range.start) + transform(range, source.slice(range.start, range.end));
    cursor = range.end;
  }
  return out + source.slice(cursor);
}

export function maskMarkdownCode(source: string): string {
  return replaceRanges(source, markdownCodeRanges(source), (_, raw) => raw.replace(/[^\n\r]/g, ' '));
}

export function maskMarkdownCodeAndComments(source: string): string {
  return maskMarkdownCode(source).replace(markdownComment, (raw) => raw.replace(/[^\n\r]/g, ' '));
}

function quoteLines(prefix: string, spaces = 0): RegExp {
  const depth = prefix.split('>').length - 1;
  return new RegExp(`^(?: {0,3}>[ \\t]?){${depth}} {0,${spaces}}`, 'gm');
}

export function codeParts(range: MarkdownCodeRange, raw: string) {
  if (range.kind === 'inline') {
    let body = raw.replace(/^`+|`+$/g, '').replace(/\r?\n/g, ' ');
    if (body.startsWith(' ') && body.endsWith(' ') && body.trim()) body = body.slice(1, -1);
    return { prefix: '', language: '', body };
  }
  if (range.kind === 'indent') {
    const prefix = raw.match(quotePrefix)![0];
    const body = prefix ? raw.replace(quoteLines(prefix), '') : raw;
    return { prefix, language: '', body: body.replace(/^(?: {4}|\t)/gm, '') };
  }
  const [first, ...lines] = raw.split(/\r?\n/);
  const quote = first.match(quotePrefix)![0];
  const [, spaces, marker, info] = first.slice(quote.length).match(fenceStart)!;
  const prefix = quote + spaces;
  const strip = quoteLines(quote, spaces.length);
  const body = lines.map((line) => line.replace(strip, ''));
  const last = body[body.length - 1]?.trim() ?? '';
  if (last.startsWith(marker) && /^(?:`+|~+)$/.test(last)) body.pop();
  return { prefix, language: info.trim().split(/\s+/)[0], body: body.join('\n') };
}

function mathClose(source: string, close: string, from: number): number {
  let at = source.indexOf(close, from);
  while (at >= 0 && isEscapedAt(source, at)) at = source.indexOf(close, at + close.length);
  return at;
}

// In $a$$b$ the middle dollars end one expression and begin the next.
// Accept the run together so an unmatched currency sign before $$...$$
// cannot consume the opening dollar of a display equation.
function inlineDollarRun(source: string, start: number, ranges: MarkdownMathRange[]): number {
  const before = ranges.length;
  let open = start;
  while (!/\s/.test(source[open + 1] ?? '')) {
    const at = mathClose(source, '$', open + 1);
    if (at <= open + 1 || /\s/.test(source[at - 1])) break;
    const tex = source.slice(open + 1, at);
    if (tex.includes('\n')) break;
    ranges.push({ start: open, end: at + 1, tex, display: false });
    if (source[at + 1] !== '$') return at + 1;
    open = at + 1;
  }
  ranges.length = before;
  return start + 1;
}

// Run after protecting code spans. Leave escaped currency and unmatched markers
// in the prose. Display math may span lines, inline dollar math may not.
export function markdownMathRanges(source: string): MarkdownMathRange[] {
  const ranges: MarkdownMathRange[] = [];
  const starts = /\$\$?|\\(?:\[|\()/g;
  let match: RegExpExecArray | null;
  while ((match = starts.exec(source))) {
    const token = match[0];
    const start = match.index;
    if (isEscapedAt(source, start)) continue;
    if (token === '$') {
      starts.lastIndex = inlineDollarRun(source, start, ranges);
      continue;
    }
    const from = starts.lastIndex;
    const close = token === '\\(' ? '\\)' : token === '\\[' ? '\\]' : token;
    const at = mathClose(source, close, from);
    if (at <= from) continue;
    let tex = source.slice(from, at);
    const display = token === '$$' || token === '\\[';
    if (tex.includes('\n')) {
      const line = source.slice(source.lastIndexOf('\n', start) + 1, start);
      const depth = line.match(quotePrefix)![0].split('>').length - 1;
      if (depth) tex = tex.replace(new RegExp(`\\n(?: {0,3}>[ \\t]?){${depth}}`, 'g'), '\n');
    }
    const end = at + close.length;
    ranges.push({ start, end, tex, display });
    starts.lastIndex = end;
  }
  return ranges;
}
