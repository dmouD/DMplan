import { describe, expect, it } from 'vitest';
import { exportDeckToTSV, parseDelimitedCards, planHierarchicalImport } from '../src/core/importer';
import { createSeedDatabase } from '../src/core/seedData';

describe('CSV / TSV imports', () => {
  it('preserves the positions of empty outer TSV cells, including a cloze with an empty back', () => {
    const cards = parseDelimitedCards({
      deckId: 'd',
      content: '#front\tback\ttags\tmnemonic\n\t错位的背面\t标签\t助记\n{{c1::独立答案}}\t\n题干\t背面\t\t提示',
    });
    expect(cards).toMatchObject([
      { front: '{{c1::独立答案}}', back: '', cardType: 'cloze' },
      { front: '题干', back: '背面', tags: [], mnemonic: '提示' },
    ]);
  });

  it('detects TSV after a Chinese deck directive and never treats data rows as control lines', () => {
    const plan = planHierarchicalImport({
      items: [{ fileName: 'cards.tsv', content: '\uFEFF#牌组：课程\r\n#front\tback\r\n#deck 关键字\t解释\r\n题\t答' }],
      existingDecks: [], mountParentId: null,
    });
    expect(plan.createdDecks.map((d) => d.name)).toEqual(['课程']);
    expect(plan.cards).toMatchObject([{ front: '#deck 关键字', back: '解释' }, { front: '题', back: '答' }]);
  });

  it('keeps quoted line breaks, embedded commas, tabs, escaped quotes and fifth-column paths together', () => {
    const content = [
      '"正面\t包含制表符","第一行, ""原文""',
      '#deck: 这里是正文",标签,"提示,补充",课程/第一章',
      '问题,答案,,,课程/第二章',
    ].join('\r\n');
    const plan = planHierarchicalImport({
      items: [{ fileName: 'cards.csv', content }], existingDecks: [], mountParentId: null,
    });
    expect(plan.cards).toMatchObject([
      { front: '正面\t包含制表符', back: '第一行, "原文"\n#deck: 这里是正文', tags: ['标签'], mnemonic: '提示,补充' },
      { front: '问题', back: '答案' },
    ]);
    expect(plan.createdDecks.map((deck) => deck.name)).toEqual(['课程', '第一章', '第二章']);
    expect(plan.cards.map((card) => plan.createdDecks.find((d) => d.id === card.deckId)?.name))
      .toEqual(['第一章', '第二章']);
    expect(plan.focusDeckId).toBe(plan.createdDecks[0].id);
  });

  it('round-trips quoted code, a literal inch mark and multiline mnemonics through TSV', () => {
    const fields = { front: 'print("hi")', back: '屏幕尺寸 14"', mnemonic: '引号 "X"\n第二行', tags: ['显示器'] };
    const content = exportDeckToTSV([{ ...createSeedDatabase().cards[0], ...fields }]);
    expect(parseDelimitedCards({ content, deckId: 'd' })).toMatchObject([fields]);
    expect(parseDelimitedCards({ content: '屏幕尺寸 14"\t答案', deckId: 'd' }))
      .toMatchObject([{ front: '屏幕尺寸 14"', back: '答案' }]);
  });

  it('never offers to overwrite parent cards, even if the child was absent from the incoming rows', () => {
    const seed = createSeedDatabase().decks[0];
    const existingDecks = [
      { ...seed, id: 'p', name: '课程', parentId: null },
      { ...seed, id: 's', name: '章节', parentId: 'p' },
    ];
    for (const content of ['#deck: 课程\n父题\t父答', '#deck: 课程\n父题\t父答\n新题\t新答\t\t\t章节']) {
      const plan = planHierarchicalImport({
        items: [{ fileName: 'cards.tsv', content }], existingDecks, mountParentId: null,
      });
      expect(plan.leafDeckIdsToOverwrite).toEqual(plan.cards.length === 2 ? ['s'] : []);
    }
  });
});
