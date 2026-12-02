import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Circle,
  Coffee,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { DMplanDatabase, PlanTask } from '../types/models';
import { toLocalDateKey } from '../core/fsrs';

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
    <div className="dmplan-container">
      <div className="layout-two-col">
        {/* Left: Study Plan Manager */}
        <section className="dmplan-card">
          <h3 style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 800 }}>
            阶段学习与复习日程规划
          </h3>

          <form
            onSubmit={handleCreateTask}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: 14,
              borderRadius: 14,
              background: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
              marginBottom: 18,
            }}
          >
            <input
              className="input-field"
              placeholder="新增学习计划，例如：精读 EKF 状态协方差推导并刷完 20 张卡片..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: 8 }}>
              <input
                type="date"
                className="input-field"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
              <select
                className="select-field"
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value as 'high' | 'medium' | 'low')
                }
              >
                <option value="high">高优先级</option>
                <option value="medium">中优先级</option>
                <option value="low">常规</option>
              </select>
              <select
                className="select-field"
                value={linkedDeckId}
                onChange={(e) => setLinkedDeckId(e.target.value)}
              >
                <option value="">关联牌组</option>
                {db.decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn btn-primary">
                <CalendarPlus size={15} />
                <span>添加</span>
              </button>
            </div>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {db.tasks.map((task) => {
              const deckName = db.decks.find((d) => d.id === task.linkedDeckId)?.name;
              return (
                <div
                  key={task.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '11px 14px',
                    borderRadius: 12,
                    background: 'var(--bg-surface-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onToggleTask(task.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      textAlign: 'left',
                      flex: 1,
                      padding: 0,
                    }}
                  >
                    {task.completed ? (
                      <CheckCircle2 size={18} color="#14B886" />
                    ) : (
                      <Circle size={18} color="var(--text-muted)" />
                    )}
                    <div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: 14,
                          textDecoration: task.completed ? 'line-through' : 'none',
                          color: task.completed
                            ? 'var(--text-muted)'
                            : 'var(--text-primary)',
                        }}
                      >
                        {task.title}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                        截止：{task.dueDate}
                        {deckName ? ` · 联动牌组：${deckName}` : ''}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: 6, color: 'var(--rate-again)' }}
                    onClick={() => onDeleteTask(task.id)}
                    title="删除任务"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right: Pomodoro Timer + Vacation Workload Balancer */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="dmplan-card" style={{ textAlign: 'center' }}>
            <div className="dmplan-pill-badge" style={{ marginBottom: 10 }}>
              沉浸番茄专注钟
            </div>
            <div
              style={{
                fontSize: 54,
                fontWeight: 800,
                letterSpacing: '0.03em',
                fontVariantNumeric: 'tabular-nums',
                margin: '6px 0 14px',
              }}
            >
              {mm}:{ss}
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                gap: 8,
                marginBottom: 14,
              }}
            >
              {[15, 25, 45, 60].map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`mode-pill ${presetMinutes === m ? 'is-active' : ''}`}
                  onClick={() => selectPreset(m)}
                >
                  {m} 分钟
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
              <select
                className="select-field"
                value={focusDeckId}
                onChange={(e) => setFocusDeckId(e.target.value)}
              >
                <option value="">选择本次专注关联的学科牌组（可选）</option>
                {db.decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <input
                className="input-field"
                placeholder="专注目标备注（如：手推卡尔曼滤波增益公式）"
                value={focusNote}
                onChange={(e) => setFocusNote(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => setRunning((r) => !r)}
              >
                {running ? <Pause size={17} /> : <Play size={17} fill="currentColor" />}
                <span>{running ? '暂停计时' : '开始专注'}</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setRunning(false);
                  setSecondsLeft(presetMinutes * 60);
                }}
              >
                <RotateCcw size={16} />
                <span>重置</span>
              </button>
            </div>
          </section>

          {/* Workload / Vacation Postpone Card */}
          <section className="dmplan-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Coffee size={18} color="#F59E0B" />
              <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 750 }}>
                复习压力调节 · 假期免堆积顺延
              </h3>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              遇到考试周、出差或休息日导致卡片堆积时，可将所有在学卡片的计划复习时间整体向后平移，避免任务雪崩带来畏难情绪。
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <select
                className="select-field"
                value={postponeDays}
                onChange={(e) => setPostponeDays(Number(e.target.value))}
              >
                <option value={1}>整体顺延 1 天</option>
                <option value={2}>整体顺延 2 天</option>
                <option value={3}>整体顺延 3 天</option>
                <option value={7}>整体顺延 7 天（长假模式）</option>
              </select>
              <button
                type="button"
                className="btn"
                onClick={() => onPostponeAllDue(postponeDays)}
              >
                执行顺延
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
