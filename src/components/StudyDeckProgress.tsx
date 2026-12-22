import { Library } from 'lucide-react';
import type { DeckNode } from '../core/analytics';
import type { ReviewCounts } from '../core/deckReviewProgress';
import type { DeckSubtreeSelectionInfo } from '../core/studyScope';
import { DeckScopeCheckbox } from './StudyScopeDialog';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

function remainingPercent(remaining: number, total: number): string {
  if (!remaining) return '0%';
  if (remaining === total) return '100%';
  const pct = Math.round((remaining / total) * 1000) / 10;
  if (pct === 0) return '<0.1%';
  if (pct === 100) return '>99.9%';
  return `${pct}%`;
}

export function StudyDeckProgress({
  counts,
  deck,
  scopeLabel,
}: {
  counts: ReviewCounts;
  deck?: DeckNode;
  scopeLabel?: string;
}) {
  const { reviewed, total } = counts;
  const remaining = total - reviewed;
  const percentage = total ? (reviewed / total) * 100 : 0;
  const remainingLabel = remainingPercent(remaining, total);
  const resolvedRootLabel = scopeLabel ?? '全部牌组';
  const label = deck?.name ?? resolvedRootLabel;
  const child = deck && deck.depth > 0;
  const summary = `已复习 ${reviewed} / ${total} 张，剩余 ${remaining} 张（${remainingLabel}）`;

  return (
    <section
      data-testid={deck ? 'study-deck-progress' : 'study-all-progress'}
      data-deck-id={deck?.id}
      title={
        child
          ? `${label} · ${summary}`
          : '累计统计已纳入学习范围的卡片，含暂停卡。评分或标熟即计入，同一张卡只计一次。'
      }
      className={cn('w-full min-w-0 space-y-2 text-xs tabular-nums', !deck && 'border-t pt-3.5')}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {!deck && <Library aria-hidden className="size-4 shrink-0 text-primary" />}
          <span className={cn('truncate', child ? 'text-muted-foreground' : 'text-[13px] font-semibold')}>
            {child ? label : deck ? '累计进度' : `${resolvedRootLabel} · 累计进度`}
          </span>
          {deck && !child && deck.children.length > 0 && (
            <span className="shrink-0 text-[11px] text-muted-foreground">含子牌组</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span>
            剩余 <strong className="font-semibold">{remaining}</strong> 张
          </span>
          <Badge variant="soft" className="font-semibold">
            {remainingLabel}
          </Badge>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Progress
          value={percentage}
          aria-label={`${label}累计已复习`}
          aria-valuenow={percentage}
          aria-valuetext={summary}
          className={cn('flex-1 bg-muted', child ? 'h-1' : 'h-1.5')}
        />
        <span className="shrink-0 text-muted-foreground">
          已复习 <strong className="font-semibold text-foreground">{reviewed}</strong> / {total} 张
        </span>
      </div>
    </section>
  );
}

export function ChildDeckProgress({
  decks,
  byDeckId,
  rawByDeckId,
  selectionMap,
  onToggleDeckIncluded,
}: {
  decks: DeckNode[];
  byDeckId: ReadonlyMap<string, ReviewCounts>;
  rawByDeckId?: ReadonlyMap<string, ReviewCounts>;
  selectionMap?: ReadonlyMap<string, DeckSubtreeSelectionInfo>;
  onToggleDeckIncluded?: (deckId: string) => void;
}) {
  return (
    <details className="rounded-lg border bg-subtle px-3 py-2">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
        子牌组进度（{decks.length}）
      </summary>
      <ul className="mt-2 divide-y">
        {decks.map((child) => {
          const sel = selectionMap?.get(child.id);
          const state = sel?.state ?? (child.studyExcluded ? 'unchecked' : 'checked');
          const isExcluded = state === 'unchecked';
          const counts =
            (isExcluded ? rawByDeckId?.get(child.id) : byDeckId.get(child.id)) ??
            rawByDeckId?.get(child.id) ??
            byDeckId.get(child.id)!;

          return (
            <li key={child.id} className="space-y-2 py-2">
              <div className={cn('flex items-start gap-2', isExcluded && 'opacity-60')}>
                {onToggleDeckIncluded && (
                  <DeckScopeCheckbox
                    state={state}
                    label={child.name}
                    size="sm"
                    testId={`today-child-deck-checkbox-${child.id}`}
                    onToggle={() => onToggleDeckIncluded(child.id)}
                    className="mt-0.5"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  {isExcluded && (
                    <span className="inline-block rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                      未纳入复习
                    </span>
                  )}
                  <StudyDeckProgress deck={child} counts={counts} />
                </div>
              </div>
              {child.children.length > 0 && (
                <ChildDeckProgress
                  decks={child.children}
                  byDeckId={byDeckId}
                  rawByDeckId={rawByDeckId}
                  selectionMap={selectionMap}
                  onToggleDeckIncluded={onToggleDeckIncluded}
                />
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
