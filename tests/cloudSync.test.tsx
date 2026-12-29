import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { CloudStatus } from '../src/mygo';
import type { CloudAPI, DMplanDesktopAPI } from '../src/types/models';

const url = 'https://sync.example.test';
const remote = {
  revision: 4, digest: 'test', device: '家中台式机', createdAt: '2026-01-01T08:00:00Z',
  cards: 15, decks: 2,
};

function status(phase: string): CloudStatus {
  const enabled = phase !== 'offline';
  return {
    enabled, provider: enabled ? 'self-hosted' : '', url: enabled ? url : '',
    device: '笔记本', phase, lastSync: '', revision: enabled ? 3 : 0, remote,
    ticket: '', database: '', message: '',
  };
}

function staged(): CloudStatus {
  const seed = createSeedDatabase();
  seed.settings.autoCheckUpdates = false;
  return { ...status('ready'), ticket: 'local-ticket', database: JSON.stringify(seed) };
}

describe('自建云同步', () => {
  let root: Root;
  let container: HTMLDivElement;
  const local = vi.fn<CloudAPI['cloudStatus']>();
  const connect = vi.fn<CloudAPI['cloudConnect']>();
  const sync = vi.fn<CloudAPI['cloudSync']>();
  const apply = vi.fn<CloudAPI['cloudApply']>();
  const disconnect = vi.fn<CloudAPI['cloudDisconnect']>();
  const history = vi.fn<CloudAPI['cloudHistory']>();
  const save = vi.fn<DMplanDesktopAPI['saveDatabase']>();
  const click = async (selector: string) => {
    const element = document.querySelector<HTMLButtonElement>(selector);
    expect(element, selector).toBeTruthy();
    expect(element!.disabled, selector).toBe(false);
    await act(async () => { element!.click(); });
  };
  const press = async (label: string) => {
    const element = [...document.querySelectorAll('button')].find(btn => btn.textContent === label);
    expect(element, label).toBeTruthy();
    expect(element!.disabled, label).toBe(false);
    await act(async () => { element!.click(); });
  };
  const input = async (selector: string, value: string) => {
    const el = document.querySelector<HTMLInputElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const settings = () => click('[data-nav-id="settings"]');
  const render = async () => {
    await act(async () => { root.render(<StrictMode><App /></StrictMode>); });
  };
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const db = createEmptyDatabase();
    db.settings.autoCheckUpdates = false;
    window.dmplanAPI = {
      getPlatformInfo: async () => ({
        platform: 'win32', arch: 'x64', appVersion: '1.1.7',
        userDataPath: '', storeFilePath: '', isElectron: false,
      }),
      loadDatabase: async () => JSON.stringify(db),
      saveDatabase: save.mockResolvedValue({ ok: true, path: '' }),
      openDataFolder: async () => '',
      exportFile: async () => ({ canceled: true }),
      importFile: async () => ({ canceled: true, files: [] }),
      cloudStatus: local.mockResolvedValue(status('connected')),
      cloudConnect: connect.mockResolvedValue(status('connected')),
      cloudSync: sync.mockResolvedValue(status('synced')),
      cloudApply: apply.mockResolvedValue(status('synced')),
      cloudHistory: history.mockResolvedValue([remote]),
      cloudDisconnect: disconnect.mockResolvedValue(status('offline')),
    };
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    delete window.dmplanAPI;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  it('默认仅本机，配对后先比较版本，确认后上传，停用后不再联网', async () => {
    local.mockResolvedValue(status('offline'));
    sync.mockResolvedValueOnce({ ...status('upload'), remote: { ...remote, revision: 0 } });
    await render();
    await settings();
    expect(container.textContent).toContain('仅本机');
    await click('.theme-toggle-btn');
    await act(async () => {
      vi.advanceTimersByTime(150_000);
      window.dispatchEvent(new Event('online'));
    });
    expect(local).toHaveBeenCalledTimes(1);
    expect(sync).not.toHaveBeenCalled();
    await press('连接自建服务器');
    await input('#cloud-url', url);
    await input('#cloud-device', '笔记本');
    await input('#cloud-code', 'single-use');
    await press('配对设备');
    expect(connect).toHaveBeenCalledWith({ provider: 'self-hosted', url, name: '笔记本', code: 'single-use' });
    expect(sync).toHaveBeenCalledExactlyOnceWith({ action: 'check', revision: 0 }, expect.any(AbortSignal));
    expect(JSON.stringify(save.mock.calls)).not.toContain('single-use');
    await press('上传本机');
    expect(sync).toHaveBeenCalledTimes(1);
    await press('确认上传本机');
    expect(sync).toHaveBeenLastCalledWith({ action: 'push', revision: 0 }, expect.any(AbortSignal));
    await press('停用同步');
    await press('确认停用同步');
    expect(disconnect).toHaveBeenCalledOnce();
    await act(async () => {
      vi.advanceTimersByTime(150_000);
      window.dispatchEvent(new Event('online'));
    });
    expect(sync).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('仅本机');
  });

  it('云端版本更新后应用到 React，避免重复向桌面写入', async () => {
    sync.mockResolvedValueOnce(staged());
    await render();
    expect(sync).toHaveBeenCalledExactlyOnceWith({ action: 'auto', revision: 0 }, expect.any(AbortSignal));
    expect(apply).toHaveBeenCalledExactlyOnceWith('local-ticket');
    expect(container.textContent).toContain('强化学习与决策科学');
    await act(async () => { vi.advanceTimersByTime(21_000); });
    expect(save).not.toHaveBeenCalled();
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('保留下载过程中产生的修改，并在编辑停止 20 秒后重试', async () => {
    let finish!: (value: CloudStatus) => void;
    sync.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render();
    await click('.theme-toggle-btn');
    await act(async () => { finish(staged()); });
    expect(apply).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(19_999); });
    expect(sync).toHaveBeenCalledTimes(1);
    expect(JSON.parse(save.mock.calls[0][0]).settings.theme).toBe('dark');
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('在非空闲页面收到更新时推迟应用，回到今日学习后重新核对', async () => {
    await render();
    await click('[data-nav-id="stats"]');
    sync.mockResolvedValue(staged());
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(apply).not.toHaveBeenCalled();
    await click('[data-nav-id="today"]');
    expect(sync).toHaveBeenCalledTimes(3);
    expect(apply).toHaveBeenCalledOnce();
  });

  it('下载超过编辑后的等待期时，下载结束后重新比较已保存的修改', async () => {
    let finish!: (value: CloudStatus) => void;
    sync.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render();
    await click('.theme-toggle-btn');
    await act(async () => { vi.advanceTimersByTime(20_000); });
    expect(sync).toHaveBeenCalledTimes(1);
    expect(JSON.parse(save.mock.calls[0][0]).settings.theme).toBe('dark');
    await act(async () => { finish(staged()); });
    expect(apply).not.toHaveBeenCalled();
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync).toHaveBeenLastCalledWith({ action: 'auto', revision: 0 }, expect.any(AbortSignal));
  });

  it('桌面端返回保存失败时阻止同步，重试会先保存未落盘的改动', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await render();
    await settings();
    await click('.theme-toggle-btn');
    save.mockResolvedValueOnce({ ok: false, path: '' });
    await press('立即同步');
    expect(sync).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('本机保存失败');
    await press('立即同步');
    expect(save).toHaveBeenCalledTimes(2);
    expect(JSON.parse(save.mock.calls[1][0]).settings.theme).toBe('dark');
    expect(sync).toHaveBeenCalledTimes(2);
    expect(save.mock.invocationCallOrder[1]).toBeLessThan(sync.mock.invocationCallOrder[1]);
  });

  it('手动同步已保存最新编辑后无需在 20 秒时重复请求', async () => {
    await render();
    await settings();
    await click('.theme-toggle-btn');
    await press('立即同步');
    expect(sync).toHaveBeenCalledTimes(2);
    await act(async () => { vi.advanceTimersByTime(20_000); });
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('两边均为空时清除待同步提示', async () => {
    sync.mockResolvedValue(status('empty'));
    await render();
    await settings();
    await click('.theme-toggle-btn');
    await act(async () => { vi.advanceTimersByTime(20_000); });
    expect(sync).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="cloud-sync-card"] [role="status"]')?.textContent)
      .toBe('两边均为空');
  });

  it('冲突不会自动覆盖，取消不执行写入，历史版本需要确认', async () => {
    sync.mockResolvedValueOnce(status('conflict'));
    await render();
    await settings();
    expect(container.textContent).toContain('需要选择版本');
    await press('采用云端');
    await click('[role="dialog"] [data-variant="outline"]');
    expect(sync).toHaveBeenCalledTimes(1);
    await press('历史版本');
    await press('恢复到本机');
    sync.mockResolvedValueOnce(staged());
    await press('确认恢复到本机');
    expect(sync).toHaveBeenLastCalledWith({ action: 'restore', revision: remote.revision }, expect.any(AbortSignal));
    expect(apply).toHaveBeenCalledOnce();
  });

  it('切换到演示数据前暂停自动上传', async () => {
    await render();
    await settings();
    await press('加载演示示例知识库（可选）');
    expect(sync).toHaveBeenLastCalledWith({ action: 'pause', revision: 0 });
    expect(container.textContent).toContain('自动覆盖已暂停');
    expect([...container.querySelectorAll('button')].some(btn => btn.textContent === '采用云端')).toBe(false);
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(sync.mock.invocationCallOrder[1]).toBeLessThan(save.mock.invocationCallOrder[0]);
  });

  it('本地存储读取异常时不上传空白回退库', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.dmplanAPI!.loadDatabase = async () => '{corrupt';
    await render();
    await settings();
    await act(async () => { vi.advanceTimersByTime(125_000); });
    expect(sync).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(container.textContent).toContain('本地数据库内容格式异常');
  });

  it('配对码使用失败可以重试，配对码不留在输入框和本机学习库', async () => {
    local.mockResolvedValue(status('offline'));
    connect.mockRejectedValueOnce(new Error('配对码已过期，请重新生成'));
    await render();
    await settings();
    await press('连接自建服务器');
    await input('#cloud-url', url);
    await input('#cloud-device', '笔记本');
    await input('#cloud-code', 'wrong-code');
    await press('配对设备');
    expect(container.textContent).toContain('配对码已过期');
    expect(container.querySelector<HTMLInputElement>('#cloud-code')!.value).toBe('');
    expect(sync).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    await input('#cloud-code', 'fresh-code');
    await press('配对设备');
    expect(connect).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('已同步');
  });

  it('长传输允许取消，未确认的结果不会写盘，再次联网会重试', async () => {
    sync.mockImplementationOnce((_req, signal) => new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason));
    }));
    await render();
    await settings();
    expect(container.textContent).toContain('正在同步');
    await press('取消传输');
    expect(sync.mock.calls[0][1]?.aborted).toBe(true);
    expect(container.textContent).toContain('已取消本次传输');
    expect(apply).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(sync).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('已同步');
  });

  it('服务器在用户确认期间产生了新版本，旧选择不会覆盖新版', async () => {
    sync.mockResolvedValueOnce(status('conflict')).mockResolvedValueOnce({
      ...status('conflict'), remote: { ...remote, revision: 5 },
    });
    await render();
    await settings();
    await press('上传本机');
    expect(document.body.textContent).toContain('本机学习库为空');
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(document.body.textContent).toContain('待比较的版本已变化');
    expect(document.querySelector<HTMLButtonElement>('[role="dialog"] [data-variant="default"]')?.disabled).toBe(true);
    expect(sync.mock.calls.map(([req]) => req.action)).toEqual(['auto', 'auto']);
  });

  it('桌面应用版本失败时不替换 React 学习库或自动保存云端内容', async () => {
    sync.mockResolvedValueOnce(staged());
    apply.mockRejectedValueOnce(new Error('无法写入备份'));
    await render();
    expect(container.textContent).toContain('当前为纯净空白工作区');
    await settings();
    expect(container.textContent).toContain('无法写入备份');
    expect(container.querySelector('[inert]')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(save).not.toHaveBeenCalled();
  });
});
