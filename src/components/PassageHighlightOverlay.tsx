import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  GripHorizontal,
  MessageSquarePlus,
  Pencil,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { HighlightColor, PassageHighlight } from '../types/models';
import { SelectionAnchorPayload } from '../core/domHighlighter';
import { RichContent } from './RichContent';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export const HIGHLIGHT_COLOR_META: Array<{
  id: HighlightColor;
  label: string;
  swatchClass: string;
  badgeClass: string;
}> = [
  {
    id: 'emerald',
    label: '翡翠 · 核心重点',
    swatchClass: 'bg-[#10b981] ring-[#10b981]/40',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  {
    id: 'amber',
    label: '琥珀 · 思考疑问',
    swatchClass: 'bg-[#f59e0b] ring-[#f59e0b]/40',
    badgeClass: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  {
    id: 'sky',
    label: '天蓝 · 定义概念',
    swatchClass: 'bg-[#0ea5e9] ring-[#0ea5e9]/40',
    badgeClass: 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
  {
    id: 'rose',
    label: '玫红 · 易错警示',
    swatchClass: 'bg-[#f43f5e] ring-[#f43f5e]/40',
    badgeClass: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
];

function clampFloatingPosition(
  top: number,
  left: number,
  popWidth: number,
  popHeight: number
): { top: number; left: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const margin = 8;
  const maxLeft = Math.max(margin, vw - popWidth - margin);
  const maxTop = Math.max(margin, vh - popHeight - margin);
  return {
    top: Math.max(margin, Math.min(maxTop, Math.round(top))),
    left: Math.max(margin, Math.min(maxLeft, Math.round(left))),
  };
}

function computeFloatingPosition(
  rect: DOMRect,
  popWidth: number,
  popHeightEstimate: number
): { top: number; left: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const centerX = rect.left + rect.width / 2;
  const clampedLeft = Math.max(
    12,
    Math.min(vw - popWidth - 12, Math.round(centerX - popWidth / 2))
  );

  // Prefer placing above selection; if near top edge of viewport, place right below selection
  const aboveTop = rect.top - popHeightEstimate - 10;
  const top =
    aboveTop >= 12
      ? Math.round(aboveTop)
      : Math.min(vh - popHeightEstimate - 12, Math.max(12, Math.round(rect.bottom + 10)));

  return { top, left: clampedLeft };
}

function isInteractiveDragTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'button, textarea, input, select, a, [role="button"], [data-no-floating-drag="true"]'
    )
  );
}

function useFloatingDrag(params: {
  resetKey: string | null;
  anchorRect: DOMRect | null;
  width: number;
  heightEst: number;
  boxRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { resetKey, anchorRect, width, heightEst, boxRef } = params;
  const [draggedPos, setDraggedPos] = useState<{ top: number; left: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setDraggedPos(null);
    setIsDragging(false);
  }, [resetKey]);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const effectivePos = useMemo(() => {
    if (!anchorRect) return { top: 12, left: 12 };
    if (draggedPos) {
      const actualH = boxRef.current?.offsetHeight || heightEst;
      return clampFloatingPosition(draggedPos.top, draggedPos.left, width, actualH);
    }
    return computeFloatingPosition(anchorRect, width, heightEst);
  }, [anchorRect, draggedPos, width, heightEst, boxRef]);

  const effectivePosRef = useRef(effectivePos);
  effectivePosRef.current = effectivePos;

  useEffect(() => {
    if (!draggedPos || typeof window === 'undefined') return;
    const onResize = () => {
      const actualH = boxRef.current?.offsetHeight || heightEst;
      setDraggedPos((prev) =>
        prev ? clampFloatingPosition(prev.top, prev.left, width, actualH) : prev
      );
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [draggedPos, width, heightEst, boxRef]);

  const beginDragAt = useCallback(
    (startX: number, startY: number) => {
      if (typeof window === 'undefined') return;
      cleanupDragRef.current?.();

      const originTop = effectivePosRef.current.top;
      const originLeft = effectivePosRef.current.left;
      const prevUserSelect =
        typeof document !== 'undefined' ? document.body.style.userSelect : '';
      if (typeof document !== 'undefined') {
        document.body.style.userSelect = 'none';
      }
      setIsDragging(true);

      const onMove = (ev: MouseEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const actualW = boxRef.current?.offsetWidth || width;
        const actualH = boxRef.current?.offsetHeight || heightEst;
        setDraggedPos(
          clampFloatingPosition(originTop + dy, originLeft + dx, actualW, actualH)
        );
      };

      const cleanup = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (typeof document !== 'undefined') {
          document.body.style.userSelect = prevUserSelect;
        }
        setIsDragging(false);
        cleanupDragRef.current = null;
      };

      const onUp = () => {
        cleanup();
      };

      cleanupDragRef.current = cleanup;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [boxRef, width, heightEst]
  );

  const onHandleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      beginDragAt(e.clientX, e.clientY);
    },
    [beginDragAt]
  );

  const onHeaderBarMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      if (isInteractiveDragTarget(e.target)) return;
      e.preventDefault();
      beginDragAt(e.clientX, e.clientY);
    },
    [beginDragAt]
  );

  const resetPosition = useCallback(() => {
    setDraggedPos(null);
  }, []);

  return {
    pos: effectivePos,
    isDragged: draggedPos !== null,
    isDragging,
    onHandleMouseDown,
    onHeaderBarMouseDown,
    resetPosition,
  };
}

interface SelectionFloatingToolbarProps {
  selection: SelectionAnchorPayload | null;
  onCreateHighlight: (params: {
    color: HighlightColor;
    note?: string;
    makeCloze?: boolean;
  }) => void;
  onDismiss: () => void;
  onDraftLockChange?: (locked: boolean) => void;
}

export const SelectionFloatingToolbar: React.FC<SelectionFloatingToolbarProps> = ({
  selection,
  onCreateHighlight,
  onDismiss,
  onDraftLockChange,
}) => {
  const [composingNote, setComposingNote] = useState(false);
  const [pickedColor, setPickedColor] = useState<HighlightColor>('emerald');
  const [draftNote, setDraftNote] = useState('');
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  const selectionResetKey = selection
    ? `${selection.quote}::${selection.prefix}::${selection.suffix}::${JSON.stringify(selection.mathAnchor)}`
    : null;

  useEffect(() => {
    setComposingNote(false);
    setDraftNote('');
    setPickedColor('emerald');
  }, [selectionResetKey]);

  const hasUnsavedDraft = Boolean(
    selection && composingNote && draftNote.trim().length > 0
  );
  const hasUnsavedDraftRef = useRef(hasUnsavedDraft);
  hasUnsavedDraftRef.current = hasUnsavedDraft;

  useEffect(() => {
    onDraftLockChange?.(hasUnsavedDraft);
  }, [hasUnsavedDraft, onDraftLockChange]);

  useEffect(() => {
    return () => {
      onDraftLockChange?.(false);
    };
  }, [onDraftLockChange]);

  useEffect(() => {
    if (!selection) return;
    const onPointerDown = (e: MouseEvent) => {
      if (toolbarRef.current?.contains(e.target as Node | null)) return;
      // Protect unsaved thought draft when user clicks/scrolls/copies underlying passage text
      if (hasUnsavedDraftRef.current) return;
      onDismiss();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selection, onDismiss]);

  const width = composingNote ? 360 : 308;
  const heightEst = composingNote ? 206 : 46;

  const {
    pos,
    isDragged,
    isDragging,
    onHandleMouseDown,
    onHeaderBarMouseDown,
    resetPosition,
  } = useFloatingDrag({
    resetKey: selectionResetKey,
    anchorRect: selection?.rect ?? null,
    width,
    heightEst,
    boxRef: toolbarRef,
  });

  if (!selection || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="划词高亮与批注工具条"
      data-testid="passage-selection-toolbar"
      style={{ top: pos.top, left: pos.left, width }}
      onMouseDown={(e) => {
        // Prevent losing selection when clicking toolbar buttons (except textarea)
        if ((e.target as HTMLElement).tagName !== 'TEXTAREA') {
          e.preventDefault();
        }
      }}
      className={cn(
        'fixed z-[65] rounded-xl border bg-popover/95 p-1.5 text-popover-foreground shadow-float backdrop-blur-md',
        !isDragged && !isDragging && 'animate-pop-in',
        isDragging && 'ring-2 ring-primary/35'
      )}
    >
      <div
        onMouseDown={onHeaderBarMouseDown}
        className={cn(
          'flex items-center justify-between gap-1 px-1',
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        )}
      >
        <div className="flex items-center gap-1.5">
          <div
            role="separator"
            aria-label="按住拖动批注窗口"
            data-testid="hl-drag-handle"
            title="按住自由拖动位置（双击复位）"
            onMouseDown={onHandleMouseDown}
            onDoubleClick={resetPosition}
            className={cn(
              'inline-flex h-6 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground',
              isDragging ? 'cursor-grabbing text-primary' : 'cursor-grab'
            )}
          >
            <GripHorizontal className="size-3.5 rotate-90" />
          </div>

          <div className="flex items-center gap-1.5" role="group" aria-label="选择荧光笔颜色">
            {HIGHLIGHT_COLOR_META.map((c) => (
              <button
                key={c.id}
                type="button"
                data-testid={`hl-color-btn-${c.id}`}
                title={composingNote ? `设为${c.label}` : `以「${c.label}」直接划线`}
                onClick={() => {
                  if (composingNote) {
                    setPickedColor(c.id);
                  } else {
                    onCreateHighlight({ color: c.id });
                  }
                }}
                className={cn(
                  'size-5 cursor-pointer rounded-full transition-transform hover:scale-115 focus-visible:ring-2',
                  c.swatchClass,
                  composingNote && pickedColor === c.id && 'scale-115 ring-2 ring-offset-1 ring-offset-popover'
                )}
              />
            ))}
          </div>
        </div>

        <div className="mx-0.5 h-4 w-px bg-border" />

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            data-testid="hl-open-note-btn"
            onClick={() => setComposingNote((v) => !v)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors hover:bg-muted',
              composingNote && 'bg-primary/12 text-primary'
            )}
          >
            <MessageSquarePlus className="size-3.5 text-primary" />
            <span>写想法</span>
          </button>

          <button
            type="button"
            data-testid="hl-extract-cloze-btn"
            onClick={() =>
              onCreateHighlight({
                color: pickedColor,
                note: draftNote.trim() || undefined,
                makeCloze: true,
              })
            }
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/12"
            title="划线并同步提炼为间隔重复挖空闪卡"
          >
            <Sparkles className="size-3.5" />
            <span>转闪卡</span>
          </button>

          {composingNote && (
            <button
              type="button"
              data-testid="hl-close-btn"
              aria-label="关闭写想法窗口"
              title="关闭窗口 (Esc)"
              onClick={onDismiss}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {composingNote && (
        <div className="mt-2 flex flex-col gap-2 border-t pt-2">
          <div className="line-clamp-2 rounded-md bg-subtle px-2 py-1 text-[11.5px] text-muted-foreground">
            “{selection.quote}”
          </div>
          <Textarea
            autoFocus
            rows={3}
            data-testid="hl-note-textarea"
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                onCreateHighlight({
                  color: pickedColor,
                  note: draftNote.trim() || undefined,
                });
              }
            }}
            placeholder="记录对此句的推导理解、反例或疑问（支持 Markdown 与 $公式$，Ctrl+Enter 保存）..."
            className="min-h-[76px] max-h-[50vh] resize-y bg-card text-xs leading-relaxed [field-sizing:fixed]"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              Ctrl + Enter 保存 · 顶部可拖动
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onDismiss}
              >
                取消
              </Button>
              <Button
                type="button"
                size="xs"
                data-testid="hl-save-note-btn"
                onClick={() =>
                  onCreateHighlight({
                    color: pickedColor,
                    note: draftNote.trim() || undefined,
                  })
                }
              >
                <Check className="size-3" />
                <span>保存划线批注</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};

interface ActiveHighlightPopoverProps {
  highlight: PassageHighlight | null;
  anchorRect: DOMRect | null;
  onUpdateHighlight: (
    highlightId: string,
    patch: Partial<Pick<PassageHighlight, 'color' | 'note'>>
  ) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onConvertToCloze?: (highlight: PassageHighlight) => void;
  onClose: () => void;
}

export const ActiveHighlightPopover: React.FC<ActiveHighlightPopoverProps> = ({
  highlight,
  anchorRect,
  onUpdateHighlight,
  onDeleteHighlight,
  onConvertToCloze,
  onClose,
}) => {
  const [editing, setEditing] = useState(false);
  const [draftNote, setDraftNote] = useState('');
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!highlight) return;
    setDraftNote(highlight.note || '');
    setEditing(!highlight.note);
  }, [highlight?.id]);

  const savedNote = highlight?.note || '';
  const hasUnsavedEdit = Boolean(
    highlight &&
      editing &&
      draftNote.trim().length > 0 &&
      draftNote.trim() !== savedNote.trim()
  );
  const hasUnsavedEditRef = useRef(hasUnsavedEdit);
  hasUnsavedEditRef.current = hasUnsavedEdit;

  useEffect(() => {
    if (!highlight) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popRef.current?.contains(e.target as Node | null)) return;
      if (hasUnsavedEditRef.current) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [highlight, onClose]);

  const width = 356;
  const heightEst = 206;

  const {
    pos,
    isDragged,
    isDragging,
    onHandleMouseDown,
    onHeaderBarMouseDown,
    resetPosition,
  } = useFloatingDrag({
    resetKey: highlight?.id ?? null,
    anchorRect,
    width,
    heightEst,
    boxRef: popRef,
  });

  if (!highlight || !anchorRect || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={popRef}
      role="dialog"
      aria-label="编辑划线批注"
      data-testid="passage-highlight-popover"
      style={{ top: pos.top, left: pos.left, width }}
      className={cn(
        'fixed z-[65] flex flex-col gap-2.5 rounded-xl border bg-popover p-3 text-popover-foreground shadow-float',
        !isDragged && !isDragging && 'animate-pop-in',
        isDragging && 'ring-2 ring-primary/35'
      )}
    >
      <div
        onMouseDown={onHeaderBarMouseDown}
        className={cn(
          'flex items-center justify-between gap-2',
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        )}
      >
        <div className="flex items-center gap-1.5">
          <div
            role="separator"
            aria-label="按住拖动批注气泡"
            data-testid="hl-pop-drag-handle"
            title="按住自由拖动位置（双击复位）"
            onMouseDown={onHandleMouseDown}
            onDoubleClick={resetPosition}
            className={cn(
              'inline-flex h-6 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground',
              isDragging ? 'cursor-grabbing text-primary' : 'cursor-grab'
            )}
          >
            <GripHorizontal className="size-3.5 rotate-90" />
          </div>

          {HIGHLIGHT_COLOR_META.map((c) => (
            <button
              key={c.id}
              type="button"
              data-testid={`hl-pop-color-${c.id}`}
              title={`切换为${c.label}`}
              onClick={() => onUpdateHighlight(highlight.id, { color: c.id })}
              className={cn(
                'size-4.5 cursor-pointer rounded-full transition-transform hover:scale-115',
                c.swatchClass,
                highlight.color === c.id && 'scale-115 ring-2 ring-offset-1 ring-offset-popover'
              )}
            />
          ))}
        </div>

        <div className="flex items-center gap-1">
          {onConvertToCloze && !highlight.createdCardId && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-testid="hl-pop-to-cloze-btn"
              onClick={() => {
                onConvertToCloze(highlight);
                onClose();
              }}
              className="text-primary"
            >
              <Sparkles className="size-3" />
              <span>转闪卡</span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-testid="hl-pop-edit-btn"
            title="编辑批注"
            onClick={() => setEditing((v) => !v)}
          >
            <Pencil className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-testid="hl-pop-delete-btn"
            title="删除此条划线与批注"
            className="text-again hover:bg-again-soft hover:text-again"
            onClick={() => {
              onDeleteHighlight(highlight.id);
              onClose();
            }}
          >
            <Trash2 className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="关闭批注气泡"
            onClick={onClose}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="line-clamp-2 rounded-md border-l-2 border-primary bg-subtle px-2.5 py-1.5 text-xs text-muted-foreground">
        “{highlight.quote}”
      </div>

      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            autoFocus
            rows={3}
            data-testid="hl-pop-textarea"
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                onUpdateHighlight(highlight.id, { note: draftNote.trim() || undefined });
                setEditing(false);
              }
            }}
            placeholder="补充个人思考或公式注记（支持 Markdown / KaTeX）..."
            className="min-h-[76px] max-h-[50vh] resize-y bg-card text-xs leading-relaxed [field-sizing:fixed]"
          />
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] text-muted-foreground">
              Ctrl + Enter 保存 · 顶部可拖动
            </span>
            <div className="flex items-center gap-1.5">
              {highlight.note ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setDraftNote(highlight.note || '');
                    setEditing(false);
                  }}
                >
                  取消
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={onClose}
                >
                  取消
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                data-testid="hl-pop-save-btn"
                onClick={() => {
                  onUpdateHighlight(highlight.id, { note: draftNote.trim() || undefined });
                  if (draftNote.trim()) {
                    setEditing(false);
                  } else {
                    onClose();
                  }
                }}
              >
                <Check className="size-3" />
                <span>保存</span>
              </Button>
            </div>
          </div>
        </div>
      ) : highlight.note ? (
        <div
          onClick={() => setEditing(true)}
          title="点击修改批注"
          className="max-h-[180px] cursor-pointer overflow-y-auto rounded-lg bg-subtle/60 px-2.5 py-2 text-xs hover:bg-subtle"
        >
          <RichContent markdown={highlight.note} revealAllCloze={true} className="text-xs" />
        </div>
      ) : null}
    </div>,
    document.body
  );
};
