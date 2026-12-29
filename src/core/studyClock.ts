import { useEffect, useState } from 'react';
import { getNextStudyDayStart } from './fsrs';

/**
 * Reactive wall-clock hook that keeps due-card counts, daily review quotas,
 * check-in streak, and study-day boundaries fresh when the app stays open:
 * - Refreshes immediately on window `focus` and document `visibilitychange` (tab/window wake-up)
 * - Ticks every 30 seconds so sub-day learning steps (e.g. 5m / 15m FSRS steps) unlock automatically
 * - Refreshes at local midnight for plans and at `rolloverHour` for the study queue
 */
export function useStudyClock(rolloverHour?: number): Date {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let timerId: number;
    const scheduleNextRefresh = (current: Date) => {
      const midnight = getNextStudyDayStart(current, 1, 0);
      const rollover = getNextStudyDayStart(current, 1, rolloverHour);
      const boundary = Math.min(midnight.getTime(), rollover.getTime());
      timerId = window.setTimeout(refresh, Math.min(30_000, boundary - current.getTime() + 100));
    };
    const refresh = () => {
      const current = new Date();
      setNow(current);
      window.clearTimeout(timerId);
      scheduleNextRefresh(current);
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

    scheduleNextRefresh(new Date());

    return () => {
      window.removeEventListener('focus', refresh);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      window.clearTimeout(timerId);
    };
  }, [rolloverHour]);

  return now;
}
