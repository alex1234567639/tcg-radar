import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isPasteListingId, listingUrl, readPaste } from '../src/core/paste-listings.ts';
import type { PastedListing, PasteToken } from '../src/core/paste-listings.ts';
import { html } from './helpers/paste-html.ts';

// Invented samples. No real page of any platform has been checked yet; replace these once we have some.

const now = new Date('2026-12-25T15:00:00+09:00');

const read = (source: string) => readPaste(html(source), { now });
const one = (source: string): PastedListing => {
  const { listings } = read(source);
  assert.equal(listings.length, 1, JSON.stringify(listings));
  return listings[0]!;
};
/** An item among others: the box of an only item is not trusted as readily. */
const among = (item: string, other = `<a href="${M}m999">極光の毛糸大蛇</a>`) => `<ul><li>${item}</li><li>${other}</li></ul><footer>© Example</footer>`;
const brief = (source: string) => read(source).listings.map((l) => [l.listingId, l.title, l.priceJpy, l.soldOn]);

const M = 'https://jp.mercari.com/item/';
const Y = 'https://auctions.yahoo.co.jp/jp/auction/';

describe('addresses', () => {
  const link = (href: string) => read(`<a href="${href}">星砂の時計竜 PSA10</a>`);
  const accepted: [string, string][] = [
    [`${M}m12345678901?source=search#top`, `${M}m12345678901`],
    ['/item/m123', `${M}m123`],
    ['//jp.mercari.com/en/item/m123/', `${M}m123`],
    ['https://jp.mercari.com/shops/product/2JAbCdEfGhIjKlMnOpQrSt', 'https://jp.mercari.com/shops/product/2JAbCdEfGhIjKlMnOpQrSt'],
    ['https://page.auctions.yahoo.co.jp/jp/auction/x1234567890', `${Y}x1234567890`],
    ['https://auctions.yahoo.co.jp/jp/auction/1234567890?a=b', `${Y}1234567890`],
    ['/jp/auction/K1234567890', `${Y}k1234567890`],
    ['https://paypayfleamarket.yahoo.co.jp/item/z123456789?a=b', 'https://paypayfleamarket.yahoo.co.jp/item/z123456789'],
    ['/item/Z123', 'https://paypayfleamarket.yahoo.co.jp/item/z123'],
    ['https://snkrdunk.com/apparels/1234/used/567890?x=1', 'https://snkrdunk.com/apparels/1234/used/567890'],
  ];
  for (const [href, url] of accepted) it(href, () => assert.equal(link(href).listings[0]?.url, url));

  const refused = [
    'https://evil.com/jp.mercari.com/item/m123', 'https://jp.mercari.com.evil.com/item/m123',
    'https://eviljp.mercari.com/item/m123', 'https://jp.mercari.com@evil.com/item/m123',
    'https://user:pw@jp.mercari.com/item/m123', 'https://jp.mercari.com:8443/item/m123',
    'https://evil.com/?u=https://jp.mercari.com/item/m123', 'javascript:/item/m123',
    `${M}m123/edit`, 'https://jp.mercari.com/user/profile/123', 'https://jp.mercari.com/search?keyword=x',
    'https://snkrdunk.com/apparels/1234', 'https://snkrdunk.com/apparels/1234/used', 'https://[bad',
    'https://paypayfleamarket.yahoo.co.jp/item/123', 'https://paypayfleamarket.yahoo.co.jp/item/z123/edit',
    'https://paypayfleamarket.yahoo.co.jp/search/x', 'https://paypayfleamarket.yahoo.co.jp.evil.com/item/z123',
  ];
  for (const href of refused) it(`refuses ${href}`, () => assert.deepEqual(link(href).listings, []));

  it('validates ids', () => {
    assert.ok(isPasteListingId('mercari', 'm123'));
    for (const id of ['', 'm', '123', 'm123/..', 'm123\n', 'M123 ', '../../x']) assert.ok(!isPasteListingId('mercari', id), id);
    assert.ok(!isPasteListingId('yahoo_auction', 'x123?y'));
    assert.ok(!isPasteListingId('snkrdunk', '1234'));
    assert.throws(() => listingUrl('mercari', 'x/y'), RangeError);
  });
  it('explains why nothing was found', () => {
    assert.equal(readPaste([], { now }).problem, 'EMPTY');
    assert.equal(read('<div> </div><p></p>').problem, 'EMPTY');
    assert.equal(read('<p>星砂の時計竜 PSA10 ¥5,000</p>').problem, 'NO_LINKS');
    assert.equal(read('<a href="https://jp.mercari.com/">ホーム</a><a href="https://x.example/">広告</a>').problem, 'NO_LINKS');
    assert.equal(read('<a href="https://snkrdunk.com/apparels/12">星砂の時計竜</a>').problem, 'NO_LINKS');
    assert.equal(read('<a href="https://shop.example/item/9">星砂の時計竜</a>').problem, 'UNKNOWN_SITE');
  });
});

describe('Mercari', () => {
  const card = (id: string, title: string, price: string, sold = true) => `<li><div><a href="/item/${id}"><div>
    <img alt="${title}のサムネイル">${sold ? '<div>売り切れ</div>' : ''}<div><span>¥</span><span>${price}</span></div></div>
    <span>${title}</span></a></div></li>`;
  const page = `<header><a href="/">メルカリ</a><a href="/mypage">マイページ</a><div>遊戯王 PSA10 の検索結果</div></header>
    <div>絞り込み</div><div>価格</div><div>¥300 〜 ¥999,999</div><div>販売状況</div><div>売り切れ</div><ul>
    ${card('m101', '星砂の時計竜 レリーフ PSA10', '198,000')}${card('m102', '霧灯書庫の番人 PSA9', '1,000')}
    ${card('m103', '極光の毛糸大蛇 ARS10+', '45,000', false)}</ul><div>次へ</div><footer><p>利用規約</p><p>© Example ¥1</p></footer>`;

  it('reads a results page', () => {
    assert.deepEqual(read(page), {
      listings: [
        { platformId: 'mercari', listingId: 'm101', url: `${M}m101`, title: '星砂の時計竜 レリーフ PSA10', priceJpy: 198000, soldOn: null, soldOnApprox: false, soldStated: true },
        { platformId: 'mercari', listingId: 'm102', url: `${M}m102`, title: '霧灯書庫の番人 PSA9', priceJpy: 1000, soldOn: null, soldOnApprox: false, soldStated: true },
        { platformId: 'mercari', listingId: 'm103', url: `${M}m103`, title: '極光の毛糸大蛇 ARS10+', priceJpy: 45000, soldOn: null, soldOnApprox: false, soldStated: false },
      ],
      unreadable: 0,
      onSale: 0,
      onSaleListings: [],
      problem: null,
    });
  });
  it('merges picture, title and price links, also when repeated later', () => {
    const l = `<div><a href="${M}m1"><img alt=""></a><a href="${M}m1?ref=t">星砂の時計竜 PSA10</a><div>SOLD</div><a href="${M}m1">￥１５，０００</a></div>`;
    assert.deepEqual(brief(l + `<div><a href="${M}m2">みかん色の占い猫 PSA9</a></div>` + l), [
      ['m1', '星砂の時計竜 PSA10', 15000, null], ['m2', 'みかん色の占い猫 PSA9', null, null],
    ]);
  });
  it('drops the values on which two copies of one item disagree', () => {
    const copy = (p: string) => `<div><a href="${M}m1">星砂の時計竜 PSA10<br>${p}</a></div><div><a href="${M}m2">占い猫 PSA9</a></div>`;
    assert.equal(read(copy('¥1,000') + copy('¥2,000')).listings[0]?.priceJpy, null);
  });
  it('uses the picture when the link has no text or a cut title', () => {
    assert.equal(one(`<a href="${M}m1"><img alt="星砂の時計竜 PSA10の画像"></a>`).title, '星砂の時計竜 PSA10');
    assert.equal(one(`<a href="${M}m1"><img alt="星砂の時計竜 レリーフ PSA10のサムネイル"><p>星砂の時計竜 レリ…</p></a>`).title, '星砂の時計竜 レリーフ PSA10');
  });
  it('counts items without a readable title', () => {
    const r = read(`<a href="${M}m1"><img alt="画像"><div>¥1,000</div></a><a href="${M}m2">占い猫 PSA10</a>`);
    assert.equal(r.unreadable, 1);
    assert.deepEqual(r.listings.map((l) => l.listingId), ['m2']);
  });
  it('does not join a like count to the price', () => {
    const like = (inner: string) => one(`<a href="${M}m1"><div>占い猫 PSA10</div>${inner}</a><p>次へ</p>`).priceJpy;
    assert.equal(like('<div>3</div><div><span>5,000</span><span>円</span></div>'), 5000);
    assert.equal(like('<span>3</span><span>5,000</span><span>円</span>'), null);
  });
  it('does not take another currency for yen', () => {
    assert.equal(one(`<a href="${M}m1"><div>占い猫 PSA10</div><div>NT$ 5,000</div></a>`).priceJpy, null);
  });
});

describe('Yahoo! Auctions', () => {
  const row = (id: string, title: string, rest: string) => `<li><div><a href="${Y}${id}"><img alt="${title}"></a></div>
    <div><h3><a href="${Y}${id}">${title}</a></h3><div>${rest}</div>
    <div><a href="https://auctions.yahoo.co.jp/seller/abc">出品者 とても長い名前のカード専門店 PSA10多数</a><span>評価 99.8%</span></div></div></li>`;
  const closed = `<div>落札相場</div><div>最低 500円 平均 9,000円 最高 90,000円</div><ul>
    ${row('x1000001', '【送料無料】星砂の時計竜 PSA10', '<dl><dt>落札</dt><dd>15,000円</dd><dt>開始</dt><dd>1,000円</dd></dl><span>入札</span><span>12</span><div>終了</div><div>12/24 21:35</div>')}
    ${row('x1000002', '霧灯書庫の番人 ARS10', '<span>落札</span><span>8,000円</span><span>開始</span><span>8,000円</span><div>終了 02/03 09:00</div>')}
    </ul><div>関連する商品</div><div>おすすめ 700円</div>`;
  it('reads closed auctions', () => {
    const { listings } = read(closed);
    assert.deepEqual(brief(closed), [
      ['x1000001', '星砂の時計竜 PSA10', 15000, '2026-12-24'], ['x1000002', '霧灯書庫の番人 ARS10', 8000, '2026-02-03'],
    ]);
    assert.ok(listings.every((l) => l.soldStated));
    // Without a year, most of a year back is no longer certain.
    assert.deepEqual(listings.map((l) => l.soldOnApprox), [false, true]);
  });
  it('reads a table', () => {
    const tr = (id: string, t: string, p: string, d: string) => `<tr><td><a href="${Y}${id}">${t}</a></td><td>${p}円</td><td>1円</td><td>3</td><td>${d}</td></tr>`;
    const rows = `${tr('a1', '占い猫 PSA10', '3,000', '2026/12/20')}${tr('a2', '時計竜 PSA9', '4,000', '2026/12/21 21:00')}`;
    const head = (...names: string[]) => `<tr>${names.map((n) => `<th>${n}</th>`).join('')}</tr>`;
    const read3 = (source: string) => brief(source).map((l) => l.slice(2));
    const both = [[3000, '2026-12-20'], [4000, '2026-12-21']];
    const names = ['商品名', '落札価格', '開始価格', '入札', '終了日時'];
    assert.deepEqual(read3(`<table>${head(...names)}${rows}</table>`), both);
    assert.deepEqual(read3(`<table><thead>${head(...names)}</thead><tbody>${rows}</tbody></table>`), both);
    // The columns decide, not the order.
    assert.deepEqual(read3(`<table>${head('商品名', '開始価格', '落札価格', '入札', '出品日')}${rows}</table>`), [[1, null], [1, null]]);
    // Without a heading for every column an amount could be anything.
    for (const top of ['', head(...names.slice(1)), head('並び替え', 'a', 'b', 'c', 'd')]) assert.deepEqual(read3(`<table>${top}${rows}</table>`), [[null, null], [null, null]]);
  });
  it('leaves out a running auction', () => {
    const r = read(row('x2', '時計竜 PSA10', '落札 5,000円') + row('x1', '占い猫 PSA10', '<span>現在</span><span>1,000円</span><span>即決</span><span>5,000円</span><button>今すぐ落札</button><div>残り 3日</div>'));
    assert.deepEqual([r.listings.map((l) => l.listingId), r.onSale, r.onSaleListings], [['x2'], 1, [{ platformId: 'yahoo_auction', listingId: 'x1' }]]);
  });
  it('reads the flea-market items mixed into the results, under their own platform', () => {
    const flea = `<li><a href="https://paypayfleamarket.yahoo.co.jp/item/z1"><img alt="時計竜 PSA9"></a><div>
      <h3><a href="https://paypayfleamarket.yahoo.co.jp/item/z1">時計竜 PSA9</a></h3><div><span>落札</span><span>9,999円</span></div>
      <div>Yahoo!フリマ</div><div>未使用</div><div><span>入札</span><span>1</span></div><div>12/20 18:34終了</div></div></li>`;
    const r = read(`<ul>${row('x1', '占い猫 PSA10', '落札 1,000円')}${flea}${row('x2', '番人 PSA8', '落札 2,000円')}</ul>`);
    assert.deepEqual(r.listings.map((l) => [l.platformId, l.listingId, l.title, l.priceJpy, l.soldOn, l.soldStated]), [
      ['yahoo_auction', 'x1', '占い猫 PSA10', 1000, null, true],
      ['yahoo_fleamarket', 'z1', '時計竜 PSA9', 9999, '2026-12-20', true],
      ['yahoo_auction', 'x2', '番人 PSA8', 2000, null, true],
    ]);
  });
  it('leaves out a flea-market item that is still for sale', () => {
    const r = read(`<ul><li><a href="https://paypayfleamarket.yahoo.co.jp/item/z1">時計竜 PSA9</a><div>即決 9,999円</div><div>今すぐ購入</div></li>
      ${row('x1', '占い猫 PSA10', '落札 1,000円')}</ul>`);
    assert.deepEqual([r.listings.map((l) => l.listingId), r.onSaleListings], [['x1'], [{ platformId: 'yahoo_fleamarket', listingId: 'z1' }]]);
  });
});

describe('SNKRDUNK', () => {
  const S = 'https://snkrdunk.com/apparels/';
  it('reads single used items and skips product pages', () => {
    const r = read(`<div><a href="${S}77"><img alt="星砂の時計竜">星砂の時計竜 最安 ¥9,000</a></div>
      <ul><li><a href="${S}77/used/1001"><img alt="PSA10"><p>PSA10</p><p>星砂の時計竜 TDGS-JP999</p><p>¥88,000</p><p>SOLD</p></a><a href="${S}77">商品を見る</a><p>12月20日</p></li>
      <li><a href="${S}77/used/1002"><p>星砂の時計竜 TDGS-JP999</p><p>¥70,000</p><p>PSA9</p></a><a href="${S}77">商品を見る</a><p>2日前</p></li></ul>`);
    assert.deepEqual(r.listings.map((l) => [l.listingId, l.title, l.priceJpy, l.soldOn, l.soldOnApprox, l.soldStated]), [
      ['77-1001', '星砂の時計竜 TDGS-JP999', 88000, null, false, true],
      // Nothing says what "12月20日" and "2 days ago" are the dates of.
      ['77-1002', '星砂の時計竜 TDGS-JP999', 70000, null, false, false],
    ]);
  });
});

describe('text between two items', () => {
  const page = (items: string[]) => `<ul>${items.map((i) => `<li><div>${i}</div></li>`).join('')}</ul>`;
  const a = `<a href="${M}m1">占い猫 PSA10</a>`;
  const b = `<a href="${M}m2">時計竜 PSA9</a>`;
  it('belongs to the item whose box it is in', () => {
    assert.deepEqual(brief(page([`${a}<p>¥1,000</p>`, `${b}<p>¥2,000</p>`]) + '<p>次へ</p>').map((l) => l[2]), [1000, 2000]);
    assert.deepEqual(brief(page([`${a}<p>¥1,000</p>`, b])).map((l) => l[2]), [1000, null]);
  });
  it('belongs to the item below when the page is written that way', () => {
    assert.deepEqual(brief('<h1>検索結果</h1><p>2件</p>' + page([`<p>¥1,000</p>${a}`, `<p>¥2,000</p>${b}`])).map((l) => l[2]), [1000, 2000]);
  });
  it('is not guessed when the selection was cut at both ends', () => {
    assert.deepEqual(brief(`<p>¥500</p>${a}<p>¥1,000</p>${b}`).map((l) => l[2]), [null, null]);
    assert.deepEqual(brief(page([a, `<p>¥2,000</p>${b}`])).map((l) => l[2]), [null, null]);
    // The end of the last amount may be missing.
    assert.deepEqual(brief(page([`${a}<p>¥1,000</p>`, `${b}<p>¥2</p>`])).map((l) => l[2]), [1000, null]);
  });
  it('uses a title beside an empty link only if it is about a card', () => {
    assert.equal(read(page([`<a href="${M}m1"></a><p>占い猫のカード PSA10</p><p>¥1,000</p><p>なまえの長い出品者さん</p>`, b])).listings[0]!.title, '占い猫のカード PSA10');
    assert.equal(read(page([`<a href="${M}m1"></a><p>なまえの長い出品者さん</p>`])).unreadable, 1);
  });
});

describe('prices', () => {
  const price = (rest: string) => read(among(`<a href="${M}m1">占い猫 PSA10</a><div>${rest}</div>`)).listings[0]!.priceJpy;
  const cases: [string, number | null][] = [
    ['¥1,234', 1234], ['￥1234', 1234], ['１，２３４円', 1234], ['1,234 円(税込)', 1234], ['¥<br>1,234', 1234], ['1,234<br>円', 1234],
    ['¥1,234 送料 ¥800', null], ['送料込み 1,234円', null], ['送料<br>800円<br>落札価格<br>1,234円', 1234],
    ['割引前 ¥2,000 ¥1,234', null], ['¥1,234 500円OFFクーポン', null], ['1,234円で落札 開始 1円', 1234],
    ['¥2,000 ¥1,234', null], ['¥1,234 - SOLD', 1234], ['¥300 - ¥999', null], ['開始 1円 落札 1,234円', 1234], ['1.5万円', null], ['¥1.5万', null], ['300円〜999円', null], 
    ['現在 1,000円 落札されました', null], ['¥0', null], ['¥99999999999', null], ['¥9,999,999,999', null], ['1,234', null], ['$1,234', null],
    ['落札 1,000円 落札 2,000円', null],
  ];
  for (const [rest, want] of cases) it(rest, () => assert.equal(price(rest), want));
});

describe('dates', () => {
  const date = (rest: string, at = now) => {
    const l = readPaste(html(among(`<a href="${M}m1">占い猫 PSA10 2020年1月1日購入</a><div>${rest}</div>`)), { now: at }).listings[0]!;
    if (l.listingId !== 'm1') return 'for sale';
    return l.soldOn === null ? null : `${l.soldOnApprox ? '~' : ''}${l.soldOn}`;
  };
  const cases: [string, string | null][] = [
    ['終了 2026/12/24 21:35', '2026-12-24'], ['終了日時:2026年12月24日(木) 21時35分', '2026-12-24'], ['落札日<br>2026.12.24', '2026-12-24'],
    ['12/24 21:35 終了', '2026-12-24'], ['開始 12/17 21:35 終了 12/24 21:35', '2026-12-24'], ['12/17 開始 12/24 終了', '2026-12-24'],
    ['終了 12/25 14:59', '2026-12-25'], ['終了 12/25 15:01', 'for sale'], ['終了 12/26 10:00', 'for sale'],
    // Nothing says what these are the dates of.
    ['12/24 21:35', null], ['12月24日', null], ['2026-12-24', null], ['12/24', null], ['9/10', null],
    ['終了 2026/12/26', 'for sale'], ['終了 2026/02/30', null], ['終了 13/40', null],
    ['3時間前', null], ['3時間前に売れました', '~2026-12-25'], ['14時間前に落札', '~2026-12-25'], ['15時間前に落札', '~2026-12-25'],
    ['2日前', null], ['2日前に落札', '~2026-12-23'], ['1週間前', null], ['昨日', null], ['昨日 落札', '~2026-12-24'], ['落札 昨日', '~2026-12-24'],
    ['1か月前', null], ['2ヶ月前', null], ['1年前', null], ['2日前に更新', null], ['出品日 12/20 10:00', null], ['2日前後で発送', null],
    ['終了 12/20 10:00<br>終了 12/21 10:00', null], ['', null],
  ];
  for (const [rest, want] of cases) it(rest || '(none)', () => assert.equal(date(rest), want));
  it('uses the Tokyo calendar', () => {
    const newYear = new Date('2026-12-31T15:30:00Z');
    assert.equal(date('終了 1/1 0:10', newYear), '2027-01-01');
    assert.equal(date('終了 12/31 23:50', newYear), '2026-12-31');
    assert.equal(date('終了 2/29 10:00', newYear), '~2024-02-29');
  });
});

describe('titles', () => {
  const title = (inner: string) => one(`<a href="${M}m1">${inner}</a>`).title;
  const cases: [string, string][] = [
    ['【送料無料】占い猫 PSA10', '占い猫 PSA10'], ['SOLD 占い猫 PSA10', '占い猫 PSA10'], ['<span>SOLD</span><span>占い猫 PSA10</span>', '占い猫 PSA10'],
    ['占い猫 PSA10 売り切れ', '占い猫 PSA10'], ['占い猫 PSA10 ¥15,000', '占い猫 PSA10'], ['<span>占い猫 PSA10</span><span>15,000円</span>', '占い猫 PSA10'],
    ['SOLDIER 占い猫', 'SOLDIER 占い猫'], ['占い猫　ＰＳＡ１０', '占い猫　ＰＳＡ１０'.replace('　', ' ')],
    ['<p>占い猫 PSA10</p><p>なまえがとてもとても長い出品者さんのお店</p><p>★★★★★ (123)</p><p>いいね! 45</p>', '占い猫 PSA10'],
  ];
  for (const [inner, want] of cases) it(inner, () => assert.equal(title(inner), want));
  it('takes no price from the title', () => {
    assert.equal(one(`<a href="${M}m1">占い猫 PSA10 ¥15,000</a>`).priceJpy, null);
    assert.equal(one(`<a href="${M}m1">1円スタート 占い猫 PSA10</a>`).priceJpy, null);
  });
  it('is at most 1000 characters without half a surrogate pair', () => {
    const t = title(`占い猫${'😀'.repeat(900)}`);
    assert.equal(t.length, 999);
    assert.ok(t.endsWith('😀'));
  });
});

describe('large and hostile input', () => {
  const timed = (tokens: PasteToken[]) => {
    const start = performance.now();
    readPaste(tokens, { now });
    const ms = performance.now() - start;
    assert.ok(ms < 8000, `${Math.round(ms)} ms`);
  };
  const lines = (text: string, n: number): PasteToken[] =>
    Array.from({ length: n }, () => [{ type: 'text', text } as const, { type: 'break' } as const]).flat();
  const link: PasteToken = { type: 'link', href: `${M}m1` };
  it('300,000 lines', () => timed([link, { type: 'endlink' }, ...lines('占い猫 PSA10 ¥1,000 12/24 21:35', 300_000)]));
  it('100,000 items', () => timed(Array.from({ length: 100_000 }, (_, i): PasteToken[] => [
    { type: 'link', href: `/item/m${i}` }, { type: 'text', text: '占い猫 PSA10' }, { type: 'endlink' }, { type: 'text', text: '¥1' }, { type: 'break' },
  ]).flat()));
  const open: PasteToken = { type: 'break', edge: 'open' };
  const close: PasteToken = { type: 'break', edge: 'close' };
  it('100,000 rows of a table', () => timed(Array.from({ length: 100_000 }, (_, i): PasteToken[] => [
    open, { ...open, cell: true }, { type: 'link', href: `/item/m${i}` }, { type: 'text', text: '占い猫 PSA10' }, { type: 'endlink' }, { ...close, cell: true },
    { ...open, cell: true }, { type: 'text', text: '1円' }, { ...close, cell: true }, close,
  ]).flat()));
  it('200,000 boxes in one another, with an item in each', () => timed([
    ...Array.from({ length: 200_000 }, (_, i): PasteToken[] => [open, { type: 'link', href: `/item/m${i}` }, { type: 'endlink' }]).flat(), ...Array.from({ length: 200_000 }, () => close),
  ]));
  it('200,000 ends without a beginning', () => timed([link, ...Array.from({ length: 200_000 }, (_, i): PasteToken => (i % 2 ? close : { type: 'endlink' })), link]));
  it('100,000 copies of one item', () => timed(Array.from({ length: 100_000 }, (): PasteToken[] => [open, link, { type: 'text', text: '占い猫 PSA10' }, { type: 'endlink' }, { type: 'text', text: '¥1' }, close]).flat()));
  it('300,000 fragments of one line', () => timed([link, ...Array.from({ length: 300_000 }, (): PasteToken => ({ type: 'text', text: '1,' }))]));
  for (const c of [' ', '1', '1,', '¥1,111,', '(', '・', 'ー', 'A ', '12/', '落札', '2026/', '...', '送料', '前', 'ﷺ', '【SOLD', '-A']) {
    it(`5 MB of ${JSON.stringify(c)}`, () => {
      const long = c.repeat(Math.ceil(5_000_000 / c.length));
      timed([link, { type: 'text', text: long }, { type: 'image', alt: long }, { type: 'link', href: long }]);
      const short = c.repeat(Math.ceil(1990 / c.length)) + 'x';
      timed([link, ...lines(short, 200), { type: 'endlink' }, ...lines(short, 200), { type: 'link', href: '/item/m2' }]);
    });
  }
});
