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

  it('starts as a pure clean empty workspace on first launch, and supports full study workflow when loading cards', async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    // 1. Verify fresh install opens into a pure clean empty workspace (0 preloaded decks/cards!)
    expect(container.textContent).toContain('DMplan');
    expect(container.textContent).toContain('当前为纯净空白工作区');
    expect(container.textContent).not.toContain('强化学习与决策科学');

    // 2. Load optional demo library via Settings to test full study, reader, and stats views
    const settingsNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('数据与设置'));
    await act(async () => {
      settingsNav!.click();
    });

    const loadDemoBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('加载演示示例知识库')
    );
    expect(loadDemoBtn).toBeTruthy();
    await act(async () => {
      loadDemoBtn!.click();
    });

    const todayNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('今日学习'));
    await act(async () => {
      todayNav!.click();
    });
    expect(container.textContent).toContain('强化学习与决策科学');

    // 3. Click primary Start Study Session button
    const startBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('开始学习与复习')
    );
    expect(startBtn).toBeTruthy();

    await act(async () => {
      startBtn!.click();
    });

    expect(container.querySelector('.study-overlay')).toBeTruthy();
    const revealBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('显示答案与解析')
    );
    expect(revealBtn).toBeTruthy();

    await act(async () => {
      revealBtn!.click();
    });

    const goodBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.rating-btn')
    ).find((b) => b.textContent?.includes('认识'));
    expect(goodBtn).toBeTruthy();

    await act(async () => {
      goodBtn!.click();
    });

    const exitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('退出')
    );
    await act(async () => {
      exitBtn!.click();
    });
    // Overlay plays a short exit animation before unmounting
    expect(container.querySelector('.study-overlay.is-closing')).toBeTruthy();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 260));
    });
    expect(container.querySelector('.study-overlay')).toBeNull();

    // 4. Navigate to Reader Studio ("精读工作台")
    const readerNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('精读工作台'));
    await act(async () => {
      readerNav!.click();
    });
    expect(container.textContent).toContain('渐进式精读');
    expect(container.textContent).toContain('贝尔曼方程');

    // 5. Navigate to Statistics ("记忆统计")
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
