import React, { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

const DEFAULT_NOTE_WIDTH = 380;
const MIN_NOTE_WIDTH = 300;
const MAX_NOTE_WIDTH = 640;
const MIN_LEFT_ARTICLE_WIDTH = 440;

export function usePassageRightPanelWidth(
  storageKey = 'dmplan_passage_right_width_v1',
  defaultWidth = DEFAULT_NOTE_WIDTH
) {
  const [width, setWidth] = useState<number>(() => {
    if (typeof window === 'undefined' || !window.localStorage) return defaultWidth;
    const raw = Number(window.localStorage.getItem(storageKey));
    if (Number.isFinite(raw) && raw >= MIN_NOTE_WIDTH && raw <= MAX_NOTE_WIDTH) {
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
      e: React.MouseEvent<HTMLDivElement>,
      containerEl?: HTMLElement | null
    ) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = widthRef.current;
      const containerWidth = containerEl?.getBoundingClientRect().width || window.innerWidth;
      const effectiveMax = Math.max(
        MIN_NOTE_WIDTH,
        Math.min(MAX_NOTE_WIDTH, containerWidth - MIN_LEFT_ARTICLE_WIDTH)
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
          MIN_NOTE_WIDTH,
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
    [persistWidth]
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

interface PassageResizableHandleProps {
  isDragging?: boolean;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
  className?: string;
}

export const PassageResizableHandle: React.FC<PassageResizableHandleProps> = ({
  isDragging = false,
  onMouseDown,
  onDoubleClick,
  className,
}) => {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="左右拖动调节右侧笔记栏宽度"
      data-testid="passage-resize-handle"
      title="按住左右拖动调节笔记栏宽度（双击恢复默认宽度）"
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
      className={cn(
        'group/split hidden w-3.5 shrink-0 cursor-col-resize items-stretch justify-center select-none lg:flex',
        className
      )}
    >
      <div
        className={cn(
          'my-3 w-1 rounded-full bg-border/65 transition-all duration-150 group-hover/split:w-1.5 group-hover/split:bg-primary/65',
          isDragging && 'w-1.5 bg-primary shadow-[0_0_0_3px_rgba(20,184,134,0.18)]'
        )}
      />
    </div>
  );
};
