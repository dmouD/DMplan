import React, { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { createEmptyDatabase } from '../src/core/seedData';
import type { DMplanDesktopAPI, UpdateState } from '../src/types/models';

describe('App updater subscription', () => {
  let root: Root;
  let container: HTMLDivElement;
  let subscriptions: Set<{ listener: (state: UpdateState) => void }>;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    subscriptions = new Set();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  type Updater = Pick<DMplanDesktopAPI, 'checkForUpdates' | 'getUpdateState' | 'downloadAndInstallUpdate'>;
  const mount = async (updater: Updater = {}) => {
    const db = createEmptyDatabase();
    db.settings.autoCheckUpdates = Boolean(updater.checkForUpdates);
    db.settings.autoDownloadUpdates = false;
    window.dmplanAPI = {
      getPlatformInfo: async () => ({
        platform: 'win32', arch: 'x64', appVersion: '1.0.0',
        userDataPath: '', storeFilePath: '', isElectron: false,
      }),
      loadDatabase: async () => JSON.stringify(db),
      saveDatabase: async () => ({ ok: true, path: '' }),
      openDataFolder: async () => '',
      exportFile: async () => ({ canceled: true }),
      importFile: async () => ({ canceled: true, files: [] }),
      ...updater,
      onUpdateState(listener) {
        const subscription = { listener };
        subscriptions.add(subscription);
        return () => { subscriptions.delete(subscription); };
      },
    };
    await act(async () => { root.render(<StrictMode><App /></StrictMode>); });
  };

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    delete window.dmplanAPI;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const emit = async (phase: 'downloading' | 'ready', targetVersion = '1.0.1') => {
    const percent = phase === 'ready' ? 100 : 25;
    const state: UpdateState = {
      phase, currentVersion: '1.0.0', targetVersion, canAutoUpdate: true,
      downloadedBytes: percent, totalBytes: 100, percent, silent: true, installedReady: phase === 'ready',
    };
    await act(async () => {
      for (const { listener } of subscriptions) listener(state);
    });
  };
  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const dismiss = async (label: string) => {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((b) => b.textContent === label);
    await act(async () => { button!.click(); });
  };

  it('checks once, keeps one listener in StrictMode and releases it on unmount', async () => {
    const checkForUpdates = vi.fn(async () => ({
      currentVersion: '1.0.0', latestVersion: '1.0.0', hasUpdate: false,
    }));
    await mount({ checkForUpdates });
    expect(checkForUpdates).toHaveBeenCalledTimes(1);
    expect(subscriptions.size).toBe(1);
    await act(async () => { root.render(null); });
    expect(subscriptions.size).toBe(0);
  });

  it('announces each background update once, even after the toast expires', async () => {
    await mount();
    await emit('ready');
    expect(container.textContent).toContain('v1.0.1 已在后台下载就绪');
    await act(async () => { vi.advanceTimersByTime(4000); });
    expect(container.textContent).not.toContain('已在后台下载就绪');
    await emit('ready');
    expect(container.textContent).not.toContain('已在后台下载就绪');
    await emit('ready', '1.0.2');
    expect(container.textContent).toContain('v1.0.2 已在后台下载就绪');
  });

  it('shows readiness in the open dialog without a toast and lets the user reopen it', async () => {
    await mount();
    await emit('downloading');
    await act(async () => { byId('topbar-update-pill')!.click(); });
    expect(byId('update-dialog-progress')?.textContent).toContain('25%');
    await emit('ready');
    expect(byId('update-ready-banner')?.textContent).toContain('v1.0.1');
    expect(container.textContent).not.toContain('已在后台下载就绪');

    await dismiss('下次启动生效');
    expect(byId('update-ready-banner')).toBeNull();
    await emit('ready');
    expect(container.textContent).not.toContain('已在后台下载就绪');
    await act(async () => { byId('topbar-update-ready-pill')!.click(); });
    expect(byId('update-ready-banner')?.textContent).toContain('v1.0.1');
  });

  it('keeps progress and restart actions scoped to the version shown in the dialog', async () => {
    await mount({
      checkForUpdates: async () => ({
        currentVersion: '1.0.0', latestVersion: '1.0.1', hasUpdate: true, canAutoUpdate: true,
      }),
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('v1.0.1');
    await emit('downloading', '1.0.2');
    expect(byId('update-dialog-progress')).toBeNull();
    await emit('ready', '1.0.2');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('v1.0.1');
    expect(byId('update-ready-banner')).toBeNull();
    expect(byId('update-relaunch-btn')).toBeNull();
    expect(byId('update-download-now-btn')).toBeNull();

    await dismiss('稍后提醒');
    await act(async () => { byId('topbar-update-ready-pill')!.click(); });
    expect(byId('update-ready-banner')?.textContent).toContain('v1.0.2');
    await emit('downloading', '1.0.3');
    expect(byId('update-relaunch-btn')).toBeNull();
    expect(byId('update-download-now-btn')).toBeNull();
  });

  it('does not regress from ready to downloading when the command returns late', async () => {
    let resolveDownload!: (state: UpdateState) => void;
    const download = new Promise<UpdateState>((resolve) => { resolveDownload = resolve; });
    const downloadAndInstallUpdate = vi.fn(() => download);
    await mount({
      checkForUpdates: async () => ({
        currentVersion: '1.0.0', latestVersion: '1.0.1', hasUpdate: true, canAutoUpdate: true,
      }),
      downloadAndInstallUpdate,
    });
    await act(async () => { byId('update-download-now-btn')!.click(); });
    expect(downloadAndInstallUpdate).toHaveBeenCalledTimes(1);
    await emit('ready');
    await act(async () => {
      resolveDownload({
        phase: 'downloading', currentVersion: '1.0.0', targetVersion: '1.0.1',
        canAutoUpdate: true, downloadedBytes: 0, totalBytes: 100, percent: 0,
        silent: false, installedReady: false,
      });
    });
    expect(byId('update-ready-banner')).toBeTruthy();
    expect(byId('update-dialog-progress')).toBeNull();
  });

  it('ignores a late startup snapshot after receiving live progress', async () => {
    let resolveSnapshot!: (state: UpdateState) => void;
    const snapshot = new Promise<UpdateState>((resolve) => { resolveSnapshot = resolve; });
    const getUpdateState = vi.fn(() => snapshot);
    await mount({ getUpdateState });
    expect(getUpdateState).toHaveBeenCalled();
    await emit('downloading');
    expect(byId('topbar-update-pill')?.textContent).toContain('25%');
    await act(async () => {
      resolveSnapshot({
        phase: 'idle', currentVersion: '1.0.0', canAutoUpdate: true, downloadedBytes: 0,
        totalBytes: 0, percent: 0, silent: false, installedReady: false,
      });
    });
    expect(byId('topbar-update-pill')?.textContent).toContain('25%');
  });
});
