import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCheck,
  CheckCircle2,
  Columns2,
  Eye,
  Repeat,
  RotateCcw,
  Sparkles,
  Star,
  Timer,
} from 'lucide-react';
import {
  DMplanDatabase,
  Rating,
  StudyCard,
  StudySessionMode,
} from '../types/models';
import { previewAllRatings } from '../core/fsrs';
import {
  computeMemoryPersistence,
  estimatePersonalMemoryFactor,
  getCardHalflife,
  getTodayFirstReviewedCardIds,
  lookupSspOptimalSchedule,
  previewSspMmcButtons,
  toDhpDifficulty,
} from '../core/sspMmc';
import { renderRichMarkdown } from '../core/markdown';
import { RichContent } from './RichContent';

interface SessionQueueItem {
  card: StudyCard;
  consolidationsLeft: number;
  seenInThisSession: boolean;
}

interface UndoSnapshot {
  cardSnapshot: StudyCard;
  queueIndex: number;
  queueSnapshot: SessionQueueItem[];
  logId: string;
  rating: Rating;
}

interface StudySessionModalProps {
  db: DMplanDatabase;
  initialQueue: StudyCard[];
  mode: StudySessionMode;
  deckTitle: string;
  onRateCard: (
    card: StudyCard,
    rating: Rating,
    durationMs: number,
    isSameDayRepeat: boolean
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
  onRecordFocusMinutes: (minutes: number) => void;
  onClose: () => void;
}

export const StudySessionModal: React.FC<StudySessionModalProps> = ({
  db,
  initialQueue,
  mode,
  deckTitle,
  onRateCard,
  onUndoLastRating,
  onToggleStar,
  onMasterCard,
  onQuickExtractCard,
  onRecordFocusMinutes,
  onClose,
}) => {
  const preReviewedIdsAtStart = useMemo(
    () => getTodayFirstReviewedCardIds(db.reviewLogs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [queue, setQueue] = useState<SessionQueueItem[]>(() =>
    initialQueue.map((card) => ({
      card,
      consolidationsLeft: 0,
      seenInThisSession: preReviewedIdsAtStart.has(card.id) || mode === 'cram',
    }))
  );
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [revealedClozeKeys, setRevealedClozeKeys] = useState<Set<string>>(new Set());
  const [revealedMaskIds, setRevealedMaskIds] = useState<Set<string>>(new Set());
  const [selectedChoiceIds, setSelectedChoiceIds] = useState<Set<string>>(new Set());
  const [checkedChecks, setCheckedChecks] = useState<Set<number>>(new Set());
  const [forceReaderLayout, setForceReaderLayout] = useState<boolean | null>(null);
  const [selectedQuote, setSelectedQuote] = useState('');

  const [cardStartedAt, setCardStartedAt] = useState<number>(() => Date.now());
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const sessionSecondsRef = useRef(0);
  const [completedCount, setCompletedCount] = useState(0);
  const [goodOrEasyCount, setGoodOrEasyCount] = useState(0);
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [navDirection, setNavDirection] = useState<'forward' | 'back'>('forward');
  const [isClosing, setIsClosing] = useState(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);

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
        const elapsed = sessionSecondsRef.current;
        if (elapsed >= 60) {
          onRecordFocusMinutes(Math.round(elapsed / 60));
        }
      }
      setIsClosing(true);
      closeTimerRef.current = window.setTimeout(onClose, 190);
    },
    [onClose, onRecordFocusMinutes]
  );

  // Each new card starts at the top of the stage
  useEffect(() => {
    const el = stageRef.current;
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ top: 0 });
  }, [index]);

  const currentItem = queue[index] || null;
  const currentCard = currentItem?.card || null;
  const useSspMmc = (db.settings.schedulerAlgorithm || 'ssp-mmc') === 'ssp-mmc';
  const personalFactor = useMemo(
    () => estimatePersonalMemoryFactor(db.reviewLogs),
    [db.reviewLogs]
  );

  // Live session timer
  useEffect(() => {
    const id = window.setInterval(() => {
      setSessionSeconds((s) => {
        const next = s + 1;
        sessionSecondsRef.current = next;
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const resetCardView = useCallback(() => {
    setRevealed(false);
    setRevealedClozeKeys(new Set());
    setRevealedMaskIds(new Set());
    setSelectedChoiceIds(new Set());
    setCheckedChecks(new Set());
    setSelectedQuote('');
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

  const parsedFront = useMemo(
    () =>
      currentCard
        ? renderRichMarkdown(currentCard.front, {
            revealAllCloze: revealed,
            revealedClozeKeys,
          })
        : { html: '', toc: [], clozes: [] },
    [currentCard, revealed, revealedClozeKeys]
  );

  const deck = currentCard
    ? db.decks.find((d) => d.id === currentCard.deckId)
    : undefined;
  const desiredRetention = deck?.desiredRetention ?? 0.9;
  const isSameDayRepeat = Boolean(currentItem?.seenInThisSession);

  // Button previews: Left-to-Right (认识 · 模糊 · 忘记 · 熟知) vs FSRS
  const dockButtons = useMemo(() => {
    if (!currentCard) return [];
    if (useSspMmc) {
      return previewSspMmcButtons({
        current: currentCard.fsrs,
        desiredRetention,
        personalFactor,
        isSameDayRepeat,
        now: new Date(),
      });
    }
    return previewAllRatings(currentCard.fsrs, desiredRetention, new Date()).map(
      (p) => ({
        rating: p.rating,
        keyHint: String(p.rating),
        label: p.label,
        sublabel: p.sublabel,
        intervalText: p.intervalText,
        persistenceAfter: computeMemoryPersistence(p.nextState),
        colorClass: `rate-${p.rating}`,
      })
    );
  }, [currentCard, useSspMmc, desiredRetention, personalFactor, isSameDayRepeat]);

  const handleReveal = useCallback(() => {
    setRevealed(true);
  }, []);

  const handleRate = useCallback(
    (rating: Rating) => {
      if (!currentCard || !currentItem) return;
      const durationMs = Math.max(800, Date.now() - cardStartedAt);
      const { updatedCard, logId, sameDayConsolidations } = onRateCard(
        currentCard,
        rating,
        durationMs,
        isSameDayRepeat
      );

      setUndoStack((prev) => [
        ...prev,
        {
          cardSnapshot: currentCard,
          queueIndex: index,
          queueSnapshot: queue,
          logId,
          rating,
        },
      ]);

      setCompletedCount((c) => c + 1);
      if (rating >= 3) setGoodOrEasyCount((c) => c + 1);

      // Short-term consolidation queue insertion:
      // - First time 模糊 (rating 2): re-insert ~4 cards later (1 consolidation needed)
      // - First time 忘记 (rating 1): re-insert ~3 cards later (2 consolidations needed)
      // - During consolidation: 认识 (rating 3) decrements consolidationsLeft by 1; if still > 0, append to tail!
      setQueue((prev) => {
        let neededAfterThisStep = 0;
        if (!isSameDayRepeat) {
          neededAfterThisStep = sameDayConsolidations;
        } else {
          if (rating === 3 || rating === 4) {
            neededAfterThisStep = Math.max(0, currentItem.consolidationsLeft - 1);
          } else if (rating === 2) {
            neededAfterThisStep = Math.max(1, currentItem.consolidationsLeft);
          } else {
            neededAfterThisStep = 2;
          }
        }

        if (neededAfterThisStep <= 0) return prev;

        const nextQueueItem: SessionQueueItem = {
          card: updatedCard,
          consolidationsLeft: neededAfterThisStep,
          seenInThisSession: true,
        };

        const spacing = rating === 1 ? 3 : rating === 2 ? 4 : prev.length;
        const insertPos = Math.min(prev.length, index + 1 + spacing);
        const clone = [...prev];
        clone.splice(insertPos, 0, nextQueueItem);
        return clone;
      });

      setNavDirection('forward');
      setIndex((i) => i + 1);
      resetCardView();
    },
    [
      currentCard,
      currentItem,
      cardStartedAt,
      onRateCard,
      isSameDayRepeat,
      index,
      queue,
      resetCardView,
    ]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    onUndoLastRating(last.cardSnapshot, last.logId);
    setUndoStack((prev) => prev.slice(0, -1));
    setQueue(last.queueSnapshot);
    setNavDirection('back');
    setIndex(last.queueIndex);
    setCompletedCount((c) => Math.max(0, c - 1));
    if (last.rating >= 3) {
      setGoodOrEasyCount((c) => Math.max(0, c - 1));
    }
    resetCardView();
  }, [undoStack, onUndoLastRating, resetCardView]);

  // Keyboard shortcuts: Space/Enter to reveal, 1..4 mapped to dock buttons left-to-right!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (closingRef.current) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        e.preventDefault();
        closeWithAnimation(true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }

      if (!currentCard) return;

      if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        handleReveal();
        return;
      }

      if (revealed && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        const btnIndex = Number(e.key) - 1;
        const targetBtn = dockButtons[btnIndex];
        if (targetBtn) {
          handleRate(targetBtn.rating);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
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
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 4 && sel.length <= 360) {
      setSelectedQuote(sel);
    }
  };

  const formatTimer = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  // Empty or Completed Session Screen
  if (!currentCard) {
    const accuracy =
      completedCount > 0 ? Math.round((goodOrEasyCount / completedCount) * 100) : 100;
    return (
      <div className={`study-overlay ${isClosing ? 'is-closing' : ''}`}>
        <header className="study-topbar">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleCloseWithFocusSave}
          >
            <ArrowLeft size={16} />
            <span>返回主页</span>
          </button>
          <span style={{ fontWeight: 700 }}>{deckTitle}</span>
          <div style={{ width: 80 }} />
        </header>

        <div
          className="study-stage"
          style={{ display: 'grid', placeItems: 'center' }}
        >
          <div
            className="dmplan-card completion-pop"
            style={{
              maxWidth: 540,
              width: '100%',
              textAlign: 'center',
              padding: '38px 34px',
            }}
          >
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: 20,
                background: 'var(--brand-soft)',
                color: 'var(--brand-primary)',
                display: 'grid',
                placeItems: 'center',
                margin: '0 auto 16px',
              }}
            >
              <CheckCircle2 size={34} />
            </div>
            <h2 style={{ margin: '0 0 8px', fontSize: 24, fontWeight: 800 }}>
              {initialQueue.length === 0
                ? '当前队列已全部清空！'
                : '今日抗遗忘规划与短时回炉巩固全部完成！'}
            </h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginBottom: 24 }}>
              SSP-MMC 随机最短路径算法已结合你的真实回忆反馈，为每张卡片锁定最低记忆总成本的下次遗忘临界点。
            </p>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 12,
                marginBottom: 26,
              }}
            >
              <div className="dmplan-kpi-box">
                <div className="dmplan-kpi-num" style={{ color: 'var(--brand-primary)' }}>
                  {completedCount}
                </div>
                <div className="dmplan-kpi-label">本轮完成交互</div>
              </div>
              <div className="dmplan-kpi-box">
                <div className="dmplan-kpi-num">{accuracy}%</div>
                <div className="dmplan-kpi-label">认识提取率</div>
              </div>
              <div className="dmplan-kpi-box">
                <div className="dmplan-kpi-num">{formatTimer(sessionSeconds)}</div>
                <div className="dmplan-kpi-label">专注学习时长</div>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-lg"
              style={{ width: '100%' }}
              onClick={handleCloseWithFocusSave}
            >
              完成并返回看板
            </button>
          </div>
        </div>
      </div>
    );
  }

  const progressPct = Math.min(
    100,
    Math.round((index / Math.max(1, queue.length)) * 100)
  );

  const cardPersistence = computeMemoryPersistence(currentCard.fsrs);
  const cardHalflife = getCardHalflife(currentCard.fsrs);
  const dLevel = toDhpDifficulty(currentCard.fsrs.difficulty);
  const sspOptimal =
    cardHalflife > 0
      ? lookupSspOptimalSchedule(cardHalflife, dLevel, (desiredRetention - 0.9) * 0.6)
      : null;

  const toggleClozeKey = (key: string) => {
    setRevealedClozeKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleMaskId = (maskId: string) => {
    setRevealedMaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(maskId)) next.delete(maskId);
      else next.add(maskId);
      return next;
    });
  };

  const handleSelectChoice = (optId: string) => {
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
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 13px',
            marginBottom: 14,
            borderRadius: 10,
            background: 'var(--rate-hard-soft)',
            color: 'var(--rate-hard)',
            fontSize: 12.5,
            fontWeight: 650,
          }}
        >
          <Repeat size={14} />
          <span>
            当日短时回炉巩固
            {currentItem?.consolidationsLeft
              ? `（还需答出 ${currentItem.consolidationsLeft} 次「认识」完成今日闭环，不虚增跨天间隔）`
              : '（主动加练模式，不打乱长期遗忘曲线规划）'}
          </span>
        </div>
      )}

      {/* Card Header Meta */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 18,
          paddingBottom: 12,
          borderBottom: '1px solid var(--border-subtle)',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="dmplan-pill-badge">
            {currentCard.cardType === 'passage'
              ? 'README / 长文精读卡'
              : currentCard.cardType === 'cloze'
              ? '填空挖空卡'
              : currentCard.cardType === 'choice'
              ? '选择辨析卡'
              : currentCard.cardType === 'occlusion'
              ? '图片遮罩卡'
              : '核心问答卡'}
          </span>
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            {deck?.name || deckTitle}
          </span>
          {currentCard.tags.map((t) => (
            <span
              key={t}
              style={{
                fontSize: 11.5,
                color: 'var(--text-muted)',
                background: 'var(--bg-surface-subtle)',
                padding: '2px 8px',
                borderRadius: 6,
              }}
            >
              #{t}
            </span>
          ))}
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', gap: 12 }}>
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
        revealAllCloze={revealed}
        revealedClozeKeys={revealedClozeKeys}
        onToggleClozeKey={toggleClozeKey}
      />

      {/* Image Occlusion Interactive Stage */}
      {currentCard.cardType === 'occlusion' && currentCard.imageDataUrl && (
        <div style={{ marginTop: 18 }}>
          <div className="occlusion-canvas-wrap">
            <img src={currentCard.imageDataUrl} alt={currentCard.title || '遮罩学习图'} />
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
        <div className="choice-list">
          {currentCard.options.map((opt) => {
            const picked = selectedChoiceIds.has(opt.id);
            let stateCls = '';
            if (revealed) {
              if (opt.isCorrect) stateCls = 'is-correct';
              else if (picked && !opt.isCorrect) stateCls = 'is-wrong';
            } else if (picked) {
              stateCls = 'is-selected';
            }
            return (
              <button
                key={opt.id}
                type="button"
                className={`choice-item ${stateCls}`}
                onClick={() => handleSelectChoice(opt.id)}
              >
                <span className="choice-badge">{opt.label}</span>
                <div style={{ flex: 1 }}>
                  <RichContent markdown={opt.text} revealAllCloze={true} />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Self-Check Checkpoints for Long-Form Passage Cards */}
      {currentCard.checkpoints && currentCard.checkpoints.length > 0 && (
        <div
          style={{
            marginTop: 24,
            padding: '16px 18px',
            borderRadius: 14,
            background: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 750, marginBottom: 10 }}>
            精读自检通关核对表（确认掌握后揭晓总结评分）
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {currentCard.checkpoints.map((cp, idx) => (
              <label
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  fontSize: 13.5,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={checkedChecks.has(idx)}
                  onChange={() =>
                    setCheckedChecks((prev) => {
                      const next = new Set(prev);
                      if (next.has(idx)) next.delete(idx);
                      else next.add(idx);
                      return next;
                    })
                  }
                />
                <span>{cp}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Selection-to-Flashcard Quick Action Bar */}
      {selectedQuote && (
        <div
          style={{
            marginTop: 16,
            padding: '10px 14px',
            borderRadius: 12,
            background: 'var(--brand-soft)',
            border: '1px solid var(--brand-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span
            style={{
              fontSize: 12.5,
              color: 'var(--brand-ink)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            已划选：「{selectedQuote}」
          </span>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '5px 12px', fontSize: 12 }}
            onClick={() => {
              onQuickExtractCard({
                deckId: currentCard.deckId,
                selectedText: selectedQuote,
                sourceTitle: currentCard.title || deckTitle,
              });
              setSelectedQuote('');
            }}
          >
            <Sparkles size={13} />
            <span>一键提炼为独立挖空闪卡</span>
          </button>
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
            <div
              className="dmplan-callout dmplan-callout-tip"
              style={{ marginTop: 16 }}
            >
              <div className="dmplan-callout-title">巧记助记 · MNEMONIC</div>
              <div style={{ fontSize: 14 }}>{currentCard.mnemonic}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className={`study-overlay ${isClosing ? 'is-closing' : ''}`}>
      <header className="study-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleCloseWithFocusSave}
            title="退出本轮学习 (Esc)"
          >
            <ArrowLeft size={16} />
            <span>退出</span>
          </button>

          <div className="study-progress-track" title={`学习进度 ${progressPct}%`}>
            <div
              className="study-progress-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span style={{ fontSize: 13, fontWeight: 650, color: 'var(--text-secondary)' }}>
            {index + 1} / {queue.length}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 13,
              padding: '5px 10px',
              borderRadius: 999,
              background: 'var(--bg-surface-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <Timer size={14} color="#14B886" />
            {formatTimer(sessionSeconds)}
          </span>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() =>
              setForceReaderLayout((prev) =>
                prev === null ? !isLongPassage : !prev
              )
            }
            title="在紧凑闪卡与宽屏 README 文档阅读版式之间切换"
          >
            <Columns2 size={15} />
            <span>{isLongPassage ? '宽屏精读版式' : '紧凑闪卡版式'}</span>
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="撤回上一题评分 (Ctrl+Z)"
          >
            <RotateCcw size={15} />
            <span>撤回</span>
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => onToggleStar(currentCard.id)}
            title="星标重点"
          >
            <Star
              size={16}
              color={currentCard.starred ? '#F59E0B' : 'currentColor'}
              fill={currentCard.starred ? '#F59E0B' : 'none'}
            />
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              onMasterCard(currentCard.id);
              setNavDirection('forward');
              setIndex((i) => i + 1);
              resetCardView();
            }}
            title="彻底标熟（记忆持久度置为 100%，永久不再排入复习）"
          >
            <CheckCheck size={16} />
            <span>标熟</span>
          </button>
        </div>
      </header>

      <main className="study-stage" ref={stageRef}>
        {isLongPassage ? (
          <div
            key={`card-${index}-${currentCard.id}`}
            className={`study-reader-layout study-card-enter ${
              navDirection === 'back' ? 'is-back' : ''
            } ${db.settings.readerWidth === 'wide' ? 'is-wide' : ''}`}
          >
            <article className="study-reader-paper">{renderCardBody()}</article>

            <aside className="study-reader-toc">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12.5,
                  fontWeight: 750,
                  color: 'var(--brand-ink)',
                }}
              >
                <BookOpen size={14} />
                <span>章节大纲 · README 导读</span>
              </div>

              {parsedFront.toc.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  当前段落无多级子标题。可在正文中划选任意重点句子一键生成挖空闪卡。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {parsedFront.toc.map((item) => (
                    <a
                      key={item.id}
                      href={`#${item.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        document
                          .getElementById(item.id)
                          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      style={{
                        fontSize: 12.5,
                        color: 'var(--text-secondary)',
                        textDecoration: 'none',
                        padding: '4px 6px',
                        paddingLeft: `${(item.level - 1) * 10 + 6}px`,
                        borderRadius: 7,
                        lineHeight: 1.4,
                      }}
                    >
                      {item.text}
                    </a>
                  ))}
                </div>
              )}

              {parsedFront.clozes.length > 0 && (
                <div
                  style={{
                    marginTop: 8,
                    paddingTop: 10,
                    borderTop: '1px solid var(--border-subtle)',
                    fontSize: 12,
                    color: 'var(--text-muted)',
                  }}
                >
                  包含 <strong>{parsedFront.clozes.length}</strong> 处交互挖空，可逐个点击自测或按空格全部揭晓。
                </div>
              )}
            </aside>
          </div>
        ) : (
          <article
            key={`card-${index}-${currentCard.id}`}
            className={`study-flashcard-box study-card-enter ${
              navDirection === 'back' ? 'is-back' : ''
            }`}
          >
            {renderCardBody()}
          </article>
        )}
      </main>

      {/* Ergonomic Feedback Dock */}
      <footer className="study-dock">
        {!revealed ? (
          <button
            key={`reveal-${index}`}
            type="button"
            className="btn btn-primary btn-lg dock-enter"
            style={{ minWidth: 280 }}
            onClick={handleReveal}
          >
            <Eye size={18} />
            <span>
              显示答案与解析{db.settings.showKeyboardHints ? ' (Space)' : ''}
            </span>
          </button>
        ) : (
          <div className="study-rating-grid" key={`rate-${index}`}>
            {dockButtons.map((btn, btnIdx) => (
              <button
                key={`${btn.rating}-${btn.keyHint}`}
                type="button"
                className={`rating-btn ${btn.colorClass}`}
                style={{ animationDelay: `${btnIdx * 45}ms` }}
                onClick={() => handleRate(btn.rating)}
                title={`${btn.label}：${btn.sublabel}`}
              >
                <span className="rating-interval">{btn.intervalText}</span>
                <span className="rating-title">{btn.label}</span>
                <span className="rating-key">
                  {db.settings.showKeyboardHints ? `键 ${btn.keyHint} · ` : ''}持久度 {btn.persistenceAfter}%
                </span>
              </button>
            ))}
          </div>
        )}
      </footer>
    </div>
  );
};
