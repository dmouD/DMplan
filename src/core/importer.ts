import {
  Deck,
  DMplanDatabase,
  ReadingDocument,
  ReadingSection,
  StudyCard,
} from '../types/models';
import { createInitialFSRSState } from './fsrs';
import { migrateDatabaseIfNeeded } from './storage';

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface MarkdownImportResult {
  document: ReadingDocument;
  generatedCards: StudyCard[];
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
  now?: Date;
}): MarkdownImportResult {
  const {
    markdown,
    fileName,
    deckId,
    generatePassageCards = true,
    generateConceptCards = true,
    now = new Date(),
  } = params;

  const normalized = markdown.replace(/\r\n/g, '\n').trim();
  const nowIso = now.toISOString();

  // Extract document title from first H1 or filename
  const h1Match = normalized.match(/^#\s+(.+)$/m);
  const docTitle = h1Match
    ? h1Match[1].trim()
    : (fileName || '未命名精读笔记').replace(/\.(md|markdown|txt)$/i, '');

  // Split into sections at ## or ### headings
  const lines = normalized.split('\n');
  const sections: ReadingSection[] = [];
  let currentHeading = docTitle;
  let currentLevel = 1;
  let buffer: string[] = [];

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
  };

  for (const line of lines) {
    const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2].trim();
      if (level === 1 && sections.length === 0 && buffer.length === 0) {
        currentHeading = text;
        currentLevel = 1;
        continue;
      }
      flushSection();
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
  }

  const docId = uid('doc');
  const document: ReadingDocument = {
    id: docId,
    title: docTitle,
    deckId,
    sourceFileName: fileName,
    markdown: normalized,
    sections,
    lastSectionId: sections[0]?.id ?? null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const generatedCards: StudyCard[] = [];

  for (const sec of sections) {
    // 1. If section already contains explicit {{...}} cloze syntax, create a Cloze card
    if (/\{\{.+?\}\}/.test(sec.content)) {
      generatedCards.push({
        id: uid('card'),
        deckId,
        cardType: 'cloze',
        title: sec.heading,
        front: `### ${sec.heading}\n\n${sec.content}`,
        back: `源自精读文档《${docTitle}》章节「${sec.heading}」`,
        tags: ['Markdown导入', '挖空'],
        sourceDocId: docId,
        createdAt: nowIso,
        updatedAt: nowIso,
        fsrs: createInitialFSRSState(now),
      });
      continue;
    }

    // 2. Generate a Long-form Passage Study Card ('passage') for substantial sections (>= 45 chars)
    if (generatePassageCards && sec.content.length >= 45) {
      // Extract key checkpoints from bold terms or bullet items
      const checkpoints: string[] = [];
      const bulletTermRegex = /^[-*]\s+\*\*([^*]+)\*\*(?:[（(][^）)\n]+[）)])?[：:]\s*(.+)$/gm;
      let bm: RegExpExecArray | null;
      while ((bm = bulletTermRegex.exec(sec.content)) !== null && checkpoints.length < 4) {
        checkpoints.push(`掌握「${bm[1].trim()}」的定义与边界条件`);
      }
      if (checkpoints.length === 0) {
        checkpoints.push(`能够复述「${sec.heading}」的核心结论与推导逻辑`);
      }

      // Build concise summary takeaways for the review reveal panel
      const boldTerms = Array.from(sec.content.matchAll(/\*\*([^*]{2,28})\*\*/g)).map((m) => m[1]);
      const uniqueTerms = Array.from(new Set(boldTerms)).slice(0, 6);
      const summaryLines =
        uniqueTerms.length > 0
          ? `**本节核心概念检视**：${uniqueTerms.map((t) => `\`${t}\``).join(' · ')}\n\n请对照上方正文或公式，确认你已能脱稿阐释上述关键概念与推导脉络。`
          : `请确认你已理解「${sec.heading}」的核心论点、公式含义及适用前提。`;

      generatedCards.push({
        id: uid('card'),
        deckId,
        cardType: 'passage',
        title: `${docTitle} · ${sec.heading}`,
        front: `## ${sec.heading}\n\n${sec.content}`,
        back: summaryLines,
        checkpoints,
        tags: ['长文精读', docTitle.slice(0, 14)],
        sourceDocId: docId,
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
          deckId,
          cardType: 'cloze',
          title: `${sec.heading} · ${term}`,
          front: `在「${sec.heading}」中：\n\n{{c1::${term}${extra ? ` (${extra})` : ''}::核心术语}}：${definition}`,
          back: `所属章节：**${docTitle} → ${sec.heading}**`,
          tags: ['概念提取', docTitle.slice(0, 14)],
          sourceDocId: docId,
          createdAt: nowIso,
          updatedAt: nowIso,
          fsrs: createInitialFSRSState(now),
        });
      }
    }
  }

  return { document, generatedCards };
}

/**
 * Parse TSV or CSV flashcard text (tabular import: Front, Back, Tags, Mnemonic).
 */
export function parseDelimitedCards(params: {
  content: string;
  deckId: string;
  delimiter?: '\t' | ',';
  now?: Date;
}): StudyCard[] {
  const { content, deckId, now = new Date() } = params;
  const lines = content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^#(front|separator|html|columns|deck|notetype)\b/i.test(l));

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
    if (!front) continue;

    const isCloze = /\{\{.+?\}\}/.test(front);
    cards.push({
      id: uid('card'),
      deckId,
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

export function validateImportedDatabase(raw: unknown): DMplanDatabase | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Partial<DMplanDatabase>;
  if (!Array.isArray(obj.decks) || !Array.isArray(obj.cards)) {
    return null;
  }
  return migrateDatabaseIfNeeded(obj);
}
