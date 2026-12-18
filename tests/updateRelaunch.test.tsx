import React, { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { createEmptyDatabase } from '../src/core/seedData';
import type { DMplanDesktopAPI } from '../src/types/models';

describe('Saving local changes before an update restart', () => {
  const saved = { ok: true, path: 'dmplan-store.json' };
  const saveDatabase = vi.fn<DMplanDesktopAPI['saveDatabase']>();
  const relaunch = vi.fn(async () => {});
  let container: HTMLDivElement;
  let root: Root;

  const click = async (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    expect(button, selector).toBeTruthy();
    expect(button!.disabled).toBe(false);
    await act(async () => { button!.click(); });
  };
  const restart = () => click('[data-testid="update-relaunch-btn"]');

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    saveDatabase.mockReset().mockResolvedValue(saved);
    relaunch.mockClear();
    const db = createEmptyDatabase();
    db.settings.autoCheckUpdates = false;
    window.dmplanAPI = {
      getPlatformInfo: async () => ({
        platform: 'win32', arch: 'x64', appVersion: '1.0.0',
        userDataPath: '', storeFilePath: '', isElectron: false,
      }),
      loadDatabase: async () => JSON.stringify(db),
      saveDatabase,
      getUpdateState: async () => ({
        phase: 'ready', currentVersion: '1.0.0', targetVersion: '1.0.1',
        canAutoUpdate: true, installedReady: true, silent: true,
        percent: 100, downloadedBytes: 100, totalBytes: 100,
      }),
      relaunchToApplyUpdate: relaunch,
      openDataFolder: async () => '',
      exportFile: async () => ({ canceled: true }),
      importFile: async () => ({ canceled: true, files: [] }),
    };
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () => { root.render(<StrictMode><App /></StrictMode>); });
    await click('.theme-toggle-btn');
    await click('[data-testid="topbar-update-ready-pill"]');
    expect(saveDatabase).not.toHaveBeenCalled();
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    delete window.dmplanAPI;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('awaits an in-flight autosave instead of relaunching or starting a duplicate write', async () => {
    let finish!: (result: typeof saved) => void;
    saveDatabase.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { vi.advanceTimersByTime(180); });
    expect(saveDatabase).toHaveBeenCalledTimes(1);
    await restart();
    expect(relaunch).not.toHaveBeenCalled();
    await act(async () => { finish(saved); });
    expect(saveDatabase).toHaveBeenCalledTimes(1);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it('sends a newer edit to the host on pagehide even while an earlier write is pending', async () => {
    let finish!: (result: typeof saved) => void;
    saveDatabase.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { vi.advanceTimersByTime(180); });
    await click('.theme-toggle-btn');
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(new Event('beforeunload'));
    });
    expect(saveDatabase).toHaveBeenCalledTimes(2);
    expect(JSON.parse(saveDatabase.mock.calls[1][0]).settings.theme).toBe('light');
    await act(async () => { finish(saved); });
    await restart();
    expect(saveDatabase).toHaveBeenCalledTimes(2);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it('persists the newer snapshot if an older write fails after the debounce', async () => {
    let fail!: (err: Error) => void;
    saveDatabase.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    await act(async () => { vi.advanceTimersByTime(180); });
    await click('.theme-toggle-btn');
    await act(async () => { vi.advanceTimersByTime(180); });
    expect(saveDatabase).toHaveBeenCalledTimes(1);
    await act(async () => { fail(new Error('busy')); });
    expect(saveDatabase).toHaveBeenCalledTimes(2);
    expect(JSON.parse(saveDatabase.mock.calls[1][0]).settings.theme).toBe('light');
  });

  it('blocks restart on save failure and retries the unsaved change when clicked again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    saveDatabase.mockRejectedValueOnce(new Error('disk full'));
    await restart();
    expect(saveDatabase).toHaveBeenCalledTimes(1);
    expect(relaunch).not.toHaveBeenCalled();
    await restart();
    expect(saveDatabase).toHaveBeenCalledTimes(2);
    expect(JSON.parse(saveDatabase.mock.calls[1][0]).settings.theme).toBe('dark');
    expect(relaunch).toHaveBeenCalledTimes(1);
    expect(saveDatabase.mock.invocationCallOrder[1]).toBeLessThan(relaunch.mock.invocationCallOrder[0]);
  });
});
