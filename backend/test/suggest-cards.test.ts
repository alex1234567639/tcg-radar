import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCatalogue } from '../src/core/card-number.ts';
import { parseTitle } from '../src/core/parse-title.ts';
import { buildCardNameIndex, suggestCards } from '../src/core/suggest-cards.ts';
import type { NamedCard } from '../src/core/suggest-cards.ts';
import type { CardPrint, Rarity } from '../src/core/types.ts';

const card = (
  id: string, cardNumber: string, rarity: Rarity, ja: string | null, aliases: string[] = [], en: string | null = null, zh: string | null = null,
): NamedCard => ({ id, cardNumber, rarity, names: { 'zh-TW': zh, ja, en }, aliases });
const setup = (cards: NamedCard[]) => {
  const catalogue = buildCatalogue(cards.map((c): CardPrint => ({ ...c, game: 'yugioh', otherRarities: 'unknown' })));
  const names = buildCardNameIndex(cards);
  return (title: string) => suggestCards(title, parseTitle(title, catalogue), catalogue, names);
};

// Invented names and numbers.
const suggest = setup([
  card('10', 'DEMO-JP001', 'relief', 'スター・サンド・ドラゴン', ['星竜'], 'Star-Sand Dragon', '星砂之龍'),
  card('11', 'DEMO-JP001', 'holographic', 'スター・サンド・ドラゴン', ['星竜'], 'Star-Sand Dragon', '星砂之龍'),
  card('12', 'DEMO-JP002', 'relief', 'スター・サンド・ドラゴン・ベビー'),
  card('13', 'DEMO-JP003', 'relief', 'みかん色の占い猫', ['橘', 'ネコ', 'レリーフ', 'PSA'], 'FGD'),
  card('14', 'DEMO-JP004', 'holographic', '潮鍵の海獣', ['カイジ']),
]);

describe('by card number', () => {
  it('lists both rarities, the stated one first', () => {
    assert.deepEqual(suggest('DEMO-JP001 PSA10'), { cardIds: ['10', '11'], matchedBy: 'number' });
    assert.deepEqual(suggest('DEMO-JP001 ホログラフィック PSA10').cardIds, ['11', '10']);
  });
  it('goes before any name', () => assert.deepEqual(suggest('みかん色の占い猫 DEMO-JP004 PSA10'), { cardIds: ['14'], matchedBy: 'number' }));
  it('lists every number', () => assert.deepEqual(suggest('DEMO-JP003 DEMO-JP004 PSA10').cardIds, ['13', '14']));
  it('accepts a number without its hyphen', () => {
    const loose = setup([card('1', 'DM-51', 'relief', 'テスト番人')]);
    assert.deepEqual(loose('DM51 PSA10'), { cardIds: ['1'], matchedBy: 'number' });
  });
  it('falls back to the name when the number is unknown', () => {
    assert.deepEqual(suggest('みかん色の占い猫 DEMO-JP999 PSA10'), { cardIds: ['13'], matchedBy: 'name' });
  });
});

describe('by name', () => {
  const cases: [string, string[]][] = [
    ['遊戯王 スター・サンド・ドラゴン PSA10', ['10', '11']],
    ['遊戯王 ｽﾀｰｻﾝﾄﾞﾄﾞﾗｺﾞﾝ PSA10', ['10', '11']],
    ['すたーさんど ドラゴン PSA10', ['10', '11']],
    ['スタ-サンド=ドラゴーン PSA10', ['10', '11']],
    ['star sand DRAGON PSA10', ['10', '11']],
    ['星砂之龍 PSA10', ['10', '11']],
    // The longer name wins, and only that one.
    ['スターサンドドラゴンベビー PSA10', ['12']],
    ['スターサンドドラゴンベビー スターサンドドラゴン PSA10', ['12', '10', '11']],
    // The stated rarity rules out the other print.
    ['スターサンドドラゴン レリーフ PSA10', ['10']],
    ['スターサンドドラゴン ホログラフィック PSA10', ['11']],
    ['潮鍵の海獣 レリーフ PSA10', []],
    ['潮鍵の海獣 みかん色の占い猫 PSA10', ['14', '13'].reverse()],
    // Short names must stand alone; the shortest never count.
    ['遊戯王星竜レリーフ PSA10', ['10']],
    ['暗黒星竜王 PSA10', []],
    ['カイジ PSA10', ['14']],
    ['カイジュウ PSA10', []],
    ['遊戯王カイジレア PSA10', ['14']],
    ['FGD PSA10', ['13']],
    ['AFGD PSA10', []],
    ['ネコ 橘 レリーフ PSA10 ', []],
    ['PSA10', []],
    ['', []],
  ];
  for (const [title, ids] of cases) {
    it(title || '(empty)', () => assert.deepEqual(suggest(title), { cardIds: ids, matchedBy: ids.length > 0 ? 'name' : null }));
  }
  it('stops at six, with every name represented', () => {
    const many = setup([
      ...Array.from({ length: 9 }, (_, i) => card(String(i + 1), `DEMO-JP01${i}`, 'relief', 'とても長い名前の番人')),
      card('99', 'DEMO-JP050', 'relief', '占い猫の親分'),
    ]);
    const { cardIds } = many('とても長い名前の番人 と 占い猫の親分 PSA10');
    assert.equal(cardIds.length, 6);
    assert.deepEqual(cardIds.slice(0, 3), ['1', '99', '2']);
  });
});

it('handles 5,000 cards and 500 titles quickly', () => {
  const kana = 'アイウエオカキクケコサシスセソタチツテトナニヌネノ';
  const word = (n: number) => Array.from({ length: 8 }, (_, i) => kana[(n * (i * 7 + 3) + i * n) % kana.length]).join('');
  const cards = Array.from({ length: 5000 }, (_, i) =>
    card(String(i), `D${String(Math.floor(i / 900)).padStart(3, 'X')}-JP${String(i % 900 + 100)}`, 'relief', `${word(i)}・${word(i + 7)}`, [`${word(i)}ノ番人${i}`]));
  const run = setup(cards);
  const titles = Array.from({ length: 500 }, (_, i) => `遊戯王 ${cards[i * 9]!.names.ja} レリーフ PSA10 極美品 ${'ア'.repeat(i % 5 === 0 ? 900 : 3)}`);
  const start = performance.now();
  const found = titles.filter((t) => run(t).cardIds.length > 0).length;
  const ms = performance.now() - start;
  assert.equal(found, 500);
  assert.ok(ms < 3000, `${Math.round(ms)} ms`);
});
