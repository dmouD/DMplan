import React, { createContext, useContext } from 'react';
import { AlertCircle, RefreshCw, Sparkles } from 'lucide-react';
import { useAppUpdater, type AppUpdater, type AppUpdaterOptions } from '../core/useAppUpdater';
import { AppUpdateDialog } from './AppUpdateDialog';
import { SettingsDataView } from './SettingsDataView';

const UpdateContext = createContext<AppUpdater | null>(null);

interface AppUpdaterProviderProps extends AppUpdaterOptions {
  children: React.ReactNode;
  onSkipVersion: (version: string) => void;
}

// Keeping progress here lets React reuse the workspace while only update consumers refresh.
export function AppUpdaterProvider({ children, onSkipVersion, ...options }: AppUpdaterProviderProps) {
  const updater = useAppUpdater(options);
  return (
    <UpdateContext.Provider value={updater}>
      {children}
      <AppUpdateDialog updater={updater} onSkipVersion={onSkipVersion} />
    </UpdateContext.Provider>
  );
}

function useUpdateContext() {
  const updater = useContext(UpdateContext);
  if (!updater) throw new Error('AppUpdaterProvider is missing');
  return updater;
}

export function SettingsWithUpdater(props: React.ComponentProps<typeof SettingsDataView>) {
  const updater = useUpdateContext();
  return (
    <SettingsDataView
      {...props}
      liveUpdateState={updater.liveState}
      onManualCheckUpdate={updater.checkManually}
      onApplyUpdaterConfig={updater.configure}
      onOpenUpdateDialog={updater.openDialog}
      onCancelUpdateDownload={updater.cancelDownload}
      onRelaunchToApplyUpdate={updater.relaunch}
    />
  );
}

export function AppUpdateIndicator() {
  const { liveState, openDialog, showDownloadError } = useUpdateContext();
  if (!liveState) return null;
  if (liveState.phase === 'downloading' || liveState.phase === 'installing') {
    return (
      <button
        type="button"
        data-testid="topbar-update-pill"
        onClick={openDialog}
        title="查看更新下载进度"
        className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-brand-ink transition-colors hover:bg-primary/15"
      >
        <RefreshCw className="size-3.5 animate-spin text-primary" />
        <span className="tabular-nums">
          {liveState.phase === 'installing'
            ? `校验安装 v${liveState.targetVersion}...`
            : `后台更新 v${liveState.targetVersion} (${liveState.percent}%)`}
        </span>
      </button>
    );
  }
  if (liveState.installedReady || liveState.phase === 'ready') {
    return (
      <button
        type="button"
        data-testid="topbar-update-ready-pill"
        onClick={openDialog}
        title="新版本已完成签名校验并就绪，点击查看或立即重启生效"
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
      >
        <Sparkles className="size-3.5" />
        <span>v{liveState.targetVersion} 已就绪 · 点击重启</span>
      </button>
    );
  }
  if (showDownloadError) {
    return (
      <button
        type="button"
        data-testid="topbar-update-error-pill"
        onClick={openDialog}
        title="查看更新失败原因并重试"
        className="inline-flex items-center gap-1.5 rounded-full border border-destructive/35 bg-destructive/10 px-3 py-1.5 text-xs font-semibold text-destructive transition-colors hover:bg-destructive/15"
      >
        <AlertCircle className="size-3.5" />
        <span>v{liveState.targetVersion} 更新失败 · 查看详情</span>
      </button>
    );
  }
  return null;
}
