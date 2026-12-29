import { memo, type Dispatch, type SetStateAction } from 'react';
import { createInitialFSRSState, toLocalDateKey } from '../core/fsrs';
import { exportDocumentNotesToMarkdown } from '../core/importer';
import { getPdfProgressBaseline, recordPdfProgress, toggleSectionCompletion } from '../core/planLinks';
import type {
  DMplanDatabase,
  HighlightColor,
  ReaderFolder,
  StudyCard,
  StudySessionMode,
} from '../types/models';
import { ReaderStudio } from './ReaderStudio';

interface ReaderWorkspaceProps {
  db: DMplanDatabase;
  setDb: Dispatch<SetStateAction<DMplanDatabase | null>>;
  initialDocId: string | null;
  onSelectDoc: (docId: string) => void;
  onOpenImporter: () => void;
  onStartSession: (deckId: string, mode: StudySessionMode) => void;
  onExportText: (name: string, content: string, extension: string) => Promise<void>;
  showToast: (message: string) => void;
}

// Load bookshelf, annotation and extraction actions together with the reader.
export const ReaderWorkspace = memo(function ReaderWorkspace({
  db, setDb, initialDocId, onSelectDoc, onOpenImporter, onStartSession, onExportText, showToast,
}: ReaderWorkspaceProps) {
  return (
    <ReaderStudio
      db={db}
      initialDocId={initialDocId}
      onSelectDoc={onSelectDoc}
      onPdfPageViewed={(docId, page) => {
        const now = new Date();
        setDb((prev) => {
          const current = prev?.documents.find(doc => doc.id === docId);
          if (!prev || !current) return prev;
          const next = recordPdfProgress(current, page, toLocalDateKey(now));
          if (next === current) return prev;
          return {
            ...prev,
            documents: prev.documents.map(doc =>
              doc === current ? { ...next, updatedAt: now.toISOString() } : doc
            ),
          };
        });
      }}
      onToggleSectionDone={(docId, secId) => {
        const timestamp = new Date().toISOString();
        setDb((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((doc) =>
                  doc.id === docId
                    ? {
                        ...doc,
                        updatedAt: timestamp,
                        lastSectionId: secId,
                        sections: doc.sections.map((s) =>
                          s.id === secId
                            ? toggleSectionCompletion(s, timestamp)
                            : s
                        ),
                      }
                    : doc
                ),
              }
            : prev
        );
      }}
      onAddHighlightCard={({
        docId,
        sectionId,
        deckId,
        quote,
        cardMarkdown,
        note,
        color = 'emerald',
        prefix,
        suffix,
        mathAnchor,
        makeCloze,
      }) => {
        const now = new Date();
        const nowIso = now.toISOString();
        const hlId = `hl_${Date.now().toString(36)}_${Math.random()
          .toString(36)
          .slice(2, 6)}`;
        const newCardId = `card_${Date.now().toString(36)}`;
        setDb((prev) => {
          if (!prev) return prev;
          const targetDoc = prev.documents.find((d) => d.id === docId);
          let nextDecks = prev.decks;
          let resolvedDeckId = deckId;
          let createdCard: StudyCard | null = null;

          if (makeCloze) {
            if (
              !resolvedDeckId ||
              !nextDecks.some((dk) => dk.id === resolvedDeckId)
            ) {
              const desiredName =
                targetDoc?.title.trim().slice(0, 44) || '阅读摘录闪卡';
              const existingByName = nextDecks.find(
                (dk) =>
                  !dk.parentId &&
                  dk.name.trim().toLowerCase() === desiredName.toLowerCase()
              );
              if (existingByName) {
                resolvedDeckId = existingByName.id;
              } else {
                resolvedDeckId = `deck_${Date.now().toString(36)}`;
                nextDecks = [
                  ...nextDecks,
                  {
                    id: resolvedDeckId,
                    name: desiredName,
                    parentId: null,
                    description: `《${desiredName}》阅读摘录复习牌组`,
                    icon: 'BookOpen',
                    accentColor: '#14B886',
                    dailyNewLimit: 20,
                    dailyReviewLimit: 120,
                    desiredRetention: 0.9,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  },
                ];
              }
            }

            const answer = cardMarkdown ?? quote;
            createdCard = {
              id: newCardId,
              deckId: resolvedDeckId,
              cardType: 'cloze',
              title: `精读摘录 · ${answer.slice(0, 22)}`,
              front: `{{c1::${answer}::核心要点}}`,
              back: note || '源自长文精读工作台重点摘录',
              tags: ['精读摘录'],
              sourceDocId: docId,
              sourceSectionId: sectionId,
              createdAt: nowIso,
              updatedAt: nowIso,
              fsrs: createInitialFSRSState(now),
            };
          }

          return {
            ...prev,
            decks: nextDecks,
            cards: createdCard ? [createdCard, ...prev.cards] : prev.cards,
            documents: prev.documents.map((d) =>
              d.id === docId
                ? {
                    ...d,
                    deckId:
                      makeCloze && (!d.deckId || !nextDecks.some((dk) => dk.id === d.deckId))
                        ? resolvedDeckId
                        : d.deckId,
                    updatedAt: nowIso,
                    sections: d.sections.map((s) =>
                      s.id === sectionId
                        ? {
                            ...s,
                            highlights: [
                              ...s.highlights,
                              {
                                id: hlId,
                                quote,
                                note: note || undefined,
                                color: color as HighlightColor,
                                prefix,
                                suffix,
                                mathAnchor,
                                sectionId,
                                createdCardId: createdCard?.id,
                                createdAt: nowIso,
                                updatedAt: nowIso,
                              },
                            ],
                          }
                        : s
                    ),
                  }
                : d
            ),
          };
        });
        showToast(
          makeCloze ? '已保存划线并同步生成复习挖空卡！' : '已保存正文划线批注'
        );
      }}
      onUpdateHighlight={({ docId, sectionId, highlightId, patch }) => {
        const nowIso = new Date().toISOString();
        setDb((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((d) =>
                  d.id === docId
                    ? {
                        ...d,
                        updatedAt: nowIso,
                        sections: d.sections.map((s) =>
                          s.id === sectionId
                            ? {
                                ...s,
                                highlights: s.highlights.map((h) =>
                                  h.id === highlightId
                                    ? { ...h, ...patch, updatedAt: nowIso }
                                    : h
                                ),
                              }
                            : s
                        ),
                      }
                    : d
                ),
              }
            : prev
        );
      }}
      onDeleteHighlight={({ docId, sectionId, highlightId }) => {
        const nowIso = new Date().toISOString();
        setDb((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((d) =>
                  d.id === docId
                    ? {
                        ...d,
                        updatedAt: nowIso,
                        sections: d.sections.map((s) =>
                          s.id === sectionId
                            ? {
                                ...s,
                                highlights: s.highlights.filter(
                                  (h) => h.id !== highlightId
                                ),
                              }
                            : s
                        ),
                      }
                    : d
                ),
              }
            : prev
        );
        showToast('已移除划线批注');
      }}
      onUpdateSectionNote={(docId, sectionId, nextNote) => {
        const nowIso = new Date().toISOString();
        setDb((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((d) =>
                  d.id === docId
                    ? {
                        ...d,
                        updatedAt: nowIso,
                        sections: d.sections.map((s) =>
                          s.id === sectionId
                            ? {
                                ...s,
                                note: typeof nextNote === 'function' ? nextNote(s.note ?? '') : nextNote,
                                noteUpdatedAt: nowIso,
                              }
                            : s
                        ),
                      }
                    : d
                ),
              }
            : prev
        );
      }}
      onUpdateDocNote={(docId, nextDocNote) => {
        const nowIso = new Date().toISOString();
        setDb((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((d) =>
                  d.id === docId
                    ? {
                        ...d,
                        docNote: typeof nextDocNote === 'function' ? nextDocNote(d.docNote ?? '') : nextDocNote,
                        docNoteUpdatedAt: nowIso,
                        updatedAt: nowIso,
                      }
                    : d
                ),
              }
            : prev
        );
      }}
      onExportDocNotes={(docSnapshot) => {
        const safeTitle =
          docSnapshot.title.replace(/[\\/:*?"<>|]/g, '_').trim() || '精读笔记';
        void onExportText(
          `${safeTitle}-精读笔记.md`,
          exportDocumentNotesToMarkdown(docSnapshot, new Date()),
          'md'
        );
      }}
      onNotifyError={showToast}
      onDeleteDocument={(docId) =>
        setDb((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.filter((d) => d.id !== docId),
              }
            : prev
        )
      }
      onOpenMarkdownImporter={onOpenImporter}
      onStartPassageSession={onStartSession}
      onCreateFolder={(rawName, kind = 'volume', parentCategoryId = null) => {
        const trimmed = rawName.trim();
        if (!trimmed) return '';
        const targetKind = kind === 'category' ? 'category' : 'volume';
        const existing = (db.readerFolders || []).find(
          (f) =>
            (f.kind || 'volume') === targetKind &&
            f.name.trim().toLowerCase() === trimmed.toLowerCase()
        );
        if (existing) return existing.id;
        const folderId = `rf_${Date.now().toString(36)}_${Math.random()
          .toString(36)
          .slice(2, 6)}`;
        const createdAt = new Date().toISOString();
        setDb((prev) => {
          if (!prev) return prev;
          const curFolders = prev.readerFolders || [];
          if (
            curFolders.some(
              (f) =>
                (f.kind || 'volume') === targetKind &&
                f.name.trim().toLowerCase() === trimmed.toLowerCase()
            )
          ) {
            return prev;
          }
          return {
            ...prev,
            readerFolders: [
              ...curFolders,
              {
                id: folderId,
                name: trimmed,
                kind: targetKind,
                categoryId: targetKind === 'volume' ? parentCategoryId : null,
                createdAt,
              },
            ],
          };
        });
        showToast(
          targetKind === 'category'
            ? `已新建收纳文件夹「${trimmed}」`
            : `已新建多章书卷《${trimmed}》`
        );
        return folderId;
      }}
      onRenameFolder={(folderId, nextName) => {
        const trimmed = nextName.trim();
        if (!trimmed) return;
        setDb((prev) =>
          prev
            ? {
                ...prev,
                readerFolders: (prev.readerFolders || []).map((f) =>
                  f.id === folderId ? { ...f, name: trimmed } : f
                ),
              }
            : prev
        );
      }}
      onDeleteFolder={(folderId) => {
        setDb((prev) =>
          prev
            ? {
                ...prev,
                readerFolders: (prev.readerFolders || [])
                  .filter((f) => f.id !== folderId)
                  .map((f) =>
                    f.categoryId === folderId ? { ...f, categoryId: null } : f
                  ),
                documents: prev.documents.map((doc) => ({
                  ...doc,
                  folderId: doc.folderId === folderId ? null : doc.folderId,
                  categoryId: doc.categoryId === folderId ? null : doc.categoryId,
                })),
              }
            : prev
        );
        showToast('已移除文件夹，内部书籍已安全保留在书架中');
      }}
      onMoveDocumentToFolder={(docId, folderId) => {
        setDb((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((doc) =>
                  doc.id === docId ? { ...doc, folderId } : doc
                ),
              }
            : prev
        );
      }}
      onAutoGroupDocuments={() => {
        setDb((prev) => {
          if (!prev) return prev;
          const deckMap = new Map(prev.decks.map((d) => [d.id, d]));
          const resolveRootName = (deckId: string): string => {
            let cur = deckMap.get(deckId);
            if (!cur) return '未分类书目';
            const seen = new Set<string>();
            while (cur.parentId && !seen.has(cur.id)) {
              seen.add(cur.id);
              const p = deckMap.get(cur.parentId);
              if (!p) break;
              cur = p;
            }
            return cur.name.trim() || '未分类书目';
          };

          const nextFolders: ReaderFolder[] = [...(prev.readerFolders || [])];
          const validIds = new Set(nextFolders.map((f) => f.id));
          const nowIso = new Date().toISOString();
          let seq = 0;

          const nextDocs = prev.documents.map((doc) => {
            if (doc.folderId && validIds.has(doc.folderId)) return doc;
            const groupName = resolveRootName(doc.deckId);
            let folder = nextFolders.find(
              (f) => f.name.trim().toLowerCase() === groupName.toLowerCase()
            );
            if (!folder) {
              folder = {
                id: `rf_${Date.now().toString(36)}_${seq++}`,
                name: groupName,
                createdAt: nowIso,
              };
              nextFolders.push(folder);
              validIds.add(folder.id);
            }
            return { ...doc, folderId: folder.id };
          });

          return {
            ...prev,
            readerFolders: nextFolders,
            documents: nextDocs,
          };
        });
        showToast('已按所属学科自动收纳书架文档！');
      }}
      onToggle3DBookshelf={(enabled) => {
        setDb((prev) =>
          prev
            ? {
                ...prev,
                settings: {
                  ...prev.settings,
                  enable3DBookshelf: enabled,
                },
              }
            : prev
        );
        showToast(
          enabled
            ? '已开启交互式 3D 藏书架（可随时在顶栏或设置页切回经典书架）'
            : '已切回经典效率书架视图'
        );
      }}
      onCommitBookshelfImport={(plan, targetFolderId, targetCategoryId) => {
        setDb((prev) => {
          if (!prev) return prev;
          const mergedDecks = [...prev.decks, ...plan.createdDecks];
          const incomingDocs = plan.documents.map((doc) => ({
            ...doc,
            folderId: targetFolderId ?? doc.folderId ?? null,
            categoryId: targetCategoryId ?? doc.categoryId ?? null,
          }));
          // Also update target volume's categoryId if importing into a volume with a chosen category
          const updatedFolders =
            targetFolderId && targetCategoryId !== undefined
              ? (prev.readerFolders || []).map((f) =>
                  f.id === targetFolderId
                    ? { ...f, categoryId: targetCategoryId }
                    : f
                )
              : prev.readerFolders;
          return {
            ...prev,
            decks: mergedDecks,
            readerFolders: updatedFolders,
            documents: [...incomingDocs, ...prev.documents],
            cards: [...plan.cards, ...prev.cards],
          };
        });
        if (plan.documents[0]) {
          onSelectDoc(plan.documents[0].id);
        }
        showToast(
          plan.cards.length > 0
            ? `已入驻书架 ${plan.documents.length} 本书籍，并同步生成 ${plan.cards.length} 张记忆卡片！`
            : `成功将 ${plan.documents.length} 本书籍入驻精读书架！`
        );
      }}
      onUpdateDocumentMeta={(docId, patch) => {
        const nowIso = new Date().toISOString();
        setDb((prev) =>
          prev
            ? {
                ...prev,
                documents: prev.documents.map((d) =>
                  d.id === docId
                    ? {
                        ...d,
                        // A table-of-contents jump can precede the first loaded PDF frame.
                        ...(patch.lastPdfPage == null ? {} : { pdfProgressBaseline: getPdfProgressBaseline(d) }),
                        ...patch,
                        updatedAt: nowIso,
                      }
                    : d
                ),
              }
            : prev
        );
      }}
      onUpdateFolderMeta={(folderId, patch) => {
        setDb((prev) =>
          prev
            ? {
                ...prev,
                readerFolders: (prev.readerFolders || []).map((f) =>
                  f.id === folderId ? { ...f, ...patch } : f
                ),
              }
            : prev
        );
      }}
    />
  );
});
