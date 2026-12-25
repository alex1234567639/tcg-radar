// Reads the sold listings out of a search-results page that the owner copied in the browser.
//
// NOT YET CHECKED AGAINST REAL PAGES. The rules follow public knowledge of the three sites, and every
// sample in the tests is invented. They rely on item links, never on class names or on a fixed order.
//
// Text that lies between two items could belong to either. A price or date given to the wrong item
// looks perfectly normal, so when the evidence is unclear the value stays null.

import { findCardNumbers } from './card-number.ts';
import { addDays, daysBetween, makeDate, toTokyoDate } from './dates.ts';
import { normalizeText } from './normalize.ts';
import type { TokyoDate } from './types.ts';

// The core is typechecked without DOM or Node types; both runtimes provide this global.
declare const URL: new (input: string, base?: string) => {
  protocol: string;
  hostname: string;
  pathname: string;
  port: string;
  username: string;
  password: string;
};

export type PastePlatform = 'mercari' | 'yahoo_auction' | 'snkrdunk';
export const PASTE_PLATFORMS: readonly PastePlatform[] = ['mercari', 'yahoo_auction', 'snkrdunk'];

/** The pasted fragment in reading order. `break`: edges of block elements, <br>, table cells and rows. */
export type PasteToken =
  | { type: 'text'; text: string }
  | { type: 'link'; href: string }
  | { type: 'endlink' }
  | { type: 'image'; alt: string }
  | { type: 'break' };

export interface PastedListing {
  platformId: PastePlatform;
  listingId: string;
  /** Canonical address, without tracking parameters. */
  url: string;
  title: string;
  priceJpy: number | null;
  soldOn: TokyoDate | null;
  soldOnApprox: boolean;
  /** The text of this very item says that it was sold. */
  soldStated: boolean;
}

export interface PasteResult {
  listings: PastedListing[];
  /** Items with a link but no readable title. */
  unreadable: number;
  /** Why no item link was recognized at all. */
  problem: 'EMPTY' | 'NO_LINKS' | 'UNKNOWN_SITE' | null;
}

const MAX_TITLE = 1000;
const MAX_LINE = 2000;
const MAX_HREF = 2000;
const MAX_PRICE = 2_147_483_647; // PostgreSQL integer

// ---------- item links ----------

const LISTING_ID: Readonly<Record<PastePlatform, RegExp>> = {
  // Personal items are m + digits; shop products have a longer mixed id.
  mercari: /^(?:m\d{1,15}|(?!m\d+$)[A-Za-z0-9]{10,40})$/,
  yahoo_auction: /^(?:[a-z]{1,2}\d{1,12}|\d{6,12})$/,
  // Product and used-item number, because the address needs both.
  snkrdunk: /^\d{1,12}-\d{1,15}$/,
};

export function isPasteListingId(platform: PastePlatform, id: string): boolean {
  return LISTING_ID[platform].test(id);
}

export function listingUrl(platform: PastePlatform, id: string): string {
  if (!isPasteListingId(platform, id)) throw new RangeError(`Invalid ${platform} listing id: ${id.slice(0, 60)}`);
  switch (platform) {
    case 'mercari':
      return `https://jp.mercari.com/${/^m\d+$/.test(id) ? 'item' : 'shops/product'}/${id}`;
    case 'yahoo_auction':
      return `https://auctions.yahoo.co.jp/jp/auction/${id}`;
    case 'snkrdunk':
      return `https://snkrdunk.com/apparels/${id.replace('-', '/used/')}`;
  }
}

const HOSTS: Readonly<Record<PastePlatform, RegExp>> = {
  mercari: /^jp\.mercari\.com$/,
  yahoo_auction: /^(?:page\d*\.)?auctions\.yahoo\.co\.jp$/,
  snkrdunk: /^(?:www\.)?snkrdunk\.com$/,
};
const LOCALE = '(?:/[a-z]{2}(?:-[A-Za-z]{2,4})?)?';
const PATHS: Readonly<Record<PastePlatform, RegExp>> = {
  mercari: new RegExp(`^${LOCALE}/(?:item/(m\\d+)|shops/product/([A-Za-z0-9]+))/?$`),
  yahoo_auction: /^\/jp\/auction\/([A-Za-z0-9]+)\/?$/,
  snkrdunk: /^\/apparels\/(\d+)\/used\/(\d+)\/?$/,
};
/** SNKRDUNK's page for a product, not for one sale. */
const CATALOGUE_PAGE = /^\/(?:[a-z]{2}\/)?(?:apparels|products|trading-cards|sneakers)\/([^/]+)/;
/** Yahoo's results mix in items of its flea market, a different platform with its own ids. */
const FLEA_MARKET = /^paypayfleamarket\.yahoo\.co\.jp$/;
const RELATIVE_HOST = 'relative.invalid';

type LinkTarget =
  | { kind: 'listing'; platform: PastePlatform; id: string }
  /** An item we do not take. Its text must not leak into its neighbours. */
  | { kind: 'foreign'; product: string | null }
  | { kind: 'other'; site: 'known' | 'unknown' | null };

function readLink(href: string): LinkTarget {
  const none: LinkTarget = { kind: 'other', site: null };
  const input = href.trim();
  if (input === '' || input.length > MAX_HREF) return none;
  let u;
  try {
    u = new URL(input, `https://${RELATIVE_HOST}/`);
  } catch {
    return none;
  }
  if (!/^https?:$/.test(u.protocol)) return none;
  if (u.username !== '' || u.password !== '' || u.port !== '') return { kind: 'other', site: 'unknown' };

  const relative = u.hostname === RELATIVE_HOST;
  for (const platform of PASTE_PLATFORMS) {
    if (!relative && !HOSTS[platform].test(u.hostname)) continue;
    const m = PATHS[platform].exec(u.pathname);
    if (m) {
      const id = platform === 'snkrdunk' ? `${m[1]}-${m[2]}`
        : platform === 'mercari' ? (m[1] ?? m[2] ?? '')
        : (m[1] ?? '').toLowerCase();
      if (isPasteListingId(platform, id)) return { kind: 'listing', platform, id };
    }
    if (platform === 'snkrdunk') {
      const product = CATALOGUE_PAGE.exec(u.pathname)?.[1];
      if (product !== undefined) return { kind: 'foreign', product };
    }
    if (!relative) return { kind: 'other', site: 'known' };
  }
  if (FLEA_MARKET.test(u.hostname) && u.pathname.startsWith('/item/')) return { kind: 'foreign', product: null };
  return { kind: 'other', site: relative ? null : 'unknown' };
}

// ---------- lines and items ----------

interface Line {
  raw: string;
  /** normalizeText(raw) */
  text: string;
  inLink: boolean;
  /** Number of breaks since the line or link before it. */
  breaks: number;
}

interface Item {
  /** Null for an item that only separates others. */
  listing: { platform: PastePlatform; id: string } | null;
  product: string | null;
  /** Between the first and the last link of this item, inside or outside the links. */
  own: Line[];
  alts: string[];
}

interface Gap {
  lines: Line[];
  /** Number of breaks after the last line. */
  endBreaks: number;
}

interface Layout {
  items: Item[];
  /** gaps[i] lies before items[i]; the last one follows the last item. */
  gaps: Gap[];
  hasContent: boolean;
  sawKnownSite: boolean;
  sawUnknownSite: boolean;
}

/** Headings and footers after which nothing belongs to the item above. */
const SECTION = /^(?:おすすめ|オススメ|関連(?:商品|する|ワード|キーワード)|この商品を|最近(?:見|チェック)|あなた(?:に|への)|閲覧履歴|よく一緒|保存した検索|カテゴリーから|カテゴリから|ヘルプ|利用規約|プライバシー|会社概要|ページトップ|©|\(C\)|COPYRIGHT)/;

const tidy = (s: string): string => s.replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

function layOut(tokens: readonly PasteToken[]): Layout {
  const out: Layout = {
    items: [], gaps: [{ lines: [], endBreaks: 0 }], hasContent: false, sawKnownSite: false, sawUnknownSite: false,
  };
  let gap = out.gaps[0]!;
  let current: Item | null = null;
  let link: LinkTarget | null = null;
  let breaks = 0;
  let parts: string[] = [];
  let length = 0;

  function flush(): void {
    if (parts.length === 0) return;
    const raw = tidy(parts.join('').slice(0, MAX_LINE));
    parts = [];
    length = 0;
    if (raw === '') return;
    out.hasContent = true;
    // Names of sellers, categories and menus are links too, so only text in item links or in none counts.
    if (link?.kind === 'other') return;
    const line: Line = { raw, text: normalizeText(raw).slice(0, MAX_LINE), inLink: link !== null, breaks };
    breaks = 0;
    if (link) current?.own.push(line);
    else if (SECTION.test(line.text)) open({ listing: null, product: null, own: [], alts: [] });
    else gap.lines.push(line);
  }

  function open(item: Item): void {
    gap.endBreaks = breaks;
    breaks = 0;
    out.items.push(item);
    gap = { lines: [], endBreaks: 0 };
    out.gaps.push(gap);
    current = item;
  }

  function enter(target: LinkTarget): void {
    if (target.kind === 'other') {
      if (target.site === 'known') out.sawKnownSite = true;
      if (target.site === 'unknown') out.sawUnknownSite = true;
      return;
    }
    const listing = target.kind === 'listing' ? { platform: target.platform, id: target.id } : null;
    const product = target.kind === 'foreign' ? target.product
      : target.platform === 'snkrdunk' ? target.id.split('-')[0]! : null;
    if (target.kind === 'foreign') {
      if (product !== null) out.sawKnownSite = true;
      else out.sawUnknownSite = true;
    }
    const same = current !== null && (listing
      ? current.listing?.platform === listing.platform && current.listing.id === listing.id
      // A used item may link to its product; that does not start another item.
      : product !== null && current.product === product);
    if (same && current) {
      // Text between two links of one item is certainly its own.
      for (const line of gap.lines) current.own.push(line);
      gap.lines = [];
      breaks = 0;
    } else {
      open({ listing, product, own: [], alts: [] });
    }
  }

  for (const token of tokens) {
    switch (token.type) {
      case 'text': {
        if (length >= MAX_LINE) break;
        const text = token.text.slice(0, MAX_LINE);
        // A like count next to a price must not become one number.
        if (/[0-9０-９]$/.test(parts.at(-1)?.slice(-1) ?? '') && /^[0-9０-９]/.test(text)) parts.push(' ');
        parts.push(text);
        length += text.length;
        break;
      }
      case 'break':
        flush();
        breaks++;
        break;
      case 'link':
        flush();
        out.hasContent = true;
        link = readLink(token.href);
        enter(link);
        break;
      case 'endlink':
        flush();
        link = null;
        break;
      case 'image':
        if (link && link.kind !== 'other') out.items.at(-1)?.alts.push(token.alt.slice(0, MAX_LINE));
        break;
    }
  }
  flush();
  gap.endBreaks = breaks;
  return out;
}

// ---------- labelled values ----------

interface Label {
  role: string;
  end: number;
}

/** The last label in `text`, if at most `reach` characters without digits follow it. */
function lastLabel(text: string, pattern: RegExp, reach: number): string | null {
  let last: Label | null = null;
  for (const m of text.matchAll(pattern)) {
    const role = Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0];
    if (role !== undefined) last = { role, end: m.index + m[0].length };
  }
  if (!last) return null;
  const rest = text.slice(last.end);
  return rest.length <= reach && !/\d/.test(rest) ? last.role : null;
}

/** Whether the line holds nothing after its last label, so that the label describes the next line. */
const danglingLabel = (text: string, pattern: RegExp): string | null => {
  const bare = text.replace(/(?<![\s:()\[\]])[\s:()\[\]]+$/, '');
  return lastLabel(bare, pattern, 0);
};

// ---------- prices ----------

const NUMBER = '\\d{1,3}(?:,\\d{3})+|\\d{1,10}';
const NOT_MORE = '(?!\\d|[.,]\\d| ?[万千億])';
const PRICE = new RegExp(`¥ ?(${NUMBER})${NOT_MORE}(?: ?円)?|(?<![\\d.,])(${NUMBER}) ?円`, 'g');
const PRICE_LABEL = new RegExp(
  '(?<never>今すぐ落札|開始(?:価格|時)?|即決(?:価格)?|(?:配?送料|送料)(?!無料|込|別|なし|負担)|割引前|値下げ前|定価|元値|元の価格|通常価格|参考価格|希望' +
    '|クーポン|ポイント|還元|手数料|買取|最低|最安|平均|最高|相場|税(?!込|抜)|入札)' +
    '|(?<final>落札(?:価格|金額|額)?|成約(?:価格|額)?|取引価格|販売価格|売却(?:価格|額)?|決済(?:価格|金額|額)|(?<![A-Z])SOLD(?: PRICE| FOR)?(?![A-Z]))' +
    '|(?<current>現在(?:の?価格)?)',
  'g',
);
/** Ranges, discounts and starting prices: "300円~", "500円OFF", "1円スタート". */
const NOT_THE_PRICE_AFTER = /^ ?(?:[〜~]|- ?[¥\d]|以上|以下|から|まで|OFF|オフ|引き?|割引|還元|相当|クーポン|スタート|開始(?!.{0,4}\d))/;
const NOT_THE_PRICE_BEFORE = /[〜~] ?$/;

type PriceRole = 'final' | 'current' | 'never' | 'plain';
interface PriceFact {
  role: PriceRole;
  value: number;
}

function toPrice(digits: string): number | null {
  const value = Number(digits.replaceAll(',', ''));
  return value > 0 && value <= MAX_PRICE ? value : null;
}

/** Puts "¥" / "15,000" and "15,000" / "円" back together when a break separates them. */
function joinYen(lines: readonly Line[]): string[] {
  const out: string[] = [];
  for (const { text } of lines) {
    const before = out.at(-1);
    if (before !== undefined && ((/¥$/.test(before) && /^\d/.test(text)) || (/^[\d,]+$/.test(before) && text === '円'))) {
      out[out.length - 1] = before + text;
    } else out.push(text);
  }
  return out;
}

function findPrices(lines: readonly Line[]): PriceFact[] {
  const found: PriceFact[] = [];
  let carried: string | null = null;
  for (const text of joinYen(lines)) {
    let from = 0;
    for (const m of text.matchAll(PRICE)) {
      const before = text.slice(from, m.index);
      const label = lastLabel(before, PRICE_LABEL, 8) ?? (from === 0 && before.length <= 8 ? carried : null);
      const end = m.index + m[0].length;
      const after = text.slice(end, end + 12);
      const range = NOT_THE_PRICE_AFTER.test(after) || NOT_THE_PRICE_BEFORE.test(before) ||
        (from > 0 && before.trim() === '-');
      const value = toPrice(m[1] ?? m[2] ?? '');
      const role = range ? 'never' : /^ ?(?:で|にて)落札/.test(after) ? 'final' : (label ?? 'plain') as PriceRole;
      if (value !== null) found.push({ role, value });
      from = end;
    }
    carried = danglingLabel(text.slice(from), PRICE_LABEL);
  }
  return found;
}

/** The final price if one is clear, otherwise null. */
function choosePrice(facts: readonly PriceFact[], sold: boolean): number | null {
  const values = (role: PriceRole) => new Set(facts.filter((f) => f.role === role).map((f) => f.value));
  const plain = values('plain');
  const current = values('current');
  // A running auction's current bid is not a sale.
  const labelled = values('final').size > 0 ? values('final') : sold ? current : new Set<number>();
  if (labelled.size === 0 && current.size > 0) return null;
  const candidates = new Set([...labelled, ...plain]);
  return candidates.size === 1 ? [...candidates][0]! : null;
}

// ---------- dates ----------

const DATE = new RegExp(
  '(?<![\\d./-])(?:' +
    '(?<y>20\\d\\d) ?[-/.年] ?(?<m>\\d{1,2}) ?[-/.月] ?(?<d>\\d{1,2})(?!\\d|[./-]\\d)日?' +
    '|(?<sm>\\d{1,2})/(?<sd>\\d{1,2})(?![\\d/.])' +
    '|(?<km>\\d{1,2})月 ?(?<kd>\\d{1,2})日(?!間)' +
    '|(?<n>\\d{1,4}) ?(?<unit>秒|分鐘?|時間|小時|日|天|週間?|週|SECONDS?|MINUTES?|HOURS?|DAYS?|WEEKS?) ?(?:前(?![後半])|AGO))' +
    '|(?<word>昨日|本日|今日)',
  'g',
);
const TIME = /^ ?(?:\([^)]\) ?)?(\d{1,2})(?::|時)(\d{2})/;
const DATE_LABEL = new RegExp(
  '(?<other>終了予定|出品|更新|公開|登録|発売|発送|開始|お?届け?|到着|配送|受付|投稿|閲覧|質問|コメント|鑑定|LISTED|UPDATED)' +
    '|(?<sold>(?:終了|落札|売却|成約|購入|取引|販売|決済)(?:日時|日)?|売れた日|(?<![A-Z])SOLD(?: ON)?(?![A-Z]))',
  'g',
);
const SOLD_AFTER = /^(?: ?に| )?(?:落札|終了(?!予定)|売却|売れ|購入)(?!.{0,8}\d)/;
const OTHER_AFTER = /^ ?(?:に|の|から|まで)? ?(?:出品|更新|公開|登録|発売|発送|開始|お?届|到着|終了予定|まで|から)(?!.{0,8}\d)/;

interface DateFact {
  labelled: boolean;
  date: TokyoDate;
  approx: boolean;
}

function readDate(
  g: Record<string, string | undefined>,
  after: string,
  now: Date,
): { date: TokyoDate; approx: boolean } | null {
  const today = toTokyoDate(now);
  if (g['word']) return { date: g['word'] === '昨日' ? addDays(today, -1) : today, approx: true };
  if (g['unit']) {
    const n = Number(g['n']);
    const unit = g['unit'];
    if (/^(?:日|天|DAY)/.test(unit)) return { date: addDays(today, -n), approx: true };
    if (/^(?:週|WEEK)/.test(unit)) return { date: addDays(today, -7 * n), approx: true };
    const ms = /^(?:秒|SECOND)/.test(unit) ? 1000 : /^(?:分|MINUTE)/.test(unit) ? 60_000 : 3_600_000;
    // "3 hours ago" covers a whole hour, which may straddle midnight.
    const date = toTokyoDate(new Date(now.getTime() - n * ms));
    return { date, approx: toTokyoDate(new Date(now.getTime() - (n + 1) * ms)) !== date };
  }

  const time = TIME.exec(after);
  const tokyoTime = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(11, 16);
  // A time that has not come yet belongs to an auction that is still running.
  const toCome = (date: TokyoDate) =>
    date > today || (date === today && time !== null && `${time[1]!.padStart(2, '0')}:${time[2]}` > tokyoTime);
  if (g['y']) {
    const date = makeDate(Number(g['y']), Number(g['m']), Number(g['d']));
    return date === null || toCome(date) ? null : { date, approx: false };
  }
  const month = Number(g['sm'] ?? g['km']);
  const day = Number(g['sd'] ?? g['kd']);
  const year = Number(today.slice(0, 4));
  // Eight years reach the previous 29 February even across 2100.
  for (let y = year; y >= year - 8; y--) {
    const date = makeDate(y, month, day);
    if (date === null || date > today) continue;
    if (toCome(date)) return null;
    // Without a year, a date half a year back is as likely to be one that is still to come.
    return { date, approx: daysBetween(date, today) > 180 };
  }
  return null;
}

function findDates(lines: readonly Line[], now: Date): DateFact[] {
  const found: DateFact[] = [];
  let carried: string | null = null;
  for (const { text } of lines) {
    let from = 0;
    for (const m of text.matchAll(DATE)) {
      const g = m.groups ?? {};
      const before = text.slice(from, m.index);
      const end = m.index + m[0].length;
      const rest = text.slice(end, end + 40);
      const time = TIME.exec(rest)?.[0] ?? '';
      const after = rest.slice(time.length).replace(/^\d*[分:]?\d*/, '');
      const label = SOLD_AFTER.test(after) ? 'sold' : OTHER_AFTER.test(after) ? 'other'
        : lastLabel(before, DATE_LABEL, 4) ?? (from === 0 && before.length <= 4 ? carried : null);
      from = end;
      if (label === 'other') continue;
      // "9/10" alone is as likely a score or a page number.
      if (g['sm'] !== undefined && time === '' && label === null) continue;
      if (g['word'] !== undefined && label === null) continue;
      const read = readDate(g, rest, now);
      if (read) found.push({ labelled: label === 'sold', date: read.date, approx: read.approx || label !== 'sold' });
    }
    carried = danglingLabel(text.slice(from), DATE_LABEL);
  }
  return found;
}

function chooseDate(facts: readonly DateFact[]): { date: TokyoDate; approx: boolean } | null {
  const labelled = facts.filter((f) => f.labelled);
  const pool = labelled.length > 0 ? labelled : facts;
  const first = pool[0];
  if (!first || pool.some((f) => f.date !== first.date)) return null;
  return { date: first.date, approx: pool.every((f) => f.approx) };
}

// ---------- sold ----------

const SOLD = /(?<![A-Z])SOLD(?![A-Z])|売り切れ(?!御免|次第|必至|前)|売切|売却済|販売済|取引済|成約|落札(?:され|し)ました|(?<!今すぐ|未|即|を|の)落札(?!相場|者|なし|可|後|前|され|し|システム|に|の|を)/;
const NOT_SOLD = /落札者(?:なし|はいません)|落札されません|未落札/;
const isSoldText = (text: string): boolean => SOLD.test(text) && !NOT_SOLD.test(text);

// ---------- titles ----------

const BADGE = 'SOLD(?: ?OUT)?|売り切れ(?!御免|次第|必至|前)|売切れ?(?!御免|次第|必至)|(?:全国)?(?:一律)?送料(?:無料|込み?)';
const BRACKETED_BADGE = new RegExp(`[【\\[(（「『［《<＜★☆]\\s?(?:${BADGE})\\s?[】\\])）」』］》>＞★☆]`, 'gi');
const BARE_BADGE = new RegExp(`(?<![A-Za-z])(?:${BADGE})(?![A-Za-z])[!！]*`, 'gi');
const RAW_NUMBER = '[0-9０-９]{1,3}(?:[,，][0-9０-９]{3})+|[0-9０-９]{1,10}';
const RAW_PRICE = `(?:[¥￥] ?(?:${RAW_NUMBER})(?![0-9０-９.,，])(?: ?円)?|(?<![0-9０-９,，.])(?:${RAW_NUMBER}) ?円)`;
const LEADING_PRICE = new RegExp(`^(?:落札|現在|即決|価格)? ?${RAW_PRICE}(?! ?(?:[〜～~]|スタート|開始|OFF|オフ|以|から|引|相当))`, 'i');
const TRAILING_PRICE = new RegExp(`(?<![〜～~+＋] ?)(?:落札|現在|即決|価格)? ?${RAW_PRICE}$`);
const EDGE = /^[\s・/|,、:：]+|(?<![\s・/|,、:：])[\s・/|,、:：]+$/g;

/** The seller's title without badges, and any price that was written in one line with it. */
function cleanTitle(raw: string): { title: string; prices: string[] } {
  const prices: string[] = [];
  let title = tidy(raw.replace(BRACKETED_BADGE, ' ').replace(BARE_BADGE, ' ')).replace(EDGE, '');
  for (const pattern of [LEADING_PRICE, TRAILING_PRICE]) {
    title = title.replace(pattern, (m) => {
      prices.push(m);
      return ' ';
    }).replace(EDGE, '');
  }
  if (title.length > MAX_TITLE) title = title.slice(0, MAX_TITLE).replace(/[\uD800-\uDBFF]$/, '').trim();
  return { title, prices };
}

const FURNITURE = new RegExp(
  `${BADGE}|今すぐ落札|落札|現在|即決|開始|終了|入札|価格|残り|あと|送料|税込|税|新品|中古|未使用に近い|未使用|目立った傷や汚れなし|やや傷や汚れあり|傷や汚れあり` +
    '|ウォッチ(?:リスト)?|いいね!?|コメント|お気に入り|ストア|匿名配送|クーポン|ポイント|注目|オークション|フリマ|出品者?|詳細|もっと見る|商品|画像|写真|サムネイル|イメージ' +
    '|(?<![A-Z])(?:NEW|PR|IMAGE|IMG|PHOTO|THUMBNAIL|NO|JPY)(?![A-Z])|件|人|円|日時|時間|日|分|前|昨日|今日|本日',
  'g',
);
/** Prices, dates, counters, ratings and badges: nothing is left once the known words are gone. */
const isFurniture = (text: string): boolean =>
  text.replace(DATE, ' ').replace(FURNITURE, ' ').replace(/[^\p{L}]/gu, '').length < 2 && !GRADED.test(text);
const GRADED = /(?<![A-Z])(?:PSA|ARS|BGS|CGC)(?![A-Z])/;
const PERSON = /^(?:出品者|ストア|評価|SELLER|BY |いいね|入札|ウォッチ|残り|発送|配送|カテゴリ|コンディション|状態|商品の状態)/;
const FILE_NAME = /^[\w-]+\.(?:JPE?G|PNG|WEBP|GIF|AVIF|SVG)$/;
const CARD_WORD = /レリーフ|アルティメット|ホログラフィック|ゴースト|遊戯王|鑑定/;
const isAboutACard = (text: string): boolean =>
  GRADED.test(text) || CARD_WORD.test(text) || findCardNumbers(text).length > 0;
/** Letters besides the grading label: a "PSA10" condition tag is no title. */
const substance = (text: string): number =>
  text.replace(/(?:PSA|ARS|BGS|CGC|GEM|MINT|MT|鑑定(?:済み?|品)?)/g, '').replace(/[^\p{L}]/gu, '').length;

const cleanAlt = (alt: string): string => tidy(alt).replace(/(?:の)?(?:商品)?(?:サムネイル|画像|写真|イメージ) ?\d*$/, '').trim();

interface Title {
  line: Line | null;
  title: string;
  prices: string[];
}

const usable = (text: string): boolean =>
  !isFurniture(text) && !FILE_NAME.test(text) && !(PERSON.test(text) && !isAboutACard(text));

function findTitle(item: Item): Title | null {
  const alts = item.alts.map(cleanAlt).filter((a) => a !== '');
  const altKeys = new Set(alts.map((a) => normalizeText(a)));
  let best: { line: Line; score: number } | null = null;
  for (const line of item.own) {
    if (!line.inLink || !usable(line.text)) continue;
    // The picture's description repeats the title; a card word tells it from a name; then length decides.
    const score = (altKeys.has(line.text) && substance(line.text) >= 2 ? 1e6 : 0) +
      (substance(line.text) >= 3 && isAboutACard(line.text) ? 1e5 : 0) + substance(line.text);
    if (!best || score > best.score) best = { line, score };
  }
  if (best) {
    const { line } = best;
    const cut = /^(.{4,}?) ?\.\.\.$/.exec(line.text)?.[1];
    const full = cut === undefined ? undefined : alts.find((a) => {
      const key = normalizeText(a);
      return key.startsWith(cut) && !key.endsWith('...');
    });
    const cleaned = cleanTitle(full ?? line.raw);
    if (cleaned.title !== '') return { line, ...cleaned };
  }
  for (const alt of alts) {
    if (!usable(normalizeText(alt))) continue;
    const cleaned = cleanTitle(alt);
    if (cleaned.title !== '') return { line: null, ...cleaned };
  }
  return null;
}

/** Text outside the links could be a seller's name, so it must mention the card or its grading. */
const isLooseTitle = (line: Line): boolean =>
  usable(line.text) && !PERSON.test(line.text) && substance(line.text) >= 3 && isAboutACard(line.text) && !/検索|件中/.test(line.text);

// ---------- which item the text between two items belongs to ----------

type Side = 'after' | 'before' | 'unclear';
const NEAR = 4;
const MAX_GAP = 40;

const maxBreaks = (gap: Gap, from: number, to: number): number => {
  let max = 0;
  for (let i = from; i < to; i++) max = Math.max(max, gap.lines[i]?.breaks ?? gap.endBreaks);
  return max;
};

/**
 * Decides once per page and kind of value whether it is written after its item's link (the default)
 * or before it. A page that starts with a value and ends without one points to "before", but so does
 * a selection cut off at both ends; only the wider break between items can tell those apart.
 */
function findSide(gaps: readonly Gap[], tail: number, has: (line: Line) => boolean): Side {
  let lead = false;
  let trail = false;
  for (const gap of gaps.slice(1, -1)) {
    const first = gap.lines.findIndex(has);
    if (first < 0) continue;
    const last = gap.lines.findLastIndex(has);
    const above = maxBreaks(gap, 0, first + 1);
    const below = maxBreaks(gap, last + 1, gap.lines.length + 1);
    if (above > below) lead = true;
    if (above < below) trail = true;
  }
  const atStart = gaps[0]!.lines.slice(-NEAR).some(has);
  const atEnd = gaps.at(-1)!.lines.slice(0, tail).some(has);
  if (lead === trail) return atStart && !atEnd ? 'unclear' : 'after';
  if (trail) return 'after';
  if (atStart !== atEnd) return atStart ? 'before' : 'after';
  return 'unclear';
}

// ---------- reading ----------

export function readPaste(tokens: readonly PasteToken[], options: { now: Date }): PasteResult {
  const { now } = options;
  const { items, gaps, ...page } = layOut(tokens);
  if (!items.some((i) => i.listing)) {
    const problem = !page.hasContent ? 'EMPTY' : page.sawUnknownSite && !page.sawKnownSite ? 'UNKNOWN_SITE' : 'NO_LINKS';
    return { listings: [], unreadable: 0, problem };
  }

  // The last item is followed by the rest of the page, so it gets no more lines than the others have.
  let longest = 0;
  for (const gap of gaps.slice(1, -1)) if (gap.lines.length <= MAX_GAP) longest = Math.max(longest, gap.lines.length);
  const tail = items.length > 1 ? longest : 12;

  const kinds = {
    price: (l: Line) => findPrices([l]).some((p) => p.role !== 'never'),
    date: (l: Line) => findDates([l], now).length > 0,
    sold: (l: Line) => isSoldText(l.text),
    title: isLooseTitle,
  };
  const sides = Object.fromEntries(
    Object.entries(kinds).map(([kind, has]) => [kind, findSide(gaps, tail, has)]),
  ) as Record<keyof typeof kinds, Side>;

  const read = new Map<string, PastedListing>();
  const untitled = new Set<string>();
  items.forEach((item, i) => {
    if (!item.listing) return;
    const { platform, id } = item.listing;
    const key = `${platform}:${id}`;
    const near = (kind: keyof typeof kinds): Line[] =>
      sides[kind] === 'after' ? gaps[i + 1]!.lines.slice(0, i === items.length - 1 ? tail : MAX_GAP)
        : sides[kind] === 'before' ? gaps[i]!.lines.slice(-NEAR)
        : [];

    let title = findTitle(item);
    if (!title) {
      const line = item.own.find((l) => !l.inLink && isLooseTitle(l)) ?? near('title').find(isLooseTitle);
      if (line) title = { line, ...cleanTitle(line.raw) };
    }
    if (!title || title.title === '') {
      untitled.add(key);
      return;
    }
    // The seller's own words in the title are not facts about this sale. The same title may be there twice.
    const own = title.line?.text;
    const facts = (kind: keyof typeof kinds): Line[] => [...item.own, ...near(kind)].filter((l) => l.text !== own);

    const soldStated = facts('sold').some((l) => isSoldText(l.text)) ||
      item.alts.some((a) => /^(?:SOLD(?: ?OUT)?|売り切れ|売切れ?)$/.test(normalizeText(a))) ||
      (title.line !== null && /(?<![A-Z])SOLD(?![A-Z])|売り切れ(?!御免|次第|必至|前)/.test(title.line.text));
    let prices = findPrices(facts('price'));
    if (prices.length === 0) {
      prices = findPrices(title.prices.map((p) => ({ raw: p, text: normalizeText(p), inLink: true, breaks: 0 })));
    }
    const date = chooseDate(findDates(facts('date'), now));
    const listing: PastedListing = {
      platformId: platform,
      listingId: id,
      url: listingUrl(platform, id),
      title: title.title,
      priceJpy: choosePrice(prices, soldStated),
      soldOn: date?.date ?? null,
      soldOnApprox: date?.approx ?? false,
      soldStated,
    };
    const earlier = read.get(key);
    read.set(key, earlier ? merge(earlier, listing) : listing);
  });

  let unreadable = 0;
  for (const key of untitled) if (!read.has(key)) unreadable++;
  return { listings: [...read.values()], unreadable, problem: null };
}

/** One item shown twice on the page. Where the two disagree, neither can be trusted. */
function merge(a: PastedListing, b: PastedListing): PastedListing {
  const priceJpy = a.priceJpy === null || b.priceJpy === null || a.priceJpy === b.priceJpy
    ? (a.priceJpy ?? b.priceJpy) : null;
  const dated = a.soldOn === null ? b : b.soldOn === null ? a
    : a.soldOn !== b.soldOn ? null : a.soldOnApprox ? b : a;
  return {
    ...a,
    priceJpy,
    soldOn: dated?.soldOn ?? null,
    soldOnApprox: dated?.soldOnApprox ?? false,
    soldStated: a.soldStated || b.soldStated,
  };
}
