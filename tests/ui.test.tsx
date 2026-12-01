import React from 'react';
import { describe, expect, it, beforeEach } from 'vitest';
import { act } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from '../src/App';

// Enable React 19 act environment
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Polyfill scrollIntoView for jsdom
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

describe('DMplan End-to-End UI Integration', () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  it('loads Today Hub, enters immersive study, reveals answer, rates card, and navigates tabs', async () => {
    await act(async () => {
      root.render(<App />);
    });
    // Allow async loadDMplanDatabase() promise to resolve
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(container.textContent).toContain('DMplan');
    expect(container.textContent).toContain('今日待复习');
    expect(container.textContent).toContain('强化学习与决策科学');

    // Click primary Start Study Session button
    const startBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('开始学习与复习')
    );
    expect(startBtn).toBeTruthy();

    await act(async () => {
      startBtn!.click();
    });

    // Should open StudySessionModal overlay
    expect(container.querySelector('.study-overlay')).toBeTruthy();
    const revealBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('显示答案与解析')
    );
    expect(revealBtn).toBeTruthy();

    await act(async () => {
      revealBtn!.click();
    });

    // 4 rating buttons should appear
    const goodBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.rating-btn')
    ).find((b) => b.textContent?.includes('认识'));
    expect(goodBtn).toBeTruthy();

    await act(async () => {
      goodBtn!.click();
    });

    // Exit study overlay
    const exitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('退出')
    );
    await act(async () => {
      exitBtn!.click();
    });
    expect(container.querySelector('.study-overlay')).toBeNull();

    // Navigate to Reader Studio ("精读工作台")
    const readerNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('精读工作台'));
    await act(async () => {
      readerNav!.click();
    });
    expect(container.textContent).toContain('渐进式精读');
    expect(container.textContent).toContain('贝尔曼方程');

    // Navigate to Statistics ("记忆统计")
    const statsNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('记忆统计'));
    await act(async () => {
      statsNav!.click();
    });
    expect(container.textContent).toContain('过去 24 周学习足迹热力图');
    expect(container.textContent).toContain('SSP-MMC 最佳遗忘临界带与 DHP 记忆衰减曲线');
    expect(container.textContent).toContain('五阶「记忆持久度」分布');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
