import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Brackets,
  Check,
  Code2,
  FileText,
  FileUp,
  FolderTree,
  ImagePlus,
  Loader2,
  Network,
  Plus,
  Save,
  Sigma,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  CardType,
  ChoiceOption,
  DMplanDatabase,
  OcclusionMask,
  ReadingDocument,
  StudyCard,
} from '../types/models';
import { buildDeckTree, DeckNode } from '../core/analytics';
import { createInitialFSRSState } from '../core/fsrs';
import { extractClozeItems, markdownCodeRanges } from '../core/markdownSyntax';
import {
  ImportSourceItem,
  planHierarchicalImport,
  PlannedBatchImportResult,
} from '../core/importer';
import {
  parseBrowserFileToBook,
  parseImportedDesktopFileToBook,
  pickDeterministicSpineKey,
} from '../core/bookParsers';
import { getDesktopAPI, hasDesktopAPI } from '../core/storage';
import {
  ingestWebFilesWithCompanionImages,
  normalizeMediaExtAndMime,
  storeMediaBlob,
} from '../core/mediaStorage';
import { AgentOrganizePanel } from './AgentOrganizePanel';
import { RichContent } from './RichContent';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';

function choiceLabel(index: number): string {
  const letter = String.fromCharCode(65 + index % 26);
  return index < 26 ? letter : choiceLabel(Math.floor(index / 26) - 1) + letter;
}

function emptyOptions(): ChoiceOption[] {
  return Array.from({ length: 4 }, (_, i) => ({
    id: `opt_${i + 1}`, label: choiceLabel(i), text: '', isCorrect: i === 0,
  }));
}

function relabelOptions(options: ChoiceOption[]): ChoiceOption[] {
  return options.map((option, i) => ({ ...option, label: choiceLabel(i) }));
}

interface CardEditorStudioProps {
  db: DMplanDatabase;
  editingCard: StudyCard | null;
  defaultDeckId?: string | null;
  initialSubTab?: 'create' | 'import' | 'agent';
  onSaveCard: (card: StudyCard, isEdit: boolean) => void;
  onCancelEdit: () => void;
  onImportMarkdownPack: (doc: ReadingDocument, cards: StudyCard[]) => void;
  onImportBatchCards: (cards: StudyCard[]) => void;
  onCommitImportPlan?: (
    plan: PlannedBatchImportResult,
    options: { overwriteLeafDecks: boolean }
  ) => void;
  onNotifyError?: (message: string) => void;
}

export const CardEditorStudio: React.FC<CardEditorStudioProps> = ({
  db,
  editingCard,
  defaultDeckId,
  initialSubTab = 'create',
  onSaveCard,
  onCancelEdit,
  onImportMarkdownPack,
  onImportBatchCards,
  onCommitImportPlan,
  onNotifyError,
}) => {
  const [subTab, setSubTab] = useState<'create' | 'import' | 'agent'>(initialSubTab);
  const [subTabDir, setSubTabDir] = useState<'left' | 'right'>('right');
  const [hasSwitchedSubTab, setHasSwitchedSubTab] = useState(false);
  const subTabBarRef = useRef<HTMLDivElement | null>(null);
  const [subTabIndicator, setSubTabIndicator] = useState({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });
  const [inlineError, setInlineError] = useState<string | null>(null);

  const subTabOrder: Record<'create' | 'import' | 'agent', number> = {
    create: 0,
    import: 1,
    agent: 2,
  };

  const switchSubTab = (next: 'create' | 'import' | 'agent') => {
    if (next === subTab) return;
    setSubTabDir(subTabOrder[next] > subTabOrder[subTab] ? 'right' : 'left');
    setHasSwitchedSubTab(true);
    setSubTab(next);
  };

  useLayoutEffect(() => {
    const measure = () => {
      const bar = subTabBarRef.current;
      const activeBtn = bar?.querySelector<HTMLElement>(`[data-subtab-id="${subTab}"]`);
      if (!bar || !activeBtn || activeBtn.offsetWidth === 0) return;
      setSubTabIndicator({
        left: activeBtn.offsetLeft,
        top: activeBtn.offsetTop,
        width: activeBtn.offsetWidth,
        height: activeBtn.offsetHeight,
      });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [subTab, editingCard]);

  const reportError = (msg: string) => {
    if (onNotifyError) {
      onNotifyError(msg);
    } else {
      setInlineError(msg);
    }
  };

  // Card Editor State
  const [deckId, setDeckId] = useState<string>(
    editingCard?.deckId || defaultDeckId || db.decks[0]?.id || ''
  );
  const [cardType, setCardType] = useState<CardType>(
    editingCard?.cardType || 'basic'
  );
  const [title, setTitle] = useState(editingCard?.title || '');
  const [front, setFront] = useState(editingCard?.front || '');
  const [back, setBack] = useState(editingCard?.back || '');
  const [mnemonic, setMnemonic] = useState(editingCard?.mnemonic || '');
  const [tagsInput, setTagsInput] = useState(
    editingCard?.tags.join(', ') || ''
  );
  const [checkpointsInput, setCheckpointsInput] = useState(
    (editingCard?.checkpoints || []).join('\n')
  );
  const [options, setOptions] = useState<ChoiceOption[]>(() => editingCard?.options ?? emptyOptions());
  const [imageDataUrl, setImageDataUrl] = useState<string>(
    editingCard?.imageDataUrl || ''
  );
  const [masks, setMasks] = useState<OcclusionMask[]>(
    editingCard?.masks || []
  );
  const [previewReveal, setPreviewReveal] = useState(false);
  const [revealedPreviewKeys, setRevealedPreviewKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    setRevealedPreviewKeys((prev) => (prev.size ? new Set() : prev));
  }, [front, editingCard?.id, previewReveal]);

  // Dragging occlusion rectangle state
  const imgWrapRef = useRef<HTMLDivElement | null>(null);
  const frontTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const backTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevEditingCardRef = useRef<StudyCard | null>(null);
  const imageReaderRef = useRef<FileReader | null>(null);
  const draftMediaRef = useRef({ pending: 0 });
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(
    null
  );

  // Importer State
  const [importMode, setImportMode] = useState<'markdown' | 'tsv'>('markdown');
  const [importHierarchical, setImportHierarchical] = useState(true);
  const [overwriteLeafDecks, setOverwriteLeafDecks] = useState(false);
  const [importMountDeckId, setImportMountDeckId] = useState<string>('__root__');
  const [importFileName, setImportFileName] = useState('README.md');
  const [importRawText, setImportRawText] = useState('');
  const [queuedFiles, setQueuedFiles] = useState<ImportSourceItem[]>([]);
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const isPureBinaryBookQueue = queuedFiles.length > 0 && queuedFiles.every(
    (item) => item.bookMeta?.format === 'pdf' || item.bookMeta?.format === 'epub'
  );
  // Keep bookshelf-only defaults separate from Markdown card generation.
  const textGeneration = useState({ genPassage: true, genConcepts: true });
  const bookGeneration = useState({ genPassage: false, genConcepts: false });
  const [{ genPassage, genConcepts }, setGeneration] = isPureBinaryBookQueue ? bookGeneration : textGeneration;

  const flattenedDecks = useMemo(() => {
    const out: { id: string; name: string; depth: number }[] = [];
    const walk = (nodes: DeckNode[]) => {
      for (const n of nodes) {
        out.push({ id: n.id, name: n.name, depth: n.depth });
        if (n.children.length > 0) walk(n.children);
      }
    };
    walk(buildDeckTree(db.decks));
    return out;
  }, [db.decks]);

  const availableDeckIds = useMemo(() => new Set(flattenedDecks.map((d) => d.id)), [flattenedDecks]);
  const selectedDeckId = availableDeckIds.has(deckId) ? deckId : flattenedDecks[0]?.id ?? 'deck_default';
  const mountSelection = availableDeckIds.has(importMountDeckId)
    ? importMountDeckId
    : importHierarchical ? '__root__'
    : defaultDeckId && availableDeckIds.has(defaultDeckId) ? defaultDeckId
    : flattenedDecks[0]?.id ?? '__root__';

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => () => imageReaderRef.current?.abort(), [editingCard?.id, cardType]);
  useEffect(() => () => { draftMediaRef.current = { pending: 0 }; }, [editingCard?.id]);

  useEffect(() => {
    if (prevEditingCardRef.current?.id === editingCard?.id) return;
    setInlineError(null);
    setPreviewReveal(false);
    setDragStart(null);
    setDragCurrent(null);
    if (editingCard) {
      setSubTab('create');
      setDeckId(editingCard.deckId);
      setCardType(editingCard.cardType);
      setTitle(editingCard.title || '');
      setFront(editingCard.front);
      setBack(editingCard.back);
      setMnemonic(editingCard.mnemonic || '');
      setTagsInput(editingCard.tags.join(', '));
      setCheckpointsInput((editingCard.checkpoints || []).join('\n'));
      setOptions(editingCard.options ?? emptyOptions());
      setImageDataUrl(editingCard.imageDataUrl || '');
      setMasks(editingCard.masks || []);
    } else if (prevEditingCardRef.current) {
      setDeckId(defaultDeckId || db.decks[0]?.id || '');
      setCardType('basic');
      setTitle('');
      setFront('');
      setBack('');
      setMnemonic('');
      setTagsInput('');
      setCheckpointsInput('');
      setOptions(emptyOptions());
      setImageDataUrl('');
      setMasks([]);
    }
    prevEditingCardRef.current = editingCard;
  }, [editingCard, defaultDeckId, db.decks]);

  const insertAroundSelection = (
    prefix: string,
    suffix: string,
    fallback: string,
    validate?: (updated: string, selected: string) => boolean
  ) => {
    const el = frontTextareaRef.current;
    if (!el) {
      setFront((prev) => `${prev}${prefix}${fallback}${suffix}`);
      return true;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    // Textarea offsets refer to its LF-normalized value even for pasted CRLF text.
    const source = el.value;
    const selected = source.slice(start, end) || fallback;
    const updated =
      source.slice(0, start) + prefix + selected + suffix + source.slice(end);
    if (validate && !validate(updated, selected)) return false;
    setFront(updated);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(
        start + prefix.length,
        start + prefix.length + selected.length
      );
    });
    return true;
  };

  const handleInsertCloze = () => {
    const el = frontTextareaRef.current;
    if (!el) return;
    setInlineError(null);
    const source = el.value;
    let { selectionStart: start, selectionEnd: end } = el;
    const code = markdownCodeRanges(source);
    for (const span of code) {
      if (end <= span.start || start >= span.end) continue;
      if (span.kind !== 'inline') {
        reportError('代码块会原样显示。请将要挖空的内容放到代码块外。');
        return;
      }
      if (start <= span.start && end >= span.end) continue;
      const ticks = /^`+/.exec(source.slice(span.start))?.[0].length ?? 1;
      if (start !== span.start + ticks || end !== span.end - ticks) {
        reportError('请选择整段行内代码后再挖空，避免破坏反引号。');
        return;
      }
      // Keep inline code inside the answer, never insert visible cloze syntax into code.
      start = span.start;
      end = span.end;
      el.setSelectionRange(start, end);
    }
    const existing = extractClozeItems(source);
    const nextIdx = existing.reduce(
      (next, item) => Math.max(next, item.groupIndex + 1), 1
    );
    // A final empty hint keeps the last "::" in std::vector part of the answer.
    const suffix = source.slice(start, end).includes('::') ? '::}}' : '}}';
    const inserted = insertAroundSelection(`{{c${nextIdx}::`, suffix, '关键概念', (updated, selected) => {
      const items = extractClozeItems(updated);
      const added = items.find((item) => item.groupIndex === nextIdx);
      if (items.length !== existing.length + 1 || added?.answer !== selected.trim()) {
        reportError('请完整选中答案，避免跨越公式边界或在已有挖空中重复挖空。');
        return false;
      }
      return true;
    });
    if (inserted && cardType === 'basic') setCardType('cloze');
  };

  const insertSnippetAtCursor = (field: 'front' | 'back', snippet: string) => {
    const el = field === 'front' ? frontTextareaRef.current : backTextareaRef.current;
    const setter = field === 'front' ? setFront : setBack;
    if (!el) {
      setter((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : '\n'}${snippet}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setter((prev) => {
      const needLeadNewline = start > 0 && prev[start - 1] !== '\n' ? '\n' : '';
      const needTrailNewline = end < prev.length && prev[end] !== '\n' ? '\n' : '';
      return prev.slice(0, start) + needLeadNewline + snippet + needTrailNewline + prev.slice(end);
    });
    requestAnimationFrame(() => {
      el.focus();
    });
  };

  const handleInsertSvgTemplate = () => {
    const svgTemplate = [
      '```svg',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 120">',
      '  <rect width="540" height="120" rx="14" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>',
      '  <rect x="36" y="32" width="160" height="56" rx="10" fill="#ECFDF5" stroke="#10B981" stroke-width="2"/>',
      '  <text x="116" y="65" text-anchor="middle" font-size="14" font-weight="700" fill="#065F46">核心模块 A</text>',
      '  <path d="M196 60 H332" stroke="#0EA5E9" stroke-width="2.5"/>',
      '  <polygon points="336,60 326,54 326,66" fill="#0EA5E9"/>',
      '  <rect x="340" y="32" width="164" height="56" rx="10" fill="#EFF6FF" stroke="#3B82F6" stroke-width="2"/>',
      '  <text x="422" y="65" text-anchor="middle" font-size="14" font-weight="700" fill="#1E40AF">核心模块 B</text>',
      '</svg>',
      '```',
    ].join('\n');
    insertSnippetAtCursor('front', svgTemplate);
  };

  const handleInsertMediaFiles = async (field: 'front' | 'back', files: File[]) => {
    const validFiles = files.filter(
      (f) => normalizeMediaExtAndMime(f.type) || normalizeMediaExtAndMime(f.name)
    );
    if (validFiles.length === 0) return;
    setInlineError(null);
    const draft = draftMediaRef.current;
    draft.pending++;
    try {
      const mdLines: string[] = [];
      for (const file of validFiles) {
        const stored = await storeMediaBlob(file, file.name);
        if (draft !== draftMediaRef.current) return;
        const cleanAlt =
          file.name.replace(/\.[^.]+$/, '').trim() || '卡片配图';
        mdLines.push(`![${cleanAlt}](${stored.uri})`);
      }
      insertSnippetAtCursor(field, mdLines.join('\n'));
    } catch (err) {
      if (draft === draftMediaRef.current) reportError(err instanceof Error ? err.message : '插入图片失败');
    } finally {
      draft.pending--;
    }
  };

  const handleTextareaPaste = (
    field: 'front' | 'back',
    e: React.ClipboardEvent<HTMLTextAreaElement>
  ) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file && (normalizeMediaExtAndMime(file.type) || normalizeMediaExtAndMime(file.name))) {
          imageFiles.push(file);
        }
      }
    }
    if (imageFiles.length === 0 && e.clipboardData?.files?.length) {
      for (const f of Array.from(e.clipboardData.files)) {
        if (normalizeMediaExtAndMime(f.type) || normalizeMediaExtAndMime(f.name)) {
          imageFiles.push(f);
        }
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleInsertMediaFiles(field, imageFiles);
    }
  };

  const handleTextareaDrop = (
    field: 'front' | 'back',
    e: React.DragEvent<HTMLTextAreaElement>
  ) => {
    const files = Array.from(e.dataTransfer?.files || []).filter(
      (f) => normalizeMediaExtAndMime(f.type) || normalizeMediaExtAndMime(f.name)
    );
    if (files.length > 0) {
      e.preventDefault();
      void handleInsertMediaFiles(field, files);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    imageReaderRef.current?.abort();
    const reader = new FileReader();
    imageReaderRef.current = reader;
    reader.onerror = () => reportError('读取遮罩图片失败，请重新选择图片。');
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result);
        setMasks([]);
        setDragStart(null);
        setDragCurrent(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const getNormalizedCoords = (e: React.MouseEvent) => {
    const rect = imgWrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const pt = getNormalizedCoords(e);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handleCanvasMouseMove = (e: React.MouseEvent) => {
    if (!dragStart) return;
    setDragCurrent(getNormalizedCoords(e));
  };

  const handleCanvasMouseUp = () => {
    if (dragStart && dragCurrent) {
      const x = Math.min(dragStart.x, dragCurrent.x);
      const y = Math.min(dragStart.y, dragCurrent.y);
      const width = Math.abs(dragCurrent.x - dragStart.x);
      const height = Math.abs(dragCurrent.y - dragStart.y);
      if (width > 0.02 && height > 0.02) {
        setMasks((prev) => [
          ...prev,
          {
            id: `mask_${Date.now()}`,
            x: Number(x.toFixed(4)),
            y: Number(y.toFixed(4)),
            width: Number(width.toFixed(4)),
            height: Number(height.toFixed(4)),
            label: `遮罩 #${prev.length + 1}`,
          },
        ]);
      }
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setInlineError(null);
    if (draftMediaRef.current.pending) return reportError('图片正在插入，请完成后再保存。');
    if (!front.trim() && cardType !== 'occlusion') return reportError('请填写正面内容或题干。');
    let savedOptions: ChoiceOption[] | undefined;
    if (cardType === 'choice') {
      const filled = options.filter((option) => option.text.trim());
      if (filled.length < 2) return reportError('选择题至少需要两个有内容的选项。');
      if (options.some((option) => option.isCorrect && !option.text.trim())) {
        return reportError('请填写已勾选的正确选项，或取消勾选空选项。');
      }
      if (!filled.some((option) => option.isCorrect)) return reportError('请至少勾选一个正确选项。');
      savedOptions = filled.length !== options.length || new Set(filled.map((o) => o.label)).size !== filled.length
        ? relabelOptions(filled) : filled;
    }
    if (cardType === 'occlusion') {
      if (imageReaderRef.current?.readyState === FileReader.LOADING) return reportError('请等待图片读取完成。');
      if (!imageDataUrl || !masks.length) return reportError('请选择图片并至少框选一个遮罩区域。');
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const tags = tagsInput
      .split(/[,，\s]+/)
      .map((t) => t.replace(/^#/, '').trim())
      .filter(Boolean);
    const checkpoints = checkpointsInput
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const card: StudyCard = {
      ...editingCard,
      id:
        editingCard?.id ||
        `card_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      deckId: selectedDeckId,
      cardType,
      title: title.trim() || undefined,
      front: front.trim() ? front : title.trim() || '图片遮罩卡',
      back,
      mnemonic: mnemonic.trim() || undefined,
      options: savedOptions,
      imageDataUrl: cardType === 'occlusion' ? imageDataUrl : undefined,
      masks: cardType === 'occlusion' ? masks : undefined,
      checkpoints: cardType === 'passage' ? checkpoints : undefined,
      tags,
      createdAt: editingCard?.createdAt || nowIso,
      updatedAt: nowIso,
      fsrs: editingCard?.fsrs || createInitialFSRSState(now),
    };

    onSaveCard(card, Boolean(editingCard));
    if (!editingCard) {
      setTitle('');
      setFront('');
      setBack('');
      setMnemonic('');
      setTagsInput('');
      setCheckpointsInput('');
      setOptions(emptyOptions());
      setImageDataUrl('');
      setMasks([]);
      setDragStart(null);
      setDragCurrent(null);
      setPreviewReveal(false);
    }
  };

  // Live preview of single-file or multi-file hierarchical Markdown/TSV import
  const importPlan = useMemo<PlannedBatchImportResult | null>(() => {
    const sourceItems: ImportSourceItem[] =
      queuedFiles.length > 0
        ? queuedFiles
        : importRawText.trim()
        ? [{ fileName: importFileName, content: importRawText, mode: importMode }]
        : [];
    if (sourceItems.length === 0) return null;

    const shouldCreateDecks = !isPureBinaryBookQueue || genPassage || genConcepts;

    return planHierarchicalImport({
      items: sourceItems,
      existingDecks: db.decks,
      mountParentId: mountSelection === '__root__' ? null : mountSelection,
      hierarchical: shouldCreateDecks && importHierarchical,
      generatePassageCards: genPassage,
      generateConceptCards: genConcepts,
      createReviewDecks: shouldCreateDecks,
    });
  }, [
    queuedFiles,
    importRawText,
    importMode,
    importFileName,
    importHierarchical,
    mountSelection,
    isPureBinaryBookQueue,
    db.decks,
    genPassage,
    genConcepts,
  ]);

  // Overwrite permission only applies to the exact preview the user reviewed.
  useEffect(() => setOverwriteLeafDecks(false), [importPlan]);

  const applyImportedItems = (items: ImportSourceItem[]) => {
    if (!items.length) {
      setQueuedFiles([]);
      setImportFileName('README.md');
      setImportMode('markdown');
      setImportRawText('');
      return;
    }
    const sorted = [...items].sort((a, b) =>
      a.fileName.localeCompare(b.fileName, 'zh-CN', { numeric: true })
    );
    const single = sorted[0];
    const isBinaryBook =
      single.bookMeta?.format === 'pdf' || single.bookMeta?.format === 'epub';
    if (sorted.length === 1 && !isBinaryBook) {
      setQueuedFiles([]);
      setImportFileName(single.fileName);
      setImportRawText(single.content);
      setImportMode(single.mode || 'markdown');
      return;
    }
    setQueuedFiles(sorted);
    setImportFileName(sorted[0].fileName);
    setImportRawText('');
    setImportMode(sorted.every((i) => i.mode === 'tsv') ? 'tsv' : 'markdown');
  };

  const handleOpenSystemFile = async () => {
    const desktopAPI = getDesktopAPI();
    if (!desktopAPI || isParsingFiles) return;
    setInlineError(null);
    try {
      const res = await desktopAPI.importFile({
        title: '选择 1 个或多个 .md / .mdx / .pdf / .epub / .csv / .tsv 文件',
        filters: [
          {
            name: '学习资料与电子书 (.md, .mdx, .pdf, .epub, .csv, .tsv)',
            extensions: ['md', 'mdx', 'markdown', 'pdf', 'epub', 'csv', 'tsv', 'txt'],
          },
        ],
      });
      if (!res.canceled && res.files.length > 0) {
        setIsParsingFiles(true);
        const items: ImportSourceItem[] = [];
        for (const f of res.files) {
          if (/\.(csv|tsv)$/i.test(f.name)) {
            items.push({ fileName: f.name, content: f.content, mode: 'tsv' });
          } else {
            const parsed = await parseImportedDesktopFileToBook(f);
            items.push({
              fileName: f.name,
              content: parsed.markdown,
              mode: 'markdown',
              bookMeta: {
                format: parsed.format,
                author: parsed.author,
                coverImageUri: parsed.coverImageUri,
                spineColor: pickDeterministicSpineKey(parsed.title),
                sourceMediaUri: parsed.sourceMediaUri,
                pageCount: parsed.pageCount,
                preferredPdfMode: parsed.format === 'pdf' ? 'canvas' : undefined,
              },
            });
          }
        }
        applyImportedItems(items);
      }
    } catch (err) {
      console.error('[DMplan] Import file failed:', err);
      reportError(
        err instanceof Error ? err.message : '读取本地文件失败，请检查文件权限或格式'
      );
    } finally {
      setIsParsingFiles(false);
    }
  };

  const ingestFileArray = async (fileList: File[]) => {
    if (fileList.length === 0 || isParsingFiles) return;
    setInlineError(null);
    setIsParsingFiles(true);
    try {
      const hasPdfOrEpub = fileList.some((f) => /\.(pdf|epub)$/i.test(f.name));
      if (!hasPdfOrEpub) {
        const readAll = await ingestWebFilesWithCompanionImages(fileList);
        if (readAll.length > 0) {
          applyImportedItems(
            readAll.map((f) => ({
              fileName: f.name,
              content: f.content,
              mode: /\.(csv|tsv)$/i.test(f.name) ? 'tsv' : 'markdown',
            }))
          );
        }
        return;
      }

      const companionImages: File[] = [];
      const docFiles: File[] = [];
      for (const f of fileList) {
        const meta = normalizeMediaExtAndMime(f.name) || normalizeMediaExtAndMime(f.type);
        if (meta && meta.ext !== '.pdf') {
          companionImages.push(f);
        } else {
          docFiles.push(f);
        }
      }
      const companionMap = new Map<string, string>();
      for (const img of companionImages) {
        try {
          const saved = await storeMediaBlob(img, img.name);
          companionMap.set(img.name.toLowerCase(), saved.uri);
        } catch {
          // Ignore invalid image
        }
      }

      const items: ImportSourceItem[] = [];
      for (const df of docFiles) {
        if (/\.(csv|tsv)$/i.test(df.name)) {
          items.push({
            fileName: df.name,
            content: await df.text(),
            mode: 'tsv',
          });
        } else {
          const parsed = await parseBrowserFileToBook(df, companionMap);
          items.push({
            fileName: df.name,
            content: parsed.markdown,
            mode: 'markdown',
            bookMeta: {
              format: parsed.format,
              author: parsed.author,
              coverImageUri: parsed.coverImageUri,
              spineColor: pickDeterministicSpineKey(parsed.title),
              sourceMediaUri: parsed.sourceMediaUri,
              pageCount: parsed.pageCount,
              preferredPdfMode: parsed.format === 'pdf' ? 'canvas' : undefined,
            },
          });
        }
      }
      applyImportedItems(items);
    } catch (err) {
      reportError(
        err instanceof Error ? err.message : '读取或解析本地文件失败，请检查文件格式'
      );
    } finally {
      setIsParsingFiles(false);
    }
  };

  const handleWebFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    await ingestFileArray(fileList);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
      {/* Sub-navigation Switcher with Smooth Sliding Glider */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          ref={subTabBarRef}
          className="relative inline-flex flex-wrap gap-1 rounded-xl bg-muted/90 p-1 select-none"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-background shadow-sm ring-1 ring-border/50 transition-[transform,width,height] duration-[380ms] ease-smooth will-change-transform"
            style={{
              width: subTabIndicator.width,
              height: subTabIndicator.height,
              transform: `translate3d(${subTabIndicator.left}px, ${subTabIndicator.top}px, 0)`,
              opacity: subTabIndicator.width > 0 ? 1 : 0,
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-subtab-id="create"
            aria-pressed={subTab === 'create'}
            className={cn(
              'relative z-10 h-auto min-h-8 whitespace-normal text-muted-foreground transition-colors duration-200 hover:bg-transparent',
              subTab === 'create' &&
                'text-foreground hover:text-foreground'
            )}
            onClick={() => switchSubTab('create')}
          >
            {editingCard ? '编辑现有卡片' : '手动制卡'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-subtab-id="import"
            aria-pressed={subTab === 'import'}
            className={cn(
              'relative z-10 h-auto min-h-8 whitespace-normal text-muted-foreground transition-colors duration-200 hover:bg-transparent',
              subTab === 'import' &&
                'text-foreground hover:text-foreground'
            )}
            onClick={() => switchSubTab('import')}
          >
            批量导入
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-subtab-id="agent"
            data-testid="editor-subtab-agent"
            aria-pressed={subTab === 'agent'}
            className={cn(
              'relative z-10 h-auto min-h-8 gap-1.5 whitespace-normal text-muted-foreground transition-colors duration-200 hover:bg-transparent',
              subTab === 'agent' &&
                'text-primary hover:text-primary'
            )}
            onClick={() => switchSubTab('agent')}
          >
            <Bot className="size-3.5" />
            <span>Agent 快速整理</span>
          </Button>
        </div>

        {editingCard && (
          <Button type="button" variant="outline" onClick={onCancelEdit}>
            退出编辑模式
          </Button>
        )}
      </div>

      <div
        key={subTab}
        className={cn(
          hasSwitchedSubTab &&
            (subTabDir === 'right' ? 'agent-panel-from-right' : 'agent-panel-from-left')
        )}
      >
      {subTab === 'create' ? (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          {/* Left Form */}
          <Card className="gap-0 py-6">
            <CardContent>
              <form className="flex flex-col gap-5" onSubmit={handleSave}>
                <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
                  <Field className="gap-2">
                    <FieldLabel htmlFor="card-editor-deck">目标牌组</FieldLabel>
                    <NativeSelect
                      id="card-editor-deck"
                      className="select-field"
                      value={selectedDeckId}
                      onChange={(e) => setDeckId(e.target.value)}
                    >
                      {db.decks.length === 0 ? (
                        <NativeSelectOption value="deck_default">
                          我的默认知识牌组（保存时自动创建）
                        </NativeSelectOption>
                      ) : (
                        flattenedDecks.map((d) => (
                          <NativeSelectOption key={d.id} value={d.id}>
                            {d.depth > 0 ? `${'　'.repeat(d.depth - 1)}└ ${d.name}` : d.name}
                          </NativeSelectOption>
                        ))
                      )}
                    </NativeSelect>
                  </Field>

                  <Field className="gap-2">
                    <FieldLabel htmlFor="card-editor-type">卡片题型</FieldLabel>
                    <NativeSelect
                      id="card-editor-type"
                      className="select-field"
                      value={cardType}
                      onChange={(e) => setCardType(e.target.value as CardType)}
                    >
                      <NativeSelectOption value="basic">
                        问答题 / 单词闪卡 (正反答案线)
                      </NativeSelectOption>
                      <NativeSelectOption value="cloze">
                        填空挖空题
                      </NativeSelectOption>
                      <NativeSelectOption value="passage">
                        README / 长文大段精读卡
                      </NativeSelectOption>
                      <NativeSelectOption value="choice">
                        选择题 / 易错辨析卡
                      </NativeSelectOption>
                      <NativeSelectOption value="occlusion">
                        图片遮罩挖空卡
                      </NativeSelectOption>
                    </NativeSelect>
                  </Field>
                </div>

                <Field className="gap-2">
                  <FieldLabel htmlFor="card-editor-title">
                    卡片标题（选填，便于检索与目录展示）
                  </FieldLabel>
                  <Input
                    id="card-editor-title"
                    className="input-field"
                    placeholder="例如：贝尔曼最优方程压缩映射定理 / CMake PUBLIC 作用域"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </Field>

                <div className="flex flex-col gap-2">
                  {/* Quick Formatting Toolbar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Label htmlFor="card-editor-front" className="mr-1">
                      正面内容 / 题干（支持 Markdown 与 LaTeX 公式）：
                    </Label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={handleInsertCloze}
                        title="将选中文字包裹为挖空项"
                      >
                        <Brackets />
                        <span>一键挖空</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => insertAroundSelection('$', '$', 'S_{t+1}')}
                      >
                        <Sigma />
                        <span>行内公式</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          insertAroundSelection(
                            '\n$$\n',
                            '\n$$\n',
                            '\\mathbb{E}[G_t \\mid S_t = s]'
                          )
                        }
                      >
                        <Sigma />
                        <span>独立公式块</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          insertAroundSelection('\n```cpp\n', '\n```\n', '// 示例代码')
                        }
                      >
                        <Code2 />
                        <span>代码块</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid="editor-insert-svg-btn"
                        onClick={handleInsertSvgTemplate}
                        title="插入可编辑离线 SVG 矢量架构图模板"
                      >
                        <Network />
                        <span>SVG 矢量图</span>
                      </Button>
                      <Button asChild variant="outline" size="xs">
                        <label
                          className="cursor-pointer"
                          data-testid="editor-insert-front-image-btn"
                          title="插入本地 SVG / PNG / JPG / WebP 图片（也支持直接 Ctrl+V 粘贴截图）"
                        >
                          <ImagePlus />
                          <span>插入图片</span>
                          <input
                            type="file"
                            accept=".svg,.png,.jpg,.jpeg,.gif,.webp,image/*"
                            multiple
                            hidden
                            data-testid="editor-front-image-input"
                            onChange={(e) => {
                              const picked = Array.from(e.target.files || []);
                              e.target.value = '';
                              void handleInsertMediaFiles('front', picked);
                            }}
                          />
                        </label>
                      </Button>
                    </div>
                  </div>

                  <Textarea
                    id="card-editor-front"
                    ref={frontTextareaRef}
                    onPaste={(e) => handleTextareaPaste('front', e)}
                    onDrop={(e) => handleTextareaDrop('front', e)}
                    className={cn(
                      'textarea-field font-mono leading-relaxed',
                      cardType === 'passage' ? 'min-h-[220px]' : 'min-h-[130px]'
                    )}
                    placeholder={
                      cardType === 'cloze'
                        ? '输入句子并用 {{c1::关键结论::提示词}} 标记挖空位置（支持 Ctrl+V 粘贴图片或 ```svg 矢量图）...'
                        : cardType === 'passage'
                        ? '粘贴完整 Markdown 章节、公式推导、代码示例与 ```svg 图解，复习时自动启用宽屏精读...'
                        : '输入问题、定理描述或英文词汇例句（支持 Ctrl+V 直接粘贴图片或插入 SVG）...'
                    }
                    value={front}
                    onChange={(e) => setFront(e.target.value)}
                  />
                  {inlineError && (
                    <Alert variant="destructive" role="alert">
                      <AlertDescription>{inlineError}</AlertDescription>
                    </Alert>
                  )}
                </div>

                {/* Image Occlusion Interactive Drawer */}
                {cardType === 'occlusion' && (
                  <div className="flex flex-col gap-3 rounded-xl border bg-subtle p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium">
                        上传架构图 / 解剖图并在图上拖拽鼠标框选遮罩区域：
                      </span>
                      <Button asChild variant="outline" size="sm">
                        <label className="cursor-pointer">
                          <ImagePlus />
                          <span>选择本地图片</span>
                          <input
                            type="file"
                            accept="image/*"
                            hidden
                            onChange={handleImageUpload}
                          />
                        </label>
                      </Button>
                    </div>

                    {imageDataUrl && (
                      <>
                        <div
                          ref={imgWrapRef}
                          className="relative w-full cursor-crosshair overflow-hidden rounded-lg border bg-background select-none"
                          onMouseDown={handleCanvasMouseDown}
                          onMouseMove={handleCanvasMouseMove}
                          onMouseUp={handleCanvasMouseUp}
                        >
                          <img
                            src={imageDataUrl}
                            alt="遮罩编辑底图"
                            draggable={false}
                            className="block h-auto w-full"
                          />
                          {masks.map((m, idx) => (
                            <div
                              key={m.id}
                              className="occlusion-mask-box is-hidden"
                              style={{
                                left: `${m.x * 100}%`,
                                top: `${m.y * 100}%`,
                                width: `${m.width * 100}%`,
                                height: `${m.height * 100}%`,
                              }}
                            >
                              <span>#{idx + 1}</span>
                              <button
                                type="button"
                                className="ml-1.5 cursor-pointer rounded-sm border-0 bg-black/35 px-1.5 py-px text-white transition-colors hover:bg-black/50"
                                onClick={() =>
                                  setMasks((prev) => prev.filter((x) => x.id !== m.id))
                                }
                              >
                                ×
                              </button>
                            </div>
                          ))}
                          {dragStart && dragCurrent && (
                            <div
                              className="pointer-events-none absolute border-2 border-dashed border-primary bg-primary/20"
                              style={{
                                left: `${Math.min(dragStart.x, dragCurrent.x) * 100}%`,
                                top: `${Math.min(dragStart.y, dragCurrent.y) * 100}%`,
                                width: `${Math.abs(dragCurrent.x - dragStart.x) * 100}%`,
                                height: `${Math.abs(dragCurrent.y - dragStart.y) * 100}%`,
                              }}
                            />
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          已添加 {masks.length} 个遮罩框（按住鼠标左键在图片上拖出矩形即可新增遮罩）。
                        </p>
                      </>
                    )}
                  </div>
                )}

                {/* Multiple Choice Options Editor */}
                {cardType === 'choice' && (
                  <div className="flex flex-col gap-2.5">
                    <div className="text-sm font-medium">
                      选项设置（勾选左侧复选框标记正确答案，支持单选与多选）：
                    </div>
                    <div className="flex flex-col gap-2">
                      {options.map((opt, idx) => (
                        <div key={opt.id} className="flex items-center gap-2">
                          <Checkbox
                            checked={opt.isCorrect}
                            onCheckedChange={() =>
                              setOptions((prev) =>
                                prev.map((o, i) =>
                                  i === idx ? { ...o, isCorrect: !o.isCorrect } : o
                                )
                              )
                            }
                            title="设为正确选项"
                          />
                          <span className="w-5 shrink-0 text-sm font-bold">
                            {opt.label}.
                          </span>
                          <Input
                            className="input-field"
                            placeholder={`选项 ${opt.label} 内容（支持公式 $...$）`}
                            value={opt.text}
                            onChange={(e) =>
                              setOptions((prev) =>
                                prev.map((o, i) =>
                                  i === idx ? { ...o, text: e.target.value } : o
                                )
                              )
                            }
                          />
                          {options.length > 2 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="shrink-0 text-muted-foreground hover:text-again"
                              onClick={() =>
                                setOptions((prev) => relabelOptions(prev.filter((_, i) => i !== idx)))
                              }
                            >
                              <Trash2 />
                            </Button>
                          )}
                        </div>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="self-start"
                        onClick={() => {
                          const optionId = `opt_${Date.now()}_${options.length}`;
                          setOptions((prev) => [
                            ...prev,
                            {
                              id: optionId,
                              label: choiceLabel(prev.length),
                              text: '',
                              isCorrect: false,
                            },
                          ]);
                        }}
                      >
                        <Plus />
                        <span>新增选项</span>
                      </Button>
                    </div>
                  </div>
                )}

                {/* Passage Checkpoints */}
                {cardType === 'passage' && (
                  <Field className="gap-2">
                    <FieldLabel htmlFor="card-editor-checkpoints">
                      长文精读自检通关要点（每行一条，显示在精读卡下方供逐项核对）：
                    </FieldLabel>
                    <Textarea
                      id="card-editor-checkpoints"
                      className="textarea-field min-h-[76px] font-mono leading-relaxed"
                      placeholder="能够默写核心递推公式&#10;理解边界条件与时间复杂度"
                      value={checkpointsInput}
                      onChange={(e) => setCheckpointsInput(e.target.value)}
                    />
                  </Field>
                )}

                <Field className="gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <FieldLabel htmlFor="card-editor-back">
                      答案线下方解析 / 背面总结（支持 Markdown、公式与粘贴配图）
                    </FieldLabel>
                    <Button asChild variant="outline" size="xs">
                      <label
                        className="cursor-pointer"
                        data-testid="editor-insert-back-image-btn"
                        title="在背面解析中插入图片（也支持直接 Ctrl+V 粘贴截图）"
                      >
                        <ImagePlus />
                        <span>插入解析配图</span>
                        <input
                          type="file"
                          accept=".svg,.png,.jpg,.jpeg,.gif,.webp,image/*"
                          multiple
                          hidden
                          data-testid="editor-back-image-input"
                          onChange={(e) => {
                            const picked = Array.from(e.target.files || []);
                            e.target.value = '';
                            void handleInsertMediaFiles('back', picked);
                          }}
                        />
                      </label>
                    </Button>
                  </div>
                  <Textarea
                    id="card-editor-back"
                    ref={backTextareaRef}
                    onPaste={(e) => handleTextareaPaste('back', e)}
                    onDrop={(e) => handleTextareaDrop('back', e)}
                    className="textarea-field min-h-[100px] font-mono leading-relaxed"
                    placeholder="输入答案详解、推演步骤或反例对比（支持 Ctrl+V 粘贴图片）..."
                    value={back}
                    onChange={(e) => setBack(e.target.value)}
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
                  <Field className="gap-2">
                    <FieldLabel htmlFor="card-editor-mnemonic">
                      巧记助记口诀（选填）
                    </FieldLabel>
                    <Input
                      id="card-editor-mnemonic"
                      className="input-field"
                      placeholder="一句话直觉口诀或词根联想..."
                      value={mnemonic}
                      onChange={(e) => setMnemonic(e.target.value)}
                    />
                  </Field>
                  <Field className="gap-2">
                    <FieldLabel htmlFor="card-editor-tags">
                      标签（逗号或空格分隔）
                    </FieldLabel>
                    <Input
                      id="card-editor-tags"
                      className="input-field"
                      placeholder="例如：强化学习, 必考公式, 错题"
                      value={tagsInput}
                      onChange={(e) => setTagsInput(e.target.value)}
                    />
                  </Field>
                </div>

                <Button type="submit" size="xl" className="mt-1 w-full">
                  <Save />
                  <span>{editingCard ? '保存卡片修改' : '保存并加入记忆规划'}</span>
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Right Live Card Preview */}
          <Card className="gap-4 py-5 lg:sticky lg:top-2">
            <CardHeader className="flex flex-wrap items-center justify-between gap-2 px-5">
              <Badge variant="soft">实时排版与公式渲染预览</Badge>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setPreviewReveal((v) => !v)}
              >
                {previewReveal ? '预览遮蔽态（答题前）' : '预览揭晓态（显示答案）'}
              </Button>
            </CardHeader>
            <Separator />
            <CardContent className="px-5">
              {front.trim() ? (
                <RichContent
                  markdown={front}
                  revealAllCloze={previewReveal}
                  revealedClozeKeys={revealedPreviewKeys}
                  onToggleClozeKey={previewReveal ? undefined : (key) => {
                    setRevealedPreviewKeys((prev) => {
                      const next = new Set(prev);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    });
                  }}
                />
              ) : (
                <Empty className="border border-dashed p-6 md:p-8">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Sparkles />
                    </EmptyMedia>
                    <EmptyDescription>
                      在左侧输入 Markdown 或 LaTeX 数学公式（例如行内公式与独立公式块），此处将实时预览复习卡片视觉效果。
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}

              {(back.trim() || mnemonic.trim()) && previewReveal && (
                <>
                  <div className="dmplan-answer-divider">答案解析线</div>
                  {back.trim() && (
                    <RichContent markdown={back} revealAllCloze={true} />
                  )}
                  {mnemonic.trim() && (
                    <div className="dmplan-callout dmplan-callout-tip">
                      <div className="dmplan-callout-title">巧记助记</div>
                      <div>{mnemonic}</div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      ) : subTab === 'agent' ? (
        <AgentOrganizePanel
          onLoadSampleToImport={(sampleMd, fileName) => {
            setQueuedFiles([]);
            setImportMode('markdown');
            setImportFileName(fileName);
            setImportRawText(sampleMd);
            switchSubTab('import');
            onNotifyError?.('已载入分层章节示范 .md，点击「确认导入知识库」即可体验自动建树');
          }}
          onGoToImport={() => switchSubTab('import')}
          onNotify={onNotifyError}
        />
      ) : (
        /* Batch README / Markdown / TSV Hierarchical Importer */
        <Card
          onDragOver={(e) => {
            if (e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            const dropped = Array.from(e.dataTransfer?.files || []);
            if (dropped.length > 0) {
              e.preventDefault();
              void ingestFileArray(dropped);
            }
          }}
        >
          <CardHeader>
            <CardTitle className="text-[17px] font-bold">
              一键分层导入 Markdown 章节笔记与 TSV 词库（支持多文件批量建树）
            </CardTitle>
            <CardDescription className="leading-relaxed">
              支持顶部 <code>deck: 学科 / 第X章</code> 路径声明与 <code>## 小节</code> 自动创建多级子章节，同名父目录自动合并，一次可选多个章节文件。
            </CardDescription>
            <CardAction>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => switchSubTab('agent')}
                >
                  <Bot className="size-4 text-primary" />
                  <span>Agent 快速整理</span>
                </Button>
                {hasDesktopAPI() ? (
                  <Button
                    type="button"
                    disabled={isParsingFiles}
                    onClick={handleOpenSystemFile}
                  >
                    {isParsingFiles ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <FileUp />
                    )}
                    <span>
                      {isParsingFiles
                        ? '正在离线解析文档...'
                        : '选择本地文件（.md / .mdx / .pdf / .epub / .tsv）'}
                    </span>
                  </Button>
                ) : (
                  <Button asChild disabled={isParsingFiles}>
                    <label className="cursor-pointer">
                      {isParsingFiles ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <FileUp />
                      )}
                      <span>
                        {isParsingFiles
                          ? '正在离线解析文档...'
                          : '选择本地文件（.md / .mdx / .pdf / .epub / .tsv）'}
                      </span>
                      <input
                        type="file"
                        multiple
                        accept=".md,.mdx,.markdown,.pdf,.epub,.txt,.csv,.tsv,.svg,.png,.jpg,.jpeg,.gif,.webp"
                        hidden
                        data-testid="web-import-file-input"
                        onChange={handleWebFilePick}
                      />
                    </label>
                  </Button>
                )}
              </div>
            </CardAction>
          </CardHeader>

          <CardContent className="flex flex-col gap-5">
            <div className="grid gap-4 md:grid-cols-3 [&>*]:min-w-0">
              <Field className="gap-2">
                <FieldLabel htmlFor="card-import-mode">解析模式</FieldLabel>
                <NativeSelect
                  id="card-import-mode"
                  className="select-field"
                  value={importMode}
                  disabled={queuedFiles.length > 0}
                  onChange={(e) => setImportMode(e.target.value as 'markdown' | 'tsv')}
                >
                  <NativeSelectOption value="markdown">
                    README / Markdown 分层精读与智能拆卡
                  </NativeSelectOption>
                  <NativeSelectOption value="tsv">
                    CSV / TSV 制表符闪卡批量导入（支持第 5 列目录）
                  </NativeSelectOption>
                </NativeSelect>
              </Field>

              <Field className="gap-2">
                <FieldLabel htmlFor="card-import-deck">
                  {importHierarchical ? '挂载父目录（同名目录自动复用合并）' : '导入至目标牌组'}
                </FieldLabel>
                <NativeSelect
                  id="card-import-deck"
                  data-testid="card-import-mount-select"
                  className="select-field"
                  value={mountSelection}
                  onChange={(e) => setImportMountDeckId(e.target.value)}
                >
                  {importHierarchical ? (
                    <>
                      <NativeSelectOption value="__root__">
                        根目录（按文档 deck 路径或标题自动建树）
                      </NativeSelectOption>
                      {flattenedDecks.map((d) => (
                        <NativeSelectOption key={d.id} value={d.id}>
                          挂载至：{d.depth > 0 ? `${'　'.repeat(d.depth - 1)}└ ${d.name}` : d.name}
                        </NativeSelectOption>
                      ))}
                    </>
                  ) : db.decks.length === 0 ? (
                    <NativeSelectOption value="__root__">
                      以文档标题自动新建单层牌组
                    </NativeSelectOption>
                  ) : (
                    flattenedDecks.map((d) => (
                      <NativeSelectOption key={d.id} value={d.id}>
                        {d.depth > 0 ? `${'　'.repeat(d.depth - 1)}└ ${d.name}` : d.name}
                      </NativeSelectOption>
                    ))
                  )}
                </NativeSelect>
              </Field>

              <Field className="gap-2">
                <FieldLabel htmlFor="card-import-filename">
                  文档标题 / 来源文件名
                </FieldLabel>
                <Input
                  id="card-import-filename"
                  className="input-field"
                  disabled={queuedFiles.length > 0}
                  value={
                    queuedFiles.length > 1
                      ? `已选择 ${queuedFiles.length} 个章节文件批量导入`
                      : importFileName
                  }
                  onChange={(e) => setImportFileName(e.target.value)}
                />
              </Field>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-3">
              <Label className="cursor-pointer font-normal">
                <Checkbox
                  data-testid="import-hierarchical-checkbox"
                  checked={importHierarchical}
                  onCheckedChange={(checked) => setImportHierarchical(checked === true)}
                />
                <span className="font-medium text-foreground">
                  自动分层建子章节（识别 <code>deck:</code> 路径与 <code>## 小节</code> 创建上下级目录）
                </span>
              </Label>

              <Label className="cursor-pointer font-normal">
                <Checkbox
                  data-testid="import-overwrite-leaf-checkbox"
                  disabled={!importPlan?.leafDeckIdsToOverwrite.length || isParsingFiles}
                  checked={overwriteLeafDecks}
                  onCheckedChange={(checked) => setOverwriteLeafDecks(checked === true)}
                />
                <span>覆盖同名叶子小节中的旧卡片（保留旧文档和笔记，默认追加）</span>
              </Label>

              {(importMode === 'markdown' || queuedFiles.some((f) => f.mode !== 'tsv')) && (
                <>
                  <Label className="cursor-pointer font-normal">
                    <Checkbox
                      checked={genPassage}
                      onCheckedChange={(checked) => setGeneration((prev) => ({ ...prev, genPassage: checked === true }))}
                    />
                    <span>为每个核心章节生成「长文大段精读卡」</span>
                  </Label>
                  <Label className="cursor-pointer font-normal">
                    <Checkbox
                      checked={genConcepts}
                      onCheckedChange={(checked) => setGeneration((prev) => ({ ...prev, genConcepts: checked === true }))}
                    />
                    <span>自动识别 `- **术语**：定义` 生成「概念挖空闪卡」</span>
                  </Label>
                </>
              )}
            </div>

            {inlineError && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{inlineError}</AlertDescription>
              </Alert>
            )}

            {queuedFiles.length > 0 ? (
              <div
                data-testid="multi-file-queue-banner"
                className="flex flex-col gap-2.5 rounded-xl border bg-subtle/70 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-foreground">
                    待批量导入文件队列（共 {queuedFiles.length} 个文件，已按章节序号自然排序）
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => applyImportedItems([])}
                  >
                    清空队列切换粘贴模式
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {queuedFiles.map((qf, idx) => (
                    <span
                      key={`${qf.fileName}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1 text-xs font-medium shadow-2xs"
                    >
                      <FileText className="size-3.5 text-primary" />
                      <span>{qf.fileName}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${qf.fileName}`}
                        onClick={() => applyImportedItems(queuedFiles.filter((_, i) => i !== idx))}
                        className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <Textarea
                className="textarea-field min-h-[220px] font-mono leading-relaxed"
                placeholder={
                  importMode === 'markdown'
                    ? '---\ndeck: 操作系统 / 第1章 操作系统概述\n---\n# 第1章 操作系统概述\n\n## 1.1 基本概念与接口\n\n操作系统是管理计算机硬件与软件资源的系统软件...\n\n- **系统调用**：应用程序请求操作系统内核提供服务的唯一编程接口。\n\n### 专项挖空：系统调用态切换\n执行系统调用时，CPU 从用户态切换至 {{c1::核心态（内核态）::特权级状态}}。'
                    : '#deck: 操作系统 / 第1章 操作系统概述\n#front\tback\ttags\tmnemonic\tdeck\n什么是系统调用？\t用户程序请求内核服务的接口\tOS,核心概念\t用户敲门进内核\t1.1 基本概念与接口'
                }
                value={importRawText}
                onChange={(e) => setImportRawText(e.target.value)}
              />
            )}

            {importPlan && (
              <div
                data-testid="import-tree-preview"
                className="flex animate-fade-in flex-col gap-3.5 rounded-xl border border-primary/35 bg-primary/[0.08] px-4 py-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3.5">
                  <div className="text-sm leading-relaxed">
                    <Sparkles className="mr-1.5 inline size-[15px] align-text-bottom text-primary" />
                    解析就绪：
                    {importPlan.documents.length === 1 ? (
                      <span>
                        将建立精读文档《<strong>{importPlan.documents[0].title}</strong>》（共{' '}
                        <strong className="tabular-nums">
                          {importPlan.documents[0].sections.length}
                        </strong>{' '}
                        节）并生成{' '}
                      </span>
                    ) : importPlan.documents.length > 1 ? (
                      <span>
                        将建立{' '}
                        <strong className="tabular-nums">{importPlan.documents.length}</strong>{' '}
                        份章节精读文档，共生成{' '}
                      </span>
                    ) : null}
                    <strong className="tabular-nums">
                      {importPlan.cards.length}
                    </strong>{' '}
                    张记忆卡片
                    {importPlan.deckSummaries.length > 0 && (
                      <span>
                        （新建{' '}
                        <strong className="tabular-nums">{importPlan.createdDeckCount}</strong>{' '}
                        个章节目录
                        {importPlan.reusedDeckCount > 0 && (
                          <>
                            ，复用合并{' '}
                            <strong className="tabular-nums">
                              {importPlan.reusedDeckCount}
                            </strong>{' '}
                            个已有目录
                          </>
                        )}
                        ）
                      </span>
                    )}
                    ！
                  </div>

                  <Button
                    type="button"
                    data-testid="confirm-import-btn"
                    disabled={
                      isParsingFiles || (importPlan.documents.length === 0 && importPlan.cards.length === 0)
                    }
                    onClick={() => {
                      if (onCommitImportPlan) {
                        onCommitImportPlan(importPlan, { overwriteLeafDecks });
                      } else if (importPlan.documents.length > 0) {
                        onImportMarkdownPack(
                          importPlan.documents[0],
                          importPlan.cards
                        );
                      } else {
                        onImportBatchCards(importPlan.cards);
                      }
                      setImportRawText('');
                      setQueuedFiles([]);
                    }}
                  >
                    <Check />
                    <span>确认导入知识库</span>
                  </Button>
                </div>

                {importPlan.deckSummaries.length > 0 && (
                  <div className="rounded-lg border bg-card/90 px-3.5 py-2.5">
                    <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
                      <FolderTree className="size-3.5 text-primary" />
                      <span>即将写入的章节目录层级预览</span>
                    </div>
                    <div className="flex max-h-[180px] flex-col gap-1 overflow-y-auto text-xs">
                      {importPlan.deckSummaries.map((node) => {
                        const willOverwrite =
                          overwriteLeafDecks && importPlan.leafDeckIdsToOverwrite.includes(node.id);
                        return (
                          <div
                            key={node.id}
                            data-testid={`import-preview-node-${node.name}`}
                            style={
                              node.depth > 0 ? { paddingLeft: node.depth * 16 } : undefined
                            }
                            className="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 hover:bg-muted/60"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              {node.depth > 0 && (
                                <span className="text-muted-foreground">└</span>
                              )}
                              <span className="truncate font-semibold text-foreground">
                                {node.name}
                              </span>
                              <Badge
                                variant={
                                  willOverwrite
                                    ? 'warning'
                                    : node.isNew
                                    ? 'soft'
                                    : 'outline'
                                }
                                className="h-4 px-1.5 text-[10.5px]"
                              >
                                {willOverwrite
                                  ? '覆盖本节旧卡'
                                  : node.isNew
                                  ? '新建目录'
                                  : '复用合并'}
                              </Badge>
                            </span>
                            <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">
                              {node.directNewCards > 0
                                ? `+${node.directNewCards} 张卡`
                                : `汇总 ${node.totalNewCards} 张`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      </div>
    </div>
  );
};
