// Reads the sold listings out of a search-results page that the owner copied in the browser.
//
// NOT YET CHECKED AGAINST REAL PAGES. The rules follow public knowledge of the three sites, and every
// sample in the tests is invented. They rely on item links, never on class names or on a fixed order.
//
// A wrong price or date looks perfectly normal, so a value is taken only when the text around it is
// known and harmless. Everything else stays null for the owner to fill in: do not widen a rule here
// without asking what a shipping fee, a list price or a converted amount would look like under it.
//
// Which text belongs to which item is decided by the elements of the page alone: an item owns what is
// in its own box, and nothing outside of it. How near something stands to a link says nothing.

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

export type PastePlatform = 'mercari' | 'yahoo_auction' | 'yahoo_fleamarket' | 'snkrdunk';
export const PASTE_PLATFORMS: readonly PastePlatform[] = ['mercari', 'yahoo_auction', 'yahoo_fleamarket', 'snkrdunk'];

/**
 * The pasted fragment in reading order. `break`: edges of block elements, table cells and rows, and <br>.
 * `edge` says which one, and is what the boxes are rebuilt from: without it only the links are boxes.
 * `cell`: the element is a <td> or <th>. Without it a table row is read like any other box.
 */
export type PasteToken =
  | { type: 'text'; text: string }
  /** Crossed-out text: <del>, <s>, <strike>, or styled with line-through. Never a value of the item. */
  | { type: 'struck'; text: string }
  | { type: 'link'; href: string }
  | { type: 'endlink' }
  | { type: 'image'; alt: string }
  | { type: 'break'; edge?: 'open' | 'close' | 'point'; cell?: boolean };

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
  /** Items whose own text says that they are still for sale. Not in `listings`. */
  onSale: number;
  /** The same items, so that an earlier paste of them can be taken back. */
  onSaleListings: { platformId: PastePlatform; listingId: string }[];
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
  yahoo_fleamarket: /^z\d{1,12}$/,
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
    case 'yahoo_fleamarket':
      return `https://paypayfleamarket.yahoo.co.jp/item/${id}`;
    case 'snkrdunk':
      return `https://snkrdunk.com/apparels/${id.replace('-', '/used/')}`;
  }
}

const HOSTS: Readonly<Record<PastePlatform, RegExp>> = {
  mercari: /^jp\.mercari\.com$/,
  yahoo_auction: /^(?:page\d*\.)?auctions\.yahoo\.co\.jp$/,
  // Yahoo Auctions mixes these into its own results, where they have a price and an end time like the rest.
  yahoo_fleamarket: /^paypayfleamarket\.yahoo\.co\.jp$/,
  snkrdunk: /^(?:www\.)?snkrdunk\.com$/,
};
const LOCALE = '(?:/[a-z]{2}(?:-[A-Za-z]{2,4})?)?';
const PATHS: Readonly<Record<PastePlatform, RegExp>> = {
  mercari: new RegExp(`^${LOCALE}/(?:item/(m\\d+)|shops/product/([A-Za-z0-9]+))/?$`),
  yahoo_auction: /^\/jp\/auction\/([A-Za-z0-9]+)\/?$/,
  yahoo_fleamarket: /^\/item\/(z\d+)\/?$/i,
  snkrdunk: /^\/apparels\/(\d+)\/used\/(\d+)\/?$/,
};
/** SNKRDUNK's page for a product, not for one sale. */
const CATALOGUE_PAGE = /^\/(?:[a-z]{2}\/)?(?:apparels|products|trading-cards|sneakers)\/([^/]+)/;
const RELATIVE_HOST = 'relative.invalid';

const SELLER_PAGE = /^\/(?:seller|user\/profile|shops\/profile)\//;

type LinkTarget =
  | { kind: 'listing'; platform: PastePlatform; id: string }
  /** An item we do not take. Its text must not leak into its neighbours. */
  | { kind: 'foreign'; product: string | null }
  | { kind: 'other'; site: 'known' | 'seller' | 'unknown' | null };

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
    if (!relative) return { kind: 'other', site: SELLER_PAGE.test(u.pathname) ? 'seller' : 'known' };
  }
  return { kind: 'other', site: relative ? null : 'unknown' };
}

// ---------- the page as a tree ----------

interface Line {
  raw: string;
  /** normalizeText(raw) */
  text: string;
  /** The description of a picture. */
  image: boolean;
  /** Its place in the page. */
  at: number;
}

/** A block element or a link. */
interface Box {
  parent: Box | null;
  depth: number;
  children: (Box | Line)[];
  link: LinkTarget | null;
  cell: boolean;
  /** Place in the page of the last thing before its end. */
  end: number;
  /** The item whose links are in here, or MANY. */
  who: string | null;
  /** Has a link to something else, such as an advertisement or a shop. */
  strays: boolean;
}
const MANY = '*';
const isBox = (x: Box | Line): x is Box => 'children' in x;
const boxesOf = (box: Box): Box[] => box.children.filter(isBox);

/** Stands where crossed-out text was. */
const STRUCK = '\uFFFC';
const STRUCK_EDGE = /^[ \uFFFC]+|(?<![ \uFFFC])[ \uFFFC]+$/g;
const tidy = (s: string): string => s.replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

interface Page {
  root: Box;
  /** Every box, parents first. */
  boxes: Box[];
  /** How many lines there are. */
  size: number;
}

function buildPage(tokens: readonly PasteToken[]): Page {
  const box = (parent: Box | null, link: LinkTarget | null = null, cell = false): Box =>
    ({ parent, depth: 0, children: [], link, cell, end: 0, who: null, strays: false });
  let root = box(null);
  let here = root;
  let links = 0;
  let size = 0;
  let parts: string[] = [];
  let length = 0;

  const add = (raw: string, image: boolean): void => {
    if (raw !== '') here.children.push({ raw, text: normalizeText(raw).slice(0, MAX_LINE), image, at: size++ });
  };
  const flush = (): void => {
    if (parts.length > 0) add(tidy(parts.join('').slice(0, MAX_LINE)), false);
    parts = [];
    length = 0;
  };
  const enter = (child: Box): void => {
    here.children.push(child);
    here = child;
  };
  const leave = (): void => {
    here.end = size;
    if (here.link) links--;
    if (!here.parent) {
      // The selection began inside this element.
      root = box(null);
      root.children.push(here);
      here.parent = root;
    }
    here = here.parent;
  };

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
      case 'struck':
        // Not a value, but what stands around it must not grow together into one.
        if (length < MAX_LINE && token.text.trim() !== '') {
          parts.push(STRUCK);
          length += STRUCK.length;
        }
        break;
      case 'image':
        flush();
        add(tidy(token.alt.slice(0, MAX_LINE)), true);
        break;
      case 'break':
        flush();
        if (token.edge === 'open') enter(box(here, null, token.cell === true));
        else if (token.edge === 'close') {
          while (here.link) leave();
          leave();
        }
        break;
      case 'link':
        flush();
        enter(box(here, readLink(token.href)));
        links++;
        break;
      case 'endlink':
        flush();
        if (links > 0) {
          while (!here.link) leave();
          leave();
        }
        break;
    }
  }
  flush();
  for (let b: Box | null = here; b; b = b.parent) b.end = size;

  const boxes: Box[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const b = stack.pop()!;
    b.depth = b.parent ? b.parent.depth + 1 : 0;
    boxes.push(b);
    stack.push(...boxesOf(b).reverse());
  }
  return { root, boxes, size };
}

const keyOf = (platform: PastePlatform, id: string): string => `${platform}:${id}`;

function findOwners({ boxes }: Page): void {
  // A used item may link to its product; that is no other item.
  const products = new Set(boxes.flatMap(({ link }) => (link?.kind === 'listing' && link.platform === 'snkrdunk' ? link.id.split('-')[0]! : [])));
  let foreign = 0;
  for (const b of boxes.toReversed()) {
    const { link, parent } = b;
    if (link?.kind === 'listing') b.who = b.who === null ? keyOf(link.platform, link.id) : MANY;
    else if (link?.kind === 'foreign' && !(link.product !== null && products.has(link.product))) b.who = `foreign ${foreign++}`;
    // The site's own links (seller, category) stand next to the values; only a link that leads away is an advertisement.
    else if (link) b.strays = link.kind !== 'other' || (link.site !== 'known' && link.site !== 'seller');
    if (!parent) continue;
    parent.strays ||= b.strays;
    if (b.who !== null) parent.who = parent.who === null || parent.who === b.who ? b.who : MANY;
  }
}

// ---------- the box of each item ----------

interface Frame {
  box: Box;
  /**
   * `box`: all of it belongs to the item. `alone`: nothing on the page to compare it with.
   * `links`: only the links do; what else is in there can only raise doubts.
   */
  trust: 'box' | 'alone' | 'links';
}

/** Down to `depth` as long as only one box holds links: the smallest box that has them all. */
function descend(box: Box, depth: number): Box {
  while (box.depth < depth && !box.link) {
    const inner = boxesOf(box).filter((b) => b.who !== null);
    if (inner.length !== 1) break;
    box = inner[0]!;
  }
  return box;
}

/**
 * The box of an item is the largest one without a link to another item, provided that it is one of a
 * series: a section with a heading and a single item is as large, but its heading is not the item's.
 */
function findFrames({ root, boxes }: Page): Frame[] {
  if (root.who === null) return [];
  if (root.who !== MANY) {
    const box = descend(root, Infinity);
    if (box === root) return boxesOf(root).filter((b) => b.who !== null).map((b) => ({ box: b, trust: 'links' }));
    return box.link && box.parent !== root ? [{ box: box.parent!, trust: 'alone' }] : [{ box, trust: box.link ? 'links' : 'alone' }];
  }
  const frames: Frame[] = [];
  /** How deep the items' boxes lie in here; NaN if not all alike. */
  const depths = new Map<Box, number>();
  for (const parent of boxes.toReversed()) {
    if (parent.who !== MANY) continue;
    const inner = boxesOf(parent).filter((b) => b.who !== null);
    const groups = inner.filter((b) => b.who === MANY);
    const singles = inner.filter((b) => b.who !== MANY);
    const found = new Set(groups.map((b) => depths.get(b) ?? NaN));
    let depth = found.size === 1 ? [...found][0]! : NaN;
    // One card in the last row of a grid is as deep as the cards in the other rows.
    const isSeries = singles.length > 2 * groups.length;
    if (isSeries) depth = groups.length === 0 || depth === parent.depth + 1 ? parent.depth + 1 : NaN;
    depths.set(parent, depth);
    for (const single of singles) {
      const box = isSeries || Number.isNaN(depth) ? single : descend(single, depth);
      frames.push({ box, trust: isSeries || box.link || box.depth === depth ? 'box' : 'links' });
    }
  }
  const order = new Map(boxes.map((b, i) => [b, i]));
  return frames.filter((f) => !f.box.who!.startsWith('foreign ')).sort((a, b) => order.get(a.box)! - order.get(b.box)!);
}

/** A line as part of an item. */
interface Entry extends Line {
  inLink: boolean;
  /** Text of something else in the item's box: never a value of the item. */
  cut: boolean;
  /** The heading of a table column, put above the value of the row. */
  heading: boolean;
}

/** The lines in the box. `mixed`: a link to something else than the item or its seller stands among them. */
function linesOf(frame: Box, headings: readonly string[] | null): { lines: Entry[]; mixed: boolean } {
  const lines: Entry[] = [];
  let mixed = false;
  const stack = [{ box: frame, next: 0, cut: false, inLink: frame.link !== null }];
  while (stack.length > 0) {
    const top = stack.at(-1)!;
    const child = top.box.children[top.next++];
    if (child === undefined) {
      stack.pop();
      continue;
    }
    if (!isBox(child)) {
      lines.push({ ...child, inLink: top.inLink, cut: top.cut, heading: false });
      continue;
    }
    const stray = child.who === null && (child.strays || child.link !== null);
    if (child.who !== null) top.cut = false;
    if (headings && top.box === frame) {
      const text = headings[top.next - 1]!;
      if (text !== '') lines.push({ raw: text, text, image: false, at: -1, inLink: false, cut: false, heading: true });
    }
    stack.push({ box: child, next: 0, cut: top.cut || stray, inLink: top.inLink || child.link?.kind === 'listing' });
    // What follows a link that has no box of its own may be about that link.
    if (stray && child.link) {
      top.cut = true;
      // A coupon or "more from this seller" has amounts of its own, which may stand anywhere near it.
      if (child.link.kind === 'other' && (child.link.site === 'unknown' || child.link.site === 'known')) mixed = true;
    }
  }
  return { lines, mixed };
}

const isRow = (box: Box): boolean => box.children.length > 1 && box.children.every((c) => isBox(c) && c.cell);

function textOf(box: Box): string {
  const texts: string[] = [];
  const stack: (Box | Line)[] = [box];
  while (stack.length > 0) {
    const x = stack.pop()!;
    if (isBox(x)) for (const c of x.children.toReversed()) stack.push(c);
    else texts.push(x.text);
  }
  return texts.join(' ').slice(0, MAX_LINE);
}

/** Finds the headings above the rows of a table. */
function headingFinder(): (row: Box) => string[] | null {
  const known = new Map<Box, string[] | null>();
  const above = (box: Box): string[] | null => {
    let headings = known.get(box);
    if (headings === undefined) {
      headings = null;
      for (const child of box.children) {
        if (!isBox(child)) continue;
        if (child.who !== null) break;
        // The heading may have a <thead> around it.
        const row = isRow(child) ? child : boxesOf(child).find(isRow);
        const texts = row ? row.children.map((c) => textOf(c as Box)) : [];
        if (texts.some((t) => /価格|落札|終了|日時/.test(t)) && !texts.some((t) => /\d/.test(t))) headings = texts;
      }
      known.set(box, headings);
    }
    return headings;
  };
  return (row) => {
    const body = row.parent;
    return body && (above(body) ?? (body.parent && above(body.parent)));
  };
}

// ---------- prices ----------

const NUMBER = '(?:\\d{1,3}(?:,\\d{3})+|\\d{1,10})';
const YEN = `(?:(?<![A-Z.])(?:JP)?¥ ?${NUMBER}(?![\\d.,]| ?[万千億])(?: ?円)?|(?<![\\d.,])${NUMBER} ?円)`;
const TAX_INCLUDED = '(?: ?\\(?税込み?\\)?)?';
const SOLD_BADGE = '(?:SOLD(?: ?OUT)?|売り?切れ(?:ました)?|売切|(?:売却|落札)済み?|落札されました)!?';
/** Only the whole line: "SOLD商品を見る" and "500点が売れました" say nothing about this item. */
const IS_BADGE = new RegExp(`^[\\[(【]?${SOLD_BADGE}[\\])】]?$`);
/** The whole line is one amount in yen, at most with the badge that the item was sold. */
const WHOLE_PRICE = new RegExp(`^(?:${SOLD_BADGE}[ :/|-]*)?(${YEN})${TAX_INCLUDED}(?:[ /|-]*${SOLD_BADGE})?$`);
/** Any trace of money, understood or not. */
const MONEY = /¥|\d ?[万千億]?円|\d ?[万億](?![a-z])/;

const FOREIGN_MONEY = new RegExp(
  '[$€£₩₱฿₫₹₽]|(?:CN|RMB|HK|TW) ?¥|(?<![A-Z])(?:USD|TWD|NTD|HKD|CNY|RMB|EUR|GBP|KRW|SGD|MYR|THB|IDR|VND|AUD|CAD)(?![A-Z])' +
    '|(?<![A-Z])NT ?\\d|\\d ?(?:元|圓|塊)|(?:人民|台|臺|港|日)[幣币]|[美歐欧港]元|美金|ドル|ユーロ|ウォン|ペソ|バーツ',
);
const CONVERTED = /[≈≒≃≅∼]|(?<![予契成規節条制倹括婚集])約|[~〜] ?¥|およそ|換算|(?<![A-Z])(?:ABOUT|APPROX|EST)(?![A-Z])/;
/** Words of amounts that are not what the item was sold for. */
const OTHER_AMOUNT = new RegExp(
  '送料(?!無料|込)|送費|運[費賃费]|(?<!匿名)配送|発送(?:料|費|代)|郵[送便資]|ネコポス|ゆうパ|ゆうメール|クリックポスト|レターパック|宅急便|宅配|定形|メルカリ便|着払|元払|別途' +
    '|定[価價]|原[価價]|元[値價価]|元の価格|通常|参考|相場|市場|市価|時価|平均|最[低安高大小]|底値|高値|安値|値[下引上]|割引|割増|\\d ?割|引き|お得|おトク|クーポン|ポイント|還元|特典|セール|キャンペーン' +
    '|鑑定(?:料|費|代)|手数料|購入|仕入|買取|買値|買い?値|予算|希望|見積|評価額|オファー|交渉|前回|以前|当時|過去|前日|開始|スタート|即決|即購|現在|入札額|今すぐ' +
    '|税(?!込)|合計|総額|小計|返金|保証|保険|梱包|頭金|月々|月額|分割|回払|後払|あと払|上限|下限|底標|直購|起標|目前|折扣|優惠|售價|關稅' +
    '|(?<![A-Z])(?:SHIPPING|SHIPPED|DELIVERY|POSTAGE|FREIGHT|RETAIL|MSRP|RRP|LIST PRICE|ORIGINAL(?:LY)?|REGULAR|WAS|MARKET|AVERAGE|AVG|MEDIAN|LOWEST|HIGHEST|LAST|LOW|HIGH|MIN|MAX|FROM|UP TO' +
    '|START(?:ING|S)?|CURRENT|BIDS?|BUY|ASK(?:ING)?|OFFERS?|DISCOUNT|SAVED?|SAVINGS?|OFF|COUPON|POINTS?|TAX|FEES?|DUTY|TOTAL|SUBTOTAL|DEPOSIT|REFUND|GRADING|ESTIMATED?)(?![A-Z])',
);
/** "…料", "…代": the line names some amount, even if the word itself is not in the list. */
const NAMES_AN_AMOUNT = /(?:(?<!無)料|[代費税額金値価賃]|価格|PRICE|FEE|COST|CHARGE)[)\]」】]? ?:?$/;
const PLAIN_PRICE_WORD = /^(?:価格|PRICE|税込み?|\(税込み?\)) ?:?$/;

const FINAL_LABEL = '(?:落札(?:価格|金額|額)?|成約(?:価格|金額|額)?|売却(?:価格|金額|額)|SOLD (?:FOR|PRICE)|FINAL PRICE|WINNING BID)';
const LABEL_ONLY = new RegExp(`^${FINAL_LABEL} ?:?$`);
const LABELLED = new RegExp(`(?<![^ |/)\\],])${FINAL_LABEL} ?:? ?(${YEN})`);
const SOLD_AT = new RegExp(`(?<![^ |/)\\],])(${YEN}) ?(?:で|にて)落札(?:されました|しました)?`);
/** What an item says about itself besides price and date. Known, so it cannot be the name of an amount. */
const PIECE = new RegExp(
  `${SOLD_BADGE}|(?:全国一律)?送料(?:無料|込み?)|(?:開始|即決|現在|送料)(?:価格|時)? ?:? ?${YEN}|\\(?税込み?\\)?|\\(?税 ?0 ?円\\)?|匿名配送` +
    '|(?:入札|落札|いいね!?|ウォッチ(?:リスト)?|お気に入り|コメント)(?:件数|数)? ?:? ?\\d{1,5}(?!\\d|[/.,:年月]) ?[件人]?|(?<!\\d)\\d{1,5} ?(?:件の)?(?:入札|いいね!?)|[♡♥❤☆★] ?\\d{0,5}(?!\\d|[/.,:年月])' +
    '|新品|中古|未使用に近い|未使用|目立った傷や汚れなし|やや傷や汚れあり|傷や汚れあり|(?<![A-Z])(?:PSA|ARS) ?(?:鑑定)?(?:10|[1-9])(?:\\+|(?![\\d.,]))|(?<![A-Z])(?:GEM ?)?MINT(?![A-Z])|[ |/,:・-]',
  'g',
);
const strip = (text: string): string => text.replace(PIECE, '');

function toPrice(amount: string): number | null {
  const value = Number(amount.replace(/[^\d]/g, ''));
  return value > 0 && value <= MAX_PRICE ? value : null;
}

const HAS_BADGE = new RegExp(SOLD_BADGE);

/** Puts "¥" / "15,000", "15,000" / "円" and "落札" / "15,000円" back together when a break separates them. */
function joinPrices(lines: readonly Fact[]): Fact[] {
  const out: Fact[] = [];
  const isPlain = (l: Fact): boolean => !l.cut && !l.isTitle && !l.image;
  for (const line of lines) {
    const before = out.at(-1);
    if (before && isPlain(before) && isPlain(line) &&
      ((/^(?:JP)?¥$/.test(before.text) && /^\d/.test(line.text)) || (/^\d[\d,]*$/.test(before.text) && line.text === '円'))) {
      out[out.length - 1] = { ...line, from: before.from, text: before.text + line.text };
    } else out.push(line);
  }
  const joined = out.splice(0);
  for (const line of joined) {
    const label = out.at(-1);
    const above = out.at(-2);
    // Of two labels in a row, nothing says which one the next amount belongs to.
    const stacked = above !== undefined && !above.isTitle && !MONEY.test(above.text) &&
      (OTHER_AMOUNT.test(above.text) || NAMES_AN_AMOUNT.test(above.text) || LABEL_ONLY.test(above.text));
    if (label && isPlain(label) && isPlain(line) && LABEL_ONLY.test(label.text) && MONEY.test(line.text)) {
      out[out.length - 1] = { ...line, from: label.from, text: `${label.text} ${stacked ? '? ' : ''}${line.text}` };
    } else out.push(line);
  }
  return out;
}

interface Price {
  value: number;
  /** The text calls it the final price. */
  isFinal: boolean;
  line: Fact;
}

/** Goes on with the amount above: "+", "×12回", ",000", "より". "+送料230円" is an amount of its own. */
const GOES_ON = /^(?:\+(?! ?送料)|[-×✕〜~,.]|X ?\d|\d[\d,]*$|より|から)/;

/** The final price if the text leaves no other reading, otherwise null. */
function findPrice(scope: readonly Fact[], mixed: boolean): Price | null {
  const lines = joinPrices(scope);
  if (lines.some((l) => !l.isTitle && !l.cut && FOREIGN_MONEY.test(l.text))) return null;

  const found: Price[] = [];
  let plainIsSafe = !mixed;
  for (const [i, line] of lines.entries()) {
    const { text } = line;
    if (line.isTitle) continue;
    if (line.cut) {
      // A link such as "送料" may be the name of the amount beside it. The name of a shop is not.
      if (NAMES_AN_AMOUNT.test(text) || /^送料/.test(text)) plainIsSafe = false;
      continue;
    }
    if (line.image) {
      if (MONEY.test(text) || OTHER_AMOUNT.test(text) || NAMES_AN_AMOUNT.test(text) || CONVERTED.test(text)) plainIsSafe = false;
      continue;
    }
    if (!MONEY.test(text)) {
      if (!isKnown(line) && (OTHER_AMOUNT.test(text) || CONVERTED.test(text) || /\d/.test(text))) plainIsSafe = false;
      continue;
    }
    // Next to an amount, anything not known may be its name or change what it means.
    const before = lines[i - 1];
    const after = lines[i + 1];
    const isPlaced = before === undefined || isKnown(before) || MONEY.test(before.text);
    const final = LABELLED.exec(text) ?? SOLD_AT.exec(text);
    if (final && strip(text.slice(0, final.index)) === '' && strip(text.slice(final.index + final[0].length)) === '') {
      const value = toPrice(final[1]!);
      if (value === null || !isPlaced || (after && !after.isTitle && GOES_ON.test(after.text) && !(text.endsWith('円') && /^\d/.test(after.text)))) return null;
      found.push({ value, isFinal: true, line });
      continue;
    }
    const whole = WHOLE_PRICE.exec(text)?.[1];
    const named = before !== undefined && !before.isTitle && !before.cut && !MONEY.test(before.text) &&
      (OTHER_AMOUNT.test(before.text) || (NAMES_AN_AMOUNT.test(before.text) && !PLAIN_PRICE_WORD.test(before.text)));
    if (named || (OTHER_AMOUNT.test(text) && !LABELLED.test(text))) {
      // Known to be some other amount: no price, and no contradiction to a labelled one.
      plainIsSafe = false;
      continue;
    }
    // An amount that is not understood may be the price itself.
    if (whole === undefined) return null;
    const value = toPrice(whole);
    if (value === null) return null;
    if (!isPlaced || (after && !after.isTitle && ((!isKnown(after) && !MONEY.test(after.text)) || GOES_ON.test(after.text)))) plainIsSafe = false;
    found.push({ value, isFinal: false, line });
  }
  const best = found.find((p) => p.isFinal) ?? found[0];
  return best && found.every((p) => p.value === best.value) && (best.isFinal || plainIsSafe) ? best : null;
}

/** Text that is understood and is not the name of an amount. */
const isKnown = (line: Fact): boolean =>
  line.isTitle || line.cut || line.image || line.heading || strip(line.text) === '' || PLAIN_PRICE_WORD.test(line.text) ||
  /^(?:0|[1-9]\d{0,3})$/.test(line.text) || IS_END_LABEL.test(line.text) || readDates(line.text) !== null;

// ---------- dates ----------

const DATE = new RegExp(
  "(?<![\\d./年'-])(?<!年 )(?:" +
    '(?<y>20\\d\\d) ?[-/.年] ?(?<m>\\d{1,2}) ?[-/.月] ?(?<d>\\d{1,2})(?!\\d|[./-]\\d)日?' +
    '|(?<sm>\\d{1,2})/(?<sd>\\d{1,2})(?![\\d/.])' +
    '|(?<km>\\d{1,2})月 ?(?<kd>\\d{1,2})日(?!間)' +
    '|(?<n>\\d{1,4}) ?(?<unit>秒|分鐘?|時間|小時|日|天|週間?|週|SECONDS?|MINUTES?|HOURS?|DAYS?|WEEKS?) ?(?:前(?![後半])|AGO))' +
    '|(?<word>昨日|本日|今日)',
  'g',
);
const TIME = /^ ?(?:\([^)]\) ?)?(\d{1,2})(?::|時)(\d{2})(?:分|:\d{2})?/;
/** A date without a year that comes round again this soon is more likely that one than last year's. */
const SOON_DAYS = 31;


/** The whole text is a label of the day of the sale. "SOLD" is a badge, and labels nothing below it. */
const IS_END_LABEL = /^(?:(?:終了|落札|売却|購入|成約)(?:日時?|時刻)|終了|SOLD ON|ENDED(?: ON)?) ?:?$/;
const IS_OTHER_LABEL = /^(?:開始|出品)(?:日時?)?(?:しました)? ?:?$/;
const BEFORE_DATE = /^(?:落札|SOLD) ?:?$/;
const AFTER_DATE = /^ ?に? ?(?:終了|落札|売却|売れ|売り切れ)(?:されました|しました|ました|済み?)?$/;
/** Ends or is over, but it is not the auction. */
const CAMPAIGN = /セール|キャンペーン|クーポン|ポイント|イベント|割引|特典|還元|受付|募集/;

type DateLabel = 'end' | 'other' | 'until' | null;
interface DateText {
  groups: Record<string, string | undefined>;
  time: string | null;
  label: DateLabel;
  /** The label says that it was sold, and not only that it ended. */
  sold: boolean;
}

/** The dates of a line that has nothing else in it that is not understood, otherwise null. */
function readDates(text: string): DateText[] | null {
  const dates: DateText[] = [];
  const between: string[] = [];
  let from = 0;
  for (const m of text.matchAll(DATE)) {
    between.push(text.slice(from, m.index));
    from = m.index + m[0].length;
    const time = TIME.exec(text.slice(from, from + 40));
    if (time) from += time[0].length;
    dates.push({ groups: m.groups ?? {}, time: time ? `${time[1]!.padStart(2, '0')}:${time[2]}` : null, label: null, sold: false });
  }
  if (dates.length === 0) return null;
  between.push(text.slice(from));

  const labelOf = (words: string, isAfter: boolean, isRelative: boolean): DateLabel | undefined => {
    for (const w of [words.trim(), strip(words)]) {
      if (IS_OTHER_LABEL.test(w)) return 'other';
      if (isAfter && /^ ?まで$/.test(w)) return 'until';
      // "SOLD 2019/05/01" is a badge and some date, but "SOLD 3 days ago" is one phrase.
      if (isAfter ? AFTER_DATE.test(w) : IS_END_LABEL.test(w) || (BEFORE_DATE.test(w) && (isRelative || !/SOLD/.test(w)))) return 'end';
      if (w === '') return null;
    }
    return undefined;
  };
  // Labels stand either all before their dates or all after them.
  for (const isAfter of [false, true]) {
    if (strip(isAfter ? between[0]! : between.at(-1)!) !== '') continue;
    const labels = dates.map((d, i) => labelOf(between[isAfter ? i + 1 : i]!, isAfter, d.groups['sm'] === undefined && (d.groups['unit'] ?? d.groups['word']) !== undefined));
    if (labels.some((l) => l === undefined) || (dates.length > 1 && labels.includes(null))) continue;
    if (!isAfter && labels[0] === null && strip(between.at(-1)!) !== between.at(-1)!.trim()) continue;
    return dates.map((d, i) => ({ ...d, label: labels[i]!, sold: labels[i] === 'end' && /落札|売|SOLD/.test(between[isAfter ? i + 1 : i]!) }));
  }
  return null;
}

type Day = { date: TokyoDate; approx: boolean } | 'to come' | 'maybe to come' | null;

function toDay({ groups: g, time }: DateText, now: Date): Day {
  const today = toTokyoDate(now);
  const isLater = time !== null && time > new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(11, 16);
  if (g['word']) {
    if (g['word'] === '昨日') return { date: addDays(today, -1), approx: true };
    return isLater ? 'to come' : { date: today, approx: true };
  }
  if (g['unit']) {
    const n = Number(g['n']);
    const unit = g['unit'];
    if (/^(?:日|天|DAY)/.test(unit)) return { date: addDays(today, -n), approx: true };
    if (/^(?:週|WEEK)/.test(unit)) return { date: addDays(today, -7 * n), approx: true };
    const ms = /^(?:秒|SECOND)/.test(unit) ? 1000 : /^(?:分|MINUTE)/.test(unit) ? 60_000 : 3_600_000;
    return { date: toTokyoDate(new Date(now.getTime() - n * ms)), approx: true };
  }
  if (g['y']) {
    const date = makeDate(Number(g['y']), Number(g['m']), Number(g['d']));
    if (date === null) return null;
    return date > today || (date === today && isLater) ? 'to come' : { date, approx: false };
  }
  const month = Number(g['sm'] ?? g['km']);
  const day = Number(g['sd'] ?? g['kd']);
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const next = makeDate(y, month, day);
    if (next !== null && next > today && daysBetween(today, next) <= SOON_DAYS) return 'maybe to come';
  }
  // Eight years reach the previous 29 February even across 2100.
  for (let y = year; y >= year - 8; y--) {
    const date = makeDate(y, month, day);
    if (date === null || date > today) continue;
    if (date === today && isLater) return 'to come';
    // Without a year, a date half a year back is as likely to be one that is still to come.
    return { date, approx: daysBetween(date, today) > 180 };
  }
  return null;
}

interface Days {
  /** Of the sale, or of the end of the auction. */
  exact: { date: TokyoDate; approx: boolean }[];
  /** "3 days ago", which is an answer only if the item is known to be sold. */
  relative: { date: TokyoDate; approx: boolean }[];
  sold: boolean;
  /** The end is still to come: for certain, or unless the date is one of last year's. */
  toCome: boolean;
  maybeToCome: boolean;
}

/** `last`: place of the last line of the page, which may have been selected only in part. */
function findDays(lines: readonly Fact[], now: Date, last: number): Days {
  const days: Days = { exact: [], relative: [], sold: false, toCome: false, maybeToCome: false };
  for (const [i, line] of lines.entries()) {
    if (line.isTitle || line.cut || line.image) continue;
    const before = lines[i - 1];
    const after = lines[i + 1];
    if (before && !before.isTitle && !before.cut && CAMPAIGN.test(before.text) && !/\d/.test(before.text)) continue;
    for (const d of readDates(line.text) ?? []) {
      const isRelative = (d.groups['unit'] ?? d.groups['word']) !== undefined;
      let { label } = d;
      if (label === null) {
        if (before && IS_END_LABEL.test(before.text)) {
          const above = lines[i - 2];
          // Of two labels in a row, nothing says which date belongs to which.
          if (above && !above.isTitle && (IS_END_LABEL.test(above.text) || IS_OTHER_LABEL.test(above.text))) continue;
          label = 'end';
        } else if (!isRelative || !(before === undefined || (isKnown(before) || MONEY.test(before.text)) && !IS_OTHER_LABEL.test(before.text)) ||
          !(after === undefined || isKnown(after) || MONEY.test(after.text))) continue;
      }
      if (label === 'other') continue;
      if (line.at === last && /\d$/.test(line.text) && d.time === null) continue;
      const day = toDay(d, now);
      if (day === 'to come') days.toCome = true;
      else if (day === 'maybe to come') days.maybeToCome = true;
      if (day === null || typeof day === 'string' || label === 'until') continue;
      days.sold ||= d.sold;
      (isRelative ? days.relative : days.exact).push(day);
    }
  }
  return days;
}

function chooseDay(days: Days, sold: boolean): { date: TokyoDate; approx: boolean } | null {
  const pool = days.exact.length > 0 ? days.exact : sold ? days.relative : [];
  return pool.length > 0 && pool.every((d) => d.date === pool[0]!.date) ? pool[0]! : null;
}

// ---------- still for sale ----------

const ON_SALE = new RegExp(
  '残り?(?:時間)? ?:? ?約? ?\\d+ ?(?:日|時間|分|秒|D(?![A-Z]))|あと ?\\d+ ?(?:日|時間|分|秒)|終了まで|(?:まもなく|間もなく)終了|終了予定|今すぐ(?:落札|購入)|入札する|購入手続き|剩餘時間|(?:剩餘|剩下|還剩) ?\\d' +
    '|(?<![A-Z])(?:\\d+ ?(?:D|DAYS?|H|HRS?|HOURS?|M|MINS?|MINUTES?)(?: \\d+ ?[HM])? (?:LEFT|TO GO)|TIME (?:LEFT|REMAINING)|ENDS (?:IN|ON|TODAY|TOMORROW|SOON|[A-Z]{3,9}\\.? ?\\d|\\d)|ENDING (?:IN|SOON)|BUY (?:IT )?NOW|PLACE BID)(?![A-Z])' +
    '|^[(\\[【]?(?:現在)?(?:出品中|販売中|公開中|オークション中|入札受付中|ON SALE|FOR SALE)[)\\]】]?$',
);
const CURRENT_PRICE = new RegExp(`(?:現在(?:の?価格|の?入札額)?|(?<![A-Z])CURRENT (?:BID|PRICE)) ?:? ?${YEN}`);
const CANCELLED = /キャンセル(?:され|済|しま|になり|と?なりま)/;
/** Joined in pairs, because "残り" and "3日" may be two lines. */
const pairs = (lines: readonly Fact[]): string[] =>
  lines.filter((l) => !CAMPAIGN.test(l.text)).map(({ text }, i, all) => (text.length <= 12 && all[i + 1] ? `${text} ${all[i + 1]!.text}` : text));

// ---------- titles ----------

const BADGE = 'SOLD(?: ?OUT)?|売り切れ(?!御免|次第|必至|前|続出)|売切れ?(?!御免|次第|必至)|(?:全国)?(?:一律)?送料(?:無料|込み?)';
const BRACKETED_BADGE = new RegExp(`[【\\[(（「『［《<＜★☆]\\s?(?:${BADGE})\\s?[】\\])）」』］》>＞★☆]`, 'gi');
const BARE_BADGE = new RegExp(`(?<![A-Za-z])(?:${BADGE})(?![A-Za-z])[!！]*`, 'gi');
const RAW_NUMBER = '[0-9０-９]{1,3}(?:[,，][0-9０-９]{3})+|[0-9０-９]{1,10}';
const RAW_PRICE = `(?:[¥￥] ?(?:${RAW_NUMBER})(?![0-9０-９.,，])(?: ?円)?|(?<![0-9０-９,，.])(?:${RAW_NUMBER}) ?円)`;
const LEADING_PRICE = new RegExp(`^${RAW_PRICE}(?= )`);
const TRAILING_PRICE = new RegExp(`(?<= )${RAW_PRICE}$`);
const EDGE = /^[\s・/|,、:：]+|(?<![\s・/|,、:：])[\s・/|,、:：]+$/g;

/** The seller's title without badges, and without a bare price that was written in one line with it. */
function cleanTitle(raw: string): string {
  let title = tidy(raw.replaceAll(STRUCK, ' ').replace(BRACKETED_BADGE, ' ').replace(BARE_BADGE, ' ')).replace(EDGE, '');
  // "定価 5,000円" is the seller's own text, and cutting it up would leave a riddle.
  const isNamed = (text: string) => LABEL_ONLY.test(text.split(' ').at(-1)!) || OTHER_AMOUNT.test(text) || NAMES_AN_AMOUNT.test(text) || CONVERTED.test(text);
  const lead = LEADING_PRICE.exec(title);
  if (lead && !isNamed(normalizeText(title.slice(lead[0].length)).split(' ')[0]!)) title = title.slice(lead[0].length).replace(EDGE, '');
  const trail = TRAILING_PRICE.exec(title);
  if (trail && !isNamed(normalizeText(title.slice(0, trail.index)).split(' ').slice(-2).join(' '))) title = title.slice(0, trail.index).replace(EDGE, '');
  return title.length > MAX_TITLE ? title.slice(0, MAX_TITLE).replace(/[\uD800-\uDBFF]$/, '').trim() : title;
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
const RARITY_WORD = /レリーフ|アルティメット|ホログラフィック|ゴースト|RELIEF|ULTIMATE|HOLOGRAPHIC|GHOST/;
/** A card for sale, and not only the trade in cards: shops and collectors use "遊戯王" in their names. */
const isAboutACard = (text: string): boolean =>
  GRADED.test(text) || RARITY_WORD.test(text) || findCardNumbers(text).length > 0;
/** Letters besides grading and rarity: a "PSA10" tag is no title. */
const substance = (text: string): number =>
  text.replace(/(?:PSA|ARS|BGS|CGC|GEM|MINT|MT|鑑定(?:済み?|品)?|レリーフ|アルティメットレア|アルティメット|ホログラフィックレア|ホログラフィック|ゴーストレア)/g, '')
    .replace(/[^\p{L}]/gu, '').length;

// "…の小屋" and "…の聖堂" are ordinary words in card names.
const SHOP = new RegExp(
  '専門店|ショップ(?!限定|デュエル|大会)|商店|商会|本舗|書店|古書|リサイクル|質店|買取|取扱|取り扱|多数|在庫|出品者|出品中|コレクター|マニア|ファン(?![ァ-ヶー])|公式ストア|フォロー|SELLER|(?<![A-Z])(?:SHOP|STORE)(?![A-Z])' +
    '|(?:店|(?<![小部山岩酒宿])屋|(?<![聖食講殿本礼拝])堂|ストア)(?=[ !()【】・]|$)|(?:さん|様|さま|ちゃん|くん)(?:のお?(?:店|部屋))?$',
);
const isShop = (text: string): boolean => SHOP.test(text) && findCardNumbers(text).length === 0;
/** A few kanji, only hiragana, or one Latin word without anything about a card: a name as likely as a title. */
const isLikeAPerson = (text: string): boolean =>
  /^(?:[\p{Script=Han}々]{1,4} ?[\p{Script=Han}々]{1,4}|[ぁ-ゟー〜~♪☆★!]+|@?[\w.-]+)$/u.test(text);

const cleanAlt = (alt: string): string => tidy(alt).replace(/(?:の)?(?:商品)?(?:サムネイル|画像|写真|イメージ) ?\d*$/, '').trim();

interface Title {
  line: Entry | null;
  title: string;
}

const usable = (text: string): boolean =>
  !isFurniture(text) && !FILE_NAME.test(text) && !isShop(text) && !(PERSON.test(text) && !isAboutACard(text));

function findTitle(item: { own: readonly Entry[]; alts: readonly string[] }): Title | null {
  const alts = item.alts.map(cleanAlt).filter((a) => a !== '' && usable(normalizeText(a)) && substance(normalizeText(a)) > 0);
  const altKeys = new Set(alts.map((a) => normalizeText(a)));
  let best: { line: Entry; score: number } | null = null;
  let unsure = 0;
  for (const line of item.own) {
    const { text } = line;
    if (line.image || !usable(text)) continue;
    const pictured = altKeys.has(text) && substance(text) >= 2;
    const about = isAboutACard(text);
    if (!pictured && !about) {
      // Nothing tells this line from the seller's name.
      if (isLikeAPerson(text)) continue;
      unsure++;
    }
    const score = (findCardNumbers(text).length > 0 ? 1e7 : 0) + (pictured ? 1e6 : 0) +
      (about && substance(text) >= 2 ? 1e5 : 0) + Math.min(substance(text), 9e4);
    if (!best || score > best.score) best = { line, score };
  }
  const pick = (text: string): string | undefined => alts.find((a) => isAboutACard(normalizeText(a))) ??
    alts.find((a) => !isLikeAPerson(normalizeText(a))) ?? (text === '' ? undefined : alts[0]);
  if (best && best.score < 1e5) {
    // Two such lines are a title and a name in an unknown order.
    const isTag = isAboutACard(best.line.text);
    if (!isTag && unsure > 1) best = null;
    else if (!isTag && pick('') !== undefined && isAboutACard(normalizeText(pick('')!))) best = null;
  }
  if (best) {
    const { line } = best;
    if (substance(line.text) === 0) {
      // Only "PSA10": the picture says of which card.
      const alt = pick(line.text);
      if (alt !== undefined) {
        const key = normalizeText(alt);
        const missing = line.text.split(' ').filter((word) => !key.includes(word)).join(' ');
        return { line, title: cleanTitle(missing === '' ? alt : `${alt} ${missing}`) };
      }
    }
    const cut = /^(.{4,}?) ?\.\.\.$/.exec(line.text)?.[1];
    const full = cut === undefined ? undefined : alts.find((a) => {
      const key = normalizeText(a);
      return key.startsWith(cut) && !key.endsWith('...');
    });
    const title = cleanTitle(full ?? line.raw);
    if (title !== '') return { line, title };
  }
  const alt = pick('');
  const title = alt === undefined ? '' : cleanTitle(alt);
  return title === '' ? null : { line: null, title };
}

/** Text outside the links could be a seller's name, so it must mention the card or its grading. */
const isLooseTitle = (line: Entry): boolean =>
  !line.cut && !line.image && usable(line.text) && !PERSON.test(line.text) && substance(line.text) >= 2 && isAboutACard(line.text) && !/検索|件中/.test(line.text);


// ---------- reading ----------

/** A line of an item with what it is to its values. */
interface Fact extends Entry {
  isTitle: boolean;
  /** Place of the first of the lines that were joined into this one. */
  from: number;
}

/** A box with more lines than this is no card in a list. */
const MAX_ITEM_LINES = 200;

interface Reading {
  key: string;
  state: 'read' | 'untitled' | 'for sale';
  listing: PastedListing;
  /** Where an unlabelled price stands, if it is not in the link itself. */
  side: 'before' | 'after' | null;
}

function readItem({ box, trust }: Frame, headings: readonly string[] | null, size: number, now: Date): Omit<Reading, 'key'> {
  const { lines, mixed } = linesOf(box, headings);
  const all = lines.map((l) => ({ ...l, text: l.text.replace(STRUCK_EDGE, '') })).filter((l) => l.text !== '');
  const isLong = all.length > MAX_ITEM_LINES;
  // The text below an only item is used if the selection did not end there: "link, price" may otherwise
  // be the end of one item and the start of the next. Text above it may be the end of the one before.
  const isWhole = !isLong && (trust === 'box' || (trust === 'alone' && box.end < size));
  const start = trust === 'alone' ? (all.find((l) => l.inLink)?.at ?? size) : -1;
  const isOwn = (l: Entry): boolean => l.inLink || (isWhole && (l.heading || l.at > start));

  let title = findTitle({ own: all.filter((l) => l.inLink), alts: all.filter((l) => l.inLink && l.image).map((l) => l.raw) });
  if (!title && isWhole) {
    const line = all.find((l) => !l.inLink && isLooseTitle(l));
    if (line) title = { line, title: cleanTitle(line.raw) };
  }
  // The seller's own words in the title are not facts about this sale. The same title may be there twice.
  const names = new Set([title?.line?.text, normalizeText(title?.title ?? '')]);
  const facts = isLong ? [] : all.map((l): Fact => {
    const about = l.image ? normalizeText(cleanAlt(l.raw)) : l.text;
    return { ...l, from: l.at, isTitle: names.has(about) || (l.image && isAboutACard(about) && substance(about) >= 2) };
  });
  /** What may say something about this sale. */
  const own = facts.filter((l) => isOwn(l) && !l.cut && !l.isTitle);

  const found = findPrice(facts, mixed);
  // The first and the last line of the page may have been selected only in part.
  const isTorn = found && (found.line.from === 0 || (found.line.at === size - 1 && !(found.isFinal && found.line.text.endsWith('円'))));
  const price = found && !isTorn && isOwn(found.line) ? found : null;
  const days = findDays(facts.filter(isOwn), now, size - 1);

  const isSold = price?.isFinal === true || days.sold || own.some((l) => IS_BADGE.test(l.text) || (WHOLE_PRICE.test(l.text) && HAS_BADGE.test(l.text)));
  const isSelling = days.toCome || pairs(own).some((text) => ON_SALE.test(text));
  const isCurrent = days.exact.length === 0 && pairs(own).some((text) => CURRENT_PRICE.test(text) && !/落札|売/.test(text));
  // Said to be both sold and for sale, or cancelled: neither can be relied on.
  const isClear = !(isSold && (isSelling || own.some((l) => CANCELLED.test(l.text))));
  // An only item has no others to compare its box with, so it has to say itself that it was sold.
  const isSure = isClear && (trust !== 'alone' || isSold);
  const kept = price && (isSure || (isClear && price.line.inLink)) ? price : null;
  const day = isSure ? chooseDay(days, isSold) : null;

  const [platform, id] = box.who!.split(':') as [PastePlatform, string];
  return {
    state: !isSold && (isSelling || days.maybeToCome || isCurrent) ? 'for sale' : title?.title ? 'read' : 'untitled',
    listing: {
      platformId: platform,
      listingId: id,
      url: listingUrl(platform, id),
      title: title?.title ?? '',
      priceJpy: kept?.value ?? null,
      soldOn: day?.date ?? null,
      soldOnApprox: day?.approx ?? false,
      soldStated: isSold && isClear,
    },
    side: !kept || kept.isFinal || kept.line.inLink ? null
      : facts.findIndex((l) => l.at === kept.line.at) < facts.findIndex((l) => l.inLink) ? 'before' : 'after',
  };
}

export function readPaste(tokens: readonly PasteToken[], options: { now: Date }): PasteResult {
  const page = buildPage(tokens);
  findOwners(page);
  const links = page.boxes.flatMap((b) => b.link ?? []);
  if (!links.some((l) => l.kind === 'listing')) {
    const isKnown = links.some((l) => (l.kind === 'foreign' ? l.product !== null : l.kind === 'other' && (l.site === 'known' || l.site === 'seller')));
    const isUnknown = links.some((l) => (l.kind === 'foreign' ? l.product === null : l.kind === 'other' && l.site === 'unknown'));
    const problem = page.size === 0 && links.length === 0 ? 'EMPTY' : isUnknown && !isKnown ? 'UNKNOWN_SITE' : 'NO_LINKS';
    return { listings: [], unreadable: 0, onSale: 0, onSaleListings: [], problem };
  }

  const headingsOf = headingFinder();
  const readings = findFrames(page).map((frame): Reading => {
    let { trust } = frame;
    let headings: string[] | null = null;
    if (isRow(frame.box)) {
      headings = headingsOf(frame.box);
      // An amount in a column without a name could be anything.
      if (headings?.length !== frame.box.children.length) [headings, trust] = [null, 'links'];
    }
    return { key: frame.box.who!, ...readItem({ box: frame.box, trust }, headings, page.size, options.now) };
  });

  // A price above its link is the way this page is written, or the text of something else.
  const count = (side: Reading['side']): number => new Set(readings.filter((r) => r.side === side).map((r) => r.key)).size;
  const [before, after] = [count('before'), count('after')];
  const isUsual = (side: Reading['side']): boolean => side === null || (side === 'before' ? before > Math.max(after, 1) : after > before);

  const copies = new Map<string, PastedListing[]>();
  const forSale = new Map<string, PastedListing>();
  const untitled = new Set<string>();
  // The copy that names the card goes first: another may have only a picture.
  const named = (r: Reading): number => (isAboutACard(normalizeText(r.listing.title)) && substance(normalizeText(r.listing.title)) >= 2 ? 0 : 1);
  for (const { key, state, listing, side } of readings.toSorted((a, b) => named(a) - named(b))) {
    if (state === 'for sale') forSale.set(key, listing);
    else if (state === 'untitled') untitled.add(key);
    else {
      const seen = copies.get(key) ?? [];
      seen.push(isUsual(side) ? listing : { ...listing, priceJpy: null });
      copies.set(key, seen);
    }
  }

  const listings: PastedListing[] = [];
  for (const key of new Set(readings.map((r) => r.key))) {
    const seen = copies.get(key);
    if (!seen) continue;
    const listing = mergeListings(seen);
    // Another copy on the page says that it is still for sale.
    if (!listing.soldStated && forSale.has(key)) continue;
    listings.push(listing);
    forSale.delete(key);
  }
  return {
    listings,
    unreadable: [...untitled].filter((key) => !copies.has(key) && !forSale.has(key)).length,
    onSale: forSale.size,
    onSaleListings: [...forSale.values()].map(({ platformId, listingId }) => ({ platformId, listingId })),
    problem: null,
  };
}


/**
 * All copies of one item, from one page or several. A copy that says the item was sold outranks the
 * others: theirs may be the price that was asked before. Where equal copies differ, neither is right.
 * Merge all copies at once where possible: a pair that disagreed leaves null, which a third could fill.
 */
export function mergeListings(copies: readonly PastedListing[]): PastedListing {
  const sold = copies.filter((c) => c.soldStated);
  const trusted = sold.length > 0 ? sold : copies;
  const first = trusted[0];
  if (!first) throw new RangeError('Nothing to merge');
  const prices = new Set(trusted.flatMap((c) => c.priceJpy ?? []));
  const dates = trusted.filter((c) => c.soldOn !== null);
  const dated = dates.every((c) => c.soldOn === dates[0]!.soldOn) ? (dates.find((c) => !c.soldOnApprox) ?? dates[0]) : undefined;
  return {
    ...first,
    priceJpy: prices.size === 1 ? [...prices][0]! : null,
    soldOn: dated?.soldOn ?? null,
    soldOnApprox: dated?.soldOnApprox ?? false,
  };
}

/** One item seen twice, on one page or on two. */
export const mergeListing = (a: PastedListing, b: PastedListing): PastedListing => mergeListings([a, b]);
