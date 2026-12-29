import type { PlanTask, ReadingDocument } from '../types/models';
import { countPlanDays, isPlanDate, isValidPlanDate } from './planSchedule';

const object = (value: unknown) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown) => typeof value === 'string' && Boolean(value.trim());
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/** Check the additional fields before importing a backup or accepting a sync snapshot.
 * A detached source is still a valid plan and can be reassigned from the editor.
 */
export function validPlanTask(task: PlanTask): boolean {
  if (!object(task) || typeof task.title !== 'string' || typeof task.dueDate !== 'string') return false;
  if ([task.note, task.linkedDeckId, task.linkedDocId].some(v => v != null && typeof v !== 'string')) return false;
  const p = task.plan;
  if (p == null) return true;
  if (!object(p) || !['once', 'range', 'daily', 'weekly'].includes(p.schedule) ||
    !['check', 'quantity', 'subtasks', 'deck', 'focus', 'reading'].includes(p.tracking) ||
    !['skip', 'carry', 'redistribute'].includes(p.missed) || !isValidPlanDate(p.startDate)) return false;
  if (p.endDate !== undefined && (!isValidPlanDate(p.endDate) || p.endDate < p.startDate)) return false;
  if ((p.schedule === 'range' || p.missed === 'redistribute') && !p.endDate) return false;
  if (p.schedule === 'once' && p.endDate !== p.startDate) return false;
  if (p.schedule !== 'weekly' && p.weekdays !== undefined) return false;
  if (p.tracking !== 'subtasks' && p.steps !== undefined) return false;
  if (p.schedule === 'weekly') {
    const days = p.weekdays;
    if (!Array.isArray(days) || !days.length || days.length > 7 ||
      new Set(days).size !== days.length || !days.every(d => Number.isInteger(d) && d >= 1 && d <= 7) ||
      !countPlanDays(p, p.startDate, p.endDate ?? '9999-12-31')) return false;
  }
  if ((p.tracking === 'deck' || p.tracking === 'reading') && p.schedule !== 'range') return false;
  if ((p.tracking === 'quantity' || p.tracking === 'focus') &&
    (!count(p.target) || p.target < 1 || p.target > 9999999 || !nonempty(p.unit))) return false;

  const steps = new Set<string>();
  if (p.tracking === 'subtasks') {
    if (!Array.isArray(p.steps) || !p.steps.length) return false;
    for (const step of p.steps) {
      if (!step || !nonempty(step.id) || !nonempty(step.title) || steps.has(step.id)) return false;
      steps.add(step.id);
    }
  }

  if (p.records === undefined) return true;
  if (!object(p.records)) return false;
  return Object.entries(p.records).every(([date, record]) => {
    if (!object(record) || !isPlanDate(task, date)) return false;
    if (p.tracking === 'subtasks' ? 'amount' in record : 'stepIds' in record) return false;
    if (p.tracking === 'check') return record.amount === 0 || record.amount === 1;
    if (p.tracking === 'quantity') return count(record.amount);
    if (p.tracking !== 'subtasks') return false;
    const ids = record.stepIds;
    return Array.isArray(ids) && ids.length === new Set(ids).size && ids.every(id => steps.has(id));
  });
}

export function validPlanData(tasks?: PlanTask[], documents?: ReadingDocument[]): boolean {
  if (tasks != null) {
    if (!Array.isArray(tasks)) return false;
    const ids = new Set<string>();
    for (const task of tasks) {
      if (!validPlanTask(task) || !nonempty(task.id) || ids.has(task.id)) return false;
      ids.add(task.id);
    }
  }
  return !Array.isArray(documents) || documents.every(doc => {
    if (!doc) return false;
    if (doc.pdfProgressBaseline != null && !count(doc.pdfProgressBaseline)) return false;
    if (Array.isArray(doc.sections) && doc.sections.some(s => s?.completedAt != null && typeof s.completedAt !== 'string')) return false;
    const pages = doc.pdfProgressByDate;
    return pages == null || (object(pages) &&
      Object.entries(pages).every(([key, page]) => isValidPlanDate(key) && count(page)));
  });
}
