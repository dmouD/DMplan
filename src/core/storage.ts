import { isMyGo } from 'mygo-runtime';
import { DMplanAPI } from '../mygo';
import { DMplanDatabase, DMplanDesktopAPI, PlatformInfo } from '../types/models';
import { createEmptyDatabase } from './seedData';

const WEB_STORAGE_KEY = 'dmplan_database_v1';

const mygoDesktopAdapter: DMplanDesktopAPI = {
  getPlatformInfo: () => DMplanAPI.getPlatformInfo(),
  loadDatabase: () => DMplanAPI.loadDatabase(),
  saveDatabase: (jsonString: string) => DMplanAPI.saveDatabase(jsonString),
  openDataFolder: () => DMplanAPI.openDataFolder(),
  exportFile: (options) => DMplanAPI.exportFile(options),
  importFile: (options) => DMplanAPI.importFile(options ?? null),
};

export function getDesktopAPI(): DMplanDesktopAPI | null {
  if (typeof window !== 'undefined' && window.dmplanAPI) {
    return window.dmplanAPI;
  }
  if (isMyGo()) {
    return mygoDesktopAdapter;
  }
  return null;
}

export function hasDesktopAPI(): boolean {
  return getDesktopAPI() !== null;
}

export function initMyGoBridge(): void {
  if (typeof window !== 'undefined' && isMyGo() && !window.dmplanAPI) {
    window.dmplanAPI = mygoDesktopAdapter;
  }
}

export async function fetchPlatformInfo(): Promise<PlatformInfo> {
  const desktopAPI = getDesktopAPI();
  if (desktopAPI) {
    try {
      return await desktopAPI.getPlatformInfo();
    } catch {
      // Fallback below
    }
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = ua.includes('Linux')
    ? 'linux'
    : ua.includes('Win')
    ? 'win32'
    : 'web';
  return {
    platform,
    arch: 'x64',
    userDataPath: '浏览器本地存储 (localStorage)',
    storeFilePath: WEB_STORAGE_KEY,
    appVersion: '1.0.2',
    isElectron: false,
  };
}

export interface LoadDatabaseResult {
  db: DMplanDatabase;
  warning?: string;
}

function isPersistedDatabaseShape(value: unknown): value is DMplanDatabase {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const parsed = value as Partial<DMplanDatabase>;
  return Array.isArray(parsed.decks) && Array.isArray(parsed.cards);
}

export async function loadDMplanDatabaseWithStatus(): Promise<LoadDatabaseResult> {
  const desktopAPI = getDesktopAPI();
  if (desktopAPI) {
    let raw: string | null;
    try {
      raw = await desktopAPI.loadDatabase();
    } catch (err) {
      console.warn('[DMplan] Failed to load persisted store via desktop IPC:', err);
      return {
        db: createEmptyDatabase(),
        warning: '读取本地数据库失败，已以只读临时工作区启动（原数据文件未被覆盖）',
      };
    }

    if (raw === null || raw === undefined) {
      const empty = createEmptyDatabase();
      try {
        await saveDMplanDatabase(empty);
      } catch (err) {
        console.warn('[DMplan] Failed to persist initial empty workspace:', err);
        return {
          db: empty,
          warning: '首次初始化本地存储失败，当前更改暂存于内存',
        };
      }
      return { db: empty };
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (isPersistedDatabaseShape(parsed)) {
        return { db: migrateDatabaseIfNeeded(parsed) };
      }
    } catch (err) {
      console.warn('[DMplan] Persisted desktop store JSON parse failed:', err);
    }

    return {
      db: createEmptyDatabase(),
      warning: '本地数据库内容格式异常，已安全回退为空白工作区（未覆盖原数据文件）',
    };
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    const raw = window.localStorage.getItem(WEB_STORAGE_KEY);
    if (raw === null) {
      const empty = createEmptyDatabase();
      await saveDMplanDatabase(empty);
      return { db: empty };
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (isPersistedDatabaseShape(parsed)) {
        return { db: migrateDatabaseIfNeeded(parsed) };
      }
    } catch (err) {
      console.warn('[DMplan] Browser localStorage JSON parse failed:', err);
    }

    return {
      db: createEmptyDatabase(),
      warning: '浏览器本地存储格式异常，已安全回退为空白工作区（未覆盖原数据）',
    };
  }

  return { db: createEmptyDatabase() };
}

export async function loadDMplanDatabase(): Promise<DMplanDatabase> {
  const { db } = await loadDMplanDatabaseWithStatus();
  return db;
}

export async function saveDMplanDatabase(db: DMplanDatabase): Promise<void> {
  const serialized = JSON.stringify(db, null, 2);
  const desktopAPI = getDesktopAPI();
  if (desktopAPI) {
    await desktopAPI.saveDatabase(serialized);
  } else if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(WEB_STORAGE_KEY, serialized);
  }
}

export function migrateDatabaseIfNeeded(db: Partial<DMplanDatabase>): DMplanDatabase {
  const rawSettings: Partial<DMplanDatabase['settings']> =
    db.settings && typeof db.settings === 'object' && !Array.isArray(db.settings)
      ? db.settings
      : {};
  return {
    schemaVersion:
      typeof db.schemaVersion === 'number' &&
      Number.isFinite(db.schemaVersion) &&
      db.schemaVersion > 0
        ? db.schemaVersion
        : 1,
    decks: Array.isArray(db.decks) ? db.decks || [] : [],
    cards: Array.isArray(db.cards) ? db.cards || [] : [],
    documents: Array.isArray(db.documents) ? db.documents || [] : [],
    reviewLogs: Array.isArray(db.reviewLogs) ? db.reviewLogs || [] : [],
    tasks: Array.isArray(db.tasks) ? db.tasks || [] : [],
    focusSessions: Array.isArray(db.focusSessions) ? db.focusSessions || [] : [],
    settings: {
      theme:
        rawSettings.theme === 'dark' || rawSettings.theme === 'light'
          ? rawSettings.theme
          : 'light',
      fontScale:
        rawSettings.fontScale === 'compact' ||
        rawSettings.fontScale === 'normal' ||
        rawSettings.fontScale === 'comfortable'
          ? rawSettings.fontScale
          : 'normal',
      readerWidth:
        rawSettings.readerWidth === 'standard' || rawSettings.readerWidth === 'wide'
          ? rawSettings.readerWidth
          : 'standard',
      schedulerAlgorithm:
        rawSettings.schedulerAlgorithm === 'ssp-mmc' ||
        rawSettings.schedulerAlgorithm === 'fsrs'
          ? rawSettings.schedulerAlgorithm
          : 'ssp-mmc',
      autoStartFocusOnStudy:
        typeof rawSettings.autoStartFocusOnStudy === 'boolean'
          ? rawSettings.autoStartFocusOnStudy
          : true,
      focusDurationMinutes:
        typeof rawSettings.focusDurationMinutes === 'number' &&
        Number.isFinite(rawSettings.focusDurationMinutes) &&
        rawSettings.focusDurationMinutes > 0
          ? rawSettings.focusDurationMinutes
          : 25,
      showKeyboardHints:
        typeof rawSettings.showKeyboardHints === 'boolean'
          ? rawSettings.showKeyboardHints
          : true,
      vacationPostponeDays:
        typeof rawSettings.vacationPostponeDays === 'number' &&
        Number.isFinite(rawSettings.vacationPostponeDays) &&
        rawSettings.vacationPostponeDays >= 0
          ? rawSettings.vacationPostponeDays
          : 0,
    },
  };
}
