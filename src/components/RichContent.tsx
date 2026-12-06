import React, { useMemo } from 'react';
import { renderRichMarkdown, TocItem } from '../core/markdown';

interface RichContentProps {
  markdown: string;
  /** Optional pre-rendered HTML to avoid duplicate Markdown/KaTeX/DOMPurify passes. */
  renderedHtml?: string;
  revealAllCloze?: boolean;
  revealedClozeKeys?: Set<string>;
  onToggleClozeKey?: (key: string) => void;
  onTocReady?: (toc: TocItem[]) => void;
  className?: string;
}

export const RichContent: React.FC<RichContentProps> = ({
  markdown,
  renderedHtml,
  revealAllCloze = false,
  revealedClozeKeys,
  onToggleClozeKey,
  className = '',
}) => {
  const html = useMemo(() => {
    if (renderedHtml !== undefined) return renderedHtml;
    return renderRichMarkdown(markdown, {
      revealAllCloze,
      revealedClozeKeys,
    }).html;
  }, [markdown, renderedHtml, revealAllCloze, revealedClozeKeys]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const clozeEl = target.closest('[data-cloze-key]') as HTMLElement | null;
    if (clozeEl && onToggleClozeKey) {
      const key = clozeEl.getAttribute('data-cloze-key');
      if (key) {
        e.stopPropagation();
        onToggleClozeKey(key);
      }
    }
  };

  return (
    <div
      className={`dmplan-prose ${className}`}
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
