import { act, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDatabase } from '../src/core/seedData';
import { useThemeTransition } from '../src/core/useThemeTransition';
import type { DMplanDatabase } from '../src/types/models';

const save = vi.fn();

function ThemeButton() {
  const [db, setDb] = useState<DMplanDatabase | null>(createEmptyDatabase);
  const dbRef = useRef(db);
  const hasPendingSaveRef = useRef(false);
  const { theme, toggleTheme } = useThemeTransition({ db, setDb, dbRef, hasPendingSaveRef });
  useEffect(() => { dbRef.current = db; }, [db]);
  useEffect(() => {
    const onHide = () => {
      if (hasPendingSaveRef.current) save(dbRef.current?.settings.theme);
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);
  return <button data-saved={db?.settings.theme} onClick={toggleTheme}>{theme}</button>;
}

function mockTransition(start: (commit: () => void) => unknown) {
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start });
}

function deferTransitions() {
  const calls: { commit: () => void; finish: () => void }[] = [];
  mockTransition((commit) => {
    const ready = new Promise<void>((finish) => calls.push({ commit, finish }));
    return { ready, finished: ready };
  });
  return calls;
}

describe('Theme transitions', () => {
  const html = document.documentElement;
  const switching = () => html.classList.contains('theme-switching');
  let root: Root;
  let button: HTMLButtonElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    root = createRoot(host);
    act(() => root.render(<ThemeButton />));
    button = host.querySelector('button')!;
  });

  afterEach(() => {
    act(() => root.unmount());
    html.removeAttribute('data-theme');
    Reflect.deleteProperty(document, 'startViewTransition');
    save.mockClear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('saves immediately but changes both DOM and button inside the snapshot callback', async () => {
    const calls = deferTransitions();
    act(() => {
      button.click();
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(save).toHaveBeenCalledWith('dark');
    expect(button.dataset.saved).toBe('dark');
    expect(html.dataset.theme).toBe('light');
    act(() => {
      calls[0].commit();
      expect(html.dataset.theme).toBe('dark');
      expect(button.textContent).toBe('dark');
    });
    await act(async () => calls[0].finish());
    expect(switching()).toBe(false);
  });

  it.each(['unsupported', 'reduced motion', 'startup error'])(
    'uses a normal React update on %s',
    (mode) => {
      const start = vi.fn(() => { throw new Error('unavailable'); });
      if (mode !== 'unsupported') mockTransition(start);
      if (mode === 'reduced motion') vi.stubGlobal('matchMedia', () => ({ matches: true }));
      act(() => {
        button.click();
        expect(html.dataset.theme).toBe('dark');
        expect(button.textContent).toBe('light');
      });
      expect(start).toHaveBeenCalledTimes(mode === 'startup error' ? 1 : 0);
      expect(button.textContent).toBe('dark');
      expect(button.dataset.saved).toBe('dark');
      vi.advanceTimersByTime(350);
      expect(switching()).toBe(false);
    }
  );

  it('ignores superseded snapshots, ready callbacks and delayed updates after unmount', async () => {
    const calls = deferTransitions();
    act(() => {
      button.click();
      button.click();
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(save).toHaveBeenCalledWith('light');
    expect(button.dataset.saved).toBe('light');
    await act(async () => {
      calls[0].commit();
      calls[0].finish();
    });
    expect(html.dataset.theme).toBe('light');
    expect(switching()).toBe(true);
    act(() => button.click());
    act(() => root.render(null));
    calls[2].commit();
    expect(switching()).toBe(false);
    expect(html.dataset.theme).toBe('light');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not let an old animation frame clear a later switch', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    act(() => button.click());
    frames[0](0);
    act(() => button.click());
    frames[1](16);
    expect(switching()).toBe(true);
    frames[2](16);
    frames[3](32);
    expect(switching()).toBe(false);
    expect(html.dataset.theme).toBe('light');
  });
});
