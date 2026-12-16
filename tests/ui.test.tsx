import React, { StrictMode } from 'react';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from '../src/App';
import { StudySessionModal } from '../src/components/StudySessionModal';
import { PlannerFocusView } from '../src/components/PlannerFocusView';
import { SettingsDataView } from '../src/components/SettingsDataView';
import { CardEditorStudio } from '../src/components/CardEditorStudio';
import { DecksView } from '../src/components/DecksView';
import { Sidebar } from '../src/components/Sidebar';
import { TodayHub } from '../src/components/TodayHub';
import { TutorialView } from '../src/components/TutorialView';
import { ReaderStudio } from '../src/components/ReaderStudio';
import { RichContent } from '../src/components/RichContent';
import { AgentOrganizePanel } from '../src/components/AgentOrganizePanel';
import { renderRichMarkdown } from '../src/core/markdown';
import { canReparentDeck } from '../src/core/analytics';
import { parseMarkdownToStudyPack, planHierarchicalImport } from '../src/core/importer';
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import { createInitialFSRSState, toLocalDateKey } from '../src/core/fsrs';
import { sortTasksByPriority } from '../src/components/TaskPriority';
import { storeMediaBlob } from '../src/core/mediaStorage';
import { strToU8, zipSync } from 'fflate';
import type { DMplanDesktopAPI, StudyCard } from '../src/types/models';

// Enable React 19 act environment
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Polyfill scrollIntoView for jsdom
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

describe('DMplan End-to-End UI Integration', () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  // A navigation click can commit Suspense's fallback before Vite resolves the workspace.
  async function openWorkspace(tab: 'reader' | 'decks') {
    await act(async () => {
      container.querySelector<HTMLButtonElement>(`[data-nav-id="${tab}"]`)!.click();
    });
    await act(async () => { await vi.dynamicImportSettled(); });
  }

  beforeEach(() => {
    window.localStorage.clear();
    delete window.dmplanAPI;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    delete window.dmplanAPI;
    vi.restoreAllMocks();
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
    await act(async () => { await vi.dynamicImportSettled(); });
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
  }, 15000);

  it('flushes pending debounced save on beforeunload and visibilitychange without losing <180ms mutations', async () => {
    const saveSpy = vi.fn(async () => ({ ok: true, path: '/mock/dmplan-store.json' }));
    const seeded = createEmptyDatabase();
    const mockApi: DMplanDesktopAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.0.4',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => JSON.stringify(seeded)),
      saveDatabase: saveSpy,
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async () => ({ canceled: true })),
      importFile: vi.fn(async () => ({ canceled: true, files: [] })),
    };
    window.dmplanAPI = mockApi;

    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(saveSpy).not.toHaveBeenCalled();

    const themeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.getAttribute('title')?.includes('切换')
    );
    expect(themeBtn).toBeTruthy();

    await act(async () => {
      themeBtn!.click();
    });
    expect(saveSpy).not.toHaveBeenCalled();

    // Dispatch beforeunload before the 180ms debounce timer fires
    await act(async () => {
      window.dispatchEvent(new Event('beforeunload'));
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Mutate again and verify visibilityState === 'hidden' flushes immediately
    await act(async () => {
      themeBtn!.click();
    });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(saveSpy).toHaveBeenCalledTimes(2);
    delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
  });

  it('handles IPC rejections gracefully in SettingsDataView and CardEditorStudio without unhandled rejections', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifySpy = vi.fn();
    const mockApi: DMplanDesktopAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.0.4',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => null),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => {
        throw new Error('open folder failed');
      }),
      exportFile: vi.fn(async () => {
        throw new Error('export failed');
      }),
      importFile: vi.fn(async () => {
        throw new Error('import failed');
      }),
    };
    window.dmplanAPI = mockApi;

    const db = createEmptyDatabase();
    await act(async () => {
      root.render(
        <SettingsDataView
          db={db}
          platformInfo={null}
          onUpdateSettings={() => {}}
          onExportFullBackup={() => {}}
          onImportFullBackup={() => {}}
          onResetToSeed={() => {}}
          onClearAllData={() => {}}
          onNotifyError={notifySpy}
        />
      );
    });

    const openDirBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('打开本地数据目录')
    );
    const importBackupBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('从备份文件恢复')
    );
    await act(async () => {
      openDirBtn!.click();
      importBackupBtn!.click();
      await Promise.resolve();
    });
    expect(notifySpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      root.render(
        <CardEditorStudio
          db={db}
          editingCard={null}
          initialSubTab="import"
          onSaveCard={() => {}}
          onCancelEdit={() => {}}
          onImportMarkdownPack={() => {}}
          onImportBatchCards={() => {}}
          onNotifyError={notifySpy}
        />
      );
    });
    const pickFileBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('选择本地文件')
    );
    await act(async () => {
      pickFileBtn!.click();
      await Promise.resolve();
    });
    expect(notifySpy).toHaveBeenCalledTimes(3);

    // Also verify App-level exportFile rejection displays error toast without throwing
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    const settingsNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('数据与设置'));
    await act(async () => {
      settingsNav!.click();
    });
    const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('导出全量备份')
    );
    expect(exportBtn).toBeTruthy();
    await act(async () => {
      exportBtn!.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('导出文件失败');
    errSpy.mockRestore();
  });

  it('preserves <=100% session accuracy in StudySessionModal after Undo', async () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const db = createSeedDatabase(now);
    const twoCards: StudyCard[] = [
      {
        id: 'card_u1',
        deckId: db.decks[0].id,
        cardType: 'basic',
        front: 'Question 1',
        back: 'Answer 1',
        tags: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        fsrs: createInitialFSRSState(now),
      },
      {
        id: 'card_u2',
        deckId: db.decks[0].id,
        cardType: 'basic',
        front: 'Question 2',
        back: 'Answer 2',
        tags: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        fsrs: createInitialFSRSState(now),
      },
    ];

    let logSeq = 0;
    await act(async () => {
      root.render(
        <StudySessionModal
          db={db}
          initialQueue={twoCards}
          mode="smart"
          deckTitle="Test Deck"
          onRateCard={(card) => ({
            updatedCard: card,
            logId: `log_${++logSeq}`,
            sameDayConsolidations: 0,
          })}
          onUndoLastRating={() => {}}
          onToggleStar={() => {}}
          onMasterCard={() => {}}
          onQuickExtractCard={() => {}}
          onRecordFocusMinutes={() => {}}
          onClose={() => {}}
        />
      );
    });

    const clickBtn = async (label: string) => {
      const btn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes(label)
      );
      expect(btn).toBeTruthy();
      await act(async () => {
        btn!.click();
      });
    };

    // Rate Card 1 "认识" -> Undo -> Rate Card 1 "认识" -> Rate Card 2 "认识"
    await clickBtn('显示答案与解析');
    await clickBtn('认识');
    await clickBtn('撤回');
    await clickBtn('显示答案与解析');
    await clickBtn('认识');
    await clickBtn('显示答案与解析');
    await clickBtn('认识');

    expect(container.textContent).toContain('100%');
    expect(container.textContent).not.toContain('150%');
  });

  it('records focus session exactly once under React.StrictMode when timer completes', async () => {
    vi.useFakeTimers();
    const recordSpy = vi.fn();
    const db = createEmptyDatabase();

    await act(async () => {
      root.render(
        <StrictMode>
          <PlannerFocusView
            db={db}
            onAddTask={() => {}}
            onToggleTask={() => {}}
            onDeleteTask={() => {}}
            onRecordFocusSession={recordSpy}
            onPostponeAllDue={() => {}}
          />
        </StrictMode>
      );
    });

    const startFocusBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('开始专注')
    );
    expect(startFocusBtn).toBeTruthy();
    await act(async () => {
      startFocusBtn!.click();
    });

    await act(async () => {
      vi.advanceTimersByTime(25 * 60 * 1000 + 1000);
    });

    expect(recordSpy).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('restores legacy/partial JSON backups via Settings without crashing and shows success toast', async () => {
    const legacyBackup = JSON.stringify({
      schemaVersion: 1,
      decks: [
        {
          id: 'd_legacy',
          name: 'Legacy Backup Deck',
          parentId: null,
          description: 'Restored',
          icon: 'Layers',
          accentColor: '#14B886',
          dailyNewLimit: 20,
          dailyReviewLimit: 120,
          desiredRetention: 0.9,
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      cards: [],
    });
    const partialBackup = JSON.stringify({
      decks: [],
      cards: [],
      settings: {},
    });

    const importMock = vi
      .fn()
      .mockResolvedValueOnce({
        canceled: false,
        files: [{ name: 'legacy.json', path: 'C:\\legacy.json', content: legacyBackup }],
      })
      .mockResolvedValueOnce({
        canceled: false,
        files: [{ name: 'partial.json', path: 'C:\\partial.json', content: partialBackup }],
      });

    window.dmplanAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.0.4',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => null),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async () => ({ canceled: true })),
      importFile: importMock,
    };

    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const settingsNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('数据与设置'));
    await act(async () => {
      settingsNav!.click();
    });

    const restoreBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('从备份文件恢复')
    );
    expect(restoreBtn).toBeTruthy();

    // 1. Restore legacy backup missing documents/reviewLogs/tasks/focusSessions/settings
    await act(async () => {
      restoreBtn!.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('已成功从全量备份恢复所有学习数据！');
    expect(container.textContent).toContain('Legacy Backup Deck');

    // 2. Restore partial backup with settings: {}
    await act(async () => {
      restoreBtn!.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('已成功从全量备份恢复所有学习数据！');
  });

  it('records StudySessionModal focus minutes at most once on rapid double-click or double-Escape', async () => {
    vi.useFakeTimers();
    const recordFocusSpy = vi.fn();
    const closeSpy = vi.fn();
    const db = createEmptyDatabase();

    await act(async () => {
      root.render(
        <StudySessionModal
          db={db}
          initialQueue={[]}
          mode="smart"
          deckTitle="Empty Deck"
          onRateCard={() => {
            throw new Error('unexpected');
          }}
          onUndoLastRating={() => {}}
          onToggleStar={() => {}}
          onMasterCard={() => {}}
          onQuickExtractCard={() => {}}
          onRecordFocusMinutes={recordFocusSpy}
          onClose={closeSpy}
        />
      );
    });

    await act(async () => {
      vi.advanceTimersByTime(65_000);
    });

    const finishBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('完成并返回看板')
    );
    expect(finishBtn).toBeTruthy();

    await act(async () => {
      finishBtn!.click();
      finishBtn!.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(recordFocusSpy).toHaveBeenCalledTimes(1);
    expect(recordFocusSpy).toHaveBeenCalledWith(1);

    await act(async () => {
      vi.advanceTimersByTime(220);
    });
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Also test double Escape when a card is active + Escape followed immediately by Space/1
    const now = new Date('2026-12-01T10:00:00Z');
    const seed = createSeedDatabase(now);
    const recordEscSpy = vi.fn();
    const closeEscSpy = vi.fn();
    const rateDuringCloseSpy = vi.fn((card: StudyCard) => ({
      updatedCard: card,
      logId: 'log_esc',
      sameDayConsolidations: 0,
    }));

    await act(async () => {
      root.render(
        <StudySessionModal
          key="esc-session"
          db={seed}
          initialQueue={[seed.cards[0]]}
          mode="smart"
          deckTitle="Active Deck"
          onRateCard={rateDuringCloseSpy}
          onUndoLastRating={() => {}}
          onToggleStar={() => {}}
          onMasterCard={() => {}}
          onQuickExtractCard={() => {}}
          onRecordFocusMinutes={recordEscSpy}
          onClose={closeEscSpy}
        />
      );
    });

    await act(async () => {
      vi.advanceTimersByTime(125_000);
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
      vi.advanceTimersByTime(50);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(rateDuringCloseSpy).not.toHaveBeenCalled();
    expect(recordEscSpy).toHaveBeenCalledTimes(1);
    expect(recordEscSpy).toHaveBeenCalledWith(2);

    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(closeEscSpy).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('visually distinguishes 高/中/常规 task priorities, sorts unfinished tasks by priority, and creates tasks with the picked priority', async () => {
    const todayKey = toLocalDateKey(new Date());
    const otherDayKey = '2099-01-01';
    const db = createEmptyDatabase();
    const base = { estimatedMinutes: 25, createdAt: '2026-12-04T00:00:00Z' };

    // Verify pure sort helper still breaks ties by dueDate across dates
    expect(
      sortTasksByPriority([
        { ...base, id: 's_late', title: '晚', dueDate: '2026-12-06', priority: 'high', completed: false },
        { ...base, id: 's_early', title: '早', dueDate: '2026-12-02', priority: 'high', completed: false },
      ]).map((t) => t.id)
    ).toEqual(['s_early', 's_late']);

    db.tasks = [
      { ...base, id: 't_low', title: '常规任务', dueDate: todayKey, priority: 'low', completed: false },
      { ...base, id: 't_done_high', title: '已完成高优', dueDate: todayKey, priority: 'high', completed: true },
      { ...base, id: 't_mid', title: '中优任务', dueDate: todayKey, priority: 'medium', completed: false },
      { ...base, id: 't_high_1', title: '高优早截止', dueDate: todayKey, priority: 'high', completed: false },
      { ...base, id: 't_high_2', title: '高优晚截止', dueDate: todayKey, priority: 'high', completed: false },
      { ...base, id: 't_other_day', title: '跨日隐藏任务', dueDate: otherDayKey, priority: 'high', completed: false },
    ];
    const onAddTask = vi.fn();

    await act(async () => {
      root.render(
        <PlannerFocusView
          db={db}
          onAddTask={onAddTask}
          onToggleTask={() => {}}
          onDeleteTask={() => {}}
          onPostponeAllDue={() => {}}
        />
      );
    });

    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-testid="planner-task-row"]'));
    expect(container.textContent).not.toContain('跨日隐藏任务');
    expect(rows.map((r) => r.textContent?.match(/(常规任务|已完成高优|中优任务|高优晚截止|高优早截止)/)?.[0])).toEqual([
      '高优早截止',
      '高优晚截止',
      '中优任务',
      '常规任务',
      '已完成高优',
    ]);
    expect(rows.map((r) => r.dataset.priority)).toEqual(['high', 'high', 'medium', 'low', 'high']);

    const badges = rows.map((r) => r.querySelector('[data-testid="task-priority-badge"]')?.textContent);
    expect(badges).toEqual(['高优先级', '高优先级', '中优先级', '常规', '高优先级']);
    expect(rows[0].querySelector('[data-testid="task-priority-badge"]')!.className).toContain('text-again');
    expect(rows[2].querySelector('[data-testid="task-priority-badge"]')!.className).toContain('text-hard');

    // Segmented picker defaults to 中 and creates a 高优先级 task after selecting 高
    const picker = container.querySelector('[data-testid="task-priority-picker"]')!;
    expect(picker.querySelector('[aria-checked="true"]')?.getAttribute('data-priority-option')).toBe('medium');
    await act(async () => {
      picker.querySelector<HTMLButtonElement>('[data-priority-option="high"]')!.click();
    });
    expect(picker.querySelector('[aria-checked="true"]')?.getAttribute('data-priority-option')).toBe('high');

    const titleInput = container.querySelector<HTMLInputElement>('form input.input-field')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(titleInput, '紧急复习 EKF');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('form button[type="submit"]')!.click();
    });
    expect(onAddTask).toHaveBeenCalledWith(
      expect.objectContaining({ title: '紧急复习 EKF', priority: 'high' })
    );
  });

  it('renders depth>=2 grandchild decks and includes child decks in DecksView parent <select>', async () => {
    const nowIso = '2026-12-01T10:00:00Z';
    const db = createEmptyDatabase();
    db.decks = [
      {
        id: 'd_root',
        name: 'Root Deck',
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_child',
        name: 'Child Deck',
        parentId: 'd_root',
        description: '',
        icon: 'Layers',
        accentColor: '#10B981',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_grandchild',
        name: 'Grandchild Deck',
        parentId: 'd_child',
        description: '',
        icon: 'Layers',
        accentColor: '#3B82F6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const onCreateDeck = vi.fn();
    await act(async () => {
      root.render(
        <DecksView
          db={db}
          selectedDeckId="d_child"
          onSelectDeck={() => {}}
          onStartSession={() => {}}
          onCreateDeck={onCreateDeck}
          onUpdateDeck={() => {}}
          onDeleteDeck={() => {}}
          onEditCard={() => {}}
          onNewCard={() => {}}
          onToggleStarCard={() => {}}
          onToggleMasterCard={() => {}}
          onToggleSuspendCard={() => {}}
          onDeleteCard={() => {}}
          onExportDeck={() => {}}
        />
      );
    });

    expect(container.textContent).toContain('Grandchild Deck');

    const newDeckBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新建牌组/子章节')
    );
    expect(newDeckBtn).toBeTruthy();
    await act(async () => {
      newDeckBtn!.click();
    });

    // shadcn/ui Dialog renders through a portal into document.body
    const parentSelect = Array.from(
      document.querySelectorAll<HTMLSelectElement>('select')
    ).find((s) => Array.from(s.options).some((o) => o.value === 'd_child'));
    expect(parentSelect).toBeTruthy();
    expect(parentSelect!.value).toBe('d_child');
  });

  it('clears stale editingCard on clear/delete and resets CardEditorStudio when clicking + 制卡', async () => {
    const seeded = createSeedDatabase(new Date('2026-12-01T10:00:00Z'));
    window.dmplanAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.0.4',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => JSON.stringify(seeded)),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async () => ({ canceled: true })),
      importFile: vi.fn(async () => ({ canceled: true, files: [] })),
    };

    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const clickNav = async (label: string) => {
      const navBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes(label));
      expect(navBtn).toBeTruthy();
      await act(async () => {
        navBtn!.click();
      });
      await act(async () => { await vi.dynamicImportSettled(); });
    };

    // 1. Go to 知识牌组 and click 编辑卡片 on the first card
    await clickNav('知识牌组');
    const editBtn = container.querySelector<HTMLButtonElement>('button[title="编辑卡片"]');
    expect(editBtn).toBeTruthy();
    await act(async () => {
      editBtn!.click();
    });
    expect(container.textContent).toContain('编辑现有卡片');
    expect(container.textContent).toContain('保存卡片修改');

    const getEditorFields = () => {
      const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('form input.input-field'));
      const textareas = Array.from(container.querySelectorAll<HTMLTextAreaElement>('form textarea.textarea-field'));
      const selects = Array.from(container.querySelectorAll<HTMLSelectElement>('form select.select-field'));
      return {
        titleInput: inputs[0],
        tagsInput: inputs[inputs.length - 1],
        frontTextarea: textareas[0],
        backTextarea: textareas[textareas.length - 1],
        cardTypeSelect: selects[1],
      };
    };

    const editedFields = getEditorFields();
    expect(editedFields.frontTextarea.value.length).toBeGreaterThan(0);

    // 2. While on the editor tab, clicking topbar "+ 制卡" resets all prior editing form fields
    const newCardTopbarBtn = container.querySelector<HTMLButtonElement>('button[title="新建卡片 (Ctrl+N)"]');
    expect(newCardTopbarBtn).toBeTruthy();
    await act(async () => {
      newCardTopbarBtn!.click();
    });
    expect(container.textContent).not.toContain('编辑现有卡片');
    expect(container.textContent).toContain('保存并加入记忆规划');

    const clearedFields = getEditorFields();
    expect(clearedFields.titleInput.value).toBe('');
    expect(clearedFields.frontTextarea.value).toBe('');
    expect(clearedFields.backTextarea.value).toBe('');
    expect(clearedFields.tagsInput.value).toBe('');
    expect(clearedFields.cardTypeSelect.value).toBe('basic');

    // 3. Edit first card -> delete that card -> return to 制卡与导入 via Sidebar
    await clickNav('知识牌组');
    const editBtn2 = container.querySelector<HTMLButtonElement>('button[title="编辑卡片"]');
    expect(editBtn2).toBeTruthy();
    await act(async () => {
      editBtn2!.click();
    });
    expect(container.textContent).toContain('编辑现有卡片');

    await clickNav('知识牌组');
    const deleteBtn = container.querySelector<HTMLButtonElement>('button[title="删除卡片"]');
    expect(deleteBtn).toBeTruthy();
    await act(async () => {
      deleteBtn!.click();
    });

    await clickNav('制卡与导入');
    expect(container.textContent).not.toContain('编辑现有卡片');
    expect(container.textContent).toContain('保存并加入记忆规划');

    // 4. Edit card -> Clear all data -> Sidebar back to 制卡与导入 -> must be clean new-card mode & save without drop
    await clickNav('知识牌组');
    const editBtn3 = container.querySelector<HTMLButtonElement>('button[title="编辑卡片"]');
    expect(editBtn3).toBeTruthy();
    await act(async () => {
      editBtn3!.click();
    });
    expect(container.textContent).toContain('编辑现有卡片');

    await clickNav('数据与设置');
    const clearBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('清空为纯净空白工作区')
    );
    expect(clearBtn).toBeTruthy();
    await act(async () => {
      clearBtn!.click();
    });
    // Clicking clear now opens a confirmation dialog instead of wiping immediately
    expect(document.body.textContent).toContain('确认清空为纯净空白工作区？');
    const confirmClearBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('确认清空全部数据')
    );
    expect(confirmClearBtn).toBeTruthy();
    await act(async () => {
      confirmClearBtn!.click();
    });

    await clickNav('制卡与导入');
    expect(container.textContent).not.toContain('编辑现有卡片');
    expect(container.textContent).toContain('保存并加入记忆规划');

    const afterClearFields = getEditorFields();
    expect(afterClearFields.titleInput.value).toBe('');
    expect(afterClearFields.frontTextarea.value).toBe('');
    expect(afterClearFields.backTextarea.value).toBe('');
    expect(afterClearFields.tagsInput.value).toBe('');

    // Verify creating & saving a card inserts it cleanly (count badge becomes 1, no silent drop)
    const setNativeValue = (el: HTMLInputElement | HTMLTextAreaElement, val: string) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter?.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    await act(async () => {
      setNativeValue(afterClearFields.frontTextarea, 'Fresh Question After Clear');
      setNativeValue(afterClearFields.backTextarea, 'Fresh Answer After Clear');
    });

    const saveBtn = container.querySelector<HTMLButtonElement>('form button[type="submit"]');
    expect(saveBtn).toBeTruthy();
    await act(async () => {
      saveBtn!.click();
    });

    const decksNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('知识牌组'));
    expect(decksNav?.textContent).toContain('1');
  });

  it('switches light/dark theme instantaneously without legacy universal transition class and persists preference', async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    const toggleBtn = container.querySelector<HTMLButtonElement>('.theme-toggle-btn');
    expect(toggleBtn).toBeTruthy();

    await act(async () => {
      toggleBtn!.click();
    });

    // Flips immediately on click without applying the old expensive theme-transitioning class
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false);
    expect(toggleBtn!.title).toContain('浅色');

    // Wait past 180ms auto-save debounce to verify persistence
    await act(async () => {
      await new Promise((r) => setTimeout(r, 220));
    });
    const saved = JSON.parse(window.localStorage.getItem('dmplan_database_v1') || '{}');
    expect(saved.settings?.theme).toBe('dark');
  });

  it('opens Check-in Calendar from streak badge with checked-in days marked, supports hiding Tutorial in sidebar, confirms before clearing data, and pops up GitHub Release update reminder', async () => {
    const openedUrls: string[] = [];
    window.dmplanAPI = {
      getPlatformInfo: async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\Users\\Test\\AppData\\Roaming\\DMplan',
        storeFilePath: 'C:\\Users\\Test\\AppData\\Roaming\\DMplan\\dmplan-store.json',
        appVersion: '1.0.4',
        isElectron: false,
      }),
      loadDatabase: async () => null,
      saveDatabase: async () => ({ ok: true, path: 'dmplan-store.json' }),
      openDataFolder: async () => 'C:\\Users\\Test\\AppData\\Roaming\\DMplan',
      exportFile: async () => ({ canceled: true }),
      importFile: async () => ({ canceled: true, files: [] }),
      checkForUpdates: async () => ({
        currentVersion: '1.0.4',
        latestVersion: '1.2.0',
        hasUpdate: true,
        releaseName: 'DMplan v1.2.0 正式版',
        releaseNotes: '## 更新亮点\n\n- **新增打卡日历** 与 `动态教程`',
        releaseUrl: 'https://github.com/dmouD/DMplan/releases/tag/v1.2.0',
      }),
      openExternalURL: async (u: string) => {
        openedUrls.push(u);
      },
    };

    try {
      await act(async () => {
        root.render(<App />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });

      // 1. GitHub Release update notification dialog pops up automatically with rendered Markdown notes
      expect(document.body.textContent).toContain('GitHub Release 更新提醒');
      expect(document.body.textContent).toContain('v1.0.4 → v1.2.0');
      expect(document.body.textContent).toContain('DMplan v1.2.0 正式版');
      const releaseNotesBox = document.body.querySelector('[data-testid="update-release-notes"]');
      expect(releaseNotesBox).toBeTruthy();
      expect(releaseNotesBox!.querySelector('h2')?.textContent).toContain('更新亮点');
      expect(releaseNotesBox!.querySelector('strong')?.textContent).toBe('新增打卡日历');
      expect(releaseNotesBox!.querySelector('code')?.textContent).toBe('动态教程');
      expect(releaseNotesBox!.textContent).not.toContain('## ');
      expect(releaseNotesBox!.textContent).not.toContain('**');

      const remindLaterBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('稍后提醒')
      );
      expect(remindLaterBtn).toBeTruthy();
      await act(async () => {
        remindLaterBtn!.click();
      });

      // 2. Load demo data via Settings so review logs exist, verify version card & cancelable clear confirmation
      const settingsNav = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes('数据与设置'));
      await act(async () => {
        settingsNav!.click();
      });

      expect(container.textContent).toContain('当前版本 v1.0.4');

      const seedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('加载演示示例知识库')
      );
      await act(async () => {
        seedBtn!.click();
      });

      // Clicking clear opens confirmation dialog; clicking "取消" keeps cards intact!
      const clearBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('清空为纯净空白工作区')
      );
      await act(async () => {
        clearBtn!.click();
      });
      expect(document.body.textContent).toContain('确认清空为纯净空白工作区？');
      const cancelClearBtn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === '取消'
      );
      expect(cancelClearBtn).toBeTruthy();
      await act(async () => {
        cancelClearBtn!.click();
      });
      // Cards remain untouched after canceling
      const decksBadgeNav = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes('知识牌组'));
      expect(decksBadgeNav?.textContent).not.toContain('知识牌组0');

      // 3. Tutorial nav opens manual graphical tutorial (Step 1: Deck & Card hierarchy, Step 2: 5 card type diagrams), and clicking "完成教程，进入工作台" auto-hides Tutorial in sidebar
      const tutorialNav = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes('使用教程'));
      expect(tutorialNav).toBeTruthy();
      await act(async () => {
        tutorialNav!.click();
      });
      expect(container.textContent).toContain('DMplan 图形化交互使用教程（1 / 6）');
      expect(container.textContent).toContain('牌组就像「知识文件夹」');

      const createDemoDeckBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="tutorial-create-demo-deck-btn"]'
      );
      expect(createDemoDeckBtn).toBeTruthy();
      await act(async () => {
        createDemoDeckBtn!.click();
      });
      expect(container.textContent).toContain('03 · 策略梯度 PPO');

      const cardTypesStepBtn = container.querySelector<HTMLButtonElement>('[data-tutorial-step="1"]');
      expect(cardTypesStepBtn).toBeTruthy();
      await act(async () => {
        cardTypesStepBtn!.click();
      });
      expect(container.textContent).toContain('五大卡片题型图形对比');
      expect(container.querySelectorAll('[data-card-guide]').length).toBe(5);

      const occlusionGuideBtn = container.querySelector<HTMLButtonElement>(
        '[data-card-guide="occlusion"]'
      );
      expect(occlusionGuideBtn).toBeTruthy();
      await act(async () => {
        occlusionGuideBtn!.click();
      });
      expect(container.textContent).toContain('图片遮罩挖空');

      const curveStepBtn = container.querySelector<HTMLButtonElement>('[data-tutorial-step="3"]');
      expect(curveStepBtn).toBeTruthy();
      await act(async () => {
        curveStepBtn!.click();
      });
      expect(container.textContent).toContain('DMplan 图形化交互使用教程（4 / 6）');
      expect(container.textContent).toContain('四档反馈记忆曲线');

      // Jump to final step and click "完成教程，进入工作台" -> auto-hides Tutorial in sidebar and opens Today!
      const lastStepBtn = container.querySelector<HTMLButtonElement>('[data-tutorial-step="5"]');
      expect(lastStepBtn).toBeTruthy();
      await act(async () => {
        lastStepBtn!.click();
      });
      const completeTutorialBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="tutorial-complete-btn"]'
      );
      expect(completeTutorialBtn).toBeTruthy();
      await act(async () => {
        completeTutorialBtn!.click();
      });
      expect(container.textContent).toContain('今日学习与抗遗忘规划');
      const tutorialNavAfterComplete = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes('使用教程'));
      expect(tutorialNavAfterComplete).toBeUndefined();

      // Verify Settings switch reflects auto-hidden state and can restore Tutorial entry
      await act(async () => {
        settingsNav!.click();
      });
      const hideTutorialSwitch = container.querySelector<HTMLButtonElement>(
        '#setting-hide-tutorial'
      );
      expect(hideTutorialSwitch).toBeTruthy();
      expect(hideTutorialSwitch!.getAttribute('aria-checked')).toBe('true');

      // 4. Clicking bottom "连续坚持 X 天" button opens Check-in Calendar with single-line "已打卡" badge
      const streakBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="sidebar-streak-btn"]'
      );
      expect(streakBtn).toBeTruthy();
      await act(async () => {
        streakBtn!.click();
      });
      expect(container.textContent).toContain('学习打卡日历');
      const checkedCells = container.querySelectorAll('[data-checked-in="true"]');
      expect(checkedCells.length).toBeGreaterThan(0);
      const checkedBadge = Array.from(checkedCells[0].querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '已打卡'
      );
      expect(checkedBadge).toBeTruthy();
      expect(checkedBadge!.className).toContain('whitespace-nowrap');

      // 5. Clicking top-left brand emblem opens full-viewport dynamic starfield About page with developer & version
      const brandAboutBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="brand-about-btn"]'
      );
      expect(brandAboutBtn).toBeTruthy();
      await act(async () => {
        brandAboutBtn!.click();
      });
      const aboutOverlay = container.querySelector<HTMLElement>('[data-testid="about-starfield-view"]');
      expect(aboutOverlay).toBeTruthy();
      expect(aboutOverlay!.className).toContain('fixed');
      expect(aboutOverlay!.className).toContain('inset-0');
      expect(container.querySelector('[data-testid="starfield-canvas"]')).toBeTruthy();
      expect(container.textContent).toContain('dmouD');
      expect(container.textContent).toContain('v1.0.4');

      // Clicking floating top-left back button closes the full-viewport About page and restores previous tab
      const aboutBackBtn = container.querySelector<HTMLButtonElement>('[data-testid="about-back-btn"]');
      expect(aboutBackBtn).toBeTruthy();
      await act(async () => {
        aboutBackBtn!.click();
      });
      expect(container.querySelector('[data-testid="about-starfield-view"]')).toBeNull();
      expect(container.textContent).toContain('学习打卡日历');

      // 6. Card editor cloze option displays clean "填空挖空题" without syntax suffix
      const editorNav = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes('制卡与导入'));
      expect(editorNav).toBeTruthy();
      await act(async () => {
        editorNav!.click();
      });
      const clozeOption = container.querySelector<HTMLOptionElement>(
        '#card-editor-type option[value="cloze"]'
      );
      expect(clozeOption).toBeTruthy();
      expect(clozeOption!.textContent?.trim()).toBe('填空挖空题');

      // 7. Agent Quick-Organize sub-tab in CardEditorStudio launches local Agent deep links & Web AI chats
      const agentSubTab = container.querySelector<HTMLButtonElement>(
        '[data-testid="editor-subtab-agent"]'
      );
      expect(agentSubTab).toBeTruthy();
      await act(async () => {
        agentSubTab!.click();
      });
      expect(container.querySelector('[data-testid="agent-organize-panel"]')).toBeTruthy();
      expect(container.querySelectorAll('[data-agent-target]').length).toBe(8);

      const cursorBtn = container.querySelector<HTMLButtonElement>(
        '[data-agent-target="cursor"]'
      );
      expect(cursorBtn).toBeTruthy();
      await act(async () => {
        cursorBtn!.click();
      });
      expect(
        openedUrls.some(
          (u) =>
            u.startsWith('cursor://anysphere.cursor-deeplink/prompt?text=') &&
            u.includes('dmplan-card-maker')
        )
      ).toBe(true);

      const webAiTab = container.querySelector<HTMLButtonElement>(
        '[data-ai-launcher-tab="web"]'
      );
      const glider = container.querySelector<HTMLElement>(
        '[data-testid="agent-launcher-glider"]'
      );
      expect(glider?.style.transform).toBe('translateX(100%)');
      expect(webAiTab).toBeTruthy();
      await act(async () => {
        webAiTab!.click();
      });
      expect(glider?.style.transform).toBe('translateX(0%)');
      expect(container.querySelectorAll('[data-agent-target]').length).toBe(4);
      const deepseekBtn = container.querySelector<HTMLButtonElement>(
        '[data-agent-target="deepseek"]'
      );
      expect(deepseekBtn).toBeTruthy();
      await act(async () => {
        deepseekBtn!.click();
      });
      expect(
        openedUrls.some((u) => u.startsWith('https://chat.deepseek.com/?q='))
      ).toBe(true);

      // Loading built-in sample pack switches to Batch Import with parsed preview
      const loadSampleBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="agent-load-sample-btn"]'
      );
      expect(loadSampleBtn).toBeTruthy();
      await act(async () => {
        loadSampleBtn!.click();
      });
      expect(container.textContent).toContain('强化学习核心定理速查');
      expect(container.textContent).toContain('10 张记忆卡片');

      // 8. Pomodoro strict focus lock blocks switching tabs until unlocked/abandoned
      const plannerNav = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes('计划与专注'));
      expect(plannerNav).toBeTruthy();
      await act(async () => {
        plannerNav!.click();
      });

      const strictLockSwitch = container.querySelector<HTMLButtonElement>(
        '[data-testid="pomodoro-strict-lock"]'
      );
      expect(strictLockSwitch).toBeTruthy();
      await act(async () => {
        strictLockSwitch!.click();
      });

      const startPomodoroBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="pomodoro-start-btn"]'
      );
      expect(startPomodoroBtn).toBeTruthy();
      expect(startPomodoroBtn!.textContent).toContain('锁定并开始专注');
      await act(async () => {
        startPomodoroBtn!.click();
      });
      expect(container.querySelector('[data-testid="pomodoro-lock-overlay"]')).toBeTruthy();

      // Attempting to switch to Today tab while strict lock is active must be blocked!
      const todayNav = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes('今日学习'));
      expect(todayNav).toBeTruthy();
      await act(async () => {
        todayNav!.click();
      });
      expect(container.querySelector('[data-testid="pomodoro-lock-overlay"]')).toBeTruthy();
      expect(container.textContent).toContain('番茄钟强制专注锁生效中');

      // Emergency abandon dialog unlocks cleanly without recording focus session
      const abandonTrigger = container.querySelector<HTMLButtonElement>(
        '[data-testid="pomodoro-abandon-trigger"]'
      );
      expect(abandonTrigger).toBeTruthy();
      await act(async () => {
        abandonTrigger!.click();
      });
      expect(document.body.textContent).toContain('确认提前终止强制专注？');
      const confirmAbandonBtn = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="pomodoro-confirm-abandon-btn"]'
      );
      expect(confirmAbandonBtn).toBeTruthy();
      await act(async () => {
        confirmAbandonBtn!.click();
      });
      expect(container.querySelector('[data-testid="pomodoro-lock-overlay"]')).toBeNull();

      // Navigation works again after unlocking
      await act(async () => {
        todayNav!.click();
      });
      expect(container.textContent).toContain('今日学习与抗遗忘规划');

      // 9. Without strict lock, starting Pomodoro persists across tab switches & flashcard study modal
      await act(async () => {
        plannerNav!.click();
      });
      const lockSwitchOff = container.querySelector<HTMLButtonElement>(
        '[data-testid="pomodoro-strict-lock"]'
      );
      expect(lockSwitchOff).toBeTruthy();
      await act(async () => {
        lockSwitchOff!.click(); // disable strictLock
      });
      const startFreeBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="pomodoro-start-btn"]'
      );
      expect(startFreeBtn).toBeTruthy();
      await act(async () => {
        startFreeBtn!.click();
      });
      expect(startFreeBtn!.textContent).toContain('暂停计时');

      // Switch to Today tab -> topbar live Pomodoro pill appears
      await act(async () => {
        todayNav!.click();
      });
      expect(container.querySelector('[data-testid="topbar-pomodoro-pill"]')).toBeTruthy();

      // Open flashcard study session -> live Pomodoro badge persists inside StudySessionModal
      const startStudyHeaderBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('header button')
      ).find((b) => b.textContent?.includes('开始学习'));
      expect(startStudyHeaderBtn).toBeTruthy();
      await act(async () => {
        startStudyHeaderBtn!.click();
      });
      expect(container.querySelector('[data-testid="study-pomodoro-badge"]')).toBeTruthy();

      // Exit study session and return to Planner -> timer is STILL running (not reset/stopped!)
      const exitStudyBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button')
      ).find((b) => b.textContent?.includes('退出'));
      expect(exitStudyBtn).toBeTruthy();
      await act(async () => {
        exitStudyBtn!.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 260));
      });
      await act(async () => {
        plannerNav!.click();
      });
      const stillRunningBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="pomodoro-start-btn"]'
      );
      expect(stillRunningBtn?.textContent).toContain('暂停计时');
      // Pause timer cleanly before teardown
      await act(async () => {
        stillRunningBtn!.click();
      });
    } finally {
      delete window.dmplanAPI;
    }
  }, 15000);

  it('supports silent background auto-download with restart pill, Settings mirror accelerator config, and interactive dialog progress/cancel', async () => {
    const configuredCalls: Array<{ mirrorFallbackEnabled: boolean; customMirrorPrefix: string }> = [];
    const downloadCalls: Array<{ silent: boolean }> = [];
    let emitUpdateState: ((st: import('../src/types/models').UpdateState) => void) | null = null;
    let cancelCount = 0;
    let relaunchCount = 0;

    window.dmplanAPI = {
      getPlatformInfo: async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\Users\\Test\\AppData\\Roaming\\DMplan',
        storeFilePath: 'C:\\Users\\Test\\AppData\\Roaming\\DMplan\\dmplan-store.json',
        appVersion: '1.0.4',
        isElectron: false,
      }),
      loadDatabase: async () => null,
      saveDatabase: async () => ({ ok: true, path: 'dmplan-store.json' }),
      openDataFolder: async () => 'C:\\Users\\Test\\AppData\\Roaming\\DMplan',
      exportFile: async () => ({ canceled: true }),
      importFile: async () => ({ canceled: true, files: [] }),
      configureUpdater: async (opts) => {
        configuredCalls.push(opts);
        if (opts.customMirrorPrefix && !opts.customMirrorPrefix.startsWith('https://')) {
          throw new Error('自定义加速前缀仅支持 https:// 协议以保障安全');
        }
        return {
          mirrorFallbackEnabled: opts.mirrorFallbackEnabled,
          customMirrorPrefix: opts.customMirrorPrefix
            ? opts.customMirrorPrefix.endsWith('/')
              ? opts.customMirrorPrefix
              : `${opts.customMirrorPrefix}/`
            : '',
        };
      },
      getUpdateState: async () => ({
        phase: 'idle',
        currentVersion: '1.0.4',
        canAutoUpdate: true,
        downloadedBytes: 0,
        totalBytes: 0,
        percent: 0,
        silent: false,
        installedReady: false,
      }),
      checkForUpdates: async () => ({
        currentVersion: '1.0.4',
        latestVersion: '1.0.5',
        hasUpdate: true,
        canAutoUpdate: true,
        releaseName: 'DMplan v1.0.5 正式版',
        releaseNotes: '## 自动更新体验升级\n\n- 支持 **Ed25519 签名验证** 与 `bsdiff` 增量补丁',
        releaseUrl: 'https://github.com/dmouD/DMplan/releases/tag/v1.0.5',
        route: 'mirror:ghfast.top',
      }),
      downloadAndInstallUpdate: async (opts) => {
        const silent = Boolean(opts?.silent);
        downloadCalls.push({ silent });
        return {
          phase: 'downloading',
          currentVersion: '1.0.4',
          targetVersion: '1.0.5',
          releaseName: 'DMplan v1.0.5 正式版',
          releaseNotes: '## 自动更新体验升级\n\n- 支持 **Ed25519 签名验证** 与 `bsdiff` 增量补丁',
          releaseUrl: 'https://github.com/dmouD/DMplan/releases/tag/v1.0.5',
          canAutoUpdate: true,
          downloadedBytes: 1_048_576,
          totalBytes: 4_194_304,
          percent: 25,
          route: 'mirror:ghfast.top',
          silent,
          installedReady: false,
        };
      },
      cancelUpdateDownload: async () => {
        cancelCount += 1;
        return {
          phase: 'available',
          currentVersion: '1.0.4',
          targetVersion: '1.0.5',
          canAutoUpdate: true,
          downloadedBytes: 0,
          totalBytes: 0,
          percent: 0,
          silent: false,
          installedReady: false,
        };
      },
      relaunchToApplyUpdate: async () => {
        relaunchCount += 1;
      },
      onUpdateState: (listener) => {
        emitUpdateState = listener;
        return () => {
          emitUpdateState = null;
        };
      },
    };

    try {
      await act(async () => {
        root.render(<App />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      // 1. Default autoDownloadUpdates=true syncs config and triggers silent background download without popping modal
      expect(configuredCalls.length).toBeGreaterThanOrEqual(1);
      expect(configuredCalls[0]).toEqual({
        mirrorFallbackEnabled: true,
        customMirrorPrefix: '',
      });
      expect(downloadCalls).toEqual([{ silent: true }]);
      expect(document.body.querySelector('[data-testid="update-release-notes"]')).toBeNull();

      // Topbar displays live background progress pill
      const progressPill = container.querySelector<HTMLButtonElement>('[data-testid="topbar-update-pill"]');
      expect(progressPill).toBeTruthy();
      expect(progressPill!.textContent).toContain('后台更新 v1.0.5 (25%)');

      // 2. Push real-time progress event -> updates percentage -> click pill to open dialog & cancel download
      await act(async () => {
        emitUpdateState?.({
          phase: 'downloading',
          currentVersion: '1.0.4',
          targetVersion: '1.0.5',
          canAutoUpdate: true,
          downloadedBytes: 2_621_440,
          totalBytes: 4_194_304,
          percent: 62,
          route: 'mirror:ghfast.top',
          silent: true,
          installedReady: false,
        });
      });
      expect(progressPill!.textContent).toContain('62%');

      await act(async () => {
        progressPill!.click();
      });
      expect(document.body.querySelector('[data-testid="update-dialog-progress"]')).toBeTruthy();
      expect(document.body.textContent).toContain('国内镜像 (ghfast.top)');

      const cancelBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="update-cancel-btn"]');
      expect(cancelBtn).toBeTruthy();
      await act(async () => {
        cancelBtn!.click();
      });
      expect(cancelCount).toBe(1);

      // Click "立即下载并更新" interactively from dialog
      const downloadNowBtn = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="update-download-now-btn"]'
      );
      expect(downloadNowBtn).toBeTruthy();
      await act(async () => {
        downloadNowBtn!.click();
      });
      expect(downloadCalls[1]).toEqual({ silent: false });

      // 3. Emit ready state -> shows ready banner & topbar restart pill -> clicking restart invokes relaunch
      await act(async () => {
        emitUpdateState?.({
          phase: 'ready',
          currentVersion: '1.0.4',
          targetVersion: '1.0.5',
          canAutoUpdate: true,
          downloadedBytes: 4_194_304,
          totalBytes: 4_194_304,
          percent: 100,
          route: 'mirror:ghfast.top',
          silent: false,
          installedReady: true,
        });
      });
      expect(document.body.querySelector('[data-testid="update-ready-banner"]')).toBeTruthy();
      const relaunchBtn = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="update-relaunch-btn"]'
      );
      expect(relaunchBtn).toBeTruthy();
      await act(async () => {
        relaunchBtn!.click();
      });
      expect(relaunchCount).toBe(1);

      // Close dialog ("下次启动生效") and check Settings toggles & custom mirror accelerator validation
      const nextLaunchBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('下次启动生效')
      );
      expect(nextLaunchBtn).toBeTruthy();
      await act(async () => {
        nextLaunchBtn!.click();
      });
      expect(container.querySelector('[data-testid="topbar-update-ready-pill"]')).toBeTruthy();

      const settingsNav = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
      ).find((b) => b.textContent?.includes('数据与设置'));
      expect(settingsNav).toBeTruthy();
      await act(async () => {
        settingsNav!.click();
      });

      // Verify Settings auto-download switch & mirror fallback switch & custom prefix input
      const autoDlSwitch = container.querySelector<HTMLButtonElement>(
        '[data-testid="setting-auto-download-update"]'
      );
      expect(autoDlSwitch).toBeTruthy();
      expect(autoDlSwitch!.getAttribute('aria-checked')).toBe('true');
      await act(async () => {
        autoDlSwitch!.click();
      });
      expect(autoDlSwitch!.getAttribute('aria-checked')).toBe('false');

      const prefixInput = container.querySelector<HTMLInputElement>(
        '[data-testid="setting-update-mirror-prefix"]'
      );
      const saveMirrorBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="setting-save-mirror-btn"]'
      );
      expect(prefixInput).toBeTruthy();
      expect(saveMirrorBtn).toBeTruthy();

      const setInputVal = (el: HTMLInputElement, val: string) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };

      // Invalid non-https prefix displays error
      await act(async () => {
        setInputVal(prefixInput!, 'http://bad-proxy.example.com');
      });
      await act(async () => {
        saveMirrorBtn!.click();
      });
      expect(container.querySelector('[data-testid="setting-mirror-status"]')?.textContent).toContain(
        'https://'
      );

      // Valid https prefix saves and normalizes trailing slash
      await act(async () => {
        setInputVal(prefixInput!, 'https://proxy.example.com');
      });
      await act(async () => {
        saveMirrorBtn!.click();
      });
      expect(container.querySelector('[data-testid="setting-mirror-status"]')?.textContent).toContain(
        'https://proxy.example.com/'
      );
      expect(configuredCalls[configuredCalls.length - 1]).toEqual({
        mirrorFallbackEnabled: true,
        customMirrorPrefix: 'https://proxy.example.com',
      });
    } finally {
      delete window.dmplanAPI;
    }
  }, 15000);

  it('renders a prominent sliding glider for TodayHub study modes with mouse and keyboard navigation', async () => {
    const db = createEmptyDatabase();
    const startedModes: Array<{ deckId: string | null; mode: string }> = [];

    await act(async () => {
      root.render(
        <TodayHub
          db={db}
          streak={{
            currentStreak: 3,
            longestStreak: 5,
            totalActiveDays: 8,
            todayCards: 0,
            todayMinutes: 0,
          }}
          onStartSession={(deckId, mode) => startedModes.push({ deckId, mode })}
          onOpenReaderDoc={() => {}}
          onOpenImporter={() => {}}
          onOpenNewCard={() => {}}
          onToggleTask={() => {}}
        />
      );
    });

    const tablist = container.querySelector<HTMLElement>('[data-testid="today-mode-tablist"]');
    const glider = container.querySelector<HTMLElement>('[data-testid="today-mode-glider"]');
    expect(tablist?.getAttribute('role')).toBe('tablist');
    expect(glider).toBeTruthy();

    const tabs = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-testid="today-mode-tablist"] [role="tab"]')
    );
    expect(tabs.map((t) => t.dataset.modeId)).toEqual(['smart', 'review-only', 'passage', 'starred', 'cram']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[0].className).toContain('text-primary-foreground');

    // Simulate real DOM layout geometry so glider measurement can be verified in jsdom
    const rects = [
      { left: 4, top: 4, width: 170, height: 32 },
      { left: 178, top: 4, width: 112, height: 32 },
      { left: 294, top: 4, width: 112, height: 32 },
      { left: 410, top: 4, width: 124, height: 32 },
      { left: 4, top: 40, width: 60, height: 32 },
    ];
    tabs.forEach((btn, i) => {
      Object.defineProperty(btn, 'offsetLeft', { configurable: true, value: rects[i].left });
      Object.defineProperty(btn, 'offsetTop', { configurable: true, value: rects[i].top });
      Object.defineProperty(btn, 'offsetWidth', { configurable: true, value: rects[i].width });
      Object.defineProperty(btn, 'offsetHeight', { configurable: true, value: rects[i].height });
    });

    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });

    expect(glider!.style.transform).toBe('translate3d(4px, 4px, 0)');
    expect(glider!.style.width).toBe('170px');
    expect(glider!.style.height).toBe('32px');
    expect(glider!.style.opacity).toBe('1');

    // Click second tab -> glider smoothly slides to review-only
    await act(async () => {
      tabs[1].click();
    });
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(tabs[0].getAttribute('aria-selected')).toBe('false');
    expect(glider!.className).toContain('transition-[transform,width,height]');
    expect(glider!.style.transform).toBe('translate3d(178px, 4px, 0)');
    expect(glider!.style.width).toBe('112px');

    // ArrowRight moves to passage, End jumps to cram, Home returns to smart
    await act(async () => {
      tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    expect(glider!.style.transform).toBe('translate3d(294px, 4px, 0)');

    await act(async () => {
      tabs[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(tabs[4].getAttribute('aria-selected')).toBe('true');
    expect(glider!.style.transform).toBe('translate3d(4px, 40px, 0)');
    expect(glider!.style.width).toBe('60px');

    // Clicking start study CTA forwards the currently selected mode
    const startBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('开始加练')
    );
    expect(startBtn).toBeTruthy();
    await act(async () => {
      startBtn!.click();
    });
    expect(startedModes).toEqual([{ deckId: null, mode: 'cram' }]);

    await act(async () => {
      tabs[4].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(glider!.style.transform).toBe('translate3d(4px, 4px, 0)');
  });

  it('exports a 100% self-contained SKILL.md with full Markdown & TSV import specs and valid embedded sample', async () => {
    let exportedSkillContent = '';
    let exportedDefaultName = '';

    const mockApi: Partial<DMplanDesktopAPI> = {
      exportFile: async (opts) => {
        exportedDefaultName = opts.defaultName ?? '';
        exportedSkillContent = opts.content;
        return { canceled: false, filePath: 'C:/tmp/SKILL.md' };
      },
    };
    window.dmplanAPI = mockApi as DMplanDesktopAPI;

    await act(async () => {
      root.render(
        <AgentOrganizePanel
          onLoadSampleToImport={() => {}}
          onGoToImport={() => {}}
        />
      );
    });

    const exportBtn = container.querySelector<HTMLButtonElement>('[data-testid="agent-export-skill-btn"]');
    expect(exportBtn).toBeTruthy();
    await act(async () => {
      exportBtn!.click();
    });

    expect(exportedDefaultName).toBe('SKILL.md');
    expect(exportedSkillContent).toContain('name: dmplan-card-maker');
    // Must not depend on external relative files when handed standalone to an Agent
    expect(exportedSkillContent).not.toContain('./references/');
    expect(exportedSkillContent).not.toContain('./examples/');
    // Must embed complete Markdown parser rules, exact concept regex, KaTeX/cloze syntax, and TSV 4-col spec
    expect(exportedSkillContent).toContain('parseMarkdownToStudyPack');
    expect(exportedSkillContent).toContain('/^[-*]\\s+\\*\\*([^*]{2,40})\\*\\*');
    expect(exportedSkillContent).toContain('{{c1::标准答案::简短提示词}}');
    expect(exportedSkillContent).toContain('#front\tback\ttags\tmnemonic');
    expect(exportedSkillContent).toContain('<br/>');

    // Extract the embedded golden Markdown sample block and verify it parses into 8 valid cards & 3-level tree
    const sampleBlocks = Array.from(
      exportedSkillContent.matchAll(
        /```markdown\r?\n((?:---\r?\n[\s\S]*?\r?\n---\r?\n)?# 强化学习核心定理速查[\s\S]*?)```/g
      )
    );
    expect(sampleBlocks.length).toBe(1);
    const parsed = parseMarkdownToStudyPack({
      markdown: sampleBlocks[0][1],
      deckId: 'deck_test',
    });
    expect(parsed.document.title).toBe('强化学习核心定理速查');
    expect(parsed.generatedCards.filter((c) => c.cardType === 'passage').length).toBe(2);
    expect(parsed.generatedCards.filter((c) => c.cardType === 'cloze').length).toBe(6);

    const planned = planHierarchicalImport({
      items: [{ fileName: 'sample.md', content: sampleBlocks[0][1], mode: 'markdown' }],
      existingDecks: [],
      mountParentId: null,
      hierarchical: true,
    });
    expect(planned.deckSummaries.map((d) => `${d.depth}:${d.name}`)).toEqual([
      '0:人工智能与强化学习',
      '1:强化学习核心定理速查',
      '2:1.1 马尔可夫决策过程（MDP）基础',
      '2:1.2 贝尔曼最优方程与收敛保证',
    ]);

    // Preview dialog displays the unified self-contained SKILL.md label
    const previewBtn = container.querySelector<HTMLButtonElement>('[data-testid="agent-preview-skill-btn"]');
    expect(previewBtn).toBeTruthy();
    await act(async () => {
      previewBtn!.click();
    });
    expect(document.body.textContent).toContain('SKILL.md（含完整导入规范）');
  });

  it('supports dragging decks to form sub-chapters (with cycle protection) and batch-moving checked cards to other decks', async () => {
    const nowIso = new Date('2026-12-04T12:00:00Z').toISOString();
    const initialDb = createEmptyDatabase();
    initialDb.decks = [
      {
        id: 'd_ch1',
        name: '操作系统·第1章 操作系统概述',
        parentId: null,
        description: '第1章',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_os',
        name: '操作系统',
        parentId: null,
        description: '课程总目录',
        icon: 'Layers',
        accentColor: '#3B82F6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_sec11',
        name: '1.1 基本概念与接口',
        parentId: null,
        description: '子节',
        icon: 'Layers',
        accentColor: '#8B5CF6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    initialDb.cards = ['c_1', 'c_2', 'c_3'].map((id, i) => ({
      id,
      deckId: 'd_ch1',
      cardType: 'cloze',
      title: `概念卡 ${i + 1}`,
      front: `题目 {{c1::答案 ${i + 1}}}`,
      back: '解析',
      tags: ['OS'],
      createdAt: nowIso,
      updatedAt: nowIso,
      fsrs: createInitialFSRSState(new Date('2026-12-04T12:00:00Z')),
    }));

    const Harness: React.FC = () => {
      const [dbState, setDbState] = React.useState(initialDb);
      const [selId, setSelId] = React.useState<string | null>('d_ch1');
      return (
        <DecksView
          db={dbState}
          selectedDeckId={selId}
          onSelectDeck={setSelId}
          onStartSession={() => {}}
          onCreateDeck={() => {}}
          onUpdateDeck={(id, patch) =>
            setDbState((prev) => ({
              ...prev,
              decks: prev.decks.map((d) => (d.id === id ? { ...d, ...patch } : d)),
            }))
          }
          onReparentDeck={(id, parentId) => {
            if (!canReparentDeck(dbState.decks, id, parentId)) return;
            setDbState((prev) => ({
              ...prev,
              decks: prev.decks.map((d) => (d.id === id ? { ...d, parentId } : d)),
            }));
          }}
          onMoveCards={(cardIds, targetDeckId) => {
            const set = new Set(cardIds);
            setDbState((prev) => ({
              ...prev,
              cards: prev.cards.map((c) =>
                set.has(c.id) ? { ...c, deckId: targetDeckId } : c
              ),
            }));
          }}
          onDeleteDeck={() => {}}
          onEditCard={() => {}}
          onNewCard={() => {}}
          onToggleStarCard={() => {}}
          onToggleMasterCard={() => {}}
          onToggleSuspendCard={() => {}}
          onDeleteCard={() => {}}
          onExportDeck={() => {}}
        />
      );
    };

    await act(async () => {
      root.render(<Harness />);
    });

    const fireDragDrop = async (srcEl: Element, dstEl: Element) => {
      const store = new Map<string, string>();
      const dataTransfer = {
        effectAllowed: 'all',
        dropEffect: 'move',
        setData: (k: string, v: string) => store.set(k, v),
        getData: (k: string) => store.get(k) || '',
      };
      await act(async () => {
        const startEv = new Event('dragstart', { bubbles: true, cancelable: true });
        Object.defineProperty(startEv, 'dataTransfer', { value: dataTransfer });
        srcEl.dispatchEvent(startEv);
      });
      await act(async () => {
        const overEv = new Event('dragover', { bubbles: true, cancelable: true });
        Object.defineProperty(overEv, 'dataTransfer', { value: dataTransfer });
        dstEl.dispatchEvent(overEv);
      });
      await act(async () => {
        const dropEv = new Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(dropEv, 'dataTransfer', { value: dataTransfer });
        dstEl.dispatchEvent(dropEv);
      });
    };

    // 1. Drag d_ch1 onto d_os -> d_ch1 becomes a child chapter under d_os, and d_os aggregates 3 cards
    const ch1Node = container.querySelector('[data-testid="deck-tree-node-d_ch1"]')!;
    const osNode = container.querySelector('[data-testid="deck-tree-node-d_os"]')!;
    expect(ch1Node).toBeTruthy();
    expect(osNode).toBeTruthy();

    await fireDragDrop(ch1Node, osNode);

    const updatedCh1Node = container.querySelector<HTMLElement>(
      '[data-testid="deck-tree-node-d_ch1"]'
    )!;
    expect(updatedCh1Node.style.paddingLeft).toBe('22px');
    expect(container.querySelector('[data-testid="deck-tree-collapse-d_os"]')).toBeTruthy();
    expect(
      container.querySelector('[data-testid="deck-tree-node-d_os"]')?.textContent
    ).toContain('3');

    // 2. Cycle prevention: dragging parent d_os onto its own child d_ch1 must be rejected
    await fireDragDrop(
      container.querySelector('[data-testid="deck-tree-node-d_os"]')!,
      container.querySelector('[data-testid="deck-tree-node-d_ch1"]')!
    );
    expect(
      container.querySelector<HTMLElement>('[data-testid="deck-tree-node-d_os"]')!.style
        .paddingLeft
    ).toBe('');

    // Also nest d_sec11 under d_ch1 to form a 3-level hierarchy: 操作系统 -> 第1章 -> 1.1 基本概念
    await fireDragDrop(
      container.querySelector('[data-testid="deck-tree-node-d_sec11"]')!,
      container.querySelector('[data-testid="deck-tree-node-d_ch1"]')!
    );
    expect(
      container.querySelector<HTMLElement>('[data-testid="deck-tree-node-d_sec11"]')!.style
        .paddingLeft
    ).toBe('36px');

    // 3. Batch-select cards via checkbox + Shift-click and move 2 cards into sub-chapter d_sec11
    const cb0 = container.querySelector<HTMLButtonElement>('[data-testid="card-checkbox-c_1"]')!;
    const cb1 = container.querySelector<HTMLButtonElement>('[data-testid="card-checkbox-c_2"]')!;
    expect(cb0).toBeTruthy();
    await act(async () => {
      cb0.click();
    });
    expect(container.querySelector('[data-testid="batch-move-bar"]')).toBeTruthy();

    await act(async () => {
      cb1.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    });
    expect(container.querySelector('[data-testid="batch-move-bar"]')?.textContent).toContain(
      '已勾选 2 张'
    );

    // Smart default target selects first child of selectedDeckId ('d_ch1'), which is 'd_sec11'!
    const targetSelect = container.querySelector<HTMLSelectElement>(
      '[data-testid="batch-move-target-select"]'
    )!;
    expect(targetSelect.value).toBe('d_sec11');

    const submitMoveBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="batch-move-submit-btn"]'
    )!;
    await act(async () => {
      submitMoveBtn.click();
    });

    // Selection clears, d_sec11 now holds 2 cards, while d_ch1 (including child d_sec11) still aggregates 3!
    expect(container.querySelector('[data-testid="batch-move-bar"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="deck-tree-node-d_sec11"]')?.textContent
    ).toContain('2');
    expect(
      container.querySelector('[data-testid="deck-tree-node-d_ch1"]')?.textContent
    ).toContain('3');

    // 4. Dragging child deck back to root ("全部牌组汇总") promotes it to top-level
    const rootNode = container.querySelector('[data-testid="deck-tree-root"]')!;
    await fireDragDrop(
      container.querySelector('[data-testid="deck-tree-node-d_sec11"]')!,
      rootNode
    );
    expect(
      container.querySelector<HTMLElement>('[data-testid="deck-tree-node-d_sec11"]')!.style
        .paddingLeft
    ).toBe('');
    expect(
      container.querySelector('[data-testid="deck-tree-node-d_ch1"]')?.textContent
    ).toContain('1');
  });

  it('prioritizes sub-chapters in the right panel before drilling into cards, and supports right-click deck edit & delete', async () => {
    const nowIso = new Date('2026-12-04T12:00:00Z').toISOString();
    const initialDb = createEmptyDatabase();
    initialDb.decks = [
      {
        id: 'd_os',
        name: '操作系统',
        parentId: null,
        description: '课程总目录',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_ch1',
        name: '操作系统·第1章 操作系统概述',
        parentId: 'd_os',
        description: '第1章',
        icon: 'Layers',
        accentColor: '#3B82F6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_sec11',
        name: '操作系统1.1',
        parentId: 'd_ch1',
        description: '1.1 节',
        icon: 'Layers',
        accentColor: '#8B5CF6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_sec12',
        name: '操作系统1.2',
        parentId: 'd_ch1',
        description: '1.2 节',
        icon: 'Layers',
        accentColor: '#F59E0B',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    initialDb.cards = [
      {
        id: 'c_sec11_1',
        deckId: 'd_sec11',
        cardType: 'cloze',
        title: '1.1 系统调用概念卡',
        front: '题目 {{c1::系统调用}}',
        back: '解析',
        tags: ['OS'],
        createdAt: nowIso,
        updatedAt: nowIso,
        fsrs: createInitialFSRSState(new Date('2026-12-04T12:00:00Z')),
      },
    ];

    const Harness: React.FC = () => {
      const [dbState, setDbState] = React.useState(initialDb);
      const [selId, setSelId] = React.useState<string | null>('d_os');
      return (
        <DecksView
          db={dbState}
          selectedDeckId={selId}
          onSelectDeck={setSelId}
          onStartSession={() => {}}
          onCreateDeck={() => {}}
          onUpdateDeck={(id, patch) =>
            setDbState((prev) => ({
              ...prev,
              decks: prev.decks.map((d) => (d.id === id ? { ...d, ...patch } : d)),
            }))
          }
          onReparentDeck={(id, parentId) =>
            setDbState((prev) => ({
              ...prev,
              decks: prev.decks.map((d) => (d.id === id ? { ...d, parentId } : d)),
            }))
          }
          onMoveCards={() => {}}
          onDeleteDeck={(id) => {
            const target = dbState.decks.find((d) => d.id === id);
            setDbState((prev) => ({
              ...prev,
              decks: prev.decks.filter((d) => d.id !== id),
              cards: prev.cards.filter((c) => c.deckId !== id),
            }));
            setSelId((cur) => (cur === id ? (target?.parentId ?? null) : cur));
          }}
          onEditCard={() => {}}
          onNewCard={() => {}}
          onToggleStarCard={() => {}}
          onToggleMasterCard={() => {}}
          onToggleSuspendCard={() => {}}
          onDeleteCard={() => {}}
          onExportDeck={() => {}}
        />
      );
    };

    await act(async () => {
      root.render(<Harness />);
    });

    // 1. On root folder 'd_os' (has child d_ch1, 0 direct cards): shows sub-chapter d_ch1 ONLY, NOT c_sec11_1!
    expect(container.querySelector('[data-testid="subchapters-panel"]')).toBeTruthy();
    const ch1SubCard = container.querySelector<HTMLElement>(
      '[data-testid="subchapter-card-d_ch1"]'
    )!;
    expect(ch1SubCard).toBeTruthy();
    expect(container.textContent).not.toContain('1.1 系统调用概念卡');

    // 2. Click sub-chapter card d_ch1 -> drills into d_ch1, shows d_sec11 & d_sec12 sub-chapters, still hides d_sec11's cards
    await act(async () => {
      ch1SubCard.click();
    });
    expect(container.querySelector('[data-testid="subchapter-card-d_sec11"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="subchapter-card-d_sec12"]')).toBeTruthy();
    expect(container.textContent).not.toContain('1.1 系统调用概念卡');

    // 3. Click into leaf sub-chapter d_sec11 -> now displays d_sec11's cards!
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="subchapter-card-d_sec11"]')!.click();
    });
    expect(container.querySelector('[data-testid="subchapters-panel"]')).toBeNull();
    expect(container.textContent).toContain('1.1 系统调用概念卡');

    // Click '返回上级' -> returns to d_ch1
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="deck-back-parent-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="subchapter-card-d_sec12"]')).toBeTruthy();

    // 4. Right-click deck node d_sec12 -> edit name via context menu
    const sec12TreeNode = container.querySelector<HTMLElement>(
      '[data-testid="deck-tree-node-d_sec12"]'
    )!;
    await act(async () => {
      sec12TreeNode.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, clientX: 180, clientY: 220 })
      );
    });
    expect(document.body.querySelector('[data-testid="deck-context-menu"]')).toBeTruthy();

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="ctx-edit-deck"]')!.click();
    });
    const editInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="deck-edit-name-input"]'
    )!;
    expect(editInput.value).toBe('操作系统1.2');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(editInput, '1.2 操作系统的发展历程');
      editInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="deck-edit-save-btn"]')!.click();
    });
    expect(
      container.querySelector('[data-testid="subchapter-card-d_sec12"]')?.textContent
    ).toContain('1.2 操作系统的发展历程');

    // 5. Right-click sub-chapter card d_sec12 -> delete deck via confirmation dialog
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="subchapter-card-d_sec12"]')!
        .dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, clientX: 420, clientY: 300 })
        );
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="ctx-delete-deck"]')!.click();
    });
    expect(
      document.body.querySelector('[data-testid="delete-deck-confirm-dialog"]')
    ).toBeTruthy();
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="confirm-delete-deck-btn"]')!
        .click();
    });
    expect(container.querySelector('[data-testid="subchapter-card-d_sec12"]')).toBeNull();
    expect(container.querySelector('[data-testid="deck-tree-node-d_sec12"]')).toBeNull();
  });

  it('imports multiple chapter Markdown files into a merged deck hierarchy and supports leaf-chapter overwrite', async () => {
    const emptyDb = createEmptyDatabase();
    let pickFilesPayload: Array<{ name: string; path: string; content: string }> = [
      {
        name: '02-第2章.md',
        path: 'C:/notes/02-第2章.md',
        content: [
          '---',
          'deck: 操作系统 / 第2章 进程管理',
          '---',
          '# 第2章 进程管理',
          '',
          '## 2.1 进程概念',
          '',
          '进程是资源分配的基本单位，由程序段、数据段和进程控制块三部分组成进程实体。',
          '',
          '- **PCB**：进程存在的唯一标志。',
        ].join('\n'),
      },
      {
        name: '01-第1章.md',
        path: 'C:/notes/01-第1章.md',
        content: [
          '---',
          'deck: 操作系统 / 第1章 操作系统概述',
          '---',
          '# 第1章 操作系统概述',
          '',
          '## 1.1 基本概念与接口',
          '',
          '操作系统管理软硬件资源，为上层用户和应用程序提供命令接口与系统调用程序接口。',
          '',
          '- **系统调用**：用户态请求内核态服务的唯一入口。',
          '',
          '## 1.2 发展与分类',
          '',
          '批处理系统追求高吞吐量，分时系统追求交互式快速响应时间，实时系统则严格保证任务在截止期限前可靠完成。',
        ].join('\n'),
      },
    ];

    window.dmplanAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.0.4',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => JSON.stringify(emptyDb)),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async () => ({ canceled: true })),
      importFile: vi.fn(async () => ({ canceled: false, files: pickFilesPayload })),
    };

    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    // Open Importer from TodayHub CTA ("导入笔记")
    const openImpBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('导入笔记')
    )!;
    await act(async () => {
      openImpBtn.click();
    });

    const pickLocalBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('选择本地文件')
    )!;
    await act(async () => {
      pickLocalBtn.click();
      await Promise.resolve();
    });

    // Verify natural filename sort (01 before 02) & live tree preview
    expect(container.querySelector('[data-testid="multi-file-queue-banner"]')?.textContent).toContain(
      '共 2 个文件'
    );
    expect(container.querySelector('[data-testid="import-tree-preview"]')?.textContent).toContain(
      '新建 6 个章节目录'
    );
    expect(container.querySelector('[data-testid="import-preview-node-操作系统"]')).toBeTruthy();
    expect(
      container.querySelector('[data-testid="import-preview-node-1.1 基本概念与接口"]')
    ).toBeTruthy();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="confirm-import-btn"]')!.click();
    });

    // Lands in DecksView focused on Chapter 1, showing its 2 sub-chapters (1.1 & 1.2)!
    expect(container.querySelector('[data-testid="subchapters-panel"]')?.textContent).toContain(
      '1.1 基本概念与接口'
    );
    expect(container.querySelector('[data-testid="subchapters-panel"]')?.textContent).toContain(
      '1.2 发展与分类'
    );

    // Re-import an updated 1.1 with "覆盖同名叶子小节中的旧卡片" enabled -> replaces 1.1's 2 cards with 1 new card while keeping 1.2 intact!
    const editorNav = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.dmplan-nav-btn')
    ).find((b) => b.textContent?.includes('制卡与导入'))!;
    await act(async () => {
      editorNav.click();
    });
    const importSubTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '批量导入'
    )!;
    await act(async () => {
      importSubTab.click();
    });

    pickFilesPayload = [
      {
        name: '01-1.1-patch.md',
        path: 'C:/notes/01-1.1-patch.md',
        content: [
          '---',
          'deck: 操作系统 / 第1章 操作系统概述',
          '---',
          '# 第1章 操作系统概述',
          '',
          '## 1.1 基本概念与接口',
          '',
          '### 专项挖空：新版替换题',
          '',
          '重写后的唯一核心考点：{{c1::特权指令只能在核心态执行}}。',
        ].join('\n'),
      },
    ];

    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent?.includes('选择本地文件'))!
        .click();
      await Promise.resolve();
    });

    const overwriteCheckbox = container.querySelector<HTMLButtonElement>(
      '[data-testid="import-overwrite-leaf-checkbox"]'
    )!;
    await act(async () => {
      overwriteCheckbox.click();
    });
    expect(container.querySelector('[data-testid="import-tree-preview"]')?.textContent).toContain(
      '覆盖本节旧卡'
    );

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="confirm-import-btn"]')!.click();
    });

    // Now Chapter 1 has 1 card in 1.1 (overwritten from 2 -> 1) + 1 card in 1.2 = 2 cards total!
    expect(container.querySelector('[data-testid="subchapters-panel"]')?.textContent).toContain(
      '1 张卡片'
    );
    // Drill into 1.1 and verify old card is gone and new card is present
    const subCards = Array.from(
      container.querySelectorAll<HTMLElement>('[data-testid^="subchapter-card-"]')
    );
    const sec11Sub = subCards.find((el) => el.textContent?.includes('1.1 基本概念与接口'))!;
    await act(async () => {
      sec11Sub.click();
    });
    expect(container.textContent).toContain('专项挖空：新版替换题');
    expect(container.textContent).not.toContain('系统调用');
  });

  it('supports collapsing and expanding both the Sidebar quick deck tree section and individual parent decks', async () => {
    const nowIso = new Date('2026-12-05T00:00:00Z').toISOString();
    const db = createEmptyDatabase();
    db.decks = [
      {
        id: 'd_os',
        name: '操作系统',
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_ch1',
        name: '操作系统·第1章',
        parentId: 'd_os',
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_sec11',
        name: '操作系统1.1',
        parentId: 'd_ch1',
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    await act(async () => {
      root.render(
        <Sidebar
          db={db}
          activeTab="decks"
          selectedDeckId="d_os"
          streak={{
            currentStreak: 1,
            longestStreak: 1,
            totalActiveDays: 1,
            todayCards: 0,
            todayMinutes: 0,
          }}
          onSelectTab={() => {}}
          onSelectDeck={() => {}}
          onToggleTheme={() => {}}
        />
      );
    });

    const sectionToggle = container.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-deck-tree-toggle"]'
    )!;
    const sectionBody = container.querySelector<HTMLElement>(
      '[data-testid="sidebar-deck-tree-body"]'
    )!;

    // 0. By default on launch, the entire "快捷牌组树" section starts collapsed!
    expect(sectionToggle.getAttribute('aria-expanded')).toBe('false');
    expect(sectionBody.className).toContain('grid-rows-[0fr]');
    expect(sectionToggle.textContent).toContain('(1)');

    // 1. Expand "快捷牌组树" -> parent subtrees (d_os & d_ch1) ALSO start collapsed by default!
    await act(async () => {
      sectionToggle.click();
    });
    expect(sectionToggle.getAttribute('aria-expanded')).toBe('true');
    expect(sectionBody.className).toContain('grid-rows-[1fr]');

    const collapseAllBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-deck-collapse-all-btn"]'
    )!;
    const osCollapseBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-deck-collapse-d_os"]'
    )!;
    const ch1CollapseBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-deck-collapse-d_ch1"]'
    )!;
    const ch1Children = container.querySelector<HTMLElement>(
      '[data-testid="sidebar-deck-children-d_ch1"]'
    )!;

    expect(osCollapseBtn.getAttribute('aria-expanded')).toBe('false');
    expect(ch1CollapseBtn.getAttribute('aria-expanded')).toBe('false');
    expect(ch1Children.className).toContain('grid-rows-[0fr]');

    // 2. Click expand-all / collapse-all button -> expands all subtrees (d_os + d_ch1), then collapses all on second click
    await act(async () => {
      collapseAllBtn.click();
    });
    expect(osCollapseBtn.getAttribute('aria-expanded')).toBe('true');
    expect(ch1CollapseBtn.getAttribute('aria-expanded')).toBe('true');
    expect(ch1Children.className).toContain('grid-rows-[1fr]');

    // Collapse single parent node d_ch1 -> hides d_sec11 smoothly
    await act(async () => {
      ch1CollapseBtn.click();
    });
    expect(ch1CollapseBtn.getAttribute('aria-expanded')).toBe('false');
    expect(ch1Children.className).toContain('grid-rows-[0fr]');

    await act(async () => {
      collapseAllBtn.click();
    });
    expect(osCollapseBtn.getAttribute('aria-expanded')).toBe('false');

    // 3. Collapse the entire "快捷牌组树" section back
    await act(async () => {
      sectionToggle.click();
    });
    expect(sectionToggle.getAttribute('aria-expanded')).toBe('false');
    expect(sectionBody.className).toContain('grid-rows-[0fr]');
  });

  it('filters plan list strictly to the active calendar day, animates completion strikethrough, and switches days cleanly', async () => {
    const now = new Date();
    const todayKey = toLocalDateKey(now);
    const tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tomorrowKey = toLocalDateKey(tomorrowDate);

    const initialDb = createEmptyDatabase();
    initialDb.tasks = [
      {
        id: 't_anim_1',
        title: '当天高优任务',
        dueDate: todayKey,
        priority: 'high',
        completed: false,
        estimatedMinutes: 25,
        createdAt: '2026-12-05T00:00:00Z',
      },
      {
        id: 't_anim_2',
        title: '明日待办任务',
        dueDate: tomorrowKey,
        priority: 'medium',
        completed: false,
        estimatedMinutes: 30,
        createdAt: '2026-12-05T00:00:00Z',
      },
    ];

    const Harness: React.FC = () => {
      const [dbState, setDbState] = React.useState(initialDb);
      return (
        <PlannerFocusView
          db={dbState}
          onAddTask={(task) =>
            setDbState((prev) => ({
              ...prev,
              tasks: [
                ...prev.tasks,
                { ...task, id: `t_${prev.tasks.length + 1}`, createdAt: '2026-12-05T01:00:00Z' },
              ],
            }))
          }
          onToggleTask={(taskId) =>
            setDbState((prev) => ({
              ...prev,
              tasks: prev.tasks.map((t) =>
                t.id === taskId ? { ...t, completed: !t.completed } : t
              ),
            }))
          }
          onDeleteTask={() => {}}
          onPostponeAllDue={() => {}}
        />
      );
    };

    await act(async () => {
      root.render(<Harness />);
    });

    // 1. Initially on todayKey: shows ONLY today's task, NOT tomorrow's task!
    expect(container.textContent).toContain('当天高优任务');
    expect(container.textContent).not.toContain('明日待办任务');

    // 2. Verify animated strikethrough sweep line & check-pop on today's task completion
    const firstRow = container.querySelector<HTMLElement>('[data-task-flip-id="t_anim_1"]')!;
    const strikeBefore = firstRow.querySelector<HTMLElement>(
      '[data-testid="task-strikethrough-line"]'
    )!;
    expect(strikeBefore.className).toContain('scale-x-0');

    await act(async () => {
      firstRow.querySelector('button')!.click();
    });

    const toggledRow = container.querySelector<HTMLElement>('[data-task-flip-id="t_anim_1"]')!;
    expect(toggledRow.getAttribute('data-completed')).toBe('true');
    expect(
      toggledRow.querySelector('[data-testid="task-strikethrough-line"]')!.className
    ).toContain('scale-x-100');
    expect(
      toggledRow.querySelector('[data-testid="task-check-icon"]')!.className
    ).toContain('task-check-pop');

    // 3. Switch calendar to "明天" -> hides today's task and shows ONLY tomorrow's task!
    const dateTrigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="planner-due-date-trigger"]'
    )!;
    await act(async () => {
      dateTrigger.click();
    });

    const popover = document.body.querySelector<HTMLElement>(
      '[data-testid="planner-calendar-popover"]'
    )!;
    expect(popover).toBeTruthy();
    expect(popover.querySelectorAll('[data-testid="calendar-days-grid"] button').length).toBe(42);

    await act(async () => {
      popover.querySelector<HTMLButtonElement>('[data-testid="calendar-quick-明天"]')!.click();
    });
    expect(document.body.querySelector('[data-testid="planner-calendar-popover"]')).toBeNull();
    expect(container.textContent).not.toContain('当天高优任务');
    expect(container.textContent).toContain('明日待办任务');

    // 4. Switch to next month's 15th (empty day) -> shows day-specific empty state, then click "回到今天"
    await act(async () => {
      dateTrigger.click();
    });
    const popover2 = document.body.querySelector<HTMLElement>(
      '[data-testid="planner-calendar-popover"]'
    )!;
    await act(async () => {
      popover2.querySelector<HTMLButtonElement>('[data-testid="calendar-next-month"]')!.click();
    });
    const fifteenthBtn = Array.from(
      popover2.querySelectorAll<HTMLButtonElement>('[data-testid="calendar-days-grid"] button')
    ).find((b) => b.textContent === '15')!;
    const pickedDateKey = fifteenthBtn.getAttribute('data-date-key')!;
    await act(async () => {
      fifteenthBtn.click();
    });
    expect(container.textContent).toContain(`${pickedDateKey} 当天暂无学习计划`);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="planner-back-today-btn"]')!.click();
    });
    expect(container.textContent).toContain('当天高优任务');
    expect(container.textContent).not.toContain('明日待办任务');
  });

  it('keeps Tutorial STEP 01 layout frame stable, reveals STEP 02 answer on Space without scrolling, and starts STEP 03 at phase ①', async () => {
    await act(async () => {
      root.render(<TutorialView onNavigate={() => {}} onStartStudy={() => {}} />);
    });

    // 1. STEP 01: Outer card pool container stays mounted & locked at uniform height across deck switches
    const gridEl = container.querySelector<HTMLElement>(
      '[data-testid="tutorial-step1-diagram-grid"]'
    )!;
    const poolBefore = container.querySelector<HTMLElement>(
      '[data-testid="tutorial-step1-card-pool"]'
    )!;
    expect(gridEl.className).toContain('sm:h-[316px]');
    expect(poolBefore.textContent).toContain('共 4 张');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-demo-deck="child-mdp"]')!.click();
    });
    const poolAfterChild = container.querySelector<HTMLElement>(
      '[data-testid="tutorial-step1-card-pool"]'
    )!;
    expect(poolAfterChild).toBe(poolBefore);
    expect(poolAfterChild.textContent).toContain('共 2 张');

    // 2. STEP 02: Space key prevents default page scroll and toggles flashcard answer reveal
    const step2Btn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('STEP 02')
    )!;
    await act(async () => {
      step2Btn.click();
    });
    expect(container.textContent).not.toContain(
      '背面解析：未来状态的概率分布仅取决于当前状态与当前动作'
    );

    let spaceEvent!: KeyboardEvent;
    await act(async () => {
      spaceEvent = new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(spaceEvent);
    });
    expect(spaceEvent.defaultPrevented).toBe(true);
    expect(container.textContent).toContain(
      '背面解析：未来状态的概率分布仅取决于当前状态与当前动作'
    );

    // 3. STEP 03: Opens initially at ① 原始笔记输入 (phase 0) instead of phase 1
    const step3Btn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('STEP 03')
    )!;
    await act(async () => {
      step3Btn.click();
    });
    const phase0Btn = container.querySelector<HTMLButtonElement>(
      '[data-testid="tutorial-step3-phase-0"]'
    )!;
    expect(phase0Btn.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('编辑态源码');
    expect(container.textContent).toContain('{{c1::50%::关键数值}}');
  });

  it('supports ReaderStudio bookshelf folders with smooth accordion animation, folder/book search, and instant dual-layer mode switching', async () => {
    const nowIso = '2026-12-06T06:00:00Z';
    const initialDb = createEmptyDatabase();
    initialDb.decks = [
      {
        id: 'd_os',
        name: '操作系统',
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_rl',
        name: '强化学习',
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#3B82F6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    initialDb.documents = [
      {
        id: 'doc_os1',
        title: '第1章 操作系统概述',
        deckId: 'd_os',
        markdown: '# 第1章 操作系统概述\n\n## 1.1 基本概念\n\n操作系统管理硬件与软件资源。\n\n## 1.2 系统调用\n\n用户态进入核心态的受控入口。',
        sections: [
          {
            id: 's_os1_1',
            heading: '1.1 基本概念',
            level: 2,
            content: '操作系统管理硬件与软件资源。',
            completed: false,
            highlights: [],
          },
          {
            id: 's_os1_2',
            heading: '1.2 系统调用',
            level: 2,
            content: '用户态进入核心态的受控入口。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 's_os1_1',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'doc_os2',
        title: '第2章 进程与线程管理',
        deckId: 'd_os',
        markdown: '# 第2章 进程与线程管理\n\n## 2.1 PCB 结构体\n\nPCB 是进程存在的唯一标志。',
        sections: [
          {
            id: 's_os2_1',
            heading: '2.1 PCB 结构体',
            level: 2,
            content: 'PCB 是进程存在的唯一标志。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 's_os2_1',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'doc_rl1',
        title: '贝尔曼最优方程推导讲义',
        deckId: 'd_rl',
        folderId: 'preset_rl_folder',
        markdown: '# 贝尔曼最优方程推导讲义\n\n## 压缩映射定理\n\n算子满足 γ 收缩性质。',
        sections: [
          {
            id: 's_rl1_1',
            heading: '压缩映射定理',
            level: 2,
            content: '算子满足 γ 收缩性质。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 's_rl1_1',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    initialDb.readerFolders = [
      {
        id: 'preset_rl_folder',
        name: '强化学习讲义集',
        createdAt: nowIso,
      },
    ];

    await act(async () => {
      root.render(
        <ReaderStudio
          db={initialDb}
          onToggleSectionDone={() => {}}
          onAddHighlightCard={() => {}}
          onDeleteDocument={() => {}}
          onOpenMarkdownImporter={() => {}}
          onStartPassageSession={() => {}}
        />
      );
    });

    // 0. Pre-existing folders start collapsed by default on first entry into ReaderStudio!
    const presetToggle = container.querySelector<HTMLButtonElement>(
      '[data-testid="reader-folder-toggle-preset_rl_folder"]'
    )!;
    const presetBody = container.querySelector<HTMLElement>(
      '[data-testid="reader-folder-body-preset_rl_folder"]'
    )!;
    expect(presetToggle.getAttribute('aria-expanded')).toBe('false');
    expect(presetBody.getAttribute('data-expanded')).toBe('false');
    expect(presetBody.className).toContain('grid-rows-[0fr]');

    // 1. Create folder "操作系统专卷" and move doc_os1 + doc_os2 into it
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-new-folder-btn"]')!.click();
    });
    const folderInput = container.querySelector<HTMLInputElement>(
      '[data-testid="reader-new-folder-input"]'
    )!;
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      inputSetter?.call(folderInput, '操作系统专卷');
      folderInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-new-folder-submit"]')!.click();
    });

    const folderEl = container.querySelector<HTMLElement>('[data-testid^="reader-folder-rf_"]')!;
    expect(folderEl).toBeTruthy();
    const folderId = folderEl.getAttribute('data-testid')!.replace('reader-folder-', '');

    // Move doc_os1 & doc_os2 into the new folder via quick move panel
    for (const docId of ['doc_os1', 'doc_os2']) {
      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(`[data-testid="reader-move-doc-btn-${docId}"]`)!
          .click();
      });
      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(
            `[data-testid="reader-move-target-${docId}-${folderId}"]`
          )!
          .click();
      });
    }

    const folderBody = container.querySelector<HTMLElement>(
      `[data-testid="reader-folder-body-${folderId}"]`
    )!;
    expect(folderBody.getAttribute('data-expanded')).toBe('true');
    expect(folderBody.className).toContain('grid-rows-[1fr]');
    expect(folderBody.textContent).toContain('第1章 操作系统概述');
    expect(folderBody.textContent).toContain('第2章 进程与线程管理');

    // 2. Smooth accordion collapse -> grid-rows-[0fr] opacity-0
    const folderToggle = container.querySelector<HTMLButtonElement>(
      `[data-testid="reader-folder-toggle-${folderId}"]`
    )!;
    await act(async () => {
      folderToggle.click();
    });
    expect(folderBody.getAttribute('data-expanded')).toBe('false');
    expect(folderBody.className).toContain('grid-rows-[0fr]');

    // 3. Search by folder name ("操作系统专卷") -> auto-expands matching folder & hides unrelated unfiled doc
    const searchInput = container.querySelector<HTMLInputElement>(
      '[data-testid="reader-shelf-search-input"]'
    )!;
    await act(async () => {
      inputSetter?.call(searchInput, '操作系统专卷');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(folderBody.getAttribute('data-expanded')).toBe('true');
    expect(folderBody.textContent).toContain('第1章 操作系统概述');
    expect(folderBody.textContent).toContain('第2章 进程与线程管理');
    expect(
      container.querySelector('[data-testid="reader-bookshelf-list"]')!.textContent
    ).not.toContain('贝尔曼最优方程推导讲义');

    // Search by book title ("进程与线程") -> shows parent folder with only the matching book
    await act(async () => {
      inputSetter?.call(searchInput, '进程与线程');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(folderBody.textContent).toContain('第2章 进程与线程管理');
    expect(folderBody.textContent).not.toContain('第1章 操作系统概述');

    // Clear search -> restores collapsed folder state and unfiled books
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-shelf-search-clear"]')!.click();
    });
    expect(folderBody.getAttribute('data-expanded')).toBe('false');
    expect(
      container.querySelector('[data-testid="reader-bookshelf-list"]')!.textContent
    ).toContain('贝尔曼最优方程推导讲义');

    // 4. Instant dual-layer switch between 分章节专注精读 <-> 全文通览模式 without remounting DOM panes
    const toggleWholeBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="reader-toggle-whole-doc-btn"]'
    )!;
    await act(async () => {
      toggleWholeBtn.click();
    });
    const sectionPane = container.querySelector<HTMLElement>('[data-testid="reader-section-pane"]')!;
    const wholePane = container.querySelector<HTMLElement>('[data-testid="reader-whole-doc-pane"]')!;
    expect(sectionPane.hidden).toBe(true);
    expect(wholePane.hidden).toBe(false);
    expect(wholePane.textContent).toContain('1.1 基本概念');
    expect(wholePane.textContent).toContain('1.2 系统调用');

    // Toggle back to section view -> keeps exact same wholePane DOM node warm in memory!
    await act(async () => {
      toggleWholeBtn.click();
    });
    expect(sectionPane.hidden).toBe(false);
    expect(wholePane.hidden).toBe(true);
    expect(container.querySelector('[data-testid="reader-whole-doc-pane"]')).toBe(wholePane);
  });

  it('only mounts a large whole book on demand and releases it on return to section view', async () => {
    vi.useFakeTimers();
    const db = createSeedDatabase();
    db.documents[0].markdown = '全文结尾'.repeat(20_000);
    await act(async () => {
      root.render(
        <ReaderStudio
          db={db}
          onToggleSectionDone={() => {}}
          onAddHighlightCard={() => {}}
          onDeleteDocument={() => {}}
          onOpenMarkdownImporter={() => {}}
          onStartPassageSession={() => {}}
        />
      );
    });
    const pane = () => container.querySelector('[data-testid="reader-whole-doc-pane"]');
    const toggle = container.querySelector<HTMLButtonElement>('[data-testid="reader-toggle-whole-doc-btn"]')!;
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(pane()).toBeNull();
    await act(async () => { toggle.click(); });
    expect(pane()?.textContent).toContain('全文结尾');
    await act(async () => { toggle.click(); });
    expect(pane()).toBeNull();
  });

  it('renders ```svg diagrams, inline <svg>, data:image/svg+xml, and dmplan-media:// assets safely with editor insert & lightbox zoom', async () => {
    // 1. Phase 1: ```svg fenced block + inline <svg> + data:image/svg+xml + XSS sanitization
    const svgDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40"><script>alert(1)</script><rect width="80" height="40" fill="#10b981"/><text x="40" y="25">OK</text></svg>'
    )}`;
    const md = [
      '### 进程状态转换图',
      '',
      '```svg',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100" onload="alert(1)">',
      '  <script>window.hacked = true;</script>',
      '  <defs><linearGradient id="g1"><stop offset="0%" stop-color="#ecfdf5"/></linearGradient></defs>',
      '  <rect x="10" y="20" width="120" height="60" rx="10" fill="url(#g1)"/>',
      '  <polygon points="150,50 140,44 140,56" fill="#0ea5e9"/>',
      '  <text x="70" y="55" text-anchor="middle" font-size="14">就绪态</text>',
      '</svg>',
      '```',
      '',
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="50">',
      '  <circle cx="25" cy="25" r="18" fill="#3b82f6"/>',
      '  <text x="70" y="30">内联图</text>',
      '</svg>',
      '',
      `![数据URI矢量图](${svgDataUrl})`,
    ].join('\n');

    const rendered = renderRichMarkdown(md, { revealAllCloze: true });
    expect(rendered.html).toContain('dmplan-svg-figure');
    expect(rendered.html).toContain('<polygon points="150,50 140,44 140,56"');
    expect(rendered.html).toContain('<text x="70" y="55"');
    // Auto-synthesized viewBox on inline <svg width="120" height="50"> without <br> injection
    expect(rendered.html).toContain('viewBox="0 0 120 50"');
    expect(rendered.html).not.toContain('<script');
    expect(rendered.html).not.toContain('onload=');
    expect(rendered.html).toContain('src="data:image/svg+xml;utf8,');

    // Lightbox zoom open & Escape close
    await act(async () => {
      root.render(<RichContent markdown={md} revealAllCloze={true} />);
    });
    const svgFigure = container.querySelector<HTMLElement>('[data-zoomable="svg"]')!;
    expect(svgFigure).toBeTruthy();
    await act(async () => {
      svgFigure.click();
    });
    expect(document.body.querySelector('[data-testid="rich-media-lightbox"]')).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.body.querySelector('[data-testid="rich-media-lightbox"]')).toBeNull();

    // 2. Phase 2 + Phase 3: CardEditorStudio SVG template button & local image file insert via dmplan-media://
    const mediaMap = new Map<string, { mimeType: string; dataBase64: string }>();
    const fakeMediaId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90.svg';
    window.dmplanAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.0.6',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => null),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async () => ({ canceled: true })),
      importFile: vi.fn(async () => ({ canceled: true, files: [] })),
      saveMedia: vi.fn(async (req) => {
        mediaMap.set(fakeMediaId, {
          mimeType: req.mimeType || 'image/svg+xml',
          dataBase64: req.dataBase64,
        });
        return {
          mediaId: fakeMediaId,
          uri: `dmplan-media://${fakeMediaId}`,
          mimeType: 'image/svg+xml',
        };
      }),
      loadMedia: vi.fn(async (id) => {
        const hit = mediaMap.get(id);
        return hit
          ? { found: true, mediaId: id, mimeType: hit.mimeType, dataBase64: hit.dataBase64 }
          : { found: false, mediaId: id };
      }),
    };

    const emptyDb = createEmptyDatabase();
    await act(async () => {
      root.render(
        <CardEditorStudio
          db={emptyDb}
          editingCard={null}
          onSaveCard={() => {}}
          onCancelEdit={() => {}}
          onImportMarkdownPack={() => {}}
          onImportBatchCards={() => {}}
        />
      );
    });

    // Insert SVG vector template -> keeps cardType as 'basic' and renders live SVG diagram preview
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="editor-insert-svg-btn"]')!.click();
    });
    const typeSelect = container.querySelector<HTMLSelectElement>('#card-editor-type')!;
    expect(typeSelect.value).toBe('basic');
    expect(container.querySelector('.dmplan-svg-figure')).toBeTruthy();

    // Insert local SVG image file into front -> calls saveMedia IPC & embeds dmplan-media:// without switching to occlusion
    const frontImgInput = container.querySelector<HTMLInputElement>(
      '[data-testid="editor-front-image-input"]'
    )!;
    const svgBlobStr =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><rect width="120" height="60" fill="#3b82f6"/><text x="60" y="35">IPC</text></svg>';
    const mockFile = new File([svgBlobStr], 'cpu-pipeline.svg', {
      type: 'image/svg+xml',
    });
    // Polyfill File.arrayBuffer if missing in older jsdom builds
    if (typeof mockFile.arrayBuffer !== 'function') {
      Object.defineProperty(mockFile, 'arrayBuffer', {
        value: async () => new TextEncoder().encode(svgBlobStr).buffer,
      });
    }
    await act(async () => {
      Object.defineProperty(frontImgInput, 'files', {
        configurable: true,
        value: [mockFile],
      });
      frontImgInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(window.dmplanAPI.saveMedia).toHaveBeenCalledTimes(1);
    expect(typeSelect.value).toBe('basic');
    const frontTextarea = container.querySelector<HTMLTextAreaElement>('#card-editor-front')!;
    expect(frontTextarea.value).toContain(`![cpu-pipeline](dmplan-media://${fakeMediaId})`);
    const mediaImg = container.querySelector<HTMLImageElement>(
      `img[data-dmplan-media="${fakeMediaId}"]`
    )!;
    expect(mediaImg).toBeTruthy();
    expect(mediaImg.getAttribute('src')).toContain('data:image/svg+xml');
  });

  it('progressively mounts 1,400+ cards in DecksView without DOM bloat while preserving full batch-select and tree fold', async () => {
    const nowIso = '2026-12-06T09:00:00Z';
    const bigDb = createEmptyDatabase();
    bigDb.decks = [
      {
        id: 'd_root',
        name: '计算机统考408',
        parentId: null,
        description: '海量卡片性能回归测试',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 30,
        dailyReviewLimit: 200,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_sub_1',
        name: '数据结构第1章',
        parentId: 'd_root',
        description: '',
        icon: 'Layers',
        accentColor: '#3B82F6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_sub_2',
        name: '操作系统第1章',
        parentId: 'd_root',
        description: '',
        icon: 'Layers',
        accentColor: '#8B5CF6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    for (let i = 0; i < 1400; i++) {
      bigDb.cards.push({
        id: `bulk_${i}`,
        deckId: i % 2 === 0 ? 'd_sub_1' : 'd_sub_2',
        cardType: 'basic',
        title: `高频考点卡片 #${i + 1}`,
        front: `问题 ${i + 1}`,
        back: `答案 ${i + 1}`,
        tags: ['408'],
        createdAt: nowIso,
        updatedAt: nowIso,
        fsrs: {
          state: 'new',
          stability: 0,
          difficulty: 0,
          elapsedDays: 0,
          scheduledDays: 0,
          reps: 0,
          lapses: 0,
          due: nowIso,
          lastReview: null,
          mastered: false,
          suspended: false,
        },
      });
    }

    localStorage.setItem('dmplan_database_v1', JSON.stringify(bigDb));
    await act(async () => {
      root.render(<App />);
      await new Promise((r) => setTimeout(r, 30));
    });

    // Navigate to 知识牌组 (1,400 cards in 全部牌组汇总)
    await openWorkspace('decks');

    // Only the initial progressive window (48 rows) is mounted, NOT 1,400 DOM rows!
    const initialRows = container.querySelectorAll('.deck-card-row');
    expect(initialRows.length).toBe(48);
    const loadMoreBar = container.querySelector('[data-testid="deck-cards-load-more"]')!;
    expect(loadMoreBar).toBeTruthy();
    expect(loadMoreBar.textContent).toContain('48 / 1400');

    // Only the first 12 rows carry keyframe entrance animation
    const animatedRows = container.querySelectorAll('.deck-card-row.list-row-enter');
    expect(animatedRows.length).toBe(12);

    // Load one more batch (+72 -> 120 rows)
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="deck-cards-load-batch-btn"]')!
        .click();
    });
    expect(container.querySelectorAll('.deck-card-row').length).toBe(120);

    // Batch select-all still selects all 1,400 filtered cards, not just the 120 visible rows!
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="toggle-batch-move-btn"]')!
        .click();
    });
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="batch-select-all-btn"]')!
        .click();
    });
    expect(
      container.querySelector('[data-testid="batch-move-bar"]')?.textContent
    ).toContain('已勾选 1400 张');

    // By default upon entering 知识牌组, parent deck subtrees start collapsed with smooth accordion markup
    const rootToggleBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="deck-tree-collapse-d_root"]'
    )!;
    const rootChildrenWrap = container.querySelector<HTMLElement>(
      '[data-testid="deck-tree-children-d_root"]'
    )!;
    const collapseAllBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="deck-tree-collapse-all-btn"]'
    )!;

    expect(rootToggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(rootChildrenWrap.getAttribute('data-expanded')).toBe('false');
    expect(rootChildrenWrap.getAttribute('aria-hidden')).toBe('true');
    expect(rootChildrenWrap.className).toContain('deck-tree-accordion');
    expect(collapseAllBtn.textContent).toContain('展开');

    // Expand single parent deck -> smoothly flips data-expanded='true' and header switches to '收起'
    await act(async () => {
      rootToggleBtn.click();
    });
    expect(rootToggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(rootChildrenWrap.getAttribute('data-expanded')).toBe('true');
    expect(collapseAllBtn.textContent).toContain('收起');

    // Collapse via header button -> smoothly folds back to 'false' and header returns to '展开'
    await act(async () => {
      collapseAllBtn.click();
    });
    expect(rootToggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(rootChildrenWrap.getAttribute('data-expanded')).toBe('false');
    expect(collapseAllBtn.textContent).toContain('展开');

    // Expand all via header button -> unfolds all subtrees
    await act(async () => {
      collapseAllBtn.click();
    });
    expect(rootToggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(rootChildrenWrap.getAttribute('data-expanded')).toBe('true');
  });

  it('supports 4-color floating passage highlights, Split-View Markdown notebook, .md note export, and spoiler-safe bidirectional sync with StudySessionModal', async () => {
    const now = new Date('2026-12-06T10:00:00Z');
    const pack = parseMarkdownToStudyPack({
      markdown: [
        '# 马尔可夫精读专刊',
        '',
        '## 1.1 状态价值与贝尔曼递推',
        '',
        '贝尔曼方程揭示了当前状态价值与后继状态期望价值之间的自洽关系，是动态规划与时序差分算法的共同基石。',
      ].join('\n'),
      deckId: 'd_mdp',
      now,
    });

    const db = createEmptyDatabase();
    db.decks.push({
      id: 'd_mdp',
      name: '强化学习精读组',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 20,
      dailyReviewLimit: 120,
      desiredRetention: 0.9,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    db.documents.push(pack.document);
    db.cards.push(...pack.generatedCards);

    let exportedPayload: { defaultName: string; content: string } | null = null;
    window.dmplanAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.0.7',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => JSON.stringify(db)),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async (opts) => {
        exportedPayload = { defaultName: opts.defaultName, content: opts.content };
        return { canceled: false, filePath: `C:\\DMplan\\${opts.defaultName}` };
      }),
      importFile: vi.fn(async () => ({ canceled: true, files: [] })),
    };

    await act(async () => {
      root.render(<App />);
      await new Promise((r) => setTimeout(r, 40));
    });

    // 1. Enter 精读工作台
    await openWorkspace('reader');

    // Simulate selecting "当前状态价值与后继状态期望价值" inside reader-section-pane
    const sectionPane = container.querySelector<HTMLElement>('[data-testid="reader-section-pane"]')!;
    const pNode = Array.from(sectionPane.querySelectorAll('p')).find((p) =>
      p.textContent?.includes('当前状态价值与后继状态期望价值')
    )!;
    expect(pNode).toBeTruthy();
    const textNode = pNode.firstChild as Text;
    const startIdx = textNode.nodeValue!.indexOf('当前状态价值与后继状态期望价值');
    const endIdx = startIdx + '当前状态价值与后继状态期望价值'.length;

    const selRange = document.createRange();
    selRange.setStart(textNode, startIdx);
    selRange.setEnd(textNode, endIdx);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(selRange);

    await act(async () => {
      sectionPane.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    // Floating toolbar pops up -> open note composer, pick amber color, write thought & save
    const floatingBar = document.body.querySelector('[data-testid="passage-selection-toolbar"]')!;
    expect(floatingBar).toBeTruthy();
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="hl-open-note-btn"]')!.click();
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="hl-color-btn-amber"]')!.click();
    });
    const hlNoteTextarea = document.body.querySelector<HTMLTextAreaElement>(
      '[data-testid="hl-note-textarea"]'
    )!;
    const textareaSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    await act(async () => {
      textareaSetter?.call(hlNoteTextarea, '自洽递推是 DP 与 TD 的共同灵魂');
      hlNoteTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="hl-save-note-btn"]')!.click();
    });

    // Verify persistent <mark data-hl-color="amber"> + note dot painted in article!
    const paintedMark = sectionPane.querySelector<HTMLElement>('mark[data-hl-id]')!;
    expect(paintedMark).toBeTruthy();
    expect(paintedMark.getAttribute('data-hl-color')).toBe('amber');
    expect(sectionPane.querySelector('.dmplan-hl-note-dot')).toBeTruthy();

    // Click painted <mark> -> opens ActiveHighlightPopover -> switch color to 'rose'
    sel.removeAllRanges();
    await act(async () => {
      paintedMark.click();
    });
    expect(document.body.querySelector('[data-testid="passage-highlight-popover"]')).toBeTruthy();
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="hl-pop-color-rose"]')!.click();
    });
    expect(
      sectionPane.querySelector<HTMLElement>('mark[data-hl-id]')!.getAttribute('data-hl-color')
    ).toBe('rose');

    // 2. Verify ReaderStudio right sticky companion layout, toggle Split-View notebook, write section note & export .md study notes
    const readerGrid = container.querySelector<HTMLElement>('[data-testid="reader-studio-grid"]')!;
    const readerRightDrawer = container.querySelector<HTMLElement>('[data-testid="reader-right-drawer"]')!;
    expect(readerGrid.className).toContain('lg:flex-row');
    expect(readerGrid.className).toContain('lg:items-start');
    expect(readerRightDrawer.className).toContain('lg:sticky');
    expect(readerRightDrawer.className).toContain('lg:top-0');
    expect(readerRightDrawer.className).not.toContain('lg:col-span-full');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-split-note-btn"]')!.click();
    });
    expect(
      container.querySelector('[data-testid="reader-studio-grid"]')?.getAttribute('data-split-mode')
    ).toBe('true');

    const secNoteBox = container.querySelector<HTMLTextAreaElement>(
      '[data-testid="reader-section-note-textarea"]'
    )!;
    await act(async () => {
      textareaSetter?.call(secNoteBox, '核心矩阵形式：$V^\\pi = (I - \\gamma P^\\pi)^{-1} R^\\pi$');
      secNoteBox.dispatchEvent(new Event('input', { bubbles: true }));
      secNoteBox.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-export-notes-btn"]')!.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(exportedPayload).not.toBeNull();
    expect(exportedPayload!.defaultName).toContain('马尔可夫精读专刊-精读笔记.md');
    expect(exportedPayload!.content).toContain('核心矩阵形式');
    expect(exportedPayload!.content).toContain('🔴 易错');
    expect(exportedPayload!.content).toContain('自洽递推是 DP 与 TD 的共同灵魂');

    // 3. Enter 长文精读复习专场 -> verify right sticky companion layout, draggable splitter, collapse/reopen, spoiler-safe folded note, then edit & sync back!
    const startPassageBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('进入精读复习专场')
    )!;
    await act(async () => {
      startPassageBtn.click();
    });

    const sessionSplitRow = container.querySelector<HTMLElement>(
      '[data-testid="session-passage-split-row"]'
    )!;
    const sessionRightPanel = container.querySelector<HTMLElement>(
      '[data-testid="session-right-sticky-panel"]'
    )!;
    expect(sessionSplitRow).toBeTruthy();
    expect(sessionSplitRow.className).toContain('lg:flex-row');
    expect(sessionSplitRow.className).toContain('lg:items-start');
    // Outer split row must NOT carry study-card-enter (transform breaks sticky); left article card carries it instead
    expect(sessionSplitRow.className).not.toContain('study-card-enter');
    expect(sessionRightPanel).toBeTruthy();
    expect(sessionRightPanel.className).toContain('lg:sticky');
    expect(sessionRightPanel.className).toContain('lg:top-0');
    // Note panel lives INSIDE right sticky panel, NOT at the bottom of the left article card!
    expect(sessionRightPanel.querySelector('[data-testid="session-passage-note-panel"]')).toBeTruthy();
    const leftArticleCard = sessionSplitRow.firstElementChild as HTMLElement;
    expect(leftArticleCard.querySelector('[data-testid="session-passage-note-panel"]')).toBeNull();

    // Drag vertical resize handle left by 80px -> widens right panel from 380px to 460px & persists in localStorage; double-click resets to 380px
    const resizeHandle = sessionSplitRow.querySelector<HTMLElement>(
      '[data-testid="passage-resize-handle"]'
    )!;
    expect(resizeHandle).toBeTruthy();
    expect(sessionRightPanel.style.getPropertyValue('--session-right-w')).toBe('380px');
    await act(async () => {
      resizeHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 900 }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 820 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    expect(sessionRightPanel.style.getPropertyValue('--session-right-w')).toBe('460px');
    expect(window.localStorage.getItem('dmplan_passage_right_width_v1')).toBe('460');
    await act(async () => {
      resizeHandle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(sessionRightPanel.style.getPropertyValue('--session-right-w')).toBe('380px');
    expect(window.localStorage.getItem('dmplan_passage_right_width_v1')).toBe('380');

    // Collapse right sticky panel for full-width reading, then reopen from header
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="session-collapse-right-panel-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="session-right-sticky-panel"]')).toBeNull();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="session-reopen-right-panel-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="session-right-sticky-panel"]')).toBeTruthy();

    // Switch to 批注 tab in right sticky panel -> verify synced highlight quote & note, then switch back to 笔记 tab
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="session-tab-highlights"]')!.click();
    });
    expect(
      container.querySelector('[data-testid="session-right-sticky-panel"]')!.textContent
    ).toContain('自洽递推是 DP 与 TD 的共同灵魂');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="session-tab-note"]')!.click();
    });

    // Before reveal: spoiler guard folds the note inside right sticky panel, while highlight <mark> is painted in session prose
    expect(container.querySelector('[data-testid="session-note-spoiler-guard"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="session-note-revealed-body"]')).toBeNull();
    expect(container.querySelector('mark[data-hl-color="rose"]')).toBeTruthy();

    // Reveal answer -> automatically unfolds synced section note!
    const revealBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('显示答案与解析')
    )!;
    await act(async () => {
      revealBtn.click();
    });
    const revealedNoteBody = container.querySelector(
      '[data-testid="session-note-revealed-body"]'
    )!;
    expect(revealedNoteBody).toBeTruthy();
    expect(revealedNoteBody.textContent).toContain('核心矩阵形式');

    // Edit note inside StudySessionModal -> verify real-time sync back to ReaderStudio!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="session-edit-note-btn"]')!.click();
    });
    const sessionNoteTextarea = container.querySelector<HTMLTextAreaElement>(
      '[data-testid="session-passage-note-textarea"]'
    )!;
    await act(async () => {
      textareaSetter?.call(
        sessionNoteTextarea,
        '核心矩阵形式：$V^\\pi = (I - \\gamma P^\\pi)^{-1} R^\\pi$\n\n复习补充：算子压缩系数为 $\\gamma$。'
      );
      sessionNoteTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      sessionNoteTextarea.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    });

    // Exit StudySessionModal and check ReaderStudio note textarea reflects the session edit!
    const exitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('退出')
    )!;
    await act(async () => {
      exitBtn.click();
      await new Promise((r) => setTimeout(r, 240));
    });
    const updatedReaderNote = container.querySelector<HTMLTextAreaElement>(
      '[data-testid="reader-section-note-textarea"]'
    )!;
    expect(updatedReaderNote.value).toContain('复习补充：算子压缩系数为');
  });

  it('supports importing MDX/PDF/EPUB onto the bookshelf, dual-mode PDF canvas/reflow reading, and toggling the interactive 3D Bookshelf in Settings & header', async () => {
    const seed = createSeedDatabase(new Date('2026-12-06T10:00:00Z'));
    // Add a multi-chapter top-level folder ("计算机组成原理") with 12 chapters (unsorted on disk to verify natural chapter sorting & 2-page TOC pagination)
    seed.readerFolders = [
      {
        id: 'rf_coa',
        name: '计算机组成原理',
        createdAt: '2026-12-06T09:00:00Z',
      },
    ];
    for (const chNum of [11, 2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 12]) {
      seed.documents.push({
        id: `doc_coa_${chNum}`,
        title: `第${chNum}章 计算机组成核心专题 ${chNum}`,
        deckId: seed.decks[0]?.id || 'deck_default',
        folderId: 'rf_coa',
        format: 'md',
        markdown: `# 第${chNum}章 计算机组成核心专题 ${chNum}\n\n## ${chNum}.1 体系结构导论\n\n第 ${chNum} 章核心原理详解。`,
        sections: [
          {
            id: `sec_coa_${chNum}_1`,
            heading: `${chNum}.1 体系结构导论`,
            level: 2,
            content: `第 ${chNum} 章核心原理详解。`,
            completed: chNum <= 3,
            highlights: [],
          },
        ],
        lastSectionId: `sec_coa_${chNum}_1`,
        createdAt: '2026-12-06T09:00:00Z',
        updatedAt: '2026-12-06T09:00:00Z',
      });
    }
    window.localStorage.setItem('dmplan_database_v1', JSON.stringify(seed));

    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    // 1. Default enable3DBookshelf is OFF -> clicking 精读工作台 enters upgraded Classic Bookshelf + Reader
    await openWorkspace('reader');

    expect(container.querySelector('[data-testid="bookshelf-3d-gallery"]')).toBeNull();
    expect(container.querySelector('[data-testid="reader-continue-reading-card"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="reader-format-filter-bar"]')).toBeTruthy();

    const cardsBeforeBookImport = JSON.parse(
      window.localStorage.getItem('dmplan_database_v1')!
    ).cards.length;

    // 2. Open BookImportModal and import .mdx + .epub + .pdf (default: 0 auto-cards generated!)
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-open-book-import-btn"]')!.click();
    });
    expect(document.body.querySelector('[data-testid="book-import-modal"]')).toBeTruthy();

    const mdxFile = new File(
      [
        [
          '---',
          'title: 深度学习矩阵微积分',
          'author: Goodfellow',
          '---',
          '<Callout type="tip" title="雅可比矩阵">',
          '链式法则在向量值函数下表现为雅可比矩阵乘积。',
          '</Callout>',
        ].join('\n'),
      ],
      'matrix-calculus.mdx',
      { type: 'text/markdown' }
    );

    const epubBytes = zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8(
        `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
      ),
      'content.opf': strToU8(
        `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>傲慢与偏见</dc:title><dc:creator>简·奥斯丁</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`
      ),
      'c1.xhtml': strToU8(
        `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第一章 班纳特庄园</h1><p>凡是有财产的单身汉，必定需要娶位太太，这已经成了一条举世公认的真理。</p></body></html>`
      ),
    });
    const epubFile = new File([epubBytes.slice().buffer], 'pride-and-prejudice.epub', {
      type: 'application/epub+zip',
    });

    const pdfBytes = strToU8('%PDF-1.7\n1 0 obj<< /Type /Catalog >>endobj\n%%EOF');
    const pdfFile = new File([pdfBytes.slice().buffer], 'linear-algebra-notes.pdf', {
      type: 'application/pdf',
    });

    const modalInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="book-import-file-input"]'
    )!;
    await act(async () => {
      Object.defineProperty(modalInput, 'files', {
        value: [mdxFile, epubFile, pdfFile],
        configurable: true,
      });
      modalInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Wait for lazy pdfjs-dist module load + EPUB/PDF parsing to populate queue
    for (let attempt = 0; attempt < 30; attempt++) {
      if (document.body.querySelector('[data-testid="book-import-queue"]')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
    }

    const queueEl = document.body.querySelector('[data-testid="book-import-queue"]')!;
    expect(queueEl).toBeTruthy();
    expect(queueEl.textContent).toContain('MDX');
    expect(queueEl.textContent).toContain('EPUB');
    expect(queueEl.textContent).toContain('PDF');
    expect(queueEl.textContent).toContain('傲慢与偏见');

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="book-import-confirm-btn"]')!.click();
    });
    await act(async () => {
      window.dispatchEvent(new Event('beforeunload'));
      await new Promise((r) => setTimeout(r, 30));
    });

    // Review queue was NOT bloated because BookImportModal defaults to bookshelf-only import
    const savedAfterImport = JSON.parse(window.localStorage.getItem('dmplan_database_v1')!);
    expect(savedAfterImport.cards.length).toBe(cardsBeforeBookImport);

    // 3. Switch to imported PDF in Classic Shelf -> verify Dual-Mode PDF Canvas <-> Reflow toggle alongside sticky notebook
    const pdfDoc = savedAfterImport.documents.find((d: { format?: string }) => d.format === 'pdf')!;
    expect(pdfDoc).toBeTruthy();
    await act(async () => {
      container
        .querySelector<HTMLElement>(`[data-testid="reader-doc-item-${pdfDoc.id}"] button`)!
        .click();
    });
    expect(container.querySelector('[data-testid="reader-pdf-mode-switcher"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="pdf-canvas-reader"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="reader-right-drawer"]')).toBeTruthy();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-pdf-mode-reflow"]')!.click();
    });
    expect(container.querySelector('[data-testid="pdf-canvas-reader"]')).toBeNull();
    expect(
      container.querySelector<HTMLElement>('[data-testid="reader-section-pane"]')!.hidden
    ).toBe(false);

    // 4. Enable 3D Bookshelf in Settings -> return to 精读工作台 -> verify full 3D Spine Gallery -> Two-Page Spread -> Reader -> Return!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-nav-id="settings"]')!.click();
    });
    const shelfSwitch = container.querySelector<HTMLButtonElement>(
      '[data-testid="setting-enable-3d-bookshelf"]'
    )!;
    expect(shelfSwitch).toBeTruthy();
    expect(shelfSwitch.getAttribute('data-state')).toBe('unchecked');
    await act(async () => {
      shelfSwitch.click();
    });
    expect(shelfSwitch.getAttribute('data-state')).toBe('checked');

    await openWorkspace('reader');

    // Full-stage 3D Spine Gallery is now active (Level 1: 'shelf')!
    const gallery = container.querySelector<HTMLElement>('[data-testid="bookshelf-3d-gallery"]')!;
    expect(gallery).toBeTruthy();
    expect(gallery.getAttribute('data-view-stage')).toBe('shelf');
    expect(container.querySelector('[data-testid="shelf-3d-center-cover"]')).toBeTruthy();

    // Verify wheel event calls preventDefault() so outer page NEVER pulls down while browsing spines!
    const wheelEv = new WheelEvent('wheel', {
      deltaY: 120,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      gallery.dispatchEvent(wheelEv);
    });
    expect(wheelEv.defaultPrevented).toBe(true);

    // Verify continuous mouse-drag sliding right on the center 3D book:
    // Dragging left by 130px (> 2 * 58px) slides across 2 books live during mousemove,
    // and releasing + firing synthetic click does NOT accidentally open the book!
    const backdropStage = container.querySelector<HTMLElement>(
      '[data-testid="shelf-3d-backdrop-area"]'
    )!;
    const centerCoverBeforeDrag = container.querySelector<HTMLElement>(
      '[data-testid="shelf-3d-center-cover"]'
    )!;
    const titleBeforeDrag = centerCoverBeforeDrag.querySelector('h2')!.textContent;

    await act(async () => {
      // First reset to index 0 by dragging far right
      centerCoverBeforeDrag.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 })
      );
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 650 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 650 }));
    });
    const firstVolTitle = container
      .querySelector<HTMLElement>('[data-testid="shelf-3d-center-cover"] h2')!
      .textContent;
    expect(firstVolTitle).toBeTruthy();

    // Start mouse-drag on center cover and drag left continuously by 135px (2 steps + 19px elastic remainder)
    const activeCoverForDrag = container.querySelector<HTMLElement>(
      '[data-testid="shelf-3d-center-cover"]'
    )!;
    await act(async () => {
      activeCoverForDrag.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 600 })
      );
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 465 }));
    });
    expect(backdropStage.getAttribute('data-dragging')).toBe('true');
    const titleMidDrag = container
      .querySelector<HTMLElement>('[data-testid="shelf-3d-center-cover"] h2')!
      .textContent;
    expect(titleMidDrag).not.toBe(firstVolTitle);
    expect(titleBeforeDrag).toBeTruthy();

    // Release mouse and fire browser's post-drag click -> click must be suppressed so viewStage remains 'shelf'!
    await act(async () => {
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 465 }));
      container
        .querySelector<HTMLElement>('[data-testid="shelf-3d-center-cover"]')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(backdropStage.getAttribute('data-dragging')).toBe('false');
    expect(gallery.getAttribute('data-view-stage')).toBe('shelf');

    // Focus top-level folder book "计算机组成原理" -> flip open cover into Level 2 ('book-toc') two-page TOC!
    const coaSpine = container.querySelector<HTMLButtonElement>(
      '[data-testid="shelf-3d-spine-rf_coa"]'
    );
    if (coaSpine) {
      await act(async () => {
        coaSpine.click();
      });
    }
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-open-spread-btn"]')!.click();
    });
    expect(gallery.getAttribute('data-view-stage')).toBe('book-toc');
    const tocSpread = container.querySelector('[data-testid="shelf-3d-book-toc-spread"]')!;
    expect(tocSpread).toBeTruthy();
    expect(tocSpread.textContent).toContain('《计算机组成原理》全书目录');
    // Page 1/2 contains naturally sorted 第1章..第10章
    expect(tocSpread.textContent).toContain('第1章 计算机组成核心专题 1');
    expect(tocSpread.textContent).toContain('第10章 计算机组成核心专题 10');
    expect(
      container.querySelector('[data-testid="shelf-toc-page-indicator"]')!.textContent
    ).toContain('1 / 2 页');

    // Flip to Page 2/2 of TOC -> verify 第11章 & 第12章 appear -> click 第11章 to enter Level 3 ('chapter-detail')!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-toc-next-page-btn"]')!.click();
    });
    expect(
      container.querySelector('[data-testid="shelf-toc-page-indicator"]')!.textContent
    ).toContain('2 / 2 页');
    expect(
      container.querySelector('[data-testid="shelf-toc-chapter-doc_coa_11"]')
    ).toBeTruthy();

    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="shelf-toc-chapter-doc_coa_11"]')!.click();
    });
    expect(gallery.getAttribute('data-view-stage')).toBe('chapter-detail');
    expect(
      container.querySelector('[data-testid="shelf-3d-open-spread"]')!.textContent
    ).toContain('第11章 计算机组成核心专题 11');

    // Click outside chapter window on 3D shelf backdrop -> steps back from Level 3 ('chapter-detail') to Level 2 ('book-toc')!
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="shelf-3d-backdrop-area"]')!.click();
    });
    expect(gallery.getAttribute('data-view-stage')).toBe('book-toc');

    // Click outside TOC window on 3D shelf backdrop again -> closes book back to Level 1 ('shelf')!
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="shelf-3d-backdrop-area"]')!.click();
    });
    expect(gallery.getAttribute('data-view-stage')).toBe('shelf');

    // Also verify standalone unfiled EPUB book ("傲慢与偏见") opens & enters Dual-Column Reading!
    const epubDoc = savedAfterImport.documents.find((d: { format?: string }) => d.format === 'epub')!;
    const epubSpine = container.querySelector<HTMLButtonElement>(
      `[data-testid="shelf-3d-spine-${epubDoc.id}"]`
    );
    if (epubSpine) {
      await act(async () => {
        epubSpine.click();
      });
    }
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-open-spread-btn"]')!.click();
    });
    const openSpread = container.querySelector('[data-testid="shelf-3d-open-spread"]')!;
    expect(openSpread).toBeTruthy();
    expect(openSpread.textContent).toContain('傲慢与偏见');
    expect(openSpread.textContent).toContain('简·奥斯丁');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-enter-reader-btn"]')!.click();
    });
    // Now inside Dual-Column Reader with sticky right notebook and "返回 3D 书架" button!
    expect(container.querySelector('[data-testid="bookshelf-3d-gallery"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="reader-section-pane"]')!.textContent
    ).toContain('举世公认的真理');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-back-to-3d-shelf-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="bookshelf-3d-gallery"]')).toBeTruthy();

    // One-click switch back to Classic Shelf syncs setting back to false
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-switch-classic-btn"]')!.click();
    });
    await act(async () => {
      window.dispatchEvent(new Event('beforeunload'));
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(container.querySelector('[data-testid="bookshelf-3d-gallery"]')).toBeNull();
    expect(
      JSON.parse(window.localStorage.getItem('dmplan_database_v1')!).settings.enable3DBookshelf
    ).toBe(false);
  });

  it('supports collapsible 64px sidebar rail, 3D bookshelf category folders + right-click book menu + chapter volume editor, and PDF mouse swipe page-turn + frosted Focus Mode', async () => {
    const flushEffects = async () =>
      act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
    const nowIso = new Date().toISOString();
    const seedDb = createEmptyDatabase();
    seedDb.settings.enable3DBookshelf = true;

    // Seed 1 multi-chapter book volume ("操作系统") + 1 multi-page PDF standalone book
    const pdfSaved = await storeMediaBlob(
      new Blob(['%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF'], { type: 'application/pdf' }),
      'cpp-primer.pdf'
    );
    seedDb.readerFolders = [
      { id: 'rf_os', name: '操作系统', kind: 'volume', createdAt: nowIso },
      { id: 'rf_net', name: '计算机网络', kind: 'volume', createdAt: nowIso },
    ];
    seedDb.documents = [
      {
        id: 'doc_os_1',
        title: '第1章 进程管理',
        deckId: '',
        folderId: 'rf_os',
        format: 'md',
        markdown: '# 第1章 进程管理\n\n## 1.1 进程控制块\n\nPCB 是进程存在的唯一标志。',
        sections: [
          {
            id: 'sec_os_1',
            heading: '1.1 进程控制块',
            level: 2,
            content: 'PCB 是进程存在的唯一标志。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_os_1',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'doc_cpp_pdf',
        title: 'C++ Primer Plus 第6版',
        deckId: '',
        folderId: null,
        format: 'pdf',
        sourceMediaUri: pdfSaved.uri,
        pageCount: 5,
        lastPdfPage: 1,
        preferredPdfMode: 'canvas',
        markdown: '# C++ Primer Plus 第6版\n\n## 第 1–5 页\n\n<!-- dmplan-pdf-page: 1 -->\n\n正文',
        sections: [
          {
            id: 'sec_cpp_1',
            heading: '第 1–5 页',
            level: 2,
            content: '<!-- dmplan-pdf-page: 1 -->\n\n正文',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_cpp_1',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    window.localStorage.setItem('dmplan_database_v1', JSON.stringify(seedDb));

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    // 1. Collapsible Left Sidebar (256px <-> 64px icon rail) + persistence
    const sidebar = container.querySelector<HTMLElement>('[data-testid="app-sidebar"]')!;
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="sidebar-collapse-btn"]')!.click();
    });
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');
    // Expand back via Ctrl+B shortcut
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true })
      );
    });
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');

    // 2. Navigate to 3D Bookshelf -> verify "+ 新建文件夹" creates a top-bar Category Folder (NOT a fake 3D book!)
    await openWorkspace('reader');
    await flushEffects();

    const gallery = container.querySelector<HTMLElement>('[data-testid="bookshelf-3d-gallery"]')!;
    expect(gallery).toBeTruthy();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-create-category-btn"]')!.click();
    });
    const catInput = container.querySelector<HTMLInputElement>(
      '[data-testid="shelf-3d-new-category-input"]'
    )!;
    const nativeInputSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )!.set!;
    await act(async () => {
      nativeInputSetter.call(catInput, '编程与系统');
      catInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-new-category-confirm"]')!.click();
    });
    // Switch back to "全部藏书" to see all books
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-filter-all"]')!.click();
    });

    // 3. Right-click center 3D book -> blocks native browser menu & opens spring-animated DMplan context menu!
    const centerCover = container.querySelector<HTMLElement>('[data-testid="shelf-3d-center-cover"]')!;
    const ctxEv = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 320,
      clientY: 260,
    });
    await act(async () => {
      centerCover.dispatchEvent(ctxEv);
    });
    expect(ctxEv.defaultPrevented).toBe(true);
    const ctxMenu = container.querySelector<HTMLElement>(
      '[data-testid="shelf-3d-book-context-menu"]'
    )!;
    expect(ctxMenu).toBeTruthy();

    // Click "编辑书籍信息..." in right-click menu -> rename book volume & save
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-ctx-edit-btn"]')!.click();
    });
    const editBookDialog = document.body.querySelector<HTMLElement>(
      '[data-testid="shelf-book-edit-dialog"]'
    )!;
    expect(editBookDialog).toBeTruthy();
    const bookTitleInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="shelf-book-edit-title-input"]'
    )!;
    await act(async () => {
      nativeInputSetter.call(bookTitleInput, '操作系统精讲');
      bookTitleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="shelf-book-edit-save-btn"]')!
        .click();
    });
    expect(
      container.querySelector('[data-testid="shelf-3d-center-cover"]')!.textContent
    ).toContain('操作系统精讲');

    // 4. Open "操作系统精讲" -> enter Chapter Detail -> click "编辑章节" -> move chapter to "计算机网络" volume!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-open-spread-btn"]')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="shelf-toc-chapter-doc_os_1"]')!.click();
    });
    expect(gallery.getAttribute('data-view-stage')).toBe('chapter-detail');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-edit-chapter-btn"]')!.click();
    });
    const chDialog = document.body.querySelector<HTMLElement>(
      '[data-testid="shelf-chapter-edit-dialog"]'
    )!;
    expect(chDialog).toBeTruthy();
    const volSelect = document.body.querySelector<HTMLSelectElement>(
      '[data-testid="shelf-chapter-edit-volume-select"]'
    )!;
    await act(async () => {
      volSelect.value = 'rf_net';
      volSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="shelf-chapter-edit-save-btn"]')!
        .click();
    });
    // Back button inside Chapter Detail now reflects new parent book volume "计算机网络"!
    expect(
      container.querySelector('[data-testid="shelf-detail-back-toc-inline-btn"]')!.textContent
    ).toContain('计算机网络');

    // Close spread back to Level 1 shelf, focus PDF book "C++ Primer Plus 第6版", and enter PDF Reader!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-close-spread-btn"]')!.click();
    });
    const cppSpine = container.querySelector<HTMLButtonElement>(
      '[data-testid="shelf-3d-spine-doc_cpp_pdf"]'
    );
    if (cppSpine) {
      await act(async () => {
        cppSpine.click();
      });
    }
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-open-spread-btn"]')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-enter-reader-btn"]')!.click();
    });
    for (let attempt = 0; attempt < 30; attempt++) {
      if (container.querySelector('[data-testid="pdf-jsdom-stage"]')) break;
      await flushEffects();
    }

    // 5. PDF Mouse Left/Right Swipe Page-Turning & Frosted-Glass Centered Focus Mode!
    const pdfReader = container.querySelector<HTMLElement>('[data-testid="pdf-canvas-reader"]')!;
    expect(pdfReader).toBeTruthy();
    expect(pdfReader.getAttribute('data-current-page')).toBe('1');

    const pdfNormalStage = container.querySelector<HTMLElement>('[data-testid="pdf-normal-stage"]')!;
    // Swipe Left (-110px) -> flips from Page 1 to Page 2!
    await act(async () => {
      pdfNormalStage.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 420, clientY: 240 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 310, clientY: 242 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 310, clientY: 242 })
      );
    });
    expect(pdfReader.getAttribute('data-current-page')).toBe('2');

    // Swipe Right (+110px) -> flips back from Page 2 to Page 1!
    await act(async () => {
      pdfNormalStage.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 240 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 410, clientY: 240 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 410, clientY: 240 })
      );
    });
    expect(pdfReader.getAttribute('data-current-page')).toBe('1');

    // Enter Frosted-Glass Centered Focus Mode -> swipe page inside Focus Mode -> toggle Quick Note drawer -> click blurred backdrop to exit!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="pdf-enter-focus-btn"]')!.click();
    });
    expect(pdfReader.getAttribute('data-focus-mode')).toBe('true');
    const focusOverlay = document.body.querySelector<HTMLElement>(
      '[data-testid="pdf-focus-mode-overlay"]'
    )!;
    expect(focusOverlay).toBeTruthy();

    const focusStage = document.body.querySelector<HTMLElement>('[data-testid="pdf-focus-stage"]')!;
    await act(async () => {
      focusStage.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 500, clientY: 300 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 380, clientY: 302 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 380, clientY: 302 })
      );
    });
    expect(pdfReader.getAttribute('data-current-page')).toBe('2');

    // Open translucent Focus Quick-Note Drawer
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="pdf-focus-note-toggle-btn"]')!
        .click();
    });
    expect(
      document.body.querySelector('[data-testid="pdf-focus-note-drawer"]')
    ).toBeTruthy();

    // Click outside blurred backdrop -> exits Focus Mode smoothly!
    await act(async () => {
      focusOverlay.click();
    });
    expect(pdfReader.getAttribute('data-focus-mode')).toBe('false');
    expect(document.body.querySelector('[data-testid="pdf-focus-mode-overlay"]')).toBeNull();
  });

  it('never jumps to another book when swiping PDF pages after importing a different book, and cleans garbled PDF previews on 3D Bookshelf', async () => {
    const flushEffects = async () =>
      act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

    // Build a valid minimal 1-page PDF so PDF.js opens cleanly in jsdom without warnings
    const validMinimalPdf = [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj',
      'xref',
      '0 4',
      '0000000000 65535 f ',
      '0000000009 00000 n ',
      '0000000058 00000 n ',
      '0000000115 00000 n ',
      'trailer << /Size 4 /Root 1 0 R >>',
      'startxref',
      '184',
      '%%EOF',
    ].join('\n');

    const nlpPdfSaved = await storeMediaBlob(
      new Blob([validMinimalPdf], { type: 'application/pdf' }),
      'deep-learning-nlp.pdf'
    );

    const nowIso = new Date().toISOString();
    const seedDb = createEmptyDatabase();
    seedDb.settings.enable3DBookshelf = true;
    seedDb.documents = [
      {
        id: 'doc_nlp_pdf',
        title: '深度学习进阶：自然语言处理 (斋藤康毅)',
        deckId: '',
        folderId: null,
        format: 'pdf',
        sourceFileName: 'deep-learning-nlp.pdf',
        sourceMediaUri: nlpPdfSaved.uri,
        pageCount: 12,
        lastPdfPage: 1,
        preferredPdfMode: 'canvas',
        markdown:
          '# 深度学习进阶：自然语言处理 (斋藤康毅)\n\n## 前言与导读 (第 1–3 页)\n\n<!-- dmplan-pdf-page: 1 -->\n\n**[第 3 页]**\n\nහංෲ\u115f\u0dca\u0d9en',
        sections: [
          {
            id: 'sec_nlp_front',
            heading: '前言与导读 (第 1–3 页)',
            level: 2,
            content: '<!-- dmplan-pdf-page: 1 -->\n\n**[第 3 页]**\n\nහංෲ\u115f\u0dca\u0d9en',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_nlp_copy',
            heading: '版权声明',
            level: 2,
            content: '<!-- dmplan-pdf-page: 4 -->\n\n> 本节位于第 4–5 页。',
            completed: false,
            highlights: [],
          },
          {
            id: 'sec_nlp_ch1',
            heading: '第1章 神经网络的复习',
            level: 2,
            content: '<!-- dmplan-pdf-page: 8 -->\n\n> 本节位于第 8–12 页。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_nlp_front',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    window.localStorage.setItem('dmplan_database_v1', JSON.stringify(seedDb));

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    // 1. Navigate to 3D Bookshelf and import a SECOND book ("C++ Primer Plus 第6版"), which sets App's readerDocId to C++ Primer Plus!
    await openWorkspace('reader');
    await flushEffects();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-import-btn"]')!.click();
    });
    await flushEffects();

    const fileInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="book-import-file-input"]'
    )!;
    const cppFile = new File(
      ['# C++ Primer Plus 第6版\n\n## 第1章 预备知识\n\nC++ 编译与链接流程详解。'],
      'cpp-primer-plus.md',
      { type: 'text/markdown' }
    );
    await act(async () => {
      Object.defineProperty(fileInput, 'files', {
        value: [cppFile],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    for (let i = 0; i < 15; i++) {
      if (
        document.body.querySelector('[data-testid="book-import-queue"]') &&
        !document.body.querySelector<HTMLButtonElement>('[data-testid="book-import-confirm-btn"]')
          ?.disabled
      ) {
        break;
      }
      await flushEffects();
    }
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="book-import-confirm-btn"]')!
        .click();
    });
    await flushEffects();

    // 2. On the 3D Bookshelf, focus `深度学习进阶：自然语言处理 (斋藤康毅)` and open its Level 3 Chapter Detail spread
    const nlpSpine = container.querySelector<HTMLButtonElement>(
      '[data-testid="shelf-3d-spine-doc_nlp_pdf"]'
    );
    if (nlpSpine) {
      await act(async () => {
        nlpSpine.click();
      });
    }
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-open-spread-btn"]')!.click();
    });

    const openSpread = container.querySelector<HTMLElement>('[data-testid="shelf-3d-open-spread"]')!;
    expect(openSpread).toBeTruthy();
    expect(openSpread.textContent).toContain('深度学习进阶：自然语言处理');
    // Legacy garbled text `හංෲ` must NEVER appear in the Chapter Detail preview!
    expect(openSpread.textContent).not.toContain('හංෲ');
    expect(openSpread.textContent).toContain('版权声明');

    // 3. Enter Reading Studio for `深度学习进阶：自然语言处理` and swipe left twice (Page 1 -> Page 2 -> Page 3)
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-enter-reader-btn"]')!.click();
    });
    for (let attempt = 0; attempt < 20; attempt++) {
      if (container.querySelector('[data-testid="pdf-jsdom-stage"]')) break;
      await flushEffects();
    }

    const pdfReader = container.querySelector<HTMLElement>('[data-testid="pdf-canvas-reader"]')!;
    expect(pdfReader).toBeTruthy();
    expect(pdfReader.getAttribute('data-current-page')).toBe('1');
    expect(container.textContent).toContain('深度学习进阶：自然语言处理');

    const pdfStage = container.querySelector<HTMLElement>('[data-testid="pdf-normal-stage"]')!;
    // First page swipe: Page 1 -> Page 2 (previously triggered setSelectedDocId(initialDocId) jumping to C++ Primer Plus!)
    await act(async () => {
      pdfStage.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 450, clientY: 240 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 310, clientY: 242 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 310, clientY: 242 })
      );
    });
    await flushEffects();

    // Must STILL be on `深度学习进阶：自然语言处理` Page 2, NOT jumped to `C++ Primer Plus 第6版`!
    const pdfReaderAfterSwipe1 = container.querySelector<HTMLElement>(
      '[data-testid="pdf-canvas-reader"]'
    )!;
    expect(pdfReaderAfterSwipe1).toBeTruthy();
    expect(pdfReaderAfterSwipe1.getAttribute('data-current-page')).toBe('2');
    expect(container.querySelector('h2')?.textContent).toContain('深度学习进阶：自然语言处理');
    expect(container.querySelector('h2')?.textContent).not.toContain('C++ Primer Plus');

    // Second page swipe: Page 2 -> Page 3
    const pdfStage2 = container.querySelector<HTMLElement>('[data-testid="pdf-normal-stage"]')!;
    await act(async () => {
      pdfStage2.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 450, clientY: 240 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 310, clientY: 242 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 310, clientY: 242 })
      );
    });
    await flushEffects();

    expect(
      container
        .querySelector<HTMLElement>('[data-testid="pdf-canvas-reader"]')!
        .getAttribute('data-current-page')
    ).toBe('3');
    expect(container.querySelector('h2')?.textContent).toContain('深度学习进阶：自然语言处理');

    // 4. Return to 3D Bookshelf and click "继续沉浸精读与随书笔记" -> resumes directly at Page 3!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reader-back-to-3d-shelf-btn"]')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-open-spread-btn"]')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="shelf-3d-enter-reader-btn"]')!.click();
    });
    await flushEffects();

    expect(
      container
        .querySelector<HTMLElement>('[data-testid="pdf-canvas-reader"]')!
        .getAttribute('data-current-page')
    ).toBe('3');
  });

  it('synchronizes 3D Bookshelf category folders (e.g. 六级 / 考研) bidirectionally with Classic Bookshelf and supports 3-mode PDF multi-page reading with odd-even spread offset', async () => {
    const flushEffects = async () =>
      act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

    const validMinimalPdf = [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj',
      'xref',
      '0 4',
      '0000000000 65535 f ',
      '0000000009 00000 n ',
      '0000000058 00000 n ',
      '0000000115 00000 n ',
      'trailer << /Size 4 /Root 1 0 R >>',
      'startxref',
      '184',
      '%%EOF',
    ].join('\n');

    const cet6PdfSaved = await storeMediaBlob(
      new Blob([validMinimalPdf], { type: 'application/pdf' }),
      'cet6-2026-06-set1.pdf'
    );

    const nowIso = new Date().toISOString();
    const seedDb = createEmptyDatabase();
    seedDb.settings.enable3DBookshelf = true;
    seedDb.readerFolders = [
      { id: 'cat_basic', name: '基础', kind: 'category', createdAt: nowIso },
      { id: 'cat_kaoyan', name: '考研', kind: 'category', createdAt: nowIso },
      { id: 'cat_cet6', name: '六级', kind: 'category', createdAt: nowIso },
      {
        id: 'vol_os',
        name: '操作系统',
        kind: 'volume',
        categoryId: 'cat_kaoyan',
        createdAt: nowIso,
      },
    ];

    const makePdfDoc = (
      id: string,
      title: string,
      categoryId: string | null,
      lastPdfPage = 1
    ) => ({
      id,
      title,
      deckId: '',
      folderId: null,
      categoryId,
      format: 'pdf' as const,
      sourceFileName: `${id}.pdf`,
      sourceMediaUri: cet6PdfSaved.uri,
      pageCount: 15,
      lastPdfPage,
      pdfOutlineVersion: 2,
      preferredPdfMode: 'canvas' as const,
      markdown: `# ${title}\n\n## 真题试卷\n\n<!-- dmplan-pdf-page: 1 -->\n\nPassage Two and Questions.`,
      sections: [
        {
          id: `sec_${id}`,
          heading: '真题试卷',
          level: 2,
          content: '<!-- dmplan-pdf-page: 1 -->\n\nPassage Two and Questions.',
          completed: false,
          highlights: [],
        },
      ],
      lastSectionId: `sec_${id}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    seedDb.documents = [
      // 3 standalone CET-6 PDFs placed in `六级` on 3D Bookshelf (`categoryId: 'cat_cet6'`, `folderId: null`)
      makePdfDoc('doc_cet6_1', '2026年6月大学英语六级真题（第1套）', 'cat_cet6', 12),
      makePdfDoc('doc_cet6_2', '2026年6月大学英语六级真题（第2套）', 'cat_cet6', 1),
      makePdfDoc('doc_cet6_3', '2026年6月大学英语六级真题（第3套）', 'cat_cet6', 1),
      // 1 multi-chapter volume (`操作系统`, 2 chapters) + 1 standalone PDF inside `考研` -> total 2 items in `考研`
      {
        id: 'doc_os_ch1',
        title: '第1章 操作系统引论',
        deckId: '',
        folderId: 'vol_os',
        categoryId: 'cat_kaoyan',
        markdown: '# 第1章 操作系统引论\n\n## 1.1 并发与共享\n\n并发与共享是两大最基本特征。',
        sections: [
          {
            id: 'sec_os_ch1',
            heading: '1.1 并发与共享',
            level: 2,
            content: '并发与共享是两大最基本特征。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_os_ch1',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'doc_os_ch2',
        title: '第2章 进程的描述与控制',
        deckId: '',
        folderId: 'vol_os',
        categoryId: 'cat_kaoyan',
        markdown: '# 第2章 进程的描述与控制\n\n## 2.1 PCB\n\n进程控制块。',
        sections: [
          {
            id: 'sec_os_ch2',
            heading: '2.1 PCB',
            level: 2,
            content: '进程控制块。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_os_ch2',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      makePdfDoc('doc_kaoyan_math', '2026考研数学一真题解析', 'cat_kaoyan', 1),
      // 1 unfiled CET-6 PDF
      makePdfDoc('doc_cet6_unfiled', '2025年12月大学英语六级真题（第1套）', null, 1),
    ];
    window.localStorage.setItem('dmplan_database_v1', JSON.stringify(seedDb));

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    // 1. Enter Reading Studio -> starts on 3D Bookshelf showing `六级 (3)` and `考研 (2)`
    await openWorkspace('reader');
    await flushEffects();

    expect(
      container.querySelector('[data-testid="shelf-3d-category-cat_cet6"]')?.textContent
    ).toContain('六级 (3)');
    expect(
      container.querySelector('[data-testid="shelf-3d-category-cat_kaoyan"]')?.textContent
    ).toContain('考研 (2)');

    // 2. Switch to Classic Bookshelf -> `六级` MUST show `3` (not `0`!), `考研` shows `2` (nested `操作系统` volume + standalone PDF), and `未归档书目` shows `(1)`
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="shelf-3d-switch-classic-btn"]')!
        .click();
    });
    await flushEffects();

    expect(
      container.querySelector('[data-testid="reader-folder-count-cat_cet6"]')?.textContent
    ).toBe('3');
    expect(
      container.querySelector('[data-testid="reader-folder-count-cat_kaoyan"]')?.textContent
    ).toBe('2');
    expect(
      container.querySelector('[data-testid="reader-unfiled-dropzone"]')?.textContent
    ).toContain('未归档书目 (1)');

    // Expand `六级` and `考研` in Classic Bookshelf -> verify nested contents
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="reader-folder-toggle-cat_cet6"]')!
        .click();
      container
        .querySelector<HTMLButtonElement>('[data-testid="reader-folder-toggle-cat_kaoyan"]')!
        .click();
    });
    const cet6Body = container.querySelector<HTMLElement>(
      '[data-testid="reader-folder-body-cat_cet6"]'
    )!;
    expect(cet6Body.getAttribute('data-expanded')).toBe('true');
    expect(cet6Body.textContent).toContain('2026年6月大学英语六级真题（第1套）');
    expect(cet6Body.textContent).toContain('2026年6月大学英语六级真题（第2套）');
    expect(cet6Body.textContent).toContain('2026年6月大学英语六级真题（第3套）');

    const kaoyanBody = container.querySelector<HTMLElement>(
      '[data-testid="reader-folder-body-cat_kaoyan"]'
    )!;
    expect(kaoyanBody.querySelector('[data-testid="reader-folder-vol_os"]')).toBeTruthy();
    expect(
      kaoyanBody.querySelector('[data-testid="reader-folder-count-vol_os"]')?.textContent
    ).toBe('2');
    expect(kaoyanBody.textContent).toContain('2026考研数学一真题解析');

    // 3. Move the unfiled CET-6 PDF into `六级` inside Classic Bookshelf -> updates `六级` to `4` AND syncs back to 3D Bookshelf as 4 separate CET-6 books!
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[data-testid="reader-move-doc-btn-doc_cet6_unfiled"]'
        )!
        .click();
    });
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[data-testid="reader-move-target-doc_cet6_unfiled-cat_cet6"]'
        )!
        .click();
    });
    await flushEffects();

    expect(
      container.querySelector('[data-testid="reader-folder-count-cat_cet6"]')?.textContent
    ).toBe('4');
    expect(container.querySelector('[data-testid="reader-unfiled-dropzone"]')).toBeNull();

    // Switch back to 3D Bookshelf -> verify `六级 (4)` as 4 separate standalone books, then switch back to Classic to test multi-page PDF reader
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="reader-toggle-3d-shelf-btn"]')!
        .click();
    });
    await flushEffects();
    expect(
      container.querySelector('[data-testid="shelf-3d-category-cat_cet6"]')?.textContent
    ).toContain('六级 (4)');

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="shelf-3d-switch-classic-btn"]')!
        .click();
    });
    for (let attempt = 0; attempt < 20; attempt++) {
      if (container.querySelector('[data-testid="pdf-jsdom-stage"]')) break;
      await flushEffects();
    }

    // 4. Verify 3-mode PDF multi-page reading on `2026年6月大学英语六级真题（第1套）` starting at Page 12/15
    const pdfReader = container.querySelector<HTMLElement>(
      '[data-testid="pdf-canvas-reader"]'
    )!;
    expect(pdfReader.getAttribute('data-current-page')).toBe('12');
    expect(pdfReader.getAttribute('data-page-layout')).toBe('single');

    // Switch to Two-Page Side-by-Side Spread (`双页`) -> default 1-2 pairing shows pages `11,12`
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="pdf-layout-double"]')!.click();
    });
    expect(pdfReader.getAttribute('data-page-layout')).toBe('double');
    expect(
      container
        .querySelector<HTMLElement>('[data-testid="pdf-double-spread"]')
        ?.getAttribute('data-spread-pages')
    ).toBe('11,12');

    // Click `奇偶错位` (`pdf-spread-offset-btn`) -> shifts immediately to `12,13` so Passage Two (p.12) & Questions (p.13) sit side-by-side!
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="pdf-spread-offset-btn"]')!
        .click();
    });
    expect(pdfReader.getAttribute('data-spread-cover-solo')).toBe('true');
    expect(
      container
        .querySelector<HTMLElement>('[data-testid="pdf-double-spread"]')
        ?.getAttribute('data-spread-pages')
    ).toBe('12,13');
    expect(
      container
        .querySelector('[data-testid="pdf-jsdom-stage"]')
        ?.getAttribute('data-pdf-page')
    ).toBe('12');
    expect(
      container
        .querySelector('[data-testid="pdf-jsdom-stage-right"]')
        ?.getAttribute('data-pdf-page')
    ).toBe('13');

    // Next page in 2-page spread mode advances by +2 pages to `14,15`
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="pdf-next-page-btn"]')!.click();
    });
    expect(
      container
        .querySelector<HTMLElement>('[data-testid="pdf-double-spread"]')
        ?.getAttribute('data-spread-pages')
    ).toBe('14,15');

    // Switch to Continuous Vertical Scroll (`连滚`) -> renders all 15 continuous page slots
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="pdf-layout-scroll"]')!.click();
    });
    expect(pdfReader.getAttribute('data-page-layout')).toBe('scroll');
    expect(container.querySelector('[data-testid="pdf-scroll-list"]')).toBeTruthy();
    expect(container.querySelector('[data-pdf-scroll-slot="1"]')).toBeTruthy();
    expect(container.querySelector('[data-pdf-scroll-slot="15"]')).toBeTruthy();

    // Enter Frosted-Glass Focus Mode -> preserves layout and allows switching back to 2-page spread inside Focus Mode
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="pdf-enter-focus-btn"]')!.click();
    });
    expect(document.body.querySelector('[data-testid="pdf-focus-scroll-list"]')).toBeTruthy();

    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="pdf-focus-layout-double"]')!
        .click();
    });
    expect(
      document.body
        .querySelector<HTMLElement>('[data-testid="pdf-focus-double-spread"]')
        ?.getAttribute('data-spread-pages')
    ).toBe('14,15');

    // Verify per-book multi-page preference persisted to database (flush 180ms debounced save)
    await act(async () => {
      window.dispatchEvent(new Event('beforeunload'));
    });
    const persisted = JSON.parse(window.localStorage.getItem('dmplan_database_v1') || '{}');
    const savedCet6Doc = persisted.documents?.find(
      (d: { id: string }) => d.id === 'doc_cet6_1'
    );
    expect(savedCet6Doc?.pdfPageLayout).toBe('double');
    expect(savedCet6Doc?.pdfSpreadCoverSolo).toBe(true);
  });

  it('keeps StudySessionModal progress unchanged on 忘记/模糊 with 待回炉 badge, renders interactive empirical recall dots in StatsView, keeps Sidebar deck tree collapsed on launch, and allows widening & lengthening note panels', async () => {
    const flushEffects = async () =>
      act(async () => {
        await new Promise((r) => setTimeout(r, 35));
      });

    Object.defineProperty(window, 'innerWidth', {
      value: 1600,
      configurable: true,
      writable: true,
    });

    const now = new Date();
    const nowIso = now.toISOString();
    const dayAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

    const seedDb = createEmptyDatabase();
    seedDb.decks = [
      {
        id: 'd_root_cs',
        name: '计算机组成原理',
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'd_sub_ch1',
        name: '第1章 计算机系统概论',
        parentId: 'd_root_cs',
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const makeCard = (id: string, title: string): StudyCard => ({
      id,
      deckId: 'd_sub_ch1',
      cardType: 'cloze',
      title,
      front: `## ${title}\n\n在计算机体系结构中，{{c1::指令集架构 (ISA)}} 是软硬件分界面的核心契约。\n\n本段包含足够长度的正文以支持宽屏精读与右侧可拉伸笔记栏验证。`,
      back: 'ISA 定义了机器级程序员可见的寄存器与指令语义。',
      tags: ['计组'],
      starred: false,
      fsrs: createInitialFSRSState(now),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    seedDb.cards = [
      makeCard('c_prog_1', '1.1 软硬件交界面'),
      makeCard('c_prog_2', '1.2 冯·诺依曼结构'),
      makeCard('c_prog_3', '1.3 性能指标 CPI'),
    ];

    // Seed cross-day review logs in ~1.4-day and ~5-day actual elapsed buckets for StatsView empirical scatter dots
    seedDb.reviewLogs = [
      {
        id: 'log_hist_1',
        cardId: 'c_hist_a',
        deckId: 'd_sub_ch1',
        rating: 3,
        stateBefore: 'review',
        stateAfter: 'review',
        stabilityBefore: 2,
        stabilityAfter: 5,
        difficultyAfter: 5,
        scheduledDays: 5,
        elapsedDays: 1.4,
        durationMs: 3200,
        reviewedAt: dayAgo(6),
        dateKey: toLocalDateKey(new Date(now.getTime() - 6 * 86_400_000)),
      },
      {
        id: 'log_hist_2',
        cardId: 'c_hist_b',
        deckId: 'd_sub_ch1',
        rating: 1,
        stateBefore: 'review',
        stateAfter: 'relearning',
        stabilityBefore: 2,
        stabilityAfter: 1,
        difficultyAfter: 6,
        scheduledDays: 1,
        elapsedDays: 1.6,
        durationMs: 4100,
        reviewedAt: dayAgo(5),
        dateKey: toLocalDateKey(new Date(now.getTime() - 5 * 86_400_000)),
      },
      {
        id: 'log_hist_3',
        cardId: 'c_hist_a',
        deckId: 'd_sub_ch1',
        rating: 4,
        stateBefore: 'review',
        stateAfter: 'review',
        stabilityBefore: 5,
        stabilityAfter: 14,
        difficultyAfter: 4.5,
        scheduledDays: 14,
        elapsedDays: 5.2,
        durationMs: 2800,
        reviewedAt: dayAgo(1),
        dateKey: toLocalDateKey(new Date(now.getTime() - 86_400_000)),
      },
    ];

    seedDb.documents = [
      {
        id: 'doc_cs_note',
        title: '计算机系统概论讲义',
        deckId: 'd_sub_ch1',
        markdown: '# 计算机系统概论讲义\n\n## 1.1 层次结构\n\n微体系结构与指令集架构。',
        sections: [
          {
            id: 'sec_cs_1',
            heading: '1.1 层次结构',
            level: 2,
            content: '微体系结构与指令集架构。',
            completed: false,
            highlights: [],
          },
        ],
        lastSectionId: 'sec_cs_1',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    window.localStorage.setItem('dmplan_database_v1', JSON.stringify(seedDb));

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    // 1. Sidebar Quick Deck Tree MUST start collapsed on app launch, and opening it keeps parent sub-chapters collapsed!
    const sidebarTreeToggle = container.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-deck-tree-toggle"]'
    )!;
    expect(sidebarTreeToggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      sidebarTreeToggle.click();
    });
    expect(sidebarTreeToggle.getAttribute('aria-expanded')).toBe('true');
    expect(
      container
        .querySelector('[data-testid="sidebar-deck-collapse-d_root_cs"]')
        ?.getAttribute('aria-expanded')
    ).toBe('false');

    // 2. StatsView empirical recall scatter dots: dashed trajectory + instant hover detail card
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-nav-id="stats"]')!.click();
    });
    await flushEffects();

    expect(container.querySelector('[data-testid="empirical-recall-trend-line"]')).toBeTruthy();
    const hitDay1 = container.querySelector<SVGCircleElement>(
      '[data-testid="empirical-recall-hit-1"]'
    )!;
    const hitDay5 = container.querySelector<SVGCircleElement>(
      '[data-testid="empirical-recall-hit-5"]'
    )!;
    const detailCard = container.querySelector<HTMLElement>(
      '[data-testid="empirical-recall-detail-card"]'
    )!;
    // jsdom has no layout engine. Check the prompt and both readings keep their
    // grid cells mounted while only the selected text is exposed.
    const layers = Array.from(detailCard.children);
    expect(layers).toHaveLength(3);
    const visibleReading = () => {
      const visible = layers.filter((layer) => layer.getAttribute('aria-hidden') !== 'true');
      expect(visible).toHaveLength(1);
      return visible[0].textContent;
    };
    expect(visibleReading()).toContain('已点亮 2 / 4');
    await act(async () => {
      hitDay1.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(visibleReading()).toContain('实际间隔约 1.5 天');
    expect(visibleReading()).toContain('50%');
    expect(visibleReading()).toContain('跨天复习样本 2 次');
    await act(async () => {
      hitDay1.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: hitDay5 }));
    });
    expect(visibleReading()).toContain('实际间隔约 5.2 天');
    await act(async () => {
      hitDay5.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    });
    expect(visibleReading()).toContain('已点亮 2 / 4');
    layers.forEach((layer, i) => expect(detailCard.children[i]).toBe(layer));

    // 3. Start StudySessionModal -> verify progress starts at `0 / 3`, stays unchanged on `模糊`/`忘记`, and supports widening & lengthening the Note panel!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-nav-id="today"]')!.click();
    });
    await flushEffects();

    const startStudyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('开始学习')
    )!;
    await act(async () => {
      startStudyBtn.click();
    });
    await flushEffects();

    const getProgressText = () =>
      container.querySelector('[data-testid="study-session-progress-count"]')?.textContent?.trim();
    expect(getProgressText()).toBe('0 / 3');
    expect(container.querySelector('[data-testid="study-session-consolidating-badge"]')).toBeNull();

    // Switch to 宽屏精读版式 if not already active so right-hand Note panel is visible
    if (!container.querySelector('[data-testid="session-right-sticky-panel"]')) {
      const layoutBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('紧凑闪卡版式')
      )!;
      await act(async () => {
        layoutBtn.click();
      });
    }

    // Drag left resize handle by -300px (`380px -> 680px`, exceeding old 640px cap!) and drag bottom height handle by +210px (`520px -> 730px`)
    const widthHandle = container.querySelector<HTMLElement>(
      '[data-testid="passage-resize-handle"]'
    )!;
    const heightHandle = container.querySelector<HTMLElement>(
      '[data-testid="session-note-height-handle"]'
    )!;
    expect(widthHandle).toBeTruthy();
    expect(heightHandle).toBeTruthy();

    await act(async () => {
      widthHandle.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, clientX: 900 })
      );
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 600 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 600 }));
    });
    await act(async () => {
      heightHandle.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, clientY: 500 })
      );
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientY: 710 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientY: 710 }));
    });

    const sessionNoteCard = container.querySelector<HTMLElement>(
      '[data-testid="session-right-sticky-panel"]'
    )!;
    expect(sessionNoteCard.style.getPropertyValue('--session-right-w')).toBe('680px');
    expect(sessionNoteCard.style.getPropertyValue('--session-right-h')).toBe('730px');
    expect(window.localStorage.getItem('dmplan_passage_right_width_v1')).toBe('680');
    expect(window.localStorage.getItem('dmplan_session_note_height_v1')).toBe('730');
    expect(
      container.querySelector<HTMLTextAreaElement>(
        '[data-testid="session-passage-note-textarea"]'
      )?.className
    ).toContain('[field-sizing:fixed]');

    const clickRevealAndRate = async (label: '认识' | '模糊' | '忘记' | '熟知') => {
      const revealBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('显示答案与解析')
      )!;
      await act(async () => {
        revealBtn.click();
      });
      const rateBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button.rating-btn')
      ).find((b) => b.textContent?.includes(label))!;
      await act(async () => {
        rateBtn.click();
      });
    };

    // Card 1: click `认识` -> graduates! Progress advances `0 / 3` -> `1 / 3`
    await clickRevealAndRate('认识');
    expect(getProgressText()).toBe('1 / 3');
    expect(container.querySelector('[data-testid="study-session-consolidating-badge"]')).toBeNull();

    // Card 2: click `模糊` -> MUST STAY `1 / 3` (never jumps to `2 / 4`!), and shows `待回炉 1`!
    await clickRevealAndRate('模糊');
    expect(getProgressText()).toBe('1 / 3');
    expect(
      container.querySelector('[data-testid="study-session-consolidating-badge"]')?.textContent
    ).toContain('待回炉 1');

    // Card 3: click `忘记` -> STILL `1 / 3` (denominator stays 3!), and shows `待回炉 2`!
    await clickRevealAndRate('忘记');
    expect(getProgressText()).toBe('1 / 3');
    expect(
      container.querySelector('[data-testid="study-session-consolidating-badge"]')?.textContent
    ).toContain('待回炉 2');

    // Undo (`撤回`) Card 3's `忘记` -> reverts to Card 3 with `1 / 3` and `待回炉 1`, then pass Card 3 with `认识` -> `2 / 3`!
    const undoBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('撤回')
    )!;
    await act(async () => {
      undoBtn.click();
    });
    expect(getProgressText()).toBe('1 / 3');
    expect(
      container.querySelector('[data-testid="study-session-consolidating-badge"]')?.textContent
    ).toContain('待回炉 1');

    await clickRevealAndRate('认识');
    expect(getProgressText()).toBe('2 / 3');
    expect(
      container.querySelector('[data-testid="study-session-consolidating-badge"]')?.textContent
    ).toContain('待回炉 1');

    // Now Card 2 re-appears for same-day consolidation -> pass with `认识` -> graduates to `3 / 3` and finishes session!
    await clickRevealAndRate('认识');
    expect(container.textContent).toContain('今日抗遗忘规划与短时回炉巩固全部完成');

    // Undo graduation, then undo back through the original insertion, without stale repeats.
    for (const [progress, pending] of [['2 / 3', 1], ['1 / 3', 1], ['1 / 3', 0]] as const) {
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="study-session-undo-btn"]')!.click();
      });
      expect(getProgressText()).toBe(progress);
      const badge = container.querySelector('[data-testid="study-session-consolidating-badge"]');
      expect(badge?.textContent ?? '').toBe(pending ? '待回炉 1' : '');
    }
    await clickRevealAndRate('认识');
    await clickRevealAndRate('认识');
    expect(container.textContent).toContain('今日抗遗忘规划与短时回炉巩固全部完成');

    // 4. Exit session and verify ReaderStudio right note drawer inherits the widened 680px width & supports vertical height resizing!
    const finishBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('完成并返回看板')
    )!;
    await act(async () => {
      finishBtn.click();
      await new Promise((r) => setTimeout(r, 230));
    });
    await openWorkspace('reader');
    await flushEffects();

    const readerRightDrawer = container.querySelector<HTMLElement>(
      '[data-testid="reader-right-drawer"]'
    )!;
    expect(readerRightDrawer.style.getPropertyValue('--reader-right-w')).toBe('680px');
    const readerHeightHandle = container.querySelector<HTMLElement>(
      '[data-testid="reader-note-height-handle"]'
    )!;
    await act(async () => {
      readerHeightHandle.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, clientY: 500 })
      );
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientY: 760 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientY: 760 }));
    });
    expect(readerRightDrawer.style.getPropertyValue('--reader-right-h')).toBe('820px');
    expect(window.localStorage.getItem('dmplan_reader_note_height_v1')).toBe('820');
  });

  describe('Study session rating undo', () => {
    async function startSession(fronts: string[], cardType: StudyCard['cardType'] = 'basic') {
      vi.useFakeTimers();
      const now = new Date(2026, 11, 16, 10);
      vi.setSystemTime(now);
      const db = createEmptyDatabase();
      db.decks.push(createSeedDatabase(now).decks[0]);
      db.cards = fronts.map((front, i) => ({
        id: `undo-${i}`, deckId: db.decks[0].id, cardType, front, back: '答案', tags: [],
        createdAt: now.toISOString(), updatedAt: now.toISOString(),
        fsrs: createInitialFSRSState(now),
      }));
      const key = 'dmplan_database_v1';
      localStorage.setItem(key, JSON.stringify(db));
      const click = async (text: string) => {
        const button = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.includes(text) || b.title === text
        );
        expect(button, text).toBeTruthy();
        await act(async () => { button!.click(); });
      };
      const rate = async (rating: '认识' | '忘记') => {
        await click('显示答案与解析');
        await click(rating);
      };
      const advance = async (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
      const saved = async (): Promise<typeof db> => {
        await advance(250);
        return JSON.parse(localStorage.getItem(key)!);
      };
      await act(async () => { root.render(<App />); });
      await click('开始学习与复习');
      return { click, rate, advance, saved, db };
    }

    it('keeps later notes, highlights and stars after undo and reload', async () => {
      const { click, rate, saved, db } = await startSession(['独立长文测试'], 'passage');
      await rate('忘记');
      await click('星标重点');
      const prose = container.querySelector('.study-overlay .dmplan-prose p')!;
      window.getSelection()!.selectAllChildren(prose);
      await act(async () => {
        prose.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="hl-color-btn-amber"]')!.click();
      });
      const note = container.querySelector('[data-testid="session-passage-note-textarea"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, '新笔记');
        note.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click('撤回');
      expect(container.querySelector('[data-testid="study-session-consolidating-badge"]')).toBeNull();
      const restored = await saved();
      expect(restored.reviewLogs).toEqual([]);
      expect(restored.cards[0]).toMatchObject({
        starred: true, passageNote: '新笔记', highlights: [{ color: 'amber' }],
        fsrs: db.cards[0].fsrs,
      });
      await act(async () => { root.render(<App key="reload" />); });
      await click('开始学习与复习');
      await click('显示答案与解析');
      expect(container.querySelector('[data-testid="session-note-revealed-body"]')?.textContent).toContain('新笔记');
      expect(container.querySelector('mark[data-hl-color="amber"]')).toBeTruthy();
      expect(container.querySelector('[title="星标重点"] .fill-amber-500')).toBeTruthy();
    });

    it('skips mastered cards after undo, including when undo reaches their original rating', async () => {
      const { click, rate, saved } = await startSession(['A', 'B', 'C', 'D', 'E', 'F']);
      const front = () => container.querySelector('.study-overlay .dmplan-prose')?.textContent?.trim();
      const progress = () => container.querySelector('[data-testid="study-session-progress-count"]')?.textContent;
      await rate('认识');
      await click('标熟'); // B
      await click('撤回');
      expect(front()).toBe('A');
      expect(progress()).toBe('1 / 6');
      await rate('忘记');
      for (const expected of ['C', 'D', 'E']) {
        expect(front()).toBe(expected);
        await rate('认识');
      }
      expect(front()).toBe('A');
      await click('标熟'); // A's repeat
      expect(front()).toBe('F');
      expect(progress()).toBe('5 / 6');
      for (let i = 0; i < 4; i++) await click('撤回');
      expect(front()).toBe('C');
      expect(progress()).toBe('2 / 6');
      expect(container.querySelector('[data-testid="study-session-consolidating-badge"]')).toBeNull();
      const restored = await saved();
      expect(restored.reviewLogs).toEqual([]);
      expect(restored.cards.filter((c) => c.fsrs.mastered).map((c) => c.front)).toEqual(['A', 'B']);
    });

    it('retains fractional seconds through completion, undo and recording focus', async () => {
      const { click, rate, advance, saved } = await startSession(['计时题']);
      await advance(59_800);
      await rate('认识');
      await advance(400);
      expect(container.querySelector('.study-overlay')?.textContent).toContain('01:00');
      await click('撤回');
      await rate('认识');
      await advance(800);
      expect(container.querySelector('.study-overlay')?.textContent).toContain('01:01');
      await click('完成并返回看板');
      expect((await saved()).focusSessions.map((s) => s.minutes)).toEqual([1]);
    });
  });

  it.each([
    ['ssp-mmc', '忘记', 2],
    ['ssp-mmc', '模糊', 1],
    ['fsrs', '忘记', 2],
  ] as const)('resumes pending consolidation after exit (%s, %s)', async (algorithm, rating, rounds) => {
    vi.useFakeTimers();
    const now = new Date(2026, 11, 14, 10);
    vi.setSystemTime(now);
    const db = createEmptyDatabase();
    db.settings.schedulerAlgorithm = algorithm;
    db.decks.push(createSeedDatabase(now).decks[0]);
    db.cards.push({
      id: 'resume', deckId: db.decks[0].id, cardType: 'basic',
      front: '回炉测试题', back: '答案', tags: [],
      createdAt: now.toISOString(), updatedAt: now.toISOString(),
      fsrs: createInitialFSRSState(now),
    });
    const storageKey = 'dmplan_database_v1';
    localStorage.setItem(storageKey, JSON.stringify(db));
    const saved = (): typeof db => JSON.parse(localStorage.getItem(storageKey)!);
    const click = async (text: string, selector = 'button') => {
      const button = Array.from(container.querySelectorAll<HTMLButtonElement>(selector))
        .find((b) => b.textContent?.includes(text));
      expect(button, text).toBeTruthy();
      await act(async () => { button!.click(); });
    };
    const rate = async (label: string) => {
      await click('显示答案与解析');
      await click(label, '.rating-btn');
    };
    const exit = async () => {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        vi.advanceTimersByTime(250);
      });
      expect(container.querySelector('.study-overlay')).toBeNull();
    };

    await act(async () => { root.render(<App />); });
    await click('开始学习与复习');
    await rate(rating);
    await exit();
    const firstDue = saved().cards[0].fsrs.due;
    if (algorithm === 'fsrs') {
      // Smart mode must not bypass the 5-minute step.
      await click('开始学习与复习');
      expect(container.textContent).not.toContain('回炉测试题');
      await exit();
      vi.setSystemTime(new Date(firstDue));
    }

    for (let left = rounds; left > 0; left--) {
      await click('开始学习与复习');
      expect(container.textContent).toContain('待回炉 1');
      expect(container.textContent).toContain(`还需答出 ${left} 次`);
      await rate('认识');
      if (left === 1) expect(container.textContent).toContain('短时回炉巩固全部完成');
      await exit();
      if (left > 1) {
        await act(async () => { root.render(<App key="restart" />); });
        await click('仅复习到期卡');
      }
    }
    if (algorithm === 'ssp-mmc') expect(saved().cards[0].fsrs.due).toBe(firstDue);
    await click('仅复习到期卡');
    await click('开始学习与复习');
    expect(container.textContent).toContain('已完成今日的复习和学习');
  });

  it('persists dayRolloverHour in Settings and live-refreshes TodayHub & Sidebar due counts on window wake-up across rollover', async () => {
    vi.useFakeTimers();
    try {
      // Start at 03:50 AM on Dec 14 (10 minutes BEFORE the 04:00 AM daily rollover)
      const preRollover = new Date(2026, 11, 14, 3, 50, 0, 0);
      vi.setSystemTime(preRollover);

      const db = createEmptyDatabase();
      db.settings.dayRolloverHour = 4;
      db.decks.push({
        id: 'd_roll',
        name: '早起刷新牌组',
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 100,
        desiredRetention: 0.9,
        createdAt: preRollover.toISOString(),
        updatedAt: preRollover.toISOString(),
      });
      // Card scheduled for Dec 14's study day (due at Dec 14 22:30 from a late-night review yesterday)
      db.cards.push({
        id: 'c_morning',
        deckId: 'd_roll',
        cardType: 'basic',
        front: 'Morning Q',
        back: 'Morning A',
        tags: [],
        createdAt: preRollover.toISOString(),
        updatedAt: preRollover.toISOString(),
        fsrs: {
          ...createInitialFSRSState(preRollover),
          state: 'review',
          stability: 4,
          difficulty: 5,
          scheduledDays: 1,
          due: new Date(2026, 11, 14, 22, 30, 0, 0).toISOString(),
        },
      });

      const streakZero = {
        currentStreak: 1,
        longestStreak: 1,
        totalActiveDays: 1,
        todayCards: 0,
        todayMinutes: 0,
      };
      let latestRollover = db.settings.dayRolloverHour;

      await act(async () => {
        root.render(
          <div>
            <Sidebar
              db={db}
              activeTab="today"
              selectedDeckId={null}
              streak={streakZero}
              onSelectTab={() => {}}
              onSelectDeck={() => {}}
              onToggleTheme={() => {}}
            />
            <TodayHub
              db={db}
              streak={streakZero}
              onStartSession={() => {}}
              onOpenReaderDoc={() => {}}
              onOpenImporter={() => {}}
              onOpenNewCard={() => {}}
              onToggleTask={() => {}}
            />
            <SettingsDataView
              db={db}
              platformInfo={null}
              onUpdateSettings={(patch) => {
                if (typeof patch.dayRolloverHour === 'number') {
                  latestRollover = patch.dayRolloverHour;
                }
              }}
              onExportFullBackup={() => {}}
              onImportFullBackup={() => {}}
              onResetToSeed={() => {}}
              onClearAllData={() => {}}
            />
          </div>
        );
      });

      // Verify Settings selector defaults to 04:00 ('4') and notifies on change
      const rolloverSelect = container.querySelector<HTMLSelectElement>(
        '[data-testid="setting-day-rollover"]'
      );
      expect(rolloverSelect).toBeTruthy();
      expect(rolloverSelect!.value).toBe('4');
      await act(async () => {
        rolloverSelect!.value = '6';
        rolloverSelect!.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(latestRollover).toBe(6);

      // At 03:50 AM (before 04:00 rollover), Dec 14's review card is NOT due yet (`今日计划` badge = 0)
      const todayNavBtn = container.querySelector<HTMLElement>('[data-nav-id="today"]');
      expect(todayNavBtn?.textContent).not.toContain('1');

      // Advance wall clock to 08:00 AM on Dec 14 and simulate waking up the window (`focus`), WITHOUT mutating `db`!
      vi.setSystemTime(new Date(2026, 11, 14, 8, 0, 0, 0));
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });

      // Sidebar badge and TodayHub deck card immediately reflect `待复习 1`!
      expect(todayNavBtn?.textContent).toContain('1');
      expect(container.textContent).toContain('待复习 1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders concise "导入" top-right button and supports dragging, vertically resizing, and draft-protecting both highlight thought popovers', async () => {
    const now = new Date('2026-12-13T10:00:00Z');
    const pack = parseMarkdownToStudyPack({
      fileName: '强化学习讲义.md',
      markdown: [
        '## 1. 贝尔曼方程',
        '',
        '贝尔曼方程揭示了当前状态价值与后继状态期望价值之间的自洽关系，是动态规划与时序差分算法的共同基石。',
      ].join('\n'),
      deckId: 'd_drag',
      now,
    });
    const db = createEmptyDatabase();
    db.settings.enable3DBookshelf = false;
    db.decks.push({
      id: 'd_drag',
      name: '强化学习精读组',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 20,
      dailyReviewLimit: 120,
      desiredRetention: 0.9,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    db.documents.push(pack.document);
    db.cards.push(...pack.generatedCards);

    window.dmplanAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.1.1',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => JSON.stringify(db)),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async () => ({ canceled: true, filePath: '' })),
      importFile: vi.fn(async () => ({ canceled: true, files: [] })),
    };

    await act(async () => {
      root.render(<App />);
      await new Promise((r) => setTimeout(r, 40));
    });

    // 1. Verify top-right header button displays concise "导入" instead of "导入 README" and opens importer tab
    const headerImportBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="header-import-btn"]'
    );
    expect(headerImportBtn).toBeTruthy();
    expect(headerImportBtn!.textContent?.trim()).toBe('导入');
    expect(headerImportBtn!.textContent).not.toContain('README');
    await act(async () => {
      headerImportBtn!.click();
    });
    expect(container.textContent).toContain('批量导入');

    // 2. Switch to ReaderStudio, select a phrase, and open "写想法"
    await openWorkspace('reader');

    const sectionPane = container.querySelector<HTMLElement>(
      '[data-testid="reader-section-pane"]'
    )!;
    const pNode = Array.from(sectionPane.querySelectorAll('p')).find((p) =>
      p.textContent?.includes('当前状态价值与后继状态期望价值')
    )!;
    expect(pNode).toBeTruthy();
    const textNode = pNode.firstChild as Text;
    const phrase = '当前状态价值与后继状态期望价值';
    const startIdx = textNode.nodeValue!.indexOf(phrase);
    const selRange = document.createRange();
    selRange.setStart(textNode, startIdx);
    selRange.setEnd(textNode, startIdx + phrase.length);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(selRange);

    await act(async () => {
      sectionPane.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    const toolbar = document.body.querySelector<HTMLElement>(
      '[data-testid="passage-selection-toolbar"]'
    )!;
    expect(toolbar).toBeTruthy();

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="hl-open-note-btn"]')!.click();
    });

    const noteTextarea = document.body.querySelector<HTMLTextAreaElement>(
      '[data-testid="hl-note-textarea"]'
    )!;
    expect(noteTextarea).toBeTruthy();
    expect(noteTextarea.className).toContain('resize-y');
    expect(noteTextarea.className).toContain('[field-sizing:fixed]');

    // 3. Drag the "写想法" floating window aside via its drag handle, verify coordinates move, double-click to reset, then drag again
    const initialTop = parseInt(toolbar.style.top, 10);
    const initialLeft = parseInt(toolbar.style.left, 10);
    const dragHandle = document.body.querySelector<HTMLElement>(
      '[data-testid="hl-drag-handle"]'
    )!;
    expect(dragHandle).toBeTruthy();

    await act(async () => {
      dragHandle.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 120, clientY: 80 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 210 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 300, clientY: 210 })
      );
    });

    const movedTop = parseInt(toolbar.style.top, 10);
    const movedLeft = parseInt(toolbar.style.left, 10);
    expect(movedLeft).toBeGreaterThan(initialLeft + 100);
    expect(movedTop).toBeGreaterThan(initialTop + 80);

    // Double-clicking the drag handle snaps back to initial selection-anchored position
    await act(async () => {
      dragHandle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(parseInt(toolbar.style.top, 10)).toBe(initialTop);
    expect(parseInt(toolbar.style.left, 10)).toBe(initialLeft);

    // Drag aside again and write an unsaved thought
    await act(async () => {
      dragHandle.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100, clientY: 80 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 260, clientY: 190 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 260, clientY: 190 })
      );
    });

    const textareaSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    await act(async () => {
      textareaSetter?.call(noteTextarea, '拖开浮窗边看底下公式边写：贝尔曼最优算子具有压缩映射性质');
      noteTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // 4. Clicking on the underlying passage MUST NOT dismiss the popover or wipe out the unsaved draft!
    await act(async () => {
      sectionPane.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      sectionPane.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    expect(
      document.body.querySelector('[data-testid="passage-selection-toolbar"]')
    ).toBeTruthy();
    expect(
      document.body.querySelector<HTMLTextAreaElement>('[data-testid="hl-note-textarea"]')
        ?.value
    ).toContain('贝尔曼最优算子具有压缩映射性质');

    // Save the highlight note
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="hl-save-note-btn"]')!.click();
    });
    expect(
      document.body.querySelector('[data-testid="passage-selection-toolbar"]')
    ).toBeNull();

    // 5. Click painted <mark> -> ActiveHighlightPopover ALSO supports dragging and resizable textarea!
    sel.removeAllRanges();
    const paintedMark = sectionPane.querySelector<HTMLElement>('mark[data-hl-id]')!;
    expect(paintedMark).toBeTruthy();
    await act(async () => {
      paintedMark.click();
    });

    const activePop = document.body.querySelector<HTMLElement>(
      '[data-testid="passage-highlight-popover"]'
    )!;
    expect(activePop).toBeTruthy();
    const popStartLeft = parseInt(activePop.style.left, 10);
    const popStartTop = parseInt(activePop.style.top, 10);
    const popDragHandle = document.body.querySelector<HTMLElement>(
      '[data-testid="hl-pop-drag-handle"]'
    )!;

    await act(async () => {
      popDragHandle.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100, clientY: 100 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 250, clientY: 220 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 250, clientY: 220 })
      );
    });
    expect(parseInt(activePop.style.left, 10)).toBeGreaterThan(popStartLeft + 100);
    expect(parseInt(activePop.style.top, 10)).toBeGreaterThan(popStartTop + 80);

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="hl-pop-edit-btn"]')!.click();
    });
    const popTextarea = document.body.querySelector<HTMLTextAreaElement>(
      '[data-testid="hl-pop-textarea"]'
    )!;
    expect(popTextarea.className).toContain('resize-y');
    expect(popTextarea.className).toContain('[field-sizing:fixed]');
  });

  it('jumps from TodayHub backlog shortcut to Smart Mercy, isolates single-deck Vacation Freeze with live preview, and restores exact due dates on 1-click Undo', async () => {
    const now = new Date();
    const fiveDaysAgoIso = new Date(now.getTime() - 5 * 86_400_000).toISOString();
    const db = createEmptyDatabase();
    db.decks.push(
      {
        id: 'd_major',
        name: '计算机专业课',
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#14B886',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: fiveDaysAgoIso,
        updatedAt: fiveDaysAgoIso,
      },
      {
        id: 'd_eng',
        name: '考研公共英语',
        parentId: null,
        description: '',
        icon: 'Layers',
        accentColor: '#3B82F6',
        dailyNewLimit: 20,
        dailyReviewLimit: 120,
        desiredRetention: 0.9,
        createdAt: fiveDaysAgoIso,
        updatedAt: fiveDaysAgoIso,
      }
    );

    // 15 overdue cards in 专业课 + 10 overdue cards in 公共英语 = 25 due today (>= 20 shortcut threshold)
    for (let i = 0; i < 15; i++) {
      db.cards.push({
        id: `maj_${i}`,
        deckId: 'd_major',
        cardType: 'basic',
        front: `Major Q${i}`,
        back: `Major A${i}`,
        tags: [],
        createdAt: fiveDaysAgoIso,
        updatedAt: fiveDaysAgoIso,
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'review',
          stability: 10 + i,
          halflife: 10 + i,
          difficulty: 5,
          scheduledDays: 4,
          lastReview: fiveDaysAgoIso,
          due: fiveDaysAgoIso,
        },
      });
    }
    for (let i = 0; i < 10; i++) {
      db.cards.push({
        id: `eng_${i}`,
        deckId: 'd_eng',
        cardType: 'basic',
        front: `Eng Q${i}`,
        back: `Eng A${i}`,
        tags: [],
        createdAt: fiveDaysAgoIso,
        updatedAt: fiveDaysAgoIso,
        fsrs: {
          ...createInitialFSRSState(now),
          state: 'review',
          stability: 14 + i,
          halflife: 14 + i,
          difficulty: 5,
          scheduledDays: 5,
          lastReview: fiveDaysAgoIso,
          due: fiveDaysAgoIso,
        },
      });
    }

    window.dmplanAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.1.1',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => JSON.stringify(db)),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async () => ({ canceled: true, filePath: '' })),
      importFile: vi.fn(async () => ({ canceled: true, files: [] })),
    };

    await act(async () => {
      root.render(<App />);
      await new Promise((r) => setTimeout(r, 40));
    });

    // 1. TodayHub displays backlog shortcut when dueCount >= 20; clicking jumps to Planner in Smart Mercy mode!
    const shortcutBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="today-smart-postpone-shortcut"]'
    );
    expect(shortcutBtn).toBeTruthy();
    await act(async () => {
      shortcutBtn!.click();
    });

    const mercyTab = container.querySelector<HTMLButtonElement>(
      '[data-testid="postpone-mode-mercy"]'
    )!;
    expect(mercyTab.getAttribute('aria-selected')).toBe('true');

    // Keep 15 today across all decks -> live preview shows `25 → 15` and `10 张` affected
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="mercy-keep-preset-20"]')!.click();
    });
    expect(
      container.querySelector('[data-testid="postpone-preview-today-delta"]')?.textContent
    ).toContain('25 → 20');
    expect(
      container.querySelector('[data-testid="postpone-preview-affected"]')?.textContent
    ).toContain('5 张');

    // 2. Switch to Vacation Freeze (`假期休眠顺延`), scope ONLY to `考研公共英语`, 3 days off
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="postpone-mode-vacation"]')!.click();
    });
    const deckSelect = container.querySelector<HTMLSelectElement>(
      '[data-testid="postpone-deck-select"]'
    )!;
    await act(async () => {
      deckSelect.value = 'd_eng';
      deckSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="postpone-preset-3"]')!.click();
    });

    expect(
      container.querySelector('[data-testid="postpone-preview-today-delta"]')?.textContent
    ).toContain('10 → 0');
    expect(
      container.querySelector('[data-testid="postpone-preview-affected"]')?.textContent
    ).toContain('10 张');

    // Execute single-deck Vacation Freeze -> Sidebar `今日学习` badge drops from 25 -> 15 (计算机专业课 untouched!)
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="postpone-apply-btn"]')!.click();
    });
    const todayNav = container.querySelector<HTMLElement>('[data-nav-id="today"]')!;
    expect(todayNav.textContent).toContain('15');
    expect(container.querySelector('[data-testid="postpone-undo-banner"]')).toBeTruthy();

    // 3. Click 1-click Undo -> restores all 10 考研公共英语 overdue cards back to 25!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="postpone-undo-btn"]')!.click();
    });
    expect(todayNav.textContent).toContain('25');
    expect(container.querySelector('[data-testid="postpone-undo-banner"]')).toBeNull();
  });

  it('verifies postpone glider motion, note-docked width handle, SVG wheel zoom & pan lightbox, concise editor labels, headerless 3D shelf, Z/Backspace session undo, and zero-Base64 PDF import', async () => {
    const now = new Date('2026-12-13T12:00:00Z');
    const pack = parseMarkdownToStudyPack({
      fileName: '体系结构图解.md',
      markdown: [
        '## 1. 软硬件交界面',
        '',
        '下面是一张可交互缩放的架构矢量图：',
        '',
        '```svg',
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><rect x="10" y="10" width="300" height="100" rx="12" fill="#ecfdf5" stroke="#10b981" stroke-width="2"/><text x="160" y="65" text-anchor="middle" font-size="16" fill="#065f46">ISA 软硬件契约层</text></svg>',
        '```',
      ].join('\n'),
      deckId: 'd_arch',
      now,
    });

    const db = createEmptyDatabase();
    db.decks.push({
      id: 'd_arch',
      name: '计算机组成与体系结构',
      parentId: null,
      description: '',
      icon: 'Layers',
      accentColor: '#14B886',
      dailyNewLimit: 20,
      dailyReviewLimit: 120,
      desiredRetention: 0.9,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    db.documents.push(pack.document);
    db.cards.push(
      ...pack.generatedCards,
      {
        id: 'c_undo_2',
        deckId: 'd_arch',
        cardType: 'basic',
        front: '什么是指令集体系结构（ISA）？',
        back: '软件与硬件之间的标准抽象契约界面。',
        tags: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        fsrs: createInitialFSRSState(now),
      }
    );

    // Pre-store a valid minimal PDF under dmplan-media:// so Go direct-disk `mediaUri` import works offline
    const minimalPdfBytes = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000101 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n164\n%%EOF'
    );
    const storedPdf = await storeMediaBlob(
      new Blob([minimalPdfBytes], { type: 'application/pdf' }),
      '深入理解计算机系统.pdf'
    );

    window.dmplanAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.1.1',
        isElectron: false,
      })),
      loadDatabase: vi.fn(async () => JSON.stringify(db)),
      saveDatabase: vi.fn(async () => ({ ok: true, path: 'C:\\DMplan\\dmplan-store.json' })),
      openDataFolder: vi.fn(async () => 'C:\\DMplan'),
      exportFile: vi.fn(async () => ({ canceled: true, filePath: '' })),
      importFile: vi.fn(async () => ({
        canceled: false,
        files: [
          {
            name: '深入理解计算机系统.pdf',
            path: 'C:\\books\\深入理解计算机系统.pdf',
            content: '',
            mediaId: storedPdf.mediaId,
            mediaUri: storedPdf.uri,
            byteSize: minimalPdfBytes.byteLength,
          },
        ],
      })),
    };

    await act(async () => {
      root.render(<App />);
      await new Promise((r) => setTimeout(r, 40));
    });

    // 1. Item 1: Postpone / Mercy segmented switch animates sliding glider transform smoothly
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-nav-id="planner"]')!.click();
    });
    const postponeGlider = container.querySelector<HTMLElement>(
      '[data-testid="postpone-mode-glider"]'
    )!;
    expect(postponeGlider).toBeTruthy();
    expect(postponeGlider.style.transform).toBe('translate3d(0, 0, 0)');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="postpone-mode-mercy"]')!.click();
    });
    expect(postponeGlider.style.transform).toContain('calc(100% + 4px)');

    // 2. Item 4 & Item 7: Concise CardEditorStudio titles ("制卡与批量导入", "手动制卡", "批量导入") + zero-Base64 PDF import from top-right "导入"
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-nav-id="editor"]')!.click();
    });
    const topTitle = container.querySelector('header h1')!;
    expect(topTitle.textContent?.trim()).toBe('制卡与批量导入');
    expect(
      container.querySelector('[data-subtab-id="create"]')?.textContent?.trim()
    ).toBe('手动制卡');
    expect(
      container.querySelector('[data-subtab-id="import"]')?.textContent?.trim()
    ).toBe('批量导入');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="header-import-btn"]')!.click();
    });
    const pickLocalBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('选择本地文件')
    )!;
    await act(async () => {
      pickLocalBtn.click();
      await new Promise((r) => setTimeout(r, 80));
    });
    // PDF picked via `批量导入` defaults to 0 review cards and jumps directly to `reader` on confirm!
    expect(container.querySelector('[data-testid="import-tree-preview"]')?.textContent).toContain(
      '0 张记忆卡片'
    );
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="confirm-import-btn"]')!.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    // 3. Item 2 & Item 3: In ReaderStudio, verify width handle is docked INSIDE `reader-right-drawer` and SVG Lightbox supports wheel zoom + drag pan + reset!
    // Select `体系结构图解` document to inspect the SVG diagram
    const archDocBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('体系结构图解')
    );
    if (archDocBtn) {
      await act(async () => {
        archDocBtn.click();
      });
    }

    const readerRightDrawer = container.querySelector<HTMLElement>(
      '[data-testid="reader-right-drawer"]'
    )!;
    const readerWidthHandle = container.querySelector<HTMLElement>(
      '[data-testid="passage-resize-handle"]'
    )!;
    expect(readerRightDrawer).toBeTruthy();
    expect(readerRightDrawer.contains(readerWidthHandle)).toBe(true);

    const svgFigure = container.querySelector<HTMLElement>('[data-zoomable="svg"]')!;
    expect(svgFigure).toBeTruthy();
    await act(async () => {
      svgFigure.click();
    });

    const lightbox = document.body.querySelector<HTMLElement>(
      '[data-testid="rich-media-lightbox"]'
    )!;
    const zoomPctEl = document.body.querySelector<HTMLElement>(
      '[data-testid="lightbox-zoom-pct"]'
    )!;
    const zoomCanvas = document.body.querySelector<HTMLElement>(
      '[data-testid="lightbox-zoom-canvas"]'
    )!;
    expect(lightbox).toBeTruthy();
    expect(zoomPctEl.textContent).toBe('100%');

    // Mouse wheel scroll up zooms in (> 100%), dragging canvas pans (x, y), reset restores 100% & (0, 0)
    await act(async () => {
      lightbox.dispatchEvent(
        new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 })
      );
    });
    expect(parseInt(zoomPctEl.textContent || '100', 10)).toBeGreaterThan(100);

    await act(async () => {
      zoomCanvas.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200, clientY: 200 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 295, clientY: 255 })
      );
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 295, clientY: 255 })
      );
    });
    expect(zoomCanvas.style.transform).toContain('translate3d(95px, 55px, 0)');

    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="lightbox-zoom-reset-btn"]')!
        .click();
    });
    expect(zoomPctEl.textContent).toBe('100%');
    expect(zoomCanvas.style.transform).toBe('translate3d(0px, 0px, 0) scale(1)');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.body.querySelector('[data-testid="rich-media-lightbox"]')).toBeNull();

    // 4. Item 5: Switching to 3D Bookshelf renders cleanly WITHOUT top-center "精读藏书阁" title
    const toggle3dBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('3D 书架')
    )!;
    await act(async () => {
      toggle3dBtn.click();
    });
    expect(container.textContent).toContain('全部藏书');
    expect(container.textContent).not.toContain('精读藏书阁');

    // 5. Item 6: In StudySessionModal, verify width handle is docked inside `session-right-sticky-panel`, and both `z` and `Backspace` trigger Undo!
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-nav-id="today"]')!.click();
    });
    const startStudyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('开始学习与复习')
    )!;
    await act(async () => {
      startStudyBtn.click();
    });

    const sessionNotePanel = document.body.querySelector<HTMLElement>(
      '[data-testid="session-right-sticky-panel"]'
    );
    if (sessionNotePanel) {
      const sessionWidthHandle = sessionNotePanel.querySelector(
        '[data-testid="passage-resize-handle"]'
      );
      expect(sessionWidthHandle).toBeTruthy();
    }

    const undoHeaderBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="study-session-undo-btn"]'
    )!;
    expect(undoHeaderBtn.textContent).toContain('Z');
    expect(undoHeaderBtn.disabled).toBe(true);

    // Reveal & rate Card 1 with Space -> '1', then undo with single-key 'z'
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    expect(
      document.body.querySelector<HTMLButtonElement>('[data-testid="study-session-undo-btn"]')
        ?.disabled
    ).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }));
    });
    expect(
      document.body.querySelector<HTMLButtonElement>('[data-testid="study-session-undo-btn"]')
        ?.disabled
    ).toBe(true);

    // Reveal & rate again, then undo with 'Backspace'
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    expect(
      document.body.querySelector<HTMLButtonElement>('[data-testid="study-session-undo-btn"]')
        ?.disabled
    ).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    });
    expect(
      document.body.querySelector<HTMLButtonElement>('[data-testid="study-session-undo-btn"]')
        ?.disabled
    ).toBe(true);
  });
});
