import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  BookPlus,
  CheckCircle2,
  Circle,
  FolderPlus,
  ImagePlus,
  LayoutList,
  Palette,
  Play,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BOOK_FORMAT_META,
  BOOK_SPINE_THEMES,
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
  ReadingDocument,
  SpineThemeKey,
  StudySessionMode,
} from '../types/models';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

interface Bookshelf3DGalleryProps {
  db: DMplanDatabase;
  folders: ReaderFolder[];
  selectedDocId: string;
  getDocFolderId: (doc: ReadingDocument) => string | null;
  onSelectAndOpenBook: (docId: string, sectionId?: string) => void;
  onOpenBookImportModal: (defaultFolderId?: string | null, droppedFiles?: File[]) => void;
  onSwitchToClassicShelf: () => void;
  onCreateFolder?: (name: string) => string | void;
  onMoveDocumentToFolder?: (docId: string, folderId: string | null) => void;
  onUpdateDocumentMeta?: (
    docId: string,
    patch: Partial<Pick<ReadingDocument, 'coverImageUri' | 'spineColor' | 'author'>>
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

/** Classic fine-press procedural editorial illustration when a document has no cover image. */
const ProceduralCoverArtwork: React.FC<{
  title: string;
  accent: string;
  format: BookFormat;
}> = ({ title, accent, format }) => {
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
        <linearGradient id={`grad-${seed}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={accent} stopOpacity="0.16" />
          <stop offset="100%" stopColor={accent} stopOpacity="0.34" />
        </linearGradient>
      </defs>
      <rect width="240" height="200" fill={`url(#grad-${seed})`} />
      <rect
        x="12"
        y="12"
        width="216"
        height="176"
        fill="none"
        stroke={accent}
        strokeOpacity="0.38"
        strokeWidth="1.2"
      />
      <rect
        x="17"
        y="17"
        width="206"
        height="166"
        fill="none"
        stroke={accent}
        strokeOpacity="0.2"
        strokeWidth="0.8"
      />

      {variant === 0 && (
        <g stroke={accent} fill="none">
          <circle cx="120" cy="96" r="44" strokeOpacity="0.45" strokeWidth="1.4" />
          <circle
            cx="120"
            cy="96"
            r="30"
            strokeOpacity="0.3"
            strokeDasharray="3 3"
            strokeWidth="1.1"
          />
          <path
            d="M76 96 H164 M120 52 V140"
            strokeOpacity="0.28"
            strokeWidth="1"
          />
          <polygon
            points="120,62 148,96 120,130 92,96"
            fill={accent}
            fillOpacity="0.12"
            strokeOpacity="0.5"
            strokeWidth="1.3"
          />
        </g>
      )}

      {variant === 1 && (
        <g stroke={accent} fill="none">
          <path
            d="M36 146 Q82 78 124 114 T204 72"
            strokeOpacity="0.55"
            strokeWidth="2"
          />
          <path
            d="M36 160 Q92 104 138 130 T204 98"
            strokeOpacity="0.3"
            strokeWidth="1.3"
          />
          <circle cx="158" cy="64" r="18" fill={accent} fillOpacity="0.18" strokeOpacity="0.4" />
        </g>
      )}

      {variant === 2 && (
        <g stroke={accent} fill="none">
          <rect
            x="66"
            y="48"
            width="108"
            height="96"
            rx="54"
            fill={accent}
            fillOpacity="0.1"
            strokeOpacity="0.48"
            strokeWidth="1.4"
          />
          <line x1="66" y1="112" x2="174" y2="112" strokeOpacity="0.35" strokeWidth="1.1" />
          <circle cx="120" cy="84" r="14" fill={accent} fillOpacity="0.22" stroke="none" />
        </g>
      )}

      <text
        x="120"
        y="170"
        textAnchor="middle"
        fontSize="9.5"
        fontWeight="700"
        letterSpacing="2.8"
        fill={accent}
        opacity="0.78"
      >
        DMPLAN · {format.toUpperCase()} EDITION
      </text>
    </svg>
  );
};

const SpineItemButton: React.FC<{
  doc: ReadingDocument;
  onClick: () => void;
}> = ({ doc, onClick }) => {
  const theme = resolveBookSpineTheme(doc);
  const coverUrl = useResolvedCoverUrl(doc.coverImageUri);
  const fmt = inferBookFormat(doc);
  const doneCount = doc.sections.filter((s) => s.completed).length;
  const totalCount = Math.max(1, doc.sections.length);
  const pct = Math.round((doneCount / totalCount) * 100);

  return (
    <button
      type="button"
      data-testid={`shelf-3d-spine-${doc.id}`}
      onClick={onClick}
      title={`${doc.title}（点击展开封面）`}
      style={{ background: theme.spineBg }}
      className="dmplan-book-spine flex h-[296px] w-[46px] shrink-0 cursor-pointer flex-col items-center justify-between overflow-hidden rounded-t-[4px] rounded-b-[2px] border-t border-white/20 pb-3 select-none sm:h-[322px] sm:w-[50px]"
    >
      {/* Top Spine Thumbnail / Decorative Band (matching video 00:04) */}
      <div className="relative h-[58px] w-full shrink-0 overflow-hidden border-b border-black/25 bg-black/15">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt=""
            draggable={false}
            className="h-full w-full object-cover opacity-90"
          />
        ) : (
          <div
            className="flex h-full w-full flex-col items-center justify-center gap-1 opacity-80"
            style={{
              background:
                'linear-gradient(180deg, rgba(255,255,255,0.14) 0%, rgba(0,0,0,0.12) 100%)',
            }}
          >
            <div className="h-px w-6 bg-white/45" />
            <span
              className="font-mono text-[8.5px] font-bold tracking-widest uppercase"
              style={{ color: theme.spineText }}
            >
              {fmt}
            </span>
            <div className="h-px w-6 bg-white/45" />
          </div>
        )}
      </div>

      {/* Vertical Spine Book Title */}
      <div className="flex min-h-0 flex-1 items-center justify-center px-1 py-3">
        <span
          className="dmplan-spine-vertical-title line-clamp-1 max-h-[196px] overflow-hidden text-[13.5px] font-bold tracking-widest"
          style={{ color: theme.spineText }}
        >
          {doc.title}
        </span>
      </div>

      {/* Bottom Progress / Edition Stamp */}
      <div className="flex flex-col items-center gap-1">
        <div className="h-px w-5 bg-white/25" />
        <span
          className="font-mono text-[9px] tabular-nums"
          style={{ color: theme.spineMuted }}
        >
          {pct}%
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
  onMoveDocumentToFolder,
  onUpdateDocumentMeta,
  onDeleteDocument,
  onStartPassageSession,
  onNotifyError,
}) => {
  const [folderFilter, setFolderFilter] = useState<string>('__all__');
  const [formatFilter, setFormatFilter] = useState<'all' | 'md-mdx' | 'pdf' | 'epub'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [focusedDocId, setFocusedDocId] = useState<string>(
    selectedDocId || db.documents[0]?.id || ''
  );
  const [spreadOpen, setSpreadOpen] = useState<boolean>(false);
  const [creatingFolder, setCreatingFolder] = useState<boolean>(false);
  const [newFolderName, setNewFolderName] = useState<string>('');
  const [dragDropOverlay, setDragDropOverlay] = useState<boolean>(false);

  const wheelCooldownRef = useRef<number>(0);
  const dragPointerStartXRef = useRef<number | null>(null);
  const coverUploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (selectedDocId && db.documents.some((d) => d.id === selectedDocId)) {
      setFocusedDocId(selectedDocId);
    }
  }, [selectedDocId, db.documents]);

  const unfiledCount = useMemo(
    () => db.documents.filter((d) => getDocFolderId(d) === null).length,
    [db.documents, getDocFolderId]
  );

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.documents.filter((doc) => {
      const fId = getDocFolderId(doc);
      if (folderFilter === '__unfiled__' && fId !== null) return false;
      if (
        folderFilter !== '__all__' &&
        folderFilter !== '__unfiled__' &&
        fId !== folderFilter
      ) {
        return false;
      }

      const fmt = inferBookFormat(doc);
      if (formatFilter === 'md-mdx' && fmt !== 'md' && fmt !== 'mdx') return false;
      if (formatFilter === 'pdf' && fmt !== 'pdf') return false;
      if (formatFilter === 'epub' && fmt !== 'epub') return false;

      if (q) {
        const inTitle = doc.title.toLowerCase().includes(q);
        const inAuthor = (doc.author || '').toLowerCase().includes(q);
        const inFile = (doc.sourceFileName || '').toLowerCase().includes(q);
        if (!inTitle && !inAuthor && !inFile) return false;
      }
      return true;
    });
  }, [db.documents, folderFilter, formatFilter, searchQuery, getDocFolderId]);

  const focusedIndex = useMemo(() => {
    if (filteredDocs.length === 0) return -1;
    const idx = filteredDocs.findIndex((d) => d.id === focusedDocId);
    return idx >= 0 ? idx : 0;
  }, [filteredDocs, focusedDocId]);

  const activeBook = focusedIndex >= 0 ? filteredDocs[focusedIndex] : null;
  const activeCoverUrl = useResolvedCoverUrl(activeBook?.coverImageUri);

  const stepFocus = useCallback(
    (delta: number) => {
      if (filteredDocs.length === 0) return;
      const nextIdx = Math.max(
        0,
        Math.min(filteredDocs.length - 1, focusedIndex + delta)
      );
      if (nextIdx !== focusedIndex) {
        setFocusedDocId(filteredDocs[nextIdx].id);
      }
    },
    [filteredDocs, focusedIndex]
  );

  // Keyboard navigation (<- / -> / Enter / Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape' && spreadOpen) {
        e.preventDefault();
        setSpreadOpen(false);
        return;
      }
      if (!spreadOpen && e.key === 'ArrowLeft') {
        e.preventDefault();
        stepFocus(-1);
      } else if (!spreadOpen && e.key === 'ArrowRight') {
        e.preventDefault();
        stepFocus(1);
      } else if (!spreadOpen && e.key === 'Enter' && activeBook) {
        e.preventDefault();
        setSpreadOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [spreadOpen, stepFocus, activeBook]);

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (spreadOpen || filteredDocs.length <= 1) return;
    const dominantDelta =
      Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(dominantDelta) < 12) return;
    const now = performance.now();
    if (now - wheelCooldownRef.current < 115) return;
    wheelCooldownRef.current = now;
    stepFocus(dominantDelta > 0 ? 1 : -1);
  };

  const handleCreateQuickFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed || !onCreateFolder) return;
    const newId = onCreateFolder(trimmed);
    if (typeof newId === 'string' && newId) {
      setFolderFilter(newId);
    }
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const handleUploadCustomCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeBook || !onUpdateDocumentMeta) return;
    try {
      const saved = await storeMediaBlob(file, file.name);
      onUpdateDocumentMeta(activeBook.id, { coverImageUri: saved.uri });
    } catch (err) {
      onNotifyError?.(
        err instanceof Error ? err.message : '更换封面图片失败，请选择常见图片格式'
      );
    }
  };

  const leftSpines =
    focusedIndex > 0
      ? filteredDocs.slice(Math.max(0, focusedIndex - 6), focusedIndex)
      : [];
  const rightSpines =
    focusedIndex >= 0
      ? filteredDocs.slice(focusedIndex + 1, focusedIndex + 7)
      : [];

  const activeTheme = activeBook ? resolveBookSpineTheme(activeBook) : BOOK_SPINE_THEMES.navy;
  const activeFmt = activeBook ? inferBookFormat(activeBook) : 'md';
  const activeFmtMeta = BOOK_FORMAT_META[activeFmt];
  const activeDoneSections = activeBook
    ? activeBook.sections.filter((s) => s.completed).length
    : 0;
  const activeTotalSections = activeBook ? Math.max(1, activeBook.sections.length) : 1;
  const activeProgressPct = Math.round((activeDoneSections / activeTotalSections) * 100);
  const activeHighlightCount = activeBook
    ? activeBook.sections.reduce((acc, s) => acc + (s.highlights?.length || 0), 0)
    : 0;
  const activeFolderId = activeBook ? getDocFolderId(activeBook) : null;
  const activeFolderName =
    folders.find((f) => f.id === activeFolderId)?.name || '未归档藏书';

  return (
    <div
      data-testid="bookshelf-3d-gallery"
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
          const defaultFolder =
            folderFilter !== '__all__' && folderFilter !== '__unfiled__'
              ? folderFilter
              : null;
          onOpenBookImportModal(defaultFolder, dropped);
        }
      }}
      className="dmplan-shelf-stage relative flex min-h-[calc(100vh-88px)] w-full flex-col justify-between overflow-hidden rounded-2xl border px-4 py-5 shadow-card sm:px-8 sm:py-6"
    >
      {/* Drag-and-Drop Overlay */}
      {dragDropOverlay && (
        <div className="absolute inset-3 z-50 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-background/90 backdrop-blur-xs animate-fade-in">
          <BookPlus className="size-9 text-primary" />
          <p className="text-base font-bold text-foreground">
            松开鼠标，将书籍导入 3D 藏书阁
          </p>
          <p className="text-xs text-muted-foreground">
            支持 .md / .mdx / .pdf / .epub 自动提取封面与目录
          </p>
        </div>
      )}

      {/* Top Gallery Bar: Left Back/Search, Center Editorial Emblem, Right Import & View Toggle */}
      <header className="relative z-10 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Top-Left: Close Spread or Search + Folder Quick Create */}
          <div className="flex items-center gap-2">
            {spreadOpen ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="shelf-3d-close-spread-btn"
                onClick={() => setSpreadOpen(false)}
                className="bg-card/85 backdrop-blur-xs"
              >
                <X className="size-3.5" />
                <span>CLOSE / 合上扉页</span>
              </Button>
            ) : (
              <div className="relative w-[190px] sm:w-[220px]">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  data-testid="shelf-3d-search-input"
                  placeholder="搜索书名或作者..."
                  className="h-8 bg-card/80 pr-7 pl-8 text-xs backdrop-blur-xs"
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

          {/* Top-Center: Editorial Title Emblem (matching video's 经典书架 / CLASSICS SHELF) */}
          <div className="flex flex-col items-center text-center">
            <span className="text-lg font-extrabold tracking-[0.22em] text-rose-800 dark:text-amber-200">
              精读藏书阁
            </span>
            <span className="font-mono text-[9.5px] font-semibold tracking-[0.28em] text-muted-foreground uppercase">
              DMPLAN INTERACTIVE SHELF · {db.documents.length} VOLUMES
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
                  folderFilter !== '__all__' && folderFilter !== '__unfiled__'
                    ? folderFilter
                    : null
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
              className="bg-card/85 backdrop-blur-xs"
              title="关闭 3D 藏书阁，切回经典效率书架视图"
            >
              <LayoutList className="size-3.5" />
              <span>经典书架</span>
            </Button>
          </div>
        </div>

        {/* Centered Category & Format Filter Capsule Bar (matching video 00:03-00:07) */}
        {!spreadOpen && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg border bg-card/85 p-1 text-xs shadow-2xs backdrop-blur-xs">
              <button
                type="button"
                data-testid="shelf-3d-filter-all"
                onClick={() => setFolderFilter('__all__')}
                className={cn(
                  'cursor-pointer rounded-md px-3 py-1 font-semibold transition-all',
                  folderFilter === '__all__'
                    ? 'bg-foreground text-background shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                All / 全部 ({db.documents.length})
              </button>

              {folders.map((folder) => {
                const count = db.documents.filter(
                  (d) => getDocFolderId(d) === folder.id
                ).length;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => setFolderFilter(folder.id)}
                    className={cn(
                      'cursor-pointer rounded-md px-3 py-1 font-medium transition-all',
                      folderFilter === folder.id
                        ? 'bg-foreground text-background font-semibold shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {folder.name} ({count})
                  </button>
                );
              })}

              {folders.length > 0 && unfiledCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFolderFilter('__unfiled__')}
                  className={cn(
                    'cursor-pointer rounded-md px-2.5 py-1 font-medium transition-all',
                    folderFilter === '__unfiled__'
                      ? 'bg-foreground text-background font-semibold shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  未归档 ({unfiledCount})
                </button>
              )}

              {onCreateFolder && (
                creatingFolder ? (
                  <div className="flex items-center gap-1 pl-1">
                    <Input
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleCreateQuickFolder();
                        } else if (e.key === 'Escape') {
                          setCreatingFolder(false);
                        }
                      }}
                      placeholder="新分类名..."
                      className="h-6 w-24 px-2 text-xs"
                    />
                    <Button type="button" size="xs" onClick={handleCreateQuickFolder}>
                      添加
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCreatingFolder(true)}
                    title="新建书架分类"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-muted-foreground hover:bg-muted hover:text-primary"
                  >
                    <FolderPlus className="size-3.5" />
                  </button>
                )
              )}
            </div>

            {/* Format Filter Pills */}
            <div className="inline-flex items-center gap-0.5 rounded-lg border bg-card/75 p-1 text-[11px] backdrop-blur-xs">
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
                    'cursor-pointer rounded px-2 py-0.5 font-medium transition-colors',
                    formatFilter === f.id
                      ? 'bg-primary/15 font-semibold text-primary'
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

      {/* Center Stage: Empty State OR Stage A (3D Spines + Center Cover) OR Stage B (Two-Page Unfolded Spread) */}
      <div
        onWheel={handleStageWheel}
        onPointerDown={(e) => {
          if (spreadOpen) return;
          dragPointerStartXRef.current = e.clientX;
        }}
        onPointerUp={(e) => {
          if (spreadOpen || dragPointerStartXRef.current === null) return;
          const dx = e.clientX - dragPointerStartXRef.current;
          dragPointerStartXRef.current = null;
          if (Math.abs(dx) >= 48) {
            stepFocus(dx < 0 ? 1 : -1);
          }
        }}
        className="relative z-10 my-auto flex flex-col items-center justify-center py-6"
      >
        {!activeBook ? (
          <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border bg-card/85 px-8 py-12 text-center shadow-sm backdrop-blur-xs">
            <BookOpen className="size-9 text-primary" />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-foreground">
                {db.documents.length === 0
                  ? '藏书阁暂无书籍'
                  : '当前筛选条件下暂无匹配书籍'}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                点击右上角「导入书籍」或直接把 .md / .mdx / .pdf / .epub 文件拖入此处，即可生成立体精装藏书。
              </p>
            </div>
            {db.documents.length === 0 ? (
              <Button type="button" onClick={() => onOpenBookImportModal(null)}>
                <BookPlus className="size-4" />
                <span>导入第一本书籍</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setFolderFilter('__all__');
                  setFormatFilter('all');
                  setSearchQuery('');
                }}
              >
                重置筛选条件
              </Button>
            )}
          </div>
        ) : !spreadOpen ? (
          /* ================= STAGE A: 3D SPINES + POPPED-OUT HARDCOVER ================= */
          <div className="flex w-full flex-col items-center gap-5">
            <div className="flex w-full items-end justify-center gap-3 sm:gap-5">
              {/* Left Flanking Upright Spines */}
              <div className="hidden items-end gap-[3px] md:flex">
                {leftSpines.map((doc) => (
                  <SpineItemButton
                    key={doc.id}
                    doc={doc}
                    onClick={() => setFocusedDocId(doc.id)}
                  />
                ))}
              </div>

              {/* Center 3D Popped-Out Hardcover Front Cover */}
              <div
                key={activeBook.id}
                className="dmplan-cover-morph relative mx-2 flex shrink-0 flex-col items-center sm:mx-5"
              >
                <div
                  role="button"
                  tabIndex={0}
                  data-testid="shelf-3d-center-cover"
                  onClick={() => setSpreadOpen(true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSpreadOpen(true);
                    }
                  }}
                  style={{ backgroundColor: activeTheme.coverPaperBg }}
                  className="dmplan-center-3d-book relative flex h-[338px] w-[244px] cursor-pointer flex-col justify-between rounded-[4px] border border-black/12 p-4 text-slate-900 select-none sm:h-[368px] sm:w-[266px] sm:p-5"
                >
                  {/* Upper Illustration / Cover Image Frame */}
                  <div
                    className="relative h-[204px] w-full overflow-hidden rounded-[2px] border sm:h-[222px]"
                    style={{ borderColor: `${activeTheme.coverFrameBorder}33` }}
                  >
                    {activeCoverUrl ? (
                      <img
                        src={activeCoverUrl}
                        alt={activeBook.title}
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ProceduralCoverArtwork
                        title={activeBook.title}
                        accent={activeTheme.coverAccent}
                        format={activeFmt}
                      />
                    )}
                  </div>

                  {/* Lower Book-Jacket Typography */}
                  <div className="flex flex-col items-start gap-1 pt-2.5 pr-6 text-left">
                    <span
                      className="font-mono text-[9px] font-bold tracking-[0.2em] uppercase"
                      style={{ color: activeTheme.coverAccent }}
                    >
                      {activeFmtMeta.label} · {activeFolderName}
                    </span>
                    <h2 className="line-clamp-2 text-[19px] leading-snug font-extrabold tracking-tight text-slate-900">
                      {activeBook.title}
                    </h2>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-600">
                      <span>{activeBook.author || '精读典藏卷'}</span>
                      <span>·</span>
                      <span>
                        {activeBook.pageCount
                          ? `${activeBook.pageCount} 页`
                          : `${activeTotalSections} 节`}
                      </span>
                    </div>
                  </div>

                  {/* Signature Floating Circular Red-Terracotta CTA Badge (OPEN / 翻阅, video 00:03-00:10) */}
                  <button
                    type="button"
                    data-testid="shelf-3d-open-spread-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSpreadOpen(true);
                    }}
                    className="absolute -right-5 bottom-[62px] z-10 flex size-[54px] cursor-pointer flex-col items-center justify-center rounded-full bg-[#b83b2b] text-white shadow-[0_10px_24px_rgba(184,59,43,0.42)] transition-transform duration-200 hover:scale-108 active:scale-95"
                    title="翻开书籍扉页与目录"
                  >
                    <span className="font-mono text-[8.5px] font-bold tracking-widest uppercase opacity-90">
                      OPEN
                    </span>
                    <span className="text-[11px] font-bold">翻阅</span>
                  </button>
                </div>
              </div>

              {/* Right Flanking Upright Spines */}
              <div className="hidden items-end gap-[3px] md:flex">
                {rightSpines.map((doc) => (
                  <SpineItemButton
                    key={doc.id}
                    doc={doc}
                    onClick={() => setFocusedDocId(doc.id)}
                  />
                ))}
              </div>
            </div>

            {/* Pedestal Caption Directly Under Center Book (matching video 00:04-00:11) */}
            <div className="flex flex-col items-center gap-1 text-center">
              <h3 className="max-w-[460px] truncate text-xl font-extrabold tracking-wide text-foreground">
                {activeBook.title}
              </h3>
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-rose-700 dark:text-amber-300">
                <span>{activeBook.author || activeFolderName}</span>
                <span>·</span>
                <span>
                  已精读 {activeDoneSections}/{activeTotalSections} 节 ({activeProgressPct}%)
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <Button
                  type="button"
                  variant="soft"
                  size="xs"
                  data-testid="shelf-3d-quick-read-btn"
                  onClick={() =>
                    onSelectAndOpenBook(
                      activeBook.id,
                      activeBook.lastSectionId || activeBook.sections[0]?.id
                    )
                  }
                >
                  <BookOpen className="size-3.5" />
                  <span>直接续读正文</span>
                </Button>
              </div>
            </div>
          </div>
        ) : (
          /* ================= STAGE B: TWO-PAGE UNFOLDED BOOK SPREAD (video 00:12-00:16) ================= */
          <div className="flex w-full items-center justify-center gap-4">
            {/* Subtle Far-Left Flanking Spines */}
            <div className="hidden items-end gap-[3px] opacity-85 xl:flex">
              {leftSpines.slice(-2).map((doc) => (
                <SpineItemButton
                  key={doc.id}
                  doc={doc}
                  onClick={() => {
                    setSpreadOpen(false);
                    setFocusedDocId(doc.id);
                  }}
                />
              ))}
            </div>

            {/* Open Two-Page Cream/Dark Parchment Spread */}
            <div
              data-testid="shelf-3d-open-spread"
              className="dmplan-book-spread relative grid w-full max-w-[940px] grid-cols-1 overflow-hidden rounded-xl border bg-[#fbf9f4] text-slate-900 md:grid-cols-2 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100"
            >
              {/* Center Book Spine Gutter Shadow */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-1/2 z-10 hidden w-8 -translate-x-1/2 bg-gradient-to-r from-transparent via-black/[0.08] to-transparent md:block dark:via-black/35"
              />

              {/* LEFT PAGE: Editorial Metadata, Customizer, TOC Quick Jump & Primary Read Action */}
              <div className="flex flex-col justify-between gap-4 p-6 sm:p-8">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex items-center rounded border px-2 py-0.5 font-mono text-[10.5px] font-bold',
                          activeFmtMeta.badgeClass
                        )}
                      >
                        {activeFmtMeta.label}
                      </span>
                      {activeBook.pageCount && (
                        <span className="text-xs text-muted-foreground">
                          共 {activeBook.pageCount} 页
                        </span>
                      )}
                    </div>

                    {onDeleteDocument && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetId = activeBook.id;
                          setSpreadOpen(false);
                          onDeleteDocument(targetId);
                        }}
                        title="从书架移除本书"
                        className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600"
                      >
                        <Trash2 className="size-3.5" />
                        <span>移除</span>
                      </button>
                    )}
                  </div>

                  <div>
                    <h2 className="text-2xl leading-snug font-extrabold tracking-tight">
                      {activeBook.title}
                    </h2>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {activeBook.author ? `作者：${activeBook.author} · ` : ''}
                      共 {activeTotalSections} 个章节 · {activeHighlightCount} 处高光批注
                    </p>
                  </div>

                  {/* Reading Progress */}
                  <div className="space-y-1.5 rounded-lg border border-black/8 bg-black/[0.025] p-3 dark:border-white/10 dark:bg-white/[0.03]">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        精读完成进度：{activeDoneSections} / {activeTotalSections} 节
                      </span>
                      <span className="font-mono font-bold text-primary">
                        {activeProgressPct}%
                      </span>
                    </div>
                    <Progress value={activeProgressPct} />
                  </div>

                  {/* Folder Selector & Spine/Cover Customizer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    {onMoveDocumentToFolder && (
                      <NativeSelect
                        aria-label="归属书架分类"
                        value={activeFolderId || '__unfiled__'}
                        onChange={(e) =>
                          onMoveDocumentToFolder(
                            activeBook.id,
                            e.target.value === '__unfiled__' ? null : e.target.value
                          )
                        }
                        className="h-7 w-auto min-w-[132px] text-xs"
                      >
                        <NativeSelectOption value="__unfiled__">
                          📁 未归档藏书
                        </NativeSelectOption>
                        {folders.map((f) => (
                          <NativeSelectOption key={f.id} value={f.id}>
                            📁 {f.name}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    )}

                    {onUpdateDocumentMeta && (
                      <div className="flex items-center gap-1.5">
                        <Palette className="size-3.5 text-muted-foreground" />
                        {SPINE_THEME_KEYS.map((key) => {
                          const palette = BOOK_SPINE_THEMES[key];
                          const selected = activeTheme.key === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                onUpdateDocumentMeta(activeBook.id, { spineColor: key })
                              }
                              title={`书脊配色：${palette.label}`}
                              style={{ background: palette.badgeBg }}
                              className={cn(
                                'size-4 cursor-pointer rounded-full border border-white/50 transition-transform hover:scale-115',
                                selected && 'ring-2 ring-primary ring-offset-1'
                              )}
                            />
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => coverUploadInputRef.current?.click()}
                          title="上传自定义书籍封面图片"
                          className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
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
                    )}
                  </div>

                  {/* Scrollable Chapter TOC Quick-Jump */}
                  <div className="mt-1 flex flex-col gap-1">
                    <span className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                      章节目录速跳（点击任一节直接展开双栏精读）
                    </span>
                    <div className="flex max-h-[168px] flex-col gap-1 overflow-y-auto rounded-lg border border-black/8 bg-white/60 p-2 dark:border-white/10 dark:bg-slate-950/40">
                      {activeBook.sections.map((sec, idx) => (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => onSelectAndOpenBook(activeBook.id, sec.id)}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-primary/10',
                            sec.id === activeBook.lastSectionId &&
                              'bg-primary/12 font-semibold text-primary'
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {sec.completed ? (
                              <CheckCircle2 className="size-3.5 shrink-0 text-primary" />
                            ) : (
                              <Circle className="size-3.5 shrink-0 text-muted-foreground/60" />
                            )}
                            <span className="truncate">
                              {idx + 1}. {sec.heading}
                            </span>
                          </span>
                          {sec.id === activeBook.lastSectionId && (
                            <Badge variant="soft" className="h-4 px-1.5 text-[10px]">
                              上次读到
                            </Badge>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Primary Enter Reading Action */}
                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <Button
                    type="button"
                    data-testid="shelf-3d-enter-reader-btn"
                    onClick={() =>
                      onSelectAndOpenBook(
                        activeBook.id,
                        activeBook.lastSectionId || activeBook.sections[0]?.id
                      )
                    }
                    className="flex-1"
                  >
                    <BookOpen className="size-4" />
                    <span>继续沉浸精读与随书笔记</span>
                  </Button>

                  {onStartPassageSession && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onStartPassageSession(activeBook.deckId, 'passage')}
                    >
                      <Play className="size-3.5" fill="currentColor" />
                      <span>精读复习</span>
                    </Button>
                  )}
                </div>
              </div>

              {/* RIGHT PAGE: Full Cover Showcase + Whole-Book Summary Note Preview */}
              <div className="flex flex-col justify-between gap-4 border-t border-black/8 bg-black/[0.02] p-6 sm:p-8 md:border-t-0 dark:border-white/10 dark:bg-white/[0.02]">
                <div className="relative mx-auto flex h-[260px] w-full max-w-[300px] items-center justify-center overflow-hidden rounded-lg border border-black/12 bg-white shadow-md sm:h-[285px]">
                  {activeCoverUrl ? (
                    <img
                      src={activeCoverUrl}
                      alt={activeBook.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <ProceduralCoverArtwork
                      title={activeBook.title}
                      accent={activeTheme.coverAccent}
                      format={activeFmt}
                    />
                  )}
                </div>

                <div className="rounded-xl border border-black/8 bg-white/75 p-3.5 text-xs leading-relaxed dark:border-white/10 dark:bg-slate-950/50">
                  <div className="mb-1 flex items-center gap-1.5 font-bold text-foreground">
                    <Sparkles className="size-3.5 text-primary" />
                    <span>全书导读与随书笔记概览</span>
                  </div>
                  <p className="line-clamp-3 text-muted-foreground">
                    {activeBook.docNote?.trim()
                      ? activeBook.docNote.trim()
                      : activeBook.sections[0]?.content
                          .replace(/<!--[\s\S]*?-->/g, '')
                          .replace(/[#>*`[\]()!-]/g, ' ')
                          .replace(/\s+/g, ' ')
                          .trim()
                          .slice(0, 140) || '点击左侧「继续沉浸精读」，即可边读长文边在右侧吸顶笔记栏记录公式推导与读书心得。'}
                  </p>
                </div>
              </div>
            </div>

            {/* Subtle Far-Right Flanking Spines */}
            <div className="hidden items-end gap-[3px] opacity-85 xl:flex">
              {rightSpines.slice(0, 2).map((doc) => (
                <SpineItemButton
                  key={doc.id}
                  doc={doc}
                  onClick={() => {
                    setSpreadOpen(false);
                    setFocusedDocId(doc.id);
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Gallery Footer: Left/Right Spine Stepper & Index Counter (matching video 00:04-00:12) */}
      <footer className="relative z-10 flex items-center justify-between border-t border-black/8 pt-3 text-xs text-muted-foreground dark:border-white/10">
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="shelf-3d-prev-btn"
            disabled={focusedIndex <= 0 || spreadOpen}
            onClick={() => stepFocus(-1)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border bg-card/80 text-foreground transition-colors hover:bg-card disabled:cursor-not-allowed disabled:opacity-40"
            title="上一本书 (←)"
          >
            <ArrowLeft className="size-3.5" />
          </button>
          <button
            type="button"
            data-testid="shelf-3d-next-btn"
            disabled={focusedIndex < 0 || focusedIndex >= filteredDocs.length - 1 || spreadOpen}
            onClick={() => stepFocus(1)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border bg-card/80 text-foreground transition-colors hover:bg-card disabled:cursor-not-allowed disabled:opacity-40"
            title="下一本书 (→)"
          >
            <ArrowRight className="size-3.5" />
          </button>
          <span className="ml-1 hidden sm:inline">
            支持鼠标滚轮、左右拖拽或键盘 ← / → 巡览藏书
          </span>
        </div>

        <div className="font-mono font-semibold tabular-nums">
          {filteredDocs.length > 0 ? `${focusedIndex + 1} / ${filteredDocs.length}` : '0 / 0'}
        </div>
      </footer>
    </div>
  );
};
