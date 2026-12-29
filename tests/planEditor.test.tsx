import { act, StrictMode, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanEditorDialog } from '../src/components/PlanEditorDialog';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { PlanTask } from '../src/types/models';

type Props = ComponentProps<typeof PlanEditorDialog>;
const date = '2028-02-28'; // Monday, followed by a leap day.
const legacy: PlanTask = {
  id: 'task-1', createdAt: '2028-02-01T00:00:00.000Z', title: '第一轮复习', dueDate: date,
  priority: 'low', completed: false, estimatedMinutes: 35,
};

describe('计划编辑器', () => {
  let root: Root;
  let container: HTMLDivElement;
  const save = vi.fn<Props['onSave']>();
  const close = vi.fn();
  const field = (id: string) => document.getElementById('plan-' + id) as HTMLInputElement;
  const button = (label: string) => [...document.querySelectorAll('button')].find(node =>
    node.textContent === label || node.getAttribute('aria-label') === label
  )!;
  const radio = (value: string) => document.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!;
  const press = async (label: string) => {
    expect(button(label)?.disabled, label).toBe(false);
    await act(() => button(label).click());
  };
  const pick = async (value: string) => {
    expect(radio(value)?.disabled, value).toBe(false);
    await act(() => radio(value).click());
  };
  const input = async (id: string, value: string) => {
    const node = field(id);
    expect(node?.disabled, id).toBe(false);
    await act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!.call(node, value);
      node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    });
  };
  const render = async (options: Partial<Props> = {}) => {
    await act(async () => {
      root.render(
        <StrictMode>
          <PlanEditorDialog date={date} db={createEmptyDatabase()} onSave={save} onClose={close} {...options} />
        </StrictMode>
      );
    });
  };
  const preview = () => document.querySelector('[data-testid="plan-preview"]')?.textContent;
  const alert = () => document.querySelector('[role="alert"]')?.textContent;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    save.mockReset();
    close.mockReset();
    vi.unstubAllGlobals();
  });

  it('按自然日计算区间，拒绝空名称和反向范围，保存名称、优先级和备注', async () => {
    await render();
    expect(preview()).toContain('30 天');
    await press('创建计划');
    expect(alert()).toContain('计划名称');
    expect(document.activeElement).toBe(field('title'));
    await input('title', '  跑步  ');
    await input('note', '  带上水壶  ');
    await press('高');
    await input('end', '2028-02-27');
    await press('创建计划');
    expect(alert()).toContain('不能早于');
    expect(save).not.toHaveBeenCalled();
    await press('7 天');
    expect(field('end').value).toBe('2028-03-05');
    await press('创建计划');
    expect(save).toHaveBeenCalledExactlyOnceWith({
      title: '跑步', priority: 'high', note: '带上水壶', dueDate: '2028-03-05', completed: false, estimatedMinutes: 25,
      plan: { schedule: 'range', startDate: date, endDate: '2028-03-05', tracking: 'check', missed: 'skip' },
    });
  });

  it('每日任务默认长期执行，撤掉截止时不会保留均摊策略，也不会切入牌组或书籍', async () => {
    await render({ initialSchedule: 'daily' });
    expect(field('end')).toBeNull();
    expect(field('missed').value).toBe('skip');
    expect(radio('deck').disabled && radio('reading').disabled).toBe(true);
    await input('title', '散步');
    await press('设置结束日期');
    await input('missed', 'redistribute');
    await press('设置结束日期');
    expect(field('missed').value).toBe('skip');
    await input('missed', 'carry');
    await press('创建计划');
    expect(save.mock.calls[0][0]).toMatchObject({ dueDate: date });
    expect(save.mock.calls[0][0].plan).toEqual({ schedule: 'daily', startDate: date, tracking: 'check', missed: 'carry' });
  });

  it('每周可选多日，检查有效日期、整数和单位，按每次的目标保存', async () => {
    await render();
    await input('title', '做题');
    await pick('weekly');
    for (const label of ['周一', '周二', '周三', '周四', '周五']) await press(label);
    await press('创建计划');
    expect(alert()).toContain('至少选择一天');
    await press('周日');
    await press('设置结束日期');
    await input('end', '2028-02-29');
    expect(alert()).toContain('没有选中的星期');
    await press('周二');
    await input('end', '2028-03-05');
    await input('missed', 'redistribute');
    await pick('quantity');
    for (const value of ['0', '-1', '1.5', '10000000']) {
      await input('target', value);
      expect(alert()).toContain('整数');
    }
    await input('target', '20');
    await input('unit', '  ');
    expect(alert()).toContain('单位');
    await input('unit', ' 道 ');
    expect(preview()).toContain('共 2 次');
    await press('创建计划');
    expect(save.mock.calls[0][0].plan).toEqual({
      schedule: 'weekly', weekdays: [2, 7], startDate: date, endDate: '2028-03-05',
      missed: 'redistribute', tracking: 'quantity', target: 20, unit: '道',
    });
  });

  it('能按回车添加子任务，空项禁止保存，步骤标识互不相同', async () => {
    await render();
    await input('title', '专题训练');
    await pick('subtasks');
    await input('step-0', '整理公式');
    await act(() => { field('step-0').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(document.activeElement).toBe(field('step-1'));
    await press('创建计划');
    expect(alert()).toContain('第 2 个子任务');
    await input('step-1', '做模拟题');
    await press('添加子任务');
    await press('移除子任务 3');
    await press('创建计划');
    const steps = save.mock.calls[0][0].plan?.steps ?? [];
    expect(steps.map(step => step.title)).toEqual(['整理公式', '做模拟题']);
    expect(new Set(steps.map(step => step.id)).size).toBe(2);
  });

  it('编辑时保留打卡历史，允许改名和延期，禁止删掉有进度的步骤', async () => {
    const task: PlanTask = {
      ...legacy, dueDate: '2028-03-03',
      plan: {
        schedule: 'range', tracking: 'subtasks', startDate: date, endDate: '2028-03-03', missed: 'skip',
        steps: [{ id: 'a', title: '阅读' }, { id: 'b', title: '思考' }],
        records: { '2028-03-02': { stepIds: ['a'] } },
      },
    };
    const original = structuredClone(task);
    await render({ task });
    expect(radio('daily').disabled).toBe(true);
    expect(radio('quantity').disabled).toBe(true);
    expect(field('start').disabled).toBe(true);
    expect(button('移除子任务 1').disabled).toBe(true);
    await input('step-0', '精读');
    await input('end', date);
    await press('保存修改');
    expect(alert()).toContain('2028-03-02');
    await input('end', '2028-03-08');
    await press('保存修改');
    expect(save.mock.calls[0][0].plan).toEqual({
      ...original.plan, endDate: '2028-03-08', steps: [{ id: 'a', title: '精读' }, { id: 'b', title: '思考' }],
    });
    expect(task).toEqual(original);
  });

  it('兼容原单次任务，修改名称不丢失关联、估时和完成状态', async () => {
    const task = { ...legacy, linkedDeckId: 'deck', linkedDocId: 'book', completed: true };
    await render({ task });
    await input('title', '已完成复习');
    await press('保存修改');
    const { id, createdAt, ...rest } = task;
    expect(save.mock.calls[0][0]).toEqual({ ...rest, title: '已完成复习' });
  });

  it('编辑带日期记录的单次打卡时保留完成记录', async () => {
    const task: PlanTask = {
      ...legacy, plan: {
        schedule: 'once', tracking: 'check', startDate: date, endDate: date, missed: 'skip',
        records: { [date]: { amount: 1 } },
      },
    };
    await render({ task });
    await input('title', '已交作业');
    await press('保存修改');
    expect(save.mock.calls[0][0]).toMatchObject({ title: '已交作业', plan: task.plan });
  });

  it('编辑过程中番茄钟刚完成时，不能保存与新增进度冲突的草稿', async () => {
    const db = createEmptyDatabase();
    const task: PlanTask = {
      ...legacy, plan: {
        schedule: 'daily', tracking: 'focus', startDate: date, missed: 'skip', target: 25, unit: '分钟',
      },
    };
    await render({ task, db });
    await pick('check');
    await render({ task, db: { ...db, focusSessions: [{
      id: 'pomodoro', mode: 'pomodoro', minutes: 25, dateKey: date, startedAt: date + 'T12:00:00',
    }] } });
    await press('保存修改');
    expect(save).not.toHaveBeenCalled();
    expect(alert()).toContain('重新编辑');
  });

  it('编辑过程中新增番茄钟不影响更名和修改目标', async () => {
    const db = createEmptyDatabase();
    const task: PlanTask = {
      ...legacy, plan: {
        schedule: 'daily', tracking: 'focus', startDate: date, missed: 'skip', target: 25, unit: '分钟',
      },
    };
    await render({ task, db });
    await input('title', '精读');
    await input('target', '50');
    await render({ task, db: { ...db, focusSessions: [{
      id: 'pomodoro', mode: 'pomodoro', minutes: 25, dateKey: date, startedAt: date + 'T12:00:00',
    }] } });
    await press('保存修改');
    expect(save.mock.calls[0][0]).toMatchObject({ title: '精读', plan: { ...task.plan, target: 50 } });
  });

  it('撤销全部手动打卡后改成自动统计时清除空记录', async () => {
    await render({ task: { ...legacy, plan: {
      schedule: 'range', tracking: 'check', startDate: date, endDate: '2028-03-03', missed: 'skip', records: {},
    } } });
    await pick('focus');
    await press('保存修改');
    expect(save.mock.calls[0][0].plan).not.toHaveProperty('records');
  });

  it('牌组与阅读根据来源计算总目标，切换来源时清掉不适用的关联', async () => {
    const db = createSeedDatabase(new Date('2028-02-01T10:00:00'));
    const before = structuredClone(db);
    await render({ db });
    await input('title', '读完一本书');
    await pick('deck');
    await press('创建计划');
    expect(alert()).toContain('牌组');
    await input('source', 'deck_ai_root');
    expect(preview()).toContain('张');
    await pick('reading');
    await input('source', db.documents[0].id);
    expect(preview()).toContain('节');
    await press('创建计划');
    const saved = save.mock.calls[0][0];
    expect(saved.linkedDeckId).toBeUndefined();
    expect(saved.linkedDocId).toBe(db.documents[0].id);
    expect(saved.plan).toMatchObject({ schedule: 'range', tracking: 'reading', missed: 'redistribute' });
    expect(saved.plan?.target).toBeUndefined();
    expect(db).toEqual(before);
  });

  it('单次番茄钟允许按牌组筛选并只保存分钟目标', async () => {
    const db = createSeedDatabase();
    await render({ db, initialSchedule: 'once' });
    await input('title', '专注复习');
    await pick('focus');
    await input('target', '45');
    await input('source', 'deck_mdp');
    await press('创建计划');
    const saved = save.mock.calls[0][0];
    expect(saved.linkedDeckId).toBe('deck_mdp');
    expect(saved.plan).toEqual({
      schedule: 'once', startDate: date, endDate: date, tracking: 'focus', target: 45, unit: '分钟', missed: 'skip',
    });
  });

  it('已有阅读记录锁定原书，不能缩短到最后阅读日期之前', async () => {
    const db = createSeedDatabase();
    const book = db.documents[0];
    book.format = 'pdf';
    book.pageCount = 100;
    book.pdfProgressByDate = { '2028-03-12': 30 };
    const task: PlanTask = {
      ...legacy, dueDate: '2028-03-27', linkedDocId: book.id,
      plan: { schedule: 'range', tracking: 'reading', startDate: date, endDate: '2028-03-27', missed: 'redistribute' },
    };
    await render({ db, task });
    expect(field('source').value).toBe(book.id);
    expect(field('source').disabled).toBe(true);
    expect(button('7 天').disabled).toBe(true);
    await input('end', '2028-03-11');
    await press('保存修改');
    expect(alert()).toContain('2028-03-12');
    expect(save).not.toHaveBeenCalled();
    await input('end', '2028-04-08');
    await press('保存修改');
    expect(save.mock.calls[0][0]).toMatchObject({ linkedDocId: book.id, plan: { endDate: '2028-04-08' } });
  });

  it('原牌组已移除时提示重选，允许在无记录时更换来源', async () => {
    const db = createSeedDatabase();
    const task: PlanTask = {
      ...legacy, dueDate: '2028-03-27', linkedDeckId: 'removed',
      plan: { schedule: 'range', tracking: 'deck', startDate: date, endDate: '2028-03-27', missed: 'redistribute' },
    };
    await render({ db, task });
    expect(document.body.textContent).toContain('暂停卡');
    await press('保存修改');
    expect(alert()).toContain('牌组');
    await input('source', 'deck_mdp');
    await press('保存修改');
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][0]).toMatchObject({ linkedDeckId: 'deck_mdp', plan: task.plan });
  });

  it('切换到区间数量计划时不会残留原空白来源和按次目标', async () => {
    const task: PlanTask = {
      ...legacy, linkedDeckId: 'unused',
      plan: { schedule: 'daily', tracking: 'focus', startDate: date, target: 25, unit: '分钟', missed: 'carry' },
    };
    await render({ task });
    await pick('range');
    await pick('quantity');
    await input('target', '100');
    await input('unit', '页');
    await press('7 天');
    expect(preview()).toContain('100 页');
    await press('保存修改');
    const saved = save.mock.calls[0][0];
    expect(saved.linkedDeckId).toBeUndefined();
    expect(saved.plan).toEqual({
      schedule: 'range', tracking: 'quantity', startDate: date, endDate: '2028-03-05',
      target: 100, unit: '页', missed: 'redistribute',
    });
  });

  it('取消退出不写入草稿', async () => {
    await render();
    await input('title', '不保存');
    await press('取消');
    expect(close).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });
});
