// Reads the sold listings out of a search-results page that the owner copied in the browser.
//
// NOT YET CHECKED AGAINST REAL PAGES. The rules follow public knowledge of the three sites, and every
// sample in the tests is invented. They rely on item links, never on class names or on a fixed order.
//
// A wrong price or date looks perfectly normal, so a value is taken only when the text around it is
// known and harmless. Everything else stays null for the owner to fill in: do not widen a rule here
// without asking what a shipping fee, a list price or a converted amount would look like under it.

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

/**
 * The pasted fragment in reading order. `break`: edges of block elements, table cells and rows, and <br>.
 * `edge` says which one: with it an empty box between two lines does not push them apart. Without it
 * every break counts, and a page with such boxes may be read as if its items ended there.
 */
export type PasteToken =
  | { type: 'text'; text: string }
  /** Crossed-out text: <del>, <s>, <strike>, or styled with line-through. Never a value of the item. */
  | { type: 'struck'; text: string }
  | { type: 'link'; href: string }
  | { type: 'endlink' }
  | { type: 'image'; alt: string }
  | { type: 'break'; edge?: 'open' | 'close' | 'point' };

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
  /** Text of a link to something else, such as an advertisement or a shop. What follows may belong to it. */
  cut: boolean;
}

interface Item {
  /** Null for an item that only separates others. */
  listing: { platform: PastePlatform; id: string } | null;
  product: string | null;
  /** The heading or footer of another section. */
  section: boolean;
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
  /** All breaks say which edge they are, so the distances are exact. */
  exact: boolean;
  sawKnownSite: boolean;
  sawUnknownSite: boolean;
}

/** Headings and footers after which nothing belongs to the item above. */
const SECTION = /^(?:おすすめ|オススメ|関連(?:商品|する|ワード|キーワード)|この商品を|最近(?:見|チェック)|あなた(?:に|への)|閲覧履歴|よく一緒|保存した検索|カテゴリーから|カテゴリから|ヘルプ|利用規約|プライバシー|会社概要|ページトップ|©|\(C\)|COPYRIGHT)/;

/** Stands where crossed-out text was. */
const STRUCK = '\uFFFC';
const STRUCK_EDGE = /^[ \uFFFC]+|(?<![ \uFFFC])[ \uFFFC]+$/g;
const tidy = (s: string): string => s.replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

type Edge = Extract<PasteToken, { type: 'break' }>['edge'];

/** How far apart two pieces of text are: the elements left and entered on the way from one to the other. */
interface Distance {
  left: number;
  entered: number;
  unknown: number;
  points: number;
}
const nowhere = (): Distance => ({ left: 0, entered: 0, unknown: 0, points: 0 });
function pass(d: Distance, edge: Edge): void {
  if (edge === 'open') d.entered++;
  else if (edge === undefined) d.unknown++;
  else if (edge === 'point') d.points = 1;
  else if (d.entered > 0) d.entered--;
  else d.left++;
}
const total = (d: Distance): number => d.left + d.entered + d.unknown + d.points;

function layOut(tokens: readonly PasteToken[]): Layout {
  const out: Layout = {
    items: [], gaps: [{ lines: [], endBreaks: 0 }], hasContent: false, exact: true, sawKnownSite: false, sawUnknownSite: false,
  };
  let gap = out.gaps[0]!;
  let current: Item | null = null;
  /** The gap above an item whose link has shown nothing yet: breaks inside the link still widen it. */
  let entering: { gap: Gap; way: Distance } | null = null;
  let link: LinkTarget | null = null;
  let way = nowhere();
  let parts: string[] = [];
  let length = 0;

  function flush(): void {
    if (parts.length === 0) return;
    const raw = tidy(parts.join('').slice(0, MAX_LINE));
    parts = [];
    length = 0;
    if (raw === '') return;
    out.hasContent = true;
    entering = null;
    // Kept only to end what belongs to the item above, and for the doubts it may raise.
    const cut = link?.kind === 'other';
    const line: Line = { raw, text: normalizeText(raw).slice(0, MAX_LINE), inLink: link !== null, breaks: total(way), cut };
    way = nowhere();
    if (link && !cut) current?.own.push(line);
    else if (!cut && SECTION.test(line.text)) open({ listing: null, product: null, section: true, own: [], alts: [] });
    else gap.lines.push(line);
  }

  function cross(edge: Edge): void {
    pass(way, edge);
    if (edge === undefined) out.exact = false;
    if (!entering) return;
    pass(entering.way, edge);
    entering.gap.endBreaks = total(entering.way);
  }

  function open(item: Item): void {
    gap.endBreaks = total(way);
    entering = item.section ? null : { gap, way };
    way = nowhere();
    out.items.push(item);
    gap = { lines: [], endBreaks: 0 };
    out.gaps.push(gap);
    current = item;
  }

  function enter(target: LinkTarget): void {
    if (target.kind === 'other') {
      if (target.site === 'known') out.sawKnownSite = true;
      if (target.site === 'unknown') out.sawUnknownSite = true;
      // Also without text: a picture may be all there is of an advertisement.
      gap.lines.push({ raw: '', text: '', inLink: true, breaks: total(way), cut: true });
      way = nowhere();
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
      // Text between two links of one item is its own, unless something else stands between them.
      for (const line of beforeCut(gap.lines)) current.own.push(line);
      gap.lines = [];
      way = nowhere();
    } else {
      open({ listing, product, section: false, own: [], alts: [] });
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
      case 'struck':
        // Not a value, but what stands around it must not grow together into one.
        if (length < MAX_LINE && token.text.trim() !== '') {
          parts.push(STRUCK);
          length += STRUCK.length;
        }
        break;
      case 'break':
        flush();
        cross(token.edge);
        break;
      case 'link':
        flush();
        out.hasContent = true;
        link = readLink(token.href);
        enter(link);
        break;
      case 'endlink':
        flush();
        entering = null;
        link = null;
        break;
      case 'image':
        entering = null;
        if (link && link.kind !== 'other') out.items.at(-1)?.alts.push(token.alt.slice(0, MAX_LINE));
        break;
    }
  }
  flush();
  gap.endBreaks = total(way);
  return out;
}

/** The lines before the first link to something else, and that link's text. */
function beforeCut(lines: readonly Line[]): Line[] {
  const at = lines.findIndex((l) => l.cut);
  if (at < 0) return [...lines];
  return [...lines.slice(0, at), ...lines.slice(at, at + 2).filter((l) => l.cut)];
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

const NUMBER = '(?:\\d{1,3}(?:,\\d{3})+|\\d{1,10})';
const YEN = `(?:(?<![A-Z.])(?:JP)?¥ ?${NUMBER}(?![\\d.,]| ?[万千億])(?: ?円)?|(?<![\\d.,])${NUMBER} ?円)`;
const TAX_INCLUDED = '(?: ?\\(?税込み?\\)?)?';
const SOLD_BADGE = '(?:SOLD(?: ?OUT)?|売り切れ|売切れ?)!?';
/** The whole line is one amount in yen, at most with the badge that the item was sold. */
const WHOLE_PRICE = new RegExp(`^(?:${SOLD_BADGE}[ :/|-]*)?(${YEN})${TAX_INCLUDED}(?:[ /|-]*${SOLD_BADGE})?$`);
/** Any trace of money, understood or not. */
const MONEY = /¥|\d ?[万千億]?円|\d ?[万億](?![a-z])/;

const FOREIGN_MONEY = new RegExp(
  '[$€£₩₱฿₫₹₽]|(?:CN|RMB|HK|TW) ?¥|(?<![A-Z])(?:USD|TWD|NTD|HKD|CNY|RMB|EUR|GBP|KRW|SGD|MYR|THB|IDR|VND|AUD|CAD)(?![A-Z])' +
    '|\\d ?(?:元|圓|塊)|(?:人民|台|臺|港|日)[幣币]|[美歐欧港]元|美金|ドル|ユーロ|ウォン|ペソ|バーツ',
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
const HAS_FINAL_LABEL = new RegExp(FINAL_LABEL);
const LABEL_ONLY = new RegExp(`^${FINAL_LABEL} ?:?$`);
const LABELLED = new RegExp(`(?<![^ |/)\\],])${FINAL_LABEL} ?:? ?(${YEN})`);
const SOLD_AT = new RegExp(`(?<![^ |/)\\],])(${YEN}) ?(?:で|にて)落札(?:されました|しました)?`);
/** All that may stand in one line with a labelled price. */
const HARMLESS = new RegExp(
  `${SOLD_BADGE}|送料(?:無料|込み?)|(?:開始|即決|現在|送料)(?:価格|時)? ?:? ?${YEN}|入札(?:件数|数)? ?:? ?\\d+ ?件?|\\d+ ?入札` +
    '|(?:終了|落札)(?:日時|日)? ?:? ?(?:20\\d\\d[-/.年])?\\d{1,2}[-/.月]\\d{1,2}日?(?: ?\\(.\\))?(?: ?\\d{1,2}[:時]\\d{2}分?)?|\\(?税込み?\\)?|\\(?税 ?0 ?円\\)?|[ |/,:・-]',
  'g',
);
const isHarmless = (text: string): boolean => text.replace(HARMLESS, '') === '';

function toPrice(amount: string): number | null {
  const value = Number(amount.replace(/[^\d]/g, ''));
  return value > 0 && value <= MAX_PRICE ? value : null;
}

/** A line of the item with what it is to the price. */
interface PriceLine {
  text: string;
  isTitle: boolean;
  cut: boolean;
}

/** Puts "¥" / "15,000", "15,000" / "円" and "落札" / "15,000円" back together when a break separates them. */
function joinPrices(lines: readonly PriceLine[]): PriceLine[] {
  const out: PriceLine[] = [];
  const attach = (line: PriceLine, by: string) => {
    out[out.length - 1] = { ...line, text: out.at(-1)!.text + by + line.text };
  };
  for (const line of lines) {
    const before = out.at(-1);
    if (before && !before.cut && !before.isTitle && !line.cut && !line.isTitle &&
      ((/^(?:JP)?¥$/.test(before.text) && /^\d/.test(line.text)) || (/^\d[\d,]*$/.test(before.text) && line.text === '円'))) {
      attach(line, '');
    } else out.push(line);
  }
  const joined = out.splice(0);
  joined.forEach((line, i) => {
    const label = out.at(-1);
    const above = out.at(-2);
    // Of two labels in a row, nothing says which one the next amount belongs to.
    const stacked = above !== undefined && !above.isTitle && !MONEY.test(above.text) &&
      (OTHER_AMOUNT.test(above.text) || NAMES_AN_AMOUNT.test(above.text) || LABEL_ONLY.test(above.text));
    if (label && i > 0 && !label.isTitle && !line.isTitle && !line.cut && LABEL_ONLY.test(label.text) && MONEY.test(line.text)) {
      attach(line, stacked ? ' ? ' : ' ');
    } else out.push(line);
  });
  return out;
}

/** The final price if the text leaves no other reading, otherwise null. */
function findPrice(scope: readonly PriceLine[], title: string): number | null {
  const lines = joinPrices(scope);
  const others = lines.filter((l) => !l.isTitle);
  if (others.some((l) => FOREIGN_MONEY.test(l.text))) return null;

  const labelled = new Set<number | null>();
  const plain = new Set<number | null>();
  let plainIsSafe = true;
  for (const [i, line] of lines.entries()) {
    const { text } = line;
    if (line.isTitle) continue;
    if (line.cut) {
      if (OTHER_AMOUNT.test(text) || CONVERTED.test(text)) plainIsSafe = false;
      continue;
    }
    if (!MONEY.test(text)) {
      if (OTHER_AMOUNT.test(text) || CONVERTED.test(text)) plainIsSafe = false;
      continue;
    }
    const final = LABELLED.exec(text) ?? SOLD_AT.exec(text);
    if (final && isHarmless(text.slice(0, final.index)) && isHarmless(text.slice(final.index + final[0].length))) {
      labelled.add(toPrice(final[1]!));
      continue;
    }
    const whole = WHOLE_PRICE.exec(text)?.[1];
    const before = lines[i - 1];
    const after = lines[i + 1];
    const named = before !== undefined && !before.isTitle && !MONEY.test(before.text) &&
      (OTHER_AMOUNT.test(before.text) || (NAMES_AN_AMOUNT.test(before.text) && !PLAIN_PRICE_WORD.test(before.text)));
    if (named || (OTHER_AMOUNT.test(text) && !HAS_FINAL_LABEL.test(text))) {
      // Known to be some other amount: no price, and no contradiction to a labelled one.
      plainIsSafe = false;
      continue;
    }
    // An amount that is not understood may be the price itself.
    if (whole === undefined) return null;
    plain.add(toPrice(whole));
    if (before && !maybeAbovePrice(before, title)) plainIsSafe = false;
    if (after && !after.isTitle && (/^[,.]|^\d[\d,]*[,.]\d+$/.test(after.text) ||
      (!MONEY.test(after.text) && NAMES_AN_AMOUNT.test(after.text) && !PLAIN_PRICE_WORD.test(after.text)))) plainIsSafe = false;
  }
  const values = new Set([...labelled, ...plain]);
  if (values.size !== 1 || (labelled.size === 0 && !plainIsSafe)) return null;
  return [...values][0]!;
}

/** What stands above a bare amount could be its name, so it must be something known. */
const maybeAbovePrice = ({ text, isTitle }: PriceLine, title: string): boolean =>
  isTitle || title.includes(text) || MONEY.test(text) || PLAIN_PRICE_WORD.test(text) || isSoldText(text) ||
  isFurniture(text) || isAboutACard(text);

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
const TIME = /^ ?(?:\([^)]\) ?)?(\d{1,2})(?::|時)(\d{2})/;
const DATE_LABEL = new RegExp(
  '(?<other>(?:終了予定|(?:セール|キャンペーン|クーポン|受付|販売|出品|開催|配信|募集|応募|予約|割引|特典|注文)の?(?:終了|期間|期限)|出品|更新|公開|登録|発売|発送|開始|お?届け?|到着|配送|受付|投稿|閲覧' +
    '|質問|コメント|鑑定|購入|仕入|入荷|印刷|発行|販売|期限|締切|〆切|有効|予約|支払|入金|開催|クーポン|セール|キャンペーン)(?:日時|日)?|LISTED|UPDATED|POSTED|GRADED|RELEASED?|BOUGHT|PURCHASED|SHIPS?|SHIPPED|EXPIRES?|UNTIL)' +
    '|(?<sold>(?:終了|落札|売却|成約|取引|決済)(?:日時|日)?|売れた日|(?<![A-Z])SOLD(?: ON)?(?![A-Z]))',
  'g',
);
const SOLD_AFTER = /^(?: ?に| )?(?:落札|終了(?!予定)|売却|売れ|売り切れ)(?!.{0,8}\d)/;
const OTHER_AFTER = /^ ?(?:[〜~]|(?:に|の|から|まで)? ?(?:出品|更新|公開|登録|発売|発送|開始|お?届|到着|終了予定|購入|仕入|入荷|鑑定|開催|締切|〆切|期限|まで|から|以内|以降)(?!.{0,8}\d))/;
/** A date without a year that comes round again this soon is more likely that one than last year's. */
const SOON_DAYS = 31;

interface DateFact {
  labelled: boolean;
  /** "3 days ago": of what, only the sale itself can tell. */
  relative: boolean;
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
    return { date: toTokyoDate(new Date(now.getTime() - n * ms)), approx: true };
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
  for (const y of [year, year + 1]) {
    const next = makeDate(y, month, day);
    if (next !== null && next > today && daysBetween(today, next) <= SOON_DAYS) return null;
  }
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

function findDates(lines: readonly { text: string }[], now: Date): DateFact[] {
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
      const label = SOLD_AFTER.test(after) ? 'sold' : OTHER_AFTER.test(after) || /[〜~] ?$/.test(before) ? 'other'
        : lastLabel(before, DATE_LABEL, 4) ?? (from === 0 && before.length <= 4 ? carried : null);
      from = end;
      if (label === 'other') continue;
      // "9/10" alone is as likely a score or a page number.
      if (g['sm'] !== undefined && time === '' && label === null) continue;
      if (g['word'] !== undefined && label === null) continue;
      const read = readDate(g, rest, now);
      if (!read) continue;
      const relative = g['unit'] !== undefined || g['word'] !== undefined;
      found.push({ labelled: label === 'sold', relative, date: read.date, approx: read.approx || label !== 'sold' });
    }
    const label = danglingLabel(text.slice(from), DATE_LABEL);
    // Of two labels in a row, nothing says which date belongs to which.
    if (from === 0 && carried !== null && label !== null) return [];
    carried = label;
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

// ---------- sold, or still for sale ----------

const SOLD = new RegExp(
  '(?<![A-Z])(?<!NOT )SOLD(?![A-Z])(?! ?(?:BY|SEPARATELY|AS)(?![A-Z]))|売り切れ(?!御免|ごめん|次第|必至|続出|間近|注意|前|のみ|る)|売切(?!御免|次第|必至)|売却済|販売済|取引済|成約済|売れ(?:ました|た(?!ら))' +
    '|成約(?:価格|金額|額|日時?)?(?=[ :¥\\d)]|$|しま)|落札(?:され|し)ました' +
    '|(?<!(?:今すぐ|未|即|を|の|平均|最高|最低|前回|過去|予想|予定|参考|類似) ?)落札(?:済み?|価格|金額|額|日時?)?(?=[ :¥\\d)]|$)',
);
const NOT_SOLD = /落札者(?:なし|はいません)|落札されません|未落札|^\d[\d,]*\+? SOLD$/;
const isSoldText = (text: string): boolean => SOLD.test(text) && !NOT_SOLD.test(text);

const ON_SALE = new RegExp(
  '残り(?:時間)? ?:? ?\\d|あと ?\\d+ ?(?:日|時間|分|秒)|終了予定|今すぐ(?:落札|購入)|入札する|購入手続き|剩餘時間|(?:剩餘|剩下|還剩) ?\\d' +
    '|(?<![A-Z])(?:\\d+ ?(?:D|DAYS?|H|HRS?|HOURS?|M|MINS?|MINUTES?)(?: \\d+ ?[HM])? LEFT|TIME LEFT|ENDS IN|ENDING (?:IN|SOON)|BUY (?:IT )?NOW|PLACE BID)(?![A-Z])' +
    '|^[(\\[【]?(?:現在)?(?:出品中|販売中|公開中|オークション中|入札受付中|ON SALE|FOR SALE)[)\\]】]?$',
);
const CURRENT_PRICE = new RegExp(`(?:現在(?:の?価格|の?入札額)?|(?<![A-Z])CURRENT (?:BID|PRICE)) ?:? ?${YEN}`);
/** Joined in pairs, because "残り" and "3日" may be two lines. */
const pairs = (lines: readonly { text: string }[]): string[] =>
  lines.map(({ text }, i) => (text.length <= 12 && lines[i + 1] ? `${text} ${lines[i + 1]!.text}` : text));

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
  line: Line | null;
  title: string;
}

const usable = (text: string): boolean =>
  !isFurniture(text) && !FILE_NAME.test(text) && !isShop(text) && !(PERSON.test(text) && !isAboutACard(text));

function findTitle(item: Item): Title | null {
  const alts = item.alts.map(cleanAlt).filter((a) => a !== '' && usable(normalizeText(a)) && substance(normalizeText(a)) > 0);
  const altKeys = new Set(alts.map((a) => normalizeText(a)));
  let best: { line: Line; score: number } | null = null;
  let unsure = 0;
  for (const line of item.own) {
    const { text } = line;
    if (!line.inLink || line.cut || !usable(text)) continue;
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
const isLooseTitle = (line: Line): boolean =>
  !line.cut && usable(line.text) && !PERSON.test(line.text) && substance(line.text) >= 2 && isAboutACard(line.text) && !/検索|件中/.test(line.text);

// ---------- which item the text between two items belongs to ----------

type Side = 'after' | 'before' | 'unclear';
const NEAR = 4;
const MAX_GAP = 40;

interface Placement {
  side: Side;
  /** The narrowest gap between two items: a gap at least this wide ends an item. */
  boundary: number;
  /** Gaps whose text certainly belongs to the item above, for `after`. */
  certain: ReadonlySet<number>;
}

const sum = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0);
const max = (list: readonly number[]): number => list.reduce((a, b) => Math.max(a, b), 0);

/**
 * Decides once per page and kind of value whether it is written after its item's link or before it.
 *
 * In a list, the way from one item to the next leads out of one element and into another, so it
 * crosses more breaks than the way between two parts of one item. A value nearer to the link above
 * than to the one below is therefore part of the item above, and the reverse. Where both are equally
 * far, as in "price, link, price, link" without elements around the pairs, nothing can tell.
 */
function place({ items, gaps, exact }: Layout, tail: number, has: (line: Line) => boolean): Placement {
  const certain = new Set<number>();
  const beside: { gap: number; above: number }[] = [];
  let lead = Infinity;
  let trail = Infinity;
  let narrowest = Infinity;
  let tied = false;
  /** A value that may belong to the item below or to a link to something else. */
  let adrift = false;
  let proven = false;
  for (let g = 1; g < gaps.length - 1; g++) {
    const { lines, endBreaks } = gaps[g]!;
    // Text below a heading of another section belongs to no item, and a heading owns no text above it.
    if (items[g - 1]!.section || items[g]!.section) continue;
    const steps = [...lines.map((l) => l.breaks), endBreaks];
    // Every way to the next item is wider than any inside one.
    narrowest = Math.min(narrowest, max(steps));
    const cut = lines.findIndex((l) => l.cut);
    const isValue = (line: Line, i: number) => !line.cut && (cut < 0 || i < cut) && has(line);
    const first = lines.findIndex(isValue);
    if (first < 0) {
      const from = lines.findLastIndex((l) => l.cut) + 1;
      const at = cut < 0 ? -1 : lines.findIndex((l, i) => i >= from && has(l));
      if (at >= 0 && max(steps.slice(0, at + 1)) > max(steps.slice(at + 1))) lead = Math.min(lead, max(steps.slice(0, at + 1)));
      continue;
    }
    const last = lines.findLastIndex(isValue);
    const above = steps.slice(0, first + 1);
    const below = steps.slice(last + 1);
    const toCut = cut < 0 ? Infinity : max(steps.slice(last + 1, cut + 1));
    if (max(above) > max(below)) {
      // With another link in between, it is more likely that link's than the next item's.
      if (cut < 0) lead = Math.min(lead, max(above));
      else adrift = true;
    }
    else if (max(above) === max(below)) tied ||= cut < 0;
    else {
      trail = Math.min(trail, max(below));
      // However the lines in between are nested, the item below cannot be the nearer one.
      if (exact && sum(above) < 2 * max(below) - sum(below)) proven = true;
      if (max(above) <= toCut) certain.add(g);
      else beside.push({ gap: g, above: max(above) });
    }
  }

  // Text in front of an advertisement's link may be part of the advertisement. A link that nearly every
  // item has, such as the one to its seller, is part of the item.
  const valued = gaps.filter((gap, g) => g > 0 && !items[g - 1]!.section && beforeCut(gap.lines).some((l) => !l.cut && has(l)));
  if (valued.filter((gap) => gap.lines.some((l) => l.cut)).length * 2 > valued.length) {
    for (const { gap, above } of beside) if (above < trail) certain.add(gap);
  }

  const before = gaps[0]!;
  const after = gaps.at(-1)!;
  // "平均 25,000円" in the page's head is no item's price.
  const start = before.lines.slice(-NEAR).findLastIndex((l) => !l.cut && has(l) && !OTHER_AMOUNT.test(l.text));
  const atStart = start >= 0;
  const beforeSteps = [...before.lines.slice(-NEAR).map((l) => l.breaks), before.endBreaks];
  const end = beforeCut(after.lines.slice(0, tail)).findIndex((l) => !l.cut && has(l));
  const atEnd = end >= 0;
  const unclear: Placement = { side: 'unclear', boundary: 0, certain };

  if (lead < Infinity && trail < Infinity) return unclear;
  if (lead < Infinity) return atStart && !atEnd && !tied ? { side: 'before', boundary: lead, certain } : unclear;
  if (trail < Infinity) return atStart && !atEnd && !proven ? unclear : { side: 'after', boundary: trail, certain };
  if (tied || adrift) return unclear;
  // No item in between to compare with. A value of the page's head must be farther away than the one below.
  if (atStart && !(atEnd && max(after.lines.slice(0, end + 1).map((l) => l.breaks)) < max(beforeSteps.slice(start + 1)))) return unclear;
  return { side: 'after', boundary: narrowest, certain };
}

/** The lines of gaps[i + 1] that belong to item i. */
function linesAfter(items: readonly Item[], gaps: readonly Gap[], i: number, tail: number, { boundary, certain }: Placement): Line[] {
  const { lines } = gaps[i + 1]!;
  const isLast = i === items.length - 1;
  // An advertisement in a box of its own says nothing about the item above.
  const left = lines.slice(0, lines.findIndex((l) => l.cut) + 1).some((l) => l.breaks >= boundary);
  if (!isLast && !items[i + 1]!.section) return certain.has(i + 1) ? beforeCut(lines).slice(0, MAX_GAP).filter((l) => !l.cut || !left) : [];
  // The rest of the page follows, so the item ends where the others would.
  const end = lines.findIndex((l) => l.breaks >= boundary);
  return beforeCut(lines.slice(0, Math.min(end < 0 ? Infinity : end, isLast ? tail : MAX_GAP)));
}

/** The lines of gaps[i] that belong to item i. */
function linesBefore(gaps: readonly Gap[], i: number, { boundary }: Placement, has: (line: Line) => boolean, labelled: boolean): Line[] {
  const { lines, endBreaks } = gaps[i]!;
  let from = lines.length;
  let step = endBreaks;
  while (from > 0 && step < boundary && lines.length - from < MAX_GAP) step = lines[--from]!.breaks;
  const own = lines.slice(from);
  // The selection starts with the value itself: its label may have been left out.
  if (labelled && i === 0 && from === 0 && own[0] !== undefined && has(own[0])) return [];
  if (own.some((l) => l.cut) || (i > 0 && lines.slice(0, from).some((l) => !l.cut && has(l)))) return [];
  return own;
}

// ---------- reading ----------

export function readPaste(tokens: readonly PasteToken[], options: { now: Date }): PasteResult {
  const { now } = options;
  const page = layOut(tokens);
  const { items, gaps } = page;
  if (!items.some((i) => i.listing)) {
    const problem = !page.hasContent ? 'EMPTY' : page.sawUnknownSite && !page.sawKnownSite ? 'UNKNOWN_SITE' : 'NO_LINKS';
    return { listings: [], unreadable: 0, onSale: 0, problem };
  }

  // The last item is followed by the rest of the page, so it gets no more lines than the others have.
  let longest = 0;
  for (const gap of gaps.slice(1, -1)) if (gap.lines.length <= MAX_GAP) longest = Math.max(longest, gap.lines.length);
  const tail = items.length > 1 ? longest : 12;

  const kinds = {
    price: (l: Line) => MONEY.test(l.text) || l.text === '円' || FOREIGN_MONEY.test(l.text),
    date: (l: Line) => findDates([l], now).length > 0,
    sold: (l: Line) => isSoldText(l.text),
    sale: (l: Line) => ON_SALE.test(l.text) || /^(?:残り(?:時間)?|あと|現在(?:の?価格)?) ?:?$/.test(l.text),
    title: isLooseTitle,
  };
  type Kind = keyof typeof kinds;
  const places = Object.fromEntries(
    Object.entries(kinds).map(([kind, has]) => [kind, place(page, tail, has)]),
  ) as Record<Kind, Placement>;

  const copies = new Map<string, PastedListing[]>();
  const untitled = new Set<string>();
  const forSale = new Set<string>();
  items.forEach((item, i) => {
    if (!item.listing) return;
    const { platform, id } = item.listing;
    const key = `${platform}:${id}`;
    /** The item's lines in reading order. */
    const linesOf = (kind: Kind): Line[] => {
      const where = places[kind];
      return where.side === 'after' ? [...item.own, ...linesAfter(items, gaps, i, tail, where)]
        : where.side === 'before' ? [...linesBefore(gaps, i, where, kinds[kind], kind === 'price' || kind === 'date'), ...item.own]
        : [...item.own];
    };

    let title = findTitle(item);
    if (!title) {
      const line = linesOf('title').find((l) => !l.inLink && isLooseTitle(l));
      if (line) title = { line, title: cleanTitle(line.raw) };
    }
    // The seller's own words in the title are not facts about this sale. The same title may be there twice.
    const own = title?.line?.text;
    const facts = (kind: Kind): Line[] => linesOf(kind).filter((l) => !l.cut && l.text !== own);

    const sold = facts('sold').some((l) => isSoldText(l.text)) ||
      item.alts.some((a) => /^(?:SOLD(?: ?OUT)?|売り切れ|売切れ?)$/.test(normalizeText(a))) ||
      (own !== undefined && /^[【[(]?(?:SOLD(?: ?OUT)?|売り切れ)(?![A-Z]|続出|御免|次第|必至)|(?<![A-Z])(?:SOLD(?: ?OUT)?|売り切れ)[\])】!]*$/.test(own));
    const selling = pairs(facts('sale')).some((text) => ON_SALE.test(text));
    const dates = findDates(facts('date'), now);
    const hasEnded = dates.some((d) => d.labelled);
    if (!sold && (selling || (!hasEnded && pairs(facts('price')).some((text) => CURRENT_PRICE.test(text))))) {
      forSale.add(key);
      return;
    }
    if (!title || title.title === '') {
      untitled.add(key);
      return;
    }

    // Said to be both sold and for sale: neither can be relied on.
    const clear = !(sold && selling);
    const scope = linesOf('price').map((l): PriceLine => ({
      text: l.text.replaceAll(STRUCK, ' ').trim() === '' ? '' : l.text.replace(STRUCK_EDGE, ''), isTitle: l.text === own, cut: l.cut,
    }));
    const date = clear ? chooseDate(dates.filter((d) => sold || !d.relative)) : null;
    const listing: PastedListing = {
      platformId: platform,
      listingId: id,
      url: listingUrl(platform, id),
      title: title.title,
      priceJpy: clear ? findPrice(scope, normalizeText(title.title)) : null,
      soldOn: date?.date ?? null,
      soldOnApprox: date?.approx ?? false,
      soldStated: sold && clear,
    };
    copies.set(key, [...(copies.get(key) ?? []), listing]);
  });

  const listings: PastedListing[] = [];
  for (const [key, seen] of copies) {
    const listing = mergeListings(seen);
    // Another copy on the page says that it is still for sale.
    if (listing.soldStated || !forSale.has(key)) {
      listings.push(listing);
      forSale.delete(key);
    }
  }
  let unreadable = 0;
  for (const key of untitled) if (!copies.has(key) && !forSale.has(key)) unreadable++;
  return { listings, unreadable, onSale: forSale.size, problem: null };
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
