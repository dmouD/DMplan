import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarCheck2,
  FolderTree,
  Flame,
  Layers,
  Moon,
  PlusCircle,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import { Deck, DMplanDatabase } from '../types/models';
import { buildDeckTree, computeDeckStats, StreakSummary } from '../core/analytics';

export type NavTab =
  | 'today'
  | 'decks'
  | 'reader'
  | 'editor'
  | 'stats'
  | 'planner'
  | 'settings';

interface SidebarProps {
  db: DMplanDatabase;
  theme?: 'light' | 'dark';
  activeTab: NavTab;
  selectedDeckId: string | null;
  streak: StreakSummary;
  onSelectTab: (tab: NavTab) => void;
  onSelectDeck: (deckId: string | null) => void;
  onToggleTheme: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  db,
  theme,
  activeTab,
  selectedDeckId,
  streak,
  onSelectTab,
  onSelectDeck,
  onToggleTheme,
}) => {
  const effectiveTheme = theme ?? db.settings.theme;
  const { globalStats, deckTree, dueByDeckId } = useMemo(() => {
    const viewDb = {
      decks: db.decks,
      cards: db.cards,
      reviewLogs: db.reviewLogs,
    } as DMplanDatabase;
    const dueMap = new Map<string, number>();
    for (const d of db.decks) {
      dueMap.set(d.id, computeDeckStats(viewDb, d.id).dueCount);
    }
    return {
      globalStats: computeDeckStats(viewDb, null),
      deckTree: buildDeckTree(db.decks),
      dueByDeckId: dueMap,
    };
  }, [db.decks, db.cards, db.reviewLogs]);
  const totalActionable = globalStats.dueCount + globalStats.newAvailableCount;

  // Sliding active-tab indicator measured from the real DOM position
  const navRef = useRef<HTMLElement | null>(null);
  const [indicator, setIndicator] = useState({ top: 0, height: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      const nav = navRef.current;
      const activeBtn = nav?.querySelector<HTMLElement>(`[data-nav-id="${activeTab}"]`);
      if (!nav || !activeBtn) return;
      setIndicator((prev) =>
        prev.top === activeBtn.offsetTop && prev.height === activeBtn.offsetHeight
          ? prev
          : { top: activeBtn.offsetTop, height: activeBtn.offsetHeight }
      );
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeTab]);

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
      icon: <Sparkles size={17} />,
      badge: totalActionable > 0 ? totalActionable : undefined,
      isDue: globalStats.dueCount > 0,
    },
    {
      id: 'decks',
      label: '知识牌组',
      icon: <Layers size={17} />,
      badge: db.cards.length,
    },
    {
      id: 'reader',
      label: '精读工作台',
      icon: <BookOpen size={17} />,
      badge: db.documents.length > 0 ? db.documents.length : undefined,
    },
    {
      id: 'editor',
      label: '制卡与导入',
      icon: <PlusCircle size={17} />,
    },
    {
      id: 'stats',
      label: '记忆统计',
      icon: <BarChart3 size={17} />,
    },
    {
      id: 'planner',
      label: '计划与专注',
      icon: <CalendarCheck2 size={17} />,
      badge: db.tasks.filter((t) => !t.completed).length || undefined,
    },
    {
      id: 'settings',
      label: '数据与设置',
      icon: <Settings size={17} />,
    },
  ];

  const renderDeckNodes = (nodes: ReturnType<typeof buildDeckTree>) =>
    nodes.map((node) => {
      const dueCount = dueByDeckId.get(node.id) ?? 0;
      const isSelected = activeTab === 'decks' && selectedDeckId === node.id;
      return (
        <React.Fragment key={node.id}>
          <button
            type="button"
            className={`dmplan-nav-btn ${isSelected ? 'is-active' : ''}`}
            style={{ paddingLeft: `${12 + node.depth * 14}px` }}
            onClick={() => {
              onSelectDeck(node.id);
              onSelectTab('decks');
            }}
          >
            <span className="dmplan-nav-btn-left">
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 99,
                  background: node.accentColor || '#14B886',
                  flexShrink: 0,
                }}
              />
              <span>{node.name}</span>
            </span>
            {dueCount > 0 && (
              <span className="dmplan-pill-badge is-due">{dueCount}</span>
            )}
          </button>
          {node.children.length > 0 && renderDeckNodes(node.children)}
        </React.Fragment>
      );
    });

  return (
    <aside className="dmplan-sidebar">
      <div className="dmplan-brand">
        <div className="dmplan-brand-left">
          <div className="dmplan-logo-badge">DM</div>
          <div>
            <div className="dmplan-brand-title">DMplan</div>
            <div className="dmplan-brand-sub">抗遗忘精读工作台</div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost theme-toggle-btn"
          onClick={onToggleTheme}
          title={effectiveTheme === 'dark' ? '切换清爽浅色' : '切换夜间护眼深色'}
        >
          {effectiveTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>

      <nav className="dmplan-nav-group has-indicator" aria-label="主功能导航" ref={navRef}>
        <div className="dmplan-nav-label">核心工作流</div>
        <span
          className="dmplan-nav-indicator"
          aria-hidden="true"
          style={{
            height: indicator.height,
            transform: `translateY(${indicator.top}px)`,
            opacity: indicator.height > 0 ? 1 : 0,
          }}
        />
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            data-nav-id={item.id}
            className={`dmplan-nav-btn ${activeTab === item.id ? 'is-active' : ''}`}
            onClick={() => onSelectTab(item.id)}
          >
            <span className="dmplan-nav-btn-left">
              {item.icon}
              <span>{item.label}</span>
            </span>
            {item.badge !== undefined && (
              <span className={`dmplan-pill-badge ${item.isDue ? 'is-due' : ''}`}>
                {item.badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="dmplan-nav-group">
        <div
          className="dmplan-nav-label"
          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
        >
          <FolderTree size={12} />
          <span>快捷牌组树</span>
        </div>
        {deckTree.length === 0 ? (
          <div style={{ padding: '6px 12px', fontSize: 12, color: 'var(--text-muted)' }}>
            暂无牌组（点击知识牌组新建）
          </div>
        ) : (
          renderDeckNodes(deckTree)
        )}
      </div>

      <div className="dmplan-sidebar-footer">
        <div className="dmplan-streak-chip">
          <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 650 }}>
            <Flame size={16} color="#F59E0B" />
            连续坚持 {streak.currentStreak} 天
          </span>
          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
            今日 {streak.todayCards} 卡
          </span>
        </div>
      </div>
    </aside>
  );
};
