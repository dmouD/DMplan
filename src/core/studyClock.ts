import { useEffect, useState } from 'react';
import { getNextStudyDayStart } from './fsrs';

/**
 * Reactive wall-clock hook that keeps due-card counts, daily review quotas,
 * check-in streak, and study-day boundaries fresh when the app stays open:
 * - Refreshes immediately on window `focus` and document `visibilitychange` (tab/window wake-up)
 * - Ticks every 30 seconds so sub-day learning steps (e.g. 5m / 15m FSRS steps) unlock automatically
 * - Schedules an exact timer right after the upcoming `rolloverHour` study-day boundary
 */
export function useStudyClock(rolloverHour?: number): Date {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const refresh = () => {
      setNow(new Date());
    };

    const onVisibilityChange = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        refresh();
      }
    };

    window.addEventListener('focus', refresh);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    const intervalId = window.setInterval(refresh, 30_000);

    let rolloverTimerId: number | null = null;
    const scheduleNextRollover = () => {
      const current = new Date();
      const nextBoundaryMs = getNextStudyDayStart(current, 1, rolloverHour).getTime();
      const delayMs = Math.max(1_000, nextBoundaryMs - current.getTime() + 100);
      rolloverTimerId = window.setTimeout(() => {
        refresh();
        scheduleNextRollover();
      }, delayMs);
    };
    scheduleNextRollover();

    return () => {
      window.removeEventListener('focus', refresh);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      window.clearInterval(intervalId);
      if (rolloverTimerId !== null) {
        window.clearTimeout(rolloverTimerId);
      }
    };
  }, [rolloverHour]);

  return now;
}
