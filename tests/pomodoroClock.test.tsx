import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { PlannerFocusView } from '../src/components/PlannerFocusView';
import { createEmptyDatabase } from '../src/core/seedData';
import { usePomodoro, type PomodoroController } from '../src/core/usePomodoro';

describe('番茄钟计时与强制锁', () => {
  const start = new Date(2028, 1, 29, 23, 58, 30);
  let container: HTMLDivElement;
  let root: Root;
  let timer: PomodoroController;
  const complete = vi.fn();
  const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  function Timer() {
    timer = usePomodoro({ defaultDurationMinutes: 1, onComplete: complete });
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(start);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    complete.mockClear();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    act(() => root.render(<StrictMode><Timer /></StrictMode>));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('dmplan_database_v1');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('后台回调被延迟时按截止时刻校正，跨午夜唤醒仍只上报原日期一次', () => {
    act(() => timer.toggleRunning());
    vi.setSystemTime(+start + 43_200);
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(timer.secondsLeft).toBe(17);
    vi.setSystemTime(+start + 120_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    tick(60_000);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({
      minutes: 1, completedAt: new Date(+start + 60_000),
    }));
    expect(timer).toMatchObject({ running: false, isActiveSession: false, secondsLeft: 60 });
  });

  it('换日后唤醒时，应用按实际完成时间保存专注，不误报今日打卡', async () => {
    const db = createEmptyDatabase();
    db.settings.autoCheckUpdates = false;
    db.settings.focusDurationMinutes = 1;
    const key = 'dmplan_database_v1';
    localStorage.setItem(key, JSON.stringify(db));
    vi.setSystemTime(new Date(2028, 2, 1, 3, 58, 30));
    await act(async () => { root.render(<StrictMode><App /></StrictMode>); });
    act(() => container.querySelector<HTMLButtonElement>('[data-nav-id="planner"]')!.click());
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="pomodoro-start-btn"]')!.click());
    vi.setSystemTime(new Date(2028, 2, 1, 4, 5));
    act(() => { window.dispatchEvent(new Event('focus')); });
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(JSON.parse(localStorage.getItem(key)!).focusSessions).toMatchObject([{
      minutes: 1, dateKey: '2028-02-29', startedAt: new Date(2028, 2, 1, 3, 59, 30).toISOString(),
    }]);
    expect(container.textContent).not.toContain('已记入今日打卡');
  });

  it('暂停保留未满一秒的进度，暂停时间不计入本轮', () => {
    act(() => timer.toggleRunning());
    tick(750);
    act(() => timer.toggleRunning());
    expect(timer).toMatchObject({ running: false, isActiveSession: true, secondsLeft: 60 });
    tick(150_000);
    expect(complete).not.toHaveBeenCalled();
    act(() => timer.toggleRunning());
    tick(59_249);
    expect(timer.secondsLeft).toBe(1);
    expect(complete).not.toHaveBeenCalled();
    tick(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('最后一次回调前已到点，点击暂停仍然结算', () => {
    act(() => timer.toggleRunning());
    vi.setSystemTime(+start + 61_000);
    act(() => timer.toggleRunning());
    expect(complete).toHaveBeenCalledTimes(1);
    expect(timer.running).toBe(false);
  });

  it('强制锁生效时普通暂停不能解锁，确认放弃后停止且不记时', () => {
    act(() => timer.setStrictLock(true));
    act(() => timer.toggleRunning());
    tick(1_000);
    act(() => timer.toggleRunning());
    expect(timer.isStrictlyLocked).toBe(true);
    act(() => timer.abandon());
    tick(60_000);
    expect(timer.isActiveSession).toBe(false);
    expect(complete).not.toHaveBeenCalled();
  });

  it('强制锁不允许再次触发开始按钮，确认框打开时自然到点会自动关闭', () => {
    const db = createEmptyDatabase();
    db.settings.focusDurationMinutes = 1;
    act(() => root.render(<PlannerFocusView db={db} onAddTask={() => {}}
      onDeleteTask={() => {}} onToggleTask={() => {}} onRecordFocusSession={complete} />));
    const button = (id: string) =>
      document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
    act(() => button('pomodoro-strict-lock').click());
    act(() => button('pomodoro-start-btn').click());
    expect(button('pomodoro-start-btn').disabled).toBe(true);
    act(() => button('pomodoro-abandon-trigger').click());
    expect(button('pomodoro-confirm-abandon-btn')).toBeTruthy();
    tick(60_000);
    expect(button('pomodoro-confirm-abandon-btn')).toBeNull();
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
