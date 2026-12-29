import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerLeftUp,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Folder,
  FolderInput,
  FolderPlus,
  FolderTree,
  GripVertical,
  Layers,
  MoreHorizontal,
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
  BuildStudySessionOptions,
  canReparentDeck,
  computeAllDeckStatsMap,
  computeDeckStats,
  DeckNode,
  getDescendantDeckIds,
} from '../core/analytics';
import {
  computeDeckSelectionMap,
  countDirectCardsByDeck,
} from '../core/studyScope';
import { isCardDue } from '../core/fsrs';
import { useStudyClock } from '../core/studyClock';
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
  DialogDescription,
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
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

interface DecksViewProps {
  db: DMplanDatabase;
  selectedDeckId: string | null;
  onSelectDeck: (deckId: string | null) => void;
  onStartSession: (
    deckId: string | null,
    mode: StudySessionMode,
    options?: BuildStudySessionOptions
  ) => void;
  onCreateDeck: (deck: Omit<Deck, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onUpdateDeck: (deckId: string, patch: Partial<Deck>) => void;
  onToggleDeckIncluded?: (deckId: string) => void;
  onSetDeckStudyIncluded?: (deckId: string, included: boolean) => void;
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

interface DeckContextMenuState {
  deckId: string;
  x: number;
  y: number;
}

const CARD_TYPE_LABELS: Record<CardType, string> = {
  basic: '问答题',
  cloze: '填空挖空',
  choice: '选择题',
  occlusion: '图片遮罩',
  passage: '长文精读',
};

const DECK_COLORS = ['#14B886', '#3B82F6', '#F59E0B', '#8B5CF6', '#F43F5E'];

const INITIAL_VISIBLE_CARDS = 48;
const LOAD_MORE_STEP = 72;
const MAX_ANIMATED_CARD_ROWS = 12;

const treeRowBaseClass =
  'group/tree relative flex w-full items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground outline-none transition-[background-color,color,box-shadow,transform,opacity] duration-150 hover:bg-muted';
const treeRowActiveClass =
  'is-active bg-primary/12 font-semibold text-brand-ink hover:bg-primary/14';
const treeRowDropClass =
  'bg-primary/16 ring-2 ring-primary text-brand-ink shadow-xs';

interface DeckCardRowProps {
  card: StudyCard;
  rowIdx: number;
  deckName: string;
  isChecked: boolean;
  canMoveCards: boolean;
  animateEnter: boolean;
  onCheckboxClick: (e: React.MouseEvent, cardId: string, rowIdx: number) => void;
  onRowClick: (e: React.MouseEvent, card: StudyCard, rowIdx: number) => void;
  onRowDragStart: (e: React.DragEvent, cardId: string) => void;
  onRowDragEnd: () => void;
  onToggleStarCard: (cardId: string) => void;
  onToggleMasterCard: (cardId: string) => void;
  onToggleSuspendCard: (cardId: string) => void;
  onEditCard: (card: StudyCard) => void;
  onDeleteCard: (cardId: string) => void;
}

const DeckCardRow = React.memo<DeckCardRowProps>(function DeckCardRow({
  card,
  rowIdx,
  deckName,
  isChecked,
  canMoveCards,
  animateEnter,
  onCheckboxClick,
  onRowClick,
  onRowDragStart,
  onRowDragEnd,
  onToggleStarCard,
  onToggleMasterCard,
  onToggleSuspendCard,
  onEditCard,
  onDeleteCard,
}) {
  const cardDisplayTitle = useMemo(
    () =>
      card.title ||
      card.front
        .slice(0, 180)
        .replace(/[#*`$]/g, '')
        .trim()
        .slice(0, 72),
    [card.title, card.front]
  );

  const memoryStatusText = useMemo(() => {
    if (card.fsrs.state === 'new') {
      return '状态：陌生新卡 (持久度 0%)';
    }
    return `记忆持久度 ${computeMemoryPersistence(card.fsrs)}% · 半衰期 h=${getCardHalflife(
      card.fsrs
    ).toFixed(1)}d · 难度 ${toDhpDifficulty(card.fsrs.difficulty)}/18`;
  }, [card.fsrs]);

  const tagsLabel = useMemo(
    () => (card.tags.length > 0 ? `标签：${card.tags.map((t) => `#${t}`).join(' ')}` : ''),
    [card.tags]
  );

  return (
    <div
      draggable={canMoveCards}
      onDragStart={canMoveCards ? (e) => onRowDragStart(e, card.id) : undefined}
      onDragEnd={canMoveCards ? onRowDragEnd : undefined}
      className={cn(
        'deck-card-row group/row flex items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-[background-color,border-color,box-shadow] duration-150 hover:border-primary/35 hover:shadow-sm',
        animateEnter && 'list-row-enter',
        card.fsrs.suspended
          ? 'bg-muted opacity-80'
          : isChecked
          ? 'border-primary/55 bg-primary/[0.06] shadow-xs'
          : 'bg-subtle hover:bg-card'
      )}
    >
      {canMoveCards && (
        <button
          type="button"
          role="checkbox"
          aria-checked={isChecked}
          aria-label={`选择卡片 ${cardDisplayTitle}`}
          data-testid={`card-checkbox-${card.id}`}
          title="勾选卡片以调配至其他牌组（按住 Shift 可连选）"
          onClick={(e) => onCheckboxClick(e, card.id, rowIdx)}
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
        onClick={(e) => onRowClick(e, card, rowIdx)}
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
          <span className="tabular-nums">{memoryStatusText}</span>
          <span className="tabular-nums">复习次数：{card.fsrs.reps}</span>
          {tagsLabel && <span>{tagsLabel}</span>}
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
});

export const DecksView: React.FC<DecksViewProps> = ({
  db,
  selectedDeckId,
  onSelectDeck,
  onStartSession,
  onCreateDeck,
  onUpdateDeck,
  onToggleDeckIncluded,
  onSetDeckStudyIncluded,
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

  // When a selected deck has child sub-chapters, prioritize showing sub-chapters first;
  // user can optionally expand all descendant cards if desired.
  const [showAllDescendantCards, setShowAllDescendantCards] = useState(false);

  // Create Deck form state
  const [newDeckName, setNewDeckName] = useState('');
  const [newDeckDesc, setNewDeckDesc] = useState('');
  const [newDeckParent, setNewDeckParent] = useState<string>('');
  const [newDeckColor, setNewDeckColor] = useState('#14B886');

  // Buffered Edit Deck Dialog state (supports editing ANY deck via right-click or header button)
  const [editingDeckId, setEditingDeckId] = useState<string | null>(null);
  const [editDeckName, setEditDeckName] = useState('');
  const [editDeckDesc, setEditDeckDesc] = useState('');
  const [editDeckParent, setEditDeckParent] = useState<string>('');
  const [editDeckColor, setEditDeckColor] = useState('#14B886');
  const [editDailyNew, setEditDailyNew] = useState(20);
  const [editDailyReview, setEditDailyReview] = useState(120);
  const [editRetention, setEditRetention] = useState(0.9);
  const [editStudyIncluded, setEditStudyIncluded] = useState(true);
  const [editStudyIncludedInitial, setEditStudyIncludedInitial] = useState(true);

  // Delete Deck Confirmation Dialog state
  const [deletingDeckId, setDeletingDeckId] = useState<string | null>(null);

  // Right-click Context Menu state
  const [contextMenu, setContextMenu] = useState<DeckContextMenuState | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  // Tree expand/collapse & drag-and-drop reparenting / card-drop state (default: collapsed on entry)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dropTargetId, setDropTargetId] = useState<'__root__' | string | null>(null);
  const dragPayloadRef = useRef<DragPayload | null>(null);

  // Card batch checkbox selection & move-to-deck state
  const [batchBarOpen, setBatchBarOpen] = useState(false);
  const [selectedCardIds, setSelectedCardIds] = useState<Set<string>>(() => new Set());
  const [moveTargetDeckId, setMoveTargetDeckId] = useState<string>('');
  const lastClickedCardIndexRef = useRef<number | null>(null);
  const [visibleLimit, setVisibleLimit] = useState<number>(INITIAL_VISIBLE_CARDS);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  // A batch move must never include hidden selections from the previous deck.
  useEffect(() => {
    setShowAllDescendantCards(false);
    setSelectedCardIds((ids) => ids.size ? new Set() : ids);
    setMoveTargetDeckId('');
    setBatchBarOpen(false);
  }, [selectedDeckId]);

  const normalizedQuery = query.trim().toLowerCase();

  // Reset progressive window limit on deck / filter / search transitions so mount & switching stay <8ms
  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_CARDS);
    lastClickedCardIndexRef.current = null;
  }, [
    selectedDeckId,
    typeFilter,
    stateFilter,
    normalizedQuery,
    showAllDescendantCards,
  ]);

  // Dismiss right-click context menu on outside click, Escape, scroll, or resize
  useEffect(() => {
    if (!contextMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (contextMenuRef.current?.contains(e.target as Node | null)) return;
      setContextMenu(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const handleDismiss = () => setContextMenu(null);

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('scroll', handleDismiss, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('scroll', handleDismiss, true);
    };
  }, [contextMenu]);

  const deckById = useMemo(() => {
    const m = new Map<string, Deck>();
    for (const d of db.decks) m.set(d.id, d);
    return m;
  }, [db.decks]);

  const activeDeck = selectedDeckId ? deckById.get(selectedDeckId) || null : null;
  const editingDeck = editingDeckId ? deckById.get(editingDeckId) || null : null;
  const deletingDeck = deletingDeckId ? deckById.get(deletingDeckId) || null : null;
  const contextMenuDeck = contextMenu ? deckById.get(contextMenu.deckId) || null : null;

  const liveNow = useStudyClock(db.settings.dayRolloverHour);

  const statsSnapshot = useMemo(
    () =>
      computeAllDeckStatsMap(
        {
          decks: db.decks,
          cards: db.cards,
          reviewLogs: db.reviewLogs,
          settings: db.settings,
        },
        liveNow
      ),
    [db.decks, db.cards, db.reviewLogs, db.settings, liveNow]
  );

  const deckTree = statsSnapshot.deckTree;
  const deckCardTotals = statsSnapshot.activeTotalByDeckId;
  const selectionMap = useMemo(
    () => computeDeckSelectionMap(deckTree, countDirectCardsByDeck(db.cards)),
    [deckTree, db.cards]
  );
  const activeDeckSelection = activeDeck ? selectionMap.get(activeDeck.id) ?? null : null;
  const isActiveDeckFullyExcluded = activeDeckSelection?.state === 'unchecked';
  const rawStatsSnapshot = useMemo(
    () =>
      isActiveDeckFullyExcluded
        ? computeAllDeckStatsMap(
            {
              decks: db.decks,
              cards: db.cards,
              reviewLogs: db.reviewLogs,
              settings: db.settings,
            },
            liveNow,
            undefined,
            { respectStudyScope: false }
          )
        : null,
    [isActiveDeckFullyExcluded, db.decks, db.cards, db.reviewLogs, db.settings, liveNow]
  );
  const totalActiveCardsAll = useMemo(
    () => db.cards.filter((c) => !c.fsrs.suspended).length,
    [db.cards]
  );

  const { flattenedDecks, deckNodeById, expandableTreeIds } = useMemo(() => {
    const flat: { id: string; name: string; depth: number; parentId: string | null }[] = [];
    const nodeMap = new Map<string, DeckNode>();
    const expandable: string[] = [];
    const walk = (nodes: DeckNode[]) => {
      for (const n of nodes) {
        nodeMap.set(n.id, n);
        flat.push({ id: n.id, name: n.name, depth: n.depth, parentId: n.parentId });
        if (n.children.length > 0) {
          expandable.push(n.id);
          walk(n.children);
        }
      }
    };
    walk(deckTree);
    return {
      flattenedDecks: flat,
      deckNodeById: nodeMap,
      expandableTreeIds: expandable,
    };
  }, [deckTree]);

  const hasAnyVisibleExpanded = useMemo(
    () => deckTree.some((r) => r.children.length > 0 && expandedIds.has(r.id)),
    [deckTree, expandedIds]
  );
  const allTreeCollapsed = expandableTreeIds.length > 0 && !hasAnyVisibleExpanded;

  // Direct sub-chapters of the currently selected deck (O(1) map lookup)
  const directSubDecks = useMemo<DeckNode[]>(() => {
    if (!selectedDeckId) return [];
    return deckNodeById.get(selectedDeckId)?.children ?? [];
  }, [deckNodeById, selectedDeckId]);

  const hasSubDecks = directSubDecks.length > 0;

  // Breadcrumb ancestor chain for activeDeck
  const breadcrumbs = useMemo<Deck[]>(() => {
    if (!activeDeck) return [];
    const chain: Deck[] = [];
    const seen = new Set<string>();
    let cur: Deck | undefined = activeDeck;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? deckById.get(cur.parentId) : undefined;
    }
    return chain;
  }, [activeDeck, deckById]);

  const cardById = useMemo(() => {
    const m = new Map<string, StudyCard>();
    for (const c of db.cards) m.set(c.id, c);
    return m;
  }, [db.cards]);

  const scopeIds = useMemo(
    () => getDescendantDeckIds(db.decks, selectedDeckId),
    [db.decks, selectedDeckId]
  );

  const stats = useMemo(() => {
    if (!selectedDeckId) return statsSnapshot.globalStats;
    return (
      statsSnapshot.statsByDeckId.get(selectedDeckId) ??
      computeDeckStats(db, selectedDeckId, liveNow)
    );
  }, [selectedDeckId, statsSnapshot, db, liveNow]);

  // Count cards directly attached to `selectedDeckId` (O(1) pre-aggregated lookup)
  const directCardCount = selectedDeckId
    ? statsSnapshot.directTotalByDeckId.get(selectedDeckId) ?? 0
    : db.cards.length;

  const isSearchingOrExpanded = Boolean(normalizedQuery) || showAllDescendantCards;

  const filteredCards = useMemo(() => {
    return db.cards.filter((c) => {
      // When a deck with sub-chapters is selected and not searching/expanded,
      // only show direct unfiled cards belonging to this deck (sub-chapter cards live inside their sub-chapters).
      if (selectedDeckId === null) {
        if (!scopeIds.has(c.deckId)) return false;
      } else if (hasSubDecks && !isSearchingOrExpanded) {
        if (c.deckId !== selectedDeckId) return false;
      } else {
        if (!scopeIds.has(c.deckId)) return false;
      }

      if (typeFilter !== 'all' && c.cardType !== typeFilter) return false;
      const pending = statsSnapshot.readyConsolidationIds.has(c.id);
      if (stateFilter === 'new' && (c.fsrs.state !== 'new' || pending)) return false;
      if (
        stateFilter === 'due' &&
        !pending &&
        !isCardDue(c.fsrs, liveNow, db.settings.dayRolloverHour)
      ) {
        return false;
      }
      if (stateFilter === 'mastered' && !c.fsrs.mastered && c.fsrs.stability < 21) {
        return false;
      }
      if (stateFilter === 'starred' && !c.starred) return false;

      if (normalizedQuery) {
        const matchTitle = c.title
          ? c.title.toLowerCase().includes(normalizedQuery)
          : false;
        if (!matchTitle) {
          const matchTag = c.tags.some((t) =>
            t.toLowerCase().includes(normalizedQuery)
          );
          if (
            !matchTag &&
            !c.front.toLowerCase().includes(normalizedQuery) &&
            !c.back.toLowerCase().includes(normalizedQuery)
          ) {
            return false;
          }
        }
      }
      return true;
    });
  }, [
    db.cards,
    db.settings.dayRolloverHour,
    statsSnapshot.readyConsolidationIds,
    liveNow,
    selectedDeckId,
    scopeIds,
    hasSubDecks,
    isSearchingOrExpanded,
    typeFilter,
    stateFilter,
    normalizedQuery,
  ]);

  const visibleCards = useMemo(
    () =>
      filteredCards.length > visibleLimit
        ? filteredCards.slice(0, visibleLimit)
        : filteredCards,
    [filteredCards, visibleLimit]
  );
  const remainingCardsCount = Math.max(0, filteredCards.length - visibleCards.length);

  // Seamless scroll-ahead window expansion before user reaches bottom of <main>
  useEffect(() => {
    if (remainingCardsCount <= 0) return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;
    const scrollRoot = sentinel.closest('main');

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            setVisibleLimit((cur) =>
              Math.min(filteredCards.length, cur + LOAD_MORE_STEP)
            );
          }
        },
        {
          root: scrollRoot,
          rootMargin: '520px 0px',
        }
      );
      observer.observe(sentinel);
    }

    const handleScroll = () => {
      if (!scrollRoot) return;
      const distanceToBottom =
        scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight;
      if (distanceToBottom < 520) {
        setVisibleLimit((cur) =>
          Math.min(filteredCards.length, cur + LOAD_MORE_STEP)
        );
      }
    };

    scrollRoot?.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      observer?.disconnect();
      scrollRoot?.removeEventListener('scroll', handleScroll);
    };
  }, [remainingCardsCount, filteredCards.length]);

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

  // Should we show the card list area below sub-chapters?
  // - Always when `!hasSubDecks` (leaf chapter or "全部牌组汇总")
  // - Also when `hasSubDecks` AND (`directCardCount > 0` OR `isSearchingOrExpanded`)
  const shouldShowCardSection =
    !hasSubDecks || directCardCount > 0 || isSearchingOrExpanded;

  const openEditDeckDialog = (deck: Deck) => {
    setContextMenu(null);
    setEditingDeckId(deck.id);
    setEditDeckName(deck.name);
    setEditDeckDesc(deck.description);
    setEditDeckParent(deck.parentId || '');
    setEditDeckColor(deck.accentColor || '#14B886');
    setEditDailyNew(deck.dailyNewLimit);
    setEditDailyReview(deck.dailyReviewLimit);
    setEditRetention(deck.desiredRetention);
    const initialIncluded = selectionMap.get(deck.id)?.state !== 'unchecked';
    setEditStudyIncluded(initialIncluded);
    setEditStudyIncludedInitial(initialIncluded);
  };

  const openCreateSubDeckDialog = (parentId: string | null) => {
    setContextMenu(null);
    setNewDeckParent(parentId || '');
    setShowCreateModal(true);
  };

  const openDeckContextMenu = (
    e: React.MouseEvent,
    deckId: string,
    anchorEl?: HTMLElement | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 204;
    const menuHeight = 236;
    let rawX = e.clientX;
    let rawY = e.clientY;
    if ((!rawX && !rawY) && anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      rawX = rect.right - 8;
      rawY = rect.bottom + 4;
    }
    const maxX = typeof window !== 'undefined' ? Math.max(8, window.innerWidth - menuWidth - 8) : rawX;
    const maxY = typeof window !== 'undefined' ? Math.max(8, window.innerHeight - menuHeight - 8) : rawY;
    setContextMenu({
      deckId,
      x: Math.min(Math.max(8, rawX), maxX),
      y: Math.min(Math.max(8, rawY), maxY),
    });
  };

  const commitReparentDeck = (deckId: string, nextParentId: string | null) => {
    if (!canReparentDeck(db.decks, deckId, nextParentId)) return;
    if (nextParentId) {
      setExpandedIds((prev) => {
        const next = new Set(prev);
        let curId: string | null = nextParentId;
        const seen = new Set<string>();
        while (curId && !seen.has(curId)) {
          seen.add(curId);
          next.add(curId);
          curId = deckById.get(curId)?.parentId ?? null;
        }
        return next;
      });
    }
    if (onReparentDeck) {
      onReparentDeck(deckId, nextParentId);
    } else {
      onUpdateDeck(deckId, { parentId: nextParentId });
    }
  };

  const handleSaveEditedDeck = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDeck || !editDeckName.trim()) return;
    const nextParent = editDeckParent || null;
    onUpdateDeck(editingDeck.id, {
      name: editDeckName.trim(),
      description: editDeckDesc.trim() || '自定义知识牌组',
      accentColor: editDeckColor,
      dailyNewLimit: Math.max(0, Number(editDailyNew) || 0),
      dailyReviewLimit: Math.max(10, Number(editDailyReview) || 10),
      desiredRetention: Math.min(0.97, Math.max(0.8, Number(editRetention) || 0.9)),
    });
    if ((editingDeck.parentId ?? null) !== nextParent) {
      commitReparentDeck(editingDeck.id, nextParent);
    }
    if (editStudyIncluded !== editStudyIncludedInitial) {
      onSetDeckStudyIncluded?.(editingDeck.id, editStudyIncluded);
    }
    setEditingDeckId(null);
  };

  const commitMoveCards = (cardIds: string[], targetDeckId: string) => {
    if (!targetDeckId || cardIds.length === 0) return;
    onMoveCards?.(cardIds, targetDeckId);
    setSelectedCardIds(new Set());
    setBatchBarOpen(false);
    lastClickedCardIndexRef.current = null;
  };

  const clearDragState = useCallback(() => {
    dragPayloadRef.current = null;
    setDragPayload(null);
    setDropTargetId(null);
  }, []);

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

  const toggleExpandDeck = (e: React.MouseEvent, deckId: string) => {
    e.stopPropagation();
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(deckId)) {
        next.delete(deckId);
      } else {
        next.add(deckId);
      }
      return next;
    });
  };

  const filteredCardsRef = useRef(filteredCards);
  filteredCardsRef.current = filteredCards;
  const activeSelectedIdsRef = useRef(activeSelectedIds);
  activeSelectedIdsRef.current = activeSelectedIds;
  const canMoveCardsFlag = Boolean(onMoveCards);
  const canMoveCardsRef = useRef(canMoveCardsFlag);
  canMoveCardsRef.current = canMoveCardsFlag;

  const handleToggleCardCheckbox = useCallback(
    (e: React.MouseEvent, cardId: string, rowIndex: number) => {
      e.stopPropagation();
      const curFiltered = filteredCardsRef.current;
      setSelectedCardIds((prev) => {
        const next = new Set(prev);
        const willSelect = !next.has(cardId);
        if (
          e.shiftKey &&
          lastClickedCardIndexRef.current !== null &&
          lastClickedCardIndexRef.current < curFiltered.length
        ) {
          const start = Math.min(lastClickedCardIndexRef.current, rowIndex);
          const end = Math.max(lastClickedCardIndexRef.current, rowIndex);
          for (let i = start; i <= end; i++) {
            const id = curFiltered[i]?.id;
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
    },
    []
  );

  const handleCardRowClick = useCallback(
    (e: React.MouseEvent, card: StudyCard, rowIndex: number) => {
      if (e.shiftKey && canMoveCardsRef.current) {
        handleToggleCardCheckbox(e, card.id, rowIndex);
        return;
      }
      setPreviewCard(card);
    },
    [handleToggleCardCheckbox]
  );

  const handleCardRowDragStart = useCallback(
    (e: React.DragEvent, cardId: string) => {
      if (!canMoveCardsRef.current) return;
      const sel = activeSelectedIdsRef.current;
      const ids = sel.has(cardId) ? Array.from(sel) : [cardId];
      const payload: DragPayload = { kind: 'cards', cardIds: ids };
      dragPayloadRef.current = payload;
      setDragPayload(payload);
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', JSON.stringify(payload));
      }
    },
    []
  );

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

  // Precompute invalid drop targets once per drag start instead of O(D^2) per tree render
  const dragBlockedDeckIds = useMemo<Set<string> | null>(() => {
    if (dragPayload?.kind !== 'deck') return null;
    const blocked = getDescendantDeckIds(db.decks, dragPayload.deckId);
    const movingDeck = deckById.get(dragPayload.deckId);
    if (movingDeck?.parentId) {
      blocked.add(movingDeck.parentId);
    }
    return blocked;
  }, [dragPayload, db.decks, deckById]);

  const toggleAllTreeSubtrees = () => {
    if (allTreeCollapsed) {
      setExpandedIds(new Set(expandableTreeIds));
    } else {
      setExpandedIds(new Set());
    }
  };

  const renderDeckTreeNodes = (nodes: DeckNode[]): React.ReactNode =>
    nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = expandedIds.has(node.id);
      const isSelected = selectedDeckId === node.id;
      const isDropTarget = dropTargetId === node.id;
      const isDraggingSelf =
        dragPayload?.kind === 'deck' && dragPayload.deckId === node.id;
      const isBlockedDeckTarget =
        !isDraggingSelf && Boolean(dragBlockedDeckIds?.has(node.id));
      const nodeSelState = selectionMap.get(node.id)?.state ?? (node.studyExcluded ? 'unchecked' : 'checked');
      const isNodeExcluded = nodeSelState === 'unchecked';

      return (
        <div key={node.id} className="flex flex-col">
          <div
            draggable
            data-testid={`deck-tree-node-${node.id}`}
            data-deck-id={node.id}
            data-study-excluded={isNodeExcluded ? 'true' : 'false'}
            style={node.depth > 0 ? { paddingLeft: 8 + node.depth * 14 } : undefined}
            onContextMenu={(e) => openDeckContextMenu(e, node.id)}
            onDragStart={(e) => {
              e.stopPropagation();
              setContextMenu(null);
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
              isNodeExcluded && 'opacity-65',
              isSelected && !isDropTarget && treeRowActiveClass,
              isDropTarget && treeRowDropClass,
              isDraggingSelf && 'opacity-45',
              isBlockedDeckTarget && 'opacity-55'
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <span
                aria-hidden="true"
                title="按住拖动可设为子章节；右键可编辑或删除牌组"
                className="flex size-4 shrink-0 cursor-grab items-center justify-center text-muted-foreground/45 transition-colors group-hover/tree:text-muted-foreground active:cursor-grabbing"
              >
                <GripVertical className="size-3.5" />
              </span>

              {hasChildren && (
                <button
                  type="button"
                  data-testid={`deck-tree-collapse-${node.id}`}
                  aria-expanded={isExpanded}
                  aria-label={isExpanded ? `折叠 ${node.name}` : `展开 ${node.name}`}
                  onClick={(e) => toggleExpandDeck(e, node.id)}
                  className="grid size-4 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground outline-none transition-colors hover:bg-background/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <ChevronDown
                    className={cn(
                      'size-3.5 transition-transform duration-[240ms] ease-smooth',
                      !isExpanded && '-rotate-90'
                    )}
                  />
                </button>
              )}

              <button
                type="button"
                title={`${node.name}（右键可编辑/删除）`}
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
                  {!dragPayload && (
                    <button
                      type="button"
                      data-testid={`deck-menu-btn-${node.id}`}
                      aria-label={`${node.name} 更多操作`}
                      title="牌组操作（也可直接右键牌组）"
                      onClick={(e) => openDeckContextMenu(e, node.id, e.currentTarget)}
                      className="hidden size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground group-hover/tree:inline-flex"
                    >
                      <MoreHorizontal className="size-3.5" />
                    </button>
                  )}
                  {isNodeExcluded && (
                    <span
                      title="已移出日常复习计划（右键或编辑可恢复）"
                      aria-label="已移出日常复习计划"
                      className="shrink-0 text-muted-foreground"
                    >
                      <EyeOff className="size-3" />
                    </span>
                  )}
                  <Badge variant="soft" className="tabular-nums">
                    {deckCardTotals.get(node.id) ?? 0}
                  </Badge>
                </>
              )}
            </div>
          </div>

          {hasChildren && (
            <div
              data-testid={`deck-tree-children-${node.id}`}
              data-expanded={isExpanded ? 'true' : 'false'}
              aria-hidden={!isExpanded}
              className="deck-tree-accordion"
            >
              <div className="deck-tree-accordion-inner flex flex-col gap-0.5 pt-0.5">
                {renderDeckTreeNodes(node.children)}
              </div>
            </div>
          )}
        </div>
      );
    });

  // Valid parent choices when editing `editingDeck` (exclude self & descendants)
  const validParentDecksForEdit = useMemo(() => {
    if (!editingDeck) return [];
    const selfAndDesc = getDescendantDeckIds(db.decks, editingDeck.id);
    return flattenedDecks.filter((d) => !selfAndDesc.has(d.id));
  }, [editingDeck, db.decks, flattenedDecks]);

  // Impact stats for Delete Deck Confirmation Dialog
  const deleteImpact = useMemo(() => {
    if (!deletingDeck) return { subDeckCount: 0, cardCount: 0 };
    const ids = getDescendantDeckIds(db.decks, deletingDeck.id);
    const subDeckCount = Math.max(0, ids.size - 1);
    let cardCount = 0;
    for (const c of db.cards) {
      if (ids.has(c.deckId)) cardCount += 1;
    }
    return { subDeckCount, cardCount };
  }, [deletingDeck, db.decks, db.cards]);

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
              共 {activeDeck ? deckCardTotals.get(activeDeck.id) ?? 0 : totalActiveCardsAll} 张卡片
            </Badge>
            {activeDeck && isActiveDeckFullyExcluded && (
              <Badge
                variant="outline"
                data-testid="deck-header-excluded-badge"
                className="gap-1 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              >
                <EyeOff className="size-3" />
                <span>未纳入日常复习</span>
              </Badge>
            )}
            {activeDeck && activeDeckSelection?.state === 'indeterminate' && (
              <Badge variant="soft" className="tabular-nums">
                已选 {activeDeckSelection.selectedLeafCount}/{activeDeckSelection.totalLeafCount} 节纳入复习
              </Badge>
            )}
          </div>
          <p className="mt-1.5 text-[13.5px] text-muted-foreground">
            {activeDeck
              ? activeDeck.description
              : '支持多级目录拖拽归纳、右键编辑/删除牌组，以及批量勾选卡片跨章节调组。'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {(() => {
            const effectiveStats =
              isActiveDeckFullyExcluded && activeDeck && rawStatsSnapshot
                ? rawStatsSnapshot.statsByDeckId.get(activeDeck.id) ?? stats
                : stats;
            const actionableCount =
              effectiveStats.dueCount + effectiveStats.newAvailableCount;
            return (
              <Button
                type="button"
                data-testid="decks-start-study-btn"
                title={
                  isActiveDeckFullyExcluded
                    ? '该牌组已移出日常复习计划；点击可临时单独学习抽查，不改变排除状态'
                    : undefined
                }
                onClick={() =>
                  onStartSession(
                    selectedDeckId,
                    'smart',
                    selectedDeckId ? { allowExcludedSingleDeck: true } : undefined
                  )
                }
              >
                <Play fill="currentColor" />
                <span>
                  {isActiveDeckFullyExcluded
                    ? `临时单学 (${actionableCount})`
                    : `开始学习 (${actionableCount})`}
                </span>
              </Button>
            );
          })()}
          {activeDeck && onToggleDeckIncluded && (
            <Button
              type="button"
              variant="outline"
              data-testid="deck-header-toggle-scope-btn"
              onClick={() => onToggleDeckIncluded(activeDeck.id)}
            >
              {isActiveDeckFullyExcluded || activeDeckSelection?.state === 'indeterminate' ? (
                <>
                  <Eye className="size-3.5 text-primary" />
                  <span>
                    {activeDeckSelection?.state === 'indeterminate'
                      ? '全选纳入复习'
                      : '纳入复习计划'}
                  </span>
                </>
              ) : (
                <>
                  <EyeOff className="size-3.5 text-muted-foreground" />
                  <span>移出复习计划</span>
                </>
              )}
            </Button>
          )}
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
            onClick={() => openCreateSubDeckDialog(selectedDeckId)}
          >
            <FolderPlus />
            <span>新建牌组/子章节</span>
          </Button>
          {activeDeck && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => openEditDeckDialog(activeDeck)}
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

      {/* Two-Column Deck Tree + Chapter/Card Explorer */}
      <div className="grid items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* Left Tree Selector with Drag-and-Drop & Right-Click Menu */}
        <Card className="gap-1 px-3.5 py-3.5 lg:sticky lg:top-4">
          <div className="flex items-center justify-between gap-1.5 px-2.5 pt-1 pb-0.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            <span className="flex items-center gap-1.5">
              <FolderTree className="size-3.5 text-primary" />
              <span>目录层级筛选</span>
            </span>
            {expandableTreeIds.length > 0 && (
              <button
                type="button"
                data-testid="deck-tree-collapse-all-btn"
                onClick={toggleAllTreeSubtrees}
                title={allTreeCollapsed ? '展开全部子章节目录' : '折叠全部子章节目录'}
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium normal-case tracking-normal text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {allTreeCollapsed ? (
                  <>
                    <ChevronsUpDown className="size-3" />
                    <span>展开</span>
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="size-3" />
                    <span>收起</span>
                  </>
                )}
              </button>
            )}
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
                ? `拖动 ${dragPayload.cardIds.length} 张卡片至目标章节即可移入`
                : '拖动牌组可归为子章节 · 右键牌组可编辑或删除'}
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

        {/* Right Explorer: Breadcrumbs + Sub-Chapters Priority Directory + Card Browser */}
        <Card className="gap-4 py-5">
          <CardContent className="flex flex-col gap-4 px-5">
            {/* Breadcrumb Navigation when inside a Deck / Sub-chapter */}
            {activeDeck && (
              <div
                data-testid="deck-breadcrumbs"
                className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => onSelectDeck(null)}
                    className="cursor-pointer rounded px-1.5 py-0.5 font-medium transition-colors hover:bg-muted hover:text-foreground"
                  >
                    全部牌组汇总
                  </button>
                  {breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === breadcrumbs.length - 1;
                    return (
                      <React.Fragment key={crumb.id}>
                        <ChevronRight className="size-3.5 shrink-0 opacity-60" />
                        {isLast ? (
                          <span className="truncate px-1 font-bold text-foreground">
                            {crumb.name}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectDeck(crumb.id)}
                            className="max-w-[200px] cursor-pointer truncate rounded px-1.5 py-0.5 font-medium transition-colors hover:bg-muted hover:text-foreground"
                          >
                            {crumb.name}
                          </button>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid="deck-back-parent-btn"
                  onClick={() => onSelectDeck(activeDeck.parentId ?? null)}
                >
                  <ArrowLeft className="size-3.5" />
                  <span>返回上级</span>
                </Button>
              </div>
            )}

            {/* Search, Filters & Quick Batch-Move Trigger */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-0 flex-[1_1_220px]">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-[15px] -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  className="input-field pl-9"
                  placeholder={
                    hasSubDecks && activeDeck
                      ? `在「${activeDeck.name}」及其子章节中搜索卡片...`
                      : '搜索卡片标题、公式关键字或标签...'
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              {shouldShowCardSection && (
                <>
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

                  {onMoveCards && db.decks.length > 0 && filteredCards.length > 0 && (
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
                </>
              )}
            </div>

            {/* Priority Section: Child Sub-Chapters Directory */}
            {hasSubDecks && (
              <div
                data-testid="subchapters-panel"
                className="flex flex-col gap-3 rounded-xl border bg-subtle/50 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FolderTree className="size-4 text-primary" />
                    <span className="text-sm font-bold text-foreground">
                      下属子章节（{directSubDecks.length}）
                    </span>
                    <span className="text-xs text-muted-foreground">
                      点击子章节进入查看卡片 · 右键可编辑或删除
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {stats.totalCards > directCardCount && (
                      <Button
                        type="button"
                        variant={showAllDescendantCards ? 'soft' : 'ghost'}
                        size="xs"
                        data-testid="toggle-descendant-cards-btn"
                        onClick={() => setShowAllDescendantCards((v) => !v)}
                      >
                        <Layers className="size-3.5" />
                        <span>
                          {showAllDescendantCards
                            ? '收起下属章节卡片'
                            : `展开全部卡片 (${stats.totalCards})`}
                        </span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => openCreateSubDeckDialog(selectedDeckId)}
                    >
                      <FolderPlus className="size-3.5" />
                      <span>新建子章节</span>
                    </Button>
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {directSubDecks.map((sub) => {
                    const subStats =
                      statsSnapshot.statsByDeckId.get(sub.id) ??
                      computeDeckStats(db, sub.id);
                    const isSubDrop = dropTargetId === sub.id;
                    const subSel = selectionMap.get(sub.id);
                    const isSubExcluded = subSel?.state === 'unchecked';
                    const subRealTotal = deckCardTotals.get(sub.id) ?? subStats.totalCards;
                    return (
                      <div
                        key={sub.id}
                        data-testid={`subchapter-card-${sub.id}`}
                        onClick={() => onSelectDeck(sub.id)}
                        onContextMenu={(e) => openDeckContextMenu(e, sub.id)}
                        onDragOver={(e) => handleTreeDragOver(e, sub.id)}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            setDropTargetId((cur) => (cur === sub.id ? null : cur));
                          }
                        }}
                        onDrop={(e) => handleTreeDrop(e, sub.id)}
                        className={cn(
                          'group/sub flex cursor-pointer items-center justify-between gap-3 rounded-xl border bg-card px-3.5 py-3 transition-[border-color,box-shadow,transform,background-color,opacity] duration-150 hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-sm',
                          isSubExcluded && 'opacity-70',
                          isSubDrop && 'border-primary bg-primary/10 ring-2 ring-primary'
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className="grid size-9 shrink-0 place-items-center rounded-lg"
                            style={{
                              background: `color-mix(in srgb, ${sub.accentColor} 14%, transparent)`,
                              color: sub.accentColor,
                            }}
                          >
                            <Folder className="size-[18px]" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[14px] font-bold text-foreground group-hover/sub:text-brand-ink">
                                {sub.name}
                              </span>
                              {isSubExcluded && (
                                <Badge variant="outline" className="shrink-0 text-[10.5px] text-muted-foreground">
                                  未纳入复习
                                </Badge>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                              {sub.children.length > 0 && (
                                <span>{sub.children.length} 个子章节</span>
                              )}
                              <span>{subRealTotal} 张卡片</span>
                              {subStats.dueCount > 0 && (
                                <span className="font-medium text-again">
                                  待复习 {subStats.dueCount}
                                </span>
                              )}
                              {subStats.newAvailableCount > 0 && (
                                <span className="font-medium text-easy">
                                  新卡 {subStats.newAvailableCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {isSubDrop ? (
                            <span className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                              {dragPayload?.kind === 'cards' ? '移入此节' : '设为子节'}
                            </span>
                          ) : (
                            <>
                              {subRealTotal > 0 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  title={
                                    isSubExcluded
                                      ? `临时单学「${sub.name}」`
                                      : `学习「${sub.name}」`
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onStartSession(sub.id, 'smart', {
                                      allowExcludedSingleDeck: true,
                                    });
                                  }}
                                  className="text-primary opacity-0 transition-opacity group-hover/sub:opacity-100"
                                >
                                  <Play className="size-3.5" fill="currentColor" />
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                data-testid={`subchapter-menu-btn-${sub.id}`}
                                title="子章节操作（编辑 / 删除）"
                                onClick={(e) =>
                                  openDeckContextMenu(e, sub.id, e.currentTarget)
                                }
                                className="text-muted-foreground opacity-0 transition-opacity group-hover/sub:opacity-100"
                              >
                                <MoreHorizontal className="size-4" />
                              </Button>
                              <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover/sub:translate-x-0.5 group-hover/sub:text-primary" />
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Direct / Expanded Card Section */}
            {shouldShowCardSection && (
              <>
                {hasSubDecks && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-xs font-bold tracking-wide text-muted-foreground">
                      {isSearchingOrExpanded
                        ? `检索 / 展开卡片结果（${filteredCards.length} 张）`
                        : `本级未归入子章节的直属卡片（${directCardCount} 张 · 可勾选调入上方子章节）`}
                    </span>
                  </div>
                )}

                {/* Batch Move Action Bar */}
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
                        支持 Shift 连选或拖入目录/子章节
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
                        当前章节或筛选条件下暂无卡片，点击右上角「添加卡片」或导入 Markdown 教程创建内容。
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {visibleCards.map((card, rowIdx) => (
                      <DeckCardRow
                        key={card.id}
                        card={card}
                        rowIdx={rowIdx}
                        deckName={deckById.get(card.deckId)?.name || '默认牌组'}
                        isChecked={activeSelectedIds.has(card.id)}
                        canMoveCards={canMoveCardsFlag}
                        animateEnter={rowIdx < MAX_ANIMATED_CARD_ROWS}
                        onCheckboxClick={handleToggleCardCheckbox}
                        onRowClick={handleCardRowClick}
                        onRowDragStart={handleCardRowDragStart}
                        onRowDragEnd={clearDragState}
                        onToggleStarCard={onToggleStarCard}
                        onToggleMasterCard={onToggleMasterCard}
                        onToggleSuspendCard={onToggleSuspendCard}
                        onEditCard={onEditCard}
                        onDeleteCard={onDeleteCard}
                      />
                    ))}

                    {remainingCardsCount > 0 && (
                      <div
                        ref={loadMoreSentinelRef}
                        data-testid="deck-cards-load-more"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed bg-subtle/55 px-4 py-2.5 text-xs text-muted-foreground"
                      >
                        <span className="tabular-nums">
                          已展示前 {visibleCards.length} / {filteredCards.length} 张卡片 · 向下滚动自动加载更多
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            data-testid="deck-cards-load-batch-btn"
                            onClick={() =>
                              setVisibleLimit((cur) =>
                                Math.min(filteredCards.length, cur + LOAD_MORE_STEP)
                              )
                            }
                          >
                            再加载 {Math.min(LOAD_MORE_STEP, remainingCardsCount)} 张
                          </Button>
                          {remainingCardsCount > LOAD_MORE_STEP && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              data-testid="deck-cards-load-all-btn"
                              onClick={() => setVisibleLimit(filteredCards.length)}
                            >
                              展开全部 ({filteredCards.length})
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Right-Click Deck Context Menu (Portal) */}
      {contextMenu &&
        contextMenuDeck &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={contextMenuRef}
            role="menu"
            aria-label={`牌组操作菜单 · ${contextMenuDeck.name}`}
            data-testid="deck-context-menu"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className="fixed z-50 w-[204px] animate-modal-in rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-float"
          >
            <div className="flex items-center gap-2 border-b px-2.5 pt-1 pb-2 text-xs">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ background: contextMenuDeck.accentColor }}
              />
              <span className="truncate font-bold text-foreground">
                {contextMenuDeck.name}
              </span>
            </div>

            <div className="mt-1 flex flex-col gap-0.5">
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-edit-deck"
                onClick={() => openEditDeckDialog(contextMenuDeck)}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Edit3 className="size-3.5 text-primary" />
                <span>编辑牌组</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="ctx-add-subdeck"
                onClick={() => openCreateSubDeckDialog(contextMenuDeck.id)}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
              >
                <FolderPlus className="size-3.5 text-muted-foreground" />
                <span>新建子章节</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="ctx-study-deck"
                onClick={() => {
                  const id = contextMenuDeck.id;
                  setContextMenu(null);
                  onStartSession(id, 'smart', { allowExcludedSingleDeck: true });
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Play className="size-3.5 text-muted-foreground" />
                <span>
                  {selectionMap.get(contextMenuDeck.id)?.state === 'unchecked'
                    ? '临时单学本组'
                    : '开始学习本组'}
                </span>
              </button>

              {onToggleDeckIncluded && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="ctx-toggle-study-scope"
                  onClick={() => {
                    const id = contextMenuDeck.id;
                    setContextMenu(null);
                    onToggleDeckIncluded(id);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
                >
                  {selectionMap.get(contextMenuDeck.id)?.state === 'checked' ? (
                    <>
                      <EyeOff className="size-3.5 text-muted-foreground" />
                      <span>移出复习计划</span>
                    </>
                  ) : (
                    <>
                      <Eye className="size-3.5 text-primary" />
                      <span>纳入复习计划</span>
                    </>
                  )}
                </button>
              )}

              {contextMenuDeck.parentId && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="ctx-promote-deck"
                  onClick={() => {
                    const id = contextMenuDeck.id;
                    setContextMenu(null);
                    commitReparentDeck(id, null);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
                >
                  <CornerLeftUp className="size-3.5 text-muted-foreground" />
                  <span>移出为顶级牌组</span>
                </button>
              )}

              <div className="my-1 border-t" />

              <button
                type="button"
                role="menuitem"
                data-testid="ctx-delete-deck"
                onClick={() => {
                  const id = contextMenuDeck.id;
                  setContextMenu(null);
                  setDeletingDeckId(id);
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-again transition-colors hover:bg-again-soft"
              >
                <Trash2 className="size-3.5" />
                <span>删除牌组</span>
              </button>
            </div>
          </div>,
          document.body
        )}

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

      {/* Buffered Edit Deck Modal (opened from Right-Click -> 编辑牌组 or Header Settings button) */}
      <Dialog
        open={!!editingDeck}
        onOpenChange={(o) => !o && setEditingDeckId(null)}
      >
        {editingDeck && (
          <DialogContent
            data-testid="edit-deck-dialog"
            className="sm:max-w-lg"
            aria-describedby={undefined}
          >
            <form className="flex flex-col gap-4" onSubmit={handleSaveEditedDeck}>
              <DialogHeader>
                <DialogTitle>编辑牌组 · {editingDeck.name}</DialogTitle>
              </DialogHeader>

              <Field className="gap-2">
                <FieldLabel htmlFor="deck-edit-name">牌组 / 子章节名称</FieldLabel>
                <Input
                  id="deck-edit-name"
                  data-testid="deck-edit-name-input"
                  className="input-field"
                  required
                  value={editDeckName}
                  onChange={(e) => setEditDeckName(e.target.value)}
                />
              </Field>

              <Field className="gap-2">
                <FieldLabel htmlFor="deck-edit-parent">上级目录（父牌组）</FieldLabel>
                <NativeSelect
                  id="deck-edit-parent"
                  data-testid="deck-edit-parent-select"
                  className="select-field"
                  value={editDeckParent}
                  onChange={(e) => setEditDeckParent(e.target.value)}
                >
                  <NativeSelectOption value="">作为顶级牌组</NativeSelectOption>
                  {validParentDecksForEdit.map((d) => (
                    <NativeSelectOption key={d.id} value={d.id}>
                      {d.depth > 0 ? `${'— '.repeat(d.depth)}${d.name}` : d.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>

              <Field className="gap-2">
                <FieldLabel htmlFor="deck-edit-desc">简介说明</FieldLabel>
                <Input
                  id="deck-edit-desc"
                  className="input-field"
                  value={editDeckDesc}
                  onChange={(e) => setEditDeckDesc(e.target.value)}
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
                      aria-pressed={editDeckColor === c}
                      onClick={() => setEditDeckColor(c)}
                      className={cn(
                        'size-7 cursor-pointer rounded-lg outline-none transition-transform duration-150 hover:scale-110 focus-visible:ring-[3px] focus-visible:ring-ring/50',
                        editDeckColor === c &&
                          'scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-background'
                      )}
                      style={{ background: c }}
                    />
                  ))}
                </div>
              </Field>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field className="gap-1.5">
                  <FieldLabel htmlFor="deck-daily-new">每日新卡上限 (张/天)</FieldLabel>
                  <Input
                    id="deck-daily-new"
                    type="number"
                    min={0}
                    max={500}
                    className="input-field tabular-nums"
                    value={editDailyNew}
                    onChange={(e) => setEditDailyNew(Math.max(0, Number(e.target.value)))}
                  />
                </Field>
                <Field className="gap-1.5">
                  <FieldLabel htmlFor="deck-daily-review">每日最大复习上限 (张/天)</FieldLabel>
                  <Input
                    id="deck-daily-review"
                    type="number"
                    min={10}
                    max={2000}
                    className="input-field tabular-nums"
                    value={editDailyReview}
                    onChange={(e) =>
                      setEditDailyReview(Math.max(10, Number(e.target.value)))
                    }
                  />
                </Field>
              </div>

              <Field className="gap-1.5">
                <FieldLabel htmlFor="deck-retention">
                  FSRS 目标记忆保留率 ({Math.round(editRetention * 100)}%)
                </FieldLabel>
                <input
                  id="deck-retention"
                  type="range"
                  min={0.8}
                  max={0.97}
                  step={0.01}
                  className="w-full cursor-pointer accent-primary"
                  value={editRetention}
                  onChange={(e) => setEditRetention(Number(e.target.value))}
                />
                <FieldDescription className="text-xs">
                  推荐 90%：数值越高复习越密集，考前冲刺可调至 93%~95%。
                </FieldDescription>
              </Field>

              {onSetDeckStudyIncluded && (
                <div className="flex items-center justify-between gap-3 rounded-xl border bg-subtle/75 px-3.5 py-3">
                  <div className="min-w-0">
                    <label
                      htmlFor="deck-edit-study-included"
                      className="cursor-pointer text-[13.5px] font-semibold text-foreground"
                    >
                      纳入日常复习与学习计划
                    </label>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      关闭后该牌组及其子章节不纳入今日学习、明日预计与复习队列，卡片记忆数据保持不变。
                    </p>
                  </div>
                  <Switch
                    id="deck-edit-study-included"
                    data-testid="deck-edit-study-included-switch"
                    checked={editStudyIncluded}
                    onCheckedChange={setEditStudyIncluded}
                  />
                </div>
              )}

              <DialogFooter className="mt-1 flex-row justify-between sm:justify-between">
                <Button
                  type="button"
                  variant="destructive-soft"
                  onClick={() => {
                    const id = editingDeck.id;
                    setEditingDeckId(null);
                    setDeletingDeckId(id);
                  }}
                >
                  <Trash2 />
                  删除该牌组
                </Button>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditingDeckId(null)}
                  >
                    取消
                  </Button>
                  <Button type="submit" data-testid="deck-edit-save-btn">
                    保存修改
                  </Button>
                </div>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>

      {/* Delete Deck Confirmation Dialog */}
      <Dialog
        open={!!deletingDeck}
        onOpenChange={(o) => !o && setDeletingDeckId(null)}
      >
        {deletingDeck && (
          <DialogContent
            data-testid="delete-deck-confirm-dialog"
            className="sm:max-w-md"
          >
            <DialogHeader>
              <DialogTitle>确认删除牌组「{deletingDeck.name}」？</DialogTitle>
              <DialogDescription className="pt-1 leading-relaxed">
                {deleteImpact.subDeckCount > 0
                  ? `该操作将一并删除其下属 ${deleteImpact.subDeckCount} 个子章节以及共 ${deleteImpact.cardCount} 张记忆卡片，删除后不可恢复。`
                  : deleteImpact.cardCount > 0
                  ? `该牌组内包含 ${deleteImpact.cardCount} 张记忆卡片，删除后不可恢复。`
                  : '该牌组当前为空（0 张卡片），确认将其移除？'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="mt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeletingDeckId(null)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                data-testid="confirm-delete-deck-btn"
                onClick={() => {
                  const id = deletingDeck.id;
                  setDeletingDeckId(null);
                  onDeleteDeck(id);
                }}
              >
                <Trash2 />
                确认删除
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
};
