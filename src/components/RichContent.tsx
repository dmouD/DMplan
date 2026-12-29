import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import 'katex/dist/katex.min.css';
import { RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { PassageHighlight } from '../types/models';
import { renderRichMarkdown, TocItem } from '../core/markdown';
import { resolveMediaUrl } from '../core/mediaStorage';
import { applyPassageHighlights } from '../core/domHighlighter';
import { cn } from '@/lib/utils';

interface RichContentProps {
  markdown: string;
  /** Optional pre-rendered HTML to avoid duplicate Markdown/KaTeX/DOMPurify passes. */
  renderedHtml?: string;
  revealAllCloze?: boolean;
  revealedClozeKeys?: Set<string>;
  onToggleClozeKey?: (key: string) => void;
  onTocReady?: (toc: TocItem[]) => void;
  className?: string;
  /** Optional persistent passage highlights painted non-invasively onto rendered DOM text nodes. */
  highlights?: PassageHighlight[];
  /** Temporarily hide visual highlight paint (e.g. clean self-test in review mode). */
  hideHighlights?: boolean;
  /** Fired when user clicks a highlighted <mark data-hl-id="..."> or its note badge. */
  onClickHighlight?: (highlightId: string, anchorRect: DOMRect) => void;
  /** Optional ref callback to expose the underlying `.dmplan-prose` DOM element. */
  proseRef?: React.Ref<HTMLDivElement>;
}

type LightboxTarget =
  | { kind: 'svg'; html: string }
  | { kind: 'img'; src: string; alt: string };

const MIN_LIGHTBOX_ZOOM = 0.25;
const MAX_LIGHTBOX_ZOOM = 5;
const BUTTON_ZOOM_STEP = 0.25;

function clampZoom(z: number): number {
  return Math.min(MAX_LIGHTBOX_ZOOM, Math.max(MIN_LIGHTBOX_ZOOM, Number(z.toFixed(3))));
}

export const RichContent = React.memo(function RichContent({
  markdown,
  renderedHtml,
  revealAllCloze = false,
  revealedClozeKeys,
  onToggleClozeKey,
  className = '',
  highlights,
  hideHighlights = false,
  onClickHighlight,
  proseRef,
}: RichContentProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [lightbox, setLightbox] = useState<LightboxTarget | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const didPanRef = useRef(false);
  const panCleanupRef = useRef<(() => void) | null>(null);

  zoomRef.current = zoom;
  panRef.current = pan;

  const resetLightboxTransform = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setIsPanning(false);
  }, []);

  const stepZoom = useCallback((delta: number) => {
    setZoom((prev) => {
      const next = clampZoom(prev + delta);
      const ratio = next / prev;
      setPan((p) => ({
        x: Math.round(p.x * ratio),
        y: Math.round(p.y * ratio),
      }));
      return next;
    });
  }, []);

  useEffect(() => {
    if (lightbox) {
      resetLightboxTransform();
    }
    return () => {
      panCleanupRef.current?.();
      panCleanupRef.current = null;
    };
  }, [lightbox, resetLightboxTransform]);

  const setCombinedRef = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    if (!proseRef) return;
    if (typeof proseRef === 'function') {
      proseRef(el);
    } else {
      (proseRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    }
  }, [proseRef]);

  const html = useMemo(() => {
    if (renderedHtml !== undefined) return renderedHtml;
    return renderRichMarkdown(markdown, {
      revealAllCloze,
      revealedClozeKeys,
    }).html;
  }, [markdown, renderedHtml, revealAllCloze, revealedClozeKeys]);
  // Reusing the prop object prevents React from replacing the DOM (and highlights)
  // when only lightbox state, the timer, or a parent callback changed.
  const innerHtml = useMemo(() => ({ __html: html }), [html]);

  // Non-invasively paint or unwrap persistent multi-color passage highlights onto rendered DOM
  useLayoutEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    if (!highlights || highlights.length === 0) {
      if (root.querySelector('mark[data-hl-id]')) {
        applyPassageHighlights(root, [], true);
      }
      return;
    }
    applyPassageHighlights(
      root, highlights, hideHighlights,
      () => renderRichMarkdown(markdown, {
        revealAllCloze,
        revealedClozeKeys,
        legacyDelimiters: true,
      }).html,
      () => renderRichMarkdown(markdown, { revealAllCloze: true }).html
    );
  }, [html, markdown, highlights, hideHighlights, revealAllCloze, revealedClozeKeys]);

  // Hydrate any <img data-dmplan-media="..."> elements whose blob/data URL isn't populated yet
  useEffect(() => {
    if (!html.includes('data-dmplan-media')) return;
    const root = containerRef.current;
    if (!root) return;
    let disposed = false;

    const mediaImgs = Array.from(
      root.querySelectorAll<HTMLImageElement>('img[data-dmplan-media]')
    );
    for (const img of mediaImgs) {
      const mediaId = img.getAttribute('data-dmplan-media');
      if (!mediaId || img.getAttribute('src')) continue;
      void resolveMediaUrl(mediaId).then((url) => {
        if (disposed || !url) return;
        img.setAttribute('src', url);
      });
    }

    return () => {
      disposed = true;
    };
  }, [html]);

  // Keyboard shortcuts while lightbox is open: Esc to close, +/- to zoom, 0 to reset
  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLightbox(null);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        stepZoom(BUTTON_ZOOM_STEP);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        e.stopPropagation();
        stepZoom(-BUTTON_ZOOM_STEP);
      } else if (e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        resetLightboxTransform();
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [lightbox, stepZoom, resetLightboxTransform]);

  // Non-passive mouse wheel zoom centered on cursor position
  useEffect(() => {
    if (!lightbox) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      const nextZoom = clampZoom(curZoom * factor);
      if (nextZoom === curZoom) return;

      const rect = stageEl.getBoundingClientRect();
      const cx =
        rect.width > 0 ? e.clientX - (rect.left + rect.width / 2) : 0;
      const cy =
        rect.height > 0 ? e.clientY - (rect.top + rect.height / 2) : 0;
      const ratio = nextZoom / curZoom;

      setZoom(nextZoom);
      setPan({
        x: Math.round(cx - (cx - curPan.x) * ratio),
        y: Math.round(cy - (cy - curPan.y) * ratio),
      });
    };

    stageEl.addEventListener('wheel', onWheel, { passive: false });
    return () => stageEl.removeEventListener('wheel', onWheel);
  }, [lightbox]);

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    panCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const originPan = panRef.current;
    didPanRef.current = false;
    setIsPanning(true);

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        didPanRef.current = true;
      }
      setPan({
        x: Math.round(originPan.x + dx),
        y: Math.round(originPan.y + dy),
      });
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setIsPanning(false);
      panCleanupRef.current = null;
    };

    const onUp = () => {
      cleanup();
    };

    panCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const clozeEl = target.closest('[data-cloze-key]') as HTMLElement | null;
    if (clozeEl && onToggleClozeKey) {
      const key = clozeEl.getAttribute('data-cloze-key');
      if (key) {
        e.stopPropagation();
        onToggleClozeKey(key);
        return;
      }
    }

    if (onClickHighlight) {
      const hlEl = target.closest('[data-hl-id]') as HTMLElement | null;
      if (hlEl) {
        const sel = typeof window !== 'undefined' ? window.getSelection() : null;
        if (!sel || sel.isCollapsed) {
          const hlId = hlEl.getAttribute('data-hl-id');
          if (hlId) {
            e.stopPropagation();
            onClickHighlight(hlId, hlEl.getBoundingClientRect());
            return;
          }
        }
      }
    }

    const svgFig = target.closest('[data-zoomable="svg"]') as HTMLElement | null;
    if (svgFig) {
      e.stopPropagation();
      setLightbox({ kind: 'svg', html: svgFig.innerHTML });
      return;
    }

    const imgEl = target.closest('.dmplan-prose img') as HTMLImageElement | null;
    if (imgEl && imgEl.src) {
      e.stopPropagation();
      setLightbox({ kind: 'img', src: imgEl.src, alt: imgEl.alt || '插图预览' });
      return;
    }

    // Section and full-book views can contain the same generated ids. Resolve
    // links in the clicked pane, retaining explicit HTML anchors if present.
    const href = target.closest('a[href^="#"]')?.getAttribute('href');
    if (href && href.length > 1 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      let fragment: string;
      try {
        fragment = decodeURIComponent(href.slice(1));
      } catch {
        return;
      }
      const elements = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[id], a[name]'));
      const headingPrefix = `sec-${fragment.toLowerCase().replace(/\s+/g, '-')}`;
      const anchor = elements.find((el) => el.id === fragment || el.getAttribute('name') === fragment)
        ?? elements.find((el) => el.classList.contains('dmplan-heading') && el.id.replace(/-\d+$/, '') === headingPrefix);
      if (anchor) {
        e.preventDefault();
        anchor.scrollIntoView({ block: 'start' });
      }
    }
  };

  const zoomPct = Math.round(zoom * 100);
  const isTransformed = zoom !== 1 || pan.x !== 0 || pan.y !== 0;

  return (
    <>
      <div
        ref={setCombinedRef}
        className={`dmplan-prose ${className}`}
        onClick={handleClick}
        dangerouslySetInnerHTML={innerHtml}
      />

      {lightbox &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={stageRef}
            role="dialog"
            aria-modal="true"
            aria-label="图表放大预览"
            data-testid="rich-media-lightbox"
            onClick={() => {
              if (didPanRef.current) {
                didPanRef.current = false;
                return;
              }
              setLightbox(null);
            }}
            className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-hidden bg-black/75 p-6 backdrop-blur-sm animate-fade-in select-none"
          >
            {/* Floating Zoom & Pan Control Capsule */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="fixed top-4 left-1/2 z-[72] flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/18 bg-slate-900/85 px-2.5 py-1.5 text-xs text-white shadow-float backdrop-blur-md"
            >
              <button
                type="button"
                data-testid="lightbox-zoom-out-btn"
                aria-label="缩小图表"
                title="缩小 (-)"
                disabled={zoom <= MIN_LIGHTBOX_ZOOM}
                onClick={() => stepZoom(-BUTTON_ZOOM_STEP)}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ZoomOut className="size-4" />
              </button>

              <span
                data-testid="lightbox-zoom-pct"
                className="min-w-[48px] text-center font-mono text-xs font-bold tabular-nums"
              >
                {zoomPct}%
              </span>

              <button
                type="button"
                data-testid="lightbox-zoom-in-btn"
                aria-label="放大图表"
                title="放大 (+)"
                disabled={zoom >= MAX_LIGHTBOX_ZOOM}
                onClick={() => stepZoom(BUTTON_ZOOM_STEP)}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ZoomIn className="size-4" />
              </button>

              <div className="mx-1 h-4 w-px bg-white/20" />

              <button
                type="button"
                data-testid="lightbox-zoom-reset-btn"
                onClick={resetLightboxTransform}
                title="恢复 100% 居中适应 (0 / 双击)"
                className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors hover:bg-white/15"
              >
                <RotateCcw className="size-3.5" />
                <span>重置适应</span>
              </button>

              <button
                type="button"
                aria-label="关闭大图预览"
                onClick={() => setLightbox(null)}
                title="关闭预览 (Esc)"
                className="ml-0.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white transition-colors hover:bg-white/25"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Interactive Zoomable & Draggable Canvas */}
            <div
              data-testid="lightbox-zoom-canvas"
              onMouseDown={handleStageMouseDown}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (isTransformed) {
                  resetLightboxTransform();
                } else {
                  setZoom(1.75);
                }
              }}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transformOrigin: 'center center',
              }}
              className={cn(
                'max-h-[86vh] max-w-[92vw] overflow-visible rounded-2xl border bg-[#f8fafc] p-5 shadow-2xl will-change-transform',
                isPanning ? 'cursor-grabbing' : 'cursor-grab',
                !isPanning && 'transition-transform duration-75 ease-out'
              )}
            >
              {lightbox.kind === 'svg' ? (
                <div
                  className="dmplan-lightbox-svg pointer-events-none min-w-[320px]"
                  dangerouslySetInnerHTML={{ __html: lightbox.html }}
                />
              ) : (
                <img
                  src={lightbox.src}
                  alt={lightbox.alt}
                  draggable={false}
                  className="pointer-events-none block max-h-[80vh] max-w-[88vw] rounded-lg object-contain"
                />
              )}
            </div>

            {/* Subtle Bottom Usage Hint */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-none fixed bottom-4 left-1/2 z-[72] -translate-x-1/2 rounded-full border border-white/12 bg-slate-900/75 px-3.5 py-1 text-[11px] text-white/85 backdrop-blur-md"
            >
              滚轮无级缩放 · 按住左键拖拽平移 · 双击复位 · Esc 关闭
            </div>
          </div>,
          document.body
        )}
    </>
  );
});
