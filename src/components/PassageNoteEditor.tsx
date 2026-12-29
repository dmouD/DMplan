import React, { startTransition, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bold,
  Code2,
  Columns2,
  Eye,
  ImagePlus,
  Lightbulb,
  PenLine,
  Shapes,
  Sigma,
} from 'lucide-react';
import { storeMediaBlob } from '../core/mediaStorage';
import { RichContent } from './RichContent';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

type NoteEditorMode = 'write' | 'preview' | 'split';

interface PassageNoteEditorProps {
  /** Unique key identifying the note target (e.g. `${docId}::${sectionId}` or `${cardId}`) */
  targetKey: string;
  value: string;
  onChange: (nextValue: string) => void;
  onInsertMedia?: (insert: (current: string) => string) => void;
  placeholder?: string;
  minRows?: number;
  allowSplitPreview?: boolean;
  fillHeight?: boolean;
  defaultMode?: NoteEditorMode;
  onNotifyError?: (message: string) => void;
  testIdPrefix?: string;
  className?: string;
}

const NOTE_SVG_SNIPPET = [
  '```svg',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 110">',
  '  <rect x="16" y="25" width="140" height="60" rx="10" fill="#ecfdf5" stroke="#10b981" stroke-width="2"/>',
  '  <text x="86" y="60" text-anchor="middle" font-size="13" font-weight="bold" fill="#065f46">前置条件 A</text>',
  '  <path d="M164 55 L246 55" stroke="#0ea5e9" stroke-width="2.5"/>',
  '  <polygon points="254,55 244,49 244,61" fill="#0ea5e9"/>',
  '  <rect x="262" y="25" width="140" height="60" rx="10" fill="#eff6ff" stroke="#3b82f6" stroke-width="2"/>',
  '  <text x="332" y="60" text-anchor="middle" font-size="13" font-weight="bold" fill="#1e3a8a">推导结论 B</text>',
  '</svg>',
  '```',
].join('\n');

export const PassageNoteEditor: React.FC<PassageNoteEditorProps> = ({
  targetKey,
  value,
  onChange,
  onInsertMedia,
  placeholder = '记录本节核心推导、个人理解、易错边界或反例（支持 Markdown、$KaTeX$ 公式、SVG 图与 Ctrl+V 截图粘贴）...',
  minRows = 8,
  allowSplitPreview = false,
  fillHeight = false,
  defaultMode = 'write',
  onNotifyError,
  testIdPrefix = 'passage-note',
  className,
}) => {
  const [mode, setMode] = useState<NoteEditorMode>(defaultMode);
  const [draft, setDraft] = useState<string>(value);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const draftRef = useRef({ targetKey, value });

  // Sync external value when switching target section/document or receiving external sync
  useLayoutEffect(() => {
    if (draftRef.current.targetKey !== targetKey) {
      draftRef.current = { targetKey, value };
      setDraft(value);
    } else if (draftRef.current.value !== value) {
      draftRef.current.value = value;
      setDraft(value);
    }
  }, [targetKey, value]);

  // Reset split mode if container shrinks back to compact mode
  useEffect(() => {
    if (!allowSplitPreview && mode === 'split') {
      setMode('write');
    }
  }, [allowSplitPreview, mode]);

  const updateDraft = (next: string, immediate = false) => {
    setDraft(next);
    draftRef.current.value = next;
    if (immediate) {
      onChange(next);
    } else {
      startTransition(() => {
        onChange(next);
      });
    }
  };

  const insertAroundSelection = (before: string, after = '', fallbackText = '') => {
    const el = textareaRef.current;
    const cur = draftRef.current.value;
    if (!el) {
      const appended = `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}${before}${fallbackText}${after}`;
      updateDraft(appended, true);
      return;
    }
    const start = el.selectionStart ?? cur.length;
    const end = el.selectionEnd ?? cur.length;
    const selected = cur.slice(start, end) || fallbackText;
    const next = cur.slice(0, start) + before + selected + after + cur.slice(end);
    updateDraft(next, true);
    const cursorStart = start + before.length;
    const cursorEnd = cursorStart + selected.length;
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const handleIngestImageFiles = async (files: File[]) => {
    const imageFiles = files.filter(
      (f) =>
        f.type.startsWith('image/') ||
        /\.(svg|png|jpe?g|gif|webp|bmp|avif)$/i.test(f.name)
    );
    if (imageFiles.length === 0) return;

    const origin = draftRef.current;
    const cursor = textareaRef.current?.selectionStart ?? origin.value.length;
    setUploadingMedia(true);
    try {
      const markdownLines: string[] = [];
      for (const file of imageFiles) {
        const stored = await storeMediaBlob(file, file.name);
        const alt = (file.name || '笔记配图').replace(/\.[^.]+$/, '') || '笔记配图';
        markdownLines.push(`![${alt}](${stored.uri})`);
      }
      const snippet = markdownLines.join('\n\n');
      // The editor may now display a different section or another book.
      // Keep the originating callback and merge into that note's latest text.
      const insert = (cur: string) => {
        const pos = Math.min(cursor, cur.length);
        const prefix = pos > 0 && cur[pos - 1] !== '\n' ? '\n' : '';
        const suffix = pos < cur.length && cur[pos] !== '\n' ? '\n' : '';
        return cur.slice(0, pos) + prefix + snippet + suffix + cur.slice(pos);
      };
      if (onInsertMedia) {
        onInsertMedia(insert);
      } else if (targetKey === draftRef.current.targetKey) {
        updateDraft(insert(draftRef.current.value), true);
      } else {
        origin.value = insert(origin.value);
        onChange(origin.value);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '粘贴或插入笔记图片失败';
      onNotifyError?.(msg);
    } finally {
      setUploadingMedia(false);
    }
  };

  const effectiveMode: NoteEditorMode =
    !allowSplitPreview && mode === 'split' ? 'write' : mode;

  return (
    <div
      data-testid={`${testIdPrefix}-root`}
      className={cn('flex flex-col gap-2', fillHeight && 'min-h-0 flex-1', className)}
    >
      {/* Formatting & View Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border bg-subtle/70 px-2 py-1">
        <div className="flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            title="加粗重点"
            onClick={() => insertAroundSelection('**', '**', '重点概念')}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
          >
            <Bold className="size-3.5" />
          </button>
          <button
            type="button"
            title="插入行内 KaTeX 公式"
            data-testid={`${testIdPrefix}-math-btn`}
            onClick={() => insertAroundSelection('$', '$', 'E = mc^2')}
            className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded px-1.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
          >
            <Sigma className="size-3.5" />
            <span>公式</span>
          </button>
          <button
            type="button"
            title="插入独立公式块"
            onClick={() =>
              insertAroundSelection('\n$$\n', '\n$$\n', 'V^*(s) = \\max_a Q^*(s, a)')
            }
            className="inline-flex h-6 cursor-pointer items-center rounded px-1.5 font-mono text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
          >
            $$
          </button>
          <button
            type="button"
            title="插入代码块"
            onClick={() => insertAroundSelection('\n```python\n', '\n```\n', '# 推导伪代码')}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
          >
            <Code2 className="size-3.5" />
          </button>
          <button
            type="button"
            title="插入要点提示块 (Callout)"
            onClick={() =>
              insertAroundSelection('\n> [!TIP]\n> ', '\n', '核心直觉：...')
            }
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
          >
            <Lightbulb className="size-3.5" />
          </button>
          <button
            type="button"
            title="插入离线 SVG 矢量流程图模板"
            data-testid={`${testIdPrefix}-svg-btn`}
            onClick={() => insertAroundSelection(`\n${NOTE_SVG_SNIPPET}\n`, '', '')}
            className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded px-1.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-background hover:text-primary"
          >
            <Shapes className="size-3.5" />
            <span>SVG</span>
          </button>
          <button
            type="button"
            title="插入本地图片（也支持直接在编辑框 Ctrl+V 粘贴截图）"
            data-testid={`${testIdPrefix}-img-btn`}
            disabled={uploadingMedia}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded px-1.5 text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-background hover:text-primary disabled:opacity-50"
          >
            <ImagePlus className="size-3.5" />
            <span>{uploadingMedia ? '入库中...' : '配图'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.svg"
            multiple
            hidden
            data-testid={`${testIdPrefix}-img-input`}
            onChange={(e) => {
              const files = e.target.files ? Array.from(e.target.files) : [];
              e.target.value = '';
              if (files.length > 0) {
                void handleIngestImageFiles(files);
              }
            }}
          />
        </div>

        {/* Write / Preview / Split Switcher */}
        <div className="flex items-center gap-0.5 rounded-md bg-muted/80 p-0.5 text-[11px]">
          <button
            type="button"
            data-testid={`${testIdPrefix}-mode-write`}
            onClick={() => setMode('write')}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors',
              effectiveMode === 'write'
                ? 'bg-card text-foreground shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <PenLine className="size-3" />
            <span>编辑</span>
          </button>
          <button
            type="button"
            data-testid={`${testIdPrefix}-mode-preview`}
            onClick={() => setMode('preview')}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors',
              effectiveMode === 'preview'
                ? 'bg-card text-foreground shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Eye className="size-3" />
            <span>预览</span>
          </button>
          {allowSplitPreview && (
            <button
              type="button"
              data-testid={`${testIdPrefix}-mode-split`}
              onClick={() => setMode('split')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors',
                effectiveMode === 'split'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Columns2 className="size-3" />
              <span>同屏</span>
            </button>
          )}
        </div>
      </div>

      {/* Editor & Preview Panes */}
      {effectiveMode !== 'preview' && (
        <Textarea
          ref={textareaRef}
          rows={effectiveMode === 'split' ? Math.max(5, Math.floor(minRows * 0.65)) : minRows}
          data-testid={`${testIdPrefix}-textarea`}
          value={draft}
          placeholder={placeholder}
          onChange={(e) => updateDraft(e.target.value)}
          onPaste={(e) => {
            const items = e.clipboardData?.items;
            if (!items) return;
            const imgFiles: File[] = [];
            for (let i = 0; i < items.length; i++) {
              const item = items[i];
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const f = item.getAsFile();
                if (f) imgFiles.push(f);
              }
            }
            if (imgFiles.length > 0) {
              e.preventDefault();
              void handleIngestImageFiles(imgFiles);
            }
          }}
          onDragOver={(e) => {
            if (e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
            const hasImages = files.some(
              (f) =>
                f.type.startsWith('image/') ||
                /\.(svg|png|jpe?g|gif|webp|bmp|avif)$/i.test(f.name)
            );
            if (hasImages) {
              e.preventDefault();
              void handleIngestImageFiles(files);
            }
          }}
          className={cn(
            'textarea-field [field-sizing:fixed] resize-y bg-card font-sans text-[13px] leading-relaxed',
            fillHeight && effectiveMode === 'write' && 'h-full min-h-[200px] flex-1',
            fillHeight && effectiveMode === 'split' && 'min-h-[150px] flex-1'
          )}
        />
      )}

      {(effectiveMode === 'preview' || effectiveMode === 'split') && (
        <div
          data-testid={`${testIdPrefix}-preview`}
          onClick={() => {
            if (effectiveMode === 'preview' && !draft.trim()) {
              setMode('write');
            }
          }}
          className={cn(
            'rounded-xl border bg-card px-4 py-3',
            effectiveMode === 'split'
              ? fillHeight
                ? 'min-h-[140px] flex-1 overflow-y-auto bg-subtle/45'
                : 'max-h-[380px] overflow-y-auto bg-subtle/45'
              : fillHeight
              ? 'min-h-[200px] flex-1 overflow-y-auto'
              : 'min-h-[160px]'
          )}
        >
          {draft.trim() ? (
            <RichContent markdown={draft} revealAllCloze={true} className="text-[13.5px]" />
          ) : (
            <div className="cursor-pointer py-6 text-center text-xs text-muted-foreground">
              暂无笔记内容，点击切回「编辑」开始书写推导总结...
            </div>
          )}
        </div>
      )}
    </div>
  );
};
