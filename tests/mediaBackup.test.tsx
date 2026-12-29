import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  exportAllMediaBundle, getCachedMediaUrl, importMediaBundle, loadMediaBytes,
} from '../src/core/mediaStorage';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import type { DMplanDesktopAPI } from '../src/types/models';

function desktop() {
  const db = createEmptyDatabase();
  db.settings.autoCheckUpdates = false;
  const api: DMplanDesktopAPI = {
    getPlatformInfo: async () => ({
      platform: 'win32', arch: 'x64', appVersion: '1.2.0',
      userDataPath: '', storeFilePath: '', isElectron: false,
    }),
    loadDatabase: async () => JSON.stringify(db),
    saveDatabase: vi.fn(async () => ({ ok: true, path: '' })),
    openDataFolder: async () => '',
    exportFile: vi.fn(async () => ({ canceled: false, filePath: 'backup.json' })),
    importFile: async () => ({ canceled: true, files: [] }),
  };
  window.dmplanAPI = api;
  return api;
}

async function useSettings(label: string) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  try {
    await act(async () => { root.render(<App />); });
    await act(async () => { el.querySelector<HTMLButtonElement>('[data-nav-id="settings"]')!.click(); });
    await act(async () => {
      Array.from(el.querySelectorAll('button')).find(b => b.textContent?.includes(label))!.click();
    });
    return el.textContent;
  } finally {
    await act(async () => { root.unmount(); });
    el.remove();
  }
}

describe('全量备份中的媒体附件', () => {
  afterEach(() => {
    delete window.dmplanAPI;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('桌面端无法读取媒体库时不生成缺附件的成功备份', async () => {
    const api = desktop();
    api.exportAllMedia = async () => { throw new Error('read failed'); };
    const text = await useSettings('导出全量备份');
    expect(api.exportFile).not.toHaveBeenCalled();
    expect(text).toContain('备份导出失败');
  });

  it('附件列表格式无效时不切换或保存学习库', async () => {
    const api = desktop();
    api.importFile = async () => ({
      canceled: false,
      files: [{
        name: 'backup.json', path: '',
        content: JSON.stringify({ ...createSeedDatabase(), mediaAssets: ['broken'] }),
      }],
    });
    const text = await useSettings('从备份文件恢复');
    expect(text).toContain('附件');
    expect(text).not.toContain('已成功从全量备份恢复');
    expect(api.saveDatabase).not.toHaveBeenCalled();
  });

  it.each([true, false])('恢复时等待磁盘确认，失败保留原工作区，临时模式 %s', async (readOnly) => {
    const api = desktop();
    if (readOnly) api.loadDatabase = async () => '{';
    const next = createSeedDatabase();
    next.decks[0].name = '未保存的新库';
    api.importFile = async () => ({
      canceled: false,
      files: [{ name: 'backup.json', path: '', content: JSON.stringify(next) }],
    });
    api.saveDatabase = vi.fn(async () => ({ ok: false, path: '' }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const text = await useSettings('从备份文件恢复');
    expect(api.saveDatabase).toHaveBeenCalledTimes(1);
    expect(text).toContain('未能保存恢复的学习库');
    expect(text).not.toContain('未保存的新库');
    expect(text).not.toContain('已成功从全量备份恢复');
    if (readOnly) expect(text).toContain('仅保留在内存中');
  });

  it('从只读模式恢复成功后立即退出也只保存一次，附件不会写进主库', async () => {
    const api = desktop();
    api.loadDatabase = async () => '{}';
    const next = createSeedDatabase();
    next.decks[0].name = '已确认恢复的学习库';
    const mediaAssets = { '0a0b0c0d0e0f1111.png': 'YQ==' };
    api.importFile = async () => ({
      canceled: false,
      files: [{ name: 'backup.json', path: '', content: JSON.stringify({ ...next, mediaAssets }) }],
    });
    api.importMediaBatch = vi.fn(async () => 1);
    const text = await useSettings('从备份文件恢复');
    expect(text).toContain('已确认恢复的学习库');
    expect(text).toContain('已成功从全量备份恢复');
    expect(text).not.toContain('仅保留在内存中');
    expect(api.importMediaBatch).toHaveBeenCalledWith(mediaAssets);
    expect(api.saveDatabase).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(vi.mocked(api.saveDatabase).mock.calls[0][0]);
    expect(saved.decks[0].name).toBe('已确认恢复的学习库');
    expect(saved).not.toHaveProperty('mediaAssets');
  });

  it('桌面端未完整导入时不将未提交的图片放入缓存', async () => {
    const api = desktop();
    const id = '1020304050607080.png';
    api.importMediaBatch = async () => 0;
    await expect(importMediaBundle({ [id]: 'YQ==' })).rejects.toThrow();
    expect(getCachedMediaUrl(id)).toBeNull();
  });

  it('浏览器遇到无效内容或同名冲突时保留原图，也不写入部分附件', async () => {
    const original = 'abcdef0900000001.png';
    const extra = 'abcdef0900000002.png';
    const broken = 'abcdef0900000003.png';
    expect(await importMediaBundle({ [original]: 'data:image/png;base64,YQ==' })).toBe(1);
    expect(await importMediaBundle({ [original]: 'YQ==' })).toBe(1);
    const invalidEntries: Record<string, string>[] = [
      { [broken]: '%%%' }, { [original]: 'Yg==' }, { [extra.toUpperCase()]: 'Yw==' },
    ];
    for (const invalid of invalidEntries) {
      await expect(importMediaBundle({ [extra]: 'Yg==', ...invalid })).rejects.toThrow();
      expect(await loadMediaBytes(extra)).toBeNull();
      expect(await loadMediaBytes(original)).toEqual(Uint8Array.of(97));
    }
  });

  it('浏览器媒体库打开失败时不会把空结果当作成功备份', async () => {
    vi.stubGlobal('indexedDB', { open() { throw new Error('storage unavailable'); } });
    await expect(exportAllMediaBundle()).rejects.toThrow();
  });
});
