import { DMplanDatabase, PlatformInfo } from '../types/models';
import { createEmptyDatabase } from './seedData';

const WEB_STORAGE_KEY = 'dmplan_database_v1';

export async function fetchPlatformInfo(): Promise<PlatformInfo> {
  if (typeof window !== 'undefined' && window.dmplanAPI) {
    try {
      return await window.dmplanAPI.getPlatformInfo();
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
    appVersion: '1.0.0',
    isElectron: false,
  };
}

export async function loadDMplanDatabase(): Promise<DMplanDatabase> {
  try {
    if (typeof window !== 'undefined' && window.dmplanAPI) {
      const raw = await window.dmplanAPI.loadDatabase();
      if (raw) {
        const parsed = JSON.parse(raw) as DMplanDatabase;
        if (parsed && Array.isArray(parsed.decks) && Array.isArray(parsed.cards)) {
          return migrateDatabaseIfNeeded(parsed);
        }
      }
    } else if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(WEB_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DMplanDatabase;
        if (parsed && Array.isArray(parsed.decks) && Array.isArray(parsed.cards)) {
          return migrateDatabaseIfNeeded(parsed);
        }
      }
    }
  } catch (err) {
    console.warn('[DMplan] Failed to load persisted store, initializing empty workspace:', err);
  }

  const empty = createEmptyDatabase();
  await saveDMplanDatabase(empty);
  return empty;
}

export async function saveDMplanDatabase(db: DMplanDatabase): Promise<void> {
  const serialized = JSON.stringify(db, null, 2);
  if (typeof window !== 'undefined' && window.dmplanAPI) {
    await window.dmplanAPI.saveDatabase(serialized);
  } else if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(WEB_STORAGE_KEY, serialized);
  }
}

function migrateDatabaseIfNeeded(db: DMplanDatabase): DMplanDatabase {
  return {
    schemaVersion: db.schemaVersion || 1,
    decks: db.decks || [],
    cards: db.cards || [],
    documents: db.documents || [],
    reviewLogs: db.reviewLogs || [],
    tasks: db.tasks || [],
    focusSessions: db.focusSessions || [],
    settings: {
      theme: db.settings?.theme || 'light',
      fontScale: db.settings?.fontScale || 'normal',
      readerWidth: db.settings?.readerWidth || 'standard',
      schedulerAlgorithm: db.settings?.schedulerAlgorithm || 'ssp-mmc',
      autoStartFocusOnStudy: db.settings?.autoStartFocusOnStudy ?? true,
      focusDurationMinutes: db.settings?.focusDurationMinutes || 25,
      showKeyboardHints: db.settings?.showKeyboardHints ?? true,
      vacationPostponeDays: db.settings?.vacationPostponeDays || 0,
    },
  };
}
