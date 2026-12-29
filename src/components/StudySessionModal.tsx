import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCheck,
  CheckCircle2,
  Columns2,
  Eye,
  EyeOff,
  FileText,
  Highlighter,
  ListTree,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Repeat,
  RotateCcw,
  Sparkles,
  Star,
  Timer,
  Trash2,
} from 'lucide-react';
import {
  DMplanDatabase,
  HighlightColor,
  PassageHighlight,
  Rating,
  StudyCard,
  StudySessionMode,
} from '../types/models';
import { computeDeckStats, getDescendantDeckIds } from '../core/analytics';
import { getStudyBalanceCards } from '../core/studyScope';
import { getStudyDayStart, isCardDue, isIntradayLearningStep, previewAllRatings, RATING_META } from '../core/fsrs';
import { resolveLinkedSectionForCard } from '../core/importer';
import {
  cardMarkdownFromHighlight,
  cardMarkdownFromRange,
  extractSelectionAnchorFromRoot,
  INCOMPLETE_CARD_SELECTION,
  scrollAndPulseHighlight,
  SelectionAnchorPayload,
} from '../core/domHighlighter';
import {
  computeMemoryPersistence,
  consolidationSpacing,
  estimatePersonalMemoryFactor,
  getCardHalflife,
  getTodayReviewProgress,
  lookupSspOptimalSchedule,
  nextConsolidationsLeft,
  previewSspMmcButtons,
  toDhpDifficulty,
} from '../core/sspMmc';
import { renderRichMarkdown } from '../core/markdown';
import { PomodoroController } from '../core/usePomodoro';
import { RichContent } from './RichContent';
import {
  ActiveHighlightPopover,
  SelectionFloatingToolbar,
} from './PassageHighlightOverlay';
import { PassageNoteEditor } from './PassageNoteEditor';
import {
  PassageBottomResizeHandle,
  PassageResizableHandle,
  usePassageNoteHeight,
  usePassageRightPanelWidth,
} from './PassageResizableSplit';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

/** Rating dock tint per scheduler color class (rate-1 忘记 … rate-4 熟知) */
const ratingToneClass: Record<string, string> = {
  'rate-1':
    'border-again/30 bg-again-soft text-again hover:border-again/60 focus-visible:ring-again/30',
  'rate-2':
    'border-hard/30 bg-hard-soft text-hard hover:border-hard/60 focus-visible:ring-hard/30',
  'rate-3':
    'border-good/30 bg-good-soft text-good hover:border-good/60 focus-visible:ring-good/30',
  'rate-4':
    'border-easy/30 bg-easy-soft text-easy hover:border-easy/60 focus-visible:ring-easy/30',
};

const overlayClass =
  'study-overlay fixed inset-0 z-50 flex flex-col bg-background text-foreground';

const topbarClass =
  'flex h-16 shrink-0 items-center justify-between gap-3 border-b bg-card/85 px-3 backdrop-blur-md sm:px-6';

interface SessionQueueItem {
  card: StudyCard;
  consolidationsLeft: number;
  studyDay: number;
  repeat: boolean;
  practice: boolean;
}

function ratingContext(item: SessionQueueItem, studyDay: number) {
  const sameDay = item.studyDay === studyDay;
  return {
    isRepeat: item.practice || (sameDay && item.repeat),
    remaining: item.practice || sameDay ? item.consolidationsLeft : 0,
  };
}

interface UndoSnapshot {
  cardSnapshot: StudyCard;
  queueIndex: number;
  insertedIndex: number | null;
  previous: UndoSnapshot | null;
  logId: string;
  rating: Rating;
}

// Mastering is independent of ratings. Keep the slots for undo, but never
// show them again or count them towards the gap before a repeat.
function activeQueueIndex(
  queue: SessionQueueItem[],
  masteredIds: ReadonlySet<string>,
  start: number,
  gap = 0,
  end = queue.length
): number {
  if (gap === Infinity) return end;
  for (let i = start; i < end; i++) {
    if (masteredIds.has(queue[i].card.id)) continue;
    if (gap === 0) return i;
    gap--;
  }
  return end;
}

function emptySessionMessage(
  db: DMplanDatabase,
  deckId: string | null,
  mode: StudySessionMode,
  allowExcludedSingleDeck = false
): [string, string] {
  const now = new Date();
  const excludedIds = new Set<string>();
  for (const d of db.decks) {
    if (d.studyExcluded) excludedIds.add(d.id);
  }
  const rawScope = getDescendantDeckIds(db.decks, deckId);
  const includedScope = new Set<string>();
  for (const id of rawScope) {
    if (!excludedIds.has(id)) includedScope.add(id);
  }

  if (deckId === null && db.decks.length > 0 && includedScope.size === 0) {
    return [
      '当前未选择任何复习牌组',
      '请返回「今日学习」点击「学习范围」或勾选至少一个牌组加入复习。',
    ];
  }
  if (deckId !== null && rawScope.size > 0 && includedScope.size === 0 && !allowExcludedSingleDeck) {
    return [
      '该牌组尚未纳入复习计划',
      '请先勾选加入复习，或在「知识牌组」页点击「开始学习」临时抽查。',
    ];
  }

  const scope = includedScope.size > 0 ? includedScope : rawScope;
  let nextStep = Infinity;
  for (const { deckId: owner, fsrs, cardType } of db.cards) {
    if (!scope.has(owner) || fsrs.mastered || fsrs.suspended || !isIntradayLearningStep(fsrs)) continue;
    if (mode === 'passage' && cardType !== 'passage') continue;
    const due = Date.parse(fsrs.due);
    if (due > now.getTime()) nextStep = Math.min(nextStep, due);
  }
  if (Number.isFinite(nextStep)) {
    const time = new Date(nextStep).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    return ['本轮暂无可学习的卡片', `有卡片等待回炉，请在 ${time} 或之后重新进入。`];
  }
  if (mode === 'passage') return ['暂无可精读的长文', '可从长文精读工作台导入内容。'];
  if (mode === 'cram' || mode === 'starred') return ['暂无可练习的卡片', '已标熟和暂停的卡片不会加入练习。'];
  if (!db.cards.length) return ['暂无学习卡片', '请先创建卡片或导入笔记。'];
  const respectStudyScope = includedScope.size > 0 || !allowExcludedSingleDeck;
  if (
    mode === 'review-only' &&
    computeDeckStats(db, deckId, now, { respectStudyScope }).newAvailableCount > 0
  ) {
    return ['今日到期复习已完成', '还有计划内的新卡，可以返回「今日学习」选择智能规划。'];
  }
  return ['已完成今日的复习和学习', '今天的计划已完成。想继续练习，可以返回「今日学习」选择「加练」。'];
}

interface StudySessionModalProps {
  db: DMplanDatabase;
  initialQueue: StudyCard[];
  mode: StudySessionMode;
  sessionDeckId?: string | null;
  allowExcludedSingleDeck?: boolean;
  practiceIds?: ReadonlySet<string>;
  deckTitle: string;
  pomodoro?: PomodoroController;
  onRateCard: (
    card: StudyCard,
    rating: Rating,
    durationMs: number,
    isSameDayRepeat: boolean,
    ratedAt: Date,
    isPractice: boolean
  ) => {
    updatedCard: StudyCard;
    logId: string;
    sameDayConsolidations: number;
  };
  onUndoLastRating: (cardSnapshot: StudyCard, logId: string) => void;
  onToggleStar: (cardId: string) => void;
  onMasterCard: (cardId: string) => void;
  onQuickExtractCard: (params: {
    deckId: string;
    selectedText: string;
    sourceTitle: string;
  }) => void;
  onAddPassageHighlight?: (params: {
    card: StudyCard;
    quote: string;
    cardMarkdown?: string;
    color: HighlightColor;
    note?: string;
    prefix?: string;
    suffix?: string;
    mathAnchor?: PassageHighlight['mathAnchor'];
    makeCloze?: boolean;
  }) => void;
  onUpdatePassageHighlight?: (params: {
    card: StudyCard;
    highlightId: string;
    patch: Partial<Pick<PassageHighlight, 'color' | 'note'>>;
  }) => void;
  onDeletePassageHighlight?: (params: {
    card: StudyCard;
    highlightId: string;
  }) => void;
  onUpdatePassageNote?: (params: {
    card: StudyCard;
    note: string;
  }) => void;
  onNotifyError?: (message: string) => void;
  onRecordFocusMinutes: (minutes: number) => void;
  onClose: () => void;
}

function formatTimer(sec: number) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

// The card and completion screens share one start time, even across repeated undo.
function SessionTimer({ startedAt }: { startedAt: number }) {
  const [seconds, setSeconds] = useState(() => Math.floor((performance.now() - startedAt) / 1000));
  useEffect(() => {
    let id: number;
    const tick = () => {
      const elapsedMs = performance.now() - startedAt;
      setSeconds(Math.floor(elapsedMs / 1000));
      id = window.setTimeout(tick, Math.ceil(1000 - elapsedMs % 1000));
    };
    tick();
    return () => window.clearTimeout(id);
  }, [startedAt]);
  return formatTimer(seconds);
}

export const StudySessionModal: React.FC<StudySessionModalProps> = ({
  db,
  initialQueue,
  mode,
  sessionDeckId = null,
  allowExcludedSingleDeck = false,
  practiceIds,
  deckTitle,
  pomodoro,
  onRateCard,
  onUndoLastRating,
  onToggleStar,
  onMasterCard,
  onQuickExtractCard,
  onAddPassageHighlight,
  onUpdatePassageHighlight,
  onDeletePassageHighlight,
  onUpdatePassageNote,
  onNotifyError,
  onRecordFocusMinutes,
  onClose,
}) => {
  const [queue, setQueue] = useState<SessionQueueItem[]>(() => {
    const now = new Date();
    const rollover = db.settings.dayRolloverHour;
    const studyDay = getStudyDayStart(now, rollover).getTime();
    const { consolidationsLeft, firstReviews } = getTodayReviewProgress(
      mode === 'cram' ? [] : db.reviewLogs, now, rollover, initialQueue
    );
    const scheduled = new Set(firstReviews.map((log) => log.cardId));
    return initialQueue.map((card) => {
      const practice = mode === 'cram' || !!practiceIds?.has(card.id);
      if (practice) return { card, practice, consolidationsLeft: 0, studyDay, repeat: false };
      const remaining = consolidationsLeft.get(card.id) ?? 0;
      // Legacy logs can contain a repeat without a scheduled first review.
      const legacyRepeat = remaining > 0 && card.fsrs.state !== 'new' &&
        !isCardDue(card.fsrs, now, rollover);
      return { card, practice, consolidationsLeft: remaining, studyDay, repeat: scheduled.has(card.id) || legacyRepeat };
    });
  });
  // An empty queue is a snapshot. A clock refresh after an FSRS step
  // unlocks must not reinterpret a waiting screen as a completed plan.
  const [emptyMessage] = useState(() =>
    initialQueue.length
      ? null
      : emptySessionMessage(db, sessionDeckId, mode, allowExcludedSingleDeck)
  );
  const [cursor, setCursor] = useState(0);
  const [masteredIds, setMasteredIds] = useState(() => new Set<string>());
  const index = activeQueueIndex(queue, masteredIds, cursor);
  const [revealed, setRevealed] = useState(false);
  const [revealedClozeKeys, setRevealedClozeKeys] = useState<Set<string>>(new Set());
  const [revealedMaskIds, setRevealedMaskIds] = useState<Set<string>>(new Set());
  const [selectedChoiceIds, setSelectedChoiceIds] = useState<Set<string>>(new Set());
  const [checkedChecks, setCheckedChecks] = useState<Set<number>>(new Set());
  const [forceReaderLayout, setForceReaderLayout] = useState<boolean | null>(null);
  const [selectedQuote, setSelectedQuote] = useState('');
  const [selectionAnchor, setSelectionAnchor] = useState<SelectionAnchorPayload | null>(null);
  const selectionDraftLockedRef = useRef(false);
  const [activePopoverHl, setActivePopoverHl] = useState<{
    highlightId: string;
    rect: DOMRect;
  } | null>(null);
  const [hideHighlights, setHideHighlights] = useState(false);
  const [peekNoteBeforeReveal, setPeekNoteBeforeReveal] = useState(false);
  const [editingSessionNote, setEditingSessionNote] = useState(false);
  const [sessionRightTab, setSessionRightTab] = useState<'note' | 'highlights' | 'toc'>('note');
  const [rightSidebarCollapsed, setRightSidebarCollapsed] = useState(false);
  const {
    width: rightPanelWidth,
    isDragging: isResizingRight,
    resetWidth: resetRightWidth,
    startResize: startResizeRight,
  } = usePassageRightPanelWidth('dmplan_passage_right_width_v1', 380);
  const {
    height: rightPanelHeight,
    isDraggingHeight: isResizingRightHeight,
    resetHeight: resetRightHeight,
    startHeightResize: startResizeRightHeight,
  } = usePassageNoteHeight('dmplan_session_note_height_v1', 520);
  const splitRowRef = useRef<HTMLDivElement | null>(null);
  const rightPanelCardRef = useRef<HTMLDivElement | null>(null);
  const [localFallbackNotes, setLocalFallbackNotes] = useState<Record<string, string>>({});
  const [localFallbackHighlights, setLocalFallbackHighlights] = useState<
    Record<string, PassageHighlight[]>
  >({});
  const frontProseRef = useRef<HTMLDivElement | null>(null);
  const hasOpenOverlayRef = useRef(false);
  hasOpenOverlayRef.current = Boolean(selectionAnchor || activePopoverHl);

  // A pending card always has exactly one unconsumed slot, even if it needs
  // several more passes. Read both counters from that same queue after undo.
  const [totalUniqueCards] = useState(() => queue.length);
  const studyDay = getStudyDayStart(new Date(), db.settings.dayRolloverHour).getTime();
  const { graduatedCount, pendingConsolidationCount } = useMemo(() => {
    let remaining = 0;
    let pending = 0;
    for (let i = index; i < queue.length; i++) {
      const item = queue[i];
      if (masteredIds.has(item.card.id)) continue;
      remaining++;
      if (item.consolidationsLeft > 0 && ratingContext(item, studyDay).remaining > 0) pending++;
    }
    return { graduatedCount: totalUniqueCards - remaining, pendingConsolidationCount: pending };
  }, [queue, index, masteredIds, totalUniqueCards, studyDay]);

  const [cardStartedAt, setCardStartedAt] = useState<number>(() => Date.now());
  const [sessionStartedAt] = useState(() => performance.now());
  const [completedCount, setCompletedCount] = useState(0);
  const [goodOrEasyCount, setGoodOrEasyCount] = useState(0);
  const [lastRating, setLastRating] = useState<UndoSnapshot | null>(null);
  const [navDirection, setNavDirection] = useState<'forward' | 'back'>('forward');
  const [isClosing, setIsClosing] = useState(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);

  // A native keydown and a button click can both run before React commits
  // the next screen. Claim the displayed step before logging any side effect.
  // A fresh commit (including undo or another visit to the same card) gives
  // the next step its own token without imposing a timer on quick reviewers.
  const step = useMemo(() => Symbol(), [index, revealed, lastRating, masteredIds]);
  const activeStep = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    activeStep.current = step;
    return () => { activeStep.current = null; };
  }, [step]);
  const isActiveStep = useCallback(() => !closingRef.current && activeStep.current === step, [step]);
  const claimStep = useCallback(() => {
    if (!isActiveStep()) return false;
    activeStep.current = null;
    return true;
  }, [isActiveStep]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  // Play a short exit animation before unmounting the overlay
  const closeWithAnimation = useCallback(
    (recordFocus = false) => {
      if (closingRef.current) return;
      closingRef.current = true;
      if (recordFocus) {
        const elapsedMs = performance.now() - sessionStartedAt;
        if (elapsedMs >= 60_000) {
          onRecordFocusMinutes(Math.round(elapsedMs / 60_000));
        }
      }
      setIsClosing(true);
      closeTimerRef.current = window.setTimeout(onClose, 190);
    },
    [onClose, onRecordFocusMinutes, sessionStartedAt]
  );

  // Each new card starts at the top of the stage
  useEffect(() => {
    const el = stageRef.current;
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ top: 0 });
  }, [index]);

  const currentItem = queue[index] || null;
  const rawQueueCard = currentItem?.card || null;
  const currentCard = useMemo(() => {
    if (!rawQueueCard) return null;
    return db.cards.find((c) => c.id === rawQueueCard.id) || rawQueueCard;
  }, [db.cards, rawQueueCard]);

  const linkedSectionInfo = useMemo(
    () => resolveLinkedSectionForCard(db, currentCard),
    [db, currentCard]
  );

  const sharedHighlights: PassageHighlight[] = useMemo(() => {
    if (!currentCard) return [];
    if (!onAddPassageHighlight && currentCard.id in localFallbackHighlights) {
      return localFallbackHighlights[currentCard.id];
    }
    if (linkedSectionInfo) {
      return linkedSectionInfo.section.highlights || [];
    }
    return currentCard.highlights || [];
  }, [
    currentCard,
    linkedSectionInfo,
    onAddPassageHighlight,
    localFallbackHighlights,
  ]);

  const sharedPassageNote: string = useMemo(() => {
    if (!currentCard) return '';
    if (!onUpdatePassageNote && currentCard.id in localFallbackNotes) {
      return localFallbackNotes[currentCard.id];
    }
    if (linkedSectionInfo) {
      return linkedSectionInfo.section.note || '';
    }
    return currentCard.passageNote || '';
  }, [currentCard, linkedSectionInfo, onUpdatePassageNote, localFallbackNotes]);
  const useSspMmc = (db.settings.schedulerAlgorithm || 'ssp-mmc') === 'ssp-mmc';
  const isPractice = currentItem?.practice ?? false;
  const personalFactor = useMemo(
    () => useSspMmc && !isPractice ? estimatePersonalMemoryFactor(db.reviewLogs) : 1,
    [db.reviewLogs, useSspMmc, isPractice]
  );

  const resetCardView = useCallback(() => {
    setRevealed(false);
    setRevealedClozeKeys(new Set());
    setRevealedMaskIds(new Set());
    setSelectedChoiceIds(new Set());
    setCheckedChecks(new Set());
    setSelectedQuote('');
    setSelectionAnchor(null);
    setActivePopoverHl(null);
    setPeekNoteBeforeReveal(false);
    setEditingSessionNote(false);
    setCardStartedAt(Date.now());
  }, []);

  // Automatically use spacious README/Reader layout for long passages or multi-section Markdown
  const isLongPassage = useMemo(() => {
    if (!currentCard) return false;
    if (forceReaderLayout !== null) return forceReaderLayout;
    if (currentCard.cardType === 'passage') return true;
    if (currentCard.front.length >= 280) return true;
    if (/^#{1,3}\s+/m.test(currentCard.front) && currentCard.front.includes('\n\n')) {
      return true;
    }
    return false;
  }, [currentCard, forceReaderLayout]);

  const front = currentCard?.front ?? '';
  const parsedFront = useMemo(
    () =>
      renderRichMarkdown(front, { revealAllCloze: revealed, revealedClozeKeys }),
    [front, revealed, revealedClozeKeys]
  );

  const deck = currentCard
    ? db.decks.find((d) => d.id === currentCard.deckId)
    : undefined;
  const desiredRetention = deck?.desiredRetention ?? 0.9;
  const { isRepeat: isSameDayRepeat, remaining } = currentItem
    ? ratingContext(currentItem, studyDay)
    : { isRepeat: false, remaining: 0 };

  // Button previews: Left-to-Right (认识 · 模糊 · 忘记 · 熟知) vs FSRS
  const dockButtons = useMemo(() => {
    if (!currentCard || !revealed) return [];
    if (isPractice) {
      const ratings: Rating[] = useSspMmc ? [3, 2, 1, 4] : [1, 2, 3, 4];
      return ratings.map((rating, i) => ({
        ...RATING_META[rating],
        rating,
        keyHint: String(i + 1),
        colorClass: `rate-${rating}`,
        intervalText: nextConsolidationsLeft(remaining, rating) ? '本轮回炉' : '本轮通过',
        persistenceAfter: null,
      }));
    }
    const rolloverHour = db.settings.dayRolloverHour;
    if (useSspMmc) {
      return previewSspMmcButtons({
        current: currentCard.fsrs,
        desiredRetention,
        personalFactor,
        isSameDayRepeat,
        allCardsForBalance: getStudyBalanceCards(db.decks, db.cards),
        now: new Date(),
        rolloverHour,
      });
    }
    return previewAllRatings(
      currentCard.fsrs,
      desiredRetention,
      new Date(),
      rolloverHour
    ).map((p) => ({
      rating: p.rating,
      keyHint: String(p.rating),
      label: p.label,
      sublabel: p.sublabel,
      intervalText: p.intervalText,
      persistenceAfter: computeMemoryPersistence(p.nextState),
      colorClass: `rate-${p.rating}`,
    }));
  }, [
    currentCard,
    revealed,
    useSspMmc,
    desiredRetention,
    personalFactor,
    isPractice,
    remaining,
    isSameDayRepeat,
    studyDay,
    db.decks,
    db.cards,
    db.settings.dayRolloverHour,
  ]);

  const handleReveal = useCallback(() => {
    if (!revealed && claimStep()) setRevealed(true);
  }, [revealed, claimStep]);

  const handleRate = useCallback(
    (rating: Rating) => {
      if (!currentCard || !currentItem || !revealed || !claimStep()) return;
      // A card may stay open across rollover, even after its answer was revealed.
      // Use the same clock reading for the decision, the schedule and the log.
      const ratedAt = new Date();
      const ratedDay = getStudyDayStart(ratedAt, db.settings.dayRolloverHour).getTime();
      const context = ratingContext(currentItem, ratedDay);
      const durationMs = Math.max(800, ratedAt.getTime() - cardStartedAt);
      const { updatedCard, logId, sameDayConsolidations } = onRateCard(
        currentCard,
        rating,
        durationMs,
        context.isRepeat,
        ratedAt,
        currentItem.practice
      );

      setCompletedCount((c) => c + 1);
      if (rating >= 3) setGoodOrEasyCount((c) => c + 1);

      const neededAfterThisStep = Math.max(
        nextConsolidationsLeft(context.remaining, rating),
        context.isRepeat ? 0 : sameDayConsolidations
      );

      // Mixed sessions have a scheduled prefix. Even a final repeat must
      // finish before the first optional card, including after an undo.
      const end = !currentItem.practice && practiceIds?.size
        ? queue.length - practiceIds.size
        : queue.length;
      const insertAt = neededAfterThisStep > 0
        ? activeQueueIndex(queue, masteredIds, index + 1, consolidationSpacing(rating), end)
        : null;
      // Undo runs in reverse order, so only the insertion made by this rating needs removing.
      setLastRating((previous) => ({
        previous,
        cardSnapshot: currentCard,
        queueIndex: index,
        insertedIndex: insertAt,
        logId,
        rating,
      }));
      if (insertAt !== null) {
        const nextQueueItem: SessionQueueItem = {
          card: updatedCard,
          consolidationsLeft: neededAfterThisStep,
          studyDay: ratedDay,
          repeat: true,
          practice: currentItem.practice,
        };
        setQueue((prev) => {
          const clone = [...prev];
          clone.splice(insertAt, 0, nextQueueItem);
          return clone;
        });
      }

      setNavDirection('forward');
      setCursor(index + 1);
      resetCardView();
    },
    [
      currentCard,
      currentItem,
      cardStartedAt,
      onRateCard,
      revealed,
      claimStep,
      db.settings.dayRolloverHour,
      practiceIds,
      index,
      queue,
      masteredIds,
      resetCardView,
    ]
  );

  const handleUndo = useCallback(() => {
    const last = lastRating;
    if (!last || !claimStep()) return;
    onUndoLastRating(last.cardSnapshot, last.logId);
    setLastRating(last.previous);
    const { insertedIndex } = last;
    if (insertedIndex !== null) {
      setQueue((prev) => {
        const restored = prev.slice();
        restored.splice(insertedIndex, 1);
        return restored;
      });
    }
    setNavDirection('back');
    setCursor(last.queueIndex);
    setCompletedCount((c) => Math.max(0, c - 1));
    if (last.rating >= 3) {
      setGoodOrEasyCount((c) => Math.max(0, c - 1));
    }
    resetCardView();
  }, [lastRating, onUndoLastRating, resetCardView, claimStep]);

  // Keyboard shortcuts: Space/Enter to reveal, 1..4 mapped to dock buttons left-to-right!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (closingRef.current) return;
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        targetEl?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (hasOpenOverlayRef.current) return;
        e.preventDefault();
        closeWithAnimation(true);
        return;
      }

      const isCtrlUndo =
        (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z';
      const isSingleKeyUndo =
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key.toLowerCase() === 'z' || e.key === 'Backspace');
      if (isCtrlUndo || isSingleKeyUndo) {
        if (lastRating) {
          e.preventDefault();
          if (!e.repeat) handleUndo();
        }
        return;
      }

      if (!currentCard || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if ((e.key === ' ' || e.key === 'Enter') && (!revealed || e.repeat)) {
        e.preventDefault();
        if (!e.repeat) handleReveal();
        return;
      }

      if (revealed && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        const btnIndex = Number(e.key) - 1;
        const targetBtn = dockButtons[btnIndex];
        if (targetBtn && !e.repeat) {
          handleRate(targetBtn.rating);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    lastRating,
    currentCard,
    revealed,
    dockButtons,
    handleReveal,
    handleRate,
    handleUndo,
    closeWithAnimation,
  ]);

  const handleCloseWithFocusSave = () => {
    closeWithAnimation(true);
  };

  const handleTextMouseUp = () => {
    if (!isActiveStep() || selectionDraftLockedRef.current) return;
    if (isLongPassage && frontProseRef.current && typeof window !== 'undefined') {
      const anchor = extractSelectionAnchorFromRoot(
        frontProseRef.current,
        window.getSelection()
      );
      if (anchor) {
        setActivePopoverHl(null);
        setSelectionAnchor(anchor);
        setSelectedQuote('');
        return;
      }
    }
    const selection = window.getSelection();
    if (isLongPassage || !selection?.rangeCount || selection.isCollapsed) return;
    const selected = cardMarkdownFromRange(selection.getRangeAt(0));
    if (!selected) onNotifyError?.(INCOMPLETE_CARD_SELECTION);
    setSelectedQuote(selected && selected.length >= 4 && selected.length <= 360 ? selected : '');
  };

  const toggleClozeKey = useCallback((key: string) => {
    if (!isActiveStep()) return;
    setRevealedClozeKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, [isActiveStep]);

  const openHighlight = useCallback((highlightId: string, rect: DOMRect) => {
    if (!isActiveStep() || selectionDraftLockedRef.current) return;
    setSelectionAnchor(null);
    setActivePopoverHl({ highlightId, rect });
  }, [isActiveStep]);

  // Empty or Completed Session Screen
  if (!currentCard) {
    const accuracy = completedCount > 0 ? Math.round((goodOrEasyCount / completedCount) * 100) : 0;
    const completedTitles: Record<StudySessionMode, string> = {
      smart: '今日抗遗忘规划与短时回炉巩固全部完成！',
      'review-only': '本轮到期复习与短时回炉巩固全部完成！',
      'new-only': '本轮新卡学习已完成',
      passage: '本轮长文精读已完成',
      starred: '本轮星标与难点强训已完成',
      cram: '本轮加练已完成',
    };
    const [title, description] = emptyMessage ?? [
      completedTitles[mode],
      mode === 'cram' || practiceIds?.size
        ? '加练评分已记录，不改变正式复习计划。'
        : '本轮学习已结束，复习安排已更新。',
    ];
    return (
      <div className={cn(overlayClass, isClosing && 'is-closing')}>
        <header className={topbarClass}>
          <Button type="button" variant="ghost" onClick={handleCloseWithFocusSave}>
            <ArrowLeft />
            <span>返回主页</span>
          </Button>
          <span className="truncate text-sm font-bold">{deckTitle}</span>
          {lastRating ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="study-session-undo-btn"
              onClick={handleUndo}
              title="撤回上一题评分 (Z / Backspace / Ctrl+Z)"
            >
              <RotateCcw />
              <span>撤回</span>
              {db.settings.showKeyboardHints && (
                <kbd className="rounded border bg-muted/80 px-1 py-px font-mono text-[10.5px] font-semibold text-muted-foreground">
                  Z
                </kbd>
              )}
            </Button>
          ) : (
            <div className="w-20 shrink-0" aria-hidden />
          )}
        </header>

        <div className="grid flex-1 place-items-center overflow-y-auto px-4 py-8 sm:px-8">
          <Card className="completion-pop hero-glow w-full max-w-[540px] gap-0 px-6 py-10 text-center shadow-float sm:px-9">
            <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-primary/10 text-primary">
              <CheckCircle2 className="size-[34px]" />
            </div>
            <h2 className="mb-2 text-2xl font-extrabold tracking-tight">
              {title}
            </h2>
            <p className="mb-6 text-sm leading-relaxed text-muted-foreground">{description}</p>

            {completedCount > 0 && (
              <div className="stagger-children mb-4 grid grid-cols-3 gap-3">
                <div className="rounded-xl border bg-subtle px-2 py-4">
                  <div className="text-2xl font-bold tabular-nums text-primary">
                    {completedCount}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">本轮完成交互</div>
                </div>
                <div className="rounded-xl border bg-subtle px-2 py-4">
                  <div className="text-2xl font-bold tabular-nums">{accuracy}%</div>
                  <div className="mt-1 text-xs text-muted-foreground">认识提取率</div>
                </div>
                <div className="rounded-xl border bg-subtle px-2 py-4">
                  <div className="text-2xl font-bold tabular-nums">
                    <SessionTimer startedAt={sessionStartedAt} />
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">专注学习时长</div>
                </div>
              </div>
            )}
            <Button
              type="button"
              size="xl"
              className="w-full"
              onClick={handleCloseWithFocusSave}
            >
              完成并返回看板
            </Button>
          </Card>
        </div>
      </div>
    );
  }

  const progressPct = Math.floor((graduatedCount * 100) / totalUniqueCards);
  const stageWidth = !isLongPassage
    ? 'max-w-[860px]'
    : rightPanelWidth > 460
    ? 'max-w-[min(96vw,1860px)]'
    : db.settings.readerWidth === 'wide'
    ? 'max-w-[1620px]'
    : 'max-w-[1500px]';

  const cardPersistence = computeMemoryPersistence(currentCard.fsrs);
  const cardHalflife = getCardHalflife(currentCard.fsrs);
  const dLevel = toDhpDifficulty(currentCard.fsrs.difficulty);
  const sspOptimal =
    cardHalflife > 0
      ? lookupSspOptimalSchedule(cardHalflife, dLevel, (desiredRetention - 0.9) * 0.6)
      : null;

  const toggleMaskId = (maskId: string) => {
    if (!isActiveStep()) return;
    setRevealedMaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(maskId)) next.delete(maskId);
      else next.add(maskId);
      return next;
    });
  };

  const handleSelectChoice = (optId: string) => {
    if (revealed ? !isActiveStep() : !claimStep()) return;
    setSelectedChoiceIds((prev) => {
      const next = new Set(prev);
      if (next.has(optId)) next.delete(optId);
      else next.add(optId);
      return next;
    });
    setRevealed(true);
  };

  const renderCardBody = () => (
    <div onMouseUp={handleTextMouseUp}>
      {/* Same-Day Short-Term Consolidation Notice Banner */}
      {isSameDayRepeat && (
        <div className="mb-3.5 flex items-center gap-2 rounded-lg border border-hard/20 bg-hard-soft px-3 py-2 text-[12.5px] font-semibold text-hard">
          <Repeat className="size-3.5 shrink-0" />
          <span>
            {currentItem?.practice
              ? '加练 · 不改变正式复习计划'
              : '当日短时回炉巩固'}
            {remaining > 0 && `（还需答出 ${remaining} 次「认识」）`}
          </span>
        </div>
      )}

      {/* Card Header Meta */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2.5 border-b pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="soft">
            {currentCard.cardType === 'passage'
              ? 'README / 长文精读卡'
              : currentCard.cardType === 'cloze'
              ? '填空挖空卡'
              : currentCard.cardType === 'choice'
              ? '选择辨析卡'
              : currentCard.cardType === 'occlusion'
              ? '图片遮罩卡'
              : '核心问答卡'}
          </Badge>
          <span className="text-[12.5px] text-muted-foreground">
            {deck?.name || deckTitle}
          </span>
          {currentCard.tags.map((t) => (
            <Badge
              key={t}
              variant="secondary"
              className="rounded-md bg-subtle font-normal text-muted-foreground"
            >
              #{t}
            </Badge>
          ))}
        </div>

        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground tabular-nums">
          <span>记忆持久度 {cardPersistence}%</span>
          {cardHalflife > 0 && sspOptimal && (
            <span>
              半衰期 h={cardHalflife.toFixed(1)}d · 临界点{' '}
              {Math.round(sspOptimal.optimalRetention * 100)}%
            </span>
          )}
        </div>
      </div>

      {/* Main Rich Content */}
      <RichContent
        markdown={currentCard.front}
        renderedHtml={parsedFront.html}
        revealAllCloze={revealed}
        revealedClozeKeys={revealedClozeKeys}
        onToggleClozeKey={toggleClozeKey}
        highlights={isLongPassage ? sharedHighlights : undefined}
        hideHighlights={hideHighlights}
        onClickHighlight={isLongPassage ? openHighlight : undefined}
        proseRef={frontProseRef}
      />

      {/* Image Occlusion Interactive Stage */}
      {currentCard.cardType === 'occlusion' && currentCard.imageDataUrl && (
        <div className="mt-[18px] flex justify-center">
          <div className="relative w-fit max-w-full overflow-hidden rounded-xl border bg-subtle shadow-card">
            <img
              className="block h-auto max-w-full select-none"
              src={currentCard.imageDataUrl}
              alt={currentCard.title || '遮罩学习图'}
            />
            {(currentCard.masks || []).map((mask, mIdx) => {
              const isShown = revealed || revealedMaskIds.has(mask.id);
              return (
                <button
                  key={mask.id}
                  type="button"
                  className={`occlusion-mask-box ${
                    isShown ? 'is-revealed' : 'is-hidden'
                  }`}
                  style={{
                    left: `${mask.x * 100}%`,
                    top: `${mask.y * 100}%`,
                    width: `${mask.width * 100}%`,
                    height: `${mask.height * 100}%`,
                  }}
                  onClick={() => toggleMaskId(mask.id)}
                  title={isShown ? mask.label : '点击单独揭开此区域遮罩'}
                >
                  {!isShown && <span>遮罩 #{mIdx + 1} · 点击查看</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Multiple Choice Options */}
      {currentCard.cardType === 'choice' && currentCard.options && (
        <div className="mt-5 flex flex-col gap-2.5">
          {currentCard.options.map((opt) => {
            const picked = selectedChoiceIds.has(opt.id);
            let state: 'idle' | 'selected' | 'correct' | 'wrong' = 'idle';
            if (revealed) {
              if (opt.isCorrect) state = 'correct';
              else if (picked && !opt.isCorrect) state = 'wrong';
            } else if (picked) {
              state = 'selected';
            }
            return (
              <button
                key={opt.id}
                type="button"
                className={cn(
                  'flex w-full items-start gap-3 rounded-xl border bg-card p-3.5 text-left shadow-xs transition-[background-color,border-color,transform] duration-150 outline-none hover:border-primary/35 hover:bg-subtle focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.995]',
                  state === 'selected' && 'border-primary bg-primary/10 hover:bg-primary/10',
                  state === 'correct' &&
                    'choice-correct border-good bg-good-soft hover:border-good hover:bg-good-soft',
                  state === 'wrong' &&
                    'choice-wrong border-again bg-again-soft hover:border-again hover:bg-again-soft'
                )}
                onClick={() => handleSelectChoice(opt.id)}
              >
                <span
                  className={cn(
                    'grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-sm font-bold text-muted-foreground',
                    state === 'selected' && 'bg-primary text-primary-foreground',
                    state === 'correct' && 'bg-good text-white',
                    state === 'wrong' && 'bg-again text-white'
                  )}
                >
                  {opt.label}
                </span>
                <div className="min-w-0 flex-1">
                  <RichContent markdown={opt.text} revealAllCloze={true} />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Self-Check Checkpoints for Long-Form Passage Cards */}
      {currentCard.checkpoints && currentCard.checkpoints.length > 0 && (
        <div className="mt-6 rounded-xl border bg-subtle px-[18px] py-4">
          <div className="mb-2.5 text-[13px] font-bold">
            精读自检通关核对表（确认掌握后揭晓总结评分）
          </div>
          <div className="flex flex-col gap-2.5">
            {currentCard.checkpoints.map((cp, idx) => {
              const checkpointId = `checkpoint-${currentCard.id}-${idx}`;
              return (
                <div key={idx} className="flex items-center gap-2.5">
                  <Checkbox
                    id={checkpointId}
                    checked={checkedChecks.has(idx)}
                    onCheckedChange={() => {
                      if (!isActiveStep()) return;
                      setCheckedChecks((prev) => {
                        const next = new Set(prev);
                        if (next.has(idx)) next.delete(idx);
                        else next.add(idx);
                        return next;
                      });
                    }}
                  />
                  <Label
                    htmlFor={checkpointId}
                    className={cn(
                      'cursor-pointer text-[13.5px] leading-snug font-normal',
                      checkedChecks.has(idx) && 'text-muted-foreground line-through'
                    )}
                  >
                    {cp}
                  </Label>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Selection-to-Flashcard Quick Action Bar (for compact non-passage cards) */}
      {!isLongPassage && selectedQuote && (
        <div className="mt-4 flex animate-pop-in items-center justify-between gap-3 rounded-xl border border-primary/35 bg-primary/10 px-3.5 py-2.5">
          <span className="min-w-0 truncate text-[12.5px] text-brand-ink">
            已划选：「{selectedQuote}」
          </span>
          <Button
            type="button"
            size="sm"
            className="shrink-0 text-xs"
            onClick={() => {
              onQuickExtractCard({
                deckId: currentCard.deckId,
                selectedText: selectedQuote,
                sourceTitle: currentCard.title || deckTitle,
              });
              setSelectedQuote('');
            }}
          >
            <Sparkles className="size-3.5" />
            <span>一键提炼为独立挖空闪卡</span>
          </Button>
        </div>
      )}

      {/* Answer Line & Back Analysis */}
      {revealed && (currentCard.back || currentCard.mnemonic) && (
        <div className="reveal-enter">
          <div className="dmplan-answer-divider">答案解析与核心提炼</div>
          {currentCard.back && (
            <RichContent markdown={currentCard.back} revealAllCloze={true} />
          )}
          {currentCard.mnemonic && (
            <div className="dmplan-callout dmplan-callout-tip mt-4">
              <div className="dmplan-callout-title">巧记助记 · MNEMONIC</div>
              <div className="text-sm">{currentCard.mnemonic}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className={cn(overlayClass, isClosing && 'is-closing')}>
      <header className={topbarClass}>
        <div className="flex min-w-0 items-center gap-2 sm:gap-3.5">
          <Button
            type="button"
            variant="ghost"
            onClick={handleCloseWithFocusSave}
            title="退出本轮学习 (Esc)"
          >
            <ArrowLeft />
            <span>退出</span>
          </Button>

          <Progress
            value={progressPct}
            data-testid="study-session-progress-bar"
            aria-label="本轮通关进度"
            aria-valuenow={progressPct}
            title={`已通关进度 ${progressPct}%（${graduatedCount} / ${totalUniqueCards}）`}
            className="hidden h-1.5 w-28 bg-muted sm:block md:w-44"
          />
          <span className="text-[13px] font-semibold whitespace-nowrap text-muted-foreground tabular-nums">
            <span className="mr-1.5 hidden font-normal lg:inline">本轮通关</span>
            <span data-testid="study-session-progress-count">
              {graduatedCount} / {totalUniqueCards}
            </span>
          </span>
          {pendingConsolidationCount > 0 && (
            <Badge
              variant="secondary"
              data-testid="study-session-consolidating-badge"
              title="点击忘记或模糊的卡片已排入本轮后续短时回炉巩固，通关后计入完成进度"
              className="border border-hard/25 bg-hard-soft px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap text-hard tabular-nums"
            >
              待回炉 {pendingConsolidationCount}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          {pomodoro?.isActiveSession && (
            <Badge
              variant="soft"
              data-testid="study-pomodoro-badge"
              className="h-8 gap-1.5 border border-primary/30 px-2.5 text-[12.5px] font-semibold tabular-nums"
              title="番茄钟后台持续倒计时中"
            >
              <span
                className={
                  pomodoro.running
                    ? 'size-2 animate-pulse rounded-full bg-primary'
                    : 'size-2 rounded-full bg-amber-500'
                }
              />
              <span>
                番茄 {formatTimer(pomodoro.secondsLeft)}
              </span>
            </Badge>
          )}
          <Badge
            variant="secondary"
            className="h-8 gap-1.5 bg-subtle px-3 text-[13px] font-medium text-muted-foreground tabular-nums [&>svg]:size-3.5"
          >
            <Timer className="text-primary" />
            <SessionTimer startedAt={sessionStartedAt} />
          </Badge>

          <Separator orientation="vertical" className="mx-1 hidden sm:block data-[orientation=vertical]:h-5" />

          {isLongPassage && rightSidebarCollapsed && (
            <Button
              type="button"
              variant="soft"
              size="sm"
              data-testid="session-reopen-right-panel-btn"
              onClick={() => setRightSidebarCollapsed(false)}
              title="展开右侧粘性笔记与批注栏"
            >
              <PanelRightOpen className="size-4" />
              <span className="hidden sm:inline">展开笔记栏</span>
            </Button>
          )}

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              setForceReaderLayout((prev) =>
                prev === null ? !isLongPassage : !prev
              )
            }
            title="在紧凑闪卡与宽屏 README 文档阅读版式之间切换"
          >
            <Columns2 />
            <span className="hidden md:inline">
              {isLongPassage ? '宽屏精读版式' : '紧凑闪卡版式'}
            </span>
          </Button>

          <Button
            key={lastRating?.logId ?? 'no-rating'}
            type="button"
            variant="ghost"
            size="sm"
            data-testid="study-session-undo-btn"
            disabled={!lastRating}
            onClick={handleUndo}
            title="撤回上一题评分 (Z / Backspace / Ctrl+Z)"
          >
            <RotateCcw />
            <span className="hidden sm:inline">撤回</span>
            {db.settings.showKeyboardHints && (
              <kbd className="hidden rounded border bg-muted/80 px-1 py-px font-mono text-[10.5px] font-semibold text-muted-foreground sm:inline-block">
                Z
              </kbd>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => onToggleStar(currentCard.id)}
            title="星标重点"
          >
            <Star
              className={cn(
                currentCard.starred && 'fill-amber-500 text-amber-500'
              )}
            />
          </Button>

          <Button
            key={`master-${index}-${currentCard.id}`}
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              if (!claimStep()) return;
              const targetId = currentCard.id;
              onMasterCard(targetId);
              setMasteredIds((ids) => new Set(ids).add(targetId));
              setNavDirection('forward');
              setCursor(index + 1);
              resetCardView();
            }}
            title="彻底标熟（记忆持久度置为 100%，永久不再排入复习）"
          >
            <CheckCheck />
            <span className="hidden sm:inline">标熟</span>
          </Button>
        </div>
      </header>

      <main
        className="flex-1 overflow-y-auto px-3 py-5 sm:px-6 sm:py-6"
        ref={stageRef}
      >
        {isLongPassage ? (
          <div
            ref={splitRowRef}
            key={`card-${index}-${currentCard.id}`}
            data-testid="session-passage-split-row"
            className={cn(
              'mx-auto flex w-full flex-col items-stretch gap-4 lg:flex-row lg:items-start lg:gap-0',
              stageWidth
            )}
          >
            {/* Left Column: Long-Form Article Stream (scrolls freely down <main>) */}
            <Card
              className={cn(
                'study-card-enter min-w-0 flex-1 gap-0 px-5 py-7 shadow-card sm:px-11 sm:py-9',
                navDirection === 'back' && 'is-back'
              )}
            >
              {renderCardBody()}
            </Card>

            {/* Right Sticky 3-in-1 Companion Panel with Left-Docked Width Handle (sticks & resizes 1-to-1 with Note panel!) */}
            {!rightSidebarCollapsed && (
              <Card
                ref={rightPanelCardRef}
                data-testid="session-right-sticky-panel"
                style={
                  {
                    '--session-right-w': `${rightPanelWidth}px`,
                    '--session-right-h': `${rightPanelHeight}px`,
                  } as React.CSSProperties
                }
                className={cn(
                  'relative flex w-full shrink-0 flex-col gap-3 p-4 shadow-card lg:ml-3.5 lg:h-[var(--session-right-h)] lg:w-[var(--session-right-w)]',
                  rightPanelHeight <= 760 && 'lg:sticky lg:top-0'
                )}
              >
                <PassageResizableHandle
                  docked
                  isDragging={isResizingRight}
                  onMouseDown={(e) => startResizeRight(e, splitRowRef.current)}
                  onDoubleClick={resetRightWidth}
                />
                  {/* Sticky Companion Top Tab Bar */}
                  <div className="flex shrink-0 items-center justify-between gap-1.5">
                    <div className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-muted/80 p-1 text-xs">
                      <button
                        type="button"
                        data-testid="session-tab-note"
                        onClick={() => setSessionRightTab('note')}
                        className={cn(
                          'inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-semibold transition-all',
                          sessionRightTab === 'note'
                            ? 'bg-card text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <FileText className="size-3.5 text-primary" />
                        <span>笔记</span>
                        {Boolean(sharedPassageNote.trim()) && (
                          <span className="size-1.5 rounded-full bg-primary" />
                        )}
                      </button>

                      <button
                        type="button"
                        data-testid="session-tab-highlights"
                        onClick={() => setSessionRightTab('highlights')}
                        className={cn(
                          'inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-semibold transition-all tabular-nums',
                          sessionRightTab === 'highlights'
                            ? 'bg-card text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <Highlighter className="size-3.5 text-primary" />
                        <span>批注</span>
                        {sharedHighlights.length > 0 && (
                          <span className="rounded-full bg-primary/14 px-1.5 text-[10.5px] text-primary">
                            {sharedHighlights.length}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        data-testid="session-tab-toc"
                        onClick={() => setSessionRightTab('toc')}
                        className={cn(
                          'inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-semibold transition-all',
                          sessionRightTab === 'toc'
                            ? 'bg-card text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <ListTree className="size-3.5 text-primary" />
                        <span>大纲</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      data-testid="session-collapse-right-panel-btn"
                      onClick={() => setRightSidebarCollapsed(true)}
                      title="收起右侧笔记栏，全宽沉浸阅读"
                      className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <PanelRightClose className="size-4" />
                    </button>
                  </div>

                  {/* Independent Scrollable Tab Body (overscroll-contain prevents stealing scroll from article) */}
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pr-0.5">
                    {sessionRightTab === 'note' && (
                      <div
                        data-testid="session-passage-note-panel"
                        className="flex min-h-0 flex-1 flex-col gap-2.5 animate-fade-in"
                      >
                        {!revealed &&
                        !peekNoteBeforeReveal &&
                        !editingSessionNote &&
                        Boolean(sharedPassageNote.trim()) ? (
                          <div
                            data-testid="session-note-spoiler-guard"
                            className="flex flex-col gap-3 rounded-xl border border-dashed border-primary/35 bg-primary/[0.05] p-4 text-xs"
                          >
                            <div className="flex items-start gap-2">
                              <FileText className="mt-0.5 size-4 shrink-0 text-primary" />
                              <div className="leading-relaxed">
                                <div className="font-bold text-foreground">
                                  已记录本节随章推导笔记
                                </div>
                                <div className="mt-0.5 text-muted-foreground">
                                  未揭晓前默认折叠防剧透；按下方 Space 揭晓答案后将自动展开，也可立即提前查看或追记。
                                </div>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                data-testid="session-peek-note-btn"
                                onClick={() => setPeekNoteBeforeReveal(true)}
                              >
                                <Eye className="size-3" />
                                <span>提前展开查看</span>
                              </Button>
                              <Button
                                type="button"
                                size="xs"
                                data-testid="session-edit-note-btn"
                                onClick={() => setEditingSessionNote(true)}
                              >
                                <PenLine className="size-3" />
                                <span>直接写 / 追记笔记</span>
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div
                            data-testid="session-note-revealed-body"
                            className="flex min-h-0 flex-1 flex-col gap-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5 px-0.5">
                              <span className="truncate text-[11.5px] text-muted-foreground">
                                {linkedSectionInfo
                                  ? `双向同步：《${linkedSectionInfo.doc.title}》`
                                  : '当前长文卡专属随章笔记'}
                              </span>
                              {Boolean(sharedPassageNote.trim()) && (
                                <Button
                                  type="button"
                                  variant={editingSessionNote ? 'soft' : 'outline'}
                                  size="xs"
                                  data-testid="session-edit-note-btn"
                                  onClick={() => setEditingSessionNote((v) => !v)}
                                >
                                  <PenLine className="size-3" />
                                  <span>
                                    {editingSessionNote ? '完成预览' : '编辑 / 追记笔记'}
                                  </span>
                                </Button>
                              )}
                            </div>

                            {editingSessionNote || !sharedPassageNote.trim() ? (
                              <PassageNoteEditor
                                targetKey={`session::${currentCard.id}`}
                                value={sharedPassageNote}
                                onChange={(nextNote) => {
                                  if (onUpdatePassageNote) {
                                    onUpdatePassageNote({
                                      card: currentCard,
                                      note: nextNote,
                                    });
                                  } else {
                                    setLocalFallbackNotes((prev) => ({
                                      ...prev,
                                      [currentCard.id]: nextNote,
                                    }));
                                  }
                                }}
                                minRows={10}
                                fillHeight={true}
                                allowSplitPreview={true}
                                onNotifyError={onNotifyError}
                                testIdPrefix="session-passage-note"
                              />
                            ) : (
                              <div className="rounded-xl border bg-subtle/45 px-3.5 py-3">
                                <RichContent
                                  markdown={sharedPassageNote}
                                  revealAllCloze={true}
                                  className="text-[13.5px]"
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {sessionRightTab === 'highlights' && (
                      <div className="flex flex-col gap-2.5 animate-fade-in">
                        <div className="flex items-center justify-between gap-1.5 px-0.5">
                          <span className="text-xs font-semibold text-muted-foreground">
                            点击卡片定位左文对应句子
                          </span>
                          {sharedHighlights.length > 0 && (
                            <button
                              type="button"
                              data-testid="session-toggle-hide-hl-btn"
                              onClick={() => setHideHighlights((v) => !v)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                              title={
                                hideHighlights
                                  ? '恢复显示正文荧光划线'
                                  : '临时隐藏荧光划线做无提示自测'
                              }
                            >
                              {hideHighlights ? (
                                <>
                                  <Eye className="size-3" />
                                  <span>显划线</span>
                                </>
                              ) : (
                                <>
                                  <EyeOff className="size-3" />
                                  <span>隐划线</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        {sharedHighlights.length === 0 ? (
                          <div className="rounded-xl border border-dashed bg-subtle p-4 text-center text-xs leading-relaxed text-muted-foreground">
                            在左侧长文中划选任意词句，即可浮出 4 色荧光笔、想法批注或一键转闪卡。
                          </div>
                        ) : (
                          <div className="flex flex-col gap-2">
                            {sharedHighlights.map((hl) => {
                              const borderColor =
                                hl.color === 'amber'
                                  ? 'border-l-amber-500'
                                  : hl.color === 'sky'
                                  ? 'border-l-sky-500'
                                  : hl.color === 'rose'
                                  ? 'border-l-rose-500'
                                  : 'border-l-emerald-500';
                              return (
                                <div
                                  key={hl.id}
                                  onClick={() => {
                                    setHideHighlights(false);
                                    if (frontProseRef.current) {
                                      scrollAndPulseHighlight(
                                        frontProseRef.current,
                                        hl.id
                                      );
                                    }
                                  }}
                                  className={cn(
                                    'group/shl cursor-pointer rounded-lg border border-l-[3.5px] bg-subtle/80 px-3 py-2 text-xs transition-colors hover:bg-subtle',
                                    borderColor
                                  )}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="line-clamp-3 leading-snug text-foreground/95">
                                      “{hl.quote}”
                                    </div>
                                    <button
                                      type="button"
                                      aria-label="删除划线"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (onDeletePassageHighlight) {
                                          onDeletePassageHighlight({
                                            card: currentCard,
                                            highlightId: hl.id,
                                          });
                                        } else {
                                          setLocalFallbackHighlights((prev) => ({
                                            ...prev,
                                            [currentCard.id]: sharedHighlights.filter(
                                              (h) => h.id !== hl.id
                                            ),
                                          }));
                                        }
                                      }}
                                      className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground group-hover/shl:inline-flex hover:bg-again-soft hover:text-again"
                                    >
                                      <Trash2 className="size-3" />
                                    </button>
                                  </div>
                                  {hl.note && (
                                    <div className="mt-1.5 rounded-md bg-card/85 px-2 py-1 text-[11.5px] text-muted-foreground">
                                      <RichContent
                                        markdown={hl.note}
                                        revealAllCloze={true}
                                        className="text-xs"
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {sessionRightTab === 'toc' && (
                      <div className="flex flex-col gap-2.5 animate-fade-in">
                        <div className="flex items-center gap-1.5 px-0.5 text-xs font-bold text-brand-ink">
                          <BookOpen className="size-3.5" />
                          <span>章节大纲 · README 导读</span>
                        </div>

                        {parsedFront.toc.length === 0 ? (
                          <div className="rounded-xl border border-dashed bg-subtle p-4 text-center text-xs leading-relaxed text-muted-foreground">
                            当前段落无多级子标题。
                          </div>
                        ) : (
                          <nav className="flex flex-col gap-0.5">
                            {parsedFront.toc.map((item) => (
                              <a
                                key={item.id}
                                href={`#${item.id}`}
                                onClick={(e) => {
                                  e.preventDefault();
                                  document
                                    .getElementById(item.id)
                                    ?.scrollIntoView({
                                      behavior: 'smooth',
                                      block: 'start',
                                    });
                                }}
                                className="rounded-md py-1 pr-1.5 text-[12.5px] leading-snug text-muted-foreground no-underline transition-colors hover:bg-muted hover:text-foreground"
                                style={{ paddingLeft: `${(item.level - 1) * 10 + 6}px` }}
                              >
                                · {item.text}
                              </a>
                            ))}
                          </nav>
                        )}

                        {parsedFront.clozes.length > 0 && (
                          <>
                            <Separator />
                            <div className="text-xs leading-relaxed text-muted-foreground">
                              包含{' '}
                              <strong className="text-foreground">
                                {parsedFront.clozes.length}
                              </strong>{' '}
                              处交互挖空，可逐个点击自测或按空格全部揭晓。
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  <PassageBottomResizeHandle
                    isDragging={isResizingRightHeight}
                    testId="session-note-height-handle"
                    onMouseDown={(e) =>
                      startResizeRightHeight(e, rightPanelCardRef.current)
                    }
                    onDoubleClick={resetRightHeight}
                  />
                </Card>
            )}
          </div>
        ) : (
          <Card
            key={`card-${index}-${currentCard.id}`}
            className={cn(
              'study-card-enter mx-auto w-full gap-0 px-5 py-7 shadow-card sm:px-10 sm:py-9',
              stageWidth,
              navDirection === 'back' && 'is-back'
            )}
          >
            {renderCardBody()}
          </Card>
        )}
      </main>

      {/* Ergonomic Feedback Dock */}
      <footer className="flex shrink-0 justify-center border-t bg-card/85 px-3 py-3.5 backdrop-blur-md sm:px-6 sm:py-4">
        {!revealed ? (
          <Button
            key={`reveal-${index}`}
            type="button"
            size="xl"
            className="dock-enter w-full sm:w-auto sm:min-w-[280px]"
            onClick={handleReveal}
          >
            <Eye />
            <span>
              显示答案与解析{db.settings.showKeyboardHints ? ' (Space)' : ''}
            </span>
          </Button>
        ) : (
          <div
            className="grid w-full max-w-[860px] grid-cols-2 gap-2.5 sm:grid-cols-4"
            key={`rate-${index}`}
          >
            {dockButtons.map((btn, btnIdx) => (
              <button
                key={`${btn.rating}-${btn.keyHint}`}
                type="button"
                className={cn(
                  'rating-btn flex flex-col items-center gap-0.5 rounded-xl border px-3 py-2.5 text-center shadow-xs transition-[transform,border-color,box-shadow] duration-150 outline-none hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-[3px] active:translate-y-0 active:scale-[0.98]',
                  btn.colorClass,
                  ratingToneClass[btn.colorClass] ?? 'bg-card text-foreground'
                )}
                style={{ animationDelay: `${btnIdx * 45}ms` }}
                onClick={() => handleRate(btn.rating)}
                title={`${btn.label}：${btn.sublabel}`}
              >
                <span className="text-xs font-semibold tabular-nums opacity-85">
                  {btn.intervalText}
                </span>
                <span className="text-base leading-tight font-bold">{btn.label}</span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {db.settings.showKeyboardHints ? `键 ${btn.keyHint} · ` : ''}
                  {isPractice ? '仅加练' : `持久度 ${btn.persistenceAfter}%`}
                </span>
              </button>
            ))}
          </div>
        )}
      </footer>

      {/* Shared Selection Floating Toolbar & Click-on-Highlight Popover in Long-Passage Review */}
      {isLongPassage && (
        <>
          <SelectionFloatingToolbar
            selection={selectionAnchor}
            onCreateHighlight={({ color, note, makeCloze }) => {
              if (!selectionAnchor) return;
              if (makeCloze && !selectionAnchor.cardMarkdown) {
                onNotifyError?.(INCOMPLETE_CARD_SELECTION);
                return;
              }
              if (onAddPassageHighlight) {
                onAddPassageHighlight({
                  card: currentCard,
                  quote: selectionAnchor.quote,
                  cardMarkdown: makeCloze ? selectionAnchor.cardMarkdown ?? undefined : undefined,
                  color,
                  note,
                  prefix: selectionAnchor.prefix,
                  suffix: selectionAnchor.suffix,
                  mathAnchor: selectionAnchor.mathAnchor,
                  makeCloze,
                });
              } else {
                const newHl: PassageHighlight = {
                  id: `hl_sess_${Date.now().toString(36)}`,
                  quote: selectionAnchor.quote,
                  note,
                  color,
                  prefix: selectionAnchor.prefix,
                  suffix: selectionAnchor.suffix,
                  mathAnchor: selectionAnchor.mathAnchor,
                };
                setLocalFallbackHighlights((prev) => ({
                  ...prev,
                  [currentCard.id]: [...sharedHighlights, newHl],
                }));
                if (makeCloze && selectionAnchor.cardMarkdown) {
                  onQuickExtractCard({
                    deckId: currentCard.deckId,
                    selectedText: selectionAnchor.cardMarkdown,
                    sourceTitle: currentCard.title || deckTitle,
                  });
                }
              }
              setSelectionAnchor(null);
              try {
                window.getSelection()?.removeAllRanges();
              } catch {
                // Ignore in synthetic test environments
              }
            }}
            onDismiss={() => setSelectionAnchor(null)}
            onDraftLockChange={(locked) => {
              selectionDraftLockedRef.current = locked;
            }}
          />

          <ActiveHighlightPopover
            highlight={
              activePopoverHl
                ? sharedHighlights.find((h) => h.id === activePopoverHl.highlightId) ||
                  null
                : null
            }
            anchorRect={activePopoverHl?.rect ?? null}
            onUpdateHighlight={(hlId, patch) => {
              if (onUpdatePassageHighlight) {
                onUpdatePassageHighlight({ card: currentCard, highlightId: hlId, patch });
              } else {
                setLocalFallbackHighlights((prev) => ({
                  ...prev,
                  [currentCard.id]: sharedHighlights.map((h) =>
                    h.id === hlId ? { ...h, ...patch } : h
                  ),
                }));
              }
            }}
            onDeleteHighlight={(hlId) => {
              if (onDeletePassageHighlight) {
                onDeletePassageHighlight({ card: currentCard, highlightId: hlId });
              } else {
                setLocalFallbackHighlights((prev) => ({
                  ...prev,
                  [currentCard.id]: sharedHighlights.filter((h) => h.id !== hlId),
                }));
              }
            }}
            onConvertToCloze={(hl) => {
              const selectedText = cardMarkdownFromHighlight(frontProseRef.current, hl.id);
              if (!selectedText) {
                onNotifyError?.(INCOMPLETE_CARD_SELECTION);
                return;
              }
              onQuickExtractCard({
                deckId: currentCard.deckId,
                selectedText,
                sourceTitle: currentCard.title || deckTitle,
              });
            }}
            onClose={() => setActivePopoverHl(null)}
          />
        </>
      )}
    </div>
  );
};
