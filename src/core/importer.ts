import {
  Deck,
  DMplanDatabase,
  HighlightColor,
  PassageHighlight,
  ReadingDocument,
  ReadingSection,
  StudyCard,
} from '../types/models';
import { createInitialFSRSState, toLocalDateKey } from './fsrs';
import { inferBookFormat, normalizeMdxToMarkdown } from './bookParsers';
import {
  protectMarkdownCode,
  readMarkdownLayout,
  splitMarkdownFrontmatter,
  trimMarkdownEdges,
  withMarkdownReferences,
} from './markdownImport';
import { extractClozeItems, maskMarkdownCode } from './markdownSyntax';
import { isPersistedDatabaseShape, migrateDatabaseIfNeeded } from './storage';

const IMPORT_DECK_COLORS = ['#14B886', '#3B82F6', '#8B5CF6', '#F59E0B', '#F43F5E'];

/** Deleting or replacing a card must release its source highlight, without erasing the reader's notes or history. */
export function removeCardsFromLibrary(
  db: DMplanDatabase,
  removedCardIds: ReadonlySet<string>
): DMplanDatabase {
  if (!removedCardIds.size) return db;
  const linked = (h: PassageHighlight) => !!h.createdCardId && removedCardIds.has(h.createdCardId);
  function releaseLinks<T extends { highlights?: PassageHighlight[] }>(item: T): T {
    if (!item.highlights?.some(linked)) return item;
    return {
      ...item,
      highlights: item.highlights.map((h) => linked(h) ? { ...h, createdCardId: undefined } : h),
    };
  }

  const snapshot = db.lastPostponeSnapshot;
  const entries = snapshot?.entries.filter((entry) => !removedCardIds.has(entry.cardId));
  return {
    ...db,
    cards: db.cards.filter((c) => !removedCardIds.has(c.id)).map(releaseLinks),
    documents: db.documents.map((doc) => {
      if (!doc.sections.some((section) => section.highlights?.some(linked))) return doc;
      return { ...doc, sections: doc.sections.map(releaseLinks) };
    }),
    lastPostponeSnapshot: snapshot && entries?.length ? { ...snapshot, entries } : undefined,
  };
}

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
  const { yaml, body } = splitMarkdownFrontmatter(rawMarkdown);
  let text = trimMarkdownEdges(body);
  let deckPath: string | null = null;

  if (yaml) {
    const deckLine = yaml.match(
      /^[ \t]*(?:deck|deck_path|deckPath|牌组|目录)[ \t]*[:：][ \t]*(.+)$/im
    );
    if (deckLine) {
      deckPath = deckLine[1].trim().replace(/^["']+|["']+$/g, '').trim() || null;
    }
  }

  // Also support single-line comment or `#deck:` directive before the first heading
  const htmlDirective = text.match(
    /^<!--[ \t]*(?:deck|deck_path|牌组|目录)[ \t]*[:：][ \t]*(.+?)[ \t]*-->[ \t]*(?:\n|$)/i
  );
  if (htmlDirective) {
    if (!deckPath) {
      deckPath = htmlDirective[1].trim() || null;
    }
    text = trimMarkdownEdges(text.slice(htmlDirective[0].length));
  }

  const hashDirective = text.match(
    /^#(?:deck|deck_path|牌组|目录)[ \t]*[:：][ \t]*(.+?)[ \t]*(?:\n|$)/i
  );
  if (hashDirective) {
    if (!deckPath) {
      deckPath = hashDirective[1].trim() || null;
    }
    text = trimMarkdownEdges(text.slice(hashDirective[0].length));
  }

  return { deckPath, body: text };
}

function prepareMarkdownImport(markdown: string, fileName?: string) {
  const metadata = normalizeMdxToMarkdown(markdown, fileName || 'document.md');
  const { deckPath, body } = extractMarkdownDeckMeta(metadata.markdown);
  const layout = readMarkdownLayout(body);
  const title = layout.firstH1 || metadata.title || stripFileExt(fileName) || '未命名精读笔记';
  return { metadata, deckPath, body, title, layout };
}

export interface MarkdownImportResult {
  document: ReadingDocument;
  generatedCards: StudyCard[];
  declaredDeckPath?: string | null;
}

interface MarkdownImportOptions {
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
}

/** Split a Markdown book into reading sections and optional review cards. */
export function parseMarkdownToStudyPack(params: MarkdownImportOptions): MarkdownImportResult {
  return createMarkdownStudyPack(params, prepareMarkdownImport(params.markdown, params.fileName));
}

function createMarkdownStudyPack(
  params: MarkdownImportOptions,
  prepared: ReturnType<typeof prepareMarkdownImport>
): MarkdownImportResult {
  const {
    fileName,
    deckId,
    generatePassageCards = true,
    generateConceptCards = true,
    allowExplicitClozeCards = true,
    resolveSectionDeckId,
    now = new Date(),
  } = params;

  const {
    metadata: mdxNormalized,
    deckPath: declaredDeckPath,
    body: normalized,
    title: docTitle,
    layout,
  } = prepared;
  const nowIso = now.toISOString();

  const sections: ReadingSection[] = layout.sections.map((part) => ({
    id: uid('sec'),
    heading: part.heading || docTitle,
    level: part.level,
    content: part.content,
    completed: false,
    highlights: [],
  }));

  if (sections.length === 0 && normalized) {
    sections.push({
      id: uid('sec'),
      heading: docTitle,
      level: 1,
      content: normalized,
      completed: false,
      highlights: [],
    });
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
          hasH2: layout.hasH2,
          enclosingH2Heading: layout.sections[secIdx]?.enclosingH2 ?? null,
        })
      : deckId;

    // Ignore examples and hidden comments when classifying/extracting cards.
    if (!allowExplicitClozeCards && !generatePassageCards && !generateConceptCards) return;
    let studyText = sec.content;
    if (studyText.includes('<!--')) {
      const code = protectMarkdownCode(studyText);
      studyText = code.restore(code.text.replace(/<!--[\s\S]*?(?:-->|$)/g, ''));
    }
    if (allowExplicitClozeCards && extractClozeItems(studyText).length > 0) {
      generatedCards.push({
        id: uid('card'),
        deckId: targetSecDeckId,
        cardType: 'cloze',
        title: sec.heading,
        front: withMarkdownReferences(`### ${sec.heading}\n\n${sec.content}`, layout.references),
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

    const prose = maskMarkdownCode(studyText);
    // 2. Generate a Long-form Passage Study Card ('passage') for substantial sections (>= 45 chars)
    if (generatePassageCards && studyText.length >= 45) {
      const checkpoints: string[] = [];
      const bulletTermRegex = /^[-*]\s+\*\*([^*]+)\*\*(?:[（(][^）)\n]+[）)])?[：:]\s*(.+)$/gm;
      let bm: RegExpExecArray | null;
      while ((bm = bulletTermRegex.exec(studyText)) !== null && checkpoints.length < 4) {
        if (prose[bm.index] === ' ') continue;
        checkpoints.push(`掌握「${bm[1].trim()}」的定义与边界条件`);
      }
      if (checkpoints.length === 0) {
        checkpoints.push(`能够复述「${sec.heading}」的核心结论与推导逻辑`);
      }

      const boldTerms = Array.from(prose.matchAll(/\*\*([^*]{2,28})\*\*/g)).map((m) => m[1].trim()).filter(Boolean);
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
        front: withMarkdownReferences(`## ${sec.heading}\n\n${sec.content}`, layout.references),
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
      while ((dm = defRegex.exec(studyText)) !== null) {
        if (prose[dm.index] === ' ') continue;
        const term = dm[1].trim();
        const extra = dm[2]?.trim();
        const definition = dm[3].trim();
        generatedCards.push({
          id: uid('card'),
          deckId: targetSecDeckId,
          cardType: 'cloze',
          title: `${sec.heading} · ${term}`,
          front: withMarkdownReferences(
            `在「${sec.heading}」中：\n\n{{c1::${term}${extra ? ` (${extra})` : ''}::核心术语}}：${definition}`,
            layout.references
          ),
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
  const lines = rawContent.split(/\r\n?|\n/);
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
  // Strip directives only in the preamble. Tabs at either edge of a row are real cells.
  const source = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*(?:#(?:separator|html|columns|deck|deck_path|牌组|目录|notetype)[ \t]*[:：][^\n]*)?\n)+/i, '');
  const delimiter = params.delimiter ?? detectDelimiter(source);

  const nowIso = now.toISOString();
  const cards: StudyCard[] = [];
  const unescapeBr = (s: string) => s.replace(/<br\s*\/?>/gi, '\n');

  let i = -1;
  for (const cols of splitDelimitedRows(source, delimiter)) {
    if (cols.length < 2) continue;
    i++;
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
    const mnemonic = unescapeBr(cols[3]?.trim() || '') || undefined;
    const rowDeckRaw = cols[4]?.trim() || undefined;
    if (!front) continue;

    const targetRowDeckId = resolveRowDeckId
      ? resolveRowDeckId(rowDeckRaw, i)
      : deckId;

    const isCloze = extractClozeItems(front).length > 0;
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
      const prepared = prepareMarkdownImport(item.content, item.fileName);
      const { deckPath: declaredDeckPath, body, title: docTitle } = prepared;
      if (!body) continue;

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

      const parsed = createMarkdownStudyPack({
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
      }, prepared);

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

      let baseTsvDeckId: string | undefined;
      const headerSegments = headerDeckPath ? splitDeckPath(headerDeckPath) : [];
      // A file with explicit paths on every row needs no extra empty filename deck.
      const resolveBaseDeck = () => {
        if (baseTsvDeckId) return baseTsvDeckId;
        if (hierarchical && headerSegments.length > 0) {
          baseTsvDeckId = ensurePath(headerSegments, mountParentId, 'TSV 分层导入章节');
        } else if (mountParentId && getDeck(mountParentId)) {
          baseTsvDeckId = mountParentId;
          markAncestorsTouched(baseTsvDeckId);
        } else {
          baseTsvDeckId = ensureDeckChild(fallbackName, null, '批量导入的知识卡片组');
        }
        return baseTsvDeckId;
      };

      const tsvCards = parseDelimitedCards({
        content: item.content,
        deckId: mountParentId ?? '',
        now,
        resolveRowDeckId: (rowDeckRaw) => {
          const rowSegments = hierarchical && rowDeckRaw ? splitDeckPath(rowDeckRaw) : [];
          if (rowSegments.length === 0) return resolveBaseDeck();
          if (
            headerSegments.length > 0 &&
            normalizeDeckKey(rowSegments[0]) !== normalizeDeckKey(headerSegments[0])
          ) {
            return ensurePath(rowSegments, resolveBaseDeck());
          }
          return ensurePath(rowSegments, mountParentId);
        },
      });
      if (!firstDocFocusDeckId && tsvCards.length) {
        firstDocFocusDeckId = baseTsvDeckId ?? getDeck(mountParentId)?.id ?? touchedIds.values().next().value ?? null;
      }
      allCards.push(...tsvCards);
    }
  }

  // Count direct cards per deck in this import batch
  const directCardCounts = new Map<string, number>();
  for (const c of allCards) {
    directCardCounts.set(c.deckId, (directCardCounts.get(c.deckId) ?? 0) + 1);
    markAncestorsTouched(c.deckId);
  }

  // A parent remains a parent even when its other children are absent from this batch.
  const parentIds = new Set(workingDecks.map((d) => d.parentId));
  const leafDeckIdsToOverwrite = Array.from(directCardCounts.keys()).filter((id) =>
    existingIdSet.has(id) && !parentIds.has(id)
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

function detectDelimiter(source: string): '\t' | ',' {
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '"' && (quoted || i === 0 || source[i - 1] === ',')) {
      if (quoted && source[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && source[i] === '\t') return '\t';
    else if (!quoted && source[i] === '\n') break;
  }
  return ',';
}

function* splitDelimitedRows(source: string, delimiter: string): Generator<string[]> {
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' && (inQuotes || !cur)) {
      if (inQuotes && source[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && (ch === delimiter || ch === '\n')) {
      row.push(cur);
      cur = '';
      if (ch === '\n') {
        yield row;
        row = [];
      }
    } else {
      cur += ch;
    }
  }
  if (row.length && !inQuotes) yield [...row, cur];
}

export function exportDeckToTSV(cards: StudyCard[]): string {
  const header = '#front\tback\ttags\tmnemonic';
  const rows = cards.map((c) => {
    const clean = (s: string) => {
      const text = s.replace(/\r\n?|\n/g, '<br/>');
      return /["\t]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    };
    return [
      clean(c.front),
      clean(c.back),
      clean(c.tags.join(',')),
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
  return isPersistedDatabaseShape(raw) ? migrateDatabaseIfNeeded(raw) : null;
}
