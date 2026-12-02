#!/usr/bin/env node
/**
 * Zero-dependency validator & dry-run simulator for DMplan Markdown study packs.
 * Mirrors `parseMarkdownToStudyPack` in `src/core/importer.ts` and detects
 * common formatting pitfalls before the user imports the `.md` file into DMplan.
 *
 * Usage:
 *   node .agents/skills/dmplan-card-maker/scripts/validate-md.mjs <file.md>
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
const normalized = raw.replace(/\r\n/g, '\n').trim();
const fileName = path.basename(resolved);

if (!normalized) {
  console.error('[ERROR] Markdown file is empty.');
  process.exit(1);
}

const warnings = [];
const errors = [];

// 1. Check for H1 title
const h1Match = normalized.match(/^#\s+(.+)$/m);
const docTitle = h1Match
  ? h1Match[1].trim()
  : fileName.replace(/\.(md|markdown|txt)$/i, '');
if (!h1Match) {
  warnings.push('未检测到一级标题（# 标题），导入时将使用文件名作为精读文档与默认牌组名称。');
}

// 2. Scan for column-0 `# ` / `## ` / `### ` inside fenced code blocks (splitter hazard!)
const lines = normalized.split('\n');
let inFence = false;
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (/^```/.test(line.trim())) {
    inFence = !inFence;
    continue;
  }
  if (inFence && /^(#{1,3})\s+(.+)$/.test(line)) {
    errors.push(
      `第 ${i + 1} 行代码块内出现顶格 "${line.slice(0, 24)}"，DMplan 拆节器会误将其切分为新章节！请缩进或移出注释。`
    );
  }
}

// 3. Mirror exact section splitting from src/core/importer.ts
const sections = [];
let currentHeading = docTitle;
let currentLevel = 1;
let buffer = [];
let sectionStartLine = 1;

const flushSection = () => {
  const body = buffer.join('\n').trim();
  if (!body) return;
  if (sections.length === 0 && /^#\s+[^\n]+$/.test(body)) return;
  sections.push({
    heading: currentHeading,
    level: currentLevel,
    content: body,
    startLine: sectionStartLine,
  });
};

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
  if (hMatch) {
    const level = hMatch[1].length;
    const text = hMatch[2].trim();
    if (level === 1 && sections.length === 0 && buffer.length === 0) {
      currentHeading = text;
      currentLevel = 1;
      sectionStartLine = i + 1;
      continue;
    }
    flushSection();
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
    content: normalized,
    startLine: 1,
  });
}

// 4. Mirror exact card extraction & check pitfalls
const defRegex =
  /^[-*]\s+\*\*([^*]{2,40})\*\*(?:[（(]([^）)\n]{1,36})[）)])?[：:]\s*(.{4,400})$/gm;
const nearMissDefRegex = /^(\s*)[-*]\s+\*\*([^*]+)\*\*.*[：:]/;

const cards = [];

for (const sec of sections) {
  const hasCloze = /\{\{.+?\}\}/.test(sec.content);
  const defMatches = Array.from(sec.content.matchAll(defRegex));

  // Check malformed inline math spacing ($ x $) outside code blocks & valid inline math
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

  if (hasCloze) {
    cards.push({ type: 'cloze (explicit)', title: sec.heading });
    if (defMatches.length > 0) {
      warnings.push(
        `章节「${sec.heading}」同时包含 {{...}} 与 ${defMatches.length} 条 "- **术语**：定义"；DMplan 会将整节转为单张挖空卡并跳过概念抽取，建议拆分到不同章节。`
      );
    }
    continue;
  }

  if (sec.content.length >= 45) {
    cards.push({ type: 'passage', title: `${docTitle} · ${sec.heading}` });
  } else {
    warnings.push(
      `章节「${sec.heading}」正文仅 ${sec.content.length} 字（< 45 字），不会生成精读卡。`
    );
  }

  for (const dm of defMatches) {
    cards.push({ type: 'cloze (concept)', title: `${sec.heading} · ${dm[1].trim()}` });
  }

  // Detect near-miss concept lines (e.g. indented, term > 40 chars, def > 400 chars)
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

console.log(`=== DMplan Markdown Import Dry-Run ===`);
console.log(`File:     ${fileName}`);
console.log(`Title:    ${docTitle}`);
console.log(`Sections: ${sections.length}`);
console.log(
  `Cards:    ${cards.length} total (${passageCount} passage, ${conceptClozeCount} concept cloze, ${explicitClozeCount} explicit cloze)`
);
console.log('');
cards.forEach((c, idx) => {
  console.log(`  ${String(idx + 1).padStart(2, ' ')}. [${c.type}] ${c.title}`);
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
    ? '\n[OK] Zero errors and zero warnings — ready to import directly into DMplan!'
    : `\n[DONE] Passed with ${warnings.length} warning(s). Review above before importing.`
);
