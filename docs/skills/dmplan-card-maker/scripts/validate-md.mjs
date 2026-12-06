#!/usr/bin/env node
/**
 * Zero-dependency validator & hierarchical dry-run simulator for DMplan Markdown study packs.
 * Mirrors `planHierarchicalImport` + `parseMarkdownToStudyPack` in `src/core/importer.ts`
 * and detects formatting pitfalls before importing `.md` files into DMplan.
 *
 * Usage:
 *   node docs/skills/dmplan-card-maker/scripts/validate-md.mjs <file.md>
 */
import fs from 'node:fs';
import path from 'node:path';

const targetPath = process.argv[2];
if (!targetPath) {
  console.error('Usage: node validate-md.mjs <path-to-markdown-file>');
  process.exit(2);
}

const resolved = path.resolve(targetPath);
if (!fs.existsSync(resolved)) {
  console.error(`[ERROR] File not found: ${resolved}`);
  process.exit(1);
}

const raw = fs.readFileSync(resolved, 'utf8');
const fileName = path.basename(resolved);

function splitDeckPath(rawPath) {
  const trimmed = rawPath.trim().replace(/^["'「『]+|["'」』]+$/g, '').trim();
  if (!trimmed) return [];
  if (/\s+\/\s+|::|\s*>\s*/.test(trimmed)) {
    return trimmed.split(/\s+\/\s+|::|\s*>\s*/).map((s) => s.trim()).filter(Boolean);
  }
  if (!trimmed.includes('/')) return [trimmed];
  const PH = '\u0000';
  const safe = trimmed.replace(
    /\b(?:I\/O|P\/V|TCP\/IP|UDP\/IP|HTTP\/[\d.]+|OS\/2|CI\/CD|B\/S|C\/S|R\/W|A\/D|D\/A)\b/gi,
    (m) => m.replace(/\//g, PH)
  );
  return safe.split('/').map((s) => s.replaceAll(PH, '/').trim()).filter(Boolean);
}

function extractDeckMeta(markdown) {
  let text = markdown.replace(/\r\n/g, '\n').trim();
  let deckPath = null;
  const yamlMatch = text.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (yamlMatch) {
    const deckLine = yamlMatch[1].match(
      /^[ \t]*(?:deck|deck_path|deckPath|牌组|目录)[ \t]*[:：][ \t]*(.+)$/im
    );
    if (deckLine) {
      deckPath = deckLine[1].trim().replace(/^["']+|["']+$/g, '').trim() || null;
    }
    text = text.slice(yamlMatch[0].length).trim();
  }
  const htmlDirective = text.match(
    /^<!--\s*(?:deck|deck_path|牌组|目录)\s*[:：]\s*(.+?)\s*-->\s*(?:\n|$)/i
  );
  if (htmlDirective) {
    if (!deckPath) deckPath = htmlDirective[1].trim() || null;
    text = text.slice(htmlDirective[0].length).trim();
  }
  const hashDirective = text.match(
    /^#(?:deck|deck_path|牌组|目录)\s*[:：]\s*(.+?)\s*(?:\n|$)/i
  );
  if (hashDirective) {
    if (!deckPath) deckPath = hashDirective[1].trim() || null;
    text = text.slice(hashDirective[0].length).trim();
  }
  return { deckPath, body: text };
}

const { deckPath: declaredDeckPath, body: normalized } = extractDeckMeta(raw);

if (!normalized) {
  console.error('[ERROR] Markdown file body is empty.');
  process.exit(1);
}

const warnings = [];
const errors = [];

const lines = normalized.split('\n');
let h1Title = null;
{
  let fence = false;
  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      fence = !fence;
      continue;
    }
    if (!fence) {
      const m = line.match(/^#\s+(.+)$/);
      if (m) {
        h1Title = m[1].trim();
        break;
      }
    }
  }
}

const docTitle = h1Title || fileName.replace(/\.(md|markdown|txt)$/i, '');
if (!h1Title) {
  warnings.push('未检测到一级标题（# 标题），导入时将使用文件名作为精读文档名称。');
}

const baseDeckSegments = declaredDeckPath
  ? splitDeckPath(declaredDeckPath)
  : splitDeckPath(docTitle);

// Mirror code-fence-aware section splitting from src/core/importer.ts
const sections = [];
let sawAnyH2 = false;
let activeH2HeadingScan = null;
let currentHeading = docTitle;
let currentLevel = 1;
let buffer = [];
let sectionStartLine = 1;
let inFence = false;

const flushSection = () => {
  const body = buffer.join('\n').trim();
  if (!body) return;
  if (sections.length === 0 && /^#\s+[^\n]+$/.test(body)) return;
  sections.push({
    heading: currentHeading,
    level: currentLevel,
    enclosingH2:
      currentLevel === 2
        ? currentHeading
        : currentLevel === 3
        ? activeH2HeadingScan
        : null,
    content: body,
    startLine: sectionStartLine,
  });
};

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (/^```/.test(line.trim())) {
    inFence = !inFence;
    buffer.push(line);
    continue;
  }
  const hMatch = !inFence ? line.match(/^(#{1,3})\s+(.+)$/) : null;
  if (hMatch) {
    const level = hMatch[1].length;
    const text = hMatch[2].trim();
    if (level === 1 && sections.length === 0 && buffer.join('\n').trim() === '') {
      currentHeading = text;
      currentLevel = 1;
      activeH2HeadingScan = null;
      sectionStartLine = i + 1;
      buffer = [];
      continue;
    }
    flushSection();
    if (level === 1) {
      activeH2HeadingScan = null;
    } else if (level === 2) {
      sawAnyH2 = true;
      activeH2HeadingScan = text;
    }
    currentHeading = text;
    currentLevel = level;
    sectionStartLine = i + 1;
    buffer = [];
  } else {
    buffer.push(line);
  }
}
flushSection();

if (sections.length === 0) {
  sections.push({
    heading: docTitle,
    level: 1,
    enclosingH2: null,
    content: normalized,
    startLine: 1,
  });
}

const hasH2 = sawAnyH2;
const defRegex =
  /^[-*]\s+\*\*([^*]{2,40})\*\*(?:[（(]([^）)\n]{1,36})[）)])?[：:]\s*(.{4,400})$/gm;
const nearMissDefRegex = /^(\s*)[-*]\s+\*\*([^*]+)\*\*.*[：:]/;

const cards = [];
const deckCounts = new Map();

for (const sec of sections) {
  const targetDeckSegments =
    hasH2 && sec.enclosingH2
      ? [...baseDeckSegments, sec.enclosingH2]
      : baseDeckSegments;
  const targetDeckLabel = targetDeckSegments.join(' / ');

  const hasCloze = /\{\{.+?\}\}/.test(sec.content);
  const defMatches = Array.from(sec.content.matchAll(defRegex));

  // Validate ```svg diagram blocks (viewBox presence, closing </svg>, no accidental cloze/script inside SVG)
  const svgFences = Array.from(sec.content.matchAll(/```[ \t]*(?:svg|xml-svg)[ \t]*\r?\n([\s\S]*?)```/gi));
  for (const sf of svgFences) {
    const svgBody = sf[1];
    if (!/<svg[\s>][\s\S]*<\/svg>/i.test(svgBody)) {
      errors.push(`章节「${sec.heading}」中的 \`\`\`svg 图块缺少完整的 <svg>...</svg> 根节点。`);
    } else if (!/\bviewBox\s*=/i.test(svgBody)) {
      warnings.push(`章节「${sec.heading}」中的 \`\`\`svg 图块未声明 viewBox，建议补充 viewBox="0 0 W H" 以自适应缩放。`);
    }
    if (/\{\{.+?\}\}/.test(svgBody)) {
      errors.push(`章节「${sec.heading}」的 \`\`\`svg 图块内部禁止写入 {{...}} 挖空语法，请将挖空移至图外正文。`);
    }
    if (/<script[\s>]/i.test(svgBody)) {
      errors.push(`章节「${sec.heading}」的 \`\`\`svg 图块包含不安全的 <script> 标签。`);
    }
  }

  // Check malformed inline math spacing ($ x $)
  const textWithoutCode = sec.content
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]+`/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, '')
    .replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$/g, '$1MATH');
  if (/(^|[^\\$])\$\s+[^$\n]+?\$|(^|[^\\$])\$[^$\n]+?\s+\$(?!\$)/.test(textWithoutCode)) {
    warnings.push(
      `章节「${sec.heading}」（约第 ${sec.startLine} 行）存在带内侧空格的行内公式 "$ ... $"，KaTeX 不会渲染，请改为 "$...$"。`
    );
  }

  // Check cloze hints inside math blocks for stripped special chars
  const mathBlocks = sec.content.match(/\$\$[\s\S]*?\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$/g) || [];
  for (const mb of mathBlocks) {
    const clozeInMath = mb.matchAll(/\{\{(?:c\d+::)?[^}]+::([^}]+)\}\}/g);
    for (const cm of clozeInMath) {
      if (/[{}\\$&#^_%~]/.test(cm[1])) {
        warnings.push(
          `章节「${sec.heading}」公式挖空提示词 "${cm[1]}" 含特殊字符，渲染时会被移除，建议改用纯中英文提示。`
        );
      }
    }
  }

  const recordCard = (type, title) => {
    cards.push({ type, title, deck: targetDeckLabel });
    deckCounts.set(targetDeckLabel, (deckCounts.get(targetDeckLabel) || 0) + 1);
  };

  if (hasCloze) {
    recordCard('cloze (explicit)', sec.heading);
    if (defMatches.length > 0) {
      warnings.push(
        `章节「${sec.heading}」同时包含 {{...}} 与 ${defMatches.length} 条 "- **术语**：定义"；DMplan 会将整节转为单张挖空卡并跳过概念抽取，建议拆分到不同章节。`
      );
    }
    continue;
  }

  if (sec.content.length >= 45) {
    recordCard('passage', `${docTitle} · ${sec.heading}`);
  } else {
    warnings.push(
      `章节「${sec.heading}」正文仅 ${sec.content.length} 字（< 45 字），不会生成精读卡。`
    );
  }

  for (const dm of defMatches) {
    recordCard('cloze (concept)', `${sec.heading} · ${dm[1].trim()}`);
  }

  for (const l of sec.content.split('\n')) {
    const nm = l.match(nearMissDefRegex);
    if (!nm) continue;
    const singleMatched =
      /^[-*]\s+\*\*([^*]{2,40})\*\*(?:[（(]([^）)\n]{1,36})[）)])?[：:]\s*(.{4,400})$/.test(l);
    if (!singleMatched) {
      const reason = nm[1].length > 0
        ? '存在前置缩进（必须顶格）'
        : nm[2].length > 40
        ? `术语超过 40 字（当前 ${nm[2].length} 字）`
        : '定义长度不在 4～400 字范围内或括号/冒号格式不匹配';
      warnings.push(`章节「${sec.heading}」定义行未命中概念抽卡（${reason}）：${l.slice(0, 48)}...`);
    }
  }
}

const passageCount = cards.filter((c) => c.type === 'passage').length;
const explicitClozeCount = cards.filter((c) => c.type === 'cloze (explicit)').length;
const conceptClozeCount = cards.filter((c) => c.type === 'cloze (concept)').length;

console.log(`=== DMplan Hierarchical Markdown Dry-Run ===`);
console.log(`File:      ${fileName}`);
console.log(`Title:     ${docTitle}`);
console.log(`Base Deck: ${baseDeckSegments.join(' / ')}`);
console.log(`Sections:  ${sections.length}`);
console.log(
  `Cards:     ${cards.length} total (${passageCount} passage, ${conceptClozeCount} concept cloze, ${explicitClozeCount} explicit cloze)`
);
console.log('\n[Deck Hierarchy Distribution]');
for (const [deckLabel, cnt] of deckCounts.entries()) {
  console.log(`  - ${deckLabel} (+${cnt} cards)`);
}
console.log('');
cards.forEach((c, idx) => {
  console.log(`  ${String(idx + 1).padStart(2, ' ')}. [${c.type}] ${c.title}  -->  {${c.deck}}`);
});

if (warnings.length > 0) {
  console.log('\n[WARNINGS]');
  warnings.forEach((w) => console.log(`  - ${w}`));
}
if (errors.length > 0) {
  console.log('\n[ERRORS]');
  errors.forEach((e) => console.log(`  - ${e}`));
  process.exit(1);
}

console.log(
  warnings.length === 0
    ? '\n[OK] Zero errors and zero warnings — ready to import hierarchically into DMplan!'
    : `\n[DONE] Passed with ${warnings.length} warning(s). Review above before importing.`
);
