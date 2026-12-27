import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { PdfCanvasReader } from '../src/components/PdfCanvasReader';
import { ReaderWorkspace } from '../src/components/ReaderWorkspace';
import * as bookParsers from '../src/core/bookParsers';
import { createInitialFSRSState, toLocalDateKey } from '../src/core/fsrs';
import {
  getPdfProgressBaseline, getPlanMetrics, getPlanMetricsMap, recordPdfProgress, toggleSectionCompletion,
} from '../src/core/planLinks';
import { getPlanDay } from '../src/core/planSchedule';
import { createSeedDatabase } from '../src/core/seedData';
import type {
  DMplanDatabase, FocusSession, PlanDefinition, PlanTask, ReadingDocument, StudyCard,
} from '../src/types/models';

vi.mock('../src/core/mediaStorage', async importOriginal => ({
  ...await importOriginal<typeof import('../src/core/mediaStorage')>(),
  loadMediaBytes: async (uri: string) => uri === 'missing.pdf' ? null : new Uint8Array([1]),
}));

const now = new Date(2026, 11, 21, 12); // Monday
const iso = (day: number) => new Date(2026, 11, day, 1, 30).toISOString();
const seed = createSeedDatabase(now);
const deck = (id: string, parentId: string | null = null) => ({
  ...seed.decks[0], id, parentId, name: id, dailyNewLimit: 1, dailyReviewLimit: 3,
});
const card = (id: string, deckId = 'root', state: Partial<StudyCard['fsrs']> = {}): StudyCard => ({
  ...seed.cards[0], id, deckId, fsrs: { ...createInitialFSRSState(now), ...state },
});
const log = (cardId: string, day: number) => ({
  ...seed.reviewLogs[0], cardId, deckId: 'other', reviewedAt: iso(day), dateKey: '2026-12-20',
});
const focus = (day: number, linkedDeckId?: string, mode: FocusSession['mode'] = 'pomodoro') => ({
  ...seed.focusSessions[0], startedAt: iso(day), dateKey: '2026-12-20', minutes: 25, mode, linkedDeckId,
});
const db = (patch: Partial<DMplanDatabase> = {}): DMplanDatabase => ({
  ...seed, decks: [deck('root'), deck('child', 'root'), deck('other')],
  cards: [], reviewLogs: [], focusSessions: [], documents: [], tasks: [], ...patch,
});
const task = (tracking: PlanDefinition['tracking'], overrides: Partial<PlanDefinition> = {}): PlanTask => ({
  ...seed.tasks[0], id: tracking, linkedDeckId: 'root', linkedDocId: 'book',
  plan: { tracking, schedule: 'range', startDate: '2026-12-21', endDate: '2026-12-23', missed: 'skip', ...overrides },
});
const pdf: ReadingDocument = { ...seed.documents[0], id: 'book', format: 'pdf', pageCount: 12 };

describe('linked study plans', () => {
  it('counts each current card once, using the earlier of rating or mastery on local calendar days', () => {
    const library = db({
      cards: [
        card('old', 'child', { reps: 4 }), card('old-mastered', 'root', { mastered: true }),
        card('before'), card('rated', 'child'), card('new'), card('other', 'other'),
        { ...card('mastered', 'root', { mastered: true }), masteredAt: iso(22) },
        { ...card('both', 'child', { mastered: true }), masteredAt: iso(23) },
        card('after'), card('practice'), card('paused', 'root', { suspended: true }),
      ],
      reviewLogs: [
        log('rated', 23), log('rated', 21), log('before', 20), log('after', 24),
        log('both', 21), log('mastered', 23), log('other', 21), log('deleted', 21),
        { ...log('practice', 23), isPractice: true },
      ],
    });
    const before = structuredClone(library);
    const plan = task('deck');
    const metrics = getPlanMetrics(library, plan);
    expect(metrics).toMatchObject({
      target: 10, initial: 3, unit: '张', sourceName: 'root',
      amounts: { '2026-12-21': 2, '2026-12-22': 1, '2026-12-23': 1 },
    });
    expect(getPlanDay(plan, '2026-12-21', metrics)).toMatchObject({ target: 3, total: 5, amount: 2 });
    expect(getPlanDay(plan, '2026-12-22', metrics)).toMatchObject({ target: 3, total: 6 });
    expect(getPlanDay(plan, '2026-12-23', metrics)).toMatchObject({ target: 4, total: 7 });
    expect(library).toEqual(before); // neither study limits nor the review queue are edited
  });

  it('reflects undo, unmarking and moved cards, and leaves manual or legacy tasks alone', () => {
    const parent = task('deck');
    const child = { ...parent, id: 'subplan', linkedDeckId: 'child' };
    const library = db({
      cards: [card('a', 'child'), { ...card('b', 'root', { mastered: true }), masteredAt: iso(21) }],
      reviewLogs: [log('a', 21)],
      tasks: [parent, child, seed.tasks[0], task('check'), task('subtasks'), task('quantity')],
    });
    const metrics = getPlanMetricsMap(library);
    expect([...metrics.keys()]).toEqual(['deck', 'subplan']);
    expect(metrics.get('deck')).toMatchObject({ target: 2, amounts: { '2026-12-21': 2 } });
    expect(metrics.get('subplan')).toMatchObject({ target: 1, amounts: { '2026-12-21': 1 } });
    const undone = { ...library, reviewLogs: [], cards: [card('a', 'other'), card('b')] };
    expect(getPlanMetrics(undone, parent)).toMatchObject({ target: 1, initial: 0, amounts: {} });
    expect(getPlanMetrics(undone, child)?.unavailable).toBeTruthy();
    expect(getPlanMetrics(undone, seed.tasks[0])).toBeUndefined();
  });

  it('does not treat a repeat as new learning when older reviews were not imported', () => {
    const library = db({
      cards: [card('imported', 'root', { reps: 12 })],
      reviewLogs: [{ ...log('imported', 21), stateBefore: 'review' }],
    });
    expect(getPlanMetrics(library, task('deck'))).toMatchObject({ target: 1, initial: 1, amounts: {} });
  });

  it('credits only completed pomodoros, respecting the optional subtree and scheduled weekdays', () => {
    const library = db({ focusSessions: [
      focus(20, 'root'), focus(21, 'child'), focus(21, 'root'), focus(21, 'other'),
      focus(21), focus(21, 'root', 'reading'), focus(21, 'root', 'immersive'),
      focus(22, 'root'), focus(23, 'child'), focus(28, 'child'), { ...focus(21), minutes: -2 },
    ] });
    const plan = task('focus', { schedule: 'weekly', weekdays: [1, 3], target: 50 });
    expect(getPlanMetrics(library, plan)).toMatchObject({
      unit: '分钟', target: 50, amounts: { '2026-12-21': 50, '2026-12-23': 25 },
    });
    const all = { ...task('focus', { schedule: 'once', target: 25 }), linkedDeckId: undefined };
    expect(getPlanMetrics(library, all)?.amounts).toEqual({ '2026-12-21': 100 });
    const daily = task('focus', { schedule: 'daily', endDate: undefined, target: 25 });
    expect(getPlanMetrics(library, daily)?.amounts).toEqual({
      '2026-12-21': 50, '2026-12-22': 25, '2026-12-23': 25, '2026-12-28': 25,
    });
  });

  it('distinguishes missing links and invalid schedules from zero progress', () => {
    const library = db({ cards: [card('only')] });
    expect(getPlanMetrics(library, task('deck'))?.unavailable).toBeUndefined();
    expect(getPlanMetrics(library, task('reading'))?.unavailable).toBeTruthy();
    expect(getPlanMetrics(library, task('deck', { endDate: undefined }))?.unavailable).toBeTruthy();
    expect(getPlanMetrics(library, { ...task('focus'), linkedDeckId: 'gone' })?.unavailable).toBeTruthy();
    expect(getPlanMetrics(library, { ...task('deck'), linkedDeckId: 'gone' })?.unavailable).toBeTruthy();
  });
});

describe('linked reading plans', () => {
  it('tracks completed sections, including undated legacy data, and reverses an undone completion', () => {
    const section = { ...seed.documents[0].sections[0], completed: false };
    const completed = toggleSectionCompletion(section, iso(21));
    const book: ReadingDocument = { ...pdf, format: 'epub', sections: [
      { ...section, completed: true }, toggleSectionCompletion(section, iso(20)), completed,
      toggleSectionCompletion(section, iso(24)), toggleSectionCompletion(completed, iso(22)),
    ] };
    expect(book.sections[4]).toMatchObject({ completed: false, completedAt: undefined });
    expect(getPlanMetrics(db({ documents: [book] }), task('reading'))).toMatchObject({
      target: 5, initial: 2, unit: '节', amounts: { '2026-12-21': 1 },
    });
  });

  it('preserves a legacy PDF bookmark on the first backward turn and ignores repeated pages', () => {
    const old = { ...pdf, lastPdfPage: 7 };
    const back = { ...recordPdfProgress(old, 2, '2026-12-21'), lastPdfPage: 2 };
    expect(back.pdfProgressBaseline).toBe(7);
    const next = recordPdfProgress(recordPdfProgress(back, 8, '2026-12-21'), 10, '2026-12-21');
    expect(recordPdfProgress(next, 9, '2026-12-22')).toBe(next);
    expect(next.lastPdfPage).toBe(2);
    const final = recordPdfProgress(next, 12, '2026-12-23');
    expect(getPlanMetrics(db({ documents: [final] }), task('reading'))).toMatchObject({
      unit: '页', initial: 7, target: 12, amounts: { '2026-12-21': 3, '2026-12-23': 2 },
    });
  });

  it('reconstructs historical PDF progress from unordered dated maxima up to the deadline', () => {
    const book = { ...pdf, lastPdfPage: 12, pdfProgressByDate: {
      '2026-12-22': 6, '2026-12-21': 3, '2026-12-20': 4, '2026-12-24': 12,
    } };
    expect(getPlanMetrics(db({ documents: [book] }), task('reading'))).toMatchObject({
      initial: 4, target: 12, amounts: { '2026-12-22': 2 },
    });
  });

  it('separates a chapter jump before the first PDF frame from a legacy bookmark', () => {
    const old = { ...pdf, lastPdfPage: 8 };
    const jump = { ...old, lastPdfPage: 3, pdfProgressBaseline: getPdfProgressBaseline(old) };
    const back = recordPdfProgress(jump, 3, '2026-12-21');
    expect(getPlanMetrics(db({ documents: [back] }), task('reading'))).toMatchObject({
      initial: 8, amounts: {},
    });
    const first = { ...pdf, lastPdfPage: 3, pdfProgressBaseline: getPdfProgressBaseline(pdf) };
    const opened = recordPdfProgress(first, 3, '2026-12-21');
    expect(getPlanMetrics(db({ documents: [opened] }), task('reading'))).toMatchObject({
      initial: 0, amounts: { '2026-12-21': 3 },
    });
  });

  it('credits the opening page and the last spread without changing the navigation anchor or leaking across books', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const viewed = vi.fn();
    const navigate = vi.fn();
    const show = (id: string, count: number) => act(async () => {
      root.render(createElement(PdfCanvasReader, {
        docId: id, title: id, sourceMediaUri: id + '.pdf', fallbackPageCount: count,
        initialPageLayout: 'double', onPageChange: navigate, onPageViewed: page => viewed(id, page),
      }));
    });
    try {
      await show('one', 1);
      await show('one', 1);
      expect(viewed.mock.calls).toEqual([['one', 1]]);
      await show('two', 4);
      expect(navigate).not.toHaveBeenCalled();
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="pdf-next-page-btn"]')!.click();
      });
      expect(navigate.mock.calls).toEqual([[3]]);
      await show('missing', 10);
      expect(viewed.mock.calls).toEqual([['one', 1], ['two', 2], ['two', 4]]);
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('keeps the latest page, section and plan progress while a legacy PDF outline is loading', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const sections = [1, 2].map(page => ({
      ...pdf.sections[0], id: 's' + page, heading: 'Page ' + page,
      content: '<!-- dmplan-pdf-page: ' + page + ' -->',
    }));
    const book = {
      ...pdf, sections, sourceMediaUri: 'legacy.pdf', lastSectionId: 's1', pdfOutlineVersion: 1,
    };
    let data = db({ documents: [book], settings: { ...seed.settings, enable3DBookshelf: false } });
    let finish!: (patch: Partial<ReadingDocument>) => void;
    const pending = new Promise<Partial<ReadingDocument>>(resolve => { finish = resolve; });
    const repair = vi.spyOn(bookParsers, 'repairLegacyPdfOutlineFromMedia').mockReturnValue(pending);
    function Harness() {
      const [state, setDb] = useState<DMplanDatabase | null>(data);
      data = state!;
      return createElement(ReaderWorkspace, {
        db: data, setDb, initialDocId: book.id, onSelectDoc: vi.fn(),
        onOpenImporter: vi.fn(), onStartSession: vi.fn(), onExportText: vi.fn(), showToast: vi.fn(),
      });
    }
    try {
      await act(async () => root.render(createElement(Harness)));
      const date = toLocalDateKey();
      expect(data.documents[0].pdfProgressByDate?.[date]).toBe(1);
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="pdf-next-page-btn"]')!.click();
      });
      expect(data.documents[0].lastSectionId).toBe('s2');
      await act(async () => finish({ sections, pdfOutlineVersion: 2, lastSectionId: 's1' }));
      expect(repair).toHaveBeenCalledTimes(1);
      expect(data.documents[0]).toMatchObject({
        lastSectionId: 's2', lastPdfPage: 2, pdfOutlineVersion: 2, pdfProgressByDate: { [date]: 2 },
      });
    } finally {
      await act(async () => root.unmount());
      repair.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
