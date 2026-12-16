import {
  startTransition,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { flushSync } from 'react-dom';
import type { AppSettings, DMplanDatabase } from '../types/models';

type Theme = AppSettings['theme'];

interface ThemeOptions {
  db: DMplanDatabase | null;
  setDb: Dispatch<SetStateAction<DMplanDatabase | null>>;
  dbRef: RefObject<DMplanDatabase | null>;
  hasPendingSaveRef: RefObject<boolean>;
}

function withTheme(db: DMplanDatabase, theme: Theme): DMplanDatabase {
  return { ...db, settings: { ...db.settings, theme } };
}

export function useThemeTransition({ db, setDb, dbRef, hasPendingSaveRef }: ThemeOptions) {
  const savedTheme = db?.settings.theme;
  const [theme, displayTheme] = useState<Theme>(savedTheme ?? 'light');
  const requested = useRef(theme);
  const cancel = useRef<(() => void) | null>(null);

  const show = useCallback((value: Theme) => {
    document.documentElement.setAttribute('data-theme', value);
    displayTheme(value);
  }, []);

  // Loading, importing or resetting a database supersedes any animation.
  const setTheme = useCallback((value: Theme) => {
    cancel.current?.();
    requested.current = value;
    show(value);
  }, [show]);

  useLayoutEffect(() => {
    // A persisted change may render before the browser has taken the old snapshot.
    if (savedTheme && !cancel.current) setTheme(savedTheme);
  }, [savedTheme, setTheme]);
  useLayoutEffect(() => () => cancel.current?.(), []);

  const applyThemeSmoothly = useCallback((next: Theme) => {
    if (requested.current === next) return;
    cancel.current?.();
    requested.current = next;

    // pagehide can arrive before either React or the browser commits the new theme.
    if (dbRef.current) {
      dbRef.current = withTheme(dbRef.current, next);
      hasPendingSaveRef.current = true;
    }
    startTransition(() => setDb((prev) => prev && withTheme(prev, next)));

    const root = document.documentElement;
    let frame: number | undefined;
    let committed = false;
    const cleanup = () => {
      if (cancel.current !== cleanup) return;
      cancel.current = null;
      window.clearTimeout(timeout);
      if (frame !== undefined) window.cancelAnimationFrame?.(frame);
      root.classList.remove('theme-switching');
    };
    const commit = () => {
      if (cancel.current !== cleanup || committed) return;
      committed = true;
      show(next);
    };
    const finish = () => {
      commit();
      cleanup();
    };
    cancel.current = cleanup;
    root.classList.add('theme-switching');
    const timeout = window.setTimeout(finish, 320);

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof document.startViewTransition === 'function' && !reducedMotion) {
      try {
        const transition = document.startViewTransition(() => {
          // The browser captures the new snapshot immediately after this callback.
          if (cancel.current === cleanup) flushSync(commit);
        });
        transition.ready.then(finish, finish);
        transition.finished.catch(() => {});
      } catch {
        finish();
      }
      return;
    }

    commit();
    if (typeof window.requestAnimationFrame === 'function') {
      frame = window.requestAnimationFrame(() => {
        if (cancel.current === cleanup) frame = window.requestAnimationFrame(cleanup);
      });
    } else {
      cleanup();
    }
  }, [dbRef, hasPendingSaveRef, setDb, show]);

  const toggleTheme = useCallback(() => {
    applyThemeSmoothly(requested.current === 'dark' ? 'light' : 'dark');
  }, [applyThemeSmoothly]);

  return { theme, setTheme, applyThemeSmoothly, toggleTheme };
}
