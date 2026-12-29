import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { PlanCalendar } from '../src/components/PlanCalendar';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import { getPlanIndex, nearestPlanDate } from '../src/core/planView';
import { validateImportedDatabase } from '../src/core/importer';
import type { DMplanDatabase, PlanDefinition, PlanTask } from '../src/types/models';

const today = '2028-02-28'; // Monday just before leap day.
const tomorrow = '2028-02-29';
const previous = '2028-02-27';
const end = '2028-03-03';
function task(title: string, plan?: PlanDefinition): PlanTask {
  return {
    id: title, title, dueDate: plan?.endDate ?? plan?.startDate ?? today, priority: 'medium',
    completed: false, estimatedMinutes: 25, createdAt: '2028-02-26T00:00:00.000Z', plan,
  };
}

describe('计划与专注、今日页、侧栏和本地保存', () => {
  let root: Root;
  let container: HTMLDivElement;
  let db: DMplanDatabase;
  const key = 'dmplan_database_v1';
  const stored = () => JSON.parse(localStorage.getItem(key)!) as DMplanDatabase;
  const query = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const find = (label: string) => [...document.querySelectorAll('button')].find(node =>
    node.getAttribute('aria-label') === label || node.textContent === label
  )!;
  async function press(label: string) {
    const node = find(label);
    expect(node?.disabled, label).toBe(false);
    await act(async () => { node.click(); });
  }
  async function click(selector: string) {
    const node = query(selector);
    expect(node, selector).toBeTruthy();
    await act(async () => { node.click(); });
  }
  async function input(selector: string, value: string) {
    const node = query(selector);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
      node.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  const nav = () => click('[data-nav-id="planner"]');
  const flush = async (ms = 300) => act(async () => { vi.advanceTimersByTime(ms); });
  async function mount() {
    await act(async () => { root.render(<StrictMode><App /></StrictMode>); });
  }
  async function boot() {
    localStorage.setItem(key, JSON.stringify(db));
    await mount();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2028, 1, 28, 12, 0));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    db = createEmptyDatabase();
    db.settings.autoCheckUpdates = false;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.removeItem(key);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('周历与月历在有效年份边界保留四位年份，禁止选择越界日期', async () => {
    const onChange = vi.fn();
    async function show(date: string, monthly: boolean) {
      await act(async () => {
        root.render(<PlanCalendar date={date} today={today} monthly={monthly}
          onChange={onChange} summary={() => ({ total: 0, pending: 0 })} />);
      });
      expect(query(`[data-plan-date="${date}"][aria-pressed="true"]`)).toBeTruthy();
    }
    await show('0001-01-01', false);
    expect(find('上一周').disabled).toBe(true);
    await press('下一周');
    expect(onChange).toHaveBeenLastCalledWith('0001-01-08');
    await show('0099-12-31', true);
    await press('下个月');
    expect(onChange).toHaveBeenLastCalledWith('0100-01-31');
    await show('9999-12-31', true);
    expect(find('下个月').disabled).toBe(true);
    expect(query('[data-plan-date^="10000-"]')).toBeNull();
    await click('[data-testid="planner-due-date-trigger"]');
    expect(query('[data-date-key^="10000-"]')).toBeNull();
    expect(query('[data-testid="calendar-next-month"]').hasAttribute('disabled')).toBe(true);
  });

  it('从新建到重启保留区间打卡，只在完成日记一次，旧任务保持可用', async () => {
    const legacy = task('旧的单次任务');
    db.tasks = [legacy];
    await boot();
    await nav();
    await press('新建计划');
    await input('#plan-title', '二月底交报告');
    await input('#plan-end', tomorrow);
    await press('创建计划');
    expect(query('[data-nav-id="planner"]').textContent).toContain('2');
    await press('标记完成 · 二月底交报告');
    await flush();
    expect(stored().tasks[0].plan?.records).toEqual({ [today]: { amount: 1 } });
    expect(stored().tasks[1]).toEqual(legacy);
    expect(stored().tasks[0]).not.toHaveProperty('source');
    expect(stored().tasks[0]).not.toHaveProperty('day');
    await click(`[data-plan-date="${tomorrow}"]`);
    expect(container.textContent).not.toContain('二月底交报告');
    await act(async () => root.unmount());
    root = createRoot(container);
    await mount();
    expect(find('撤销完成 · 二月底交报告')).toBeTruthy();
    await press('标记完成 · 旧的单次任务');
    await flush();
    expect(stored().tasks[1]).toEqual({ ...legacy, completed: true });
    expect(query('[data-nav-id="planner"]').textContent).not.toMatch(/\d/);
  });

  it('数量按天保存，编辑后保留记录，日达标不划掉总目标，删除前可以取消', async () => {
    db.tasks = [task('数学题', {
      startDate: today, endDate: end, schedule: 'range', tracking: 'quantity',
      target: 100, unit: '道', missed: 'redistribute',
    })];
    await boot();
    await press('记录进度');
    await input('#plan-amount', '21');
    await press('保存进度');
    expect(container.textContent).toContain('累计 21 / 100 道');
    expect(query('[data-testid="today-task-row"]').dataset.completed).toBe('true');
    expect(query('[data-testid="task-title-text"]').dataset.completed).toBe('false');
    await nav();
    await press('编辑计划 · 数学题');
    await input('#plan-title', '练习册');
    await press('保存修改');
    await press('删除计划 · 练习册');
    await press('取消');
    await flush();
    expect(stored().tasks[0].plan?.records).toEqual({ [today]: { amount: 21 } });
    await click(`[data-plan-date="${tomorrow}"]`);
    expect(container.textContent).toContain('当日 0 道 · 建议 20 道');
    expect(find('记录进度')).toBeUndefined();
    await press('删除计划 · 练习册');
    await press('确认删除');
    await flush();
    expect(stored().tasks).toEqual([]);
  });

  it('子任务漏做可逐项补录，不会勾选今天的步骤，打满后侧栏同步清零', async () => {
    db.tasks = [task('锻炼', {
      schedule: 'daily', startDate: previous, tracking: 'subtasks', missed: 'carry',
      steps: [{ id: 'a', title: '拉伸' }, { id: 'b', title: '跑步' }],
      records: { [previous]: { stepIds: ['a'] } },
    })];
    await boot();
    await press('补录 · 建议补 1 次');
    await click('[role="dialog"] [role="checkbox"][aria-checked="false"]');
    expect(document.body.textContent).toContain('之前的任务都已完成');
    await press('完成');
    expect(container.textContent).toContain('今日已完成 0 / 2 项');
    await click('[data-testid="today-task-row"] [aria-checked="false"]');
    await click('[data-testid="today-task-row"] [aria-checked="false"]');
    await flush();
    expect(container.textContent).toContain('连续 2 次');
    expect(query('[data-nav-id="planner"]').textContent).not.toMatch(/\d/);
    expect(stored().tasks[0].plan?.records).toEqual({
      [previous]: { stepIds: ['a', 'b'] }, [today]: { stepIds: ['a', 'b'] },
    });
  });

  it('从今日进入专注，在计时结束后只自动计入一次，保留来源和备注', async () => {
    db.decks = createSeedDatabase().decks;
    const focus = task('读论文', {
      schedule: 'daily', startDate: today, tracking: 'focus', missed: 'skip',
      target: 120, unit: '分钟',
    });
    focus.linkedDeckId = db.decks[0].id;
    db.tasks = [focus];
    await boot();
    await press('去专注');
    await click('[data-testid="pomodoro-start-btn"]');
    await flush(25 * 60 * 1000);
    await flush();
    expect(stored().focusSessions).toHaveLength(1);
    expect(stored().focusSessions[0]).toMatchObject({
      minutes: 25, mode: 'pomodoro', linkedDeckId: focus.linkedDeckId, note: focus.title,
    });
    expect(container.textContent).toContain('今日 25 / 120 分钟');
    expect(stored().tasks[0].plan?.records).toBeUndefined();
    expect(stored().decks).toEqual(db.decks);
  });

  it('跨午夜打开的进度框固定原日期，保存时不会误记到次日', async () => {
    vi.setSystemTime(new Date(2028, 1, 28, 23, 59, 50));
    db.tasks = [task('刷题', {
      schedule: 'daily', tracking: 'quantity', target: 10, unit: '道', startDate: today, missed: 'skip',
    })];
    await boot();
    await press('记录进度');
    await input('#plan-amount', '8');
    await flush(31000);
    expect(query('[role="dialog"]').textContent).toContain(today);
    await press('保存进度');
    await flush();
    expect(stored().tasks[0].plan?.records).toEqual({ [today]: { amount: 8 } });
    expect(container.textContent).toContain('今日 0 / 10 道');
  });

  it('无效计划打开临时工作区，新增任务、切主题和关闭页面都不覆盖原库', async () => {
    db.tasks = [task('保留原内容', {
      schedule: 'daily', tracking: 'check', startDate: '2028-02-30', missed: 'carry',
    })];
    const original = JSON.stringify(db);
    await boot();
    expect(query('[role="alert"]').textContent).toContain('仅保留在内存');
    await nav();
    await input('form input.input-field', '临时操作');
    await press('添加计划');
    await flush();
    expect(container.textContent).toContain('临时操作');
    expect(localStorage.getItem(key)).toBe(original);
    await click('.theme-toggle-btn');
    await act(() => { window.dispatchEvent(new Event('pagehide')); });
    await flush(500);
    await act(() => { window.dispatchEvent(new Event('beforeunload')); });
    expect(localStorage.getItem(key)).toBe(original);
  });

  it('跨午夜自动切换今天，同时保留昨天的完成记录', async () => {
    vi.setSystemTime(new Date(2028, 1, 28, 23, 59, 50));
    db.tasks = [task('睡前阅读', {
      schedule: 'daily', startDate: today, tracking: 'check', missed: 'skip',
      records: { [today]: { amount: 1 } },
    })];
    await boot();
    await nav();
    expect(find('撤销完成 · 睡前阅读')).toBeTruthy();
    await flush(31000);
    expect(find('标记完成 · 睡前阅读')).toBeTruthy();
    expect(query('[data-testid="planner-due-date-value"]').textContent).toBe(tomorrow);
    expect(query('[data-nav-id="planner"]').textContent).toContain('1');
    expect(stored().tasks[0].plan?.records).toEqual({ [today]: { amount: 1 } });
  });
});

describe('计划数据兼容性', () => {
  const weekly = task('训练', {
    schedule: 'weekly', startDate: today, endDate: end, weekdays: [2, 4],
    tracking: 'subtasks', missed: 'redistribute', steps: [{ id: 's', title: '跑步' }],
    records: { [tomorrow]: { stepIds: ['s'] } },
  });
  it('休息日、启动前和截止后都能定位实际排期，日历和侧栏使用同一口径', () => {
    expect(nearestPlanDate(weekly, previous)).toBe(tomorrow);
    expect(nearestPlanDate(weekly, today)).toBe(tomorrow);
    expect(nearestPlanDate(weekly, end)).toBe('2028-03-02');
    const index = getPlanIndex({ ...createEmptyDatabase(), tasks: [weekly, task('单次')] });
    expect(index.summary(today)).toEqual({ total: 1, pending: 1 });
    expect(index.summary(tomorrow)).toEqual({ total: 1, pending: 0 });
    expect(index.list(today, 'habits')).toHaveLength(1);
    expect(index.list(today)).toHaveLength(1);
  });

  it('区间提前达标后只显示实际记录，能找回先记录再补打的日期', () => {
    const range = task('阅读', {
      schedule: 'range', startDate: today, endDate: end, tracking: 'quantity',
      target: 10, unit: '页', missed: 'redistribute',
      records: { [today]: { amount: 10 }, [tomorrow]: { amount: 5 } },
    });
    const index = getPlanIndex({ ...createEmptyDatabase(), tasks: [range] });
    expect(index.list(tomorrow)[0].day.amount).toBe(5);
    expect(index.list(end)).toEqual([]);
    expect(index.summary(end).total).toBe(0);
    expect(nearestPlanDate(range, '2028-03-04')).toBe(tomorrow);
    expect(index.list(end, 'range')[0].day.total).toBe(15);
  });

  it('清空手动记录再改为自动统计，截止后仍能定位实际达标日', () => {
    const range = task('专注', {
      schedule: 'range', tracking: 'focus', startDate: today, endDate: end,
      target: 25, unit: '分钟', missed: 'redistribute', records: {},
    });
    const metrics = { amounts: { [tomorrow]: 25 }, target: 25, unit: '分钟' };
    expect(nearestPlanDate(range, '2028-03-04', metrics)).toBe(tomorrow);
  });

  it('备份保留原任务和日期，错误的日期、子任务、联动和页码不会被导入', () => {
    const seed = createSeedDatabase();
    expect(validateImportedDatabase({ ...seed, tasks: [weekly, weekly] })).toBeNull();
    expect(validateImportedDatabase({ ...seed, tasks: [{ ...weekly, id: '' }] })).toBeNull();
    const input = { ...seed, tasks: [...seed.tasks, weekly] };
    const roundTrip = JSON.parse(JSON.stringify(input));
    expect(validateImportedDatabase(roundTrip)?.tasks).toEqual(input.tasks);
    for (const bad of [
      { startDate: '2028-02-30' }, { endDate: undefined }, { weekdays: [2, 2] },
      { weekdays: [0] }, { steps: [] }, { tracking: 'deck' }, { missed: 'unknown' },
      { records: { [today]: { stepIds: ['s'] } } },
      { records: { [tomorrow]: { stepIds: ['deleted'] } } },
      { records: { [tomorrow]: { amount: 1, stepIds: ['s'] } } },
    ]) {
      expect(validateImportedDatabase({ ...seed, tasks: [{ ...weekly, plan: { ...weekly.plan, ...bad } }] })).toBeNull();
    }
    expect(validateImportedDatabase({
      ...input, documents: [{ ...seed.documents[0], pdfProgressByDate: { [today]: -1 } }],
    })).toBeNull();
  });
});
