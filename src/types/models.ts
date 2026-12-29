import type { CloudConnectRequest, CloudStatus, CloudSyncRequest, CloudVersion } from '../mygo';

export type CardType = 'basic' | 'cloze' | 'choice' | 'occlusion' | 'passage';

export type MemoryState = 'new' | 'learning' | 'review' | 'relearning';

/** 1 = 忘记 (Again), 2 = 模糊 (Hard), 3 = 认识 (Good), 4 = 熟知 (Easy) */
export type Rating = 1 | 2 | 3 | 4;

export interface FSRSCardState {
  state: MemoryState;
  stability: number;        // S_90 equivalent stability (days)
  halflife?: number;        // DHP memory half-life h (days to 50% recall probability)
  optimalRetention?: number;// SSP-MMC Bellman optimal forgetting critical point r*(d, h)
  difficulty: number;       // [1.0, 10.0] (bijective with DHP 1..18 difficulty tier)
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  due: string;              // ISO timestamp
  lastReview: string | null;
  /** Vacation pauses only the pending intraday repeat, without editing rating history. */
  consolidationPausedUntil?: string;
  mastered?: boolean;       // Marked "标熟" (100% persistence, permanently mastered)
  suspended?: boolean;      // Temporarily paused
}

export interface ChoiceOption {
  id: string;
  label: string;          // e.g. 'A', 'B', 'C', 'D'
  text: string;           // Markdown + KaTeX supported
  isCorrect: boolean;
}

export interface OcclusionMask {
  id: string;
  x: number;              // Normalized 0..1
  y: number;              // Normalized 0..1
  width: number;          // Normalized 0..1
  height: number;         // Normalized 0..1
  label: string;          // Answer text / hint inside mask
}

export type HighlightColor = 'emerald' | 'amber' | 'sky' | 'rose';

export interface PassageHighlight {
  id: string;
  quote: string;
  note?: string;
  color: HighlightColor;
  prefix?: string;          // Preceding plain-text context for exact DOM disambiguation
  suffix?: string;          // Following plain-text context for exact DOM disambiguation
  // Stable across reveal/hide and independent of the text before the formula.
  mathAnchor?: { key: string; occurrence: number; offset: number };
  sectionId?: string;       // Section association when created in whole-doc mode
  createdCardId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface StudyCard {
  id: string;
  deckId: string;
  cardType: CardType;
  title?: string;                   // Used especially for 'passage' or structured cards
  front: string;                    // Question / Cloze source / Passage Markdown
  back: string;                     // Answer / Detailed analysis / Key takeaways
  mnemonic?: string;                // 助记 / 拓展笔记
  options?: ChoiceOption[];         // For 'choice' cards
  imageDataUrl?: string;            // For 'occlusion' cards (SVG/PNG data URL)
  masks?: OcclusionMask[];          // For 'occlusion' cards
  highlights?: PassageHighlight[];  // For standalone 'passage' cards
  passageNote?: string;             // Free-form Markdown note for standalone 'passage' cards
  checkpoints?: string[];           // Self-check bullet points for long-form passages
  tags: string[];
  starred?: boolean;
  masteredAt?: string; // ISO timestamp of manual mastery, independent of later card edits
  sourceDocId?: string;
  sourceSectionId?: string;
  createdAt: string;
  updatedAt: string;
  fsrs: FSRSCardState;
}

export interface Deck {
  id: string;
  name: string;
  parentId: string | null;
  description: string;
  icon: string;
  accentColor: string;
  dailyNewLimit: number;
  dailyReviewLimit: number;
  desiredRetention: number; // 0.80 .. 0.97 (default 0.90)
  /** True when excluded from daily study & review queues/forecasts. */
  studyExcluded?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReadingSection {
  id: string;
  heading: string;
  level: number;
  content: string;
  completed: boolean;
  completedAt?: string; // ISO timestamp, absent on older imported sections
  highlights: PassageHighlight[];
  note?: string;
  noteUpdatedAt?: string;
}

export type BookFormat = 'md' | 'mdx' | 'pdf' | 'epub';
export type PdfPageLayout = 'single' | 'double' | 'scroll';

export type SpineThemeKey =
  | 'emerald'
  | 'teal'
  | 'navy'
  | 'ocean'
  | 'slate'
  | 'indigo'
  | 'forest'
  | 'amber';

export type ReaderFolderKind = 'volume' | 'category';

export interface ReaderFolder {
  id: string;
  name: string;
  kind?: ReaderFolderKind;
  categoryId?: string | null;
  author?: string;
  coverImageUri?: string;
  spineColor?: SpineThemeKey | string;
  createdAt: string;
}

export interface ReadingDocument {
  id: string;
  title: string;
  deckId: string;
  folderId?: string | null;
  categoryId?: string | null;
  sourceFileName?: string;
  format?: BookFormat;
  author?: string;
  coverImageUri?: string;
  spineColor?: SpineThemeKey | string;
  sourceMediaUri?: string;
  pageCount?: number;
  lastPdfPage?: number;
  pdfProgressBaseline?: number; // furthest page known before dated progress was available
  pdfProgressByDate?: Record<string, number>;
  preferredPdfMode?: 'canvas' | 'reflow';
  pdfPageLayout?: PdfPageLayout;
  pdfSpreadCoverSolo?: boolean;
  pdfOutlineVersion?: number;
  markdown: string;
  sections: ReadingSection[];
  lastSectionId: string | null;
  docNote?: string;
  docNoteUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewLogEntry {
  id: string;
  cardId: string;
  deckId: string;
  rating: Rating;
  stateBefore: MemoryState;
  stateAfter: MemoryState;
  stabilityBefore: number;
  stabilityAfter: number;
  difficultyAfter: number;
  scheduledDays: number;
  /**
   * Actual days elapsed since this card's previous review, measured at rating time.
   * Optional: older logs don't have it and are derived from the log sequence instead.
   */
  elapsedDays?: number;
  durationMs: number;
  reviewedAt: string;
  dateKey: string; // Local YYYY-MM-DD
  isSameDayConsolidation?: boolean;
  isPractice?: boolean; // Voluntary practice, excluded from scheduled reviews and repeats
}

export type PlanSchedule = 'once' | 'range' | 'daily' | 'weekly';
export type PlanTracking = 'check' | 'quantity' | 'subtasks' | 'deck' | 'focus' | 'reading';
export type MissedPolicy = 'skip' | 'carry' | 'redistribute';

export interface PlanStep {
  id: string;
  title: string;
}

/** Sparse records keyed by the local calendar date. No generated task instances. */
export interface PlanRecord {
  amount?: number;
  stepIds?: string[];
}

export interface PlanDefinition {
  schedule: PlanSchedule;
  startDate: string;
  endDate?: string;
  weekdays?: number[]; // Monday = 1 … Sunday = 7
  tracking: PlanTracking;
  missed: MissedPolicy;
  target?: number; // per scheduled day for daily/weekly, otherwise the total
  unit?: string;
  steps?: PlanStep[];
  records?: Record<string, PlanRecord>;
}

/** Computed from the existing library, never persisted alongside the task. */
export interface PlanMetrics {
  amounts: Record<string, number>;
  target?: number;
  initial?: number;
  unit: string;
  unavailable?: string;
  sourceName?: string;
}

export interface PlanTask {
  id: string;
  title: string;
  dueDate: string; // YYYY-MM-DD
  priority: 'high' | 'medium' | 'low';
  completed: boolean;
  estimatedMinutes: number;
  linkedDeckId?: string;
  linkedDocId?: string;
  note?: string;
  createdAt: string;
  plan?: PlanDefinition;
}

export interface FocusSession {
  id: string;
  startedAt: string;
  dateKey: string;
  minutes: number;
  mode: 'pomodoro' | 'immersive' | 'reading';
  linkedDeckId?: string;
  note?: string;
}

export type SchedulerAlgorithm = 'ssp-mmc' | 'fsrs';

export type PostponeMode = 'vacation' | 'mercy';

export interface PostponeUndoEntry {
  cardId: string;
  previousDue: string;
  appliedDue: string;
  consolidationPausedUntil?: string;
}

export interface PostponeUndoSnapshot {
  id: string;
  mode: PostponeMode;
  deckId: string | null;
  deckLabel: string;
  createdAt: string;
  summary: string;
  entries: PostponeUndoEntry[];
}

export interface AppSettings {
  theme: 'light' | 'dark';
  fontScale: 'compact' | 'normal' | 'comfortable';
  readerWidth: 'standard' | 'wide';
  schedulerAlgorithm: SchedulerAlgorithm;
  autoStartFocusOnStudy: boolean;
  focusDurationMinutes: number;
  showKeyboardHints: boolean;
  vacationPostponeDays: number;
  /** Hour of day (0..12, default 4 = 04:00 AM) when daily review & new-card quotas roll over. */
  dayRolloverHour?: number;
  hideTutorialInSidebar?: boolean;
  sidebarCollapsed?: boolean;
  enable3DBookshelf?: boolean;
  autoCheckUpdates?: boolean;
  autoDownloadUpdates?: boolean;
  updateMirrorFallback?: boolean;
  updateMirrorPrefix?: string;
  skippedUpdateVersion?: string;
}

export interface DMplanDatabase {
  schemaVersion: number;
  decks: Deck[];
  cards: StudyCard[];
  documents: ReadingDocument[];
  readerFolders?: ReaderFolder[];
  reviewLogs: ReviewLogEntry[];
  tasks: PlanTask[];
  focusSessions: FocusSession[];
  lastPostponeSnapshot?: PostponeUndoSnapshot;
  settings: AppSettings;
}

export type StudySessionMode =
  | 'smart'       // Due reviews + Today's remaining new cards
  | 'review-only' // Only due reviews
  | 'new-only'    // Only new cards
  | 'passage'     // Long-form incremental reading & passage mastery
  | 'starred'     // Prioritize starred and difficult cards
  | 'cram';       // Voluntary practice across all eligible cards

export interface PlatformInfo {
  platform: string;
  arch: string;
  userDataPath: string;
  storeFilePath: string;
  appVersion: string;
  isElectron: boolean;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface ExportFileOptions {
  title?: string;
  defaultName?: string;
  content: string;
  filters?: FileFilter[];
}

export interface ExportFileResult {
  canceled: boolean;
  filePath?: string;
}

export interface ImportFileOptions {
  title?: string;
  filters?: FileFilter[];
}

export interface ImportedFile {
  name: string;
  path: string;
  content: string;
  dataBase64?: string;
  mediaId?: string;
  mediaUri?: string;
  byteSize?: number;
}

export interface ImportFileResult {
  canceled: boolean;
  files: ImportedFile[];
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  publishedAt?: string;
  canAutoUpdate?: boolean;
  autoUpdateDisabledNote?: string;
  installedReady?: boolean;
  route?: string;
}

export interface UpdateConfigOptions {
  mirrorFallbackEnabled: boolean;
  customMirrorPrefix: string;
}

export interface DownloadUpdateOptions {
  silent: boolean;
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'ready'
  | 'error';

export interface UpdateState {
  phase: UpdatePhase | string;
  currentVersion: string;
  targetVersion?: string;
  releaseName?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  canAutoUpdate: boolean;
  disabledReason?: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  route?: string;
  silent: boolean;
  installedReady: boolean;
  errorMessage?: string;
}

export interface SaveMediaRequest {
  fileName?: string;
  mimeType?: string;
  dataBase64: string;
}

export interface SaveMediaResult {
  mediaId: string;
  uri: string;
  mimeType: string;
}

export interface LoadMediaResult {
  found: boolean;
  mediaId: string;
  mimeType?: string;
  dataBase64?: string;
}

export interface BeginMediaUploadRequest {
  fileName?: string;
  mimeType?: string;
  expectedBytes?: number;
}

export interface BeginMediaUploadResult {
  uploadId: string;
  mimeType: string;
}

export interface AppendMediaChunkRequest {
  uploadId: string;
  chunkBase64: string;
}

export interface AppendMediaChunkResult {
  writtenBytes: number;
}

export interface MediaMetaResult {
  found: boolean;
  mediaId: string;
  mimeType?: string;
  size: number;
}

export interface LoadMediaChunkRequest {
  mediaId: string;
  offset: number;
  length: number;
}

export interface LoadMediaChunkResult {
  found: boolean;
  mediaId: string;
  mimeType?: string;
  totalSize: number;
  offset: number;
  chunkBase64?: string;
}

export interface CloudAPI {
  cloudStatus: () => Promise<CloudStatus>;
  cloudConnect: (request: CloudConnectRequest) => Promise<CloudStatus>;
  cloudDisconnect: () => Promise<CloudStatus>;
  cloudSync: (request: CloudSyncRequest, signal?: AbortSignal) => Promise<CloudStatus>;
  cloudApply: (ticket: string) => Promise<CloudStatus>;
  cloudHistory: () => Promise<CloudVersion[]>;
}

export interface DMplanDesktopAPI extends Partial<CloudAPI> {
  getPlatformInfo: () => Promise<PlatformInfo>;
  loadDatabase: () => Promise<string | null>;
  saveDatabase: (jsonString: string) => Promise<{ ok: boolean; path: string }>;
  openDataFolder: () => Promise<string>;
  exportFile: (options: ExportFileOptions) => Promise<ExportFileResult>;
  importFile: (options?: ImportFileOptions | null) => Promise<ImportFileResult>;
  saveMedia?: (req: SaveMediaRequest) => Promise<SaveMediaResult>;
  beginMediaUpload?: (req: BeginMediaUploadRequest) => Promise<BeginMediaUploadResult>;
  appendMediaChunk?: (req: AppendMediaChunkRequest) => Promise<AppendMediaChunkResult>;
  commitMediaUpload?: (uploadId: string) => Promise<SaveMediaResult>;
  abortMediaUpload?: (uploadId: string) => Promise<void>;
  getMediaMeta?: (mediaId: string) => Promise<MediaMetaResult>;
  loadMediaChunk?: (req: LoadMediaChunkRequest) => Promise<LoadMediaChunkResult>;
  loadMedia?: (mediaId: string) => Promise<LoadMediaResult>;
  exportAllMedia?: () => Promise<Record<string, string>>;
  importMediaBatch?: (bundle: Record<string, string>) => Promise<number>;
  checkForUpdates?: () => Promise<UpdateCheckResult>;
  configureUpdater?: (opts: UpdateConfigOptions) => Promise<UpdateConfigOptions>;
  getUpdateState?: () => Promise<UpdateState>;
  downloadAndInstallUpdate?: (opts?: DownloadUpdateOptions | null) => Promise<UpdateState>;
  cancelUpdateDownload?: () => Promise<UpdateState>;
  relaunchToApplyUpdate?: () => Promise<void>;
  onUpdateState?: (listener: (state: UpdateState) => void) => () => void;
  openExternalURL?: (url: string) => Promise<void>;
}

declare global {
  interface Window {
    dmplanAPI?: DMplanDesktopAPI;
  }
}
