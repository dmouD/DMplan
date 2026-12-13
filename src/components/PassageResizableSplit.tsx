import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GripHorizontal, GripVertical } from 'lucide-react';
import { cn } from '@/lib/utils';

const DEFAULT_NOTE_WIDTH = 380;
const MIN_NOTE_WIDTH = 280;
const MAX_NOTE_WIDTH = 960;
const MIN_LEFT_ARTICLE_WIDTH = 360;

const DEFAULT_NOTE_HEIGHT = 520;
const MIN_NOTE_HEIGHT = 260;
const MAX_NOTE_HEIGHT = 1400;

export function usePassageRightPanelWidth(
  storageKey = 'dmplan_passage_right_width_v1',
  defaultWidth = DEFAULT_NOTE_WIDTH,
  limits?: { minWidth?: number; maxWidth?: number; minLeftWidth?: number }
) {
  const minW = limits?.minWidth ?? MIN_NOTE_WIDTH;
  const maxW = limits?.maxWidth ?? MAX_NOTE_WIDTH;
  const minLeftW = limits?.minLeftWidth ?? MIN_LEFT_ARTICLE_WIDTH;

  const [width, setWidth] = useState<number>(() => {
    if (typeof window === 'undefined' || !window.localStorage) return defaultWidth;
    const raw = Number(window.localStorage.getItem(storageKey));
    if (Number.isFinite(raw) && raw >= minW && raw <= maxW) {
      return Math.round(raw);
    }
    return defaultWidth;
  });
  const [isDragging, setIsDragging] = useState(false);
  const widthRef = useRef(width);
  widthRef.current = width;

  const persistWidth = useCallback(
    (val: number) => {
      try {
        window.localStorage?.setItem(storageKey, String(Math.round(val)));
      } catch {
        // Ignore storage quota errors
      }
    },
    [storageKey]
  );

  const resetWidth = useCallback(() => {
    widthRef.current = defaultWidth;
    setWidth(defaultWidth);
    persistWidth(defaultWidth);
  }, [defaultWidth, persistWidth]);

  const startResize = useCallback(
    (
      e: React.MouseEvent<HTMLElement>,
      containerEl?: HTMLElement | null
    ) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = widthRef.current;
      const measuredContainerW = containerEl?.getBoundingClientRect().width || 0;
      const viewportW = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440;
      // Allow widening up to 65% of viewport / maxW (up to 960px) while keeping left content readable
      const availBasis = Math.max(measuredContainerW, Math.floor(viewportW * 0.94));
      const effectiveMax = Math.max(
        minW,
        Math.min(
          maxW,
          Math.floor(viewportW * 0.65),
          availBasis - minLeftW
        )
      );

      setIsDragging(true);
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMouseMove = (moveEv: MouseEvent) => {
        // Dragging handle left (smaller clientX) widens the right panel; dragging right narrows it
        const delta = startX - moveEv.clientX;
        const next = Math.max(
          minW,
          Math.min(effectiveMax, Math.round(startWidth + delta))
        );
        widthRef.current = next;
        setWidth(next);
      };

      const onMouseUp = () => {
        setIsDragging(false);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        persistWidth(widthRef.current);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [minW, maxW, minLeftW, persistWidth]
  );

  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, []);

  return {
    width,
    setWidth,
    isDragging,
    resetWidth,
    startResize,
  };
}

export function usePassageNoteHeight(
  storageKey = 'dmplan_passage_note_height_v1',
  defaultHeight = DEFAULT_NOTE_HEIGHT,
  limits?: { minHeight?: number; maxHeight?: number }
) {
  const minH = limits?.minHeight ?? MIN_NOTE_HEIGHT;
  const maxH = limits?.maxHeight ?? MAX_NOTE_HEIGHT;

  const [height, setHeight] = useState<number>(() => {
    if (typeof window === 'undefined' || !window.localStorage) return defaultHeight;
    const raw = Number(window.localStorage.getItem(storageKey));
    if (Number.isFinite(raw) && raw >= minH && raw <= maxH) {
      return Math.round(raw);
    }
    return defaultHeight;
  });
  const [isDraggingHeight, setIsDraggingHeight] = useState(false);
  const heightRef = useRef(height);
  heightRef.current = height;

  const persistHeight = useCallback(
    (val: number) => {
      try {
        window.localStorage?.setItem(storageKey, String(Math.round(val)));
      } catch {
        // Ignore storage quota errors
      }
    },
    [storageKey]
  );

  const resetHeight = useCallback(() => {
    heightRef.current = defaultHeight;
    setHeight(defaultHeight);
    persistHeight(defaultHeight);
  }, [defaultHeight, persistHeight]);

  const startHeightResize = useCallback(
    (
      e: React.MouseEvent<HTMLElement>,
      panelEl?: HTMLElement | null
    ) => {
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      const rectH = panelEl?.getBoundingClientRect().height || 0;
      const startHeight = rectH > 40 ? Math.round(rectH) : heightRef.current;

      setIsDraggingHeight(true);
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'ns-resize';
      document.body.style.userSelect = 'none';

      const onMouseMove = (moveEv: MouseEvent) => {
        const deltaY = moveEv.clientY - startY;
        const next = Math.max(
          minH,
          Math.min(maxH, Math.round(startHeight + deltaY))
        );
        heightRef.current = next;
        setHeight(next);
      };

      const onMouseUp = () => {
        setIsDraggingHeight(false);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        persistHeight(heightRef.current);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [minH, maxH, persistHeight]
  );

  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, []);

  return {
    height,
    setHeight,
    isDraggingHeight,
    resetHeight,
    startHeightResize,
  };
}

interface PassageResizableHandleProps {
  isDragging?: boolean;
  /** When true, mounts flush onto the left border of a `relative` Note panel so it sticks & resizes 1-to-1 with the Note panel. */
  docked?: boolean;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
  testId?: string;
  className?: string;
}

export const PassageResizableHandle: React.FC<PassageResizableHandleProps> = ({
  isDragging = false,
  docked = false,
  onMouseDown,
  onDoubleClick,
  testId = 'passage-resize-handle',
  className,
}) => {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="左右拖动调节右侧笔记栏宽度"
      data-testid={testId}
      title="按住左右拖动加宽或收窄笔记栏（双击恢复默认宽度）"
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
      className={cn(
        'group/split hidden cursor-col-resize items-center justify-center select-none lg:flex',
        docked
          ? 'absolute inset-y-3 -left-2 z-20 w-4'
          : 'relative w-4 shrink-0',
        className
      )}
    >
      <div
        className={cn(
          docked ? 'h-full' : 'h-[calc(100%-24px)] min-h-[120px]',
          'w-1 rounded-full bg-border/75 transition-all duration-150 group-hover/split:w-1.5 group-hover/split:bg-primary/70',
          isDragging && 'w-1.5 bg-primary shadow-[0_0_0_3px_rgba(20,184,134,0.18)]'
        )}
      />
      <span
        className={cn(
          'pointer-events-none absolute top-1/2 left-1/2 flex h-7 w-3.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-2xs transition-all duration-150 group-hover/split:border-primary/50 group-hover/split:text-primary',
          isDragging && 'border-primary bg-primary/10 text-primary'
        )}
      >
        <GripVertical className="size-3" />
      </span>
    </div>
  );
};

interface PassageBottomResizeHandleProps {
  isDragging?: boolean;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
  testId?: string;
  className?: string;
}

export const PassageBottomResizeHandle: React.FC<PassageBottomResizeHandleProps> = ({
  isDragging = false,
  onMouseDown,
  onDoubleClick,
  testId = 'passage-height-resize-handle',
  className,
}) => {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="上下拖动调节笔记栏高度"
      data-testid={testId}
      title="按住上下拖动拉长或缩短笔记栏高度（双击恢复默认高度）"
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
      className={cn(
        'group/hsplit -mx-2 -mb-2 flex h-5 shrink-0 cursor-ns-resize items-center justify-center rounded-b-xl select-none transition-colors hover:bg-primary/[0.06]',
        isDragging && 'bg-primary/10',
        className
      )}
    >
      <div
        className={cn(
          'flex h-3.5 w-11 items-center justify-center rounded-full border border-transparent text-muted-foreground/75 transition-all duration-150 group-hover/hsplit:border-primary/35 group-hover/hsplit:bg-card group-hover/hsplit:text-primary',
          isDragging && 'border-primary bg-card text-primary shadow-2xs'
        )}
      >
        <GripHorizontal className="size-3.5" />
      </div>
    </div>
  );
};
