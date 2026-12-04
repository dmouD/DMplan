import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CornerLeftUp,
  Download,
  Edit3,
  FolderInput,
  FolderPlus,
  FolderTree,
  GripVertical,
  Layers,
  PauseCircle,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  Star,
  Trash2,
} from 'lucide-react';
import { CardType, Deck, DMplanDatabase, StudyCard, StudySessionMode } from '../types/models';
import {
  buildDeckTree,
  canReparentDeck,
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
  onReparentDeck?: (deckId: string, parentId: string | null) => void;
  onMoveCards?: (cardIds: string[], targetDeckId: string) => void;
  onDeleteDeck: (deckId: string) => void;
  onEditCard: (card: StudyCard) => void;
  onNewCard: (deckId?: string) => void;
  onToggleStarCard: (cardId: string) => void;
  onToggleMasterCard: (cardId: string) => void;
  onToggleSuspendCard: (cardId: string) => void;
  onDeleteCard: (cardId: string) => void;
  onExportDeck: (deckId: string, format: 'md' | 'tsv') => void;
}

type DragPayload =
  | { kind: 'deck'; deckId: string }
  | { kind: 'cards'; cardIds: string[] };

const CARD_TYPE_LABELS: Record<CardType, string> = {
  basic: '问答题',
  cloze: '填空挖空',
  choice: '选择题',
  occlusion: '图片遮罩',
  passage: '长文精读',
};

const DECK_COLORS = ['#14B886', '#3B82F6', '#F59E0B', '#8B5CF6', '#F43F5E'];

const treeRowBaseClass =
  'group/tree relative flex w-full items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground outline-none transition-[background-color,color,box-shadow,transform,opacity] duration-150 hover:bg-muted';
const treeRowActiveClass =
  'is-active bg-primary/12 font-semibold text-brand-ink hover:bg-primary/14';
const treeRowDropClass =
  'bg-primary/16 ring-2 ring-primary text-brand-ink shadow-xs';

export const DecksView: React.FC<DecksViewProps> = ({
  db,
  selectedDeckId,
  onSelectDeck,
  onStartSession,
  onCreateDeck,
  onUpdateDeck,
  onReparentDeck,
  onMoveCards,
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

  // Tree collapse & drag-and-drop reparenting / card-drop state
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dropTargetId, setDropTargetId] = useState<'__root__' | string | null>(null);
  const dragPayloadRef = useRef<DragPayload | null>(null);

  // Card batch checkbox selection & move-to-deck state
  const [batchBarOpen, setBatchBarOpen] = useState(false);
  const [selectedCardIds, setSelectedCardIds] = useState<Set<string>>(() => new Set());
  const [moveTargetDeckId, setMoveTargetDeckId] = useState<string>('');
  const lastClickedCardIndexRef = useRef<number | null>(null);

  const activeDeck = selectedDeckId
    ? db.decks.find((d) => d.id === selectedDeckId) || null
    : null;
  const deckTree = useMemo(() => buildDeckTree(db.decks), [db.decks]);
  const flattenedDecks = useMemo(() => {
    const out: { id: string; name: string; depth: number; parentId: string | null }[] = [];
    const walk = (nodes: ReturnType<typeof buildDeckTree>) => {
      for (const n of nodes) {
        out.push({ id: n.id, name: n.name, depth: n.depth, parentId: n.parentId });
        if (n.children.length > 0) walk(n.children);
      }
    };
    walk(deckTree);
    return out;
  }, [deckTree]);

  const cardById = useMemo(() => {
    const m = new Map<string, StudyCard>();
    for (const c of db.cards) m.set(c.id, c);
    return m;
  }, [db.cards]);

  const deckCardTotals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const d of db.decks) {
      const desc = getDescendantDeckIds(db.decks, d.id);
      let count = 0;
      for (const c of db.cards) {
        if (desc.has(c.deckId) && !c.fsrs.suspended) count += 1;
      }
      totals.set(d.id, count);
    }
    return totals;
  }, [db.decks, db.cards]);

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

  // Prune any stale IDs if cards were deleted externally
  const activeSelectedIds = useMemo(() => {
    if (selectedCardIds.size === 0) return selectedCardIds;
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedCardIds) {
      if (cardById.has(id)) {
        next.add(id);
      } else {
        changed = true;
      }
    }
    return changed ? next : selectedCardIds;
  }, [selectedCardIds, cardById]);

  const resolvedTargetDeckId = useMemo(() => {
    if (moveTargetDeckId && db.decks.some((d) => d.id === moveTargetDeckId)) {
      return moveTargetDeckId;
    }
    if (selectedDeckId) {
      const firstChild = flattenedDecks.find((d) => d.parentId === selectedDeckId);
      if (firstChild) return firstChild.id;
    }
    const otherDeck = flattenedDecks.find((d) => d.id !== selectedDeckId);
    return otherDeck?.id || flattenedDecks[0]?.id || '';
  }, [moveTargetDeckId, db.decks, selectedDeckId, flattenedDecks]);

  const allFilteredSelected =
    filteredCards.length > 0 &&
    filteredCards.every((c) => activeSelectedIds.has(c.id));

  const showBatchBar = batchBarOpen || activeSelectedIds.size > 0;

  const commitReparentDeck = (deckId: string, nextParentId: string | null) => {
    if (!canReparentDeck(db.decks, deckId, nextParentId)) return;
    if (nextParentId) {
      setCollapsedIds((prev) => {
        if (!prev.has(nextParentId)) return prev;
        const next = new Set(prev);
        next.delete(nextParentId);
        return next;
      });
    }
    if (onReparentDeck) {
      onReparentDeck(deckId, nextParentId);
    } else {
      onUpdateDeck(deckId, { parentId: nextParentId });
    }
  };

  const commitMoveCards = (cardIds: string[], targetDeckId: string) => {
    if (!targetDeckId || cardIds.length === 0) return;
    onMoveCards?.(cardIds, targetDeckId);
    setSelectedCardIds(new Set());
    setBatchBarOpen(false);
    lastClickedCardIndexRef.current = null;
  };

  const clearDragState = () => {
    dragPayloadRef.current = null;
    setDragPayload(null);
    setDropTargetId(null);
  };

  const readActiveDrag = (e: React.DragEvent): DragPayload | null => {
    if (dragPayloadRef.current) return dragPayloadRef.current;
    try {
      const raw = e.dataTransfer?.getData('text/plain');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DragPayload;
      if (parsed && (parsed.kind === 'deck' || parsed.kind === 'cards')) {
        return parsed;
      }
    } catch {
      // Ignore external text drags
    }
    return null;
  };

  const canDropOnTarget = (
    payload: DragPayload | null,
    targetKey: '__root__' | string
  ): boolean => {
    if (!payload) return false;
    if (targetKey === '__root__') {
      return (
        payload.kind === 'deck' &&
        canReparentDeck(db.decks, payload.deckId, null)
      );
    }
    if (payload.kind === 'deck') {
      return canReparentDeck(db.decks, payload.deckId, targetKey);
    }
    return (
      Boolean(onMoveCards) &&
      payload.cardIds.some((id) => cardById.get(id)?.deckId !== targetKey)
    );
  };

  const handleTreeDragOver = (
    e: React.DragEvent,
    targetKey: '__root__' | string
  ) => {
    const payload = readActiveDrag(e);
    if (!payload) return;
    if (canDropOnTarget(payload, targetKey)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      if (dropTargetId !== targetKey) setDropTargetId(targetKey);
    } else {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      if (dropTargetId === targetKey) setDropTargetId(null);
    }
  };

  const handleTreeDrop = (
    e: React.DragEvent,
    targetKey: '__root__' | string
  ) => {
    const payload = readActiveDrag(e);
    clearDragState();
    if (!payload || !canDropOnTarget(payload, targetKey)) return;
    e.preventDefault();
    e.stopPropagation();
    if (payload.kind === 'deck') {
      commitReparentDeck(payload.deckId, targetKey === '__root__' ? null : targetKey);
    } else if (targetKey !== '__root__') {
      commitMoveCards(payload.cardIds, targetKey);
    }
  };

  const toggleCollapseDeck = (e: React.MouseEvent, deckId: string) => {
    e.stopPropagation();
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(deckId)) {
        next.delete(deckId);
      } else {
        next.add(deckId);
      }
      return next;
    });
  };

  const handleToggleCardCheckbox = (
    e: React.MouseEvent,
    cardId: string,
    rowIndex: number
  ) => {
    e.stopPropagation();
    setSelectedCardIds((prev) => {
      const next = new Set(prev);
      const willSelect = !next.has(cardId);
      if (
        e.shiftKey &&
        lastClickedCardIndexRef.current !== null &&
        lastClickedCardIndexRef.current < filteredCards.length
      ) {
        const start = Math.min(lastClickedCardIndexRef.current, rowIndex);
        const end = Math.max(lastClickedCardIndexRef.current, rowIndex);
        for (let i = start; i <= end; i++) {
          const id = filteredCards[i]?.id;
          if (!id) continue;
          if (willSelect) {
            next.add(id);
          } else {
            next.delete(id);
          }
        }
      } else if (willSelect) {
        next.add(cardId);
      } else {
        next.delete(cardId);
      }
      return next;
    });
    lastClickedCardIndexRef.current = rowIndex;
  };

  const handleToggleSelectAllFiltered = () => {
    if (filteredCards.length === 0) return;
    setSelectedCardIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const c of filteredCards) next.delete(c.id);
      } else {
        for (const c of filteredCards) next.add(c.id);
      }
      return next;
    });
  };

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
    nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isCollapsed = collapsedIds.has(node.id);
      const isSelected = selectedDeckId === node.id;
      const isDropTarget = dropTargetId === node.id;
      const isDraggingSelf =
        dragPayload?.kind === 'deck' && dragPayload.deckId === node.id;
      const isBlockedDeckTarget =
        dragPayload?.kind === 'deck' &&
        !isDraggingSelf &&
        !canReparentDeck(db.decks, dragPayload.deckId, node.id);

      return (
        <React.Fragment key={node.id}>
          <div
            draggable
            data-testid={`deck-tree-node-${node.id}`}
            data-deck-id={node.id}
            style={node.depth > 0 ? { paddingLeft: 8 + node.depth * 14 } : undefined}
            onDragStart={(e) => {
              e.stopPropagation();
              const payload: DragPayload = { kind: 'deck', deckId: node.id };
              dragPayloadRef.current = payload;
              setDragPayload(payload);
              if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', JSON.stringify(payload));
              }
            }}
            onDragEnd={clearDragState}
            onDragOver={(e) => handleTreeDragOver(e, node.id)}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropTargetId((cur) => (cur === node.id ? null : cur));
              }
            }}
            onDrop={(e) => handleTreeDrop(e, node.id)}
            className={cn(
              treeRowBaseClass,
              isSelected && !isDropTarget && treeRowActiveClass,
              isDropTarget && treeRowDropClass,
              isDraggingSelf && 'opacity-45',
              isBlockedDeckTarget && 'opacity-55'
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <span
                aria-hidden="true"
                title="按住拖动到其他牌组可设为子章节"
                className="flex size-4 shrink-0 cursor-grab items-center justify-center text-muted-foreground/45 transition-colors group-hover/tree:text-muted-foreground active:cursor-grabbing"
              >
                <GripVertical className="size-3.5" />
              </span>

              {hasChildren && (
                <button
                  type="button"
                  data-testid={`deck-tree-collapse-${node.id}`}
                  aria-label={isCollapsed ? `展开 ${node.name}` : `折叠 ${node.name}`}
                  onClick={(e) => toggleCollapseDeck(e, node.id)}
                  className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground"
                >
                  {isCollapsed ? (
                    <ChevronRight className="size-3.5" />
                  ) : (
                    <ChevronDown className="size-3.5" />
                  )}
                </button>
              )}

              <button
                type="button"
                title={node.name}
                onClick={() => onSelectDeck(node.id)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {node.depth === 0 ? (
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: node.accentColor }}
                  />
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">└</span>
                )}
                <span className="truncate">{node.name}</span>
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {isDropTarget ? (
                <span className="rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground shadow-xs">
                  {dragPayload?.kind === 'cards' ? '移入此组' : '设为子章节'}
                </span>
              ) : (
                <>
                  {node.depth > 0 && !dragPayload && (
                    <button
                      type="button"
                      data-testid={`deck-promote-${node.id}`}
                      title="移出上级目录，升为顶级牌组"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitReparentDeck(node.id, null);
                      }}
                      className="hidden size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-primary group-hover/tree:inline-flex"
                    >
                      <CornerLeftUp className="size-3" />
                    </button>
                  )}
                  <Badge variant="soft" className="tabular-nums">
                    {deckCardTotals.get(node.id) ?? 0}
                  </Badge>
                </>
              )}
            </div>
          </div>

          {hasChildren && !isCollapsed && renderDeckTreeNodes(node.children)}
        </React.Fragment>
      );
    });

  // Valid parent choices when editing `activeDeck` in Settings modal (exclude self & descendants)
  const validParentDecksForActive = useMemo(() => {
    if (!activeDeck) return [];
    const selfAndDesc = getDescendantDeckIds(db.decks, activeDeck.id);
    return flattenedDecks.filter((d) => !selfAndDesc.has(d.id));
  }, [activeDeck, db.decks, flattenedDecks]);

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
              : '支持多级目录拖拽归纳、批量勾选卡片跨章节调组，以及独立设置每日复习上限。'}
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
                <span>牌组与目录设置</span>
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
      <div className="grid items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* Left Tree Selector with Drag-and-Drop Hierarchy */}
        <Card className="gap-1 px-3.5 py-3.5 lg:sticky lg:top-4">
          <div className="flex items-center justify-between gap-1.5 px-2.5 pt-1 pb-0.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            <span className="flex items-center gap-1.5">
              <FolderTree className="size-3.5 text-primary" />
              <span>目录层级筛选</span>
            </span>
          </div>
          {db.decks.length > 0 && (
            <div
              className={cn(
                'mb-1 rounded-md px-2.5 py-1 text-[11.5px] leading-snug transition-colors',
                dragPayload
                  ? 'bg-primary/10 font-medium text-brand-ink'
                  : 'text-muted-foreground/85'
              )}
            >
              {dragPayload?.kind === 'deck'
                ? '拖至目标牌组设为子章节，或拖回「全部牌组汇总」升为顶级'
                : dragPayload?.kind === 'cards'
                ? `拖动 ${dragPayload.cardIds.length} 张卡片至目标牌组即可移入`
                : '按住牌组拖到其他牌组上可归为子章节'}
            </div>
          )}

          <div
            data-testid="deck-tree-root"
            onDragOver={(e) => handleTreeDragOver(e, '__root__')}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropTargetId((cur) => (cur === '__root__' ? null : cur));
              }
            }}
            onDrop={(e) => handleTreeDrop(e, '__root__')}
            className={cn(
              treeRowBaseClass,
              selectedDeckId === null && dropTargetId !== '__root__' && treeRowActiveClass,
              dropTargetId === '__root__' && treeRowDropClass
            )}
          >
            <button
              type="button"
              onClick={() => onSelectDeck(null)}
              className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className="truncate pl-1">全部牌组汇总</span>
              {dropTargetId === '__root__' ? (
                <span className="rounded-md bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground shadow-xs">
                  升为顶级
                </span>
              ) : (
                <Badge variant="soft" className="tabular-nums">
                  {db.cards.length}
                </Badge>
              )}
            </button>
          </div>

          {renderDeckTreeNodes(deckTree)}
        </Card>

        {/* Right Card Browser */}
        <Card className="gap-4 py-5">
          <CardContent className="flex flex-col gap-4 px-5">
            {/* Search, Filters & Quick Batch-Move Trigger */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-0 flex-[1_1_220px]">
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
                containerClassName="w-[136px]"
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
                containerClassName="w-[136px]"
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

              {onMoveCards && db.decks.length > 0 && (
                <Button
                  type="button"
                  variant={showBatchBar ? 'soft' : 'outline'}
                  data-testid="toggle-batch-move-btn"
                  onClick={() => {
                    if (showBatchBar) {
                      setBatchBarOpen(false);
                      setSelectedCardIds(new Set());
                      lastClickedCardIndexRef.current = null;
                    } else {
                      setBatchBarOpen(true);
                    }
                  }}
                  title="快捷勾选多张卡片，一键调配至其他牌组或子章节"
                >
                  <FolderInput className="size-4" />
                  <span>
                    {activeSelectedIds.size > 0
                      ? `批量调组 (${activeSelectedIds.size})`
                      : '批量选卡调组'}
                  </span>
                </Button>
              )}
            </div>

            {/* Batch Move Action Bar (appears when toggled or as soon as any card checkbox is ticked) */}
            {onMoveCards && showBatchBar && (
              <div
                data-testid="batch-move-bar"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/35 bg-primary/[0.06] px-3 py-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="batch-select-all-btn"
                    disabled={filteredCards.length === 0}
                    onClick={handleToggleSelectAllFiltered}
                  >
                    {allFilteredSelected ? (
                      <CheckSquare className="size-3.5 text-primary" />
                    ) : (
                      <Square className="size-3.5" />
                    )}
                    <span>
                      {allFilteredSelected
                        ? `取消全选 (${filteredCards.length})`
                        : `全选当前列表 (${filteredCards.length})`}
                    </span>
                  </Button>

                  <Badge variant="soft" className="tabular-nums">
                    已勾选 {activeSelectedIds.size} 张
                  </Badge>
                  <span className="hidden text-xs text-muted-foreground 2xl:inline">
                    支持 Shift 连选或拖入左侧目录
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-foreground/80">
                    调至：
                  </span>
                  <NativeSelect
                    id="batch-move-target-deck"
                    data-testid="batch-move-target-select"
                    className="select-field h-8 text-xs"
                    containerClassName="w-[172px]"
                    aria-label="目标牌组或子章节"
                    value={resolvedTargetDeckId}
                    onChange={(e) => setMoveTargetDeckId(e.target.value)}
                  >
                    {flattenedDecks.map((d) => (
                      <NativeSelectOption key={d.id} value={d.id}>
                        {d.depth > 0 ? `${'　'.repeat(d.depth - 1)}└ ${d.name}` : d.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>

                  <Button
                    type="button"
                    size="sm"
                    data-testid="batch-move-submit-btn"
                    disabled={activeSelectedIds.size === 0 || !resolvedTargetDeckId}
                    onClick={() =>
                      commitMoveCards(
                        Array.from(activeSelectedIds),
                        resolvedTargetDeckId
                      )
                    }
                  >
                    <FolderInput className="size-3.5" />
                    <span>移入所选牌组</span>
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="batch-move-cancel-btn"
                    onClick={() => {
                      setBatchBarOpen(false);
                      setSelectedCardIds(new Set());
                      lastClickedCardIndexRef.current = null;
                    }}
                  >
                    收起
                  </Button>
                </div>
              </div>
            )}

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
                {filteredCards.map((card, rowIdx) => {
                  const deckName =
                    db.decks.find((d) => d.id === card.deckId)?.name || '默认牌组';
                  const isChecked = activeSelectedIds.has(card.id);
                  const cardDisplayTitle =
                    card.title ||
                    card.front.replace(/[#*`$]/g, '').trim().slice(0, 72);

                  return (
                    <div
                      key={card.id}
                      draggable={Boolean(onMoveCards)}
                      onDragStart={(e) => {
                        if (!onMoveCards) return;
                        const ids = isChecked
                          ? Array.from(activeSelectedIds)
                          : [card.id];
                        const payload: DragPayload = { kind: 'cards', cardIds: ids };
                        dragPayloadRef.current = payload;
                        setDragPayload(payload);
                        if (e.dataTransfer) {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', JSON.stringify(payload));
                        }
                      }}
                      onDragEnd={clearDragState}
                      className={cn(
                        'list-row-enter group/row flex items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-[background-color,border-color,box-shadow] duration-150 hover:border-primary/35 hover:shadow-sm',
                        card.fsrs.suspended
                          ? 'bg-muted opacity-80'
                          : isChecked
                          ? 'border-primary/55 bg-primary/[0.06] shadow-xs'
                          : 'bg-subtle hover:bg-card'
                      )}
                    >
                      {onMoveCards && (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isChecked}
                          aria-label={`选择卡片 ${cardDisplayTitle}`}
                          data-testid={`card-checkbox-${card.id}`}
                          title="勾选卡片以调配至其他牌组（按住 Shift 可连选）"
                          onClick={(e) => handleToggleCardCheckbox(e, card.id, rowIdx)}
                          className={cn(
                            'grid size-[18px] shrink-0 cursor-pointer place-items-center rounded-[5px] border-2 outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-ring/60',
                            isChecked
                              ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                              : 'border-slate-400/90 bg-card text-transparent hover:border-primary dark:border-slate-500'
                          )}
                        >
                          <Check className="size-3 stroke-[3]" />
                        </button>
                      )}

                      <div
                        className="min-w-0 flex-1 cursor-pointer"
                        onClick={(e) => {
                          if (e.shiftKey && onMoveCards) {
                            handleToggleCardCheckbox(e, card.id, rowIdx);
                            return;
                          }
                          setPreviewCard(card);
                        }}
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
                          {cardDisplayTitle}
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

      {/* Deck Hierarchy, Name & Quota Settings Modal */}
      <Dialog
        open={showSettingsModal && !!activeDeck}
        onOpenChange={(o) => !o && setShowSettingsModal(false)}
      >
        {activeDeck && (
          <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>牌组与目录设置 · {activeDeck.name}</DialogTitle>
            </DialogHeader>
            <div className="flex flex-col gap-4">
              <Field className="gap-2">
                <FieldLabel htmlFor="deck-edit-name">牌组名称</FieldLabel>
                <Input
                  id="deck-edit-name"
                  className="input-field"
                  value={activeDeck.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    if (nextName.trim()) {
                      onUpdateDeck(activeDeck.id, { name: nextName });
                    }
                  }}
                />
              </Field>

              <Field className="gap-2">
                <FieldLabel htmlFor="deck-edit-parent">上级目录（父牌组）</FieldLabel>
                <NativeSelect
                  id="deck-edit-parent"
                  className="select-field"
                  value={activeDeck.parentId || ''}
                  onChange={(e) =>
                    commitReparentDeck(activeDeck.id, e.target.value || null)
                  }
                >
                  <NativeSelectOption value="">作为顶级牌组</NativeSelectOption>
                  {validParentDecksForActive.map((d) => (
                    <NativeSelectOption key={d.id} value={d.id}>
                      {d.depth > 0 ? `${'— '.repeat(d.depth)}${d.name}` : d.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>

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
