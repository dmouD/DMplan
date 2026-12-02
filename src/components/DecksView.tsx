import React, { useMemo, useState } from 'react';
import {
  CheckCheck,
  Download,
  Edit3,
  FolderPlus,
  PauseCircle,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
} from 'lucide-react';
import { CardType, Deck, DMplanDatabase, StudyCard, StudySessionMode } from '../types/models';
import {
  buildDeckTree,
  computeDeckStats,
  getDescendantDeckIds,
} from '../core/analytics';
import {
  computeMemoryPersistence,
  getCardHalflife,
  toDhpDifficulty,
} from '../core/sspMmc';
import { RichContent } from './RichContent';

interface DecksViewProps {
  db: DMplanDatabase;
  selectedDeckId: string | null;
  onSelectDeck: (deckId: string | null) => void;
  onStartSession: (deckId: string | null, mode: StudySessionMode) => void;
  onCreateDeck: (deck: Omit<Deck, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onUpdateDeck: (deckId: string, patch: Partial<Deck>) => void;
  onDeleteDeck: (deckId: string) => void;
  onEditCard: (card: StudyCard) => void;
  onNewCard: (deckId?: string) => void;
  onToggleStarCard: (cardId: string) => void;
  onToggleMasterCard: (cardId: string) => void;
  onToggleSuspendCard: (cardId: string) => void;
  onDeleteCard: (cardId: string) => void;
  onExportDeck: (deckId: string, format: 'md' | 'tsv') => void;
}

const CARD_TYPE_LABELS: Record<CardType, string> = {
  basic: '问答题',
  cloze: '填空挖空',
  choice: '选择题',
  occlusion: '图片遮罩',
  passage: '长文精读',
};

export const DecksView: React.FC<DecksViewProps> = ({
  db,
  selectedDeckId,
  onSelectDeck,
  onStartSession,
  onCreateDeck,
  onUpdateDeck,
  onDeleteDeck,
  onEditCard,
  onNewCard,
  onToggleStarCard,
  onToggleMasterCard,
  onToggleSuspendCard,
  onDeleteCard,
  onExportDeck,
}) => {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | CardType>('all');
  const [stateFilter, setStateFilter] = useState<
    'all' | 'new' | 'due' | 'mastered' | 'starred'
  >('all');
  const [previewCard, setPreviewCard] = useState<StudyCard | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  // Create Deck form state
  const [newDeckName, setNewDeckName] = useState('');
  const [newDeckDesc, setNewDeckDesc] = useState('');
  const [newDeckParent, setNewDeckParent] = useState<string>('');
  const [newDeckColor, setNewDeckColor] = useState('#14B886');

  const activeDeck = selectedDeckId
    ? db.decks.find((d) => d.id === selectedDeckId) || null
    : null;
  const deckTree = useMemo(() => buildDeckTree(db.decks), [db.decks]);
  const flattenedDecks = useMemo(() => {
    const out: { id: string; name: string; depth: number }[] = [];
    const walk = (nodes: ReturnType<typeof buildDeckTree>) => {
      for (const n of nodes) {
        out.push({ id: n.id, name: n.name, depth: n.depth });
        if (n.children.length > 0) walk(n.children);
      }
    };
    walk(deckTree);
    return out;
  }, [deckTree]);
  const scopeIds = useMemo(
    () => getDescendantDeckIds(db.decks, selectedDeckId),
    [db.decks, selectedDeckId]
  );
  const stats = useMemo(
    () => computeDeckStats(db, selectedDeckId),
    [db, selectedDeckId]
  );

  const filteredCards = useMemo(() => {
    const nowMs = Date.now();
    return db.cards.filter((c) => {
      if (!scopeIds.has(c.deckId)) return false;
      if (typeFilter !== 'all' && c.cardType !== typeFilter) return false;
      if (stateFilter === 'new' && c.fsrs.state !== 'new') return false;
      if (
        stateFilter === 'due' &&
        (c.fsrs.state === 'new' ||
          c.fsrs.mastered ||
          new Date(c.fsrs.due).getTime() > nowMs)
      ) {
        return false;
      }
      if (stateFilter === 'mastered' && !c.fsrs.mastered && c.fsrs.stability < 21) {
        return false;
      }
      if (stateFilter === 'starred' && !c.starred) return false;

      if (query.trim()) {
        const q = query.toLowerCase();
        const hay = `${c.title || ''} ${c.front} ${c.back} ${c.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [db.cards, scopeIds, typeFilter, stateFilter, query]);

  const handleSubmitNewDeck = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeckName.trim()) return;
    onCreateDeck({
      name: newDeckName.trim(),
      parentId: newDeckParent || null,
      description: newDeckDesc.trim() || '自定义知识牌组',
      icon: 'Layers',
      accentColor: newDeckColor,
      dailyNewLimit: 20,
      dailyReviewLimit: 120,
      desiredRetention: 0.9,
    });
    setNewDeckName('');
    setNewDeckDesc('');
    setShowCreateModal(false);
  };

  const renderDeckTreeNodes = (nodes: ReturnType<typeof buildDeckTree>): React.ReactNode =>
    nodes.map((node) => (
      <React.Fragment key={node.id}>
        <button
          type="button"
          className={`dmplan-nav-btn ${selectedDeckId === node.id ? 'is-active' : ''}`}
          style={node.depth > 0 ? { paddingLeft: 12 + node.depth * 16 } : undefined}
          onClick={() => onSelectDeck(node.id)}
        >
          <span className="dmplan-nav-btn-left">
            {node.depth === 0 ? (
              <>
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 99,
                    background: node.accentColor,
                  }}
                />
                <span>{node.name}</span>
              </>
            ) : (
              <span>└ {node.name}</span>
            )}
          </span>
          <span className="dmplan-pill-badge">
            {computeDeckStats(db, node.id).totalCards}
          </span>
        </button>
        {node.children.length > 0 && renderDeckTreeNodes(node.children)}
      </React.Fragment>
    ));

  return (
    <div className="dmplan-container">
      {/* Header Banner for Selected Deck or All Decks */}
      <div
        className="dmplan-card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                width: 12,
                height: 12,
                borderRadius: 4,
                background: activeDeck?.accentColor || '#14B886',
              }}
            />
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>
              {activeDeck ? activeDeck.name : '全部知识牌组库'}
            </h2>
            <span className="dmplan-pill-badge">共 {stats.totalCards} 张卡片</span>
          </div>
          <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-secondary)' }}>
            {activeDeck
              ? activeDeck.description
              : '支持多级目录归纳、独立设置每日新卡/复习上限与目标记忆保留率。'}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onStartSession(selectedDeckId, 'smart')}
          >
            <Play size={15} fill="currentColor" />
            <span>开始学习 ({stats.dueCount + stats.newAvailableCount})</span>
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onNewCard(selectedDeckId || undefined)}
          >
            <Plus size={15} />
            <span>添加卡片</span>
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setNewDeckParent(selectedDeckId || '');
              setShowCreateModal(true);
            }}
          >
            <FolderPlus size={15} />
            <span>新建牌组/子章节</span>
          </button>
          {activeDeck && (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => setShowSettingsModal(true)}
              >
                <SlidersHorizontal size={15} />
                <span>学习上限参数</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onExportDeck(activeDeck.id, 'md')}
                title="导出为结构化 README / Markdown 笔记"
              >
                <Download size={15} />
                <span>导出 MD</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onExportDeck(activeDeck.id, 'tsv')}
                title="导出为通用 TSV 制表符文件"
              >
                <Download size={15} />
                <span>导出 TSV</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Two-Column Deck Tree + Card Browser */}
      <div className="layout-decks-split">
        {/* Left Tree Selector */}
        <div className="dmplan-card" style={{ padding: 14 }}>
          <div className="dmplan-nav-label">目录层级筛选</div>
          <button
            type="button"
            className={`dmplan-nav-btn ${selectedDeckId === null ? 'is-active' : ''}`}
            onClick={() => onSelectDeck(null)}
          >
            <span>全部牌组汇总</span>
            <span className="dmplan-pill-badge">{db.cards.length}</span>
          </button>
          {renderDeckTreeNodes(deckTree)}
        </div>

        {/* Right Card Browser */}
        <div className="dmplan-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Search & Filters */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ position: 'relative', flex: '1 1 240px' }}>
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                }}
              />
              <input
                type="search"
                className="input-field"
                style={{ paddingLeft: 34 }}
                placeholder="搜索卡片标题、公式关键字或标签..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <select
              className="select-field"
              style={{ width: 140 }}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | CardType)}
              aria-label="题型筛选"
            >
              <option value="all">全部题型</option>
              <option value="basic">问答题</option>
              <option value="cloze">填空挖空</option>
              <option value="choice">选择题</option>
              <option value="occlusion">图片遮罩</option>
              <option value="passage">长文精读</option>
            </select>

            <select
              className="select-field"
              style={{ width: 140 }}
              value={stateFilter}
              onChange={(e) =>
                setStateFilter(
                  e.target.value as 'all' | 'new' | 'due' | 'mastered' | 'starred'
                )
              }
              aria-label="记忆状态筛选"
            >
              <option value="all">全部状态</option>
              <option value="due">今日待复习</option>
              <option value="new">未学新卡</option>
              <option value="mastered">长效/已标熟</option>
              <option value="starred">星标重点</option>
            </select>
          </div>

          {/* Card Rows */}
          {filteredCards.length === 0 ? (
            <div
              style={{
                padding: '38px 20px',
                textAlign: 'center',
                color: 'var(--text-muted)',
              }}
            >
              当前筛选条件下暂无卡片，点击右上角「添加卡片」或导入 Markdown 教程创建内容。
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredCards.map((card) => {
                const deckName =
                  db.decks.find((d) => d.id === card.deckId)?.name || '默认牌组';
                return (
                  <div
                    key={card.id}
                    className="list-row-enter"
                    style={{
                      padding: '13px 16px',
                      borderRadius: 13,
                      border: '1px solid var(--border-subtle)',
                      background: card.fsrs.suspended
                        ? 'var(--bg-surface-hover)'
                        : 'var(--bg-surface-subtle)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 14,
                    }}
                  >
                    <div
                      style={{ minWidth: 0, flex: 1, cursor: 'pointer' }}
                      onClick={() => setPreviewCard(card)}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          marginBottom: 4,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span className="dmplan-pill-badge">
                          {CARD_TYPE_LABELS[card.cardType]}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {deckName}
                        </span>
                        {card.fsrs.mastered && (
                          <span
                            style={{
                              fontSize: 11.5,
                              color: '#14B886',
                              fontWeight: 700,
                            }}
                          >
                            ✓ 已标熟
                          </span>
                        )}
                        {card.fsrs.suspended && (
                          <span
                            style={{
                              fontSize: 11.5,
                              color: '#F59E0B',
                              fontWeight: 700,
                            }}
                          >
                            已暂停
                          </span>
                        )}
                      </div>

                      <div
                        style={{
                          fontWeight: 650,
                          fontSize: 14.5,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {card.title ||
                          card.front.replace(/[#*`$]/g, '').trim().slice(0, 72)}
                      </div>

                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--text-muted)',
                          marginTop: 4,
                          display: 'flex',
                          gap: 14,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span>
                          {card.fsrs.state === 'new'
                            ? '状态：陌生新卡 (持久度 0%)'
                            : `记忆持久度 ${computeMemoryPersistence(
                                card.fsrs
                              )}% · 半衰期 h=${getCardHalflife(card.fsrs).toFixed(
                                1
                              )}d · 难度 ${toDhpDifficulty(card.fsrs.difficulty)}/18`}
                        </span>
                        <span>复习次数：{card.fsrs.reps}</span>
                        {card.tags.length > 0 && (
                          <span>标签：{card.tags.map((t) => `#${t}`).join(' ')}</span>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: 7 }}
                        onClick={() => onToggleStarCard(card.id)}
                        title="星标重点"
                      >
                        <Star
                          size={15}
                          color={card.starred ? '#F59E0B' : 'currentColor'}
                          fill={card.starred ? '#F59E0B' : 'none'}
                        />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: 7 }}
                        onClick={() => onToggleMasterCard(card.id)}
                        title={card.fsrs.mastered ? '取消标熟' : '一键标熟（不再排入常规复习）'}
                      >
                        <CheckCheck
                          size={15}
                          color={card.fsrs.mastered ? '#14B886' : 'currentColor'}
                        />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: 7 }}
                        onClick={() => onToggleSuspendCard(card.id)}
                        title={card.fsrs.suspended ? '恢复学习' : '暂停此卡'}
                      >
                        <PauseCircle size={15} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: 7 }}
                        onClick={() => onEditCard(card)}
                        title="编辑卡片"
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: 7, color: 'var(--rate-again)' }}
                        onClick={() => onDeleteCard(card.id)}
                        title="删除卡片"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Card Quick Preview Modal */}
      {previewCard && (
        <div className="modal-backdrop" onClick={() => setPreviewCard(null)}>
          <div
            className="modal-panel"
            style={{ width: 'min(780px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
              }}
            >
              <span className="dmplan-pill-badge">
                {CARD_TYPE_LABELS[previewCard.cardType]}预览
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const c = previewCard;
                    setPreviewCard(null);
                    onEditCard(c);
                  }}
                >
                  编辑此卡
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setPreviewCard(null)}
                >
                  关闭
                </button>
              </div>
            </div>
            <RichContent markdown={previewCard.front} revealAllCloze={true} />
            {previewCard.back && (
              <>
                <div className="dmplan-answer-divider">答案与解析</div>
                <RichContent markdown={previewCard.back} revealAllCloze={true} />
              </>
            )}
          </div>
        </div>
      )}

      {/* Create Deck Modal */}
      {showCreateModal && (
        <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
          <form
            className="modal-panel"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitNewDeck}
          >
            <h3 style={{ marginTop: 0 }}>新建知识牌组 / 子章节</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <label>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 5 }}>
                  牌组名称
                </div>
                <input
                  className="input-field"
                  required
                  placeholder="例如：概率图模型 / SLAM 后端优化"
                  value={newDeckName}
                  onChange={(e) => setNewDeckName(e.target.value)}
                />
              </label>

              <label>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 5 }}>
                  上级目录（可选，支持树状归纳）
                </div>
                <select
                  className="select-field"
                  value={newDeckParent}
                  onChange={(e) => setNewDeckParent(e.target.value)}
                >
                  <option value="">作为顶级牌组</option>
                  {flattenedDecks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.depth > 0 ? `${'— '.repeat(d.depth)}${d.name}` : d.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 5 }}>
                  简介说明
                </div>
                <input
                  className="input-field"
                  placeholder="简要描述本牌组涵盖的课程、教材或目标"
                  value={newDeckDesc}
                  onChange={(e) => setNewDeckDesc(e.target.value)}
                />
              </label>

              <label>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 5 }}>
                  主题标识色
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  {['#14B886', '#3B82F6', '#F59E0B', '#8B5CF6', '#F43F5E'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewDeckColor(c)}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        background: c,
                        border:
                          newDeckColor === c
                            ? '3px solid var(--text-primary)'
                            : '2px solid transparent',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
              </label>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: 10,
                  marginTop: 10,
                }}
              >
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowCreateModal(false)}
                >
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  创建牌组
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Deck FSRS & Quota Settings Modal */}
      {showSettingsModal && activeDeck && (
        <div className="modal-backdrop" onClick={() => setShowSettingsModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>牌组学习参数 · {activeDeck.name}</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <label>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 5 }}>
                  每日新卡上限 (张/天)
                </div>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="input-field"
                  value={activeDeck.dailyNewLimit}
                  onChange={(e) =>
                    onUpdateDeck(activeDeck.id, {
                      dailyNewLimit: Math.max(0, Number(e.target.value)),
                    })
                  }
                />
              </label>
              <label>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 5 }}>
                  每日最大复习上限 (张/天)
                </div>
                <input
                  type="number"
                  min={10}
                  max={2000}
                  className="input-field"
                  value={activeDeck.dailyReviewLimit}
                  onChange={(e) =>
                    onUpdateDeck(activeDeck.id, {
                      dailyReviewLimit: Math.max(10, Number(e.target.value)),
                    })
                  }
                />
              </label>
              <label>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 5 }}>
                  FSRS 目标记忆保留率 ({Math.round(activeDeck.desiredRetention * 100)}%)
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={0.97}
                  step={0.01}
                  style={{ width: '100%' }}
                  value={activeDeck.desiredRetention}
                  onChange={(e) =>
                    onUpdateDeck(activeDeck.id, {
                      desiredRetention: Number(e.target.value),
                    })
                  }
                />
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  推荐 90%：数值越高复习越密集，考前冲刺可调至 93%~95%。
                </div>
              </label>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  marginTop: 12,
                }}
              >
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    setShowSettingsModal(false);
                    onDeleteDeck(activeDeck.id);
                  }}
                >
                  删除该牌组
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setShowSettingsModal(false)}
                >
                  完成保存
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
