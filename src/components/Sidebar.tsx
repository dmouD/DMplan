import { getPlanIndex } from '../core/planView';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarCheck2,
  CalendarDays,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Compass,
  EyeOff,
  FolderTree,
  Flame,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import { DMplanDatabase } from '../types/models';
import {
  computeAllDeckStatsMap,
  DeckNode,
  StreakSummary,
} from '../core/analytics';
import {
  computeDeckSelectionMap,
  countDirectCardsByDeck,
} from '../core/studyScope';
import { toLocalDateKey } from '../core/fsrs';
import { useStudyClock } from '../core/studyClock';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export type NavTab =
  | 'today'
  | 'decks'
  | 'reader'
  | 'editor'
  | 'stats'
  | 'planner'
  | 'tutorial'
  | 'calendar'
  | 'about'
  | 'settings';

interface SidebarProps {
  db: DMplanDatabase;
  theme?: 'light' | 'dark';
  activeTab: NavTab;
  selectedDeckId: string | null;
  streak: StreakSummary;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onSelectTab: (tab: NavTab) => void;
  onSelectDeck: (deckId: string | null) => void;
  onToggleTheme: () => void;
}

const navBtnClass =
  'dmplan-nav-btn group/nav relative z-[1] flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-sidebar-foreground outline-none transition-[background-color,color,transform] duration-150 hover:translate-x-0.5 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.98] [&_svg]:shrink-0';

const navLabelClass =
  'flex items-center gap-1.5 px-3 pt-1.5 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase';

export const Sidebar: React.FC<SidebarProps> = ({
  db,
  theme,
  activeTab,
  selectedDeckId,
  streak,
  collapsed,
  onToggleCollapse,
  onSelectTab,
  onSelectDeck,
  onToggleTheme,
}) => {
  const effectiveTheme = theme ?? db.settings.theme;
  const isSidebarCollapsed = Boolean(collapsed ?? db.settings.sidebarCollapsed);
  const liveNow = useStudyClock(db.settings.dayRolloverHour);
  const { globalStats, deckTree, dueByDeckId, selectionMap } = useMemo(() => {
    const snap = computeAllDeckStatsMap(
      {
        decks: db.decks,
        cards: db.cards,
        reviewLogs: db.reviewLogs,
        settings: db.settings,
      },
      liveNow
    );
    const dueMap = new Map<string, number>();
    for (const [id, st] of snap.statsByDeckId) {
      dueMap.set(id, st.dueCount);
    }
    const selMap = computeDeckSelectionMap(
      snap.deckTree,
      countDirectCardsByDeck(db.cards)
    );
    return {
      globalStats: snap.globalStats,
      deckTree: snap.deckTree,
      dueByDeckId: dueMap,
      selectionMap: selMap,
    };
  }, [db.decks, db.cards, db.reviewLogs, db.settings, liveNow]);
  const totalActionable = globalStats.dueCount + globalStats.newAvailableCount;
  const todayKey = toLocalDateKey(liveNow);

  // Sliding active-tab indicator measured from the real DOM position
  const navRef = useRef<HTMLElement | null>(null);
  const [indicator, setIndicator] = useState({ top: 0, height: 0 });

  // Quick deck tree collapse/expand state (default: collapsed on launch, sub-chapters collapsed via whitelist)
  const [treeSectionCollapsed, setTreeSectionCollapsed] = useState(true);
  const [expandedDeckIds, setExpandedDeckIds] = useState<Set<string>>(() => new Set());

  const expandableDeckIds = useMemo(() => {
    const ids: string[] = [];
    const walk = (nodes: DeckNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0) {
          ids.push(n.id);
          walk(n.children);
        }
      }
    };
    walk(deckTree);
    return ids;
  }, [deckTree]);

  const allSubtreesCollapsed =
    expandableDeckIds.length > 0 &&
    !expandableDeckIds.some((id) => expandedDeckIds.has(id));

  const toggleDeckSubtree = (e: React.MouseEvent, deckId: string) => {
    e.stopPropagation();
    setExpandedDeckIds((prev) => {
      const next = new Set(prev);
      if (next.has(deckId)) {
        next.delete(deckId);
      } else {
        next.add(deckId);
      }
      return next;
    });
  };

  const toggleAllSubtrees = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (allSubtreesCollapsed) {
      setExpandedDeckIds(new Set(expandableDeckIds));
    } else {
      setExpandedDeckIds(new Set());
    }
  };

  useLayoutEffect(() => {
    const measure = () => {
      const nav = navRef.current;
      const activeBtn = nav?.querySelector<HTMLElement>(`[data-nav-id="${activeTab}"]`);
      if (!nav || !activeBtn) {
        setIndicator((prev) =>
          prev.top === 0 && prev.height === 0 ? prev : { top: 0, height: 0 }
        );
        return;
      }
      setIndicator((prev) =>
        prev.top === activeBtn.offsetTop && prev.height === activeBtn.offsetHeight
          ? prev
          : { top: activeBtn.offsetTop, height: activeBtn.offsetHeight }
      );
    };
    measure();
    const settleTimer = window.setTimeout(measure, 290);
    window.addEventListener('resize', measure);
    return () => {
      window.clearTimeout(settleTimer);
      window.removeEventListener('resize', measure);
    };
  }, [activeTab, db.settings.hideTutorialInSidebar, isSidebarCollapsed]);

  const navItems: {
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    isDue?: boolean;
  }[] = [
    {
      id: 'today',
      label: '今日学习',
      icon: <Sparkles className="size-[17px]" />,
      badge: totalActionable > 0 ? totalActionable : undefined,
      isDue: globalStats.dueCount > 0,
    },
    {
      id: 'decks',
      label: '知识牌组',
      icon: <Layers className="size-[17px]" />,
      badge: db.cards.length,
    },
    {
      id: 'reader',
      label: '精读工作台',
      icon: <BookOpen className="size-[17px]" />,
      badge: db.documents.length > 0 ? db.documents.length : undefined,
    },
    {
      id: 'editor',
      label: '制卡与导入',
      icon: <PlusCircle className="size-[17px]" />,
    },
    {
      id: 'stats',
      label: '记忆统计',
      icon: <BarChart3 className="size-[17px]" />,
    },
    {
      id: 'planner',
      label: '计划与专注',
      icon: <CalendarCheck2 className="size-[17px]" />,
      badge: getPlanIndex(db).summary(todayKey).pending || undefined,
    },
    ...(!db.settings.hideTutorialInSidebar
      ? [
          {
            id: 'tutorial' as NavTab,
            label: '使用教程',
            icon: <Compass className="size-[17px]" />,
          },
        ]
      : []),
    {
      id: 'settings',
      label: '数据与设置',
      icon: <Settings className="size-[17px]" />,
    },
  ];

  const renderDeckNodes = (nodes: DeckNode[]): React.ReactNode =>
    nodes.map((node) => {
      const dueCount = dueByDeckId.get(node.id) ?? 0;
      const hasChildren = node.children.length > 0;
      const isCollapsed = !expandedDeckIds.has(node.id);
      const isSelected = activeTab === 'decks' && selectedDeckId === node.id;
      const isExcluded = selectionMap.get(node.id)?.state === 'unchecked';

      return (
        <div key={node.id} className="flex flex-col">
          <div
            data-testid={`sidebar-deck-row-${node.id}`}
            data-study-excluded={isExcluded ? 'true' : 'false'}
            style={{ paddingLeft: `${8 + node.depth * 13}px` }}
            className={cn(
              'group/sdeck flex w-full items-center justify-between gap-1 rounded-lg py-1 pr-2.5 text-[13px] font-medium text-sidebar-foreground transition-[background-color,color,opacity] duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              isExcluded && 'opacity-55',
              isSelected &&
                'is-active bg-primary/10 font-semibold text-brand-ink hover:bg-primary/12 hover:text-brand-ink'
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1">
              {hasChildren ? (
                <button
                  type="button"
                  data-testid={`sidebar-deck-collapse-${node.id}`}
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? `展开 ${node.name}` : `收起 ${node.name}`}
                  title={isCollapsed ? `展开「${node.name}」子章节` : `收起「${node.name}」子章节`}
                  onClick={(e) => toggleDeckSubtree(e, node.id)}
                  className="grid size-4 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  <ChevronDown
                    className={cn(
                      'size-3.5 transition-transform duration-200 ease-smooth',
                      isCollapsed && '-rotate-90'
                    )}
                  />
                </button>
              ) : (
                <span className="size-4 shrink-0" aria-hidden="true" />
              )}

              <button
                type="button"
                data-testid={`sidebar-deck-btn-${node.id}`}
                title={node.name}
                onClick={() => {
                  onSelectDeck(node.id);
                  onSelectTab('decks');
                }}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                {node.depth === 0 ? (
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: node.accentColor || '#14B886' }}
                  />
                ) : (
                  <span className="shrink-0 text-[11px] text-muted-foreground/80">└</span>
                )}
                <span className="truncate">{node.name}</span>
              </button>
            </div>

            {isExcluded ? (
              <span
                title="已移出日常复习计划"
                className="shrink-0 text-muted-foreground"
                aria-label="已移出日常复习计划"
              >
                <EyeOff className="size-3" />
              </span>
            ) : (
              dueCount > 0 && (
                <Badge variant="due" className="shrink-0 tabular-nums">
                  {dueCount}
                </Badge>
              )
            )}
          </div>

          {hasChildren && (
            <div
              data-testid={`sidebar-deck-children-${node.id}`}
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-200 ease-smooth',
                isCollapsed
                  ? 'pointer-events-none grid-rows-[0fr] opacity-0'
                  : 'grid-rows-[1fr] opacity-100'
              )}
            >
              <div className="flex flex-col gap-0.5 overflow-hidden">
                {renderDeckNodes(node.children)}
              </div>
            </div>
          )}
        </div>
      );
    });

  // Close open tooltips cleanly during collapse/expand transition
  useEffect(() => {
    // Re-trigger layout observers on width transition completion
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 295);
    return () => window.clearTimeout(timer);
  }, [isSidebarCollapsed]);

  return (
    <TooltipProvider delayDuration={110}>
      <aside
        data-testid="app-sidebar"
        data-collapsed={isSidebarCollapsed ? 'true' : 'false'}
        className={cn(
          'flex h-screen min-h-0 shrink-0 flex-col gap-3.5 overflow-x-hidden overflow-y-auto border-r border-sidebar-border bg-sidebar py-[16px] text-sidebar-foreground select-none transition-[width,padding] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[width]',
          isSidebarCollapsed
            ? 'w-[66px] px-2'
            : 'w-[214px] px-3.5 min-[981px]:w-[256px]'
        )}
      >
        {isSidebarCollapsed ? (
          <div className="flex flex-col items-center gap-2 py-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-testid="brand-about-btn"
                  onClick={() => onSelectTab('about')}
                  aria-label="关于 DMplan"
                  className={cn(
                    'group flex size-11 cursor-pointer items-center justify-center rounded-xl transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-95',
                    activeTab === 'about'
                      ? 'bg-primary/14 ring-1 ring-primary/40'
                      : 'hover:bg-sidebar-accent'
                  )}
                >
                  <div className="dmplan-logo-badge shrink-0 transition-transform duration-300 group-hover:scale-105">
                    DM
                  </div>
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={10}>
                DMplan · 查看版本与开发者信息
              </TooltipContent>
            </Tooltip>

            {onToggleCollapse && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-testid="sidebar-collapse-btn"
                    aria-label="展开左侧导航栏"
                    onClick={onToggleCollapse}
                    className="size-8 rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                  >
                    <PanelLeftOpen className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10}>
                  展开左侧工具栏 (Ctrl+B)
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-1 px-1 py-0.5">
            <button
              type="button"
              data-testid="brand-about-btn"
              onClick={() => onSelectTab('about')}
              title="点击查看 DMplan 开发者信息与版本号"
              className={cn(
                'group flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1.5 py-1 text-left transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.98]',
                activeTab === 'about'
                  ? 'bg-primary/12 ring-1 ring-primary/40'
                  : 'hover:bg-sidebar-accent'
              )}
            >
              <div className="dmplan-logo-badge shrink-0 transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-3">
                DM
              </div>
              <div className="min-w-0 overflow-hidden transition-opacity duration-200">
                <div className="truncate text-lg leading-tight font-extrabold tracking-tight text-foreground">
                  DMplan
                </div>
                <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                  抗遗忘精读工作台
                </div>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="theme-toggle-btn size-7 text-muted-foreground active:scale-90"
                onClick={onToggleTheme}
                title={effectiveTheme === 'dark' ? '切换清爽浅色' : '切换夜间护眼深色'}
              >
                {effectiveTheme === 'dark' ? (
                  <Sun className="size-4" />
                ) : (
                  <Moon className="size-4" />
                )}
              </Button>
              {onToggleCollapse && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-testid="sidebar-collapse-btn"
                  aria-label="收起左侧导航栏"
                  onClick={onToggleCollapse}
                  title="收起左侧工具栏 (Ctrl+B)"
                  className="size-7 text-muted-foreground hover:text-foreground active:scale-90"
                >
                  <PanelLeftClose className="size-4" />
                </Button>
              )}
            </div>
          </div>
        )}

        <nav className="relative flex flex-col gap-1" aria-label="主功能导航" ref={navRef}>
          {!isSidebarCollapsed && <div className={navLabelClass}>核心工作流</div>}
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-x-0 top-0 z-0 rounded-lg bg-primary/10 transition-[transform,height] duration-[380ms] ease-smooth will-change-transform before:absolute before:top-[24%] before:bottom-[24%] before:w-[3px] before:rounded-r-[3px] before:bg-primary before:content-[""]',
              isSidebarCollapsed ? 'before:-left-2' : 'before:-left-3.5'
            )}
            style={{
              height: indicator.height,
              transform: `translateY(${indicator.top}px)`,
              opacity: indicator.height > 0 ? 1 : 0,
            }}
          />
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            const btnNode = (
              <button
                key={item.id}
                type="button"
                data-nav-id={item.id}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  navBtnClass,
                  isSidebarCollapsed &&
                    'h-10 justify-center px-0 hover:translate-x-0',
                  isActive &&
                    'is-active font-semibold text-brand-ink hover:bg-transparent hover:text-brand-ink [&_svg]:scale-110'
                )}
                onClick={() => onSelectTab(item.id)}
              >
                <span
                  className={cn(
                    'flex min-w-0 items-center [&_svg]:transition-transform [&_svg]:duration-300 [&_svg]:ease-spring',
                    isSidebarCollapsed ? 'justify-center' : 'gap-2.5'
                  )}
                >
                  {item.icon}
                  {!isSidebarCollapsed && (
                    <span className="truncate">{item.label}</span>
                  )}
                </span>

                {!isSidebarCollapsed && item.badge !== undefined && (
                  <Badge variant={item.isDue ? 'due' : 'soft'} className="tabular-nums">
                    {item.badge}
                  </Badge>
                )}

                {isSidebarCollapsed && item.badge !== undefined && (
                  <span
                    className={cn(
                      'pointer-events-none absolute top-0.5 right-0.5 inline-flex h-[15px] min-w-[15px] items-center justify-center rounded-full px-1 text-[9.5px] leading-none font-bold tabular-nums shadow-2xs',
                      item.isDue
                        ? 'bg-again text-white'
                        : 'bg-primary/18 text-brand-ink dark:bg-primary/30 dark:text-emerald-200'
                    )}
                  >
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </button>
            );

            if (!isSidebarCollapsed) return btnNode;

            return (
              <Tooltip key={item.id}>
                <TooltipTrigger asChild>{btnNode}</TooltipTrigger>
                <TooltipContent side="right" sideOffset={10}>
                  <span className="font-semibold">{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="ml-1.5 font-mono opacity-85">
                      ({item.badge})
                    </span>
                  )}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </nav>

        {/* Smoothly collapse Quick Deck Tree when sidebar is in 64px icon-rail mode */}
        <div
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-220 ease-smooth',
            isSidebarCollapsed
              ? 'pointer-events-none grid-rows-[0fr] opacity-0'
              : 'grid-rows-[1fr] opacity-100'
          )}
        >
          <div className="flex flex-col gap-1 overflow-hidden">
            <div className="flex items-center justify-between gap-1 px-2 pt-1.5 pb-0.5">
              <button
                type="button"
                data-testid="sidebar-deck-tree-toggle"
                aria-expanded={!treeSectionCollapsed}
                onClick={() => setTreeSectionCollapsed((v) => !v)}
                title={treeSectionCollapsed ? '展开快捷牌组树' : '收起快捷牌组树'}
                className="flex flex-1 cursor-pointer items-center justify-between gap-1.5 rounded-md px-1 py-0.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase transition-colors hover:bg-sidebar-accent hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <span className="flex items-center gap-1.5">
                  <FolderTree className="size-3" />
                  <span>快捷牌组树</span>
                  {treeSectionCollapsed && deckTree.length > 0 && (
                    <span className="font-mono text-[10.5px] font-normal text-muted-foreground/80">
                      ({deckTree.length})
                    </span>
                  )}
                </span>
                <ChevronDown
                  className={cn(
                    'size-3.5 shrink-0 transition-transform duration-200 ease-smooth',
                    treeSectionCollapsed && '-rotate-90'
                  )}
                />
              </button>

              {!treeSectionCollapsed && expandableDeckIds.length > 0 && (
                <button
                  type="button"
                  data-testid="sidebar-deck-collapse-all-btn"
                  onClick={toggleAllSubtrees}
                  title={allSubtreesCollapsed ? '展开全部子章节' : '收起全部子章节'}
                  className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  {allSubtreesCollapsed ? (
                    <ChevronsUpDown className="size-3.5" />
                  ) : (
                    <ChevronsDownUp className="size-3.5" />
                  )}
                </button>
              )}
            </div>

            <div
              data-testid="sidebar-deck-tree-body"
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-200 ease-smooth',
                treeSectionCollapsed
                  ? 'pointer-events-none grid-rows-[0fr] opacity-0'
                  : 'grid-rows-[1fr] opacity-100'
              )}
            >
              <div className="flex flex-col gap-0.5 overflow-hidden">
                {deckTree.length === 0 ? (
                  <div className="px-3 py-1.5 text-xs text-muted-foreground">
                    暂无牌组（点击知识牌组新建）
                  </div>
                ) : (
                  renderDeckNodes(deckTree)
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-auto flex flex-col gap-1.5 border-t border-sidebar-border pt-3">
          {isSidebarCollapsed ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={onToggleTheme}
                    aria-label={effectiveTheme === 'dark' ? '切换清爽浅色' : '切换夜间护眼深色'}
                    className="theme-toggle-btn mx-auto size-9 rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                  >
                    {effectiveTheme === 'dark' ? (
                      <Sun className="size-4" />
                    ) : (
                      <Moon className="size-4" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10}>
                  {effectiveTheme === 'dark' ? '切换清爽浅色主题' : '切换夜间护眼深色'}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-testid="sidebar-streak-btn"
                    onClick={() => onSelectTab('calendar')}
                    aria-label="查看学习打卡日历"
                    className={cn(
                      'group mx-auto flex w-full flex-col items-center justify-center gap-0.5 rounded-lg border py-1.5 text-center transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-95',
                      activeTab === 'calendar'
                        ? 'border-primary/50 bg-primary/12 text-brand-ink shadow-xs'
                        : 'bg-subtle hover:border-primary/35 hover:bg-sidebar-accent'
                    )}
                  >
                    <Flame className="size-4 text-amber-500 transition-transform duration-200 group-hover:scale-110" />
                    <span className="font-mono text-[10px] leading-none font-bold text-foreground tabular-nums">
                      {streak.currentStreak}天
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10}>
                  连续坚持 {streak.currentStreak} 天 · 今日 {streak.todayCards} 卡（点击查看打卡日历）
                </TooltipContent>
              </Tooltip>
            </>
          ) : (
            <button
              type="button"
              data-testid="sidebar-streak-btn"
              onClick={() => onSelectTab('calendar')}
              title="点击查看学习打卡日历"
              className={cn(
                'group flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left text-[12.5px] transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.98]',
                activeTab === 'calendar'
                  ? 'border-primary/50 bg-primary/12 text-brand-ink shadow-xs'
                  : 'bg-subtle hover:border-primary/35 hover:bg-sidebar-accent'
              )}
            >
              <span className="flex items-center gap-1.5 font-semibold text-foreground">
                <Flame className="size-4 text-amber-500 transition-transform duration-200 group-hover:scale-110" />
                <span>连续坚持 {streak.currentStreak} 天</span>
              </span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <span>今日 {streak.todayCards} 卡</span>
                <CalendarDays className="size-3.5 text-primary/80" />
              </span>
            </button>
          )}
        </div>
      </aside>
    </TooltipProvider>
  );
};
