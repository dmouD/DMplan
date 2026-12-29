import { useCallback, useEffect, useRef, useState } from 'react';

export interface PomodoroCompletedSummary {
  minutes: number;
  deckId?: string;
  deckName?: string;
}

export interface PomodoroController {
  presetMinutes: number;
  secondsLeft: number;
  running: boolean;
  strictLock: boolean;
  isStrictlyLocked: boolean;
  isActiveSession: boolean;
  focusDeckId: string;
  focusNote: string;
  lastCompletedSummary: PomodoroCompletedSummary | null;
  selectPreset: (mins: number) => void;
  toggleRunning: () => void;
  reset: () => void;
  abandon: () => void;
  setStrictLock: (locked: boolean) => void;
  setFocusDeckId: (deckId: string) => void;
  setFocusNote: (note: string) => void;
  clearCompletedSummary: () => void;
}

interface UsePomodoroOptions {
  defaultDurationMinutes?: number;
  resolveDeckName?: (deckId: string) => string | undefined;
  onComplete: (params: {
    minutes: number;
    mode: 'pomodoro';
    completedAt: Date;
    linkedDeckId?: string;
    note?: string;
  }) => void;
}

/**
 * Root-level Pomodoro timer hook so switching views or entering flashcard review
 * never unmounts, pauses, or resets an active focus countdown.
 */
export function usePomodoro({
  defaultDurationMinutes = 25,
  resolveDeckName,
  onComplete,
}: UsePomodoroOptions): PomodoroController {
  const [presetMinutes, setPresetMinutes] = useState(defaultDurationMinutes);
  const [secondsLeft, setSecondsLeft] = useState(Math.ceil(defaultDurationMinutes * 60));
  const [running, setRunning] = useState(false);
  const [pausedMs, setPausedMs] = useState<number | null>(null);
  const [strictLock, setStrictLockState] = useState(false);
  const [focusDeckId, setFocusDeckId] = useState('');
  const [focusNote, setFocusNote] = useState('');
  const [lastCompletedSummary, setLastCompletedSummary] =
    useState<PomodoroCompletedSummary | null>(null);

  const userModifiedRef = useRef(false);
  const deadlineRef = useRef<number | null>(null);
  const onCompleteRef = useRef(onComplete);
  const resolveDeckNameRef = useRef(resolveDeckName);
  onCompleteRef.current = onComplete;
  resolveDeckNameRef.current = resolveDeckName;

  // Sync default duration once database finishes loading, unless user already interacted
  useEffect(() => {
    if (userModifiedRef.current || running) return;
    if (defaultDurationMinutes > 0 && defaultDurationMinutes !== presetMinutes) {
      setPresetMinutes(defaultDurationMinutes);
      setSecondsLeft(Math.ceil(defaultDurationMinutes * 60));
    }
  }, [defaultDurationMinutes, presetMinutes, running]);

  const isStrictlyLocked = running && strictLock;
  const isActiveSession = running || pausedMs !== null;

  // Background windows can miss many ticks. Only the deadline determines completion.
  const refresh = useCallback(() => {
    const deadline = deadlineRef.current;
    if (deadline === null) return 0;
    const remaining = deadline - Date.now();
    if (remaining > 0) {
      setSecondsLeft(Math.ceil(remaining / 1_000));
      return remaining;
    }

    // A visibility change and a focus event may arrive before React re-renders.
    deadlineRef.current = null;
    setRunning(false);
    setSecondsLeft(Math.ceil(presetMinutes * 60));
    const linkedId = focusDeckId || undefined;
    setLastCompletedSummary({
      minutes: presetMinutes,
      deckId: linkedId,
      deckName: linkedId ? resolveDeckNameRef.current?.(linkedId) : undefined,
    });
    onCompleteRef.current({
      minutes: presetMinutes,
      mode: 'pomodoro',
      completedAt: new Date(deadline),
      linkedDeckId: linkedId,
      note: focusNote.trim() || `完成 ${presetMinutes} 分钟番茄专注`,
    });
    return 0;
  }, [presetMinutes, focusDeckId, focusNote]);

  useEffect(() => {
    if (!running) return;
    let id: number | undefined;
    const tick = () => {
      window.clearTimeout(id);
      const remaining = refresh();
      if (remaining > 0) id = window.setTimeout(tick, remaining % 1_000 || 1_000);
    };
    tick();
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [running, refresh]);

  const selectPreset = useCallback(
    (mins: number) => {
      if (isStrictlyLocked) return;
      userModifiedRef.current = true;
      deadlineRef.current = null;
      setPausedMs(null);
      setRunning(false);
      setPresetMinutes(mins);
      setSecondsLeft(Math.ceil(mins * 60));
    },
    [isStrictlyLocked]
  );

  const toggleRunning = useCallback(() => {
    if (isStrictlyLocked) return;
    userModifiedRef.current = true;
    setLastCompletedSummary(null);
    if (running) {
      const remaining = refresh();
      if (remaining > 0) {
        deadlineRef.current = null;
        setPausedMs(remaining);
        setRunning(false);
      }
      return;
    }
    deadlineRef.current = Date.now() + (pausedMs ?? Math.round(presetMinutes * 60_000));
    setPausedMs(null);
    setRunning(true);
  }, [isStrictlyLocked, running, refresh, pausedMs, presetMinutes]);

  const abandon = useCallback(() => {
    userModifiedRef.current = true;
    deadlineRef.current = null;
    setPausedMs(null);
    setRunning(false);
    setSecondsLeft(Math.ceil(presetMinutes * 60));
  }, [presetMinutes]);

  const reset = useCallback(() => {
    if (!isStrictlyLocked) abandon();
  }, [isStrictlyLocked, abandon]);

  const setStrictLock = useCallback(
    (locked: boolean) => {
      if (isStrictlyLocked) return;
      setStrictLockState(locked);
    },
    [isStrictlyLocked]
  );

  const clearCompletedSummary = useCallback(() => {
    setLastCompletedSummary(null);
  }, []);

  return {
    presetMinutes,
    secondsLeft,
    running,
    strictLock,
    isStrictlyLocked,
    isActiveSession,
    focusDeckId,
    focusNote,
    lastCompletedSummary,
    selectPreset,
    toggleRunning,
    reset,
    abandon,
    setStrictLock,
    setFocusDeckId,
    setFocusNote,
    clearCompletedSummary,
  };
}
