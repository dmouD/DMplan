import React, { useMemo, useState } from 'react';
import {
  CheckCheck,
  Download,
  Edit3,
  FolderPlus,
  FolderTree,
  Layers,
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Field, FieldDescription, FieldLabel, FieldTitle } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';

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

const DECK_COLORS = ['#14B886', '#3B82F6', '#F59E0B', '#8B5CF6', '#F43F5E'];

const treeBtnClass =
  'flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium text-foreground outline-none transition-[background-color,color,transform] duration-150 hover:translate-x-0.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.98]';
const treeBtnActiveClass =
  'is-active bg-primary/10 font-semibold text-brand-ink hover:bg-primary/10';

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
          className={cn(treeBtnClass, selectedDeckId === node.id && treeBtnActiveClass)}
          style={node.depth > 0 ? { paddingLeft: 12 + node.depth * 16 } : undefined}
          onClick={() => onSelectDeck(node.id)}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {node.depth === 0 ? (
              <>
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: node.accentColor }}
                />
                <span className="truncate">{node.name}</span>
              </>
            ) : (
              <span className="truncate">
                <span className="text-muted-foreground">└</span> {node.name}
              </span>
            )}
          </span>
          <Badge variant="soft" className="tabular-nums">
            {computeDeckStats(db, node.id).totalCards}
          </Badge>
        </button>
        {node.children.length > 0 && renderDeckTreeNodes(node.children)}
      </React.Fragment>
    ));

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
      {/* Header Banner for Selected Deck or All Decks */}
      <Card className="hero-glow flex-row flex-wrap items-center justify-between gap-4 px-6 py-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="size-3 shrink-0 rounded-[4px]"
              style={{ background: activeDeck?.accentColor || '#14B886' }}
            />
            <h2 className="m-0 text-xl font-extrabold tracking-tight">
              {activeDeck ? activeDeck.name : '全部知识牌组库'}
            </h2>
            <Badge variant="soft" className="tabular-nums">
              共 {stats.totalCards} 张卡片
            </Badge>
          </div>
          <p className="mt-1.5 text-[13.5px] text-muted-foreground">
            {activeDeck
              ? activeDeck.description
              : '支持多级目录归纳、独立设置每日新卡/复习上限与目标记忆保留率。'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => onStartSession(selectedDeckId, 'smart')}>
            <Play fill="currentColor" />
            <span>开始学习 ({stats.dueCount + stats.newAvailableCount})</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => onNewCard(selectedDeckId || undefined)}
          >
            <Plus />
            <span>添加卡片</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setNewDeckParent(selectedDeckId || '');
              setShowCreateModal(true);
            }}
          >
            <FolderPlus />
            <span>新建牌组/子章节</span>
          </Button>
          {activeDeck && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowSettingsModal(true)}
              >
                <SlidersHorizontal />
                <span>学习上限参数</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => onExportDeck(activeDeck.id, 'md')}
                title="导出为结构化 README / Markdown 笔记"
              >
                <Download />
                <span>导出 MD</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => onExportDeck(activeDeck.id, 'tsv')}
                title="导出为通用 TSV 制表符文件"
              >
                <Download />
                <span>导出 TSV</span>
              </Button>
            </>
          )}
        </div>
      </Card>

      {/* Two-Column Deck Tree + Card Browser */}
      <div className="grid items-start gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        {/* Left Tree Selector */}
        <Card className="gap-1 px-3.5 py-3.5 lg:sticky lg:top-4">
          <div className="flex items-center gap-1.5 px-3 pt-1.5 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            <FolderTree className="size-3" />
            <span>目录层级筛选</span>
          </div>
          <button
            type="button"
            className={cn(treeBtnClass, selectedDeckId === null && treeBtnActiveClass)}
            onClick={() => onSelectDeck(null)}
          >
            <span>全部牌组汇总</span>
            <Badge variant="soft" className="tabular-nums">
              {db.cards.length}
            </Badge>
          </button>
          {renderDeckTreeNodes(deckTree)}
        </Card>

        {/* Right Card Browser */}
        <Card className="gap-4 py-5">
          <CardContent className="flex flex-col gap-4 px-5">
            {/* Search & Filters */}
            <div className="flex flex-wrap gap-2.5">
              <div className="relative min-w-0 flex-[1_1_240px]">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-[15px] -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  className="input-field pl-9"
                  placeholder="搜索卡片标题、公式关键字或标签..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              <NativeSelect
                className="select-field"
                containerClassName="w-[140px]"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'all' | CardType)}
                aria-label="题型筛选"
              >
                <NativeSelectOption value="all">全部题型</NativeSelectOption>
                <NativeSelectOption value="basic">问答题</NativeSelectOption>
                <NativeSelectOption value="cloze">填空挖空</NativeSelectOption>
                <NativeSelectOption value="choice">选择题</NativeSelectOption>
                <NativeSelectOption value="occlusion">图片遮罩</NativeSelectOption>
                <NativeSelectOption value="passage">长文精读</NativeSelectOption>
              </NativeSelect>

              <NativeSelect
                className="select-field"
                containerClassName="w-[140px]"
                value={stateFilter}
                onChange={(e) =>
                  setStateFilter(
                    e.target.value as 'all' | 'new' | 'due' | 'mastered' | 'starred'
                  )
                }
                aria-label="记忆状态筛选"
              >
                <NativeSelectOption value="all">全部状态</NativeSelectOption>
                <NativeSelectOption value="due">今日待复习</NativeSelectOption>
                <NativeSelectOption value="new">未学新卡</NativeSelectOption>
                <NativeSelectOption value="mastered">长效/已标熟</NativeSelectOption>
                <NativeSelectOption value="starred">星标重点</NativeSelectOption>
              </NativeSelect>
            </div>

            {/* Card Rows */}
            {filteredCards.length === 0 ? (
              <Empty className="border bg-subtle/60 md:p-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Layers />
                  </EmptyMedia>
                  <EmptyDescription>
                    当前筛选条件下暂无卡片，点击右上角「添加卡片」或导入 Markdown 教程创建内容。
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filteredCards.map((card) => {
                  const deckName =
                    db.decks.find((d) => d.id === card.deckId)?.name || '默认牌组';
                  return (
                    <div
                      key={card.id}
                      className={cn(
                        'list-row-enter group/row flex items-center justify-between gap-3.5 rounded-xl border px-4 py-3 transition-[background-color,border-color,box-shadow] duration-150 hover:border-primary/35 hover:shadow-sm',
                        card.fsrs.suspended ? 'bg-muted opacity-80' : 'bg-subtle hover:bg-card'
                      )}
                    >
                      <div
                        className="min-w-0 flex-1 cursor-pointer"
                        onClick={() => setPreviewCard(card)}
                      >
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <Badge variant="soft">{CARD_TYPE_LABELS[card.cardType]}</Badge>
                          <span className="text-xs text-muted-foreground">{deckName}</span>
                          {card.fsrs.mastered && (
                            <Badge variant="success" className="font-semibold">
                              ✓ 已标熟
                            </Badge>
                          )}
                          {card.fsrs.suspended && (
                            <Badge variant="warning" className="font-semibold">
                              已暂停
                            </Badge>
                          )}
                        </div>

                        <div className="truncate text-[14.5px] font-semibold text-foreground">
                          {card.title ||
                            card.front.replace(/[#*`$]/g, '').trim().slice(0, 72)}
                        </div>

                        <div className="mt-1 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
                          <span className="tabular-nums">
                            {card.fsrs.state === 'new'
                              ? '状态：陌生新卡 (持久度 0%)'
                              : `记忆持久度 ${computeMemoryPersistence(
                                  card.fsrs
                                )}% · 半衰期 h=${getCardHalflife(card.fsrs).toFixed(
                                  1
                                )}d · 难度 ${toDhpDifficulty(card.fsrs.difficulty)}/18`}
                          </span>
                          <span className="tabular-nums">复习次数：{card.fsrs.reps}</span>
                          {card.tags.length > 0 && (
                            <span>标签：{card.tags.map((t) => `#${t}`).join(' ')}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => onToggleStarCard(card.id)}
                          title="星标重点"
                        >
                          <Star className={cn(card.starred && 'fill-hard text-hard')} />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => onToggleMasterCard(card.id)}
                          title={card.fsrs.mastered ? '取消标熟' : '一键标熟（不再排入常规复习）'}
                        >
                          <CheckCheck className={cn(card.fsrs.mastered && 'text-good')} />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => onToggleSuspendCard(card.id)}
                          title={card.fsrs.suspended ? '恢复学习' : '暂停此卡'}
                        >
                          <PauseCircle className={cn(card.fsrs.suspended && 'text-hard')} />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => onEditCard(card)}
                          title="编辑卡片"
                        >
                          <Edit3 />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-again hover:bg-again-soft hover:text-again"
                          onClick={() => onDeleteCard(card.id)}
                          title="删除卡片"
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Card Quick Preview Modal */}
      <Dialog open={!!previewCard} onOpenChange={(o) => !o && setPreviewCard(null)}>
        {previewCard && (
          <DialogContent
            className="max-h-[85vh] overflow-y-auto sm:max-w-[780px]"
            showCloseButton={false}
            aria-describedby={undefined}
          >
            <div className="flex items-center justify-between gap-3">
              <DialogTitle className="text-base">
                <Badge variant="soft">{CARD_TYPE_LABELS[previewCard.cardType]}预览</Badge>
              </DialogTitle>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const c = previewCard;
                    setPreviewCard(null);
                    onEditCard(c);
                  }}
                >
                  <Edit3 />
                  编辑此卡
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPreviewCard(null)}
                >
                  关闭
                </Button>
              </div>
            </div>
            <div className="min-w-0">
              <RichContent markdown={previewCard.front} revealAllCloze={true} />
              {previewCard.back && (
                <>
                  <div className="dmplan-answer-divider">答案与解析</div>
                  <RichContent markdown={previewCard.back} revealAllCloze={true} />
                </>
              )}
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* Create Deck Modal */}
      <Dialog open={showCreateModal} onOpenChange={(o) => !o && setShowCreateModal(false)}>
        <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
          <form className="flex flex-col gap-5" onSubmit={handleSubmitNewDeck}>
            <DialogHeader>
              <DialogTitle>新建知识牌组 / 子章节</DialogTitle>
            </DialogHeader>
            <div className="flex flex-col gap-4">
              <Field className="gap-2">
                <FieldLabel htmlFor="new-deck-name">牌组名称</FieldLabel>
                <Input
                  id="new-deck-name"
                  className="input-field"
                  required
                  placeholder="例如：概率图模型 / SLAM 后端优化"
                  value={newDeckName}
                  onChange={(e) => setNewDeckName(e.target.value)}
                />
              </Field>

              <Field className="gap-2">
                <FieldLabel htmlFor="new-deck-parent">上级目录（可选，支持树状归纳）</FieldLabel>
                <NativeSelect
                  id="new-deck-parent"
                  className="select-field"
                  value={newDeckParent}
                  onChange={(e) => setNewDeckParent(e.target.value)}
                >
                  <NativeSelectOption value="">作为顶级牌组</NativeSelectOption>
                  {flattenedDecks.map((d) => (
                    <NativeSelectOption key={d.id} value={d.id}>
                      {d.depth > 0 ? `${'— '.repeat(d.depth)}${d.name}` : d.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>

              <Field className="gap-2">
                <FieldLabel htmlFor="new-deck-desc">简介说明</FieldLabel>
                <Input
                  id="new-deck-desc"
                  className="input-field"
                  placeholder="简要描述本牌组涵盖的课程、教材或目标"
                  value={newDeckDesc}
                  onChange={(e) => setNewDeckDesc(e.target.value)}
                />
              </Field>

              <Field className="gap-2">
                <FieldTitle>主题标识色</FieldTitle>
                <div className="flex gap-2.5">
                  {DECK_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={c}
                      aria-pressed={newDeckColor === c}
                      onClick={() => setNewDeckColor(c)}
                      className={cn(
                        'size-7 cursor-pointer rounded-lg outline-none transition-transform duration-150 hover:scale-110 focus-visible:ring-[3px] focus-visible:ring-ring/50',
                        newDeckColor === c &&
                          'scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-background'
                      )}
                      style={{ background: c }}
                    />
                  ))}
                </div>
              </Field>
            </div>

            <DialogFooter className="mt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCreateModal(false)}
              >
                取消
              </Button>
              <Button type="submit">创建牌组</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Deck FSRS & Quota Settings Modal */}
      <Dialog
        open={showSettingsModal && !!activeDeck}
        onOpenChange={(o) => !o && setShowSettingsModal(false)}
      >
        {activeDeck && (
          <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>牌组学习参数 · {activeDeck.name}</DialogTitle>
            </DialogHeader>
            <div className="flex flex-col gap-5">
              <Field className="gap-2">
                <FieldLabel htmlFor="deck-daily-new">每日新卡上限 (张/天)</FieldLabel>
                <Input
                  id="deck-daily-new"
                  type="number"
                  min={0}
                  max={500}
                  className="input-field tabular-nums"
                  value={activeDeck.dailyNewLimit}
                  onChange={(e) =>
                    onUpdateDeck(activeDeck.id, {
                      dailyNewLimit: Math.max(0, Number(e.target.value)),
                    })
                  }
                />
              </Field>
              <Field className="gap-2">
                <FieldLabel htmlFor="deck-daily-review">每日最大复习上限 (张/天)</FieldLabel>
                <Input
                  id="deck-daily-review"
                  type="number"
                  min={10}
                  max={2000}
                  className="input-field tabular-nums"
                  value={activeDeck.dailyReviewLimit}
                  onChange={(e) =>
                    onUpdateDeck(activeDeck.id, {
                      dailyReviewLimit: Math.max(10, Number(e.target.value)),
                    })
                  }
                />
              </Field>
              <Field className="gap-2">
                <FieldLabel htmlFor="deck-retention">
                  FSRS 目标记忆保留率 ({Math.round(activeDeck.desiredRetention * 100)}%)
                </FieldLabel>
                <input
                  id="deck-retention"
                  type="range"
                  min={0.8}
                  max={0.97}
                  step={0.01}
                  className="w-full cursor-pointer accent-primary"
                  value={activeDeck.desiredRetention}
                  onChange={(e) =>
                    onUpdateDeck(activeDeck.id, {
                      desiredRetention: Number(e.target.value),
                    })
                  }
                />
                <FieldDescription className="text-xs">
                  推荐 90%：数值越高复习越密集，考前冲刺可调至 93%~95%。
                </FieldDescription>
              </Field>
            </div>

            <DialogFooter className="mt-2 flex-row justify-between sm:justify-between">
              <Button
                type="button"
                variant="destructive-soft"
                onClick={() => {
                  setShowSettingsModal(false);
                  onDeleteDeck(activeDeck.id);
                }}
              >
                <Trash2 />
                删除该牌组
              </Button>
              <Button type="button" onClick={() => setShowSettingsModal(false)}>
                完成保存
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
};
