import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Compass,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Monitor,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AppSettings,
  DMplanDatabase,
  PlatformInfo,
  SchedulerAlgorithm,
  UpdateCheckResult,
  UpdateConfigOptions,
  UpdateState,
} from '../types/models';
import {
  DEFAULT_APP_VERSION,
  formatUpdateBytes,
  formatUpdateRouteLabel,
  getDesktopAPI,
  GITHUB_RELEASES_URL,
  hasDesktopAPI,
  openExternalLink,
} from '../core/storage';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { CloudSyncController } from '../core/useCloudSync';
import { CloudSyncCard } from './CloudSyncCard';

const MIRROR_PREFIX_PRESETS = [
  { label: 'gh-proxy.com', value: 'https://gh-proxy.com/' },
  { label: 'ghfast.top', value: 'https://ghfast.top/' },
  { label: 'ghproxy.net', value: 'https://ghproxy.net/' },
];

interface SettingsDataViewProps {
  db: DMplanDatabase;
  cloud?: CloudSyncController;
  theme?: 'light' | 'dark';
  platformInfo: PlatformInfo | null;
  liveUpdateState?: UpdateState | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onApplyUpdaterConfig?: (opts: UpdateConfigOptions) => Promise<UpdateConfigOptions>;
  onOpenUpdateDialog?: () => void;
  onCancelUpdateDownload?: () => Promise<void>;
  onRelaunchToApplyUpdate?: () => Promise<void>;
  onExportFullBackup: () => void;
  onImportFullBackup: (jsonText: string) => void;
  onResetToSeed: () => void;
  onClearAllData: () => void;
  onOpenTutorial?: () => void;
  onManualCheckUpdate?: () => Promise<UpdateCheckResult>;
  onNotifyError?: (message: string) => void;
}

export const SettingsDataView: React.FC<SettingsDataViewProps> = ({
  db,
  cloud,
  theme,
  platformInfo,
  liveUpdateState,
  onUpdateSettings,
  onApplyUpdaterConfig,
  onOpenUpdateDialog,
  onCancelUpdateDownload,
  onRelaunchToApplyUpdate,
  onExportFullBackup,
  onImportFullBackup,
  onResetToSeed,
  onClearAllData,
  onOpenTutorial,
  onManualCheckUpdate,
  onNotifyError,
}) => {
  const effectiveTheme = theme ?? db.settings.theme;
  const currentVersion = platformInfo?.appVersion || DEFAULT_APP_VERSION;

  const [inlineError, setInlineError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState<boolean>(false);
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<{
    tone: 'ok' | 'update' | 'muted';
    text: string;
  } | null>(null);
  const [mirrorPrefixDraft, setMirrorPrefixDraft] = useState<string>(
    db.settings.updateMirrorPrefix || ''
  );
  const [savingMirrorCfg, setSavingMirrorCfg] = useState<boolean>(false);
  const [mirrorCfgStatus, setMirrorCfgStatus] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setMirrorPrefixDraft(db.settings.updateMirrorPrefix || '');
  }, [db.settings.updateMirrorPrefix]);

  const handleSaveMirrorConfig = async (
    nextFallback: boolean,
    nextPrefix: string
  ) => {
    setSavingMirrorCfg(true);
    setMirrorCfgStatus(null);
    const trimmed = nextPrefix.trim();
    try {
      let effectiveFallback = nextFallback;
      let effectivePrefix = trimmed;
      if (onApplyUpdaterConfig) {
        const applied = await onApplyUpdaterConfig({
          mirrorFallbackEnabled: nextFallback,
          customMirrorPrefix: trimmed,
        });
        effectiveFallback = applied.mirrorFallbackEnabled;
        effectivePrefix = applied.customMirrorPrefix;
        onUpdateSettings({
          updateMirrorFallback: effectiveFallback,
          updateMirrorPrefix: effectivePrefix,
        });
        setMirrorPrefixDraft(effectivePrefix);
      } else {
        onUpdateSettings({
          updateMirrorFallback: effectiveFallback,
          updateMirrorPrefix: effectivePrefix,
        });
      }
      setMirrorCfgStatus({
        tone: 'ok',
        text: effectivePrefix
          ? `加速配置已生效：优先使用 ${effectivePrefix}`
          : effectiveFallback
          ? '已保存：优先 GitHub 直连，失败时自动回退国内镜像'
          : '已保存：仅使用 GitHub 直连（已关闭国内镜像回退）',
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '加速前缀格式无效，请输入有效的 https:// 地址';
      setMirrorCfgStatus({ tone: 'error', text: msg });
    } finally {
      setSavingMirrorCfg(false);
    }
  };

  const reportError = (msg: string) => {
    if (onNotifyError) {
      onNotifyError(msg);
    } else {
      setInlineError(msg);
    }
  };

  const handlePickBackupWeb = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportFullBackup(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleImportBackupSystem = async () => {
    const desktopAPI = getDesktopAPI();
    if (!desktopAPI) return;
    setInlineError(null);
    try {
      const res = await desktopAPI.importFile({
        title: '导入 DMplan 全量备份 (.json)',
        filters: [{ name: 'DMplan JSON Backup', extensions: ['json'] }],
      });
      if (!res.canceled && res.files[0]) {
        onImportFullBackup(res.files[0].content);
      }
    } catch (err) {
      console.error('[DMplan] Import backup failed:', err);
      reportError('导入备份文件失败，请检查文件权限或编码');
    }
  };

  const handleOpenDataFolder = async () => {
    const desktopAPI = getDesktopAPI();
    if (!desktopAPI) return;
    setInlineError(null);
    try {
      await desktopAPI.openDataFolder();
    } catch (err) {
      console.error('[DMplan] Open data folder failed:', err);
      reportError('打开本地数据目录失败，请检查系统文件管理器权限');
    }
  };

  const handleCheckUpdateClick = async () => {
    if (!onManualCheckUpdate || checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateStatusMsg(null);
    try {
      const res = await onManualCheckUpdate();
      if (res.hasUpdate) {
        setUpdateStatusMsg({
          tone: 'update',
          text: `发现新版本 v${res.latestVersion}（已为你打开更新详情）`,
        });
      } else {
        setUpdateStatusMsg({
          tone: 'ok',
          text: `当前已是最新版本 (v${res.currentVersion})`,
        });
      }
    } catch {
      setUpdateStatusMsg({
        tone: 'muted',
        text: '暂无法连接 GitHub Releases，请检查网络后重试',
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
      {cloud && <CloudSyncCard cloud={cloud} db={db} />}
      {/* Appearance & Study Experience */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[17px] font-bold">
            <Palette className="size-[18px] text-primary" />
            界面视觉与精读排版偏好
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="setting-theme">色彩主题模式</FieldLabel>
              <NativeSelect
                id="setting-theme"
                className="select-field"
                value={effectiveTheme}
                onChange={(e) =>
                  onUpdateSettings({ theme: e.target.value as 'light' | 'dark' })
                }
              >
                <NativeSelectOption value="light">清爽白昼模式（薄荷青绿浅色）</NativeSelectOption>
                <NativeSelectOption value="dark">夜间护眼深色模式</NativeSelectOption>
              </NativeSelect>
            </Field>

            <Field>
              <FieldLabel htmlFor="setting-font-scale">卡片与正文阅读字号</FieldLabel>
              <NativeSelect
                id="setting-font-scale"
                className="select-field"
                value={db.settings.fontScale}
                onChange={(e) =>
                  onUpdateSettings({
                    fontScale: e.target.value as 'compact' | 'normal' | 'comfortable',
                  })
                }
              >
                <NativeSelectOption value="compact">紧凑 (15px)</NativeSelectOption>
                <NativeSelectOption value="normal">标准舒适 (16.5px)</NativeSelectOption>
                <NativeSelectOption value="comfortable">大字护眼 (18px)</NativeSelectOption>
              </NativeSelect>
            </Field>

            <Field>
              <FieldLabel htmlFor="setting-reader-width">开始后大段精读版面宽度</FieldLabel>
              <NativeSelect
                id="setting-reader-width"
                className="select-field"
                value={db.settings.readerWidth}
                onChange={(e) =>
                  onUpdateSettings({
                    readerWidth: e.target.value as 'standard' | 'wide',
                  })
                }
              >
                <NativeSelectOption value="standard">标准阅读宽度 (1180px)</NativeSelectOption>
                <NativeSelectOption value="wide">超宽双栏学术视图 (1340px)</NativeSelectOption>
              </NativeSelect>
            </Field>

            <Field>
              <FieldLabel htmlFor="setting-scheduler">抗遗忘记忆调度核心算法</FieldLabel>
              <NativeSelect
                id="setting-scheduler"
                className="select-field"
                value={db.settings.schedulerAlgorithm || 'ssp-mmc'}
                onChange={(e) =>
                  onUpdateSettings({
                    schedulerAlgorithm: e.target.value as SchedulerAlgorithm,
                  })
                }
              >
                <NativeSelectOption value="ssp-mmc">
                  SSP-MMC + DHP 随机最短路径动态临界点算法（默认推荐）
                </NativeSelectOption>
                <NativeSelectOption value="fsrs">FSRS v5 开源幂律遗忘算法</NativeSelectOption>
              </NativeSelect>
            </Field>

            <Field>
              <FieldLabel htmlFor="setting-kbd-hints">快捷键提示开关</FieldLabel>
              <NativeSelect
                id="setting-kbd-hints"
                className="select-field"
                value={db.settings.showKeyboardHints ? 'yes' : 'no'}
                onChange={(e) =>
                  onUpdateSettings({ showKeyboardHints: e.target.value === 'yes' })
                }
              >
                <NativeSelectOption value="yes">
                  在复习按钮上显示 Space / 1~4 快捷键提示
                </NativeSelectOption>
                <NativeSelectOption value="no">隐藏快捷键提示（极简沉浸）</NativeSelectOption>
              </NativeSelect>
            </Field>

            <Field>
              <FieldLabel htmlFor="setting-day-rollover">
                每日复习刷新时间（换日线）
              </FieldLabel>
              <NativeSelect
                id="setting-day-rollover"
                data-testid="setting-day-rollover"
                className="select-field"
                value={String(db.settings.dayRolloverHour ?? 4)}
                onChange={(e) =>
                  onUpdateSettings({
                    dayRolloverHour: Number(e.target.value),
                  })
                }
              >
                <NativeSelectOption value="0">
                  00:00 午夜零点（自然日切分）
                </NativeSelectOption>
                <NativeSelectOption value="2">02:00 凌晨两点</NativeSelectOption>
                <NativeSelectOption value="3">03:00 凌晨三点</NativeSelectOption>
                <NativeSelectOption value="4">
                  04:00 凌晨四点（默认推荐 · 防熬夜断签，早起全量解锁）
                </NativeSelectOption>
                <NativeSelectOption value="5">05:00 清晨五点</NativeSelectOption>
                <NativeSelectOption value="6">06:00 清晨六点</NativeSelectOption>
              </NativeSelect>
            </Field>
          </div>

          {/* Interactive 3D Bookshelf Switch */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-subtle px-4 py-3.5">
            <div className="space-y-0.5">
              <label
                htmlFor="setting-enable-3d-bookshelf"
                className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-foreground"
              >
                <BookOpen className="size-4 text-primary" />
                <span>开启交互式 3D 藏书架（精读工作台）</span>
              </label>
              <p className="text-xs text-muted-foreground">
                关闭时保持经典文件夹树效率书架；开启后进入「精读工作台」将展现立式布纹书脊长廊、3D 立体封面与双页扉页展开动效。
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Badge variant={db.settings.enable3DBookshelf ? 'soft' : 'outline'}>
                {db.settings.enable3DBookshelf ? '已开启 3D 藏书阁' : '当前为经典书架'}
              </Badge>
              <Switch
                id="setting-enable-3d-bookshelf"
                data-testid="setting-enable-3d-bookshelf"
                checked={Boolean(db.settings.enable3DBookshelf)}
                onCheckedChange={(checked) =>
                  onUpdateSettings({ enable3DBookshelf: checked })
                }
                aria-label="开启交互式 3D 藏书架"
              />
            </div>
          </div>

          {/* Sidebar Tutorial Visibility Switch */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-subtle px-4 py-3.5">
            <div className="space-y-0.5">
              <label
                htmlFor="setting-hide-tutorial"
                className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-foreground"
              >
                <Compass className="size-4 text-primary" />
                <span>隐藏左侧任务栏的「使用教程」</span>
              </label>
              <p className="text-xs text-muted-foreground">
                熟悉操作后可开启此项精简左侧导航栏；隐藏后仍可随时通过右侧按钮打开动态教程。
              </p>
            </div>

            <div className="flex items-center gap-3">
              {onOpenTutorial && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenTutorial}
                >
                  <Compass className="size-3.5" />
                  <span>打开使用教程</span>
                </Button>
              )}
              <Switch
                id="setting-hide-tutorial"
                checked={Boolean(db.settings.hideTutorialInSidebar)}
                onCheckedChange={(checked) =>
                  onUpdateSettings({ hideTutorialInSidebar: checked })
                }
                aria-label="隐藏左侧任务栏的使用教程"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Cross-platform Windows & Ubuntu Data Storage */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[17px] font-bold">
            <Database className="size-[18px] text-primary" />
            跨平台离线存储与备份迁移（Windows ⇄ Ubuntu）
          </CardTitle>
          <CardDescription className="leading-relaxed">
            在 Windows 与 Ubuntu Linux 间可以通过{' '}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-brand-ink">.dmplan.json</code>{' '}
            迁移学习数据。桌面版导出会跳过单个超过 50 MiB 的附件，请另行备份 media 文件夹或使用云同步。
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-subtle px-4 py-3 text-sm">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-semibold">
                <Monitor className="size-[15px]" />
                <span>
                  当前运行环境：{platformInfo?.platform || 'web'} ({platformInfo?.arch || 'x64'})
                </span>
              </div>
              <div className="mt-1 break-all text-muted-foreground">
                数据存储位置：{platformInfo?.userDataPath || '本地存储'}
              </div>
            </div>

            {hasDesktopAPI() && (
              <Button type="button" variant="outline" onClick={handleOpenDataFolder}>
                <FolderOpen />
                <span>打开本地数据目录</span>
              </Button>
            )}
          </div>

          {inlineError && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{inlineError}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap gap-2.5">
            <Button type="button" onClick={onExportFullBackup}>
              <Download />
              <span>导出全量备份 (.dmplan.json)</span>
            </Button>

            {hasDesktopAPI() ? (
              <Button type="button" variant="outline" onClick={handleImportBackupSystem}>
                <Upload />
                <span>从备份文件恢复</span>
              </Button>
            ) : (
              <Button asChild variant="outline">
                <label>
                  <Upload />
                  <span>从备份文件恢复</span>
                  <input type="file" accept=".json" hidden onChange={handlePickBackupWeb} />
                </label>
              </Button>
            )}

            <Button type="button" variant="outline" onClick={onResetToSeed}>
              <RefreshCw />
              <span>加载演示示例知识库（可选）</span>
            </Button>

            <Button
              type="button"
              variant="destructive-soft"
              onClick={() => setConfirmClearOpen(true)}
            >
              <Trash2 />
              <span>清空为纯净空白工作区</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Version Info & GitHub Release Update Checker */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-[17px] font-bold">
                <Sparkles className="size-[18px] text-primary" />
                <span>版本信息与软件更新</span>
              </CardTitle>
              <CardDescription className="mt-1">
                查看当前客户端版本号，管理 GitHub Releases 新版本自动检测与更新提醒。
              </CardDescription>
            </div>
            <Badge variant="soft" className="px-3 py-1 text-xs font-bold tabular-nums">
              当前版本 v{currentVersion}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-subtle px-4 py-3.5 text-sm">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
                <span>DMplan 桌面学习工作台</span>
                <Badge variant="outline" className="font-mono text-[11px]">
                  v{currentVersion}
                </Badge>
                <Badge variant="secondary" className="text-[11px]">
                  MyGo · Pure Go · Shadcn UI
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground">
                开源仓库与发行版下载：github.com/dmouD/DMplan
              </div>
              {updateStatusMsg && (
                <div
                  className={cn(
                    'mt-1 flex items-center gap-1.5 text-xs font-medium',
                    updateStatusMsg.tone === 'ok'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : updateStatusMsg.tone === 'update'
                      ? 'text-primary'
                      : 'text-muted-foreground'
                  )}
                >
                  {updateStatusMsg.tone === 'ok' && <CheckCircle2 className="size-3.5" />}
                  <span>{updateStatusMsg.text}</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={checkingUpdate}
                onClick={handleCheckUpdateClick}
              >
                <RefreshCw className={cn('size-3.5', checkingUpdate && 'animate-spin')} />
                <span>{checkingUpdate ? '正在检查...' : '检查新版本'}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => openExternalLink(GITHUB_RELEASES_URL)}
              >
                <ExternalLink className="size-3.5" />
                <span>前往 GitHub Releases</span>
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3">
            <div className="space-y-0.5">
              <label
                htmlFor="setting-auto-update"
                className="cursor-pointer text-sm font-semibold text-foreground"
              >
                启动时自动检测 GitHub Release 更新提醒
              </label>
              <p className="text-xs text-muted-foreground">
                当 GitHub 仓库发布高于 v{currentVersion} 的正式版 Release 时自动检测新版本（离线状态下静默跳过，不影响本地使用）。
              </p>
            </div>
            <Switch
              id="setting-auto-update"
              checked={db.settings.autoCheckUpdates !== false}
              onCheckedChange={(checked) =>
                onUpdateSettings({ autoCheckUpdates: checked, skippedUpdateVersion: '' })
              }
              aria-label="启动时自动检测 GitHub Release 更新提醒"
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3">
            <div className="space-y-0.5">
              <label
                htmlFor="setting-auto-download-update"
                className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-foreground"
              >
                <Download className="size-4 text-primary" />
                <span>发现新版本自动在后台静默下载，下次启动/点重启直接生效</span>
              </label>
              <p className="text-xs text-muted-foreground">
                开启后检测到支持应用内更新的新版本时，自动在后台完成增量补丁下载、Ed25519 签名校验与文件替换，不打断当前学习；下次启动或点击重启按钮立即生效。
                {db.settings.autoCheckUpdates === false && (
                  <span className="ml-1 font-medium text-amber-600 dark:text-amber-400">
                    （需同时开启上方「启动时自动检测」）
                  </span>
                )}
              </p>
            </div>
            <Switch
              id="setting-auto-download-update"
              data-testid="setting-auto-download-update"
              checked={db.settings.autoDownloadUpdates !== false}
              onCheckedChange={(checked) =>
                onUpdateSettings({ autoDownloadUpdates: checked })
              }
              aria-label="发现新版本自动在后台静默下载，下次启动或点重启直接生效"
            />
          </div>

          {/* Live in-app update progress or ready banner */}
          {liveUpdateState &&
            (liveUpdateState.phase === 'downloading' ||
              liveUpdateState.phase === 'installing') && (
              <div
                data-testid="settings-update-progress"
                className="flex flex-col gap-2.5 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                  <span className="flex items-center gap-1.5 text-primary">
                    <RefreshCw className="size-3.5 animate-spin" />
                    <span>
                      {liveUpdateState.phase === 'installing'
                        ? `正在校验 v${liveUpdateState.targetVersion} Ed25519 签名并替换安装...`
                        : `正在下载 v${liveUpdateState.targetVersion} 更新包 (${liveUpdateState.percent}%)`}
                    </span>
                  </span>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    {liveUpdateState.totalBytes > 0 && (
                      <span className="font-mono tabular-nums">
                        {formatUpdateBytes(liveUpdateState.downloadedBytes)} /{' '}
                        {formatUpdateBytes(liveUpdateState.totalBytes)}
                      </span>
                    )}
                    {liveUpdateState.route && (
                      <Badge variant="outline" className="text-[11px]">
                        {formatUpdateRouteLabel(liveUpdateState.route)}
                      </Badge>
                    )}
                  </div>
                </div>
                <Progress value={liveUpdateState.percent} className="h-2" />
                <div className="flex justify-end gap-2">
                  {onOpenUpdateDialog && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onOpenUpdateDialog}
                    >
                      查看更新详情
                    </Button>
                  )}
                  {onCancelUpdateDownload && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void onCancelUpdateDownload()}
                    >
                      <X className="size-3.5" />
                      <span>取消下载</span>
                    </Button>
                  )}
                </div>
              </div>
            )}

          {liveUpdateState &&
            (liveUpdateState.installedReady || liveUpdateState.phase === 'ready') && (
              <div
                data-testid="settings-update-ready"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3.5"
              >
                <div className="space-y-0.5 text-sm">
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="size-4" />
                    <span>
                      DMplan v{liveUpdateState.targetVersion} 已通过签名校验并安装就绪
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    本地学习数据完整保留；现在重启应用，或等待下次打开 DMplan 时自动生效。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {onOpenUpdateDialog && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onOpenUpdateDialog}
                    >
                      查看更新日志
                    </Button>
                  )}
                  {onRelaunchToApplyUpdate && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void onRelaunchToApplyUpdate()}
                    >
                      <RotateCcw className="size-3.5" />
                      <span>立即重启并应用</span>
                    </Button>
                  )}
                </div>
              </div>
            )}

          {/* China Mirror Fallback & Custom Accelerator Prefix */}
          <div className="flex flex-col gap-3.5 rounded-xl border bg-card px-4 py-3.5">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <label
                  htmlFor="setting-update-mirror-fallback"
                  className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-foreground"
                >
                  <Globe className="size-4 text-primary" />
                  <span>内置国内镜像自动回退</span>
                </label>
                <p className="text-xs text-muted-foreground">
                  默认优先直连 GitHub（自动继承系统代理），直连超时或失败时自动回退至内置国内加速镜像；所有更新包均经本地 Ed25519 公钥验签，防篡改。
                </p>
              </div>
              <Switch
                id="setting-update-mirror-fallback"
                data-testid="setting-update-mirror-fallback"
                checked={db.settings.updateMirrorFallback !== false}
                disabled={savingMirrorCfg}
                onCheckedChange={(checked) =>
                  void handleSaveMirrorConfig(checked, mirrorPrefixDraft)
                }
                aria-label="内置国内镜像自动回退"
              />
            </div>

            <div className="space-y-2 border-t pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="setting-update-mirror-prefix"
                  className="text-xs font-semibold text-foreground"
                >
                  自定义 GitHub 加速前缀（可选，填写后将优先使用）
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted-foreground">常用预设：</span>
                  {MIRROR_PREFIX_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setMirrorPrefixDraft(preset.value)}
                      className="rounded-md border bg-subtle px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="setting-update-mirror-prefix"
                  data-testid="setting-update-mirror-prefix"
                  value={mirrorPrefixDraft}
                  onChange={(e) => setMirrorPrefixDraft(e.target.value)}
                  placeholder="留空则默认 GitHub 直连；可填如 https://ghfast.top/ 或自建反代地址"
                  className="min-w-[260px] flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingMirrorCfg}
                  data-testid="setting-save-mirror-btn"
                  onClick={() =>
                    void handleSaveMirrorConfig(
                      db.settings.updateMirrorFallback !== false,
                      mirrorPrefixDraft
                    )
                  }
                >
                  保存加速配置
                </Button>
                {(mirrorPrefixDraft || db.settings.updateMirrorPrefix) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={savingMirrorCfg}
                    onClick={() => {
                      setMirrorPrefixDraft('');
                      void handleSaveMirrorConfig(
                        db.settings.updateMirrorFallback !== false,
                        ''
                      );
                    }}
                  >
                    恢复直连
                  </Button>
                )}
              </div>

              {mirrorCfgStatus && (
                <p
                  data-testid="setting-mirror-status"
                  className={cn(
                    'text-xs font-medium',
                    mirrorCfgStatus.tone === 'ok'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-destructive'
                  )}
                >
                  {mirrorCfgStatus.text}
                </p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Confirmation Dialog before Clearing Workspace */}
      <Dialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="size-5 shrink-0" />
              <span>确认清空为纯净空白工作区？</span>
            </DialogTitle>
            <DialogDescription className="pt-1 leading-relaxed">
              当前工作区包含 <strong>{db.decks.length}</strong> 个牌组、
              <strong>{db.cards.length}</strong> 张卡片、
              <strong>{db.documents.length}</strong> 篇精读文档与{' '}
              <strong>{db.reviewLogs.length}</strong> 条复习打卡记录。
              <br />
              确认清空后将重置为空白初始状态且无法直接撤回，建议操作前先导出全量备份。
            </DialogDescription>
          </DialogHeader>

          <DialogFooter className="mt-2 gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onExportFullBackup();
              }}
            >
              <Download className="size-4" />
              <span>先导出备份</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmClearOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmClearOpen(false);
                onClearAllData();
              }}
            >
              <Trash2 className="size-4" />
              <span>确认清空全部数据</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
