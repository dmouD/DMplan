import type {
  DMplanDatabase, PlanMetrics, PlanTask, ReadingDocument, ReadingSection,
} from '../types/models';
import { getDescendantDeckIds } from './analytics';
import { toLocalDateKey } from './fsrs';
import { isPlanDate, isValidPlanDate } from './planSchedule';

// Stored study-day keys can roll over at 04:00. Plans always use calendar days.
function calendarDay(timestamp?: string, fallback?: string): string | undefined {
  if (timestamp) {
    const date = new Date(timestamp);
    if (Number.isFinite(date.getTime())) return toLocalDateKey(date);
  }
  return fallback && isValidPlanDate(fallback) ? fallback : undefined;
}

function add(amounts: Record<string, number>, date: string, value: number) {
  amounts[date] = (amounts[date] ?? 0) + value;
}

interface Progress {
  target: number;
  initial: number;
  amounts: Record<string, number>;
}

// A missing date denotes progress carried over from an older library.
function credit(progress: Progress, startDate: string, endDate: string, date?: string, amount = 1) {
  if (!date || date < startDate) progress.initial += amount;
  else if (date <= endDate) add(progress.amounts, date, amount);
}

// Index the library once even when several plans target overlapping subtrees.
// A moved card belongs to its current deck; an undone rating leaves no log.
function indexDeckProgress(db: DMplanDatabase) {
  const firstReview = new Map<string, string | undefined>();
  for (const log of db.reviewLogs) {
    // A repeat in a partially imported history proves the card was learned
    // earlier, but the repeat date must not count as today's new learning.
    const day = log.stateBefore && log.stateBefore !== 'new'
      ? undefined : calendarDay(log.reviewedAt, log.dateKey);
    const previous = firstReview.get(log.cardId);
    if (!firstReview.has(log.cardId) || (day && (!previous || day < previous))) {
      firstReview.set(log.cardId, day);
    }
  }
  const byDeck = new Map<string, Progress>();
  for (const card of db.cards) {
    const progress = byDeck.get(card.deckId) ?? { target: 0, initial: 0, amounts: {} };
    byDeck.set(card.deckId, progress);
    progress.target++;
    const review = firstReview.get(card.id);
    const mastered = card.fsrs.mastered ? calendarDay(card.masteredAt) : undefined;
    if ((!review && (firstReview.has(card.id) || card.fsrs.reps > 0 || card.fsrs.lastReview)) ||
        (card.fsrs.mastered && !mastered)) {
      progress.initial++;
      continue;
    }
    const date = mastered && (!review || mastered < review) ? mastered : review;
    if (date) add(progress.amounts, date, 1);
  }
  return byDeck;
}

function pageNumber(value?: number) {
  return value && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function getPdfProgressBaseline(doc: ReadingDocument) {
  return pageNumber(doc.pdfProgressBaseline ?? (doc.pdfProgressByDate ? 0 : doc.lastPdfPage));
}

/** Keep the displayed bookmark independent of the furthest page ever reached. */
export function recordPdfProgress(doc: ReadingDocument, page: number, date: string): ReadingDocument {
  const baseline = getPdfProgressBaseline(doc);
  const reached = Math.min(pageNumber(page), pageNumber(doc.pageCount) || Infinity);
  const previous = Object.values(doc.pdfProgressByDate ?? {}).reduce(
    (max, value) => Math.max(max, pageNumber(value)), baseline
  );
  if (reached <= previous) {
    // Save a legacy bookmark before the first backward navigation can overwrite it.
    return doc.pdfProgressBaseline == null && baseline > 0
      ? { ...doc, pdfProgressBaseline: baseline } : doc;
  }
  return {
    ...doc,
    pdfProgressBaseline: baseline,
    pdfProgressByDate: { ...doc.pdfProgressByDate, [date]: reached },
  };
}

export function toggleSectionCompletion(section: ReadingSection, timestamp: string): ReadingSection {
  return {
    ...section, completed: !section.completed, completedAt: section.completed ? undefined : timestamp,
  };
}

function unavailable(unit: string, message: string): PlanMetrics {
  return { unit, target: 0, amounts: {}, unavailable: message };
}

function readingMetrics(doc: ReadingDocument, start: string, end: string): PlanMetrics {
  const isPdf = doc.format === 'pdf' || (!doc.format &&
    [doc.sourceFileName, doc.sourceMediaUri].some(name => /\.pdf$/i.test(name?.trim() ?? '')));
  const sourceName = doc.title;
  const target = isPdf ? pageNumber(doc.pageCount) : doc.sections.length;
  const progress: Progress = { target, initial: 0, amounts: {} };
  if (isPdf) {
    if (!target) return unavailable('页', '这本 PDF 缺少总页数，请重新导入或更换书籍');
    let furthest = Math.min(target, getPdfProgressBaseline(doc));
    progress.initial = furthest;
    const pages = doc.pdfProgressByDate ?? {};
    for (const date of Object.keys(pages).sort()) {
      if (date > end) break;
      if (!isValidPlanDate(date)) continue;
      const page = Math.min(target, pageNumber(pages[date]));
      if (page <= furthest) continue;
      credit(progress, start, end, date, page - furthest);
      furthest = page;
    }
    return { ...progress, sourceName, unit: '页' };
  }
  if (!target) return unavailable('节', '这本书还没有可精读的章节');
  for (const section of doc.sections) {
    if (section.completed) credit(progress, start, end, calendarDay(section.completedAt));
  }
  return { ...progress, sourceName, unit: '节' };
}

function metricsResolver(db: DMplanDatabase) {
  let byDeck: ReturnType<typeof indexDeckProgress> | undefined;
  return (task: PlanTask): PlanMetrics | undefined => {
    const plan = task.plan;
    if (!plan) return undefined;
    const { tracking, startDate, endDate } = plan;
    if (tracking !== 'focus' && tracking !== 'deck' && tracking !== 'reading') return undefined;
    const deck = db.decks.find(d => d.id === task.linkedDeckId);
    if (tracking === 'focus') {
      if (task.linkedDeckId && !deck) return unavailable('分钟', '关联牌组已不存在，请重新选择');
      const scope = deck && getDescendantDeckIds(db.decks, deck.id);
      const amounts: Record<string, number> = {};
      for (const session of db.focusSessions) {
        if (session.mode !== 'pomodoro' || !Number.isFinite(session.minutes) || session.minutes <= 0) continue;
        if (scope && (!session.linkedDeckId || !scope.has(session.linkedDeckId))) continue;
        const date = calendarDay(session.startedAt, session.dateKey);
        if (date && isPlanDate(task, date)) add(amounts, date, session.minutes);
      }
      return { amounts, target: plan.target, unit: '分钟', sourceName: deck?.name ?? '全部番茄钟' };
    }
    if (plan.schedule !== 'range' || !isValidPlanDate(startDate) ||
        !endDate || !isValidPlanDate(endDate) || endDate < startDate) {
      return unavailable(tracking === 'deck' ? '张' : '节', '请设置有效的开始和结束日期');
    }
    if (tracking === 'reading') {
      const doc = db.documents.find(d => d.id === task.linkedDocId);
      if (!doc) return unavailable('节', '请选择书架中已有的书籍');
      return readingMetrics(doc, startDate, endDate);
    }
    if (!deck) return unavailable('张', '请选择已有的牌组');
    byDeck ??= indexDeckProgress(db);
    const progress: Progress = { initial: 0, target: 0, amounts: {} };
    for (const id of getDescendantDeckIds(db.decks, deck.id)) {
      const counts = byDeck.get(id);
      if (!counts) continue;
      progress.target += counts.target;
      progress.initial += counts.initial;
      for (const [date, amount] of Object.entries(counts.amounts)) {
        credit(progress, startDate, endDate, date, amount);
      }
    }
    if (!progress.target) return unavailable('张', '该牌组及其子牌组中还没有卡片');
    return { ...progress, unit: '张', sourceName: deck.name };
  };
}

export function getPlanMetrics(db: DMplanDatabase, task: PlanTask): PlanMetrics | undefined {
  return metricsResolver(db)(task);
}

export function getPlanMetricsMap(db: DMplanDatabase): Map<string, PlanMetrics> {
  const metrics = new Map<string, PlanMetrics>();
  const resolve = metricsResolver(db);
  for (const task of db.tasks) {
    const value = resolve(task);
    if (value) metrics.set(task.id, value);
  }
  return metrics;
}
