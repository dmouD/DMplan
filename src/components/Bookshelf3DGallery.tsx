import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  BookPlus,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Folder,
  FolderPlus,
  ImagePlus,
  LayoutList,
  Library,
  Palette,
  Pencil,
  Play,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BOOK_FORMAT_META,
  BOOK_SPINE_THEMES,
  buildCleanDocumentSummaryPreview,
  extractPdfPageMarker,
  inferBookFormat,
  resolveBookSpineTheme,
  SPINE_THEME_KEYS,
} from '../core/bookParsers';
import {
  extractMediaIdFromUri,
  getCachedMediaUrl,
  resolveMediaUrl,
  storeMediaBlob,
  subscribeMediaHydration,
} from '../core/mediaStorage';
import {
  BookFormat,
  DMplanDatabase,
  ReaderFolder,
  ReaderFolderKind,
  ReadingDocument,
  StudySessionMode,
} from '../types/models';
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
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

const CHAPTERS_PER_SPREAD = 10; // 5 on Left Page + 5 on Right Page

/** Parse Arabic or Chinese chapter numbers ("第1章", "第10章", "第九章", "1.2 ...") for natural textbook sorting. */
function parseChineseNumber(raw: string): number | null {
  if (/^\d+$/.test(raw)) return parseInt(raw, 10);
  const digitMap: Record<string, number> = {
    零: 0,
    〇: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  let total = 0;
  let current = 0;
  for (const ch of raw) {
    if (ch in digitMap) {
      current = digitMap[ch];
    } else if (ch === '十') {
      total += (current || 1) * 10;
      current = 0;
    } else if (ch === '百') {
      total += (current || 1) * 100;
      current = 0;
    } else {
      return null;
    }
  }
  return total + current;
}

function extractLeadingChapterNumber(title: string): number | null {
  const m = title.trim().match(/^第\s*([0-9一二两三四五六七八九十百零〇]+)\s*[章节篇讲回部]/);
  if (m) return parseChineseNumber(m[1]);
  const numLead = title.trim().match(/^(\d+)(?:[.\s、_-]|$)/);
  if (numLead) return parseInt(numLead[1], 10);
  return null;
}

function sortDocumentsAsChapters(docs: ReadingDocument[]): ReadingDocument[] {
  return [...docs].sort((a, b) => {
    const na = extractLeadingChapterNumber(a.title);
    const nb = extractLeadingChapterNumber(b.title);
    if (na !== null && nb !== null && na !== nb) {
      return na - nb;
    }
    return a.title.localeCompare(b.title, 'zh-CN', { numeric: true });
  });
}

export interface ShelfVolume {
  volumeId: string;
  kind: 'folder' | 'standalone';
  folderId: string | null;
  categoryId: string | null;
  title: string;
  author?: string;
  subtitle: string;
  chapters: ReadingDocument[];
  primaryFormat: BookFormat;
  coverImageUri?: string;
  spineColor?: string;
  doneSections: number;
  totalSections: number;
  progressPct: number;
  lastActiveDoc: ReadingDocument | null;
}

interface Bookshelf3DGalleryProps {
  db: DMplanDatabase;
  folders: ReaderFolder[];
  selectedDocId: string;
  getDocFolderId: (doc: ReadingDocument) => string | null;
  onSelectAndOpenBook: (docId: string, sectionId?: string) => void;
  onOpenBookImportModal: (
    defaultFolderId?: string | null,
    droppedFiles?: File[],
    defaultCategoryId?: string | null
  ) => void;
  onSwitchToClassicShelf: () => void;
  onCreateFolder?: (
    name: string,
    kind?: ReaderFolderKind,
    categoryId?: string | null
  ) => string | void;
  onRenameFolder?: (folderId: string, nextName: string) => void;
  onUpdateFolderMeta?: (
    folderId: string,
    patch: Partial<ReaderFolder>
  ) => void;
  onDeleteFolder?: (folderId: string) => void;
  onMoveDocumentToFolder?: (docId: string, folderId: string | null) => void;
  onUpdateDocumentMeta?: (
    docId: string,
    patch: Partial<ReadingDocument>
  ) => void;
  onDeleteDocument?: (docId: string) => void;
  onStartPassageSession?: (deckId: string, mode: StudySessionMode) => void;
  onNotifyError?: (msg: string) => void;
}

/** Resolves `dmplan-media://...` or `data:` / `https:` cover URI reactively. */
export function useResolvedCoverUrl(coverUri?: string): string | null {
  const [, bump] = useState(0);

  useEffect(() => {
    return subscribeMediaHydration(() => bump((n) => n + 1));
  }, []);

  useEffect(() => {
    if (!coverUri) return;
    const mediaId = extractMediaIdFromUri(coverUri);
    if (mediaId && !getCachedMediaUrl(mediaId)) {
      void resolveMediaUrl(mediaId);
    }
  }, [coverUri]);

  if (!coverUri) return null;
  const mediaId = extractMediaIdFromUri(coverUri);
  if (mediaId) {
    return getCachedMediaUrl(mediaId);
  }
  if (/^(?:data:image\/|https?:\/\/|blob:)/i.test(coverUri)) {
    return coverUri;
  }
  return null;
}

/** Clean DMplan-aligned geometric cover illustration when a volume has no custom cover image. */
const ProceduralCoverArtwork: React.FC<{
  title: string;
  accent: string;
  badgeText: string;
}> = ({ title, accent, badgeText }) => {
  let seed = 0;
  for (let i = 0; i < title.length; i++) {
    seed = (seed * 31 + title.charCodeAt(i)) >>> 0;
  }
  const variant = seed % 3;

  return (
    <svg
      viewBox="0 0 240 200"
      className="h-full w-full select-none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`dm-grad-${seed}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={accent} stopOpacity="0.09" />
          <stop offset="100%" stopColor={accent} stopOpacity="0.24" />
        </linearGradient>
      </defs>
      <rect width="240" height="200" fill={`url(#dm-grad-${seed})`} />
      <rect
        x="12"
        y="12"
        width="216"
        height="176"
        rx="4"
        fill="none"
        stroke={accent}
        strokeOpacity="0.34"
        strokeWidth="1.2"
      />
      <rect
        x="17"
        y="17"
        width="206"
        height="166"
        rx="2"
        fill="none"
        stroke={accent}
        strokeOpacity="0.16"
        strokeWidth="0.8"
      />

      {variant === 0 && (
        <g stroke={accent} fill="none">
          <circle cx="120" cy="94" r="42" strokeOpacity="0.42" strokeWidth="1.4" />
          <circle
            cx="120"
            cy="94"
            r="28"
            strokeOpacity="0.28"
            strokeDasharray="3 3"
            strokeWidth="1.1"
          />
          <path
            d="M78 94 H162 M120 52 V136"
            strokeOpacity="0.24"
            strokeWidth="1"
          />
          <polygon
            points="120,60 148,94 120,128 92,94"
            fill={accent}
            fillOpacity="0.14"
            strokeOpacity="0.52"
            strokeWidth="1.4"
          />
        </g>
      )}

      {variant === 1 && (
        <g stroke={accent} fill="none">
          <path
            d="M36 142 Q82 74 124 110 T204 68"
            strokeOpacity="0.52"
            strokeWidth="2"
          />
          <path
            d="M36 156 Q92 100 138 126 T204 94"
            strokeOpacity="0.28"
            strokeWidth="1.3"
          />
          <circle cx="158" cy="62" r="17" fill={accent} fillOpacity="0.18" strokeOpacity="0.42" />
        </g>
      )}

      {variant === 2 && (
        <g stroke={accent} fill="none">
          <rect
            x="68"
            y="46"
            width="104"
            height="94"
            rx="52"
            fill={accent}
            fillOpacity="0.11"
            strokeOpacity="0.46"
            strokeWidth="1.4"
          />
          <line x1="68" y1="108" x2="172" y2="108" strokeOpacity="0.32" strokeWidth="1.1" />
          <circle cx="120" cy="82" r="14" fill={accent} fillOpacity="0.22" stroke="none" />
        </g>
      )}

      <text
        x="120"
        y="170"
        textAnchor="middle"
        fontSize="9.5"
        fontWeight="700"
        letterSpacing="2.4"
        fill={accent}
        opacity="0.85"
      >
        DMPLAN · {badgeText}
      </text>
    </svg>
  );
};

const VolumeSpineButton: React.FC<{
  volume: ShelfVolume;
  testId: string;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}> = ({ volume, testId, onClick, onContextMenu }) => {
  const theme = resolveBookSpineTheme({
    id: volume.volumeId,
    title: volume.title,
    spineColor: volume.spineColor,
  });
  const coverUrl = useResolvedCoverUrl(volume.coverImageUri);
  const topTag =
    volume.kind === 'folder'
      ? `${volume.chapters.length}章`
      : volume.primaryFormat.toUpperCase();

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu?.(e);
      }}
      title={`${volume.title}（${volume.subtitle} · 右键可编辑）`}
      style={{ background: theme.spineBg }}
      className="dmplan-book-spine flex h-[290px] w-[48px] shrink-0 cursor-pointer flex-col items-center justify-between overflow-hidden rounded-t-[5px] rounded-b-[2px] border-t border-white/25 pb-3 select-none sm:h-[318px] sm:w-[52px]"
    >
      {/* Top Spine Art Window / Chapter Count Emblem */}
      <div className="relative h-[56px] w-full shrink-0 overflow-hidden border-b border-black/20 bg-black/12">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt=""
            draggable={false}
            className="h-full w-full object-cover opacity-92"
          />
        ) : (
          <div
            className="flex h-full w-full flex-col items-center justify-center gap-1 opacity-90"
            style={{
              background:
                'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(0,0,0,0.1) 100%)',
            }}
          >
            <div className="h-px w-6 bg-white/45" />
            <span
              className="font-mono text-[9px] font-bold tracking-wider uppercase"
              style={{ color: theme.spineText }}
            >
              {topTag}
            </span>
            <div className="h-px w-6 bg-white/45" />
          </div>
        )}
      </div>

      {/* Vertical Spine Book Title */}
      <div className="flex min-h-0 flex-1 items-center justify-center px-1 py-3">
        <span
          className="dmplan-spine-vertical-title line-clamp-1 max-h-[190px] overflow-hidden text-[14px] font-bold tracking-widest"
          style={{ color: theme.spineText }}
        >
          {volume.title}
        </span>
      </div>

      {/* Bottom Completion Percentage */}
      <div className="flex flex-col items-center gap-1">
        <div className="h-px w-5 bg-white/28" />
        <span
          className="font-mono text-[9px] tabular-nums"
          style={{ color: theme.spineMuted }}
        >
          {volume.progressPct}%
        </span>
      </div>
    </button>
  );
};

export const Bookshelf3DGallery: React.FC<Bookshelf3DGalleryProps> = ({
  db,
  folders,
  selectedDocId,
  getDocFolderId,
  onSelectAndOpenBook,
  onOpenBookImportModal,
  onSwitchToClassicShelf,
  onCreateFolder,
  onRenameFolder,
  onUpdateFolderMeta,
  onDeleteFolder,
  onMoveDocumentToFolder,
  onUpdateDocumentMeta,
  onDeleteDocument,
  onStartPassageSession,
  onNotifyError,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [formatFilter, setFormatFilter] = useState<'all' | 'md-mdx' | 'pdf' | 'epub'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Three-stage physical book state:
  // 'shelf' (Level 1: 3D Spines + Center Cover)
  // -> 'book-toc' (Level 2: Two-Page Book Chapter Directory with pagination)
  // -> 'chapter-detail' (Level 3: Specific Chapter Two-Page Detail & Sub-sections)
  const [viewStage, setViewStage] = useState<'shelf' | 'book-toc' | 'chapter-detail'>('shelf');
  const [focusedVolumeId, setFocusedVolumeId] = useState<string>('');
  const [tocPageIndex, setTocPageIndex] = useState<number>(0);
  const [activeChapterDocId, setActiveChapterDocId] = useState<string>('');
  const [sheetTurnAnim, setSheetTurnAnim] = useState<'none' | 'next' | 'prev'>('none');
  const [sheetAnimKey, setSheetAnimKey] = useState<number>(0);

  const [creatingCategory, setCreatingCategory] = useState<boolean>(false);
  const [newCategoryName, setNewCategoryName] = useState<string>('');
  const [dragDropOverlay, setDragDropOverlay] = useState<boolean>(false);
  const [localFolderMeta, setLocalFolderMeta] = useState<
    Record<string, Partial<ReaderFolder>>
  >({});

  // Custom Spring-Animated Right-Click Context Menu state (for 3D books OR top-bar category folders)
  const [bookCtxMenu, setBookCtxMenu] = useState<{
    volumeId: string;
    x: number;
    y: number;
    origin: string;
    animKey: number;
  } | null>(null);
  const [ctxNewCategoryOpen, setCtxNewCategoryOpen] = useState(false);
  const [ctxNewCategoryDraft, setCtxNewCategoryDraft] = useState('');
  const [ctxConfirmDelete, setCtxConfirmDelete] = useState(false);

  const [catCtxMenu, setCatCtxMenu] = useState<{
    categoryId: string;
    x: number;
    y: number;
    animKey: number;
  } | null>(null);
  const [renamingCategoryId, setRenamingCategoryId] = useState<string | null>(null);
  const [renameCategoryDraft, setRenameCategoryDraft] = useState<string>('');

  // Book Volume Edit Dialog state (invoked from Right-Click Menu -> 编辑书籍信息)
  const [editingVolumeId, setEditingVolumeId] = useState<string | null>(null);
  const [editBookTitle, setEditBookTitle] = useState('');
  const [editBookAuthor, setEditBookAuthor] = useState('');
  const [editBookCategoryId, setEditBookCategoryId] = useState<string>('__uncategorized__');
  const [editBookSpine, setEditBookSpine] = useState<string>('emerald');
  const [editBookNewCatOpen, setEditBookNewCatOpen] = useState(false);
  const [editBookNewCatDraft, setEditBookNewCatDraft] = useState('');

  // Chapter Edit Dialog state (invoked from Level 3 Chapter Detail -> 编辑章节)
  const [chapterEditOpen, setChapterEditOpen] = useState(false);
  const [editChapterTitle, setEditChapterTitle] = useState('');
  const [editChapterAuthor, setEditChapterAuthor] = useState('');
  const [editChapterVolumeId, setEditChapterVolumeId] = useState<string>('__standalone__');
  const [editChapterCategoryId, setEditChapterCategoryId] = useState<string>('__uncategorized__');
  const [editChapterNewVolOpen, setEditChapterNewVolOpen] = useState(false);
  const [editChapterNewVolDraft, setEditChapterNewVolDraft] = useState('');
  const [editChapterConfirmDelete, setEditChapterConfirmDelete] = useState(false);

  // Target volume ID when cover upload input is triggered from context menu / dialog
  const coverUploadTargetVolIdRef = useRef<string | null>(null);

  const stageRootRef = useRef<HTMLDivElement | null>(null);
  const wheelCooldownRef = useRef<number>(0);
  const suppressClickAfterDragRef = useRef<boolean>(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const filteredVolumesRef = useRef<ShelfVolume[]>([]);
  const focusedIndexRef = useRef<number>(0);
  const [isDraggingShelf, setIsDraggingShelf] = useState<boolean>(false);
  const [dragOffsetPx, setDragOffsetPx] = useState<number>(0);
  const coverUploadInputRef = useRef<HTMLInputElement | null>(null);

  const mergedFolders = useMemo<ReaderFolder[]>(
    () =>
      folders.map((f) =>
        localFolderMeta[f.id] ? { ...f, ...localFolderMeta[f.id] } : f
      ),
    [folders, localFolderMeta]
  );

  // Separate top-level Category Folders (收纳文件夹) from Multi-Chapter Book Volumes (多章书卷)
  const categoryFolders = useMemo(
    () => mergedFolders.filter((f) => f.kind === 'category'),
    [mergedFolders]
  );
  const volumeFolders = useMemo(
    () => mergedFolders.filter((f) => f.kind !== 'category'),
    [mergedFolders]
  );
  const validCategoryIds = useMemo(
    () => new Set(categoryFolders.map((c) => c.id)),
    [categoryFolders]
  );

  // Reset categoryFilter if the selected category folder was deleted
  useEffect(() => {
    if (
      categoryFilter !== 'all' &&
      categoryFilter !== '__uncategorized__' &&
      !validCategoryIds.has(categoryFilter)
    ) {
      setCategoryFilter('all');
    }
  }, [categoryFilter, validCategoryIds]);

  // Build 3D Shelf Volumes:
  // 1) Each Volume ReaderFolder (`kind !== 'category'`) aggregates into 1 Multi-Chapter Book Volume
  // 2) Each standalone ReadingDocument stands as its own 1 Book Volume
  const allVolumes = useMemo<ShelfVolume[]>(() => {
    const docsByVolume = new Map<string, ReadingDocument[]>();
    const standaloneDocs: ReadingDocument[] = [];
    for (const vf of volumeFolders) {
      docsByVolume.set(vf.id, []);
    }
    for (const doc of db.documents) {
      const fId = getDocFolderId(doc);
      if (fId && docsByVolume.has(fId)) {
        docsByVolume.get(fId)!.push(doc);
      } else {
        standaloneDocs.push(doc);
      }
    }

    const vols: ShelfVolume[] = [];

    for (const folder of volumeFolders) {
      const chapters = sortDocumentsAsChapters(docsByVolume.get(folder.id) || []);
      let doneSec = 0;
      let totalSec = 0;
      for (const ch of chapters) {
        doneSec += ch.sections.filter((s) => s.completed).length;
        totalSec += ch.sections.length;
      }
      const safeTotal = Math.max(1, totalSec);
      const pct = totalSec > 0 ? Math.round((doneSec / safeTotal) * 100) : 0;
      const firstCover =
        folder.coverImageUri ||
        chapters.find((c) => Boolean(c.coverImageUri))?.coverImageUri;
      const fmt = chapters[0] ? inferBookFormat(chapters[0]) : 'md';
      const selectedInside =
        chapters.find((c) => c.id === selectedDocId) || chapters[0] || null;
      const resolvedCatId =
        folder.categoryId && validCategoryIds.has(folder.categoryId)
          ? folder.categoryId
          : chapters.find((c) => c.categoryId && validCategoryIds.has(c.categoryId))
              ?.categoryId ?? null;
      const resolvedAuthor =
        folder.author || chapters.find((c) => Boolean(c.author))?.author;

      vols.push({
        volumeId: `vol_folder_${folder.id}`,
        kind: 'folder',
        folderId: folder.id,
        categoryId: resolvedCatId,
        title: folder.name,
        author: resolvedAuthor,
        subtitle:
          chapters.length > 0
            ? `${resolvedAuthor ? `${resolvedAuthor} · ` : ''}共 ${chapters.length} 章 · ${totalSec} 节`
            : '空书卷（可导入章节）',
        chapters,
        primaryFormat: fmt,
        coverImageUri: firstCover,
        spineColor: folder.spineColor,
        doneSections: doneSec,
        totalSections: totalSec,
        progressPct: pct,
        lastActiveDoc: selectedInside,
      });
    }

    for (const doc of standaloneDocs) {
      const doneSec = doc.sections.filter((s) => s.completed).length;
      const totalSec = Math.max(1, doc.sections.length);
      const pct = Math.round((doneSec / totalSec) * 100);
      const fmt = inferBookFormat(doc);
      const resolvedCatId =
        doc.categoryId && validCategoryIds.has(doc.categoryId) ? doc.categoryId : null;
      vols.push({
        volumeId: `vol_doc_${doc.id}`,
        kind: 'standalone',
        folderId: null,
        categoryId: resolvedCatId,
        title: doc.title,
        author: doc.author,
        subtitle: doc.pageCount
          ? `${doc.author ? `${doc.author} · ` : ''}${doc.pageCount} 页`
          : `${doc.author ? `${doc.author} · ` : ''}${totalSec} 节`,
        chapters: [doc],
        primaryFormat: fmt,
        coverImageUri: doc.coverImageUri,
        spineColor: doc.spineColor,
        doneSections: doneSec,
        totalSections: totalSec,
        progressPct: pct,
        lastActiveDoc: doc,
      });
    }

    return vols;
  }, [db.documents, volumeFolders, validCategoryIds, getDocFolderId, selectedDocId]);

  // Sync initial focusedVolumeId from selectedDocId
  useEffect(() => {
    if (allVolumes.length === 0) return;
    if (focusedVolumeId && allVolumes.some((v) => v.volumeId === focusedVolumeId)) {
      return;
    }
    const containing = allVolumes.find((v) =>
      v.chapters.some((c) => c.id === selectedDocId)
    );
    setFocusedVolumeId((containing || allVolumes[0]).volumeId);
  }, [allVolumes, selectedDocId, focusedVolumeId]);

  const filteredVolumes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allVolumes.filter((vol) => {
      if (categoryFilter === '__uncategorized__' && vol.categoryId !== null) {
        return false;
      }
      if (
        categoryFilter !== 'all' &&
        categoryFilter !== '__uncategorized__' &&
        vol.categoryId !== categoryFilter
      ) {
        return false;
      }

      if (formatFilter !== 'all') {
        if (vol.chapters.length === 0) return false;
        const hasFmt = vol.chapters.some((ch) => {
          const f = inferBookFormat(ch);
          if (formatFilter === 'md-mdx') return f === 'md' || f === 'mdx';
          return f === formatFilter;
        });
        if (!hasFmt) return false;
      }

      if (q) {
        const matchVolTitle = vol.title.toLowerCase().includes(q);
        const matchVolAuthor = (vol.author || '').toLowerCase().includes(q);
        const matchChapter = vol.chapters.some(
          (ch) =>
            ch.title.toLowerCase().includes(q) ||
            (ch.author || '').toLowerCase().includes(q)
        );
        if (!matchVolTitle && !matchVolAuthor && !matchChapter) return false;
      }
      return true;
    });
  }, [allVolumes, categoryFilter, formatFilter, searchQuery]);

  const focusedIndex = useMemo(() => {
    if (filteredVolumes.length === 0) return -1;
    const idx = filteredVolumes.findIndex((v) => v.volumeId === focusedVolumeId);
    return idx >= 0 ? idx : 0;
  }, [filteredVolumes, focusedVolumeId]);

  const activeVolume = focusedIndex >= 0 ? filteredVolumes[focusedIndex] : null;
  const activeVolumeCoverUrl = useResolvedCoverUrl(activeVolume?.coverImageUri);

  filteredVolumesRef.current = filteredVolumes;
  focusedIndexRef.current = focusedIndex;

  const totalTocPages = activeVolume
    ? Math.max(1, Math.ceil(Math.max(1, activeVolume.chapters.length) / CHAPTERS_PER_SPREAD))
    : 1;
  const safeTocPage = Math.max(0, Math.min(totalTocPages - 1, tocPageIndex));

  const activeChapterDoc: ReadingDocument | null = useMemo(() => {
    if (!activeVolume || activeVolume.chapters.length === 0) return null;
    return (
      activeVolume.chapters.find((c) => c.id === activeChapterDocId) ||
      activeVolume.lastActiveDoc ||
      activeVolume.chapters[0]
    );
  }, [activeVolume, activeChapterDocId]);

  const activeChapterCoverUrl = useResolvedCoverUrl(
    activeChapterDoc?.coverImageUri || activeVolume?.coverImageUri
  );

  const triggerSheetTurn = useCallback((dir: 'next' | 'prev') => {
    setSheetTurnAnim(dir);
    setSheetAnimKey((k) => k + 1);
  }, []);

  const stepFocusVolume = useCallback(
    (delta: number) => {
      if (filteredVolumes.length === 0) return;
      const nextIdx = Math.max(
        0,
        Math.min(filteredVolumes.length - 1, focusedIndex + delta)
      );
      if (nextIdx !== focusedIndex) {
        setFocusedVolumeId(filteredVolumes[nextIdx].volumeId);
      }
    },
    [filteredVolumes, focusedIndex]
  );

  const stepTocPage = useCallback(
    (delta: number) => {
      if (totalTocPages <= 1) return;
      const next = Math.max(0, Math.min(totalTocPages - 1, safeTocPage + delta));
      if (next !== safeTocPage) {
        triggerSheetTurn(delta > 0 ? 'next' : 'prev');
        setTocPageIndex(next);
      }
    },
    [totalTocPages, safeTocPage, triggerSheetTurn]
  );

  /** Open center volume from Level 1 ('shelf') -> Level 2 ('book-toc') or Level 3 ('chapter-detail' for standalone single book). */
  const handleOpenVolumeFromShelf = useCallback(
    (vol: ShelfVolume) => {
      setFocusedVolumeId(vol.volumeId);
      setSheetTurnAnim('none');
      setTocPageIndex(0);
      if (vol.kind === 'standalone' && vol.chapters.length === 1) {
        setActiveChapterDocId(vol.chapters[0].id);
        setViewStage('chapter-detail');
      } else {
        setActiveChapterDocId(vol.lastActiveDoc?.id || vol.chapters[0]?.id || '');
        setViewStage('book-toc');
      }
    },
    []
  );

  /** Open a specific chapter from Level 2 ('book-toc') -> Level 3 ('chapter-detail') with page-turn animation! */
  const handleSelectChapterFromToc = useCallback(
    (chapterDoc: ReadingDocument) => {
      setActiveChapterDocId(chapterDoc.id);
      triggerSheetTurn('next');
      setViewStage('chapter-detail');
    },
    [triggerSheetTurn]
  );

  /** Step back one level when clicking outside the open book spread or pressing Escape! */
  const handleStepBackOutsideClick = useCallback(() => {
    if (viewStage === 'chapter-detail') {
      if (activeVolume?.kind === 'folder') {
        triggerSheetTurn('prev');
        setViewStage('book-toc');
      } else {
        setViewStage('shelf');
      }
      return;
    }
    if (viewStage === 'book-toc') {
      setViewStage('shelf');
    }
  }, [viewStage, activeVolume, triggerSheetTurn]);

  const handleStageMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          'input, textarea, select, [data-no-shelf-drag="true"]'
        )
      ) {
        return;
      }

      if (viewStage === 'shelf') {
        if (filteredVolumesRef.current.length === 0) return;
        const DRAG_DEADZONE_PX = 6;
        const DRAG_STEP_PX = 58;

        const startX = e.clientX;
        let anchorX = e.clientX;
        const startIdx = Math.max(0, focusedIndexRef.current);
        let currentIdx = startIdx;
        let movedBeyondDeadzone = false;
        let lastMoveX = e.clientX;
        let lastMoveTime = performance.now();
        let velocityX = 0;
        const prevBodyCursor = document.body.style.cursor;

        const onMouseMove = (ev: MouseEvent) => {
          const now = performance.now();
          const dt = Math.max(1, now - lastMoveTime);
          velocityX = (ev.clientX - lastMoveX) / dt;
          lastMoveX = ev.clientX;
          lastMoveTime = now;

          const totalDx = ev.clientX - startX;
          if (!movedBeyondDeadzone && Math.abs(totalDx) >= DRAG_DEADZONE_PX) {
            movedBeyondDeadzone = true;
            if (suppressClickTimerRef.current !== null) {
              window.clearTimeout(suppressClickTimerRef.current);
              suppressClickTimerRef.current = null;
            }
            suppressClickAfterDragRef.current = true;
            setIsDraggingShelf(true);
            document.body.style.cursor = 'grabbing';
          }
          if (!movedBeyondDeadzone) return;

          const vols = filteredVolumesRef.current;
          if (vols.length === 0) return;

          let acc = ev.clientX - anchorX;
          let stepped = false;
          // Dragging mouse left (negative acc) pulls right-hand books into center focus
          while (acc <= -DRAG_STEP_PX && currentIdx < vols.length - 1) {
            currentIdx += 1;
            anchorX -= DRAG_STEP_PX;
            acc = ev.clientX - anchorX;
            stepped = true;
          }
          // Dragging mouse right (positive acc) pulls left-hand books into center focus
          while (acc >= DRAG_STEP_PX && currentIdx > 0) {
            currentIdx -= 1;
            anchorX += DRAG_STEP_PX;
            acc = ev.clientX - anchorX;
            stepped = true;
          }

          if (stepped && vols[currentIdx]) {
            focusedIndexRef.current = currentIdx;
            setFocusedVolumeId(vols[currentIdx].volumeId);
          }

          const elastic = Math.max(-28, Math.min(28, Math.round(acc * 0.45)));
          setDragOffsetPx(elastic);
        };

        const onMouseUp = (ev: MouseEvent) => {
          window.removeEventListener('mousemove', onMouseMove);
          window.removeEventListener('mouseup', onMouseUp);
          document.body.style.cursor = prevBodyCursor;
          setIsDraggingShelf(false);
          setDragOffsetPx(0);

          if (movedBeyondDeadzone) {
            const totalDx = ev.clientX - startX;
            const vols = filteredVolumesRef.current;
            // Short swipe / quick flick that didn't reach a full 58px step still advances 1 book
            if (
              currentIdx === startIdx &&
              vols.length > 1 &&
              (Math.abs(totalDx) >= 26 || Math.abs(velocityX) >= 0.35)
            ) {
              const dir = totalDx < 0 ? 1 : -1;
              const nextIdx = Math.max(0, Math.min(vols.length - 1, startIdx + dir));
              if (nextIdx !== startIdx && vols[nextIdx]) {
                focusedIndexRef.current = nextIdx;
                setFocusedVolumeId(vols[nextIdx].volumeId);
              }
            }
            if (suppressClickTimerRef.current !== null) {
              window.clearTimeout(suppressClickTimerRef.current);
            }
            suppressClickTimerRef.current = window.setTimeout(() => {
              suppressClickTimerRef.current = null;
              suppressClickAfterDragRef.current = false;
            }, 0);
          }
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
      } else if (viewStage === 'book-toc' && totalTocPages > 1) {
        const startX = e.clientX;
        let moved = false;
        const onMouseMove = (ev: MouseEvent) => {
          if (!moved && Math.abs(ev.clientX - startX) >= 10) {
            moved = true;
            suppressClickAfterDragRef.current = true;
          }
        };
        const onMouseUp = (ev: MouseEvent) => {
          window.removeEventListener('mousemove', onMouseMove);
          window.removeEventListener('mouseup', onMouseUp);
          if (moved) {
            const dx = ev.clientX - startX;
            if (Math.abs(dx) >= 56) {
              stepTocPage(dx < 0 ? 1 : -1);
            }
            if (suppressClickTimerRef.current !== null) {
              window.clearTimeout(suppressClickTimerRef.current);
            }
            suppressClickTimerRef.current = window.setTimeout(() => {
              suppressClickTimerRef.current = null;
              suppressClickAfterDragRef.current = false;
            }, 0);
          }
        };
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
      }
    },
    [viewStage, totalTocPages, stepTocPage]
  );

  // Clean up body cursor on unmount
  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
    };
  }, []);
  // Non-passive native wheel listener: locks outer <main> vertical scroll 100% while driving horizontal shelf / TOC page turns!
  useEffect(() => {
    const rootEl = stageRootRef.current;
    if (!rootEl) return;

    const onNativeWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      const scrollBox = target?.closest<HTMLElement>('[data-allow-inner-scroll="true"]');
      if (scrollBox && scrollBox.scrollHeight > scrollBox.clientHeight) {
        const atTop = scrollBox.scrollTop <= 0 && e.deltaY < 0;
        const atBottom =
          scrollBox.scrollTop + scrollBox.clientHeight >= scrollBox.scrollHeight - 1 &&
          e.deltaY > 0;
        if (atTop || atBottom) {
          e.preventDefault();
        }
        return;
      }

      // Block outer container pull-down completely!
      e.preventDefault();

      const dominantDelta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(dominantDelta) < 10) return;

      const now = performance.now();
      if (now - wheelCooldownRef.current < 115) return;
      wheelCooldownRef.current = now;

      if (viewStage === 'shelf') {
        stepFocusVolume(dominantDelta > 0 ? 1 : -1);
      } else if (viewStage === 'book-toc' && totalTocPages > 1) {
        stepTocPage(dominantDelta > 0 ? 1 : -1);
      }
    };

    rootEl.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => rootEl.removeEventListener('wheel', onNativeWheel);
  }, [viewStage, stepFocusVolume, stepTocPage, totalTocPages]);

  // Keyboard navigation (<- / -> / Enter / Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape' && viewStage !== 'shelf') {
        e.preventDefault();
        handleStepBackOutsideClick();
        return;
      }
      if (viewStage === 'shelf') {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          stepFocusVolume(-1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          stepFocusVolume(1);
        } else if (e.key === 'Enter' && activeVolume) {
          e.preventDefault();
          handleOpenVolumeFromShelf(activeVolume);
        }
      } else if (viewStage === 'book-toc' && totalTocPages > 1) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          stepTocPage(-1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          stepTocPage(1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    viewStage,
    handleStepBackOutsideClick,
    stepFocusVolume,
    stepTocPage,
    activeVolume,
    handleOpenVolumeFromShelf,
    totalTocPages,
  ]);

  // Dismiss custom right-click menus on Escape, scroll, or window blur
  useEffect(() => {
    if (!bookCtxMenu && !catCtxMenu) return;
    const dismiss = () => {
      setBookCtxMenu(null);
      setCatCtxMenu(null);
      setCtxNewCategoryOpen(false);
      setCtxConfirmDelete(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [bookCtxMenu, catCtxMenu]);

  const activeCategoryForImport =
    categoryFilter !== 'all' && categoryFilter !== '__uncategorized__'
      ? categoryFilter
      : null;

  const handleCreateQuickCategory = () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed || !onCreateFolder) return;
    const newId = onCreateFolder(trimmed, 'category', null);
    if (typeof newId === 'string' && newId) {
      setCategoryFilter(newId);
    }
    setNewCategoryName('');
    setCreatingCategory(false);
  };

  const applyVolumePatch = useCallback(
    (
      vol: ShelfVolume,
      patch: {
        title?: string;
        author?: string;
        categoryId?: string | null;
        spineColor?: string;
        coverImageUri?: string;
      }
    ) => {
      if (vol.kind === 'folder' && vol.folderId) {
        const folderPatch: Partial<ReaderFolder> = {};
        if (patch.title !== undefined && patch.title.trim()) {
          folderPatch.name = patch.title.trim();
          onRenameFolder?.(vol.folderId, patch.title.trim());
        }
        if (patch.author !== undefined) folderPatch.author = patch.author;
        if (patch.categoryId !== undefined) folderPatch.categoryId = patch.categoryId;
        if (patch.spineColor !== undefined) folderPatch.spineColor = patch.spineColor;
        if (patch.coverImageUri !== undefined) folderPatch.coverImageUri = patch.coverImageUri;

        if (onUpdateFolderMeta) {
          onUpdateFolderMeta(vol.folderId, folderPatch);
        } else {
          setLocalFolderMeta((prev) => ({
            ...prev,
            [vol.folderId!]: {
              ...(prev[vol.folderId!] || {}),
              ...folderPatch,
            },
          }));
        }
        if (patch.categoryId !== undefined && onUpdateDocumentMeta) {
          for (const ch of vol.chapters) {
            onUpdateDocumentMeta(ch.id, { categoryId: patch.categoryId });
          }
        }
      } else if (vol.chapters[0] && onUpdateDocumentMeta) {
        const docPatch: Partial<ReadingDocument> = {};
        if (patch.title !== undefined && patch.title.trim()) {
          docPatch.title = patch.title.trim();
        }
        if (patch.author !== undefined) docPatch.author = patch.author;
        if (patch.categoryId !== undefined) docPatch.categoryId = patch.categoryId;
        if (patch.spineColor !== undefined) docPatch.spineColor = patch.spineColor;
        if (patch.coverImageUri !== undefined) docPatch.coverImageUri = patch.coverImageUri;
        onUpdateDocumentMeta(vol.chapters[0].id, docPatch);
      }
    },
    [onRenameFolder, onUpdateFolderMeta, onUpdateDocumentMeta]
  );

  const handleUpdateVolumeAppearance = (
    patch: { spineColor?: string; coverImageUri?: string },
    targetVol?: ShelfVolume | null
  ) => {
    const vol = targetVol || activeVolume;
    if (!vol) return;
    applyVolumePatch(vol, patch);
  };

  const handleUploadCustomCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetVolId = coverUploadTargetVolIdRef.current;
    coverUploadTargetVolIdRef.current = null;
    const targetVol =
      (targetVolId ? allVolumes.find((v) => v.volumeId === targetVolId) : null) ||
      activeVolume;
    if (!file || !targetVol) return;
    try {
      const saved = await storeMediaBlob(file, file.name);
      handleUpdateVolumeAppearance({ coverImageUri: saved.uri }, targetVol);
    } catch (err) {
      onNotifyError?.(
        err instanceof Error ? err.message : '更换封面图片失败，请选择常见图片格式'
      );
    }
  };

  const openBookContextMenu = useCallback(
    (e: React.MouseEvent, vol: ShelfVolume) => {
      e.preventDefault();
      e.stopPropagation();
      setFocusedVolumeId(vol.volumeId);
      setCatCtxMenu(null);
      setCtxNewCategoryOpen(false);
      setCtxNewCategoryDraft('');
      setCtxConfirmDelete(false);

      const menuW = 248;
      const menuH = 336;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 820;
      const flipX = e.clientX + menuW > vw - 12;
      const flipY = e.clientY + menuH > vh - 12;
      const clampedX = Math.max(12, flipX ? e.clientX - menuW : e.clientX);
      const clampedY = Math.max(12, flipY ? e.clientY - menuH : e.clientY);
      const origin = `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`;

      setBookCtxMenu((prev) => ({
        volumeId: vol.volumeId,
        x: clampedX,
        y: clampedY,
        origin,
        animKey: (prev?.animKey ?? 0) + 1,
      }));
    },
    []
  );

  const openBookVolumeEditDialog = useCallback((vol: ShelfVolume) => {
    const theme = resolveBookSpineTheme({
      id: vol.volumeId,
      title: vol.title,
      spineColor: vol.spineColor,
    });
    setEditingVolumeId(vol.volumeId);
    setEditBookTitle(vol.title);
    setEditBookAuthor(vol.author || '');
    setEditBookCategoryId(vol.categoryId || '__uncategorized__');
    setEditBookSpine(theme.key);
    setEditBookNewCatOpen(false);
    setEditBookNewCatDraft('');
    setBookCtxMenu(null);
  }, []);

  const handleDeleteVolumeOrBook = useCallback(
    (vol: ShelfVolume) => {
      setBookCtxMenu(null);
      setEditingVolumeId(null);
      if (vol.kind === 'folder' && vol.folderId) {
        if (viewStage !== 'shelf') setViewStage('shelf');
        if (onDeleteDocument) {
          for (const ch of vol.chapters) {
            onDeleteDocument(ch.id);
          }
        }
        onDeleteFolder?.(vol.folderId);
      } else if (vol.chapters[0] && onDeleteDocument) {
        if (viewStage !== 'shelf') setViewStage('shelf');
        onDeleteDocument(vol.chapters[0].id);
      }
    },
    [onDeleteDocument, onDeleteFolder, viewStage]
  );

  const openChapterEditModal = useCallback(
    (ch: ReadingDocument) => {
      setEditChapterTitle(ch.title);
      setEditChapterAuthor(ch.author || '');
      const curVolId = getDocFolderId(ch);
      setEditChapterVolumeId(curVolId || '__standalone__');
      const curVol = curVolId ? volumeFolders.find((v) => v.id === curVolId) : null;
      const curCat =
        (curVol?.categoryId && validCategoryIds.has(curVol.categoryId)
          ? curVol.categoryId
          : null) ||
        (ch.categoryId && validCategoryIds.has(ch.categoryId) ? ch.categoryId : null);
      setEditChapterCategoryId(curCat || '__uncategorized__');
      setEditChapterNewVolOpen(false);
      setEditChapterNewVolDraft('');
      setEditChapterConfirmDelete(false);
      setChapterEditOpen(true);
    },
    [getDocFolderId, volumeFolders, validCategoryIds]
  );

  const handleSaveChapterEdit = () => {
    if (!activeChapterDoc) return;
    const trimmedTitle = editChapterTitle.trim() || activeChapterDoc.title;
    const trimmedAuthor = editChapterAuthor.trim();
    const nextVolId =
      editChapterVolumeId === '__standalone__' ? null : editChapterVolumeId;
    const nextCatId =
      editChapterCategoryId === '__uncategorized__' ? null : editChapterCategoryId;

    onUpdateDocumentMeta?.(activeChapterDoc.id, {
      title: trimmedTitle,
      author: trimmedAuthor || undefined,
      categoryId: nextCatId,
    });

    const prevVolId = getDocFolderId(activeChapterDoc);
    if (prevVolId !== nextVolId) {
      onMoveDocumentToFolder?.(activeChapterDoc.id, nextVolId);
      if (nextVolId) {
        setFocusedVolumeId(`vol_folder_${nextVolId}`);
      } else {
        setFocusedVolumeId(`vol_doc_${activeChapterDoc.id}`);
        setViewStage('chapter-detail');
      }
    }
    if (nextVolId && onUpdateFolderMeta) {
      onUpdateFolderMeta(nextVolId, { categoryId: nextCatId });
    }
    setChapterEditOpen(false);
  };

  const leftSpines =
    focusedIndex > 0
      ? filteredVolumes.slice(Math.max(0, focusedIndex - 6), focusedIndex)
      : [];
  const rightSpines =
    focusedIndex >= 0
      ? filteredVolumes.slice(focusedIndex + 1, focusedIndex + 7)
      : [];

  const activeTheme = activeVolume
    ? resolveBookSpineTheme({
        id: activeVolume.volumeId,
        title: activeVolume.title,
        spineColor: activeVolume.spineColor,
      })
    : BOOK_SPINE_THEMES.emerald;

  const volumeCountByCategory = useMemo(() => {
    const map = new Map<string, number>();
    let uncategorized = 0;
    for (const v of allVolumes) {
      if (v.categoryId && validCategoryIds.has(v.categoryId)) {
        map.set(v.categoryId, (map.get(v.categoryId) ?? 0) + 1);
      } else {
        uncategorized += 1;
      }
    }
    return { byId: map, uncategorized };
  }, [allVolumes, validCategoryIds]);

  const ctxTargetVolume = useMemo(
    () =>
      bookCtxMenu
        ? allVolumes.find((v) => v.volumeId === bookCtxMenu.volumeId) || null
        : null,
    [allVolumes, bookCtxMenu]
  );

  const editingTargetVolume = useMemo(
    () =>
      editingVolumeId
        ? allVolumes.find((v) => v.volumeId === editingVolumeId) || null
        : null,
    [allVolumes, editingVolumeId]
  );

  const activeChapterHasReviewCards = useMemo(() => {
    if (!activeChapterDoc || !activeChapterDoc.deckId) return false;
    return db.cards.some(
      (c) =>
        c.sourceDocId === activeChapterDoc.id ||
        (c.deckId === activeChapterDoc.deckId && c.cardType === 'passage')
    );
  }, [activeChapterDoc, db.cards]);

  // Slice chapters for the current two-page TOC spread (5 on left page + 5 on right page)
  const spreadStartIdx = safeTocPage * CHAPTERS_PER_SPREAD;
  const leftPageChapters = activeVolume
    ? activeVolume.chapters.slice(spreadStartIdx, spreadStartIdx + 5)
    : [];
  const rightPageChapters = activeVolume
    ? activeVolume.chapters.slice(spreadStartIdx + 5, spreadStartIdx + 10)
    : [];

  const renderTocChapterRow = (ch: ReadingDocument, globalIdx: number) => {
    const chDone = ch.sections.filter((s) => s.completed).length;
    const chTotal = Math.max(1, ch.sections.length);
    const chPct = Math.round((chDone / chTotal) * 100);
    const chFmt = inferBookFormat(ch);
    const chFmtMeta = BOOK_FORMAT_META[chFmt];
    const isLastSelected = ch.id === selectedDocId;

    return (
      <div
        key={ch.id}
        data-testid={`shelf-toc-chapter-${ch.id}`}
        onClick={() => handleSelectChapterFromToc(ch)}
        className={cn(
          'group/ch flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition-all',
          isLastSelected
            ? 'border-primary/40 bg-primary/[0.08] shadow-2xs'
            : 'border-border/75 bg-subtle/55 hover:border-primary/35 hover:bg-primary/[0.05]'
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-bold',
              chPct === 100
                ? 'bg-primary text-primary-foreground'
                : 'bg-primary/12 text-brand-ink'
            )}
          >
            {String(globalIdx + 1).padStart(2, '0')}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13.5px] font-bold text-foreground">
                {ch.title}
              </span>
              {chFmt !== 'md' && (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center rounded border px-1 py-px font-mono text-[9px] font-bold',
                    chFmtMeta.badgeClass
                  )}
                >
                  {chFmtMeta.label}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
              <span>
                已精读 {chDone}/{chTotal} 节 ({chPct}%)
              </span>
              {isLastSelected && (
                <span className="font-semibold text-primary">· 上次在读</span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid={`shelf-toc-direct-read-${ch.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectAndOpenBook(ch.id);
          }}
          title="跳过章节概览，直接进入本章双栏精读"
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-transparent px-2 py-1 text-[11px] font-semibold text-brand-ink opacity-75 transition-all group-hover/ch:border-primary/25 group-hover/ch:bg-card group-hover/ch:opacity-100 hover:bg-primary hover:text-primary-foreground"
        >
          <span>直达</span>
          <ChevronRight className="size-3.5" />
        </button>
      </div>
    );
  };

  return (
    <div
      ref={stageRootRef}
      data-testid="bookshelf-3d-gallery"
      data-view-stage={viewStage}
      onContextMenu={(e) => {
        // Suppress native browser Back/Refresh/Save as/Print menu across the entire 3D Bookshelf stage
        e.preventDefault();
        if (bookCtxMenu || catCtxMenu) {
          setBookCtxMenu(null);
          setCatCtxMenu(null);
        }
      }}
      onClick={() => {
        if (bookCtxMenu || catCtxMenu) {
          setBookCtxMenu(null);
          setCatCtxMenu(null);
          return;
        }
        if (viewStage !== 'shelf') {
          handleStepBackOutsideClick();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragDropOverlay(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setDragDropOverlay(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragDropOverlay(false);
        const dropped = Array.from(e.dataTransfer?.files || []);
        if (dropped.length > 0) {
          onOpenBookImportModal(
            viewStage === 'book-toc' ? activeVolume?.folderId ?? null : null,
            dropped,
            activeCategoryForImport
          );
        }
      }}
      className="dmplan-shelf-stage relative flex h-[calc(100vh-112px)] min-h-[520px] w-full flex-col justify-between overflow-hidden rounded-2xl border px-4 py-4 shadow-card select-none sm:px-7 sm:py-5"
    >
      {/* Hidden shared cover upload input */}
      <input
        ref={coverUploadInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={handleUploadCustomCover}
      />
      {/* Drag-and-Drop Overlay */}
      {dragDropOverlay && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-3 z-50 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-background/92 backdrop-blur-xs animate-fade-in"
        >
          <BookPlus className="size-9 text-primary" />
          <p className="text-base font-bold text-foreground">
            松开鼠标，将书籍或章节导入 3D 藏书阁
          </p>
          <p className="text-xs text-muted-foreground">
            支持 .md / .mdx / .pdf / .epub 自动提取封面与章节目录
          </p>
        </div>
      )}

      {/* Top Gallery Bar (stopPropagation so header controls don't trigger outside-click close) */}
      <header
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 flex shrink-0 flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Top-Left: Back / Close Controls when Open, or Search Input on Shelf */}
          <div className="flex items-center gap-2">
            {viewStage !== 'shelf' ? (
              <div className="flex items-center gap-1.5">
                {viewStage === 'chapter-detail' && activeVolume?.kind === 'folder' && (
                  <Button
                    type="button"
                    variant="soft"
                    size="sm"
                    data-testid="shelf-3d-back-to-toc-btn"
                    onClick={() => {
                      triggerSheetTurn('prev');
                      setViewStage('book-toc');
                    }}
                  >
                    <ArrowLeft className="size-3.5" />
                    <span>返回《{activeVolume.title}》目录</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="shelf-3d-close-spread-btn"
                  onClick={() => setViewStage('shelf')}
                  className="bg-card/90"
                >
                  <X className="size-3.5" />
                  <span>合上书本</span>
                </Button>
              </div>
            ) : (
              <div className="relative w-[190px] sm:w-[224px]">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  data-testid="shelf-3d-search-input"
                  placeholder="搜索书名或章节..."
                  className="h-8 bg-card/90 pr-7 pl-8 text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Top-Center: DMplan Mint-Emerald Brand Emblem */}
          <div className="flex flex-col items-center text-center">
            <span className="text-lg font-extrabold tracking-[0.2em] text-brand-ink">
              精读藏书阁
            </span>
            <span className="font-mono text-[9.5px] font-semibold tracking-[0.24em] text-muted-foreground uppercase">
              DMPLAN 3D LIBRARY · {allVolumes.length} BOOKS ({db.documents.length} CHAPTERS)
            </span>
          </div>

          {/* Top-Right: Import Books & Switch back to Classic Shelf */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              data-testid="shelf-3d-import-btn"
              onClick={() =>
                onOpenBookImportModal(
                  viewStage === 'book-toc' ? activeVolume?.folderId ?? null : null,
                  undefined,
                  activeCategoryForImport
                )
              }
            >
              <BookPlus className="size-4" />
              <span>导入书籍</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="shelf-3d-switch-classic-btn"
              onClick={onSwitchToClassicShelf}
              className="bg-card/90"
              title="关闭 3D 藏书阁，切回经典效率书架视图"
            >
              <LayoutList className="size-3.5" />
              <span>经典书架</span>
            </Button>
          </div>
        </div>

        {/* Centered DMplan-Styled Category Folder Capsule Bar (visible on Level 1 Shelf) */}
        {viewStage === 'shelf' && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border bg-card/90 p-1 text-xs shadow-2xs">
              <button
                type="button"
                data-testid="shelf-3d-filter-all"
                onClick={() => setCategoryFilter('all')}
                className={cn(
                  'cursor-pointer rounded-lg px-3 py-1 font-semibold transition-all',
                  categoryFilter === 'all'
                    ? 'bg-primary text-primary-foreground shadow-2xs'
                    : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                )}
              >
                全部藏书 ({allVolumes.length})
              </button>

              {categoryFolders.map((cat) => {
                const count = volumeCountByCategory.byId.get(cat.id) ?? 0;
                const isRenaming = renamingCategoryId === cat.id;
                if (isRenaming) {
                  return (
                    <div key={cat.id} className="flex items-center gap-1 px-1">
                      <Input
                        autoFocus
                        value={renameCategoryDraft}
                        onChange={(e) => setRenameCategoryDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const t = renameCategoryDraft.trim();
                            if (t) onRenameFolder?.(cat.id, t);
                            setRenamingCategoryId(null);
                          } else if (e.key === 'Escape') {
                            setRenamingCategoryId(null);
                          }
                        }}
                        onBlur={() => {
                          const t = renameCategoryDraft.trim();
                          if (t) onRenameFolder?.(cat.id, t);
                          setRenamingCategoryId(null);
                        }}
                        className="h-6 w-28 px-2 text-xs"
                      />
                    </div>
                  );
                }
                return (
                  <button
                    key={cat.id}
                    type="button"
                    data-testid={`shelf-3d-category-${cat.id}`}
                    onClick={() => setCategoryFilter(cat.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setBookCtxMenu(null);
                      setCatCtxMenu((prev) => ({
                        categoryId: cat.id,
                        x: Math.min(e.clientX, window.innerWidth - 190),
                        y: Math.min(e.clientY, window.innerHeight - 130),
                        animKey: (prev?.animKey ?? 0) + 1,
                      }));
                    }}
                    title={`收纳文件夹「${cat.name}」（右键可重命名或删除文件夹）`}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-all',
                      categoryFilter === cat.id
                        ? 'bg-primary text-primary-foreground font-semibold shadow-2xs'
                        : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                    )}
                  >
                    <Folder className="size-3" />
                    <span>
                      {cat.name} ({count})
                    </span>
                  </button>
                );
              })}

              {categoryFolders.length > 0 && volumeCountByCategory.uncategorized > 0 && (
                <button
                  type="button"
                  data-testid="shelf-3d-category-uncategorized"
                  onClick={() => setCategoryFilter('__uncategorized__')}
                  className={cn(
                    'cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-all',
                    categoryFilter === '__uncategorized__'
                      ? 'bg-primary text-primary-foreground font-semibold shadow-2xs'
                      : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                  )}
                >
                  未归类 ({volumeCountByCategory.uncategorized})
                </button>
              )}

              {onCreateFolder &&
                (creatingCategory ? (
                  <div className="flex items-center gap-1 pl-1">
                    <Input
                      autoFocus
                      data-testid="shelf-3d-new-category-input"
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleCreateQuickCategory();
                        } else if (e.key === 'Escape') {
                          setCreatingCategory(false);
                        }
                      }}
                      placeholder="新文件夹名..."
                      className="h-6 w-28 px-2 text-xs"
                    />
                    <Button
                      type="button"
                      size="xs"
                      data-testid="shelf-3d-new-category-confirm"
                      onClick={handleCreateQuickCategory}
                    >
                      新建
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="shelf-3d-create-category-btn"
                    onClick={() => setCreatingCategory(true)}
                    title="新建分类收纳文件夹（用于归类和筛选多本书籍；新建多章书卷请点击右上角「导入书籍」）"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                  >
                    <FolderPlus className="size-3.5" />
                    <span className="hidden sm:inline">新建文件夹</span>
                  </button>
                ))}
            </div>

            {/* Format Filter Pills */}
            <div className="inline-flex items-center gap-0.5 rounded-xl border bg-card/85 p-1 text-[11px]">
              {(
                [
                  { id: 'all', label: '全格式' },
                  { id: 'md-mdx', label: 'MD/MDX' },
                  { id: 'pdf', label: 'PDF' },
                  { id: 'epub', label: 'EPUB' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFormatFilter(f.id)}
                  className={cn(
                    'cursor-pointer rounded-lg px-2.5 py-0.5 font-medium transition-colors',
                    formatFilter === f.id
                      ? 'bg-primary/14 font-semibold text-brand-ink'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Center Stage (supports continuous mouse-drag sliding across books & backdrop click step-back!) */}
      <div
        data-testid="shelf-3d-backdrop-area"
        data-dragging={isDraggingShelf ? 'true' : 'false'}
        onMouseDown={handleStageMouseDown}
        onDragStart={(e) => {
          // Prevent native HTML image/element ghost drag from hijacking smooth mouse-drag book scrubbing
          if (!e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
          }
        }}
        onClickCapture={(e) => {
          if (suppressClickAfterDragRef.current) {
            if (suppressClickTimerRef.current !== null) {
              window.clearTimeout(suppressClickTimerRef.current);
              suppressClickTimerRef.current = null;
            }
            suppressClickAfterDragRef.current = false;
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        className={cn(
          'relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center py-2',
          viewStage === 'shelf' &&
            activeVolume &&
            (isDraggingShelf
              ? 'cursor-grabbing [&_*]:!cursor-grabbing'
              : 'cursor-grab')
        )}
      >
        {!activeVolume ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-w-md flex-col items-center gap-3 rounded-2xl border bg-card px-8 py-10 text-center shadow-card"
          >
            <BookOpen className="size-9 text-primary" />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-foreground">
                {allVolumes.length === 0 ? '藏书阁暂无书卷' : '当前筛选条件下暂无匹配书卷'}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                点击右上角「导入书籍」或直接把 .md / .mdx / .pdf / .epub 拖入此处，即可生成立体精装书卷。
              </p>
            </div>
            {allVolumes.length === 0 ? (
              <Button
                type="button"
                onClick={() => onOpenBookImportModal(null, undefined, activeCategoryForImport)}
              >
                <BookPlus className="size-4" />
                <span>导入第一本书籍</span>
              </Button>
            ) : categoryFilter !== 'all' &&
              categoryFilter !== '__uncategorized__' &&
              formatFilter === 'all' &&
              !searchQuery ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    onOpenBookImportModal(null, undefined, activeCategoryForImport)
                  }
                >
                  <BookPlus className="size-4" />
                  <span>导入新书到此文件夹</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCategoryFilter('all')}
                >
                  返回全部藏书（右键任意书可移入此文件夹）
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setCategoryFilter('all');
                  setFormatFilter('all');
                  setSearchQuery('');
                }}
              >
                重置筛选条件
              </Button>
            )}
          </div>
        ) : viewStage === 'shelf' ? (
          /* ================= LEVEL 1: 3D BOOK SPINES + CENTER HARDCOVER VOLUME ================= */
          <div className="flex w-full flex-col items-center gap-4">
            <div
              data-testid="shelf-3d-book-track"
              style={
                dragOffsetPx
                  ? { transform: `translate3d(${dragOffsetPx}px, 0, 0)` }
                  : undefined
              }
              className={cn(
                'flex w-full items-end justify-center gap-3 sm:gap-5',
                isDraggingShelf
                  ? 'transition-none'
                  : 'transition-transform duration-250 ease-out'
              )}
            >
              {/* Left Flanking Upright Spines */}
              <div className="hidden items-end gap-[4px] md:flex">
                {leftSpines.map((vol) => (
                  <VolumeSpineButton
                    key={vol.volumeId}
                    volume={vol}
                    testId={`shelf-3d-spine-${vol.folderId || vol.chapters[0]?.id || vol.volumeId}`}
                    onClick={() => setFocusedVolumeId(vol.volumeId)}
                    onContextMenu={(e) => openBookContextMenu(e, vol)}
                  />
                ))}
              </div>

              {/* Center 3D Popped-Out Hardcover Volume Cover */}
              <div
                key={activeVolume.volumeId}
                onClick={(e) => e.stopPropagation()}
                className="dmplan-cover-morph relative mx-2 flex shrink-0 flex-col items-center sm:mx-5"
              >
                <div
                  role="button"
                  tabIndex={0}
                  data-testid="shelf-3d-center-cover"
                  onClick={() => handleOpenVolumeFromShelf(activeVolume)}
                  onContextMenu={(e) => openBookContextMenu(e, activeVolume)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenVolumeFromShelf(activeVolume);
                    }
                  }}
                  style={{ backgroundColor: activeTheme.coverPaperBg }}
                  className="dmplan-center-3d-book relative flex h-[320px] w-[236px] cursor-pointer flex-col justify-between rounded-[6px] border border-slate-200/90 p-4 text-slate-900 sm:h-[346px] sm:w-[254px] sm:p-5"
                >
                  {/* Upper Illustration / Cover Image Frame */}
                  <div
                    className="relative h-[190px] w-full overflow-hidden rounded-[4px] border sm:h-[206px]"
                    style={{ borderColor: `${activeTheme.coverFrameBorder}2e` }}
                  >
                    {activeVolumeCoverUrl ? (
                      <img
                        src={activeVolumeCoverUrl}
                        alt={activeVolume.title}
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ProceduralCoverArtwork
                        title={activeVolume.title}
                        accent={activeTheme.coverAccent}
                        badgeText={
                          activeVolume.kind === 'folder'
                            ? `${activeVolume.chapters.length} CHAPTERS`
                            : `${activeVolume.primaryFormat.toUpperCase()} BOOK`
                        }
                      />
                    )}
                  </div>

                  {/* Lower Book-Jacket Typography */}
                  <div className="flex flex-col items-start gap-1 pt-2 pr-7 text-left">
                    <span
                      className="font-mono text-[9.5px] font-bold tracking-[0.18em] uppercase"
                      style={{ color: activeTheme.coverAccent }}
                    >
                      {activeVolume.kind === 'folder'
                        ? 'SUBJECT VOLUME · 学科全卷'
                        : `${BOOK_FORMAT_META[activeVolume.primaryFormat].label} · 单本藏书`}
                    </span>
                    <h2 className="line-clamp-2 text-[18.5px] leading-snug font-extrabold tracking-tight text-slate-900">
                      {activeVolume.title}
                    </h2>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                      <span>{activeVolume.subtitle}</span>
                    </div>
                  </div>

                  {/* Floating Circular DMplan Mint-Emerald CTA Badge (OPEN / 翻阅) */}
                  <button
                    type="button"
                    data-no-shelf-drag="true"
                    data-testid="shelf-3d-open-spread-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenVolumeFromShelf(activeVolume);
                    }}
                    className="absolute -right-5 bottom-[58px] z-10 flex size-[52px] cursor-pointer flex-col items-center justify-center rounded-full bg-gradient-to-br from-[#14b886] to-[#0b8a64] text-white shadow-[0_10px_24px_rgba(18,173,127,0.38)] transition-transform duration-200 hover:scale-108 active:scale-95"
                    title="翻开书籍查看目录与章节"
                  >
                    <span className="font-mono text-[8.5px] font-bold tracking-widest uppercase opacity-95">
                      OPEN
                    </span>
                    <span className="text-[11px] font-bold">翻阅</span>
                  </button>
                </div>
              </div>

              {/* Right Flanking Upright Spines */}
              <div className="hidden items-end gap-[4px] md:flex">
                {rightSpines.map((vol) => (
                  <VolumeSpineButton
                    key={vol.volumeId}
                    volume={vol}
                    testId={`shelf-3d-spine-${vol.folderId || vol.chapters[0]?.id || vol.volumeId}`}
                    onClick={() => setFocusedVolumeId(vol.volumeId)}
                    onContextMenu={(e) => openBookContextMenu(e, vol)}
                  />
                ))}
              </div>
            </div>

            {/* Pedestal Caption Under Center Book */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex flex-col items-center gap-1 text-center"
            >
              <h3 className="max-w-[460px] truncate text-lg font-extrabold tracking-wide text-foreground">
                {activeVolume.title}
              </h3>
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-brand-ink">
                <span>{activeVolume.subtitle}</span>
                <span>·</span>
                <span>
                  总精读进度 {activeVolume.doneSections}/{Math.max(1, activeVolume.totalSections)} 节 (
                  {activeVolume.progressPct}%)
                </span>
              </div>
              {activeVolume.lastActiveDoc && (
                <div className="mt-1 flex items-center gap-2">
                  <Button
                    type="button"
                    variant="soft"
                    size="xs"
                    data-no-shelf-drag="true"
                    data-testid="shelf-3d-quick-read-btn"
                    onClick={() =>
                      onSelectAndOpenBook(activeVolume.lastActiveDoc!.id)
                    }
                  >
                    <BookOpen className="size-3.5" />
                    <span>
                      直接续读：{activeVolume.lastActiveDoc.title}
                    </span>
                  </Button>
                </div>
              )}
            </div>
          </div>
        ) : viewStage === 'book-toc' ? (
          /* ================= LEVEL 2: TWO-PAGE BOOK CHAPTER DIRECTORY SPREAD ================= */
          <div className="flex w-full items-center justify-center gap-4">
            {/* Subtle Far-Left Flanking Spines (clicking backdrop around book closes back to shelf) */}
            <div className="hidden items-end gap-[4px] opacity-80 xl:flex">
              {leftSpines.slice(-2).map((vol) => (
                <VolumeSpineButton
                  key={vol.volumeId}
                  volume={vol}
                  testId={`shelf-3d-flank-left-${vol.volumeId}`}
                  onClick={() => {
                    setFocusedVolumeId(vol.volumeId);
                    setTocPageIndex(0);
                    if (vol.kind === 'standalone' && vol.chapters.length === 1) {
                      setActiveChapterDocId(vol.chapters[0].id);
                      setViewStage('chapter-detail');
                    } else {
                      setViewStage('book-toc');
                    }
                  }}
                />
              ))}
            </div>

            {/* Open Two-Page Book Chapter Directory Card */}
            <div
              data-testid="shelf-3d-book-toc-spread"
              onClick={(e) => e.stopPropagation()}
              className="dmplan-book-spread relative flex max-h-[calc(100vh-268px)] min-h-[400px] w-full max-w-[960px] flex-col justify-between overflow-hidden rounded-2xl border bg-card text-card-foreground"
            >
              {/* Animated Front-Cover Leaf Swing Overlay on Initial Flip-Open */}
              <div
                aria-hidden="true"
                style={{ background: activeTheme.spineBg }}
                className="dmplan-cover-swing-overlay absolute inset-y-0 left-0 z-20 hidden w-1/2 rounded-l-2xl md:block"
              />

              {/* Center Book Spine Gutter Shadow */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-1/2 z-10 hidden w-8 -translate-x-1/2 bg-gradient-to-r from-transparent via-slate-900/[0.06] to-transparent md:block dark:via-black/35"
              />

              {/* Top Full-Book Summary & Progress Header across Both Pages */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-b bg-subtle/65 px-6 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden="true"
                    style={{ background: activeTheme.spineBg }}
                    className="h-8 w-2.5 shrink-0 rounded-xs shadow-2xs"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-lg font-extrabold tracking-tight text-foreground">
                        《{activeVolume.title}》全书目录
                      </h2>
                      <Badge variant="soft" className="tabular-nums">
                        共 {activeVolume.chapters.length} 章
                      </Badge>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
                      <span>
                        全书精读进度：{activeVolume.doneSections}/
                        {Math.max(1, activeVolume.totalSections)} 节 ({activeVolume.progressPct}%)
                      </span>
                      <div className="w-28">
                        <Progress value={activeVolume.progressPct} className="h-1.5" />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Spine Palette & Cover Customizer for Folder Book */}
                  <div className="hidden items-center gap-1 sm:flex">
                    <Palette className="mr-0.5 size-3.5 text-muted-foreground" />
                    {SPINE_THEME_KEYS.map((key) => {
                      const palette = BOOK_SPINE_THEMES[key];
                      const selected = activeTheme.key === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleUpdateVolumeAppearance({ spineColor: key })}
                          title={`书脊配色：${palette.label}`}
                          style={{ background: palette.badgeBg }}
                          className={cn(
                            'size-3.5 cursor-pointer rounded-full border border-white/60 transition-transform hover:scale-115',
                            selected && 'ring-2 ring-primary ring-offset-1'
                          )}
                        />
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => coverUploadInputRef.current?.click()}
                      className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-md border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      <ImagePlus className="size-3" />
                      <span>换封面</span>
                    </button>
                    <input
                      ref={coverUploadInputRef}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={handleUploadCustomCover}
                    />
                  </div>

                  {activeVolume.lastActiveDoc && (
                    <Button
                      type="button"
                      size="xs"
                      onClick={() =>
                        onSelectAndOpenBook(
                          activeVolume.lastActiveDoc!.id,
                          activeVolume.lastActiveDoc!.lastSectionId ||
                            activeVolume.lastActiveDoc!.sections[0]?.id
                        )
                      }
                    >
                      <BookOpen className="size-3.5" />
                      <span>一键续读</span>
                    </Button>
                  )}
                </div>
              </div>

              {/* Left & Right Pages Listing Chapters (with 3D Sheet-Turn Animation on Pagination) */}
              <div
                key={`toc-sheet-${safeTocPage}-${sheetAnimKey}`}
                className={cn(
                  'relative z-10 grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 md:grid-cols-2 md:gap-8 sm:px-7 sm:py-5',
                  sheetTurnAnim === 'next' && 'dmplan-sheet-turn-next',
                  sheetTurnAnim === 'prev' && 'dmplan-sheet-turn-prev'
                )}
              >
                {activeVolume.chapters.length === 0 ? (
                  <div className="col-span-full flex flex-col items-center justify-center gap-3 py-10 text-center">
                    <p className="text-sm text-muted-foreground">
                      《{activeVolume.title}》当前还没有导入章节文档
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => onOpenBookImportModal(activeVolume.folderId)}
                    >
                      <BookPlus className="size-4" />
                      <span>导入章节到此书卷</span>
                    </Button>
                  </div>
                ) : (
                  <>
                    {/* LEFT PAGE: Chapters 1..5 of current spread */}
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between px-1 text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                        <span>
                          目录左页（第 {spreadStartIdx + 1}–
                          {spreadStartIdx + leftPageChapters.length} 章）
                        </span>
                        <span>点击某章翻看详情</span>
                      </div>
                      {leftPageChapters.map((ch, i) =>
                        renderTocChapterRow(ch, spreadStartIdx + i)
                      )}
                    </div>

                    {/* RIGHT PAGE: Chapters 6..10 of current spread (or Book Cover / Import Prompt if <=5 chapters) */}
                    <div className="flex flex-col gap-2">
                      {rightPageChapters.length > 0 ? (
                        <>
                          <div className="flex items-center justify-between px-1 text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                            <span>
                              目录右页（第 {spreadStartIdx + 6}–
                              {spreadStartIdx + 5 + rightPageChapters.length} 章）
                            </span>
                            <span>直达可进正文</span>
                          </div>
                          {rightPageChapters.map((ch, i) =>
                            renderTocChapterRow(ch, spreadStartIdx + 5 + i)
                          )}
                        </>
                      ) : (
                        <div className="flex h-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-subtle/45 p-5 text-center">
                          <div className="h-[156px] w-[124px] overflow-hidden rounded-md border bg-card shadow-sm">
                            {activeVolumeCoverUrl ? (
                              <img
                                src={activeVolumeCoverUrl}
                                alt={activeVolume.title}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <ProceduralCoverArtwork
                                title={activeVolume.title}
                                accent={activeTheme.coverAccent}
                                badgeText={`${activeVolume.chapters.length} CHAPTERS`}
                              />
                            )}
                          </div>
                          <div className="space-y-1">
                            <p className="text-xs font-semibold text-foreground">
                              《{activeVolume.title}》共收录 {activeVolume.chapters.length} 章
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              点击左侧任一章节翻页查看小节，或点击下方按钮继续添入新章节
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => onOpenBookImportModal(activeVolume.folderId)}
                          >
                            <BookPlus className="size-3.5 text-primary" />
                            <span>追加导入新章节</span>
                          </Button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Bottom Spread Footer: TOC Page Flipper + Outside-Click Hint */}
              <div className="relative z-10 flex items-center justify-between border-t bg-subtle/45 px-6 py-2.5 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span>点击书页外空白处可合上书本</span>
                  {activeVolume.kind === 'folder' &&
                    activeVolume.folderId &&
                    onDeleteFolder && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetFId = activeVolume.folderId!;
                          setViewStage('shelf');
                          onDeleteFolder(targetFId);
                        }}
                        className="ml-2 cursor-pointer text-[11px] text-muted-foreground/80 hover:text-destructive"
                      >
                        解散书卷文件夹
                      </button>
                    )}
                </div>

                {totalTocPages > 1 ? (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-testid="shelf-toc-prev-page-btn"
                      disabled={safeTocPage <= 0}
                      onClick={() => stepTocPage(-1)}
                    >
                      <ChevronLeft className="size-3.5" />
                      <span>上一页目录</span>
                    </Button>
                    <span
                      data-testid="shelf-toc-page-indicator"
                      className="font-mono font-semibold text-foreground tabular-nums"
                    >
                      {safeTocPage + 1} / {totalTocPages} 页
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-testid="shelf-toc-next-page-btn"
                      disabled={safeTocPage >= totalTocPages - 1}
                      onClick={() => stepTocPage(1)}
                    >
                      <span>下一页目录</span>
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                ) : (
                  <span className="font-mono text-[11px] tabular-nums">
                    第 1 / 1 页
                  </span>
                )}
              </div>
            </div>

            {/* Subtle Far-Right Flanking Spines */}
            <div className="hidden items-end gap-[4px] opacity-80 xl:flex">
              {rightSpines.slice(0, 2).map((vol) => (
                <VolumeSpineButton
                  key={vol.volumeId}
                  volume={vol}
                  testId={`shelf-3d-flank-right-${vol.volumeId}`}
                  onClick={() => {
                    setFocusedVolumeId(vol.volumeId);
                    setTocPageIndex(0);
                    if (vol.kind === 'standalone' && vol.chapters.length === 1) {
                      setActiveChapterDocId(vol.chapters[0].id);
                      setViewStage('chapter-detail');
                    } else {
                      setViewStage('book-toc');
                    }
                  }}
                />
              ))}
            </div>
          </div>
        ) : (
          /* ================= LEVEL 3: SPECIFIC CHAPTER TWO-PAGE DETAIL SPREAD ================= */
          activeChapterDoc && (
            <div className="flex w-full items-center justify-center gap-4">
              {/* Subtle Far-Left Flanking Spines */}
              <div className="hidden items-end gap-[4px] opacity-80 xl:flex">
                {leftSpines.slice(-2).map((vol) => (
                  <VolumeSpineButton
                    key={vol.volumeId}
                    volume={vol}
                    testId={`shelf-3d-detail-flank-left-${vol.volumeId}`}
                    onClick={() => {
                      setFocusedVolumeId(vol.volumeId);
                      setTocPageIndex(0);
                      setViewStage(
                        vol.kind === 'standalone' && vol.chapters.length === 1
                          ? 'chapter-detail'
                          : 'book-toc'
                      );
                    }}
                  />
                ))}
              </div>

              <div
                key={`detail-sheet-${activeChapterDoc.id}-${sheetAnimKey}`}
                data-testid="shelf-3d-open-spread"
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  'relative grid max-h-[calc(100vh-268px)] w-full max-w-[940px] grid-cols-1 overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-float md:grid-cols-2',
                  sheetTurnAnim === 'next'
                    ? 'dmplan-sheet-turn-next'
                    : sheetTurnAnim === 'prev'
                    ? 'dmplan-sheet-turn-prev'
                    : 'dmplan-book-spread'
                )}
              >
                {/* Center Book Spine Gutter Shadow */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-1/2 z-10 hidden w-8 -translate-x-1/2 bg-gradient-to-r from-transparent via-slate-900/[0.06] to-transparent md:block dark:via-black/35"
                />

                {/* LEFT PAGE: Chapter Progress, Sub-section Quick-Jump & Primary Read Action */}
                <div className="flex min-h-0 flex-col justify-between gap-3.5 overflow-y-auto p-6 sm:p-7">
                  <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {activeVolume.kind === 'folder' && (
                          <button
                            type="button"
                            data-testid="shelf-detail-back-toc-inline-btn"
                            onClick={() => {
                              triggerSheetTurn('prev');
                              setViewStage('book-toc');
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-brand-ink transition-colors hover:bg-primary/18"
                          >
                            <ArrowLeft className="size-3" />
                            <span>{activeVolume.title}</span>
                          </button>
                        )}
                        <span
                          className={cn(
                            'inline-flex items-center rounded border px-2 py-0.5 font-mono text-[10.5px] font-bold',
                            BOOK_FORMAT_META[inferBookFormat(activeChapterDoc)].badgeClass
                          )}
                        >
                          {BOOK_FORMAT_META[inferBookFormat(activeChapterDoc)].label}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-testid="shelf-3d-edit-chapter-btn"
                          onClick={() => openChapterEditModal(activeChapterDoc)}
                          title="编辑本章节标题、所属书籍(书卷)或收纳文件夹"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-primary/25 bg-primary/8 px-2 py-0.5 text-xs font-semibold text-brand-ink transition-colors hover:bg-primary/15"
                        >
                          <Pencil className="size-3" />
                          <span>编辑章节</span>
                        </button>

                        {onDeleteDocument && (
                          <button
                            type="button"
                            data-testid="shelf-3d-delete-chapter-btn"
                            onClick={() => {
                              const targetId = activeChapterDoc.id;
                              handleStepBackOutsideClick();
                              onDeleteDocument(targetId);
                            }}
                            title="删除本章节文档"
                            className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" />
                            <span>删除</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <h2 className="text-xl leading-snug font-extrabold tracking-tight text-foreground sm:text-2xl">
                        {activeChapterDoc.title}
                      </h2>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {activeChapterDoc.author ? `作者：${activeChapterDoc.author} · ` : ''}
                        共 {activeChapterDoc.sections.length} 个小节 ·{' '}
                        {activeChapterDoc.sections.reduce(
                          (acc, s) => acc + (s.highlights?.length || 0),
                          0
                        )}{' '}
                        处高光批注
                      </p>
                    </div>

                    {/* Chapter Reading Progress */}
                    {(() => {
                      const chDone = activeChapterDoc.sections.filter((s) => s.completed).length;
                      const chTotal = Math.max(1, activeChapterDoc.sections.length);
                      const chPct = Math.round((chDone / chTotal) * 100);
                      return (
                        <div className="space-y-1.5 rounded-xl border bg-subtle/75 p-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold">
                              本章精读进度：{chDone} / {chTotal} 节
                            </span>
                            <span className="font-mono font-bold text-primary">
                              {chPct}%
                            </span>
                          </div>
                          <Progress value={chPct} />
                        </div>
                      );
                    })()}

                    {/* Folder Mover & Standalone Spine Customizer */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {onMoveDocumentToFolder && (
                        <NativeSelect
                          aria-label="归属书籍（书卷）"
                          data-testid="shelf-detail-volume-select"
                          value={getDocFolderId(activeChapterDoc) || '__unfiled__'}
                          onChange={(e) => {
                            const nextVolId =
                              e.target.value === '__unfiled__' ? null : e.target.value;
                            onMoveDocumentToFolder(activeChapterDoc.id, nextVolId);
                            if (nextVolId) {
                              setFocusedVolumeId(`vol_folder_${nextVolId}`);
                            } else {
                              setFocusedVolumeId(`vol_doc_${activeChapterDoc.id}`);
                              setViewStage('chapter-detail');
                            }
                          }}
                          className="h-7 w-auto min-w-[144px] text-xs"
                        >
                          <NativeSelectOption value="__unfiled__">
                            📕 独立单本藏书
                          </NativeSelectOption>
                          {volumeFolders.map((f) => (
                            <NativeSelectOption key={f.id} value={f.id}>
                              📘 书卷：《{f.name}》
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      )}

                      {activeVolume.kind === 'standalone' && (
                        <div className="flex items-center gap-1">
                          {SPINE_THEME_KEYS.map((key) => {
                            const palette = BOOK_SPINE_THEMES[key];
                            const selected = activeTheme.key === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() =>
                                  handleUpdateVolumeAppearance({ spineColor: key })
                                }
                                title={`书脊配色：${palette.label}`}
                                style={{ background: palette.badgeBg }}
                                className={cn(
                                  'size-3.5 cursor-pointer rounded-full border border-white/60 transition-transform hover:scale-115',
                                  selected && 'ring-2 ring-primary ring-offset-1'
                                )}
                              />
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => {
                              coverUploadTargetVolIdRef.current = activeVolume.volumeId;
                              coverUploadInputRef.current?.click();
                            }}
                            className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <ImagePlus className="size-3" />
                            <span>换封面</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Scrollable Sub-sections Quick-Jump (overscroll-contain + data-allow-inner-scroll) */}
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                        本章小节速跳（点击任一节直接展开双栏精读）
                      </span>
                      <div
                        data-allow-inner-scroll="true"
                        className="flex max-h-[152px] flex-col gap-1 overflow-y-auto overscroll-contain rounded-xl border bg-subtle/45 p-2"
                      >
                        {(() => {
                          const hasSubLevels = activeChapterDoc.sections.some(
                            (s) => s.level >= 3
                          );
                          const isPdfDoc = inferBookFormat(activeChapterDoc) === 'pdf';
                          return activeChapterDoc.sections.map((sec, idx) => {
                            const isSubSection = hasSubLevels && sec.level >= 3;
                            const pdfPage = isPdfDoc
                              ? extractPdfPageMarker(sec.content)
                              : null;
                            return (
                              <button
                                key={sec.id}
                                type="button"
                                onClick={() =>
                                  onSelectAndOpenBook(activeChapterDoc.id, sec.id)
                                }
                                className={cn(
                                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-primary/10',
                                  isSubSection
                                    ? 'pl-6 text-foreground/80'
                                    : hasSubLevels && 'font-semibold text-foreground',
                                  sec.id === activeChapterDoc.lastSectionId &&
                                    'bg-primary/12 font-semibold text-brand-ink'
                                )}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  {sec.completed ? (
                                    <CheckCircle2 className="size-3.5 shrink-0 text-primary" />
                                  ) : (
                                    <Circle
                                      className={cn(
                                        'shrink-0 text-muted-foreground/60',
                                        isSubSection ? 'size-3' : 'size-3.5'
                                      )}
                                    />
                                  )}
                                  <span className="truncate">
                                    {hasSubLevels ? sec.heading : `${idx + 1}. ${sec.heading}`}
                                  </span>
                                </span>
                                <span className="flex shrink-0 items-center gap-1.5">
                                  {pdfPage !== null && (
                                    <span className="font-mono text-[10.5px] text-muted-foreground/75 tabular-nums">
                                      P.{pdfPage}
                                    </span>
                                  )}
                                  {sec.id === activeChapterDoc.lastSectionId && (
                                    <Badge variant="soft" className="h-4 px-1.5 text-[10px]">
                                      上次读到
                                    </Badge>
                                  )}
                                </span>
                              </button>
                            );
                          });
                        })()}
                      </div>
                    </div>
                  </div>

                  {/* Primary Enter Reading Action */}
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <Button
                      type="button"
                      data-testid="shelf-3d-enter-reader-btn"
                      onClick={() => onSelectAndOpenBook(activeChapterDoc.id)}
                      className="flex-1"
                    >
                      <BookOpen className="size-4" />
                      <span>继续沉浸精读与随书笔记</span>
                    </Button>

                    {onStartPassageSession && activeChapterHasReviewCards && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          onStartPassageSession(activeChapterDoc.deckId, 'passage')
                        }
                      >
                        <Play className="size-3.5" fill="currentColor" />
                        <span>精读复习</span>
                      </Button>
                    )}
                  </div>
                </div>

                {/* RIGHT PAGE: Clean Portrait Book Cover Showcase + Chapter Summary Note Preview */}
                <div className="flex min-h-0 flex-col justify-between gap-4 border-t bg-subtle/35 p-6 sm:p-7 md:border-t-0">
                  <div className="relative mx-auto flex h-[228px] w-[174px] items-center justify-center overflow-hidden rounded-xl border bg-card shadow-md sm:h-[248px] sm:w-[190px]">
                    {activeChapterCoverUrl ? (
                      <img
                        src={activeChapterCoverUrl}
                        alt={activeChapterDoc.title}
                        className="h-full w-full object-cover object-top"
                      />
                    ) : (
                      <ProceduralCoverArtwork
                        title={activeVolume.title}
                        accent={activeTheme.coverAccent}
                        badgeText={BOOK_FORMAT_META[inferBookFormat(activeChapterDoc)].label}
                      />
                    )}
                  </div>

                  <div className="rounded-xl border bg-card p-3.5 text-xs leading-relaxed shadow-2xs">
                    <div className="mb-1 flex items-center justify-between gap-1.5 font-bold text-foreground">
                      <span className="flex items-center gap-1.5">
                        <Sparkles className="size-3.5 text-primary" />
                        <span>本章导读与随书笔记概览</span>
                      </span>
                      <span className="text-[10.5px] font-normal text-muted-foreground">
                        点窗外空白退回上一层
                      </span>
                    </div>
                    <p className="line-clamp-3 text-muted-foreground">
                      {buildCleanDocumentSummaryPreview(activeChapterDoc)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Subtle Far-Right Flanking Spines */}
              <div className="hidden items-end gap-[4px] opacity-80 xl:flex">
                {rightSpines.slice(0, 2).map((vol) => (
                  <VolumeSpineButton
                    key={vol.volumeId}
                    volume={vol}
                    testId={`shelf-3d-detail-flank-right-${vol.volumeId}`}
                    onClick={() => {
                      setFocusedVolumeId(vol.volumeId);
                      setTocPageIndex(0);
                      setViewStage(
                        vol.kind === 'standalone' && vol.chapters.length === 1
                          ? 'chapter-detail'
                          : 'book-toc'
                      );
                    }}
                  />
                ))}
              </div>
            </div>
          )
        )}
      </div>

      {/* Bottom Gallery Footer (stopPropagation so footer controls don't trigger outside-click close) */}
      <footer
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 flex shrink-0 items-center justify-between border-t pt-2.5 text-xs text-muted-foreground"
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="shelf-3d-prev-btn"
            disabled={focusedIndex <= 0 || viewStage !== 'shelf'}
            onClick={() => stepFocusVolume(-1)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border bg-card text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
            title="上一本书卷 (←)"
          >
            <ArrowLeft className="size-3.5" />
          </button>
          <button
            type="button"
            data-testid="shelf-3d-next-btn"
            disabled={
              focusedIndex < 0 ||
              focusedIndex >= filteredVolumes.length - 1 ||
              viewStage !== 'shelf'
            }
            onClick={() => stepFocusVolume(1)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border bg-card text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
            title="下一本书卷 (→)"
          >
            <ArrowRight className="size-3.5" />
          </button>
          <span className="ml-1 hidden sm:inline">
            {viewStage === 'shelf'
              ? '滚轮、拖拽或 ← / → 切换书籍 · 点击翻阅 · 右键书籍可编辑或归入文件夹'
              : viewStage === 'book-toc'
              ? '点击章节翻入本章详情 · 点击书页外空白处合上书本'
              : '点击小节直达双栏精读 · 点击「编辑章节」可换书卷 · 点击空白退回上一层'}
          </span>
        </div>

        <div className="font-mono font-semibold text-brand-ink tabular-nums">
          {filteredVolumes.length > 0
            ? `${focusedIndex + 1} / ${filteredVolumes.length} 卷`
            : '0 / 0'}
        </div>
      </footer>

      {/* ================= SPRING-ANIMATED 3D BOOK RIGHT-CLICK CONTEXT MENU ================= */}
      {bookCtxMenu && ctxTargetVolume && (
        <div
          key={`book-ctx-${bookCtxMenu.animKey}`}
          role="menu"
          data-testid="shelf-3d-book-context-menu"
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          style={
            {
              position: 'fixed',
              left: `${bookCtxMenu.x}px`,
              top: `${bookCtxMenu.y}px`,
              '--ctx-origin': bookCtxMenu.origin,
            } as React.CSSProperties
          }
          className="dmplan-context-menu-pop z-50 flex w-[244px] flex-col gap-1 rounded-xl border border-border/90 bg-popover/96 p-1.5 text-xs text-popover-foreground shadow-float backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-2 border-b px-2.5 pt-1 pb-1.5">
            <span className="truncate font-bold text-foreground">
              {ctxTargetVolume.title}
            </span>
            <span
              className={cn(
                'shrink-0 rounded border px-1.5 py-px font-mono text-[9.5px] font-bold',
                BOOK_FORMAT_META[ctxTargetVolume.primaryFormat].badgeClass
              )}
            >
              {ctxTargetVolume.kind === 'folder'
                ? `${ctxTargetVolume.chapters.length}章`
                : BOOK_FORMAT_META[ctxTargetVolume.primaryFormat].label}
            </span>
          </div>

          <button
            type="button"
            role="menuitem"
            data-testid="shelf-ctx-open-btn"
            onClick={() => {
              const target = ctxTargetVolume;
              setBookCtxMenu(null);
              handleOpenVolumeFromShelf(target);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium transition-colors hover:bg-primary/12 hover:text-brand-ink"
          >
            <BookOpen className="size-3.5 text-primary" />
            <span>
              {ctxTargetVolume.kind === 'folder' ? '翻开全书章节目录' : '翻开书籍详情与阅读'}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="shelf-ctx-edit-btn"
            onClick={() => openBookVolumeEditDialog(ctxTargetVolume)}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium transition-colors hover:bg-primary/12 hover:text-brand-ink"
          >
            <Pencil className="size-3.5 text-primary" />
            <span>编辑书籍信息...</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              coverUploadTargetVolIdRef.current = ctxTargetVolume.volumeId;
              setBookCtxMenu(null);
              coverUploadInputRef.current?.click();
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium transition-colors hover:bg-muted"
          >
            <ImagePlus className="size-3.5 text-muted-foreground" />
            <span>更换自定义封面图片...</span>
          </button>

          {/* Inline Category Folder Assignment */}
          <div className="my-0.5 flex flex-col gap-1 border-y px-2 py-1.5">
            <div className="flex items-center justify-between text-[10.5px] font-semibold text-muted-foreground">
              <span>归入收纳文件夹</span>
              {onCreateFolder && (
                <button
                  type="button"
                  onClick={() => setCtxNewCategoryOpen((v) => !v)}
                  className="cursor-pointer text-primary hover:underline"
                >
                  + 新建
                </button>
              )}
            </div>

            {ctxNewCategoryOpen && (
              <div className="flex items-center gap-1">
                <Input
                  autoFocus
                  value={ctxNewCategoryDraft}
                  onChange={(e) => setCtxNewCategoryDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const t = ctxNewCategoryDraft.trim();
                      if (!t || !onCreateFolder) return;
                      const createdId = onCreateFolder(t, 'category', null);
                      if (typeof createdId === 'string' && createdId) {
                        applyVolumePatch(ctxTargetVolume, { categoryId: createdId });
                      }
                      setCtxNewCategoryDraft('');
                      setCtxNewCategoryOpen(false);
                      setBookCtxMenu(null);
                    }
                  }}
                  placeholder="新文件夹名..."
                  className="h-6 flex-1 px-1.5 text-[11px]"
                />
                <Button
                  type="button"
                  size="xs"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => {
                    const t = ctxNewCategoryDraft.trim();
                    if (!t || !onCreateFolder) return;
                    const createdId = onCreateFolder(t, 'category', null);
                    if (typeof createdId === 'string' && createdId) {
                      applyVolumePatch(ctxTargetVolume, { categoryId: createdId });
                    }
                    setCtxNewCategoryDraft('');
                    setCtxNewCategoryOpen(false);
                    setBookCtxMenu(null);
                  }}
                >
                  确定
                </Button>
              </div>
            )}

            <div className="flex max-h-[84px] flex-wrap gap-1 overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  applyVolumePatch(ctxTargetVolume, { categoryId: null });
                  setBookCtxMenu(null);
                }}
                className={cn(
                  'cursor-pointer rounded-md border px-2 py-0.5 text-[11px] transition-colors',
                  ctxTargetVolume.categoryId === null
                    ? 'border-primary/45 bg-primary/14 font-semibold text-brand-ink'
                    : 'bg-subtle/60 text-muted-foreground hover:text-foreground'
                )}
              >
                未归类
              </button>
              {categoryFolders.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  data-testid={`shelf-ctx-move-cat-${cat.id}`}
                  onClick={() => {
                    applyVolumePatch(ctxTargetVolume, { categoryId: cat.id });
                    setBookCtxMenu(null);
                  }}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors',
                    ctxTargetVolume.categoryId === cat.id
                      ? 'border-primary/45 bg-primary/14 font-semibold text-brand-ink'
                      : 'bg-subtle/60 text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Folder className="size-2.5" />
                  <span className="max-w-[96px] truncate">{cat.name}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Quick 8-color Spine Theme Dots */}
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[10.5px] font-semibold text-muted-foreground">
              书脊配色
            </span>
            <div className="flex items-center gap-1">
              {SPINE_THEME_KEYS.map((key) => {
                const palette = BOOK_SPINE_THEMES[key];
                const curTheme = resolveBookSpineTheme({
                  id: ctxTargetVolume.volumeId,
                  title: ctxTargetVolume.title,
                  spineColor: ctxTargetVolume.spineColor,
                });
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      handleUpdateVolumeAppearance({ spineColor: key }, ctxTargetVolume)
                    }
                    title={palette.label}
                    style={{ background: palette.badgeBg }}
                    className={cn(
                      'size-3.5 cursor-pointer rounded-full border border-white/60 transition-transform hover:scale-115',
                      curTheme.key === key && 'ring-2 ring-primary ring-offset-1'
                    )}
                  />
                );
              })}
            </div>
          </div>

          {/* Delete Book / Volume with inline confirmation */}
          {(onDeleteDocument || onDeleteFolder) &&
            (ctxConfirmDelete ? (
              <div className="flex items-center justify-between gap-1.5 rounded-lg bg-destructive/10 px-2.5 py-1.5">
                <span className="text-[11px] font-semibold text-destructive">
                  确认移除此书？
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCtxConfirmDelete(false)}
                    className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-background"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    data-testid="shelf-ctx-delete-confirm-btn"
                    onClick={() => handleDeleteVolumeOrBook(ctxTargetVolume)}
                    className="cursor-pointer rounded bg-destructive px-2 py-0.5 text-[11px] font-bold text-white"
                  >
                    确认移除
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                role="menuitem"
                data-testid="shelf-ctx-delete-btn"
                onClick={() => setCtxConfirmDelete(true)}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-destructive transition-colors hover:bg-destructive/10"
              >
                <Trash2 className="size-3.5" />
                <span>移除此书籍</span>
              </button>
            ))}
        </div>
      )}

      {/* ================= CATEGORY FOLDER PILL RIGHT-CLICK MENU ================= */}
      {catCtxMenu && (
        <div
          key={`cat-ctx-${catCtxMenu.animKey}`}
          role="menu"
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          style={{
            position: 'fixed',
            left: `${catCtxMenu.x}px`,
            top: `${catCtxMenu.y}px`,
          }}
          className="dmplan-context-menu-pop z-50 flex w-[182px] flex-col gap-0.5 rounded-xl border bg-popover/96 p-1.5 text-xs text-popover-foreground shadow-float backdrop-blur-md"
        >
          <button
            type="button"
            onClick={() => {
              const target = categoryFolders.find((c) => c.id === catCtxMenu.categoryId);
              if (target) {
                setRenamingCategoryId(target.id);
                setRenameCategoryDraft(target.name);
              }
              setCatCtxMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium hover:bg-muted"
          >
            <Pencil className="size-3.5 text-primary" />
            <span>重命名文件夹</span>
          </button>
          {onDeleteFolder && (
            <button
              type="button"
              onClick={() => {
                const delId = catCtxMenu.categoryId;
                setCatCtxMenu(null);
                if (categoryFilter === delId) setCategoryFilter('all');
                onDeleteFolder(delId);
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="size-3.5" />
              <span>删除文件夹（保留书籍）</span>
            </button>
          )}
        </div>
      )}

      {/* ================= BOOK VOLUME EDIT DIALOG ================= */}
      <Dialog
        open={Boolean(editingTargetVolume)}
        onOpenChange={(open) => {
          if (!open) setEditingVolumeId(null);
        }}
      >
        <DialogContent
          data-testid="shelf-book-edit-dialog"
          onClick={(e) => e.stopPropagation()}
          className="max-w-[460px] gap-4"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <Pencil className="size-4 text-primary" />
              <span>编辑书籍信息</span>
            </DialogTitle>
            <DialogDescription>
              修改书名、作者、所属收纳文件夹，或个性化定制 3D 书脊配色与封面图片。
            </DialogDescription>
          </DialogHeader>

          {editingTargetVolume && (
            <div className="flex flex-col gap-3.5">
              <Field className="gap-1.5">
                <FieldLabel htmlFor="shelf-edit-book-title">书籍名称</FieldLabel>
                <Input
                  id="shelf-edit-book-title"
                  data-testid="shelf-book-edit-title-input"
                  value={editBookTitle}
                  onChange={(e) => setEditBookTitle(e.target.value)}
                  placeholder="输入书籍名称"
                />
              </Field>

              <Field className="gap-1.5">
                <FieldLabel htmlFor="shelf-edit-book-author">作者 / 编者（可选）</FieldLabel>
                <Input
                  id="shelf-edit-book-author"
                  data-testid="shelf-book-edit-author-input"
                  value={editBookAuthor}
                  onChange={(e) => setEditBookAuthor(e.target.value)}
                  placeholder="如：斋藤康毅 / Stephen Prata"
                />
              </Field>

              <Field className="gap-1.5">
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor="shelf-edit-book-cat">所属收纳文件夹</FieldLabel>
                  {onCreateFolder && (
                    <button
                      type="button"
                      onClick={() => setEditBookNewCatOpen((v) => !v)}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      <FolderPlus className="size-3" />
                      <span>新建文件夹</span>
                    </button>
                  )}
                </div>

                {editBookNewCatOpen ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={editBookNewCatDraft}
                      onChange={(e) => setEditBookNewCatDraft(e.target.value)}
                      placeholder="输入新收纳文件夹名..."
                      className="h-8 text-xs"
                    />
                    <Button
                      type="button"
                      size="xs"
                      onClick={() => {
                        const t = editBookNewCatDraft.trim();
                        if (!t || !onCreateFolder) return;
                        const id = onCreateFolder(t, 'category', null);
                        if (typeof id === 'string' && id) {
                          setEditBookCategoryId(id);
                        }
                        setEditBookNewCatDraft('');
                        setEditBookNewCatOpen(false);
                      }}
                    >
                      确定
                    </Button>
                  </div>
                ) : (
                  <NativeSelect
                    id="shelf-edit-book-cat"
                    data-testid="shelf-book-edit-category-select"
                    value={editBookCategoryId}
                    onChange={(e) => setEditBookCategoryId(e.target.value)}
                  >
                    <NativeSelectOption value="__uncategorized__">
                      未分类（陈列于全部藏书）
                    </NativeSelectOption>
                    {categoryFolders.map((cat) => (
                      <NativeSelectOption key={cat.id} value={cat.id}>
                        📁 {cat.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </Field>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-subtle/45 p-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-muted-foreground">
                    书脊配色：
                  </span>
                  {SPINE_THEME_KEYS.map((key) => {
                    const palette = BOOK_SPINE_THEMES[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setEditBookSpine(key)}
                        title={palette.label}
                        style={{ background: palette.badgeBg }}
                        className={cn(
                          'size-4 cursor-pointer rounded-full border border-white/60 transition-transform hover:scale-115',
                          editBookSpine === key && 'ring-2 ring-primary ring-offset-1'
                        )}
                      />
                    );
                  })}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    coverUploadTargetVolIdRef.current = editingTargetVolume.volumeId;
                    coverUploadInputRef.current?.click();
                  }}
                >
                  <ImagePlus className="size-3.5" />
                  <span>上传封面图</span>
                </Button>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditingVolumeId(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              data-testid="shelf-book-edit-save-btn"
              onClick={() => {
                if (!editingTargetVolume) return;
                applyVolumePatch(editingTargetVolume, {
                  title: editBookTitle.trim() || editingTargetVolume.title,
                  author: editBookAuthor.trim() || undefined,
                  categoryId:
                    editBookCategoryId === '__uncategorized__'
                      ? null
                      : editBookCategoryId,
                  spineColor: editBookSpine,
                });
                setEditingVolumeId(null);
              }}
            >
              <Check className="size-4" />
              <span>保存更改</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ================= LEVEL 3 CHAPTER DETAIL EDIT DIALOG ================= */}
      <Dialog open={chapterEditOpen} onOpenChange={setChapterEditOpen}>
        <DialogContent
          data-testid="shelf-chapter-edit-dialog"
          onClick={(e) => e.stopPropagation()}
          className="max-w-[480px] gap-4"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <Pencil className="size-4 text-primary" />
              <span>编辑章节与归属书籍</span>
            </DialogTitle>
            <DialogDescription>
              修改章节名称、更换本章节所属的多章书卷（或拆为独立单本藏书），亦可调整所属收纳文件夹或删除本章节。
            </DialogDescription>
          </DialogHeader>

          {activeChapterDoc && (
            <div className="flex flex-col gap-3.5">
              <Field className="gap-1.5">
                <FieldLabel htmlFor="shelf-edit-ch-title">章节标题</FieldLabel>
                <Input
                  id="shelf-edit-ch-title"
                  data-testid="shelf-chapter-edit-title-input"
                  value={editChapterTitle}
                  onChange={(e) => setEditChapterTitle(e.target.value)}
                  placeholder="输入章节名称"
                />
              </Field>

              <Field className="gap-1.5">
                <FieldLabel htmlFor="shelf-edit-ch-author">作者（可选）</FieldLabel>
                <Input
                  id="shelf-edit-ch-author"
                  data-testid="shelf-chapter-edit-author-input"
                  value={editChapterAuthor}
                  onChange={(e) => setEditChapterAuthor(e.target.value)}
                  placeholder="输入作者名称"
                />
              </Field>

              <Field className="gap-1.5">
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor="shelf-edit-ch-vol">
                    所属书籍（多章书卷）
                  </FieldLabel>
                  {onCreateFolder && (
                    <button
                      type="button"
                      data-testid="shelf-chapter-edit-new-vol-toggle"
                      onClick={() => setEditChapterNewVolOpen((v) => !v)}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      <Library className="size-3" />
                      <span>新建书卷</span>
                    </button>
                  )}
                </div>

                {editChapterNewVolOpen ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={editChapterNewVolDraft}
                      onChange={(e) => setEditChapterNewVolDraft(e.target.value)}
                      placeholder="输入新书卷名称，如：计算机网络"
                      className="h-8 text-xs"
                    />
                    <Button
                      type="button"
                      size="xs"
                      onClick={() => {
                        const t = editChapterNewVolDraft.trim();
                        if (!t || !onCreateFolder) return;
                        const catId =
                          editChapterCategoryId === '__uncategorized__'
                            ? null
                            : editChapterCategoryId;
                        const id = onCreateFolder(t, 'volume', catId);
                        if (typeof id === 'string' && id) {
                          setEditChapterVolumeId(id);
                        }
                        setEditChapterNewVolDraft('');
                        setEditChapterNewVolOpen(false);
                      }}
                    >
                      新建
                    </Button>
                  </div>
                ) : (
                  <NativeSelect
                    id="shelf-edit-ch-vol"
                    data-testid="shelf-chapter-edit-volume-select"
                    value={editChapterVolumeId}
                    onChange={(e) => setEditChapterVolumeId(e.target.value)}
                  >
                    <NativeSelectOption value="__standalone__">
                      📕 拆出为独立单本藏书
                    </NativeSelectOption>
                    {volumeFolders.map((vf) => (
                      <NativeSelectOption key={vf.id} value={vf.id}>
                        📘 书卷：《{vf.name}》
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </Field>

              <Field className="gap-1.5">
                <FieldLabel htmlFor="shelf-edit-ch-cat">所属收纳文件夹</FieldLabel>
                <NativeSelect
                  id="shelf-edit-ch-cat"
                  data-testid="shelf-chapter-edit-category-select"
                  value={editChapterCategoryId}
                  onChange={(e) => setEditChapterCategoryId(e.target.value)}
                >
                  <NativeSelectOption value="__uncategorized__">
                    未分类（陈列于全部藏书）
                  </NativeSelectOption>
                  {categoryFolders.map((cat) => (
                    <NativeSelectOption key={cat.id} value={cat.id}>
                      📁 {cat.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            </div>
          )}

          <DialogFooter className="flex items-center justify-between sm:justify-between">
            {onDeleteDocument && activeChapterDoc ? (
              editChapterConfirmDelete ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-destructive">
                    确定删除本章？
                  </span>
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    data-testid="shelf-chapter-edit-delete-confirm-btn"
                    onClick={() => {
                      const delId = activeChapterDoc.id;
                      setChapterEditOpen(false);
                      handleStepBackOutsideClick();
                      onDeleteDocument(delId);
                    }}
                  >
                    确认删除
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setEditChapterConfirmDelete(false)}
                  >
                    取消
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="shelf-chapter-edit-delete-btn"
                  onClick={() => setEditChapterConfirmDelete(true)}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                  <span>删除章节</span>
                </Button>
              )
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setChapterEditOpen(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                data-testid="shelf-chapter-edit-save-btn"
                onClick={handleSaveChapterEdit}
              >
                <Check className="size-4" />
                <span>保存章节</span>
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
