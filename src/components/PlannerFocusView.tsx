import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Circle,
  ClipboardList,
  Coffee,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { DMplanDatabase, PlanTask } from '../types/models';
import { toLocalDateKey } from '../core/fsrs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';

interface PlannerFocusViewProps {
  db: DMplanDatabase;
  onAddTask: (task: Omit<PlanTask, 'id' | 'createdAt'>) => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onRecordFocusSession: (params: {
    minutes: number;
    mode: 'pomodoro' | 'immersive' | 'reading';
    linkedDeckId?: string;
    note?: string;
  }) => void;
  onPostponeAllDue: (days: number) => void;
}

export const PlannerFocusView: React.FC<PlannerFocusViewProps> = ({
  db,
  onAddTask,
  onToggleTask,
  onDeleteTask,
  onRecordFocusSession,
  onPostponeAllDue,
}) => {
  const todayKey = toLocalDateKey(new Date());

  // Task creation state
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(todayKey);
  const [priority, setPriority] = useState<'high' | 'medium' | 'low'>('medium');
  const [estimatedMinutes, setEstimatedMinutes] = useState(25);
  const [linkedDeckId, setLinkedDeckId] = useState('');

  // Pomodoro Timer state
  const [presetMinutes, setPresetMinutes] = useState(
    db.settings.focusDurationMinutes || 25
  );
  const [secondsLeft, setSecondsLeft] = useState(presetMinutes * 60);
  const [running, setRunning] = useState(false);
  const [focusDeckId, setFocusDeckId] = useState('');
  const [focusNote, setFocusNote] = useState('');
  const [postponeDays, setPostponeDays] = useState(1);
  const completedSessionRef = useRef(false);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (secondsLeft > 0) {
      completedSessionRef.current = false;
      return;
    }
    if (running && !completedSessionRef.current) {
      completedSessionRef.current = true;
      setRunning(false);
      setSecondsLeft(presetMinutes * 60);
      onRecordFocusSession({
        minutes: presetMinutes,
        mode: 'pomodoro',
        linkedDeckId: focusDeckId || undefined,
        note: focusNote || `完成 ${presetMinutes} 分钟番茄专注`,
      });
    }
  }, [running, secondsLeft, presetMinutes, focusDeckId, focusNote, onRecordFocusSession]);

  const selectPreset = (mins: number) => {
    setRunning(false);
    setPresetMinutes(mins);
    setSecondsLeft(mins * 60);
  };

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddTask({
      title: title.trim(),
      dueDate,
      priority,
      completed: false,
      estimatedMinutes,
      linkedDeckId: linkedDeckId || undefined,
    });
    setTitle('');
  };

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        {/* Left: Study Plan Manager */}
        <Card className="gap-5">
          <CardHeader>
            <CardTitle className="text-[17px] font-bold">阶段学习与复习日程规划</CardTitle>
          </CardHeader>

          <CardContent className="flex flex-col gap-5">
            <form
              onSubmit={handleCreateTask}
              className="flex flex-col gap-2.5 rounded-xl border bg-subtle p-3.5"
            >
              <Input
                className="input-field bg-card"
                placeholder="新增学习计划，例如：精读 EKF 状态协方差推导并刷完 20 张卡片..."
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <Input
                  type="date"
                  className="input-field bg-card"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
                <NativeSelect
                  className="select-field bg-card"
                  value={priority}
                  onChange={(e) =>
                    setPriority(e.target.value as 'high' | 'medium' | 'low')
                  }
                >
                  <NativeSelectOption value="high">高优先级</NativeSelectOption>
                  <NativeSelectOption value="medium">中优先级</NativeSelectOption>
                  <NativeSelectOption value="low">常规</NativeSelectOption>
                </NativeSelect>
                <NativeSelect
                  className="select-field bg-card"
                  value={linkedDeckId}
                  onChange={(e) => setLinkedDeckId(e.target.value)}
                >
                  <NativeSelectOption value="">关联牌组</NativeSelectOption>
                  {db.decks.map((d) => (
                    <NativeSelectOption key={d.id} value={d.id}>
                      {d.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button type="submit">
                  <CalendarPlus />
                  <span>添加</span>
                </Button>
              </div>
            </form>

            {db.tasks.length === 0 ? (
              <Empty className="border p-6 md:p-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ClipboardList />
                  </EmptyMedia>
                  <EmptyDescription>暂无学习计划，在上方添加第一条吧</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="flex flex-col gap-2">
                {db.tasks.map((task) => {
                  const deckName = db.decks.find((d) => d.id === task.linkedDeckId)?.name;
                  return (
                    <div
                      key={task.id}
                      className="list-row-enter flex items-center justify-between gap-2.5 rounded-lg border bg-subtle py-2.5 pr-2 pl-3.5 transition-colors hover:bg-muted"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleTask(task.id)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        {task.completed ? (
                          <CheckCircle2 className="size-[18px] shrink-0 text-good" />
                        ) : (
                          <Circle className="size-[18px] shrink-0 text-muted-foreground" />
                        )}
                        <div className="min-w-0">
                          <div
                            className={cn(
                              'text-sm font-semibold',
                              task.completed
                                ? 'text-muted-foreground line-through'
                                : 'text-foreground'
                            )}
                          >
                            {task.title}
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            截止：{task.dueDate}
                            {deckName ? ` · 联动牌组：${deckName}` : ''}
                          </div>
                        </div>
                      </button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-again hover:bg-again-soft hover:text-again"
                        onClick={() => onDeleteTask(task.id)}
                        title="删除任务"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Pomodoro Timer + Vacation Workload Balancer */}
        <div className="flex flex-col gap-6">
          <Card className="hero-glow items-center text-center">
            <CardContent className="flex w-full flex-col items-center">
              <Badge variant="soft">沉浸番茄专注钟</Badge>
              <div className="mt-4 mb-4 text-[54px] leading-none font-extrabold tracking-[0.03em] tabular-nums">
                {mm}:{ss}
              </div>

              <div className="mb-4 flex flex-wrap justify-center gap-2">
                {[15, 25, 45, 60].map((m) => (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    className="rounded-full"
                    variant={presetMinutes === m ? 'default' : 'outline'}
                    aria-pressed={presetMinutes === m}
                    onClick={() => selectPreset(m)}
                  >
                    {m} 分钟
                  </Button>
                ))}
              </div>

              <div className="mb-5 flex w-full flex-col gap-2 text-left">
                <NativeSelect
                  className="select-field"
                  value={focusDeckId}
                  onChange={(e) => setFocusDeckId(e.target.value)}
                >
                  <NativeSelectOption value="">
                    选择本次专注关联的学科牌组（可选）
                  </NativeSelectOption>
                  {db.decks.map((d) => (
                    <NativeSelectOption key={d.id} value={d.id}>
                      {d.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Input
                  className="input-field"
                  placeholder="专注目标备注（如：手推卡尔曼滤波增益公式）"
                  value={focusNote}
                  onChange={(e) => setFocusNote(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap justify-center gap-2.5">
                <Button type="button" size="xl" onClick={() => setRunning((r) => !r)}>
                  {running ? <Pause /> : <Play fill="currentColor" />}
                  <span>{running ? '暂停计时' : '开始专注'}</span>
                </Button>
                <Button
                  type="button"
                  size="xl"
                  variant="outline"
                  onClick={() => {
                    setRunning(false);
                    setSecondsLeft(presetMinutes * 60);
                  }}
                >
                  <RotateCcw />
                  <span>重置</span>
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Workload / Vacation Postpone Card */}
          <Card className="gap-4 py-5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15.5px] font-bold">
                <Coffee className="size-[18px] text-chart-3" />
                复习压力调节 · 假期免堆积顺延
              </CardTitle>
              <CardDescription className="text-[12.5px] leading-relaxed">
                遇到考试周、出差或休息日导致卡片堆积时，可将所有在学卡片的计划复习时间整体向后平移，避免任务雪崩带来畏难情绪。
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex gap-2">
                <NativeSelect
                  className="select-field"
                  value={postponeDays}
                  onChange={(e) => setPostponeDays(Number(e.target.value))}
                >
                  <NativeSelectOption value={1}>整体顺延 1 天</NativeSelectOption>
                  <NativeSelectOption value={2}>整体顺延 2 天</NativeSelectOption>
                  <NativeSelectOption value={3}>整体顺延 3 天</NativeSelectOption>
                  <NativeSelectOption value={7}>整体顺延 7 天（长假模式）</NativeSelectOption>
                </NativeSelect>
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => onPostponeAllDue(postponeDays)}
                >
                  执行顺延
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
};
