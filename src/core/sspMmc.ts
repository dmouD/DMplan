import { FSRSCardState, Rating, ReviewLogEntry, StudyCard } from '../types/models';
import {
  formatIntervalHuman,
  getNextStudyDayStart,
  getStudyDayStart,
  isIntradayLearningStep,
  toStudyDateKey,
} from './fsrs';

/**
 * Clean-room implementation of SSP-MMC + DHP spaced-repetition scheduling:
 *   1. DHP (Difficulty - Halflife - P(recall)) Memory Dynamics Model
 *   2. SSP-MMC (Stochastic-Shortest-Path Minimize-Memorization-Cost) Optimal Policy
 *      via Bellman Value Iteration (ACM SIGKDD 2022).
 *   3. Interactive Scheduling Rules:
 *      - Left-to-right ergonomic feedback: 认识 (Know) · 模糊 (Vague) · 忘记 (Forget) [+ 熟知 Master]
 *      - "首评定长期，重现固当日": First encounter of the day updates long-term DHP cross-day
 *        schedule; Vague (模糊) & Forget (忘记) enter same-day short-term consolidation queue
 *        without artificially inflating long-term cross-day intervals on repeat exposure.
 *      - Memory Persistence (记忆持久度 0%..100%) & Smart Load-Balancing anti-spike scheduling.
 */

export const TARGET_LONG_TERM_HALFLIFE = 360;
const MIN_HALFLIFE = 0.25;
const MAX_HALFLIFE = 720;
const D_LEVELS = 18;

const DHP_THETA = {
  theta1: 1.42,
  theta2: -0.52,
  theta3: -0.14,
  theta4: 1.58,
  initKnowBase: 3.4,
  initVagueBase: 1.15,
  initForgetBase: 0.42,
  psi1: -0.18,
  psi2: -0.32,
  psi3: 0.34,
  psi4: -0.35,
  recallCost: 3.0,
  vagueCost: 7.5,
  forgetCost: 14.0,
} as const;

export function toDhpDifficulty(fsrsDifficulty: number): number {
  if (!fsrsDifficulty || fsrsDifficulty <= 0) return 7;
  const mapped = Math.round(1 + ((fsrsDifficulty - 1) / 9) * 17);
  return Math.min(D_LEVELS, Math.max(1, mapped));
}

export function fromDhpDifficulty(dhpD: number): number {
  const clamped = Math.min(D_LEVELS, Math.max(1, dhpD));
  return Number((1 + ((clamped - 1) / 17) * 9).toFixed(4));
}

export function getCardHalflife(fsrs: FSRSCardState): number {
  if (typeof fsrs.halflife === 'number' && fsrs.halflife > 0) {
    return fsrs.halflife;
  }
  if (fsrs.state === 'new' || fsrs.stability <= 0) return 0;
  return Number(Math.min(MAX_HALFLIFE, Math.max(MIN_HALFLIFE, fsrs.stability * 3.8)).toFixed(4));
}

export function computeDhpRecallProb(elapsedDays: number, halflife: number): number {
  if (halflife <= 0) return 0;
  if (elapsedDays <= 0) return 1;
  return Math.pow(2, -elapsedDays / halflife);
}

export function computeMemoryPersistence(fsrs: FSRSCardState): number {
  if (fsrs.mastered) return 100;
  const h = getCardHalflife(fsrs);
  if (h <= 0 || fsrs.state === 'new') return 0;
  const pct = (Math.log(1 + h) / Math.log(1 + TARGET_LONG_TERM_HALFLIFE)) * 100;
  return Math.min(99, Math.max(1, Math.round(pct)));
}

export function calcNextRecallHalflife(
  h: number,
  dLevel: number,
  recallProb: number,
  personalFactor = 1.0
): number {
  const safeH = Math.max(MIN_HALFLIFE, h);
  const safeD = Math.min(D_LEVELS, Math.max(1, dLevel));
  const safeP = Math.min(0.99, Math.max(0.05, recallProb));
  const growth =
    Math.exp(DHP_THETA.theta1) *
    Math.pow(safeD, DHP_THETA.theta2) *
    Math.pow(safeH, DHP_THETA.theta3) *
    (Math.exp(DHP_THETA.theta4 * (1 - safeP)) - 1) *
    personalFactor;
  return Math.min(MAX_HALFLIFE, Math.max(safeH * 1.12, safeH * (1 + growth)));
}

export function calcNextForgetHalflife(
  h: number,
  dLevel: number,
  recallProb: number
): number {
  const safeH = Math.max(MIN_HALFLIFE, h);
  const safeD = Math.min(D_LEVELS, Math.max(1, dLevel));
  const safeP = Math.min(0.99, Math.max(0.05, recallProb));
  const resetH =
    Math.exp(DHP_THETA.psi1) *
    Math.pow(safeD, DHP_THETA.psi2) *
    Math.pow(safeH, DHP_THETA.psi3) *
    Math.exp(DHP_THETA.psi4 * (1 - safeP));
  return Math.min(Math.max(MIN_HALFLIFE, resetH), Math.max(MIN_HALFLIFE, safeH * 0.45));
}

const H_GRID_SIZE = 44;
const CANDIDATE_RETENTIONS = [
  0.66, 0.70, 0.73, 0.76, 0.78, 0.80, 0.82, 0.84, 0.86, 0.88, 0.90, 0.92, 0.94,
];

interface SspPolicyTable {
  hGrid: number[];
  optimalRetention: number[][];
  expectedCost: number[][];
}

let cachedSspTable: SspPolicyTable | null = null;

function halflifeToGridIndex(h: number, hGrid: number[]): number {
  if (h >= TARGET_LONG_TERM_HALFLIFE) return H_GRID_SIZE;
  // The grid is increasing. Compare the two neighbours in log space, taking
  // the lower index on a tie just as the original linear search did.
  let lo = 0;
  let hi = hGrid.length - 1;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (hGrid[mid] < h) lo = mid;
    else hi = mid;
  }
  const target = Math.log(Math.max(MIN_HALFLIFE, h));
  return Math.abs(Math.log(hGrid[hi]) - target) < Math.abs(Math.log(hGrid[lo]) - target)
    ? hi
    : lo;
}

export function getSspMmcPolicyTable(): SspPolicyTable {
  if (cachedSspTable) return cachedSspTable;

  const hGrid: number[] = [];
  const logMin = Math.log(MIN_HALFLIFE);
  const logMax = Math.log(TARGET_LONG_TERM_HALFLIFE * 0.96);
  for (let i = 0; i < H_GRID_SIZE; i++) {
    const ratio = i / (H_GRID_SIZE - 1);
    hGrid.push(Math.exp(logMin + ratio * (logMax - logMin)));
  }

  const J: number[][] = Array.from({ length: D_LEVELS }, () =>
    new Array<number>(H_GRID_SIZE + 1).fill(0)
  );
  const optR: number[][] = Array.from({ length: D_LEVELS }, () =>
    new Array<number>(H_GRID_SIZE).fill(0.86)
  );

  // Each candidate's successor states are fixed across all Bellman sweeps.
  // Compute them once, in the same difficulty / halflife / retention order.
  const transitionCount = D_LEVELS * H_GRID_SIZE * CANDIDATE_RETENTIONS.length;
  const nextRecall = new Uint16Array(transitionCount);
  const nextForget = new Uint16Array(transitionCount);
  let transition = 0;
  for (let dIdx = 0; dIdx < D_LEVELS; dIdx++) {
    for (let hIdx = 0; hIdx < H_GRID_SIZE; hIdx++) {
      J[dIdx][hIdx] = (H_GRID_SIZE - hIdx) * 6;
      const h = hGrid[hIdx];
      for (const r of CANDIDATE_RETENTIONS) {
        const hRec = calcNextRecallHalflife(h, dIdx + 1, r);
        const hFgt = calcNextForgetHalflife(h, dIdx + 1, r);
        nextRecall[transition] = Math.max(hIdx + 1, halflifeToGridIndex(hRec, hGrid));
        nextForget[transition] = Math.min(hIdx, halflifeToGridIndex(hFgt, hGrid));
        transition++;
      }
    }
  }

  for (let iter = 0; iter < 55; iter++) {
    let maxDelta = 0;
    transition = 0;
    for (let dIdx = 0; dIdx < D_LEVELS; dIdx++) {
      const recallCosts = J[Math.max(0, dIdx - 1)];
      const forgetCosts = J[Math.min(D_LEVELS - 1, dIdx + 2)];
      for (let hIdx = 0; hIdx < H_GRID_SIZE; hIdx++) {
        let bestCost = Infinity;
        let bestR = 0.86;

        for (const r of CANDIDATE_RETENTIONS) {
          const qValue =
            r * (DHP_THETA.recallCost + recallCosts[nextRecall[transition]]) +
            (1 - r) * (DHP_THETA.forgetCost + forgetCosts[nextForget[transition]]);
          transition++;

          if (qValue < bestCost) {
            bestCost = qValue;
            bestR = r;
          }
        }

        const delta = Math.abs(bestCost - J[dIdx][hIdx]);
        if (delta > maxDelta) maxDelta = delta;
        J[dIdx][hIdx] = bestCost;
        optR[dIdx][hIdx] = bestR;
      }
    }
    if (maxDelta < 1e-3) break;
  }

  cachedSspTable = {
    hGrid,
    optimalRetention: optR,
    expectedCost: J.map((row) => row.slice(0, H_GRID_SIZE)),
  };
  return cachedSspTable;
}

export function lookupSspOptimalSchedule(
  halflife: number,
  dLevel: number,
  retentionBias = 0
): { optimalRetention: number; intervalDays: number; expectedRemainingCost: number } {
  const table = getSspMmcPolicyTable();
  const clampedD = Math.min(D_LEVELS, Math.max(1, Math.round(dLevel)));
  if (halflife >= TARGET_LONG_TERM_HALFLIFE) {
    const r = Math.min(0.95, Math.max(0.75, 0.84 + retentionBias));
    const days = Math.min(365, Math.max(30, Math.round(-halflife * Math.log2(r))));
    return { optimalRetention: r, intervalDays: days, expectedRemainingCost: 0 };
  }

  const hIdx = halflifeToGridIndex(halflife, table.hGrid);
  const baseR = table.optimalRetention[clampedD - 1][hIdx];
  const r = Number(Math.min(0.96, Math.max(0.70, baseR + retentionBias)).toFixed(3));
  const rawDays = -halflife * Math.log2(r);
  const intervalDays = Math.min(365, Math.max(1, Math.round(rawDays)));

  return {
    optimalRetention: r,
    intervalDays,
    expectedRemainingCost: Number(table.expectedCost[clampedD - 1][hIdx].toFixed(1)),
  };
}

export function estimatePersonalMemoryFactor(reviewLogs: ReviewLogEntry[]): number {
  let count = 0;
  let cleanRecalls = 0;
  for (let i = reviewLogs.length - 1; i >= 0 && count < 120; i--) {
    const log = reviewLogs[i];
    if (log.isPractice || log.stateBefore === 'new') continue;
    count++;
    if (log.rating >= 3) cleanRecalls++;
  }
  if (count < 8) return 1.0;
  const empiricalRate = cleanRecalls / count;
  const factor = 1 + (empiricalRate - 0.85) * 1.1;
  return Number(Math.min(1.28, Math.max(0.82, factor)).toFixed(3));
}

export function balanceIntervalAcrossDays(
  baseDays: number,
  allCards: StudyCard[],
  now: Date = new Date(),
  rolloverHour?: number
): number {
  if (baseDays < 5 || allCards.length === 0) return baseDays;
  const todayStart = getStudyDayStart(now, rolloverHour).getTime();
  const windowDays = [baseDays - 1, baseDays, baseDays + 1];
  const counts = new Map<number, number>(windowDays.map((d) => [d, 0]));

  for (const c of allCards) {
    if (c.fsrs.mastered || c.fsrs.suspended || c.fsrs.state === 'new') continue;
    const diff = Math.round((Date.parse(c.fsrs.due) - todayStart) / 86_400_000);
    if (counts.has(diff)) {
      counts.set(diff, (counts.get(diff) || 0) + 1);
    }
  }

  const centerLoad = counts.get(baseDays) || 0;
  let bestDay = baseDays;
  let minLoad = centerLoad;
  for (const candidate of windowDays) {
    const load = counts.get(candidate) || 0;
    if (load + 2 <= minLoad) {
      minLoad = load;
      bestDay = candidate;
    }
  }
  return Math.max(2, bestDay);
}

export interface SspMmcScheduleOutcome {
  next: FSRSCardState;
  intervalText: string;
  persistenceAfter: number;
  optimalRetention: number;
  sameDayConsolidations: number;
}

interface SspMmcScheduleOptions {
  current: FSRSCardState;
  desiredRetention?: number;
  personalFactor?: number;
  isSameDayRepeat?: boolean;
  allCardsForBalance?: StudyCard[];
  now?: Date;
  rolloverHour?: number;
}

export function scheduleSspMmc(params: SspMmcScheduleOptions & { rating: Rating }): SspMmcScheduleOutcome {
  const {
    current,
    rating,
    desiredRetention = 0.9,
    personalFactor = 1.0,
    isSameDayRepeat = false,
    allCardsForBalance = [],
    now = new Date(),
    rolloverHour,
  } = params;

  const retentionBias = (desiredRetention - 0.9) * 0.6;

  // A minute step inherited from FSRS has no cross-day schedule to preserve.
  // Give it one on the first SSP rating, while keeping the repeat quota-free.
  if (isSameDayRepeat && rating !== 4 && !isIntradayLearningStep(current)) {
    const remainingConsolidations =
      rating === 3 ? 0 : rating === 2 ? 1 : 2;
    const persistedDays = Math.max(1, current.scheduledDays || 1);
    return {
      next: {
        ...current,
        lastReview: now.toISOString(),
      },
      intervalText:
        remainingConsolidations === 0
          ? `跨天 ${formatIntervalHuman({ days: persistedDays })}`
          : '当日继续巩固',
      persistenceAfter: computeMemoryPersistence(current),
      optimalRetention: current.optimalRetention || 0.86,
      sameDayConsolidations: remainingConsolidations,
    };
  }

  let dLevel = toDhpDifficulty(current.difficulty);
  const hBefore = getCardHalflife(current);
  const lastDate = current.lastReview ? new Date(current.lastReview) : null;
  const elapsedDays =
    lastDate && current.state !== 'new'
      ? Math.max(0.05, (now.getTime() - lastDate.getTime()) / 86_400_000)
      : 0;

  let hAfter = hBefore;
  let nextState = current.state;
  let lapses = current.lapses;
  let scheduledDays = 1;
  let sameDayConsolidations = 0;
  let optimalRetention = 0.86;
  let intervalText = '';

  if (current.state === 'new' || hBefore <= 0) {
    if (rating === 3) {
      dLevel = Math.max(1, dLevel - 1);
      hAfter = DHP_THETA.initKnowBase * personalFactor * Math.pow(dLevel / 7, -0.35);
      const ssp = lookupSspOptimalSchedule(hAfter, dLevel, retentionBias);
      optimalRetention = ssp.optimalRetention;
      scheduledDays = Math.max(
        2,
        balanceIntervalAcrossDays(ssp.intervalDays, allCardsForBalance, now, rolloverHour)
      );
      nextState = 'review';
      sameDayConsolidations = 0;
      intervalText = formatIntervalHuman({ days: scheduledDays });
    } else if (rating === 2) {
      dLevel = Math.min(D_LEVELS, dLevel + 1);
      hAfter = DHP_THETA.initVagueBase * personalFactor;
      const ssp = lookupSspOptimalSchedule(hAfter, dLevel, retentionBias);
      optimalRetention = ssp.optimalRetention;
      scheduledDays = 1;
      nextState = 'learning';
      sameDayConsolidations = 1;
      intervalText = '今日重现 · 1 天';
    } else if (rating === 1) {
      dLevel = Math.min(D_LEVELS, dLevel + 2);
      hAfter = DHP_THETA.initForgetBase;
      optimalRetention = 0.88;
      scheduledDays = 1;
      nextState = 'learning';
      sameDayConsolidations = 2;
      intervalText = '今日强化 · 明日必复';
    } else {
      dLevel = Math.max(1, dLevel - 3);
      hAfter = 28 * personalFactor;
      const ssp = lookupSspOptimalSchedule(hAfter, dLevel, retentionBias);
      optimalRetention = ssp.optimalRetention;
      scheduledDays = Math.max(7, ssp.intervalDays);
      nextState = 'review';
      sameDayConsolidations = 0;
      intervalText = formatIntervalHuman({ days: scheduledDays });
    }
  } else {
    const pRecall = computeDhpRecallProb(elapsedDays, hBefore);

    if (rating === 3) {
      dLevel = Math.max(1, dLevel - 1);
      hAfter = calcNextRecallHalflife(hBefore, dLevel, pRecall, personalFactor);
      const ssp = lookupSspOptimalSchedule(hAfter, dLevel, retentionBias);
      optimalRetention = ssp.optimalRetention;
      const rawDays = Math.max(
        Math.round(current.scheduledDays * 1.25) || 2,
        ssp.intervalDays
      );
      scheduledDays = Math.min(
        365,
        balanceIntervalAcrossDays(rawDays, allCardsForBalance, now, rolloverHour)
      );
      nextState = 'review';
      sameDayConsolidations = 0;
      intervalText = formatIntervalHuman({ days: scheduledDays });
    } else if (rating === 2) {
      dLevel = Math.min(D_LEVELS, dLevel + 1);
      hAfter = Math.max(MIN_HALFLIFE * 2, hBefore * 0.82);
      const ssp = lookupSspOptimalSchedule(hAfter, dLevel, retentionBias);
      optimalRetention = ssp.optimalRetention;
      scheduledDays = Math.max(1, Math.min(4, ssp.intervalDays));
      nextState = 'relearning';
      sameDayConsolidations = 1;
      intervalText = `今日巩固 · ${scheduledDays} 天`;
    } else if (rating === 1) {
      lapses += 1;
      dLevel = Math.min(D_LEVELS, dLevel + 2);
      hAfter = calcNextForgetHalflife(hBefore, dLevel, pRecall);
      optimalRetention = 0.88;
      scheduledDays = 1;
      nextState = 'relearning';
      sameDayConsolidations = 2;
      intervalText = '今日重塑 · 1 天';
    } else {
      dLevel = Math.max(1, dLevel - 2);
      hAfter = Math.min(
        MAX_HALFLIFE,
        calcNextRecallHalflife(hBefore, dLevel, Math.min(0.85, pRecall), personalFactor * 1.45)
      );
      const ssp = lookupSspOptimalSchedule(hAfter, dLevel, retentionBias);
      optimalRetention = ssp.optimalRetention;
      scheduledDays = Math.min(
        365,
        Math.max((current.scheduledDays || 2) * 2, ssp.intervalDays + 4)
      );
      nextState = 'review';
      sameDayConsolidations = 0;
      intervalText = formatIntervalHuman({ days: scheduledDays });
    }
  }

  const dueDate = getNextStudyDayStart(now, scheduledDays, rolloverHour);
  const s90 = Number(Math.max(0.2, -hAfter * Math.log2(0.9)).toFixed(4));

  const nextCardState: FSRSCardState = {
    state: nextState,
    stability: Math.max(s90, scheduledDays),
    halflife: Number(hAfter.toFixed(4)),
    optimalRetention,
    difficulty: fromDhpDifficulty(dLevel),
    elapsedDays: Number(elapsedDays.toFixed(2)),
    scheduledDays,
    reps: current.reps + 1,
    lapses,
    due: dueDate.toISOString(),
    lastReview: now.toISOString(),
    mastered: current.mastered ?? false,
    suspended: current.suspended ?? false,
  };

  return {
    next: nextCardState,
    intervalText,
    persistenceAfter: computeMemoryPersistence(nextCardState),
    optimalRetention,
    sameDayConsolidations,
  };
}

export interface SspMmcButtonPreview {
  rating: Rating;
  keyHint: string;
  label: string;
  sublabel: string;
  intervalText: string;
  persistenceAfter: number;
  colorClass: string;
}

export function previewSspMmcButtons(params: SspMmcScheduleOptions): SspMmcButtonPreview[] {
  const orderedSpec: {
    rating: Rating;
    keyHint: string;
    label: string;
    sublabel: string;
    colorClass: string;
  }[] = [
    {
      rating: 3,
      keyHint: '1',
      label: '认识',
      sublabel: '迅速准确回忆',
      colorClass: 'rate-3',
    },
    {
      rating: 2,
      keyHint: '2',
      label: '模糊',
      sublabel: '迟疑或说不全',
      colorClass: 'rate-2',
    },
    {
      rating: 1,
      keyHint: '3',
      label: '忘记',
      sublabel: '完全没有印象',
      colorClass: 'rate-1',
    },
    {
      rating: 4,
      keyHint: '4',
      label: '熟知',
      sublabel: '深度掌握跃迁',
      colorClass: 'rate-4',
    },
  ];

  return orderedSpec.map((item) => {
    const out = scheduleSspMmc({ ...params, rating: item.rating });
    return {
      ...item,
      intervalText: out.intervalText,
      persistenceAfter: out.persistenceAfter,
    };
  });
}

export interface PersistenceStageBreakdown {
  unseen: number;
  initial: number;
  consolidate: number;
  familiar: number;
  permanent: number;
  averagePersistence: number;
  total: number;
}

export function computePersistenceBreakdown(cards: StudyCard[]): PersistenceStageBreakdown {
  let unseen = 0;
  let initial = 0;
  let consolidate = 0;
  let familiar = 0;
  let permanent = 0;
  let learnedSum = 0;
  let learnedCount = 0;

  for (const c of cards) {
    const p = computeMemoryPersistence(c.fsrs);
    if (p === 0) {
      unseen += 1;
    } else {
      learnedSum += p;
      learnedCount += 1;
      if (p <= 30) initial += 1;
      else if (p <= 60) consolidate += 1;
      else if (p <= 85) familiar += 1;
      else permanent += 1;
    }
  }

  return {
    unseen,
    initial,
    consolidate,
    familiar,
    permanent,
    averagePersistence: learnedCount > 0 ? Math.round(learnedSum / learnedCount) : 0,
    total: cards.length,
  };
}

export interface EmpiricalCurvePoint {
  /** Stable bucket label in days (used as React key). */
  dayBucket: number;
  /** Mean actual elapsed interval (days) of the samples in this bucket — the x position. */
  meanElapsedDays: number;
  empiricalRetention: number;
  sampleCount: number;
}

/**
 * Empirical recall rate grouped by the ACTUAL interval since the previous review.
 *
 * Note: `scheduledDays` on a log is the NEXT interval assigned after rating, which is
 * determined by the rating itself (忘记 → 1 day, 熟知 → ≥ 7 days). Grouping by it is
 * circular and makes longer buckets ~100% by construction, so we never use it here.
 */
export function computeEmpiricalForgettingPoints(
  reviewLogs: ReviewLogEntry[]
): EmpiricalCurvePoint[] {
  const buckets: { labelDay: number; min: number; max: number }[] = [
    { labelDay: 1, min: 0.5, max: 2.5 },
    { labelDay: 5, min: 2.5, max: 8 },
    { labelDay: 12, min: 8, max: 18 },
    { labelDay: 24, min: 18, max: 31 },
  ];

  // Derive each review's real elapsed interval: prefer the value recorded at rating time,
  // otherwise fall back to the time since the same card's previous logged review.
  const ordered = reviewLogs
    .map((l) => ({ log: l, t: Date.parse(l.reviewedAt) }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t);

  const lastReviewByCard = new Map<string, number>();
  const samples: { elapsed: number; recalled: boolean }[] = [];
  for (const { log, t } of ordered) {
    // Practice never updates the card's lastReview, including for legacy intervals.
    if (log.isPractice) continue;
    const prevT = lastReviewByCard.get(log.cardId);
    lastReviewByCard.set(log.cardId, t);

    // First exposures and same-day consolidation repeats aren't retention measurements
    if (log.stateBefore === 'new' || log.isSameDayConsolidation) continue;

    const elapsed =
      typeof log.elapsedDays === 'number' && Number.isFinite(log.elapsedDays)
        ? log.elapsedDays
        : prevT !== undefined
          ? (t - prevT) / 86_400_000
          : NaN;
    if (!Number.isFinite(elapsed)) continue;
    samples.push({ elapsed, recalled: log.rating >= 3 });
  }

  return buckets
    .map((b) => {
      const matching = samples.filter((s) => s.elapsed >= b.min && s.elapsed < b.max);
      if (matching.length === 0) return null;
      const recalled = matching.filter((s) => s.recalled).length;
      const meanElapsed = matching.reduce((sum, s) => sum + s.elapsed, 0) / matching.length;
      return {
        dayBucket: b.labelDay,
        meanElapsedDays: Number(meanElapsed.toFixed(1)),
        empiricalRetention: Number(((recalled / matching.length) * 100).toFixed(1)),
        sampleCount: matching.length,
      };
    })
    .filter((x): x is EmpiricalCurvePoint => x !== null);
}

export function buildDhpCurves(maxDays = 30) {
  const tiers = [
    { label: '初识半衰期 (h = 2天)', halflife: 2, color: '#F43F5E' },
    { label: '浅层巩固 (h = 7天)', halflife: 7, color: '#F59E0B' },
    { label: '中期强化 (h = 25天)', halflife: 25, color: '#3B82F6' },
    { label: '深层抗遗忘 (h = 90天)', halflife: 90, color: '#14B886' },
  ];

  return tiers.map((tier) => {
    const points: { day: number; retention: number }[] = [];
    for (let d = 0; d <= maxDays; d += 1) {
      points.push({
        day: d,
        retention: Number((computeDhpRecallProb(d, tier.halflife) * 100).toFixed(1)),
      });
    }
    return { ...tier, points };
  });
}

/** Shared by live ratings and replay of the persisted log after leaving a session. */
export function nextConsolidationsLeft(remaining: number, rating: Rating): number {
  if (rating === 1) return 2;
  if (rating === 2) return Math.max(1, remaining);
  return Math.max(0, remaining - 1);
}

/** A successful first repeat of a forgotten card sends its final repeat to the end. */
export function consolidationSpacing(rating: Rating): number {
  return rating === 1 ? 3 : rating === 2 ? 4 : Infinity;
}

const UTC_LOG_TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

export function getTodayReviewProgress(
  reviewLogs: readonly ReviewLogEntry[],
  now: Date = new Date(),
  rolloverHour?: number,
  cards?: readonly StudyCard[]
) {
  const startMs = getStudyDayStart(now, rolloverHour).getTime();
  const endMs = getNextStudyDayStart(now, 1, rolloverHour).getTime();
  const todayKey = toStudyDateKey(now, rolloverHour);
  // Persisted UTC timestamps sort chronologically. Parse near-boundary values
  // (including dates JS may normalize, e.g. Feb 31 at 24:00) and legacy formats.
  const olderThan = new Date(startMs - 4 * 86_400_000).toISOString();
  const firstReviews: ReviewLogEntry[] = [];
  const consolidationsLeft = new Map<string, number>();
  const consolidationPositions = new Map<string, number>();
  // Track only the next few finite slots. A later insertion can push an earlier
  // repeat back (e.g. 模糊 then 忘记). Only a slot actually passed over, such as
  // while answering in another deck, belongs in the overdue prefix.
  const upcoming: (string | undefined)[] = [];
  const overdue = new Set<string>();
  let answered = 0;
  // Logs are appended in rating order. Undo removes the corresponding log.
  for (const log of reviewLogs) {
    // Voluntary practice neither creates formal repeats nor consumes their spacing.
    if (log.isPractice) continue;
    if (
      log.dateKey !== todayKey &&
      log.reviewedAt < olderThan &&
      UTC_LOG_TIMESTAMP.test(log.reviewedAt)
    ) continue;
    const t = Date.parse(log.reviewedAt);
    if (Number.isFinite(t) ? t < startMs || t >= endMs : log.dateKey !== todayKey) continue;
    answered += 1;
    if (upcoming.length) {
      const expected = upcoming.shift();
      if (expected && expected !== log.cardId) overdue.add(expected);
      // A short queue may show a repeat before its nominal gap runs out.
      const early = upcoming.indexOf(log.cardId);
      if (early !== -1) upcoming[early] = undefined;
    }
    overdue.delete(log.cardId);
    if (!log.isSameDayConsolidation) firstReviews.push(log);
    // Keep zeroes so a completed card is still recognized as reviewed today.
    const remaining = nextConsolidationsLeft(consolidationsLeft.get(log.cardId) ?? 0, log.rating);
    consolidationsLeft.set(log.cardId, remaining);
    // Reinsert in last-rating order so overlapping repeats use the same splice order as live study.
    consolidationPositions.delete(log.cardId);
    if (remaining > 0) {
      const gap = consolidationSpacing(log.rating);
      consolidationPositions.set(log.cardId, answered + gap);
      if (Number.isFinite(gap)) {
        if (upcoming.length < gap) upcoming.length = gap;
        upcoming.splice(gap, 0, log.cardId);
      }
    }
  }
  // Replay history before filtering so a vacation never refunds quota or
  // changes spacing for other decks. Undo can recover the exact repeat count.
  if (cards && consolidationPositions.size) {
    for (const { id, fsrs } of cards) {
      if (fsrs.consolidationPausedUntil && Date.parse(fsrs.consolidationPausedUntil) > now.getTime()
          && consolidationPositions.delete(id)) {
        consolidationsLeft.set(id, 0);
        overdue.delete(id);
      }
    }
  }
  for (const [id, position] of consolidationPositions) {
    consolidationPositions.set(id, Math.max(0, position - answered));
  }
  return { firstReviews, consolidationsLeft, consolidationPositions, overdue };
}
