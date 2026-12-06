import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  FilePlus2,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Highlighter,
  ListTree,
  Pencil,
  Play,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  DMplanDatabase,
  ReaderFolder,
  ReadingDocument,
  StudySessionMode,
} from '../types/models';
import { renderRichMarkdown } from '../core/markdown';
import { RichContent } from './RichContent';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

interface ReaderStudioProps {
  db: DMplanDatabase;
  initialDocId?: string | null;
  onToggleSectionDone: (docId: string, sectionId: string) => void;
  onAddHighlightCard: (params: {
    docId: string;
    sectionId: string;
    deckId: string;
    quote: string;
    note: string;
    makeCloze: boolean;
  }) => void;
  onDeleteDocument: (docId: string) => void;
  onOpenMarkdownImporter: () => void;
  onStartPassageSession: (deckId: string, mode: StudySessionMode) => void;
  onCreateFolder?: (name: string) => string | void;
  onRenameFolder?: (folderId: string, name: string) => void;
  onDeleteFolder?: (folderId: string) => void;
  onMoveDocumentToFolder?: (docId: string, folderId: string | null) => void;
  onAutoGroupDocuments?: () => void;
}

const sectionLabelClass =
  'flex items-center justify-between gap-1.5 px-2 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase';

const listBtnClass =
  'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium text-foreground/80 outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:shrink-0';

const listBtnActiveClass =
  'bg-primary/10 font-semibold text-brand-ink hover:bg-primary/10 hover:text-brand-ink';

function resolveRootDeckName(db: DMplanDatabase, deckId: string): string | null {
  const deckMap = new Map(db.decks.map((d) => [d.id, d]));
  let cur = deckMap.get(deckId);
  if (!cur) return null;
  const visited = new Set<string>();
  while (cur.parentId && !visited.has(cur.id)) {
    visited.add(cur.id);
    const parent = deckMap.get(cur.parentId);
    if (!parent) break;
    cur = parent;
  }
  return cur.name.trim() || null;
}

export const ReaderStudio: React.FC<ReaderStudioProps> = ({
  db,
  initialDocId,
  onToggleSectionDone,
  onAddHighlightCard,
  onDeleteDocument,
  onOpenMarkdownImporter,
  onStartPassageSession,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveDocumentToFolder,
  onAutoGroupDocuments,
}) => {
  const [selectedDocId, setSelectedDocId] = useState<string>(
    initialDocId || db.documents[0]?.id || ''
  );

  // Sync selectedDocId if initialDocId prop changes from external navigation
  useEffect(() => {
    if (initialDocId && db.documents.some((d) => d.id === initialDocId)) {
      setSelectedDocId(initialDocId);
    }
  }, [initialDocId, db.documents]);

  // Local fallback state when mounted standalone in tests without folder persistence callbacks
  const [localFolders, setLocalFolders] = useState<ReaderFolder[]>(
    () => db.readerFolders || []
  );
  const [localDocFolderMap, setLocalDocFolderMap] = useState<Record<string, string | null>>({});

  const folders: ReaderFolder[] = onCreateFolder
    ? db.readerFolders || []
    : localFolders;

  const getDocFolderId = (doc: ReadingDocument): string | null => {
    const rawId = onMoveDocumentToFolder
      ? doc.folderId ?? null
      : doc.id in localDocFolderMap
      ? localDocFolderMap[doc.id]
      : doc.folderId ?? null;
    if (!rawId) return null;
    return folders.some((f) => f.id === rawId) ? rawId : null;
  };

  // Bookshelf search & folder expand/collapse state (default: collapsed on first entry)
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set()
  );
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');
  const [movingDocId, setMovingDocId] = useState<string | null>(null);
  const [inlineMoveFolderName, setInlineMoveFolderName] = useState('');
  const [draggedDocId, setDraggedDocId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (creatingFolder) {
      newFolderInputRef.current?.focus();
    }
  }, [creatingFolder]);

  const activeDoc: ReadingDocument | null =
    db.documents.find((d) => d.id === selectedDocId) || db.documents[0] || null;

  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    activeDoc?.lastSectionId || activeDoc?.sections[0]?.id || ''
  );
  const [viewWholeDoc, setViewWholeDoc] = useState(false);
  const [wholeDocWarm, setWholeDocWarm] = useState(false);
  const [selectedText, setSelectedText] = useState('');
  const [highlightNote, setHighlightNote] = useState('');

  // Reset warm state ONLY when switching documents, then pre-warm full-document HTML in idle time
  // so toggling between 分章节专注精读 <-> 全文通览模式 keeps the DOM warm (<1ms, zero remount)!
  useEffect(() => {
    if (!activeDoc) return;
    if (viewWholeDoc) {
      setWholeDocWarm(true);
      return;
    }
    setWholeDocWarm(false);
    type IdleWin = Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const w = window as IdleWin;
    if (typeof w.requestIdleCallback === 'function') {
      const idleId = w.requestIdleCallback(() => setWholeDocWarm(true), {
        timeout: 300,
      });
      return () => w.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(() => setWholeDocWarm(true), 120);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDoc?.id]);

  const activeSection =
    activeDoc?.sections.find((s) => s.id === selectedSectionId) ||
    activeDoc?.sections[0] ||
    null;

  const sectionMarkdown = useMemo(() => {
    if (!activeDoc) return '';
    if (!activeSection) return activeDoc.markdown;
    return `## ${activeSection.heading}\n\n${activeSection.content}`;
  }, [activeDoc, activeSection]);

  const sectionRendered = useMemo(
    () => renderRichMarkdown(sectionMarkdown, { revealAllCloze: true }),
    [sectionMarkdown]
  );

  const wholeDocRendered = useMemo(() => {
    if (!activeDoc || (!wholeDocWarm && !viewWholeDoc)) return null;
    return renderRichMarkdown(activeDoc.markdown, { revealAllCloze: true });
  }, [activeDoc, wholeDocWarm, viewWholeDoc]);

  const activeToc = viewWholeDoc
    ? wholeDocRendered?.toc ?? sectionRendered.toc
    : sectionRendered.toc;

  // Group books by folder & apply real-time folder/book name search
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  const { visibleFolderEntries, visibleUnfiledDocs, unfiledTotalCount } = useMemo(() => {
    const docsByFolder = new Map<string, ReadingDocument[]>();
    const unfiled: ReadingDocument[] = [];
    for (const f of folders) {
      docsByFolder.set(f.id, []);
    }
    for (const doc of db.documents) {
      const fId = getDocFolderId(doc);
      if (fId && docsByFolder.has(fId)) {
        docsByFolder.get(fId)!.push(doc);
      } else {
        unfiled.push(doc);
      }
    }

    if (!isSearching) {
      return {
        visibleFolderEntries: folders.map((folder) => ({
          folder,
          docs: docsByFolder.get(folder.id) || [],
          folderMatched: false,
        })),
        visibleUnfiledDocs: unfiled,
        unfiledTotalCount: unfiled.length,
      };
    }

    const filteredFolders: Array<{
      folder: ReaderFolder;
      docs: ReadingDocument[];
      folderMatched: boolean;
    }> = [];

    for (const folder of folders) {
      const allInFolder = docsByFolder.get(folder.id) || [];
      const folderNameMatches = folder.name.toLowerCase().includes(normalizedQuery);
      if (folderNameMatches) {
        filteredFolders.push({
          folder,
          docs: allInFolder,
          folderMatched: true,
        });
      } else {
        const matchingDocs = allInFolder.filter((d) =>
          d.title.toLowerCase().includes(normalizedQuery)
        );
        if (matchingDocs.length > 0) {
          filteredFolders.push({
            folder,
            docs: matchingDocs,
            folderMatched: false,
          });
        }
      }
    }

    const filteredUnfiled = unfiled.filter((d) =>
      d.title.toLowerCase().includes(normalizedQuery)
    );

    return {
      visibleFolderEntries: filteredFolders,
      visibleUnfiledDocs: filteredUnfiled,
      unfiledTotalCount: unfiled.length,
    };
  }, [db.documents, folders, isSearching, normalizedQuery, localDocFolderMap]);

  const allFoldersCollapsed =
    folders.length > 0 && !folders.some((f) => expandedFolderIds.has(f.id));

  const toggleFolderExpanded = (folderId: string) => {
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const toggleAllFolders = () => {
    if (allFoldersCollapsed) {
      setExpandedFolderIds(new Set(folders.map((f) => f.id)));
    } else {
      setExpandedFolderIds(new Set());
    }
  };

  const createFolderInternal = (rawName: string): string | null => {
    const trimmed = rawName.trim();
    if (!trimmed) return null;
    const existing = folders.find(
      (f) => f.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      setExpandedFolderIds((prev) => {
        if (prev.has(existing.id)) return prev;
        const next = new Set(prev);
        next.add(existing.id);
        return next;
      });
      return existing.id;
    }
    if (onCreateFolder) {
      const createdId = onCreateFolder(trimmed);
      if (typeof createdId === 'string' && createdId) {
        setExpandedFolderIds((prev) => {
          const next = new Set(prev);
          next.add(createdId);
          return next;
        });
        return createdId;
      }
      return null;
    }
    const id = `rf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    setLocalFolders((prev) => [
      ...prev,
      { id, name: trimmed, createdAt: new Date().toISOString() },
    ]);
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    return id;
  };

  const handleSubmitNewFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const id = createFolderInternal(newFolderName);
    if (id !== null || newFolderName.trim()) {
      setNewFolderName('');
      setCreatingFolder(false);
    }
  };

  const handleCommitRenameFolder = (folderId: string) => {
    const trimmed = editingFolderName.trim();
    setEditingFolderId(null);
    if (!trimmed) return;
    if (onRenameFolder) {
      onRenameFolder(folderId, trimmed);
    } else {
      setLocalFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f))
      );
    }
  };

  const handleDeleteFolderInternal = (folderId: string) => {
    if (onDeleteFolder) {
      onDeleteFolder(folderId);
    } else {
      setLocalFolders((prev) => prev.filter((f) => f.id !== folderId));
      setLocalDocFolderMap((prev) => {
        const next = { ...prev };
        for (const k of Object.keys(next)) {
          if (next[k] === folderId) next[k] = null;
        }
        return next;
      });
    }
    setExpandedFolderIds((prev) => {
      if (!prev.has(folderId)) return prev;
      const next = new Set(prev);
      next.delete(folderId);
      return next;
    });
  };

  const moveDocToFolder = (docId: string, folderId: string | null) => {
    if (onMoveDocumentToFolder) {
      onMoveDocumentToFolder(docId, folderId);
    } else {
      setLocalDocFolderMap((prev) => ({ ...prev, [docId]: folderId }));
    }
    if (folderId) {
      setExpandedFolderIds((prev) => {
        if (prev.has(folderId)) return prev;
        const next = new Set(prev);
        next.add(folderId);
        return next;
      });
    }
    setMovingDocId(null);
    setInlineMoveFolderName('');
  };

  const handleAutoGroupInternal = () => {
    if (onAutoGroupDocuments) {
      onAutoGroupDocuments();
      return;
    }
    // Fallback auto-group by root deck name
    const nextFolders = [...localFolders];
    const nextMap = { ...localDocFolderMap };
    for (const doc of db.documents) {
      if (getDocFolderId(doc)) continue;
      const rootName = resolveRootDeckName(db, doc.deckId) || '默认学科书架';
      let folder = nextFolders.find(
        (f) => f.name.trim().toLowerCase() === rootName.toLowerCase()
      );
      if (!folder) {
        folder = {
          id: `rf_${Date.now().toString(36)}_${nextFolders.length}`,
          name: rootName,
          createdAt: new Date().toISOString(),
        };
        nextFolders.push(folder);
      }
      nextMap[doc.id] = folder.id;
    }
    setLocalFolders(nextFolders);
    setLocalDocFolderMap(nextMap);
  };

  const handleMouseUp = () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 4 && sel.length <= 400) {
      setSelectedText(sel);
    }
  };

  if (!activeDoc) {
    return (
      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
        <Card className="py-0">
          <Empty className="gap-5 md:py-14">
            <EmptyHeader className="max-w-[520px]">
              <EmptyMedia variant="icon" className="size-14 rounded-xl bg-primary/10 text-primary">
                <BookOpen className="size-8" />
              </EmptyMedia>
              <EmptyTitle className="text-xl font-bold">README / 长文渐进精读工作台</EmptyTitle>
              <EmptyDescription className="leading-relaxed">
                导入任意 Markdown 教程、`README.md` 手册或公式推导讲义，按章节沉浸阅读并划词一键转化为抗遗忘复习闪卡。
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button type="button" size="xl" onClick={onOpenMarkdownImporter}>
                <FilePlus2 />
                <span>导入首篇 README / Markdown 文档</span>
              </Button>
            </EmptyContent>
          </Empty>
        </Card>
      </div>
    );
  }

  const doneCount = activeDoc.sections.filter((s) => s.completed).length;
  const deckName =
    db.decks.find((d) => d.id === activeDoc.deckId)?.name || '默认牌组';
  const linkedCardsCount = db.cards.filter(
    (c) => c.sourceDocId === activeDoc.id
  ).length;
  const sectionPct =
    activeDoc.sections.length > 0
      ? Math.round((doneCount / activeDoc.sections.length) * 100)
      : 0;

  const addHighlight = (makeCloze: boolean) => {
    if (!activeSection) return;
    onAddHighlightCard({
      docId: activeDoc.id,
      sectionId: activeSection.id,
      deckId: activeDoc.deckId,
      quote: selectedText,
      note: highlightNote,
      makeCloze,
    });
    setSelectedText('');
    setHighlightNote('');
  };

  const renderBookRow = (doc: ReadingDocument) => {
    const isActiveDoc = doc.id === activeDoc.id;
    const currentFolderId = getDocFolderId(doc);
    const isMoveMenuOpen = movingDocId === doc.id;

    return (
      <div key={doc.id} className="flex flex-col gap-1" data-testid={`reader-doc-item-${doc.id}`}>
        <div
          draggable
          onDragStart={(e) => {
            setDraggedDocId(doc.id);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', doc.id);
          }}
          onDragEnd={() => {
            setDraggedDocId(null);
            setDragOverTarget(null);
          }}
          className={cn(
            'group/doc flex min-w-0 items-center gap-0.5 rounded-md transition-opacity',
            draggedDocId === doc.id && 'opacity-50'
          )}
        >
          <button
            type="button"
            aria-current={isActiveDoc ? 'true' : undefined}
            className={cn(listBtnClass, 'flex-1 py-1.5', isActiveDoc && listBtnActiveClass)}
            onClick={() => {
              setSelectedDocId(doc.id);
              setSelectedSectionId(doc.lastSectionId || doc.sections[0]?.id || '');
            }}
            title={doc.title}
          >
            <BookOpen className="size-3.5" />
            <span className="truncate">{doc.title}</span>
          </button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-testid={`reader-move-doc-btn-${doc.id}`}
            className={cn(
              'shrink-0 text-muted-foreground opacity-65 transition-opacity group-hover/doc:opacity-100 hover:text-primary',
              isMoveMenuOpen && 'bg-primary/12 text-primary opacity-100'
            )}
            onClick={() => {
              setMovingDocId((prev) => (prev === doc.id ? null : doc.id));
              setInlineMoveFolderName('');
            }}
            title="归入或移出文件夹"
          >
            <FolderInput className="size-[13px]" />
          </Button>

          {db.documents.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="shrink-0 text-muted-foreground opacity-65 transition-opacity group-hover/doc:opacity-100 hover:text-again"
              onClick={() => onDeleteDocument(doc.id)}
              title="移除文档"
            >
              <Trash2 className="size-[13px]" />
            </Button>
          )}
        </div>

        {/* Inline Quick Folder Picker for Moving Book */}
        {isMoveMenuOpen && (
          <div
            data-testid={`reader-move-doc-panel-${doc.id}`}
            className="mx-1 mb-1 flex flex-col gap-1.5 rounded-lg border border-primary/30 bg-subtle p-2 text-xs animate-fade-in"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>选择目标文件夹</span>
              <button
                type="button"
                onClick={() => setMovingDocId(null)}
                className="cursor-pointer rounded p-0.5 hover:bg-muted hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </div>
            {folders.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {folders.map((f) => {
                  const active = currentFolderId === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      data-testid={`reader-move-target-${doc.id}-${f.id}`}
                      onClick={() => moveDocToFolder(doc.id, f.id)}
                      className={cn(
                        'inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors',
                        active
                          ? 'border-primary/45 bg-primary/14 text-brand-ink'
                          : 'border-border bg-card text-foreground hover:border-primary/40 hover:bg-primary/8'
                      )}
                    >
                      <Folder className="size-3 shrink-0 text-primary" />
                      <span className="truncate">{f.name}</span>
                    </button>
                  );
                })}
                {currentFolderId && (
                  <button
                    type="button"
                    data-testid={`reader-move-unfile-${doc.id}`}
                    onClick={() => moveDocToFolder(doc.id, null)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                  >
                    移出文件夹
                  </button>
                )}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const createdId = createFolderInternal(inlineMoveFolderName);
                if (createdId) {
                  moveDocToFolder(doc.id, createdId);
                }
              }}
              className="flex items-center gap-1"
            >
              <Input
                value={inlineMoveFolderName}
                onChange={(e) => setInlineMoveFolderName(e.target.value)}
                placeholder="新建文件夹并移入..."
                className="h-7 bg-card px-2 text-xs"
              />
              <Button type="submit" size="xs" className="h-7 shrink-0 px-2 text-[11px]">
                移入
              </Button>
            </form>
          </div>
        )}
      </div>
    );
  };

  const nothingMatchedSearch =
    isSearching &&
    visibleFolderEntries.length === 0 &&
    visibleUnfiledDocs.length === 0;

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-6">
      {/* Reader Header */}
      <Card className="flex-row flex-wrap items-center justify-between gap-3.5 px-6 py-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="soft">渐进式精读 · README Studio</Badge>
            <span className="text-[12.5px] text-muted-foreground">
              归属牌组：{deckName} · 已关联 {linkedCardsCount} 张卡片
            </span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold tracking-tight">{activeDoc.title}</h2>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="reader-toggle-whole-doc-btn"
            onClick={() => {
              setWholeDocWarm(true);
              setViewWholeDoc((v) => !v);
            }}
          >
            <span>{viewWholeDoc ? '切换分章节专注精读' : '切换全文通览模式'}</span>
          </Button>
          <Button
            type="button"
            onClick={() => onStartPassageSession(activeDoc.deckId, 'passage')}
          >
            <Play className="size-3.5" fill="currentColor" />
            <span>进入精读复习专场</span>
          </Button>
          <Button type="button" variant="outline" onClick={onOpenMarkdownImporter}>
            <FilePlus2 />
            <span>导入新 Markdown</span>
          </Button>
        </div>
      </Card>

      {/* Three-Pane Studio Layout */}
      <div className="grid items-start gap-[18px] lg:grid-cols-[252px_minmax(0,1fr)] min-[1440px]:grid-cols-[260px_minmax(0,1fr)_256px]">
        {/* Left: Collapsible Folder Bookshelf & Chapter List */}
        <Card className="gap-3 p-3.5 lg:sticky lg:top-4">
          <div className="flex flex-col gap-2">
            {/* Bookshelf Header & Quick Actions */}
            <div className={cn(sectionLabelClass, 'pb-0.5')}>
              <span className="flex items-center gap-1">
                <span>精读文档书架</span>
                <span className="font-mono text-[10.5px] text-muted-foreground/80 tabular-nums">
                  ({db.documents.length})
                </span>
              </span>
              <div className="flex items-center gap-0.5">
                {unfiledTotalCount >= 2 && db.decks.length > 0 && (
                  <button
                    type="button"
                    data-testid="reader-auto-group-btn"
                    onClick={handleAutoGroupInternal}
                    title="按所属学科牌组一键归入文件夹"
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary"
                  >
                    <FolderSync className="size-3.5" />
                  </button>
                )}
                {folders.length > 0 && (
                  <button
                    type="button"
                    data-testid="reader-toggle-all-folders-btn"
                    onClick={toggleAllFolders}
                    title={allFoldersCollapsed ? '展开全部文件夹' : '收纳全部文件夹'}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {allFoldersCollapsed ? (
                      <ChevronsUpDown className="size-3.5" />
                    ) : (
                      <ChevronsDownUp className="size-3.5" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="reader-new-folder-btn"
                  onClick={() => setCreatingFolder((v) => !v)}
                  title="新建书架文件夹"
                  className={cn(
                    'inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary',
                    creatingFolder && 'bg-primary/12 text-primary'
                  )}
                >
                  <FolderPlus className="size-3.5" />
                </button>
              </div>
            </div>

            {/* Real-Time Folder & Book Search Input */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                data-testid="reader-shelf-search-input"
                placeholder="搜索文件夹或书名..."
                className="h-8 bg-subtle pr-7 pl-8 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  data-testid="reader-shelf-search-clear"
                  aria-label="清空搜索"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>

            {/* Inline New Folder Form */}
            {creatingFolder && (
              <form
                onSubmit={handleSubmitNewFolder}
                data-testid="reader-create-folder-form"
                className="flex items-center gap-1 rounded-lg border border-primary/35 bg-primary/[0.06] p-1.5 animate-fade-in"
              >
                <Input
                  ref={newFolderInputRef}
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setCreatingFolder(false);
                      setNewFolderName('');
                    }
                  }}
                  data-testid="reader-new-folder-input"
                  placeholder="文件夹名称，如：操作系统..."
                  className="h-7 bg-card px-2 text-xs"
                />
                <Button
                  type="submit"
                  size="xs"
                  data-testid="reader-new-folder-submit"
                  className="h-7 shrink-0 px-2 text-xs"
                >
                  新建
                </Button>
              </form>
            )}

            {/* Scrollable Folder & Document Tree */}
            <div
              data-testid="reader-bookshelf-list"
              className="flex max-h-[340px] flex-col gap-1 overflow-y-auto pr-0.5"
            >
              {nothingMatchedSearch && (
                <div
                  data-testid="reader-search-empty"
                  className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground"
                >
                  未找到包含「{searchQuery.trim()}」的文件夹或书目
                </div>
              )}

              {/* Folder Accordions */}
              {visibleFolderEntries.map(({ folder, docs, folderMatched }) => {
                // Auto-expand matching folders during search; otherwise collapsed by default unless expanded
                const isExpanded = isSearching
                  ? true
                  : expandedFolderIds.has(folder.id);
                const isEditingThis = editingFolderId === folder.id;
                const isDropOver = dragOverTarget === folder.id;
                const containsActiveDoc = docs.some((d) => d.id === activeDoc.id);

                return (
                  <div
                    key={folder.id}
                    data-testid={`reader-folder-${folder.id}`}
                    className="flex flex-col"
                  >
                    <div
                      data-testid={`reader-folder-header-${folder.id}`}
                      onDragOver={(e) => {
                        if (!draggedDocId) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverTarget !== folder.id) {
                          setDragOverTarget(folder.id);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverTarget === folder.id) {
                          setDragOverTarget(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const droppedId =
                          draggedDocId || e.dataTransfer.getData('text/plain');
                        setDragOverTarget(null);
                        setDraggedDocId(null);
                        if (droppedId) {
                          moveDocToFolder(droppedId, folder.id);
                        }
                      }}
                      className={cn(
                        'group/folder flex min-w-0 items-center gap-1 rounded-lg px-1.5 py-1.5 text-[13px] transition-all duration-200',
                        isDropOver
                          ? 'bg-primary/14 ring-2 ring-primary/45'
                          : containsActiveDoc && !isExpanded
                          ? 'bg-primary/[0.08] text-brand-ink'
                          : folderMatched
                          ? 'bg-primary/[0.07]'
                          : 'hover:bg-muted/80'
                      )}
                    >
                      {isEditingThis ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleCommitRenameFolder(folder.id);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-1"
                        >
                          <Input
                            autoFocus
                            value={editingFolderName}
                            onChange={(e) => setEditingFolderName(e.target.value)}
                            onBlur={() => handleCommitRenameFolder(folder.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setEditingFolderId(null);
                            }}
                            className="h-6 bg-card px-1.5 text-xs"
                          />
                          <button
                            type="submit"
                            className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-primary hover:bg-primary/12"
                          >
                            <Check className="size-3.5" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            data-testid={`reader-folder-toggle-${folder.id}`}
                            onClick={() => toggleFolderExpanded(folder.id)}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left outline-none"
                          >
                            <ChevronRight
                              className={cn(
                                'size-3.5 shrink-0 text-muted-foreground transition-transform duration-250 ease-smooth motion-reduce:transition-none',
                                isExpanded && 'rotate-90 text-primary'
                              )}
                            />
                            {isExpanded ? (
                              <FolderOpen className="size-4 shrink-0 text-primary" />
                            ) : (
                              <Folder className="size-4 shrink-0 text-primary/80" />
                            )}
                            <span className="truncate font-semibold text-foreground">
                              {folder.name}
                            </span>
                          </button>

                          <Badge
                            variant="soft"
                            className="h-4.5 shrink-0 px-1.5 text-[10.5px] tabular-nums"
                          >
                            {docs.length}
                          </Badge>

                          <button
                            type="button"
                            data-testid={`reader-rename-folder-btn-${folder.id}`}
                            onClick={() => {
                              setEditingFolderId(folder.id);
                              setEditingFolderName(folder.name);
                            }}
                            title="重命名文件夹"
                            className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground group-hover/folder:inline-flex hover:bg-background hover:text-foreground"
                          >
                            <Pencil className="size-3" />
                          </button>
                          <button
                            type="button"
                            data-testid={`reader-delete-folder-btn-${folder.id}`}
                            onClick={() => handleDeleteFolderInternal(folder.id)}
                            title="解散文件夹（保留内部书目）"
                            className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground group-hover/folder:inline-flex hover:bg-again-soft hover:text-again"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        </>
                      )}
                    </div>

                    {/* Smooth CSS Grid 0fr <-> 1fr Expand / Collapse Accordion */}
                    <div
                      data-testid={`reader-folder-body-${folder.id}`}
                      data-expanded={isExpanded ? 'true' : 'false'}
                      className={cn(
                        'grid transition-[grid-template-rows,opacity] duration-300 ease-smooth motion-reduce:transition-none',
                        isExpanded
                          ? 'grid-rows-[1fr] opacity-100'
                          : 'pointer-events-none grid-rows-[0fr] opacity-0'
                      )}
                    >
                      <div className="min-h-0 overflow-hidden">
                        <div
                          className={cn(
                            'mt-0.5 ml-3 flex flex-col gap-0.5 border-l border-primary/25 py-0.5 pl-2 transition-transform duration-300 ease-smooth motion-reduce:transition-none',
                            isExpanded ? 'translate-y-0' : '-translate-y-1'
                          )}
                        >
                          {docs.length === 0 ? (
                            <div className="px-2 py-1.5 text-[11.5px] text-muted-foreground/75">
                              拖拽书目到此或点书目右侧图标移入
                            </div>
                          ) : (
                            docs.map((doc) => renderBookRow(doc))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Unfiled Documents Section */}
              {folders.length > 0 && (visibleUnfiledDocs.length > 0 || draggedDocId) && (
                <div
                  data-testid="reader-unfiled-dropzone"
                  onDragOver={(e) => {
                    if (!draggedDocId) return;
                    e.preventDefault();
                    if (dragOverTarget !== '__unfiled__') {
                      setDragOverTarget('__unfiled__');
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverTarget === '__unfiled__') {
                      setDragOverTarget(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const droppedId =
                      draggedDocId || e.dataTransfer.getData('text/plain');
                    setDragOverTarget(null);
                    setDraggedDocId(null);
                    if (droppedId) {
                      moveDocToFolder(droppedId, null);
                    }
                  }}
                  className={cn(
                    'mt-1 rounded-md px-2 py-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase transition-colors',
                    dragOverTarget === '__unfiled__' &&
                      'bg-primary/12 text-brand-ink ring-1 ring-primary/40'
                  )}
                >
                  未归档书目 ({visibleUnfiledDocs.length})
                </div>
              )}

              <div className="flex flex-col gap-0.5">
                {visibleUnfiledDocs.map((doc) => renderBookRow(doc))}
              </div>
            </div>
          </div>

          <Separator />

          <div>
            <div className={sectionLabelClass}>
              <span>章节进度</span>
              <span className="tabular-nums">
                {doneCount}/{activeDoc.sections.length}
              </span>
            </div>
            <Progress
              value={sectionPct}
              className="mx-2 mb-2 h-1.5 w-auto bg-muted"
              aria-label="章节进度"
            />
            <div className="flex max-h-[260px] flex-col gap-0.5 overflow-y-auto pr-0.5">
              {activeDoc.sections.map((sec) => {
                const isCurrent = !viewWholeDoc && activeSection?.id === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    aria-current={isCurrent ? 'true' : undefined}
                    className={cn(listBtnClass, isCurrent && listBtnActiveClass)}
                    onClick={() => {
                      setViewWholeDoc(false);
                      setSelectedSectionId(sec.id);
                    }}
                  >
                    {sec.completed ? (
                      <CheckCircle2 className="size-[15px] text-good" />
                    ) : (
                      <Circle className="size-[15px] text-muted-foreground" />
                    )}
                    <span className="truncate">{sec.heading}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </Card>

        {/* Center: Spacious README Typography Paper (pre-warmed dual layer for 0ms mode toggle) */}
        <article
          className="min-h-[540px] min-w-0 rounded-2xl border bg-card px-6 py-8 text-card-foreground shadow-card sm:px-[46px] sm:py-[38px]"
          onMouseUp={handleMouseUp}
        >
          <div
            data-testid="reader-section-pane"
            hidden={viewWholeDoc}
            className={cn(!viewWholeDoc && 'animate-fade-in')}
          >
            <RichContent
              markdown={sectionMarkdown}
              renderedHtml={sectionRendered.html}
              revealAllCloze={true}
            />
          </div>

          {wholeDocRendered && (
            <div
              data-testid="reader-whole-doc-pane"
              hidden={!viewWholeDoc}
              className={cn('dmplan-reader-whole', viewWholeDoc && 'animate-fade-in')}
            >
              <RichContent
                markdown={activeDoc.markdown}
                renderedHtml={wholeDocRendered.html}
                revealAllCloze={true}
              />
            </div>
          )}

          {!viewWholeDoc && activeSection && (
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t pt-[18px]">
              <span className="text-[13px] text-muted-foreground">
                提示：用鼠标在正文中划选任意关键定义或公式，即可在右侧一键生成挖空闪卡。
              </span>
              <Button
                type="button"
                variant={activeSection.completed ? 'outline' : 'default'}
                onClick={() => onToggleSectionDone(activeDoc.id, activeSection.id)}
              >
                <CheckCircle2 />
                <span>
                  {activeSection.completed ? '已完成精读（点击撤销）' : '标记本节已精读掌握'}
                </span>
              </Button>
            </div>
          )}
        </article>

        {/* Right: Highlight-to-Flashcard Extractor & Outline */}
        <Card
          role="complementary"
          className="gap-3.5 p-4 lg:col-span-full min-[1440px]:sticky min-[1440px]:top-4 min-[1440px]:col-span-1"
        >
          <div className="flex items-center gap-2 text-sm font-bold">
            <Highlighter className="size-4 text-primary" />
            <span>划词摘录与制卡助手</span>
          </div>

          {selectedText ? (
            <div className="animate-pop-in flex flex-col gap-2.5 rounded-lg border border-primary/35 bg-primary/10 p-3">
              <div className="text-[12.5px] leading-normal text-foreground">
                “{selectedText}”
              </div>
              <Input
                className="input-field bg-card"
                placeholder="补充个人思考或助记提示（可选）"
                value={highlightNote}
                onChange={(e) => setHighlightNote(e.target.value)}
              />
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  className="flex-1 text-xs"
                  onClick={() => addHighlight(true)}
                >
                  <Sparkles className="size-[13px]" />
                  <span>生成挖空卡</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  onClick={() => addHighlight(false)}
                >
                  仅存批注
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed bg-subtle p-3 text-[12.5px] leading-relaxed text-muted-foreground">
              在中间正文区用鼠标选中任意重点段落或核心定理，即可在此一键转化为 FSRS 间隔重复挖空卡。
            </div>
          )}

          {/* Existing Section Highlights */}
          {activeSection && activeSection.highlights.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className={cn(sectionLabelClass, 'px-0 pb-0')}>
                本节重点批注 ({activeSection.highlights.length})
              </div>
              {activeSection.highlights.map((hl) => (
                <div
                  key={hl.id}
                  className="list-row-enter rounded-md border-l-[3px] border-primary bg-subtle px-[11px] py-[9px] text-[12.5px]"
                >
                  <div>{hl.quote}</div>
                  {hl.note && (
                    <div className="mt-1 text-muted-foreground">注：{hl.note}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Outline */}
          {activeToc.length > 0 && (
            <>
              <Separator />
              <div>
                <div className={cn(sectionLabelClass, 'justify-start px-0')}>
                  <ListTree className="size-3" />
                  本文大纲导航
                </div>
                <div className="max-h-[260px] overflow-y-auto pr-0.5">
                  {activeToc.map((t) => (
                    <div
                      key={t.id}
                      className="py-[3px] text-[12.5px] text-muted-foreground"
                      style={{ paddingLeft: (t.level - 1) * 10 }}
                    >
                      · {t.text}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
};
