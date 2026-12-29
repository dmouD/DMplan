import { FSRSCardState, MemoryState, Rating } from '../types/models';

/**
 * Clean-room open-source FSRS (Free Spaced Repetition Scheduler v4.5/v5) engine.
 * Reference: Open Spaced Repetition FSRS mathematical specification (MIT).
 *
 * Forgetting curve: R(t, S) = (1 + F * t / S)^C, where F = 19/81 and C = -0.5,
 * guaranteeing R(S, S) = 0.90 (90% retention when elapsed time equals stability S).
 */
const DECAY = -0.5;
const FACTOR = 19 / 81;

// Standard open-source FSRS default parameters w[0..18]
const DEFAULT_W = [
  0.40255, // w0: initial S for Again
  1.18385, // w1: initial S for Hard
  3.173,   // w2: initial S for Good
  15.69105,// w3: initial S for Easy
  7.1949,  // w4: initial D base
  0.5345,  // w5: initial D exponent
  1.4604,  // w6: D delta scale
  0.0046,  // w7: D mean reversion weight
  1.54575, // w8: recall S growth factor
  0.1192,  // w9: recall S stability power
  1.01925, // w10: recall S retrievability factor
  1.9395,  // w11: forget S base
  0.11,    // w12: forget S difficulty power
  0.29605, // w13: forget S stability power
  2.2698,  // w14: forget S retrievability factor
  0.2315,  // w15: Hard penalty
  2.9898,  // w16: Easy bonus
  0.51655, // w17: short-term S scale
  0.6621,  // w18: short-term S offset
] as const;

export const DEFAULT_DAY_ROLLOVER_HOUR = 4;

export function normalizeRolloverHour(rolloverHour?: number): number {
  if (typeof rolloverHour === 'number' && Number.isFinite(rolloverHour)) {
    return Math.max(0, Math.min(12, Math.floor(rolloverHour)));
  }
  return DEFAULT_DAY_ROLLOVER_HOUR;
}

export function toLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns the local start `Date` of the active study day given `rolloverHour` (default `04:00`).
 * Example: at `01:30 AM` on Dec 14 with `rolloverHour = 4`, returns `Dec 13 04:00:00` (still Dec 13's study day).
 */
export function getStudyDayStart(
  now: Date = new Date(),
  rolloverHour?: number
): Date {
  const rh = normalizeRolloverHour(rolloverHour);
  const todayRollover = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    rh,
    0,
    0,
    0
  );
  if (now.getTime() < todayRollover.getTime()) {
    return new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1,
      rh,
      0,
      0,
      0
    );
  }
  return todayRollover;
}

/**
 * Returns the exact rollover timestamp `daysAhead` study days after `now`'s active study day.
 * Ensuring cross-day intervals unlock at the morning rollover (e.g. `04:00`) prevents late-night
 * reviews from pushing tomorrow's review availability later and later into the evening.
 */
export function getNextStudyDayStart(
  now: Date = new Date(),
  daysAhead = 1,
  rolloverHour?: number
): Date {
  const start = getStudyDayStart(now, rolloverHour);
  const step = Math.max(1, Math.round(daysAhead));
  return new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + step,
    // A skipped DST hour can normalize today's 02:00 to 03:00. Only that day shifts.
    normalizeRolloverHour(rolloverHour),
    0,
    0,
    0
  );
}

/** Study-day `YYYY-MM-DD` key respecting `rolloverHour` (e.g. `01:30 AM` before `04:00` belongs to previous day). */
export function toStudyDateKey(
  date: Date = new Date(),
  rolloverHour?: number
): string {
  return toLocalDateKey(getStudyDayStart(date, rolloverHour));
}

export function createInitialFSRSState(now: Date = new Date()): FSRSCardState {
  return {
    state: 'new',
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    due: now.toISOString(),
    lastReview: null,
    mastered: false,
    suspended: false,
  };
}

function clampDifficulty(d: number): number {
  return Math.min(10, Math.max(1, Number(d.toFixed(4))));
}

function clampStability(s: number): number {
  return Math.max(0.1, Math.min(36500, Number(s.toFixed(4))));
}

/** Compute current retrievability R in [0, 1] after `elapsedDays` with stability `S`. */
export function computeRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  if (elapsedDays <= 0) return 1;
  return Math.pow(1 + FACTOR * (elapsedDays / stability), DECAY);
}

/** Convert stability S and target retention r into next interval in days. */
export function nextIntervalDays(stability: number, desiredRetention = 0.9): number {
  const r = Math.min(0.99, Math.max(0.7, desiredRetention));
  const raw = Number(((stability / FACTOR) * (Math.pow(r, 1 / DECAY) - 1)).toFixed(6));
  return Math.max(1, Math.min(3650, Math.round(raw)));
}

function initialStability(rating: Rating): number {
  return clampStability(DEFAULT_W[rating - 1]);
}

function initialDifficulty(rating: Rating): number {
  // FSRS v5 initial difficulty: w4 - exp(w5 * (G - 1)) + 1
  const d = DEFAULT_W[4] - Math.exp(DEFAULT_W[5] * (rating - 1)) + 1;
  return clampDifficulty(d);
}

function nextDifficulty(d: number, rating: Rating): number {
  const delta = -DEFAULT_W[6] * (rating - 3);
  const damped = d + delta * ((10 - d) / 9);
  const d0Easy = initialDifficulty(4);
  const reverted = DEFAULT_W[7] * d0Easy + (1 - DEFAULT_W[7]) * damped;
  return clampDifficulty(reverted);
}

function shortTermStability(s: number, rating: Rating): number {
  const sinc = Math.exp(DEFAULT_W[17] * (rating - 3 + DEFAULT_W[18]));
  return clampStability(s * sinc);
}

function nextRecallStability(d: number, s: number, r: number, rating: Rating): number {
  const hardPenalty = rating === 2 ? DEFAULT_W[15] : 1;
  const easyBonus = rating === 4 ? DEFAULT_W[16] : 1;
  const growth =
    Math.exp(DEFAULT_W[8]) *
    (11 - d) *
    Math.pow(s, -DEFAULT_W[9]) *
    (Math.exp((1 - r) * DEFAULT_W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return clampStability(s * (1 + growth));
}

function nextForgetStability(d: number, s: number, r: number): number {
  const sMin = s / Math.exp(DEFAULT_W[17] * DEFAULT_W[18]);
  const sf =
    DEFAULT_W[11] *
    Math.pow(d, -DEFAULT_W[12]) *
    (Math.pow(s + 1, DEFAULT_W[13]) - 1) *
    Math.exp((1 - r) * DEFAULT_W[14]);
  return clampStability(Math.min(sf, sMin));
}

export interface SchedulePreview {
  rating: Rating;
  label: string;
  sublabel: string;
  intervalText: string;
  nextState: FSRSCardState;
}

export function formatIntervalHuman(minutesOrDays: { minutes?: number; days?: number }): string {
  if (minutesOrDays.minutes !== undefined) {
    if (minutesOrDays.minutes < 60) {
      return `${Math.max(1, Math.round(minutesOrDays.minutes))} 分钟`;
    }
    const hrs = Math.round(minutesOrDays.minutes / 60);
    return `${hrs} 小时`;
  }
  const days = minutesOrDays.days ?? 1;
  if (days < 30) return `${days} 天`;
  if (days < 365) {
    const months = (days / 30).toFixed(days >= 90 ? 0 : 1).replace(/\.0$/, '');
    return `${months} 个月`;
  }
  const years = (days / 365).toFixed(1).replace(/\.0$/, '');
  return `${years} 年`;
}

/**
 * Compute the next FSRS card state for a given rating (1..4).
 */
export function scheduleFSRS(
  current: FSRSCardState,
  rating: Rating,
  desiredRetention = 0.9,
  now: Date = new Date(),
  rolloverHour?: number
): { next: FSRSCardState; intervalText: string } {
  const lastDate = current.lastReview ? new Date(current.lastReview) : null;
  const elapsedDays =
    lastDate && current.state !== 'new'
      ? Math.max(0, (now.getTime() - lastDate.getTime()) / 86_400_000)
      : 0;

  let nextState: MemoryState = current.state;
  let stability = current.stability;
  let difficulty = current.difficulty;
  let scheduledDays = 0;
  let lapses = current.lapses;
  let dueMs = now.getTime();
  let intervalText = '';

  if (current.state === 'new') {
    stability = initialStability(rating);
    difficulty = initialDifficulty(rating);

    if (rating === 1) {
      nextState = 'learning';
      dueMs = now.getTime() + 5 * 60_000; // 5 min
      intervalText = formatIntervalHuman({ minutes: 5 });
    } else if (rating === 2) {
      nextState = 'learning';
      dueMs = now.getTime() + 15 * 60_000; // 15 min
      intervalText = formatIntervalHuman({ minutes: 15 });
    } else if (rating === 3) {
      nextState = 'review';
      scheduledDays = nextIntervalDays(stability, desiredRetention);
      dueMs = getNextStudyDayStart(now, scheduledDays, rolloverHour).getTime();
      intervalText = formatIntervalHuman({ days: scheduledDays });
    } else {
      nextState = 'review';
      scheduledDays = Math.max(4, nextIntervalDays(stability, desiredRetention));
      dueMs = getNextStudyDayStart(now, scheduledDays, rolloverHour).getTime();
      intervalText = formatIntervalHuman({ days: scheduledDays });
    }
  } else if (current.state === 'learning' || current.state === 'relearning') {
    difficulty = nextDifficulty(current.difficulty || initialDifficulty(3), rating);
    stability = shortTermStability(Math.max(0.4, current.stability), rating);

    if (rating === 1) {
      nextState = current.state;
      dueMs = now.getTime() + 5 * 60_000;
      intervalText = formatIntervalHuman({ minutes: 5 });
    } else if (rating === 2) {
      nextState = current.state;
      dueMs = now.getTime() + 30 * 60_000;
      intervalText = formatIntervalHuman({ minutes: 30 });
    } else if (rating === 3) {
      nextState = 'review';
      scheduledDays = Math.max(1, nextIntervalDays(stability, desiredRetention));
      dueMs = getNextStudyDayStart(now, scheduledDays, rolloverHour).getTime();
      intervalText = formatIntervalHuman({ days: scheduledDays });
    } else {
      nextState = 'review';
      scheduledDays = Math.max(3, nextIntervalDays(stability * 1.35, desiredRetention));
      stability = clampStability(stability * 1.35);
      dueMs = getNextStudyDayStart(now, scheduledDays, rolloverHour).getTime();
      intervalText = formatIntervalHuman({ days: scheduledDays });
    }
  } else {
    // 'review' state
    const r = computeRetrievability(Math.max(0.05, elapsedDays), Math.max(0.2, current.stability));
    difficulty = nextDifficulty(current.difficulty, rating);

    if (rating === 1) {
      lapses += 1;
      nextState = 'relearning';
      stability = nextForgetStability(difficulty, current.stability, r);
      dueMs = now.getTime() + 10 * 60_000; // 10 min relearning step
      intervalText = formatIntervalHuman({ minutes: 10 });
    } else {
      nextState = 'review';
      stability = nextRecallStability(difficulty, current.stability, r, rating);
      const baseDays = nextIntervalDays(stability, desiredRetention);
      if (rating === 2) {
        scheduledDays = Math.max(1, Math.min(baseDays, Math.round(Math.max(1, current.scheduledDays) * 1.2)));
      } else if (rating === 3) {
        scheduledDays = Math.max(rating === 3 ? 2 : 1, baseDays);
      } else {
        scheduledDays = Math.max(baseDays + 2, Math.round(baseDays * 1.3));
      }
      dueMs = getNextStudyDayStart(now, scheduledDays, rolloverHour).getTime();
      intervalText = formatIntervalHuman({ days: scheduledDays });
    }
  }

  return {
    next: {
      state: nextState,
      stability,
      difficulty,
      elapsedDays: Number(elapsedDays.toFixed(2)),
      scheduledDays,
      reps: current.reps + 1,
      lapses,
      due: new Date(dueMs).toISOString(),
      lastReview: now.toISOString(),
      mastered: current.mastered ?? false,
      suspended: current.suspended ?? false,
    },
    intervalText,
  };
}

export const RATING_META: Record<Rating, { label: string; sublabel: string }> = {
  1: { label: '忘记', sublabel: '完全没印象' },
  2: { label: '模糊', sublabel: '想起来较吃力' },
  3: { label: '认识', sublabel: '正常回忆起' },
  4: { label: '熟知', sublabel: '脱口而出' },
};

export function previewAllRatings(
  current: FSRSCardState,
  desiredRetention = 0.9,
  now: Date = new Date(),
  rolloverHour?: number
): SchedulePreview[] {
  return ([1, 2, 3, 4] as Rating[]).map((rating) => {
    const { next, intervalText } = scheduleFSRS(
      current,
      rating,
      desiredRetention,
      now,
      rolloverHour
    );
    return {
      rating,
      label: RATING_META[rating].label,
      sublabel: RATING_META[rating].sublabel,
      intervalText,
      nextState: next,
    };
  });
}

export function isIntradayLearningStep(fsrs: FSRSCardState): boolean {
  return (
    (fsrs.state === 'learning' || fsrs.state === 'relearning') &&
    (!fsrs.scheduledDays || fsrs.scheduledDays < 1)
  );
}

export function isCardDue(
  fsrs: FSRSCardState,
  now: Date = new Date(),
  rolloverHour?: number
): boolean {
  if (fsrs.mastered || fsrs.suspended) return false;
  if (fsrs.state === 'new') return false;
  const dueMs = Date.parse(fsrs.due);
  if (!Number.isFinite(dueMs)) return false;
  // Sub-day short-term learning steps (e.g. 5m / 15m FSRS steps) unlock at their exact timestamp
  if (isIntradayLearningStep(fsrs)) {
    return dueMs <= now.getTime();
  }
  // Cross-day cards unlock for the ENTIRE target study day starting at `rolloverHour`
  // (so reviewing at 22:30 yesterday never forces waiting until 22:30 tonight!)
  const nextStudyDayStartMs = getNextStudyDayStart(now, 1, rolloverHour).getTime();
  return dueMs < nextStudyDayStartMs;
}

/** Shift due dates of all review/learning cards forward by `days` (Vacation / Postpone feature). */
export function postponeCardDue(fsrs: FSRSCardState, days: number): FSRSCardState {
  if (fsrs.state === 'new' || fsrs.mastered) return fsrs;
  const baseMs = new Date(fsrs.due).getTime();
  if (Number.isNaN(baseMs) || !Number.isFinite(days)) return fsrs;
  const shifted = new Date(baseMs + days * 86_400_000);
  return {
    ...fsrs,
    due: shifted.toISOString(),
  };
}
