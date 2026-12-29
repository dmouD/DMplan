import { memo, useCallback, type Dispatch, type SetStateAction } from 'react';
import {
  BuildStudySessionOptions,
  canReparentDeck,
  getDescendantDeckIds,
} from '../core/analytics';
import {
  countDirectCardsByDeck,
  shouldNewChildInheritExcluded,
} from '../core/studyScope';
import { exportDeckToMarkdown, exportDeckToTSV, removeCardsFromLibrary } from '../core/importer';
import type { Deck, DMplanDatabase, StudyCard, StudySessionMode } from '../types/models';
import { DecksView } from './DecksView';

interface DeckWorkspaceProps {
  db: DMplanDatabase;
  setDb: Dispatch<SetStateAction<DMplanDatabase | null>>;
  selectedDeckId: string | null;
  setSelectedDeckId: Dispatch<SetStateAction<string | null>>;
  setEditingCard: Dispatch<SetStateAction<StudyCard | null>>;
  setEditorDefaultDeckId: Dispatch<SetStateAction<string | null>>;
  onStartSession: (
    deckId: string | null,
    mode: StudySessionMode,
    options?: BuildStudySessionOptions
  ) => void;
  onToggleDeckIncluded?: (deckId: string) => void;
  onSetDeckStudyIncluded?: (deckId: string, included: boolean) => void;
  onEditCard: (card: StudyCard) => void;
  onNewCard: (deckId?: string) => void;
  onExportText: (name: string, content: string, extension: string) => Promise<void>;
  showToast: (message: string) => void;
}

export const DeckWorkspace = memo(function DeckWorkspace({
  db, setDb, selectedDeckId, setSelectedDeckId, setEditingCard, setEditorDefaultDeckId,
  onStartSession, onToggleDeckIncluded, onSetDeckStudyIncluded, onEditCard, onNewCard, onExportText, showToast,
}: DeckWorkspaceProps) {
  const handleCreateDeck = useCallback(
    (deckInput: Omit<Deck, 'id' | 'createdAt' | 'updatedAt'>) => {
      const nowIso = new Date().toISOString();
      const inheritExcluded = shouldNewChildInheritExcluded(
        db.decks,
        deckInput.parentId,
        countDirectCardsByDeck(db.cards)
      );
      const created: Deck = {
        ...deckInput,
        ...(inheritExcluded ? { studyExcluded: true } : {}),
        id: `deck_${Date.now().toString(36)}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setDb((prev) =>
        prev ? { ...prev, decks: [...prev.decks, created] } : prev
      );
      setSelectedDeckId(created.id);
      showToast(`已创建牌组「${created.name}」`);
    },
    [db.cards, db.decks, setDb, setSelectedDeckId, showToast]
  );

  const handleUpdateDeck = useCallback((dId: string, patch: Partial<Deck>) => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            decks: prev.decks.map((d) =>
              d.id === dId
                ? { ...d, ...patch, updatedAt: new Date().toISOString() }
                : d
            ),
          }
        : prev
    );
  }, [setDb]);

  const handleReparentDeck = useCallback(
    (dId: string, nextParentId: string | null) => {
      if (!canReparentDeck(db.decks, dId, nextParentId)) return;
      const movingDeck = db.decks.find((d) => d.id === dId);
      const parentDeck = nextParentId
        ? db.decks.find((d) => d.id === nextParentId)
        : null;
      const nowIso = new Date().toISOString();
      setDb((prev) =>
        prev && canReparentDeck(prev.decks, dId, nextParentId)
          ? {
              ...prev,
              decks: prev.decks.map((d) =>
                d.id === dId
                  ? { ...d, parentId: nextParentId, updatedAt: nowIso }
                  : d
              ),
            }
          : prev
      );
      if (movingDeck) {
        showToast(
          parentDeck
            ? `已将「${movingDeck.name}」设为「${parentDeck.name}」的子章节`
            : `已将「${movingDeck.name}」移出为顶级牌组`
        );
      }
    },
    [db.decks, setDb, showToast]
  );

  const handleMoveCards = useCallback(
    (cardIds: string[], targetDeckId: string) => {
      const targetDeck = db.decks.find((d) => d.id === targetDeckId);
      if (!targetDeck || cardIds.length === 0) return;
      const idSet = new Set(cardIds);
      const movedCount = db.cards.filter(
        (c) => idSet.has(c.id) && c.deckId !== targetDeckId
      ).length;
      if (movedCount === 0) {
        showToast(`所选卡片已在「${targetDeck.name}」中`);
        return;
      }
      const nowIso = new Date().toISOString();
      setDb((prev) =>
        prev
          ? {
              ...prev,
              cards: prev.cards.map((c) =>
                idSet.has(c.id) && c.deckId !== targetDeckId
                  ? { ...c, deckId: targetDeckId, updatedAt: nowIso }
                  : c
              ),
              reviewLogs: prev.reviewLogs.map((l) =>
                idSet.has(l.cardId) && l.deckId !== targetDeckId
                  ? { ...l, deckId: targetDeckId }
                  : l
              ),
            }
          : prev
      );
      setEditingCard((cur) =>
        cur && idSet.has(cur.id)
          ? { ...cur, deckId: targetDeckId, updatedAt: nowIso }
          : cur
      );
      showToast(`已将 ${movedCount} 张卡片移动至「${targetDeck.name}」`);
    },
    [db.cards, db.decks, setDb, setEditingCard, showToast]
  );

  const handleDeleteDeck = useCallback(
    (dId: string) => {
      const deletedDeck = db.decks.find((d) => d.id === dId);
      const toRemove = getDescendantDeckIds(db.decks, dId);
      setDb((prev) => {
        if (!prev) return prev;
        const removedIds = new Set(prev.cards.filter((c) => toRemove.has(c.deckId)).map((c) => c.id));
        const next = removeCardsFromLibrary(prev, removedIds);
        return {
          ...next,
          decks: next.decks.filter((d) => !toRemove.has(d.id)),
          documents: next.documents.map((doc) =>
            toRemove.has(doc.deckId) ? { ...doc, deckId: '' } : doc
          ),
        };
      });
      setSelectedDeckId((cur) =>
        cur && toRemove.has(cur) ? (deletedDeck?.parentId ?? null) : cur
      );
      setEditingCard((cur) =>
        cur && toRemove.has(cur.deckId) ? null : cur
      );
      setEditorDefaultDeckId((cur) =>
        cur && toRemove.has(cur) ? null : cur
      );
      showToast(
        deletedDeck
          ? `已删除牌组「${deletedDeck.name}」及其下属卡片`
          : '已删除该牌组及其下属卡片'
      );
    },
    [db.decks, setDb, setSelectedDeckId, setEditingCard, setEditorDefaultDeckId, showToast]
  );

  const handleToggleStarCard = useCallback((cId: string) => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === cId ? { ...c, starred: !c.starred } : c
            ),
          }
        : prev
    );
  }, [setDb]);

  const handleToggleMasterCard = useCallback((cId: string) => {
    const masteredAt = new Date().toISOString();
    setDb((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === cId
                ? {
                    ...c,
                    masteredAt: c.fsrs.mastered ? undefined : masteredAt,
                    fsrs: { ...c.fsrs, mastered: !c.fsrs.mastered },
                  }
                : c
            ),
          }
        : prev
    );
  }, [setDb]);

  const handleToggleSuspendCard = useCallback((cId: string) => {
    setDb((prev) =>
      prev
        ? {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === cId
                ? {
                    ...c,
                    fsrs: { ...c.fsrs, suspended: !c.fsrs.suspended },
                  }
                : c
            ),
          }
        : prev
    );
  }, [setDb]);

  const handleDeleteCard = useCallback((cId: string) => {
    setDb((prev) => prev ? removeCardsFromLibrary(prev, new Set([cId])) : prev);
    setEditingCard((cur) => (cur?.id === cId ? null : cur));
  }, [setDb, setEditingCard]);

  const handleExportDeck = useCallback(
    (dId: string, fmt: 'md' | 'tsv') => {
      const deck = db.decks.find((d) => d.id === dId);
      if (!deck) return;
      const ids = getDescendantDeckIds(db.decks, dId);
      const cards = db.cards.filter((c) => ids.has(c.deckId));
      if (fmt === 'md') {
        void onExportText(
          `${deck.name}.md`,
          exportDeckToMarkdown(deck, cards),
          'md'
        );
      } else {
        void onExportText(`${deck.name}.tsv`, exportDeckToTSV(cards), 'tsv');
      }
    },
    [db.cards, db.decks, onExportText]
  );

  return (
    <DecksView
      db={db}
      selectedDeckId={selectedDeckId}
      onSelectDeck={setSelectedDeckId}
      onStartSession={onStartSession}
      onCreateDeck={handleCreateDeck}
      onUpdateDeck={handleUpdateDeck}
      onToggleDeckIncluded={onToggleDeckIncluded}
      onSetDeckStudyIncluded={onSetDeckStudyIncluded}
      onReparentDeck={handleReparentDeck}
      onMoveCards={handleMoveCards}
      onDeleteDeck={handleDeleteDeck}
      onEditCard={onEditCard}
      onNewCard={onNewCard}
      onToggleStarCard={handleToggleStarCard}
      onToggleMasterCard={handleToggleMasterCard}
      onToggleSuspendCard={handleToggleSuspendCard}
      onDeleteCard={handleDeleteCard}
      onExportDeck={handleExportDeck}
    />
  );
});
