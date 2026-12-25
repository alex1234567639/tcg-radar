import {
  findCardNumbers,
  findLooseCardNumbers,
  formatCardNumber,
  lookupPrints,
} from './card-number.ts';
import type { CardCatalogue } from './card-number.ts';
import { isValidGrade } from './grades.ts';
import { normalizeText } from './normalize.ts';
import type { CardPrint, GradingCompany, ParseResult, Rarity, RejectReason, ReviewReason } from './types.ts';

interface Findings {
  reject: Set<RejectReason>;
  review: Set<ReviewReason>;
}

// Replaces card numbers so that their digits cannot be read as grades.
const MASK = '¦';

const NEGATED = /^(?:品|版|カード|レア)?(?:(?:では|じゃ|でも?)\s*(?:ありません|ない|無い|ございません)|\s*(?:なし|無し|ではなく))/;

/** Reports `hard` for a plain mention and `soft` when the title negates it ("レプリカではありません"). */
function flag(text: string, pattern: RegExp, hard: () => void, soft: () => void): void {
  for (const m of text.matchAll(pattern)) {
    if (NEGATED.test(text.slice(m.index + m[0].length))) soft();
    else hard();
  }
}

// ---------- lots, fakes, editions ----------

const LOT = /まとめ(?!買)|(?<!カ|リ|オフ)セット(?!アップ)|詰め?合わ?せ|福袋|オリパ|引退品|大量|複数枚|(?<![A-Z0-9])[X×✕✖*]\s*(?:[2-9]|[1-9][0-9])(?![A-Z0-9])|[2-9]種/g;
const LOT_MAYBE = /まとめ買|連番|(?:ほか|他)に?\s*(?:1|一)\s*[枚点]|(?<!ス)ペア|コンプ/;
const COUNT_OF_CARDS = /(?<![0-9])([0-9]+|[二三四五六七八九十両]+)\s*枚(?!目)/g;
// "世界に3枚" describes scarcity and "スリーブ2枚" an extra, not the number of cards for sale.
const NOT_CARDS_FOR_SALE = /(?:(?:世界|現存|国内|POP|全|限定)[^\s]{0,4}|スリーブ|ローダー|ケース)\s*$/;

function checkLot(text: string, out: Findings): void {
  const soft = () => out.review.add('POSSIBLE_LOT');
  flag(text, LOT, () => out.reject.add('LOT'), soft);
  if (LOT_MAYBE.test(text)) soft();
  for (const m of text.matchAll(COUNT_OF_CARDS)) {
    if (/^0*1$/.test(m[1] ?? '')) continue;
    if (NOT_CARDS_FOR_SALE.test(text.slice(0, m.index))) soft();
    else out.reject.add('LOT');
  }
  // "10点" is a grade next to the company name and an item count or subgrade elsewhere.
  for (const m of text.matchAll(/(?<![0-9.])([0-9]+)点/g)) {
    if (Number(m[1]) > 1 && !GRADE_BEFORE_POINTS.test(text.slice(0, m.index))) soft();
  }
}

const FAKE = /レプリカ(?!ント)|(?<![ァ-ヶー])オリカ(?!ルコス)|オリジナルカード|プロキシ|偽物|模造|コピー(?:カード|品)|自作|復刻|リプリント|海賊版|PROXY|REPLICA|ORICA|REPRINT/g;
const REPRINTED = /(?<!未)再録(?!\s*(?:なし|無し|無|され|ありません))/;

// The 2026 "manga style" cards share their names with cards worth up to a hundred times as much, and
// sellers leave their numbers out.
const MANGA_STYLE = /(?:マンガ|漫画)\s*(?:スタイル|風|版)|MANGA[ -]?STYLE|(?:ART ?WORK|アートワーク)\s*(?:DUEL|デュエル)\s*(?:SET|セット)|原作絵/;

/** Whether the title names a later printing of a card. Expects normalized text. */
export const namesLaterPrinting = (text: string): boolean => MANGA_STYLE.test(text);

const FOREIGN = /英語版|英版|北米版|米国版|欧州版|アジア版|海外版|韓国版|韓国語|中国版|中国語|ENGLISH|KOREAN/g;
const FOREIGN_MAYBE = /英語(?!版)|アジア(?!版)|(?<![A-Z0-9])1ST ?ED/;

const NOT_A_CARD = /空ケース|(?:ケース|ラベル|写真|画像)のみ|用ケース/;

function checkKind(text: string, out: Findings): void {
  flag(text, FAKE, () => out.reject.add('COUNTERFEIT_OR_REPRINT'), () => out.review.add('POSSIBLE_REPRINT'));
  if (REPRINTED.test(text) || namesLaterPrinting(text)) out.review.add('POSSIBLE_REPRINT');
  flag(text, FOREIGN, () => out.reject.add('NON_JAPANESE_EDITION'), () => out.review.add('POSSIBLE_NON_JAPANESE'));
  if (FOREIGN_MAYBE.test(text)) out.review.add('POSSIBLE_NON_JAPANESE');
  if (NOT_A_CARD.test(text)) out.reject.add('NOT_A_CARD');
}

// ---------- grading company and grade ----------

const COMPANY = /(?<![A-Z])(PSA|ARS)(?![A-Z])/g;
const OTHER_COMPANY = /(?<![A-Z])(?:BGS|CGC|SGC|BECKETT)(?![A-Z])|ベケット/;

const BETWEEN = /(?:[\s:・\-\[\]()「」【】『』<>《》]|鑑定済み?品?|鑑定品|鑑定書?|グレード|GRADE|評価|スコア|GEM|MINT|MT|NM|EX|VG|GOOD|FAIR|POOR|PR)*/;
const BETWEEN_START = new RegExp(`^${BETWEEN.source}`);
const GRADE_BEFORE_POINTS = new RegExp(`(?<![A-Z])(?:PSA|ARS)(?:10|[1-9])?${BETWEEN.source}$`);
// A number followed by one of these counts something and is not a grade.
const COUNTER = '\\s?枚|[年月円万千個冊回連歳才件種倍番位期弾箱代つ%]|日(?!本)|人(?!気)|本(?!物)|セット|周年';
const NOT_COUNTED = `(?!\\d|\\.\\d|${COUNTER})`;
const NUMBER = new RegExp(`^(\\d+(?:\\.\\d+)?)${NOT_COUNTED}`);

const NOUN = '(?:点|評価|グレード|鑑定)?';
const PARTICLE = '(?:の|が|を|も|は|に|と|への)?';
const HOPED_FOR = new RegExp(
  `^\\s*${NOUN}\\s*${PARTICLE}(?:\\s*(?:十分|充分)に?)?\\s*(?:相当|狙(?!撃)|候補|以上|目指|期待|可能性|未鑑定)` +
    `|^${NOUN}${PARTICLE}(?:級|レベル|クラス|クオリティ|品質|並|同等|予想|有望|見込|提出|出し|出す|向け|用|前(?!期)|待ち|かも|挑戦|チャレンジ` +
    `|(?:取|と)れ(?!ました|た)|(?:い|行)け|では?な|ではあ|じゃな)`,
);
// "PSA10になりそう", "PSA10確実": a sentence about a grade, or a promise, rather than a label.
const UNCERTAIN_AFTER = /^点?(?:(?!の|です|でし|(?:が|を)?(?:取得|獲得)|(?:が|を)?(?:取|と)れ(?:ました|た))[ぁ-ん]|\s*(?:確定|確実|濃厚|出る|出そう|目標))/;
const HOPED_FOR_ANYWHERE = /相当|狙[いえう]|候補/;
const UNGRADED = /未鑑定|鑑定(?:なし|無し|していません|してません|前|待ち|出し|予定|用|向け)/;

const PLUS = /^(?:\+|プラス)/;
const PLUS_ENDS = /^(?:$|[\s)\]】」』>》、。!¦]|鑑定|点)/;
const SECOND_GRADE = new RegExp(
  `^点?(?:\\s*(?:[\\/~〜,、・&\\-]|OR|か|または|と)\\s*(\\d{1,2}(?:\\.5)?)${NOT_COUNTED}` +
    `|\\s+(\\d{1,2}(?:\\.5)?)(?=$|[\\s)\\]】]))`,
);
const QUALIFIER = /^\s*[(\[]?\s*(?:OC|MC|ST|PD|OF|MK)(?![A-Z0-9])/;
const LABELLED_GRADE = new RegExp(`(?<![A-Z])(?:MINT|MT)[ -]*(\\d{1,2}(?:\\.5)?)${NOT_COUNTED}`, 'g');

const stripZero = (n: string): string => n.replace(/\.0+$/, '');

function findGrading(text: string, out: Findings): { company: GradingCompany | null; grade: string | null } {
  const companies = new Set<GradingCompany>();
  const grades = new Set<string>();
  let hoped = false;
  let ambiguous = false;

  for (const m of text.matchAll(COMPANY)) {
    const company = m[1] as GradingCompany;
    const tail = text.slice(m.index + m[0].length);
    if (HOPED_FOR.test(tail)) {
      hoped = true;
      continue;
    }
    const between = BETWEEN_START.exec(tail)?.[0] ?? '';
    const number = NUMBER.exec(tail.slice(between.length))?.[1];
    // Three or more digits are a certificate number or a year.
    if (number === undefined || /^\d{3}/.test(number)) {
      companies.add(company);
      continue;
    }

    let rest = tail.slice(between.length + number.length);
    let grade = stripZero(number);
    const plus = PLUS.exec(rest);
    if (plus) {
      rest = rest.slice(plus[0].length);
      grade += '+';
      // "ARS10+おまけ" may be a 10 with a bonus item or a 10+.
      if (!PLUS_ENDS.test(rest)) ambiguous = true;
    } else if (/^\s+\+/.test(rest)) {
      ambiguous = true;
    }
    if (HOPED_FOR.test(rest)) {
      hoped = true;
      continue;
    }
    companies.add(company);
    if (UNCERTAIN_AFTER.test(rest)) out.review.add('POSSIBLY_NOT_GRADED');
    if (/^\s*\?/.test(rest)) ambiguous = true;
    // "鑑定品 3点" reads as three items as easily as grade 3.
    if (/^点/.test(rest) && /鑑定(?:品|済)/.test(between)) ambiguous = true;
    if (QUALIFIER.test(rest)) out.review.add('GRADE_QUALIFIER');
    grades.add(grade);
    const second = SECOND_GRADE.exec(rest);
    const other = second?.[1] ?? second?.[2];
    if (other !== undefined) grades.add(other);
  }

  if (grades.size > 0) {
    for (const m of text.matchAll(LABELLED_GRADE)) {
      grades.add(m[1] ?? '');
    }
  }

  const ungraded = UNGRADED.test(text);
  if (grades.size === 0 && (hoped || ungraded)) {
    out.reject.add('NOT_ACTUALLY_GRADED');
  } else if (hoped || ungraded || HOPED_FOR_ANYWHERE.test(text)) {
    out.review.add('POSSIBLY_NOT_GRADED');
  }

  const other = OTHER_COMPANY.test(text);
  if (companies.size === 0 && other) out.reject.add('UNSUPPORTED_GRADING_COMPANY');
  else if (companies.size === 0) out.review.add('GRADING_COMPANY_NOT_FOUND');
  else if (companies.size > 1 || other) out.review.add('MULTIPLE_GRADING_COMPANIES');

  if (grades.size === 0) out.review.add('GRADE_NOT_FOUND');
  if (grades.size > 1) out.review.add('MULTIPLE_GRADES');
  if (ambiguous) out.review.add('GRADE_AMBIGUOUS');

  const company = companies.size === 1 && !other ? ([...companies][0] ?? null) : null;
  let grade = grades.size === 1 && !ambiguous ? ([...grades][0] ?? null) : null;
  if (company && grade && !isValidGrade(company, grade)) {
    out.review.add('GRADE_INVALID_FOR_COMPANY');
    grade = null;
  }
  return { company, grade };
}

// ---------- card number and rarity ----------

const RARITY_WORDS: Readonly<Record<Rarity, RegExp>> = {
  relief: /レリ[ー-]フ|アルティメット\s?レア|RELIEF|ULTIMATE RARE/g,
  holographic: /ホログラフィック|ゴースト\s?レア|HOLOGRAPHIC|GHOST RARE/g,
};
const OTHER_RARITY = /(?:スーパー|ノーマル|ゴールド)\s?レア|ウルトラ|シークレット|パラレル|ウルシク|(?:ULTRA|SUPER|SECRET|GOLD) RARE|PARALLEL/;

function findStatedRarity(text: string, out: Findings): Rarity | null {
  const stated = new Set<Rarity>();
  let conflict = false;
  for (const rarity of ['relief', 'holographic'] as const) {
    flag(text, RARITY_WORDS[rarity], () => stated.add(rarity), () => (conflict = true));
  }
  const other = OTHER_RARITY.test(text);
  if (conflict || stated.size > 1 || (stated.size === 1 && other)) {
    out.review.add('RARITY_CONFLICT');
    return null;
  }
  if (other) out.review.add('OTHER_RARITY_STATED');
  return [...stated][0] ?? null;
}

function resolvePrint(
  text: string,
  catalogue: CardCatalogue,
  out: Findings,
): { masked: string; cardNumber: string | null; prints: readonly CardPrint[] } {
  let matches = findCardNumbers(text);
  if (matches.length === 0) {
    matches = findLooseCardNumbers(text).filter((m) => lookupPrints(catalogue, m).length > 0);
    if (matches.length > 0) out.review.add('CARD_NUMBER_UNCERTAIN');
  }
  let masked = text;
  for (const m of matches) masked = masked.slice(0, m.start) + MASK.repeat(m.end - m.start) + masked.slice(m.end);

  if (matches.some((m) => m.region !== '' && m.region !== 'JP')) out.reject.add('NON_JAPANESE_EDITION');

  // "TAEV-006" and "TAEV-JP006" in one title are the same card.
  const numbers = new Set<string>();
  const prints = new Map<string, CardPrint>();
  for (const m of matches) {
    const found = lookupPrints(catalogue, m);
    if (found.length === 0) numbers.add(formatCardNumber(m));
    for (const p of found) {
      numbers.add(p.cardNumber);
      prints.set(p.id, p);
    }
  }
  if (numbers.size === 0) out.review.add('CARD_NUMBER_NOT_FOUND');
  if (numbers.size > 1) out.review.add('MULTIPLE_CARD_NUMBERS');
  if (numbers.size !== 1) return { masked, cardNumber: null, prints: [] };
  if (prints.size === 0) out.review.add('CARD_NUMBER_UNKNOWN');
  return { masked, cardNumber: [...numbers][0] ?? null, prints: [...prints.values()] };
}

function choosePrint(prints: readonly CardPrint[], stated: Rarity | null, out: Findings): CardPrint | null {
  if (prints.length === 0) return null;
  if (stated) {
    const matching = prints.filter((p) => p.rarity === stated);
    if (matching.length === 0) out.review.add('RARITY_MISMATCH');
    if (matching.length > 1) out.review.add('MULTIPLE_RARITIES');
    return matching.length === 1 ? (matching[0] ?? null) : null;
  }
  if (out.review.has('RARITY_CONFLICT') || out.review.has('OTHER_RARITY_STATED')) return null;
  if (prints.length > 1) {
    out.review.add('MULTIPLE_RARITIES');
    return null;
  }
  const only = prints[0] ?? null;
  // The number alone proves the rarity only if no other rarity was ever printed under it.
  if (only && only.otherRarities !== 'none') {
    out.review.add('RARITY_NOT_STATED');
    return null;
  }
  return only;
}

export function parseTitle(title: string, catalogue: CardCatalogue): ParseResult {
  const text = normalizeText(title);
  const out: Findings = { reject: new Set(), review: new Set() };

  const { masked, cardNumber, prints } = resolvePrint(text, catalogue, out);
  checkLot(masked, out);
  checkKind(masked, out);
  const { company, grade } = findGrading(masked, out);
  const stated = findStatedRarity(masked, out);
  const print = choosePrint(prints, stated, out);

  const fields = {
    normalizedTitle: text,
    gradingCompany: company,
    grade,
    cardNumber,
    rarity: print?.rarity ?? stated,
    cardPrintId: print?.id ?? null,
  };
  if (out.reject.size > 0) return { ...fields, verdict: 'rejected', reasons: [...out.reject] };
  if (out.review.size > 0) return { ...fields, verdict: 'needs_review', reasons: [...out.review] };
  if (!company || !grade || !cardNumber || !print) {
    throw new Error('Unreachable: a missing field must have produced a review reason');
  }
  return {
    verdict: 'accepted',
    reasons: [],
    normalizedTitle: text,
    gradingCompany: company,
    grade,
    cardNumber,
    rarity: print.rarity,
    cardPrintId: print.id,
  };
}
