import { findCardNumbers, findLooseCardNumbers, lookupPrints } from './card-number.ts';
import type { CardCatalogue, CardNumberMatch } from './card-number.ts';
import { compareIds } from './ids.ts';
import { normalizeText } from './normalize.ts';
import { namesLaterPrinting } from './parse-title.ts';
import type { NameLocale } from './search.ts';
import type { CardPrint, ParseResult, Rarity } from './types.ts';

export interface NamedCard {
  id: string;
  cardNumber: string;
  rarity: Rarity;
  names: Record<NameLocale, string | null>;
  aliases: readonly string[];
}

export interface CardNameIndex {
  /** Every card, also those without a usable name. */
  readonly byId: ReadonlyMap<string, NamedCard>;
  readonly byKey: ReadonlyMap<string, readonly NamedCard[]>;
  /** Name lengths, longest first, by the first two characters of the key. */
  readonly lengths: ReadonlyMap<string, readonly number[]>;
}

export interface CardSuggestions {
  /** Most likely first. */
  cardIds: string[];
  matchedBy: 'number' | 'name' | null;
  /** The title contradicts these cards, or matches them only loosely: each one needs a look of its own. */
  doubtful: boolean;
}

const LIMIT = 6;

// ---------- name keys ----------

interface Folded {
  key: string;
  /** Whether a word may start at this index of `key`; one more entry for the end. */
  edges: readonly boolean[];
  /** Whether the text is really separated there. A middle dot or a hyphen joins two parts of one name. */
  breaks: readonly boolean[];
}

const LETTER = /[\p{L}\p{N}]/u;

function scriptOf(c: string): string {
  if (/[A-Z]/.test(c)) return 'latin';
  if (/\p{N}/u.test(c)) return 'digit';
  if (/[ァ-ヿ]/.test(c)) return 'katakana';
  if (/[ぁ-ゟ]/.test(c)) return 'hiragana';
  return 'other';
}

/** Letters and digits only, one kind of kana, no long-vowel marks: sellers write all of these differently. */
function fold(text: string): Folded {
  let key = '';
  const edges: boolean[] = [];
  const breaks: boolean[] = [];
  let previous = '';
  let apart = true;
  const isLatin = (script: string) => script === 'latin' || script === 'digit';
  let last = '';
  for (const c of normalizeText(text)) {
    if (c === 'ー') continue;
    if (!LETTER.test(c)) {
      previous = '';
      if (!/[・･·•=-]/.test(c)) apart = true;
      continue;
    }
    const script = scriptOf(c);
    edges.push(script !== previous);
    breaks.push(apart || isLatin(script) !== isLatin(last));
    apart = false;
    last = script;
    for (let i = 1; i < c.length; i++) {
      edges.push(false);
      breaks.push(false);
    }
    key += /[ァ-ヶヽヾ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) - 0x60) : c;
    previous = script;
  }
  edges.push(true);
  breaks.push(true);
  return { key, edges, breaks };
}

/** Words found in the titles of all kinds of cards. A name made of these alone says nothing. */
const COMMON = [
  '遊戯王', '遊戲王', 'デュエルモンスターズ', 'オフィシャルカードゲーム', 'ラッシュデュエル', 'コナミ', 'KONAMI', 'YUGIOH', 'OCG', 'TCG',
  'PSA', 'ARS', 'BGS', 'CGC', 'GEM', 'MINT', 'GRADE', '鑑定済み', '鑑定済', '鑑定品', '鑑定書', '鑑定', 'グレード', '評価', '最高',
  'アルティメットレア', 'アルティメット', 'レリーフ', 'ゴーストレア', 'ゴースト', 'ホログラフィックレア', 'ホログラフィック', 'ホロ',
  'ウルトラレア', 'シークレットレア', 'スーパーレア', 'ウルトラ', 'シークレット', 'スーパー', 'パラレル', 'ノーマル', 'レア',
  'ULTIMATE', 'RELIEF', 'GHOST', 'HOLOGRAPHIC', 'HOLO', 'ULTRA', 'SECRET', 'SUPER', 'PARALLEL', 'RARE', 'CARD', 'CARDS', 'THE',
  '浮雕', '雷射', '日本語', '日本', '日版', 'JAPANESE', 'JAPAN', '初期', '絶版', '極美品', '美品', '完美品', '新品', '未使用', '中古', '希少', '限定',
  'カード', 'モンスター', '効果', '融合', '儀式', 'シンクロ', '魔法', '罠', '送料無料', '送料込み', '匿名配送', '即決', '即購入', 'SOLD',
].map((w) => fold(w).key).sort((a, b) => b.length - a.length);
const COMMON_PATTERN = new RegExp(COMMON.join('|'), 'g');

type Strictness = 'free' | 'whole-word' | 'unusable';

/** Short names turn up inside other words, so they must stand alone; the shortest cannot be trusted at all. */
function strictnessOf(key: string): Strictness {
  if (!/\p{L}/u.test(key) || key.replace(COMMON_PATTERN, '') === '') return 'unusable';
  if (/^[A-Z\p{N}]+$/u.test(key)) return key.length >= 3 ? 'whole-word' : 'unusable';
  if (/^[ぁ-ゟ]+$/.test(key)) return key.length < 3 ? 'unusable' : key.length === 3 ? 'whole-word' : 'free';
  return key.length < 2 ? 'unusable' : key.length === 2 ? 'whole-word' : 'free';
}

const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Build once per catalogue load. */
export function buildCardNameIndex(cards: Iterable<NamedCard>): CardNameIndex {
  const byKey = new Map<string, NamedCard[]>();
  const lengths = new Map<string, Set<number>>();
  const byId = new Map<string, NamedCard>();
  for (const card of cards) {
    byId.set(card.id, card);
    const names = [card.names.ja, card.names['zh-TW'], card.names.en, ...card.aliases];
    for (const key of new Set(names.map((n) => fold(n ?? '').key))) {
      if (strictnessOf(key) === 'unusable') continue;
      const same = byKey.get(key) ?? [];
      same.push(card);
      byKey.set(key, same);
      const start = key.slice(0, 2);
      lengths.set(start, (lengths.get(start) ?? new Set()).add(key.length));
    }
  }
  for (const same of byKey.values()) {
    same.sort((a, b) =>
      text(a.cardNumber, b.cardNumber) || -text(a.rarity, b.rarity) || compareIds(a.id, b.id));
  }
  return {
    byId,
    byKey,
    lengths: new Map([...lengths].map(([start, set]) => [start, [...set].sort((a, b) => b - a)])),
  };
}

// ---------- matching ----------

interface NameMatch {
  start: number;
  end: number;
  cards: readonly NamedCard[];
  /** Nothing else is attached to the name, which would make it part of a longer one. */
  alone: boolean;
}

function findNames(title: string, { byKey, lengths }: CardNameIndex): NameMatch[] {
  const { key, edges, breaks } = fold(title);
  const common = [...key.matchAll(COMMON_PATTERN)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  // "遊戯王みかんレリーフ": the words around a short name end where it starts.
  const besideCommon = new Set(common.flatMap((c) => [c.start, c.end]));
  const isEdge = (at: number) => edges[at] === true || besideCommon.has(at);
  const isApart = (at: number) => breaks[at] === true || besideCommon.has(at);

  const found: NameMatch[] = [];
  for (let start = 0; start < key.length - 1; start++) {
    for (const length of lengths.get(key.slice(start, start + 2)) ?? []) {
      const end = start + length;
      if (end > key.length) continue;
      const name = key.slice(start, end);
      const cards = byKey.get(name);
      if (!cards) continue;
      if (common.some((c) => c.start <= start && end <= c.end)) continue;
      if (strictnessOf(name) === 'whole-word' && !(isEdge(start) && isEdge(end))) continue;
      found.push({ start, end, cards, alone: isApart(start) && isApart(end) });
    }
  }
  // The longest name wins, so that a name inside a longer one is not reported as well.
  const kept: NameMatch[] = [];
  for (const m of found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)) {
    if (!kept.some((k) => m.start < k.end && k.start < m.end)) kept.push(m);
  }
  return kept;
}

function byNumber(parsed: ParseResult, catalogue: CardCatalogue): string[] {
  const lookup = (matches: readonly CardNumberMatch[]): CardPrint[] => matches.flatMap((m) => [...lookupPrints(catalogue, m)]);
  let prints = lookup(findCardNumbers(parsed.normalizedTitle));
  if (prints.length === 0) prints = lookup(findLooseCardNumbers(parsed.normalizedTitle));
  // A misprinted rarity is likelier than a misprinted number, so the other rarity stays, but last.
  const stated = (p: CardPrint): number => (parsed.rarity !== null && p.rarity === parsed.rarity ? 0 : 1);
  return [...new Set(prints.sort((a, b) => stated(a) - stated(b)).map((p) => p.id))];
}

function byName(matches: readonly NameMatch[], parsed: ParseResult): string[] {
  // Without a number, a name in a different rarity than the title states is not the card for sale.
  const groups = matches.map((m) => m.cards.filter((c) => parsed.rarity === null || c.rarity === parsed.rarity));
  // One card of every name first: a name with many printings must not push out the others.
  const ids = new Set<string>();
  const longest = Math.max(0, ...groups.map((g) => g.length));
  for (let i = 0; i < longest && ids.size < LIMIT; i++) {
    for (const group of groups) if (group[i]) ids.add(group[i]!.id);
  }
  return [...ids];
}

// ---------- doubts ----------

/** Rarities as sellers shorten them. parseTitle only knows the full words. */
const RARITY_HINTS: Readonly<Record<Rarity, RegExp>> = {
  relief: /レリ[ー-]?フ|レリ(?![ァ-ヶー])|アルティ|浮雕|RELIEF|ULTIMATE|(?<![A-Z0-9-])(?:UL|UTR)(?![A-Z0-9-])/,
  holographic: /(?<![ァ-ヶ])ホロ(?:グラ|\s?レア|(?![ァ-ヶ]))|ゴースト|雷射|HOLO|GHOST|(?<![A-Z0-9-])(?:HR|GR)(?![A-Z0-9-])/,
};
const UNTRACKED_HINT =
  /ウルトラ|(?<![ァ-ヶ])(?:ウル)?シク(?![ァ-ヶ])|シークレット|スーパー|(?<![ァ-ヶ])(?:スー|ノー)レア|ノーマル|パラ(?:レル|(?![ァ-ヶ]))|(?:プレミアム\s?)?ゴールド\s?レア|プレミアム\s?ゴールド|ミレニアム\s?レア|KC\s?レア|グランドマスター|ステンレス|オーバー\s?フレーム|ク[ォオ]ーター\s?センチュリー|コレクターズ|プリズマ|エクストラ\s?シク|亮面|金亮|銀亮|金閃|半鑽|ULTRA|SECRET|SUPER|PARALLEL|(?<![A-Z0-9-])(?:UR|SR|SE|SCR|SER|PSER|NR|CR|GMR|PGR|QC|QCSE|QCSR|20TH|25TH)(?![A-Z0-9-])/;
/** "パラ傷なし", "スーパー美品": the condition of the card, not its rarity. */
const CONDITION = /(?:パラ(?:レル)?|ホロ|スーパー|ウルトラ)\s?(?:(?:面|部分?)?の?(?:線?(?:傷|キズ|きず|スレ|擦れ|欠け|剥(?:が|げ))|ハゲ)|(?:極|超|完)?美品|美しい|綺麗|きれい|キレイ)/g;
const SHORT_NAME = 3;

/** Whether the title hints at a rarity that one of the candidates does not have. */
function hintsAtOtherRarity(title: string, cards: readonly NamedCard[]): boolean {
  let text = normalizeText(title);
  // A name such as "ウルトラ…" is no hint.
  for (const c of cards) {
    for (const name of [c.names.ja, c.names['zh-TW'], c.names.en, ...c.aliases]) {
      const own = normalizeText(name ?? '');
      if (own.length > SHORT_NAME) text = text.replaceAll(own, ' ');
    }
  }
  text = text.replace(CONDITION, ' ');
  return UNTRACKED_HINT.test(text) ||
    cards.some((c) => RARITY_HINTS[c.rarity === 'relief' ? 'holographic' : 'relief'].test(text));
}

const sameNumber = (a: NamedCard, b: NamedCard): boolean => a.cardNumber === b.cardNumber;

/** Whether no single card explains every name in the title. */
function namesSeveralCards(matches: readonly NameMatch[]): boolean {
  const [first, ...rest] = matches;
  return first !== undefined && !first.cards.some((c) => rest.every((m) => m.cards.some((d) => sameNumber(c, d))));
}

/** Possible cards for the owner to confirm. A hint only: it never changes what parseTitle decided. */
export function suggestCards(
  title: string,
  parsed: ParseResult,
  catalogue: CardCatalogue,
  names: CardNameIndex,
): CardSuggestions {
  const matches = findNames(title, names);
  const numbered = byNumber(parsed, catalogue).slice(0, LIMIT);
  const cardIds = numbered.length > 0 ? numbered : byName(matches, parsed).slice(0, LIMIT);
  if (cardIds.length === 0) return { cardIds, matchedBy: null, doubtful: false };

  const cards = cardIds.map((id) => names.byId.get(id)).filter((c) => c !== undefined);
  const loose = matches.some((m) => !m.alone) || namesSeveralCards(matches) || hintsAtOtherRarity(title, cards);
  if (numbered.length > 0) {
    const others = matches.some((m) => !m.cards.some((c) => cards.some((d) => sameNumber(c, d))));
    const uncertain = parsed.reasons.some((r) => r === 'CARD_NUMBER_UNCERTAIN' || r === 'MULTIPLE_CARD_NUMBERS');
    return { cardIds, matchedBy: 'number', doubtful: loose || others || uncertain };
  }
  // The title has a number that no card here has: the names may just be alike.
  const contradicted = findCardNumbers(parsed.normalizedTitle).length > 0;
  const short = matches.some((m) => m.end - m.start <= SHORT_NAME);
  const later = namesLaterPrinting(parsed.normalizedTitle);
  return { cardIds, matchedBy: 'name', doubtful: loose || contradicted || short || later };
}

/**
 * Takes back an accepted title that also has the whole name of another card in the catalogue: the
 * number or the name is wrong, and only the picture can tell which. Names shared by several cards,
 * nicknames, and names inside a longer one do not count as another card's. A title that hints at
 * another rarity than the card's is taken back too.
 */
export function checkCardName(title: string, parsed: ParseResult, names: CardNameIndex): ParseResult {
  if (parsed.verdict !== 'accepted') return parsed;
  const matches = findNames(title, names);
  const own = matches.filter((m) => m.cards.some((c) => c.id === parsed.cardPrintId || c.cardNumber === parsed.cardNumber));
  if (own.length === matches.length) {
    // "ホロ" on a relief card: parseTitle knows the full words only, and would file it as relief.
    const card = names.byId.get(parsed.cardPrintId);
    if (!card || !hintsAtOtherRarity(title, [card])) return parsed;
    return { ...parsed, verdict: 'needs_review', reasons: ['RARITY_MISMATCH'], cardPrintId: null };
  }
  return {
    ...parsed,
    verdict: 'needs_review',
    reasons: [own.length > 0 ? 'MULTIPLE_CARD_NAMES' : 'CARD_NAME_MISMATCH'],
    cardPrintId: null,
  };
}
