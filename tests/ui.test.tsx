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
import { createEmptyDatabase, createSeedDatabase } from '../src/core/seedData';
import { createInitialFSRSState } from '../src/core/fsrs';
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

  it('flushes pending debounced save on beforeunload and visibilitychange without losing <180ms mutations', async () => {
    const saveSpy = vi.fn(async () => ({ ok: true, path: '/mock/dmplan-store.json' }));
    const seeded = createEmptyDatabase();
    const mockApi: DMplanDesktopAPI = {
      getPlatformInfo: vi.fn(async () => ({
        platform: 'win32',
        arch: 'x64',
        userDataPath: 'C:\\DMplan',
        storeFilePath: 'C:\\DMplan\\dmplan-store.json',
        appVersion: '1.0.2',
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
        appVersion: '1.0.2',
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
        appVersion: '1.0.2',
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

    // Also test double Escape when a card is active
    const now = new Date('2026-12-01T10:00:00Z');
    const seed = createSeedDatabase(now);
    const recordEscSpy = vi.fn();
    const closeEscSpy = vi.fn();

    await act(async () => {
      root.render(
        <StudySessionModal
          key="esc-session"
          db={seed}
          initialQueue={[seed.cards[0]]}
          mode="smart"
          deckTitle="Active Deck"
          onRateCard={(card) => ({
            updatedCard: card,
            logId: 'log_esc',
            sameDayConsolidations: 0,
          })}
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
      vi.advanceTimersByTime(50);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(recordEscSpy).toHaveBeenCalledTimes(1);
    expect(recordEscSpy).toHaveBeenCalledWith(2);

    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(closeEscSpy).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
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

    const parentSelect = Array.from(
      container.querySelectorAll<HTMLSelectElement>('select')
    ).find((s) => Array.from(s.options).some((o) => o.value === 'd_child'));
    expect(parentSelect).toBeTruthy();
    expect(parentSelect!.value).toBe('d_child');
  });
});
