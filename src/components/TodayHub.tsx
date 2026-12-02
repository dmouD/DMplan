import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  Flame,
  Play,
  Plus,
  Sparkles,
  Timer,
  Upload,
} from 'lucide-react';
import { DMplanDatabase, StudySessionMode } from '../types/models';
import {
  buildDeckTree,
  computeDeckStats,
  StreakSummary,
} from '../core/analytics';
import { toLocalDateKey } from '../core/fsrs';
import { AnimatedNumber } from './AnimatedNumber';

interface TodayHubProps {
  db: DMplanDatabase;
  streak: StreakSummary;
  onStartSession: (deckId: string | null, mode: StudySessionMode) => void;
  onOpenReaderDoc: (docId?: string) => void;
  onOpenImporter: () => void;
  onOpenNewCard: (deckId?: string) => void;
  onToggleTask: (taskId: string) => void;
}

export const TodayHub: React.FC<TodayHubProps> = ({
  db,
  streak,
  onStartSession,
  onOpenReaderDoc,
  onOpenImporter,
  onOpenNewCard,
  onToggleTask,
}) => {
  const [selectedMode, setSelectedMode] = useState<StudySessionMode>('smart');
  const { globalStats, deckRoots, rootStatsMap } = useMemo(() => {
    const viewDb = {
      decks: db.decks,
      cards: db.cards,
      reviewLogs: db.reviewLogs,
    } as DMplanDatabase;
    const roots = buildDeckTree(db.decks);
    const map = new Map<string, ReturnType<typeof computeDeckStats>>();
    for (const r of roots) {
      map.set(r.id, computeDeckStats(viewDb, r.id));
    }
    return {
      globalStats: computeDeckStats(viewDb, null),
      deckRoots: roots,
      rootStatsMap: map,
    };
  }, [db.decks, db.cards, db.reviewLogs]);
  const todayKey = toLocalDateKey(new Date());
  const todayTasks = useMemo(
    () => db.tasks.filter((t) => t.dueDate <= todayKey),
    [db.tasks, todayKey]
  );

  const totalPlannedToday =
    globalStats.dueCount +
    globalStats.newAvailableCount +
    streak.todayCards;
  const completionPct =
    totalPlannedToday > 0
      ? Math.min(100, Math.round((streak.todayCards / totalPlannedToday) * 100))
      : 0;

  const estMinutes =
    globalStats.dueCount + globalStats.newAvailableCount === 0
      ? 0
      : Math.max(
          1,
          Math.ceil(globalStats.dueCount * 0.35 + globalStats.newAvailableCount * 0.7)
        );

  const modeOptions: { id: StudySessionMode; label: string; desc: string }[] = [
    { id: 'smart', label: '智能规划（到期 + 新学）', desc: '按最佳遗忘临界点穿插复习与新卡' },
    { id: 'review-only', label: '仅复习到期卡', desc: '优先清空今日待复习负荷' },
    { id: 'passage', label: '长文精读专场', desc: '大段推导 / README 章节沉浸式精读自测' },
    { id: 'cram', label: '星标与难点强训', desc: '考前主动突击高难度与星标卡片' },
  ];

  // SVG Ring calculation
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  // Ring sweeps in from 0 on mount for a smooth entrance
  const [ringReady, setRingReady] = useState(false);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setRingReady(true));
    return () => window.cancelAnimationFrame(id);
  }, []);
  const dashOffset = ringReady
    ? circumference - (completionPct / 100) * circumference
    : circumference;

  return (
    <div className="dmplan-container">
      {/* Hero Overview Card */}
      <section className="dmplan-hero">
        <div>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12.5,
              fontWeight: 700,
              color: 'var(--brand-ink)',
              background: 'var(--brand-soft)',
              padding: '4px 11px',
              borderRadius: 999,
              marginBottom: 10,
            }}
          >
            <Sparkles size={14} />
            <span>
              {db.cards.length === 0
                ? '纯净空白工作区已就绪 · 请新建牌组或导入笔记开启抗遗忘规划'
                : db.settings.schedulerAlgorithm === 'fsrs'
                ? `FSRS 抗遗忘动态规划已就绪 · 预计约 ${estMinutes} 分钟完成`
                : `SSP-MMC 随机最短路径抗遗忘规划已就绪 · 预计约 ${estMinutes} 分钟完成`}
            </span>
          </div>

          <h2 style={{ margin: '0 0 6px', fontSize: 26, fontWeight: 800 }}>
            用最少的时间，稳固最核心的知识体系
          </h2>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 14 }}>
            闪卡快刷与长文公式精读，一键进入专注记忆流。
          </p>

          <div className="dmplan-kpi-row">
            <div className="dmplan-kpi-box">
              <div className="dmplan-kpi-num" style={{ color: 'var(--rate-again)' }}>
                <AnimatedNumber value={globalStats.dueCount} />
              </div>
              <div className="dmplan-kpi-label">今日待复习</div>
            </div>
            <div className="dmplan-kpi-box">
              <div className="dmplan-kpi-num" style={{ color: 'var(--rate-easy)' }}>
                <AnimatedNumber value={globalStats.newAvailableCount} />
              </div>
              <div className="dmplan-kpi-label">今日计划新学</div>
            </div>
            <div className="dmplan-kpi-box">
              <div className="dmplan-kpi-num" style={{ color: 'var(--brand-primary)' }}>
                <AnimatedNumber value={streak.todayCards} />
              </div>
              <div className="dmplan-kpi-label">今日已完成</div>
            </div>
            <div className="dmplan-kpi-box">
              <div className="dmplan-kpi-num">
                <AnimatedNumber value={globalStats.averageRetention} suffix="%" />
              </div>
              <div className="dmplan-kpi-label">预测记忆保留率</div>
            </div>
          </div>

          <div className="dmplan-mode-pills" role="tablist" aria-label="学习模式">
            {modeOptions.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`mode-pill ${selectedMode === m.id ? 'is-active' : ''}`}
                onClick={() => setSelectedMode(m.id)}
                title={m.desc}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => onStartSession(null, selectedMode)}
            >
              <Play size={18} fill="currentColor" />
              <span>开始学习与复习</span>
            </button>
            <button
              type="button"
              className="btn"
              style={{ padding: '12px 18px', borderRadius: 14 }}
              onClick={() => onOpenReaderDoc()}
            >
              <BookOpen size={17} />
              <span>长文精读</span>
            </button>
            <button
              type="button"
              className="btn"
              style={{ padding: '12px 18px', borderRadius: 14 }}
              onClick={onOpenImporter}
            >
              <Upload size={17} />
              <span>导入笔记</span>
            </button>
          </div>
        </div>

        {/* Right Side Progress Ring & Streak Summary */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--bg-surface)',
            borderRadius: 18,
            padding: '24px 20px',
            border: '1px solid var(--border-subtle)',
            gap: 14,
          }}
        >
          <div style={{ position: 'relative', width: 136, height: 136 }}>
            <svg width="136" height="136" viewBox="0 0 136 136">
              <circle
                cx="68"
                cy="68"
                r={radius}
                fill="none"
                stroke="var(--bg-surface-hover)"
                strokeWidth="11"
              />
              <circle
                cx="68"
                cy="68"
                r={radius}
                fill="none"
                stroke="var(--brand-primary)"
                strokeWidth="11"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                transform="rotate(-90 68 68)"
                className="progress-ring-value"
              />
            </svg>
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span style={{ fontSize: 26, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                <AnimatedNumber value={completionPct} suffix="%" duration={1000} />
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>今日目标进度</span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              gap: 18,
              fontSize: 13,
              color: 'var(--text-secondary)',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Flame size={15} color="#F59E0B" />
              <strong>{streak.currentStreak}</strong> 天连签
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Timer size={15} color="#14B886" />
              今日专注 <strong>{streak.todayMinutes}</strong> 分钟
            </span>
          </div>
        </div>
      </section>

      {/* Deck Cards Section */}
      <section>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 14,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 750 }}>我的牌组队列</h3>
          <button
            type="button"
            className="btn"
            onClick={() => onOpenNewCard()}
          >
            <Plus size={15} />
            <span>新建知识卡片</span>
          </button>
        </div>

        {deckRoots.length === 0 ? (
          <div
            className="dmplan-card"
            style={{
              textAlign: 'center',
              padding: '38px 24px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 750 }}>当前为纯净空白工作区</div>
            <div style={{ fontSize: 13.5, color: 'var(--text-secondary)', maxWidth: 520 }}>
              尚未创建任何牌组或卡片。你可以立即新建第一张卡片（将自动创建默认牌组），或导入本地 README.md / Markdown 笔记自动拆分章节与概念闪卡。
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenNewCard()}
              >
                <Plus size={15} />
                <span>新建第一张卡片</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={onOpenImporter}
              >
                <Upload size={15} />
                <span>导入 README / Markdown</span>
              </button>
            </div>
          </div>
        ) : (
        <div className="deck-grid">
          {deckRoots.map((deck) => {
            const st = rootStatsMap.get(deck.id) ?? computeDeckStats(db, deck.id);
            const masteryPct =
              st.totalCards > 0
                ? Math.round((st.masteredCount / st.totalCards) * 100)
                : 0;
            return (
              <div key={deck.id} className="deck-card">
                <div className="deck-card-head">
                  <div style={{ display: 'flex', gap: 10 }}>
                    <span
                      className="deck-color-dot"
                      style={{ background: deck.accentColor }}
                    />
                    <div>
                      <div style={{ fontWeight: 750, fontSize: 15.5 }}>{deck.name}</div>
                      <div
                        style={{
                          fontSize: 12.5,
                          color: 'var(--text-muted)',
                          marginTop: 3,
                          lineHeight: 1.45,
                        }}
                      >
                        {deck.description}
                      </div>
                    </div>
                  </div>
                </div>

                {deck.children.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {deck.children.map((ch) => (
                      <span
                        key={ch.id}
                        style={{
                          fontSize: 11.5,
                          padding: '3px 9px',
                          borderRadius: 8,
                          background: 'var(--bg-surface-subtle)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        子牌组 · {ch.name}
                      </span>
                    ))}
                  </div>
                )}

                <div className="deck-counts-bar">
                  <span>
                    待复习{' '}
                    <strong style={{ color: 'var(--rate-again)' }}>{st.dueCount}</strong>
                  </span>
                  <span>
                    新卡{' '}
                    <strong style={{ color: 'var(--rate-easy)' }}>
                      {st.newAvailableCount}
                    </strong>
                  </span>
                  <span>
                    长文精读 <strong>{st.passageCount}</strong>
                  </span>
                  <span style={{ marginLeft: 'auto', color: 'var(--text-muted)' }}>
                    掌握 {masteryPct}%
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => onStartSession(deck.id, 'smart')}
                  >
                    <Play size={14} fill="currentColor" />
                    <span>开始本组</span>
                  </button>
                  {st.passageCount > 0 && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onStartSession(deck.id, 'passage')}
                      title="仅打开本组的大段推导/README精读卡"
                    >
                      <BookOpen size={14} />
                      <span>大段精读</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => onOpenNewCard(deck.id)}
                    title="向该牌组添加新卡"
                  >
                    <Plus size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </section>

      {/* Today's Study Plan Checklist */}
      <section className="dmplan-card">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 14,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 750 }}>今日学习行动清单</h3>
            <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              将阶段目标与具体牌组、长文精读文档直接联动
            </span>
          </div>
          <span className="dmplan-pill-badge">
            已完成 {todayTasks.filter((t) => t.completed).length} / {todayTasks.length}
          </span>
        </div>

        {todayTasks.length === 0 ? (
          <div style={{ fontSize: 13.5, color: 'var(--text-muted)', padding: '12px 4px' }}>
            暂无今日学习行动项，可在左侧「计划与专注」中添加阶段目标。
          </div>
        ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          {todayTasks.map((task) => (
            <div
              key={task.id}
              className="list-row-enter"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '11px 14px',
                borderRadius: 12,
                background: 'var(--bg-surface-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => onToggleTask(task.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  textAlign: 'left',
                  padding: 0,
                  flex: 1,
                }}
              >
                {task.completed ? (
                  <CheckCircle2 size={19} color="#14B886" />
                ) : (
                  <Circle size={19} color="var(--text-muted)" />
                )}
                <div>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: 14,
                      textDecoration: task.completed ? 'line-through' : 'none',
                      color: task.completed ? 'var(--text-muted)' : 'var(--text-primary)',
                    }}
                  >
                    {task.title}
                  </div>
                  {task.note && (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                      {task.note}
                    </div>
                  )}
                </div>
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {task.estimatedMinutes} min
                </span>
                {task.linkedDocId && (
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '5px 10px', fontSize: 12 }}
                    onClick={() => onOpenReaderDoc(task.linkedDocId)}
                  >
                    精读文档
                  </button>
                )}
                {task.linkedDeckId && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '5px 11px', fontSize: 12 }}
                    onClick={() => onStartSession(task.linkedDeckId!, 'smart')}
                  >
                    去复习
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        )}
      </section>
    </div>
  );
};
