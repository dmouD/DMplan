import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { createEmptyDatabase } from '../src/core/seedData';
import { loadDMplanDatabaseWithStatus, saveDMplanDatabase } from '../src/core/storage';

const key = 'dmplan_database_v1';

describe('浏览器本地存储异常', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    window.localStorage.removeItem(key);
  });

  it('浏览器禁用 localStorage 时能进入临时工作区', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const { db, warning } = await loadDMplanDatabaseWithStatus();
    expect(db.cards).toEqual([]);
    expect(warning).toContain('浏览器');
    await act(async () => { root.render(<StrictMode><App /></StrictMode>); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('仅保留在内存');
    expect(container.querySelector('.theme-toggle-btn')).toBeTruthy();
  });

  it('读取失败时不初始化空白库，切换主题和退出也不覆盖原库', async () => {
    const original = JSON.stringify(createEmptyDatabase());
    window.localStorage.setItem(key, original);
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const write = vi.spyOn(Storage.prototype, 'setItem');
    expect((await loadDMplanDatabaseWithStatus()).warning).toBeTruthy();
    await act(async () => { root.render(<StrictMode><App /></StrictMode>); });
    read.mockRestore();
    await act(async () => { container.querySelector<HTMLButtonElement>('.theme-toggle-btn')!.click(); });
    await act(async () => {
      vi.advanceTimersByTime(500);
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(write).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(key)).toBe(original);
  });

  it('首次写入配额不足时提示保存失败，直接保存仍会报告异常', async () => {
    const quota = new DOMException('Full', 'QuotaExceededError');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw quota; });
    const { db, warning } = await loadDMplanDatabaseWithStatus();
    expect(warning).toContain('空间');
    await expect(saveDMplanDatabase(db)).rejects.toBe(quota);
  });

  it('环境未提供存储时不能报告保存成功', async () => {
    vi.stubGlobal('localStorage', undefined);
    await expect(saveDMplanDatabase(createEmptyDatabase())).rejects.toThrow();
    expect((await loadDMplanDatabaseWithStatus()).warning).toBeTruthy();
  });
});
