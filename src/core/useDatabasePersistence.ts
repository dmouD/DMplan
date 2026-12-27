import { useCallback, useEffect, useRef } from 'react';
import type { DMplanDatabase } from '../types/models';
import { saveDMplanDatabase } from './storage';

export function useDatabasePersistence(
  db: DMplanDatabase | null, showToast: (message: string) => void, readOnly = false
) {
  const dbRef = useRef<DMplanDatabase | null>(null);
  const skipAutoSaveDbRef = useRef<DMplanDatabase | null>(null);
  const hasPendingSaveRef = useRef(false);
  const timer = useRef<number | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  // Normal saves and relaunches share one write loop. An exiting WebView cannot
  // wait for a previous IPC response before handing its last edit to the host.
  const flushPendingSave = useCallback((exiting = false): Promise<boolean> => {
    clearTimer();
    // A failed load opens an in-memory workspace. Even direct theme/pagehide
    // writes must leave the original and its backup untouched until recovery.
    if (readOnly) return Promise.resolve(false);
    if (inFlight.current && !exiting) return inFlight.current;
    if (!hasPendingSaveRef.current || !dbRef.current) {
      return inFlight.current ?? Promise.resolve(true);
    }

    async function savePendingChanges(): Promise<boolean> {
      while (hasPendingSaveRef.current && dbRef.current) {
        hasPendingSaveRef.current = false;
        try {
          await saveDMplanDatabase(dbRef.current);
        } catch (err) {
          if (inFlight.current !== operation) return inFlight.current ?? !hasPendingSaveRef.current;
          // A newer snapshot includes the failed changes. Try it before reporting failure.
          if (hasPendingSaveRef.current) continue;
          inFlight.current = null;
          hasPendingSaveRef.current = true;
          console.error('[DMplan] Auto-save error:', err);
          showToast('自动保存失败，请检查磁盘权限或空间');
          return false;
        }
        if (inFlight.current !== operation) return inFlight.current ?? !hasPendingSaveRef.current;
      }
      inFlight.current = null;
      return true;
    }
    const operation = savePendingChanges();
    inFlight.current = operation;
    return operation;
  }, [clearTimer, showToast, readOnly]);

  useEffect(() => {
    dbRef.current = db;
    if (!db) return;
    if (readOnly) {
      hasPendingSaveRef.current = false;
      skipAutoSaveDbRef.current = null;
      return;
    }
    if (skipAutoSaveDbRef.current === db) {
      skipAutoSaveDbRef.current = null;
      return;
    }

    hasPendingSaveRef.current = true;
    timer.current = window.setTimeout(flushPendingSave, 180);
    return clearTimer;
  }, [db, clearTimer, flushPendingSave, readOnly]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void flushPendingSave();
    };
    const onExit = () => { void flushPendingSave(true); };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onExit);
    window.addEventListener('beforeunload', onExit);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onExit);
      window.removeEventListener('beforeunload', onExit);
      onExit();
    };
  }, [flushPendingSave]);

  return { dbRef, skipAutoSaveDbRef, hasPendingSaveRef, flushPendingSave };
}
