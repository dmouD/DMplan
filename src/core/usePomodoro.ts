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
  const [secondsLeft, setSecondsLeft] = useState(defaultDurationMinutes * 60);
  const [running, setRunning] = useState(false);
  const [strictLock, setStrictLockState] = useState(false);
  const [focusDeckId, setFocusDeckId] = useState('');
  const [focusNote, setFocusNote] = useState('');
  const [lastCompletedSummary, setLastCompletedSummary] =
    useState<PomodoroCompletedSummary | null>(null);

  const userModifiedRef = useRef(false);
  const completedSessionRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const resolveDeckNameRef = useRef(resolveDeckName);
  onCompleteRef.current = onComplete;
  resolveDeckNameRef.current = resolveDeckName;

  // Sync default duration once database finishes loading, unless user already interacted
  useEffect(() => {
    if (userModifiedRef.current || running) return;
    if (defaultDurationMinutes > 0 && defaultDurationMinutes !== presetMinutes) {
      setPresetMinutes(defaultDurationMinutes);
      setSecondsLeft(defaultDurationMinutes * 60);
    }
  }, [defaultDurationMinutes, presetMinutes, running]);

  const isStrictlyLocked = running && strictLock;
  const isActiveSession = running || secondsLeft < presetMinutes * 60;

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
      const linkedId = focusDeckId || undefined;
      setLastCompletedSummary({
        minutes: presetMinutes,
        deckId: linkedId,
        deckName: linkedId ? resolveDeckNameRef.current?.(linkedId) : undefined,
      });
      onCompleteRef.current({
        minutes: presetMinutes,
        mode: 'pomodoro',
        linkedDeckId: linkedId,
        note: focusNote.trim() || `完成 ${presetMinutes} 分钟番茄专注`,
      });
    }
  }, [running, secondsLeft, presetMinutes, focusDeckId, focusNote]);

  const selectPreset = useCallback(
    (mins: number) => {
      if (isStrictlyLocked) return;
      userModifiedRef.current = true;
      setRunning(false);
      setPresetMinutes(mins);
      setSecondsLeft(mins * 60);
    },
    [isStrictlyLocked]
  );

  const toggleRunning = useCallback(() => {
    userModifiedRef.current = true;
    setLastCompletedSummary(null);
    setRunning((r) => !r);
  }, []);

  const reset = useCallback(() => {
    if (isStrictlyLocked) return;
    userModifiedRef.current = true;
    setRunning(false);
    setSecondsLeft(presetMinutes * 60);
  }, [isStrictlyLocked, presetMinutes]);

  const abandon = useCallback(() => {
    userModifiedRef.current = true;
    setRunning(false);
    setSecondsLeft(presetMinutes * 60);
  }, [presetMinutes]);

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
