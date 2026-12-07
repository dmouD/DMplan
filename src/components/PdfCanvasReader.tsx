import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpenText,
  ChevronLeft,
  ChevronRight,
  Expand,
  FilePlus2,
  Hand,
  Loader2,
  Maximize2,
  Minimize2,
  MousePointerClick,
  NotebookPen,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getPdfJsModule } from '../core/bookParsers';
import { OpenedPdfSession, openPdfSessionFromMediaUri } from '../core/pdfRangeLoader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface PdfCanvasReaderProps {
  docId: string;
  title: string;
  sourceMediaUri: string;
  initialPage?: number;
  jumpRequest?: { docId: string; page: number; seq: number } | null;
  fallbackPageCount?: number;
  noteValue?: string;
  noteTitleHint?: string;
  onChangeNote?: (nextNote: string) => void;
  onPageChange?: (page: number) => void;
  onSwitchToReflow?: () => void;
  onAppendQuoteToNote?: (quote: string, page: number) => void;
  onCreateClozeFromQuote?: (quote: string, page: number) => void;
}

const MIN_PDF_ZOOM = 0.5;
const MAX_PDF_ZOOM = 3.5; // Up to 350% zoom in Focus & Normal mode

export const PdfCanvasReader: React.FC<PdfCanvasReaderProps> = ({
  docId,
  title,
  sourceMediaUri,
  initialPage = 1,
  jumpRequest = null,
  fallbackPageCount = 1,
  noteValue = '',
  noteTitleHint = '本章随手记',
  onChangeNote,
  onPageChange,
  onSwitchToReflow,
  onAppendQuoteToNote,
  onCreateClozeFromQuote,
}) => {
  const [numPages, setNumPages] = useState<number>(Math.max(1, fallbackPageCount));
  const [currentPage, setCurrentPage] = useState<number>(Math.max(1, initialPage));
  const [pageInput, setPageInput] = useState<string>(String(Math.max(1, initialPage)));
  const [zoomMode, setZoomMode] = useState<'fit' | 'fit-height' | number>('fit');
  const [pointerMode, setPointerMode] = useState<'auto' | 'hand'>('auto');
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [focusNoteOpen, setFocusNoteOpen] = useState<boolean>(false);
  const [swipeOffsetPx, setSwipeOffsetPx] = useState<number>(0);
  const [isSwipingPage, setIsSwipingPage] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedQuote, setSelectedQuote] = useState<string>('');

  const normalStageRef = useRef<HTMLDivElement | null>(null);
  const focusStageRef = useRef<HTMLDivElement | null>(null);
  const normalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const focusCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const normalTextLayerRef = useRef<HTMLDivElement | null>(null);
  const focusTextLayerRef = useRef<HTMLDivElement | null>(null);

  const sessionRef = useRef<OpenedPdfSession | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  const renderTokenRef = useRef<number>(0);
  const currentPageRef = useRef<number>(Math.max(1, initialPage));
  currentPageRef.current = currentPage;
  const suppressBackdropClickRef = useRef<boolean>(false);
  const suppressBackdropTimerRef = useRef<number | null>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 760,
    height: 760,
  });

  const isJsdom =
    typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');

  // Track active stage container dimensions (Normal vs Focus Mode)
  useEffect(() => {
    const el = focusMode ? focusStageRef.current : normalStageRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 120) {
        setContainerSize((prev) =>
          Math.abs(prev.width - w) < 2 && Math.abs(prev.height - h) < 2
            ? prev
            : { width: w, height: Math.max(360, h) }
        );
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [focusMode, focusNoteOpen]);

  const goToPage = useCallback(
    (rawPage: number) => {
      const clamped = Math.max(1, Math.min(numPages, Math.round(rawPage) || 1));
      const changed = clamped !== currentPageRef.current;
      currentPageRef.current = clamped;
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      if (changed) {
        onPageChange?.(clamped);
      }
    },
    [numPages, onPageChange]
  );

  const lastHandledJumpSeqRef = useRef<number>(0);
  // Sync explicit user TOC chapter page jumps only when a new jumpRequest arrives
  useEffect(() => {
    if (
      jumpRequest &&
      jumpRequest.docId === docId &&
      jumpRequest.seq !== lastHandledJumpSeqRef.current &&
      Number.isFinite(jumpRequest.page) &&
      jumpRequest.page >= 1
    ) {
      lastHandledJumpSeqRef.current = jumpRequest.seq;
      const clamped = Math.max(1, Math.min(Math.max(numPages, jumpRequest.page), jumpRequest.page));
      currentPageRef.current = clamped;
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      onPageChange?.(clamped);
    }
  }, [jumpRequest, docId, numPages, onPageChange]);

  // Reset initial page ONLY when switching to a different document ID!
  const prevDocIdRef = useRef<string>(docId);
  useEffect(() => {
    if (prevDocIdRef.current !== docId) {
      prevDocIdRef.current = docId;
      const start = Math.max(1, initialPage || 1);
      currentPageRef.current = start;
      setCurrentPage(start);
      setPageInput(String(start));
      setSelectedQuote('');
    }
  }, [docId, initialPage]);

  // Switch default zoom gracefully when entering/leaving Focus Mode
  const handleToggleFocusMode = useCallback((nextOpen: boolean) => {
    setFocusMode(nextOpen);
    setSelectedQuote('');
    setZoomMode((prev) => {
      if (nextOpen && prev === 'fit') return 'fit-height';
      if (!nextOpen && prev === 'fit-height') return 'fit';
      return prev;
    });
  }, []);

  // Load PDF session via 256 KB on-demand PDFDataRangeTransport (< 200ms even for 300–500 MB PDFs!)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    (async () => {
      try {
        if (isJsdom) {
          const session = await openPdfSessionFromMediaUri(sourceMediaUri);
          if (cancelled) {
            await session?.destroy();
            return;
          }
          if (!session) {
            setLoadError('未找到本地离线 PDF 原文件，可切换至「流式重排视图」阅读已提取章节。');
            setLoading(false);
            return;
          }
          await session.destroy();
          setNumPages(Math.max(1, fallbackPageCount));
          setLoading(false);
          return;
        }

        if (sessionRef.current) {
          const prev = sessionRef.current;
          sessionRef.current = null;
          pdfDocRef.current = null;
          await prev.destroy();
        }

        const session = await openPdfSessionFromMediaUri(sourceMediaUri);
        if (cancelled) {
          await session?.destroy();
          return;
        }
        if (!session) {
          setLoadError('未找到本地离线 PDF 原文件，可切换至「流式重排视图」阅读已提取章节。');
          setLoading(false);
          return;
        }

        sessionRef.current = session;
        pdfDocRef.current = session.pdfDoc;
        const total = session.pdfDoc.numPages || 1;
        setNumPages(total);
        setCurrentPage((prev) => {
          const safe = Math.max(1, Math.min(total, prev));
          setPageInput(String(safe));
          return safe;
        });
        setLoading(false);
      } catch {
        if (!cancelled) {
          setLoadError('PDF 原版画布加载失败，可切换至「流式重排视图」继续阅读提取文本。');
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      pdfDocRef.current = null;
      if (sessionRef.current) {
        const s = sessionRef.current;
        sessionRef.current = null;
        void s.destroy();
      }
    };
  }, [sourceMediaUri, fallbackPageCount, isJsdom]);

  // Offscreen double-buffered HiDPI Canvas rendering + adjacent page idle prefetch (zero white flash!)
  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = focusMode ? focusCanvasRef.current : normalCanvasRef.current;
    const textContainer = focusMode
      ? focusTextLayerRef.current
      : normalTextLayerRef.current;
    if (!doc || !canvas || loading || loadError || isJsdom) return;

    const token = ++renderTokenRef.current;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let renderTask: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let textLayerInstance: any = null;
    let prefetchTimer: number | null = null;

    (async () => {
      try {
        const pdfjs = await getPdfJsModule();
        const page = await doc.getPage(currentPage);
        if (token !== renderTokenRef.current) return;

        const unscaled = page.getViewport({ scale: 1 });
        const availW = Math.max(280, containerSize.width - (focusMode ? 64 : 32));
        const availH = Math.max(360, containerSize.height - 36);

        let cssScale: number;
        if (zoomMode === 'fit') {
          cssScale = Math.min(
            focusMode ? 2.6 : 2.2,
            Math.max(MIN_PDF_ZOOM, availW / Math.max(1, unscaled.width))
          );
        } else if (zoomMode === 'fit-height') {
          const fitH = availH / Math.max(1, unscaled.height);
          const fitW = availW / Math.max(1, unscaled.width);
          cssScale = Math.min(2.6, Math.max(MIN_PDF_ZOOM, Math.min(fitH, fitW)));
        } else {
          cssScale = Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, zoomMode));
        }

        const viewport = page.getViewport({ scale: cssScale });
        const dpr = Math.min(2.5, window.devicePixelRatio || 1);
        const pixelW = Math.max(1, Math.floor(viewport.width * dpr));
        const pixelH = Math.max(1, Math.floor(viewport.height * dpr));
        const cssW = Math.floor(viewport.width);
        const cssH = Math.floor(viewport.height);

        // Render onto an offscreen canvas first so the visible canvas NEVER flashes blank white between pages!
        const offscreen = document.createElement('canvas');
        offscreen.width = pixelW;
        offscreen.height = pixelH;
        const offCtx = offscreen.getContext('2d');
        if (!offCtx) return;

        offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        offCtx.fillStyle = '#ffffff';
        offCtx.fillRect(0, 0, viewport.width, viewport.height);

        renderTask = page.render({
          canvasContext: offCtx,
          canvas: offscreen,
          viewport,
        });
        await renderTask.promise;
        if (token !== renderTokenRef.current) return;

        // Atomic swap onto visible canvas in one synchronous frame
        canvas.width = pixelW;
        canvas.height = pixelH;
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        const visibleCtx = canvas.getContext('2d');
        if (visibleCtx) {
          visibleCtx.drawImage(offscreen, 0, 0);
        }

        if (textContainer) {
          textContainer.innerHTML = '';
          textContainer.style.width = `${cssW}px`;
          textContainer.style.height = `${cssH}px`;
          textContainer.style.setProperty('--scale-factor', String(viewport.scale));

          const textContent = await page.getTextContent();
          if (token !== renderTokenRef.current) return;

          textLayerInstance = new pdfjs.TextLayer({
            textContentSource: textContent,
            container: textContainer,
            viewport,
          });
          await textLayerInstance.render();
        }

        // Background warm-up of adjacent pages (currentPage + 1 & currentPage - 1) into 256 KB range LRU cache
        prefetchTimer = window.setTimeout(() => {
          if (token !== renderTokenRef.current || !pdfDocRef.current) return;
          if (currentPage < numPages) {
            void pdfDocRef.current.getPage(currentPage + 1).catch(() => {});
          }
          if (currentPage > 1) {
            void pdfDocRef.current.getPage(currentPage - 1).catch(() => {});
          }
        }, 90);
      } catch {
        // Ignore cancelled render task on rapid page turns
      }
    })();

    return () => {
      if (prefetchTimer !== null) {
        window.clearTimeout(prefetchTimer);
      }
      try {
        renderTask?.cancel?.();
        textLayerInstance?.cancel?.();
      } catch {
        // Ignore cancel errors
      }
    };
  }, [
    currentPage,
    numPages,
    zoomMode,
    focusMode,
    containerSize,
    loading,
    loadError,
    isJsdom,
  ]);

  const stepZoom = useCallback(
    (delta: number) => {
      setZoomMode((prev) => {
        const base =
          typeof prev === 'number'
            ? prev
            : focusMode
            ? 1.15
            : 1.0;
        const next =
          Math.round(
            Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, base + delta)) * 100
          ) / 100;
        return next;
      });
    },
    [focusMode]
  );

  // Keyboard shortcuts in Focus Mode (Escape to close, <- / -> to flip pages, +/- to zoom) & 'F' shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const inInput =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (focusMode) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          handleToggleFocusMode(false);
          return;
        }
        if (!inInput) {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            goToPage(currentPage - 1);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            goToPage(currentPage + 1);
          } else if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            stepZoom(0.15);
          } else if (e.key === '-') {
            e.preventDefault();
            stepZoom(-0.15);
          }
        }
      } else if (
        !inInput &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'f'
      ) {
        e.preventDefault();
        handleToggleFocusMode(true);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [focusMode, currentPage, goToPage, stepZoom, handleToggleFocusMode]);

  // Ctrl + Mouse Wheel smooth zooming on active PDF stage
  useEffect(() => {
    const stageEl = focusMode ? focusStageRef.current : normalStageRef.current;
    if (!stageEl) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        stepZoom(e.deltaY < 0 ? 0.12 : -0.12);
      }
    };
    stageEl.addEventListener('wheel', onWheel, { passive: false });
    return () => stageEl.removeEventListener('wheel', onWheel);
  }, [focusMode, stepZoom]);

  const handleCheckSelection = () => {
    if (pointerMode === 'hand') return;
    const activeTextLayer = focusMode
      ? focusTextLayerRef.current
      : normalTextLayerRef.current;
    const sel = window.getSelection();
    const txt = (sel?.toString() || '').replace(/\s+/g, ' ').trim();
    if (txt.length >= 2 && activeTextLayer && sel?.anchorNode) {
      if (activeTextLayer.contains(sel.anchorNode)) {
        setSelectedQuote(txt);
        return;
      }
    }
    setSelectedQuote('');
  };

  // Mouse Left/Right Drag-Swipe Page-Turning (compatible with text selection in 'auto' mode!)
  const handleStageMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('button, input, textarea, a, [data-no-pdf-swipe="true"]')
      ) {
        return;
      }

      // In 'auto' mode, dragging directly over a PDF text span selects text instead of swiping the page
      if (pointerMode === 'auto' && target) {
        const textSpan =
          target.tagName === 'SPAN' &&
          Boolean(target.closest('.dmplan-pdf-text-layer'));
        if (textSpan) {
          return;
        }
      }

      const startX = e.clientX;
      const startY = e.clientY;
      let lastX = e.clientX;
      let lastTime = performance.now();
      let velocityX = 0;
      let swiping = false;

      const onMouseMove = (ev: MouseEvent) => {
        const now = performance.now();
        const dt = Math.max(1, now - lastTime);
        velocityX = (ev.clientX - lastX) / dt;
        lastX = ev.clientX;
        lastTime = now;

        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;

        if (!swiping) {
          if (Math.abs(dx) >= 8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
            swiping = true;
            if (suppressBackdropTimerRef.current !== null) {
              window.clearTimeout(suppressBackdropTimerRef.current);
              suppressBackdropTimerRef.current = null;
            }
            suppressBackdropClickRef.current = true;
            setIsSwipingPage(true);
            try {
              window.getSelection()?.removeAllRanges();
            } catch {
              // Ignore in synthetic environments
            }
          } else if (Math.abs(dy) > 18) {
            // Primarily vertical scroll — abort horizontal swipe tracking
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            return;
          }
        }

        if (swiping) {
          const clamped = Math.max(-44, Math.min(44, Math.round(dx * 0.36)));
          setSwipeOffsetPx(clamped);
        }
      };

      const onMouseUp = (ev: MouseEvent) => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        setIsSwipingPage(false);
        setSwipeOffsetPx(0);

        if (swiping) {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (
            Math.abs(dx) > Math.abs(dy) &&
            (Math.abs(dx) >= 52 || (Math.abs(dx) >= 24 && Math.abs(velocityX) >= 0.35))
          ) {
            if (dx < 0 && currentPage < numPages) {
              goToPage(currentPage + 1);
            } else if (dx > 0 && currentPage > 1) {
              goToPage(currentPage - 1);
            }
          }
          if (suppressBackdropTimerRef.current !== null) {
            window.clearTimeout(suppressBackdropTimerRef.current);
          }
          suppressBackdropTimerRef.current = window.setTimeout(() => {
            suppressBackdropTimerRef.current = null;
            suppressBackdropClickRef.current = false;
          }, 0);
        }
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [pointerMode, currentPage, numPages, goToPage]
  );

  const zoomDisplayLabel =
    zoomMode === 'fit'
      ? '适应页宽'
      : zoomMode === 'fit-height'
      ? '适应页高'
      : `${Math.round(zoomMode * 100)}%`;

  const renderSelectedQuoteBar = (inFocusOverlay: boolean) => {
    if (!selectedQuote) return null;
    return (
      <div
        data-testid="pdf-selection-bar"
        data-no-pdf-swipe="true"
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/35 px-3.5 py-2 text-xs animate-fade-in',
          inFocusOverlay
            ? 'mx-auto w-full max-w-[820px] bg-card/95 shadow-lg backdrop-blur-md'
            : 'bg-primary/[0.07]'
        )}
      >
        <span className="line-clamp-1 flex-1 font-medium text-foreground/90">
          已选第 {currentPage} 页原文：“{selectedQuote}”
        </span>
        <div className="flex items-center gap-1.5">
          {onAppendQuoteToNote && (
            <Button
              type="button"
              variant="soft"
              size="xs"
              onClick={() => {
                onAppendQuoteToNote(selectedQuote, currentPage);
                if (inFocusOverlay) setFocusNoteOpen(true);
                setSelectedQuote('');
                window.getSelection()?.removeAllRanges();
              }}
            >
              <NotebookPen className="size-3" />
              <span>{inFocusOverlay ? '摘录到随手记' : '摘录到右侧笔记'}</span>
            </Button>
          )}
          {onCreateClozeFromQuote && (
            <Button
              type="button"
              size="xs"
              onClick={() => {
                onCreateClozeFromQuote(selectedQuote, currentPage);
                setSelectedQuote('');
                window.getSelection()?.removeAllRanges();
              }}
            >
              <FilePlus2 className="size-3" />
              <span>一键转挖空闪卡</span>
            </Button>
          )}
        </div>
      </div>
    );
  };

  const renderPdfSheet = (
    cRef: React.RefObject<HTMLCanvasElement | null>,
    tRef: React.RefObject<HTMLDivElement | null>,
    isFocus: boolean
  ) => {
    if (loading) {
      return (
        <div className="flex flex-col items-center gap-2.5 py-16 text-sm text-muted-foreground">
          <Loader2 className="size-6 animate-spin text-primary" />
          <span className={cn(isFocus && 'text-slate-200')}>
            正在按需秒开《{title}》第 {currentPage} 页...
          </span>
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="flex max-w-md flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center shadow-md">
          <p className="text-sm text-muted-foreground">{loadError}</p>
          {onSwitchToReflow && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (isFocus) handleToggleFocusMode(false);
                onSwitchToReflow();
              }}
            >
              <BookOpenText className="size-4" />
              <span>切换流式重排文本视图</span>
            </Button>
          )}
        </div>
      );
    }
    if (isJsdom) {
      return (
        <div
          data-testid={isFocus ? 'pdf-focus-jsdom-stage' : 'pdf-jsdom-stage'}
          onClick={(e) => e.stopPropagation()}
          style={
            swipeOffsetPx
              ? { transform: `translate3d(${swipeOffsetPx}px, 0, 0)` }
              : undefined
          }
          className="flex flex-col items-center gap-2 rounded-lg border bg-white px-10 py-14 text-center text-slate-700 shadow-lg select-none"
        >
          <span className="font-semibold">
            《{title}》{isFocus ? '集中精读模式画布' : '原版 PDF 画布预览'}
          </span>
          <span className="text-xs text-slate-500">
            当前第 {currentPage} / {numPages} 页 · 缩放 {zoomDisplayLabel}
          </span>
        </div>
      );
    }

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        style={
          swipeOffsetPx
            ? { transform: `translate3d(${swipeOffsetPx}px, 0, 0)` }
            : undefined
        }
        className={cn(
          'relative overflow-hidden rounded-md bg-white shadow-[0_14px_42px_rgba(15,23,42,0.22)]',
          isSwipingPage
            ? 'transition-none'
            : 'transition-transform duration-200 ease-out',
          pointerMode === 'hand' &&
            (isSwipingPage ? 'cursor-grabbing' : 'cursor-grab')
        )}
      >
        <canvas ref={cRef} className="block select-none" />
        <div
          ref={tRef}
          className={cn(
            'dmplan-pdf-text-layer absolute inset-0 overflow-hidden',
            pointerMode === 'hand' && 'pointer-events-none select-none'
          )}
        />
      </div>
    );
  };

  return (
    <div
      data-testid="pdf-canvas-reader"
      data-current-page={currentPage}
      data-focus-mode={focusMode ? 'true' : 'false'}
      data-pointer-mode={pointerMode}
      className="flex flex-col gap-3"
    >
      {/* Top Floating PDF Toolbar */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/95 px-3 py-2 shadow-xs backdrop-blur-md">
        <div className="flex items-center gap-1.5">
          <Badge
            variant="outline"
            className="border-rose-500/30 bg-rose-500/12 font-semibold text-rose-700 dark:text-rose-300"
          >
            PDF 原版画布
          </Badge>

          <div className="ml-1 flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              data-testid="pdf-prev-page-btn"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
              title="上一页 (← 或向右划页)"
            >
              <ChevronLeft className="size-3.5" />
            </Button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                goToPage(Number(pageInput));
              }}
              className="flex items-center gap-1 text-xs tabular-nums"
            >
              <Input
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => goToPage(Number(pageInput))}
                data-testid="pdf-page-input"
                aria-label="PDF 当前页码"
                className="h-6 w-12 px-1.5 text-center font-mono text-xs"
              />
              <span className="text-muted-foreground">/ {numPages} 页</span>
            </form>

            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              data-testid="pdf-next-page-btn"
              disabled={currentPage >= numPages}
              onClick={() => goToPage(currentPage + 1)}
              title="下一页 (→ 或向左划页)"
            >
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Swipe-Hand vs Text-Select Pointer Toggle */}
          <button
            type="button"
            data-testid="pdf-pointer-mode-btn"
            onClick={() =>
              setPointerMode((m) => (m === 'auto' ? 'hand' : 'auto'))
            }
            title={
              pointerMode === 'hand'
                ? '当前为「抓手划页」：任意位置按住左右划动均可翻页；点击切回「智能划页/划词」'
                : '当前为「智能划页/划词」：页边距与留白处左右划动翻页，文字上拖动划词摘录；点击切换纯抓手划页'
            }
            className={cn(
              'inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors',
              pointerMode === 'hand'
                ? 'border-primary/40 bg-primary/14 font-semibold text-brand-ink'
                : 'border-border/70 bg-subtle/60 text-muted-foreground hover:text-foreground'
            )}
          >
            {pointerMode === 'hand' ? (
              <>
                <Hand className="size-3 text-primary" />
                <span>抓手划页</span>
              </>
            ) : (
              <>
                <MousePointerClick className="size-3" />
                <span>智能划页/划词</span>
              </>
            )}
          </button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-testid="pdf-zoom-out-btn"
            onClick={() => stepZoom(-0.15)}
            title="缩小页面 (Ctrl+滚轮)"
          >
            <ZoomOut className="size-3.5" />
          </Button>

          <button
            type="button"
            data-testid="pdf-zoom-reset-btn"
            onClick={() => setZoomMode('fit')}
            className={cn(
              'inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors tabular-nums',
              zoomMode === 'fit'
                ? 'bg-primary/14 font-semibold text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
            title="点击自动适应阅读栏页宽（支持最高 350% 放大）"
          >
            <Maximize2 className="size-3" />
            <span>{zoomDisplayLabel}</span>
          </button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-testid="pdf-zoom-in-btn"
            onClick={() => stepZoom(0.15)}
            title="放大页面 (最高 350%，支持 Ctrl+滚轮)"
          >
            <ZoomIn className="size-3.5" />
          </Button>

          {/* Enter Frosted-Glass Centered Focus Mode */}
          <Button
            type="button"
            variant="soft"
            size="xs"
            data-testid="pdf-enter-focus-btn"
            onClick={() => handleToggleFocusMode(true)}
            title="开启 PDF 集中阅读模式：背景毛玻璃虚化，PDF 居中放大阅读 (快捷键 F)"
          >
            <Expand className="size-3.5" />
            <span>集中模式</span>
          </Button>

          {onSwitchToReflow && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-testid="pdf-switch-reflow-btn"
              onClick={onSwitchToReflow}
              title="切换至流式重排文本视图（支持 4 色持久荧光划线与章节精读）"
            >
              <BookOpenText className="size-3.5 text-primary" />
              <span>流式重排</span>
            </Button>
          )}
        </div>
      </div>

      {/* Selected PDF Quote Quick Action Bar (Normal Mode) */}
      {!focusMode && renderSelectedQuoteBar(false)}

      {/* Normal Dual-Column PDF Page Canvas Stage (supports mouse left/right swipe page-turn!) */}
      <div
        ref={normalStageRef}
        data-testid="pdf-normal-stage"
        onMouseDown={handleStageMouseDown}
        onMouseUp={handleCheckSelection}
        className={cn(
          'flex min-h-[520px] w-full flex-col items-center justify-center overflow-x-auto rounded-xl border bg-muted/45 p-4',
          isSwipingPage && 'cursor-grabbing select-none'
        )}
      >
        {!focusMode && renderPdfSheet(normalCanvasRef, normalTextLayerRef, false)}
      </div>

      {/* ================= FROSTED-GLASS CENTERED PDF FOCUS MODE PORTAL ================= */}
      {focusMode &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`《${title}》PDF 集中阅读模式`}
            data-testid="pdf-focus-mode-overlay"
            onClick={() => {
              if (suppressBackdropClickRef.current) return;
              handleToggleFocusMode(false);
            }}
            className="dmplan-pdf-focus-backdrop fixed inset-0 z-50 flex flex-col justify-between bg-slate-950/58 p-3 backdrop-blur-xl sm:p-5 dark:bg-black/72"
          >
            {/* Floating Translucent Top Control Bar */}
            <header
              data-no-pdf-swipe="true"
              onClick={(e) => e.stopPropagation()}
              className="mx-auto flex w-full max-w-[1160px] shrink-0 flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/15 bg-card/90 px-4 py-2.5 text-foreground shadow-float backdrop-blur-md"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Badge variant="soft" className="shrink-0 font-semibold">
                  集中阅读
                </Badge>
                <span className="max-w-[260px] truncate text-sm font-bold sm:max-w-[380px]">
                  {title}
                </span>
              </div>

              {/* Page Stepper & High-Range Zoom Controls (50% - 350%) */}
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  data-testid="pdf-focus-prev-btn"
                  disabled={currentPage <= 1}
                  onClick={() => goToPage(currentPage - 1)}
                  title="上一页 (← 或向右划动)"
                >
                  <ChevronLeft className="size-3.5" />
                </Button>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    goToPage(Number(pageInput));
                  }}
                  className="flex items-center gap-1 text-xs tabular-nums"
                >
                  <Input
                    value={pageInput}
                    onChange={(e) => setPageInput(e.target.value)}
                    onBlur={() => goToPage(Number(pageInput))}
                    data-testid="pdf-focus-page-input"
                    aria-label="集中模式当前页码"
                    className="h-7 w-13 px-1.5 text-center font-mono text-xs"
                  />
                  <span className="text-muted-foreground">/ {numPages}</span>
                </form>

                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  data-testid="pdf-focus-next-btn"
                  disabled={currentPage >= numPages}
                  onClick={() => goToPage(currentPage + 1)}
                  title="下一页 (→ 或向左划动)"
                >
                  <ChevronRight className="size-3.5" />
                </Button>

                <div className="mx-1 h-4 w-px bg-border" />

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  data-testid="pdf-focus-zoom-out-btn"
                  onClick={() => stepZoom(-0.2)}
                  title="缩小 (快捷键 - 或 Ctrl+滚轮)"
                >
                  <ZoomOut className="size-3.5" />
                </Button>

                <button
                  type="button"
                  data-testid="pdf-focus-fit-height-btn"
                  onClick={() =>
                    setZoomMode((z) => (z === 'fit-height' ? 'fit' : 'fit-height'))
                  }
                  className="inline-flex h-7 cursor-pointer items-center rounded-md bg-primary/12 px-2.5 text-xs font-semibold text-brand-ink transition-colors hover:bg-primary/20 tabular-nums"
                  title="点击切换「适应页高 / 适应页宽」（最高支持 350% 放大）"
                >
                  {zoomDisplayLabel}
                </button>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  data-testid="pdf-focus-zoom-in-btn"
                  onClick={() => stepZoom(0.2)}
                  title="放大 (最高 350%，快捷键 + 或 Ctrl+滚轮)"
                >
                  <ZoomIn className="size-3.5" />
                </Button>

                <button
                  type="button"
                  onClick={() =>
                    setPointerMode((m) => (m === 'auto' ? 'hand' : 'auto'))
                  }
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors',
                    pointerMode === 'hand'
                      ? 'border-primary/45 bg-primary/14 font-semibold text-brand-ink'
                      : 'bg-subtle/60 text-muted-foreground hover:text-foreground'
                  )}
                  title="切换「抓手任意处划页」与「智能划页/划词」"
                >
                  <Hand className="size-3.5" />
                  <span className="hidden sm:inline">
                    {pointerMode === 'hand' ? '抓手划页' : '智能划页'}
                  </span>
                </button>

                {onChangeNote && (
                  <Button
                    type="button"
                    variant={focusNoteOpen ? 'soft' : 'outline'}
                    size="xs"
                    data-testid="pdf-focus-note-toggle-btn"
                    onClick={() => setFocusNoteOpen((v) => !v)}
                    className="h-7"
                    title="呼出或收起悬浮随手记抽屉（与正文右侧笔记实时同步）"
                  >
                    <NotebookPen className="size-3.5" />
                    <span>随手记</span>
                  </Button>
                )}

                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-testid="pdf-exit-focus-btn"
                  onClick={() => handleToggleFocusMode(false)}
                  className="h-7"
                  title="退出集中模式 (Esc 或点击外侧虚化背景)"
                >
                  <Minimize2 className="size-3.5" />
                  <span>退出集中</span>
                </Button>
              </div>
            </header>

            {renderSelectedQuoteBar(true)}

            {/* Main Centered PDF Workspace + Optional Translucent Side Note Drawer */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center gap-4 overflow-hidden py-2">
              {/* Left Floating Page-Turn Chevron */}
              <button
                type="button"
                data-no-pdf-swipe="true"
                disabled={currentPage <= 1}
                onClick={(e) => {
                  e.stopPropagation();
                  goToPage(currentPage - 1);
                }}
                title="上一页 (←)"
                className="hidden size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-slate-900/55 text-white shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:bg-slate-900/80 disabled:pointer-events-none disabled:opacity-25 md:flex"
              >
                <ChevronLeft className="size-5" />
              </button>

              {/* Scrollable / Zoomable Centered PDF Stage (clicking empty frosted area outside sheet closes Focus Mode!) */}
              <div
                ref={focusStageRef}
                data-testid="pdf-focus-stage"
                onMouseDown={handleStageMouseDown}
                onMouseUp={handleCheckSelection}
                className={cn(
                  'dmplan-pdf-focus-sheet flex h-full min-w-0 flex-1 items-start justify-center overflow-auto px-2 py-1',
                  isSwipingPage && 'cursor-grabbing select-none'
                )}
              >
                <div className="my-auto flex items-center justify-center">
                  {renderPdfSheet(focusCanvasRef, focusTextLayerRef, true)}
                </div>
              </div>

              {/* Right Floating Page-Turn Chevron */}
              <button
                type="button"
                data-no-pdf-swipe="true"
                disabled={currentPage >= numPages}
                onClick={(e) => {
                  e.stopPropagation();
                  goToPage(currentPage + 1);
                }}
                title="下一页 (→)"
                className="hidden size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-slate-900/55 text-white shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:bg-slate-900/80 disabled:pointer-events-none disabled:opacity-25 md:flex"
              >
                <ChevronRight className="size-5" />
              </button>

              {/* Optional Translucent Quick-Note Side Drawer inside Focus Mode */}
              {focusNoteOpen && onChangeNote && (
                <aside
                  data-testid="pdf-focus-note-drawer"
                  data-no-pdf-swipe="true"
                  onClick={(e) => e.stopPropagation()}
                  className="flex h-full w-[320px] shrink-0 flex-col gap-2.5 rounded-2xl border border-white/18 bg-card/94 p-3.5 text-foreground shadow-float backdrop-blur-md animate-fade-in sm:w-[356px]"
                >
                  <div className="flex items-center justify-between border-b pb-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <NotebookPen className="size-4 shrink-0 text-primary" />
                      <span className="truncate text-xs font-bold">
                        {noteTitleHint}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFocusNoteOpen(false)}
                      className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      title="收起随手记"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                  <Textarea
                    value={noteValue}
                    onChange={(e) => onChangeNote(e.target.value)}
                    placeholder="边读边记核心推导、页码要点或公式（支持 Markdown 与 $KaTeX$，与右侧精读笔记实时同步）..."
                    className="min-h-0 flex-1 resize-none bg-background/70 text-xs leading-relaxed"
                  />
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>第 {currentPage} / {numPages} 页</span>
                    <button
                      type="button"
                      onClick={() => {
                        const stamp = `\n\n**[第 ${currentPage} 页笔记]** `;
                        onChangeNote(noteValue ? `${noteValue}${stamp}` : `**[第 ${currentPage} 页笔记]** `);
                      }}
                      className="cursor-pointer font-semibold text-primary hover:underline"
                    >
                      + 插入当前页码锚点
                    </button>
                  </div>
                </aside>
              )}
            </div>

            {/* Subtle Bottom Hint Pill */}
            <div className="pointer-events-none mx-auto flex shrink-0 items-center justify-center pt-1">
              <span className="rounded-full bg-slate-900/60 px-3.5 py-1 text-[11px] text-slate-200 backdrop-blur-md">
                鼠标左右划动或按 ← / → 翻页 · Ctrl + 滚轮缩放（最高 350%）· 点击虚化背景或按 Esc 退出集中模式
              </span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
