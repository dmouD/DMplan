import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { PassageHighlight } from '../types/models';
import { renderRichMarkdown, TocItem } from '../core/markdown';
import { resolveMediaUrl } from '../core/mediaStorage';
import { applyPassageHighlights } from '../core/domHighlighter';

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

export const RichContent: React.FC<RichContentProps> = ({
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
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [lightbox, setLightbox] = useState<LightboxTarget | null>(null);

  const setCombinedRef = (el: HTMLDivElement | null) => {
    containerRef.current = el;
    if (!proseRef) return;
    if (typeof proseRef === 'function') {
      proseRef(el);
    } else {
      (proseRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    }
  };

  const html = useMemo(() => {
    if (renderedHtml !== undefined) return renderedHtml;
    return renderRichMarkdown(markdown, {
      revealAllCloze,
      revealedClozeKeys,
    }).html;
  }, [markdown, renderedHtml, revealAllCloze, revealedClozeKeys]);

  // Hydrate any <img data-dmplan-media="..."> elements whose blob/data URL isn't populated yet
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
    applyPassageHighlights(root, highlights, hideHighlights);
  }, [html, highlights, hideHighlights]);

  useEffect(() => {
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
    applyPassageHighlights(root, highlights, hideHighlights);
  }, [html, highlights, hideHighlights]);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLightbox(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [lightbox]);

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
        // If user was dragging a new text selection, don't hijack mouseup click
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
    }
  };

  return (
    <>
      <div
        ref={setCombinedRef}
        className={`dmplan-prose ${className}`}
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {lightbox &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="图表放大预览"
            data-testid="rich-media-lightbox"
            onClick={() => setLightbox(null)}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm animate-fade-in"
          >
            <button
              type="button"
              aria-label="关闭大图预览"
              onClick={() => setLightbox(null)}
              className="absolute top-5 right-5 inline-flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
            >
              <X className="size-5" />
            </button>
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-h-[88vh] max-w-[92vw] overflow-auto rounded-2xl border bg-[#f8fafc] p-5 shadow-2xl animate-modal-in"
            >
              {lightbox.kind === 'svg' ? (
                <div
                  className="dmplan-lightbox-svg min-w-[320px]"
                  dangerouslySetInnerHTML={{ __html: lightbox.html }}
                />
              ) : (
                <img
                  src={lightbox.src}
                  alt={lightbox.alt}
                  className="block max-h-[82vh] max-w-[88vw] rounded-lg object-contain"
                />
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
