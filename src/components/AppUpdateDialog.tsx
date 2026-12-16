import React from 'react';
import { AlertCircle, Download, ExternalLink, RefreshCw, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { AppUpdater } from '../core/useAppUpdater';
import {
  formatUpdateBytes,
  formatUpdateRouteLabel,
  GITHUB_RELEASES_URL,
  openExternalLink,
} from '../core/storage';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';

const RichContent = React.lazy(() => import('./RichContent').then(m => ({ default: m.RichContent })));

interface AppUpdateDialogProps {
  updater: AppUpdater;
  onSkipVersion: (version: string) => void;
}

export function AppUpdateDialog({ updater, onSkipVersion }: AppUpdateDialogProps) {
  const { dialogInfo: updateDialogInfo, closeDialog, relaunching } = updater;
  // Never show another release's route, progress or restart action in this dialog.
  const target = updater.liveState?.targetVersion;
  const differentRelease = Boolean(target && target !== updateDialogInfo?.latestVersion);
  const liveUpdateState = target && !differentRelease ? updater.liveState : null;
  const dialogCanAutoUpdate = !differentRelease &&
    Boolean(liveUpdateState?.canAutoUpdate ?? updateDialogInfo?.canAutoUpdate);
  const dialogPhase = liveUpdateState?.phase;
  const isDownloading = dialogPhase === 'downloading' || dialogPhase === 'installing';
  const isReady = !differentRelease &&
    (dialogPhase === 'ready' || (liveUpdateState?.installedReady ?? updateDialogInfo?.installedReady));
  const isError = dialogPhase === 'error' && Boolean(liveUpdateState?.errorMessage);
  const activeRoute = liveUpdateState?.route || updateDialogInfo?.route;
  const disabledNote = differentRelease
    ? `后台更新目标已变更为 v${target}，请关闭此窗口后从顶栏查看最新进度。`
    : liveUpdateState?.disabledReason || updateDialogInfo?.autoUpdateDisabledNote;

  return (
    <Dialog
      open={Boolean(updateDialogInfo)}
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
    >
      <DialogContent className="sm:max-w-[580px]">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="soft" className="gap-1">
              <Sparkles className="size-3.5" />
              <span>
                {dialogCanAutoUpdate ? '应用内自动更新' : 'GitHub Release 更新提醒'}
              </span>
            </Badge>
            {updateDialogInfo && (
              <Badge variant="outline" className="font-mono text-xs tabular-nums">
                v{updateDialogInfo.currentVersion} → v{updateDialogInfo.latestVersion}
              </Badge>
            )}
            {activeRoute && (
              <Badge variant="secondary" className="text-[11px]">
                {formatUpdateRouteLabel(activeRoute)}
              </Badge>
            )}
          </div>
          <DialogTitle className="pt-1 text-lg font-extrabold">
            发现新版本 {updateDialogInfo?.releaseName || `v${updateDialogInfo?.latestVersion}`}
          </DialogTitle>
          <DialogDescription>
            {dialogCanAutoUpdate
              ? '支持应用内一键下载、Ed25519 签名校验与自动替换更新，本地学习数据将完整保留。'
              : 'DMplan 在 GitHub 发布了新的正式版安装包，前往下载安装即可获得最新功能与性能优化（本地学习数据将完整保留）。'}
          </DialogDescription>
        </DialogHeader>

        {updateDialogInfo?.releaseNotes && (
          <div
            data-testid="update-release-notes"
            className="max-h-72 overflow-y-auto rounded-xl border bg-subtle px-4 py-3.5 text-foreground/95"
            onClick={(e) => {
              const anchor = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null;
              if (!anchor) return;
              const href = anchor.getAttribute('href') || '';
              if (/^https?:\/\//i.test(href)) {
                e.preventDefault();
                openExternalLink(href);
              }
            }}
          >
            <React.Suspense fallback={null}>
              <RichContent
                markdown={updateDialogInfo.releaseNotes}
                revealAllCloze={true}
                className="dmplan-release-notes"
              />
            </React.Suspense>
          </div>
        )}

        {isDownloading && liveUpdateState && (
          <div
            data-testid="update-dialog-progress"
            className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-semibold">
              <span className="flex items-center gap-1.5 text-primary">
                <RefreshCw className="size-3.5 animate-spin" />
                <span>
                  {dialogPhase === 'installing'
                    ? '正在校验 Ed25519 签名并替换安装文件...'
                    : `正在下载更新包 (${liveUpdateState.percent}%)`}
                </span>
              </span>
              {liveUpdateState.totalBytes > 0 && (
                <span className="font-mono text-muted-foreground tabular-nums">
                  {formatUpdateBytes(liveUpdateState.downloadedBytes)} /{' '}
                  {formatUpdateBytes(liveUpdateState.totalBytes)}
                </span>
              )}
            </div>
            <Progress value={liveUpdateState.percent} className="h-2" />
          </div>
        )}

        {isReady && (
          <div
            data-testid="update-ready-banner"
            className="flex items-start gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs leading-relaxed text-emerald-800 dark:text-emerald-200"
          >
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <div className="font-semibold">
                v{updateDialogInfo?.latestVersion} 已通过 Ed25519 签名校验并安装就绪！
              </div>
              <div className="mt-0.5 opacity-90">
                你可以立即重启应用体验新版本，或选择「下次启动生效」继续当前学习。
              </div>
            </div>
          </div>
        )}

        {isError && liveUpdateState?.errorMessage && (
          <Alert variant="destructive" data-testid="update-error-alert">
            <AlertCircle className="size-4" />
            <AlertDescription>{liveUpdateState.errorMessage}</AlertDescription>
          </Alert>
        )}

        {!dialogCanAutoUpdate && disabledNote && (
          <p
            data-testid="update-disabled-note"
            className="rounded-lg border bg-subtle px-3 py-2 text-xs text-muted-foreground"
          >
            {disabledNote}
          </p>
        )}

        <DialogFooter className="mt-1 flex-wrap gap-2 sm:justify-between">
          <div className="flex items-center gap-1.5">
            {!isDownloading && !isReady && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (updateDialogInfo?.latestVersion) onSkipVersion(updateDialogInfo.latestVersion);
                  closeDialog();
                }}
              >
                忽略此版本
              </Button>
            )}
            {dialogCanAutoUpdate && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  const targetUrl = updateDialogInfo?.releaseUrl || GITHUB_RELEASES_URL;
                  openExternalLink(targetUrl);
                }}
              >
                <ExternalLink className="size-3.5" />
                <span>手动下载</span>
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isDownloading ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeDialog}
                >
                  转入后台下载
                </Button>
                <Button
                  type="button"
                  variant="destructive-soft"
                  data-testid="update-cancel-btn"
                  onClick={() => void updater.cancelDownload()}
                >
                  <X className="size-4" />
                  <span>取消下载</span>
                </Button>
              </>
            ) : isReady ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeDialog}
                >
                  下次启动生效
                </Button>
                <Button
                  type="button"
                  data-testid="update-relaunch-btn"
                  disabled={relaunching}
                  onClick={() => void updater.relaunch()}
                >
                  <RotateCcw className={relaunching ? 'size-4 animate-spin' : 'size-4'} />
                  <span>{relaunching ? '正在重启...' : '立即重启并应用'}</span>
                </Button>
              </>
            ) : dialogCanAutoUpdate ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeDialog}
                >
                  稍后提醒
                </Button>
                <Button
                  type="button"
                  data-testid="update-download-now-btn"
                  onClick={() => void updater.startDownload()}
                >
                  <Download className="size-4" />
                  <span>{isError ? '重试下载更新' : '立即下载并更新'}</span>
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeDialog}
                >
                  稍后提醒
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    const targetUrl = updateDialogInfo?.releaseUrl || GITHUB_RELEASES_URL;
                    closeDialog();
                    openExternalLink(targetUrl);
                  }}
                >
                  <ExternalLink className="size-4" />
                  <span>前往 GitHub 下载更新</span>
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
