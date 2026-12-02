import React, { useState } from 'react';
import {
  Database,
  Download,
  FolderOpen,
  Monitor,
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
    <div className="dmplan-container">
      {/* Appearance & Study Experience */}
      <section className="dmplan-card">
        <h3 style={{ margin: '0 0 16px', fontSize: 17, fontWeight: 800 }}>
          界面视觉与精读排版偏好
        </h3>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 16,
          }}
        >
          <label>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
              色彩主题模式
            </div>
            <select
              className="select-field"
              value={effectiveTheme}
              onChange={(e) =>
                onUpdateSettings({ theme: e.target.value as 'light' | 'dark' })
              }
            >
              <option value="light">清爽白昼模式（薄荷青绿浅色）</option>
              <option value="dark">夜间护眼深色模式</option>
            </select>
          </label>

          <label>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
              卡片与正文阅读字号
            </div>
            <select
              className="select-field"
              value={db.settings.fontScale}
              onChange={(e) =>
                onUpdateSettings({
                  fontScale: e.target.value as 'compact' | 'normal' | 'comfortable',
                })
              }
            >
              <option value="compact">紧凑 (15px)</option>
              <option value="normal">标准舒适 (16.5px)</option>
              <option value="comfortable">大字护眼 (18px)</option>
            </select>
          </label>

          <label>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
              开始后大段精读版面宽度
            </div>
            <select
              className="select-field"
              value={db.settings.readerWidth}
              onChange={(e) =>
                onUpdateSettings({
                  readerWidth: e.target.value as 'standard' | 'wide',
                })
              }
            >
              <option value="standard">标准阅读宽度 (1180px)</option>
              <option value="wide">超宽双栏学术视图 (1340px)</option>
            </select>
          </label>

          <label>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
              抗遗忘记忆调度核心算法
            </div>
            <select
              className="select-field"
              value={db.settings.schedulerAlgorithm || 'ssp-mmc'}
              onChange={(e) =>
                onUpdateSettings({
                  schedulerAlgorithm: e.target.value as SchedulerAlgorithm,
                })
              }
            >
              <option value="ssp-mmc">
                SSP-MMC + DHP 随机最短路径动态临界点算法（默认推荐）
              </option>
              <option value="fsrs">FSRS v5 开源幂律遗忘算法</option>
            </select>
          </label>

          <label>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
              快捷键提示开关
            </div>
            <select
              className="select-field"
              value={db.settings.showKeyboardHints ? 'yes' : 'no'}
              onChange={(e) =>
                onUpdateSettings({ showKeyboardHints: e.target.value === 'yes' })
              }
            >
              <option value="yes">在复习按钮上显示 Space / 1~4 快捷键提示</option>
              <option value="no">隐藏快捷键提示（极简沉浸）</option>
            </select>
          </label>
        </div>
      </section>

      {/* Cross-platform Windows & Ubuntu Data Storage */}
      <section className="dmplan-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <Database size={18} color="#14B886" />
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
            跨平台离线存储与备份迁移（Windows ⇄ Ubuntu）
          </h3>
        </div>
        <p style={{ margin: '0 0 16px', fontSize: 13.5, color: 'var(--text-secondary)' }}>
          DMplan 采用本地优先（Offline-First）原子化 JSON 数据文件存储，在 Windows 与 Ubuntu Linux 间可通过导出全量 `.dmplan.json` 无损迁移所有牌组、FSRS 记忆参数、长文精读进度与打卡统计。
        </p>

        <div
          style={{
            padding: '12px 16px',
            borderRadius: 12,
            background: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-subtle)',
            fontSize: 13,
            marginBottom: 16,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <Monitor size={15} />
              <span>
                当前运行环境：{platformInfo?.platform || 'web'} ({platformInfo?.arch || 'x64'})
              </span>
            </div>
            <div style={{ color: 'var(--text-muted)', marginTop: 4 }}>
              数据存储位置：{platformInfo?.userDataPath || '本地存储'}
            </div>
          </div>

          {hasDesktopAPI() && (
            <button
              type="button"
              className="btn"
              onClick={handleOpenDataFolder}
            >
              <FolderOpen size={15} />
              <span>打开本地数据目录</span>
            </button>
          )}
        </div>

        {inlineError && (
          <div
            role="alert"
            style={{
              marginBottom: 14,
              padding: '10px 14px',
              borderRadius: 10,
              background: 'var(--rate-again-soft, rgba(244,63,94,0.12))',
              color: 'var(--rate-again, #e11d48)',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {inlineError}
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onExportFullBackup}
          >
            <Download size={16} />
            <span>导出全量备份 (.dmplan.json)</span>
          </button>

          {hasDesktopAPI() ? (
            <button
              type="button"
              className="btn"
              onClick={handleImportBackupSystem}
            >
              <Upload size={16} />
              <span>从备份文件恢复</span>
            </button>
          ) : (
            <label className="btn">
              <Upload size={16} />
              <span>从备份文件恢复</span>
              <input
                type="file"
                accept=".json"
                hidden
                onChange={handlePickBackupWeb}
              />
            </label>
          )}

          <button type="button" className="btn" onClick={onResetToSeed}>
            <RefreshCw size={15} />
            <span>加载演示示例知识库（可选）</span>
          </button>

          <button
            type="button"
            className="btn btn-danger"
            onClick={onClearAllData}
          >
            <Trash2 size={15} />
            <span>清空为纯净空白工作区</span>
          </button>
        </div>
      </section>
    </div>
  );
};
