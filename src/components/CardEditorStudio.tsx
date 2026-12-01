import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { RichContent } from './RichContent';

interface CardEditorStudioProps {
  db: DMplanDatabase;
  editingCard: StudyCard | null;
  defaultDeckId?: string | null;
  initialSubTab?: 'create' | 'import';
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
  const [subTab, setSubTab] = useState<'create' | 'import'>(initialSubTab);
  const [inlineError, setInlineError] = useState<string | null>(null);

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
    <div className="dmplan-container">
      {/* Sub-navigation Switcher */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className={`mode-pill ${subTab === 'create' ? 'is-active' : ''}`}
            onClick={() => setSubTab('create')}
          >
            {editingCard ? '编辑现有卡片' : '富文本手动制卡（5 大题型）'}
          </button>
          <button
            type="button"
            className={`mode-pill ${subTab === 'import' ? 'is-active' : ''}`}
            onClick={() => setSubTab('import')}
          >
            导入 README.md / Markdown 教程 / TSV 批量制卡
          </button>
        </div>

        {editingCard && (
          <button type="button" className="btn" onClick={onCancelEdit}>
            退出编辑模式
          </button>
        )}
      </div>

      {subTab === 'create' ? (
        <div className="layout-two-col">
          {/* Left Form */}
          <form className="dmplan-card" onSubmit={handleSave}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                  目标牌组
                </div>
                <select
                  className="select-field"
                  value={deckId || 'deck_default'}
                  onChange={(e) => setDeckId(e.target.value)}
                >
                  {db.decks.length === 0 ? (
                    <option value="deck_default">我的默认知识牌组（保存时自动创建）</option>
                  ) : (
                    db.decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.parentId ? `└ ${d.name}` : d.name}
                      </option>
                    ))
                  )}
                </select>
              </label>

              <label>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                  卡片题型
                </div>
                <select
                  className="select-field"
                  value={cardType}
                  onChange={(e) => setCardType(e.target.value as CardType)}
                >
                  <option value="basic">问答题 / 单词闪卡 (正反答案线)</option>
                  <option value="cloze">填空挖空题 ({'{{c1::答案}}'})</option>
                  <option value="passage">README / 长文大段精读卡</option>
                  <option value="choice">选择题 / 易错辨析卡</option>
                  <option value="occlusion">图片遮罩挖空卡</option>
                </select>
              </label>
            </div>

            <label style={{ display: 'block', marginBottom: 12 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                卡片标题（选填，便于检索与目录展示）
              </div>
              <input
                className="input-field"
                placeholder="例如：贝尔曼最优方程压缩映射定理 / CMake PUBLIC 作用域"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>

            {/* Quick Formatting Toolbar */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
                marginBottom: 8,
                alignItems: 'center',
              }}
            >
              <span style={{ fontSize: 12.5, fontWeight: 700, marginRight: 4 }}>
                正面内容 / 题干（支持 Markdown 与 LaTeX 公式）：
              </span>
              <button
                type="button"
                className="btn"
                style={{ padding: '4px 9px', fontSize: 12 }}
                onClick={handleInsertCloze}
                title="将选中文字包裹为挖空项"
              >
                <Brackets size={13} />
                <span>一键挖空</span>
              </button>
              <button
                type="button"
                className="btn"
                style={{ padding: '4px 9px', fontSize: 12 }}
                onClick={() => insertAroundSelection('$', '$', 'S_{t+1}')}
              >
                <Sigma size={13} />
                <span>行内公式</span>
              </button>
              <button
                type="button"
                className="btn"
                style={{ padding: '4px 9px', fontSize: 12 }}
                onClick={() =>
                  insertAroundSelection('\n$$\n', '\n$$\n', '\\mathbb{E}[G_t \\mid S_t = s]')
                }
              >
                <Sigma size={13} />
                <span>独立公式块</span>
              </button>
              <button
                type="button"
                className="btn"
                style={{ padding: '4px 9px', fontSize: 12 }}
                onClick={() =>
                  insertAroundSelection('\n```cpp\n', '\n```\n', '// 示例代码')
                }
              >
                <Code2 size={13} />
                <span>代码块</span>
              </button>
            </div>

            <textarea
              ref={frontTextareaRef}
              className="textarea-field"
              style={{ minHeight: cardType === 'passage' ? 220 : 130, marginBottom: 14 }}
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

            {/* Image Occlusion Interactive Drawer */}
            {cardType === 'occlusion' && (
              <div
                style={{
                  marginBottom: 14,
                  padding: 14,
                  borderRadius: 12,
                  background: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 10,
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                    上传架构图 / 解剖图并在图上拖拽鼠标框选遮罩区域：
                  </span>
                  <label className="btn" style={{ padding: '5px 11px', fontSize: 12 }}>
                    <ImagePlus size={14} />
                    <span>选择本地图片</span>
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={handleImageUpload}
                    />
                  </label>
                </div>

                {imageDataUrl && (
                  <>
                    <div
                      ref={imgWrapRef}
                      className="occlusion-canvas-wrap"
                      style={{ cursor: 'crosshair' }}
                      onMouseDown={handleCanvasMouseDown}
                      onMouseMove={handleCanvasMouseMove}
                      onMouseUp={handleCanvasMouseUp}
                    >
                      <img src={imageDataUrl} alt="遮罩编辑底图" draggable={false} />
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
                            onClick={() =>
                              setMasks((prev) => prev.filter((x) => x.id !== m.id))
                            }
                            style={{
                              marginLeft: 6,
                              border: 'none',
                              background: 'rgba(0,0,0,0.35)',
                              color: '#fff',
                              borderRadius: 4,
                              cursor: 'pointer',
                              padding: '1px 5px',
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                      {dragStart && dragCurrent && (
                        <div
                          style={{
                            position: 'absolute',
                            left: `${Math.min(dragStart.x, dragCurrent.x) * 100}%`,
                            top: `${Math.min(dragStart.y, dragCurrent.y) * 100}%`,
                            width: `${Math.abs(dragCurrent.x - dragStart.x) * 100}%`,
                            height: `${Math.abs(dragCurrent.y - dragStart.y) * 100}%`,
                            border: '2px dashed #14B886',
                            background: 'rgba(20, 184, 134, 0.22)',
                            pointerEvents: 'none',
                          }}
                        />
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                      已添加 {masks.length} 个遮罩框（按住鼠标左键在图片上拖出矩形即可新增遮罩）。
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Multiple Choice Options Editor */}
            {cardType === 'choice' && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>
                  选项设置（勾选左侧复选框标记正确答案，支持单选与多选）：
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {options.map((opt, idx) => (
                    <div
                      key={opt.id}
                      style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                    >
                      <input
                        type="checkbox"
                        checked={opt.isCorrect}
                        onChange={() =>
                          setOptions((prev) =>
                            prev.map((o, i) =>
                              i === idx ? { ...o, isCorrect: !o.isCorrect } : o
                            )
                          )
                        }
                        title="设为正确选项"
                      />
                      <span style={{ fontWeight: 700, width: 20 }}>{opt.label}.</span>
                      <input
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
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ padding: 6 }}
                          onClick={() =>
                            setOptions((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn"
                    style={{ alignSelf: 'flex-start', fontSize: 12, padding: '5px 11px' }}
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
                    <Plus size={13} />
                    <span>新增选项</span>
                  </button>
                </div>
              </div>
            )}

            {/* Passage Checkpoints */}
            {cardType === 'passage' && (
              <label style={{ display: 'block', marginBottom: 14 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                  长文精读自检通关要点（每行一条，显示在精读卡下方供逐项核对）：
                </div>
                <textarea
                  className="textarea-field"
                  style={{ minHeight: 76 }}
                  placeholder="能够默写核心递推公式&#10;理解边界条件与时间复杂度"
                  value={checkpointsInput}
                  onChange={(e) => setCheckpointsInput(e.target.value)}
                />
              </label>
            )}

            <label style={{ display: 'block', marginBottom: 12 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                答案线下方解析 / 背面总结（支持 Markdown 与公式）
              </div>
              <textarea
                className="textarea-field"
                style={{ minHeight: 100 }}
                placeholder="输入答案详解、推演步骤或反例对比..."
                value={back}
                onChange={(e) => setBack(e.target.value)}
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 18 }}>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                  巧记助记口诀（选填）
                </div>
                <input
                  className="input-field"
                  placeholder="一句话直觉口诀或词根联想..."
                  value={mnemonic}
                  onChange={(e) => setMnemonic(e.target.value)}
                />
              </label>
              <label>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                  标签（逗号或空格分隔）
                </div>
                <input
                  className="input-field"
                  placeholder="例如：强化学习, 必考公式, 错题"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                />
              </label>
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-lg"
              style={{ width: '100%' }}
            >
              <Save size={17} />
              <span>{editingCard ? '保存卡片修改' : '保存并加入记忆规划'}</span>
            </button>
          </form>

          {/* Right Live Card Preview */}
          <div className="dmplan-card" style={{ position: 'sticky', top: 8 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
              }}
            >
              <span className="dmplan-pill-badge">实时排版与公式渲染预览</span>
              <button
                type="button"
                className="btn"
                style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={() => setPreviewReveal((v) => !v)}
              >
                {previewReveal ? '预览遮蔽态（答题前）' : '预览揭晓态（显示答案）'}
              </button>
            </div>

            {front.trim() ? (
              <RichContent markdown={front} revealAllCloze={previewReveal} />
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>
                在左侧输入 Markdown 或 LaTeX 数学公式（例如行内公式与独立公式块），此处将实时预览复习卡片视觉效果。
              </div>
            )}

            {(back.trim() || mnemonic.trim()) && previewReveal && (
              <>
                <div className="dmplan-answer-divider">答案解析线</div>
                {back.trim() && (
                  <RichContent markdown={back} revealAllCloze={true} />
                )}
                {mnemonic.trim() && (
                  <div
                    className="dmplan-callout dmplan-callout-tip"
                    style={{ marginTop: 12 }}
                  >
                    <div className="dmplan-callout-title">巧记助记</div>
                    <div>{mnemonic}</div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        /* Batch README / Markdown / TSV Importer */
        <div className="dmplan-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                一键导入 README.md / Markdown 教程与制表符词库
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--text-secondary)' }}>
                自动按二级/三级标题拆分精读章节，并智能提取长文精读卡与核心术语挖空闪卡。
              </p>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              {hasDesktopAPI() ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleOpenSystemFile}
                >
                  <FileUp size={16} />
                  <span>选择本地文件 (.md / .csv / .tsv)</span>
                </button>
              ) : (
                <label className="btn btn-primary">
                  <FileUp size={16} />
                  <span>选择本地文件 (.md / .csv / .tsv)</span>
                  <input
                    type="file"
                    accept=".md,.markdown,.txt,.csv,.tsv"
                    hidden
                    onChange={handleWebFilePick}
                  />
                </label>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <label>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                解析模式
              </div>
              <select
                className="select-field"
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as 'markdown' | 'tsv')}
              >
                <option value="markdown">
                  README / Markdown 结构化精读与智能拆卡
                </option>
                <option value="tsv">CSV / TSV 双列制表符闪卡批量导入</option>
              </select>
            </label>

            <label>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                导入至目标牌组
              </div>
              <select
                className="select-field"
                value={importDeckId || 'deck_default'}
                onChange={(e) => setImportDeckId(e.target.value)}
              >
                {db.decks.length === 0 ? (
                  <option value="deck_default">以文档标题自动新建牌组</option>
                ) : (
                  db.decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))
                )}
              </select>
            </label>

            <label>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 5 }}>
                文档标题 / 来源文件名
              </div>
              <input
                className="input-field"
                value={importFileName}
                onChange={(e) => setImportFileName(e.target.value)}
              />
            </label>
          </div>

          {importMode === 'markdown' && (
            <div style={{ display: 'flex', gap: 22, fontSize: 13.5 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <input
                  type="checkbox"
                  checked={genPassage}
                  onChange={(e) => setGenPassage(e.target.checked)}
                />
                <span>为每个核心章节生成「长文大段精读卡」</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <input
                  type="checkbox"
                  checked={genConcepts}
                  onChange={(e) => setGenConcepts(e.target.checked)}
                />
                <span>自动识别 `- **术语**：定义` 生成「概念挖空闪卡」</span>
              </label>
            </div>
          )}

          {inlineError && (
            <div
              role="alert"
              style={{
                padding: '10px 14px',
                borderRadius: 10,
                background: 'var(--rate-again-soft, rgba(244,63,94,0.12))',
                color: 'var(--rate-again, #e11d48)',
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              {inlineError}
            </div>
          )}

          <textarea
            className="textarea-field"
            style={{ minHeight: 220 }}
            placeholder={
              importMode === 'markdown'
                ? '# 粘贴任意 README.md 或课程笔记全文...\n\n## 第一节 核心定理\n\n- **压缩映射定理**：完备度量空间上的压缩算子必存在唯一不动点...'
                : '正面问题或单词\t背面解析\t标签1,标签2\t助记口诀'
            }
            value={importRawText}
            onChange={(e) => setImportRawText(e.target.value)}
          />

          {importPreview && (
            <div
              style={{
                padding: '14px 18px',
                borderRadius: 13,
                background: 'var(--brand-soft)',
                border: '1px solid var(--brand-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 14,
              }}
            >
              <div style={{ fontSize: 13.5 }}>
                <Sparkles
                  size={15}
                  style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
                />
                解析就绪：
                {importPreview.document && (
                  <span>
                    将建立精读文档《<strong>{importPreview.document.title}</strong>》（共{' '}
                    <strong>{importPreview.document.sections.length}</strong> 节）并生成{' '}
                  </span>
                )}
                <strong>{importPreview.generatedCards.length}</strong> 张记忆卡片！
              </div>

              <button
                type="button"
                className="btn btn-primary"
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
                <Check size={16} />
                <span>确认导入知识库</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
