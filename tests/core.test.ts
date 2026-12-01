import { describe, expect, it } from 'vitest';
import {
  computeRetrievability,
  createInitialFSRSState,
  nextIntervalDays,
  postponeCardDue,
  previewAllRatings,
  scheduleFSRS,
} from '../src/core/fsrs';
import {
  computeDhpRecallProb,
  computeMemoryPersistence,
  getSspMmcPolicyTable,
  lookupSspOptimalSchedule,
  previewSspMmcButtons,
  scheduleSspMmc,
} from '../src/core/sspMmc';
import { extractClozeItems, renderRichMarkdown } from '../src/core/markdown';
import {
  exportDeckToTSV,
  parseDelimitedCards,
  parseMarkdownToStudyPack,
} from '../src/core/importer';
import {
  buildDeckTree,
  buildStudyQueue,
  computeDeckStats,
  computeHeatmapGrid,
  computeMaturityBreakdown,
  computeStreakSummary,
} from '../src/core/analytics';
import { createSeedDatabase } from '../src/core/seedData';

describe('FSRS v5 Spaced Repetition Engine', () => {
  it('guarantees R(S, S) == 0.90 mathematical identity', () => {
    for (const s of [1, 3.5, 10, 45]) {
      const r = computeRetrievability(s, s);
      expect(r).toBeCloseTo(0.9, 5);
      expect(nextIntervalDays(s, 0.9)).toBe(Math.round(s));
    }
  });

  it('orders intervals monotonically across ratings 1..4 for new and review cards', () => {
    const now = new Date('2026-11-30T10:00:00Z');
    const initial = createInitialFSRSState(now);
    const previews = previewAllRatings(initial, 0.9, now);

    expect(previews).toHaveLength(4);
    expect(previews[0].nextState.state).toBe('learning');
    expect(previews[2].nextState.state).toBe('review');
    expect(previews[3].nextState.scheduledDays).toBeGreaterThan(
      previews[2].nextState.scheduledDays
    );

    // Simulate reviewing after scheduled interval
    const afterGood = previews[2].nextState;
    const later = new Date(now.getTime() + afterGood.scheduledDays * 86_400_000);
    const recallGood = scheduleFSRS(afterGood, 3, 0.9, later);
    const recallAgain = scheduleFSRS(afterGood, 1, 0.9, later);

    expect(recallGood.next.stability).toBeGreaterThan(afterGood.stability);
    expect(recallAgain.next.state).toBe('relearning');
    expect(recallAgain.next.lapses).toBe(1);
  });

  it('supports vacation due-date postponement without altering new cards', () => {
    const now = new Date('2026-11-30T10:00:00Z');
    const newCard = createInitialFSRSState(now);
    expect(postponeCardDue(newCard, 5).due).toBe(newCard.due);

    const reviewed = scheduleFSRS(newCard, 3, 0.9, now).next;
    const postponed = postponeCardDue(reviewed, 3);
    const diffDays =
      (new Date(postponed.due).getTime() - new Date(reviewed.due).getTime()) / 86_400_000;
    expect(diffDays).toBeCloseTo(3, 5);
  });
});

describe('Rich Markdown + KaTeX + Cloze Pipeline', () => {
  it('preserves subscripts inside LaTeX math without Markdown emphasis corruption', () => {
    const md =
      '状态转移概率 $\\Pr(S_{t+1} = s\' \\mid S_t = s, A_t = a)$ 与贝尔曼方程：\n\n$$V_\\pi(s) = \\sum_{a \\in \\mathcal{A}} \\pi(a \\mid s) Q_\\pi(s, a)$$';
    const res = renderRichMarkdown(md);
    expect(res.html).toContain('katex');
    expect(res.html).toContain('dmplan-math-block');
    // Ensure underscores inside math did NOT become stray <em> tags breaking tex
    expect(res.html).not.toContain('S<em>{t+1}');
  });

  it('extracts and toggles Cloze deletions and TOC headings', () => {
    const md = `# 强化学习导论\n\n## 核心定义\n\n折扣因子 {{c1::$\\gamma \\in [0, 1)$::取值范围}} 保证回报 {{c2::收敛}}。`;
    const clozes = extractClozeItems(md);
    expect(clozes).toHaveLength(2);
    expect(clozes[0].hint).toBe('取值范围');

    const masked = renderRichMarkdown(md, { revealAllCloze: false });
    expect(masked.html).toContain('is-masked');
    expect(masked.html).toContain('[取值范围]');
    expect(masked.toc.length).toBeGreaterThanOrEqual(2);

    const revealed = renderRichMarkdown(md, { revealAllCloze: true });
    expect(revealed.html).toContain('is-revealed');
    expect(revealed.html).toContain('katex');
  });

  it('renders Cloze deletions directly inside $$...$$ display math without leaking raw {{c1::}} syntax', () => {
    const mathClozeMd =
      '$$G_t = R_{t+1} + \\gamma R_{t+2} + \\dots = {{c1::R_{t+1} + \\gamma G_{t+1}::回报递推式}}$$';
    const masked = renderRichMarkdown(mathClozeMd, { revealAllCloze: false });
    expect(masked.clozes).toHaveLength(1);
    expect(masked.html).toContain('has-masked-cloze');
    expect(masked.html).toContain('回报递推式');
    expect(masked.html).not.toContain('c1::');

    const revealed = renderRichMarkdown(mathClozeMd, { revealAllCloze: true });
    expect(revealed.html).not.toContain('has-masked-cloze');
    expect(revealed.html).not.toContain('c1::');
  });
});

describe('README / Markdown & TSV Importer', () => {
  it('splits README-style Markdown into incremental sections, passage cards, and concept cards', () => {
    const sampleReadme = `## 测试章节\n\n这是一个用于验证短章节与概念提取的完整测试段落，确保同时生成长文精读卡与概念挖空闪卡。\n\n- **测试概念**：这是一个自动提取的测试定义`;

    const result = parseMarkdownToStudyPack({
      markdown: sampleReadme,
      fileName: 'README.md',
      deckId: 'deck_test',
    });

    expect(result.document.sections.length).toBe(1);
    expect(result.generatedCards.some((c) => c.cardType === 'passage')).toBe(true);
    expect(result.generatedCards.some((c) => c.cardType === 'cloze')).toBe(true);
    expect(result.generatedCards.length).toBe(2);
  });

  it('round-trips delimited TSV cards', () => {
    const seed = createSeedDatabase();
    const subset = seed.cards.slice(0, 2);
    const tsv = exportDeckToTSV(subset);
    const reimported = parseDelimitedCards({ content: tsv, deckId: 'deck_vocab' });
    expect(reimported).toHaveLength(2);
  });
});

describe('Analytics & Smart Queue Builder', () => {
  it('computes hierarchical deck tree, study queue, streak, and heatmap accurately', () => {
    const now = new Date('2026-11-30T12:00:00Z');
    const db = createSeedDatabase(now);

    const tree = buildDeckTree(db.decks);
    expect(tree.length).toBe(3);
    const aiRoot = tree.find((d) => d.id === 'deck_ai_root')!;
    expect(aiRoot.children).toHaveLength(1);

    const rootStats = computeDeckStats(db, 'deck_ai_root', now);
    expect(rootStats.dueCount).toBeGreaterThan(0);

    const queue = buildStudyQueue(db, null, 'smart', now);
    expect(queue.length).toBeGreaterThan(0);

    const streak = computeStreakSummary(db.reviewLogs, db.focusSessions, now);
    expect(streak.currentStreak).toBeGreaterThan(0);

    const heatmap = computeHeatmapGrid(db.reviewLogs, db.focusSessions, 84, now);
    expect(heatmap).toHaveLength(84);

    const maturity = computeMaturityBreakdown(db.cards);
    expect(maturity.total).toBe(db.cards.length);
  });
});

describe('SSP-MMC + DHP Anti-Forgetting Engine', () => {
  it('satisfies exact DHP half-life p(h, h) == 0.50 and monotonic Bellman cost-to-go', () => {
    expect(computeDhpRecallProb(10, 10)).toBeCloseTo(0.5, 6);
    expect(computeDhpRecallProb(0, 10)).toBe(1);

    const table = getSspMmcPolicyTable();
    // Cost to reach long-term memory should be lower when half-life is already larger
    const costShortH = table.expectedCost[6][2];
    const costLongH = table.expectedCost[6][35];
    expect(costLongH).toBeLessThan(costShortH);

    const opt = lookupSspOptimalSchedule(8, 7);
    expect(opt.optimalRetention).toBeGreaterThanOrEqual(0.7);
    expect(opt.optimalRetention).toBeLessThanOrEqual(0.96);
    expect(opt.intervalDays).toBeGreaterThanOrEqual(1);
  });

  it('orders buttons left-to-right as 认识 -> 模糊 -> 忘记 -> 熟知 and enforces same-day consolidation rule', () => {
    const now = new Date('2026-11-30T10:00:00Z');
    const card = createInitialFSRSState(now);

    const buttons = previewSspMmcButtons({ current: card, now });
    expect(buttons.map((b) => b.label)).toEqual(['认识', '模糊', '忘记', '熟知']);

    // First exposure: 忘记 -> 2 same-day consolidations + 1 day cross-day due
    const firstForget = scheduleSspMmc({
      current: card,
      rating: 1,
      isSameDayRepeat: false,
      now,
    });
    expect(firstForget.sameDayConsolidations).toBe(2);
    expect(firstForget.next.scheduledDays).toBe(1);

    // Same-day repeat exposure: clicking 认识 confirms short-term loop WITHOUT inflating cross-day scheduledDays!
    const repeatKnow = scheduleSspMmc({
      current: firstForget.next,
      rating: 3,
      isSameDayRepeat: true,
      now,
    });
    expect(repeatKnow.sameDayConsolidations).toBe(0);
    expect(repeatKnow.next.scheduledDays).toBe(1);
    expect(repeatKnow.next.halflife).toBe(firstForget.next.halflife);

    // Clean cross-day recall grows half-life and memory persistence
    const firstKnow = scheduleSspMmc({
      current: card,
      rating: 3,
      isSameDayRepeat: false,
      now,
    });
    expect(firstKnow.sameDayConsolidations).toBe(0);
    expect(computeMemoryPersistence(firstKnow.next)).toBeGreaterThan(0);
  });
});
