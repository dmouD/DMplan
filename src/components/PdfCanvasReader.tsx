import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpenText,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  Loader2,
  Maximize2,
  NotebookPen,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getPdfJsModule } from '../core/bookParsers';
import { loadMediaBytes } from '../core/mediaStorage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface PdfCanvasReaderProps {
  docId: string;
  title: string;
  sourceMediaUri: string;
  initialPage?: number;
  targetPage?: number | null;
  fallbackPageCount?: number;
  onPageChange?: (page: number) => void;
  onSwitchToReflow?: () => void;
  onAppendQuoteToNote?: (quote: string, page: number) => void;
  onCreateClozeFromQuote?: (quote: string, page: number) => void;
}

export const PdfCanvasReader: React.FC<PdfCanvasReaderProps> = ({
  docId,
  title,
  sourceMediaUri,
  initialPage = 1,
  targetPage,
  fallbackPageCount = 1,
  onPageChange,
  onSwitchToReflow,
  onAppendQuoteToNote,
  onCreateClozeFromQuote,
}) => {
  const [numPages, setNumPages] = useState<number>(Math.max(1, fallbackPageCount));
  const [currentPage, setCurrentPage] = useState<number>(Math.max(1, initialPage));
  const [pageInput, setPageInput] = useState<string>(String(Math.max(1, initialPage)));
  const [zoomMode, setZoomMode] = useState<'fit' | number>('fit');
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedQuote, setSelectedQuote] = useState<string>('');

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const loadingTaskRef = useRef<any>(null);
  const renderTokenRef = useRef<number>(0);
  const [containerWidth, setContainerWidth] = useState<number>(760);

  const isJsdom =
    typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');

  // Track stage container width for 'fit' zoom mode
  useEffect(() => {
    const el = stageWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 120) setContainerWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const goToPage = useCallback(
    (rawPage: number) => {
      const clamped = Math.max(1, Math.min(numPages, Math.round(rawPage) || 1));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      onPageChange?.(clamped);
    },
    [numPages, onPageChange]
  );

  // Sync when external TOC chapter click sets targetPage
  useEffect(() => {
    if (targetPage && Number.isFinite(targetPage) && targetPage >= 1) {
      const clamped = Math.max(1, Math.min(numPages, targetPage));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
    }
  }, [targetPage, numPages]);

  // Reset initial page when switching documents
  useEffect(() => {
    const start = Math.max(1, initialPage || 1);
    setCurrentPage(start);
    setPageInput(String(start));
    setSelectedQuote('');
  }, [docId, initialPage]);

  // Load PDF binary from offline media store
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    (async () => {
      try {
        const bytes = await loadMediaBytes(sourceMediaUri);
        if (cancelled) return;
        if (!bytes || bytes.length === 0) {
          setLoadError('未找到本地离线 PDF 原文件，可切换至「流式重排视图」阅读已提取章节。');
          setLoading(false);
          return;
        }

        if (isJsdom) {
          setNumPages(Math.max(1, fallbackPageCount));
          setLoading(false);
          return;
        }

        const pdfjs = await getPdfJsModule();
        if (cancelled) return;

        if (loadingTaskRef.current) {
          try {
            await loadingTaskRef.current.destroy();
          } catch {
            // Ignore cleanup errors
          }
        }

        const task = pdfjs.getDocument({
          data: bytes.slice(),
          useSystemFonts: true,
        });
        loadingTaskRef.current = task;
        const doc = await task.promise;
        if (cancelled) {
          await task.destroy();
          return;
        }
        pdfDocRef.current = doc;
        const total = doc.numPages || 1;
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
      if (loadingTaskRef.current) {
        const task = loadingTaskRef.current;
        loadingTaskRef.current = null;
        void task.destroy().catch(() => {});
      }
    };
  }, [sourceMediaUri, fallbackPageCount, isJsdom]);

  // Render active PDF page onto HiDPI canvas + selectable TextLayer
  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    const textContainer = textLayerRef.current;
    if (!doc || !canvas || loading || loadError || isJsdom) return;

    const token = ++renderTokenRef.current;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let renderTask: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let textLayerInstance: any = null;

    (async () => {
      try {
        const pdfjs = await getPdfJsModule();
        const page = await doc.getPage(currentPage);
        if (token !== renderTokenRef.current) return;

        const unscaled = page.getViewport({ scale: 1 });
        const availableWidth = Math.max(280, containerWidth - 32);
        const cssScale =
          zoomMode === 'fit'
            ? Math.min(2.2, Math.max(0.55, availableWidth / Math.max(1, unscaled.width)))
            : zoomMode;

        const viewport = page.getViewport({ scale: cssScale });
        const dpr = Math.min(2.5, window.devicePixelRatio || 1);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        renderTask = page.render({
          canvasContext: ctx,
          canvas,
          viewport,
        });
        await renderTask.promise;
        if (token !== renderTokenRef.current) return;

        if (textContainer) {
          textContainer.innerHTML = '';
          textContainer.style.width = `${Math.floor(viewport.width)}px`;
          textContainer.style.height = `${Math.floor(viewport.height)}px`;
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
        // Ignore cancelled render task on rapid page turns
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
  }, [currentPage, zoomMode, containerWidth, loading, loadError, isJsdom]);

  const handleCheckSelection = () => {
    const sel = window.getSelection();
    const txt = (sel?.toString() || '').replace(/\s+/g, ' ').trim();
    if (txt.length >= 2 && textLayerRef.current && sel?.anchorNode) {
      if (textLayerRef.current.contains(sel.anchorNode)) {
        setSelectedQuote(txt);
        return;
      }
    }
    setSelectedQuote('');
  };

  const stepZoom = (delta: number) => {
    setZoomMode((prev) => {
      const base = prev === 'fit' ? 1.0 : prev;
      const next = Math.round(Math.min(2.25, Math.max(0.6, base + delta)) * 100) / 100;
      return next;
    });
  };

  return (
    <div
      data-testid="pdf-canvas-reader"
      data-current-page={currentPage}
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
              title="上一页"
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
              title="下一页"
            >
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => stepZoom(-0.15)}
            title="缩小页面"
          >
            <ZoomOut className="size-3.5" />
          </Button>

          <button
            type="button"
            onClick={() => setZoomMode('fit')}
            className={cn(
              'inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors',
              zoomMode === 'fit'
                ? 'bg-primary/14 font-semibold text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
            title="自动适应左侧阅读栏宽度"
          >
            <Maximize2 className="size-3" />
            <span>{zoomMode === 'fit' ? '适应页宽' : `${Math.round(zoomMode * 100)}%`}</span>
          </button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => stepZoom(0.15)}
            title="放大页面"
          >
            <ZoomIn className="size-3.5" />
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
              <span>切换流式重排精读</span>
            </Button>
          )}
        </div>
      </div>

      {/* Selected PDF Quote Quick Action Bar */}
      {selectedQuote && (
        <div
          data-testid="pdf-selection-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/35 bg-primary/[0.07] px-3.5 py-2 text-xs animate-fade-in"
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
                  setSelectedQuote('');
                  window.getSelection()?.removeAllRanges();
                }}
              >
                <NotebookPen className="size-3" />
                <span>摘录到右侧笔记</span>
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
      )}

      {/* PDF Page Canvas Stage */}
      <div
        ref={stageWrapRef}
        onMouseUp={handleCheckSelection}
        className="flex min-h-[520px] w-full flex-col items-center justify-center overflow-x-auto rounded-xl border bg-muted/45 p-4"
      >
        {loading ? (
          <div className="flex flex-col items-center gap-2.5 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-6 animate-spin text-primary" />
            <span>正在加载《{title}》高清原版页面...</span>
          </div>
        ) : loadError ? (
          <div className="flex max-w-md flex-col items-center gap-3 py-12 text-center">
            <p className="text-sm text-muted-foreground">{loadError}</p>
            {onSwitchToReflow && (
              <Button type="button" size="sm" onClick={onSwitchToReflow}>
                <BookOpenText className="size-4" />
                <span>切换流式重排文本视图</span>
              </Button>
            )}
          </div>
        ) : isJsdom ? (
          <div
            data-testid="pdf-jsdom-stage"
            className="flex flex-col items-center gap-2 rounded-lg border bg-white px-8 py-12 text-center text-slate-700 shadow-sm"
          >
            <span className="font-semibold">《{title}》原版 PDF 画布预览</span>
            <span className="text-xs text-slate-500">
              当前第 {currentPage} / {numPages} 页
            </span>
          </div>
        ) : (
          <div className="relative overflow-hidden rounded-md bg-white shadow-[0_10px_32px_rgba(15,23,42,0.14)]">
            <canvas ref={canvasRef} className="block select-none" />
            <div
              ref={textLayerRef}
              className="dmplan-pdf-text-layer absolute inset-0 overflow-hidden"
            />
          </div>
        )}
      </div>
    </div>
  );
};
