import { describe, expect, it } from 'vitest';
import {
  addPlanDays, addPlanMonths, countPlanDays, createPlanDayReader, getPlanBacklog, getPlanDay,
  isPlanDate, isValidPlanDate, setPlanAmount, togglePlanStep,
} from '../src/core/planSchedule';
import type { PlanDefinition, PlanMetrics, PlanTask } from '../src/types/models';

const mon = '2026-01-05';
const tue = '2026-01-06';
const wed = '2026-01-07';
const thu = '2026-01-08';
const fri = '2026-01-09';
const sat = '2026-01-10';
const nextMon = '2026-01-12';
const steps = [{ id: 'a', title: '阅读' }, { id: 'b', title: '笔记' }];
const legacy: PlanTask = {
  id: 'task', title: '复习', dueDate: mon, priority: 'medium',
  completed: false, estimatedMinutes: 25, createdAt: '2026-01-05T08:00:00Z',
};

function task(options: Partial<PlanDefinition> = {}): PlanTask {
  return {
    ...legacy,
    plan: { schedule: 'daily', startDate: mon, endDate: wed, tracking: 'check', missed: 'skip', ...options },
  };
}

describe('plan calendar', () => {
  it('clamps monthly navigation to valid dates and preserves four-digit years', () => {
    expect(addPlanMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addPlanMonths('2027-03-31', -1)).toBe('2027-02-28');
    expect(addPlanMonths('0100-01-31', -1)).toBe('0099-12-31');
    expect(addPlanMonths('9999-12-31', 1)).toBe('');
    expect(addPlanMonths('0001-01-01', -1)).toBe('');
    expect(addPlanMonths('2027-02-29', 1)).toBe('');
    expect(addPlanMonths(mon, 0.5)).toBe('');
  });

  it('validates real calendar dates and adds days across month, year and DST boundaries', () => {
    for (const date of ['2025-02-29', '2024-04-31', '2026-1-05', '2026-01-05T00:00:00Z', '0000-01-01', '']) {
      expect(isValidPlanDate(date)).toBe(false);
      expect(addPlanDays(date, 1)).toBe('');
    }
    expect(addPlanDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addPlanDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addPlanDays('2026-03-07', 2)).toBe('2026-03-09');
    expect(addPlanDays('2026-10-31', 2)).toBe('2026-11-02');
    expect(addPlanDays('0001-01-01', -1)).toBe('');
    expect(addPlanDays('9999-12-31', 1)).toBe('');
    expect(addPlanDays(mon, 0.5)).toBe('');
  });

  it('clips inclusive counts to the plan and ignores invalid or empty periods', () => {
    const plan = task().plan!;
    expect(countPlanDays(plan, '2025-01-01', '2027-01-01')).toBe(3);
    expect(countPlanDays(plan, tue, tue)).toBe(1);
    expect(countPlanDays(plan, tue, mon)).toBe(0);
    expect(countPlanDays(plan, 'invalid', wed)).toBe(0);
    expect(countPlanDays({ ...plan, endDate: '2025-12-31' }, mon, wed)).toBe(0);
    expect(countPlanDays({ ...plan, schedule: 'weekly', weekdays: [] }, mon, wed)).toBe(0);
    const once = task({ schedule: 'once' });
    expect(countPlanDays(once.plan!, mon, sat)).toBe(1);
    expect(isPlanDate(once, tue)).toBe(false);
  });

  it('matches enumerated ISO weekdays for all selections, including pre-1970 dates', () => {
    for (const startDate of ['1968-02-23', '2026-12-29']) {
      const endDate = addPlanDays(startDate, 24);
      for (let mask = 0; mask < 128; mask++) {
        const weekdays = [1, 2, 3, 4, 5, 6, 7].filter(d => mask & (1 << (d - 1)));
        const plan = task({ schedule: 'weekly', weekdays: [...weekdays, ...weekdays], startDate, endDate }).plan!;
        let expected = 0;
        for (let i = 2; i <= 24; i++) {
          const weekday = new Date(addPlanDays(startDate, i)).getUTCDay() || 7;
          if (weekdays.includes(weekday)) expected++;
        }
        expect(countPlanDays(plan, addPlanDays(startDate, 2), addPlanDays(endDate, 1))).toBe(expected);
      }
    }
  });

  it('keeps old single tasks compatible and does not expose future completions', () => {
    const done = setPlanAmount(legacy, mon, 1);
    expect(legacy.completed).toBe(false);
    expect(done.completed).toBe(true);
    expect(getPlanDay(done, '2026-01-04')).toMatchObject({ active: false, total: 0, daysLeft: 1 });
    expect(getPlanDay(done, mon)).toMatchObject({ active: true, completed: true, amount: 1 });
    expect(getPlanDay(done, tue)).toMatchObject({ active: false, overallComplete: true, total: 1 });
    expect(setPlanAmount(done, tue, 0)).toBe(done);
    expect(setPlanAmount(done, mon, 0)).toEqual(legacy);
  });
});

describe('range plans', () => {
  it('uses one shared check, supports backdating and undo, and preserves historical views', () => {
    const original = task({ schedule: 'range' });
    const done = setPlanAmount(original, tue, 1);
    const read = createPlanDayReader(done);
    expect(read(mon)).toMatchObject({ amount: 0, completed: false, scheduled: 1 });
    expect(read(wed)).toMatchObject({ amount: 1, completed: true, overallComplete: true, doneDays: 1 });
    expect(read(thu)).toMatchObject({ active: false, amount: 0, overallComplete: true, total: 1 });
    expect(setPlanAmount(done, mon, 1).plan?.records).toEqual({ [mon]: { amount: 1 } });
    expect(setPlanAmount(done, wed, 0).plan?.records).toEqual({});
    expect(original.plan?.records).toBeUndefined();
  });

  it('moves a backdated step, preserves other steps and never resurrects a step after undo', () => {
    const plan = task({ schedule: 'range', tracking: 'subtasks', steps });
    const done = togglePlanStep(togglePlanStep(plan, wed, 'a'), wed, 'b');
    const earlier = togglePlanStep(done, mon, 'a');
    expect(earlier.plan?.records).toEqual({ [mon]: { stepIds: ['a'] }, [wed]: { stepIds: ['b'] } });
    expect(getPlanDay(done, mon).checkedSteps).toEqual([]);
    expect(getPlanDay(earlier, tue)).toMatchObject({ checkedSteps: ['a'], amount: 1, goal: 2, completed: false });
    expect(getPlanDay(earlier, wed)).toMatchObject({ checkedSteps: ['a', 'b'], total: 2, completed: true });
    const undone = togglePlanStep(earlier, tue, 'a');
    expect(getPlanDay(undone, wed)).toMatchObject({ checkedSteps: ['b'], total: 1, completed: false });
    expect(togglePlanStep(undone, mon, 'missing')).toBe(undone);
    expect(togglePlanStep(undone, fri, 'a')).toBe(undone);
  });

  it.each([['skip', 3], ['carry', 6], ['redistribute', 5]] as const)(
    'applies %s to a single uneven goal, updates later suggestions and handles corrections',
    (missed, expected) => {
      const plan = task({ schedule: 'range', tracking: 'quantity', missed, target: 10, unit: '页' });
      const partial = setPlanAmount(setPlanAmount(plan, mon, 4), mon, 1);
      expect(getPlanDay(partial, mon)).toMatchObject({ target: 4, amount: 1, total: 1, goal: 10, unit: '页' });
      expect(getPlanDay(partial, tue)).toMatchObject({ target: expected, amount: 0, daysLeft: 2 });
      const done = setPlanAmount(partial, tue, 9);
      expect(getPlanDay(done, tue)).toMatchObject({ total: 10, completed: true, overallComplete: true });
      expect(getPlanDay(done, wed)).toMatchObject({ amount: 0, target: 0, completed: true });
      expect(getPlanDay(done, thu)).toMatchObject({ active: false, completed: false, overallComplete: true, daysLeft: 0 });
      expect(setPlanAmount(done, tue, 0)).toEqual(partial);
      for (const invalid of [-1, 1.5, NaN, Infinity]) expect(setPlanAmount(done, tue, invalid)).toBe(done);
    },
  );
});

describe('recurring plans', () => {
  it('counts actual scheduled streaks across rest days, partial today and missed days', () => {
    const weekly = task({ schedule: 'weekly', weekdays: [1, 3, 5], endDate: undefined });
    const done = setPlanAmount(setPlanAmount(weekly, mon, 1), wed, 1);
    const read = createPlanDayReader(done);
    expect(setPlanAmount(done, tue, 1)).toBe(done);
    expect(read(tue)).toMatchObject({ active: false, streak: 1, scheduled: 1 });
    expect(read(thu)).toMatchObject({ streak: 2, doneDays: 2, goal: null, daysLeft: null });
    expect(read(fri)).toMatchObject({ streak: 2, scheduled: 3, completed: false, missedDays: 0 });
    expect(read(sat)).toMatchObject({ streak: 0, missedDays: 1 });
    expect(getPlanDay(setPlanAmount(done, nextMon, 1), nextMon)).toMatchObject({
      streak: 1, doneDays: 3, scheduled: 4, completed: true, overallComplete: false,
    });
  });

  it.each([['skip', 10, 14], ['carry', 16, 20], ['redistribute', 13, 17]] as const)(
    'uses %s for daily targets without pre-completing tomorrow', (missed, target, total) => {
      const base = task({ tracking: 'quantity', target: 10, missed });
      const partial = setPlanAmount(base, mon, 4);
      const done = setPlanAmount(partial, tue, target);
      expect(getPlanDay(done, tue)).toMatchObject({
        target, total, completed: true, doneDays: 1, goal: 30, overallComplete: false,
      });
      const extra = setPlanAmount(base, mon, 100);
      expect(getPlanDay(extra, mon)).toMatchObject({ amount: 100, total: 10, doneDays: 1 });
      expect(getPlanDay(extra, tue)).toMatchObject({ amount: 0, target: 10, completed: false });
    },
  );

  it.each([['skip', 0], ['carry', 3], ['redistribute', 2]] as const)(
    'recommends %s makeups for missing checklists and recomputes after retroactive edits',
    (missed, makeupDays) => {
      const plan = task({ tracking: 'subtasks', steps, missed, endDate: fri });
      const partial = togglePlanStep(plan, mon, 'a');
      expect(getPlanDay(partial, thu)).toMatchObject({ missedDays: 3, makeupDays, checkedSteps: [], total: 1 });
      expect(getPlanBacklog(partial, thu, 2)).toEqual([mon, tue]);
      const mondayDone = togglePlanStep(partial, mon, 'b');
      expect(getPlanDay(mondayDone, thu)).toMatchObject({ missedDays: 2, doneDays: 1, goal: 10, total: 2 });
      expect(getPlanBacklog(mondayDone, thu, 2, 1)).toEqual([wed]);
      expect(getPlanBacklog(mondayDone, sat)).toEqual([tue, wed, thu, fri]);
    },
  );

  it('paginates sparse weekly gaps, even for an indefinite calendar', () => {
    const weekly = task({ schedule: 'weekly', weekdays: [1, 3, 5], missed: 'carry', endDate: undefined });
    const done = setPlanAmount(weekly, wed, 1);
    expect(getPlanBacklog(done, nextMon)).toEqual([mon, fri]);
    expect(getPlanBacklog(done, nextMon, 1, 1)).toEqual([fri]);
    expect(getPlanBacklog(done, nextMon, 1, 2)).toEqual([]);
    expect(getPlanBacklog(done, 'invalid')).toEqual([]);
    expect(getPlanDay(done, nextMon)).toMatchObject({ missedDays: 2, makeupDays: 2, target: 1 });
    const long = task({ startDate: '0001-01-01', endDate: undefined });
    expect(getPlanBacklog(long, '9999-12-31', 7, 3_652_056)).toEqual(['9999-12-29', '9999-12-30']);
    expect(long.plan?.records).toBeUndefined();
  });
});

describe('linked progress', () => {
  it.each(['deck', 'reading'] as const)('includes the initial %s progress and excludes future data', tracking => {
    const plan = task({ tracking, schedule: 'range', target: 999 });
    const metrics: PlanMetrics = {
      initial: 2, target: 11, unit: '项', amounts: {
        '2026-01-04': 8, [mon]: 4, [tue]: 1, [wed]: 4, [thu]: 100,
      },
    };
    const read = createPlanDayReader(plan, metrics);
    expect(read('2026-01-04')).toMatchObject({ active: false, total: 0, daysLeft: 3, overallComplete: false });
    expect(read(mon)).toMatchObject({ total: 6, target: 3, goal: 11, amount: 4, completed: true, overallComplete: false });
    expect(read(tue)).toMatchObject({ total: 7, target: 3, amount: 1, completed: false });
    expect(read(wed)).toMatchObject({ total: 11, target: 4, amount: 4, completed: true, overallComplete: true });
    expect(read(thu)).toMatchObject({ total: 11, daysLeft: 0, overallComplete: true });
    expect(setPlanAmount(plan, mon, 5)).toBe(plan);
    const missing = { ...metrics, unavailable: '资料不存在', target: 0, initial: 0, amounts: {} };
    expect(getPlanDay(plan, mon, missing)).toMatchObject({ completed: false, overallComplete: false, goal: 0 });
  });

  it('applies a weekly focus quota only on selected weekdays and ignores manual records', () => {
    const plan = task({
      schedule: 'weekly', weekdays: [1, 3], tracking: 'focus',
      target: 20, missed: 'carry', records: { [mon]: { amount: 99 } },
    });
    const read = createPlanDayReader(plan, { unit: '分钟', amounts: { [mon]: 12.5, [tue]: 40, [wed]: 27.5 } });
    expect(read(tue)).toMatchObject({ active: false, total: 12.5, goal: 40, daysLeft: 1 });
    expect(read(wed)).toMatchObject({ amount: 27.5, target: 27.5, total: 40, doneDays: 1, overallComplete: true });
    expect(setPlanAmount(plan, mon, 20)).toBe(plan);
  });
});
