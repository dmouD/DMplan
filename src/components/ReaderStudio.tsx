import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  Columns2,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Highlighter,
  ListTree,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  DMplanDatabase,
  HighlightColor,
  PassageHighlight,
  ReaderFolder,
  ReadingDocument,
  ReadingSection,
  StudySessionMode,
} from '../types/models';
import { exportDocumentNotesToMarkdown } from '../core/importer';
import { renderRichMarkdown } from '../core/markdown';
import {
  extractSelectionAnchorFromRoot,
  scrollAndPulseHighlight,
  SelectionAnchorPayload,
} from '../core/domHighlighter';
import { RichContent } from './RichContent';
import {
  ActiveHighlightPopover,
  HIGHLIGHT_COLOR_META,
  SelectionFloatingToolbar,
} from './PassageHighlightOverlay';
import { PassageNoteEditor } from './PassageNoteEditor';
import {
  PassageResizableHandle,
  usePassageRightPanelWidth,
} from './PassageResizableSplit';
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
    color?: HighlightColor;
    prefix?: string;
    suffix?: string;
    makeCloze: boolean;
  }) => void;
  onUpdateHighlight?: (params: {
    docId: string;
    sectionId: string;
    highlightId: string;
    patch: Partial<Pick<PassageHighlight, 'color' | 'note' | 'createdCardId'>>;
  }) => void;
  onDeleteHighlight?: (params: {
    docId: string;
    sectionId: string;
    highlightId: string;
  }) => void;
  onUpdateSectionNote?: (docId: string, sectionId: string, note: string) => void;
  onUpdateDocNote?: (docId: string, docNote: string) => void;
  onExportDocNotes?: (doc: ReadingDocument) => void;
  onNotifyError?: (message: string) => void;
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
  onUpdateHighlight,
  onDeleteHighlight,
  onUpdateSectionNote,
  onUpdateDocNote,
  onExportDocNotes,
  onNotifyError,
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

  // Right drawer tab, Split-View notebook mode, and interactive highlight/note state
  const [rightTab, setRightTab] = useState<'note' | 'highlights' | 'toc'>('note');
  const [noteScope, setNoteScope] = useState<'section' | 'doc'>('section');
  const [splitNoteMode, setSplitNoteMode] = useState(false);
  const [rightDrawerCollapsed, setRightDrawerCollapsed] = useState(false);
  const [bookshelfDrawerOpen, setBookshelfDrawerOpen] = useState(false);
  const {
    width: rightPanelWidth,
    setWidth: setRightPanelWidth,
    isDragging: isResizingRight,
    resetWidth: resetRightWidth,
    startResize: startResizeRight,
  } = usePassageRightPanelWidth('dmplan_passage_right_width_v1', 380);
  const studioRowRef = useRef<HTMLDivElement | null>(null);
  const [colorFilter, setColorFilter] = useState<'all' | HighlightColor>('all');
  const [selectionAnchor, setSelectionAnchor] = useState<SelectionAnchorPayload | null>(null);
  const [activePopoverHl, setActivePopoverHl] = useState<{
    highlightId: string;
    sectionId: string;
    rect: DOMRect;
  } | null>(null);

  // Local fallback state when mounted standalone in unit tests without note/highlight callbacks
  const [localSectionNotes, setLocalSectionNotes] = useState<Record<string, string>>({});
  const [localDocNotes, setLocalDocNotes] = useState<Record<string, string>>({});
  const [localHighlightsBySec, setLocalHighlightsBySec] = useState<
    Record<string, PassageHighlight[]>
  >({});

  const sectionProseRef = useRef<HTMLDivElement | null>(null);
  const wholeProseRef = useRef<HTMLDivElement | null>(null);

  // Alt+N keyboard shortcut to toggle wide Split-View side-by-side notebook
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        setSplitNoteMode((v) => {
          const next = !v;
          if (next) {
            setRightDrawerCollapsed(false);
            setRightTab('note');
            if (rightPanelWidth < 460) setRightPanelWidth(480);
          }
          return next;
        });
      }
      if (e.key === 'Escape' && bookshelfDrawerOpen) {
        setBookshelfDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bookshelfDrawerOpen, rightPanelWidth, setRightPanelWidth]);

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

  const getEffectiveSectionHighlights = (sec: ReadingSection): PassageHighlight[] => {
    if (!onUpdateHighlight && sec.id in localHighlightsBySec) {
      return localHighlightsBySec[sec.id];
    }
    return sec.highlights || [];
  };

  const getEffectiveSectionNote = (sec: ReadingSection): string => {
    if (!onUpdateSectionNote && sec.id in localSectionNotes) {
      return localSectionNotes[sec.id];
    }
    return sec.note || '';
  };

  const getEffectiveDocNote = (doc: ReadingDocument): string => {
    if (!onUpdateDocNote && doc.id in localDocNotes) {
      return localDocNotes[doc.id];
    }
    return doc.docNote || '';
  };

  const handleMouseUp = () => {
    const activeRoot = viewWholeDoc ? wholeProseRef.current : sectionProseRef.current;
    if (!activeRoot || typeof window === 'undefined') return;
    const sel = window.getSelection();
    const anchor = extractSelectionAnchorFromRoot(activeRoot, sel);
    if (anchor) {
      setActivePopoverHl(null);
      setSelectionAnchor(anchor);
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

  const sectionHighlights = activeSection
    ? getEffectiveSectionHighlights(activeSection)
    : [];

  const allDocHighlightsWithSec = activeDoc.sections.flatMap((sec) =>
    getEffectiveSectionHighlights(sec).map((hl) => ({
      ...hl,
      sectionId: hl.sectionId || sec.id,
      sectionHeading: sec.heading,
    }))
  );

  const visibleAnnotationList = (
    viewWholeDoc
      ? allDocHighlightsWithSec
      : sectionHighlights.map((hl) => ({
          ...hl,
          sectionId: activeSection?.id || '',
          sectionHeading: activeSection?.heading || '',
        }))
  ).filter((hl) => colorFilter === 'all' || hl.color === colorFilter);

  const resolveSectionIdForSelection = (anchor: SelectionAnchorPayload): string => {
    if (!viewWholeDoc && activeSection) return activeSection.id;
    if (anchor.headingHint) {
      const matched = activeDoc.sections.find(
        (s) => s.heading.trim() === anchor.headingHint?.trim()
      );
      if (matched) return matched.id;
    }
    return activeSection?.id || activeDoc.sections[0]?.id || '';
  };

  const handleCreateHighlightFromSelection = ({
    color,
    note,
    makeCloze = false,
  }: {
    color: HighlightColor;
    note?: string;
    makeCloze?: boolean;
  }) => {
    if (!selectionAnchor) return;
    const targetSecId = resolveSectionIdForSelection(selectionAnchor);
    if (!targetSecId) return;

    onAddHighlightCard({
      docId: activeDoc.id,
      sectionId: targetSecId,
      deckId: activeDoc.deckId,
      quote: selectionAnchor.quote,
      note: note || '',
      color,
      prefix: selectionAnchor.prefix,
      suffix: selectionAnchor.suffix,
      makeCloze,
    });

    if (!onUpdateHighlight) {
      // Standalone test fallback mirror so DOM <mark> updates even without App state parent
      const targetSec = activeDoc.sections.find((s) => s.id === targetSecId);
      if (targetSec) {
        const curList = getEffectiveSectionHighlights(targetSec);
        const newHl: PassageHighlight = {
          id: `hl_local_${Date.now().toString(36)}_${curList.length}`,
          quote: selectionAnchor.quote,
          note: note || undefined,
          color,
          prefix: selectionAnchor.prefix,
          suffix: selectionAnchor.suffix,
          sectionId: targetSecId,
          createdAt: new Date().toISOString(),
        };
        setLocalHighlightsBySec((prev) => ({
          ...prev,
          [targetSecId]: [...curList, newHl],
        }));
      }
    }

    setSelectionAnchor(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore in synthetic test environments
    }
  };

  const handleUpdateHighlightInternal = (
    sectionId: string,
    highlightId: string,
    patch: Partial<Pick<PassageHighlight, 'color' | 'note' | 'createdCardId'>>
  ) => {
    if (onUpdateHighlight) {
      onUpdateHighlight({
        docId: activeDoc.id,
        sectionId,
        highlightId,
        patch,
      });
      return;
    }
    const sec = activeDoc.sections.find((s) => s.id === sectionId);
    if (!sec) return;
    const curList = getEffectiveSectionHighlights(sec);
    setLocalHighlightsBySec((prev) => ({
      ...prev,
      [sectionId]: curList.map((h) => (h.id === highlightId ? { ...h, ...patch } : h)),
    }));
  };

  const handleDeleteHighlightInternal = (sectionId: string, highlightId: string) => {
    if (onDeleteHighlight) {
      onDeleteHighlight({
        docId: activeDoc.id,
        sectionId,
        highlightId,
      });
      return;
    }
    const sec = activeDoc.sections.find((s) => s.id === sectionId);
    if (!sec) return;
    const curList = getEffectiveSectionHighlights(sec);
    setLocalHighlightsBySec((prev) => ({
      ...prev,
      [sectionId]: curList.filter((h) => h.id !== highlightId),
    }));
  };

  const handleChangeSectionNote = (nextNote: string) => {
    if (!activeSection) return;
    if (onUpdateSectionNote) {
      onUpdateSectionNote(activeDoc.id, activeSection.id, nextNote);
    } else {
      setLocalSectionNotes((prev) => ({ ...prev, [activeSection.id]: nextNote }));
    }
  };

  const handleChangeDocNote = (nextDocNote: string) => {
    if (onUpdateDocNote) {
      onUpdateDocNote(activeDoc.id, nextDocNote);
    } else {
      setLocalDocNotes((prev) => ({ ...prev, [activeDoc.id]: nextDocNote }));
    }
  };

  const handleExportCurrentDocNotes = () => {
    const snapshotDoc: ReadingDocument = {
      ...activeDoc,
      docNote: getEffectiveDocNote(activeDoc),
      sections: activeDoc.sections.map((s) => ({
        ...s,
        note: getEffectiveSectionNote(s),
        highlights: getEffectiveSectionHighlights(s),
      })),
    };
    if (onExportDocNotes) {
      onExportDocNotes(snapshotDoc);
      return;
    }
    // Browser fallback download when mounted standalone
    const mdText = exportDocumentNotesToMarkdown(snapshotDoc);
    const blob = new Blob([mdText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${snapshotDoc.title}-精读笔记.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleOpenHighlightPopover = (highlightId: string, rect: DOMRect) => {
    for (const sec of activeDoc.sections) {
      const hit = getEffectiveSectionHighlights(sec).find((h) => h.id === highlightId);
      if (hit) {
        setSelectionAnchor(null);
        setActivePopoverHl({ highlightId, sectionId: sec.id, rect });
        return;
      }
    }
  };

  const activePopoverHighlightObj: PassageHighlight | null = activePopoverHl
    ? activeDoc.sections
        .flatMap((s) => getEffectiveSectionHighlights(s))
        .find((h) => h.id === activePopoverHl.highlightId) || null
    : null;

  const jumpToHighlightInArticle = (sectionId: string, highlightId: string) => {
    if (!viewWholeDoc && activeSection?.id !== sectionId) {
      setSelectedSectionId(sectionId);
      window.setTimeout(() => {
        const root = sectionProseRef.current;
        if (root) scrollAndPulseHighlight(root, highlightId);
      }, 60);
      return;
    }
    const root = viewWholeDoc ? wholeProseRef.current : sectionProseRef.current;
    if (root) {
      scrollAndPulseHighlight(root, highlightId);
    }
  };

  const currentSectionNoteText = activeSection
    ? getEffectiveSectionNote(activeSection)
    : '';
  const currentDocNoteText = getEffectiveDocNote(activeDoc);
  const hasAnyNoteWritten =
    Boolean(currentSectionNoteText.trim()) || Boolean(currentDocNoteText.trim());
  const totalHighlightBadgeCount = viewWholeDoc
    ? allDocHighlightsWithSec.length
    : sectionHighlights.length;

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
    <div className="mx-auto flex w-full max-w-[1560px] flex-col gap-5">
      {/* Reader Header */}
      <Card className="flex-row flex-wrap items-center justify-between gap-3.5 px-6 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="soft">渐进式精读 · README Studio</Badge>
            <span className="text-[12.5px] text-muted-foreground">
              归属牌组：{deckName} · 已关联 {linkedCardsCount} 张卡片
            </span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold tracking-tight">{activeDoc.title}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={bookshelfDrawerOpen ? 'soft' : 'outline'}
            size="sm"
            data-testid="reader-bookshelf-drawer-btn"
            onClick={() => setBookshelfDrawerOpen((v) => !v)}
            className={cn(!splitNoteMode && 'min-[1520px]:hidden')}
            title="打开书架与章节目录抽屉"
          >
            <PanelLeftOpen className="size-4 text-primary" />
            <span>书架与章节 ({doneCount}/{activeDoc.sections.length})</span>
          </Button>

          {rightDrawerCollapsed && (
            <Button
              type="button"
              variant="soft"
              size="sm"
              data-testid="reader-reopen-right-drawer-btn"
              onClick={() => setRightDrawerCollapsed(false)}
              title="展开右侧粘性跟随笔记栏"
            >
              <PanelRightOpen className="size-4" />
              <span>展开笔记栏</span>
            </Button>
          )}

          <Button
            type="button"
            variant={splitNoteMode ? 'soft' : 'outline'}
            data-testid="reader-split-note-btn"
            onClick={() =>
              setSplitNoteMode((v) => {
                const next = !v;
                if (next) {
                  setRightDrawerCollapsed(false);
                  setBookshelfDrawerOpen(false);
                  setRightTab('note');
                  if (rightPanelWidth < 460) setRightPanelWidth(480);
                }
                return next;
              })
            }
            title="收起左侧书架并加宽右侧双栏对开笔记本 (Alt+N)"
          >
            <Columns2 className="size-4" />
            <span>{splitNoteMode ? '退出宽屏分栏' : '宽屏分屏笔记'}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            data-testid="reader-export-notes-btn"
            onClick={handleExportCurrentDocNotes}
            title="将本书全书总结、随章笔记与多色划线批注导出为独立 .md 文件"
          >
            <Download className="size-4" />
            <span>导出笔记</span>
          </Button>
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

      {/* Backdrop when floating bookshelf drawer is open on <1520px or Split-View */}
      {bookshelfDrawerOpen && (
        <div
          aria-hidden="true"
          onClick={() => setBookshelfDrawerOpen(false)}
          className={cn(
            'fixed inset-0 z-30 bg-black/25 backdrop-blur-[1px] animate-fade-in',
            !splitNoteMode && 'min-[1520px]:hidden'
          )}
        />
      )}

      {/* Studio Main Row: Left Article Stream + Resizable Splitter + Right Sticky Companion Panel */}
      <div
        ref={studioRowRef}
        data-testid="reader-studio-grid"
        data-split-mode={splitNoteMode ? 'true' : 'false'}
        className="relative flex flex-col items-stretch gap-4 lg:flex-row lg:items-start lg:gap-0"
      >
        {/* Left: Collapsible Folder Bookshelf & Chapter List
            - Inline sticky left column on >=1520px when !splitNoteMode
            - Floating slide-over drawer on <1520px (e.g. default 1380x880 window) or when splitNoteMode is active
            so Left Article + Right Sticky Notebook ALWAYS stay side-by-side without wrapping! */}
        <Card
          className={cn(
            'gap-3 p-3.5',
            bookshelfDrawerOpen
              ? 'fixed top-[76px] left-[224px] z-40 flex max-h-[calc(100vh-92px)] w-[280px] overflow-y-auto shadow-float animate-fade-in min-[981px]:left-[268px]'
              : 'hidden',
            !splitNoteMode &&
              !bookshelfDrawerOpen &&
              'min-[1520px]:sticky min-[1520px]:top-0 min-[1520px]:mr-[18px] min-[1520px]:flex min-[1520px]:max-h-[calc(100vh-108px)] min-[1520px]:w-[252px] min-[1520px]:shrink-0 min-[1520px]:overflow-y-auto'
          )}
        >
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
                const secHasNotesOrHl =
                  Boolean(getEffectiveSectionNote(sec).trim()) ||
                  getEffectiveSectionHighlights(sec).length > 0;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    aria-current={isCurrent ? 'true' : undefined}
                    className={cn(listBtnClass, isCurrent && listBtnActiveClass)}
                    onClick={() => {
                      setViewWholeDoc(false);
                      setSelectedSectionId(sec.id);
                      setBookshelfDrawerOpen(false);
                    }}
                  >
                    {sec.completed ? (
                      <CheckCircle2 className="size-[15px] text-good" />
                    ) : (
                      <Circle className="size-[15px] text-muted-foreground" />
                    )}
                    <span className="flex-1 truncate">{sec.heading}</span>
                    {secHasNotesOrHl && (
                      <span
                        title="本节含个人笔记或划线批注"
                        className="size-1.5 shrink-0 rounded-full bg-primary"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </Card>

        {/* Center: Spacious README Typography Paper (pre-warmed dual layer for 0ms mode toggle) */}
        <article
          className="min-h-[540px] min-w-0 flex-1 rounded-2xl border bg-card px-6 py-8 text-card-foreground shadow-card sm:px-[40px] sm:py-[34px]"
          onMouseUp={handleMouseUp}
        >
          {!viewWholeDoc && activeDoc.sections.length > 1 && (
            <div
              className={cn(
                'mb-5 flex items-center justify-between gap-2 rounded-xl border bg-subtle/60 px-3 py-2 text-xs',
                !splitNoteMode && 'min-[1520px]:hidden'
              )}
            >
              <span className="font-semibold text-muted-foreground">当前精读小节：</span>
              <select
                aria-label="切换当前精读小节"
                value={activeSection?.id || ''}
                onChange={(e) => setSelectedSectionId(e.target.value)}
                className="max-w-[70%] cursor-pointer truncate rounded-md border bg-card px-2 py-1 text-xs font-semibold text-foreground outline-none"
              >
                {activeDoc.sections.map((s, idx) => (
                  <option key={s.id} value={s.id}>
                    {idx + 1}. {s.heading}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div
            data-testid="reader-section-pane"
            hidden={viewWholeDoc}
            className={cn(!viewWholeDoc && 'animate-fade-in')}
          >
            <RichContent
              markdown={sectionMarkdown}
              renderedHtml={sectionRendered.html}
              revealAllCloze={true}
              highlights={sectionHighlights}
              onClickHighlight={handleOpenHighlightPopover}
              proseRef={sectionProseRef}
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
                highlights={allDocHighlightsWithSec}
                onClickHighlight={handleOpenHighlightPopover}
                proseRef={wholeProseRef}
              />
            </div>
          )}

          {!viewWholeDoc && activeSection && (
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t pt-[18px]">
              <span className="text-[13px] text-muted-foreground">
                提示：划选正文任意词句即浮出 4 色荧光笔、想法批注与挖空制卡条；点击已染色句子可修改或删除。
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

        {/* Draggable Splitter + Right Sticky 3-in-1 Companion Drawer (stays pinned beside article while scrolling) */}
        {!rightDrawerCollapsed && (
          <>
            <PassageResizableHandle
              isDragging={isResizingRight}
              onMouseDown={(e) => startResizeRight(e, studioRowRef.current)}
              onDoubleClick={resetRightWidth}
            />

            <Card
              role="complementary"
              data-testid="reader-right-drawer"
              style={
                {
                  '--reader-right-w': `${rightPanelWidth}px`,
                } as React.CSSProperties
              }
              className="flex w-full shrink-0 flex-col gap-3 overflow-hidden p-4 shadow-card lg:sticky lg:top-0 lg:max-h-[calc(100vh-108px)] lg:w-[var(--reader-right-w)]"
            >
              {/* 3-in-1 Drawer Fixed Top Tabs */}
              <div className="flex shrink-0 items-center justify-between gap-1.5">
                <div className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-muted/80 p-1 text-xs">
                  <button
                    type="button"
                    data-testid="reader-tab-note"
                    onClick={() => setRightTab('note')}
                    className={cn(
                      'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-semibold transition-all',
                      rightTab === 'note'
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <FileText className="size-3.5 text-primary" />
                    <span>笔记</span>
                    {hasAnyNoteWritten && (
                      <span className="size-1.5 rounded-full bg-primary" />
                    )}
                  </button>

                  <button
                    type="button"
                    data-testid="reader-tab-highlights"
                    onClick={() => setRightTab('highlights')}
                    className={cn(
                      'inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-semibold transition-all tabular-nums',
                      rightTab === 'highlights'
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <Highlighter className="size-3.5 text-primary" />
                    <span>批注</span>
                    {totalHighlightBadgeCount > 0 && (
                      <span className="rounded-full bg-primary/14 px-1.5 text-[10.5px] text-primary">
                        {totalHighlightBadgeCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    data-testid="reader-tab-toc"
                    onClick={() => setRightTab('toc')}
                    className={cn(
                      'inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-semibold transition-all',
                      rightTab === 'toc'
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <ListTree className="size-3.5 text-primary" />
                    <span>大纲</span>
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="reader-collapse-right-drawer-btn"
                  onClick={() => setRightDrawerCollapsed(true)}
                  title="收起右侧笔记栏，全宽阅读长文"
                  className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <PanelRightClose className="size-4" />
                </button>
              </div>

              {/* Independent Scrollable Drawer Body (overscroll-contain prevents stealing scroll from left article) */}
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pr-0.5">
                {/* Tab 1: Free-Form Section / Whole-Book Markdown Notebook */}
                {rightTab === 'note' && (
                  <div className="flex min-h-0 flex-1 flex-col gap-2.5 animate-fade-in">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex rounded-lg border bg-subtle p-0.5 text-xs">
                        <button
                          type="button"
                          data-testid="reader-note-scope-section"
                          onClick={() => setNoteScope('section')}
                          className={cn(
                            'cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors',
                            noteScope === 'section'
                              ? 'bg-card font-semibold text-foreground shadow-2xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          本节随章笔记
                        </button>
                        <button
                          type="button"
                          data-testid="reader-note-scope-doc"
                          onClick={() => setNoteScope('doc')}
                          className={cn(
                            'cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors',
                            noteScope === 'doc'
                              ? 'bg-card font-semibold text-foreground shadow-2xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          全书全局总结
                        </button>
                      </div>
                    </div>

                    <div className="truncate px-0.5 text-[11.5px] text-muted-foreground">
                      {noteScope === 'section' && activeSection
                        ? `对应章节：${activeSection.heading}`
                        : `对应全书：《${activeDoc.title}》全局脉络`}
                    </div>

                    {noteScope === 'section' && activeSection ? (
                      <PassageNoteEditor
                        targetKey={`sec::${activeDoc.id}::${activeSection.id}`}
                        value={currentSectionNoteText}
                        onChange={handleChangeSectionNote}
                        minRows={12}
                        fillHeight={true}
                        allowSplitPreview={true}
                        onNotifyError={onNotifyError}
                        testIdPrefix="reader-section-note"
                        placeholder={`记录「${activeSection.heading}」的核心公式推导、个人理解或截图（支持 Markdown、$KaTeX$、SVG 与 Ctrl+V 截图粘贴）...`}
                      />
                    ) : (
                      <PassageNoteEditor
                        targetKey={`doc::${activeDoc.id}`}
                        value={currentDocNoteText}
                        onChange={handleChangeDocNote}
                        minRows={12}
                        fillHeight={true}
                        allowSplitPreview={true}
                        onNotifyError={onNotifyError}
                        testIdPrefix="reader-doc-note"
                        placeholder={`记录《${activeDoc.title}》的跨章节知识框架、对比表格或复盘心得...`}
                      />
                    )}
                  </div>
                )}

                {/* Tab 2: Multi-Color Passage Highlights & Inline Thoughts Stream */}
                {rightTab === 'highlights' && (
                  <div className="flex flex-col gap-2.5 animate-fade-in">
                    {totalHighlightBadgeCount > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setColorFilter('all')}
                            className={cn(
                              'cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-semibold transition-colors',
                              colorFilter === 'all'
                                ? 'bg-primary/14 text-primary'
                                : 'text-muted-foreground hover:bg-muted'
                            )}
                          >
                            全部
                          </button>
                          {HIGHLIGHT_COLOR_META.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              title={`仅看${c.label}`}
                              onClick={() =>
                                setColorFilter((cur) => (cur === c.id ? 'all' : c.id))
                              }
                              className={cn(
                                'size-4 cursor-pointer rounded-full transition-transform hover:scale-115',
                                c.swatchClass,
                                colorFilter === c.id &&
                                  'scale-115 ring-2 ring-offset-1 ring-offset-card'
                              )}
                            />
                          ))}
                        </div>
                        <span className="text-[11px] text-muted-foreground">
                          点击卡片定位原文
                        </span>
                      </div>
                    )}

                    {visibleAnnotationList.length === 0 ? (
                      <div className="rounded-xl border border-dashed bg-subtle p-4 text-center text-[12.5px] leading-relaxed text-muted-foreground">
                        在左侧正文中用鼠标划选任意重点句子，上方会自动弹出 4 色荧光笔与想法工具条。
                      </div>
                    ) : (
                      <div
                        data-testid="reader-highlights-stream"
                        className="flex flex-col gap-2"
                      >
                        {visibleAnnotationList.map((hl) => {
                          const borderColor =
                            hl.color === 'amber'
                              ? 'border-l-amber-500'
                              : hl.color === 'sky'
                              ? 'border-l-sky-500'
                              : hl.color === 'rose'
                              ? 'border-l-rose-500'
                              : 'border-l-emerald-500';

                          return (
                            <div
                              key={hl.id}
                              data-testid={`reader-hl-card-${hl.id}`}
                              onClick={() => jumpToHighlightInArticle(hl.sectionId, hl.id)}
                              className={cn(
                                'group/hl cursor-pointer rounded-lg border border-l-[3.5px] bg-subtle/80 px-3 py-2.5 text-[12.5px] transition-colors hover:bg-subtle',
                                borderColor
                              )}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="line-clamp-3 leading-snug text-foreground/95">
                                  “{hl.quote}”
                                </div>
                                <button
                                  type="button"
                                  aria-label="删除此条划线"
                                  data-testid={`reader-hl-delete-${hl.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteHighlightInternal(hl.sectionId, hl.id);
                                  }}
                                  className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground group-hover/hl:inline-flex hover:bg-again-soft hover:text-again"
                                >
                                  <Trash2 className="size-3" />
                                </button>
                              </div>

                              {hl.note && (
                                <div className="mt-1.5 rounded-md bg-card/85 px-2 py-1.5 text-xs text-muted-foreground">
                                  <RichContent
                                    markdown={hl.note}
                                    revealAllCloze={true}
                                    className="text-xs"
                                  />
                                </div>
                              )}

                              {viewWholeDoc && hl.sectionHeading && (
                                <div className="mt-1 truncate text-[10.5px] text-muted-foreground/80">
                                  章节：{hl.sectionHeading}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 3: Document Outline Navigation */}
                {rightTab === 'toc' && (
                  <div className="flex flex-col gap-1.5 animate-fade-in">
                    {activeToc.length === 0 ? (
                      <div className="rounded-xl border border-dashed bg-subtle p-4 text-center text-xs text-muted-foreground">
                        当前内容未包含 H1–H3 章节标题
                      </div>
                    ) : (
                      <div className="flex flex-col gap-0.5">
                        {activeToc.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              const root = viewWholeDoc
                                ? wholeProseRef.current
                                : sectionProseRef.current;
                              const headingEl = root?.querySelector<HTMLElement>(
                                `#${CSS.escape ? CSS.escape(t.id) : t.id}`
                              );
                              headingEl?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'start',
                              });
                            }}
                            className="block w-full cursor-pointer truncate rounded-md px-2 py-1 text-left text-[12.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                            style={{ paddingLeft: 8 + (t.level - 1) * 12 }}
                          >
                            · {t.text}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </Card>
          </>
        )}
      </div>

      {/* Floating Selection Toolbar & Click-on-Highlight Edit Popover */}
      <SelectionFloatingToolbar
        selection={selectionAnchor}
        onCreateHighlight={handleCreateHighlightFromSelection}
        onDismiss={() => setSelectionAnchor(null)}
      />

      <ActiveHighlightPopover
        highlight={activePopoverHighlightObj}
        anchorRect={activePopoverHl?.rect ?? null}
        onUpdateHighlight={(hlId, patch) => {
          if (!activePopoverHl) return;
          handleUpdateHighlightInternal(activePopoverHl.sectionId, hlId, patch);
        }}
        onDeleteHighlight={(hlId) => {
          if (!activePopoverHl) return;
          handleDeleteHighlightInternal(activePopoverHl.sectionId, hlId);
        }}
        onConvertToCloze={(hl) => {
          if (!activePopoverHl) return;
          onAddHighlightCard({
            docId: activeDoc.id,
            sectionId: activePopoverHl.sectionId,
            deckId: activeDoc.deckId,
            quote: hl.quote,
            note: hl.note || '',
            color: hl.color,
            makeCloze: true,
          });
        }}
        onClose={() => setActivePopoverHl(null)}
      />
    </div>
  );
};
