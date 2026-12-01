import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  FilePlus2,
  Highlighter,
  Play,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { DMplanDatabase, ReadingDocument, StudySessionMode } from '../types/models';
import { renderRichMarkdown } from '../core/markdown';
import { RichContent } from './RichContent';

interface ReaderStudioProps {
  db: DMplanDatabase;
  initialDocId?: string | null;
  onToggleSectionDone: (docId: string, sectionId: string) => void;
  onAddHighlightCard: (params: {
    docId: string;
    sectionId: string;
    deckId: string;
    quote: string;
    note: string;
    makeCloze: boolean;
  }) => void;
  onDeleteDocument: (docId: string) => void;
  onOpenMarkdownImporter: () => void;
  onStartPassageSession: (deckId: string, mode: StudySessionMode) => void;
}

export const ReaderStudio: React.FC<ReaderStudioProps> = ({
  db,
  initialDocId,
  onToggleSectionDone,
  onAddHighlightCard,
  onDeleteDocument,
  onOpenMarkdownImporter,
  onStartPassageSession,
}) => {
  const [selectedDocId, setSelectedDocId] = useState<string>(
    initialDocId || db.documents[0]?.id || ''
  );
  const activeDoc: ReadingDocument | null =
    db.documents.find((d) => d.id === selectedDocId) || db.documents[0] || null;

  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    activeDoc?.lastSectionId || activeDoc?.sections[0]?.id || ''
  );
  const [viewWholeDoc, setViewWholeDoc] = useState(false);
  const [selectedText, setSelectedText] = useState('');
  const [highlightNote, setHighlightNote] = useState('');

  const activeSection =
    activeDoc?.sections.find((s) => s.id === selectedSectionId) ||
    activeDoc?.sections[0] ||
    null;

  const markdownToRender = useMemo(() => {
    if (!activeDoc) return '';
    if (viewWholeDoc || !activeSection) return activeDoc.markdown;
    return `## ${activeSection.heading}\n\n${activeSection.content}`;
  }, [activeDoc, viewWholeDoc, activeSection]);

  const parsed = useMemo(
    () => renderRichMarkdown(markdownToRender, { revealAllCloze: true }),
    [markdownToRender]
  );

  const handleMouseUp = () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 4 && sel.length <= 400) {
      setSelectedText(sel);
    }
  };

  if (!activeDoc) {
    return (
      <div className="dmplan-container">
        <div
          className="dmplan-card"
          style={{ textAlign: 'center', padding: '52px 24px' }}
        >
          <BookOpen size={40} color="#14B886" style={{ marginBottom: 12 }} />
          <h2 style={{ margin: '0 0 8px' }}>README / 长文渐进精读工作台</h2>
          <p style={{ color: 'var(--text-secondary)', maxWidth: 520, margin: '0 auto 20px' }}>
            导入任意 Markdown 教程、`README.md` 手册或公式推导讲义，按章节沉浸阅读并划词一键转化为抗遗忘复习闪卡。
          </p>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={onOpenMarkdownImporter}
          >
            <FilePlus2 size={18} />
            <span>导入首篇 README / Markdown 文档</span>
          </button>
        </div>
      </div>
    );
  }

  const doneCount = activeDoc.sections.filter((s) => s.completed).length;
  const deckName =
    db.decks.find((d) => d.id === activeDoc.deckId)?.name || '默认牌组';
  const linkedCardsCount = db.cards.filter(
    (c) => c.sourceDocId === activeDoc.id
  ).length;

  return (
    <div className="dmplan-container" style={{ maxWidth: 1320 }}>
      {/* Reader Header */}
      <div
        className="dmplan-card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 14,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="dmplan-pill-badge">渐进式精读 · README Studio</span>
            <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              归属牌组：{deckName} · 已关联 {linkedCardsCount} 张卡片
            </span>
          </div>
          <h2 style={{ margin: '6px 0 0', fontSize: 20, fontWeight: 800 }}>
            {activeDoc.title}
          </h2>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="btn"
            onClick={() => setViewWholeDoc((v) => !v)}
          >
            <span>{viewWholeDoc ? '切换分章节专注精读' : '切换全文通览模式'}</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onStartPassageSession(activeDoc.deckId, 'passage')}
          >
            <Play size={14} fill="currentColor" />
            <span>进入精读复习专场</span>
          </button>
          <button
            type="button"
            className="btn"
            onClick={onOpenMarkdownImporter}
          >
            <FilePlus2 size={15} />
            <span>导入新 Markdown</span>
          </button>
        </div>
      </div>

      {/* Three-Pane Studio Layout */}
      <div className="layout-reader-studio">
        {/* Left: Document & Chapter List */}
        <div className="dmplan-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div className="dmplan-nav-label">精读文档书架</div>
            {db.documents.map((doc) => (
              <div
                key={doc.id}
                style={{ display: 'flex', alignItems: 'center', gap: 2, minWidth: 0 }}
              >
                <button
                  type="button"
                  className={`dmplan-nav-btn ${doc.id === activeDoc.id ? 'is-active' : ''}`}
                  style={{ flex: 1, minWidth: 0 }}
                  onClick={() => {
                    setSelectedDocId(doc.id);
                    setSelectedSectionId(doc.sections[0]?.id || '');
                  }}
                >
                  <span className="dmplan-nav-btn-left">
                    <BookOpen size={14} style={{ flexShrink: 0 }} />
                    <span>{doc.title}</span>
                  </span>
                </button>
                {db.documents.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: 5, color: 'var(--text-muted)', flexShrink: 0 }}
                    onClick={() => onDeleteDocument(doc.id)}
                    title="移除文档"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
            <div
              className="dmplan-nav-label"
              style={{ display: 'flex', justifyContent: 'space-between' }}
            >
              <span>章节进度</span>
              <span>
                {doneCount}/{activeDoc.sections.length}
              </span>
            </div>
            {activeDoc.sections.map((sec) => {
              const isCurrent = !viewWholeDoc && activeSection?.id === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  className={`dmplan-nav-btn ${isCurrent ? 'is-active' : ''}`}
                  onClick={() => {
                    setViewWholeDoc(false);
                    setSelectedSectionId(sec.id);
                  }}
                >
                  <span className="dmplan-nav-btn-left">
                    {sec.completed ? (
                      <CheckCircle2 size={15} color="#14B886" />
                    ) : (
                      <Circle size={15} color="var(--text-muted)" />
                    )}
                    <span>{sec.heading}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Center: Spacious README Typography Paper */}
        <article
          className="study-reader-paper"
          onMouseUp={handleMouseUp}
          style={{ minHeight: 540 }}
        >
          <RichContent markdown={markdownToRender} revealAllCloze={true} />

          {!viewWholeDoc && activeSection && (
            <div
              style={{
                marginTop: 32,
                paddingTop: 18,
                borderTop: '1px solid var(--border-subtle)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                提示：用鼠标在正文中划选任意关键定义或公式，即可在右侧一键生成挖空闪卡。
              </span>
              <button
                type="button"
                className={`btn ${activeSection.completed ? '' : 'btn-primary'}`}
                onClick={() => onToggleSectionDone(activeDoc.id, activeSection.id)}
              >
                <CheckCircle2 size={16} />
                <span>
                  {activeSection.completed ? '已完成精读（点击撤销）' : '标记本节已精读掌握'}
                </span>
              </button>
            </div>
          )}
        </article>

        {/* Right: Highlight-to-Flashcard Extractor & Outline */}
        <aside className="dmplan-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 750, fontSize: 14 }}>
            <Highlighter size={16} color="#14B886" />
            <span>划词摘录与制卡助手</span>
          </div>

          {selectedText ? (
            <div
              style={{
                padding: 12,
                borderRadius: 12,
                background: 'var(--brand-soft)',
                border: '1px solid var(--brand-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--text-primary)' }}>
                “{selectedText}”
              </div>
              <input
                className="input-field"
                placeholder="补充个人思考或助记提示（可选）"
                value={highlightNote}
                onChange={(e) => setHighlightNote(e.target.value)}
              />
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1, fontSize: 12, padding: '7px 10px' }}
                  onClick={() => {
                    if (!activeSection) return;
                    onAddHighlightCard({
                      docId: activeDoc.id,
                      sectionId: activeSection.id,
                      deckId: activeDoc.deckId,
                      quote: selectedText,
                      note: highlightNote,
                      makeCloze: true,
                    });
                    setSelectedText('');
                    setHighlightNote('');
                  }}
                >
                  <Sparkles size={13} />
                  <span>生成挖空卡</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: 12, padding: '7px 10px' }}
                  onClick={() => {
                    if (!activeSection) return;
                    onAddHighlightCard({
                      docId: activeDoc.id,
                      sectionId: activeSection.id,
                      deckId: activeDoc.deckId,
                      quote: selectedText,
                      note: highlightNote,
                      makeCloze: false,
                    });
                    setSelectedText('');
                    setHighlightNote('');
                  }}
                >
                  仅存批注
                </button>
              </div>
            </div>
          ) : (
            <div
              style={{
                padding: 12,
                borderRadius: 12,
                background: 'var(--bg-surface-subtle)',
                fontSize: 12.5,
                color: 'var(--text-muted)',
                lineHeight: 1.55,
              }}
            >
              在中间正文区用鼠标选中任意重点段落或核心定理，即可在此一键转化为 FSRS 间隔重复挖空卡。
            </div>
          )}

          {/* Existing Section Highlights */}
          {activeSection && activeSection.highlights.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="dmplan-nav-label" style={{ padding: 0 }}>
                本节重点批注 ({activeSection.highlights.length})
              </div>
              {activeSection.highlights.map((hl) => (
                <div
                  key={hl.id}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 10,
                    background: 'var(--bg-surface-subtle)',
                    borderLeft: '3px solid #14B886',
                    fontSize: 12.5,
                  }}
                >
                  <div>{hl.quote}</div>
                  {hl.note && (
                    <div style={{ color: 'var(--text-muted)', marginTop: 4 }}>
                      注：{hl.note}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Outline */}
          {parsed.toc.length > 0 && (
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
              <div className="dmplan-nav-label" style={{ padding: '0 0 6px' }}>
                本文大纲导航
              </div>
              {parsed.toc.map((t) => (
                <div
                  key={t.id}
                  style={{
                    fontSize: 12.5,
                    padding: '3px 0',
                    paddingLeft: (t.level - 1) * 10,
                    color: 'var(--text-secondary)',
                  }}
                >
                  · {t.text}
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
