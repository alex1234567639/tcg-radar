import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCatalogue, findCardNumbers, parseCardNumber } from '../src/core/card-number.ts';
import { normalizeText } from '../src/core/normalize.ts';
import { parseTitle } from '../src/core/parse-title.ts';
import type { CardPrint, OtherRarities, Rarity, ReasonCode } from '../src/core/types.ts';

const print = (id: string, cardNumber: string, rarity: Rarity, otherRarities: OtherRarities): CardPrint => ({
  id, game: 'yugioh', cardNumber, rarity, otherRarities,
});

// Fixture only: these pairings are parser inputs, not a statement about real cards.
const catalogue = buildCatalogue([
  print('sm51', 'SM-51', 'relief', 'exist'),
  print('302', '302-053', 'relief', 'none'),
  print('taev-r', 'TAEV-JP006', 'relief', 'exist'),
  print('taev-h', 'TAEV-JP006', 'holographic', 'exist'),
  print('ax', '15AX-JPY01', 'relief', 'none'),
  print('unk', 'LB-01', 'relief', 'unknown'),
  print('dup', 'DUP-001', 'relief', 'none'),
  print('dupjp', 'DUP-JP001', 'relief', 'none'),
]);
const parse = (t: string) => parseTitle(t, catalogue);

describe('normalizeText', () => {
  const cases: [string, string][] = [
    ['ＰＳＡ１０　レリーフ', 'PSA10 レリーフ'],
    ['ﾚﾘｰﾌ', 'レリーフ'],
    ['SMー51', 'SM-51'],
    ['SM ー 51', 'SM-51'],
    ['SM−51 SM–51 SM―51 SM‐51 SM－51', 'SM-51 SM-51 SM-51 SM-51 SM-51'],
    ['レリーフ 302ｰ053', 'レリーフ 302-053'],
    ['ブラック・デーモンズ・ドラゴン', 'ブラック・デーモンズ・ドラゴン'],
    ['PSA8½', 'PSA8.5'],
    ['a\u200Bb \t\n c', 'AB C'],
    ['ARS 10＋', 'ARS 10+'],
  ];
  for (const [input, want] of cases) it(JSON.stringify(input), () => assert.equal(normalizeText(input), want));
});

describe('card numbers', () => {
  it('parses regions and variants', () => {
    assert.deepEqual(parseCardNumber('taev jp006'), { prefix: 'TAEV', region: 'JP', suffix: '006' });
    assert.deepEqual(parseCardNumber('TAEVJP006'), { prefix: 'TAEV', region: 'JP', suffix: '006' });
    assert.deepEqual(parseCardNumber('15AX-JPY01'), { prefix: '15AX', region: 'JP', suffix: 'Y01' });
    assert.equal(parseCardNumber('SM-51 x'), null);
    assert.equal(parseCardNumber('SM51'), null);
  });
  it('ignores dates, phone numbers, grades and certificates', () => {
    for (const t of ['2026-01-05', '090-123-456', 'PSA-10', 'GEM-10', 'CERT-123', '12345678', '1302-053', '302-0531']) {
      assert.deepEqual(findCardNumbers(t), [], t);
    }
  });
  it('refuses unusable catalogue entries', () => {
    assert.throws(() => buildCatalogue([print('x', 'nonsense', 'relief', 'none')]), RangeError);
    assert.throws(() => buildCatalogue([print('x', 'TAEV-EN006', 'relief', 'none')]), RangeError);
  });
});

describe('accepted titles', () => {
  const cases: [string, 'PSA' | 'ARS', string, string][] = [
    ['遊戯王 PSA10 レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['PSA 10 SM-51 レリーフ', 'PSA', '10', 'sm51'],
    ['PSA鑑定 10 SM-51 レリーフ', 'PSA', '10', 'sm51'],
    ['PSA鑑定品 GEM MINT 10 レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['【PSA10】レリーフ SMー51 美品', 'PSA', '10', 'sm51'],
    ['【PSA】10 ﾚﾘｰﾌ SM-51', 'PSA', '10', 'sm51'],
    ['PSA-10 レリ－フ SM-51', 'PSA', '10', 'sm51'],
    ['PSA10 GEM MINT 10 レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['PSA 10点 レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['PSA8.5 レリーフ SM-51', 'PSA', '8.5', 'sm51'],
    ['PSA 8½ レリーフ SM-51', 'PSA', '8.5', 'sm51'],
    ['PSA NM-MT 8 レリーフ SM-51', 'PSA', '8', 'sm51'],
    ['ARS10+ レリーフ SM-51', 'ARS', '10+', 'sm51'],
    ['ARS 10＋ レリーフ SM-51', 'ARS', '10+', 'sm51'],
    ['ARS10プラス レリーフ SM-51', 'ARS', '10+', 'sm51'],
    ['ARS鑑定10 レリーフ SM-51', 'ARS', '10', 'sm51'],
    ['ARS鑑定 10点 レリーフ SM-51', 'ARS', '10', 'sm51'],
    ['PSA9 302-053', 'PSA', '9', '302'],
    ['PSA9 302−053 第3期', 'PSA', '9', '302'],
    ['PSA10 15AX-JPY01', 'PSA', '10', 'ax'],
    ['PSA10 TAEV-JP006 レリーフ', 'PSA', '10', 'taev-r'],
    ['PSA10 TAEV JP006 ホログラフィックレア', 'PSA', '10', 'taev-h'],
    ['PSA10 TAEV-006 ホログラフィック', 'PSA', '10', 'taev-h'],
    ['PSA10 TAEV-JP006 TAEV-006 レリーフ', 'PSA', '10', 'taev-r'],
    ['2005 YUGIOH PSA 9 レリーフ SM-51 cert 12345678', 'PSA', '9', 'sm51'],
    ['PSA10 12345678 SM-51 レリーフ', 'PSA', '10', 'sm51'],
    ['PSA 9 2005 SM-51 レリーフ', 'PSA', '9', 'sm51'],
    ['PSA10 1枚 レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['PSA10 人気 レリーフ SM-51 日本語版', 'PSA', '10', 'sm51'],
    ['PSA10本物 レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['PSA10 レリーフ SM-51 未再録', 'PSA', '10', 'sm51'],
    ['PSA10 レリーフ SM-51 再録なし', 'PSA', '10', 'sm51'],
    ['PSA10 レベル・スティーラー レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['PSA10です レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['PSA10のレリーフ SM-51', 'PSA', '10', 'sm51'],
    ['PSA10取れました レリーフ SM-51', 'PSA', '10', 'sm51'],
    ['レリーフ-SM-51-PSA10', 'PSA', '10', 'sm51'],
  ];
  for (const [title, company, grade, id] of cases) {
    it(title, () => {
      const r = parse(title);
      assert.deepEqual(
        [r.verdict, r.reasons, r.gradingCompany, r.grade, r.cardPrintId],
        ['accepted', [], company, grade, id],
      );
    });
  }
});

function expectReason(verdict: 'rejected' | 'needs_review', cases: [string, ReasonCode][]): void {
  for (const [title, reason] of cases) {
    it(`${reason}: ${title}`, () => {
      const r = parse(title);
      assert.equal(r.verdict, verdict, JSON.stringify(r.reasons));
      assert.ok((r.reasons as readonly ReasonCode[]).includes(reason), JSON.stringify(r.reasons));
    });
  }
}

describe('rejected titles', () => {
  expectReason('rejected', [
    ['PSA10相当 レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['PSA 10 相当 レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['PSA10狙い レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['PSA10を狙える美品 レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['ARS10+狙い レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['PSA10候補 レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['PSA10級 レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['PSA10取れるかも レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['PSA未鑑定 レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['PSA鑑定向け レリーフ SM-51', 'NOT_ACTUALLY_GRADED'],
    ['未鑑定 レリーフ SM-51 PSA9以上', 'NOT_ACTUALLY_GRADED'],
    ['PSA10 レリーフ まとめ SM-51', 'LOT'],
    ['PSA10 レリーフ SM-51 2枚セット', 'LOT'],
    ['PSA10 レリーフ SM-51 ３枚', 'LOT'],
    ['PSA10枚 レリーフ SM-51', 'LOT'],
    ['PSA10 二枚 レリーフ SM-51', 'LOT'],
    ['PSA10 レリーフ SM-51 ×2', 'LOT'],
    ['PSA 10点セット レリーフ SM-51', 'LOT'],
    ['レプリカ PSA10 レリーフ SM-51', 'COUNTERFEIT_OR_REPRINT'],
    ['レプリカカード PSA10 レリーフ SM-51', 'COUNTERFEIT_OR_REPRINT'],
    ['オリカ PSA10 レリーフ SM-51', 'COUNTERFEIT_OR_REPRINT'],
    ['proxy PSA10 レリーフ SM-51', 'COUNTERFEIT_OR_REPRINT'],
    ['復刻版 PSA10 レリーフ SM-51', 'COUNTERFEIT_OR_REPRINT'],
    ['PSA10 英語版 レリーフ SM-51', 'NON_JAPANESE_EDITION'],
    ['PSA10 アジア版 レリーフ SM-51', 'NON_JAPANESE_EDITION'],
    ['PSA10 TAEV-EN006 レリーフ', 'NON_JAPANESE_EDITION'],
    ['BGS9.5 レリーフ SM-51', 'UNSUPPORTED_GRADING_COMPANY'],
    ['PSA用ケース レリーフ SM-51', 'NOT_A_CARD'],
  ]);
  it('does not report a hoped-for grade as a grade', () => {
    const r = parse('PSA10狙い レリーフ SM-51');
    assert.equal(r.grade, null);
    assert.equal(r.gradingCompany, null);
    assert.equal(r.cardNumber, 'SM-51');
  });
});

describe('titles for review', () => {
  expectReason('needs_review', [
    ['レリーフ SM-51 美品', 'GRADING_COMPANY_NOT_FOUND'],
    ['MARS10 レリーフ SM-51', 'GRADING_COMPANY_NOT_FOUND'],
    ['PSA10 ARS10 レリーフ SM-51', 'MULTIPLE_GRADING_COMPANIES'],
    ['PSA10 BGS レリーフ SM-51', 'MULTIPLE_GRADING_COMPANIES'],
    ['PSA鑑定品 レリーフ SM-51', 'GRADE_NOT_FOUND'],
    ['PSA 12345678 レリーフ SM-51', 'GRADE_NOT_FOUND'],
    ['PSA 2005 レリーフ SM-51', 'GRADE_NOT_FOUND'],
    ['PSA 302-053 レリーフ', 'GRADE_NOT_FOUND'],
    ['PSA SM-51 10 レリーフ', 'GRADE_NOT_FOUND'],
    ['PSA 5期 レリーフ SM-51', 'GRADE_NOT_FOUND'],
    ['PSA9 PSA10 レリーフ SM-51', 'MULTIPLE_GRADES'],
    ['PSA9/10 レリーフ SM-51', 'MULTIPLE_GRADES'],
    ['PSA9 10 レリーフ SM-51', 'MULTIPLE_GRADES'],
    ['PSA9～10 レリーフ SM-51', 'MULTIPLE_GRADES'],
    ['PSA10 MINT 9 レリーフ SM-51', 'MULTIPLE_GRADES'],
    ['ARS10+レリーフ SM-51', 'GRADE_AMBIGUOUS'],
    ['ARS10 + レリーフ SM-51', 'GRADE_AMBIGUOUS'],
    ['PSA10? レリーフ SM-51', 'GRADE_AMBIGUOUS'],
    ['PSA鑑定品 3点 レリーフ SM-51', 'GRADE_AMBIGUOUS'],
    ['PSA10+ レリーフ SM-51', 'GRADE_INVALID_FOR_COMPANY'],
    ['PSA9.5 レリーフ SM-51', 'GRADE_INVALID_FOR_COMPANY'],
    ['ARS8.5 レリーフ SM-51', 'GRADE_INVALID_FOR_COMPANY'],
    ['PSA11 レリーフ SM-51', 'GRADE_INVALID_FOR_COMPANY'],
    ['PSA8 (OC) レリーフ SM-51', 'GRADE_QUALIFIER'],
    ['PSA9 PSA10狙い レリーフ SM-51', 'POSSIBLY_NOT_GRADED'],
    ['PSA10になりそう レリーフ SM-51', 'POSSIBLY_NOT_GRADED'],
    ['PSA10を目標に レリーフ SM-51', 'POSSIBLY_NOT_GRADED'],
    ['PSA10確実 レリーフ SM-51', 'POSSIBLY_NOT_GRADED'],
    ['PSA10確定級 レリーフ SM-51', 'POSSIBLY_NOT_GRADED'],
    ['PSA10 レリーフ SM-51 スリーブ2枚付き', 'POSSIBLE_LOT'],
    ['PSA10 レリーフ SM-51 完美品相当', 'POSSIBLY_NOT_GRADED'],
    ['PSA10 世界に3枚 レリーフ SM-51', 'POSSIBLE_LOT'],
    ['PSA10 連番 レリーフ SM-51', 'POSSIBLE_LOT'],
    ['PSA10 レリーフ SM-51 カード3点', 'POSSIBLE_LOT'],
    ['PSA10 レリーフ SM-51 ほか1枚', 'POSSIBLE_LOT'],
    ['PSA10 アジア レリーフ SM-51', 'POSSIBLE_NON_JAPANESE'],
    ['PSA10 レリーフ SM-51 レプリカではありません', 'POSSIBLE_REPRINT'],
    ['PSA10 レリーフ SM-51 再録', 'POSSIBLE_REPRINT'],
    ['PSA10 レリーフ SM-51 マンガスタイル カラー', 'POSSIBLE_REPRINT'],
    ['PSA10 レリーフ SM-51 ORIGINAL ARTWORK DUEL SET', 'POSSIBLE_REPRINT'],
    ['PSA10 1st Edition レリーフ SM-51', 'POSSIBLE_NON_JAPANESE'],
    ['PSA10 レリーフ 青眼の白龍', 'CARD_NUMBER_NOT_FOUND'],
    ['PSA10 レリーフ SM51', 'CARD_NUMBER_UNCERTAIN'],
    ['PSA10 レリーフ SM 51', 'CARD_NUMBER_UNCERTAIN'],
    ['PSA10 レリーフ ZZ-99', 'CARD_NUMBER_UNKNOWN'],
    ['PSA10 レリーフ LOB-E001', 'CARD_NUMBER_UNKNOWN'],
    ['PSA10 レリーフ SM-51 302-053', 'MULTIPLE_CARD_NUMBERS'],
    ['PSA10 レリーフ DUP-001', 'MULTIPLE_CARD_NUMBERS'],
    ['PSA10 TAEV-JP006', 'MULTIPLE_RARITIES'],
    ['PSA10 SM-51', 'RARITY_NOT_STATED'],
    ['PSA10 LB-01', 'RARITY_NOT_STATED'],
    ['PSA10 SM-51 ホログラフィックレア', 'RARITY_MISMATCH'],
    ['PSA10 TAEV-JP006 レリーフ ホログラフィックレア', 'RARITY_CONFLICT'],
    ['PSA10 SM-51 レリーフ ウルトラレア', 'RARITY_CONFLICT'],
    ['PSA10 SM-51 レリーフではありません', 'RARITY_CONFLICT'],
    ['PSA10 302-053 シークレットレア', 'OTHER_RARITY_STATED'],
    ['', 'GRADING_COMPANY_NOT_FOUND'],
  ]);
  it('keeps the real grade when another is only hoped for', () => {
    const r = parse('PSA9 PSA10狙い レリーフ SM-51');
    assert.deepEqual([r.gradingCompany, r.grade, r.reasons], ['PSA', '9', ['POSSIBLY_NOT_GRADED']]);
  });
  it('keeps what it could read as a suggestion', () => {
    const r = parse('PSA10 レリーフ SM51');
    assert.deepEqual([r.cardNumber, r.grade, r.cardPrintId], ['SM-51', '10', 'sm51']);
  });
});
