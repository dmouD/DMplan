import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight,
  BookOpen,
  BookOpenText,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Expand,
  FilePlus2,
  FileText,
  Hand,
  Loader2,
  Maximize2,
  Minimize2,
  MousePointerClick,
  NotebookPen,
  ScrollText,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getPdfJsModule } from '../core/bookParsers';
import { loadMediaBytes } from '../core/mediaStorage';
import { OpenedPdfSession, openPdfSessionFromMediaUri } from '../core/pdfRangeLoader';
import { PdfPageLayout } from '../types/models';
import {
  PassageBottomResizeHandle,
  PassageResizableHandle,
  usePassageNoteHeight,
  usePassageRightPanelWidth,
} from './PassageResizableSplit';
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
  initialPageLayout?: PdfPageLayout;
  initialSpreadCoverSolo?: boolean;
  jumpRequest?: { docId: string; page: number; seq: number } | null;
  fallbackPageCount?: number;
  noteValue?: string;
  noteTitleHint?: string;
  onChangeNote?: (nextNote: string) => void;
  onPageChange?: (page: number) => void;
  onPageViewed?: (lastVisiblePage: number) => void;
  onLayoutMetaChange?: (patch: {
    pdfPageLayout?: PdfPageLayout;
    pdfSpreadCoverSolo?: boolean;
  }) => void;
  onSwitchToReflow?: () => void;
  onAppendQuoteToNote?: (quote: string, page: number) => void;
  onCreateClozeFromQuote?: (quote: string, page: number) => void;
}

const MIN_PDF_ZOOM = 0.5;
const MAX_PDF_ZOOM = 3.5; // Up to 350% zoom in Focus & Normal mode

/**
 * Computes the visible 1- or 2-page spread containing `anchorPage`:
 * - `coverSolo = false` (1-2 start): `[1,2], [3,4], ..., [11,12], [13,14]`
 * - `coverSolo = true`  (cover solo / odd-even offset): `[1], [2,3], ..., [12,13], [14,15]`
 */
export function computePdfSpreadPages(
  anchorPage: number,
  numPages: number,
  coverSolo: boolean
): number[] {
  const total = Math.max(1, numPages);
  const clamped = Math.max(1, Math.min(total, Math.round(anchorPage) || 1));
  if (total === 1) return [1];

  if (coverSolo) {
    if (clamped === 1) return [1];
    const left = clamped % 2 === 0 ? clamped : clamped - 1;
    return left + 1 <= total ? [left, left + 1] : [left];
  }

  const left = clamped % 2 === 1 ? clamped : clamped - 1;
  return left + 1 <= total ? [left, left + 1] : [left];
}

interface PdfPageCanvasTileProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfDoc: any;
  pageNumber: number;
  numPages: number;
  title: string;
  zoomMode: 'fit' | 'fit-height' | number;
  availWidth: number;
  availHeight: number;
  maxAutoZoom: number;
  pointerMode: 'auto' | 'hand';
  isJsdom: boolean;
  isFocus: boolean;
  showPageFooterBadge?: boolean;
  testId?: string;
  onNaturalSize?: (size: { width: number; height: number }) => void;
}

const PdfPageCanvasTile: React.FC<PdfPageCanvasTileProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    numPages,
    title,
    zoomMode,
    availWidth,
    availHeight,
    maxAutoZoom,
    pointerMode,
    isJsdom,
    isFocus,
    showPageFooterBadge = false,
    testId,
    onNaturalSize,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const renderTokenRef = useRef<number>(0);

    useEffect(() => {
      const canvas = canvasRef.current;
      const textContainer = textLayerRef.current;
      if (!pdfDoc || !canvas || isJsdom) return;

      const token = ++renderTokenRef.current;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let renderTask: any = null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let textLayerInstance: any = null;

      (async () => {
        try {
          const pdfjs = await getPdfJsModule();
          const page = await pdfDoc.getPage(pageNumber);
          if (token !== renderTokenRef.current) return;

          const unscaled = page.getViewport({ scale: 1 });
          if (unscaled.width > 0 && unscaled.height > 0) {
            onNaturalSize?.({ width: unscaled.width, height: unscaled.height });
          }

          let cssScale: number;
          if (zoomMode === 'fit') {
            cssScale = Math.min(
              maxAutoZoom,
              Math.max(MIN_PDF_ZOOM, availWidth / Math.max(1, unscaled.width))
            );
          } else if (zoomMode === 'fit-height') {
            const fitH = availHeight / Math.max(1, unscaled.height);
            const fitW = availWidth / Math.max(1, unscaled.width);
            cssScale = Math.min(maxAutoZoom, Math.max(MIN_PDF_ZOOM, Math.min(fitH, fitW)));
          } else {
            cssScale = Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, zoomMode));
          }

          const viewport = page.getViewport({ scale: cssScale });
          const dpr = Math.min(2.4, window.devicePixelRatio || 1);
          const pixelW = Math.max(1, Math.floor(viewport.width * dpr));
          const pixelH = Math.max(1, Math.floor(viewport.height * dpr));
          const cssW = Math.max(1, Math.floor(viewport.width));
          const cssH = Math.max(1, Math.floor(viewport.height));

          // Offscreen double-buffered render so visible canvas never flashes blank white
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
        } catch {
          // Ignore cancelled render task on rapid page turns / scroll
        }
      })();

      return () => {
        try {
          renderTask?.cancel?.();
          textLayerInstance?.cancel?.();
        } catch {
          // Ignore cancel errors
        }
      };
    }, [
      pdfDoc,
      pageNumber,
      zoomMode,
      availWidth,
      availHeight,
      maxAutoZoom,
      isJsdom,
      onNaturalSize,
    ]);

    if (isJsdom) {
      return (
        <div
          data-testid={testId}
          data-pdf-page={pageNumber}
          data-pdf-tile-page={pageNumber}
          onClick={(e) => e.stopPropagation()}
          className="flex flex-col items-center gap-2 rounded-lg border bg-white px-8 py-12 text-center text-slate-700 shadow-lg select-none"
        >
          <span className="font-semibold">
            《{title}》{isFocus ? '集中精读模式画布' : '原版 PDF 画布预览'}
          </span>
          <span className="text-xs text-slate-500">
            当前第 {pageNumber} / {numPages} 页
          </span>
          <div
            data-pdf-page={pageNumber}
            className="dmplan-pdf-text-layer sr-only"
          />
        </div>
      );
    }

    return (
      <div
        data-testid={testId}
        data-pdf-tile-page={pageNumber}
        onClick={(e) => e.stopPropagation()}
        className="relative overflow-hidden rounded-md bg-white shadow-[0_14px_42px_rgba(15,23,42,0.22)]"
      >
        <canvas ref={canvasRef} className="block select-none" />
        <div
          ref={textLayerRef}
          data-pdf-page={pageNumber}
          className={cn(
            'dmplan-pdf-text-layer absolute inset-0 overflow-hidden',
            pointerMode === 'hand' && 'pointer-events-none select-none'
          )}
        />
        {showPageFooterBadge && (
          <span className="pointer-events-none absolute right-2.5 bottom-2 rounded-md bg-slate-900/65 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-white backdrop-blur-xs tabular-nums">
            P.{pageNumber}
          </span>
        )}
      </div>
    );
  }
);
PdfPageCanvasTile.displayName = 'PdfPageCanvasTile';

export const PdfCanvasReader: React.FC<PdfCanvasReaderProps> = ({
  docId,
  title,
  sourceMediaUri,
  initialPage = 1,
  initialPageLayout = 'single',
  initialSpreadCoverSolo = false,
  jumpRequest = null,
  fallbackPageCount = 1,
  noteValue = '',
  noteTitleHint = '本章随手记',
  onChangeNote,
  onPageChange,
  onPageViewed,
  onLayoutMetaChange,
  onSwitchToReflow,
  onAppendQuoteToNote,
  onCreateClozeFromQuote,
}) => {
  const [numPages, setNumPages] = useState<number>(Math.max(1, fallbackPageCount));
  const [currentPage, setCurrentPage] = useState<number>(Math.max(1, initialPage));
  const [pageInput, setPageInput] = useState<string>(String(Math.max(1, initialPage)));
  const [pageLayout, setPageLayout] = useState<PdfPageLayout>(initialPageLayout);
  const [spreadCoverSolo, setSpreadCoverSolo] = useState<boolean>(initialSpreadCoverSolo);
  const [zoomMode, setZoomMode] = useState<'fit' | 'fit-height' | number>('fit');
  const [pointerMode, setPointerMode] = useState<'auto' | 'hand'>('auto');
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [focusNoteOpen, setFocusNoteOpen] = useState<boolean>(false);
  const [swipeOffsetPx, setSwipeOffsetPx] = useState<number>(0);
  const [isSwipingPage, setIsSwipingPage] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedQuote, setSelectedQuote] = useState<string>('');
  const [selectedQuotePage, setSelectedQuotePage] = useState<number>(Math.max(1, initialPage));
  const [basePageSize, setBasePageSize] = useState<{ width: number; height: number }>({
    width: 595,
    height: 842,
  });
  const [visibleScrollPages, setVisibleScrollPages] = useState<Set<number>>(
    () => new Set([Math.max(1, initialPage)])
  );

  const normalStageRef = useRef<HTMLDivElement | null>(null);
  const focusStageRef = useRef<HTMLDivElement | null>(null);
  const focusWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const focusNoteDrawerRef = useRef<HTMLElement | null>(null);

  const {
    width: focusNoteWidth,
    isDragging: isResizingFocusNoteWidth,
    resetWidth: resetFocusNoteWidth,
    startResize: startResizeFocusNoteWidth,
  } = usePassageRightPanelWidth('dmplan_pdf_focus_note_width_v1', 360, {
    minWidth: 280,
    maxWidth: 760,
    minLeftWidth: 320,
  });
  const {
    height: focusNoteHeight,
    isDraggingHeight: isResizingFocusNoteHeight,
    resetHeight: resetFocusNoteHeight,
    startHeightResize: startResizeFocusNoteHeight,
  } = usePassageNoteHeight('dmplan_pdf_focus_note_height_v1', 540, {
    minHeight: 240,
    maxHeight: 1100,
  });

  const sessionRef = useRef<OpenedPdfSession | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  const currentPageRef = useRef<number>(Math.max(1, initialPage));
  currentPageRef.current = currentPage;
  const programmaticScrollUntilRef = useRef<number>(0);
  const scrollRafRef = useRef<number | null>(null);
  const suppressBackdropClickRef = useRef<boolean>(false);
  const suppressBackdropTimerRef = useRef<number | null>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 760,
    height: 760,
  });

  const isJsdom =
    typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');

  const handleNaturalSize = useCallback((size: { width: number; height: number }) => {
    setBasePageSize((prev) =>
      Math.abs(prev.width - size.width) < 1 && Math.abs(prev.height - size.height) < 1
        ? prev
        : size
    );
  }, []);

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
  }, [focusMode, focusNoteOpen, pageLayout]);

  const scrollStageToPage = useCallback(
    (targetPage: number, smooth = false) => {
      const stageEl = focusMode ? focusStageRef.current : normalStageRef.current;
      if (!stageEl) return;
      const slot = stageEl.querySelector<HTMLElement>(
        `[data-pdf-scroll-slot="${targetPage}"]`
      );
      if (!slot) return;
      programmaticScrollUntilRef.current = performance.now() + (smooth ? 420 : 160);
      if (typeof slot.scrollIntoView === 'function') {
        slot.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
      }
    },
    [focusMode]
  );

  const goToPage = useCallback(
    (rawPage: number, opts?: { scrollIfContinuous?: boolean }) => {
      const clamped = Math.max(1, Math.min(numPages, Math.round(rawPage) || 1));
      const changed = clamped !== currentPageRef.current;
      currentPageRef.current = clamped;
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      if (changed) {
        onPageChange?.(clamped);
      }
      if (pageLayout === 'scroll' && (opts?.scrollIfContinuous ?? true)) {
        window.requestAnimationFrame(() => {
          scrollStageToPage(clamped, false);
        });
      }
    },
    [numPages, onPageChange, pageLayout, scrollStageToPage]
  );

  const spreadPages = useMemo(
    () =>
      pageLayout === 'double'
        ? computePdfSpreadPages(currentPage, numPages, spreadCoverSolo)
        : [currentPage],
    [pageLayout, currentPage, numPages, spreadCoverSolo]
  );

  const canStepPrev =
    pageLayout === 'double' ? spreadPages[0] > 1 : currentPage > 1;
  const canStepNext =
    pageLayout === 'double'
      ? spreadPages[spreadPages.length - 1] < numPages
      : currentPage < numPages;

  const stepPrevPage = useCallback(() => {
    if (pageLayout === 'double') {
      const first = spreadPages[0];
      if (first <= 1) return;
      const prevSpread = computePdfSpreadPages(first - 1, numPages, spreadCoverSolo);
      goToPage(prevSpread[0]);
      return;
    }
    goToPage(currentPage - 1);
  }, [pageLayout, spreadPages, numPages, spreadCoverSolo, goToPage, currentPage]);

  const stepNextPage = useCallback(() => {
    if (pageLayout === 'double') {
      const last = spreadPages[spreadPages.length - 1];
      if (last >= numPages) return;
      goToPage(last + 1);
      return;
    }
    goToPage(currentPage + 1);
  }, [pageLayout, spreadPages, numPages, goToPage, currentPage]);

  const handleSelectPageLayout = useCallback(
    (nextLayout: PdfPageLayout) => {
      setPageLayout(nextLayout);
      setSelectedQuote('');
      onLayoutMetaChange?.({ pdfPageLayout: nextLayout });
      if (nextLayout === 'scroll') {
        window.requestAnimationFrame(() => {
          scrollStageToPage(currentPageRef.current, false);
        });
      }
    },
    [onLayoutMetaChange, scrollStageToPage]
  );

  const handleToggleSpreadCoverSolo = useCallback(() => {
    const next = !spreadCoverSolo;
    setSpreadCoverSolo(next);
    onLayoutMetaChange?.({ pdfSpreadCoverSolo: next });
  }, [spreadCoverSolo, onLayoutMetaChange]);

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
      const clamped = Math.max(
        1,
        Math.min(Math.max(numPages, jumpRequest.page), jumpRequest.page)
      );
      currentPageRef.current = clamped;
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      onPageChange?.(clamped);
      if (pageLayout === 'scroll') {
        window.requestAnimationFrame(() => {
          scrollStageToPage(clamped, false);
        });
      }
    }
  }, [jumpRequest, docId, numPages, onPageChange, pageLayout, scrollStageToPage]);

  const prevDocIdRef = useRef<string>(docId);
  // Reading progress includes the opening spread and its right-hand page.
  // Keep it separate from the navigation anchor so a spread never jumps ahead.
  const lastViewed = useRef<{ docId: string; page: number } | null>(null);
  useEffect(() => {
    if (!onPageViewed || loading || loadError || prevDocIdRef.current !== docId) return;
    const page = spreadPages[spreadPages.length - 1];
    if (lastViewed.current?.docId === docId && lastViewed.current.page === page) return;
    lastViewed.current = { docId, page };
    onPageViewed(page);
  }, [docId, loading, loadError, spreadPages, onPageViewed]);

  // Reset initial page & per-book layout preferences ONLY when switching to a different document ID!
  useEffect(() => {
    if (prevDocIdRef.current !== docId) {
      prevDocIdRef.current = docId;
      const start = Math.max(1, initialPage || 1);
      currentPageRef.current = start;
      setCurrentPage(start);
      setPageInput(String(start));
      setPageLayout(initialPageLayout);
      setSpreadCoverSolo(initialSpreadCoverSolo);
      setSelectedQuote('');
      setVisibleScrollPages(new Set([start]));
    }
  }, [docId, initialPage, initialPageLayout, initialSpreadCoverSolo]);

  // Switch default zoom gracefully when entering/leaving Focus Mode
  const handleToggleFocusMode = useCallback(
    (nextOpen: boolean) => {
      setFocusMode(nextOpen);
      setSelectedQuote('');
      setZoomMode((prev) => {
        if (nextOpen && prev === 'fit' && pageLayout !== 'scroll') return 'fit-height';
        if (!nextOpen && prev === 'fit-height') return 'fit';
        return prev;
      });
      if (pageLayout === 'scroll') {
        window.requestAnimationFrame(() => {
          scrollStageToPage(currentPageRef.current, false);
        });
      }
    },
    [pageLayout, scrollStageToPage]
  );

  // Load PDF session via 256 KB on-demand PDFDataRangeTransport (< 200ms even for 300–500 MB PDFs!)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    (async () => {
      try {
        if (isJsdom) {
          const bytes = await loadMediaBytes(sourceMediaUri);
          if (cancelled) return;
          if (!bytes || bytes.length === 0) {
            setLoadError('未找到本地离线 PDF 原文件，可切换至「流式重排视图」阅读已提取章节。');
            setLoading(false);
            return;
          }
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

        const session = await openPdfSessionFromMediaUri(sourceMediaUri, () => {
          if (cancelled) return;
          pdfDocRef.current = null;
          setLoadError('PDF 数据读取中断，请检查原文件后重新打开，或切换至「流式重排视图」继续阅读。');
          setLoading(false);
        });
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
        try {
          const firstPage = await session.pdfDoc.getPage(1);
          const vp = firstPage.getViewport({ scale: 1 });
          if (!cancelled && vp.width > 0 && vp.height > 0) {
            setBasePageSize({ width: vp.width, height: vp.height });
          }
        } catch {
          // Keep default A4 ratio fallback
        }
        if (cancelled) return;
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

  // Background warm-up of adjacent pages into 256 KB range LRU cache for single & double modes
  useEffect(() => {
    if (loading || loadError || isJsdom || pageLayout === 'scroll' || !pdfDocRef.current) {
      return;
    }
    const doc = pdfDocRef.current;
    const first = spreadPages[0];
    const last = spreadPages[spreadPages.length - 1];
    const timer = window.setTimeout(() => {
      if (pdfDocRef.current !== doc) return;
      for (const nextP of [last + 1, last + 2, first - 1]) {
        if (nextP >= 1 && nextP <= numPages) {
          void doc.getPage(nextP).catch(() => {});
        }
      }
    }, 90);
    return () => window.clearTimeout(timer);
  }, [spreadPages, numPages, loading, loadError, isJsdom, pageLayout]);

  // Virtualized IntersectionObserver window for Continuous Vertical Scroll mode (handles 500+ page PDFs effortlessly!)
  useEffect(() => {
    if (pageLayout !== 'scroll' || loading || loadError) return;
    const stageEl = focusMode ? focusStageRef.current : normalStageRef.current;
    if (!stageEl || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleScrollPages((prev) => {
          const next = new Set(prev);
          let mutated = false;
          for (const entry of entries) {
            const p = Number(
              (entry.target as HTMLElement).getAttribute('data-pdf-scroll-slot')
            );
            if (!Number.isFinite(p) || p < 1) continue;
            if (entry.isIntersecting) {
              if (!next.has(p)) {
                next.add(p);
                mutated = true;
              }
            } else if (next.has(p)) {
              next.delete(p);
              mutated = true;
            }
          }
          return mutated ? next : prev;
        });
      },
      {
        root: stageEl,
        rootMargin: '960px 0px',
        threshold: 0.01,
      }
    );

    const slots = stageEl.querySelectorAll<HTMLElement>('[data-pdf-scroll-slot]');
    slots.forEach((slot) => observer.observe(slot));

    // Align scroll position to currentPage when entering scroll mode
    window.requestAnimationFrame(() => {
      scrollStageToPage(currentPageRef.current, false);
    });

    return () => observer.disconnect();
  }, [pageLayout, focusMode, numPages, loading, loadError, scrollStageToPage]);

  // Continuous Scroll viewport page tracker -> updates currentPage, lastPdfPage & sidebar TOC chapter
  const handleStageScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (pageLayout !== 'scroll') return;
      if (performance.now() < programmaticScrollUntilRef.current) return;
      const stageEl = e.currentTarget;
      if (scrollRafRef.current !== null) return;

      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const stageRect = stageEl.getBoundingClientRect();
        const readingLineY = stageRect.top + stageRect.height * 0.36;
        const slots = stageEl.querySelectorAll<HTMLElement>('[data-pdf-scroll-slot]');
        let bestPage = currentPageRef.current;
        let bestDist = Number.POSITIVE_INFINITY;

        for (let i = 0; i < slots.length; i++) {
          const slot = slots[i];
          const rect = slot.getBoundingClientRect();
          const p = Number(slot.getAttribute('data-pdf-scroll-slot'));
          if (!Number.isFinite(p) || p < 1) continue;
          if (rect.top <= readingLineY && rect.bottom >= readingLineY) {
            bestPage = p;
            bestDist = 0;
            break;
          }
          const dist = Math.min(
            Math.abs(rect.top - readingLineY),
            Math.abs(rect.bottom - readingLineY)
          );
          if (dist < bestDist) {
            bestDist = dist;
            bestPage = p;
          }
        }

        if (bestPage !== currentPageRef.current) {
          currentPageRef.current = bestPage;
          setCurrentPage(bestPage);
          setPageInput(String(bestPage));
          onPageChange?.(bestPage);
        }
      });
    },
    [pageLayout, onPageChange]
  );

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

  // Keyboard shortcuts in Focus Mode (Escape to close, <- / -> to flip pages/spreads, +/- to zoom) & 'F' shortcut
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
            stepPrevPage();
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            stepNextPage();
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
  }, [focusMode, stepPrevPage, stepNextPage, stepZoom, handleToggleFocusMode]);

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
    const activeStage = focusMode ? focusStageRef.current : normalStageRef.current;
    const sel = window.getSelection();
    const txt = (sel?.toString() || '').replace(/\s+/g, ' ').trim();
    if (txt.length >= 2 && activeStage && sel?.anchorNode) {
      if (activeStage.contains(sel.anchorNode)) {
        const anchorEl =
          sel.anchorNode instanceof Element
            ? sel.anchorNode
            : sel.anchorNode.parentElement;
        const pageLayer = anchorEl?.closest<HTMLElement>('[data-pdf-page]');
        const detectedPage = Number(pageLayer?.getAttribute('data-pdf-page'));
        setSelectedQuotePage(
          Number.isFinite(detectedPage) && detectedPage >= 1
            ? detectedPage
            : currentPage
        );
        setSelectedQuote(txt);
        return;
      }
    }
    setSelectedQuote('');
  };

  // Mouse Left/Right Drag-Swipe Page-Turning in Single & Two-Page Spread modes
  const handleStageMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0 || pageLayout === 'scroll') return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('button, input, textarea, a, [data-no-pdf-swipe="true"]')
      ) {
        return;
      }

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
            if (dx < 0 && canStepNext) {
              stepNextPage();
            } else if (dx > 0 && canStepPrev) {
              stepPrevPage();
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
    [pointerMode, pageLayout, canStepNext, canStepPrev, stepNextPage, stepPrevPage]
  );

  const zoomDisplayLabel =
    zoomMode === 'fit'
      ? pageLayout === 'double'
        ? '适应双页'
        : '适应页宽'
      : zoomMode === 'fit-height'
      ? '适应页高'
      : `${Math.round(zoomMode * 100)}%`;

  const spreadRangeLabel =
    pageLayout === 'double' && spreadPages.length === 2
      ? `${spreadPages[0]}–${spreadPages[1]}`
      : null;

  const renderLayoutControls = (inFocus: boolean) => {
    const prefix = inFocus ? 'pdf-focus-layout' : 'pdf-layout';
    return (
      <div className="inline-flex items-center gap-1">
        <div
          data-testid={`${prefix}-switcher`}
          className={cn(
            'inline-flex items-center rounded-lg border bg-subtle/75 p-0.5 text-xs',
            inFocus ? 'h-7' : 'h-6'
          )}
        >
          {(
            [
              { id: 'single', label: '单页', Icon: FileText, tip: '单页翻阅视图' },
              {
                id: 'double',
                label: '双页',
                Icon: Columns2,
                tip: '双页并排对开视图（方便跨页对照阅读理解文章与题目）',
              },
              {
                id: 'scroll',
                label: '连滚',
                Icon: ScrollText,
                tip: '连续纵向滚动多页视图（虚拟懒加载，长教材上下顺滑连读）',
              },
            ] as const
          ).map(({ id, label, Icon, tip }) => {
            const active = pageLayout === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`${prefix}-${id}`}
                onClick={() => handleSelectPageLayout(id)}
                title={tip}
                className={cn(
                  'inline-flex h-full cursor-pointer items-center gap-1 rounded-md px-2 font-medium transition-colors',
                  active
                    ? 'bg-primary font-semibold text-primary-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="size-3" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {pageLayout === 'double' && numPages > 1 && (
          <button
            type="button"
            data-testid={inFocus ? 'pdf-focus-spread-offset-btn' : 'pdf-spread-offset-btn'}
            aria-pressed={spreadCoverSolo}
            onClick={handleToggleSpreadCoverSolo}
            title="切换双页配对奇偶顺序（如在 11–12 与 12–13 对开间一键切换，方便跨页同屏对照文章与题目）"
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors',
              inFocus ? 'h-7' : 'h-6',
              spreadCoverSolo
                ? 'border-primary/45 bg-primary/14 font-semibold text-brand-ink'
                : 'border-border/75 bg-subtle/60 text-muted-foreground hover:text-foreground'
            )}
          >
            <ArrowLeftRight className="size-3 text-primary" />
            <span>{spreadCoverSolo ? '错位对开' : '奇偶错位'}</span>
          </button>
        )}
      </div>
    );
  };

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
          已选第 {selectedQuotePage} 页原文：“{selectedQuote}”
        </span>
        <div className="flex items-center gap-1.5">
          {onAppendQuoteToNote && (
            <Button
              type="button"
              variant="soft"
              size="xs"
              onClick={() => {
                onAppendQuoteToNote(selectedQuote, selectedQuotePage);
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
                onCreateClozeFromQuote(selectedQuote, selectedQuotePage);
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

  const renderPdfContent = (isFocus: boolean) => {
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

    const totalAvailW = Math.max(280, containerSize.width - (isFocus ? 64 : 32));
    const availH = Math.max(360, containerSize.height - 36);
    const maxAutoZoom = isFocus ? 2.6 : 2.2;

    if (pageLayout === 'scroll') {
      // Estimate placeholder slot dimensions from Page 1 aspect ratio so virtual scroll height is steady
      let estScale: number;
      if (zoomMode === 'fit') {
        estScale = Math.min(
          maxAutoZoom,
          Math.max(MIN_PDF_ZOOM, totalAvailW / Math.max(1, basePageSize.width))
        );
      } else if (zoomMode === 'fit-height') {
        const fitH = availH / Math.max(1, basePageSize.height);
        const fitW = totalAvailW / Math.max(1, basePageSize.width);
        estScale = Math.min(maxAutoZoom, Math.max(MIN_PDF_ZOOM, Math.min(fitH, fitW)));
      } else {
        estScale = Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, zoomMode));
      }
      const estW = Math.max(220, Math.floor(basePageSize.width * estScale));
      const estH = Math.max(300, Math.floor(basePageSize.height * estScale));

      return (
        <div
          data-testid={isFocus ? 'pdf-focus-scroll-list' : 'pdf-scroll-list'}
          className="flex w-full flex-col items-center gap-4 py-1"
        >
          {Array.from({ length: numPages }, (_, idx) => {
            const p = idx + 1;
            const shouldMountTile =
              isJsdom
                ? Math.abs(p - currentPage) <= 2 || p === 1
                : visibleScrollPages.has(p) || Math.abs(p - currentPage) <= 2;

            return (
              <div
                key={p}
                data-pdf-scroll-slot={p}
                style={{ minHeight: isJsdom ? 120 : estH }}
                className="flex items-center justify-center"
              >
                {shouldMountTile ? (
                  <PdfPageCanvasTile
                    pdfDoc={pdfDocRef.current}
                    pageNumber={p}
                    numPages={numPages}
                    title={title}
                    zoomMode={zoomMode}
                    availWidth={totalAvailW}
                    availHeight={availH}
                    maxAutoZoom={maxAutoZoom}
                    pointerMode={pointerMode}
                    isJsdom={isJsdom}
                    isFocus={isFocus}
                    showPageFooterBadge
                    testId={
                      p === currentPage
                        ? isFocus
                          ? 'pdf-focus-jsdom-stage'
                          : 'pdf-jsdom-stage'
                        : undefined
                    }
                    onNaturalSize={p === 1 ? handleNaturalSize : undefined}
                  />
                ) : (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    style={{ width: estW, height: estH }}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-md border bg-white/92 text-xs text-slate-400 shadow-sm"
                  >
                    <BookOpen className="size-4 opacity-50" />
                    <span className="font-mono tabular-nums">
                      第 {p} / {numPages} 页
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      );
    }

    if (pageLayout === 'double') {
      const twoPageGap = 14;
      const perPageAvailW =
        spreadPages.length === 2
          ? Math.max(180, Math.floor((totalAvailW - twoPageGap) / 2))
          : totalAvailW;

      return (
        <div
          data-testid={isFocus ? 'pdf-focus-double-spread' : 'pdf-double-spread'}
          data-spread-pages={spreadPages.join(',')}
          style={
            swipeOffsetPx
              ? { transform: `translate3d(${swipeOffsetPx}px, 0, 0)` }
              : undefined
          }
          className={cn(
            'flex items-start justify-center gap-3.5',
            isSwipingPage
              ? 'transition-none'
              : 'transition-transform duration-200 ease-out',
            pointerMode === 'hand' &&
              (isSwipingPage ? 'cursor-grabbing' : 'cursor-grab')
          )}
        >
          {spreadPages.map((p, idx) => (
            <PdfPageCanvasTile
              key={p}
              pdfDoc={pdfDocRef.current}
              pageNumber={p}
              numPages={numPages}
              title={title}
              zoomMode={zoomMode}
              availWidth={perPageAvailW}
              availHeight={availH}
              maxAutoZoom={maxAutoZoom}
              pointerMode={pointerMode}
              isJsdom={isJsdom}
              isFocus={isFocus}
              showPageFooterBadge
              testId={
                idx === 0
                  ? isFocus
                    ? 'pdf-focus-jsdom-stage'
                    : 'pdf-jsdom-stage'
                  : isFocus
                  ? 'pdf-focus-jsdom-stage-right'
                  : 'pdf-jsdom-stage-right'
              }
              onNaturalSize={p === 1 ? handleNaturalSize : undefined}
            />
          ))}
        </div>
      );
    }

    // Single-page layout
    return (
      <div
        style={
          swipeOffsetPx
            ? { transform: `translate3d(${swipeOffsetPx}px, 0, 0)` }
            : undefined
        }
        className={cn(
          isSwipingPage
            ? 'transition-none'
            : 'transition-transform duration-200 ease-out',
          pointerMode === 'hand' &&
            (isSwipingPage ? 'cursor-grabbing' : 'cursor-grab')
        )}
      >
        <PdfPageCanvasTile
          pdfDoc={pdfDocRef.current}
          pageNumber={currentPage}
          numPages={numPages}
          title={title}
          zoomMode={zoomMode}
          availWidth={totalAvailW}
          availHeight={availH}
          maxAutoZoom={maxAutoZoom}
          pointerMode={pointerMode}
          isJsdom={isJsdom}
          isFocus={isFocus}
          testId={isFocus ? 'pdf-focus-jsdom-stage' : 'pdf-jsdom-stage'}
          onNaturalSize={currentPage === 1 ? handleNaturalSize : undefined}
        />
      </div>
    );
  };

  return (
    <div
      data-testid="pdf-canvas-reader"
      data-current-page={currentPage}
      data-page-layout={pageLayout}
      data-spread-cover-solo={spreadCoverSolo ? 'true' : 'false'}
      data-spread-pages={spreadPages.join(',')}
      data-focus-mode={focusMode ? 'true' : 'false'}
      data-pointer-mode={pointerMode}
      className="flex flex-col gap-3"
    >
      {/* Top Floating PDF Toolbar */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/95 px-3 py-2 shadow-xs backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant="outline"
            className="border-rose-500/30 bg-rose-500/12 font-semibold text-rose-700 dark:text-rose-300"
          >
            PDF 原版画布
          </Badge>

          <div className="ml-0.5 flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              data-testid="pdf-prev-page-btn"
              disabled={!canStepPrev}
              onClick={stepPrevPage}
              title={
                pageLayout === 'double'
                  ? '上一对开页 (← 或向右划页)'
                  : '上一页 (← 或向右划页)'
              }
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
              {spreadRangeLabel && (
                <span
                  data-testid="pdf-spread-range-badge"
                  className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-ink"
                >
                  对开 {spreadRangeLabel}
                </span>
              )}
              <span className="text-muted-foreground">/ {numPages} 页</span>
            </form>

            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              data-testid="pdf-next-page-btn"
              disabled={!canStepNext}
              onClick={stepNextPage}
              title={
                pageLayout === 'double'
                  ? '下一对开页 (→ 或向左划页)'
                  : '下一页 (→ 或向左划页)'
              }
            >
              <ChevronRight className="size-3.5" />
            </Button>
          </div>

          {/* Single / Two-Page Spread / Continuous Scroll Switcher */}
          {renderLayoutControls(false)}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Swipe-Hand vs Text-Select Pointer Toggle (hidden in Continuous Scroll where vertical scroll is primary) */}
          {pageLayout !== 'scroll' && (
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
          )}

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

      {/* Normal Dual-Column PDF Page Canvas Stage */}
      <div
        ref={normalStageRef}
        data-testid="pdf-normal-stage"
        onMouseDown={handleStageMouseDown}
        onMouseUp={handleCheckSelection}
        onScroll={handleStageScroll}
        className={cn(
          'flex w-full flex-col items-center rounded-xl border bg-muted/45 p-4',
          pageLayout === 'scroll'
            ? 'max-h-[78vh] min-h-[520px] justify-start overflow-y-auto overflow-x-auto'
            : 'min-h-[520px] justify-center overflow-x-auto',
          isSwipingPage && 'cursor-grabbing select-none'
        )}
      >
        {!focusMode && renderPdfContent(false)}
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
            data-page-layout={pageLayout}
            data-spread-pages={spreadPages.join(',')}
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
              className="mx-auto flex w-full max-w-[1280px] shrink-0 flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/15 bg-card/90 px-4 py-2.5 text-foreground shadow-float backdrop-blur-md"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Badge variant="soft" className="shrink-0 font-semibold">
                  集中阅读
                </Badge>
                <span className="max-w-[220px] truncate text-sm font-bold sm:max-w-[320px]">
                  {title}
                </span>
              </div>

              {/* Page Stepper, Multi-Page Layout Switcher & High-Range Zoom Controls */}
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  data-testid="pdf-focus-prev-btn"
                  disabled={!canStepPrev}
                  onClick={stepPrevPage}
                  title="上一页 / 上一对开 (←)"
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
                  {spreadRangeLabel && (
                    <span
                      data-testid="pdf-focus-spread-range-badge"
                      className="rounded bg-primary/12 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-ink"
                    >
                      {spreadRangeLabel}
                    </span>
                  )}
                  <span className="text-muted-foreground">/ {numPages}</span>
                </form>

                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  data-testid="pdf-focus-next-btn"
                  disabled={!canStepNext}
                  onClick={stepNextPage}
                  title="下一页 / 下一对开 (→)"
                >
                  <ChevronRight className="size-3.5" />
                </Button>

                <div className="mx-0.5 h-4 w-px bg-border" />

                {renderLayoutControls(true)}

                <div className="mx-0.5 h-4 w-px bg-border" />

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

                {pageLayout !== 'scroll' && (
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
                )}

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
            <div
              ref={focusWorkspaceRef}
              className="relative flex min-h-0 flex-1 items-center justify-center gap-3 overflow-hidden py-2"
            >
              {/* Left Floating Page-Turn Chevron (hidden in Continuous Scroll mode) */}
              {pageLayout !== 'scroll' && (
                <button
                  type="button"
                  data-no-pdf-swipe="true"
                  disabled={!canStepPrev}
                  onClick={(e) => {
                    e.stopPropagation();
                    stepPrevPage();
                  }}
                  title="上一页 / 上一对开 (←)"
                  className="hidden size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-slate-900/55 text-white shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:bg-slate-900/80 disabled:pointer-events-none disabled:opacity-25 md:flex"
                >
                  <ChevronLeft className="size-5" />
                </button>
              )}

              {/* Scrollable / Zoomable Centered PDF Stage (clicking empty frosted area outside sheet closes Focus Mode!) */}
              <div
                ref={focusStageRef}
                data-testid="pdf-focus-stage"
                onMouseDown={handleStageMouseDown}
                onMouseUp={handleCheckSelection}
                onScroll={handleStageScroll}
                className={cn(
                  'dmplan-pdf-focus-sheet flex h-full min-w-0 flex-1 items-start justify-center overflow-auto px-2 py-1',
                  isSwipingPage && 'cursor-grabbing select-none'
                )}
              >
                <div
                  className={cn(
                    'flex items-center justify-center',
                    pageLayout === 'scroll' ? 'w-full py-2' : 'my-auto'
                  )}
                >
                  {renderPdfContent(true)}
                </div>
              </div>

              {/* Right Floating Page-Turn Chevron (hidden in Continuous Scroll mode) */}
              {pageLayout !== 'scroll' && (
                <button
                  type="button"
                  data-no-pdf-swipe="true"
                  disabled={!canStepNext}
                  onClick={(e) => {
                    e.stopPropagation();
                    stepNextPage();
                  }}
                  title="下一页 / 下一对开 (→)"
                  className="hidden size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-slate-900/55 text-white shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:bg-slate-900/80 disabled:pointer-events-none disabled:opacity-25 md:flex"
                >
                  <ChevronRight className="size-5" />
                </button>
              )}

              {/* Optional Translucent Resizable Quick-Note Side Drawer inside Focus Mode */}
              {focusNoteOpen && onChangeNote && (
                <div
                  data-no-pdf-swipe="true"
                  onClick={(e) => e.stopPropagation()}
                  className="flex h-full shrink-0 items-start lg:ml-3"
                >
                  <aside
                    ref={focusNoteDrawerRef}
                    data-testid="pdf-focus-note-drawer"
                    data-no-pdf-swipe="true"
                    style={{
                      width: `${focusNoteWidth}px`,
                      height: `${focusNoteHeight}px`,
                      maxHeight: '100%',
                    }}
                    className="relative flex shrink-0 flex-col gap-2.5 rounded-2xl border border-white/18 bg-card/94 p-3.5 text-foreground shadow-float backdrop-blur-md animate-fade-in"
                  >
                    <PassageResizableHandle
                      docked
                      isDragging={isResizingFocusNoteWidth}
                      testId="pdf-focus-note-width-handle"
                      onMouseDown={(e) =>
                        startResizeFocusNoteWidth(e, focusWorkspaceRef.current)
                      }
                      onDoubleClick={resetFocusNoteWidth}
                      className="flex"
                    />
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
                      className="min-h-0 flex-1 [field-sizing:fixed] resize-none bg-background/70 text-xs leading-relaxed"
                    />
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        {spreadRangeLabel
                          ? `第 ${spreadRangeLabel} / ${numPages} 页`
                          : `第 ${currentPage} / {numPages} 页`.replace('{numPages}', String(numPages))}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const stamp = `\n\n**[第 ${currentPage} 页笔记]** `;
                          onChangeNote(
                            noteValue ? `${noteValue}${stamp}` : `**[第 ${currentPage} 页笔记]** `
                          );
                        }}
                        className="cursor-pointer font-semibold text-primary hover:underline"
                      >
                        + 插入当前页码锚点
                      </button>
                    </div>
                    <PassageBottomResizeHandle
                      isDragging={isResizingFocusNoteHeight}
                      testId="pdf-focus-note-height-handle"
                      onMouseDown={(e) =>
                        startResizeFocusNoteHeight(e, focusNoteDrawerRef.current)
                      }
                      onDoubleClick={resetFocusNoteHeight}
                    />
                  </aside>
                </div>
              )}
            </div>

            {/* Subtle Bottom Hint Pill */}
            <div className="pointer-events-none mx-auto flex shrink-0 items-center justify-center pt-1">
              <span className="rounded-full bg-slate-900/60 px-3.5 py-1 text-[11px] text-slate-200 backdrop-blur-md">
                {pageLayout === 'scroll'
                  ? '上下滚动顺滑连读多页 · Ctrl + 滚轮缩放（最高 350%）· 点击虚化背景或按 Esc 退出集中模式'
                  : pageLayout === 'double'
                  ? '双页并排对开（可点顶栏「奇偶错位」切换配对）· 鼠标左右划动或按 ← / → 翻两页 · Ctrl + 滚轮缩放'
                  : '鼠标左右划动或按 ← / → 翻页 · Ctrl + 滚轮缩放（最高 350%）· 点击虚化背景或按 Esc 退出集中模式'}
              </span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
