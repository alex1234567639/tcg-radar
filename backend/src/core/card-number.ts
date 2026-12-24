import { normalizeText } from './normalize.ts';
import type { CardPrint } from './types.ts';

export interface CardNumber {
  prefix: string;
  /** 'JP', another region such as 'EN', or '' when none is written. */
  region: string;
  /** What follows the region, e.g. '006' or 'Y01'. */
  suffix: string;
}

export interface CardNumberMatch extends CardNumber {
  start: number;
  end: number;
}

const REGIONS = 'JP|EN|AE|KR|DE|FR|IT|SP|PT|SC|TC';
const START = '(?<![A-Z0-9])(?<![A-Z0-9]-)';
const END = '(?![A-Z0-9]|-[0-9])';
const PREFIX = '(?=[0-9]{0,5}[A-Z])[A-Z0-9]{2,6}';

// Group order in each pattern: prefix, region, suffix.
const WITH_REGION_HYPHEN = `(${PREFIX}) ?- ?(${REGIONS})( ?[A-Z]?[0-9]{2,3})`;
const WITH_REGION_LOOSE = `(${PREFIX}) ?(JP|EN|AE|KR)( ?[A-Z]?[0-9]{2,3})`;
const NO_REGION = `(${PREFIX}) ?- ?()([A-Z]?[0-9]{2,3})`;
const DIGITS_ONLY = `([0-9]{3}) ?- ?()([0-9]{3})`;
const PATTERNS = [WITH_REGION_HYPHEN, WITH_REGION_LOOSE, NO_REGION, DIGITS_ONLY];

const NOT_A_SET_CODE = /^(?:PSA|ARS|BGS|CGC|SGC|GEM|MINT|MT|NM|VOL|LV|NO|POP|ATK|DEF|CERT)\d*$/;

export function formatCardNumber(n: CardNumber): string {
  return `${n.prefix}-${n.region}${n.suffix}`;
}

function toMatch(m: RegExpExecArray): CardNumberMatch | null {
  const [whole, prefix = '', region = '', suffix = ''] = m;
  if (NOT_A_SET_CODE.test(prefix)) return null;
  return { prefix, region, suffix: suffix.trim(), start: m.index, end: m.index + whole.length };
}

/** Finds card numbers written with a hyphen or a region code. Expects normalized text. */
export function findCardNumbers(text: string): CardNumberMatch[] {
  const found: CardNumberMatch[] = [];
  for (const pattern of PATTERNS) {
    for (const m of text.matchAll(new RegExp(START + pattern + END, 'g'))) {
      const match = toMatch(m);
      if (match && !found.some((f) => match.start < f.end && f.start < match.end)) found.push(match);
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Finds "SM51" or "SM 51". Too loose to trust: callers must check the catalogue and ask a human. */
export function findLooseCardNumbers(text: string): CardNumberMatch[] {
  const re = new RegExp(`${START}([A-Z][A-Z0-9]{1,5}) ?()([0-9]{2,3})(?![A-Z0-9-])`, 'g');
  return [...text.matchAll(re)].map(toMatch).filter((m) => m !== null);
}

export function parseCardNumber(input: string): CardNumber | null {
  const text = normalizeText(input);
  const m = findCardNumbers(text)[0];
  if (!m || m.start !== 0 || m.end !== text.length) return null;
  return { prefix: m.prefix, region: m.region, suffix: m.suffix };
}

export interface CardCatalogue {
  /** Prints by card number with the JP region removed. */
  readonly byLooseNumber: ReadonlyMap<string, readonly CardPrint[]>;
}

export function buildCatalogue(prints: Iterable<CardPrint>): CardCatalogue {
  const byLooseNumber = new Map<string, CardPrint[]>();
  for (const print of prints) {
    const n = parseCardNumber(print.cardNumber);
    if (!n) throw new RangeError(`Unreadable card number in catalogue: ${print.cardNumber}`);
    if (n.region !== '' && n.region !== 'JP') {
      throw new RangeError(`Non-Japanese card number in catalogue: ${print.cardNumber}`);
    }
    const key = `${n.prefix}-${n.suffix}`;
    const list = byLooseNumber.get(key) ?? [];
    list.push({ ...print, cardNumber: formatCardNumber(n) });
    byLooseNumber.set(key, list);
  }
  return { byLooseNumber };
}

/** A number written without JP also matches the JP print; one written with JP matches only that. */
export function lookupPrints(catalogue: CardCatalogue, n: CardNumber): readonly CardPrint[] {
  const prints = catalogue.byLooseNumber.get(`${n.prefix}-${n.suffix}`) ?? [];
  return n.region === '' ? prints : prints.filter((p) => p.cardNumber === formatCardNumber(n));
}
