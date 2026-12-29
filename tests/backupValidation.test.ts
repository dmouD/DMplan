import { describe, expect, it } from 'vitest';
import { createSeedDatabase } from '../src/core/seedData';
import { validateImportedDatabase } from '../src/core/importer';
import { loadDMplanDatabaseWithStatus } from '../src/core/storage';

describe('读取或恢复学习库前检查可显示的内容', () => {
  const seed = createSeedDatabase(new Date(2026, 6, 12, 10));
  const doc = seed.documents[0];
  it.each([
    ['牌组名不是文字', { decks: [{ ...seed.decks[0], name: {} }] }],
    ['同一张卡存在两次', { cards: [seed.cards[0], seed.cards[0]] }],
    ['卡片没有调度状态', { cards: [{ ...seed.cards[0], fsrs: null }] }],
    ['标签列表损坏', { cards: [{ ...seed.cards[0], tags: 'only-text' }] }],
    ['选项列表为对象', { cards: [{ ...seed.cards[0], cardType: 'choice', options: {} }] }],
    ['选择题有空选项', { cards: [{ ...seed.cards[0], cardType: 'choice', options: [null] }] }],
    ['遮罩卡的标签损坏', { cards: [{ ...seed.cards[0], masks: [{ id: 'one', label: {} }] }] }],
    ['长文划线内容不是文字', { cards: [{ ...seed.cards[0], highlights: [{ id: 'h', quote: 3 }] }] }],
    ['原文附件地址类型错误', { documents: [{ ...doc, sourceMediaUri: 12 }] }],
    ['章节划线里有空记录', { documents: [{ ...doc, sections: [{ ...doc.sections[0], highlights: [null] }] }] }],
    ['单次任务的备注为对象', { tasks: [{ ...seed.tasks[0], note: { text: '备注' } }] }],
    ['阅读章节的内容无效', { documents: [{ ...doc, sections: [{ ...doc.sections[0], content: [] }] }] }],
    ['复习日志中有空记录', { reviewLogs: [null] }],
    ['专注时长不是数字', { focusSessions: [{ ...seed.focusSessions[0], minutes: {} }] }],
  ])('%s 时拒绝覆盖当前学习库', (_, patch) => {
    expect(validateImportedDatabase({ ...seed, ...patch })).toBeNull();
  });

  it('重启遇到内容结构损坏的主库时进入临时工作区并保留原文', async () => {
    const key = 'dmplan_database_v1';
    const raw = JSON.stringify({ ...seed, cards: [{ ...seed.cards[0], fsrs: null }] });
    localStorage.setItem(key, raw);
    try {
      const result = await loadDMplanDatabaseWithStatus();
      expect(result.warning).toBeTruthy();
      expect(result.db.cards).toEqual([]);
      expect(localStorage.getItem(key)).toBe(raw);
    } finally {
      localStorage.removeItem(key);
    }
  });

  it('合法学习库、没有新增集合的老备份仍可完整导入', () => {
    const restored = validateImportedDatabase(JSON.parse(JSON.stringify(seed)));
    expect(restored?.cards).toEqual(seed.cards);
    expect(restored?.reviewLogs).toEqual(seed.reviewLogs);
    expect(validateImportedDatabase({ decks: seed.decks, cards: seed.cards })?.tasks).toEqual([]);
  });
});
