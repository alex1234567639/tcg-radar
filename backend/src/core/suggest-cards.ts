import { findCardNumbers, findLooseCardNumbers, lookupPrints } from './card-number.ts';
import type { CardCatalogue, CardNumberMatch } from './card-number.ts';
import { compareIds } from './ids.ts';
import { normalizeText } from './normalize.ts';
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
  readonly byKey: ReadonlyMap<string, readonly NamedCard[]>;
  /** Name lengths, longest first, by the first two characters of the key. */
  readonly lengths: ReadonlyMap<string, readonly number[]>;
}

export interface CardSuggestions {
  /** Most likely first. */
  cardIds: string[];
  matchedBy: 'number' | 'name' | null;
}

const LIMIT = 6;

// ---------- name keys ----------

interface Folded {
  key: string;
  /** Whether a word may start at this index of `key`; one more entry for the end. */
  edges: readonly boolean[];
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
  let previous = '';
  for (const c of normalizeText(text)) {
    if (c === 'ー') continue;
    if (!LETTER.test(c)) {
      previous = '';
      continue;
    }
    const script = scriptOf(c);
    edges.push(script !== previous);
    for (let i = 1; i < c.length; i++) edges.push(false);
    key += /[ァ-ヶヽヾ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) - 0x60) : c;
    previous = script;
  }
  edges.push(true);
  return { key, edges };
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
  for (const card of cards) {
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
    byKey,
    lengths: new Map([...lengths].map(([start, set]) => [start, [...set].sort((a, b) => b - a)])),
  };
}

// ---------- matching ----------

interface NameMatch {
  start: number;
  end: number;
  cards: readonly NamedCard[];
}

function findNames(title: string, { byKey, lengths }: CardNameIndex): NameMatch[] {
  const { key, edges } = fold(title);
  const common = [...key.matchAll(COMMON_PATTERN)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  // "遊戯王みかんレリーフ": the words around a short name end where it starts.
  const isEdge = (at: number) => edges[at] === true || common.some((c) => c.start === at || c.end === at);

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
      found.push({ start, end, cards });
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

function byName(title: string, parsed: ParseResult, names: CardNameIndex): string[] {
  // Without a number, a name in a different rarity than the title states is not the card for sale.
  const groups = findNames(title, names)
    .map((m) => m.cards.filter((c) => parsed.rarity === null || c.rarity === parsed.rarity));
  // One card of every name first: a name with many printings must not push out the others.
  const ids = new Set<string>();
  const longest = Math.max(0, ...groups.map((g) => g.length));
  for (let i = 0; i < longest && ids.size < LIMIT; i++) {
    for (const group of groups) if (group[i]) ids.add(group[i]!.id);
  }
  return [...ids];
}

/** Possible cards for the owner to confirm. A hint only: it never changes what parseTitle decided. */
export function suggestCards(
  title: string,
  parsed: ParseResult,
  catalogue: CardCatalogue,
  names: CardNameIndex,
): CardSuggestions {
  const numbered = byNumber(parsed, catalogue);
  if (numbered.length > 0) return { cardIds: numbered.slice(0, LIMIT), matchedBy: 'number' };
  const named = byName(title, parsed, names);
  return { cardIds: named.slice(0, LIMIT), matchedBy: named.length > 0 ? 'name' : null };
}
