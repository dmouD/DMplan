import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Brackets,
  Check,
  Code2,
  FileUp,
  ImagePlus,
  Plus,
  Save,
  Sigma,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  CardType,
  ChoiceOption,
  DMplanDatabase,
  OcclusionMask,
  ReadingDocument,
  StudyCard,
} from '../types/models';
import { createInitialFSRSState } from '../core/fsrs';
import {
  parseDelimitedCards,
  parseMarkdownToStudyPack,
} from '../core/importer';
import { getDesktopAPI, hasDesktopAPI } from '../core/storage';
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

interface CardEditorStudioProps {
  db: DMplanDatabase;
  editingCard: StudyCard | null;
  defaultDeckId?: string | null;
  initialSubTab?: 'create' | 'import' | 'agent';
  onSaveCard: (card: StudyCard, isEdit: boolean) => void;
  onCancelEdit: () => void;
  onImportMarkdownPack: (doc: ReadingDocument, cards: StudyCard[]) => void;
  onImportBatchCards: (cards: StudyCard[]) => void;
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
  const [options, setOptions] = useState<ChoiceOption[]>(
    editingCard?.options || [
      { id: 'opt_1', label: 'A', text: '', isCorrect: true },
      { id: 'opt_2', label: 'B', text: '', isCorrect: false },
      { id: 'opt_3', label: 'C', text: '', isCorrect: false },
      { id: 'opt_4', label: 'D', text: '', isCorrect: false },
    ]
  );
  const [imageDataUrl, setImageDataUrl] = useState<string>(
    editingCard?.imageDataUrl || ''
  );
  const [masks, setMasks] = useState<OcclusionMask[]>(
    editingCard?.masks || []
  );
  const [previewReveal, setPreviewReveal] = useState(false);

  // Dragging occlusion rectangle state
  const imgWrapRef = useRef<HTMLDivElement | null>(null);
  const frontTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevEditingCardRef = useRef<StudyCard | null>(editingCard);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(
    null
  );

  // Importer State
  const [importMode, setImportMode] = useState<'markdown' | 'tsv'>('markdown');
  const [importDeckId, setImportDeckId] = useState<string>(
    defaultDeckId || db.decks[0]?.id || ''
  );
  const [importFileName, setImportFileName] = useState('README.md');
  const [importRawText, setImportRawText] = useState('');
  const [genPassage, setGenPassage] = useState(true);
  const [genConcepts, setGenConcepts] = useState(true);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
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
      if (editingCard.options) setOptions(editingCard.options);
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
      setOptions([
        { id: 'opt_1', label: 'A', text: '', isCorrect: true },
        { id: 'opt_2', label: 'B', text: '', isCorrect: false },
        { id: 'opt_3', label: 'C', text: '', isCorrect: false },
        { id: 'opt_4', label: 'D', text: '', isCorrect: false },
      ]);
      setImageDataUrl('');
      setMasks([]);
      setPreviewReveal(false);
    }
    prevEditingCardRef.current = editingCard;
  }, [editingCard, defaultDeckId, db.decks]);

  const insertAroundSelection = (prefix: string, suffix: string, fallback: string) => {
    const el = frontTextareaRef.current;
    if (!el) {
      setFront((prev) => `${prev}${prefix}${fallback}${suffix}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = front.slice(start, end) || fallback;
    const updated =
      front.slice(0, start) + prefix + selected + suffix + front.slice(end);
    setFront(updated);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(
        start + prefix.length,
        start + prefix.length + selected.length
      );
    });
  };

  const handleInsertCloze = () => {
    const existingNums = Array.from(front.matchAll(/\{\{c(\d+)::/g)).map((m) =>
      Number(m[1])
    );
    const nextIdx =
      existingNums.length > 0 ? Math.max(...existingNums) + 1 : 1;
    if (cardType === 'basic') setCardType('cloze');
    insertAroundSelection(`{{c${nextIdx}::`, '}}', '关键概念');
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result);
        setCardType('occlusion');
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
    if (!front.trim() && cardType !== 'occlusion') return;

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
      id:
        editingCard?.id ||
        `card_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      deckId: deckId || db.decks[0]?.id || 'deck_default',
      cardType,
      title: title.trim() || undefined,
      front: front.trim() || title.trim() || '图片遮罩卡',
      back: back.trim(),
      mnemonic: mnemonic.trim() || undefined,
      options: cardType === 'choice' ? options : undefined,
      imageDataUrl: cardType === 'occlusion' ? imageDataUrl : undefined,
      masks: cardType === 'occlusion' ? masks : undefined,
      checkpoints: cardType === 'passage' ? checkpoints : undefined,
      tags,
      starred: editingCard?.starred,
      sourceDocId: editingCard?.sourceDocId,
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
      setCheckpointsInput('');
    }
  };

  // Live preview of Markdown/TSV import
  const importPreview = useMemo(() => {
    if (!importRawText.trim()) return null;
    if (importMode === 'markdown') {
      return parseMarkdownToStudyPack({
        markdown: importRawText,
        fileName: importFileName,
        deckId: importDeckId,
        generatePassageCards: genPassage,
        generateConceptCards: genConcepts,
      });
    }
    const tsvCards = parseDelimitedCards({
      content: importRawText,
      deckId: importDeckId,
    });
    return { document: null, generatedCards: tsvCards };
  }, [
    importRawText,
    importMode,
    importFileName,
    importDeckId,
    genPassage,
    genConcepts,
  ]);

  const handleOpenSystemFile = async () => {
    const desktopAPI = getDesktopAPI();
    if (!desktopAPI) return;
    setInlineError(null);
    try {
      const res = await desktopAPI.importFile({
        title: '选择 README.md / Markdown 教程或 CSV/TSV 词库',
      });
      if (!res.canceled && res.files.length > 0) {
        const first = res.files[0];
        setImportFileName(first.name);
        setImportRawText(first.content);
        if (/\.(csv|tsv)$/i.test(first.name)) {
          setImportMode('tsv');
        } else {
          setImportMode('markdown');
        }
      }
    } catch (err) {
      console.error('[DMplan] Import file failed:', err);
      reportError('读取本地文件失败，请检查文件权限或 UTF-8 编码');
    }
  };

  const handleWebFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportFileName(file.name);
    if (/\.(csv|tsv)$/i.test(file.name)) setImportMode('tsv');
    else setImportMode('markdown');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImportRawText(reader.result);
    };
    reader.readAsText(file, 'utf-8');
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
            {editingCard ? '编辑现有卡片' : '富文本手动制卡（5 大题型）'}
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
            导入 README.md / Markdown 教程 / TSV 批量制卡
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
                      value={deckId || 'deck_default'}
                      onChange={(e) => setDeckId(e.target.value)}
                    >
                      {db.decks.length === 0 ? (
                        <NativeSelectOption value="deck_default">
                          我的默认知识牌组（保存时自动创建）
                        </NativeSelectOption>
                      ) : (
                        db.decks.map((d) => (
                          <NativeSelectOption key={d.id} value={d.id}>
                            {d.parentId ? `└ ${d.name}` : d.name}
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
                    </div>
                  </div>

                  <Textarea
                    id="card-editor-front"
                    ref={frontTextareaRef}
                    className={cn(
                      'textarea-field font-mono leading-relaxed',
                      cardType === 'passage' ? 'min-h-[220px]' : 'min-h-[130px]'
                    )}
                    placeholder={
                      cardType === 'cloze'
                        ? '输入句子并用 {{c1::关键结论::提示词}} 标记挖空位置...'
                        : cardType === 'passage'
                        ? '粘贴完整 Markdown 章节、公式推导与代码示例，复习时将自动启用宽屏 README 精读与右侧目录大纲...'
                        : '输入问题、定理描述或英文词汇例句...'
                    }
                    value={front}
                    onChange={(e) => setFront(e.target.value)}
                  />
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
                                setOptions((prev) => prev.filter((_, i) => i !== idx))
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
                          const nextLetter = String.fromCharCode(65 + options.length);
                          setOptions((prev) => [
                            ...prev,
                            {
                              id: `opt_${Date.now()}`,
                              label: nextLetter,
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
                  <FieldLabel htmlFor="card-editor-back">
                    答案线下方解析 / 背面总结（支持 Markdown 与公式）
                  </FieldLabel>
                  <Textarea
                    id="card-editor-back"
                    className="textarea-field min-h-[100px] font-mono leading-relaxed"
                    placeholder="输入答案详解、推演步骤或反例对比..."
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
                <RichContent markdown={front} revealAllCloze={previewReveal} />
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
            setImportMode('markdown');
            setImportFileName(fileName);
            setImportRawText(sampleMd);
            switchSubTab('import');
            onNotifyError?.('已载入 Skill 示范 .md，点击「确认导入知识库」即可体验');
          }}
          onGoToImport={() => switchSubTab('import')}
          onNotify={onNotifyError}
        />
      ) : (
        /* Batch README / Markdown / TSV Importer */
        <Card>
          <CardHeader>
            <CardTitle className="text-[17px] font-bold">
              一键导入 README.md / Markdown 教程与制表符词库
            </CardTitle>
            <CardDescription className="leading-relaxed">
              自动按二级/三级标题拆分精读章节，并智能提取长文精读卡与核心术语挖空闪卡。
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
                  <Button type="button" onClick={handleOpenSystemFile}>
                    <FileUp />
                    <span>选择本地文件 (.md / .csv / .tsv)</span>
                  </Button>
                ) : (
                  <Button asChild>
                    <label className="cursor-pointer">
                      <FileUp />
                      <span>选择本地文件 (.md / .csv / .tsv)</span>
                      <input
                        type="file"
                        accept=".md,.markdown,.txt,.csv,.tsv"
                        hidden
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
                  onChange={(e) => setImportMode(e.target.value as 'markdown' | 'tsv')}
                >
                  <NativeSelectOption value="markdown">
                    README / Markdown 结构化精读与智能拆卡
                  </NativeSelectOption>
                  <NativeSelectOption value="tsv">
                    CSV / TSV 双列制表符闪卡批量导入
                  </NativeSelectOption>
                </NativeSelect>
              </Field>

              <Field className="gap-2">
                <FieldLabel htmlFor="card-import-deck">导入至目标牌组</FieldLabel>
                <NativeSelect
                  id="card-import-deck"
                  className="select-field"
                  value={importDeckId || 'deck_default'}
                  onChange={(e) => setImportDeckId(e.target.value)}
                >
                  {db.decks.length === 0 ? (
                    <NativeSelectOption value="deck_default">
                      以文档标题自动新建牌组
                    </NativeSelectOption>
                  ) : (
                    db.decks.map((d) => (
                      <NativeSelectOption key={d.id} value={d.id}>
                        {d.name}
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
                  value={importFileName}
                  onChange={(e) => setImportFileName(e.target.value)}
                />
              </Field>
            </div>

            {importMode === 'markdown' && (
              <div className="flex flex-wrap gap-x-6 gap-y-3">
                <Label className="cursor-pointer font-normal">
                  <Checkbox
                    checked={genPassage}
                    onCheckedChange={(checked) => setGenPassage(checked === true)}
                  />
                  <span>为每个核心章节生成「长文大段精读卡」</span>
                </Label>
                <Label className="cursor-pointer font-normal">
                  <Checkbox
                    checked={genConcepts}
                    onCheckedChange={(checked) => setGenConcepts(checked === true)}
                  />
                  <span>自动识别 `- **术语**：定义` 生成「概念挖空闪卡」</span>
                </Label>
              </div>
            )}

            {inlineError && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{inlineError}</AlertDescription>
              </Alert>
            )}

            <Textarea
              className="textarea-field min-h-[220px] font-mono leading-relaxed"
              placeholder={
                importMode === 'markdown'
                  ? '# 粘贴任意 README.md 或课程笔记全文...\n\n## 第一节 核心定理\n\n- **压缩映射定理**：完备度量空间上的压缩算子必存在唯一不动点...'
                  : '正面问题或单词\t背面解析\t标签1,标签2\t助记口诀'
              }
              value={importRawText}
              onChange={(e) => setImportRawText(e.target.value)}
            />

            {importPreview && (
              <div className="flex animate-fade-in flex-wrap items-center justify-between gap-3.5 rounded-xl border border-primary/35 bg-primary/10 px-4 py-3.5">
                <div className="text-sm leading-relaxed">
                  <Sparkles className="mr-1.5 inline size-[15px] align-text-bottom text-primary" />
                  解析就绪：
                  {importPreview.document && (
                    <span>
                      将建立精读文档《<strong>{importPreview.document.title}</strong>》（共{' '}
                      <strong className="tabular-nums">
                        {importPreview.document.sections.length}
                      </strong>{' '}
                      节）并生成{' '}
                    </span>
                  )}
                  <strong className="tabular-nums">
                    {importPreview.generatedCards.length}
                  </strong>{' '}
                  张记忆卡片！
                </div>

                <Button
                  type="button"
                  disabled={
                    !importPreview.document &&
                    importPreview.generatedCards.length === 0
                  }
                  onClick={() => {
                    if (importPreview.document) {
                      onImportMarkdownPack(
                        importPreview.document,
                        importPreview.generatedCards
                      );
                    } else {
                      onImportBatchCards(importPreview.generatedCards);
                    }
                    setImportRawText('');
                  }}
                >
                  <Check />
                  <span>确认导入知识库</span>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      </div>
    </div>
  );
};
