import { HighlightColor, PassageHighlight } from '../types/models';

export interface SelectionAnchorPayload {
  quote: string;
  prefix: string;
  suffix: string;
  mathAnchor?: PassageHighlight['mathAnchor'];
  headingHint: string | null;
  rect: DOMRect;
}

interface VirtualSegment {
  node: Text;
  start: number;
  end: number;
}

interface FormulaSpan {
  key: string;
  occurrence: number;
  start: number;
  end: number;
}

const SKIPPED_ANCESTOR_SELECTOR =
  'pre, script, style, svg, .dmplan-svg-figure, .katex-mathml, .dmplan-hl-note-dot, [data-cloze-key]';

/**
 * Remove all previously injected `<mark data-hl-id>` wrappers and note indicator badges,
 * restoring the prose container to its exact original text/KaTeX DOM structure.
 */
export function unwrapExistingHighlights(root: HTMLElement): void {
  const badges = root.querySelectorAll('.dmplan-hl-note-dot');
  badges.forEach((b) => b.remove());

  const marks = root.querySelectorAll('mark[data-hl-id]');
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
  });

  root.normalize();
}

// Selection and painting share the same text offsets. Walk KaTeX's visible
// glyphs, including display math, without its duplicate MathML or note badges.
function buildVirtualStream(root: HTMLElement) {
  const segments: VirtualSegment[] = [];
  const formulas: FormulaSpan[] = [];
  const occurrences = new Map<string, number>();
  let fullText = '';

  function walk(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const start = fullText.length;
      fullText += node.nodeValue;
      if (fullText.length > start) segments.push({ node: node as Text, start, end: fullText.length });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const key = el.getAttribute('data-dmplan-math');
    const start = fullText.length;
    // Count masked occurrences too so revealing one of two identical formulas
    // never transfers a note from the other one.
    const occurrence = key ? occurrences.get(key) ?? 0 : 0;
    if (key) occurrences.set(key, occurrence + 1);
    if (!el.matches(SKIPPED_ANCESTOR_SELECTOR)) {
      for (let child = el.firstChild; child; child = child.nextSibling) walk(child);
    }
    if (key) formulas.push({ key, occurrence, start, end: fullText.length });
  }

  walk(root);
  return { segments, formulas, fullText };
}

function normalizeWhitespaceWithMap(str: string): {
  norm: string;
  normToRaw: number[];
} {
  let norm = '';
  const normToRaw: number[] = [];
  let lastWasSpace = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const isSpace = /\s/.test(ch);
    if (isSpace) {
      if (!lastWasSpace && norm.length > 0) {
        norm += ' ';
        normToRaw.push(i);
        lastWasSpace = true;
      }
    } else {
      norm += ch;
      normToRaw.push(i);
      lastWasSpace = false;
    }
  }
  if (norm.endsWith(' ')) {
    norm = norm.slice(0, -1);
    normToRaw.pop();
  }
  return { norm, normToRaw };
}

function scoreContextSimilarity(a: string, b: string, fromEnd: boolean): number {
  const ca = a.replace(/\s+/g, ' ').trim();
  const cb = b.replace(/\s+/g, ' ').trim();
  if (!ca || !cb) return 0;
  const len = Math.min(ca.length, cb.length);
  let matches = 0;
  for (let i = 0; i < len; i++) {
    const idxA = fromEnd ? ca.length - 1 - i : i;
    const idxB = fromEnd ? cb.length - 1 - i : i;
    if (ca[idxA] === cb[idxB]) matches += 1;
  }
  return matches / len;
}

function contextScore(fullText: string, hl: PassageHighlight, start: number, end: number) {
  const before = fullText.slice(Math.max(0, start - 32), start);
  const after = fullText.slice(end, end + 32);
  return scoreContextSimilarity(before, hl.prefix ?? '', true) +
    scoreContextSimilarity(after, hl.suffix ?? '', false);
}

// A formula selection must never fall back to the first matching word in prose.
// Context can break ties across chapter/whole-book views where ordinals change.
function locateFormulaSpan(fullText: string, formulas: FormulaSpan[], hl: PassageHighlight) {
  const { key, occurrence, offset } = hl.mathAnchor!;
  let best: { start: number; end: number; score: number } | null = null;
  for (const formula of formulas) {
    if (formula.key !== key) continue;
    if (formula.start === formula.end && formula.occurrence === occurrence) return null;
    const start = formula.start + offset;
    const end = start + hl.quote.length;
    if (start < formula.start || end > formula.end || !fullText.startsWith(hl.quote, start)) continue;
    const score = contextScore(fullText, hl, start, end);
    if (!best || score > best.score || (score === best.score && formula.occurrence === occurrence)) {
      best = { start, end, score };
    }
  }
  return best;
}

function locateHighlightSpan(fullText: string, hl: PassageHighlight) {
  const rawQuote = hl.quote.trim();
  if (!rawQuote) return null;

  // 1. Fast exact substring search (collect all occurrences, disambiguate with prefix/suffix)
  const candidates: Array<{ start: number; end: number }> = [];
  let searchFrom = 0;
  while (searchFrom <= fullText.length - rawQuote.length) {
    const idx = fullText.indexOf(rawQuote, searchFrom);
    if (idx === -1) break;
    candidates.push({ start: idx, end: idx + rawQuote.length });
    searchFrom = idx + 1;
  }

  // 2. Whitespace-normalized fallback when linebreaks or inline tags normalize spaces differently
  if (candidates.length === 0) {
    const { norm: normFull, normToRaw } = normalizeWhitespaceWithMap(fullText);
    const normQuote = rawQuote.replace(/\s+/g, ' ').trim();
    if (normQuote.length >= 2) {
      let from = 0;
      while (from <= normFull.length - normQuote.length) {
        const nIdx = normFull.indexOf(normQuote, from);
        if (nIdx === -1) break;
        const rawStart = normToRaw[nIdx];
        const lastNormIdx = nIdx + normQuote.length - 1;
        const rawEnd = (normToRaw[lastNormIdx] ?? rawStart) + 1;
        if (rawStart !== undefined && rawEnd > rawStart) {
          candidates.push({ start: rawStart, end: rawEnd });
        }
        from = nIdx + 1;
      }
    }
  }

  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestScore = -1;
  let tied = false;
  for (const cand of candidates) {
    const score = contextScore(fullText, hl, cand.start, cand.end);
    if (score > bestScore) {
      bestScore = score;
      best = cand;
      tied = false;
    } else if (score === bestScore) {
      tied = true;
    }
  }
  return { ...best, score: bestScore, tied };
}

function detachedIndex(root: HTMLElement, html: string) {
  const body = root.ownerDocument.implementation.createHTMLDocument('').body;
  body.innerHTML = html;
  const { fullText, formulas } = buildVirtualStream(body);
  return { fullText, formulas };
}

/**
 * Recreate the old visible text from the same Markdown to distinguish "67"
 * from "6~7". Keep the old DOM inert and only accept the delimiter changes
 * introduced by the new tokenizer.
 */
function legacyHighlightIndex(root: HTMLElement, fullText: string, legacyHtml: string) {
  const { fullText: text } = detachedIndex(root, legacyHtml);
  if (text === fullText) return null;

  // One-based offsets leave zero for old ** markers with no visible counterpart.
  const offsets = new Uint32Array(text.length);
  let current = 0;
  for (let old = 0; old < text.length;) {
    if (text[old] === fullText[current]) {
      offsets[old++] = ++current;
    } else if (text.startsWith('**', old)) {
      old += 2;
    } else if (fullText[current] === '~') {
      current++;
    } else {
      return null;
    }
  }
  return current === fullText.length ? { text, offsets } : null;
}

function resolveHighlight(
  fullText: string,
  hl: PassageHighlight,
  getLegacyIndex: (fullText: string) => ReturnType<typeof legacyHighlightIndex>
) {
  const exact = locateHighlightSpan(fullText, hl);
  const maxScore = Number(Boolean(hl.prefix)) + Number(Boolean(hl.suffix));
  if (exact && exact.score === maxScore) return exact;
  const numericRange = /\p{Nd}[%％‰℃℉°]?[+＋−－-]?\p{Nd}/u.test(hl.quote) && fullText.includes('~');
  if (!hl.quote.includes('**') && !numericRange) return exact;

  const legacy = getLegacyIndex(fullText);
  if (!legacy) return exact;
  const match = locateHighlightSpan(legacy.text, hl);
  if (!match || match.tied || (exact && exact.score >= match.score)) return exact;
  // Never redirect a bare number or a current exact match on weak context.
  if ((exact || /^\p{Nd}+$/u.test(hl.quote.trim())) && match.score < 1) return exact;

  let { start, end } = match;
  while (start < end && !legacy.offsets[start]) start++;
  while (start < end && !legacy.offsets[end - 1]) end--;
  if (start === end) return exact;
  return { start: legacy.offsets[start] - 1, end: legacy.offsets[end - 1] };
}

function createMarkElement(id: string, color: HighlightColor, hasNote: boolean): HTMLElement {
  const mark = document.createElement('mark');
  mark.setAttribute('data-hl-id', id);
  mark.setAttribute('data-hl-color', color);
  mark.className = `dmplan-hl dmplan-hl-${color}${hasNote ? ' has-note' : ''}`;
  return mark;
}

// Keep the text index valid for adjacent or overlapping annotations. Splitting
// a node does not change its absolute offsets in the rendered text.
function splitSegment(segments: VirtualSegment[], index: number, at: number) {
  const part = segments[index];
  const node = part.node.splitText(at - part.start);
  segments.splice(index + 1, 0, { node, start: at, end: part.end });
  part.end = at;
  return node;
}

/**
 * Non-invasively apply persistent multi-color `<mark>` highlights onto a rendered `.dmplan-prose` element.
 */
export function applyPassageHighlights(
  root: HTMLElement,
  highlights: PassageHighlight[],
  hideHighlights = false,
  getLegacyHtml?: () => string,
  getRevealedHtml?: () => string
): void {
  unwrapExistingHighlights(root);
  if (hideHighlights || !highlights || highlights.length === 0) return;

  // Lazily build at most one projection per paint. No extra retained book or
  // lookup table after painting, and normal current selections skip it entirely.
  let legacy: ReturnType<typeof legacyHighlightIndex> | undefined;
  const getLegacyIndex = (fullText: string) => {
    if (legacy === undefined) {
      legacy = getLegacyHtml
        ? legacyHighlightIndex(root, fullText, getLegacyHtml())
        : null;
    }
    return legacy;
  };
  const { segments, formulas, fullText } = buildVirtualStream(root);
  if (!fullText) return;
  const masked = formulas.filter((f) => f.start === f.end);
  let revealed: ReturnType<typeof detachedIndex> | undefined;
  for (const hl of highlights) {
    if (!hl.quote?.trim()) continue;
    const span = hl.mathAnchor
      ? locateFormulaSpan(fullText, formulas, hl)
      : resolveHighlight(fullText, hl, getLegacyIndex);
    if (!span) continue;

    // Old notes saved only quote + context. While a cloze is masked the
    // remaining occurrence in prose may be the wrong one. Check the original
    // context off-screen without inserting any answer into the live document.
    if (!hl.mathAnchor && masked.length && getRevealedHtml && (hl.prefix || hl.suffix)) {
      const score = contextScore(fullText, hl, span.start, span.end);
      if (score < Number(!!hl.prefix) + Number(!!hl.suffix)) {
        revealed ??= detachedIndex(root, getRevealedHtml());
        const match = locateHighlightSpan(revealed.fullText, hl);
        if (match && match.score > score && revealed.formulas.some((f) =>
          f.start <= match.start && match.end <= f.end &&
          masked.some((m) => m.key === f.key && m.occurrence === f.occurrence)
        )) continue;
      }
    }

    const color: HighlightColor = hl.color || 'emerald';
    const hasNote = Boolean(hl.note?.trim());
    let lastCreatedMark: HTMLElement | null = null;

    // Work backwards so newly split pieces are not visited again.
    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i];
      if (seg.end <= span.start) break;
      if (seg.start >= span.end) continue;
      if (span.end < seg.end) splitSegment(segments, i, span.end);
      const targetNode = span.start > seg.start ? splitSegment(segments, i, span.start) : seg.node;
      const parent = targetNode.parentNode!;

      const mark = createMarkElement(hl.id, color, hasNote);
      parent.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      if (!lastCreatedMark) lastCreatedMark = mark;
    }

    if (hasNote && lastCreatedMark && lastCreatedMark.parentNode) {
      const dot = document.createElement('span');
      dot.className = `dmplan-hl-note-dot dmplan-hl-dot-${color}`;
      dot.setAttribute('data-hl-id', hl.id);
      dot.setAttribute('title', hl.note!.trim().slice(0, 120));
      dot.textContent = '注';
      lastCreatedMark.insertAdjacentElement('afterend', dot);
    }
  }
}

function findNearestHeadingAbove(root: HTMLElement, startNode: Node): string | null {
  const headings = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3'));
  let matched: string | null = null;
  for (const h of headings) {
    const pos = h.compareDocumentPosition(startNode);
    if (
      h === startNode ||
      h.contains(startNode) ||
      Boolean(pos & Node.DOCUMENT_POSITION_FOLLOWING)
    ) {
      matched = h.textContent?.trim() || matched;
    }
  }
  return matched;
}

/**
 * Extract clean deduplicated quote + surrounding context + viewport rect from current browser Selection
 * inside `root` (automatically avoiding duplicate `.katex-mathml` text!).
 */
export function extractSelectionAnchorFromRoot(
  root: HTMLElement,
  selection: Selection | null
): SelectionAnchorPayload | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (
    !root.contains(range.commonAncestorContainer) &&
    range.commonAncestorContainer !== root
  ) {
    return null;
  }

  const { fullText, segments, formulas } = buildVirtualStream(root);
  let start = -1;
  let end = -1;
  for (const seg of segments) {
    if (!range.intersectsNode(seg.node)) {
      if (start >= 0) break;
      continue;
    }
    const left = seg.start + (seg.node === range.startContainer ? range.startOffset : 0);
    const right = seg.node === range.endContainer ? seg.start + range.endOffset : seg.end;
    if (right <= left) continue;
    if (start < 0) start = left;
    end = right;
  }
  if (start < 0) return null;

  const selected = fullText.slice(start, end);
  const cleanQuote = selected.trim();
  if (cleanQuote.length < 2 || cleanQuote.length > 1200) return null;
  start += selected.length - selected.trimStart().length;
  end = start + cleanQuote.length;
  const prefix = fullText.slice(Math.max(0, start - 28), start);
  const suffix = fullText.slice(end, end + 28);
  const formula = formulas.find((span) => span.start <= start && span.end >= end);
  const mathAnchor = formula && {
    key: formula.key,
    occurrence: formula.occurrence,
    offset: start - formula.start,
  };

  let rect: DOMRect =
    typeof range.getBoundingClientRect === 'function'
      ? range.getBoundingClientRect()
      : root.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0 && root.getBoundingClientRect) {
    rect = root.getBoundingClientRect();
  }

  const headingHint = findNearestHeadingAbove(root, range.startContainer);

  return {
    quote: cleanQuote,
    prefix,
    suffix,
    mathAnchor,
    headingHint,
    rect,
  };
}

/**
 * Scroll smoothly to a highlighted `<mark data-hl-id="...">` inside `root` and pulse it visually.
 */
export function scrollAndPulseHighlight(root: HTMLElement, highlightId: string): boolean {
  const target = root.querySelector<HTMLElement>(`mark[data-hl-id="${highlightId}"]`);
  if (!target) return false;
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  const allParts = root.querySelectorAll<HTMLElement>(`mark[data-hl-id="${highlightId}"]`);
  allParts.forEach((el) => {
    el.classList.remove('dmplan-hl-pulse');
    // Force reflow so repeated clicks re-trigger animation
    void el.offsetWidth;
    el.classList.add('dmplan-hl-pulse');
  });
  window.setTimeout(() => {
    allParts.forEach((el) => el.classList.remove('dmplan-hl-pulse'));
  }, 1400);
  return true;
}
