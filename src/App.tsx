import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  AlertCircle,
  BookOpen,
  Download,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Timer,
  Upload,
  X,
} from 'lucide-react';
import {
  AppSettings,
  Deck,
  DMplanDatabase,
  HighlightColor,
  PassageHighlight,
  PlanTask,
  PlatformInfo,
  PostponeMode,
  Rating,
  ReaderFolder,
  ReadingDocument,
  ReviewLogEntry,
  StudyCard,
  StudySessionMode,
  UpdateCheckResult,
  UpdateConfigOptions,
  UpdateState,
} from './types/models';
import {
  createInitialFSRSState,
  scheduleFSRS,
  toLocalDateKey,
  toStudyDateKey,
} from './core/fsrs';
import {
  applyPostponePlan,
  planSmartPostpone,
  undoLastPostpone,
} from './core/postpone';
import { useStudyClock } from './core/studyClock';
import {
  estimatePersonalMemoryFactor,
  scheduleSspMmc,
} from './core/sspMmc';
import {
  buildStudyQueue,
  canReparentDeck,
  computeStreakSummary,
  getDescendantDeckIds,
} from './core/analytics';
import {
  exportDeckToMarkdown,
  exportDeckToTSV,
  exportDocumentNotesToMarkdown,
  PlannedBatchImportResult,
  resolveLinkedSectionForCard,
  validateImportedDatabase,
} from './core/importer';
import { exportAllMediaBundle, importMediaBundle } from './core/mediaStorage';
import {
  cancelAppUpdateDownload,
  checkAppUpdate,
  configureAppUpdater,
  DEFAULT_APP_VERSION,
  downloadAndInstallAppUpdate,
  fetchPlatformInfo,
  formatUpdateBytes,
  formatUpdateRouteLabel,
  getAppUpdateState,
  getDesktopAPI,
  GITHUB_RELEASES_URL,
  loadDMplanDatabaseWithStatus,
  openExternalLink,
  relaunchAppToApplyUpdate,
  saveDMplanDatabase,
  subscribeAppUpdateState,
} from './core/storage';
import { createEmptyDatabase, createSeedDatabase } from './core/seedData';
import { usePomodoro } from './core/usePomodoro';
import { NavTab, Sidebar } from './components/Sidebar';
import { TodayHub } from './components/TodayHub';
import { StatsView } from './components/StatsView';
import { PlannerFocusView } from './components/PlannerFocusView';
import { CheckInCalendarView } from './components/CheckInCalendarView';
import { AboutStarfieldView } from './components/AboutStarfieldView';
import { SettingsDataView } from './components/SettingsDataView';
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
import { Separator } from '@/components/ui/separator';
import { TooltipProvider } from '@/components/ui/tooltip';

// The dashboard can start without the book reader, editor or Markdown/KaTeX engine.
const DecksView = React.lazy(() => import('./components/DecksView').then(m => ({ default: m.DecksView })));
const ReaderStudio = React.lazy(() => import('./components/ReaderStudio').then(m => ({ default: m.ReaderStudio })));
const CardEditorStudio = React.lazy(() => import('./components/CardEditorStudio').then(m => ({ default: m.CardEditorStudio })));
const StudySessionModal = React.lazy(() => import('./components/StudySessionModal').then(m => ({ default: m.StudySessionModal })));
const TutorialView = React.lazy(() => import('./components/TutorialView').then(m => ({ default: m.TutorialView })));
const RichContent = React.lazy(() => import('./components/RichContent').then(m => ({ default: m.RichContent })));

function downloadTextFallback(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const TAB_TITLES: Record<NavTab, string> = {
  today: '今日学习与抗遗忘规划',
  decks: '知识牌组与卡片管理',
  reader: 'README / 长文渐进精读工作台',
  editor: '制卡与批量导入',
  stats: '记忆曲线与学习统计看板',
  planner: '日程规划与番茄专注',
  tutorial: '交互式图形使用教程',
  calendar: '学习坚持打卡日历',
  about: '关于 DMplan · 开发者与版本',
  settings: '跨平台存储与偏好设置',
};

export const App: React.FC = () => {
  const [db, setDb] = useState<DMplanDatabase | null>(null);
  const liveNow = useStudyClock(db?.settings.dayRolloverHour);
  const [platformInfo, setPlatformInfo] = useState<PlatformInfo | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('today');
  const [lastWorkspaceTab, setLastWorkspaceTab] = useState<NavTab>('today');
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [readerDocId, setReaderDocId] = useState<string | null>(null);
  const [editingCard, setEditingCard] = useState<StudyCard | null>(null);
  const [editorDefaultDeckId, setEditorDefaultDeckId] = useState<string | null>(null);
  const [editorSubTab, setEditorSubTab] = useState<'create' | 'import' | 'agent'>('create');
  const [plannerPostponeMode, setPlannerPostponeMode] =
    useState<PostponeMode>('vacation');

  // Active Study Session
  const [activeSession, setActiveSession] = useState<{
    queue: StudyCard[];
    mode: StudySessionMode;
    deckTitle: string;
  } | null>(null);

  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [updateDialogInfo, setUpdateDialogInfo] = useState<UpdateCheckResult | null>(null);
  const [liveUpdateState, setLiveUpdateState] = useState<UpdateState | null>(null);
  const [relaunchingUpdate, setRelaunchingUpdate] = useState<boolean>(false);
  const scrollBodyRef = useRef<HTMLElement | null>(null);
  const themeSwitchCleanupRef = useRef<number | null>(null);
  const autoCheckedUpdateRef = useRef<boolean>(false);
  const lastUpdateResultRef = useRef<UpdateCheckResult | null>(null);
  const updateDialogOpenRef = useRef<boolean>(false);
  const notifiedReadyVersionRef = useRef<string>('');
  const dbRef = useRef<DMplanDatabase | null>(null);
  const skipAutoSaveDbRef = useRef<DMplanDatabase | null>(null);
  const pendingSaveTimerRef = useRef<number | null>(null);
  const hasPendingSaveRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  updateDialogOpenRef.current = Boolean(updateDialogInfo);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    const id = Date.now();
    setToast({ id, message: msg });
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      if (typeof window === 'undefined') return;
      setToast((cur) => (cur && cur.id === id ? null : cur));
    }, 2850);
  }, []);

  const recordFocusSession = useCallback(
    ({
      minutes,
      mode,
      linkedDeckId,
      note,
    }: {
      minutes: number;
      mode: 'pomodoro' | 'immersive' | 'reading';
      linkedDeckId?: string;
      note?: string;
    }) => {
      const now = new Date();
      setDb((prev) =>
        prev
          ? {
              ...prev,
              focusSessions: [
                {
                  id: `focus_${Date.now().toString(36)}`,
                  startedAt: now.toISOString(),
                  dateKey: toStudyDateKey(now, prev.settings.dayRolloverHour),
                  minutes,
                  mode,
                  linkedDeckId,
                  note,
                },
                ...prev.focusSessions,
              ],
            }
          : prev
      );
      showToast(`太棒了！已完成 ${minutes} 分钟专注并记入今日打卡`);
    },
    [showToast]
  );

  const pomodoro = usePomodoro({
    defaultDurationMinutes: db?.settings.focusDurationMinutes || 25,
    resolveDeckName: (deckId) => db?.decks.find((d) => d.id === deckId)?.name,
    onComplete: recordFocusSession,
  });
  const pomodoroLocked = pomodoro.isStrictlyLocked;

  const handleSelectTab = useCallback(
    (tab: NavTab) => {
      if (pomodoroLocked && tab !== 'planner') {
        showToast('番茄钟强制专注锁生效中，倒计时结束前无法切换其他界面');
        return;
      }
      if (tab !== 'about') {
        setLastWorkspaceTab(tab);
      }
      setActiveTab(tab);
    },
    [pomodoroLocked, showToast]
  );

  const flushPendingSave = useCallback(async (): Promise<void> => {
    if (!hasPendingSaveRef.current || !dbRef.current) return;
    if (pendingSaveTimerRef.current !== null) {
      window.clearTimeout(pendingSaveTimerRef.current);
      pendingSaveTimerRef.current = null;
    }
    hasPendingSaveRef.current = false;
    try {
      await saveDMplanDatabase(dbRef.current);
    } catch (err) {
      console.error('[DMplan] Auto-save error:', err);
      showToast('自动保存失败，请检查磁盘权限或空间');
    }
  }, [showToast]);

  // Subscribe to real-time Go auto-updater progress & lifecycle events
  useEffect(() => {
    const unsubscribe = subscribeAppUpdateState((nextState) => {
      setLiveUpdateState(nextState);
      if (nextState.targetVersion) {
        setUpdateDialogInfo((cur) =>
          cur
            ? {
                ...cur,
                canAutoUpdate: nextState.canAutoUpdate,
                autoUpdateDisabledNote:
                  nextState.disabledReason || cur.autoUpdateDisabledNote,
                installedReady: nextState.installedReady,
                route: nextState.route || cur.route,
              }
            : cur
        );
      }
      if (
        (nextState.installedReady || nextState.phase === 'ready') &&
        nextState.targetVersion &&
        notifiedReadyVersionRef.current !== nextState.targetVersion
      ) {
        notifiedReadyVersionRef.current = nextState.targetVersion;
        if (!updateDialogOpenRef.current) {
          showToast(
            `DMplan v${nextState.targetVersion} 已在后台下载就绪，点击右上角重启或下次启动直接生效`
          );
        }
      }
    });
    return () => {
      unsubscribe();
    };
  }, [showToast]);

  // Reset scroll position on every view switch so the entrance animation starts at top
  useEffect(() => {
    const el = scrollBodyRef.current;
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ top: 0 });
  }, [activeTab]);

  // Load initial database & platform metadata
  useEffect(() => {
    let mounted = true;
    Promise.all([loadDMplanDatabaseWithStatus(), fetchPlatformInfo()]).then(
      async ([{ db: loadedDb, warning }, pInfo]) => {
        if (!mounted) return;
        skipAutoSaveDbRef.current = loadedDb;
        setTheme(loadedDb.settings.theme);
        document.documentElement.setAttribute('data-theme', loadedDb.settings.theme);
        setDb(loadedDb);
        setPlatformInfo(pInfo);
        if (warning) {
          showToast(warning);
        }

        // Sync saved mirror fallback & custom accelerator prefix to Go updater before checking
        try {
          await configureAppUpdater({
            mirrorFallbackEnabled: loadedDb.settings.updateMirrorFallback !== false,
            customMirrorPrefix: loadedDb.settings.updateMirrorPrefix || '',
          });
        } catch {
          // Ignore invalid stored custom prefix on startup; user can edit it in Settings
        }

        getAppUpdateState()
          .then((st) => {
            if (mounted && st) setLiveUpdateState(st);
          })
          .catch(() => {});

        if (!autoCheckedUpdateRef.current && loadedDb.settings.autoCheckUpdates !== false) {
          autoCheckedUpdateRef.current = true;
          checkAppUpdate(pInfo.appVersion || DEFAULT_APP_VERSION)
            .then(async (res) => {
              if (!mounted) return;
              lastUpdateResultRef.current = res;
              if (
                res.hasUpdate &&
                res.latestVersion &&
                res.latestVersion !== loadedDb.settings.skippedUpdateVersion
              ) {
                const wantsSilent =
                  loadedDb.settings.autoDownloadUpdates !== false &&
                  Boolean(res.canAutoUpdate);
                if (wantsSilent) {
                  if (res.installedReady) {
                    setLiveUpdateState((prev) => ({
                      phase: 'ready',
                      currentVersion: res.currentVersion,
                      targetVersion: res.latestVersion,
                      releaseName: res.releaseName,
                      releaseNotes: res.releaseNotes,
                      releaseUrl: res.releaseUrl,
                      canAutoUpdate: true,
                      downloadedBytes: prev?.downloadedBytes || 0,
                      totalBytes: prev?.totalBytes || 0,
                      percent: 100,
                      route: res.route || prev?.route,
                      silent: true,
                      installedReady: true,
                    }));
                    return;
                  }
                  try {
                    const st = await downloadAndInstallAppUpdate({ silent: true });
                    if (mounted && st) {
                      setLiveUpdateState(st);
                    }
                  } catch {
                    if (mounted) {
                      setUpdateDialogInfo(res);
                    }
                  }
                } else {
                  setUpdateDialogInfo(res);
                }
              }
            })
            .catch(() => {
              // Silent in offline / restricted network environments
            });
        }
      }
    );
    return () => {
      mounted = false;
    };
  }, [showToast]);

  const handleApplyUpdaterConfig = useCallback(
    async (opts: UpdateConfigOptions): Promise<UpdateConfigOptions> => {
      return await configureAppUpdater(opts);
    },
    []
  );

  const handleManualCheckUpdate = useCallback(async (): Promise<UpdateCheckResult> => {
    const res = await checkAppUpdate(platformInfo?.appVersion || DEFAULT_APP_VERSION);
    lastUpdateResultRef.current = res;
    if (res.hasUpdate) {
      setUpdateDialogInfo(res);
    }
    return res;
  }, [platformInfo?.appVersion]);

  const handleOpenUpdateDialogFromState = useCallback(() => {
    const cached = lastUpdateResultRef.current;
    if (cached && cached.hasUpdate) {
      setUpdateDialogInfo({
        ...cached,
        installedReady: Boolean(liveUpdateState?.installedReady || cached.installedReady),
        route: liveUpdateState?.route || cached.route,
      });
      return;
    }
    if (liveUpdateState?.targetVersion) {
      setUpdateDialogInfo({
        currentVersion: liveUpdateState.currentVersion || platformInfo?.appVersion || DEFAULT_APP_VERSION,
        latestVersion: liveUpdateState.targetVersion,
        hasUpdate: true,
        releaseName: liveUpdateState.releaseName || `DMplan v${liveUpdateState.targetVersion}`,
        releaseNotes: liveUpdateState.releaseNotes || '',
        releaseUrl: liveUpdateState.releaseUrl || GITHUB_RELEASES_URL,
        canAutoUpdate: liveUpdateState.canAutoUpdate,
        autoUpdateDisabledNote: liveUpdateState.disabledReason,
        installedReady: liveUpdateState.installedReady,
        route: liveUpdateState.route,
      });
    }
  }, [liveUpdateState, platformInfo?.appVersion]);

  const handleStartUpdateDownload = useCallback(
    async (silent = false) => {
      try {
        const st = await downloadAndInstallAppUpdate({ silent });
        if (st) {
          setLiveUpdateState(st);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '启动自动更新下载失败';
        showToast(msg);
      }
    },
    [showToast]
  );

  const handleCancelUpdateDownload = useCallback(async () => {
    try {
      const st = await cancelAppUpdateDownload();
      if (st) {
        setLiveUpdateState(st);
      }
      showToast('已取消更新下载');
    } catch {
      showToast('取消下载失败');
    }
  }, [showToast]);

  const handleRelaunchToApplyUpdate = useCallback(async () => {
    if (relaunchingUpdate) return;
    setRelaunchingUpdate(true);
    try {
      await flushPendingSave();
      await relaunchAppToApplyUpdate();
    } catch (err) {
      setRelaunchingUpdate(false);
      const msg = err instanceof Error ? err.message : '重启应用失败，请手动关闭并重新打开 DMplan';
      showToast(msg);
    }
  }, [flushPendingSave, relaunchingUpdate, showToast]);

  const applyThemeSmoothly = useCallback((nextTheme: 'light' | 'dark') => {
    const root = document.documentElement;
    if (root.getAttribute('data-theme') === nextTheme && theme === nextTheme) {
      return;
    }

    if (themeSwitchCleanupRef.current !== null) {
      window.clearTimeout(themeSwitchCleanupRef.current);
      themeSwitchCleanupRef.current = null;
    }

    const clearSwitchingClass = () => {
      if (themeSwitchCleanupRef.current !== null) {
        window.clearTimeout(themeSwitchCleanupRef.current);
        themeSwitchCleanupRef.current = null;
      }
      root.classList.remove('theme-switching');
    };

    const commitDomTheme = () => {
      root.setAttribute('data-theme', nextTheme);
      flushSync(() => {
        setTheme(nextTheme);
      });
    };

    type ViewTransitionDoc = Document & {
      startViewTransition?: (cb: () => void) => {
        ready: Promise<void>;
        finished: Promise<void>;
      };
    };
    const vtDoc = document as ViewTransitionDoc;
    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    root.classList.add('theme-switching');
    themeSwitchCleanupRef.current = window.setTimeout(clearSwitchingClass, 320);

    if (typeof vtDoc.startViewTransition === 'function' && !prefersReducedMotion) {
      try {
        const vt = vtDoc.startViewTransition(commitDomTheme);
        vt.ready.then(clearSwitchingClass, clearSwitchingClass);
        vt.finished.catch(() => {});
      } catch {
        commitDomTheme();
        clearSwitchingClass();
      }
    } else {
      root.setAttribute('data-theme', nextTheme);
      setTheme(nextTheme);
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(clearSwitchingClass);
        });
      } else {
        clearSwitchingClass();
      }
    }

    // Immediately keep dbRef in sync so pagehide/beforeunload never loses the theme change,
    // while deferring full React state reconciliation so the GPU cross-fade stays 120fps.
    if (dbRef.current) {
      dbRef.current = {
        ...dbRef.current,
        settings: { ...dbRef.current.settings, theme: nextTheme },
      };
      hasPendingSaveRef.current = true;
    }

    startTransition(() => {
      setDb((prev) =>
        prev
          ? {
              ...prev,
              settings: {
                ...prev.settings,
                theme: nextTheme,
              },
            }
          : prev
      );
    });
  }, [theme]);

  // Sync theme & typography attributes + debounced auto-save database
  useEffect(() => {
    dbRef.current = db;
    if (!db) return;
    const root = document.documentElement;
    if (root.getAttribute('data-theme') !== db.settings.theme) {
      root.setAttribute('data-theme', db.settings.theme);
    }
    if (theme !== db.settings.theme) {
      setTheme(db.settings.theme);
    }
    root.setAttribute('data-font-scale', db.settings.fontScale);
    root.setAttribute('data-reader-width', db.settings.readerWidth);

    if (skipAutoSaveDbRef.current === db) {
      skipAutoSaveDbRef.current = null;
      return;
    }

    hasPendingSaveRef.current = true;
    if (pendingSaveTimerRef.current !== null) {
      window.clearTimeout(pendingSaveTimerRef.current);
    }
    pendingSaveTimerRef.current = window.setTimeout(() => {
      pendingSaveTimerRef.current = null;
      if (!hasPendingSaveRef.current) return;
      hasPendingSaveRef.current = false;
      saveDMplanDatabase(db).catch((err) => {
        console.error('[DMplan] Auto-save error:', err);
        showToast('自动保存失败，请检查磁盘权限或空间');
      });
    }, 180);

    return () => {
      if (pendingSaveTimerRef.current !== null) {
        window.clearTimeout(pendingSaveTimerRef.current);
        pendingSaveTimerRef.current = null;
      }
    };
  }, [db, showToast]);

  // Flush pending debounced save on hide/unload/unmount so mutations <180ms are never lost
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSave();
      }
    };
    const onPageHide = () => flushPendingSave();
    const onBeforeUnload = () => flushPendingSave();

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      flushPendingSave();
    };
  }, [flushPendingSave]);

  // Global desktop shortcuts (Ctrl+N new card, Ctrl+I import Markdown)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeSession || pomodoroLocked) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setEditingCard(null);
        setEditorSubTab('create');
        setActiveTab('editor');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setEditingCard(null);
        setEditorSubTab('import');
        setActiveTab('editor');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeSession, pomodoroLocked]);

  const streak = useMemo(
    () =>
      db
        ? computeStreakSummary(
            db.reviewLogs,
            db.focusSessions,
            liveNow,
            db.settings.dayRolloverHour
          )
        : {
            currentStreak: 0,
            longestStreak: 0,
            totalActiveDays: 0,
            todayCards: 0,
            todayMinutes: 0,
          },
    [db?.reviewLogs, db?.focusSessions, db?.settings.dayRolloverHour, liveNow]
  );

  const handleStartSession = useCallback(
    (deckId: string | null, mode: StudySessionMode) => {
      if (!db) return;
      const now = new Date();
      let queue = buildStudyQueue(db, deckId, mode, now);
      let effectiveMode = mode;
      if (queue.length === 0 && mode === 'smart') {
        // Offer active practice if today's scheduled queue is already done
        queue = buildStudyQueue(db, deckId, 'cram', now);
        effectiveMode = 'cram';
      }
      const deckName = deckId
        ? db.decks.find((d) => d.id === deckId)?.name || '知识牌组'
        : '全部牌组智能联学';
      setActiveSession({
        queue,
        mode: effectiveMode,
        deckTitle: deckName,
      });
    },
    [db]
  );

  const handleRateCard = useCallback(
    (
      card: StudyCard,
      rating: Rating,
      durationMs: number,
      isSameDayRepeat: boolean,
      now: Date
    ) => {
      const deck = db?.decks.find((d) => d.id === card.deckId);
      const retention = deck?.desiredRetention ?? 0.9;
      const rolloverHour = db?.settings.dayRolloverHour;
      const useSspMmc = (db?.settings.schedulerAlgorithm || 'ssp-mmc') === 'ssp-mmc';

      let nextState = card.fsrs;
      let sameDayConsolidations = 0;

      if (useSspMmc) {
        const personalFactor = estimatePersonalMemoryFactor(db?.reviewLogs || []);
        const outcome = scheduleSspMmc({
          current: card.fsrs,
          rating,
          desiredRetention: retention,
          personalFactor,
          isSameDayRepeat,
          allCardsForBalance: db?.cards || [],
          now,
          rolloverHour,
        });
        nextState = outcome.next;
        sameDayConsolidations = outcome.sameDayConsolidations;
      } else {
        nextState = scheduleFSRS(card.fsrs, rating, retention, now, rolloverHour).next;
        sameDayConsolidations = rating === 1 ? 1 : 0;
      }

      const updatedCard: StudyCard = {
        ...card,
        updatedAt: now.toISOString(),
        fsrs: nextState,
      };
      const logId = `log_${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 6)}`;
      const lastReviewMs = card.fsrs.lastReview ? Date.parse(card.fsrs.lastReview) : NaN;
      const elapsedDays = Number.isFinite(lastReviewMs)
        ? Number(Math.max(0, (now.getTime() - lastReviewMs) / 86_400_000).toFixed(3))
        : undefined;
      const logEntry: ReviewLogEntry = {
        id: logId,
        cardId: card.id,
        deckId: card.deckId,
        rating,
        stateBefore: card.fsrs.state,
        stateAfter: nextState.state,
        stabilityBefore: card.fsrs.stability,
        stabilityAfter: nextState.stability,
        difficultyAfter: nextState.difficulty,
        scheduledDays: nextState.scheduledDays,
        elapsedDays,
        durationMs,
        reviewedAt: now.toISOString(),
        dateKey: toStudyDateKey(now, rolloverHour),
        isSameDayConsolidation: isSameDayRepeat,
      };

      setDb((prev) =>
        prev
          ? {
              ...prev,
              cards: prev.cards.map((c) => (c.id === card.id ? updatedCard : c)),
              reviewLogs: [...prev.reviewLogs, logEntry],
            }
          : prev
      );
      return { updatedCard, logId, sameDayConsolidations };
    },
    [
      db?.decks,
      db?.settings.schedulerAlgorithm,
      db?.settings.dayRolloverHour,
      db?.reviewLogs,
      db?.cards,
    ]
  );

  const handleUndoRating = useCallback((cardSnapshot: StudyCard, logId: string) => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === cardSnapshot.id
                ? {
                    ...c,
                    // Only undo scheduling. Notes, stars and manual status changes can be newer.
                    fsrs: {
                      ...cardSnapshot.fsrs,
                      mastered: c.fsrs.mastered,
                      suspended: c.fsrs.suspended,
                    },
                  }
                : c
            ),
            reviewLogs: prev.reviewLogs.filter((l) => l.id !== logId),
          }
        : prev
    );
    showToast('已撤回上一题评分');
  }, [showToast]);

  const handleQuickExtractFromSelection = useCallback(
    ({
      deckId,
      selectedText,
      sourceTitle,
    }: {
      deckId: string;
      selectedText: string;
      sourceTitle: string;
    }) => {
      const now = new Date();
      // Turn key phrase or middle clause into Cloze automatically
      const trimmed = selectedText.trim();
      const colonIdx = trimmed.search(/[：:]/);
      const frontText =
        colonIdx > 1 && colonIdx < 36
          ? `{{c1::${trimmed.slice(0, colonIdx)}::核心概念}}${trimmed.slice(colonIdx)}`
          : `来自《${sourceTitle}》：\n\n{{c1::${trimmed}::关键结论}}`;

      const newCard: StudyCard = {
        id: `card_${Date.now().toString(36)}`,
        deckId,
        cardType: 'cloze',
        title: `划词制卡 · ${trimmed.slice(0, 22)}`,
        front: frontText,
        back: `摘自精读章节：**${sourceTitle}**`,
        tags: ['划词提炼'],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        fsrs: createInitialFSRSState(now),
      };

      setDb((prev) =>
        prev ? { ...prev, cards: [newCard, ...prev.cards] } : prev
      );
      showToast('已提炼为新的间隔重复挖空卡！');
    },
    [showToast]
  );

  const handleExportText = useCallback(
    async (defaultName: string, content: string, ext: string) => {
      const desktopAPI = getDesktopAPI();
      if (desktopAPI) {
        try {
          const res = await desktopAPI.exportFile({
            defaultName,
            content,
            filters: [{ name: `${ext.toUpperCase()} File`, extensions: [ext] }],
          });
          if (!res.canceled) showToast(`已导出至 ${res.filePath}`);
        } catch (err) {
          console.error('[DMplan] Export file error:', err);
          showToast('导出文件失败，请检查目标路径或权限');
        }
      } else {
        downloadTextFallback(defaultName, content);
        showToast(`已触发浏览器下载 ${defaultName}`);
      }
    },
    [showToast]
  );

  const handleCreateDeck = useCallback(
    (deckInput: Omit<Deck, 'id' | 'createdAt' | 'updatedAt'>) => {
      const nowIso = new Date().toISOString();
      const created: Deck = {
        ...deckInput,
        id: `deck_${Date.now().toString(36)}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setDb((prev) =>
        prev ? { ...prev, decks: [...prev.decks, created] } : prev
      );
      setSelectedDeckId(created.id);
      showToast(`已创建牌组「${created.name}」`);
    },
    [showToast]
  );

  const handleUpdateDeck = useCallback((dId: string, patch: Partial<Deck>) => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            decks: prev.decks.map((d) =>
              d.id === dId
                ? { ...d, ...patch, updatedAt: new Date().toISOString() }
                : d
            ),
          }
        : prev
    );
  }, []);

  const handleReparentDeck = useCallback(
    (dId: string, nextParentId: string | null) => {
      const curDb = dbRef.current;
      if (!curDb || !canReparentDeck(curDb.decks, dId, nextParentId)) return;
      const movingDeck = curDb.decks.find((d) => d.id === dId);
      const parentDeck = nextParentId
        ? curDb.decks.find((d) => d.id === nextParentId)
        : null;
      const nowIso = new Date().toISOString();
      setDb((prev) =>
        prev && canReparentDeck(prev.decks, dId, nextParentId)
          ? {
              ...prev,
              decks: prev.decks.map((d) =>
                d.id === dId
                  ? { ...d, parentId: nextParentId, updatedAt: nowIso }
                  : d
              ),
            }
          : prev
      );
      if (movingDeck) {
        showToast(
          parentDeck
            ? `已将「${movingDeck.name}」设为「${parentDeck.name}」的子章节`
            : `已将「${movingDeck.name}」移出为顶级牌组`
        );
      }
    },
    [showToast]
  );

  const handleMoveCards = useCallback(
    (cardIds: string[], targetDeckId: string) => {
      const curDb = dbRef.current;
      if (!curDb) return;
      const targetDeck = curDb.decks.find((d) => d.id === targetDeckId);
      if (!targetDeck || cardIds.length === 0) return;
      const idSet = new Set(cardIds);
      const movedCount = curDb.cards.filter(
        (c) => idSet.has(c.id) && c.deckId !== targetDeckId
      ).length;
      if (movedCount === 0) {
        showToast(`所选卡片已在「${targetDeck.name}」中`);
        return;
      }
      const nowIso = new Date().toISOString();
      setDb((prev) =>
        prev
          ? {
              ...prev,
              cards: prev.cards.map((c) =>
                idSet.has(c.id) && c.deckId !== targetDeckId
                  ? { ...c, deckId: targetDeckId, updatedAt: nowIso }
                  : c
              ),
              reviewLogs: prev.reviewLogs.map((l) =>
                idSet.has(l.cardId) && l.deckId !== targetDeckId
                  ? { ...l, deckId: targetDeckId }
                  : l
              ),
            }
          : prev
      );
      setEditingCard((cur) =>
        cur && idSet.has(cur.id)
          ? { ...cur, deckId: targetDeckId, updatedAt: nowIso }
          : cur
      );
      showToast(`已将 ${movedCount} 张卡片移动至「${targetDeck.name}」`);
    },
    [showToast]
  );

  const handleDeleteDeck = useCallback(
    (dId: string) => {
      const curDb = dbRef.current;
      if (!curDb) return;
      const deletedDeck = curDb.decks.find((d) => d.id === dId);
      const toRemove = getDescendantDeckIds(curDb.decks, dId);
      setDb((prev) =>
        prev
          ? {
              ...prev,
              decks: prev.decks.filter((d) => !toRemove.has(d.id)),
              cards: prev.cards.filter((c) => !toRemove.has(c.deckId)),
            }
          : prev
      );
      setSelectedDeckId((cur) =>
        cur && toRemove.has(cur) ? (deletedDeck?.parentId ?? null) : cur
      );
      setEditingCard((cur) =>
        cur && toRemove.has(cur.deckId) ? null : cur
      );
      setEditorDefaultDeckId((cur) =>
        cur && toRemove.has(cur) ? null : cur
      );
      showToast(
        deletedDeck
          ? `已删除牌组「${deletedDeck.name}」及其下属卡片`
          : '已删除该牌组及其下属卡片'
      );
    },
    [showToast]
  );

  const handleEditCardFromDecks = useCallback((card: StudyCard) => {
    setEditingCard(card);
    setEditorSubTab('create');
    setActiveTab('editor');
  }, []);

  const handleNewCardFromDecks = useCallback((dId?: string) => {
    setEditingCard(null);
    setEditorDefaultDeckId(dId || null);
    setEditorSubTab('create');
    setActiveTab('editor');
  }, []);

  const handleToggleStarCard = useCallback((cId: string) => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === cId ? { ...c, starred: !c.starred } : c
            ),
          }
        : prev
    );
  }, []);

  const handleToggleMasterCard = useCallback((cId: string) => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === cId
                ? {
                    ...c,
                    fsrs: { ...c.fsrs, mastered: !c.fsrs.mastered },
                  }
                : c
            ),
          }
        : prev
    );
  }, []);

  const handleToggleSuspendCard = useCallback((cId: string) => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === cId
                ? {
                    ...c,
                    fsrs: { ...c.fsrs, suspended: !c.fsrs.suspended },
                  }
                : c
            ),
          }
        : prev
    );
  }, []);

  const handleDeleteCard = useCallback((cId: string) => {
    setDb((prev) =>
      prev
        ? { ...prev, cards: prev.cards.filter((c) => c.id !== cId) }
        : prev
    );
    setEditingCard((cur) => (cur?.id === cId ? null : cur));
  }, []);

  const handleExportDeck = useCallback(
    (dId: string, fmt: 'md' | 'tsv') => {
      const curDb = dbRef.current;
      if (!curDb) return;
      const deck = curDb.decks.find((d) => d.id === dId);
      if (!deck) return;
      const ids = getDescendantDeckIds(curDb.decks, dId);
      const cards = curDb.cards.filter((c) => ids.has(c.deckId));
      if (fmt === 'md') {
        void handleExportText(
          `${deck.name}.md`,
          exportDeckToMarkdown(deck, cards),
          'md'
        );
      } else {
        void handleExportText(`${deck.name}.tsv`, exportDeckToTSV(cards), 'tsv');
      }
    },
    [handleExportText]
  );

  const handleToggleSidebarCollapse = useCallback(() => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            settings: {
              ...prev.settings,
              sidebarCollapsed: !prev.settings.sidebarCollapsed,
            },
          }
        : prev
    );
  }, []);

  // Global Ctrl+B / Cmd+B shortcut to toggle sidebar expand/collapse (outside text inputs/editors)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        const el = document.activeElement as HTMLElement | null;
        const tag = el?.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          el?.isContentEditable
        ) {
          return;
        }
        e.preventDefault();
        handleToggleSidebarCollapse();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleSidebarCollapse]);

  if (!db) {
    return (
      <div className="app-splash grid h-screen place-items-center bg-background">
        <div className="flex animate-fade-in flex-col items-center gap-3.5 text-sm font-semibold text-muted-foreground">
          <div className="dmplan-logo-badge">DM</div>
          <span>正在加载 DMplan 本地记忆库...</span>
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={300}>
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar
        db={db}
        theme={theme}
        activeTab={activeTab}
        selectedDeckId={selectedDeckId}
        streak={streak}
        collapsed={Boolean(db.settings.sidebarCollapsed)}
        onToggleCollapse={handleToggleSidebarCollapse}
        onSelectTab={handleSelectTab}
        onSelectDeck={(deckId) => {
          if (pomodoroLocked) {
            showToast('番茄钟强制专注锁生效中，倒计时结束前无法切换其他界面');
            return;
          }
          setSelectedDeckId(deckId);
        }}
        onToggleTheme={() =>
          applyThemeSmoothly(theme === 'dark' ? 'light' : 'dark')
        }
      />

      <div className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-[62px] shrink-0 items-center justify-between gap-4 border-b bg-sidebar/85 px-7 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-3">
            <h1
              key={activeTab}
              className="topbar-title-enter truncate text-lg font-bold tracking-tight"
            >
              {TAB_TITLES[activeTab]}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {!pomodoroLocked &&
              liveUpdateState &&
              (liveUpdateState.phase === 'downloading' ||
                liveUpdateState.phase === 'installing') && (
                <button
                  type="button"
                  data-testid="topbar-update-pill"
                  onClick={handleOpenUpdateDialogFromState}
                  title="查看更新下载进度"
                  className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-brand-ink transition-colors hover:bg-primary/15"
                >
                  <RefreshCw className="size-3.5 animate-spin text-primary" />
                  <span className="tabular-nums">
                    {liveUpdateState.phase === 'installing'
                      ? `校验安装 v${liveUpdateState.targetVersion}...`
                      : `后台更新 v${liveUpdateState.targetVersion} (${liveUpdateState.percent}%)`}
                  </span>
                </button>
              )}
            {!pomodoroLocked &&
              liveUpdateState &&
              (liveUpdateState.installedReady || liveUpdateState.phase === 'ready') && (
                <button
                  type="button"
                  data-testid="topbar-update-ready-pill"
                  onClick={handleOpenUpdateDialogFromState}
                  title="新版本已完成签名校验并就绪，点击查看或立即重启生效"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                >
                  <Sparkles className="size-3.5" />
                  <span>v{liveUpdateState.targetVersion} 已就绪 · 点击重启</span>
                </button>
              )}
            {pomodoro.isActiveSession && activeTab !== 'planner' && !pomodoroLocked && (
              <div
                data-testid="topbar-pomodoro-pill"
                className="flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 py-1 pr-1.5 pl-3 text-xs font-semibold text-brand-ink"
              >
                <button
                  type="button"
                  onClick={() => handleSelectTab('planner')}
                  className="inline-flex items-center gap-1.5 outline-none hover:text-primary"
                  title="返回番茄专注钟"
                >
                  <span
                    className={
                      pomodoro.running
                        ? 'size-2 animate-pulse rounded-full bg-primary'
                        : 'size-2 rounded-full bg-amber-500'
                    }
                  />
                  <Timer className="size-3.5" />
                  <span className="font-mono tabular-nums">
                    {String(Math.floor(pomodoro.secondsLeft / 60)).padStart(2, '0')}:
                    {String(pomodoro.secondsLeft % 60).padStart(2, '0')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={pomodoro.toggleRunning}
                  title={pomodoro.running ? '暂停番茄钟' : '继续番茄钟'}
                  className="grid size-6 place-items-center rounded-full bg-background/80 text-foreground transition-colors hover:bg-background"
                >
                  {pomodoro.running ? (
                    <Pause className="size-3" />
                  ) : (
                    <Play className="size-3" fill="currentColor" />
                  )}
                </button>
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (pomodoroLocked) {
                  showToast('番茄钟强制专注锁生效中，倒计时结束前无法切换其他界面');
                  return;
                }
                setEditingCard(null);
                setEditorSubTab('import');
                handleSelectTab('editor');
              }}
              title="导入卡片或笔记 (Ctrl+I)"
              data-testid="header-import-btn"
            >
              <Upload />
              <span className="max-[1180px]:hidden">导入</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (pomodoroLocked) {
                  showToast('番茄钟强制专注锁生效中，倒计时结束前无法切换其他界面');
                  return;
                }
                setEditingCard(null);
                setEditorSubTab('create');
                handleSelectTab('editor');
              }}
              title="新建卡片 (Ctrl+N)"
            >
              <Plus />
              <span className="max-[1180px]:hidden">制卡</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleSelectTab('reader')}
              title="长文精读"
            >
              <BookOpen />
              <span className="max-[1180px]:hidden">长文精读</span>
            </Button>
            <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-5" />
            <Button
              type="button"
              onClick={() => {
                if (pomodoroLocked) {
                  showToast('番茄钟强制专注锁生效中，倒计时结束前无法切换其他界面');
                  return;
                }
                handleStartSession(selectedDeckId, 'smart');
              }}
            >
              <Play className="size-3.5" fill="currentColor" />
              <span>开始学习</span>
            </Button>
          </div>
        </header>

        <main
          className={`flex-1 overflow-y-auto px-8 pt-6 ${
            activeTab === 'reader' && db.settings.enable3DBookshelf ? 'pb-5' : 'pb-14'
          }`}
          ref={scrollBodyRef}
        >
          <div key={activeTab} className="page-transition">
          <React.Suspense fallback={<span role="status">正在加载…</span>}>
          {activeTab === 'today' && (
            <TodayHub
              db={db}
              streak={streak}
              onStartSession={handleStartSession}
              onOpenCalendar={() => setActiveTab('calendar')}
              onOpenWorkloadRelief={() => {
                setPlannerPostponeMode('mercy');
                setActiveTab('planner');
                window.setTimeout(() => {
                  document
                    .getElementById('workload-postpone-card')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 80);
              }}
              onOpenReaderDoc={(docId) => {
                if (docId) setReaderDocId(docId);
                setActiveTab('reader');
              }}
              onOpenImporter={() => {
                setEditingCard(null);
                setEditorSubTab('import');
                setActiveTab('editor');
              }}
              onOpenNewCard={(dId) => {
                setEditingCard(null);
                setEditorDefaultDeckId(dId || null);
                setEditorSubTab('create');
                setActiveTab('editor');
              }}
              onToggleTask={(taskId) =>
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        tasks: prev.tasks.map((t) =>
                          t.id === taskId ? { ...t, completed: !t.completed } : t
                        ),
                      }
                    : prev
                )
              }
            />
          )}

          {activeTab === 'decks' && (
            <DecksView
              db={db}
              selectedDeckId={selectedDeckId}
              onSelectDeck={setSelectedDeckId}
              onStartSession={handleStartSession}
              onCreateDeck={handleCreateDeck}
              onUpdateDeck={handleUpdateDeck}
              onReparentDeck={handleReparentDeck}
              onMoveCards={handleMoveCards}
              onDeleteDeck={handleDeleteDeck}
              onEditCard={handleEditCardFromDecks}
              onNewCard={handleNewCardFromDecks}
              onToggleStarCard={handleToggleStarCard}
              onToggleMasterCard={handleToggleMasterCard}
              onToggleSuspendCard={handleToggleSuspendCard}
              onDeleteCard={handleDeleteCard}
              onExportDeck={handleExportDeck}
            />
          )}

          {activeTab === 'reader' && (
            <ReaderStudio
              db={db}
              initialDocId={readerDocId}
              onSelectDoc={setReaderDocId}
              onToggleSectionDone={(docId, secId) =>
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        documents: prev.documents.map((doc) =>
                          doc.id === docId
                            ? {
                                ...doc,
                                lastSectionId: secId,
                                sections: doc.sections.map((s) =>
                                  s.id === secId
                                    ? { ...s, completed: !s.completed }
                                    : s
                                ),
                              }
                            : doc
                        ),
                      }
                    : prev
                )
              }
              onAddHighlightCard={({
                docId,
                sectionId,
                deckId,
                quote,
                note,
                color = 'emerald',
                prefix,
                suffix,
                makeCloze,
              }) => {
                const now = new Date();
                const nowIso = now.toISOString();
                const hlId = `hl_${Date.now().toString(36)}_${Math.random()
                  .toString(36)
                  .slice(2, 6)}`;
                const newCardId = `card_${Date.now().toString(36)}`;
                setDb((prev) => {
                  if (!prev) return prev;
                  const targetDoc = prev.documents.find((d) => d.id === docId);
                  let nextDecks = prev.decks;
                  let resolvedDeckId = deckId;
                  let createdCard: StudyCard | null = null;

                  if (makeCloze) {
                    if (
                      !resolvedDeckId ||
                      !nextDecks.some((dk) => dk.id === resolvedDeckId)
                    ) {
                      const desiredName =
                        targetDoc?.title.trim().slice(0, 44) || '阅读摘录闪卡';
                      const existingByName = nextDecks.find(
                        (dk) =>
                          !dk.parentId &&
                          dk.name.trim().toLowerCase() === desiredName.toLowerCase()
                      );
                      if (existingByName) {
                        resolvedDeckId = existingByName.id;
                      } else {
                        resolvedDeckId = `deck_${Date.now().toString(36)}`;
                        nextDecks = [
                          ...nextDecks,
                          {
                            id: resolvedDeckId,
                            name: desiredName,
                            parentId: null,
                            description: `《${desiredName}》阅读摘录复习牌组`,
                            icon: 'BookOpen',
                            accentColor: '#14B886',
                            dailyNewLimit: 20,
                            dailyReviewLimit: 120,
                            desiredRetention: 0.9,
                            createdAt: nowIso,
                            updatedAt: nowIso,
                          },
                        ];
                      }
                    }

                    createdCard = {
                      id: newCardId,
                      deckId: resolvedDeckId,
                      cardType: 'cloze',
                      title: `精读摘录 · ${quote.slice(0, 22)}`,
                      front: `{{c1::${quote}::核心要点}}`,
                      back: note || '源自长文精读工作台重点摘录',
                      tags: ['精读摘录'],
                      sourceDocId: docId,
                      sourceSectionId: sectionId,
                      createdAt: nowIso,
                      updatedAt: nowIso,
                      fsrs: createInitialFSRSState(now),
                    };
                  }

                  return {
                    ...prev,
                    decks: nextDecks,
                    cards: createdCard ? [createdCard, ...prev.cards] : prev.cards,
                    documents: prev.documents.map((d) =>
                      d.id === docId
                        ? {
                            ...d,
                            deckId:
                              makeCloze && (!d.deckId || !nextDecks.some((dk) => dk.id === d.deckId))
                                ? resolvedDeckId
                                : d.deckId,
                            updatedAt: nowIso,
                            sections: d.sections.map((s) =>
                              s.id === sectionId
                                ? {
                                    ...s,
                                    highlights: [
                                      ...s.highlights,
                                      {
                                        id: hlId,
                                        quote,
                                        note: note || undefined,
                                        color: color as HighlightColor,
                                        prefix,
                                        suffix,
                                        sectionId,
                                        createdCardId: createdCard?.id,
                                        createdAt: nowIso,
                                        updatedAt: nowIso,
                                      },
                                    ],
                                  }
                                : s
                            ),
                          }
                        : d
                    ),
                  };
                });
                showToast(
                  makeCloze ? '已保存划线并同步生成复习挖空卡！' : '已保存正文划线批注'
                );
              }}
              onUpdateHighlight={({ docId, sectionId, highlightId, patch }) => {
                const nowIso = new Date().toISOString();
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        documents: prev.documents.map((d) =>
                          d.id === docId
                            ? {
                                ...d,
                                updatedAt: nowIso,
                                sections: d.sections.map((s) =>
                                  s.id === sectionId
                                    ? {
                                        ...s,
                                        highlights: s.highlights.map((h) =>
                                          h.id === highlightId
                                            ? { ...h, ...patch, updatedAt: nowIso }
                                            : h
                                        ),
                                      }
                                    : s
                                ),
                              }
                            : d
                        ),
                      }
                    : prev
                );
              }}
              onDeleteHighlight={({ docId, sectionId, highlightId }) => {
                const nowIso = new Date().toISOString();
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        documents: prev.documents.map((d) =>
                          d.id === docId
                            ? {
                                ...d,
                                updatedAt: nowIso,
                                sections: d.sections.map((s) =>
                                  s.id === sectionId
                                    ? {
                                        ...s,
                                        highlights: s.highlights.filter(
                                          (h) => h.id !== highlightId
                                        ),
                                      }
                                    : s
                                ),
                              }
                            : d
                        ),
                      }
                    : prev
                );
                showToast('已移除划线批注');
              }}
              onUpdateSectionNote={(docId, sectionId, nextNote) => {
                const nowIso = new Date().toISOString();
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        documents: prev.documents.map((d) =>
                          d.id === docId
                            ? {
                                ...d,
                                updatedAt: nowIso,
                                sections: d.sections.map((s) =>
                                  s.id === sectionId
                                    ? {
                                        ...s,
                                        note: nextNote,
                                        noteUpdatedAt: nowIso,
                                      }
                                    : s
                                ),
                              }
                            : d
                        ),
                      }
                    : prev
                );
              }}
              onUpdateDocNote={(docId, nextDocNote) => {
                const nowIso = new Date().toISOString();
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        documents: prev.documents.map((d) =>
                          d.id === docId
                            ? {
                                ...d,
                                docNote: nextDocNote,
                                docNoteUpdatedAt: nowIso,
                                updatedAt: nowIso,
                              }
                            : d
                        ),
                      }
                    : prev
                );
              }}
              onExportDocNotes={(docSnapshot) => {
                const safeTitle =
                  docSnapshot.title.replace(/[\\/:*?"<>|]/g, '_').trim() || '精读笔记';
                void handleExportText(
                  `${safeTitle}-精读笔记.md`,
                  exportDocumentNotesToMarkdown(docSnapshot, new Date()),
                  'md'
                );
              }}
              onNotifyError={showToast}
              onDeleteDocument={(docId) =>
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        documents: prev.documents.filter((d) => d.id !== docId),
                      }
                    : prev
                )
              }
              onOpenMarkdownImporter={() => {
                setEditingCard(null);
                setEditorSubTab('import');
                setActiveTab('editor');
              }}
              onStartPassageSession={(dId, mode) => handleStartSession(dId, mode)}
              onCreateFolder={(rawName, kind = 'volume', parentCategoryId = null) => {
                const trimmed = rawName.trim();
                if (!trimmed) return '';
                const targetKind = kind === 'category' ? 'category' : 'volume';
                const existing = (db.readerFolders || []).find(
                  (f) =>
                    (f.kind || 'volume') === targetKind &&
                    f.name.trim().toLowerCase() === trimmed.toLowerCase()
                );
                if (existing) return existing.id;
                const folderId = `rf_${Date.now().toString(36)}_${Math.random()
                  .toString(36)
                  .slice(2, 6)}`;
                const createdAt = new Date().toISOString();
                setDb((prev) => {
                  if (!prev) return prev;
                  const curFolders = prev.readerFolders || [];
                  if (
                    curFolders.some(
                      (f) =>
                        (f.kind || 'volume') === targetKind &&
                        f.name.trim().toLowerCase() === trimmed.toLowerCase()
                    )
                  ) {
                    return prev;
                  }
                  return {
                    ...prev,
                    readerFolders: [
                      ...curFolders,
                      {
                        id: folderId,
                        name: trimmed,
                        kind: targetKind,
                        categoryId: targetKind === 'volume' ? parentCategoryId : null,
                        createdAt,
                      },
                    ],
                  };
                });
                showToast(
                  targetKind === 'category'
                    ? `已新建收纳文件夹「${trimmed}」`
                    : `已新建多章书卷《${trimmed}》`
                );
                return folderId;
              }}
              onRenameFolder={(folderId, nextName) => {
                const trimmed = nextName.trim();
                if (!trimmed) return;
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        readerFolders: (prev.readerFolders || []).map((f) =>
                          f.id === folderId ? { ...f, name: trimmed } : f
                        ),
                      }
                    : prev
                );
              }}
              onDeleteFolder={(folderId) => {
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        readerFolders: (prev.readerFolders || [])
                          .filter((f) => f.id !== folderId)
                          .map((f) =>
                            f.categoryId === folderId ? { ...f, categoryId: null } : f
                          ),
                        documents: prev.documents.map((doc) => ({
                          ...doc,
                          folderId: doc.folderId === folderId ? null : doc.folderId,
                          categoryId: doc.categoryId === folderId ? null : doc.categoryId,
                        })),
                      }
                    : prev
                );
                showToast('已移除文件夹，内部书籍已安全保留在书架中');
              }}
              onMoveDocumentToFolder={(docId, folderId) => {
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        documents: prev.documents.map((doc) =>
                          doc.id === docId ? { ...doc, folderId } : doc
                        ),
                      }
                    : prev
                );
              }}
              onAutoGroupDocuments={() => {
                setDb((prev) => {
                  if (!prev) return prev;
                  const deckMap = new Map(prev.decks.map((d) => [d.id, d]));
                  const resolveRootName = (deckId: string): string => {
                    let cur = deckMap.get(deckId);
                    if (!cur) return '未分类书目';
                    const seen = new Set<string>();
                    while (cur.parentId && !seen.has(cur.id)) {
                      seen.add(cur.id);
                      const p = deckMap.get(cur.parentId);
                      if (!p) break;
                      cur = p;
                    }
                    return cur.name.trim() || '未分类书目';
                  };

                  const nextFolders: ReaderFolder[] = [...(prev.readerFolders || [])];
                  const validIds = new Set(nextFolders.map((f) => f.id));
                  const nowIso = new Date().toISOString();
                  let seq = 0;

                  const nextDocs = prev.documents.map((doc) => {
                    if (doc.folderId && validIds.has(doc.folderId)) return doc;
                    const groupName = resolveRootName(doc.deckId);
                    let folder = nextFolders.find(
                      (f) => f.name.trim().toLowerCase() === groupName.toLowerCase()
                    );
                    if (!folder) {
                      folder = {
                        id: `rf_${Date.now().toString(36)}_${seq++}`,
                        name: groupName,
                        createdAt: nowIso,
                      };
                      nextFolders.push(folder);
                      validIds.add(folder.id);
                    }
                    return { ...doc, folderId: folder.id };
                  });

                  return {
                    ...prev,
                    readerFolders: nextFolders,
                    documents: nextDocs,
                  };
                });
                showToast('已按所属学科自动收纳书架文档！');
              }}
              onToggle3DBookshelf={(enabled) => {
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        settings: {
                          ...prev.settings,
                          enable3DBookshelf: enabled,
                        },
                      }
                    : prev
                );
                showToast(
                  enabled
                    ? '已开启交互式 3D 藏书架（可随时在顶栏或设置页切回经典书架）'
                    : '已切回经典效率书架视图'
                );
              }}
              onCommitBookshelfImport={(plan, targetFolderId, targetCategoryId) => {
                setDb((prev) => {
                  if (!prev) return prev;
                  const mergedDecks = [...prev.decks, ...plan.createdDecks];
                  const incomingDocs = plan.documents.map((doc) => ({
                    ...doc,
                    folderId: targetFolderId ?? doc.folderId ?? null,
                    categoryId: targetCategoryId ?? doc.categoryId ?? null,
                  }));
                  // Also update target volume's categoryId if importing into a volume with a chosen category
                  const updatedFolders =
                    targetFolderId && targetCategoryId !== undefined
                      ? (prev.readerFolders || []).map((f) =>
                          f.id === targetFolderId
                            ? { ...f, categoryId: targetCategoryId }
                            : f
                        )
                      : prev.readerFolders;
                  return {
                    ...prev,
                    decks: mergedDecks,
                    readerFolders: updatedFolders,
                    documents: [...incomingDocs, ...prev.documents],
                    cards: [...plan.cards, ...prev.cards],
                  };
                });
                if (plan.documents[0]) {
                  setReaderDocId(plan.documents[0].id);
                }
                showToast(
                  plan.cards.length > 0
                    ? `已入驻书架 ${plan.documents.length} 本书籍，并同步生成 ${plan.cards.length} 张记忆卡片！`
                    : `成功将 ${plan.documents.length} 本书籍入驻精读书架！`
                );
              }}
              onUpdateDocumentMeta={(docId, patch) => {
                const nowIso = new Date().toISOString();
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        documents: prev.documents.map((d) =>
                          d.id === docId
                            ? { ...d, ...patch, updatedAt: nowIso }
                            : d
                        ),
                      }
                    : prev
                );
              }}
              onUpdateFolderMeta={(folderId, patch) => {
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        readerFolders: (prev.readerFolders || []).map((f) =>
                          f.id === folderId ? { ...f, ...patch } : f
                        ),
                      }
                    : prev
                );
              }}
            />
          )}

          {activeTab === 'editor' && (
            <CardEditorStudio
              db={db}
              editingCard={editingCard}
              defaultDeckId={editorDefaultDeckId || selectedDeckId}
              initialSubTab={editorSubTab}
              onNotifyError={showToast}
              onSaveCard={(card, isEdit) => {
                setDb((prev) => {
                  if (!prev) return prev;
                  let nextDecks = prev.decks;
                  let targetDeckId = card.deckId || 'deck_default';
                  if (!nextDecks.some((d) => d.id === targetDeckId)) {
                    const nowIso = new Date().toISOString();
                    nextDecks = [
                      ...nextDecks,
                      {
                        id: targetDeckId,
                        name: '我的默认知识牌组',
                        parentId: null,
                        description: '自定义学习与抗遗忘记忆牌组',
                        icon: 'Layers',
                        accentColor: '#14B886',
                        dailyNewLimit: 20,
                        dailyReviewLimit: 120,
                        desiredRetention: 0.9,
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      },
                    ];
                  }
                  const normalizedCard = { ...card, deckId: targetDeckId };
                  const existsInDb =
                    isEdit && prev.cards.some((c) => c.id === normalizedCard.id);
                  return {
                    ...prev,
                    decks: nextDecks,
                    cards: existsInDb
                      ? prev.cards.map((c) =>
                          c.id === normalizedCard.id ? normalizedCard : c
                        )
                      : [normalizedCard, ...prev.cards],
                  };
                });
                setEditingCard(null);
                showToast(isEdit ? '卡片更新已保存' : '新卡已加入记忆规划队列！');
              }}
              onCancelEdit={() => {
                setEditingCard(null);
                setActiveTab('decks');
              }}
              onImportMarkdownPack={(doc: ReadingDocument, cards: StudyCard[]) => {
                setDb((prev) => {
                  if (!prev) return prev;
                  let nextDecks = prev.decks;
                  const targetDeckId = doc.deckId || 'deck_default';
                  if (!nextDecks.some((d) => d.id === targetDeckId)) {
                    const nowIso = new Date().toISOString();
                    nextDecks = [
                      ...nextDecks,
                      {
                        id: targetDeckId,
                        name: doc.title.slice(0, 28) || '导入知识牌组',
                        parentId: null,
                        description: `由文档《${doc.title}》自动创建的知识牌组`,
                        icon: 'BookOpen',
                        accentColor: '#14B886',
                        dailyNewLimit: 20,
                        dailyReviewLimit: 120,
                        desiredRetention: 0.9,
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      },
                    ];
                  }
                  const normalizedDoc = { ...doc, deckId: targetDeckId };
                  const normalizedCards = cards.map((c) => ({
                    ...c,
                    deckId: targetDeckId,
                  }));
                  return {
                    ...prev,
                    decks: nextDecks,
                    documents: [normalizedDoc, ...prev.documents],
                    cards: [...normalizedCards, ...prev.cards],
                  };
                });
                setReaderDocId(doc.id);
                setActiveTab('reader');
                showToast(
                  `导入成功：《${doc.title}》及 ${cards.length} 张配套记忆卡片！`
                );
              }}
              onImportBatchCards={(cards) => {
                setDb((prev) => {
                  if (!prev) return prev;
                  let nextDecks = prev.decks;
                  const targetDeckId = cards[0]?.deckId || 'deck_default';
                  if (!nextDecks.some((d) => d.id === targetDeckId)) {
                    const nowIso = new Date().toISOString();
                    nextDecks = [
                      ...nextDecks,
                      {
                        id: targetDeckId,
                        name: '导入闪卡牌组',
                        parentId: null,
                        description: '批量导入的知识卡片组',
                        icon: 'Layers',
                        accentColor: '#14B886',
                        dailyNewLimit: 20,
                        dailyReviewLimit: 120,
                        desiredRetention: 0.9,
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      },
                    ];
                  }
                  const normalizedCards = cards.map((c) => ({
                    ...c,
                    deckId: targetDeckId,
                  }));
                  return {
                    ...prev,
                    decks: nextDecks,
                    cards: [...normalizedCards, ...prev.cards],
                  };
                });
                setActiveTab('decks');
                showToast(`成功批量导入 ${cards.length} 张闪卡！`);
              }}
              onCommitImportPlan={(
                plan: PlannedBatchImportResult,
                { overwriteLeafDecks }
              ) => {
                const overwriteSet = overwriteLeafDecks
                  ? new Set(plan.leafDeckIdsToOverwrite)
                  : new Set<string>();
                const incomingDocKeys = new Set(
                  plan.documents.map((d) => `${d.deckId}::${d.title}`)
                );

                setDb((prev) => {
                  if (!prev) return prev;
                  const mergedDecks = [...prev.decks, ...plan.createdDecks];
                  const deckMap = new Map(mergedDecks.map((d) => [d.id, d]));
                  const nextFolders: ReaderFolder[] = [...(prev.readerFolders || [])];
                  const nowIso = new Date().toISOString();
                  let fSeq = 0;

                  const filedIncomingDocs = plan.documents.map((doc) => {
                    if (doc.folderId) return doc;
                    const curDeck = deckMap.get(doc.deckId);
                    // Auto-file into root subject folder when importing multiple chapters or nested chapter decks
                    if (!curDeck || (!curDeck.parentId && plan.documents.length < 2)) {
                      return doc;
                    }
                    let rootDeck = curDeck;
                    const seen = new Set<string>();
                    while (rootDeck.parentId && !seen.has(rootDeck.id)) {
                      seen.add(rootDeck.id);
                      const parent = deckMap.get(rootDeck.parentId);
                      if (!parent) break;
                      rootDeck = parent;
                    }
                    const folderName = rootDeck.name.trim();
                    if (!folderName) return doc;
                    let folder = nextFolders.find(
                      (f) => f.name.trim().toLowerCase() === folderName.toLowerCase()
                    );
                    if (!folder) {
                      folder = {
                        id: `rf_${Date.now().toString(36)}_${fSeq++}`,
                        name: folderName,
                        createdAt: nowIso,
                      };
                      nextFolders.push(folder);
                    }
                    return { ...doc, folderId: folder.id };
                  });

                  const keptCards =
                    overwriteSet.size > 0
                      ? prev.cards.filter((c) => !overwriteSet.has(c.deckId))
                      : prev.cards;
                  const keptDocs =
                    overwriteSet.size > 0
                      ? prev.documents.filter(
                          (d) => !incomingDocKeys.has(`${d.deckId}::${d.title}`)
                        )
                      : prev.documents;
                  return {
                    ...prev,
                    decks: mergedDecks,
                    readerFolders: nextFolders,
                    documents: [...filedIncomingDocs, ...keptDocs],
                    cards: [...plan.cards, ...keptCards],
                  };
                });

                if (overwriteSet.size > 0) {
                  setEditingCard((cur) =>
                    cur && overwriteSet.has(cur.deckId) ? null : cur
                  );
                }
                if (plan.documents[0]) {
                  setReaderDocId(plan.documents[0].id);
                }
                if (plan.focusDeckId) {
                  setSelectedDeckId(plan.focusDeckId);
                }
                if (plan.cards.length === 0 && plan.documents.length > 0) {
                  setActiveTab('reader');
                  showToast(
                    plan.documents.length === 1
                      ? `已将《${plan.documents[0].title}》导入精读工作台！`
                      : `已将 ${plan.documents.length} 本书籍/文档导入精读工作台！`
                  );
                  return;
                }
                setActiveTab('decks');

                const deckInfo =
                  plan.createdDeckCount > 0 || plan.reusedDeckCount > 0
                    ? `（新建 ${plan.createdDeckCount} 个目录${
                        plan.reusedDeckCount > 0
                          ? `，合并 ${plan.reusedDeckCount} 个已有目录`
                          : ''
                      }）`
                    : '';
                showToast(`导入成功：共写入 ${plan.cards.length} 张卡片${deckInfo}！`);
              }}
            />
          )}

          {activeTab === 'stats' && <StatsView db={db} streak={streak} />}

          {activeTab === 'planner' && (
            <PlannerFocusView
              db={db}
              pomodoro={pomodoro}
              initialPostponeMode={plannerPostponeMode}
              onStartDeckStudy={(dId) => handleStartSession(dId, 'smart')}
              onAddTask={(taskInput: Omit<PlanTask, 'id' | 'createdAt'>) => {
                const task: PlanTask = {
                  ...taskInput,
                  id: `task_${Date.now().toString(36)}`,
                  createdAt: new Date().toISOString(),
                };
                setDb((prev) =>
                  prev ? { ...prev, tasks: [task, ...prev.tasks] } : prev
                );
                showToast('已添加学习日程任务');
              }}
              onToggleTask={(taskId) =>
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        tasks: prev.tasks.map((t) =>
                          t.id === taskId ? { ...t, completed: !t.completed } : t
                        ),
                      }
                    : prev
                )
              }
              onDeleteTask={(taskId) =>
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        tasks: prev.tasks.filter((t) => t.id !== taskId),
                      }
                    : prev
                )
              }
              onApplySmartPostpone={(opts) => {
                const now = new Date();
                const previewOutcome = applyPostponePlan(
                  db,
                  planSmartPostpone(db, opts, now),
                  now
                );
                setDb((prev) =>
                  prev
                    ? applyPostponePlan(
                        prev,
                        planSmartPostpone(prev, opts, now),
                        now
                      ).db
                    : prev
                );
                showToast(previewOutcome.summary);
              }}
              onUndoLastPostpone={() => {
                const previewUndo = undoLastPostpone(db);
                setDb((prev) => (prev ? undoLastPostpone(prev).db : prev));
                if (previewUndo.restoredCount > 0) {
                  showToast(
                    previewUndo.skippedReviewedCount > 0
                      ? `已撤回顺延并恢复 ${previewUndo.restoredCount} 张卡片原计划（${previewUndo.skippedReviewedCount} 张已新复习卡片保留最新进度）`
                      : `已撤回上次顺延，${previewUndo.restoredCount} 张卡片已恢复原计划日期`
                  );
                } else {
                  showToast('上次调配的卡片均已更新复习进度，无需回滚');
                }
              }}
            />
          )}

          {activeTab === 'calendar' && (
            <CheckInCalendarView
              db={db}
              streak={streak}
              onStartStudy={() => handleStartSession(selectedDeckId, 'smart')}
            />
          )}

          {activeTab === 'tutorial' && (
            <TutorialView
              onNavigate={handleSelectTab}
              onStartStudy={() => handleStartSession(selectedDeckId, 'smart')}
              onCompleteTutorial={() => {
                setDb((prev) =>
                  prev
                    ? {
                        ...prev,
                        settings: {
                          ...prev.settings,
                          hideTutorialInSidebar: true,
                        },
                      }
                    : prev
                );
                handleSelectTab('today');
                showToast('已完成使用教程，已自动隐藏左侧教程入口（随时可在设置中重新显示）');
              }}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsDataView
              db={db}
              theme={theme}
              platformInfo={platformInfo}
              liveUpdateState={liveUpdateState}
              onOpenTutorial={() => setActiveTab('tutorial')}
              onManualCheckUpdate={handleManualCheckUpdate}
              onApplyUpdaterConfig={handleApplyUpdaterConfig}
              onOpenUpdateDialog={handleOpenUpdateDialogFromState}
              onCancelUpdateDownload={handleCancelUpdateDownload}
              onRelaunchToApplyUpdate={handleRelaunchToApplyUpdate}
              onNotifyError={showToast}
              onUpdateSettings={(patch: Partial<AppSettings>) => {
                if (patch.theme && Object.keys(patch).length === 1) {
                  applyThemeSmoothly(patch.theme);
                  return;
                }
                if (patch.theme) {
                  applyThemeSmoothly(patch.theme);
                }
                setDb((prev) =>
                  prev
                    ? { ...prev, settings: { ...prev.settings, ...patch } }
                    : prev
                );
              }}
              onExportFullBackup={() => {
                void (async () => {
                  const stamp = toLocalDateKey(new Date());
                  const mediaAssets = await exportAllMediaBundle();
                  const payload =
                    Object.keys(mediaAssets).length > 0
                      ? { ...db, mediaAssets }
                      : db;
                  await handleExportText(
                    `dmplan-backup-${stamp}.dmplan.json`,
                    JSON.stringify(payload, null, 2),
                    'json'
                  );
                })();
              }}
              onImportFullBackup={(jsonText) => {
                try {
                  const rawObj = JSON.parse(jsonText) as Record<string, unknown>;
                  const parsed = validateImportedDatabase(rawObj);
                  if (!parsed) {
                    showToast('备份文件结构无效，请检查文件格式');
                    return;
                  }
                  if (
                    rawObj &&
                    typeof rawObj === 'object' &&
                    rawObj.mediaAssets &&
                    typeof rawObj.mediaAssets === 'object' &&
                    !Array.isArray(rawObj.mediaAssets)
                  ) {
                    void importMediaBundle(
                      rawObj.mediaAssets as Record<string, string>
                    );
                  }
                  setDb(parsed);
                  setTheme(parsed.settings.theme);
                  setSelectedDeckId(null);
                  setReaderDocId(null);
                  setEditingCard(null);
                  setEditorDefaultDeckId(null);
                  showToast('已成功从全量备份恢复所有学习数据！');
                } catch {
                  showToast('JSON 解析失败，请选择有效的 .dmplan.json 备份');
                }
              }}
              onResetToSeed={() => {
                const seeded = createSeedDatabase(new Date());
                setDb(seeded);
                setTheme(seeded.settings.theme);
                setSelectedDeckId(null);
                setReaderDocId(null);
                setEditingCard(null);
                setEditorDefaultDeckId(null);
                showToast('已加载内置演示示例知识库');
              }}
              onClearAllData={() => {
                const empty = createEmptyDatabase();
                setDb(empty);
                setTheme(empty.settings.theme);
                setSelectedDeckId(null);
                setReaderDocId(null);
                setEditingCard(null);
                setEditorDefaultDeckId(null);
                showToast('已清空为纯净空白工作区');
              }}
            />
          )}
          </React.Suspense>
          </div>
        </main>
      </div>

      {/* Full-Viewport Starfield About & Developer Showcase Overlay */}
      {activeTab === 'about' && (
        <AboutStarfieldView
          platformInfo={platformInfo}
          onBackToToday={() => setActiveTab(lastWorkspaceTab)}
        />
      )}

      {/* Immersive Full-Screen Study & README Reader Overlay ("开始后...") */}
      {activeSession && (
        <React.Suspense fallback={<div role="status" className="fixed inset-0 z-50 grid place-items-center bg-background">正在加载卡片…</div>}>
        <StudySessionModal
          db={db}
          initialQueue={activeSession.queue}
          mode={activeSession.mode}
          deckTitle={activeSession.deckTitle}
          pomodoro={pomodoro}
          onRateCard={handleRateCard}
          onUndoLastRating={handleUndoRating}
          onToggleStar={(cId) =>
            setDb((prev) =>
              prev
                ? {
                    ...prev,
                    cards: prev.cards.map((c) =>
                      c.id === cId ? { ...c, starred: !c.starred } : c
                    ),
                  }
                : prev
            )
          }
          onMasterCard={(cId) => {
            setDb((prev) =>
              prev
                ? {
                    ...prev,
                    cards: prev.cards.map((c) =>
                      c.id === cId
                        ? { ...c, fsrs: { ...c.fsrs, mastered: true } }
                        : c
                    ),
                  }
                : prev
            );
            showToast('已将该卡片标记为熟知掌握');
          }}
          onQuickExtractCard={handleQuickExtractFromSelection}
          onAddPassageHighlight={({
            card,
            quote,
            color,
            note,
            prefix,
            suffix,
            makeCloze,
          }) => {
            const now = new Date();
            const nowIso = now.toISOString();
            const hlId = `hl_${Date.now().toString(36)}_${Math.random()
              .toString(36)
              .slice(2, 6)}`;
            let createdCard: StudyCard | null = null;
            if (makeCloze) {
              createdCard = {
                id: `card_${Date.now().toString(36)}`,
                deckId: card.deckId,
                cardType: 'cloze',
                title: `精读摘录 · ${quote.slice(0, 22)}`,
                front: `{{c1::${quote}::核心要点}}`,
                back: note || `源自长文精读：${card.title || activeSession.deckTitle}`,
                tags: ['精读摘录'],
                sourceDocId: card.sourceDocId,
                sourceSectionId: card.sourceSectionId,
                createdAt: nowIso,
                updatedAt: nowIso,
                fsrs: createInitialFSRSState(now),
              };
            }
            const newHl: PassageHighlight = {
              id: hlId,
              quote,
              note: note || undefined,
              color,
              prefix,
              suffix,
              createdCardId: createdCard?.id,
              createdAt: nowIso,
              updatedAt: nowIso,
            };

            setDb((prev) => {
              if (!prev) return prev;
              const linked = resolveLinkedSectionForCard(prev, card);
              const nextCards = createdCard ? [createdCard, ...prev.cards] : prev.cards;
              if (linked) {
                return {
                  ...prev,
                  cards: nextCards,
                  documents: prev.documents.map((d) =>
                    d.id === linked.doc.id
                      ? {
                          ...d,
                          updatedAt: nowIso,
                          sections: d.sections.map((s) =>
                            s.id === linked.section.id
                              ? {
                                  ...s,
                                  highlights: [
                                    ...s.highlights,
                                    { ...newHl, sectionId: s.id },
                                  ],
                                }
                              : s
                          ),
                        }
                      : d
                  ),
                };
              }
              return {
                ...prev,
                cards: nextCards.map((c) =>
                  c.id === card.id
                    ? {
                        ...c,
                        highlights: [...(c.highlights || []), newHl],
                        updatedAt: nowIso,
                      }
                    : c
                ),
              };
            });
            showToast(
              makeCloze
                ? '已保存划线并同步生成复习挖空卡！'
                : '已保存划线批注（已同步至精读工作台）'
            );
          }}
          onUpdatePassageHighlight={({ card, highlightId, patch }) => {
            const nowIso = new Date().toISOString();
            setDb((prev) => {
              if (!prev) return prev;
              const linked = resolveLinkedSectionForCard(prev, card);
              if (linked) {
                return {
                  ...prev,
                  documents: prev.documents.map((d) =>
                    d.id === linked.doc.id
                      ? {
                          ...d,
                          updatedAt: nowIso,
                          sections: d.sections.map((s) =>
                            s.id === linked.section.id
                              ? {
                                  ...s,
                                  highlights: s.highlights.map((h) =>
                                    h.id === highlightId
                                      ? { ...h, ...patch, updatedAt: nowIso }
                                      : h
                                  ),
                                }
                              : s
                          ),
                        }
                      : d
                  ),
                };
              }
              return {
                ...prev,
                cards: prev.cards.map((c) =>
                  c.id === card.id
                    ? {
                        ...c,
                        highlights: (c.highlights || []).map((h) =>
                          h.id === highlightId
                            ? { ...h, ...patch, updatedAt: nowIso }
                            : h
                        ),
                        updatedAt: nowIso,
                      }
                    : c
                ),
              };
            });
          }}
          onDeletePassageHighlight={({ card, highlightId }) => {
            const nowIso = new Date().toISOString();
            setDb((prev) => {
              if (!prev) return prev;
              const linked = resolveLinkedSectionForCard(prev, card);
              if (linked) {
                return {
                  ...prev,
                  documents: prev.documents.map((d) =>
                    d.id === linked.doc.id
                      ? {
                          ...d,
                          updatedAt: nowIso,
                          sections: d.sections.map((s) =>
                            s.id === linked.section.id
                              ? {
                                  ...s,
                                  highlights: s.highlights.filter(
                                    (h) => h.id !== highlightId
                                  ),
                                }
                              : s
                          ),
                        }
                      : d
                  ),
                };
              }
              return {
                ...prev,
                cards: prev.cards.map((c) =>
                  c.id === card.id
                    ? {
                        ...c,
                        highlights: (c.highlights || []).filter(
                          (h) => h.id !== highlightId
                        ),
                        updatedAt: nowIso,
                      }
                    : c
                ),
              };
            });
            showToast('已移除划线批注');
          }}
          onUpdatePassageNote={({ card, note }) => {
            const nowIso = new Date().toISOString();
            setDb((prev) => {
              if (!prev) return prev;
              const linked = resolveLinkedSectionForCard(prev, card);
              if (linked) {
                return {
                  ...prev,
                  documents: prev.documents.map((d) =>
                    d.id === linked.doc.id
                      ? {
                          ...d,
                          updatedAt: nowIso,
                          sections: d.sections.map((s) =>
                            s.id === linked.section.id
                              ? { ...s, note, noteUpdatedAt: nowIso }
                              : s
                          ),
                        }
                      : d
                  ),
                };
              }
              return {
                ...prev,
                cards: prev.cards.map((c) =>
                  c.id === card.id
                    ? { ...c, passageNote: note, updatedAt: nowIso }
                    : c
                ),
              };
            });
          }}
          onNotifyError={showToast}
          onRecordFocusMinutes={(mins) => {
            const now = new Date();
            setDb((prev) =>
              prev
                ? {
                    ...prev,
                    focusSessions: [
                      {
                        id: `focus_${Date.now().toString(36)}`,
                        startedAt: now.toISOString(),
                        dateKey: toStudyDateKey(now, prev.settings.dayRolloverHour),
                        minutes: mins,
                        mode: 'immersive',
                        note: `完成「${activeSession.deckTitle}」学习复习`,
                      },
                      ...prev.focusSessions,
                    ],
                  }
                : prev
            );
          }}
          onClose={() => setActiveSession(null)}
        />
        </React.Suspense>
      )}

      {toast && (
        <div
          key={toast.id}
          className="toast-banner fixed right-6 bottom-6 z-[120] flex items-center gap-2.5 rounded-lg border bg-popover px-4 py-3 text-sm font-medium text-popover-foreground shadow-float"
          role="status"
        >
          <span className="size-2 shrink-0 rounded-full bg-primary" />
          <span>{toast.message}</span>
        </div>
      )}

      {/* Automatic & Manual GitHub Release Update Notification Dialog */}
      {(() => {
        const dialogCanAutoUpdate = Boolean(
          updateDialogInfo?.canAutoUpdate ?? liveUpdateState?.canAutoUpdate
        );
        const dialogPhase =
          liveUpdateState &&
          updateDialogInfo &&
          (!liveUpdateState.targetVersion ||
            liveUpdateState.targetVersion === updateDialogInfo.latestVersion)
            ? liveUpdateState.phase
            : updateDialogInfo?.installedReady
            ? 'ready'
            : 'available';
        const isDownloading = dialogPhase === 'downloading' || dialogPhase === 'installing';
        const isReady =
          dialogPhase === 'ready' ||
          Boolean(
            updateDialogInfo?.installedReady ||
              (liveUpdateState?.installedReady &&
                liveUpdateState?.targetVersion === updateDialogInfo?.latestVersion)
          );
        const isError = dialogPhase === 'error' && Boolean(liveUpdateState?.errorMessage);
        const activeRoute = liveUpdateState?.route || updateDialogInfo?.route;
        const disabledNote =
          updateDialogInfo?.autoUpdateDisabledNote || liveUpdateState?.disabledReason;

        return (
          <Dialog
            open={Boolean(updateDialogInfo)}
            onOpenChange={(open) => {
              if (!open) setUpdateDialogInfo(null);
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
                        if (updateDialogInfo?.latestVersion) {
                          setDb((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  settings: {
                                    ...prev.settings,
                                    skippedUpdateVersion: updateDialogInfo.latestVersion,
                                  },
                                }
                              : prev
                          );
                        }
                        setUpdateDialogInfo(null);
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
                        onClick={() => setUpdateDialogInfo(null)}
                      >
                        转入后台下载
                      </Button>
                      <Button
                        type="button"
                        variant="destructive-soft"
                        data-testid="update-cancel-btn"
                        onClick={() => void handleCancelUpdateDownload()}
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
                        onClick={() => setUpdateDialogInfo(null)}
                      >
                        下次启动生效
                      </Button>
                      <Button
                        type="button"
                        data-testid="update-relaunch-btn"
                        disabled={relaunchingUpdate}
                        onClick={() => void handleRelaunchToApplyUpdate()}
                      >
                        <RotateCcw className={relaunchingUpdate ? 'size-4 animate-spin' : 'size-4'} />
                        <span>{relaunchingUpdate ? '正在重启...' : '立即重启并应用'}</span>
                      </Button>
                    </>
                  ) : dialogCanAutoUpdate ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setUpdateDialogInfo(null)}
                      >
                        稍后提醒
                      </Button>
                      <Button
                        type="button"
                        data-testid="update-download-now-btn"
                        onClick={() => void handleStartUpdateDownload(false)}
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
                        onClick={() => setUpdateDialogInfo(null)}
                      >
                        稍后提醒
                      </Button>
                      <Button
                        type="button"
                        onClick={() => {
                          const targetUrl = updateDialogInfo?.releaseUrl || GITHUB_RELEASES_URL;
                          setUpdateDialogInfo(null);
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
      })()}
    </div>
    </TooltipProvider>
  );
};
