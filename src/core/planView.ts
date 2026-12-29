import type { DMplanDatabase, PlanMetrics, PlanTask } from '../types/models';
import { addPlanDays, createPlanDayReader, isPlanDate, type PlanDay } from './planSchedule';
import { getPlanMetricsMap } from './planLinks';

/** Only `source` is a stored task. Completion belongs to a date, never the whole series. */
export interface PlanOccurrence extends PlanTask {
  source: PlanTask;
  date: string;
  day: PlanDay;
  metrics?: PlanMetrics;
}

export type PlanView = 'day' | 'range' | 'habits' | 'calendar';

export function isRecurring(task: PlanTask) {
  return task.plan?.schedule === 'daily' || task.plan?.schedule === 'weekly';
}

export function isAutomatic(task: PlanTask) {
  return ['focus', 'deck', 'reading'].includes(task.plan?.tracking ?? '');
}

export function scheduleLabel(task: PlanTask): string {
  const plan = task.plan;
  if (!plan || plan.schedule === 'once') return '单次任务';
  if (plan.schedule === 'daily') return '每天';
  if (plan.schedule === 'range') return '日期区间';
  return '每周' + (plan.weekdays ?? []).map((n) => ' 一二三四五六日'[n]).join('、');
}

export function nearestPlanDate(task: PlanTask, today: string, metrics?: PlanMetrics) {
  const p = task.plan;
  if (!p) return task.dueDate;
  if (p.schedule === 'range' && p.endDate && today > p.endDate) {
    const read = createPlanDayReader(task, metrics);
    if (read(p.endDate).overallComplete) {
      // A later manual entry must stay editable after a backfill completed the goal earlier.
      if (p.records && !isAutomatic(task)) return Object.keys(p.records).sort().at(-1) ?? p.startDate;
      const days = [p.startDate, ...Object.keys(metrics?.amounts ?? {}).sort()];
      return days.find(key => read(key).overallComplete) ?? p.endDate;
    }
  }
  const start = today < p.startDate ? p.startDate : today;
  for (let offset = 0; offset < 7; offset++) {
    const next = addPlanDays(start, offset);
    if (isPlanDate(task, next)) return next;
  }
  const end = p.endDate && p.endDate < today ? p.endDate : today;
  for (let offset = 0; offset < 7; offset++) {
    const past = addPlanDays(end, -offset);
    if (isPlanDate(task, past)) return past;
  }
  return p.startDate;
}

function buildPlanIndex(db: DMplanDatabase) {
  const metrics = getPlanMetricsMap(db);
  const items = db.tasks.map(source => {
    const linked = metrics.get(source.id);
    const read = createPlanDayReader(source, linked);
    // Completing a range on Monday shouldn't award more check-ins on Tuesday.
    // The full series remains accessible in the long-term overview for corrections.
    function appears(date: string, day: PlanDay) {
      if (!day.active) return false;
      if (source.plan?.schedule !== 'range' || !day.overallComplete || date === source.plan.startDate) return true;
      if (source.plan.records?.[date]) return true;
      return !read(addPlanDays(date, -1)).overallComplete;
    }
    return { source, metrics: linked, read, appears };
  });

  function list(date: string, view: PlanView = 'day'): PlanOccurrence[] {
    const rows: PlanOccurrence[] = [];
    const byDate = view === 'day' || view === 'calendar';
    for (const { source, read, appears, metrics } of items) {
      if (view === 'range' && source.plan?.schedule !== 'range') continue;
      if (view === 'habits' && !isRecurring(source)) continue;
      const day = read(date);
      if (byDate && !appears(date, day)) continue;
      rows.push({ ...source, source, date, day, metrics, completed: day.active ? day.completed : day.overallComplete });
    }
    return rows;
  }

  function summary(date: string) {
    let total = 0;
    let pending = 0;
    for (const { read, appears } of items) {
      const day = read(date);
      if (!appears(date, day)) continue;
      total++;
      if (!day.completed) pending++;
    }
    return { total, pending };
  }
  return { list, summary };
}

// App state is immutable. Share computed metrics across the sidebar, Today and the calendar.
const cache = new WeakMap<DMplanDatabase, ReturnType<typeof buildPlanIndex>>();
export function getPlanIndex(db: DMplanDatabase) {
  let index = cache.get(db);
  if (!index) {
    index = buildPlanIndex(db);
    cache.set(db, index);
  }
  return index;
}
