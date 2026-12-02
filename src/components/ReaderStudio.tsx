import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  FilePlus2,
  Highlighter,
  ListTree,
  Play,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { DMplanDatabase, ReadingDocument, StudySessionMode } from '../types/models';
import { renderRichMarkdown } from '../core/markdown';
import { RichContent } from './RichContent';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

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

const sectionLabelClass =
  'flex items-center justify-between gap-2 px-2 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase';

const listBtnClass =
  'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium text-foreground/80 outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:shrink-0';

const listBtnActiveClass =
  'bg-primary/10 font-semibold text-brand-ink hover:bg-primary/10 hover:text-brand-ink';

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
      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
        <Card className="py-0">
          <Empty className="gap-5 md:py-14">
            <EmptyHeader className="max-w-[520px]">
              <EmptyMedia variant="icon" className="size-14 rounded-xl bg-primary/10 text-primary">
                <BookOpen className="size-8" />
              </EmptyMedia>
              <EmptyTitle className="text-xl font-bold">README / 长文渐进精读工作台</EmptyTitle>
              <EmptyDescription className="leading-relaxed">
                导入任意 Markdown 教程、`README.md` 手册或公式推导讲义，按章节沉浸阅读并划词一键转化为抗遗忘复习闪卡。
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button type="button" size="xl" onClick={onOpenMarkdownImporter}>
                <FilePlus2 />
                <span>导入首篇 README / Markdown 文档</span>
              </Button>
            </EmptyContent>
          </Empty>
        </Card>
      </div>
    );
  }

  const doneCount = activeDoc.sections.filter((s) => s.completed).length;
  const deckName =
    db.decks.find((d) => d.id === activeDoc.deckId)?.name || '默认牌组';
  const linkedCardsCount = db.cards.filter(
    (c) => c.sourceDocId === activeDoc.id
  ).length;
  const sectionPct =
    activeDoc.sections.length > 0
      ? Math.round((doneCount / activeDoc.sections.length) * 100)
      : 0;

  const addHighlight = (makeCloze: boolean) => {
    if (!activeSection) return;
    onAddHighlightCard({
      docId: activeDoc.id,
      sectionId: activeSection.id,
      deckId: activeDoc.deckId,
      quote: selectedText,
      note: highlightNote,
      makeCloze,
    });
    setSelectedText('');
    setHighlightNote('');
  };

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-6">
      {/* Reader Header */}
      <Card className="flex-row flex-wrap items-center justify-between gap-3.5 px-6 py-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="soft">渐进式精读 · README Studio</Badge>
            <span className="text-[12.5px] text-muted-foreground">
              归属牌组：{deckName} · 已关联 {linkedCardsCount} 张卡片
            </span>
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold tracking-tight">{activeDoc.title}</h2>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setViewWholeDoc((v) => !v)}
          >
            <span>{viewWholeDoc ? '切换分章节专注精读' : '切换全文通览模式'}</span>
          </Button>
          <Button
            type="button"
            onClick={() => onStartPassageSession(activeDoc.deckId, 'passage')}
          >
            <Play className="size-3.5" fill="currentColor" />
            <span>进入精读复习专场</span>
          </Button>
          <Button type="button" variant="outline" onClick={onOpenMarkdownImporter}>
            <FilePlus2 />
            <span>导入新 Markdown</span>
          </Button>
        </div>
      </Card>

      {/* Three-Pane Studio Layout */}
      <div className="grid items-start gap-[18px] lg:grid-cols-[220px_minmax(0,1fr)] min-[1440px]:grid-cols-[228px_minmax(0,1fr)_256px]">
        {/* Left: Document & Chapter List */}
        <Card className="gap-3 p-3.5 lg:sticky lg:top-4">
          <div>
            <div className={sectionLabelClass}>精读文档书架</div>
            <div className="flex flex-col gap-0.5">
              {db.documents.map((doc) => {
                const isActiveDoc = doc.id === activeDoc.id;
                return (
                  <div key={doc.id} className="flex min-w-0 items-center gap-0.5">
                    <button
                      type="button"
                      aria-current={isActiveDoc ? 'true' : undefined}
                      className={cn(listBtnClass, 'flex-1', isActiveDoc && listBtnActiveClass)}
                      onClick={() => {
                        setSelectedDocId(doc.id);
                        setSelectedSectionId(doc.sections[0]?.id || '');
                      }}
                    >
                      <BookOpen className="size-3.5" />
                      <span className="truncate">{doc.title}</span>
                    </button>
                    {db.documents.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="text-muted-foreground hover:text-again"
                        onClick={() => onDeleteDocument(doc.id)}
                        title="移除文档"
                      >
                        <Trash2 className="size-[13px]" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <Separator />

          <div>
            <div className={sectionLabelClass}>
              <span>章节进度</span>
              <span className="tabular-nums">
                {doneCount}/{activeDoc.sections.length}
              </span>
            </div>
            <Progress
              value={sectionPct}
              className="mx-2 mb-2 h-1.5 w-auto bg-muted"
              aria-label="章节进度"
            />
            <div className="flex flex-col gap-0.5">
              {activeDoc.sections.map((sec) => {
                const isCurrent = !viewWholeDoc && activeSection?.id === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    aria-current={isCurrent ? 'true' : undefined}
                    className={cn(listBtnClass, isCurrent && listBtnActiveClass)}
                    onClick={() => {
                      setViewWholeDoc(false);
                      setSelectedSectionId(sec.id);
                    }}
                  >
                    {sec.completed ? (
                      <CheckCircle2 className="size-[15px] text-good" />
                    ) : (
                      <Circle className="size-[15px] text-muted-foreground" />
                    )}
                    <span className="truncate">{sec.heading}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </Card>

        {/* Center: Spacious README Typography Paper */}
        <article
          className="min-h-[540px] min-w-0 rounded-2xl border bg-card px-6 py-8 text-card-foreground shadow-card sm:px-[46px] sm:py-[38px]"
          onMouseUp={handleMouseUp}
        >
          <RichContent markdown={markdownToRender} revealAllCloze={true} />

          {!viewWholeDoc && activeSection && (
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t pt-[18px]">
              <span className="text-[13px] text-muted-foreground">
                提示：用鼠标在正文中划选任意关键定义或公式，即可在右侧一键生成挖空闪卡。
              </span>
              <Button
                type="button"
                variant={activeSection.completed ? 'outline' : 'default'}
                onClick={() => onToggleSectionDone(activeDoc.id, activeSection.id)}
              >
                <CheckCircle2 />
                <span>
                  {activeSection.completed ? '已完成精读（点击撤销）' : '标记本节已精读掌握'}
                </span>
              </Button>
            </div>
          )}
        </article>

        {/* Right: Highlight-to-Flashcard Extractor & Outline */}
        <Card
          role="complementary"
          className="gap-3.5 p-4 lg:col-span-full min-[1440px]:sticky min-[1440px]:top-4 min-[1440px]:col-span-1"
        >
          <div className="flex items-center gap-2 text-sm font-bold">
            <Highlighter className="size-4 text-primary" />
            <span>划词摘录与制卡助手</span>
          </div>

          {selectedText ? (
            <div className="animate-pop-in flex flex-col gap-2.5 rounded-lg border border-primary/35 bg-primary/10 p-3">
              <div className="text-[12.5px] leading-normal text-foreground">
                “{selectedText}”
              </div>
              <Input
                className="input-field bg-card"
                placeholder="补充个人思考或助记提示（可选）"
                value={highlightNote}
                onChange={(e) => setHighlightNote(e.target.value)}
              />
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  className="flex-1 text-xs"
                  onClick={() => addHighlight(true)}
                >
                  <Sparkles className="size-[13px]" />
                  <span>生成挖空卡</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  onClick={() => addHighlight(false)}
                >
                  仅存批注
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed bg-subtle p-3 text-[12.5px] leading-relaxed text-muted-foreground">
              在中间正文区用鼠标选中任意重点段落或核心定理，即可在此一键转化为 FSRS 间隔重复挖空卡。
            </div>
          )}

          {/* Existing Section Highlights */}
          {activeSection && activeSection.highlights.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className={cn(sectionLabelClass, 'px-0 pb-0')}>
                本节重点批注 ({activeSection.highlights.length})
              </div>
              {activeSection.highlights.map((hl) => (
                <div
                  key={hl.id}
                  className="list-row-enter rounded-md border-l-[3px] border-primary bg-subtle px-[11px] py-[9px] text-[12.5px]"
                >
                  <div>{hl.quote}</div>
                  {hl.note && (
                    <div className="mt-1 text-muted-foreground">注：{hl.note}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Outline */}
          {parsed.toc.length > 0 && (
            <>
              <Separator />
              <div>
                <div className={cn(sectionLabelClass, 'justify-start px-0')}>
                  <ListTree className="size-3" />
                  本文大纲导航
                </div>
                {parsed.toc.map((t) => (
                  <div
                    key={t.id}
                    className="py-[3px] text-[12.5px] text-muted-foreground"
                    style={{ paddingLeft: (t.level - 1) * 10 }}
                  >
                    · {t.text}
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
};
