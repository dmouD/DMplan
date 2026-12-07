import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  BookPlus,
  Check,
  FileUp,
  FolderPlus,
  Library,
  Loader2,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  BOOK_FORMAT_META,
  BOOK_SPINE_THEMES,
  NormalizedBookSource,
  parseBrowserFileToBook,
  parseImportedDesktopFileToBook,
  pickDeterministicSpineKey,
} from '../core/bookParsers';
import { ImportSourceItem, PlannedBatchImportResult, planHierarchicalImport } from '../core/importer';
import { normalizeMediaExtAndMime, storeMediaBlob } from '../core/mediaStorage';
import { getDesktopAPI, hasDesktopAPI } from '../core/storage';
import { DMplanDatabase, ReaderFolder, ReaderFolderKind } from '../types/models';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';

interface BookImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  db: DMplanDatabase;
  defaultFolderId?: string | null;
  defaultCategoryId?: string | null;
  initialDroppedFiles?: File[];
  onClearDroppedFiles?: () => void;
  onCreateFolder?: (
    name: string,
    kind?: ReaderFolderKind,
    categoryId?: string | null
  ) => string | void;
  onCommitBookshelfImport: (
    plan: PlannedBatchImportResult,
    targetFolderId: string | null,
    targetCategoryId?: string | null
  ) => void;
}

export const BookImportModal: React.FC<BookImportModalProps> = ({
  open,
  onOpenChange,
  db,
  defaultFolderId = null,
  defaultCategoryId = null,
  initialDroppedFiles,
  onClearDroppedFiles,
  onCreateFolder,
  onCommitBookshelfImport,
}) => {
  const [books, setBooks] = useState<NormalizedBookSource[]>([]);
  const [parsing, setParsing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [targetVolumeId, setTargetVolumeId] = useState<string>(defaultFolderId || '__standalone__');
  const [targetCategoryId, setTargetCategoryId] = useState<string>(
    defaultCategoryId || '__uncategorized__'
  );
  const [creatingNewVolume, setCreatingNewVolume] = useState(false);
  const [newVolumeDraft, setNewVolumeDraft] = useState('');
  const [creatingNewCategory, setCreatingNewCategory] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState('');
  const [generatePassageCards, setGeneratePassageCards] = useState(false);
  const [generateConceptCards, setGenerateConceptCards] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const folders: ReaderFolder[] = db.readerFolders || [];
  const categoryFolders = folders.filter((f) => f.kind === 'category');
  const volumeFolders = folders.filter((f) => f.kind !== 'category');

  useEffect(() => {
    if (open) {
      setTargetVolumeId(defaultFolderId || '__standalone__');
      setTargetCategoryId(defaultCategoryId || '__uncategorized__');
      setCreatingNewVolume(false);
      setCreatingNewCategory(false);
      setErrorMsg(null);
    }
  }, [open, defaultFolderId, defaultCategoryId]);

  const ingestBrowserFileList = useCallback(async (rawFiles: File[]) => {
    if (rawFiles.length === 0) return;
    setParsing(true);
    setErrorMsg(null);
    try {
      const companionImages: File[] = [];
      const docFiles: File[] = [];
      for (const f of rawFiles) {
        const meta = normalizeMediaExtAndMime(f.name) || normalizeMediaExtAndMime(f.type);
        if (meta && meta.ext !== '.pdf') {
          companionImages.push(f);
        } else if (/\.(md|mdx|markdown|pdf|epub|txt)$/i.test(f.name)) {
          docFiles.push(f);
        }
      }

      if (docFiles.length === 0) {
        setErrorMsg('请选择支持的书籍或文档格式：.md、.mdx、.pdf、.epub');
        setParsing(false);
        return;
      }

      const companionMap = new Map<string, string>();
      for (const img of companionImages) {
        try {
          const saved = await storeMediaBlob(img, img.name);
          companionMap.set(img.name.toLowerCase(), saved.uri);
        } catch {
          // Ignore invalid companion image
        }
      }

      const parsedBatch: NormalizedBookSource[] = [];
      for (const df of docFiles) {
        const parsed = await parseBrowserFileToBook(df, companionMap);
        parsedBatch.push(parsed);
      }

      setBooks((prev) => [...prev, ...parsedBatch]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '解析导入文档失败，请检查文件是否损坏');
    } finally {
      setParsing(false);
    }
  }, []);

  // Automatically ingest files dropped onto the bookshelf before opening the modal
  useEffect(() => {
    if (open && initialDroppedFiles && initialDroppedFiles.length > 0) {
      const batch = [...initialDroppedFiles];
      onClearDroppedFiles?.();
      void ingestBrowserFileList(batch);
    }
  }, [open, initialDroppedFiles, onClearDroppedFiles, ingestBrowserFileList]);

  const handlePickNativeFiles = async () => {
    const desktopAPI = getDesktopAPI();
    if (!desktopAPI) {
      fileInputRef.current?.click();
      return;
    }
    setErrorMsg(null);
    try {
      const res = await desktopAPI.importFile({
        title: '导入书籍或文档至精读书架 (.md / .mdx / .pdf / .epub)',
        filters: [
          {
            name: '电子书与精读文档 (.md, .mdx, .pdf, .epub)',
            extensions: ['md', 'mdx', 'markdown', 'pdf', 'epub', 'txt'],
          },
        ],
      });
      if (res.canceled || res.files.length === 0) return;

      setParsing(true);
      const parsedBatch: NormalizedBookSource[] = [];
      for (const f of res.files) {
        const parsed = await parseImportedDesktopFileToBook(f);
        parsedBatch.push(parsed);
      }
      setBooks((prev) => [...prev, ...parsedBatch]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '读取或解析文件失败');
    } finally {
      setParsing(false);
    }
  };

  const handleCreateQuickCategory = () => {
    const trimmed = newCategoryDraft.trim();
    if (!trimmed || !onCreateFolder) return;
    const id = onCreateFolder(trimmed, 'category', null);
    if (typeof id === 'string' && id) {
      setTargetCategoryId(id);
    }
    setNewCategoryDraft('');
    setCreatingNewCategory(false);
  };

  const handleCreateQuickVolume = () => {
    const trimmed = newVolumeDraft.trim();
    if (!trimmed || !onCreateFolder) return;
    const resolvedCat =
      targetCategoryId === '__uncategorized__' ? null : targetCategoryId;
    const id = onCreateFolder(trimmed, 'volume', resolvedCat);
    if (typeof id === 'string' && id) {
      setTargetVolumeId(id);
    }
    setNewVolumeDraft('');
    setCreatingNewVolume(false);
  };

  const handleConfirmImport = () => {
    if (books.length === 0) return;
    const resolvedVolumeId =
      targetVolumeId === '__standalone__' ? null : targetVolumeId;
    const resolvedCategoryId =
      targetCategoryId === '__uncategorized__' ? null : targetCategoryId;
    const shouldCreateReviewDecks = generatePassageCards || generateConceptCards;

    const items: ImportSourceItem[] = books.map((b) => ({
      fileName: b.fileName,
      content: b.markdown,
      mode: 'markdown',
      bookMeta: {
        format: b.format,
        author: b.author,
        coverImageUri: b.coverImageUri,
        spineColor: b.spineColor || pickDeterministicSpineKey(b.title),
        sourceMediaUri: b.sourceMediaUri,
        pageCount: b.pageCount,
        preferredPdfMode: b.format === 'pdf' ? 'canvas' : undefined,
        folderId: resolvedVolumeId,
        categoryId: resolvedCategoryId,
      },
    }));

    const plan = planHierarchicalImport({
      items,
      existingDecks: db.decks,
      mountParentId: null,
      hierarchical: shouldCreateReviewDecks,
      generatePassageCards,
      generateConceptCards,
      createReviewDecks: shouldCreateReviewDecks,
      now: new Date(),
    });

    onCommitBookshelfImport(plan, resolvedVolumeId, resolvedCategoryId);
    setBooks([]);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="book-import-modal"
        className="max-w-[680px] gap-4"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <BookPlus className="size-5 text-primary" />
            <span>导入书籍与多格式精读文档</span>
          </DialogTitle>
          <DialogDescription className="leading-relaxed">
            支持一次性导入 <code>.md</code>、<code>.mdx</code>、<code>.pdf</code>、
            <code>.epub</code> 电子书与课程讲义；自动提取目录章节、内嵌插图与封面，默认轻量入驻书架精读。
          </DialogDescription>
        </DialogHeader>

        {/* Dropzone & File Picker */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setDragActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(false);
            const dropped = Array.from(e.dataTransfer?.files || []);
            void ingestBrowserFileList(dropped);
          }}
          className={cn(
            'flex flex-col items-center justify-center gap-2.5 rounded-xl border-2 border-dashed px-5 py-6 text-center transition-colors',
            dragActive
              ? 'border-primary bg-primary/10'
              : 'border-border/80 bg-subtle/60 hover:border-primary/45'
          )}
        >
          <div className="flex size-10 items-center justify-center rounded-full bg-primary/12 text-primary">
            {parsing ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <UploadCloud className="size-5" />
            )}
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">
              {parsing
                ? '正在离线解析目录章节、封面与插图...'
                : '将 .md / .mdx / .pdf / .epub 拖入此处，或点击下方按钮选择'}
            </p>
            <p className="text-xs text-muted-foreground">
              所有文件 100% 离线存储于本地（单个 PDF 最高支持 500 MB），PDF 自动支持「原版画布 ⇄ 流式重排」双模阅读
            </p>
          </div>

          <div className="mt-1 flex items-center gap-2">
            {hasDesktopAPI() ? (
              <Button
                type="button"
                size="sm"
                data-testid="book-import-pick-btn"
                disabled={parsing}
                onClick={handlePickNativeFiles}
              >
                <FileUp className="size-4" />
                <span>选择本地书籍文件（支持多选）</span>
              </Button>
            ) : (
              <Button
                asChild
                size="sm"
                disabled={parsing}
              >
                <label className="cursor-pointer">
                  <FileUp className="size-4" />
                  <span>选择本地书籍文件（支持多选）</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".md,.mdx,.markdown,.pdf,.epub,.txt,.svg,.png,.jpg,.jpeg,.gif,.webp"
                    hidden
                    data-testid="book-import-file-input"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || []);
                      e.target.value = '';
                      void ingestBrowserFileList(picked);
                    }}
                  />
                </label>
              </Button>
            )}
          </div>
        </div>

        {errorMsg && (
          <Alert variant="destructive">
            <AlertDescription>{errorMsg}</AlertDescription>
          </Alert>
        )}

        {/* Queued Books Preview List */}
        {books.length > 0 && (
          <div
            data-testid="book-import-queue"
            className="flex max-h-[210px] flex-col gap-2 overflow-y-auto rounded-xl border bg-subtle/50 p-3"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>已解析待入架书籍（{books.length} 本）</span>
              <button
                type="button"
                onClick={() => setBooks([])}
                className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
              >
                清空列表
              </button>
            </div>
            {books.map((b, idx) => {
              const fmtMeta = BOOK_FORMAT_META[b.format];
              const spine =
                BOOK_SPINE_THEMES[b.spineColor || pickDeterministicSpineKey(b.title)];
              const approxChapters = Math.max(
                1,
                (b.markdown.match(/^##\s+/gm) || []).length
              );
              return (
                <div
                  key={`${b.fileName}-${idx}`}
                  className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2 shadow-2xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div
                      className="h-9 w-2.5 shrink-0 rounded-xs shadow-2xs"
                      style={{ background: spine.spineBg }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center rounded border px-1.5 py-px font-mono text-[10px] font-bold',
                            fmtMeta.badgeClass
                          )}
                        >
                          {fmtMeta.label}
                        </span>
                        <span className="truncate text-sm font-semibold text-foreground">
                          {b.title}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                        {b.author && <span>作者：{b.author}</span>}
                        <span>
                          {b.pageCount
                            ? `共 ${b.pageCount} 页 · ${approxChapters} 个目录节`
                            : `共 ${approxChapters} 个章节`}
                        </span>
                        {b.coverImageUri && (
                          <span className="text-primary">✓ 已提取封面</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() =>
                      setBooks((prev) => prev.filter((_, i) => i !== idx))
                    }
                    title="移除此书"
                  >
                    <Trash2 className="size-3.5 text-muted-foreground hover:text-again" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}

        {/* Target Category Folder, Multi-Chapter Book Volume & Optional Card Generation Settings */}
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            {/* 1. Top-level Category Folder (收纳文件夹) */}
            <Field className="gap-1.5">
              <div className="flex items-center justify-between">
                <FieldLabel htmlFor="book-import-category">
                  归入收纳文件夹（分类收纳书籍）
                </FieldLabel>
                {onCreateFolder && (
                  <button
                    type="button"
                    data-testid="book-import-new-category-toggle"
                    onClick={() => setCreatingNewCategory((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <FolderPlus className="size-3" />
                    <span>新建文件夹</span>
                  </button>
                )}
              </div>

              {creatingNewCategory ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    value={newCategoryDraft}
                    onChange={(e) => setNewCategoryDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateQuickCategory();
                      } else if (e.key === 'Escape') {
                        setCreatingNewCategory(false);
                      }
                    }}
                    placeholder="如：考研408 / AI与深度学习"
                    className="h-8 text-xs"
                  />
                  <Button type="button" size="xs" onClick={handleCreateQuickCategory}>
                    新建
                  </Button>
                </div>
              ) : (
                <NativeSelect
                  id="book-import-category"
                  data-testid="book-import-category-select"
                  className="select-field"
                  value={targetCategoryId}
                  onChange={(e) => setTargetCategoryId(e.target.value)}
                >
                  <NativeSelectOption value="__uncategorized__">
                    未分类（陈列于全部藏书）
                  </NativeSelectOption>
                  {categoryFolders.map((f) => (
                    <NativeSelectOption key={f.id} value={f.id}>
                      📁 {f.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>

            {/* 2. Multi-chapter Book Volume (书卷) */}
            <Field className="gap-1.5">
              <div className="flex items-center justify-between">
                <FieldLabel htmlFor="book-import-folder">
                  合并至多章书卷（可选）
                </FieldLabel>
                {onCreateFolder && (
                  <button
                    type="button"
                    data-testid="book-import-new-volume-toggle"
                    onClick={() => setCreatingNewVolume((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <Library className="size-3" />
                    <span>新建书卷</span>
                  </button>
                )}
              </div>

              {creatingNewVolume ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    data-testid="book-import-new-volume-input"
                    value={newVolumeDraft}
                    onChange={(e) => setNewVolumeDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateQuickVolume();
                      } else if (e.key === 'Escape') {
                        setCreatingNewVolume(false);
                      }
                    }}
                    placeholder="输入新书卷名，如：数据结构"
                    className="h-8 text-xs"
                  />
                  <Button
                    type="button"
                    size="xs"
                    data-testid="book-import-new-volume-confirm"
                    onClick={handleCreateQuickVolume}
                  >
                    新建
                  </Button>
                </div>
              ) : (
                <NativeSelect
                  id="book-import-folder"
                  data-testid="book-import-folder-select"
                  className="select-field"
                  value={targetVolumeId}
                  onChange={(e) => setTargetVolumeId(e.target.value)}
                >
                  <NativeSelectOption value="__standalone__">
                    📕 作为独立单本藏书（推荐 PDF / EPUB）
                  </NativeSelectOption>
                  {volumeFolders.map((f) => (
                    <NativeSelectOption key={f.id} value={f.id}>
                      📘 书卷：《{f.name}》
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
            <span className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
              <BookOpen className="size-3.5 text-primary" />
              <span>复习牌组联动（默认不生成复习牌组，纯阅读书籍不会混入今日复习）：</span>
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <Label className="cursor-pointer text-xs font-normal">
                <Checkbox
                  data-testid="book-import-gen-passage"
                  checked={generatePassageCards}
                  onCheckedChange={(c) => setGeneratePassageCards(c === true)}
                />
                <span>生成「长文精读复习卡」</span>
              </Label>
              <Label className="cursor-pointer text-xs font-normal">
                <Checkbox
                  data-testid="book-import-gen-concepts"
                  checked={generateConceptCards}
                  onCheckedChange={(c) => setGenerateConceptCards(c === true)}
                />
                <span>识别定义句生成「概念闪卡」</span>
              </Label>
            </div>
          </div>
        </div>

        <DialogFooter className="flex items-center justify-between sm:justify-between">
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Sparkles className="size-3.5 text-primary" />
            <span>阅读时随时可划选任意金句一键转闪卡</span>
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              data-testid="book-import-confirm-btn"
              disabled={books.length === 0 || parsing}
              onClick={handleConfirmImport}
            >
              <Check className="size-4" />
              <span>确认入驻书架{books.length > 0 ? ` (${books.length})` : ''}</span>
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
