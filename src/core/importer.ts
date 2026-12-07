import {
  Deck,
  DMplanDatabase,
  HighlightColor,
  ReadingDocument,
  ReadingSection,
  StudyCard,
} from '../types/models';
import { createInitialFSRSState, toLocalDateKey } from './fsrs';
import { inferBookFormat, normalizeMdxToMarkdown } from './bookParsers';
import { migrateDatabaseIfNeeded } from './storage';

const IMPORT_DECK_COLORS = ['#14B886', '#3B82F6', '#8B5CF6', '#F59E0B', '#F43F5E'];

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeDeckKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function stripFileExt(fileName?: string): string {
  return (fileName || '').replace(/\.(md|mdx|markdown|pdf|epub|txt|tsv|csv)$/i, '').trim();
}

/**
 * Split a hierarchical deck path like `"操作系统 / 第1章 操作系统概述"` or `"操作系统/第1章/1.1"`
 * into clean deck names while preserving technical slash tokens such as `I/O`, `TCP/IP`, `P/V`, `B/S`, `C/S`.
 */
export function splitDeckPath(rawPath: string): string[] {
  const trimmed = rawPath.trim().replace(/^["'「『]+|["'」』]+$/g, '').trim();
  if (!trimmed) return [];

  if (/\s+\/\s+|::|\s*>\s*/.test(trimmed)) {
    return trimmed
      .split(/\s+\/\s+|::|\s*>\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  if (!trimmed.includes('/')) {
    return [trimmed];
  }

  const SLASH_PLACEHOLDER = '\u0000';
  const protectedText = trimmed.replace(
    /\b(?:I\/O|P\/V|TCP\/IP|UDP\/IP|HTTP\/[\d.]+|OS\/2|CI\/CD|B\/S|C\/S|R\/W|A\/D|D\/A)\b/gi,
    (m) => m.replace(/\//g, SLASH_PLACEHOLDER)
  );

  return protectedText
    .split('/')
    .map((s) => s.replaceAll(SLASH_PLACEHOLDER, '/').trim())
    .filter(Boolean);
}

/**
 * Extract optional `deck:` path declaration from YAML frontmatter (`---\ndeck: ...\n---`),
 * leading HTML comment (`<!-- deck: ... -->`), or `#deck: ...` directive, returning the cleaned body.
 */
export function extractMarkdownDeckMeta(rawMarkdown: string): {
  deckPath: string | null;
  body: string;
} {
  let text = rawMarkdown.replace(/\r\n/g, '\n').trim();
  let deckPath: string | null = null;

  const yamlMatch = text.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (yamlMatch) {
    const yamlBody = yamlMatch[1];
    const deckLine = yamlBody.match(
      /^[ \t]*(?:deck|deck_path|deckPath|牌组|目录)[ \t]*[:：][ \t]*(.+)$/im
    );
    if (deckLine) {
      deckPath = deckLine[1].trim().replace(/^["']+|["']+$/g, '').trim() || null;
    }
    text = text.slice(yamlMatch[0].length).trim();
  }

  // Also support single-line comment or `#deck:` directive before the first heading
  const htmlDirective = text.match(
    /^<!--\s*(?:deck|deck_path|牌组|目录)\s*[:：]\s*(.+?)\s*-->\s*(?:\n|$)/i
  );
  if (htmlDirective) {
    if (!deckPath) {
      deckPath = htmlDirective[1].trim() || null;
    }
    text = text.slice(htmlDirective[0].length).trim();
  }

  const hashDirective = text.match(
    /^#(?:deck|deck_path|牌组|目录)\s*[:：]\s*(.+?)\s*(?:\n|$)/i
  );
  if (hashDirective) {
    if (!deckPath) {
      deckPath = hashDirective[1].trim() || null;
    }
    text = text.slice(hashDirective[0].length).trim();
  }

  return { deckPath, body: text };
}

function findFirstH1OutsideCodeFence(markdown: string): string | null {
  const lines = markdown.split('\n');
  let inFence = false;
  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^#\s+(.+)$/);
    if (m) return m[1].trim();
  }
  return null;
}

export interface MarkdownImportResult {
  document: ReadingDocument;
  generatedCards: StudyCard[];
  declaredDeckPath?: string | null;
}

/**
 * Split a long-form Markdown / README document into structured incremental reading sections
 * AND automatically extract high-value study cards (Passage cards, Cloze cards, Definition Q&A cards).
 */
export function parseMarkdownToStudyPack(params: {
  markdown: string;
  fileName?: string;
  deckId: string;
  generatePassageCards?: boolean;
  generateConceptCards?: boolean;
  allowExplicitClozeCards?: boolean;
  resolveSectionDeckId?: (
    section: ReadingSection,
    index: number,
    allSections: ReadingSection[],
    meta: { hasH2: boolean; enclosingH2Heading: string | null }
  ) => string;
  now?: Date;
}): MarkdownImportResult {
  const {
    markdown,
    fileName,
    deckId,
    generatePassageCards = true,
    generateConceptCards = true,
    allowExplicitClozeCards = true,
    resolveSectionDeckId,
    now = new Date(),
  } = params;

  const mdxNormalized = normalizeMdxToMarkdown(markdown, fileName || 'document.md');
  const { deckPath: declaredDeckPath, body: normalized } = extractMarkdownDeckMeta(
    mdxNormalized.markdown
  );
  const nowIso = now.toISOString();

  // Extract document title from first H1 (outside code fences), frontmatter title, or filename
  const h1Title = findFirstH1OutsideCodeFence(normalized);
  const docTitle =
    h1Title || mdxNormalized.title || stripFileExt(fileName) || '未命名精读笔记';

  // Split into sections at #, ## or ### headings (ignoring `#` comments inside fenced code blocks)
  const lines = normalized.split('\n');
  const sections: ReadingSection[] = [];
  const sectionEnclosingH2: Array<string | null> = [];
  let sawAnyH2 = false;
  let activeH2Heading: string | null = null;
  let currentHeading = docTitle;
  let currentLevel = 1;
  let buffer: string[] = [];
  let inCodeFence = false;

  const flushSection = () => {
    const body = buffer.join('\n').trim();
    if (!body) return;
    // Skip if body is solely the H1 title line with nothing else
    if (sections.length === 0 && /^#\s+[^\n]+$/.test(body)) {
      return;
    }
    sections.push({
      id: uid('sec'),
      heading: currentHeading,
      level: currentLevel,
      content: body,
      completed: false,
      highlights: [],
    });
    sectionEnclosingH2.push(
      currentLevel === 2
        ? currentHeading
        : currentLevel === 3
        ? activeH2Heading
        : null
    );
  };

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      inCodeFence = !inCodeFence;
      buffer.push(line);
      continue;
    }
    const hMatch = !inCodeFence ? line.match(/^(#{1,3})\s+(.+)$/) : null;
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2].trim();
      if (level === 1 && sections.length === 0 && buffer.join('\n').trim() === '') {
        currentHeading = text;
        currentLevel = 1;
        activeH2Heading = null;
        buffer = [];
        continue;
      }
      flushSection();
      if (level === 1) {
        activeH2Heading = null;
      } else if (level === 2) {
        sawAnyH2 = true;
        activeH2Heading = text;
      }
      currentHeading = text;
      currentLevel = level;
      buffer = [];
    } else {
      buffer.push(line);
    }
  }
  flushSection();

  if (sections.length === 0 && normalized) {
    sections.push({
      id: uid('sec'),
      heading: docTitle,
      level: 1,
      content: normalized,
      completed: false,
      highlights: [],
    });
    sectionEnclosingH2.push(null);
  }

  const docId = uid('doc');
  const inferredFmt = inferBookFormat(fileName);
  const document: ReadingDocument = {
    id: docId,
    title: docTitle,
    deckId,
    sourceFileName: fileName,
    format: inferredFmt,
    author: mdxNormalized.author,
    coverImageUri: mdxNormalized.coverImageUri,
    markdown: normalized,
    sections,
    lastSectionId: sections[0]?.id ?? null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const generatedCards: StudyCard[] = [];

  sections.forEach((sec, secIdx) => {
    const targetSecDeckId = resolveSectionDeckId
      ? resolveSectionDeckId(sec, secIdx, sections, {
          hasH2: sawAnyH2,
          enclosingH2Heading: sectionEnclosingH2[secIdx] ?? null,
        })
      : deckId;

    // 1. If section already contains explicit {{...}} cloze syntax (and review cards are enabled), create a Cloze card
    if (allowExplicitClozeCards && /\{\{.+?\}\}/.test(sec.content)) {
      generatedCards.push({
        id: uid('card'),
        deckId: targetSecDeckId,
        cardType: 'cloze',
        title: sec.heading,
        front: `### ${sec.heading}\n\n${sec.content}`,
        back: `源自精读文档《${docTitle}》章节「${sec.heading}」`,
        tags: ['Markdown导入', '挖空'],
        sourceDocId: docId,
        sourceSectionId: sec.id,
        createdAt: nowIso,
        updatedAt: nowIso,
        fsrs: createInitialFSRSState(now),
      });
      return;
    }

    // 2. Generate a Long-form Passage Study Card ('passage') for substantial sections (>= 45 chars)
    if (generatePassageCards && sec.content.length >= 45) {
      const checkpoints: string[] = [];
      const bulletTermRegex = /^[-*]\s+\*\*([^*]+)\*\*(?:[（(][^）)\n]+[）)])?[：:]\s*(.+)$/gm;
      let bm: RegExpExecArray | null;
      while ((bm = bulletTermRegex.exec(sec.content)) !== null && checkpoints.length < 4) {
        checkpoints.push(`掌握「${bm[1].trim()}」的定义与边界条件`);
      }
      if (checkpoints.length === 0) {
        checkpoints.push(`能够复述「${sec.heading}」的核心结论与推导逻辑`);
      }

      const boldTerms = Array.from(sec.content.matchAll(/\*\*([^*]{2,28})\*\*/g)).map((m) => m[1]);
      const uniqueTerms = Array.from(new Set(boldTerms)).slice(0, 6);
      const summaryLines =
        uniqueTerms.length > 0
          ? `**本节核心概念检视**：${uniqueTerms.map((t) => `\`${t}\``).join(' · ')}\n\n请对照上方正文或公式，确认你已能脱稿阐释上述关键概念与推导脉络。`
          : `请确认你已理解「${sec.heading}」的核心论点、公式含义及适用前提。`;

      generatedCards.push({
        id: uid('card'),
        deckId: targetSecDeckId,
        cardType: 'passage',
        title: `${docTitle} · ${sec.heading}`,
        front: `## ${sec.heading}\n\n${sec.content}`,
        back: summaryLines,
        checkpoints,
        tags: ['长文精读', docTitle.slice(0, 14)],
        sourceDocId: docId,
        sourceSectionId: sec.id,
        createdAt: nowIso,
        updatedAt: nowIso,
        fsrs: createInitialFSRSState(now),
      });
    }

    // 3. Extract structured definition bullet points (- **Term**：Definition) as crisp Cloze cards!
    if (generateConceptCards) {
      const defRegex =
        /^[-*]\s+\*\*([^*]{2,40})\*\*(?:[（(]([^）)\n]{1,36})[）)])?[：:]\s*(.{4,400})$/gm;
      let dm: RegExpExecArray | null;
      while ((dm = defRegex.exec(sec.content)) !== null) {
        const term = dm[1].trim();
        const extra = dm[2]?.trim();
        const definition = dm[3].trim();
        generatedCards.push({
          id: uid('card'),
          deckId: targetSecDeckId,
          cardType: 'cloze',
          title: `${sec.heading} · ${term}`,
          front: `在「${sec.heading}」中：\n\n{{c1::${term}${extra ? ` (${extra})` : ''}::核心术语}}：${definition}`,
          back: `所属章节：**${docTitle} → ${sec.heading}**`,
          tags: ['概念提取', docTitle.slice(0, 14)],
          sourceDocId: docId,
          sourceSectionId: sec.id,
          createdAt: nowIso,
          updatedAt: nowIso,
          fsrs: createInitialFSRSState(now),
        });
      }
    }
  });

  return { document, generatedCards, declaredDeckPath };
}

/**
 * Extract optional `#deck: 操作系统 / 第1章` directive from top of TSV/CSV content.
 */
export function extractDelimitedDeckMeta(rawContent: string): {
  deckPath: string | null;
} {
  const lines = rawContent.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(/^#(?:deck|deck_path|牌组|目录)\s*[:：]\s*(.+)$/i);
    if (m) {
      return { deckPath: m[1].trim() || null };
    }
    if (!line.startsWith('#')) break;
  }
  return { deckPath: null };
}

/**
 * Parse TSV or CSV flashcard text (tabular import: Front, Back, Tags, Mnemonic, optional 5th DeckPath).
 */
export function parseDelimitedCards(params: {
  content: string;
  deckId: string;
  delimiter?: '\t' | ',';
  resolveRowDeckId?: (rowDeckPath: string | undefined, rowIndex: number) => string;
  now?: Date;
}): StudyCard[] {
  const { content, deckId, resolveRowDeckId, now = new Date() } = params;
  const lines = content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^#(front|separator|html|columns|deck|deck_path|牌组|目录|notetype)\b/i.test(l));

  if (lines.length === 0) return [];
  const autoDelim =
    params.delimiter ?? (lines[0].includes('\t') ? '\t' : ',');

  const nowIso = now.toISOString();
  const cards: StudyCard[] = [];
  const unescapeBr = (s: string) => s.replace(/<br\s*\/?>/gi, '\n');

  for (let i = 0; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], autoDelim);
    if (cols.length < 2) continue;
    // Skip header row if detected
    if (
      i === 0 &&
      /^#?(front|question|正面|问题)$/i.test(cols[0].trim()) &&
      /^(back|answer|背面|答案)$/i.test(cols[1].trim())
    ) {
      continue;
    }
    const front = unescapeBr(cols[0].trim());
    const back = unescapeBr(cols[1].trim());
    const tags = cols[2]
      ? cols[2]
          .split(/[;,，\s]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const mnemonic = cols[3]?.trim() || undefined;
    const rowDeckRaw = cols[4]?.trim() || undefined;
    if (!front) continue;

    const targetRowDeckId = resolveRowDeckId
      ? resolveRowDeckId(rowDeckRaw, i)
      : deckId;

    const isCloze = /\{\{.+?\}\}/.test(front);
    cards.push({
      id: uid('card'),
      deckId: targetRowDeckId,
      cardType: isCloze ? 'cloze' : 'basic',
      front,
      back,
      mnemonic,
      tags,
      createdAt: nowIso,
      updatedAt: nowIso,
      fsrs: createInitialFSRSState(now),
    });
  }

  return cards;
}

export interface ImportSourceItem {
  fileName: string;
  content: string;
  mode?: 'markdown' | 'tsv';
  bookMeta?: Partial<
    Pick<
      ReadingDocument,
      | 'format'
      | 'author'
      | 'coverImageUri'
      | 'spineColor'
      | 'sourceMediaUri'
      | 'pageCount'
      | 'preferredPdfMode'
      | 'pdfOutlineVersion'
      | 'folderId'
      | 'categoryId'
    >
  >;
}

export interface PlannedDeckSummary {
  id: string;
  name: string;
  parentId: string | null;
  pathLabel: string;
  depth: number;
  isNew: boolean;
  directNewCards: number;
  totalNewCards: number;
}

export interface PlannedBatchImportResult {
  createdDecks: Deck[];
  allResultDecks: Deck[];
  documents: ReadingDocument[];
  cards: StudyCard[];
  deckSummaries: PlannedDeckSummary[];
  reusedDeckCount: number;
  createdDeckCount: number;
  leafDeckIdsToOverwrite: string[];
  focusDeckId: string | null;
}

/**
 * Plan a hierarchical (or flat) single/multi-file import across Markdown and TSV inputs:
 * - Reuses existing same-level same-name decks so multi-chapter imports merge under one course root.
 * - Creates child sub-chapter decks for `##` headings while attaching `###` explicit cloze subsections
 *   to their enclosing `##` sub-chapter.
 * - Supports TSV `#deck:` header directives and optional 5th `deck` path column.
 */
export function planHierarchicalImport(params: {
  items: ImportSourceItem[];
  existingDecks: Deck[];
  mountParentId: string | null;
  hierarchical?: boolean;
  generatePassageCards?: boolean;
  generateConceptCards?: boolean;
  createReviewDecks?: boolean;
  now?: Date;
}): PlannedBatchImportResult {
  const {
    items,
    existingDecks,
    mountParentId,
    hierarchical = true,
    generatePassageCards = true,
    generateConceptCards = true,
    createReviewDecks = true,
    now = new Date(),
  } = params;

  const nowIso = now.toISOString();
  const workingDecks: Deck[] = [...existingDecks];
  const createdDecks: Deck[] = [];
  const existingIdSet = new Set(existingDecks.map((d) => d.id));
  const touchedIds = new Set<string>();
  let colorCursor = existingDecks.length;

  const getDeck = (id: string | null): Deck | undefined =>
    id ? workingDecks.find((d) => d.id === id) : undefined;

  const markAncestorsTouched = (leafId: string) => {
    const seen = new Set<string>();
    let cur: Deck | undefined = getDeck(leafId);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      touchedIds.add(cur.id);
      cur = cur.parentId ? getDeck(cur.parentId) : undefined;
    }
  };

  const ensureDeckChild = (
    rawName: string,
    parentId: string | null,
    descriptionHint?: string
  ): string => {
    const cleanName = rawName.trim().slice(0, 64) || '未命名章节';
    const norm = normalizeDeckKey(cleanName);
    const existing = workingDecks.find(
      (d) => (d.parentId ?? null) === (parentId ?? null) && normalizeDeckKey(d.name) === norm
    );
    if (existing) {
      touchedIds.add(existing.id);
      return existing.id;
    }
    const parentDeck = getDeck(parentId);
    const accentColor = parentDeck
      ? parentDeck.accentColor
      : IMPORT_DECK_COLORS[colorCursor++ % IMPORT_DECK_COLORS.length];
    const created: Deck = {
      id: uid('deck'),
      name: cleanName,
      parentId: parentId ?? null,
      description: descriptionHint || (parentDeck ? `${parentDeck.name} · 子章节` : '结构化导入知识牌组'),
      icon: 'Layers',
      accentColor,
      dailyNewLimit: 20,
      dailyReviewLimit: 120,
      desiredRetention: 0.9,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    workingDecks.push(created);
    createdDecks.push(created);
    touchedIds.add(created.id);
    return created.id;
  };

  const ensurePath = (
    segments: string[],
    baseParentId: string | null,
    leafDesc?: string
  ): string => {
    const cleaned = segments.map((s) => s.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      if (baseParentId && getDeck(baseParentId)) {
        markAncestorsTouched(baseParentId);
        return baseParentId;
      }
      return ensureDeckChild('导入知识牌组', null, leafDesc);
    }

    let cursorParent = baseParentId && getDeck(baseParentId) ? baseParentId : null;
    let startIdx = 0;

    // Smart deduplication: if mounting under "操作系统" and path starts with "操作系统 / 第1章",
    // avoid creating duplicate nested "操作系统 -> 操作系统 -> 第1章".
    if (cursorParent) {
      const mountDeck = getDeck(cursorParent);
      if (
        mountDeck &&
        normalizeDeckKey(mountDeck.name) === normalizeDeckKey(cleaned[0])
      ) {
        touchedIds.add(mountDeck.id);
        startIdx = 1;
      }
    }

    if (startIdx >= cleaned.length && cursorParent) {
      markAncestorsTouched(cursorParent);
      return cursorParent;
    }

    for (let i = startIdx; i < cleaned.length; i++) {
      const isLast = i === cleaned.length - 1;
      cursorParent = ensureDeckChild(
        cleaned[i],
        cursorParent,
        isLast ? leafDesc : undefined
      );
    }
    markAncestorsTouched(cursorParent!);
    return cursorParent!;
  };

  const documents: ReadingDocument[] = [];
  const allCards: StudyCard[] = [];
  let firstDocFocusDeckId: string | null = null;

  for (const item of items) {
    if (!item.content.trim()) continue;
    const effectiveMode: 'markdown' | 'tsv' =
      item.mode ?? (/\.(tsv|csv)$/i.test(item.fileName) ? 'tsv' : 'markdown');

    if (effectiveMode === 'markdown') {
      const preNormalized = normalizeMdxToMarkdown(item.content, item.fileName);
      const { deckPath: declaredDeckPath, body } = extractMarkdownDeckMeta(
        preNormalized.markdown
      );
      if (!body) continue;
      const h1Title = findFirstH1OutsideCodeFence(body);
      const docTitle =
        h1Title || preNormalized.title || stripFileExt(item.fileName) || '导入知识牌组';

      let docBaseDeckId = '';
      if (createReviewDecks) {
        if (!hierarchical) {
          if (mountParentId && getDeck(mountParentId)) {
            docBaseDeckId = mountParentId;
            markAncestorsTouched(docBaseDeckId);
          } else {
            docBaseDeckId = ensureDeckChild(
              docTitle.slice(0, 40),
              null,
              `由文档《${docTitle}》自动创建的知识牌组`
            );
          }
        } else {
          const baseSegments = declaredDeckPath
            ? splitDeckPath(declaredDeckPath)
            : splitDeckPath(docTitle);
          docBaseDeckId = ensurePath(
            baseSegments,
            mountParentId,
            `由文档《${docTitle}》自动创建的章节目录`
          );
        }

        if (!firstDocFocusDeckId) {
          firstDocFocusDeckId = docBaseDeckId;
        }
      }

      const parsed = parseMarkdownToStudyPack({
        markdown: item.content,
        fileName: item.fileName,
        deckId: docBaseDeckId,
        generatePassageCards: createReviewDecks && generatePassageCards,
        generateConceptCards: createReviewDecks && generateConceptCards,
        allowExplicitClozeCards: createReviewDecks,
        now,
        resolveSectionDeckId: (_sec, _idx, _allSections, meta) => {
          if (
            !createReviewDecks ||
            !hierarchical ||
            !meta.hasH2 ||
            (!generatePassageCards && !generateConceptCards)
          ) {
            return docBaseDeckId;
          }
          if (meta.enclosingH2Heading) {
            const subDeckId = ensureDeckChild(
              meta.enclosingH2Heading,
              docBaseDeckId,
              `源自《${docTitle}》小节「${meta.enclosingH2Heading}」`
            );
            markAncestorsTouched(subDeckId);
            return subDeckId;
          }
          return docBaseDeckId;
        },
      });

      const mergedFormat = item.bookMeta?.format ?? parsed.document.format;
      documents.push({
        ...parsed.document,
        deckId: docBaseDeckId,
        ...(item.bookMeta || {}),
        format: mergedFormat,
        preferredPdfMode:
          item.bookMeta?.preferredPdfMode ??
          (mergedFormat === 'pdf' ? 'canvas' : undefined),
        pdfOutlineVersion:
          item.bookMeta?.pdfOutlineVersion ??
          (mergedFormat === 'pdf' ? 2 : undefined),
      });
      allCards.push(...parsed.generatedCards);
    } else {
      const { deckPath: headerDeckPath } = extractDelimitedDeckMeta(item.content);
      const fallbackName = stripFileExt(item.fileName) || '导入闪卡牌组';

      let baseTsvDeckId: string;
      const headerSegments = headerDeckPath ? splitDeckPath(headerDeckPath) : [];
      if (!hierarchical) {
        if (mountParentId && getDeck(mountParentId)) {
          baseTsvDeckId = mountParentId;
          markAncestorsTouched(baseTsvDeckId);
        } else {
          baseTsvDeckId = ensureDeckChild(fallbackName, null, '批量导入的知识卡片组');
        }
      } else if (headerSegments.length > 0) {
        baseTsvDeckId = ensurePath(headerSegments, mountParentId, 'TSV 分层导入章节');
      } else if (mountParentId && getDeck(mountParentId)) {
        baseTsvDeckId = mountParentId;
        markAncestorsTouched(baseTsvDeckId);
      } else {
        baseTsvDeckId = ensureDeckChild(fallbackName, null, '批量导入的知识卡片组');
      }

      if (!firstDocFocusDeckId) {
        firstDocFocusDeckId = baseTsvDeckId;
      }

      const tsvCards = parseDelimitedCards({
        content: item.content,
        deckId: baseTsvDeckId,
        now,
        resolveRowDeckId: (rowDeckRaw) => {
          if (!hierarchical || !rowDeckRaw) return baseTsvDeckId;
          const rowSegments = splitDeckPath(rowDeckRaw);
          if (rowSegments.length === 0) return baseTsvDeckId;
          if (
            headerSegments.length > 0 &&
            normalizeDeckKey(rowSegments[0]) !== normalizeDeckKey(headerSegments[0])
          ) {
            return ensurePath(rowSegments, baseTsvDeckId);
          }
          return ensurePath(rowSegments, mountParentId);
        },
      });
      allCards.push(...tsvCards);
    }
  }

  // Count direct cards per deck in this import batch
  const directCardCounts = new Map<string, number>();
  for (const c of allCards) {
    directCardCounts.set(c.deckId, (directCardCounts.get(c.deckId) ?? 0) + 1);
    markAncestorsTouched(c.deckId);
  }

  // Existing decks that received direct cards (candidates when user opts into leaf overwrite)
  const leafDeckIdsToOverwrite = Array.from(directCardCounts.keys()).filter((id) =>
    existingIdSet.has(id)
  );

  // Build ordered tree summary of all touched decks
  const childrenMap = new Map<string | null, Deck[]>();
  for (const d of workingDecks) {
    if (!touchedIds.has(d.id)) continue;
    const p = d.parentId && touchedIds.has(d.parentId) ? d.parentId : null;
    const arr = childrenMap.get(p) ?? [];
    arr.push(d);
    childrenMap.set(p, arr);
  }

  const computeSubtreeTotal = (deckId: string): number => {
    let sum = directCardCounts.get(deckId) ?? 0;
    for (const ch of childrenMap.get(deckId) ?? []) {
      sum += computeSubtreeTotal(ch.id);
    }
    return sum;
  };

  const buildPathLabel = (deck: Deck): string => {
    const parts: string[] = [];
    const seen = new Set<string>();
    let cur: Deck | undefined = deck;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(cur.name);
      cur = cur.parentId ? getDeck(cur.parentId) : undefined;
    }
    return parts.join(' / ');
  };

  const deckSummaries: PlannedDeckSummary[] = [];
  const walkSummary = (parentKey: string | null, depth: number) => {
    for (const d of childrenMap.get(parentKey) ?? []) {
      deckSummaries.push({
        id: d.id,
        name: d.name,
        parentId: d.parentId,
        pathLabel: buildPathLabel(d),
        depth,
        isNew: !existingIdSet.has(d.id),
        directNewCards: directCardCounts.get(d.id) ?? 0,
        totalNewCards: computeSubtreeTotal(d.id),
      });
      walkSummary(d.id, depth + 1);
    }
  };
  walkSummary(null, 0);

  const reusedDeckCount = deckSummaries.filter((s) => !s.isNew).length;
  const createdDeckCount = createdDecks.length;

  return {
    createdDecks,
    allResultDecks: workingDecks,
    documents,
    cards: allCards,
    deckSummaries,
    reusedDeckCount,
    createdDeckCount,
    leafDeckIdsToOverwrite,
    focusDeckId: firstDocFocusDeckId ?? deckSummaries[0]?.id ?? null,
  };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result;
}

export function exportDeckToTSV(cards: StudyCard[]): string {
  const header = '#front\tback\ttags\tmnemonic';
  const rows = cards.map((c) => {
    const clean = (s: string) => s.replace(/\t/g, '  ').replace(/\r?\n/g, '<br/>');
    return [
      clean(c.front),
      clean(c.back),
      c.tags.join(','),
      clean(c.mnemonic || ''),
    ].join('\t');
  });
  return [header, ...rows].join('\n');
}

export function exportDeckToMarkdown(deck: Deck, cards: StudyCard[]): string {
  const out: string[] = [
    `# ${deck.name}`,
    '',
    `> ${deck.description || '由 DMplan 导出的结构化知识牌组'}`,
    '',
  ];
  cards.forEach((c, idx) => {
    out.push(`## ${idx + 1}. ${c.title || c.front.split('\n')[0].slice(0, 48)}`);
    out.push('');
    out.push(c.front);
    out.push('');
    if (c.back) {
      out.push('---');
      out.push('');
      out.push(`**解析 / 要点**：\n\n${c.back}`);
      out.push('');
    }
    if (c.mnemonic) {
      out.push(`> [!TIP]\n> **助记**：${c.mnemonic}`);
      out.push('');
    }
  });
  return out.join('\n');
}

const HIGHLIGHT_EXPORT_LABELS: Record<HighlightColor, string> = {
  emerald: '🟢 重点',
  amber: '🟡 思考',
  sky: '🔵 概念',
  rose: '🔴 易错',
};

/**
 * Resolve the linked ReadingDocument + ReadingSection for a `passage` (or imported) StudyCard,
 * seamlessly supporting both explicit `sourceSectionId` and legacy pre-v1.0.8 imported cards.
 */
export function resolveLinkedSectionForCard(
  db: Pick<DMplanDatabase, 'documents'>,
  card: StudyCard | null | undefined
): { doc: ReadingDocument; section: ReadingSection } | null {
  if (!card?.sourceDocId) return null;
  const doc = db.documents.find((d) => d.id === card.sourceDocId);
  if (!doc || doc.sections.length === 0) return null;

  if (card.sourceSectionId) {
    const exact = doc.sections.find((s) => s.id === card.sourceSectionId);
    if (exact) return { doc, section: exact };
  }

  const cardTitle = (card.title || '').trim();
  const byTitle = doc.sections.find(
    (s) =>
      cardTitle === `${doc.title} · ${s.heading}` ||
      cardTitle === s.heading ||
      cardTitle.endsWith(`· ${s.heading}`)
  );
  if (byTitle) return { doc, section: byTitle };

  const trimmedFront = card.front.trim();
  const byFrontHeading = doc.sections.find(
    (s) =>
      trimmedFront.startsWith(`## ${s.heading}\n`) ||
      trimmedFront.startsWith(`### ${s.heading}\n`) ||
      trimmedFront.startsWith(`# ${s.heading}\n`)
  );
  if (byFrontHeading) return { doc, section: byFrontHeading };

  if (doc.sections.length === 1) {
    return { doc, section: doc.sections[0] };
  }
  return null;
}

/**
 * Export a single ReadingDocument's whole-book summary note, per-section Markdown notes,
 * and multi-color passage highlights/annotations into a clean standalone `.md` file.
 */
export function exportDocumentNotesToMarkdown(
  doc: ReadingDocument,
  now: Date = new Date()
): string {
  const dateStr = toLocalDateKey(now);
  const sectionNoteCount = doc.sections.filter((s) => Boolean(s.note?.trim())).length;
  const totalHighlights = doc.sections.reduce(
    (sum, s) => sum + (s.highlights?.length || 0),
    0
  );
  const hasDocNote = Boolean(doc.docNote?.trim());

  const out: string[] = [
    `# 《${doc.title}》精读笔记`,
    '',
    `> 导出日期：${dateStr} · 全书总结：${hasDocNote ? '已记录' : '无'} · 章节笔记：${sectionNoteCount} 篇 · 划线批注：${totalHighlights} 条`,
    '',
  ];

  if (hasDocNote) {
    out.push('## 全书总结与核心脉络');
    out.push('');
    out.push(doc.docNote!.trim());
    out.push('');
    out.push('---');
    out.push('');
  }

  let wroteAnySection = false;
  for (const sec of doc.sections) {
    const secNote = sec.note?.trim() || '';
    const highlights = sec.highlights || [];
    if (!secNote && highlights.length === 0) continue;

    wroteAnySection = true;
    out.push(`## ${sec.heading}`);
    out.push('');

    if (secNote) {
      out.push('### 随章推导笔记');
      out.push('');
      out.push(secNote);
      out.push('');
    }

    if (highlights.length > 0) {
      out.push('### 重点划线与批注');
      out.push('');
      for (const hl of highlights) {
        const badge = HIGHLIGHT_EXPORT_LABELS[hl.color] || '🟢 摘录';
        const quotedLines = hl.quote
          .trim()
          .split(/\r?\n/)
          .map((line) => `> ${line}`)
          .join('\n');
        out.push(`- **${badge}**`);
        out.push(
          quotedLines
            .split('\n')
            .map((l) => `  ${l}`)
            .join('\n')
        );
        if (hl.note?.trim()) {
          const noteIndented = hl.note
            .trim()
            .split(/\r?\n/)
            .map((line, i) => (i === 0 ? `  - **想法**：${line}` : `    ${line}`))
            .join('\n');
          out.push(noteIndented);
        }
        out.push('');
      }
    }
  }

  if (!hasDocNote && !wroteAnySection) {
    out.push('> 当前文档暂未记录随章笔记或划线批注。');
    out.push('');
  }

  return out.join('\n').trimEnd() + '\n';
}

export function validateImportedDatabase(raw: unknown): DMplanDatabase | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Partial<DMplanDatabase>;
  if (!Array.isArray(obj.decks) || !Array.isArray(obj.cards)) {
    return null;
  }
  return migrateDatabaseIfNeeded(obj);
}
