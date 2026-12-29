import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { AppSettings, UpdateCheckResult, UpdateState } from '../types/models';
import {
  cancelAppUpdateDownload,
  checkAppUpdate,
  configureAppUpdater,
  DEFAULT_APP_VERSION,
  downloadAndInstallAppUpdate,
  getAppUpdateState,
  GITHUB_RELEASES_URL,
  relaunchAppToApplyUpdate,
  subscribeAppUpdateState,
} from './storage';

export interface AppUpdaterOptions {
  settings: AppSettings;
  appVersion?: string;
  showToast: (message: string) => void;
  flushPendingSave: () => Promise<boolean>;
}

function readyState(result: UpdateCheckResult, previous: UpdateState | null): UpdateState {
  const matching = previous?.targetVersion === result.latestVersion ? previous : null;
  return {
    phase: 'ready',
    currentVersion: result.currentVersion,
    targetVersion: result.latestVersion,
    releaseName: result.releaseName,
    releaseNotes: result.releaseNotes,
    releaseUrl: result.releaseUrl,
    canAutoUpdate: true,
    downloadedBytes: matching?.downloadedBytes ?? 0,
    totalBytes: matching?.totalBytes ?? 0,
    percent: 100,
    route: result.route || matching?.route,
    silent: true,
    installedReady: true,
  };
}

export function useAppUpdater({ settings, appVersion, showToast, flushPendingSave }: AppUpdaterOptions) {
  const currentVersion = appVersion || DEFAULT_APP_VERSION;
  const [liveState, setLiveState] = useState<UpdateState | null>(null);
  const [lastCheck, setLastCheck] = useState<UpdateCheckResult | null>(null);
  const [dialogInfo, setDialogInfo] = useState<UpdateCheckResult | null>(null);
  const [relaunching, setRelaunching] = useState(false);
  // The host can publish progress (even "ready") before a command returns its
  // initial snapshot. Only apply replies that still own the latest request.
  const revision = useRef(0);
  const runCommand = useCallback(async (command: () => Promise<UpdateState | null>) => {
    const request = ++revision.current;
    const state = await command();
    if (state && revision.current === request) setLiveState(state);
    return state;
  }, []);

  // Only records a consumed notification. Dialog visibility always comes from React state.
  const notifiedReadyVersion = useRef('');
  const onProgress = useEffectEvent((state: UpdateState) => {
    revision.current++;
    setLiveState(state);
    const version = state.targetVersion;
    if (!version || (!state.installedReady && state.phase !== 'ready')) return;
    if (notifiedReadyVersion.current === version) return;
    notifiedReadyVersion.current = version;
    if (dialogInfo?.latestVersion !== version) {
      showToast(`DMplan v${version} 已在后台下载就绪，点击右上角重启或下次启动直接生效`);
    }
  });

  // Run once, but respect preference changes made while the request is pending.
  const currentSettings = useEffectEvent(() => settings);
  const manualCheckId = useRef(0);
  const [startup] = useState(() => ({
    currentVersion,
    check: settings.autoCheckUpdates !== false,
    config: {
      mirrorFallbackEnabled: settings.updateMirrorFallback !== false,
      customMirrorPrefix: settings.updateMirrorPrefix || '',
    },
  }));

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeAppUpdateState((state) => {
      if (active) onProgress(state);
    });

    async function initialize() {
      // Let StrictMode finish its setup/cleanup probe before making desktop calls.
      await Promise.resolve();
      if (!active) return;
      await configureAppUpdater(startup.config).catch(() => {
        // An invalid stored mirror can be corrected from Settings.
      });
      if (!active) return;
      void getAppUpdateState().then((snapshot) => {
        // A slow startup snapshot must never replace an event or a newer command result.
        if (active && snapshot) setLiveState((current) => current ?? snapshot);
      }).catch(() => {});

      if (!startup.check || manualCheckId.current !== 0 || currentSettings().autoCheckUpdates === false) return;
      const result = await checkAppUpdate(startup.currentVersion);
      if (!active || manualCheckId.current !== 0) return;
      const prefs = currentSettings();
      if (prefs.autoCheckUpdates === false) return;
      setLastCheck(result);
      if (!result.hasUpdate || !result.latestVersion || result.latestVersion === prefs.skippedUpdateVersion) return;
      if (prefs.autoDownloadUpdates === false || !result.canAutoUpdate) {
        setDialogInfo(result);
      } else if (result.installedReady) {
        setLiveState((previous) => readyState(result, previous));
      } else {
        try {
          await runCommand(() => downloadAndInstallAppUpdate({ silent: true }));
        } catch {
          if (active && manualCheckId.current === 0) setDialogInfo(result);
        }
      }
    }
    void initialize().catch(() => {
      // Background checks are optional when offline.
    });
    return () => {
      active = false;
      revision.current++;
      unsubscribe();
    };
  }, [startup, runCommand]);

  async function checkManually() {
    // Settings may be closed and reopened while the first request is in flight.
    const id = ++manualCheckId.current;
    const result = await checkAppUpdate(currentVersion);
    if (manualCheckId.current !== id) return result;
    setLastCheck(result);
    if (result.hasUpdate) setDialogInfo(result);
    return result;
  }

  function openDialog() {
    // Progress events can omit release notes. Only reuse metadata for the same release.
    if (lastCheck?.hasUpdate && (!liveState?.targetVersion || lastCheck.latestVersion === liveState.targetVersion)) {
      setDialogInfo(lastCheck);
    } else if (liveState?.targetVersion) {
      setDialogInfo({
        currentVersion: liveState.currentVersion || currentVersion,
        latestVersion: liveState.targetVersion,
        hasUpdate: true,
        releaseName: liveState.releaseName || `DMplan v${liveState.targetVersion}`,
        releaseNotes: liveState.releaseNotes,
        releaseUrl: liveState.releaseUrl || GITHUB_RELEASES_URL,
        canAutoUpdate: liveState.canAutoUpdate,
        autoUpdateDisabledNote: liveState.disabledReason,
        installedReady: liveState.installedReady,
        route: liveState.route,
      });
    }
  }

  async function startDownload() {
    try {
      await runCommand(() => downloadAndInstallAppUpdate({ silent: false }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : '启动自动更新下载失败');
    }
  }

  async function cancelDownload() {
    try {
      const state = await runCommand(cancelAppUpdateDownload);
      if (state?.phase === 'available') showToast('已取消更新下载');
      else if (!state) showToast('取消下载失败');
    } catch {
      showToast('取消下载失败');
    }
  }

  async function relaunch() {
    if (relaunching) return;
    setRelaunching(true);
    try {
      if (!(await flushPendingSave())) {
        setRelaunching(false);
        return;
      }
      await relaunchAppToApplyUpdate();
    } catch (err) {
      setRelaunching(false);
      showToast(err instanceof Error ? err.message : '重启应用失败，请手动关闭并重新打开 DMplan');
    }
  }

  return {
    liveState, dialogInfo, relaunching, checkManually, openDialog,
    showDownloadError: liveState?.phase === 'error' && Boolean(liveState.targetVersion) &&
      liveState.targetVersion !== settings.skippedUpdateVersion,
    closeDialog: () => setDialogInfo(null),
    configure: configureAppUpdater, startDownload, cancelDownload, relaunch,
  };
}

export type AppUpdater = ReturnType<typeof useAppUpdater>;
