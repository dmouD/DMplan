import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { CloudConnectRequest, CloudStatus, CloudVersion } from '../mygo';
import type { CloudAPI, DMplanDatabase } from '../types/models';
import { validateImportedDatabase } from './importer';
import { getDesktopAPI } from './storage';

type Action = 'check' | 'auto' | 'push' | 'pull' | 'restore';
const activities = {
  check: '正在比较版本', auto: '正在同步', push: '正在上传', pull: '正在下载', restore: '正在下载历史版本',
};
interface Options {
  db: DMplanDatabase | null;
  dbRef: RefObject<DMplanDatabase | null>;
  hasPendingSaveRef: RefObject<boolean>;
  flushPendingSave: () => Promise<boolean>;
  loadWarning: string;
  canApply: boolean;
  onApply: (db: DMplanDatabase) => void;
  notify: (message: string) => void;
}

function cloudAPI(): CloudAPI | null {
  const api = getDesktopAPI();
  if (!api?.cloudStatus || !api.cloudSync || !api.cloudApply ||
      !api.cloudHistory || !api.cloudConnect || !api.cloudDisconnect) return null;
  return api as CloudAPI;
}

export function useCloudSync(options: Options) {
  const api = cloudAPI();
  const { db, loadWarning, canApply } = options;
  const current = useRef(options);
  useLayoutEffect(() => { current.current = options; });
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [activity, setActivity] = useState('');
  const [controller, setController] = useState<AbortController | null>(null);
  const [applying, setApplying] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [versions, setVersions] = useState<CloudVersion[] | null>(null);
  const inFlight = useRef(false);
  const retryAfterTransfer = useRef(false);
  const mounted = useRef(false);
  const previous = useRef(db);
  const enabled = !!status?.enabled;

  // A single operation owns the connection and any staged download at a time.
  const run = useCallback(async (label: string, operation: (api: CloudAPI) => Promise<void>) => {
    if (!api || !mounted.current || inFlight.current) return;
    inFlight.current = true;
    setActivity(label);
    setError('');
    try {
      await operation(api);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err || '无法连接同步服务'));
    } finally {
      inFlight.current = false;
      setApplying(false);
      setActivity('');
    }
  }, [api]);

  const transfer = useCallback(async (api: CloudAPI, action: Action, revision: number) => {
    const ctx = current.current;
    if (ctx.loadWarning) throw new Error(ctx.loadWarning);
    if (!await ctx.flushPendingSave()) throw new Error('本机保存失败，已暂停本次同步。');
    const source = ctx.dbRef.current;
    if (!source || !mounted.current) return;
    setActivity(activities[action]);
    const request = new AbortController();
    setController(request);
    let result: CloudStatus;
    try {
      result = await api.cloudSync({ action, revision }, request.signal);
      if (request.signal.aborted) throw request.signal.reason;
    } catch (err) {
      if (!request.signal.aborted) throw err;
      throw new Error('已取消本次传输。已提交的版本不会撤销，自动同步仍会重试。');
    } finally {
      setController(null);
    }
    if (!mounted.current) return;
    if (result.phase !== 'ready') {
      setStatus(result);
      if ((result.phase === 'synced' || result.phase === 'empty') && source === ctx.dbRef.current) {
        setPending(false);
      }
      return;
    }

    // Downloads only stage files. Recheck the live React state after network I/O.
    // A user can study, type or switch workspaces while a large PDF downloads.
    const unchanged = () => current.current.db === source && ctx.dbRef.current === source &&
      !ctx.hasPendingSaveRef.current;
    if (!current.current.canApply || !unchanged() ||
        document.querySelector('[role="dialog"][data-state="open"]')) {
      if (action !== 'auto') throw new Error('本机状态已变化或正在使用中。未替换学习库，请稍后重试。');
      setStatus({ ...result, database: '', ticket: '', message: '云端有更新，回到今日学习或数据与设置后再同步。' });
      return;
    }
    const raw = JSON.parse(result.database);
    const next = raw?.schemaVersion === 1 && validateImportedDatabase(raw);
    if (!next || !result.ticket) throw new Error('无法读取该版本，请检查文件或升级 DMplan。');
    // Only the final, local disk commit needs to block interaction.
    flushSync(() => setApplying(true));
    if (!unchanged()) throw new Error('本机已有新修改，请重新同步。');
    const committed = await api.cloudApply(result.ticket);
    if (!mounted.current) return;
    setStatus(committed);
    if (!unchanged()) {
      // A delayed non-interactive edit arrived despite the workspace lock.
      // Fence it from automatic upload until a fresh version comparison.
      await api.cloudSync({ action: 'pause', revision: 0 });
      throw new Error('本机仍有新修改，已保留当前编辑，请重新检查版本。');
    }
    previous.current = next;
    setPending(false);
    current.current.onApply(next);
    current.current.notify(action === 'restore' ? '历史版本已恢复到本机' : '已应用云端学习库');
  }, []);

  const sync = useCallback((action: Action = 'auto', revision = 0) =>
    run(activities[action], (client) => transfer(client, action, revision)), [run, transfer]);

  // The first query reads local configuration only. No timers or network while offline.
  const loaded = !!db;
  useEffect(() => {
    if (!api || !loaded) return;
    mounted.current = true;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      return run('正在读取配置', async (client) => {
        const local = await client.cloudStatus();
        if (!active) return;
        setStatus(local);
        if (local.enabled && !loadWarning) await transfer(client, 'auto', 0);
      });
    });
    return () => { active = false; mounted.current = false; };
  }, [api, loaded, loadWarning, run, transfer]);

  useEffect(() => {
    if (!enabled || loadWarning) return;
    const check = () => { void sync(); };
    const poll = window.setInterval(check, 120_000);
    window.addEventListener('online', check);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('online', check);
    };
  }, [enabled, loadWarning, sync]);

  const syncEdit = useEffectEvent(() => {
    if (!pending || !enabled || loadWarning) return;
    if (inFlight.current) retryAfterTransfer.current = true;
    else void sync();
  });
  useEffect(() => {
    const changed = previous.current !== db;
    previous.current = db;
    if (!changed || !db || !enabled || loadWarning) return;
    setPending(true);
    const timer = window.setTimeout(syncEdit, 20_000);
    return () => {
      window.clearTimeout(timer);
      retryAfterTransfer.current = false;
    };
  }, [db, enabled, loadWarning]);
  // A large download may still own the connection when the edit timer expires.
  // Retry once after it finishes, unless it failed or the edit was already synced.
  useEffect(() => {
    if (activity || !retryAfterTransfer.current) return;
    retryAfterTransfer.current = false;
    if (!error) syncEdit();
  }, [activity, error]);

  const resume = useEffectEvent(() => {
    if (status?.phase === 'ready' && enabled && !loadWarning) void sync();
  });
  useEffect(() => {
    if (canApply) resume();
  }, [canApply]);

  const connect = (req: CloudConnectRequest) => run('正在配对', async (client) => {
    const connected = await client.cloudConnect(req);
    setStatus(connected);
    if (connected.enabled) await transfer(client, 'check', 0);
  });
  const disconnect = () => run('正在停用', async (client) => {
    setStatus(await client.cloudDisconnect());
    setPending(false);
    setVersions(null);
  });
  const history = () => run('正在读取历史', async (client) => {
    setVersions(await client.cloudHistory() ?? []);
  });

  // An explicitly loaded demo, backup or blank workspace must never be uploaded
  // silently. The host remembers the pause even if the app exits immediately.
  const replaceLocal = async (replace: () => void | Promise<void>) => {
    if (inFlight.current) {
      current.current.notify('同步进行中，请稍后再切换学习库。');
      return;
    }
    const applyLocal = async () => {
      try {
        await replace();
      } catch (err) {
        current.current.notify(err instanceof Error ? err.message : '切换学习库失败');
        return;
      }
      if (enabled) current.current.notify('本机已更新，请在云同步中确认如何处理这次更改。');
    };
    // Browser-only workspaces also need to block a second restore while
    // IndexedDB commits the first attachment batch.
    if (!api) {
      inFlight.current = true;
      setApplying(true);
      try {
        await applyLocal();
      } finally {
        inFlight.current = false;
        setApplying(false);
      }
      return;
    }
    await run('正在切换学习库', async (client) => {
      setApplying(true);
      if (!status || enabled) {
        const paused = await client.cloudSync({ action: 'pause', revision: 0 });
        // "pause" is local only. Its remembered head is unsafe to present as current.
        setStatus(paused.enabled ? {
          ...paused, phase: 'blocked', message: '自动覆盖已暂停。请点「立即同步」重新比较两边的版本，再决定保留哪一份。',
        } : paused);
        setVersions(null);
      }
      await applyLocal();
    });
  };

  return {
    supported: !!api, enabled, canApply, status, busy: !!activity, activity, applying, pending, error: loadWarning || error,
    cancel: controller && !applying ? () => controller.abort() : null,
    loadWarning, versions, connect, disconnect, history, sync, replaceLocal,
    closeHistory: () => setVersions(null),
  };
}

export type CloudSyncController = ReturnType<typeof useCloudSync>;
