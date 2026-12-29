import { isMyGo } from 'mygo-runtime';
import { DMplanAPI, events } from '../mygo';
import {
  DMplanDatabase,
  DMplanDesktopAPI,
  DownloadUpdateOptions,
  PassageHighlight,
  PlatformInfo,
  PostponeUndoEntry,
  PostponeUndoSnapshot,
  UpdateCheckResult,
  UpdateConfigOptions,
  UpdateState,
} from '../types/models';
import { validPlanData } from './planValidation';
import { createEmptyDatabase } from './seedData';
import { sanitizeLegacyPdfDocument } from './pdfTextSanitizer';

const WEB_STORAGE_KEY = 'dmplan_database_v1';
export const DEFAULT_APP_VERSION = '1.2.1';
export const GITHUB_RELEASES_URL = 'https://github.com/dmouD/DMplan/releases';
const GITHUB_LATEST_API_URL = 'https://api.github.com/repos/dmouD/DMplan/releases/latest';

const mygoDesktopAdapter: DMplanDesktopAPI = {
  getPlatformInfo: () => DMplanAPI.getPlatformInfo(),
  loadDatabase: () => DMplanAPI.loadDatabase(),
  saveDatabase: (jsonString: string) => DMplanAPI.saveDatabase(jsonString),
  openDataFolder: () => DMplanAPI.openDataFolder(),
  exportFile: (options) => DMplanAPI.exportFile(options),
  importFile: (options) => DMplanAPI.importFile(options ?? null),
  saveMedia: (req) => DMplanAPI.saveMedia(req),
  beginMediaUpload: (req) => DMplanAPI.beginMediaUpload(req),
  appendMediaChunk: (req) => DMplanAPI.appendMediaChunk(req),
  commitMediaUpload: (uploadId) => DMplanAPI.commitMediaUpload(uploadId),
  abortMediaUpload: (uploadId) => DMplanAPI.abortMediaUpload(uploadId),
  getMediaMeta: (mediaId) => DMplanAPI.getMediaMeta(mediaId),
  loadMediaChunk: (req) => DMplanAPI.loadMediaChunk(req),
  loadMedia: (mediaId) => DMplanAPI.loadMedia(mediaId),
  exportAllMedia: () => DMplanAPI.exportAllMedia(),
  importMediaBatch: (bundle) => DMplanAPI.importMediaBatch(bundle),
  cloudStatus: DMplanAPI.cloudStatus,
  cloudConnect: DMplanAPI.cloudConnect,
  cloudDisconnect: DMplanAPI.cloudDisconnect,
  cloudSync: (request, signal) => DMplanAPI.cloudSync.with({ signal })(request),
  cloudApply: DMplanAPI.cloudApply,
  cloudHistory: DMplanAPI.cloudHistory,
  checkForUpdates: () => DMplanAPI.checkForUpdates(),
  configureUpdater: (opts) => DMplanAPI.configureUpdater(opts),
  getUpdateState: () => DMplanAPI.getUpdateState(),
  downloadAndInstallUpdate: (opts) => DMplanAPI.downloadAndInstallUpdate(opts ?? null),
  cancelUpdateDownload: () => DMplanAPI.cancelUpdateDownload(),
  relaunchToApplyUpdate: () => DMplanAPI.relaunchToApplyUpdate(),
  onUpdateState: (listener) => events.updateState.on(listener),
  openExternalURL: (url: string) => DMplanAPI.openExternalURL(url),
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
    appVersion: DEFAULT_APP_VERSION,
    isElectron: false,
  };
}

export interface LoadDatabaseResult {
  db: DMplanDatabase;
  warning?: string;
}

// Reject broken records before they reach React or replace a working library.
// Collections added in later versions may be absent from older backups.
function validRows<T extends { id: string }>(
  rows: T[] | undefined, check: (row: T) => boolean
): boolean {
  if (rows == null) return true;
  if (!Array.isArray(rows)) return false;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id.trim() || seen.has(row.id) || !check(row)) return false;
    seen.add(row.id);
  }
  return true;
}

const text = (v: unknown) => typeof v === 'string';
const optionalText = (v: unknown) => v == null || text(v);
const strings = (v: unknown) => Array.isArray(v) && v.every(text);
const validHighlights = (rows?: PassageHighlight[]) => validRows(rows, h =>
  text(h.quote) && optionalText(h.note) && optionalText(h.prefix) && optionalText(h.suffix));

export function isPersistedDatabaseShape(value: unknown): value is DMplanDatabase {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const parsed = value as Partial<DMplanDatabase>;
  return Array.isArray(parsed.decks) && Array.isArray(parsed.cards) &&
    validRows(parsed.decks, deck =>
      text(deck.name) && optionalText(deck.description) && optionalText(deck.icon)) &&
    validRows(parsed.cards, card =>
      text(card.deckId) && text(card.cardType) && text(card.front) && text(card.back) &&
      text(card.fsrs?.state) && text(card.fsrs?.due) && strings(card.tags) &&
      optionalText(card.fsrs.lastReview) && optionalText(card.fsrs.consolidationPausedUntil) &&
      optionalText(card.title) && optionalText(card.passageNote) && optionalText(card.mnemonic) &&
      optionalText(card.imageDataUrl) && validHighlights(card.highlights) &&
      validRows(card.options, opt => text(opt.label) && text(opt.text)) &&
      validRows(card.masks, mask => text(mask.label)) &&
      (card.checkpoints == null || strings(card.checkpoints))) &&
    validRows(parsed.documents, doc =>
      text(doc.title) && optionalText(doc.docNote) && optionalText(doc.markdown) &&
      optionalText(doc.sourceMediaUri) && optionalText(doc.coverImageUri) &&
      validRows(doc.sections, section => text(section.heading) && text(section.content) &&
        optionalText(section.note) && validHighlights(section.highlights))) &&
    validRows(parsed.readerFolders, folder => text(folder.name)) &&
    validPlanData(parsed.tasks, parsed.documents) &&
    (parsed.reviewLogs == null || (Array.isArray(parsed.reviewLogs) && parsed.reviewLogs.every(log =>
      !!log && text(log.cardId) && text(log.dateKey) && optionalText(log.reviewedAt)))) &&
    (parsed.focusSessions == null || (Array.isArray(parsed.focusSessions) && parsed.focusSessions.every(session =>
      !!session && text(session.dateKey) && optionalText(session.startedAt) && Number.isFinite(session.minutes))));
}

function browserStorage(): Storage {
  const storage = typeof window !== 'undefined' && window.localStorage;
  if (!storage) throw new Error('浏览器本地存储不可用');
  return storage;
}

export async function loadDMplanDatabaseWithStatus(): Promise<LoadDatabaseResult> {
  const desktopAPI = getDesktopAPI();
  let raw: string | null;
  try {
    // Accessing the localStorage property itself can throw in restricted browsers.
    raw = desktopAPI ? await desktopAPI.loadDatabase() : browserStorage().getItem(WEB_STORAGE_KEY);
  } catch (err) {
    console.warn('[DMplan] Failed to load persisted store:', err);
    return {
      db: createEmptyDatabase(),
      warning: desktopAPI
        ? '读取本地数据库失败，已以只读临时工作区启动（原数据文件未被覆盖）'
        : '无法读取浏览器本地存储，请检查网站存储权限（未覆盖原数据）',
    };
  }

  if (raw === null || raw === undefined) {
    const empty = createEmptyDatabase();
    try {
      await saveDMplanDatabase(empty);
      return { db: empty };
    } catch (err) {
      console.warn('[DMplan] Failed to persist initial empty workspace:', err);
      return {
        db: empty,
        warning: desktopAPI
          ? '首次初始化本地存储失败，当前更改暂存于内存'
          : '无法初始化浏览器本地存储，请检查网站存储权限或可用空间',
      };
    }
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (isPersistedDatabaseShape(parsed)) {
      return { db: migrateDatabaseIfNeeded(parsed) };
    }
  } catch (err) {
    console.warn('[DMplan] Persisted store JSON parse failed:', err);
  }

  return {
    db: createEmptyDatabase(),
    warning: desktopAPI
      ? '本地数据库内容格式异常，已安全回退为空白工作区（未覆盖原数据文件）'
      : '浏览器本地存储格式异常，已安全回退为空白工作区（未覆盖原数据）',
  };
}

export async function loadDMplanDatabase(): Promise<DMplanDatabase> {
  const { db } = await loadDMplanDatabaseWithStatus();
  return db;
}

export async function saveDMplanDatabase(db: DMplanDatabase): Promise<void> {
  const serialized = JSON.stringify(db, null, 2);
  const desktopAPI = getDesktopAPI();
  if (desktopAPI) {
    const result = await desktopAPI.saveDatabase(serialized);
    if (result?.ok !== true) throw new Error('桌面端未确认本地数据库已保存');
  } else {
    browserStorage().setItem(WEB_STORAGE_KEY, serialized);
  }
}

export function migrateDatabaseIfNeeded(db: Partial<DMplanDatabase>): DMplanDatabase {
  const rawSettings: Partial<DMplanDatabase['settings']> =
    db.settings && typeof db.settings === 'object' && !Array.isArray(db.settings)
      ? db.settings
      : {};
  const rawFolders = Array.isArray(db.readerFolders)
    ? db.readerFolders.filter(
        (f): f is NonNullable<DMplanDatabase['readerFolders']>[number] =>
          Boolean(
            f &&
              typeof f === 'object' &&
              typeof f.id === 'string' &&
              f.id.trim() !== '' &&
              typeof f.name === 'string' &&
              f.name.trim() !== ''
          )
      )
    : [];
  const rawDocs = Array.isArray(db.documents) ? db.documents || [] : [];
  const docCountByFolder = new Map<string, number>();
  for (const doc of rawDocs) {
    if (doc && typeof doc.folderId === 'string' && doc.folderId) {
      docCountByFolder.set(doc.folderId, (docCountByFolder.get(doc.folderId) ?? 0) + 1);
    }
  }

  const normalizedFolders = rawFolders.map((f) => {
    // If an empty folder was previously created on the 3D Bookshelf before category/volume separation,
    // promote 0-document un-typed folders to 'category' (top-level收纳文件夹) instead of an empty fake book!
    const inferredKind: 'volume' | 'category' =
      f.kind === 'category' || f.kind === 'volume'
        ? f.kind
        : (docCountByFolder.get(f.id) ?? 0) === 0
        ? 'category'
        : 'volume';
    return {
      ...f,
      kind: inferredKind,
    };
  });

  const validVolumeIds = new Set(
    normalizedFolders.filter((f) => f.kind !== 'category').map((f) => f.id)
  );
  const validCategoryIds = new Set(
    normalizedFolders.filter((f) => f.kind === 'category').map((f) => f.id)
  );

  const sanitizedFolders = normalizedFolders.map((f) => ({
    ...f,
    categoryId:
      f.kind !== 'category' && f.categoryId && validCategoryIds.has(f.categoryId)
        ? f.categoryId
        : null,
  }));

  // Prune legacy 0-card auto-generated pure-reading book decks ("由文档《...》自动创建的知识牌组")
  // so pure-reading PDF/EPUB/MD books never pollute TodayHub, Quick Deck Tree, or DecksView.
  const rawCards = Array.isArray(db.cards) ? db.cards || [] : [];
  const rawTasks = Array.isArray(db.tasks) ? db.tasks || [] : [];
  const rawFocusSessions = Array.isArray(db.focusSessions) ? db.focusSessions || [] : [];
  const deckIdsWithCards = new Set(rawCards.map((c) => c.deckId));
  const deckIdsWithTasks = new Set(
    rawTasks.map((t) => t.linkedDeckId).filter((v): v is string => Boolean(v))
  );
  const deckIdsWithFocus = new Set(
    rawFocusSessions.map((f) => f.linkedDeckId).filter((v): v is string => Boolean(v))
  );

  const AUTO_BOOK_DECK_DESC_RE = /^由文档《[\s\S]+》自动创建的(?:知识牌组|章节目录)$/;
  let survivingDecks = Array.isArray(db.decks) ? [...db.decks] : [];
  let prunedAnyAutoDeck = true;
  while (prunedAnyAutoDeck) {
    prunedAnyAutoDeck = false;
    const parentIdSet = new Set(
      survivingDecks.map((d) => d.parentId).filter((v): v is string => Boolean(v))
    );
    const nextDecks = survivingDecks.filter((d) => {
      const isAutoBookDeck = AUTO_BOOK_DECK_DESC_RE.test((d.description || '').trim());
      if (!isAutoBookDeck) return true;
      if (
        deckIdsWithCards.has(d.id) ||
        parentIdSet.has(d.id) ||
        deckIdsWithTasks.has(d.id) ||
        deckIdsWithFocus.has(d.id)
      ) {
        return true;
      }
      prunedAnyAutoDeck = true;
      return false;
    });
    survivingDecks = nextDecks;
  }
  const survivingDeckIds = new Set(survivingDecks.map((d) => d.id));
  const normalizedDecks = survivingDecks.map((d) => {
    if (d.studyExcluded === true) return d;
    if ('studyExcluded' in d) {
      const { studyExcluded: _omit, ...rest } = d;
      return rest;
    }
    return d;
  });

  const normalizedDocs = rawDocs.map((doc) => {
    const rawFolderId = doc.folderId || null;
    // If doc.folderId pointed to a 'category' folder, migrate it to categoryId cleanly
    const migratedCategoryId =
      doc.categoryId && validCategoryIds.has(doc.categoryId)
        ? doc.categoryId
        : rawFolderId && validCategoryIds.has(rawFolderId)
        ? rawFolderId
        : null;
    const migratedVolumeId =
      rawFolderId && validVolumeIds.has(rawFolderId) ? rawFolderId : null;
    return sanitizeLegacyPdfDocument({
      ...doc,
      deckId: doc.deckId && survivingDeckIds.has(doc.deckId) ? doc.deckId : '',
      folderId: migratedVolumeId,
      categoryId: migratedCategoryId,
      sections: Array.isArray(doc.sections)
        ? doc.sections.map((sec) => ({
            ...sec,
            highlights: Array.isArray(sec.highlights) ? sec.highlights : [],
          }))
        : [],
    });
  });

  let sanitizedPostponeSnap: PostponeUndoSnapshot | undefined;
  const rawSnap = db.lastPostponeSnapshot;
  if (
    rawSnap &&
    typeof rawSnap === 'object' &&
    typeof rawSnap.id === 'string' &&
    (rawSnap.mode === 'vacation' || rawSnap.mode === 'mercy') &&
    Array.isArray(rawSnap.entries)
  ) {
    const validCardIds = new Set(rawCards.map((c) => c.id));
    const entries: PostponeUndoEntry[] = rawSnap.entries.filter(
      (e): e is PostponeUndoEntry =>
        Boolean(
          e &&
            typeof e === 'object' &&
            typeof e.cardId === 'string' &&
            validCardIds.has(e.cardId) &&
            typeof e.previousDue === 'string' &&
            typeof e.appliedDue === 'string'
        )
    );
    if (entries.length > 0) {
      sanitizedPostponeSnap = {
        id: rawSnap.id,
        mode: rawSnap.mode,
        deckId: typeof rawSnap.deckId === 'string' ? rawSnap.deckId : null,
        deckLabel:
          typeof rawSnap.deckLabel === 'string' && rawSnap.deckLabel
            ? rawSnap.deckLabel
            : '全部知识牌组',
        createdAt:
          typeof rawSnap.createdAt === 'string'
            ? rawSnap.createdAt
            : new Date().toISOString(),
        summary: typeof rawSnap.summary === 'string' ? rawSnap.summary : '',
        entries,
      };
    }
  }

  return {
    schemaVersion:
      typeof db.schemaVersion === 'number' &&
      Number.isFinite(db.schemaVersion) &&
      db.schemaVersion > 0
        ? db.schemaVersion
        : 1,
    decks: normalizedDecks,
    cards: rawCards,
    documents: normalizedDocs,
    readerFolders: sanitizedFolders,
    reviewLogs: Array.isArray(db.reviewLogs) ? db.reviewLogs || [] : [],
    tasks: rawTasks,
    focusSessions: rawFocusSessions,
    ...(sanitizedPostponeSnap ? { lastPostponeSnapshot: sanitizedPostponeSnap } : {}),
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
      dayRolloverHour:
        typeof rawSettings.dayRolloverHour === 'number' &&
        Number.isFinite(rawSettings.dayRolloverHour) &&
        rawSettings.dayRolloverHour >= 0 &&
        rawSettings.dayRolloverHour <= 12
          ? Math.floor(rawSettings.dayRolloverHour)
          : 4,
      hideTutorialInSidebar:
        typeof rawSettings.hideTutorialInSidebar === 'boolean'
          ? rawSettings.hideTutorialInSidebar
          : false,
      sidebarCollapsed:
        typeof rawSettings.sidebarCollapsed === 'boolean'
          ? rawSettings.sidebarCollapsed
          : false,
      enable3DBookshelf:
        typeof rawSettings.enable3DBookshelf === 'boolean'
          ? rawSettings.enable3DBookshelf
          : false,
      autoCheckUpdates:
        typeof rawSettings.autoCheckUpdates === 'boolean'
          ? rawSettings.autoCheckUpdates
          : true,
      autoDownloadUpdates:
        typeof rawSettings.autoDownloadUpdates === 'boolean'
          ? rawSettings.autoDownloadUpdates
          : true,
      updateMirrorFallback:
        typeof rawSettings.updateMirrorFallback === 'boolean'
          ? rawSettings.updateMirrorFallback
          : true,
      updateMirrorPrefix:
        typeof rawSettings.updateMirrorPrefix === 'string'
          ? rawSettings.updateMirrorPrefix
          : '',
      skippedUpdateVersion:
        typeof rawSettings.skippedUpdateVersion === 'string'
          ? rawSettings.skippedUpdateVersion
          : '',
    },
  };
}

export function normalizeSemver(version: string): string {
  return String(version || '')
    .trim()
    .replace(/^[vV]/, '')
    .split('+')[0];
}

export function compareSemverClient(a: string, b: string): number {
  const [aCore, aPre] = normalizeSemver(a).split('-', 2);
  const [bCore, bPre] = normalizeSemver(b).split('-', 2);
  const aNums = aCore.split('.').map((n) => Math.max(0, parseInt(n, 10) || 0));
  const bNums = bCore.split('.').map((n) => Math.max(0, parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) {
    const av = aNums[i] ?? 0;
    const bv = bNums[i] ?? 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  if (Boolean(aPre) !== Boolean(bPre)) {
    return aPre ? -1 : 1;
  }
  return (aPre || '').localeCompare(bPre || '');
}

export async function checkAppUpdate(
  currentVersion: string = DEFAULT_APP_VERSION
): Promise<UpdateCheckResult> {
  const cleanCurrent = normalizeSemver(currentVersion || DEFAULT_APP_VERSION);
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.checkForUpdates) {
    return await desktopAPI.checkForUpdates();
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/jsdom/i.test(ua) || typeof fetch !== 'function') {
    return {
      currentVersion: cleanCurrent,
      latestVersion: cleanCurrent,
      hasUpdate: false,
      releaseUrl: GITHUB_RELEASES_URL,
    };
  }

  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 7000) : null;
  try {
    const resp = await fetch(GITHUB_LATEST_API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: ctrl?.signal,
    });
    if (resp.status === 404) {
      return {
        currentVersion: cleanCurrent,
        latestVersion: cleanCurrent,
        hasUpdate: false,
        releaseUrl: GITHUB_RELEASES_URL,
      };
    }
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const payload = (await resp.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      html_url?: string;
      published_at?: string;
      draft?: boolean;
      prerelease?: boolean;
    };
    if (payload.draft || payload.prerelease || !payload.tag_name) {
      return {
        currentVersion: cleanCurrent,
        latestVersion: cleanCurrent,
        hasUpdate: false,
        releaseUrl: GITHUB_RELEASES_URL,
      };
    }
    const latestClean = normalizeSemver(payload.tag_name);
    return {
      currentVersion: cleanCurrent,
      latestVersion: latestClean,
      hasUpdate: compareSemverClient(latestClean, cleanCurrent) > 0,
      releaseName: payload.name || `v${latestClean}`,
      releaseNotes: payload.body || '',
      releaseUrl: payload.html_url || GITHUB_RELEASES_URL,
      publishedAt: payload.published_at || '',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function configureAppUpdater(
  opts: UpdateConfigOptions
): Promise<UpdateConfigOptions> {
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.configureUpdater) {
    return await desktopAPI.configureUpdater(opts);
  }
  return {
    mirrorFallbackEnabled: opts.mirrorFallbackEnabled,
    customMirrorPrefix: (opts.customMirrorPrefix || '').trim(),
  };
}

export async function getAppUpdateState(): Promise<UpdateState | null> {
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.getUpdateState) {
    return await desktopAPI.getUpdateState();
  }
  return null;
}

export async function downloadAndInstallAppUpdate(
  opts?: DownloadUpdateOptions
): Promise<UpdateState | null> {
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.downloadAndInstallUpdate) {
    return await desktopAPI.downloadAndInstallUpdate(opts ?? { silent: false });
  }
  return null;
}

export async function cancelAppUpdateDownload(): Promise<UpdateState | null> {
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.cancelUpdateDownload) {
    return await desktopAPI.cancelUpdateDownload();
  }
  return null;
}

export async function relaunchAppToApplyUpdate(): Promise<void> {
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.relaunchToApplyUpdate) {
    await desktopAPI.relaunchToApplyUpdate();
  }
}

export function subscribeAppUpdateState(
  listener: (state: UpdateState) => void
): () => void {
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.onUpdateState) {
    return desktopAPI.onUpdateState(listener);
  }
  return () => {};
}

export function formatUpdateBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatUpdateRouteLabel(route?: string): string {
  if (!route) return '';
  if (route === 'direct') return 'GitHub 直连';
  if (route.startsWith('custom-mirror:')) {
    return `自定义加速 (${route.slice('custom-mirror:'.length)})`;
  }
  if (route.startsWith('mirror:')) {
    return `国内镜像 (${route.slice('mirror:'.length)})`;
  }
  return route;
}

export async function openExternalLink(url: string): Promise<void> {
  const target = (url || GITHUB_RELEASES_URL).trim();
  const desktopAPI = getDesktopAPI();
  if (desktopAPI?.openExternalURL) {
    await desktopAPI.openExternalURL(target);
    return;
  }
  if (typeof window === 'undefined') return;
  if (/^https?:\/\//i.test(target)) {
    if (typeof window.open === 'function') {
      window.open(target, '_blank', 'noopener,noreferrer');
    }
    return;
  }
  // Custom local Agent deep-link schemes (codex://, cursor://, claude://, etc.)
  const a = document.createElement('a');
  a.href = target;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
