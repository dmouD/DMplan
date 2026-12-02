import React, { useState } from 'react';
import {
  Database,
  Download,
  FolderOpen,
  Monitor,
  Palette,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AppSettings,
  DMplanDatabase,
  PlatformInfo,
  SchedulerAlgorithm,
} from '../types/models';
import { getDesktopAPI, hasDesktopAPI } from '../core/storage';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';

interface SettingsDataViewProps {
  db: DMplanDatabase;
  theme?: 'light' | 'dark';
  platformInfo: PlatformInfo | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onExportFullBackup: () => void;
  onImportFullBackup: (jsonText: string) => void;
  onResetToSeed: () => void;
  onClearAllData: () => void;
  onNotifyError?: (message: string) => void;
}

export const SettingsDataView: React.FC<SettingsDataViewProps> = ({
  db,
  theme,
  platformInfo,
  onUpdateSettings,
  onExportFullBackup,
  onImportFullBackup,
  onResetToSeed,
  onClearAllData,
  onNotifyError,
}) => {
  const effectiveTheme = theme ?? db.settings.theme;
  const [inlineError, setInlineError] = useState<string | null>(null);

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

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
      {/* Appearance & Study Experience */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[17px] font-bold">
            <Palette className="size-[18px] text-primary" />
            界面视觉与精读排版偏好
          </CardTitle>
        </CardHeader>
        <CardContent>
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
            DMplan 采用本地优先（Offline-First）原子化 JSON 数据文件存储，在 Windows 与 Ubuntu Linux 间可通过导出全量{' '}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-brand-ink">.dmplan.json</code>{' '}
            无损迁移所有牌组、FSRS 记忆参数、长文精读进度与打卡统计。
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

            <Button type="button" variant="destructive-soft" onClick={onClearAllData}>
              <Trash2 />
              <span>清空为纯净空白工作区</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
