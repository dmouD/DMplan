import { useMemo, useState, type FormEvent } from 'react';
import { CalendarPlus, ClipboardList, Plus } from 'lucide-react';
import type { DMplanDatabase, PlanTask } from '../types/models';
import { getPlanIndex, type PlanView } from '../core/planView';
import { isPlanDate } from '../core/planSchedule';
import { Button } from './ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from './ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOption } from './ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { PlanEditorDialog } from './PlanEditorDialog';
import { PlanCalendar } from './PlanCalendar';
import { PlanTaskRow, type PlanActions } from './PlanTaskRow';
import { sortTasksByPriority, TaskPriorityPicker, useTaskListFlip } from './TaskPriority';

interface PlanBoardProps extends PlanActions {
  db: DMplanDatabase;
  today: string;
  onAddTask: (task: Omit<PlanTask, 'id' | 'createdAt'>) => void;
  onDeleteTask: (taskId: string) => void;
}

function QuickTask({ db, date, onAddTask }: Pick<PlanBoardProps, 'db' | 'onAddTask'> & { date: string }) {
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<PlanTask['priority']>('medium');
  const [deckId, setDeckId] = useState('');
  function create(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    onAddTask({
      title: title.trim(), dueDate: date, priority, completed: false,
      estimatedMinutes: 25, linkedDeckId: deckId || undefined,
    });
    setTitle('');
  }
  return (
    <form onSubmit={create} className="grid gap-2 rounded-xl border bg-subtle p-3">
      <div className="flex gap-2">
        <Input className="input-field min-w-0 bg-card" aria-label="单次任务名称"
          placeholder="快速添加单次任务" value={title} onChange={event => setTitle(event.target.value)} />
        <Button type="submit" variant="outline" disabled={!title.trim()}>
          <Plus />添加计划
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-[1_1_150px]">
          <NativeSelect className="select-field bg-card" aria-label="关联学科牌组"
            value={deckId} onChange={event => setDeckId(event.target.value)}>
            <NativeSelectOption value="">关联牌组（可选）</NativeSelectOption>
            {db.decks.map(deck => <NativeSelectOption key={deck.id} value={deck.id}>{deck.name}</NativeSelectOption>)}
          </NativeSelect>
        </div>
        <div className="flex-[1_1_170px]">
          <TaskPriorityPicker value={priority} onChange={setPriority} />
        </div>
      </div>
    </form>
  );
}

export function PlanBoard({ db, today, onAddTask, onDeleteTask, ...actions }: PlanBoardProps) {
  const [view, setView] = useState<PlanView>('day');
  const [selection, setSelection] = useState<string>();
  const [editor, setEditor] = useState<{ id?: string }>();
  const [deleteId, setDeleteId] = useState<string>();
  const byDate = view === 'day' || view === 'calendar';
  const date = byDate && selection ? selection : today;
  const chooseDate = (value: string) => setSelection(value === today ? undefined : value);
  const editing = editor?.id && db.tasks.find(task => task.id === editor.id);
  const deleting = deleteId && db.tasks.find(task => task.id === deleteId);
  const index = getPlanIndex(db);
  const rows = useMemo(() => sortTasksByPriority(index.list(date, view)), [index, date, view]);
  const { containerRef, getRowAnimClass } = useTaskListFlip(rows);
  const deckNames = useMemo(() => new Map(db.decks.map(deck => [deck.id, deck.name])), [db.decks]);
  const counted = view === 'habits' ? rows.filter(row => row.day.active) : rows;
  const completed = counted.filter(row => view === 'range' ? row.day.overallComplete : row.completed).length;

  function save(input: Omit<PlanTask, 'id' | 'createdAt'>) {
    if (editing) {
      actions.onUpdateTask?.({ ...input, id: editing.id, createdAt: editing.createdAt });
    } else {
      onAddTask(input);
    }
    setEditor(undefined);
    if (byDate && isPlanDate({ ...input, id: '', createdAt: '' }, date)) return;
    if (input.plan?.schedule === 'range') setView('range');
    else if (input.plan?.schedule === 'daily' || input.plan?.schedule === 'weekly') setView('habits');
    else {
      setView('day');
      chooseDate(input.dueDate);
    }
  }

  return (
    <Card className="min-w-0 gap-4" aria-label="学习计划">
      <CardHeader className="items-center">
        <CardTitle className="text-[17px] font-bold">学习计划</CardTitle>
        <CardAction>
          <Button size="sm" onClick={() => setEditor({})}><CalendarPlus />新建计划</Button>
        </CardAction>
      </CardHeader>
      <CardContent className="min-w-0">
        <Tabs value={view} onValueChange={value => setView(value as PlanView)} className="gap-4">
          <TabsList className="grid w-full grid-cols-4" aria-label="计划分类">
            <TabsTrigger value="day" className="px-1 text-[13px]">按日查看</TabsTrigger>
            <TabsTrigger value="range" className="px-1 text-[13px]">长期计划</TabsTrigger>
            <TabsTrigger value="habits" className="px-1 text-[13px]">习惯打卡</TabsTrigger>
            <TabsTrigger value="calendar" className="px-1 text-[13px]">日历</TabsTrigger>
          </TabsList>
          <TabsContent value={view} className="flex min-w-0 flex-col gap-4">
            {byDate && <PlanCalendar date={date} today={today} monthly={view === 'calendar'}
              onChange={chooseDate} summary={index.summary} />}
            {view === 'day' && <QuickTask db={db} date={date} onAddTask={onAddTask} />}
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">
                {byDate ? date === today ? '今日任务' : `${date} 的任务` : view === 'range' ? '全部区间计划' : '每日与每周任务'}
              </h3>
              <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
                {byDate ? '已完成' : view === 'habits' ? '今日达标' : '已达成总目标'} {completed} / {counted.length}
              </span>
            </div>
            {!rows.length ? (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                <ClipboardList className="size-6 opacity-60" />
                {byDate ? date === today ? '今日暂无学习计划' : `${date} 当天暂无学习计划`
                  : view === 'range' ? '设置起止日期，在期限内完成一个目标。' : '选择每天或每周的固定日期，坚持打卡。'}
                <Button variant="link" size="sm" onClick={() => setEditor({})}>
                  {view === 'habits' ? '创建重复任务' : '制定长期计划'}
                </Button>
              </div>
            ) : (
              <div ref={containerRef} className="flex min-w-0 flex-col gap-2.5">
                {rows.map(row => (
                  <PlanTaskRow {...actions} key={row.id} row={row} today={today}
                    deckName={row.linkedDeckId ? deckNames.get(row.linkedDeckId) : undefined}
                    className={getRowAnimClass(row.id)}
                    onEdit={task => setEditor({ id: task.id })}
                    onDelete={task => setDeleteId(task.id)}
                    onSelectDate={value => { chooseDate(value); setView('calendar'); }} />
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>
      {editor && (!editor.id || editing) && (
        <PlanEditorDialog db={db} date={date} task={editing || undefined}
          initialSchedule={view === 'habits' ? 'daily' : 'range'}
          onSave={save} onClose={() => setEditor(undefined)} />
      )}
      {deleting && (
        <Dialog open onOpenChange={open => !open && setDeleteId(undefined)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>删除计划？</DialogTitle>
              <DialogDescription className="break-all">
                将删除「{deleting.title}」{deleting.plan ? '和整项计划的打卡记录' : ''}。原有牌组、阅读文档和专注记录会保留。
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleteId(undefined)}>取消</Button>
              <Button variant="destructive" onClick={() => { onDeleteTask(deleting.id); setDeleteId(undefined); }}>
                确认删除
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}
