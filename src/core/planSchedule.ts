import type { PlanDefinition, PlanMetrics, PlanRecord, PlanTask } from '../types/models';

export interface PlanDay {
  active: boolean;
  completed: boolean;
  overallComplete: boolean;
  amount: number;
  target: number;
  total: number;
  goal: number | null;
  unit: string;
  daysLeft: number | null;
  streak: number;
  checkedSteps: string[];
  scheduled: number;
  doneDays: number;
  missedDays: number;
  makeupDays: number;
}

// These are calendar labels, not instants. UTC day numbers avoid 23/25-hour
// days and local timezone shifts when comparing, adding or counting dates.
const DAY = 86_400_000;

function serial(date: string): number {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) {
    return NaN;
  }
  const ms = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date ? ms / DAY : NaN;
}

const FIRST_DAY = serial('0001-01-01');
const LAST_DAY = serial('9999-12-31');

function dateKey(day: number): string {
  if (!Number.isInteger(day) || day < FIRST_DAY || day > LAST_DAY) return '';
  return new Date(day * DAY).toISOString().slice(0, 10);
}

export function isValidPlanDate(date: string): boolean {
  return Number.isFinite(serial(date));
}

export function addPlanDays(date: string, offset: number): string {
  return dateKey(serial(date) + offset);
}

/** Keep the selected day when possible and clamp it to a shorter month's last day. */
export function addPlanMonths(date: string, offset: number): string {
  if (!Number.isInteger(offset)) return '';
  const target = new Date(serial(date) * DAY);
  const day = target.getUTCDate();
  target.setUTCMonth(target.getUTCMonth() + offset + 1, 0);
  target.setUTCDate(Math.min(day, target.getUTCDate()));
  return dateKey(target.getTime() / DAY);
}

// Positions are one-based among *eligible* days. Index one may be later
// than startDate when the user picks only a subset of weekdays.
function calendar(plan: PlanDefinition) {
  const start = serial(plan.startDate);
  const open = !plan.endDate && (plan.schedule === 'daily' || plan.schedule === 'weekly');
  const end = plan.schedule === 'once' ? start : open ? Infinity : serial(plan.endDate ?? '');
  const offsets: number[] = [];
  for (let i = 0; i < 7; i++) {
    const weekday = ((start + i + 3) % 7 + 7) % 7 + 1; // 1970-01-01 was Thursday.
    if (plan.schedule !== 'weekly' || (Array.isArray(plan.weekdays) && plan.weekdays.includes(weekday))) offsets.push(i);
  }
  const active = (day: number) =>
    start <= day && day <= end && offsets.includes((day - start) % 7);
  function through(day: number): number {
    const span = Math.min(day, end) - start + 1;
    if (!(span > 0) || !offsets.length) return 0;
    const remainder = span % 7;
    let n = Math.floor(span / 7) * offsets.length;
    for (const offset of offsets) if (offset < remainder) n++;
    return n;
  }
  function at(position: number): string {
    const wholeWeeks = Math.floor((position - 1) / offsets.length);
    return dateKey(start + 7 * wholeWeeks + offsets[(position - 1) % offsets.length]);
  }
  return { active, through, at, total: open ? null : through(end) };
}

export function countPlanDays(plan: PlanDefinition, from: string, to: string): number {
  const first = serial(from);
  const last = serial(to);
  if (!(first <= last)) return 0;
  const dates = calendar(plan);
  return dates.through(last) - dates.through(first - 1);
}

export function isPlanDate(task: PlanTask, date: string): boolean {
  return task.plan
    ? calendar(task.plan).active(serial(date))
    : task.dueDate === date && isValidPlanDate(date);
}

function nonnegative(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : 0;
}

function manualSteps(plan: PlanDefinition, record?: PlanRecord): string[] {
  if (!Array.isArray(record?.stepIds) || !Array.isArray(plan.steps)) return [];
  const ids = new Set(record.stepIds);
  return plan.steps.filter(step => ids.has(step.id)).map(step => step.id);
}

function legacyDay(task: PlanTask, date: string): PlanDay {
  const active = isPlanDate(task, date);
  const valid = isValidPlanDate(date) && isValidPlanDate(task.dueDate);
  const scheduled = Number(valid && date >= task.dueDate);
  const total = task.completed ? scheduled : 0;
  return {
    active, completed: active && !!total, overallComplete: !!total,
    amount: active ? total : 0, target: active ? 1 : 0, unit: '次',
    total, goal: 1, daysLeft: Number(valid && date <= task.dueDate),
    checkedSteps: [], scheduled, doneDays: total, streak: total,
    missedDays: active ? 0 : scheduled - total, makeupDays: 0,
  };
}

/**
 * Prepare once per task for calendar grids. Only explicit records are indexed;
 * looking up a date never generates a task per day or mutates the task.
 */
export function createPlanDayReader(task: PlanTask, metrics?: PlanMetrics): (date: string) => PlanDay {
  const plan = task.plan;
  if (!plan) return date => legacyDay(task, date);
  const dates = calendar(plan);
  const { schedule, tracking, missed } = plan;
  const recurring = schedule === 'weekly' || schedule === 'daily';
  const checklist = tracking === 'check' || tracking === 'subtasks';
  const onceOnly = checklist && !recurring;
  const linked = tracking === 'deck' || tracking === 'reading';
  const automatic = linked || tracking === 'focus';
  const unit = tracking === 'check' ? '次' : tracking === 'subtasks' ? '项'
    : metrics?.unit || plan.unit || (tracking === 'focus' ? '分钟' : '个');
  const base = tracking === 'check' ? 1 : tracking === 'subtasks' ? plan.steps?.length ?? 0
    : nonnegative(metrics?.target ?? plan.target);
  const goal = dates.total === null ? null : recurring ? base * dates.total : base;
  const initial = linked ? nonnegative(metrics?.initial) : 0;
  const available = !metrics?.unavailable && base > 0 && (!automatic || !!metrics);
  const records = plan.records ?? {};
  const amounts = metrics?.amounts ?? {};

  // A range is a single total; daily and weekly plans promise a quantity
  // per occurrence. Never transfer extra work on a habit to a future day.
  function quota(position: number, before: number): number {
    if (checklist || schedule === 'once') return base;
    if (linked || (missed === 'redistribute' && dates.total !== null)) {
      const days = (dates.total ?? 0) - position + 1;
      return days > 0 ? Math.ceil(Math.max(0, (goal ?? 0) - before) / days) : 0;
    }
    if (recurring) return missed === 'skip' ? base : Math.max(0, base * position - before);
    const days = dates.total || 1;
    const cumulative = (n: number) => Math.ceil(n * base / days);
    const already = missed === 'carry' ? before : cumulative(position - 1);
    return Math.min(Math.max(0, base - before), Math.max(0, cumulative(position) - already));
  }

  const baseline = { position: 0, amount: 0, target: 0, total: initial, doneDays: 0, lastDone: 0, streak: 0 };
  const history: (typeof baseline)[] = [baseline];
  const stepDates = new Map<string, string>();
  for (const key of Object.keys(automatic ? amounts : records).sort()) {
    const day = serial(key);
    if (!dates.active(day)) continue;
    const position = dates.through(day);
    const previous = history[history.length - 1];
    const target = quota(position, previous.total);
    let amount = nonnegative(automatic ? amounts[key] : records[key]?.amount);
    if (tracking === 'check') amount = Number(amount > 0);
    if (tracking === 'subtasks') {
      const steps = manualSteps(plan, records[key]);
      if (recurring) amount = steps.length;
      else {
        for (const id of steps) if (!stepDates.has(id)) stepDates.set(id, key);
        amount = stepDates.size;
      }
    }
    const credited = missed === 'skip' ? Math.min(amount, base) : amount;
    const total = onceOnly ? Math.max(previous.total, amount)
      : recurring ? Math.min(base * position, previous.total + credited) : previous.total + amount;
    const done = available && target > 0 && amount >= target;
    history.push({
      position, amount, target, total,
      doneDays: previous.doneDays + Number(done),
      lastDone: done ? position : previous.lastDone,
      streak: done ? (previous.lastDone === position - 1 ? previous.streak + 1 : 1) : previous.streak,
    });
  }

  return date => {
    const day = serial(date);
    const active = dates.active(day);
    const elapsed = dates.through(day);
    const prior = elapsed - Number(active);
    const daysLeft = dates.total === null ? null : dates.total - prior;
    let lo = 0, hi = history.length;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (history[mid].position <= elapsed) lo = mid;
      else hi = mid;
    }
    const state = history[lo];
    const hasToday = active && state.position === elapsed;
    const total = elapsed > 0 ? state.total : 0;
    const overallComplete = available && goal !== null && goal > 0 && total >= goal;
    const amount = !active ? 0 : onceOnly ? total : hasToday ? state.amount : 0;
    const target = !active ? 0 : hasToday ? state.target : quota(elapsed, total);
    const completed = active && available && (overallComplete || (target > 0 && amount >= target));
    const doneDays = onceOnly ? Number(overallComplete) : state.doneDays;
    const scheduled = onceOnly ? Number(elapsed > 0) : elapsed;
    const doneBefore = hasToday ? history[lo - 1].doneDays : state.doneDays;
    const missedDays = onceOnly ? Number(daysLeft === 0 && !overallComplete) : prior - doneBefore;
    const makeupDays = !active || !recurring || !checklist || missed === 'skip' ? 0
      : missed === 'redistribute' && daysLeft ? Math.ceil(missedDays / daysLeft) : missedDays;
    // Weekends/rest days do not break a streak; today is still in progress.
    const streak = onceOnly ? doneDays : state.lastDone >= prior ? state.streak : 0;
    const checkedSteps = tracking !== 'subtasks' || !elapsed ? [] : recurring
      ? (active ? manualSteps(plan, records[date]) : [])
      : [...stepDates].filter(([, when]) => when <= date).map(([id]) => id);
    return {
      active, completed, overallComplete, amount, target, total, goal, unit, daysLeft,
      streak, checkedSteps, scheduled, doneDays, missedDays, makeupDays,
    };
  };
}

export function getPlanDay(task: PlanTask, date: string, metrics?: PlanMetrics): PlanDay {
  return createPlanDayReader(task, metrics)(date);
}

/** Page through gaps between completed occurrences instead of walking empty years. */
export function getPlanBacklog(task: PlanTask, date: string, limit = 7, offset = 0): string[] {
  const p = task.plan;
  if (!p || !['daily', 'weekly'].includes(p.schedule) || !['check', 'subtasks'].includes(p.tracking)) return [];
  if (!Number.isSafeInteger(limit) || limit <= 0 || !Number.isSafeInteger(offset) || offset < 0) return [];
  const dates = calendar(p);
  const end = dates.through(serial(date) - 1);
  if (!end) return [];
  const done = Object.keys(p.records ?? {}).sort().filter(key => {
    if (key >= date || !dates.active(serial(key))) return false;
    const record = p.records?.[key];
    return p.tracking === 'check' ? nonnegative(record?.amount) > 0
      : !!p.steps?.length && manualSteps(p, record).length === p.steps.length;
  });
  let position = 1;
  const result: string[] = [];
  for (const key of [...done, null]) {
    const next = key ? dates.through(serial(key)) : end + 1;
    const skip = Math.min(next - position, offset);
    position += skip;
    offset -= skip;
    while (position < next && result.length < limit) result.push(dates.at(position++));
    if (result.length >= limit) break;
    position = next + 1;
  }
  return result;
}

/** Absolute amounts make corrections and undo idempotent. Zero removes the record. */
export function setPlanAmount(task: PlanTask, date: string, amount: number): PlanTask {
  if (!isPlanDate(task, date) || !Number.isSafeInteger(amount) || amount < 0) return task;
  const p = task.plan;
  if (!p) return { ...task, completed: amount > 0 };
  if (p.tracking !== 'check' && p.tracking !== 'quantity') return task;
  const records = { ...p.records };
  if (p.tracking === 'check') {
    amount = Number(amount > 0);
    if (p.schedule === 'range') {
      const dates = calendar(p);
      for (const key of Object.keys(records)) {
        if (!dates.active(serial(key))) continue;
        if (amount && key <= date && records[key]?.amount) return task;
        if (amount || key <= date) delete records[key];
      }
    }
  }
  if (amount) records[date] = { amount };
  else delete records[date];
  return { ...task, plan: { ...p, records } };
}

export function togglePlanStep(task: PlanTask, date: string, stepId: string): PlanTask {
  const p = task.plan;
  if (!p || p.tracking !== 'subtasks' || !Array.isArray(p.steps)
      || !p.steps.some(step => step.id === stepId) || !isPlanDate(task, date)) return task;
  const records = { ...p.records };
  // A range has one completion date per step. Backdating moves an existing
  // later completion; undoing it must not cause the step to reappear later.
  const dates = calendar(p);
  const keys = p.schedule === 'range' ? Object.keys(records) : [date];
  let checked = false;
  for (const key of keys) {
    const ids = records[key]?.stepIds;
    if (!Array.isArray(ids) || !ids.includes(stepId) || !dates.active(serial(key))) continue;
    if (key <= date) checked = true;
    const remaining = ids.filter(id => id !== stepId);
    if (remaining.length) records[key] = { stepIds: remaining };
    else delete records[key];
  }
  if (!checked) records[date] = { stepIds: [...manualSteps(p, records[date]), stepId] };
  return { ...task, plan: { ...p, records } };
}
