import { memo, useMemo } from 'react';
import { Layers, Library } from 'lucide-react';
import { getDescendantDeckIds } from '../core/analytics';
import type { Deck, StudyCard } from '../types/models';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

interface StudyDeckProgressProps {
  cards: StudyCard[];
  decks: Deck[];
  deckId: string | null;
  ratedBeforeSession: ReadonlySet<string>;
}

interface ReviewCounts {
  total: number;
  reviewed: number;
}

function remainingPercent(remaining: number, total: number): string {
  if (!remaining) return '0%';
  if (remaining === total) return '100%';
  const pct = Math.round((remaining / total) * 1000) / 10;
  if (pct === 0) return '<0.1%';
  if (pct === 100) return '>99.9%';
  return `${pct}%`;
}

function ProgressRow({ counts, deck, includesChildren }: {
  counts: ReviewCounts;
  deck?: Deck;
  includesChildren?: boolean;
}) {
  const { reviewed, total } = counts;
  const remaining = total - reviewed;
  const percentage = total ? (reviewed / total) * 100 : 0;
  const remainingLabel = remainingPercent(remaining, total);
  const label = deck?.name ?? '全部牌组';
  const Icon = deck ? Layers : Library;

  return (
    <section
      data-testid={deck ? 'study-deck-progress' : 'study-all-progress'}
      className="min-w-0 space-y-2 px-4 py-3 text-xs tabular-nums sm:px-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon aria-hidden className="size-4 shrink-0 text-primary" />
          <span className="truncate text-[13px] font-semibold" title={label}>{label}</span>
          {includesChildren && (
            <span className="shrink-0 text-[11px] text-muted-foreground">含子牌组</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span>剩余 <strong className="font-bold">{remaining}</strong> 张</span>
          <Badge variant="soft" className="font-semibold">{remainingLabel}</Badge>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Progress
          value={percentage}
          aria-label={`${label}累计已复习`}
          aria-valuenow={percentage}
          aria-valuetext={`已复习 ${reviewed} / ${total} 张，剩余 ${remaining} 张（${remainingLabel}）`}
          className="h-1.5 flex-1 bg-muted"
        />
        <span
          className="shrink-0 text-muted-foreground"
          title="累计统计所有卡片，含暂停卡。评分或标熟即计入，同一张卡只计一次。"
        >
          已复习 <strong className="font-semibold text-foreground">{reviewed}</strong> / {total} 张
        </span>
      </div>
    </section>
  );
}

// Count each card in its current deck once, regardless of daily limits, suspension
// or the number of scheduled reviews and same-day repeats.
export const StudyDeckProgress = memo(function StudyDeckProgress({
  cards, decks, deckId, ratedBeforeSession,
}: StudyDeckProgressProps) {
  const deck = decks.find((item) => item.id === deckId);
  const scope = useMemo(
    () => deckId ? getDescendantDeckIds(decks, deckId) : null,
    [decks, deckId]
  );
  const all = { total: cards.length, reviewed: 0 };
  const local = { total: 0, reviewed: 0 };
  for (const { id, deckId: owner, fsrs } of cards) {
    const reviewed = fsrs.mastered || fsrs.reps > 0 || Boolean(fsrs.lastReview) || ratedBeforeSession.has(id);
    if (reviewed) all.reviewed++;
    if (scope?.has(owner)) {
      local.total++;
      if (reviewed) local.reviewed++;
    }
  }

  return (
    <div
      role="group"
      aria-label="累计复习进度"
      className="@container overflow-hidden rounded-xl border bg-card text-left shadow-sm"
    >
      <div
        className={cn(
          'grid divide-y',
          deck && '@min-[660px]:grid-cols-2 @min-[660px]:divide-x @min-[660px]:divide-y-0'
        )}
      >
        {deck && <ProgressRow counts={local} deck={deck} includesChildren={Boolean(scope && scope.size > 1)} />}
        <ProgressRow counts={all} />
      </div>
    </div>
  );
});
