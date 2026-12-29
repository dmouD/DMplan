import { Lexer, Tokenizer, type Token, type Tokens } from 'marked';
import {
  markdownCodeRanges,
  markdownImageTag,
  markdownMathRanges,
  maskMarkdownCodeAndComments,
  replaceRanges,
} from './markdownSyntax';

/** Removing leading spaces here changes an indented code block into a paragraph. */
export function trimMarkdownEdges(source: string): string {
  return source.trimEnd().replace(/^(?:[ \t]*\n)+/, '');
}

export function splitMarkdownFrontmatter(source: string) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  // A pair of horizontal rules around prose is not a metadata block.
  const lines = match?.[1].split('\n').filter((line) => !/^\s*(?:#|$)/.test(line));
  const key = /^[ \t]*[\w\p{L}.-]+[ \t]*[:：]/u;
  if (!match || !lines?.length || !key.test(lines[0]) ||
      lines.some((line) => !key.test(line) && !/^(?:[ \t]|-[ \t])/.test(line))) {
    return { block: '', yaml: '', body: text };
  }
  return { block: match[0], yaml: match[1], body: text.slice(match[0].length) };
}

/**
 * Keep one marker per line. A multiline code block inside an MDX callout must
 * receive the quote prefix on every line, including the closing fence.
 */
export function protectMarkdownCode(source: string) {
  let prefix = '\u0000DMPLAN_CODE_';
  while (source.includes(prefix)) prefix += '_';
  const lines: string[] = [];
  const protect = (value: string) =>
    value.split('\n').map((line) => {
      lines.push(line);
      return prefix + (lines.length - 1) + '\u0000';
    }).join('\n');
  const text = replaceRanges(source, markdownCodeRanges(source), (_, raw) => protect(raw));
  return {
    text,
    restore: (value: string) => lines.length === 0 ? value : value.replace(
      new RegExp(prefix + '(\\d+)\\u0000', 'g'),
      (_match, index) => lines[Number(index)]
    ),
  };
}

interface HeadingRange {
  start: number;
  end: number;
  text: string;
  level: number;
}

// Marked omits reference definitions from the token stream and may fold blank
// lines into neighbouring tokens. Record source offsets, not regenerated text.
class ImportTokenizer extends Tokenizer {
  readonly headings = new Map<Token, HeadingRange>();
  readonly references = new Map<string, Tokens.Def>();

  constructor(private readonly length: number) {
    super();
  }

  private track(source: string, token: Tokens.Heading | undefined) {
    if (token && token.depth <= 3 && token.text.trim()) {
      const start = this.length - source.length;
      this.headings.set(token, {
        start,
        end: start + token.raw.length,
        text: token.text.trim().replace(/\n/g, ' '),
        level: token.depth,
      });
    }
    return token;
  }

  override heading(source: string) {
    return this.track(source, super.heading(source));
  }

  override lheading(source: string) {
    return this.track(source, super.lheading(source));
  }

  override def(source: string) {
    const token = super.def(source);
    if (token && !this.references.has(token.tag)) this.references.set(token.tag, token);
    return token;
  }
}

interface MarkdownSectionSlice {
  heading: string;
  headingIndex: number;
  level: number;
  content: string;
  enclosingH2: string | null;
}

// Marked can read an equation followed by "---" as a Setext title, hiding
// its clozes from card generation. Model standalone equations as thematic
// breaks for the layout pass only, preserving every subsequent source offset.
function layoutSource(source: string): string {
  if (!source.includes('$$') && !source.includes('\\[')) return source;
  const blocks = markdownMathRanges(maskMarkdownCodeAndComments(source)).filter(({ display, start, end }) =>
    display && /^ {0,3}$/.test(source.slice(source.lastIndexOf('\n', start) + 1, start)) &&
    /^[ \t]*(?:\r?\n|$)/.test(source.slice(end))
  );
  return replaceRanges(source, blocks, (_, raw) => '\n***'.padEnd(raw.length));
}

/** Only top-level headings start chapters. Never split examples, lists or quotes. */
export function readMarkdownLayout(source: string) {
  const tokenizer = new ImportTokenizer(source.length);
  const lexer = new Lexer({ gfm: true, tokenizer });
  const blocks = lexer.blockTokens(layoutSource(source));
  const sections: MarkdownSectionSlice[] = [];
  let firstH1: string | undefined;
  let hasH2 = false;
  let enclosingH2: string | null = null;
  let headingIndex = -1;
  let heading: HeadingRange | undefined;
  let hasContent = false;
  const flush = (end: number) => {
    if (!hasContent) return;
    const content = trimMarkdownEdges(source.slice(heading?.end ?? 0, end));
    if (!content) return;
    sections.push({
      heading: heading?.text ?? '',
      level: heading?.level ?? 1,
      headingIndex,
      content,
      enclosingH2,
    });
  };
  for (const token of blocks) {
    const next = tokenizer.headings.get(token);
    if (!next) {
      // Invisible comments alone should not add an empty preface to the
      // reading plan. PDF page markers still carry navigation information.
      const hidden = token.type === 'html' && /^ {0,3}<!--(?!\s*dmplan-pdf-page:)[\s\S]*?-->\s*$/i.test(token.raw);
      if (token.type !== 'space' && !hidden) hasContent = true;
      continue;
    }
    flush(next.start);
    hasContent = false;
    heading = next;
    headingIndex++;
    if (next.level === 1) {
      firstH1 ??= next.text;
      enclosingH2 = null;
    } else if (next.level === 2) {
      hasH2 = true;
      enclosingH2 = next.text;
    }
  }
  flush(source.length);
  // Marked only accepts a definition at a block boundary.
  for (const label of tokenizer.references.keys()) {
    if (!lexer.tokens.links[label]) tokenizer.references.delete(label);
  }
  return { firstH1, hasH2, sections, references: tokenizer.references };
}

function referenceKey(label: string) {
  return label.toLowerCase().replace(/\s+/g, ' ');
}

/** Keep the original section unchanged. Supply only its missing definitions for display. */
export function withMarkdownReferences(source: string, references?: ReadonlyMap<string, Tokens.Def>) {
  if (!references?.size || !source.includes('[')) return source;
  const missing = new Set<string>();
  for (const [, label] of source.matchAll(/\[([^\[\]\n]+)\]/g)) {
    const raw = references.get(referenceKey(label))?.raw.trimEnd();
    if (raw && !source.includes(raw)) missing.add(raw);
  }
  return missing.size ? [source, ...missing].join('\n\n') : source;
}

/** Both the bookshelf and card importer accept Markdown and companion files. */
export function rewriteCompanionImages(source: string, byName: ReadonlyMap<string, string>): string {
  if (!byName.size) return source;
  const resolve = (path: string) => {
    const target = path.trim().replace(/^<|>$/g, '');
    if (/^(?:[a-z][\w+.-]*:|[\\/#])/i.test(target)) return;
    const filename = target.split(/[?#]/, 1)[0].replace(/\\([()])/g, '$1').split(/[\\/]/).pop();
    if (!filename) return;
    const literal = byName.get(filename.toLowerCase());
    if (literal || !filename.includes('%')) return literal;
    try {
      return byName.get(decodeURIComponent(filename).toLowerCase());
    } catch {
      // A literal percent in an unrelated image must not abort the book import.
      return;
    }
  };
  const protectedCode = protectMarkdownCode(source);
  const references = source.includes(']:') ? readMarkdownLayout(source).references : undefined;
  const rewritten = protectedCode.text
    .replace(
      /(?<!\\)!\[((?:\\.|[^\[\]\\\n])*)\]\(((?:\\.|[^()\\\n]|\([^()\n]*\))+)\)/g,
      (match, alt: string, inner: string) => {
        const title = inner.trim().match(/[ \t]+(?:"[^"]*"|'[^']*')$/)?.[0] ?? '';
        const uri = resolve(inner.trim().slice(0, title ? -title.length : undefined));
        return uri ? '![' + alt + '](' + uri + title + ')' : match;
      }
    )
    .replace(
      /(?<!\\)!\[([^\[\]\n]*)\](?:\[([^\[\]\n]*)\])?(?![\[(])/g,
      (match, alt: string, label?: string) => {
        const def = references?.get(referenceKey(label || alt));
        if (!def) return match;
        const uri = resolve(def.href);
        const title = def.title ? ' "' + def.title.replaceAll('"', '\\"') + '"' : '';
        return uri ? '![' + alt + '](' + uri + title + ')' : match;
      }
    )
    .replace(markdownImageTag, (tag) =>
      protectedCode.restore(tag).replace(
        /(\ssrc\s*=\s*\{?\s*)(["'`])([^"'`]+)\2/,
        (match, prefix: string, quote: string, path: string) => {
          const uri = resolve(path);
          return uri ? prefix + quote + uri + quote : match;
        }
      )
    );
  return protectedCode.restore(rewritten);
}
