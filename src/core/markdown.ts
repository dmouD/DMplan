import katex from 'katex';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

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
}

export interface RenderedMarkdownResult {
  html: string;
  toc: TocItem[];
  clozes: ClozeTokenInfo[];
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

/** Extract all cloze tokens from source text without full HTML render. */
export function extractClozeItems(source: string): ClozeTokenInfo[] {
  const items: ClozeTokenInfo[] = [];
  const regex = /\{\{(?:c(\d+)::)?([\s\S]+?)(?:::([^}]+))?\}\}/g;
  let match: RegExpExecArray | null;
  let seq = 0;
  while ((match = regex.exec(source)) !== null) {
    const groupIndex = match[1] ? parseInt(match[1], 10) : 1;
    items.push({
      key: `c${groupIndex}-${seq}`,
      groupIndex,
      answer: match[2].trim(),
      hint: match[3]?.trim(),
    });
    seq += 1;
  }
  return items;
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

  const codeVault: string[] = [];
  const codePlainVault: string[] = [];
  const mathVault: string[] = [];
  const mathPlainVault: string[] = [];
  const clozeVault: string[] = [];
  const clozes: ClozeTokenInfo[] = [];

  // 1. Protect fenced code blocks and inline code spans first
  let working = rawSource.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_m, langRaw: string, codeBody: string) => {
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
    const processedTex = tex.replace(
      /\{\{(?:c(\d+)::)?([\s\S]+?)(?:::([^}]+))?\}\}/g,
      (_m, grpStr: string | undefined, ansRaw: string, hintRaw: string | undefined) => {
        const groupIndex = grpStr ? parseInt(grpStr, 10) : 1;
        const key = `c${groupIndex}-${clozeSeq}`;
        clozeSeq += 1;
        const answer = ansRaw.trim();
        const hint = hintRaw?.trim();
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
      }
    );

    try {
      const rendered = katex.renderToString(processedTex.trim(), {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
      const interactiveAttrs = firstMaskedKey
        ? ` data-cloze-key="${firstMaskedKey}" style="cursor:pointer" title="点击揭晓公式填空"`
        : '';
      mathVault.push(
        displayMode
          ? `<div class="dmplan-math-block${firstMaskedKey ? ' has-masked-cloze' : ''}"${interactiveAttrs}>${rendered}</div>`
          : `<span class="dmplan-math-inline${firstMaskedKey ? ' has-masked-cloze' : ''}"${interactiveAttrs}>${rendered}</span>`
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

  // 4. Parse Cloze deletions {{c1::answer::hint}} or {{answer}} outside math blocks
  working = working.replace(
    /\{\{(?:c(\d+)::)?([\s\S]+?)(?:::([^}]+))?\}\}/g,
    (_m, grpStr: string | undefined, ansRaw: string, hintRaw: string | undefined) => {
      const groupIndex = grpStr ? parseInt(grpStr, 10) : 1;
      const key = `c${groupIndex}-${clozeSeq}`;
      clozeSeq += 1;
      const answer = ansRaw.trim();
      const hint = hintRaw?.trim();
      clozes.push({ key, groupIndex, answer, hint });

      const isRevealed =
        Boolean(options.revealAllCloze) ||
        Boolean(options.revealedClozeKeys?.has(key));
      const isFocusedGroup =
        options.activeClozeGroup == null || options.activeClozeGroup === groupIndex;

      // Render basic inline markdown (bold/italic) inside cloze answer
      const ansInline = marked.parseInline(answer) as string;

      const idx = clozeVault.length;
      if (isRevealed) {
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
    }
  );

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
      const innerHtml = marked.parse(innerMd, { async: false }) as string;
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
    renderer,
  }) as string;

  // 7. Restore Cloze -> Math -> Code vaults (order matters because Cloze answers may contain Math/Code!)
  html = html.replace(/@@DMPLAN_CLOZE_(\d+)@@/g, (_m, i) => clozeVault[Number(i)] ?? '');
  html = html.replace(/@@DMPLAN_MATH_(\d+)@@/g, (_m, i) => mathVault[Number(i)] ?? '');
  html = html.replace(/@@DMPLAN_CODE_(\d+)@@/g, (_m, i) => codeVault[Number(i)] ?? '');

  // 8. Sanitize while preserving KaTeX MathML/HTML classes, SVG, and data-cloze attributes
  const cleanHtml = DOMPurify.sanitize(html, {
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

  return { html: cleanHtml, toc, clozes };
}
