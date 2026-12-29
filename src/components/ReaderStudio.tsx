import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  BookPlus,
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
  Library,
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
  ReaderFolderKind,
  ReadingDocument,
  ReadingSection,
  StudySessionMode,
} from '../types/models';
import {
  BOOK_FORMAT_META,
  extractPdfPageMarker,
  inferBookFormat,
  repairLegacyPdfOutlineFromMedia,
  resolveBookSpineTheme,
} from '../core/bookParsers';
import {
  exportDocumentNotesToMarkdown,
  PlannedBatchImportResult,
} from '../core/importer';
import { renderRichMarkdown } from '../core/markdown';
import { readMarkdownLayout, withMarkdownReferences } from '../core/markdownImport';
import {
  cardMarkdownFromHighlight,
  extractSelectionAnchorFromRoot,
  INCOMPLETE_CARD_SELECTION,
  scrollAndPulseHighlight,
  SelectionAnchorPayload,
} from '../core/domHighlighter';
import { BookImportModal } from './BookImportModal';
import { Bookshelf3DGallery, useResolvedCoverUrl } from './Bookshelf3DGallery';
import { PdfCanvasReader } from './PdfCanvasReader';
import { RichContent } from './RichContent';
import {
  ActiveHighlightPopover,
  HIGHLIGHT_COLOR_META,
  SelectionFloatingToolbar,
} from './PassageHighlightOverlay';
import { PassageNoteEditor } from './PassageNoteEditor';
import {
  PassageBottomResizeHandle,
  PassageResizableHandle,
  usePassageNoteHeight,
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
  onSelectDoc?: (docId: string) => void;
  onToggleSectionDone: (docId: string, sectionId: string) => void;
  onPdfPageViewed?: (docId: string, lastVisiblePage: number) => void;
  onAddHighlightCard: (params: {
    docId: string;
    sectionId: string;
    deckId: string;
    quote: string;
    cardMarkdown?: string;
    note: string;
    color?: HighlightColor;
    prefix?: string;
    suffix?: string;
    mathAnchor?: PassageHighlight['mathAnchor'];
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
  onUpdateSectionNote?: (docId: string, sectionId: string, note: React.SetStateAction<string>) => void;
  onUpdateDocNote?: (docId: string, docNote: React.SetStateAction<string>) => void;
  onExportDocNotes?: (doc: ReadingDocument) => void;
  onNotifyError?: (message: string) => void;
  onDeleteDocument: (docId: string) => void;
  onOpenMarkdownImporter: () => void;
  onStartPassageSession: (deckId: string, mode: StudySessionMode) => void;
  onCreateFolder?: (
    name: string,
    kind?: ReaderFolderKind,
    categoryId?: string | null
  ) => string | void;
  onRenameFolder?: (folderId: string, name: string) => void;
  onDeleteFolder?: (folderId: string) => void;
  onMoveDocumentToFolder?: (docId: string, folderId: string | null) => void;
  onAutoGroupDocuments?: () => void;
  onToggle3DBookshelf?: (enabled: boolean) => void;
  onCommitBookshelfImport?: (
    plan: PlannedBatchImportResult,
    targetFolderId: string | null,
    targetCategoryId?: string | null
  ) => void;
  onUpdateDocumentMeta?: (
    docId: string,
    patch: Partial<ReadingDocument>
  ) => void;
  onUpdateFolderMeta?: (
    folderId: string,
    patch: Partial<ReaderFolder>
  ) => void;
}

const sectionLabelClass =
  'flex items-center justify-between gap-1.5 px-2 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase';

const listBtnClass =
  'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium text-foreground/80 outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:shrink-0';

const listBtnActiveClass =
  'bg-primary/10 font-semibold text-brand-ink hover:bg-primary/10 hover:text-brand-ink';

const ClassicBookMiniCover: React.FC<{ doc: ReadingDocument }> = ({ doc }) => {
  const coverUrl = useResolvedCoverUrl(doc.coverImageUri);
  const spine = resolveBookSpineTheme(doc);
  if (coverUrl) {
    return (
      <img
        src={coverUrl}
        alt=""
        draggable={false}
        className="h-7 w-5 shrink-0 rounded-[2px] border border-black/10 object-cover shadow-2xs"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ background: spine.spineBg }}
      className="inline-block h-6 w-2 shrink-0 rounded-[2px] shadow-2xs"
    />
  );
};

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
  onSelectDoc,
  onToggleSectionDone,
  onPdfPageViewed,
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
  onToggle3DBookshelf,
  onCommitBookshelfImport,
  onUpdateDocumentMeta,
  onUpdateFolderMeta,
}) => {
  const [selectedDocId, setSelectedDocId] = useState<string>(
    initialDocId || db.documents[0]?.id || ''
  );

  // Local fallback state when mounted standalone in tests without settings/doc persistence callbacks
  const [localEnable3D, setLocalEnable3D] = useState<boolean>(
    () => Boolean(db.settings.enable3DBookshelf)
  );
  const [localImportedDocs, setLocalImportedDocs] = useState<ReadingDocument[]>([]);
  const [localDocMetaPatch, setLocalDocMetaPatch] = useState<
    Record<string, Partial<ReadingDocument>>
  >({});

  const effectiveEnable3D = onToggle3DBookshelf
    ? Boolean(db.settings.enable3DBookshelf)
    : localEnable3D;

  // When 3D Bookshelf is enabled, show the full-stage 3D Spine Gallery (focusing initialDocId in the center)
  const [shelfHallOpen, setShelfHallOpen] = useState<boolean>(
    () => Boolean(db.settings.enable3DBookshelf)
  );

  useEffect(() => {
    setLocalEnable3D(Boolean(db.settings.enable3DBookshelf));
    if (db.settings.enable3DBookshelf) {
      setShelfHallOpen(true);
    } else {
      setShelfHallOpen(false);
    }
  }, [db.settings.enable3DBookshelf]);

  const handleSet3DBookshelf = (enabled: boolean) => {
    if (onToggle3DBookshelf) {
      onToggle3DBookshelf(enabled);
    } else {
      setLocalEnable3D(enabled);
    }
    setShelfHallOpen(enabled);
  };

  // Dedicated Bookshelf Import Modal & Drag-and-Drop state
  const [bookImportOpen, setBookImportOpen] = useState<boolean>(false);
  const [importDefaultFolderId, setImportDefaultFolderId] = useState<string | null>(null);
  const [importDefaultCategoryId, setImportDefaultCategoryId] = useState<string | null>(null);
  const [droppedImportFiles, setDroppedImportFiles] = useState<File[]>([]);
  const [classicFormatFilter, setClassicFormatFilter] = useState<
    'all' | 'md-mdx' | 'pdf' | 'epub'
  >('all');

  const openBookImportModal = (
    folderId: string | null = null,
    droppedFiles?: File[],
    categoryId: string | null = null
  ) => {
    setImportDefaultFolderId(folderId);
    setImportDefaultCategoryId(categoryId);
    if (droppedFiles && droppedFiles.length > 0) {
      setDroppedImportFiles(droppedFiles);
    }
    setBookImportOpen(true);
  };

  const allDocuments = useMemo(() => {
    const base = onCommitBookshelfImport
      ? db.documents
      : [...localImportedDocs, ...db.documents];
    if (Object.keys(localDocMetaPatch).length === 0) return base;
    return base.map((d) =>
      localDocMetaPatch[d.id] ? { ...d, ...localDocMetaPatch[d.id] } : d
    );
  }, [db.documents, localImportedDocs, localDocMetaPatch, onCommitBookshelfImport]);

  const effectiveDbForShelf = useMemo(
    () =>
      allDocuments === db.documents
        ? db
        : { ...db, documents: allDocuments },
    [db, allDocuments]
  );

  const updateDocMetaInternal = (
    docId: string,
    patch: Partial<ReadingDocument>
  ) => {
    if (onUpdateDocumentMeta) {
      onUpdateDocumentMeta(docId, patch);
    } else {
      setLocalDocMetaPatch((prev) => ({
        ...prev,
        [docId]: { ...(prev[docId] || {}), ...patch },
      }));
    }
  };

  const handleCommitBookshelfImportInternal = (
    plan: PlannedBatchImportResult,
    targetFolderId: string | null,
    targetCategoryId: string | null = null
  ) => {
    if (onCommitBookshelfImport) {
      onCommitBookshelfImport(plan, targetFolderId, targetCategoryId);
    } else {
      const filed = plan.documents.map((d) => ({
        ...d,
        folderId: targetFolderId ?? d.folderId ?? null,
        categoryId: targetCategoryId ?? d.categoryId ?? null,
      }));
      setLocalImportedDocs((prev) => [...filed, ...prev]);
    }
    if (plan.documents[0]) {
      setSelectedDocId(plan.documents[0].id);
      onSelectDoc?.(plan.documents[0].id);
      setSelectedSectionId(plan.documents[0].sections[0]?.id || '');
    }
  };

  // Sync selectedDocId ONLY when external `initialDocId` prop genuinely changes to a different document
  // (NEVER re-apply a stale `initialDocId` when `allDocuments` mutates during PDF page turns, notes, or highlights!)
  const lastAppliedInitialDocIdRef = useRef<string | null | undefined>(initialDocId);
  useEffect(() => {
    if (initialDocId === lastAppliedInitialDocIdRef.current) {
      return;
    }
    lastAppliedInitialDocIdRef.current = initialDocId;
    const target = allDocuments.find(d => d.id === initialDocId);
    if (target && target.id !== selectedDocId) {
      setSelectedDocId(target.id);
      setSelectedSectionId(target.lastSectionId || target.sections[0]?.id || '');
    }
  }, [initialDocId, allDocuments, selectedDocId]);

  // One-time background outline repair for pre-imported legacy PDFs (`pdfOutlineVersion !== 2`):
  // restores same-page `1.1 / 2.1 / 3.1` sub-sections & L2/L3 hierarchy from the local PDF's real `/Outlines` tree (<50ms via 256 KB range transport).
  const outlineRepairs = useRef(new Map<string, {
    source: ReadingDocument;
    pending: ReturnType<typeof repairLegacyPdfOutlineFromMedia>;
  }>());
  useEffect(() => {
    const candidates = allDocuments.filter(
      (d) =>
        inferBookFormat(d) === 'pdf' &&
        Boolean(d.sourceMediaUri) &&
        d.pdfOutlineVersion !== 2
    );
    const jobs = outlineRepairs.current;
    const needed = new Set(candidates.map(doc => doc.id));
    for (const id of jobs.keys()) if (!needed.has(id)) jobs.delete(id);
    if (candidates.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const cand of candidates) {
        // Page turns may update the bookmark before the outline has loaded.
        // Share that work unless the inputs to the repair itself have changed.
        let job = jobs.get(cand.id);
        const old = job?.source;
        if (!job || !old || old.sourceMediaUri !== cand.sourceMediaUri ||
            old.sections !== cand.sections || old.markdown !== cand.markdown ||
            old.title !== cand.title || old.author !== cand.author || old.pageCount !== cand.pageCount) {
          job = { source: cand, pending: repairLegacyPdfOutlineFromMedia(cand) };
          jobs.set(cand.id, job);
        }
        const patch = await job.pending;
        if (cancelled) return;
        if (!patch) continue;
        const keepBookmark = cand.lastSectionId && patch.sections?.some(s => s.id === cand.lastSectionId);
        updateDocMetaInternal(cand.id, keepBookmark ? { ...patch, lastSectionId: cand.lastSectionId } : patch);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allDocuments]);

  const pdfJumpSeqRef = useRef<number>(0);
  const [pdfJumpRequest, setPdfJumpRequest] = useState<{
    docId: string;
    page: number;
    seq: number;
  } | null>(null);

  const selectDocumentInternal = (docId: string, explicitSectionId?: string) => {
    const target = allDocuments.find((d) => d.id === docId);
    setSelectedDocId(docId);
    onSelectDoc?.(docId);
    if (target && explicitSectionId) {
      selectSectionWithOptionalPdfJump(target, explicitSectionId);
    } else if (target) {
      setSelectedSectionId(target.lastSectionId || target.sections[0]?.id || '');
    }
  };

  const selectSectionWithOptionalPdfJump = (doc: ReadingDocument, secId: string) => {
    setViewWholeDoc(false);
    setSelectedSectionId(secId);
    updateDocMetaInternal(doc.id, { lastSectionId: secId });
    if (inferBookFormat(doc) === 'pdf') {
      const sec = doc.sections.find((s) => s.id === secId);
      const markerPage = sec ? extractPdfPageMarker(sec.content) : null;
      if (markerPage) {
        setPdfJumpRequest({
          docId: doc.id,
          page: markerPage,
          seq: ++pdfJumpSeqRef.current,
        });
      }
    }
  };

  // Local fallback state when mounted standalone in tests without folder persistence callbacks
  const [localFolders, setLocalFolders] = useState<ReaderFolder[]>(
    () => db.readerFolders || []
  );
  const [localFolderMeta, setLocalFolderMeta] = useState<
    Record<string, Partial<ReaderFolder>>
  >({});
  const [localDocFolderMap, setLocalDocFolderMap] = useState<Record<string, string | null>>({});

  const rawFolders: ReaderFolder[] = onCreateFolder
    ? db.readerFolders || []
    : localFolders;

  const folders = useMemo<ReaderFolder[]>(
    () =>
      Object.keys(localFolderMeta).length === 0
        ? rawFolders
        : rawFolders.map((f) =>
            localFolderMeta[f.id] ? { ...f, ...localFolderMeta[f.id] } : f
          ),
    [rawFolders, localFolderMeta]
  );

  const categoryFolders = useMemo(
    () => folders.filter((f) => f.kind === 'category'),
    [folders]
  );
  const volumeFolders = useMemo(
    () => folders.filter((f) => f.kind !== 'category'),
    [folders]
  );
  const validCategoryIds = useMemo(
    () => new Set(categoryFolders.map((f) => f.id)),
    [categoryFolders]
  );
  const validVolumeIds = useMemo(
    () => new Set(volumeFolders.map((f) => f.id)),
    [volumeFolders]
  );

  const getDocFolderId = (doc: ReadingDocument): string | null => {
    const patched = localDocMetaPatch[doc.id];
    const rawId =
      patched && 'folderId' in patched
        ? patched.folderId ?? null
        : !onMoveDocumentToFolder && doc.id in localDocFolderMap
        ? localDocFolderMap[doc.id]
        : doc.folderId ?? null;
    if (!rawId) return null;
    return validVolumeIds.has(rawId) ? rawId : null;
  };

  const getDocCategoryId = (doc: ReadingDocument): string | null => {
    const patched = localDocMetaPatch[doc.id];
    const rawCatId =
      patched && 'categoryId' in patched
        ? patched.categoryId ?? null
        : doc.categoryId ?? null;
    if (rawCatId && validCategoryIds.has(rawCatId)) {
      return rawCatId;
    }
    // Self-heal legacy docs whose `folderId` pointed directly at a `category` folder
    const rawFolderId =
      patched && 'folderId' in patched
        ? patched.folderId ?? null
        : !onMoveDocumentToFolder && doc.id in localDocFolderMap
        ? localDocFolderMap[doc.id]
        : doc.folderId ?? null;
    if (rawFolderId && validCategoryIds.has(rawFolderId)) {
      return rawFolderId;
    }
    return null;
  };

  // Bookshelf search & folder expand/collapse state (default: collapsed on first entry)
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set()
  );
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderKind, setNewFolderKind] = useState<ReaderFolderKind>('category');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');
  const [movingDocId, setMovingDocId] = useState<string | null>(null);
  const [inlineMoveFolderName, setInlineMoveFolderName] = useState('');
  const [draggedDocId, setDraggedDocId] = useState<string | null>(null);
  const [draggedVolumeId, setDraggedVolumeId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (creatingFolder) {
      newFolderInputRef.current?.focus();
    }
  }, [creatingFolder]);

  const activeDoc: ReadingDocument | null =
    allDocuments.find((d) => d.id === selectedDocId) || allDocuments[0] || null;

  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    activeDoc?.lastSectionId || activeDoc?.sections[0]?.id || ''
  );
  const [viewWholeDoc, setViewWholeDoc] = useState(false);
  const [warmDocId, setWarmDocId] = useState<string | null>(null);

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
  const {
    height: rightPanelHeight,
    isDraggingHeight: isResizingRightHeight,
    resetHeight: resetRightHeight,
    startHeightResize: startResizeRightHeight,
  } = usePassageNoteHeight('dmplan_reader_note_height_v1', 560);
  const studioRowRef = useRef<HTMLDivElement | null>(null);
  const rightDrawerCardRef = useRef<HTMLDivElement | null>(null);
  const [colorFilter, setColorFilter] = useState<'all' | HighlightColor>('all');
  const [selectionAnchor, setSelectionAnchor] = useState<
    (SelectionAnchorPayload & { docId: string; sectionId: string }) | null
  >(null);
  const selectionDraftLockedRef = useRef(false);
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

  const activeDocFormat = activeDoc ? inferBookFormat(activeDoc) : 'md';
  const isPdfWithMedia = activeDocFormat === 'pdf' && Boolean(activeDoc?.sourceMediaUri);
  const pdfViewMode = isPdfWithMedia ? activeDoc?.preferredPdfMode ?? 'canvas' : 'reflow';
  const showMarkdown = pdfViewMode === 'reflow' && !(effectiveEnable3D && shelfHallOpen);

  const activeSection =
    activeDoc?.sections.find((s) => s.id === selectedSectionId) ||
    activeDoc?.sections.find((s) => s.id === activeDoc.lastSectionId) ||
    activeDoc?.sections[0] ||
    null;

  // Most books only need the current section. A full outline is useful when
  // displaying the whole book or resolving definitions from another section.
  const markdownLayout = useMemo(() => {
    if (!showMarkdown || !activeDoc || (!viewWholeDoc && !activeDoc.markdown.includes(']:'))) return;
    return readMarkdownLayout(activeDoc.markdown);
  }, [activeDoc?.markdown, showMarkdown, viewWholeDoc]);

  const sectionMarkdown = useMemo(() => {
    if (!activeDoc || !showMarkdown) return '';
    if (!activeSection) return activeDoc.markdown;
    return withMarkdownReferences(
      `## ${activeSection.heading}\n\n${activeSection.content}`,
      markdownLayout?.references
    );
  }, [activeDoc?.markdown, activeSection?.heading, activeSection?.content, showMarkdown, markdownLayout]);

  const sectionRendered = useMemo(
    () => renderRichMarkdown(sectionMarkdown, { revealAllCloze: true }),
    [sectionMarkdown]
  );

  // Parse the whole book only on demand. Keep small opened articles mounted for quick toggles.
  const fullText = showMarkdown && (viewWholeDoc || warmDocId === activeDoc?.id)
    ? activeDoc?.markdown : undefined;
  const wholeDocRendered = useMemo(
    () => fullText === undefined ? null : renderRichMarkdown(fullText, { revealAllCloze: true }),
    [fullText]
  );

  const activeToc = viewWholeDoc
    ? wholeDocRendered?.toc ?? sectionRendered.toc
    : sectionRendered.toc;

  // Group books by folder & apply real-time folder/book name search + format filter
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;
  const isFilteringShelf = isSearching || classicFormatFilter !== 'all';

  const matchesFormatFilter = (doc: ReadingDocument): boolean => {
    if (classicFormatFilter === 'all') return true;
    const fmt = inferBookFormat(doc);
    if (classicFormatFilter === 'md-mdx') return fmt === 'md' || fmt === 'mdx';
    return fmt === classicFormatFilter;
  };

  const {
    visibleCategoryEntries,
    visibleRootVolumeEntries,
    visibleUnfiledDocs,
    unfiledTotalCount,
    resolvedCatByVolume,
  } = useMemo(() => {
    type VolumeShelfEntry = {
      folder: ReaderFolder;
      docs: ReadingDocument[];
      folderMatched: boolean;
    };
    type CategoryShelfEntry = {
      folder: ReaderFolder;
      nestedVolumes: VolumeShelfEntry[];
      directDocs: ReadingDocument[];
      totalItemCount: number;
      folderMatched: boolean;
    };

    const docsByVolume = new Map<string, ReadingDocument[]>();
    const directDocsByCategory = new Map<string, ReadingDocument[]>();
    const unfiled: ReadingDocument[] = [];

    for (const vf of volumeFolders) {
      docsByVolume.set(vf.id, []);
    }
    for (const cf of categoryFolders) {
      directDocsByCategory.set(cf.id, []);
    }

    for (const doc of allDocuments) {
      const vId = getDocFolderId(doc);
      if (vId && docsByVolume.has(vId)) {
        docsByVolume.get(vId)!.push(doc);
      } else {
        const cId = getDocCategoryId(doc);
        if (cId && directDocsByCategory.has(cId)) {
          directDocsByCategory.get(cId)!.push(doc);
        } else {
          unfiled.push(doc);
        }
      }
    }

    // Resolve each multi-chapter volume's parent category (identical rule to Bookshelf3DGallery)
    const catByVol = new Map<string, string | null>();
    const volumesByCategory = new Map<string, ReaderFolder[]>();
    const rootVolumes: ReaderFolder[] = [];
    for (const cf of categoryFolders) {
      volumesByCategory.set(cf.id, []);
    }
    for (const vf of volumeFolders) {
      const vDocs = docsByVolume.get(vf.id) || [];
      const resolvedCatId =
        vf.categoryId && validCategoryIds.has(vf.categoryId)
          ? vf.categoryId
          : vDocs.map((d) => getDocCategoryId(d)).find((cid) => cid !== null) ?? null;
      catByVol.set(vf.id, resolvedCatId);
      if (resolvedCatId && volumesByCategory.has(resolvedCatId)) {
        volumesByCategory.get(resolvedCatId)!.push(vf);
      } else {
        rootVolumes.push(vf);
      }
    }

    if (!isSearching && classicFormatFilter === 'all') {
      const catEntries: CategoryShelfEntry[] = categoryFolders.map((cat) => {
        const nestedVolumes: VolumeShelfEntry[] = (
          volumesByCategory.get(cat.id) || []
        ).map((vf) => ({
          folder: vf,
          docs: docsByVolume.get(vf.id) || [],
          folderMatched: false,
        }));
        const directDocs = directDocsByCategory.get(cat.id) || [];
        return {
          folder: cat,
          nestedVolumes,
          directDocs,
          totalItemCount: nestedVolumes.length + directDocs.length,
          folderMatched: false,
        };
      });

      const rootVolEntries: VolumeShelfEntry[] = rootVolumes.map((vf) => ({
        folder: vf,
        docs: docsByVolume.get(vf.id) || [],
        folderMatched: false,
      }));

      return {
        visibleCategoryEntries: catEntries,
        visibleRootVolumeEntries: rootVolEntries,
        visibleUnfiledDocs: unfiled,
        unfiledTotalCount: unfiled.length,
        resolvedCatByVolume: catByVol,
      };
    }

    const docMatchesQuery = (d: ReadingDocument): boolean =>
      d.title.toLowerCase().includes(normalizedQuery) ||
      (d.author || '').toLowerCase().includes(normalizedQuery);

    const filterVolumeEntry = (
      vf: ReaderFolder,
      parentCategoryMatched: boolean
    ): VolumeShelfEntry | null => {
      const allInVol = (docsByVolume.get(vf.id) || []).filter(matchesFormatFilter);
      const volNameMatches =
        isSearching && vf.name.toLowerCase().includes(normalizedQuery);
      if (
        (parentCategoryMatched || volNameMatches) &&
        (classicFormatFilter === 'all' || allInVol.length > 0)
      ) {
        return {
          folder: vf,
          docs: allInVol,
          folderMatched: Boolean(volNameMatches),
        };
      }
      const matchingDocs = isSearching ? allInVol.filter(docMatchesQuery) : allInVol;
      if (matchingDocs.length > 0) {
        return {
          folder: vf,
          docs: matchingDocs,
          folderMatched: false,
        };
      }
      return null;
    };

    const filteredCategories: CategoryShelfEntry[] = [];
    for (const cat of categoryFolders) {
      const catNameMatches =
        isSearching && cat.name.toLowerCase().includes(normalizedQuery);
      const nestedVolumes = (volumesByCategory.get(cat.id) || [])
        .map((vf) => filterVolumeEntry(vf, catNameMatches))
        .filter((v): v is VolumeShelfEntry => v !== null);
      const allDirect = (directDocsByCategory.get(cat.id) || []).filter(
        matchesFormatFilter
      );
      const directDocs =
        catNameMatches || !isSearching
          ? allDirect
          : allDirect.filter(docMatchesQuery);
      const totalItemCount = nestedVolumes.length + directDocs.length;

      if (
        (catNameMatches && (classicFormatFilter === 'all' || totalItemCount > 0)) ||
        totalItemCount > 0
      ) {
        filteredCategories.push({
          folder: cat,
          nestedVolumes,
          directDocs,
          totalItemCount,
          folderMatched: Boolean(catNameMatches),
        });
      }
    }

    const filteredRootVolumes: VolumeShelfEntry[] = rootVolumes
      .map((vf) => filterVolumeEntry(vf, false))
      .filter((v): v is VolumeShelfEntry => v !== null);

    const filteredUnfiled = unfiled
      .filter(matchesFormatFilter)
      .filter((d) => !isSearching || docMatchesQuery(d));

    return {
      visibleCategoryEntries: filteredCategories,
      visibleRootVolumeEntries: filteredRootVolumes,
      visibleUnfiledDocs: filteredUnfiled,
      unfiledTotalCount: unfiled.length,
      resolvedCatByVolume: catByVol,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    allDocuments,
    categoryFolders,
    volumeFolders,
    validCategoryIds,
    validVolumeIds,
    isSearching,
    normalizedQuery,
    classicFormatFilter,
    localDocFolderMap,
    localDocMetaPatch,
  ]);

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

  const createFolderInternal = (
    rawName: string,
    kind: ReaderFolderKind = 'volume',
    categoryId: string | null = null
  ): string | null => {
    const trimmed = rawName.trim();
    if (!trimmed) return null;
    const targetKind: ReaderFolderKind = kind === 'category' ? 'category' : 'volume';
    const existing = folders.find(
      (f) =>
        (f.kind || 'volume') === targetKind &&
        f.name.trim().toLowerCase() === trimmed.toLowerCase()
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
      const createdId = onCreateFolder(trimmed, targetKind, categoryId);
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
      {
        id,
        name: trimmed,
        kind: targetKind,
        categoryId: targetKind === 'volume' ? categoryId : null,
        createdAt: new Date().toISOString(),
      },
    ]);
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    return id;
  };

  const handleRenameFolderDirect = (folderId: string, nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed) return;
    if (onRenameFolder) {
      onRenameFolder(folderId, trimmed);
    } else {
      setLocalFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f))
      );
    }
  };

  const handleUpdateFolderMetaInternal = (
    folderId: string,
    patch: Partial<ReaderFolder>
  ) => {
    if (onUpdateFolderMeta) {
      onUpdateFolderMeta(folderId, patch);
    } else if (onCreateFolder) {
      setLocalFolderMeta((prev) => ({
        ...prev,
        [folderId]: { ...(prev[folderId] || {}), ...patch },
      }));
    } else {
      setLocalFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, ...patch } : f))
      );
    }
  };

  const handleSubmitNewFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const id = createFolderInternal(newFolderName, newFolderKind);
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
      setLocalFolders((prev) =>
        prev
          .filter((f) => f.id !== folderId)
          .map((f) => (f.categoryId === folderId ? { ...f, categoryId: null } : f))
      );
      setLocalDocFolderMap((prev) => {
        const next = { ...prev };
        for (const k of Object.keys(next)) {
          if (next[k] === folderId) next[k] = null;
        }
        return next;
      });
      setLocalDocMetaPatch((prev) => {
        const next = { ...prev };
        for (const doc of allDocuments) {
          const curVol = getDocFolderId(doc);
          const curCat = getDocCategoryId(doc);
          if (curVol === folderId || curCat === folderId) {
            next[doc.id] = {
              ...(next[doc.id] || {}),
              ...(curVol === folderId ? { folderId: null } : {}),
              ...(curCat === folderId ? { categoryId: null } : {}),
            };
          }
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

  /** Updates ONLY a document's multi-chapter volume `folderId` (used by 3D Bookshelf chapter editor). */
  const setDocVolumeIdOnly = (docId: string, volumeFolderId: string | null) => {
    if (onMoveDocumentToFolder) {
      onMoveDocumentToFolder(docId, volumeFolderId);
    } else {
      setLocalDocFolderMap((prev) => ({ ...prev, [docId]: volumeFolderId }));
      setLocalDocMetaPatch((prev) => ({
        ...prev,
        [docId]: { ...(prev[docId] || {}), folderId: volumeFolderId },
      }));
    }
    if (volumeFolderId) {
      setExpandedFolderIds((prev) => {
        if (prev.has(volumeFolderId)) return prev;
        const next = new Set(prev);
        next.add(volumeFolderId);
        return next;
      });
    }
  };

  /**
   * Moves a document inside Classic Bookshelf while preserving 100% 3D Bookshelf semantics:
   * - Moving to a `category` folder (e.g. `六级`): sets `{ folderId: null, categoryId: target.id }` (standalone book in category)
   * - Moving to a `volume` folder (e.g. `操作系统`): sets `{ folderId: target.id, categoryId: inheritedCat }` (chapter of volume)
   * - Moving to `null` (`未归档书目`): clears `{ folderId: null, categoryId: null }`
   */
  const moveDocToFolder = (docId: string, targetFolderId: string | null) => {
    const targetFolder = targetFolderId
      ? folders.find((f) => f.id === targetFolderId) || null
      : null;

    let nextVolumeId: string | null = null;
    let nextCategoryId: string | null = null;

    if (targetFolder) {
      if (targetFolder.kind === 'category') {
        nextVolumeId = null;
        nextCategoryId = targetFolder.id;
      } else {
        nextVolumeId = targetFolder.id;
        nextCategoryId = resolvedCatByVolume.get(targetFolder.id) ?? null;
      }
    }

    if (onUpdateDocumentMeta) {
      onUpdateDocumentMeta(docId, {
        folderId: nextVolumeId,
        categoryId: nextCategoryId,
      });
    } else {
      if (onMoveDocumentToFolder) {
        onMoveDocumentToFolder(docId, nextVolumeId);
      } else {
        setLocalDocFolderMap((prev) => ({ ...prev, [docId]: nextVolumeId }));
      }
      setLocalDocMetaPatch((prev) => ({
        ...prev,
        [docId]: {
          ...(prev[docId] || {}),
          folderId: nextVolumeId,
          categoryId: nextCategoryId,
        },
      }));
    }

    if (targetFolder) {
      setExpandedFolderIds((prev) => {
        const next = new Set(prev);
        next.add(targetFolder.id);
        if (nextCategoryId) next.add(nextCategoryId);
        return next;
      });
    }
    setMovingDocId(null);
    setInlineMoveFolderName('');
  };

  /** Nests or unnests an entire multi-chapter Volume Folder into/from a Category Folder. */
  const moveVolumeToCategory = (
    volumeFolderId: string,
    targetCategoryId: string | null
  ) => {
    handleUpdateFolderMetaInternal(volumeFolderId, {
      categoryId: targetCategoryId,
    });
    for (const doc of allDocuments) {
      if (getDocFolderId(doc) === volumeFolderId) {
        updateDocMetaInternal(doc.id, { categoryId: targetCategoryId });
      }
    }
    if (targetCategoryId) {
      setExpandedFolderIds((prev) => {
        if (prev.has(targetCategoryId)) return prev;
        const next = new Set(prev);
        next.add(targetCategoryId);
        return next;
      });
    }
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

  const useLocalHighlights = !onUpdateHighlight;
  const getEffectiveSectionHighlights = React.useCallback((sec: ReadingSection): PassageHighlight[] => {
    if (useLocalHighlights && sec.id in localHighlightsBySec) {
      return localHighlightsBySec[sec.id];
    }
    return sec.highlights || [];
  }, [useLocalHighlights, localHighlightsBySec]);

  const allDocHighlightsWithSec = useMemo(() => {
    if (!activeDoc || (!wholeDocRendered && !viewWholeDoc)) return [];
    return activeDoc.sections.flatMap((sec) =>
      getEffectiveSectionHighlights(sec).map((hl) => ({
        ...hl,
        sectionId: hl.sectionId || sec.id,
        sectionHeading: sec.heading,
      }))
    );
  }, [activeDoc?.sections, getEffectiveSectionHighlights, wholeDocRendered, viewWholeDoc]);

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
    if (selectionDraftLockedRef.current) return;
    const activeRoot = viewWholeDoc ? wholeProseRef.current : sectionProseRef.current;
    if (!activeRoot || typeof window === 'undefined') return;
    const sel = window.getSelection();
    const anchor = extractSelectionAnchorFromRoot(activeRoot, sel);
    if (anchor && activeDoc) {
      setActivePopoverHl(null);
      // A thought draft can stay open while the user browses another book.
      setSelectionAnchor({ ...anchor, docId: activeDoc.id, sectionId: resolveSectionIdForSelection(anchor) });
    }
  };

  // Full-stage 3D Interactive Bookshelf Hall when enable3DBookshelf is ON
  if (effectiveEnable3D && shelfHallOpen) {
    return (
      <div className="mx-auto flex w-full max-w-[1560px] flex-col gap-4">
        <Bookshelf3DGallery
          db={effectiveDbForShelf}
          folders={folders}
          selectedDocId={selectedDocId}
          getDocFolderId={getDocFolderId}
          onSelectAndOpenBook={(docId, secId) => {
            selectDocumentInternal(docId, secId);
            setShelfHallOpen(false);
          }}
          onOpenBookImportModal={openBookImportModal}
          onSwitchToClassicShelf={() => handleSet3DBookshelf(false)}
          onCreateFolder={(name, kind, catId) =>
            createFolderInternal(name, kind, catId) || ''
          }
          onRenameFolder={handleRenameFolderDirect}
          onUpdateFolderMeta={handleUpdateFolderMetaInternal}
          onDeleteFolder={handleDeleteFolderInternal}
          onMoveDocumentToFolder={setDocVolumeIdOnly}
          onUpdateDocumentMeta={updateDocMetaInternal}
          onDeleteDocument={onDeleteDocument}
          onStartPassageSession={onStartPassageSession}
          onNotifyError={onNotifyError}
        />

        <BookImportModal
          open={bookImportOpen}
          onOpenChange={setBookImportOpen}
          db={effectiveDbForShelf}
          defaultFolderId={importDefaultFolderId}
          defaultCategoryId={importDefaultCategoryId}
          initialDroppedFiles={droppedImportFiles}
          onClearDroppedFiles={() => setDroppedImportFiles([])}
          onCreateFolder={(name, kind, catId) =>
            createFolderInternal(name, kind, catId) || ''
          }
          onCommitBookshelfImport={handleCommitBookshelfImportInternal}
        />
      </div>
    );
  }

  if (!activeDoc) {
    return (
      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
        <Card className="py-0">
          <Empty className="gap-5 md:py-14">
            <EmptyHeader className="max-w-[540px]">
              <EmptyMedia variant="icon" className="size-14 rounded-xl bg-primary/10 text-primary">
                <BookOpen className="size-8" />
              </EmptyMedia>
              <EmptyTitle className="text-xl font-bold">多格式电子书与长文精读工作台</EmptyTitle>
              <EmptyDescription className="leading-relaxed">
                支持导入 <code>.md</code>、<code>.mdx</code>、<code>.pdf</code>、<code>.epub</code> 电子书与课程讲义，按章节沉浸阅读、记录右侧吸顶笔记或划词一键转化为抗遗忘复习闪卡。
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button
                  type="button"
                  size="xl"
                  data-testid="reader-empty-import-book-btn"
                  onClick={() => openBookImportModal(null)}
                >
                  <BookPlus />
                  <span>导入书籍 / 文档 (.md / .mdx / .pdf / .epub)</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xl"
                  onClick={onOpenMarkdownImporter}
                >
                  <FilePlus2 />
                  <span>智能批量拆卡导入</span>
                </Button>
                <Button
                  type="button"
                  variant="soft"
                  size="xl"
                  data-testid="reader-empty-enable-3d-btn"
                  onClick={() => handleSet3DBookshelf(true)}
                >
                  <Library className="size-4" />
                  <span>开启 3D 藏书架</span>
                </Button>
              </div>
            </EmptyContent>
          </Empty>
        </Card>

        <BookImportModal
          open={bookImportOpen}
          onOpenChange={setBookImportOpen}
          db={effectiveDbForShelf}
          defaultFolderId={importDefaultFolderId}
          defaultCategoryId={importDefaultCategoryId}
          initialDroppedFiles={droppedImportFiles}
          onClearDroppedFiles={() => setDroppedImportFiles([])}
          onCreateFolder={(name, kind, catId) =>
            createFolderInternal(name, kind, catId) || ''
          }
          onCommitBookshelfImport={handleCommitBookshelfImportInternal}
        />
      </div>
    );
  }

  const doneCount = activeDoc.sections.filter((s) => s.completed).length;
  const boundDeck = activeDoc.deckId
    ? db.decks.find((d) => d.id === activeDoc.deckId) || null
    : null;
  const deckName = boundDeck?.name || '';
  const linkedCardsCount = db.cards.filter(
    (c) =>
      c.sourceDocId === activeDoc.id ||
      (Boolean(boundDeck) && c.deckId === activeDoc.deckId && c.cardType === 'passage')
  ).length;
  const sectionPct =
    activeDoc.sections.length > 0
      ? Math.round((doneCount / activeDoc.sections.length) * 100)
      : 0;

  const sectionHighlights = activeSection
    ? getEffectiveSectionHighlights(activeSection)
    : [];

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
    // Rendered headings lose bold/code delimiters and may include KaTeX text.
    // Match their position first, accounting for a title or empty parent section.
    if (markdownLayout) {
      const index = markdownLayout.sections.findIndex(
        (part) => part.headingIndex === (anchor.headingIndex ?? -1)
      );
      const section = activeDoc.sections[index];
      const part = markdownLayout.sections[index];
      if (section && (section.content === part.content || section.heading === part.heading)) {
        return section.id;
      }
      // Older books can have a different split. Never rewrite their sections.
      const containing = activeDoc.sections.filter((s) => s.content.includes(anchor.quote));
      if (containing.length === 1) return containing[0].id;
    }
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
    if (makeCloze && !selectionAnchor.cardMarkdown) {
      onNotifyError?.(INCOMPLETE_CARD_SELECTION);
      return;
    }
    const targetDoc = allDocuments.find(d => d.id === selectionAnchor.docId);
    const targetSecId = selectionAnchor.sectionId;
    const targetSec = targetDoc?.sections.find(s => s.id === targetSecId);
    if (!targetDoc || !targetSec) {
      onNotifyError?.('原章节已不存在，无法保存划线。请先复制保留想法。');
      return;
    }

    onAddHighlightCard({
      docId: targetDoc.id,
      sectionId: targetSecId,
      deckId: targetDoc.deckId,
      quote: selectionAnchor.quote,
      cardMarkdown: makeCloze ? selectionAnchor.cardMarkdown ?? undefined : undefined,
      note: note || '',
      color,
      prefix: selectionAnchor.prefix,
      suffix: selectionAnchor.suffix,
      mathAnchor: selectionAnchor.mathAnchor,
      makeCloze,
    });

    if (!onUpdateHighlight) {
      // Standalone test fallback mirror so DOM <mark> updates even without App state parent
      const curList = getEffectiveSectionHighlights(targetSec);
      const newHl: PassageHighlight = {
        id: `hl_local_${Date.now().toString(36)}_${curList.length}`,
        quote: selectionAnchor.quote,
        note: note || undefined,
        color,
        prefix: selectionAnchor.prefix,
        suffix: selectionAnchor.suffix,
        mathAnchor: selectionAnchor.mathAnchor,
        sectionId: targetSecId,
        createdAt: new Date().toISOString(),
      };
      setLocalHighlightsBySec((prev) => ({
        ...prev,
        [targetSecId]: [...curList, newHl],
      }));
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

  const handleChangeSectionNote = (nextNote: React.SetStateAction<string>, section = activeSection) => {
    if (!section) return;
    if (onUpdateSectionNote) {
      onUpdateSectionNote(activeDoc.id, section.id, nextNote);
    } else {
      setLocalSectionNotes((prev) => ({
        ...prev,
        [section.id]: typeof nextNote === 'function'
          ? nextNote(prev[section.id] ?? section.note ?? '') : nextNote,
      }));
    }
  };

  const handleChangeDocNote = (nextDocNote: React.SetStateAction<string>) => {
    if (onUpdateDocNote) {
      onUpdateDocNote(activeDoc.id, nextDocNote);
    } else {
      setLocalDocNotes((prev) => ({
        ...prev,
        [activeDoc.id]: typeof nextDocNote === 'function'
          ? nextDocNote(prev[activeDoc.id] ?? activeDoc.docNote ?? '') : nextDocNote,
      }));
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
    if (selectionDraftLockedRef.current) return;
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
  const sectionForPdfPage = (page: number) => {
    let match: ReadingSection | undefined;
    let bestMarker = -1;
    for (const section of activeDoc.sections) {
      const marker = extractPdfPageMarker(section.content);
      if (marker !== null && marker <= page && marker >= bestMarker) {
        bestMarker = marker;
        match = section;
      }
    }
    // A chapter and its first subsection often start on the same page.
    return activeSection && extractPdfPageMarker(activeSection.content) === bestMarker
      ? activeSection
      : match;
  };
  const hasAnyNoteWritten =
    Boolean(currentSectionNoteText.trim()) || Boolean(currentDocNoteText.trim());
  const totalHighlightBadgeCount = viewWholeDoc
    ? allDocHighlightsWithSec.length
    : sectionHighlights.length;

  const renderBookRow = (doc: ReadingDocument) => {
    const isActiveDoc = doc.id === activeDoc.id;
    const currentVolumeId = getDocFolderId(doc);
    const currentCategoryId = getDocCategoryId(doc);
    const currentAssignedId = currentVolumeId || currentCategoryId;
    const isMoveMenuOpen = movingDocId === doc.id;
    const fmt = inferBookFormat(doc);
    const fmtMeta = BOOK_FORMAT_META[fmt];
    const docDone = doc.sections.filter((s) => s.completed).length;
    const docTotal = Math.max(1, doc.sections.length);
    const docPct = Math.round((docDone / docTotal) * 100);

    return (
      <div key={doc.id} className="flex flex-col gap-1" data-testid={`reader-doc-item-${doc.id}`}>
        <div
          draggable
          onDragStart={(e) => {
            setDraggedVolumeId(null);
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
            className={cn(
              listBtnClass,
              'relative flex-1 flex-col items-stretch gap-1 overflow-hidden py-1.5',
              isActiveDoc && listBtnActiveClass
            )}
            onClick={() => {
              selectDocumentInternal(doc.id);
            }}
            title={`${doc.title} (${fmtMeta.label} · 已读 ${docDone}/${docTotal} 节)`}
          >
            <div className="flex w-full min-w-0 items-center gap-2">
              <ClassicBookMiniCover doc={doc} />
              <span className="flex-1 truncate">{doc.title}</span>
              <span
                className={cn(
                  'inline-flex shrink-0 items-center rounded border px-1 py-px font-mono text-[9.5px] leading-tight font-bold',
                  fmtMeta.badgeClass
                )}
              >
                {fmtMeta.label}
              </span>
            </div>
            <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-border/60">
              <div
                className="h-full rounded-full bg-primary/80 transition-all duration-300"
                style={{ width: `${docPct}%` }}
              />
            </div>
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
            title="归入分类文件夹或书卷"
          >
            <FolderInput className="size-[13px]" />
          </Button>

          {allDocuments.length > 1 && (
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

        {/* Inline Quick Folder / Volume Picker for Moving Book */}
        {isMoveMenuOpen && (
          <div
            data-testid={`reader-move-doc-panel-${doc.id}`}
            className="mx-1 mb-1 flex flex-col gap-1.5 rounded-lg border border-primary/30 bg-subtle p-2 text-xs animate-fade-in"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>归入分类文件夹或书卷</span>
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
                {[...categoryFolders, ...volumeFolders].map((f) => {
                  const isCat = f.kind === 'category';
                  const active = isCat
                    ? !currentVolumeId && currentCategoryId === f.id
                    : currentVolumeId === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      data-testid={`reader-move-target-${doc.id}-${f.id}`}
                      onClick={() => moveDocToFolder(doc.id, f.id)}
                      title={
                        isCat
                          ? `归入分类文件夹「${f.name}」（保持独立单本）`
                          : `并入多章书卷《${f.name}》作为章节`
                      }
                      className={cn(
                        'inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors',
                        active
                          ? 'border-primary/45 bg-primary/14 text-brand-ink'
                          : 'border-border bg-card text-foreground hover:border-primary/40 hover:bg-primary/8'
                      )}
                    >
                      {isCat ? (
                        <Folder className="size-3 shrink-0 text-primary" />
                      ) : (
                        <BookOpen className="size-3 shrink-0 text-primary/80" />
                      )}
                      <span className="truncate">{f.name}</span>
                    </button>
                  );
                })}
                {currentAssignedId && (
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
                const createdId = createFolderInternal(inlineMoveFolderName, 'category');
                if (createdId) {
                  moveDocToFolder(doc.id, createdId);
                }
              }}
              className="flex items-center gap-1"
            >
              <Input
                value={inlineMoveFolderName}
                onChange={(e) => setInlineMoveFolderName(e.target.value)}
                placeholder="新建分类文件夹并移入..."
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
    isFilteringShelf &&
    visibleCategoryEntries.length === 0 &&
    visibleRootVolumeEntries.length === 0 &&
    visibleUnfiledDocs.length === 0;

  const activeDocFmtMeta = BOOK_FORMAT_META[activeDocFormat];

  return (
    <div
      className={cn(
        'mx-auto flex w-full flex-col gap-5',
        rightPanelWidth > 460 || splitNoteMode
          ? 'max-w-[min(96vw,1860px)]'
          : 'max-w-[1560px]'
      )}
    >
      {/* Reader Header */}
      <Card className="flex-row flex-wrap items-center justify-between gap-3.5 px-6 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {effectiveEnable3D && (
              <Button
                type="button"
                variant="soft"
                size="xs"
                data-testid="reader-back-to-3d-shelf-btn"
                onClick={() => setShelfHallOpen(true)}
              >
                <ArrowLeft className="size-3.5" />
                <span>返回 3D 书架</span>
              </Button>
            )}
            <Badge variant="soft">渐进式精读 · Reading Studio</Badge>
            <span
              className={cn(
                'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-bold',
                activeDocFmtMeta.badgeClass
              )}
            >
              {activeDocFmtMeta.label}
            </span>
            <span className="text-[12.5px] text-muted-foreground">
              {activeDoc.author ? `作者：${activeDoc.author} · ` : ''}
              {boundDeck
                ? `归属牌组：${deckName} · 已关联 ${linkedCardsCount} 张卡片`
                : '纯阅读藏书（不计入复习任务 · 划词转闪卡时按需建组）'}
            </span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold tracking-tight">{activeDoc.title}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!effectiveEnable3D && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="reader-toggle-3d-shelf-btn"
              onClick={() => handleSet3DBookshelf(true)}
              title="切换至交互式 3D 立体藏书架"
            >
              <Library className="size-4 text-primary" />
              <span>3D 书架</span>
            </Button>
          )}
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
              setWarmDocId(activeDoc.markdown.length <= 64 * 1024 ? activeDoc.id : null);
              setViewWholeDoc((v) => !v);
            }}
          >
            <span>{viewWholeDoc ? '切换分章节专注精读' : '切换全文通览模式'}</span>
          </Button>
          {boundDeck && linkedCardsCount > 0 && (
            <Button
              type="button"
              onClick={() => onStartPassageSession(activeDoc.deckId, 'passage')}
            >
              <Play className="size-3.5" fill="currentColor" />
              <span>进入精读复习专场</span>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            data-testid="reader-open-book-import-btn"
            onClick={() => openBookImportModal(getDocFolderId(activeDoc))}
            title="导入 .md / .mdx / .pdf / .epub 书籍或文档至书架"
          >
            <BookPlus className="size-4 text-primary" />
            <span>导入书籍</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onOpenMarkdownImporter}>
            <FilePlus2 />
            <span>拆卡导入</span>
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
          onDragOver={(e) => {
            if (!draggedDocId && e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault();
              setDragOverTarget('__external_files__');
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target && dragOverTarget === '__external_files__') {
              setDragOverTarget(null);
            }
          }}
          onDrop={(e) => {
            if (!draggedDocId && e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
              e.preventDefault();
              setDragOverTarget(null);
              openBookImportModal(getDocFolderId(activeDoc), Array.from(e.dataTransfer.files));
            }
          }}
          className={cn(
            'gap-3 p-3.5',
            dragOverTarget === '__external_files__' && 'ring-2 ring-primary/50',
            bookshelfDrawerOpen
              ? 'fixed top-[76px] left-[224px] z-40 flex max-h-[calc(100vh-92px)] w-[280px] overflow-y-auto shadow-float animate-fade-in min-[981px]:left-[268px]'
              : 'hidden',
            !splitNoteMode &&
              !bookshelfDrawerOpen &&
              'min-[1520px]:sticky min-[1520px]:top-0 min-[1520px]:mr-[18px] min-[1520px]:flex min-[1520px]:max-h-[calc(100vh-108px)] min-[1520px]:w-[258px] min-[1520px]:shrink-0 min-[1520px]:overflow-y-auto'
          )}
        >
          <div className="flex flex-col gap-2">
            {/* Bookshelf Header & Quick Actions */}
            <div className={cn(sectionLabelClass, 'pb-0.5')}>
              <span className="flex items-center gap-1">
                <span>精读文档书架</span>
                <span className="font-mono text-[10.5px] text-muted-foreground/80 tabular-nums">
                  ({allDocuments.length})
                </span>
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  data-testid="reader-shelf-enable-3d-btn"
                  onClick={() => handleSet3DBookshelf(true)}
                  title="切换为 3D 立体藏书架"
                  className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-[10.5px] font-bold text-primary transition-colors hover:bg-primary/12"
                >
                  <Library className="size-3" />
                  <span>3D</span>
                </button>
                <button
                  type="button"
                  data-testid="reader-shelf-quick-import-btn"
                  onClick={() => openBookImportModal(getDocFolderId(activeDoc))}
                  title="导入 .md / .mdx / .pdf / .epub 书籍"
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary"
                >
                  <BookPlus className="size-3.5" />
                </button>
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

            {/* Format Quick-Filter Chips */}
            <div
              data-testid="reader-format-filter-bar"
              className="grid grid-cols-4 gap-1 rounded-lg bg-subtle p-0.5 text-[10.5px]"
            >
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'md-mdx', label: 'MD/MDX' },
                  { id: 'pdf', label: 'PDF' },
                  { id: 'epub', label: 'EPUB' },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  data-testid={`reader-format-chip-${chip.id}`}
                  onClick={() => setClassicFormatFilter(chip.id)}
                  className={cn(
                    'cursor-pointer rounded-md py-1 text-center font-medium transition-colors',
                    classicFormatFilter === chip.id
                      ? 'bg-card font-bold text-primary shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {/* Pinned Continue-Reading Quick Card */}
            <button
              type="button"
              data-testid="reader-continue-reading-card"
              onClick={() => {
                setSelectedSectionId(
                  activeDoc.lastSectionId || activeDoc.sections[0]?.id || ''
                );
                setBookshelfDrawerOpen(false);
              }}
              className="flex items-center gap-2.5 rounded-xl border border-primary/25 bg-primary/[0.05] px-2.5 py-2 text-left transition-colors hover:bg-primary/10"
              title={`继续上次阅读：${activeDoc.title}`}
            >
              <ClassicBookMiniCover doc={activeDoc} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-primary">
                  <span>继续阅读</span>
                  <span className="font-mono tabular-nums">{sectionPct}%</span>
                </div>
                <div className="truncate text-xs font-semibold text-foreground">
                  {activeDoc.title}
                </div>
              </div>
            </button>

            {/* Inline New Folder / Volume Form */}
            {creatingFolder && (
              <form
                onSubmit={handleSubmitNewFolder}
                data-testid="reader-create-folder-form"
                className="flex flex-col gap-1.5 rounded-lg border border-primary/35 bg-primary/[0.06] p-1.5 animate-fade-in"
              >
                <div className="grid grid-cols-2 gap-1 rounded-md bg-card/85 p-0.5 text-[10.5px]">
                  <button
                    type="button"
                    data-testid="reader-new-folder-kind-category"
                    onClick={() => setNewFolderKind('category')}
                    className={cn(
                      'inline-flex cursor-pointer items-center justify-center gap-1 rounded py-0.5 font-semibold transition-colors',
                      newFolderKind === 'category'
                        ? 'bg-primary text-primary-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <Folder className="size-3" />
                    <span>分类文件夹</span>
                  </button>
                  <button
                    type="button"
                    data-testid="reader-new-folder-kind-volume"
                    onClick={() => setNewFolderKind('volume')}
                    className={cn(
                      'inline-flex cursor-pointer items-center justify-center gap-1 rounded py-0.5 font-semibold transition-colors',
                      newFolderKind === 'volume'
                        ? 'bg-primary text-primary-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <BookOpen className="size-3" />
                    <span>多章书卷</span>
                  </button>
                </div>
                <div className="flex items-center gap-1">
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
                    placeholder={
                      newFolderKind === 'category'
                        ? '分类名称，如：六级 / 考研...'
                        : '书卷名称，如：操作系统...'
                    }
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
                </div>
              </form>
            )}

            {/* Scrollable 2-Level Category / Volume / Document Tree (Synced 1-to-1 with 3D Bookshelf) */}
            <div
              data-testid="reader-bookshelf-list"
              className="flex max-h-[360px] flex-col gap-1 overflow-y-auto pr-0.5"
            >
              {nothingMatchedSearch && (
                <div
                  data-testid="reader-search-empty"
                  className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground"
                >
                  未找到包含「{searchQuery.trim()}」的文件夹或书目
                </div>
              )}

              {(() => {
                const renderVolumeAccordion = (
                  entry: {
                    folder: ReaderFolder;
                    docs: ReadingDocument[];
                    folderMatched: boolean;
                  },
                  isNestedInCategory: boolean
                ) => {
                  const { folder, docs, folderMatched } = entry;
                  const isExpanded = isFilteringShelf
                    ? true
                    : expandedFolderIds.has(folder.id);
                  const isEditingThis = editingFolderId === folder.id;
                  const isDropOver = dragOverTarget === folder.id;
                  const containsActiveDoc = docs.some((d) => d.id === activeDoc.id);

                  return (
                    <div
                      key={folder.id}
                      data-testid={`reader-folder-${folder.id}`}
                      data-folder-kind="volume"
                      className="flex flex-col"
                    >
                      <div
                        data-testid={`reader-folder-header-${folder.id}`}
                        draggable={!isEditingThis}
                        onDragStart={(e) => {
                          e.stopPropagation();
                          setDraggedDocId(null);
                          setDraggedVolumeId(folder.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('application/x-dmplan-volume', folder.id);
                        }}
                        onDragEnd={() => {
                          setDraggedVolumeId(null);
                          setDragOverTarget(null);
                        }}
                        onDragOver={(e) => {
                          if (
                            !draggedDocId &&
                            !e.dataTransfer?.types?.includes('Files')
                          ) {
                            return;
                          }
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = draggedDocId ? 'move' : 'copy';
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
                          e.stopPropagation();
                          setDragOverTarget(null);
                          if (
                            !draggedDocId &&
                            !draggedVolumeId &&
                            e.dataTransfer?.files &&
                            e.dataTransfer.files.length > 0
                          ) {
                            openBookImportModal(
                              folder.id,
                              Array.from(e.dataTransfer.files),
                              resolvedCatByVolume.get(folder.id) ?? null
                            );
                            return;
                          }
                          const droppedId =
                            draggedDocId || e.dataTransfer.getData('text/plain');
                          setDraggedDocId(null);
                          if (droppedId) {
                            moveDocToFolder(droppedId, folder.id);
                          }
                        }}
                        className={cn(
                          'group/folder flex min-w-0 items-center gap-1 rounded-lg px-1.5 py-1.5 text-[13px] transition-all duration-200',
                          draggedVolumeId === folder.id && 'opacity-50',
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
                              title={
                                isNestedInCategory
                                  ? `多章书卷《${folder.name}》（共 ${docs.length} 章，可拖拽移出分类）`
                                  : `多章书卷《${folder.name}》（共 ${docs.length} 章，可拖入分类文件夹）`
                              }
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left outline-none"
                            >
                              <ChevronRight
                                className={cn(
                                  'size-3.5 shrink-0 text-muted-foreground transition-transform duration-250 ease-smooth motion-reduce:transition-none',
                                  isExpanded && 'rotate-90 text-primary'
                                )}
                              />
                              <BookOpen
                                className={cn(
                                  'size-3.5 shrink-0',
                                  isExpanded ? 'text-primary' : 'text-primary/80'
                                )}
                              />
                              <span className="truncate font-semibold text-foreground">
                                {folder.name}
                              </span>
                            </button>

                            <Badge
                              variant="soft"
                              data-testid={`reader-folder-count-${folder.id}`}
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
                              title="重命名书卷"
                              className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground group-hover/folder:inline-flex hover:bg-background hover:text-foreground"
                            >
                              <Pencil className="size-3" />
                            </button>
                            <button
                              type="button"
                              data-testid={`reader-delete-folder-btn-${folder.id}`}
                              onClick={() => handleDeleteFolderInternal(folder.id)}
                              title="解散书卷（保留内部章节书目）"
                              className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground group-hover/folder:inline-flex hover:bg-again-soft hover:text-again"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </>
                        )}
                      </div>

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
                                拖拽章节到此或点书目右侧图标并入书卷
                              </div>
                            ) : (
                              docs.map((doc) => renderBookRow(doc))
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                };

                return (
                  <>
                    {/* Level 1: Category Folders (e.g. 基础 / 考研 / 六级 — synced 1-to-1 with 3D Bookshelf) */}
                    {visibleCategoryEntries.map(
                      ({
                        folder,
                        nestedVolumes,
                        directDocs,
                        totalItemCount,
                        folderMatched,
                      }) => {
                        const isExpanded = isFilteringShelf
                          ? true
                          : expandedFolderIds.has(folder.id);
                        const isEditingThis = editingFolderId === folder.id;
                        const isDropOver = dragOverTarget === folder.id;
                        const containsActiveDoc =
                          directDocs.some((d) => d.id === activeDoc.id) ||
                          nestedVolumes.some((nv) =>
                            nv.docs.some((d) => d.id === activeDoc.id)
                          );

                        return (
                          <div
                            key={folder.id}
                            data-testid={`reader-folder-${folder.id}`}
                            data-folder-kind="category"
                            className="flex flex-col"
                          >
                            <div
                              data-testid={`reader-folder-header-${folder.id}`}
                              onDragOver={(e) => {
                                if (
                                  !draggedDocId &&
                                  !draggedVolumeId &&
                                  !e.dataTransfer?.types?.includes('Files')
                                ) {
                                  return;
                                }
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect =
                                  draggedDocId || draggedVolumeId ? 'move' : 'copy';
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
                                e.stopPropagation();
                                setDragOverTarget(null);
                                if (
                                  !draggedDocId &&
                                  !draggedVolumeId &&
                                  e.dataTransfer?.files &&
                                  e.dataTransfer.files.length > 0
                                ) {
                                  openBookImportModal(
                                    null,
                                    Array.from(e.dataTransfer.files),
                                    folder.id
                                  );
                                  return;
                                }
                                const droppedVolId =
                                  draggedVolumeId ||
                                  e.dataTransfer.getData('application/x-dmplan-volume');
                                if (droppedVolId) {
                                  setDraggedVolumeId(null);
                                  moveVolumeToCategory(droppedVolId, folder.id);
                                  return;
                                }
                                const droppedDocId =
                                  draggedDocId || e.dataTransfer.getData('text/plain');
                                setDraggedDocId(null);
                                if (droppedDocId) {
                                  moveDocToFolder(droppedDocId, folder.id);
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
                                    onChange={(e) =>
                                      setEditingFolderName(e.target.value)
                                    }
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
                                    data-testid={`reader-folder-count-${folder.id}`}
                                    className="h-4.5 shrink-0 px-1.5 text-[10.5px] tabular-nums"
                                  >
                                    {totalItemCount}
                                  </Badge>

                                  <button
                                    type="button"
                                    data-testid={`reader-rename-folder-btn-${folder.id}`}
                                    onClick={() => {
                                      setEditingFolderId(folder.id);
                                      setEditingFolderName(folder.name);
                                    }}
                                    title="重命名分类文件夹"
                                    className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground group-hover/folder:inline-flex hover:bg-background hover:text-foreground"
                                  >
                                    <Pencil className="size-3" />
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`reader-delete-folder-btn-${folder.id}`}
                                    onClick={() => handleDeleteFolderInternal(folder.id)}
                                    title="移除分类文件夹（保留内部藏书）"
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
                                  {totalItemCount === 0 ? (
                                    <div className="px-2 py-1.5 text-[11.5px] text-muted-foreground/75">
                                      拖拽书目或书卷到此，或点右侧图标归入
                                    </div>
                                  ) : (
                                    <>
                                      {nestedVolumes.map((nv) =>
                                        renderVolumeAccordion(nv, true)
                                      )}
                                      {directDocs.map((doc) => renderBookRow(doc))}
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      }
                    )}

                    {/* Level 1 Root Multi-Chapter Volumes (uncategorized volumes) */}
                    {visibleRootVolumeEntries.map((rv) =>
                      renderVolumeAccordion(rv, false)
                    )}
                  </>
                );
              })()}

              {/* Unfiled Documents Section */}
              {folders.length > 0 &&
                (visibleUnfiledDocs.length > 0 || draggedDocId || draggedVolumeId) && (
                  <div
                    data-testid="reader-unfiled-dropzone"
                    onDragOver={(e) => {
                      if (!draggedDocId && !draggedVolumeId) return;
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
                      setDragOverTarget(null);
                      const droppedVolId =
                        draggedVolumeId ||
                        e.dataTransfer.getData('application/x-dmplan-volume');
                      if (droppedVolId) {
                        setDraggedVolumeId(null);
                        moveVolumeToCategory(droppedVolId, null);
                        return;
                      }
                      const droppedId =
                        draggedDocId || e.dataTransfer.getData('text/plain');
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
              {(() => {
                const hasSubLevels = activeDoc.sections.some((s) => s.level >= 3);
                const isPdfDoc = activeDocFormat === 'pdf';
                return activeDoc.sections.map((sec) => {
                  const isCurrent = !viewWholeDoc && activeSection?.id === sec.id;
                  const isSubSection = hasSubLevels && sec.level >= 3;
                  const pdfPage = isPdfDoc ? extractPdfPageMarker(sec.content) : null;
                  const secHasNotesOrHl =
                    Boolean(getEffectiveSectionNote(sec).trim()) ||
                    getEffectiveSectionHighlights(sec).length > 0;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      aria-current={isCurrent ? 'true' : undefined}
                      className={cn(
                        listBtnClass,
                        isSubSection
                          ? 'pl-5 text-[12.5px] font-normal text-foreground/75'
                          : hasSubLevels && 'font-semibold text-foreground/95',
                        isCurrent && listBtnActiveClass
                      )}
                      onClick={() => {
                        selectSectionWithOptionalPdfJump(activeDoc, sec.id);
                        setBookshelfDrawerOpen(false);
                      }}
                    >
                      {sec.completed ? (
                        <CheckCircle2
                          className={cn(
                            'text-good',
                            isSubSection ? 'size-3.5' : 'size-[15px]'
                          )}
                        />
                      ) : (
                        <Circle
                          className={cn(
                            'text-muted-foreground',
                            isSubSection ? 'size-3' : 'size-[15px]'
                          )}
                        />
                      )}
                      <span className="flex-1 truncate">{sec.heading}</span>
                      {pdfPage !== null && (
                        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground/75 tabular-nums">
                          P.{pdfPage}
                        </span>
                      )}
                      {secHasNotesOrHl && (
                        <span
                          title="本节含个人笔记或划线批注"
                          className="size-1.5 shrink-0 rounded-full bg-primary"
                        />
                      )}
                    </button>
                  );
                });
              })()}
            </div>
          </div>
        </Card>

        {/* Center: Spacious Typography Paper OR Dual-Mode Original PDF Canvas */}
        <article
          className="min-h-[540px] min-w-0 flex-1 rounded-2xl border bg-card px-6 py-8 text-card-foreground shadow-card sm:px-[40px] sm:py-[34px]"
          onMouseUp={pdfViewMode === 'reflow' ? handleMouseUp : undefined}
        >
          {/* Dual-Mode PDF Switcher Bar (Original Page Canvas <-> Reflowable Markdown Text) */}
          {isPdfWithMedia && (
            <div
              data-testid="reader-pdf-mode-switcher"
              className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-subtle/75 px-3 py-2 text-xs"
            >
              <span className="font-medium text-muted-foreground">
                PDF 双模精读视图（右侧吸顶笔记实时共享）：
              </span>
              <div className="inline-flex rounded-lg border bg-card p-0.5">
                <button
                  type="button"
                  data-testid="reader-pdf-mode-canvas"
                  onClick={() =>
                    updateDocMetaInternal(activeDoc.id, {
                      preferredPdfMode: 'canvas',
                    })
                  }
                  className={cn(
                    'cursor-pointer rounded-md px-2.5 py-1 font-semibold transition-colors',
                    pdfViewMode === 'canvas'
                      ? 'bg-primary text-primary-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  原版页面画布
                </button>
                <button
                  type="button"
                  data-testid="reader-pdf-mode-reflow"
                  onClick={() =>
                    updateDocMetaInternal(activeDoc.id, {
                      preferredPdfMode: 'reflow',
                    })
                  }
                  className={cn(
                    'cursor-pointer rounded-md px-2.5 py-1 font-semibold transition-colors',
                    pdfViewMode === 'reflow'
                      ? 'bg-primary text-primary-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  流式重排文本（4 色划线）
                </button>
              </div>
            </div>
          )}

          {isPdfWithMedia && pdfViewMode === 'canvas' && activeDoc.sourceMediaUri && (
            <PdfCanvasReader
              docId={activeDoc.id}
              title={activeDoc.title}
              sourceMediaUri={activeDoc.sourceMediaUri}
              initialPage={activeDoc.lastPdfPage || 1}
              initialPageLayout={activeDoc.pdfPageLayout || 'single'}
              initialSpreadCoverSolo={Boolean(activeDoc.pdfSpreadCoverSolo)}
              jumpRequest={pdfJumpRequest}
              fallbackPageCount={activeDoc.pageCount || 1}
              onPageViewed={(page) => onPdfPageViewed?.(activeDoc.id, page)}
              onLayoutMetaChange={(patch) =>
                updateDocMetaInternal(activeDoc.id, patch)
              }
              noteValue={
                noteScope === 'section' && activeSection
                  ? getEffectiveSectionNote(activeSection)
                  : getEffectiveDocNote(activeDoc)
              }
              noteTitleHint={
                noteScope === 'section' && activeSection
                  ? `随章笔记 · ${activeSection.heading}`
                  : `全书笔记 · 《${activeDoc.title}》`
              }
              onChangeNote={(nextText) => {
                if (noteScope === 'section' && activeSection) {
                  handleChangeSectionNote(nextText);
                } else {
                  handleChangeDocNote(nextText);
                }
              }}
              onPageChange={(page) => {
                // Consume a TOC jump so remounting the canvas resumes the current bookmark.
                if (pdfJumpRequest?.docId === activeDoc.id) setPdfJumpRequest(null);
                const matchedSectionId = sectionForPdfPage(page)?.id;
                if (matchedSectionId && matchedSectionId !== selectedSectionId) {
                  setSelectedSectionId(matchedSectionId);
                }
                updateDocMetaInternal(activeDoc.id, {
                  lastPdfPage: page,
                  ...(matchedSectionId ? { lastSectionId: matchedSectionId } : {}),
                });
              }}
              onSwitchToReflow={() =>
                updateDocMetaInternal(activeDoc.id, { preferredPdfMode: 'reflow' })
              }
              onAppendQuoteToNote={(quote, page) => {
                setRightDrawerCollapsed(false);
                setRightTab('note');
                const snippet = `> **[第 ${page} 页摘录]** ${quote}`;
                const append = (cur: string) => cur ? `${cur}\n\n${snippet}` : snippet;
                const source = sectionForPdfPage(page) ?? activeSection;
                if (noteScope === 'section' && source) {
                  handleChangeSectionNote(append, source);
                  if (source.id !== activeSection?.id) {
                    setPdfJumpRequest({ docId: activeDoc.id, page, seq: ++pdfJumpSeqRef.current });
                  }
                } else {
                  handleChangeDocNote(append);
                }
              }}
              onCreateClozeFromQuote={(quote, page) => {
                onAddHighlightCard({
                  docId: activeDoc.id,
                  sectionId: sectionForPdfPage(page)?.id || activeSection?.id || '',
                  deckId: activeDoc.deckId,
                  quote,
                  note: `源自《${activeDoc.title}》第 ${page} 页`,
                  color: 'emerald',
                  makeCloze: true,
                });
              }}
            />
          )}

          {pdfViewMode === 'reflow' && !viewWholeDoc && activeDoc.sections.length > 1 && (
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
                onChange={(e) => selectSectionWithOptionalPdfJump(activeDoc, e.target.value)}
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
            hidden={pdfViewMode !== 'reflow' || viewWholeDoc}
            className={cn(pdfViewMode === 'reflow' && !viewWholeDoc && 'animate-fade-in')}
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
              hidden={pdfViewMode !== 'reflow' || !viewWholeDoc}
              className={cn(
                'dmplan-reader-whole',
                pdfViewMode === 'reflow' && viewWholeDoc && 'animate-fade-in'
              )}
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
                {pdfViewMode === 'canvas'
                  ? '提示：可在上方原版 PDF 页面划选文字一键摘录到右侧笔记或转闪卡，也可切换至流式重排文本做 4 色染色。'
                  : '提示：划选正文任意词句即浮出 4 色荧光笔、想法批注与挖空制卡条；点击已染色句子可修改或删除。'}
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

        {/* Right Sticky 3-in-1 Companion Drawer with Left-Docked Width Handle (sticks & resizes 1-to-1 with Note panel!) */}
        {!rightDrawerCollapsed && (
          <Card
            ref={rightDrawerCardRef}
            role="complementary"
            data-testid="reader-right-drawer"
            style={
              {
                '--reader-right-w': `${rightPanelWidth}px`,
                '--reader-right-h': `${rightPanelHeight}px`,
              } as React.CSSProperties
            }
            className={cn(
              'relative flex w-full shrink-0 flex-col gap-3 p-4 shadow-card lg:ml-3.5 lg:h-[var(--reader-right-h)] lg:w-[var(--reader-right-w)]',
              rightPanelHeight <= 760 && 'lg:sticky lg:top-0'
            )}
          >
            <PassageResizableHandle
              docked
              isDragging={isResizingRight}
              onMouseDown={(e) => startResizeRight(e, studioRowRef.current)}
              onDoubleClick={resetRightWidth}
            />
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
                        onInsertMedia={handleChangeSectionNote}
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
                        onInsertMedia={handleChangeDocNote}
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

                {/* Tab 3: Document Chapters & Outline Navigation */}
                {rightTab === 'toc' && (
                  <div className="flex flex-col gap-2.5 animate-fade-in">
                    {activeDoc.sections.length > 1 && (
                      <div className="flex flex-col gap-0.5">
                        <span className="px-2 pb-1 text-[10.5px] font-bold tracking-wider text-muted-foreground uppercase">
                          全书章节速跳 ({doneCount}/{activeDoc.sections.length})
                        </span>
                        {activeDoc.sections.map((sec, idx) => {
                          const isCurrent = activeSection?.id === sec.id;
                          return (
                            <button
                              key={sec.id}
                              type="button"
                              onClick={() => {
                                selectSectionWithOptionalPdfJump(activeDoc, sec.id);
                              }}
                              className={cn(
                                'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted',
                                isCurrent
                                  ? 'bg-primary/12 font-semibold text-brand-ink'
                                  : 'text-foreground/85'
                              )}
                            >
                              {sec.completed ? (
                                <CheckCircle2 className="size-3.5 shrink-0 text-good" />
                              ) : (
                                <Circle className="size-3.5 shrink-0 text-muted-foreground/70" />
                              )}
                              <span className="flex-1 truncate">
                                {idx + 1}. {sec.heading}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {activeToc.length > 0 && pdfViewMode === 'reflow' && (
                      <div className="flex flex-col gap-0.5 border-t pt-2">
                        <span className="px-2 pb-1 text-[10.5px] font-bold tracking-wider text-muted-foreground uppercase">
                          本节内子标题
                        </span>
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

                    {activeDoc.sections.length <= 1 && activeToc.length === 0 && (
                      <div className="rounded-xl border border-dashed bg-subtle p-4 text-center text-xs text-muted-foreground">
                        当前内容未包含多级章节标题
                      </div>
                    )}
                  </div>
                )}
              </div>

              <PassageBottomResizeHandle
                isDragging={isResizingRightHeight}
                testId="reader-note-height-handle"
                onMouseDown={(e) =>
                  startResizeRightHeight(e, rightDrawerCardRef.current)
                }
                onDoubleClick={resetRightHeight}
              />
            </Card>
        )}
      </div>

      {/* Floating Selection Toolbar & Click-on-Highlight Edit Popover */}
      <SelectionFloatingToolbar
        selection={selectionAnchor}
        onCreateHighlight={handleCreateHighlightFromSelection}
        onDismiss={() => setSelectionAnchor(null)}
        onDraftLockChange={(locked) => {
          selectionDraftLockedRef.current = locked;
        }}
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
          const root = viewWholeDoc ? wholeProseRef.current : sectionProseRef.current;
          const cardMarkdown = cardMarkdownFromHighlight(root, hl.id);
          if (!cardMarkdown) {
            onNotifyError?.(INCOMPLETE_CARD_SELECTION);
            return;
          }
          onAddHighlightCard({
            docId: activeDoc.id,
            sectionId: activePopoverHl.sectionId,
            deckId: activeDoc.deckId,
            quote: hl.quote,
            cardMarkdown,
            note: hl.note || '',
            color: hl.color,
            prefix: hl.prefix,
            suffix: hl.suffix,
            mathAnchor: hl.mathAnchor,
            makeCloze: true,
          });
        }}
        onClose={() => setActivePopoverHl(null)}
      />

      {/* Dedicated Multi-Format Bookshelf Import Dialog */}
      <BookImportModal
        open={bookImportOpen}
        onOpenChange={setBookImportOpen}
        db={effectiveDbForShelf}
        defaultFolderId={importDefaultFolderId}
        defaultCategoryId={importDefaultCategoryId}
        initialDroppedFiles={droppedImportFiles}
        onClearDroppedFiles={() => setDroppedImportFiles([])}
        onCreateFolder={(name, kind, catId) =>
          createFolderInternal(name, kind, catId) || ''
        }
        onCommitBookshelfImport={handleCommitBookshelfImportInternal}
      />
    </div>
  );
};
