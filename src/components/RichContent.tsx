import React, { useMemo } from 'react';
import { renderRichMarkdown, TocItem } from '../core/markdown';

interface RichContentProps {
  markdown: string;
  revealAllCloze?: boolean;
  revealedClozeKeys?: Set<string>;
  onToggleClozeKey?: (key: string) => void;
  onTocReady?: (toc: TocItem[]) => void;
  className?: string;
}

export const RichContent: React.FC<RichContentProps> = ({
  markdown,
  revealAllCloze = false,
  revealedClozeKeys,
  onToggleClozeKey,
  className = '',
}) => {
  const rendered = useMemo(
    () =>
      renderRichMarkdown(markdown, {
        revealAllCloze,
        revealedClozeKeys,
      }),
    [markdown, revealAllCloze, revealedClozeKeys]
  );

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
      dangerouslySetInnerHTML={{ __html: rendered.html }}
    />
  );
};
