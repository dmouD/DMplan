import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeRetrievability,
  createInitialFSRSState,
  getNextStudyDayStart,
  getStudyDayStart,
  isCardDue,
  nextIntervalDays,
  postponeCardDue,
  previewAllRatings,
  scheduleFSRS,
  toStudyDateKey,
} from '../src/core/fsrs';
import {
  computeDhpRecallProb,
  computeEmpiricalForgettingPoints,
  computeMemoryPersistence,
  getSspMmcPolicyTable,
  lookupSspOptimalSchedule,
  previewSspMmcButtons,
  scheduleSspMmc,
} from '../src/core/sspMmc';
import { extractClozeItems, renderRichMarkdown } from '../src/core/markdown';
import {
  exportDeckToTSV,
  exportDocumentNotesToMarkdown,
  parseDelimitedCards,
  parseMarkdownToStudyPack,
  planHierarchicalImport,
  resolveLinkedSectionForCard,
  splitDeckPath,
  validateImportedDatabase,
} from '../src/core/importer';
import {
  applyPassageHighlights,
  unwrapExistingHighlights,
} from '../src/core/domHighlighter';
import {
  buildCleanDocumentSummaryPreview,
  collectOutlineChaptersFromPdfDoc,
  decodePdfPossibleMojibake,
  escapeMarkdownHeadingsInPdfBody,
  extractPdfPageMarker,
  isGarbledPdfTextFragment,
  isJunkPdfMetadataAuthor,
  isJunkPdfMetadataTitle,
  normalizeMdxToMarkdown,
  parseCleanBookFilenameMeta,
  parseEpubBytesToBook,
  parsePdfBytesToBook,
  sanitizePdfExtractedText,
  shouldPreferFilenameTitleOverPdfMeta,
} from '../src/core/bookParsers';
import {
  MAX_PDF_MEDIA_BYTES,
  MEDIA_STREAM_CHUNK_BYTES,
  base64ToUint8,
  loadMediaBytes,
  storeMediaBlob,
} from '../src/core/mediaStorage';
import { computePdfSpreadPages } from '../src/components/PdfCanvasReader';
import {
  PDF_RANGE_CHUNK_BYTES,
  readDesktopPdfRange,
} from '../src/core/pdfRangeLoader';
import { strToU8, zipSync } from 'fflate';
import {
  buildDeckTree,
  buildStudyQueue,
  computeAllDeckStatsMap,
  computeDeckStats,
  computeHeatmapGrid,
  computeMaturityBreakdown,
  computeReviewForecast,
  computeStreakSummary,
} from '../src/core/analytics';
import {
  applyPostponePlan,
  planSmartPostpone,
  undoLastPostpone,
} from '../src/core/postpone';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import {
  fetchPlatformInfo,
  getDesktopAPI,
  hasDesktopAPI,
  initMyGoBridge,
  loadDMplanDatabase,
  loadDMplanDatabaseWithStatus,
  migrateDatabaseIfNeeded,
  saveDMplanDatabase,
} from '../src/core/storage';
import type { DMplanDesktopAPI, ReviewLogEntry, StudyCard } from '../src/types/models';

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

  it('preserves cloze answers containing balanced braces ending in } with or without hints', () => {
    const cases = [
      '{{c1::\\frac{1}{2}}}',
      '{{c1::\\frac{1}{2}::分式}}',
      '{{c1::a{b}}}',
    ];
    expect(extractClozeItems(cases[0])[0]).toMatchObject({
      groupIndex: 1,
      answer: '\\frac{1}{2}',
      hint: undefined,
    });
    expect(extractClozeItems(cases[1])[0]).toMatchObject({
      groupIndex: 1,
      answer: '\\frac{1}{2}',
      hint: '分式',
    });
    expect(extractClozeItems(cases[2])[0]).toMatchObject({
      groupIndex: 1,
      answer: 'a{b}',
      hint: undefined,
    });

    const mathRes = renderRichMarkdown('$$\\frac{1}{2} = {{c1::\\frac{1}{2}}}$$', {
      revealAllCloze: true,
    });
    expect(mathRes.clozes).toHaveLength(1);
    expect(mathRes.clozes[0].answer).toBe('\\frac{1}{2}');
    expect(mathRes.html).not.toContain('katex-error');

    const multi = extractClozeItems('{{c1::\\frac{1}{2}}} + {{c2::\\frac{3}{4}::第二项}}');
    expect(multi).toHaveLength(2);
    expect(multi[0].answer).toBe('\\frac{1}{2}');
    expect(multi[1]).toMatchObject({ answer: '\\frac{3}{4}', hint: '第二项' });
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

describe('Storage & MyGo Desktop Bridge', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete window.dmplanAPI;
    delete (globalThis as { mygo?: unknown }).mygo;
  });

  afterEach(() => {
    window.localStorage.clear();
    delete window.dmplanAPI;
    delete (globalThis as { mygo?: unknown }).mygo;
    vi.restoreAllMocks();
  });

  it('falls back to browser localStorage and empty workspace when outside MyGo', async () => {
    expect(getDesktopAPI()).toBeNull();
    expect(hasDesktopAPI()).toBe(false);

    const info = await fetchPlatformInfo();
    expect(info.isElectron).toBe(false);
    expect(info.appVersion).toBe('1.1.7');
    expect(info.storeFilePath).toBe('dmplan_database_v1');

    const firstDb = await loadDMplanDatabase();
    expect(firstDb.decks).toEqual([]);
    expect(firstDb.cards).toEqual([]);
    expect(firstDb.documents).toEqual([]);
    expect(window.localStorage.getItem('dmplan_database_v1')).toBeTruthy();

    const seed = createSeedDatabase(new Date('2026-12-01T00:00:00Z'));
    await saveDMplanDatabase(seed);
    const reloaded = await loadDMplanDatabase();
    expect(reloaded.decks.length).toBe(seed.decks.length);
    expect(reloaded.cards.length).toBe(seed.cards.length);
  });

  it('routes all 6 DMplanAPI methods through mocked globalThis.mygo.callWith bridge when isMyGo() is true', async () => {
    let persistedJson: string | null = null;
    const callWith = vi.fn(async (method: string, args: unknown[]) => {
      switch (method) {
        case 'DMplanAPI.GetPlatformInfo':
          return {
            platform: 'win32',
            arch: 'x64',
            userDataPath: 'C:\\Users\\Test\\AppData\\Roaming\\DMplan',
            storeFilePath: 'C:\\Users\\Test\\AppData\\Roaming\\DMplan\\dmplan-store.json',
            appVersion: '1.0.4',
            isElectron: false,
          };
        case 'DMplanAPI.LoadDatabase':
          return persistedJson;
        case 'DMplanAPI.SaveDatabase':
          persistedJson = String(args[0]);
          return {
            ok: true,
            path: 'C:\\Users\\Test\\AppData\\Roaming\\DMplan\\dmplan-store.json',
          };
        case 'DMplanAPI.OpenDataFolder':
          return 'C:\\Users\\Test\\AppData\\Roaming\\DMplan';
        case 'DMplanAPI.ExportFile':
          return { canceled: false, filePath: 'C:\\export.md' };
        case 'DMplanAPI.ImportFile':
          return {
            canceled: false,
            files: [{ name: 'notes.md', path: 'C:\\notes.md', content: '# Notes' }],
          };
        default:
          throw new Error(`Unexpected IPC method: ${method}`);
      }
    });

    (globalThis as { mygo?: unknown }).mygo = { callWith };

    expect(hasDesktopAPI()).toBe(true);
    expect(getDesktopAPI()).not.toBeNull();
    initMyGoBridge();
    expect(window.dmplanAPI).toBeDefined();

    const info = await fetchPlatformInfo();
    expect(info.isElectron).toBe(false);
    expect(info.appVersion).toBe('1.0.4');
    expect(callWith).toHaveBeenCalledWith('DMplanAPI.GetPlatformInfo', [], undefined);

    // Null LoadDatabase triggers empty workspace creation + auto-save via MyGo IPC (not localStorage)
    const initialDb = await loadDMplanDatabase();
    expect(initialDb.decks).toEqual([]);
    expect(initialDb.cards).toEqual([]);
    expect(window.localStorage.getItem('dmplan_database_v1')).toBeNull();
    expect(callWith).toHaveBeenCalledWith('DMplanAPI.LoadDatabase', [], undefined);
    expect(callWith).toHaveBeenCalledWith(
      'DMplanAPI.SaveDatabase',
      [expect.any(String)],
      undefined
    );

    const seed = createSeedDatabase(new Date('2026-12-01T00:00:00Z'));
    await saveDMplanDatabase(seed);
    const reloaded = await loadDMplanDatabase();
    expect(reloaded.decks.length).toBe(seed.decks.length);

    const api = getDesktopAPI()!;
    await expect(api.openDataFolder()).resolves.toBe(
      'C:\\Users\\Test\\AppData\\Roaming\\DMplan'
    );
    expect(callWith).toHaveBeenCalledWith('DMplanAPI.OpenDataFolder', [], undefined);

    const exportRes = await api.exportFile({ defaultName: 'out.md', content: '# doc' });
    expect(exportRes).toEqual({ canceled: false, filePath: 'C:\\export.md' });
    expect(callWith).toHaveBeenCalledWith(
      'DMplanAPI.ExportFile',
      [{ defaultName: 'out.md', content: '# doc' }],
      undefined
    );

    const importDefault = await api.importFile();
    expect(importDefault.files[0].name).toBe('notes.md');
    expect(callWith).toHaveBeenCalledWith('DMplanAPI.ImportFile', [null], undefined);

    await api.importFile(undefined);
    expect(callWith).toHaveBeenLastCalledWith('DMplanAPI.ImportFile', [null], undefined);

    await api.importFile({ title: 'Pick' });
    expect(callWith).toHaveBeenLastCalledWith(
      'DMplanAPI.ImportFile',
      [{ title: 'Pick' }],
      undefined
    );
  });

  it('gives window.dmplanAPI override precedence over globalThis.mygo bridge', async () => {
    const mygoCallWith = vi.fn();
    (globalThis as { mygo?: unknown }).mygo = { callWith: mygoCallWith };

    const customApi: DMplanDesktopAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'linux',
        arch: 'x64',
        userDataPath: '/tmp/dmplan',
        storeFilePath: '/tmp/dmplan/dmplan-store.json',
        appVersion: '1.0.4',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => null),
      saveDatabase: vi.fn(async () => ({ ok: true, path: '/tmp/dmplan/dmplan-store.json' })),
      openDataFolder: vi.fn(async () => '/tmp/dmplan'),
      exportFile: vi.fn(async () => ({ canceled: true })),
      importFile: vi.fn(async () => ({ canceled: true, files: [] })),
    };

    window.dmplanAPI = customApi;
    initMyGoBridge();
    expect(window.dmplanAPI).toBe(customApi);
    expect(getDesktopAPI()).toBe(customApi);

    const info = await fetchPlatformInfo();
    expect(info.platform).toBe('linux');

    await loadDMplanDatabase();
    await getDesktopAPI()!.openDataFolder();
    await getDesktopAPI()!.exportFile({ content: '{}' });
    await getDesktopAPI()!.importFile();

    expect(customApi.getPlatformInfo).toHaveBeenCalledTimes(1);
    expect(customApi.loadDatabase).toHaveBeenCalledTimes(1);
    expect(customApi.saveDatabase).toHaveBeenCalledTimes(1);
    expect(customApi.openDataFolder).toHaveBeenCalledTimes(1);
    expect(customApi.exportFile).toHaveBeenCalledTimes(1);
    expect(customApi.importFile).toHaveBeenCalledTimes(1);
    expect(mygoCallWith).not.toHaveBeenCalled();
  });

  it('does NOT overwrite persisted store on IPC error or corrupt/non-schema payload', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    for (const badPayload of ['null', '[]', '{}', '{corrupt']) {
      const saveSpy = vi.fn(async () => ({ ok: true, path: '/mock/dmplan-store.json' }));
      window.dmplanAPI = {
        getPlatformInfo: vi.fn(),
        loadDatabase: vi.fn(async () => badPayload),
        saveDatabase: saveSpy,
        openDataFolder: vi.fn(),
        exportFile: vi.fn(),
        importFile: vi.fn(),
      };
      const res = await loadDMplanDatabaseWithStatus();
      expect(res.db.decks).toEqual([]);
      expect(res.warning).toBeTruthy();
      expect(saveSpy).not.toHaveBeenCalled();
    }

    const rejectSaveSpy = vi.fn(async () => ({ ok: true, path: '/mock/dmplan-store.json' }));
    window.dmplanAPI = {
      getPlatformInfo: vi.fn(),
      loadDatabase: vi.fn(async () => {
        throw new Error('transient IPC error');
      }),
      saveDatabase: rejectSaveSpy,
      openDataFolder: vi.fn(),
      exportFile: vi.fn(),
      importFile: vi.fn(),
    };
    const errRes = await loadDMplanDatabaseWithStatus();
    expect(errRes.db.decks).toEqual([]);
    expect(errRes.warning).toBeTruthy();
    expect(rejectSaveSpy).not.toHaveBeenCalled();

    delete window.dmplanAPI;
    window.localStorage.setItem('dmplan_database_v1', '{corrupt-local');
    const webRes = await loadDMplanDatabaseWithStatus();
    expect(webRes.warning).toBeTruthy();
    expect(window.localStorage.getItem('dmplan_database_v1')).toBe('{corrupt-local');
    warnSpy.mockRestore();
  });
});

describe('Adversarial Analytics & FSRS Edge Cases', () => {
  it('enforces dailyReviewLimit=0 in buildStudyQueue when quota is exhausted', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const db = createEmptyDatabase();
    db.decks.push({
      id: 'd1',
      name: 'Quota Deck',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 10,
      dailyReviewLimit: 1,
      desiredRetention: 0.9,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    const pastDue = new Date(now.getTime() - 86_400_000).toISOString();
    for (let i = 0; i < 5; i++) {
      db.cards.push({
        id: `c${i}`,
        deckId: 'd1',
        cardType: 'basic',
        front: `Q${i}`,
        back: `A${i}`,
        tags: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'review',
          stability: 5,
          difficulty: 5,
          due: pastDue,
          lastReview: pastDue,
        },
      });
    }
    db.reviewLogs.push({
      id: 'log1',
      cardId: 'c0',
      deckId: 'd1',
      rating: 3,
      stateBefore: 'review',
      stateAfter: 'review',
      stabilityBefore: 3,
      stabilityAfter: 5,
      difficultyAfter: 5,
      scheduledDays: 5,
      durationMs: 1200,
      reviewedAt: now.toISOString(),
      dateKey: '2026-12-01',
    });

    const stats = computeDeckStats(db, 'd1', now);
    expect(stats.dueCount).toBe(0);
    expect(buildStudyQueue(db, 'd1', 'review-only', now)).toEqual([]);
  });

  it('breaks detached and self-loop parentId cycles in buildDeckTree without losing decks', () => {
    const nowIso = '2026-12-01T00:00:00Z';
    const makeDeck = (id: string, parentId: string | null) => ({
      id,
      name: id,
      parentId,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 20,
      dailyReviewLimit: 120,
      desiredRetention: 0.9,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const tree = buildDeckTree([
      makeDeck('d_self', 'd_self'),
      makeDeck('d_a', 'd_b'),
      makeDeck('d_b', 'd_a'),
      makeDeck('d_child', 'd_a'),
    ]);

    const collectIds = (nodes: ReturnType<typeof buildDeckTree>): string[] =>
      nodes.flatMap((n) => [n.id, ...collectIds(n.children)]);
    const allIds = collectIds(tree);
    expect(allIds.sort()).toEqual(['d_a', 'd_b', 'd_child', 'd_self']);
  });

  it('guards postponeCardDue against invalid due timestamps without throwing RangeError', () => {
    const invalidState = {
      ...createInitialFSRSState(new Date('2026-12-01T00:00:00Z')),
      state: 'review' as const,
      due: 'not-a-valid-iso-date',
    };
    const result = postponeCardDue(invalidState, 3);
    expect(result).toEqual(invalidState);
  });

  it('migrates legacy/partial JSON backups in validateImportedDatabase and migrateDatabaseIfNeeded', () => {
    expect(validateImportedDatabase(null)).toBeNull();
    expect(validateImportedDatabase([])).toBeNull();
    expect(validateImportedDatabase([{ decks: [], cards: [] }])).toBeNull();
    expect(validateImportedDatabase({})).toBeNull();

    const legacy = validateImportedDatabase({
      schemaVersion: 1,
      decks: [
        {
          id: 'd1',
          name: 'Legacy',
          parentId: null,
          description: '',
          icon: 'Layers',
          accentColor: '#14B886',
          dailyNewLimit: 20,
          dailyReviewLimit: 120,
          desiredRetention: 0.9,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      cards: [],
    });
    expect(legacy).not.toBeNull();
    expect(legacy!.documents).toEqual([]);
    expect(legacy!.reviewLogs).toEqual([]);
    expect(legacy!.tasks).toEqual([]);
    expect(legacy!.focusSessions).toEqual([]);
    expect(legacy!.settings.theme).toBe('light');
    expect(legacy!.settings.schedulerAlgorithm).toBe('ssp-mmc');

    const partialSettings = validateImportedDatabase({
      decks: [],
      cards: [],
      settings: {},
    });
    expect(partialSettings).not.toBeNull();
    expect(partialSettings!.schemaVersion).toBe(1);
    expect(partialSettings!.settings).toEqual({
      theme: 'light',
      fontScale: 'normal',
      readerWidth: 'standard',
      schedulerAlgorithm: 'ssp-mmc',
      autoStartFocusOnStudy: true,
      focusDurationMinutes: 25,
      showKeyboardHints: true,
      dayRolloverHour: 4,
      vacationPostponeDays: 0,
      hideTutorialInSidebar: false,
      sidebarCollapsed: false,
      enable3DBookshelf: false,
      autoCheckUpdates: true,
      autoDownloadUpdates: true,
      updateMirrorFallback: true,
      updateMirrorPrefix: '',
      skippedUpdateVersion: '',
    });

    const malformedFields = migrateDatabaseIfNeeded({
      decks: [],
      cards: [],
      documents: null as unknown as [],
      reviewLogs: 'bad' as unknown as [],
      tasks: {} as unknown as [],
      focusSessions: 123 as unknown as [],
      settings: [] as unknown as ReturnType<typeof createEmptyDatabase>['settings'],
    });
    expect(malformedFields.documents).toEqual([]);
    expect(malformedFields.reviewLogs).toEqual([]);
    expect(malformedFields.tasks).toEqual([]);
    expect(malformedFields.focusSessions).toEqual([]);
    expect(malformedFields.settings.theme).toBe('light');
  });

  it('respects explicit dailyNewLimit=0 and dailyReviewLimit=0 in computeDeckStats for all decks', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const db = createEmptyDatabase();
    db.decks.push({
      id: 'd_zero',
      name: 'Zero Quota',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 0,
      dailyReviewLimit: 0,
      desiredRetention: 0.9,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    const pastDue = new Date(now.getTime() - 86_400_000).toISOString();
    db.cards.push(
      {
        id: 'c_new',
        deckId: 'd_zero',
        cardType: 'basic',
        front: 'New Q',
        back: 'New A',
        tags: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        fsrs: createInitialFSRSState(now),
      },
      {
        id: 'c_due',
        deckId: 'd_zero',
        cardType: 'basic',
        front: 'Due Q',
        back: 'Due A',
        tags: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'review',
          stability: 5,
          difficulty: 5,
          due: pastDue,
          lastReview: pastDue,
        },
      }
    );

    const allStats = computeDeckStats(db, null, now);
    expect(allStats.newAvailableCount).toBe(0);
    expect(allStats.dueCount).toBe(0);
    expect(buildStudyQueue(db, null, 'smart', now)).toEqual([]);
  });

  it('plans multi-chapter Markdown & 5-column TSV imports into merged multi-level deck trees without splitting code-block comments', () => {
    expect(splitDeckPath('操作系统 / 第1章 I/O 与中断')).toEqual([
      '操作系统',
      '第1章 I/O 与中断',
    ]);
    expect(splitDeckPath('操作系统/第2章 同步/2.3 P/V 操作')).toEqual([
      '操作系统',
      '第2章 同步',
      '2.3 P/V 操作',
    ]);

    const ch1Md = `---
deck: 操作系统 / 第1章 操作系统概述
---
# 第1章 操作系统概述

## 1.1 基本概念与接口

操作系统负责管理计算机硬件与软件资源，并向上提供统一编程接口与交互命令环境。

\`\`\`python
# 顶格注释不应把代码块劈成两节
def syscall_demo():
    return 0
\`\`\`

- **系统调用**（System Call）：应用程序请求操作系统内核提供服务的唯一编程接口。

### 专项挖空：系统调用态切换

执行系统调用陷入内核时，处理器状态从用户态切换至 {{c1::核心态::CPU特权级}}。

## 1.2 操作系统的发展与分类

分时操作系统通过时间片轮转机制让多个交互终端用户同时共享同一台主机计算资源。

- **分时系统**：将处理器时间划分为固定时间片轮流分配给各联机终端作业的系统。
`;

    const ch2Md = `---
deck: 操作系统 / 第2章 进程与线程
---
# 第2章 进程与线程

## 2.1 进程的概念与特征

进程是进程实体的运行过程，是系统进行资源分配和独立调度的基本单位。

- **PCB**（进程控制块）：操作系统感知进程存在的唯一标志，记录进程标识与调度信息。
`;

    // 1. Batch import Chapter 1 + Chapter 2 into empty workspace -> merges under single root "操作系统"
    const batch1 = planHierarchicalImport({
      items: [
        { fileName: '01-ch1.md', content: ch1Md },
        { fileName: '02-ch2.md', content: ch2Md },
      ],
      existingDecks: [],
      mountParentId: null,
      hierarchical: true,
    });

    const tree1 = buildDeckTree(batch1.allResultDecks);
    expect(tree1.length).toBe(1);
    expect(tree1[0].name).toBe('操作系统');
    expect(tree1[0].children.map((c) => c.name)).toEqual([
      '第1章 操作系统概述',
      '第2章 进程与线程',
    ]);
    expect(tree1[0].children[0].children.map((c) => c.name)).toEqual([
      '1.1 基本概念与接口',
      '1.2 操作系统的发展与分类',
    ]);

    // Verify ### 专项挖空 attached to 1.1 (1 passage + 1 concept + 1 explicit = 3 cards), NOT a 4th-level deck!
    const sec11Id = tree1[0].children[0].children[0].id;
    const sec11Cards = batch1.cards.filter((c) => c.deckId === sec11Id);
    expect(sec11Cards.length).toBe(3);
    expect(sec11Cards.some((c) => c.front.includes('def syscall_demo()'))).toBe(true);

    // 2. Import 5-column TSV under existing decks -> reuses 1.1 (flagged in leafDeckIdsToOverwrite) & creates 1.3
    const tsvContent = [
      '#deck: 操作系统 / 第1章 操作系统概述',
      '#front\tback\ttags\tmnemonic\tdeck',
      '什么是原语？\t执行过程不可被中断的内核指令序列\tOS\t一气呵成\t1.1 基本概念与接口',
      '中断处理的硬件阶段做什么？\t保存断点并关中断，转入中断隐指令\tOS\t硬件保现场\t1.3 中断与异常机制',
    ].join('\n');

    const batch2 = planHierarchicalImport({
      items: [{ fileName: 'os-extra.tsv', content: tsvContent, mode: 'tsv' }],
      existingDecks: batch1.allResultDecks,
      mountParentId: null,
      hierarchical: true,
    });

    expect(batch2.createdDeckCount).toBe(1); // Only "1.3 中断与异常机制" is new!
    expect(batch2.reusedDeckCount).toBe(3);  // Reused "操作系统", "第1章", and "1.1"
    expect(batch2.leafDeckIdsToOverwrite).toEqual([sec11Id]);
  });

  it('aggregates 1,500+ cards across 120 nested decks in a single O(D+N) pass matching computeDeckStats identically', () => {
    const now = new Date('2026-12-06T12:00:00Z');
    const nowIso = now.toISOString();
    const db = createEmptyDatabase();

    // Create 10 root subjects x (1 root + 3 chapters + 8 leaf sections) = 120 decks
    for (let r = 0; r < 10; r++) {
      const rootId = `root_${r}`;
      db.decks.push({
        id: rootId,
        name: `学科_${r}`,
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 25,
        dailyReviewLimit: 150,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      for (let c = 0; c < 3; c++) {
        const chId = `ch_${r}_${c}`;
        db.decks.push({
          id: chId,
          name: `第${c + 1}章`,
          parentId: rootId,
          description: '',
          icon: 'Layers',
          accentColor: '#3B82F6',
          dailyNewLimit: 20,
          dailyReviewLimit: 120,
          desiredRetention: 0.9,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      for (let s = 0; s < 8; s++) {
        const chId = `ch_${r}_${s % 3}`;
        db.decks.push({
          id: `sec_${r}_${s}`,
          name: `小节_${r}_${s}`,
          parentId: chId,
          description: '',
          icon: 'Layers',
          accentColor: '#8B5CF6',
          dailyNewLimit: 15,
          dailyReviewLimit: 100,
          desiredRetention: 0.9,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    // Populate 1,500 cards across all 120 decks with mixed FSRS states
    const pastIso = new Date(now.getTime() - 3 * 86_400_000).toISOString();
    const futureIso = new Date(now.getTime() + 5 * 86_400_000).toISOString();
    for (let i = 0; i < 1500; i++) {
      const deck = db.decks[i % db.decks.length];
      const mod = i % 6;
      db.cards.push({
        id: `c_${i}`,
        deckId: deck.id,
        cardType: mod === 5 ? 'passage' : mod % 2 === 0 ? 'cloze' : 'basic',
        title: `卡片_${i}`,
        front: `题干 ${i}`,
        back: `解析 ${i}`,
        tags: ['perf'],
        createdAt: nowIso,
        updatedAt: nowIso,
        fsrs: {
          state:
            mod === 0
              ? 'new'
              : mod === 1
              ? 'learning'
              : mod === 2
              ? 'relearning'
              : 'review',
          stability: mod === 0 ? 0 : mod === 4 ? 32 : 8.5,
          difficulty: 5.2,
          elapsedDays: 3,
          scheduledDays: 6,
          reps: mod === 0 ? 0 : 3,
          lapses: mod === 2 ? 1 : 0,
          due: mod <= 2 ? pastIso : futureIso,
          lastReview: mod === 0 ? null : pastIso,
          mastered: mod === 3,
          suspended: i % 29 === 0,
        },
      });
    }

    // Add today's review logs
    for (let k = 0; k < 40; k++) {
      const card = db.cards[k * 7];
      db.reviewLogs.push({
        id: `log_${k}`,
        cardId: card.id,
        deckId: card.deckId,
        rating: 3,
        stateBefore: k % 2 === 0 ? 'new' : 'review',
        stateAfter: 'review',
        stabilityBefore: 4,
        stabilityAfter: 9,
        difficultyAfter: 5,
        scheduledDays: 7,
        durationMs: 1800,
        reviewedAt: nowIso,
        dateKey: '2026-12-06',
      });
    }

    const t0 = performance.now();
    const snap = computeAllDeckStatsMap(db, now);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(80);
    expect(snap.globalStats).toEqual(computeDeckStats(db, null, now));

    // Spot-check root, chapter, and leaf decks for 100% bit-exact equivalence
    for (const sampleId of ['root_0', 'root_4', 'ch_2_1', 'sec_0_0', 'sec_7_5']) {
      expect(snap.statsByDeckId.get(sampleId)).toEqual(
        computeDeckStats(db, sampleId, now)
      );
    }
  });

  it('applies non-invasive 4-color DOM highlights with prefix/suffix disambiguation, preserves KaTeX, and exports structured .md study notes', () => {
    const now = new Date('2026-12-06T14:00:00Z');
    const pack = parseMarkdownToStudyPack({
      markdown: [
        '# 强化学习笔记测试',
        '',
        '## 1.1 状态转移与无后效性',
        '',
        '第一处关键状态：当前状态决定了未来演化。中间段落包含公式 $\\gamma \\in [0, 1)$ 保持收敛。第二处关键状态：历史轨迹不再提供额外信息。',
      ].join('\n'),
      deckId: 'd_rl',
      now,
    });

    const sec = pack.document.sections[0];
    const passageCard = pack.generatedCards.find((c) => c.cardType === 'passage')!;
    expect(passageCard.sourceDocId).toBe(pack.document.id);
    expect(passageCard.sourceSectionId).toBe(sec.id);

    // Also verify legacy fallback when sourceSectionId is absent
    const legacyCard = { ...passageCard, sourceSectionId: undefined };
    const resolved = resolveLinkedSectionForCard(
      { documents: [pack.document] },
      legacyCard
    );
    expect(resolved?.section.id).toBe(sec.id);

    // Render HTML and apply two highlights targeting the SECOND occurrence of "关键状态" + spanning inline KaTeX
    const { html } = renderRichMarkdown(`## ${sec.heading}\n\n${sec.content}`, {
      revealAllCloze: true,
    });
    const host = document.createElement('div');
    host.innerHTML = html;
    const originalCleanHtml = host.innerHTML;

    applyPassageHighlights(host, [
      {
        id: 'hl_second',
        quote: '关键状态：历史轨迹',
        prefix: '第二处',
        suffix: '不再提供',
        color: 'amber',
        note: '注意与第一处区分：$P(S_{t+1}|S_t)$',
      },
      {
        id: 'hl_math',
        quote: '包含公式',
        color: 'sky',
      },
    ]);

    const marks = host.querySelectorAll('mark[data-hl-id]');
    expect(marks.length).toBe(2);
    const amberMark = host.querySelector('mark[data-hl-id="hl_second"]')!;
    expect(amberMark.getAttribute('data-hl-color')).toBe('amber');
    expect(amberMark.textContent).toBe('关键状态：历史轨迹');
    expect(host.querySelector('.dmplan-hl-note-dot')?.getAttribute('data-hl-id')).toBe(
      'hl_second'
    );
    // KaTeX structure remains intact
    expect(host.querySelector('.katex')).toBeTruthy();

    // Unwrapping restores exact original DOM structure
    unwrapExistingHighlights(host);
    expect(host.querySelectorAll('mark[data-hl-id]').length).toBe(0);
    expect(host.innerHTML).toBe(originalCleanHtml);

    // Export whole-book + section notes + highlights to Markdown
    pack.document.docNote = '全书脉络：从 MDP 到贝尔曼不动点。';
    sec.note = '随章推导：$V^\\pi(s) = \\mathbb{E}[G_t | S_t = s]$';
    sec.highlights = [
      {
        id: 'hl_second',
        quote: '关键状态：历史轨迹',
        color: 'rose',
        note: '无后效性核心判据',
      },
    ];
    const exportedMd = exportDocumentNotesToMarkdown(pack.document, now);
    expect(exportedMd).toContain('# 《强化学习笔记测试》精读笔记');
    expect(exportedMd).toContain('## 全书总结与核心脉络');
    expect(exportedMd).toContain('全书脉络：从 MDP 到贝尔曼不动点。');
    expect(exportedMd).toContain('### 随章推导笔记');
    expect(exportedMd).toContain('V^\\pi(s)');
    expect(exportedMd).toContain('🔴 易错');
    expect(exportedMd).toContain('> 关键状态：历史轨迹');
    expect(exportedMd).toContain('**想法**：无后效性核心判据');
  });

  it('parses MDX, EPUB archives (with cover & chapter images), and PDF binaries offline', async () => {
    // 1. MDX parsing: converts JSX Callouts/Cards, strips ESM imports/exports, preserves fenced JSX code blocks
    const rawMdx = [
      '---',
      'title: 贝尔曼算子与收敛性讲义',
      'author: Richard Sutton',
      'deck: 强化学习 / 算子理论',
      '---',
      "import { Callout, Card } from '@/components/docs';",
      'export const metadata = { readingTime: 12 };',
      '',
      '{/* 顶部内部注释应被剥离 */}',
      '',
      '## 1. 压缩映射定理',
      '',
      '<Callout type="warning" title="折扣因子边界">',
      '仅当折扣因子满足 $\\gamma \\in [0, 1)$ 时，$\\mathcal{T}^\\pi$ 在无穷范数下构成严格压缩映射。',
      '</Callout>',
      '',
      '<Card title="不动点唯一性">',
      '- **巴拿赫不动点定理**：完备度量空间上的压缩映射必存在唯一不动点。',
      '</Card>',
      '',
      '```tsx',
      "import React from 'react';",
      'export const Demo = () => <Callout>代码块内原样保留</Callout>;',
      '```',
    ].join('\n');

    const mdxNorm = normalizeMdxToMarkdown(rawMdx, 'bellman.mdx');
    expect(mdxNorm.title).toBe('贝尔曼算子与收敛性讲义');
    expect(mdxNorm.author).toBe('Richard Sutton');
    expect(mdxNorm.markdown).not.toContain('export const metadata');
    expect(mdxNorm.markdown).not.toContain('顶部内部注释应被剥离');
    expect(mdxNorm.markdown).toContain('> [!WARNING] **折扣因子边界**');
    expect(mdxNorm.markdown).toContain('### 不动点唯一性');
    expect(mdxNorm.markdown).toContain('export const Demo = () => <Callout>代码块内原样保留</Callout>;');

    const mdxPack = parseMarkdownToStudyPack({
      markdown: rawMdx,
      fileName: 'bellman.mdx',
      deckId: 'd_rl',
    });
    expect(mdxPack.document.format).toBe('mdx');
    expect(mdxPack.document.author).toBe('Richard Sutton');
    expect(mdxPack.declaredDeckPath).toBe('强化学习 / 算子理论');

    // 2. EPUB ZIP archive parsing: container.xml -> content.opf -> toc.ncx -> cover.svg + XHTML chapters
    const coverSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 160"><rect width="120" height="160" fill="#223859"/></svg>';
    const epubZip = zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>
         <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
           <rootfiles>
             <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
           </rootfiles>
         </container>`
      ),
      'OEBPS/content.opf': strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>
         <package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">
           <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
             <dc:title>堂吉诃德典藏本</dc:title>
             <dc:creator>塞万提斯</dc:creator>
             <meta name="cover" content="cover-img"/>
           </metadata>
           <manifest>
             <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
             <item id="cover-img" href="images/cover.svg" media-type="image/svg+xml"/>
             <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
             <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
           </manifest>
           <spine toc="ncx">
             <itemref idref="ch1"/>
             <itemref idref="ch2"/>
           </spine>
         </package>`
      ),
      'OEBPS/toc.ncx': strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>
         <ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
           <navMap>
             <navPoint id="np1" playOrder="1">
               <navLabel><text>第一章 游侠骑士的启程</text></navLabel>
               <content src="text/ch1.xhtml"/>
             </navPoint>
             <navPoint id="np2" playOrder="2">
               <navLabel><text>第二章 风车巨人之战</text></navLabel>
               <content src="text/ch2.xhtml"/>
             </navPoint>
           </navMap>
         </ncx>`
      ),
      'OEBPS/images/cover.svg': strToU8(coverSvg),
      'OEBPS/text/ch1.xhtml': strToU8(
        `<html xmlns="http://www.w3.org/1999/xhtml"><body>
           <h1>第一章 游侠骑士的启程</h1>
           <p>在拉曼恰的一个村子里，住着一位<strong>热爱骑士小说</strong>的乡绅。</p>
           <img src="../images/cover.svg" alt="骑士插图"/>
         </body></html>`
      ),
      'OEBPS/text/ch2.xhtml': strToU8(
        `<html xmlns="http://www.w3.org/1999/xhtml"><body>
           <h2>风车与理想</h2>
           <p>原野上矗立着三十多架风车，桑丘连忙提醒主人那只是风车。</p>
         </body></html>`
      ),
    });

    const parsedEpub = await parseEpubBytesToBook(epubZip, 'don-quixote.epub');
    expect(parsedEpub.format).toBe('epub');
    expect(parsedEpub.title).toBe('堂吉诃德典藏本');
    expect(parsedEpub.author).toBe('塞万提斯');
    expect(parsedEpub.coverImageUri).toMatch(/^dmplan-media:\/\/[a-f0-9]+\.svg$/);
    expect(parsedEpub.markdown).toContain('## 第一章 游侠骑士的启程');
    expect(parsedEpub.markdown).toContain('**热爱骑士小说**');
    expect(parsedEpub.markdown).toContain('![骑士插图](dmplan-media://');
    expect(parsedEpub.markdown).toContain('## 第二章 风车巨人之战');

    // 3. PDF binary persistence & page marker extraction
    const minimalPdfBytes = strToU8('%PDF-1.7\n1 0 obj<< /Type /Catalog >>endobj\n%%EOF');
    const parsedPdf = await parsePdfBytesToBook(minimalPdfBytes, 'convex-optimization.pdf');
    expect(parsedPdf.format).toBe('pdf');
    expect(parsedPdf.title).toBe('convex-optimization');
    expect(parsedPdf.sourceMediaUri).toMatch(/^dmplan-media:\/\/[a-f0-9]+\.pdf$/);
    expect(extractPdfPageMarker(parsedPdf.markdown)).toBe(1);
    const loadedPdfBytes = await loadMediaBytes(parsedPdf.sourceMediaUri!);
    expect(loadedPdfBytes).not.toBeNull();
    expect(loadedPdfBytes!.length).toBe(minimalPdfBytes.length);
  });

  it('supports up to 500 MB PDFs via 8 MB chunked streaming IPC and rejects >500 MB upfront without reading ArrayBuffer', async () => {
    expect(MAX_PDF_MEDIA_BYTES).toBe(500 * 1024 * 1024);
    expect(MEDIA_STREAM_CHUNK_BYTES).toBe(8 * 1024 * 1024);

    // 1. Upfront > 500 MB guard rejects immediately before reading Blob.arrayBuffer()
    const arrayBufferSpy = vi.fn(() => Promise.reject(new Error('should not allocate arrayBuffer')));
    const oversizedBlob = {
      size: MAX_PDF_MEDIA_BYTES + 1,
      type: 'application/pdf',
      arrayBuffer: arrayBufferSpy,
      slice: () => new Blob([]),
    } as unknown as Blob;

    await expect(storeMediaBlob(oversizedBlob, 'huge-600mb.pdf')).rejects.toThrow(
      '单个 PDF 文件不能超过 500 MB'
    );
    expect(arrayBufferSpy).not.toHaveBeenCalled();

    // 2. Multi-chunk (> 8 MB) PDF upload & chunked read round-trip across Desktop IPC
    const totalLen = MEDIA_STREAM_CHUNK_BYTES + 131072; // 8.125 MB -> 2 chunks
    const syntheticPdf = new Uint8Array(totalLen);
    const header = strToU8('%PDF-1.7\n');
    const trailer = strToU8('\n%%EOF');
    syntheticPdf.set(header, 0);
    for (let i = header.length; i < totalLen - trailer.length; i += 4096) {
      syntheticPdf[i] = (i >> 12) & 0xff;
    }
    syntheticPdf.set(trailer, totalLen - trailer.length);

    const uploadedChunks: Uint8Array[] = [];
    let storedRaw: Uint8Array | null = null;
    const mockMediaId = '0123456789abcdef0123456789abcdef.pdf';
    let chunkReadCalls = 0;

    const prevApi = window.dmplanAPI;
    window.dmplanAPI = {
      getPlatformInfo: async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\mock',
        storeFilePath: 'C:\\mock\\store.json',
        appVersion: '1.0.7',
        isElectron: false,
      }),
      loadDatabase: async () => null,
      saveDatabase: async () => ({ ok: true, path: 'C:\\mock\\store.json' }),
      openDataFolder: async () => 'C:\\mock',
      exportFile: async () => ({ canceled: true }),
      importFile: async () => ({ canceled: true, files: [] }),
      beginMediaUpload: async (req) => {
        expect(req.expectedBytes).toBe(totalLen);
        expect(req.mimeType).toBe('application/pdf');
        uploadedChunks.length = 0;
        return { uploadId: 'up_test_1', mimeType: 'application/pdf' };
      },
      appendMediaChunk: async (req) => {
        expect(req.uploadId).toBe('up_test_1');
        const part = base64ToUint8(req.chunkBase64);
        uploadedChunks.push(part);
        const writtenBytes = uploadedChunks.reduce((s, c) => s + c.length, 0);
        return { writtenBytes };
      },
      commitMediaUpload: async (uploadId) => {
        expect(uploadId).toBe('up_test_1');
        const total = uploadedChunks.reduce((s, c) => s + c.length, 0);
        storedRaw = new Uint8Array(total);
        let pos = 0;
        for (const c of uploadedChunks) {
          storedRaw.set(c, pos);
          pos += c.length;
        }
        return {
          mediaId: mockMediaId,
          uri: `dmplan-media://${mockMediaId}`,
          mimeType: 'application/pdf',
        };
      },
      getMediaMeta: async (mediaId) => ({
        found: mediaId === mockMediaId && storedRaw !== null,
        mediaId,
        mimeType: 'application/pdf',
        size: storedRaw ? storedRaw.length : 0,
      }),
      loadMediaChunk: async ({ mediaId, offset, length }) => {
        chunkReadCalls += 1;
        if (mediaId !== mockMediaId || !storedRaw) {
          return { found: false, mediaId, totalSize: 0, offset };
        }
        const sub = storedRaw.subarray(offset, Math.min(storedRaw.length, offset + length));
        let bin = '';
        for (let i = 0; i < sub.length; i += 0x8000) {
          bin += String.fromCharCode(...sub.subarray(i, i + 0x8000));
        }
        return {
          found: true,
          mediaId,
          mimeType: 'application/pdf',
          totalSize: storedRaw.length,
          offset,
          chunkBase64: btoa(bin),
        };
      },
    };

    try {
      const pdfBlob = new Blob([syntheticPdf], { type: 'application/pdf' });
      const saved = await storeMediaBlob(pdfBlob, 'os-concepts-500mb-ready.pdf');
      expect(saved.uri).toBe(`dmplan-media://${mockMediaId}`);
      expect(uploadedChunks.length).toBe(2);

      const roundTripped = await loadMediaBytes(saved.uri);
      expect(chunkReadCalls).toBe(2);
      expect(roundTripped).not.toBeNull();
      expect(roundTripped!.length).toBe(totalLen);
      expect(roundTripped![0]).toBe(syntheticPdf[0]);
      expect(roundTripped![MEDIA_STREAM_CHUNK_BYTES + 4096]).toBe(
        syntheticPdf[MEDIA_STREAM_CHUNK_BYTES + 4096]
      );
      expect(roundTripped![totalLen - 1]).toBe(syntheticPdf[totalLen - 1]);
    } finally {
      window.dmplanAPI = prevApi;
    }
  });

  it('prevents 0-card empty PDF decks from inflating daily new-card quota (60 stays 60), decouples pure-reading imports from decks, prunes legacy auto-created empty book decks, and caches 256 KB PDF range blocks', async () => {
    const now = new Date('2026-12-07T09:00:00Z');
    const nowIso = now.toISOString();
    const db = createEmptyDatabase();

    // 3 real card decks (dailyNewLimit = 20 each, 50 new cards each) -> expected actionable new = 60
    for (const [id, name] of [
      ['d_os', '操作系统'],
      ['d_coa', '计算机组成原理'],
      ['d_dm', '离散数学'],
    ] as const) {
      db.decks.push({
        id,
        name,
        parentId: null,
        description: '结构化导入知识牌组',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      for (let i = 0; i < 50; i++) {
        db.cards.push({
          id: `${id}_c_${i}`,
          deckId: id,
          cardType: 'basic',
          front: `${name} 问题 ${i}`,
          back: `答案 ${i}`,
          tags: [],
          createdAt: nowIso,
          updatedAt: nowIso,
          fsrs: createInitialFSRSState(now),
        });
      }
    }

    // Add 2 empty 0-card decks with dailyNewLimit = 20 each (simulating pre-fix PDF book decks)
    db.decks.push(
      {
        id: 'd_pdf_nlp',
        name: '深度学习进阶：自然语言处理',
        parentId: null,
        description: '由文档《深度学习进阶：自然语言处理》自动创建的知识牌组',
        icon: 'Layers',
        accentColor: '#3B82F6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_manual_empty',
        name: '用户手动预建空牌组',
        parentId: null,
        description: '自定义空牌组',
        icon: 'Layers',
        accentColor: '#F59E0B',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      }
    );

    // 1. Even before migration, global newAvailableCount & buildStudyQueue strictly cap per root deck (20+20+20+0+0 = 60, NEVER 80 or 100!)
    const snap = computeAllDeckStatsMap(db, now);
    expect(snap.globalStats.newAvailableCount).toBe(60);
    expect(computeDeckStats(db, null, now).newAvailableCount).toBe(60);
    const smartQueue = buildStudyQueue(db, null, 'smart', now);
    expect(smartQueue.length).toBe(60);

    // 2. Startup migration prunes legacy 0-card "由文档《...》自动创建的知识牌组" while preserving manual empty decks & books
    db.documents.push({
      id: 'doc_nlp',
      title: '深度学习进阶：自然语言处理',
      deckId: 'd_pdf_nlp',
      format: 'pdf',
      markdown: '# 深度学习进阶\n\n## 第 1 页\n\n正文',
      sections: [
        {
          id: 's_1',
          heading: '第 1 页',
          level: 2,
          content: '正文',
          completed: false,
          highlights: [],
        },
      ],
      lastSectionId: 's_1',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const migrated = migrateDatabaseIfNeeded(db);
    expect(migrated.decks.some((d) => d.id === 'd_pdf_nlp')).toBe(false);
    expect(migrated.decks.some((d) => d.id === 'd_manual_empty')).toBe(true);
    expect(migrated.documents.find((d) => d.id === 'doc_nlp')?.deckId).toBe('');

    // 3. Pure-reading bookshelf import (`createReviewDecks: false`) creates 0 decks & 0 cards even with C++ `{{1, 2}}` braces
    const pureReadingPlan = planHierarchicalImport({
      items: [
        {
          fileName: 'cpp-primer.pdf',
          content: '# C++ Primer Plus\n\n## 第 1 章\n\n数组初始化语法 int a[2][2] = {{1, 2}, {3, 4}}; 仅用于精读不生成卡片。',
          mode: 'markdown',
          bookMeta: { format: 'pdf', preferredPdfMode: 'canvas' },
        },
      ],
      existingDecks: migrated.decks,
      mountParentId: null,
      hierarchical: false,
      generatePassageCards: false,
      generateConceptCards: false,
      createReviewDecks: false,
      now,
    });
    expect(pureReadingPlan.createdDecks.length).toBe(0);
    expect(pureReadingPlan.cards.length).toBe(0);
    expect(pureReadingPlan.documents.length).toBe(1);
    expect(pureReadingPlan.documents[0].deckId).toBe('');

    // 4. Verify 256 KB aligned PDF range loader LRU cache avoids duplicate IPC reads
    const mockFileSize = PDF_RANGE_CHUNK_BYTES * 3;
    const rawFile = new Uint8Array(mockFileSize);
    for (let i = 0; i < mockFileSize; i++) rawFile[i] = i & 0xff;
    let ipcChunkReads = 0;
    const mockDesktop = {
      loadMediaChunk: async ({ offset, length }: { offset: number; length: number }) => {
        ipcChunkReads += 1;
        const sub = rawFile.subarray(offset, Math.min(rawFile.length, offset + length));
        let bin = '';
        for (let i = 0; i < sub.length; i += 0x8000) {
          bin += String.fromCharCode(...sub.subarray(i, i + 0x8000));
        }
        return {
          found: true,
          mediaId: 'abcd1234abcd1234abcd1234abcd1234.pdf',
          totalSize: mockFileSize,
          offset,
          chunkBase64: btoa(bin),
        };
      },
    } as unknown as Parameters<typeof readDesktopPdfRange>[0];

    const slice1 = await readDesktopPdfRange(
      mockDesktop,
      'abcd1234abcd1234abcd1234abcd1234.pdf',
      100,
      4100,
      mockFileSize
    );
    expect(slice1?.length).toBe(4000);
    expect(slice1?.[0]).toBe(rawFile[100]);
    expect(ipcChunkReads).toBe(1);

    // Second read inside the same 256 KB aligned block hits LRU cache with 0 extra IPC calls!
    const slice2 = await readDesktopPdfRange(
      mockDesktop,
      'abcd1234abcd1234abcd1234abcd1234.pdf',
      8192,
      12288,
      mockFileSize
    );
    expect(slice2?.length).toBe(4096);
    expect(slice2?.[0]).toBe(rawFile[8192]);
    expect(ipcChunkReads).toBe(1);
  });

  it('sanitizes unmapped CID subset font garbage (e.g. "第 3 页 හංෲ...n"), recovers Latin-1 CJK mojibake, and cleans legacy PDF books on database load', () => {
    // 1. Detects unmapped Identity-H CID subset glyph garbage while preserving real Chinese + English + Greek math
    expect(isGarbledPdfTextFragment('හංෲ\u115f\u0dca\u0d9en')).toBe(true);
    expect(isGarbledPdfTextFragment('**[第 3 页]**\n\nහංෲ\u115f\u0dca\u0d9en')).toBe(true);
    expect(
      isGarbledPdfTextFragment('交叉熵损失 L = -∑ t_k log y_k，其中 θ ∈ ℝ^d 为词向量参数。')
    ).toBe(false);

    // 2. Strips both garbled paragraphs and orphan `**[第 N 页]**` headers while retaining `<!-- dmplan-pdf-page: N -->`
    const cleaned = sanitizePdfExtractedText(
      '<!-- dmplan-pdf-page: 1 -->\n\n**[第 3 页]**\n\nහංෲ\u115f\u0dca\u0d9en'
    );
    expect(cleaned).toBe('<!-- dmplan-pdf-page: 1 -->');
    expect(cleaned).not.toContain('第 3 页');
    expect(cleaned).not.toContain('හංෲ');

    // 3. Recovers UTF-8 CJK bookmark titles stuffed byte-for-byte into Latin-1 strings
    const utf8Bytes = new TextEncoder().encode('第1章 神经网络的复习');
    const latin1Stuffed = Array.from(utf8Bytes, (b) => String.fromCharCode(b)).join('');
    expect(decodePdfPossibleMojibake(latin1Stuffed)).toBe('第1章 神经网络的复习');

    // 4. Automatically cleans already-imported legacy PDF books during `migrateDatabaseIfNeeded`
    const nowIso = '2026-12-07T10:00:00Z';
    const rawDb = createEmptyDatabase();
    rawDb.documents = [
      {
        id: 'doc_nlp_legacy',
        title: '深度学习进阶：自然语言处理 (斋藤康毅)',
        deckId: '',
        format: 'pdf',
        sourceFileName: 'deep-learning-nlp.pdf',
        pageCount: 320,
        markdown:
          '# 深度学习进阶：自然语言处理 (斋藤康毅)\n\n## 前言与导读 (第 1–3 页)\n\n<!-- dmplan-pdf-page: 1 -->\n\n**[第 3 页]**\n\nහංෲ\u115f\u0dca\u0d9en',
        sections: [
          {
            id: 'sec_front',
            heading: '前言与导读 (第 1–3 页)',
            level: 2,
            content: '<!-- dmplan-pdf-page: 1 -->\n\n**[第 3 页]**\n\nහංෲ\u115f\u0dca\u0d9en',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_copyright',
            heading: '版权声明',
            level: 2,
            content: '<!-- dmplan-pdf-page: 4 -->\n\n> 本节位于第 4–5 页，请在上方「原版页面画布」视图中直接翻阅高清原页。',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_ch1',
            heading: latin1Stuffed,
            level: 2,
            content: '<!-- dmplan-pdf-page: 12 -->\n\n> 本节位于第 12–45 页，请在上方「原版页面画布」视图中直接翻阅高清原页。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_front',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const migrated = migrateDatabaseIfNeeded(rawDb);
    const cleanedDoc = migrated.documents[0];
    expect(cleanedDoc.sections[0].content).not.toContain('හංෲ');
    expect(cleanedDoc.markdown).not.toContain('හංෲ');
    expect(extractPdfPageMarker(cleanedDoc.sections[0].content)).toBe(1);
    expect(cleanedDoc.sections[2].heading).toBe('第1章 神经网络的复习');

    const preview = buildCleanDocumentSummaryPreview(cleanedDoc);
    expect(preview).not.toContain('හංෲ');
    expect(preview).toContain('版权声明');
    expect(preview).toContain('第1章 神经网络的复习');
  });

  it('preserves same-page parent/child PDF bookmarks (e.g. 第1章 & 1.1 on p.24), escapes Python # comments from splitting chapters, and folds legacy bogus # sections back losslessly', async () => {
    // 1. Mock PDF outline tree matching O'Reilly textbooks (`第1章` and `1.1` sharing startPage = 24)
    const mockPdfDoc = {
      getOutline: async () => [
        { title: '前言', dest: [{ pageIdx: 15 }], items: [] },
        {
          title: '第1章　神经网络的复习',
          dest: [{ pageIdx: 23 }],
          items: [
            {
              title: '1.1　数学和Python的复习',
              dest: [{ pageIdx: 23 }],
              items: [{ title: '1.1.1 向量和矩阵', dest: [{ pageIdx: 23 }], items: [] }],
            },
            { title: '1.2　神经网络的推理', dest: [{ pageIdx: 30 }], items: [] },
          ],
        },
        {
          title: '第2章　自然语言和单词的分布式表示',
          dest: [{ pageIdx: 79 }],
          items: [{ title: '2.1　什么是自然语言处理', dest: [{ pageIdx: 79 }], items: [] }],
        },
      ],
      getPageIndex: async (ref: { pageIdx: number }) => ref.pageIdx,
    };

    const chapters = await collectOutlineChaptersFromPdfDoc(mockPdfDoc, 427);
    expect(chapters.map((c) => [c.title, c.startPage, c.level])).toEqual([
      ['前言与导读 (第 1–15 页)', 1, 2],
      ['前言', 16, 2],
      ['第1章 神经网络的复习', 24, 2],
      ['1.1 数学和Python的复习', 24, 3],
      ['1.2 神经网络的推理', 31, 3],
      ['第2章 自然语言和单词的分布式表示', 80, 2],
      ['2.1 什么是自然语言处理', 80, 3],
    ]);

    // 2. Escaping Python `# comment` lines inside PDF body prevents `parseMarkdownToStudyPack` from creating fake [L1] chapters
    const pdfExtractedPageText = escapeMarkdownHeadingsInPdfBody(
      [
        'import numpy as np',
        '# 矩阵乘积',
        '>>> A = np.array([[1, 2], [3, 4]])',
        '# 初始化权重和偏置',
        'W1 = np.random.randn(I, H)',
      ].join('\n\n')
    );
    const pdfMd = [
      '# 深度学习进阶：自然语言处理',
      '## 第1章 神经网络的复习\n\n<!-- dmplan-pdf-page: 24 -->\n\n> 本章起始于第 24 页。',
      `### 1.1 数学和Python的复习\n\n<!-- dmplan-pdf-page: 24 -->\n\n${pdfExtractedPageText}`,
      '### 1.2 神经网络的推理\n\n<!-- dmplan-pdf-page: 31 -->\n\n正向传播推导。',
    ].join('\n\n');

    const packed = parseMarkdownToStudyPack({
      markdown: pdfMd,
      fileName: 'deep-learning-nlp.pdf',
      deckId: '',
      generatePassageCards: false,
      generateConceptCards: false,
    });
    expect(packed.document.sections.map((s) => [s.heading, s.level])).toEqual([
      ['第1章 神经网络的复习', 2],
      ['1.1 数学和Python的复习', 3],
      ['1.2 神经网络的推理', 3],
    ]);

    // 3. Already-imported legacy PDF with bogus marker-less [L1] Python-comment sections folds them back losslessly on load
    const nowIso = '2026-12-07T12:00:00Z';
    const legacyDb = createEmptyDatabase();
    legacyDb.documents = [
      {
        id: 'doc_nlp_broken',
        title: '深度学习进阶：自然语言处理',
        deckId: '',
        format: 'pdf',
        sourceFileName: 'deep-learning-nlp.pdf',
        pageCount: 427,
        markdown: '# 深度学习进阶：自然语言处理',
        sections: [
          {
            id: 'sec_ch1',
            heading: '第1章 神经网络的复习',
            level: 2,
            content: '<!-- dmplan-pdf-page: 24 -->\n\n1.1 向量与矩阵运算基础。',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_bogus_matmul',
            heading: '矩阵乘积>>> A = np.array([[1, 2], [3, 4]])',
            level: 1,
            content: 'np.dot(A, B) 计算结果。',
            note: '注意 np.dot 的维度匹配规则',
            completed: false,
            highlights: [
              {
                id: 'hl_1',
                quote: 'np.dot(A, B)',
                color: 'emerald',
                sectionId: 'sec_bogus_matmul',
                createdAt: nowIso,
              },
            ],
          },
          {
            id: 'sec_1_2',
            heading: '1.2 神经网络的推理',
            level: 2,
            content: '<!-- dmplan-pdf-page: 31 -->\n\n全连接层推理公式。',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_bogus_init',
            heading: '初始化权重和偏置W1 = np.random.randn(I, H)',
            level: 1,
            content: 'b1 = np.zeros(H)',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_bogus_matmul',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const migrated = migrateDatabaseIfNeeded(legacyDb);
    const healedDoc = migrated.documents[0];
    expect(healedDoc.sections.map((s) => [s.heading, s.level])).toEqual([
      ['第1章 神经网络的复习', 2],
      ['1.2 神经网络的推理', 3],
    ]);
    expect(healedDoc.lastSectionId).toBe('sec_ch1');
    expect(healedDoc.sections[0].note).toContain('注意 np.dot 的维度匹配规则');
    expect(healedDoc.sections[0].highlights?.length).toBe(1);
    expect(healedDoc.sections[0].highlights?.[0].sectionId).toBe('sec_ch1');
  });

  it('rejects printer-spooler PDF /Info metadata ("Microsoft Word - titlepage.doc", "user"), extracts clean title & author from watermarked filenames, and skips cover OCR fragments in preview', () => {
    // 1. Spooler title, Calibre/GitBook TOC title, CJK-filename priority & OS account author rejection
    expect(isJunkPdfMetadataTitle('Microsoft Word - titlepage.doc')).toBe(true);
    expect(isJunkPdfMetadataTitle('Table of Contents')).toBe(true);
    expect(isJunkPdfMetadataTitle('Contents')).toBe(true);
    expect(isJunkPdfMetadataTitle('SUMMARY')).toBe(true);
    expect(isJunkPdfMetadataTitle('cover.indd')).toBe(true);
    expect(isJunkPdfMetadataTitle('C:\\Documents and Settings\\user\\book.doc')).toBe(true);
    expect(isJunkPdfMetadataTitle('C++ Primer Plus 第6版 中文版')).toBe(false);

    expect(
      shouldPreferFilenameTitleOverPdfMeta(
        '利用Python进行数据分析 原书第2版',
        'Python for Data Analysis'
      )
    ).toBe(true);
    expect(
      shouldPreferFilenameTitleOverPdfMeta(
        'C++ Primer Plus：中文版（第六版）',
        'C++ Primer Plus 第6版 中文版'
      )
    ).toBe(false);

    expect(isJunkPdfMetadataAuthor('user')).toBe(true);
    expect(isJunkPdfMetadataAuthor('Administrator')).toBe(true);
    expect(isJunkPdfMetadataAuthor('Microsoft Office User')).toBe(true);
    expect(isJunkPdfMetadataAuthor('侯捷')).toBe(false);
    expect(isJunkPdfMetadataAuthor('（美）普拉达著')).toBe(false);

    // 2. Clean title & author extraction from mirror-watermarked filenames (preserving edition markers)
    expect(
      parseCleanBookFilenameMeta(
        'STL源码剖析 (侯捷) (z-library.sk, 1lib.sk, z-lib.sk).pdf',
        { isFileName: true, extractAuthor: true }
      )
    ).toEqual({
      title: 'STL源码剖析',
      author: '侯捷',
      hadMirrorWatermark: true,
    });

    expect(
      parseCleanBookFilenameMeta(
        'C++ Primer Plus：中文版（第六版） (Stephen Prata) (z-library.sk, 1lib.sk, z-lib.sk).pdf',
        { isFileName: true, extractAuthor: true }
      )
    ).toEqual({
      title: 'C++ Primer Plus：中文版（第六版）',
      author: 'Stephen Prata',
      hadMirrorWatermark: true,
    });

    expect(
      parseCleanBookFilenameMeta('离散数学 (第2版).pdf', {
        isFileName: true,
        extractAuthor: true,
      })
    ).toEqual({
      title: '离散数学 (第2版)',
      author: undefined,
      hadMirrorWatermark: false,
    });

    // 3. Automatic migration healing of already-imported `STL源码剖析` + skipping `封面`/`扉頁` OCR fragments in preview
    const nowIso = '2026-12-07T14:55:00Z';
    const rawDb = createEmptyDatabase();
    rawDb.documents = [
      {
        id: 'doc_stl_legacy',
        title: 'Microsoft Word - titlepage.doc',
        author: 'user',
        deckId: '',
        format: 'pdf',
        sourceFileName: 'STL源码剖析 (侯捷) (z-library.sk, 1lib.sk, z-lib.sk).pdf',
        pageCount: 512,
        markdown: '# Microsoft Word - titlepage.doc',
        sections: [
          {
            id: 'sec_cover',
            heading: '封面',
            level: 2,
            content:
              '<!-- dmplan-pdf-page: 1 -->\n\n庖ᵀ 解牛 恢恢乎游刃有餘 碁峰腦圖書資料股份有限公司 源碼剖析侯捷碁峰',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_titlepage',
            heading: '扉頁',
            level: 2,
            content: '<!-- dmplan-pdf-page: 2 -->\n\nThe Annotated STL Source using SGI STL',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_preface',
            heading: '庖丁解牛（侯捷自序）',
            level: 2,
            content:
              '<!-- dmplan-pdf-page: 6 -->\n\n源码之前，了无秘密。深入剖析 SGI STL 空间配置器、迭代器、容器与泛型算法的设计哲学。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_cover',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const migrated = migrateDatabaseIfNeeded(rawDb);
    const healedStl = migrated.documents[0];
    expect(healedStl.title).toBe('STL源码剖析');
    expect(healedStl.author).toBe('侯捷');
    expect(healedStl.markdown.startsWith('# STL源码剖析')).toBe(true);

    const summary = buildCleanDocumentSummaryPreview(healedStl);
    expect(summary).toContain('源码之前，了无秘密');
    expect(summary).not.toContain('碁峰腦圖書資料股份有限公司');

    // 4. Automatic migration healing of Calibre PDF (`Title: "Table of Contents"`, synthetic `前言与导读 (第 1–2 页)`)
    const pyDb = createEmptyDatabase();
    pyDb.documents = [
      {
        id: 'doc_py_data',
        title: 'Table of Contents',
        author: 'Wes McKinney',
        deckId: '',
        format: 'pdf',
        sourceFileName:
          '利用Python进行数据分析 原书第2版 (Wes McKinney) (z-library.sk, 1lib.sk, z-lib.sk).pdf',
        pageCount: 540,
        markdown: '# Table of Contents',
        sections: [
          {
            id: 'sec_py_front',
            heading: '前言与导读 (第 1–2 页)',
            level: 2,
            content:
              '<!-- dmplan-pdf-page: 1 -->\n\npowered by Wes McKinney DATA WRANGLING WITH PANDAS 1.1 1.2 1.3',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_py_ch1',
            heading: '第01章 准备工作',
            level: 2,
            content:
              '<!-- dmplan-pdf-page: 3 -->\n\n本书讲的是利用 Python 进行数据控制、处理、整理、分析等方面的具体细节和基本要点。',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_py_ch2',
            heading: '第02章 Python语法基础',
            level: 2,
            content: '<!-- dmplan-pdf-page: 13 -->\n\nIPython 与 Jupyter Notebooks 基础交互。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_py_front',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    const migratedPy = migrateDatabaseIfNeeded(pyDb).documents[0];
    expect(migratedPy.title).toBe('利用Python进行数据分析 原书第2版');
    expect(migratedPy.author).toBe('Wes McKinney');
    const pySummary = buildCleanDocumentSummaryPreview(migratedPy);
    expect(pySummary).toContain('本书讲的是利用 Python 进行数据控制');
    expect(pySummary).not.toContain('powered by Wes McKinney');
  });

  it('computes 2-page PDF spreads accurately across default 1-2 pairing and cover-solo odd-even offset (e.g. CET-6 Page 12 + Page 13 side-by-side)', () => {
    // Default 1-2 pairing (`coverSolo = false`): [1,2], [3,4], ..., [11,12], [13,14], [15]
    expect(computePdfSpreadPages(1, 15, false)).toEqual([1, 2]);
    expect(computePdfSpreadPages(2, 15, false)).toEqual([1, 2]);
    expect(computePdfSpreadPages(11, 15, false)).toEqual([11, 12]);
    expect(computePdfSpreadPages(12, 15, false)).toEqual([11, 12]);
    expect(computePdfSpreadPages(15, 15, false)).toEqual([15]);

    // Odd-even offset / cover-solo (`coverSolo = true`): [1], [2,3], ..., [12,13], [14,15]
    // Lets exam Page 12 (`Passage Two`) and Page 13 (questions) display side-by-side in one click!
    expect(computePdfSpreadPages(1, 15, true)).toEqual([1]);
    expect(computePdfSpreadPages(2, 15, true)).toEqual([2, 3]);
    expect(computePdfSpreadPages(3, 15, true)).toEqual([2, 3]);
    expect(computePdfSpreadPages(12, 15, true)).toEqual([12, 13]);
    expect(computePdfSpreadPages(13, 15, true)).toEqual([12, 13]);
    expect(computePdfSpreadPages(15, 15, true)).toEqual([14, 15]);

    // Single-page PDF boundary
    expect(computePdfSpreadPages(1, 1, false)).toEqual([1]);
    expect(computePdfSpreadPages(1, 1, true)).toEqual([1]);
  });

  it('groups empirical recall points by the ACTUAL elapsed interval, not the next scheduledDays assigned after rating', () => {
    const base = Date.parse('2026-12-01T09:00:00Z');
    const at = (days: number) => new Date(base + days * 86_400_000).toISOString();
    const mk = (
      id: string,
      cardId: string,
      days: number,
      rating: 1 | 2 | 3 | 4,
      scheduledDays: number,
      extra: Partial<ReviewLogEntry> = {}
    ): ReviewLogEntry => ({
      id,
      cardId,
      deckId: 'd',
      rating,
      stateBefore: 'review',
      stateAfter: 'review',
      stabilityBefore: 3,
      stabilityAfter: 5,
      difficultyAfter: 5,
      scheduledDays,
      durationMs: 1000,
      reviewedAt: at(days),
      dateKey: at(days).slice(0, 10),
      ...extra,
    });

    const logs: ReviewLogEntry[] = [
      // card A: first exposure, then a 5-day gap -> forgotten (next interval = 1 day)
      mk('a0', 'A', 0, 3, 5, { stateBefore: 'new' }),
      mk('a1', 'A', 5, 1, 1),
      // card B: 5-day gap -> recalled (next interval = 12 days)
      mk('b0', 'B', 0, 3, 5, { stateBefore: 'new' }),
      mk('b1', 'B', 5, 3, 12),
      // same-day consolidation repeat must be ignored
      mk('b2', 'B', 5.01, 3, 12, { isSameDayConsolidation: true }),
      // explicit elapsedDays recorded at rating time wins over the log sequence
      mk('c1', 'C', 20, 4, 30, { elapsedDays: 1 }),
    ];

    const points = computeEmpiricalForgettingPoints(logs);
    const five = points.find((p) => p.dayBucket === 5)!;
    expect(five.sampleCount).toBe(2);
    expect(five.empiricalRetention).toBe(50); // 1 of 2 recalled, NOT 100% by construction
    expect(five.meanElapsedDays).toBe(5);

    const one = points.find((p) => p.dayBucket === 1)!;
    expect(one.sampleCount).toBe(1);
    expect(one.empiricalRetention).toBe(100);

    // Old (buggy) grouping would have put the forgotten review in the 1-day bucket
    // and the recalled one in the 12-day bucket.
    expect(points.find((p) => p.dayBucket === 12)).toBeUndefined();
  });

  it('aligns cross-day due dates to daily rollover hour (04:00), unlocks morning reviews after late-night study, and unifies TodayHub with 14-day forecast', () => {
    const lateNightDec13 = new Date(2026, 11, 13, 22, 30, 0, 0);
    const afterMidnightPreRollover = new Date(2026, 11, 14, 1, 30, 0, 0);
    const morningDec14 = new Date(2026, 11, 14, 8, 0, 0, 0);

    // 01:30 AM before 04:00 rollover belongs to Dec 13's study day
    expect(toStudyDateKey(lateNightDec13, 4)).toBe('2026-12-13');
    expect(toStudyDateKey(afterMidnightPreRollover, 4)).toBe('2026-12-13');
    expect(toStudyDateKey(morningDec14, 4)).toBe('2026-12-14');
    expect(getStudyDayStart(afterMidnightPreRollover, 4)).toEqual(
      new Date(2026, 11, 13, 4, 0, 0, 0)
    );

    // Scheduling a 1-day review at 22:30 on Dec 13 aligns due timestamp to Dec 14 04:00 (not Dec 14 22:30!)
    const initial = createInitialFSRSState(lateNightDec13);
    const sspOut = scheduleSspMmc({
      current: initial,
      rating: 1, // forgotten -> 1 day scheduled interval
      desiredRetention: 0.9,
      now: lateNightDec13,
      rolloverHour: 4,
    });
    expect(sspOut.next.scheduledDays).toBe(1);
    expect(new Date(sspOut.next.due)).toEqual(new Date(2026, 11, 14, 4, 0, 0, 0));

    // Not due yet at 23:55 Dec 13 or 01:30 AM Dec 14 (still Dec 13 study day), due at 08:00 AM Dec 14
    expect(isCardDue(sspOut.next, afterMidnightPreRollover, 4)).toBe(false);
    expect(isCardDue(sspOut.next, morningDec14, 4)).toBe(true);

    // Legacy card previously saved with wall-clock due `Dec 14 22:30` ALSO unlocks at `Dec 14 08:00`!
    const legacyLateDueCard: StudyCard = {
      id: 'legacy_evening',
      deckId: 'd1',
      cardType: 'basic',
      front: 'Legacy Q',
      back: 'Legacy A',
      tags: [],
      createdAt: lateNightDec13.toISOString(),
      updatedAt: lateNightDec13.toISOString(),
      fsrs: {
        ...sspOut.next,
        state: 'review',
        scheduledDays: 1,
        due: new Date(2026, 11, 14, 22, 30, 0, 0).toISOString(),
      },
    };
    expect(isCardDue(legacyLateDueCard.fsrs, morningDec14, 4)).toBe(true);

    // Meanwhile, a 15-minute sub-day FSRS learning step due at 08:15 AM stays locked at 08:00 AM
    const intradayStepState = {
      ...createInitialFSRSState(morningDec14),
      state: 'learning' as const,
      scheduledDays: 0,
      due: new Date(morningDec14.getTime() + 15 * 60_000).toISOString(),
    };
    expect(isCardDue(intradayStepState, morningDec14, 4)).toBe(false);
    expect(
      isCardDue(
        intradayStepState,
        new Date(morningDec14.getTime() + 16 * 60_000),
        4
      )
    ).toBe(true);

    // TodayHub (`computeAllDeckStatsMap`) and StatsView 14-day forecast (`buckets[0]`) agree 1-to-1 at 08:00 AM!
    const db = createEmptyDatabase();
    db.settings.dayRolloverHour = 4;
    db.decks.push({
      id: 'd1',
      name: 'Rollover Deck',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 20,
      dailyReviewLimit: 100,
      desiredRetention: 0.9,
      createdAt: lateNightDec13.toISOString(),
      updatedAt: lateNightDec13.toISOString(),
    });
    db.cards.push(legacyLateDueCard);

    const snapAtMorning = computeAllDeckStatsMap(db, morningDec14);
    const forecastAtMorning = computeReviewForecast(db.cards, 14, morningDec14, 4);
    expect(snapAtMorning.globalStats.dueCount).toBe(1);
    expect(forecastAtMorning[0].shortLabel).toBe('今天');
    expect(forecastAtMorning[0].dueCount).toBe(1);
  });

  it('resumes the original spacing after intervening answers, undo and partial consolidation', () => {
    const now = new Date(2026, 11, 15, 10);
    const db = createSeedDatabase(now);
    const deckId = db.decks[0].id;
    const log = (cardId: string, rating: ReviewLogEntry['rating']): ReviewLogEntry => ({
      ...db.reviewLogs[0],
      id: cardId + rating,
      cardId,
      deckId,
      rating,
      reviewedAt: now.toISOString(),
      dateKey: toStudyDateKey(now),
    });
    const queue = () => buildStudyQueue(db, null, 'smart', now).map((card) => card.id);
    const due = getNextStudyDayStart(now).toISOString();
    db.cards = ['forgot', 'vague', 'a', 'b', 'c', 'd', 'e'].map((id) => ({
      ...db.cards[0], id, deckId,
      fsrs: ['forgot', 'vague'].includes(id)
        ? { ...createInitialFSRSState(now), state: 'learning', scheduledDays: 1, due }
        : createInitialFSRSState(now),
    }));
    db.reviewLogs = [log('forgot', 1), log('vague', 2)];
    expect(queue()).toEqual(['a', 'b', 'forgot', 'c', 'vague', 'd', 'e']);
    db.reviewLogs.push(log('x', 3), log('y', 3));
    expect(queue()).toEqual(['forgot', 'a', 'vague', 'b', 'c', 'd', 'e']);

    const firstPass = { ...log('forgot', 3), isSameDayConsolidation: true };
    db.reviewLogs.push(firstPass);
    expect(queue()).toEqual(['a', 'vague', 'b', 'c', 'd', 'e', 'forgot']);
    db.reviewLogs.pop();
    expect(queue()).toEqual(['forgot', 'a', 'vague', 'b', 'c', 'd', 'e']);
    db.reviewLogs.push(firstPass, { ...log('forgot', 2), isSameDayConsolidation: true });
    expect(queue()).toEqual(['vague', 'a', 'b', 'c', 'forgot', 'd', 'e']);
  });

  it('resumes unfinished consolidations across deck scopes without consuming another review slot', () => {
    const now = new Date(2026, 11, 15, 23, 30);
    const db = createSeedDatabase(now);
    const [root, child, other] = db.decks;
    root.dailyReviewLimit = child.dailyReviewLimit = 2;
    db.settings.dayRolloverHour = 5;
    const future = getNextStudyDayStart(now, 3, 5).toISOString();
    const makeCard = (id: string): StudyCard => ({
      ...db.cards[0],
      id,
      deckId: child.id,
      fsrs: {
        ...createInitialFSRSState(now),
        state: 'relearning',
        scheduledDays: 3,
        due: future,
        lastReview: now.toISOString(),
      },
    });
    const pending = makeCard('pending');
    const paused = makeCard('paused');
    paused.fsrs.suspended = true;
    const mastered = makeCard('mastered');
    mastered.fsrs.mastered = true;
    const due = makeCard('due');
    due.fsrs.due = now.toISOString();
    const excess = { ...due, id: 'over-quota' };
    db.cards = [due, excess, pending, paused, mastered];
    const log = (card: StudyCard, rating: ReviewLogEntry['rating'], repeat = false): ReviewLogEntry => ({
      ...db.reviewLogs[0],
      id: card.id + rating,
      cardId: card.id,
      deckId: card.deckId,
      rating,
      stateBefore: 'review',
      stateAfter: card.fsrs.state,
      reviewedAt: now.toISOString(),
      dateKey: toStudyDateKey(now, 5),
      isSameDayConsolidation: repeat,
    });
    db.reviewLogs = [log(pending, 1), log(pending, 3, true), log(paused, 2, true), log(mastered, 2, true)];

    const beforeRollover = new Date(2026, 11, 16, 4, 59);
    for (const scope of [null, root.id, child.id]) {
      const stats = computeDeckStats(db, scope, beforeRollover);
      expect(stats.studiedTodayReview).toBe(1);
      expect(stats.dueCount).toBe(2);
      for (const mode of ['smart', 'review-only'] as const) {
        const queue = buildStudyQueue(db, scope, mode, beforeRollover);
        expect(queue.map((c) => c.id).sort()).toEqual(['due', 'pending']);
      }
    }
    expect(buildStudyQueue(db, other.id, 'smart', beforeRollover)).toEqual([]);
    expect(buildStudyQueue(db, null, 'new-only', beforeRollover)).toEqual([]);
    expect(buildStudyQueue(db, null, 'smart', getNextStudyDayStart(now, 1, 5))).toEqual([due, excess]);
    const forecast = computeReviewForecast([pending, paused, mastered], 4, beforeRollover, 5, db.reviewLogs);
    expect(forecast.map((day) => day.dueCount)).toEqual([1, 0, 0, 1]);

    root.dailyReviewLimit = 1;
    expect(buildStudyQueue(db, null, 'smart', now)).toEqual([pending]);
    db.reviewLogs.push(log(pending, 4, true));
    expect(buildStudyQueue(db, null, 'smart', now)).toEqual([]);
  });

  it('resumes FSRS consolidation exactly at the learning step, even with no review quota left', () => {
    const now = new Date(2026, 11, 15, 9);
    const db = createSeedDatabase(now);
    db.settings.schedulerAlgorithm = 'fsrs';
    const deck = db.decks[0];
    deck.dailyReviewLimit = 0;
    const fsrs = scheduleFSRS(createInitialFSRSState(now), 2, 0.9, now).next;
    const card = { ...db.cards[0], deckId: deck.id, fsrs };
    db.cards = [card];
    db.reviewLogs = [{
      ...db.reviewLogs[0],
      cardId: card.id,
      deckId: deck.id,
      rating: 2,
      stateBefore: 'new',
      stateAfter: fsrs.state,
      reviewedAt: now.toISOString(),
      dateKey: toStudyDateKey(now),
    }];
    const ready = new Date(fsrs.due);
    const waiting = new Date(ready.getTime() - 1);
    const forecast = (at: Date) => computeReviewForecast(db.cards, 1, at, 4, db.reviewLogs)[0];
    expect(forecast(waiting).dueCount).toBe(0);
    expect(forecast(ready).dueCount).toBe(1);
    expect(buildStudyQueue(db, deck.id, 'smart', waiting)).toEqual([]);
    expect(computeDeckStats(db, null, waiting).dueCount).toBe(0);
    expect(buildStudyQueue(db, deck.id, 'review-only', ready)).toEqual([card]);
    expect(computeDeckStats(db, null, ready).dueCount).toBe(1);
    deck.dailyReviewLimit = 10;
    expect(buildStudyQueue(db, null, 'smart', ready)).toEqual([card]);
    expect(computeDeckStats(db, null, ready).dueCount).toBe(1);
  });

  it('exempts same-day consolidation repeats and deduplicates per-card reviews against dailyReviewLimit', () => {
    const now = new Date(2026, 11, 14, 10, 0, 0, 0);
    const yesterdayRollover = getStudyDayStart(
      new Date(2026, 11, 13, 10, 0, 0, 0),
      4
    );
    const db = createEmptyDatabase();
    db.settings.dayRolloverHour = 4;
    db.decks.push({
      id: 'd1',
      name: 'Quota Deck',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 10,
      dailyReviewLimit: 2, // strict limit of 2 review cards per day
      desiredRetention: 0.9,
      createdAt: yesterdayRollover.toISOString(),
      updatedAt: yesterdayRollover.toISOString(),
    });

    // Card A was already reviewed today (now scheduled for tomorrow), Card B is still due today
    db.cards.push(
      {
        id: 'cardA',
        deckId: 'd1',
        cardType: 'basic',
        front: 'QA',
        back: 'AA',
        tags: [],
        createdAt: yesterdayRollover.toISOString(),
        updatedAt: now.toISOString(),
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'review',
          stability: 4,
          difficulty: 5,
          scheduledDays: 2,
          due: getNextStudyDayStart(now, 2, 4).toISOString(),
        },
      },
      {
        id: 'cardB',
        deckId: 'd1',
        cardType: 'basic',
        front: 'QB',
        back: 'AB',
        tags: [],
        createdAt: yesterdayRollover.toISOString(),
        updatedAt: yesterdayRollover.toISOString(),
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'review',
          stability: 4,
          difficulty: 5,
          scheduledDays: 1,
          due: getStudyDayStart(now, 4).toISOString(),
        },
      }
    );

    // Card A failed first review today, then had 3 same-day consolidation repeats
    const mkLog = (id: string, isSameDayConsolidation: boolean): ReviewLogEntry => ({
      id,
      cardId: 'cardA',
      deckId: 'd1',
      rating: isSameDayConsolidation ? 3 : 1,
      stateBefore: 'review',
      stateAfter: 'review',
      stabilityBefore: 3,
      stabilityAfter: 4,
      difficultyAfter: 5,
      scheduledDays: 1,
      durationMs: 1200,
      reviewedAt: now.toISOString(),
      dateKey: toStudyDateKey(now, 4),
      isSameDayConsolidation,
    });
    db.reviewLogs.push(
      mkLog('l1', false),
      mkLog('l2', true),
      mkLog('l3', true),
      mkLog('l4', true)
    );

    const snap = computeAllDeckStatsMap(db, now);
    // Only 1 unique review card (cardA) consumed quota, NOT 4! Card B remains actionable today!
    expect(snap.globalStats.studiedTodayReview).toBe(1);
    expect(snap.globalStats.dueCount).toBe(1);
    expect(buildStudyQueue(db, 'd1', 'review-only', now).map((c) => c.id)).toEqual([
      'cardB',
    ]);
  });

  it('clears 10-day historical overdue backlog in Vacation Freeze without shifting far-future mature or suspended cards, and supports review-safe Undo', () => {
    const now = new Date(2026, 11, 14, 10, 0, 0, 0);
    const db = createEmptyDatabase();
    db.settings.dayRolloverHour = 4;
    db.decks.push({
      id: 'd_vac',
      name: 'Vacation Deck',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 20,
      dailyReviewLimit: 100,
      desiredRetention: 0.9,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });

    const tenDaysAgoIso = new Date(now.getTime() - 10 * 86_400_000).toISOString();
    const tomorrowDueIso = getNextStudyDayStart(now, 1, 4).toISOString();
    const farFutureIso = getNextStudyDayStart(now, 30, 4).toISOString();

    const mkCard = (
      id: string,
      due: string,
      extraFsrs: Partial<StudyCard['fsrs']> = {}
    ): StudyCard => ({
      id,
      deckId: 'd_vac',
      cardType: 'basic',
      front: id,
      back: id,
      tags: [],
      createdAt: tenDaysAgoIso,
      updatedAt: tenDaysAgoIso,
      fsrs: {
        ...createInitialFSRSState(now),
        state: 'review',
        stability: 6,
        halflife: 6,
        difficulty: 5,
        scheduledDays: 4,
        lastReview: tenDaysAgoIso,
        due,
        ...extraFsrs,
      },
    });

    db.cards.push(
      mkCard('overdue_10d', tenDaysAgoIso),
      mkCard('due_tomorrow_in_vacation', tomorrowDueIso),
      mkCard('far_future_30d', farFutureIso, { stability: 45, halflife: 45 }),
      mkCard('suspended_overdue', tenDaysAgoIso, { suspended: true }),
      mkCard('unseen_new', tenDaysAgoIso, { state: 'new' })
    );

    // 2-day vacation (today Dec 14 + tomorrow Dec 15 off -> resume on Dec 16 04:00)
    const plan = planSmartPostpone(
      db,
      { mode: 'vacation', deckId: null, vacationDays: 2 },
      now
    );
    expect(plan.dueTodayBefore).toBe(1);
    expect(plan.dueTodayAfter).toBe(0);
    expect(plan.affectedCount).toBe(2); // overdue_10d + due_tomorrow_in_vacation
    expect(plan.protectedFutureCount).toBe(1); // far_future_30d untouched!

    const applied = applyPostponePlan(db, plan, now);
    const afterDb = applied.db;
    expect(computeAllDeckStatsMap(afterDb, now).globalStats.dueCount).toBe(0);

    const overdueAfter = afterDb.cards.find((c) => c.id === 'overdue_10d')!;
    expect(overdueAfter.fsrs.due).toBe(getNextStudyDayStart(now, 2, 4).toISOString());
    // Memory parameters MUST remain untouched
    expect(overdueAfter.fsrs.lastReview).toBe(tenDaysAgoIso);
    expect(overdueAfter.fsrs.halflife).toBe(6);

    // Far-future & suspended cards untouched
    expect(afterDb.cards.find((c) => c.id === 'far_future_30d')!.fsrs.due).toBe(
      farFutureIso
    );
    expect(afterDb.cards.find((c) => c.id === 'suspended_overdue')!.fsrs.due).toBe(
      tenDaysAgoIso
    );

    // Simulate user reviewing `due_tomorrow_in_vacation` early (changing its due), then clicking Undo
    const reviewedDueIso = getNextStudyDayStart(now, 9, 4).toISOString();
    const dbWithOneReviewed = {
      ...afterDb,
      cards: afterDb.cards.map((c) =>
        c.id === 'due_tomorrow_in_vacation'
          ? { ...c, fsrs: { ...c.fsrs, due: reviewedDueIso } }
          : c
      ),
    };

    const undone = undoLastPostpone(dbWithOneReviewed);
    expect(undone.restoredCount).toBe(1);
    expect(undone.skippedReviewedCount).toBe(1);
    expect(undone.db.lastPostponeSnapshot).toBeUndefined();
    expect(undone.db.cards.find((c) => c.id === 'overdue_10d')!.fsrs.due).toBe(
      tenDaysAgoIso
    );
    expect(
      undone.db.cards.find((c) => c.id === 'due_tomorrow_in_vacation')!.fsrs.due
    ).toBe(reviewedDueIso);
  });

  it('keeps fragile short-term cards today and water-fills sturdy high-halflife cards across future days in Smart Backlog Mercy', () => {
    const now = new Date(2026, 11, 14, 10, 0, 0, 0);
    const db = createEmptyDatabase();
    db.settings.dayRolloverHour = 4;
    db.decks.push({
      id: 'd_mercy',
      name: 'Mercy Deck',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 20,
      dailyReviewLimit: 120,
      desiredRetention: 0.9,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });

    const todayDueIso = getStudyDayStart(now, 4).toISOString();
    const twoDaysAgoIso = new Date(now.getTime() - 2 * 86_400_000).toISOString();
    const tomorrowDueIso = getNextStudyDayStart(now, 1, 4).toISOString();

    // 2 fragile learning cards due today
    for (let i = 1; i <= 2; i++) {
      db.cards.push({
        id: `fragile_${i}`,
        deckId: 'd_mercy',
        cardType: 'basic',
        front: `F${i}`,
        back: `F${i}`,
        tags: [],
        createdAt: twoDaysAgoIso,
        updatedAt: twoDaysAgoIso,
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'learning',
          stability: 1.2,
          halflife: 1.2,
          difficulty: 7,
          scheduledDays: 1,
          lastReview: twoDaysAgoIso,
          due: todayDueIso,
        },
      });
    }

    // 6 sturdy review cards due today with increasing half-lives (12..62 days)
    for (let i = 1; i <= 6; i++) {
      const hl = 12 + i * 10;
      db.cards.push({
        id: `sturdy_${i}`,
        deckId: 'd_mercy',
        cardType: 'basic',
        front: `S${i}`,
        back: `S${i}`,
        tags: [],
        createdAt: twoDaysAgoIso,
        updatedAt: twoDaysAgoIso,
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'review',
          stability: hl,
          halflife: hl,
          difficulty: 4,
          scheduledDays: 10,
          lastReview: twoDaysAgoIso,
          due: todayDueIso,
        },
      });
    }

    // 2 cards already scheduled on Tomorrow (day +1), 0 on day +2 and day +3
    for (let i = 1; i <= 2; i++) {
      db.cards.push({
        id: `existing_tom_${i}`,
        deckId: 'd_mercy',
        cardType: 'basic',
        front: `T${i}`,
        back: `T${i}`,
        tags: [],
        createdAt: twoDaysAgoIso,
        updatedAt: twoDaysAgoIso,
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'review',
          stability: 20,
          halflife: 20,
          difficulty: 5,
          scheduledDays: 5,
          lastReview: twoDaysAgoIso,
          due: tomorrowDueIso,
        },
      });
    }

    const plan = planSmartPostpone(
      db,
      { mode: 'mercy', deckId: null, keepTodayLimit: 2, spreadDays: 3 },
      now
    );
    expect(plan.dueTodayBefore).toBe(8);
    expect(plan.dueTodayAfter).toBe(2);
    expect(plan.affectedCount).toBe(6);

    // Fragile learning cards MUST stay today (never postponed!)
    const movedIds = new Set(plan.updates.map((u) => u.cardId));
    expect(movedIds.has('fragile_1')).toBe(false);
    expect(movedIds.has('fragile_2')).toBe(false);

    // Water-filling 6 cards onto base loads [2, 0, 0] across days [+1, +2, +3] yields balanced totals [3, 3, 2]!
    expect(plan.buckets[1].afterCount).toBe(3);
    expect(plan.buckets[2].afterCount).toBe(3);
    expect(plan.buckets[3].afterCount).toBe(2);

    // Sturdiest card (`sturdy_6`, hl = 72) is assigned to the furthest day (+3)
    const sturdiestUpdate = plan.updates.find((u) => u.cardId === 'sturdy_6')!;
    expect(sturdiestUpdate.targetDayOffset).toBe(3);
  });
});
