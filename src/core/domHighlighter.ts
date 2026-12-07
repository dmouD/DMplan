import { HighlightColor, PassageHighlight } from '../types/models';

export interface SelectionAnchorPayload {
  quote: string;
  prefix: string;
  suffix: string;
  headingHint: string | null;
  rect: DOMRect;
}

interface VirtualSegment {
  kind: 'text' | 'katex';
  node: Text | HTMLElement;
  start: number;
  end: number;
  text: string;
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

/**
 * Collect visible text nodes and atomic `.katex` inline math spans in document order,
 * avoiding `.katex-mathml` duplicate screen-reader text and keeping KaTeX glyph internals intact.
 */
function buildVirtualStream(root: HTMLElement): {
  segments: VirtualSegment[];
  fullText: string;
} {
  const segments: VirtualSegment[] = [];
  let cursor = 0;

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const textNode = node as Text;
      const val = textNode.nodeValue || '';
      if (!val) return;
      const parentEl = textNode.parentElement;
      if (parentEl?.closest(SKIPPED_ANCESTOR_SELECTOR)) return;
      segments.push({
        kind: 'text',
        node: textNode,
        start: cursor,
        end: cursor + val.length,
        text: val,
      });
      cursor += val.length;
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;

    if (el.matches(SKIPPED_ANCESTOR_SELECTOR)) {
      return;
    }

    // Treat inline `.katex` formula as an atomic highlightable unit (using its clean annotation/visible text)
    if (el.classList.contains('katex') && !el.closest('.katex-display')) {
      const mathmlAnnotation = el.querySelector('annotation')?.textContent?.trim();
      const htmlText = el.querySelector('.katex-html')?.textContent || '';
      const repr = htmlText || mathmlAnnotation || '';
      if (repr) {
        segments.push({
          kind: 'katex',
          node: el,
          start: cursor,
          end: cursor + repr.length,
          text: repr,
        });
        cursor += repr.length;
      }
      return;
    }

    // Skip display-block math formulas to preserve block layout
    if (el.classList.contains('katex-display')) {
      return;
    }

    let child = el.firstChild;
    while (child) {
      const next = child.nextSibling;
      walk(child);
      child = next;
    }
  };

  walk(root);
  return {
    segments,
    fullText: segments.map((s) => s.text).join(''),
  };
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

function locateHighlightSpan(
  fullText: string,
  hl: PassageHighlight
): { start: number; end: number } | null {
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
  if (candidates.length === 1 || (!hl.prefix && !hl.suffix)) {
    return candidates[0];
  }

  let best = candidates[0];
  let bestScore = -1;
  for (const cand of candidates) {
    let score = 0;
    if (hl.prefix) {
      const actualPrefix = fullText.slice(Math.max(0, cand.start - 32), cand.start);
      score += scoreContextSimilarity(actualPrefix, hl.prefix, true);
    }
    if (hl.suffix) {
      const actualSuffix = fullText.slice(cand.end, Math.min(fullText.length, cand.end + 32));
      score += scoreContextSimilarity(actualSuffix, hl.suffix, false);
    }
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

function createMarkElement(id: string, color: HighlightColor, hasNote: boolean): HTMLElement {
  const mark = document.createElement('mark');
  mark.setAttribute('data-hl-id', id);
  mark.setAttribute('data-hl-color', color);
  mark.className = `dmplan-hl dmplan-hl-${color}${hasNote ? ' has-note' : ''}`;
  return mark;
}

/**
 * Non-invasively apply persistent multi-color `<mark>` highlights onto a rendered `.dmplan-prose` element.
 */
export function applyPassageHighlights(
  root: HTMLElement,
  highlights: PassageHighlight[],
  hideHighlights = false
): void {
  unwrapExistingHighlights(root);
  if (hideHighlights || !highlights || highlights.length === 0) return;

  for (const hl of highlights) {
    if (!hl.quote || !hl.quote.trim()) continue;
    const { segments, fullText } = buildVirtualStream(root);
    if (!fullText) break;

    const span = locateHighlightSpan(fullText, hl);
    if (!span) continue;

    const color: HighlightColor = hl.color || 'emerald';
    const hasNote = Boolean(hl.note?.trim());
    let lastCreatedMark: HTMLElement | null = null;

    // Iterate backwards through overlapping segments so splitting Text nodes never shifts earlier offsets
    const overlapping = segments.filter(
      (seg) => seg.end > span.start && seg.start < span.end
    );
    for (let i = overlapping.length - 1; i >= 0; i--) {
      const seg = overlapping[i];
      if (seg.kind === 'katex') {
        const katexEl = seg.node as HTMLElement;
        const parent = katexEl.parentNode;
        if (!parent) continue;
        const mark = createMarkElement(hl.id, color, hasNote);
        parent.insertBefore(mark, katexEl);
        mark.appendChild(katexEl);
        if (!lastCreatedMark) lastCreatedMark = mark;
        continue;
      }

      const textNode = seg.node as Text;
      const parent = textNode.parentNode;
      if (!parent || !textNode.nodeValue) continue;

      const localStart = Math.max(0, span.start - seg.start);
      const localEnd = Math.min(textNode.nodeValue.length, span.end - seg.start);
      if (localEnd <= localStart) continue;

      let targetNode = textNode;
      if (localEnd < targetNode.nodeValue!.length) {
        targetNode.splitText(localEnd);
      }
      if (localStart > 0) {
        targetNode = targetNode.splitText(localStart);
      }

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

  // Clone range and strip hidden `.katex-mathml` / `.dmplan-hl-note-dot` so math formulas never duplicate
  const fragment = range.cloneContents();
  fragment
    .querySelectorAll('.katex-mathml, .dmplan-hl-note-dot, script, style')
    .forEach((n) => n.remove());
  const rawSelected = (fragment.textContent || selection.toString() || '').trim();
  const cleanQuote = rawSelected.replace(/[ \t]+\n/g, '\n').trim();
  if (cleanQuote.length < 2 || cleanQuote.length > 1200) {
    return null;
  }

  // Compute prefix/suffix context from virtual stream when possible
  let prefix = '';
  let suffix = '';
  try {
    const preRange = document.createRange();
    preRange.selectNodeContents(root);
    preRange.setEnd(range.startContainer, range.startOffset);
    const preFrag = preRange.cloneContents();
    preFrag
      .querySelectorAll('.katex-mathml, .dmplan-hl-note-dot, pre, svg, script, style')
      .forEach((n) => n.remove());
    const preText = preFrag.textContent || '';
    prefix = preText.slice(Math.max(0, preText.length - 28));

    const postRange = document.createRange();
    postRange.selectNodeContents(root);
    postRange.setStart(range.endContainer, range.endOffset);
    const postFrag = postRange.cloneContents();
    postFrag
      .querySelectorAll('.katex-mathml, .dmplan-hl-note-dot, pre, svg, script, style')
      .forEach((n) => n.remove());
    const postText = postFrag.textContent || '';
    suffix = postText.slice(0, 28);
  } catch {
    // Safe fallback if jsdom synthetic Range lacks partial clone support
  }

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
