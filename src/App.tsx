import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CloudAlert,
  LoaderCircle,
  Pause,
  Play,
  Plus,
  Timer,
  Upload,
} from 'lucide-react';
import {
  AppSettings,
  DMplanDatabase,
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
  BuildStudySessionOptions,
  buildStudySession,
  computeStreakSummary,
} from './core/analytics';
import {
  countDirectCardsByDeck,
  getStudyBalanceCards,
  selectOnlyDueDecks,
  setAllDecksStudyExcluded,
  setDeckSubtreeStudyExcluded,
  shouldNewChildInheritExcluded,
  toggleDeckSubtreeStudyIncluded,
} from './core/studyScope';
import {
  PlannedBatchImportResult,
  removeCardsFromLibrary,
  resolveLinkedSectionForCard,
  validateImportedDatabase,
} from './core/importer';
import { exportAllMediaBundle, importMediaBundle } from './core/mediaStorage';
import {
  fetchPlatformInfo,
  getDesktopAPI,
  loadDMplanDatabaseWithStatus,
  saveDMplanDatabase,
} from './core/storage';
import { createEmptyDatabase, createSeedDatabase } from './core/seedData';
import { useDatabasePersistence } from './core/useDatabasePersistence';
import { useCloudSync } from './core/useCloudSync';
import { usePomodoro } from './core/usePomodoro';
import { useThemeTransition } from './core/useThemeTransition';
import { NavTab, Sidebar } from './components/Sidebar';
import { TodayHub } from './components/TodayHub';
import { StatsView } from './components/StatsView';
import { PlannerFocusView } from './components/PlannerFocusView';
import { CheckInCalendarView } from './components/CheckInCalendarView';
import { AboutStarfieldView } from './components/AboutStarfieldView';
import { AppUpdateIndicator, AppUpdaterProvider, SettingsWithUpdater } from './components/AppUpdater';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { TooltipProvider } from '@/components/ui/tooltip';

// The dashboard can start without the book reader, editor or Markdown/KaTeX engine.
const DeckWorkspace = React.lazy(() => import('./components/DeckWorkspace').then(m => ({ default: m.DeckWorkspace })));
const ReaderWorkspace = React.lazy(() => import('./components/ReaderWorkspace').then(m => ({ default: m.ReaderWorkspace })));
const CardEditorStudio = React.lazy(() => import('./components/CardEditorStudio').then(m => ({ default: m.CardEditorStudio })));
const StudySessionModal = React.lazy(() => import('./components/StudySessionModal').then(m => ({ default: m.StudySessionModal })));
const TutorialView = React.lazy(() => import('./components/TutorialView').then(m => ({ default: m.TutorialView })));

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
  const [loadWarning, setLoadWarning] = useState('');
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
    practiceIds: Set<string>;
    mode: StudySessionMode;
    deckId: string | null;
    allowExcludedSingleDeck?: boolean;
    deckTitle: string;
  } | null>(null);

  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const scrollBodyRef = useRef<HTMLElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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
      completedAt,
      linkedDeckId,
      note,
    }: {
      minutes: number;
      mode: 'pomodoro' | 'immersive' | 'reading';
      completedAt: Date;
      linkedDeckId?: string;
      note?: string;
    }) => {
      setDb((prev) =>
        prev
          ? {
              ...prev,
              focusSessions: [
                {
                  id: `focus_${Date.now().toString(36)}`,
                  startedAt: completedAt.toISOString(),
                  dateKey: toStudyDateKey(completedAt, prev.settings.dayRolloverHour),
                  minutes,
                  mode,
                  linkedDeckId: prev.decks.some(deck => deck.id === linkedDeckId) ? linkedDeckId : undefined,
                  note,
                },
                ...prev.focusSessions,
              ],
            }
          : prev
      );
      showToast(`已完成 ${minutes} 分钟专注，已按完成时间记入打卡`);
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

  const { dbRef, skipAutoSaveDbRef, hasPendingSaveRef, flushPendingSave } =
    useDatabasePersistence(db, showToast, Boolean(loadWarning));
  const { theme, setTheme, applyThemeSmoothly, toggleTheme } =
    useThemeTransition({ db, setDb, dbRef, hasPendingSaveRef });

  const switchWorkspace = (next: DMplanDatabase) => {
    // A replacement can point at an unrelated library, even with matching IDs.
    if (pomodoro.isActiveSession) pomodoro.abandon();
    pomodoro.setFocusDeckId('');
    pomodoro.setFocusNote('');
    pomodoro.clearCompletedSummary();
    setDb(next);
    setTheme(next.settings.theme);
    setSelectedDeckId(null);
    setReaderDocId(null);
    setEditingCard(null);
    setEditorDefaultDeckId(null);
  };
  const cloud = useCloudSync({
    db, dbRef, hasPendingSaveRef, flushPendingSave, loadWarning, notify: showToast,
    canApply: (activeTab === 'today' || activeTab === 'settings') &&
      !activeSession && !pomodoro.isActiveSession,
    onApply(next) {
      // cloudApply already persisted this version on the desktop.
      skipAutoSaveDbRef.current = next;
      switchWorkspace(next);
    },
  });

  // Reset scroll position on every view switch so the entrance animation starts at top
  useEffect(() => {
    const el = scrollBodyRef.current;
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ top: 0 });
  }, [activeTab]);

  // Load initial database & platform metadata
  useEffect(() => {
    let mounted = true;
    Promise.all([loadDMplanDatabaseWithStatus(), fetchPlatformInfo()]).then(
      ([{ db: loadedDb, warning }, pInfo]) => {
        if (!mounted) return;
        skipAutoSaveDbRef.current = loadedDb;
        setLoadWarning(warning ?? '');
        setTheme(loadedDb.settings.theme);
        setDb(loadedDb);
        setPlatformInfo(pInfo);
        if (warning) {
          showToast(warning);
        }
      }
    );
    return () => {
      mounted = false;
    };
  }, [setTheme, showToast, skipAutoSaveDbRef]);

  useEffect(() => {
    if (!db) return;
    const root = document.documentElement;
    root.setAttribute('data-font-scale', db.settings.fontScale);
    root.setAttribute('data-reader-width', db.settings.readerWidth);
  }, [db?.settings.fontScale, db?.settings.readerWidth]);

  const handleOpenImporter = useCallback(() => {
    setEditingCard(null);
    setEditorSubTab('import');
    setActiveTab('editor');
  }, []);

  // Global desktop shortcuts (Ctrl+N new card, Ctrl+I import Markdown)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeSession || pomodoroLocked || cloud.applying) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setEditingCard(null);
        setEditorSubTab('create');
        setActiveTab('editor');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        handleOpenImporter();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeSession, handleOpenImporter, pomodoroLocked, cloud.applying]);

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
    (
      deckId: string | null,
      mode: StudySessionMode,
      options?: BuildStudySessionOptions
    ) => {
      if (!db) return;
      const { queue, practiceIds } = buildStudySession(db, deckId, mode, new Date(), options);
      const hasExcluded = db.decks.some((d) => d.studyExcluded);
      const deckName = deckId
        ? db.decks.find((d) => d.id === deckId)?.name || '知识牌组'
        : hasExcluded
        ? '已选牌组智能联学'
        : '全部牌组智能联学';
      setActiveSession({
        queue,
        practiceIds,
        mode,
        deckId,
        allowExcludedSingleDeck: Boolean(options?.allowExcludedSingleDeck),
        deckTitle: deckName,
      });
    },
    [db]
  );

  const handleToggleDeckStudyIncluded = useCallback(
    (deckId: string) => {
      const current = dbRef.current;
      if (!current) return;
      const target = current.decks.find((d) => d.id === deckId);
      const { nextIncluded } = toggleDeckSubtreeStudyIncluded(
        current.decks,
        deckId,
        countDirectCardsByDeck(current.cards)
      );
      setDb((prev) =>
        prev
          ? {
              ...prev,
              decks: toggleDeckSubtreeStudyIncluded(
                prev.decks,
                deckId,
                countDirectCardsByDeck(prev.cards)
              ).decks,
            }
          : prev
      );
      if (target) {
        showToast(
          nextIncluded
            ? `已将「${target.name}」纳入日常复习与学习`
            : `已将「${target.name}」移出日常复习计划`
        );
      }
    },
    [dbRef, showToast]
  );

  const handleSetDeckStudyIncluded = useCallback(
    (deckId: string, included: boolean) => {
      const target = dbRef.current?.decks.find((d) => d.id === deckId);
      setDb((prev) =>
        prev
          ? {
              ...prev,
              decks: setDeckSubtreeStudyExcluded(
                prev.decks,
                deckId,
                !included,
                countDirectCardsByDeck(prev.cards)
              ),
            }
          : prev
      );
      if (target) {
        showToast(
          included
            ? `已将「${target.name}」纳入日常复习与学习`
            : `已将「${target.name}」移出日常复习计划`
        );
      }
    },
    [dbRef, showToast]
  );

  const handleSelectAllStudyDecks = useCallback(() => {
    setDb((prev) =>
      prev ? { ...prev, decks: setAllDecksStudyExcluded(prev.decks, false) } : prev
    );
    showToast('已将全部牌组纳入复习与学习');
  }, [showToast]);

  const handleClearAllStudyDecks = useCallback(() => {
    setDb((prev) =>
      prev ? { ...prev, decks: setAllDecksStudyExcluded(prev.decks, true) } : prev
    );
    showToast('已清空当前学习范围，未选中牌组不会纳入复习');
  }, [showToast]);

  const handleSelectOnlyDueDecks = useCallback(() => {
    const current = dbRef.current;
    if (!current) return;
    const now = new Date();
    const previewDecks = selectOnlyDueDecks(
      current.decks,
      current.cards,
      current.reviewLogs,
      now,
      current.settings.dayRolloverHour
    );
    const selectedCount = previewDecks.filter((d) => !d.studyExcluded).length;
    setDb((prev) =>
      prev
        ? {
            ...prev,
            decks: selectOnlyDueDecks(
              prev.decks,
              prev.cards,
              prev.reviewLogs,
              now,
              prev.settings.dayRolloverHour
            ),
          }
        : prev
    );
    showToast(
      selectedCount > 0
        ? '已筛选仅保留有待复习卡片的牌组'
        : '当前暂无到期复习卡片，已清空学习范围'
    );
  }, [dbRef, showToast]);

  const handleRateCard = useCallback(
    (
      card: StudyCard,
      rating: Rating,
      durationMs: number,
      isSameDayRepeat: boolean,
      now: Date,
      isPractice: boolean
    ) => {
      const deck = db?.decks.find((d) => d.id === card.deckId);
      const retention = deck?.desiredRetention ?? 0.9;
      const rolloverHour = db?.settings.dayRolloverHour;
      const useSspMmc = (db?.settings.schedulerAlgorithm || 'ssp-mmc') === 'ssp-mmc';

      let nextState = card.fsrs;
      let sameDayConsolidations = 0;

      if (!isPractice && useSspMmc) {
        const personalFactor = estimatePersonalMemoryFactor(db?.reviewLogs || []);
        const balanceCards = db ? getStudyBalanceCards(db.decks, db.cards) : [];
        const outcome = scheduleSspMmc({
          current: card.fsrs,
          rating,
          desiredRetention: retention,
          personalFactor,
          isSameDayRepeat,
          allCardsForBalance: balanceCards,
          now,
          rolloverHour,
        });
        nextState = outcome.next;
        sameDayConsolidations = outcome.sameDayConsolidations;
      } else if (!isPractice) {
        nextState = scheduleFSRS(card.fsrs, rating, retention, now, rolloverHour).next;
        sameDayConsolidations = rating === 1 ? 1 : 0;
      }

      const updatedCard: StudyCard = isPractice ? card : {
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
        ...(isPractice && { isPractice: true }),
      };

      setDb((prev) =>
        prev
          ? {
              ...prev,
              cards: isPractice ? prev.cards : prev.cards.map((c) => (c.id === card.id ? updatedCard : c)),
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
      // A colon inside TeX or code is part of the source, not a term separator.
      const colonIdx = trimmed.includes('\\(') || trimmed.includes('`')
        ? -1
        : trimmed.search(/：|(?<!:):(?!:)/);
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

  const handleEditCard = useCallback((card: StudyCard) => {
    setEditingCard(card);
    setEditorSubTab('create');
    setActiveTab('editor');
  }, []);

  const handleNewCard = useCallback((dId?: string) => {
    setEditingCard(null);
    setEditorDefaultDeckId(dId || null);
    setEditorSubTab('create');
    setActiveTab('editor');
  }, []);

  const handleUpdateTask = (task: PlanTask) => {
    setDb(prev => prev ? { ...prev, tasks: prev.tasks.map(t => t.id === task.id ? task : t) } : prev);
  };

  const handleToggleTask = (taskId: string) => {
    setDb(prev => prev ? {
      ...prev,
      tasks: prev.tasks.map(t =>
        t.id === taskId && !t.plan ? { ...t, completed: !t.completed } : t
      ),
    } : prev);
  };

  const handleFocusPlan = (task: PlanTask) => {
    if (!pomodoro.isActiveSession) {
      pomodoro.setFocusDeckId(task.linkedDeckId ?? '');
      pomodoro.setFocusNote(task.title);
    } else {
      showToast('当前番茄钟已在进行中，保留原来的牌组和备注');
    }
    handleSelectTab('planner');
    window.requestAnimationFrame(() => {
      document.getElementById('plan-pomodoro')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    });
  };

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
      if (cloud.applying) return;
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
  }, [handleToggleSidebarCollapse, cloud.applying]);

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

  const workspace = (
    <div className="flex h-screen overflow-hidden bg-background" inert={cloud.applying}>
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
        onToggleTheme={toggleTheme}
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
            {!pomodoroLocked && cloud.enabled && activeTab !== 'settings' &&
              (cloud.error || ['blocked', 'conflict', 'download', 'upload', 'ready'].includes(cloud.status?.phase ?? '')) && (
                <Button type="button" variant="outline" size="icon" onClick={() => handleSelectTab('settings')}
                  title="查看云同步状态" aria-label="查看云同步状态">
                  <CloudAlert className="text-hard" />
                </Button>
              )}
            {!pomodoroLocked && <AppUpdateIndicator />}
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
                if (activeTab === 'decks' && selectedDeckId) {
                  handleStartSession(selectedDeckId, 'smart', {
                    allowExcludedSingleDeck: true,
                  });
                } else {
                  handleStartSession(null, 'smart');
                }
              }}
            >
              <Play className="size-3.5" fill="currentColor" />
              <span>开始学习</span>
            </Button>
          </div>
        </header>
        {loadWarning && (
          <div role="alert" className="shrink-0 border-b border-hard/30 bg-hard-soft px-7 py-2 text-sm text-hard">
            {loadWarning}。当前更改仅保留在内存中，请到「数据与设置」从有效备份恢复。
          </div>
        )}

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
              onOpenPlanner={() => handleSelectTab('planner')}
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
              onOpenImporter={handleOpenImporter}
              onOpenNewCard={handleNewCard}
              onToggleDeckIncluded={handleToggleDeckStudyIncluded}
              onSelectAllStudyDecks={handleSelectAllStudyDecks}
              onClearAllStudyDecks={handleClearAllStudyDecks}
              onSelectOnlyDueDecks={handleSelectOnlyDueDecks}
              onToggleTask={handleToggleTask}
              onUpdateTask={handleUpdateTask}
              onFocusPlan={handleFocusPlan}
            />
          )}

          {activeTab === 'decks' && (
            <DeckWorkspace
              db={db}
              setDb={setDb}
              selectedDeckId={selectedDeckId}
              setSelectedDeckId={setSelectedDeckId}
              setEditingCard={setEditingCard}
              setEditorDefaultDeckId={setEditorDefaultDeckId}
              onStartSession={handleStartSession}
              onToggleDeckIncluded={handleToggleDeckStudyIncluded}
              onSetDeckStudyIncluded={handleSetDeckStudyIncluded}
              onEditCard={handleEditCard}
              onNewCard={handleNewCard}
              onExportText={handleExportText}
              showToast={showToast}
            />
          )}

          {activeTab === 'reader' && (
            <ReaderWorkspace
              db={db}
              setDb={setDb}
              initialDocId={readerDocId}
              onSelectDoc={setReaderDocId}
              onOpenImporter={handleOpenImporter}
              onStartSession={handleStartSession}
              onExportText={handleExportText}
              showToast={showToast}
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
                  const targetDeckId = card.deckId || 'deck_default';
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
                  const current = isEdit ? prev.cards.find(c => c.id === card.id) : undefined;
                  // A study session can run over the editor. It owns scheduling,
                  // stars and reading notes, which may be newer than the draft.
                  const savedCard = current ? {
                    ...normalizedCard,
                    fsrs: current.fsrs,
                    starred: current.starred,
                    masteredAt: current.masteredAt,
                    highlights: current.highlights,
                    passageNote: current.passageNote,
                  } : normalizedCard;
                  return {
                    ...prev,
                    decks: nextDecks,
                    cards: current
                      ? prev.cards.map(c => c.id === current.id ? savedCard : c)
                      : [savedCard, ...prev.cards],
                    reviewLogs: current && current.deckId !== targetDeckId
                      ? prev.reviewLogs.map(log => log.cardId === current.id ? { ...log, deckId: targetDeckId } : log)
                      : prev.reviewLogs,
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

                setDb((prev) => {
                  if (!prev) return prev;
                  const directCounts = countDirectCardsByDeck(prev.cards);
                  const mergedDecks = [...prev.decks];
                  for (const created of plan.createdDecks) {
                    const inheritExcluded = shouldNewChildInheritExcluded(
                      mergedDecks,
                      created.parentId,
                      directCounts
                    );
                    mergedDecks.push(
                      inheritExcluded ? { ...created, studyExcluded: true } : created
                    );
                  }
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

                  // The overwrite switch covers leaf cards only. A book with
                  // the same title can have independent notes and progress.
                  const retained = overwriteSet.size
                    ? removeCardsFromLibrary(prev, new Set(
                        prev.cards.filter(c => overwriteSet.has(c.deckId)).map(c => c.id)
                      ))
                    : prev;
                  return {
                    ...retained,
                    decks: mergedDecks,
                    readerFolders: nextFolders,
                    documents: [...filedIncomingDocs, ...retained.documents],
                    cards: [...plan.cards, ...retained.cards],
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
              onOpenReaderDoc={docId => {
                setReaderDocId(docId);
                handleSelectTab('reader');
              }}
              onStartDeckStudy={(dId) => handleStartSession(dId, 'smart')}
              onAddTask={(taskInput: Omit<PlanTask, 'id' | 'createdAt'>) => {
                const task: PlanTask = {
                  ...taskInput,
                  id: `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
                  createdAt: new Date().toISOString(),
                };
                setDb((prev) =>
                  prev ? { ...prev, tasks: [task, ...prev.tasks] } : prev
                );
                showToast('已添加学习日程任务');
              }}
              onToggleTask={handleToggleTask}
              onUpdateTask={handleUpdateTask}
              onFocusPlan={handleFocusPlan}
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
                      : `已撤回上次顺延，${previewUndo.restoredCount} 张卡片已恢复原复习安排`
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
              onStartStudy={() => handleStartSession(null, 'smart')}
            />
          )}

          {activeTab === 'tutorial' && (
            <TutorialView
              onNavigate={handleSelectTab}
              onStartStudy={() => handleStartSession(null, 'smart')}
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
            <SettingsWithUpdater
              db={db}
              cloud={cloud}
              theme={theme}
              platformInfo={platformInfo}
              onOpenTutorial={() => setActiveTab('tutorial')}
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
                })().catch(() => {
                  showToast('备份导出失败，请检查附件能否读取及可用空间');
                });
              }}
              onImportFullBackup={(jsonText) => {
                try {
                  const rawObj = JSON.parse(jsonText) as Record<string, unknown>;
                  const parsed = validateImportedDatabase(rawObj);
                  if (!parsed) {
                    showToast('备份文件结构无效，请检查文件格式');
                    return;
                  }
                  const assets = rawObj.mediaAssets;
                  if (assets !== undefined && (!assets || typeof assets !== 'object' || Array.isArray(assets))) {
                    showToast('备份附件列表无效，已保留当前学习库。');
                    return;
                  }
                  void cloud.replaceLocal(async () => {
                    try {
                      if (assets) await importMediaBundle(assets as Record<string, string>);
                    } catch {
                      throw new Error('附件导入失败，请检查文件完整性或同名附件冲突。已保留当前学习库。');
                    }
                    // Finish any old autosave before writing the replacement. A read-only
                    // workspace deliberately has no pending writes to flush.
                    if (!loadWarning && !await flushPendingSave()) {
                      throw new Error('当前学习库尚未保存，已取消恢复。');
                    }
                    try {
                      await saveDMplanDatabase(parsed);
                    } catch {
                      throw new Error('未能保存恢复的学习库，请检查存储权限或空间。已保留当前学习库。');
                    }
                    skipAutoSaveDbRef.current = parsed;
                    setLoadWarning('');
                    switchWorkspace(parsed);
                    showToast('已成功从全量备份恢复所有学习数据！');
                  });
                } catch {
                  showToast('JSON 解析失败，请选择有效的 .dmplan.json 备份');
                }
              }}
              onResetToSeed={() => {
                void cloud.replaceLocal(() => {
                  switchWorkspace(createSeedDatabase(new Date()));
                  showToast('已加载内置演示示例知识库');
                });
              }}
              onClearAllData={() => {
                void cloud.replaceLocal(() => {
                  switchWorkspace(createEmptyDatabase());
                  showToast('已清空为纯净空白工作区');
                });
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
          sessionDeckId={activeSession.deckId}
          allowExcludedSingleDeck={activeSession.allowExcludedSingleDeck}
          practiceIds={activeSession.practiceIds}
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
            const masteredAt = new Date().toISOString();
            setDb((prev) =>
              prev
                ? {
                    ...prev,
                    cards: prev.cards.map((c) =>
                      c.id === cId
                        ? { ...c, masteredAt: c.masteredAt ?? masteredAt, fsrs: { ...c.fsrs, mastered: true } }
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
            cardMarkdown,
            color,
            note,
            prefix,
            suffix,
            mathAnchor,
            makeCloze,
          }) => {
            const now = new Date();
            const nowIso = now.toISOString();
            const hlId = `hl_${Date.now().toString(36)}_${Math.random()
              .toString(36)
              .slice(2, 6)}`;
            let createdCard: StudyCard | null = null;
            if (makeCloze) {
              const answer = cardMarkdown ?? quote;
              createdCard = {
                id: `card_${Date.now().toString(36)}`,
                deckId: card.deckId,
                cardType: 'cloze',
                title: `精读摘录 · ${answer.slice(0, 22)}`,
                front: `{{c1::${answer}::核心要点}}`,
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
              mathAnchor,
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
    </div>
  );

  return (
    <TooltipProvider delayDuration={300}>
      <AppUpdaterProvider
        settings={db.settings}
        appVersion={platformInfo?.appVersion}
        showToast={showToast}
        flushPendingSave={flushPendingSave}
        onSkipVersion={(skippedUpdateVersion) => {
          setDb((prev) => prev && { ...prev, settings: { ...prev.settings, skippedUpdateVersion } });
        }}
      >
        {workspace}
        {cloud.applying && (
          <div className="fixed inset-0 z-[150] grid place-items-center bg-background/75" role="status">
            <p className="flex items-center gap-2 rounded-xl border bg-card px-5 py-3 text-sm shadow-lg">
              <LoaderCircle className="size-4 animate-spin text-primary" />正在切换本机学习库…
            </p>
          </div>
        )}
      </AppUpdaterProvider>
    </TooltipProvider>
  );
};
