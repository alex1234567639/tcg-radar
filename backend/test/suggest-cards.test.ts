import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCatalogue } from '../src/core/card-number.ts';
import { parseTitle } from '../src/core/parse-title.ts';
import { buildCardNameIndex, checkCardName, suggestCards } from '../src/core/suggest-cards.ts';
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
const brief = ({ cardIds, matchedBy }: ReturnType<ReturnType<typeof setup>>) => ({ cardIds, matchedBy });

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
    assert.deepEqual(brief(suggest('DEMO-JP001 PSA10')), { cardIds: ['10', '11'], matchedBy: 'number' });
    assert.deepEqual(suggest('DEMO-JP001 ホログラフィック PSA10').cardIds, ['11', '10']);
  });
  it('goes before any name', () => assert.deepEqual(brief(suggest('みかん色の占い猫 DEMO-JP004 PSA10')), { cardIds: ['14'], matchedBy: 'number' }));
  it('lists every number', () => assert.deepEqual(suggest('DEMO-JP003 DEMO-JP004 PSA10').cardIds, ['13', '14']));
  it('accepts a number without its hyphen', () => {
    const loose = setup([card('1', 'DM-51', 'relief', 'テスト番人')]);
    assert.deepEqual(brief(loose('DM51 PSA10')), { cardIds: ['1'], matchedBy: 'number' });
  });
  it('falls back to the name when the number is unknown', () => {
    assert.deepEqual(brief(suggest('みかん色の占い猫 DEMO-JP999 PSA10')), { cardIds: ['13'], matchedBy: 'name' });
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
    it(title || '(empty)', () => assert.deepEqual(brief(suggest(title)), { cardIds: ids, matchedBy: ids.length > 0 ? 'name' : null }));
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

describe('doubtful suggestions', () => {
  const cards = setup([
    card('1', 'DEMO2-JP001', 'relief', '霧灯書庫の番人', [], null, '霧燈書庫守衛'),
    card('2', 'DEMO2-JP002', 'relief', '紙凧の風車騎士'),
    card('3', 'DEMO2-JP003', 'holographic', '苔岩の配達亀'),
    card('4', 'DEMO3-JP001', 'relief', '星砂の時計竜'),
    card('5', 'DEMO3-JP002', 'relief', 'ウルトラ綿毛'),
    card('6', 'DEMO3-JP003', 'relief', 'カイジ'),
  ]);
  const sure = [
    '遊戯王 霧灯書庫の番人 レリーフ PSA10', '霧灯書庫の番人PSA10', '【美品】遊戯王霧灯書庫の番人レリーフPSA10', '霧灯書庫の番人・レリーフ PSA10', '霧灯書庫の番人 霧燈書庫守衛 PSA10',
    'DEMO2-JP001 PSA10', '霧灯書庫の番人 DEMO2-JP001 PSA10', '苔岩の配達亀 ホロ PSA10', '苔岩の配達亀 ホログラ PSA10', 'ウルトラ綿毛 PSA10', '占い猫 PSA10',
    ...['パラ傷なし', 'スーパー美品', 'ホロ傷なし', 'パラ線傷なし', 'ホロ面キズなし', 'ウルトラ美品', 'ミレニアム'].map((w) => `霧灯書庫の番人 ${w} PSA10`),
  ];
  for (const title of sure) it(`not ${title}`, () => assert.equal(cards(title).doubtful, false));
  const doubtful = [
    '星砂の時計竜使い PSA10', '真星砂の時計竜 PSA10', '星砂の時計竜・改 PSA10', '星砂の時計竜使い DEMO3-JP001 PSA10',
    '霧灯書庫の番人 ホロ PSA10', '霧灯書庫の番人 ホログラ PSA10', '霧灯書庫の番人 シク PSA10', '霧灯書庫の番人 ウルトラ PSA10', '霧灯書庫の番人 UR PSA10', '苔岩の配達亀 アルティ PSA10', 'DEMO2-JP001 ホロ PSA10',
    '霧灯書庫の番人 紙凧の風車騎士 PSA10', 'DEMO2-JP001 DEMO2-JP002 PSA10', '霧灯書庫の番人 DEMO2-JP002 PSA10', '霧灯書庫の番人 DEMO9-JP999 PSA10', 'カイジ PSA10',
  ];
  doubtful.push(...[
    '25th', 'QC', 'クォーターセンチュリー', 'クオーターセンチュリー', 'プレミアムゴールド', 'ミレニアムレア', 'ステンレス', 'オーバーフレーム', 'GMR', 'パラ', 'スーパー', 'ホロ 傷あり スーレア',
  ].map((w) => `霧灯書庫の番人 ${w} PSA10`));
  // The wording of real listings of the 2026 cards.
  doubtful.push(...[
    'マンガスタイル モノクロ', '(マンガスタイル カラー版) UL', 'MANGA STYLE', 'ORIGINAL ARTWORK DUEL SET', 'オリジナルアートワークデュエルセット', '原作絵',
  ].map((w) => `【PSA10】霧灯書庫の番人 ${w} レリーフ 遊戯王`));
  for (const title of doubtful) {
    it(title, () => {
      const s = cards(title);
      assert.ok(s.cardIds.length > 0);
      assert.equal(s.doubtful, true);
    });
  }
});

describe('the name check of an accepted title', () => {
  const cards = [
    card('1', 'DEMO2-JP001', 'relief', '霧灯書庫の番人', ['司書さん'], 'Keeper of the Lamp Library', '霧燈書庫守衛'),
    card('2', 'DEMO2-JP002', 'relief', '紙凧の風車騎士'),
    card('3', 'DEMO2-JP003', 'relief', '霧灯書庫の番人長'),
    card('4', 'DEMO4-JP001', 'relief', '霧灯書庫の番人'),
    card('5', 'DEMO2-JP001', 'holographic', '霧灯書庫の番人'),
    card('6', 'DEMO2-JP006', 'relief', '橘'),
  ];
  const catalogue = buildCatalogue(cards.map((c): CardPrint => ({ ...c, game: 'yugioh', otherRarities: 'none' })));
  const names = buildCardNameIndex(cards);
  const check = (title: string) => {
    const parsed = parseTitle(title, catalogue);
    assert.equal(parsed.verdict, 'accepted', title);
    return checkCardName(title, parsed, names);
  };
  const fine = [
    '霧灯書庫の番人 レリーフ DEMO2-JP001 PSA10', 'レリーフ DEMO2-JP001 PSA10', '司書さん レリーフ DEMO2-JP001 PSA10', '霧燈書庫守衛 レリーフ DEMO2-JP001 PSA10',
    'KEEPER OF THE LAMP LIBRARY 霧灯書庫の番人 レリーフ DEMO2-JP001 PSA10', '霧灯書庫の番人 レリーフ DEMO4-JP001 PSA10', '霧灯書庫の番人 ホログラフィック DEMO2-JP001 PSA10',
    '霧灯書庫の番人長 レリーフ DEMO2-JP003 PSA10', '橘 レリーフ DEMO2-JP006 PSA10', '霧灯書庫の番人 レリーフ DEMO2-JP001 PSA10 パラ傷なし', 'ホロ傷なし 霧灯書庫の番人 レリーフ DEMO2-JP001 PSA10', '霧灯書庫の番人 レリーフ DEMO2-JP001 PSA10 スーパー美品', '見知らぬ名前 レリーフ DEMO2-JP002 PSA10',
  ];
  for (const title of fine) it(title, () => assert.equal(check(title).verdict, 'accepted'));
  const wrong: [string, string][] = [
    ['霧灯書庫の番人 レリーフ DEMO2-JP002 PSA10', 'CARD_NAME_MISMATCH'],
    ['霧灯書庫の番人長 レリーフ DEMO2-JP001 PSA10', 'CARD_NAME_MISMATCH'],
    ['霧灯書庫の番人 レリーフ DEMO2-JP003 PSA10', 'CARD_NAME_MISMATCH'],
    ['霧灯書庫の番人 紙凧の風車騎士 レリーフ DEMO2-JP002 PSA10', 'MULTIPLE_CARD_NAMES'],
    ['紙凧の風車騎士 ホロ レリーフ DEMO2-JP002 PSA10', 'RARITY_MISMATCH'],
    ...['25th', 'QC', 'クォーターセンチュリー', 'プレミアムゴールド', 'ミレニアムレア', 'ステンレス', 'オーバーフレーム', 'GMR'].map((w): [string, string] => [`紙凧の風車騎士 ${w} レリーフ DEMO2-JP002 PSA10`, 'RARITY_MISMATCH']),
    ['紙凧の風車騎士 スーレア レリーフ DEMO2-JP002 PSA10', 'RARITY_MISMATCH'],
  ];
  for (const [title, reason] of wrong) {
    it(title, () => {
      const r = check(title);
      assert.deepEqual([r.verdict, r.reasons, r.cardPrintId, r.grade], ['needs_review', [reason], null, '10']);
    });
  }
  it('leaves other verdicts alone', () => {
    const parsed = parseTitle('霧灯書庫の番人 PSA10相当 DEMO2-JP002', catalogue);
    assert.equal(checkCardName('霧灯書庫の番人 PSA10相当 DEMO2-JP002', parsed, names), parsed);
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
