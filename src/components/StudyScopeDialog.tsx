import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Filter,
  Minus,
  Search,
  Sparkles,
} from 'lucide-react';
import type { DMplanDatabase } from '../types/models';
import { computeAllDeckStatsMap, DeckNode } from '../core/analytics';
import {
  computeDeckSelectionMap,
  countDirectCardsByDeck,
  DeckSelectionState,
  DeckSubtreeSelectionInfo,
  summarizeStudyScope,
} from '../core/studyScope';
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
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface DeckScopeCheckboxProps {
  state: DeckSelectionState;
  label: string;
  testId?: string;
  size?: 'sm' | 'md';
  onToggle: () => void;
  className?: string;
}

export const DeckScopeCheckbox: React.FC<DeckScopeCheckboxProps> = ({
  state,
  label,
  testId,
  size = 'md',
  onToggle,
  className,
}) => {
  const ariaChecked: boolean | 'mixed' =
    state === 'indeterminate' ? 'mixed' : state === 'checked';
  const title =
    state === 'checked'
      ? `取消勾选「${label}」以移出复习计划`
      : state === 'indeterminate'
      ? `「${label}」部分子章节已纳入复习（点击全选）`
      : `勾选「${label}」纳入复习与学习`;

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={ariaChecked}
      aria-label={title}
      title={title}
      data-testid={testId}
      data-state={state}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        'grid shrink-0 cursor-pointer place-items-center rounded-[5px] border-2 outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95',
        size === 'sm' ? 'size-4' : 'size-[18px]',
        state === 'checked' &&
          'border-primary bg-primary text-primary-foreground shadow-2xs',
        state === 'indeterminate' &&
          'border-primary bg-primary/15 text-primary shadow-2xs',
        state === 'unchecked' &&
          'border-slate-400/85 bg-card text-transparent hover:border-primary dark:border-slate-500',
        className
      )}
    >
      {state === 'checked' ? (
        <Check className={cn(size === 'sm' ? 'size-2.5' : 'size-3', 'stroke-[3]')} />
      ) : state === 'indeterminate' ? (
        <Minus className={cn(size === 'sm' ? 'size-2.5' : 'size-3', 'stroke-[3]')} />
      ) : null}
    </button>
  );
};

interface StudyScopeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  db: DMplanDatabase;
  now: Date;
  onToggleDeckIncluded: (deckId: string) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
  onSelectOnlyDue: () => void;
}

export const StudyScopeDialog: React.FC<StudyScopeDialogProps> = ({
  open,
  onOpenChange,
  db,
  now,
  onToggleDeckIncluded,
  onSelectAll,
  onClearAll,
  onSelectOnlyDue,
}) => {
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const { scopedSnap, rawSnap, directCardCounts, selectionMap, summary } = useMemo(() => {
    const baseInput = {
      decks: db.decks,
      cards: db.cards,
      reviewLogs: db.reviewLogs,
      settings: db.settings,
    };
    const scoped = computeAllDeckStatsMap(baseInput, now, undefined, {
      respectStudyScope: true,
    });
    const raw = computeAllDeckStatsMap(baseInput, now, undefined, {
      respectStudyScope: false,
    });
    const direct = countDirectCardsByDeck(db.cards);
    const selMap = computeDeckSelectionMap(scoped.deckTree, direct);
    const sum = summarizeStudyScope(scoped.deckTree, selMap);
    return {
      scopedSnap: scoped,
      rawSnap: raw,
      directCardCounts: direct,
      selectionMap: selMap,
      summary: sum,
    };
  }, [db.decks, db.cards, db.reviewLogs, db.settings, now]);

  const expandableIds = useMemo(() => {
    const ids: string[] = [];
    const walk = (nodes: DeckNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0) {
          ids.push(n.id);
          walk(n.children);
        }
      }
    };
    walk(scopedSnap.deckTree);
    return ids;
  }, [scopedSnap.deckTree]);

  // Auto-expand partially selected parents on open so users immediately see excluded sub-chapters
  useEffect(() => {
    if (!open) return;
    setSearch('');
    const initial = new Set<string>();
    const walk = (nodes: DeckNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0) {
          const sel = selectionMap.get(n.id);
          if (sel?.state === 'indeterminate') {
            initial.add(n.id);
          }
          walk(n.children);
        }
      }
    };
    walk(scopedSnap.deckTree);
    setExpandedIds(initial);
    // Only reset initial expansion when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const normalizedQuery = search.trim().toLowerCase();

  const filteredTree = useMemo(() => {
    if (!normalizedQuery) return scopedSnap.deckTree;
    const filterNodes = (nodes: DeckNode[]): DeckNode[] => {
      const out: DeckNode[] = [];
      for (const n of nodes) {
        const selfMatch = n.name.toLowerCase().includes(normalizedQuery);
        const matchedChildren = filterNodes(n.children);
        if (selfMatch || matchedChildren.length > 0) {
          out.push({
            ...n,
            children: selfMatch ? n.children : matchedChildren,
          });
        }
      }
      return out;
    };
    return filterNodes(scopedSnap.deckTree);
  }, [scopedSnap.deckTree, normalizedQuery]);

  const allCollapsed =
    expandableIds.length > 0 && !expandableIds.some((id) => expandedIds.has(id));

  const toggleExpand = (deckId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(deckId)) next.delete(deckId);
      else next.add(deckId);
      return next;
    });
  };

  const renderNodes = (nodes: DeckNode[]): React.ReactNode =>
    nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = Boolean(normalizedQuery) || expandedIds.has(node.id);
      const sel: DeckSubtreeSelectionInfo = selectionMap.get(node.id) ?? {
        state: node.studyExcluded ? 'unchecked' : 'checked',
        selectedLeafCount: node.studyExcluded ? 0 : 1,
        totalLeafCount: 1,
        selectedDirectChildren: 0,
        totalDirectChildren: 0,
        hasSelectedNode: !node.studyExcluded,
      };
      const rawStats = rawSnap.statsByDeckId.get(node.id);
      const activeTotal = rawSnap.activeTotalByDeckId.get(node.id) ?? 0;
      const rawDue = rawStats?.dueCount ?? 0;
      const directCount = directCardCounts.get(node.id) ?? 0;

      return (
        <div key={node.id} className="flex flex-col">
          <div
            data-testid={`scope-dialog-row-${node.id}`}
            style={{ paddingLeft: `${10 + node.depth * 18}px` }}
            className={cn(
              'group flex items-center justify-between gap-2 rounded-lg py-2 pr-3 transition-colors hover:bg-muted/80',
              sel.state === 'unchecked' && 'opacity-65'
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {hasChildren ? (
                <button
                  type="button"
                  data-testid={`scope-dialog-expand-${node.id}`}
                  aria-expanded={isExpanded}
                  aria-label={isExpanded ? `收起 ${node.name}` : `展开 ${node.name}`}
                  onClick={() => toggleExpand(node.id)}
                  className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                >
                  <ChevronDown
                    className={cn(
                      'size-3.5 transition-transform duration-200',
                      !isExpanded && '-rotate-90'
                    )}
                  />
                </button>
              ) : (
                <span className="size-5 shrink-0" aria-hidden="true" />
              )}

              <DeckScopeCheckbox
                state={sel.state}
                label={node.name}
                testId={`scope-dialog-checkbox-${node.id}`}
                onToggle={() => onToggleDeckIncluded(node.id)}
              />

              <button
                type="button"
                onClick={() => onToggleDeckIncluded(node.id)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
              >
                {node.depth === 0 ? (
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: node.accentColor || '#14B886' }}
                  />
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">└</span>
                )}
                <span
                  className={cn(
                    'truncate text-[13.5px]',
                    node.depth === 0 ? 'font-semibold text-foreground' : 'font-medium text-foreground/90'
                  )}
                >
                  {node.name}
                </span>
                {sel.state === 'indeterminate' && hasChildren && (
                  <Badge variant="soft" className="shrink-0 text-[11px] tabular-nums">
                    已选 {sel.selectedLeafCount}/{sel.totalLeafCount} 节
                  </Badge>
                )}
                {directCount > 0 && hasChildren && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    含直属 {directCount} 卡
                  </span>
                )}
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-2 text-xs tabular-nums">
              {rawDue > 0 && (
                <Badge
                  variant={sel.hasSelectedNode ? 'due' : 'outline'}
                  className={cn('text-[11px]', !sel.hasSelectedNode && 'text-muted-foreground')}
                >
                  待复 {rawDue}
                </Badge>
              )}
              <span className="min-w-[46px] text-right text-muted-foreground">
                {activeTotal} 卡
              </span>
            </div>
          </div>

          {hasChildren && isExpanded && (
            <div className="flex flex-col">{renderNodes(node.children)}</div>
          )}
        </div>
      );
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="study-scope-dialog"
        className="flex max-h-[82vh] flex-col gap-4 sm:max-w-[560px]"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <Filter className="size-4 text-primary" />
            <span>选择参与复习与学习的牌组</span>
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            未勾选的牌组与子章节不纳入今日学习队列、待复习/新学统计、明日预计、14 天负荷预测及全库顺延，卡片原有记忆参数保持不变。
          </DialogDescription>
        </DialogHeader>

        {/* Live Scope Summary Bar */}
        <div
          data-testid="study-scope-summary"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-subtle/80 px-3.5 py-2.5 text-xs"
        >
          <div className="flex items-center gap-2 font-medium text-foreground">
            <Sparkles className="size-3.5 text-primary" />
            <span>
              {summary.noneIncluded
                ? '当前未选中任何牌组'
                : summary.allIncluded
                ? `全部 ${summary.totalRoots} 个学科牌组均已纳入`
                : `已选 ${summary.activeRoots} / ${summary.totalRoots} 个学科${
                    summary.partialRoots > 0 ? `（${summary.partialRoots} 个部分勾选）` : ''
                  }`}
            </span>
          </div>
          <div className="flex items-center gap-3 text-muted-foreground tabular-nums">
            <span>
              今日待复{' '}
              <strong className="font-bold text-again">{scopedSnap.globalStats.dueCount}</strong>
            </span>
            <span>
              计划新学{' '}
              <strong className="font-bold text-easy">
                {scopedSnap.globalStats.newAvailableCount}
              </strong>
            </span>
          </div>
        </div>

        {/* Search & Quick Actions */}
        <div className="flex flex-col gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              data-testid="scope-dialog-search"
              className="input-field pl-9"
              placeholder="搜索学科或章节名称..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="scope-select-all-btn"
                onClick={onSelectAll}
              >
                全选
              </Button>
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="scope-clear-all-btn"
                onClick={onClearAll}
              >
                清空
              </Button>
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="scope-select-due-btn"
                onClick={onSelectOnlyDue}
              >
                仅选有待复习
              </Button>
            </div>

            {expandableIds.length > 0 && !normalizedQuery && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() =>
                  setExpandedIds(allCollapsed ? new Set(expandableIds) : new Set())
                }
              >
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown className="size-3.5" />
                    <span>展开全部</span>
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="size-3.5" />
                    <span>收起全部</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>

        {/* Deck Tree List */}
        <div className="min-h-[180px] flex-1 overflow-y-auto rounded-xl border bg-card/70 p-2">
          {filteredTree.length === 0 ? (
            <div className="grid h-full min-h-[140px] place-items-center text-xs text-muted-foreground">
              {db.decks.length === 0 ? '暂无牌组，请先新建牌组或导入笔记' : '未找到匹配的牌组或章节'}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">{renderNodes(filteredTree)}</div>
          )}
        </div>

        <DialogFooter className="sm:justify-end">
          <Button type="button" onClick={() => onOpenChange(false)}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
