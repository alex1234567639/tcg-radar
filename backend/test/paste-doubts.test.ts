import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeListing, mergeListings, readPaste } from '../src/core/paste-listings.ts';
import type { PastedListing } from '../src/core/paste-listings.ts';
import { html } from './helpers/paste-html.ts';

// Layouts in which an earlier version silently read something wrong. All samples are invented.

const now = new Date('2026-12-25T12:00:00+09:00');
const M = 'https://jp.mercari.com/item/';
const Y = 'https://auctions.yahoo.co.jp/jp/auction/';
const T = ['霧灯書庫の番人 レリーフ DEMO2-JP001 PSA10', '紙凧の風車騎士 レリーフ DEMO2-JP002 PSA9', 'ガラス傘の精 レリーフ DEMO2-JP004 PSA10', '苔岩の配達亀 ホログラフィック DEMO2-JP003 PSA10'];
const read = (source: string, edges = true) => readPaste(html(source + '<footer>© Example</footer>', edges), { now });
const link = (i: number, title = T[i - 1]!) => `<a href="${M}m${i}">${title}</a>`;
const list = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
/** One item of a list, so that its box is known. */
const among = (item: string) => list([item, link(4)]);
const first = (item: string) => read(among(item)).listings[0]!;
/** " / " stands for a new line. */
const lines = (text: string) => text.split(' / ').map((t) => `<div>${t}</div>`).join('');
const values = (source: string, key: 'priceJpy' | 'soldOn' | 'soldStated' | 'title') => read(source).listings.map((l) => l[key]);

describe('amounts that are not the price', () => {
  const wrong = [
    '$150 / ≈ ¥23,000', 'SOLD / $150 / ≈ ¥23,000', 'US$ 120.00 (約¥18,000)', 'US$ 120.00', 'HK$500 / 約 ¥9,500', 'NT$2,800', 'CN¥ 500', '€80 / ¥14,000', '¥14,000 / 80 EUR', '落札 ¥18,000 / $120',
    'Shipping ¥750', 'SOLD / Shipping ¥750', 'SOLD / ¥12,000 / Shipping ¥750', '運費 ¥750', '原價 ¥750', '配送料金 / 750円', '配送料金 750円', '発送料 ¥750', '送料 230円', '送料 / 750円', '750円 / 送料',
    '送料（全国一律・匿名配送）：750円', '送料（全国一律・匿名配送） / 750円', '送料 / 全国一律 / 750円', 'ネコポス 210円', 'ネコポス / 210円', '梱包代 / 300円', '保証金: / 5,000円', 'なぞの表示 / 5,000円',
    '¥3,000値下げしました', '1,000円お得', '¥500引きクーポン', '鑑定料 3,000円', '鑑定料 / 3,000円', 'Retail ¥1,650', 'Starting price / ¥1,000', 'Starting price: ¥1,000', 'Current bid: ¥5,000', 'Lowest ask ¥12,000',
    '相場 9,000円', '相場 / 9,000円', '平均落札価格 9,000円', '平均 落札価格 9,000円', '平均 / 落札価格 / 9,000円', '最高落札価格 9,000円', '前回 / 落札 / 9,000円', '定価 / 5,000円', '購入価格 / 2,000円',
    '開始 1円', '開始価格 / 1,000円', '即決 20,000円', '開始価格 / 落札価格 / 1円 / 11,000円', '落札価格 / 開始価格 / 11,000円 / 1円', '現在 / 8,000円', '落札 1,000円 / 落札 2,000円',
    '1.2万円', '落札 1.2万円', '落札 約12,000円', '¥12,000〜', '¥12,000～ / 出品数 3', '¥15,000 → ¥12,000', '¥15,000 / ¥12,000', '¥300 - ¥999', '落札 11,000円（税込 12,100円）', '<s>¥30,000</s>', '<del>¥30,000</del> / SOLD',
    '¥<s>30,000</s>12,000', '¥12,000 / P 1,200円分還元', '¥12 / ,000', '<a href="/help/fee">鑑定料</a>5,000円', '5,000円<a href="/help/fee">鑑定料</a>',
  ];
  for (const text of wrong) {
    it(text, () => {
      assert.deepEqual(values(list([link(1) + lines(text)]), 'priceJpy').filter((p) => p !== null), []);
      assert.deepEqual(values(among(link(1) + lines(text)), 'priceJpy').filter((p) => p !== null), []);
      assert.deepEqual(values(list([`<a href="${M}m1">${T[0]}${lines(text.includes('<a') ? '' : text)}</a>`]), 'priceJpy').filter((p) => p !== null), []);
    });
  }
  for (const text of ['定価 5,000円', '相場30,000円', '元値 ¥8,000', '送料 210円', '購入価格¥2,000', '30,000円', '落札 30,000円']) {
    it(`in the title: ${text}`, () => {
      const l = first(link(1, `${T[0]} ${text}`) + '<div>SOLD</div>');
      assert.equal(l.priceJpy, null);
      assert.equal(l.title, text === '30,000円' ? T[0] : `${T[0]} ${text}`);
    });
  }
});

describe('prices that are still read', () => {
  const right: [string, number][] = [
    ['¥12,000', 12000], ['SOLD / ¥12,000', 12000], ['¥12,000 / SOLD', 12000], ['¥12,000 SOLD', 12000], ['¥ / 12,000', 12000], ['12,000 / 円', 12000], ['♡ 12 / ¥ / 15,000', 15000],
    ['落札　１２，３４５円', 12345], ['落札 12,000円 / 開始 1円', 12000], ['開始 1円 落札 12,000円', 12000], ['開始 / 1円 / 落札 / 12,000円', 12000], ['落札 / 12,000円 / 開始 / 1円', 12000],
    ['落札 12,000円 / 230円（送料）', 12000], ['落札価格 / 12,000円 / 別途 ゆうパック 750円', 12000], ['落札 12,000円 / 合計 12,750円', 12000], ['落札 11,000円 / （税0円）', 11000],
    ['落札 12,000円 送料無料', 12000], ['¥12,000 / 送料無料', 12000], ['¥12,000(税込)', 12000], ['Sold for ¥12,000', 12000], ['12,000円で落札', 12000], ['<s>¥30,000</s> ¥12,000', 12000],
    ['落札 3 / 5,000円', 5000], ['PSA10 / ¥12,000', 12000], ['価格 / ¥12,000', 12000],
  ];
  for (const [text, price] of right) it(text, () => assert.equal(first(link(1) + lines(text)).priceJpy, price));
});

describe('still for sale', () => {
  for (const text of ['¥8,000 / 残り2日 / 入札 3', '残り / 3日 / ¥8,000', '¥12,000 / 2 days left', '8,000円 / 12/28 22:00 終了予定', '現在 8,000円 / 残り 3日', '現在 8,000円', '現在 / 8,000円', 'Current bid: ¥5,000', '¥5,000 / 出品中']) {
    it(text, () => {
      const r = read(list([link(1) + lines(text), `${link(2)}<div>SOLD</div><div>¥1,000</div>`]));
      assert.deepEqual([r.listings.map((l) => l.listingId), r.onSale, r.unreadable], [['m2'], 1, 0]);
    });
  }
  it('is not believed when the item is also said to be sold', () => {
    const r = read(among(link(1) + lines('落札 12,000円 / 残り 3日')));
    assert.deepEqual([r.onSale, r.listings[0]!.priceJpy, r.listings[0]!.soldStated], [0, null, false]);
  });
  it('is not said by a shop with many offers', () => assert.equal(read(among(link(1) + lines('¥8,000 / PSA多数出品中！'))).onSale, 0));
  it('gives way to a copy that was sold', () => {
    const r = read(list([link(1) + lines('¥8,000 / 残り2日'), link(2), link(1) + lines('落札 9,000円')]));
    assert.deepEqual([r.onSale, r.listings.find((l) => l.listingId === 'm1')!.priceJpy], [0, 9000]);
  });
});

describe('text between items', () => {
  const four = (f: (i: number) => string) => [1, 2, 3, 4].map(f);
  const all = [11000, 22000, 33000, 44000];
  const none = [null, null, null, null];
  const flat = (i: number) => `<div>¥${i}${i},000</div><div>${link(i)}</div>`;
  const head = '<header><div><div><h1>検索結果</h1></div></div></header>';
  const layouts: [name: string, source: string, want: (number | null)[]][] = [
    ['price above, in a box', head + four((i) => `<div><div>¥${i}${i},000</div><div>${link(i)}</div></div>`).join(''), all],
    ['price above, in a box, first label perhaps cut off', four((i) => `<div><div>¥${i}${i},000</div><div>${link(i)}</div></div>`).join(''), [null, 22000, 33000, 44000]],
    ['price above, as paragraphs', head + four((i) => `<p>¥${i}${i},000<br>${link(i)}<br></p>`).join(''), all],
    ['price above, no boxes', `<div>${four(flat).join('')}</div>`, none],
    ['price above, no boxes, cut at both ends', `<div><div>${link(9, T[0])}</div>${four(flat).join('')}<div>¥99,999</div></div>`, [null, ...none]],
    ['price above, no boxes, with a header', `<div><div>絞り込み ¥300</div>${four(flat).join('')}<div>次のページ</div></div>`, none],
    ['price above, one item', `<div><div>¥11,000</div><div>${link(1)}</div></div>`, [null]],
    ['price below', list(four((i) => `${link(i)}<div>¥${i}${i},000</div>`)), all],
    ['price below, cut at both ends', list(['<div>¥55,000</div><div>12/01</div>', ...four((i) => `${link(i)}<div>¥${i}${i},000</div>`), link(5, T[0])]), [...all, null]],
    ['price below, one missing', list([`${link(1)}<div>¥11,000</div>`, link(2), `${link(3)}<div>¥33,000</div>`]), [11000, null, 33000]],
    ['table, price first', `<table><tr><th>価格</th><th>商品</th><th>終了</th></tr>${four((i) => `<tr><td>${i}${i},000円</td><td>${link(i)}</td><td>12/0${i} 21:00</td></tr>`).join('')}</table>`, all],
    ['table with two prices', `<table><tr><th>商品</th><th>落札価格</th><th>開始価格</th></tr>${four((i) => `<tr><td>${link(i)}</td><td>${i}${i},000円</td><td>1円</td></tr>`).join('')}</table>`, all],
    ['only a footer has a price', `<div>${four((i) => `<div>${link(i)}</div>`).join('')}<div>¥500</div></div>`, none],
    ['footer after the last price', `${list([`${link(1)}<div>¥11,000</div>`, link(2)])}<footer><div>¥500</div></footer>`, [11000, null]],
    ['advertisement with a price', list([`${link(1)}<div>¥11,000</div>`, '<div>PR</div><a href="https://ads.example.com/x">高価買取!</a><div>¥99,800</div>', `${link(2)}<div>¥22,000</div>`]), [11000, 22000]],
    ['advertisement after an item without a price', list([link(1), '<a href="https://ads.example.com/x">高価買取!</a><div>最大 ¥99,800</div>', `${link(2)}<div>¥22,000</div>`]), [null, 22000]],
    ['advertisement with only a picture', list([link(1), '<a href="https://ads.example.com/x"><img alt=""></a><div>¥99,800</div>', `${link(2)}<div>¥22,000</div>`]), [null, 22000]],
    ['advertisement with its price in front', list([link(1), '<div>¥99,800</div><a href="https://ads.example.com/x">高価買取!</a>', `${link(2)}<div>¥22,000</div>`, `${link(3)}<div>¥33,000</div>`]), [null, 22000, 33000]],
    ['shop between two items', list([`${link(1)}<div>¥11,000</div><a href="https://jp.mercari.com/shops/profile/a">店</a><div>¥1</div>`, `${link(2)}<div>¥22,000</div><a href="https://jp.mercari.com/shops/profile/a">店</a><div>¥1</div>`]), [11000, 22000]],
    ['twice with different prices', list([`${link(1)}<div>¥11,000</div>`, `${link(1)}<div>¥12,000</div>`]), [null]],
    ['two pages in one paste', `${list(four((i) => `${link(i)}<div>落札 ${i}${i},000円</div>`))}<div>${[5, 6, 7].map((i) => `<div>¥${i}${i},000</div><div>${link(i, T[0])}</div>`).join('')}</div>`, [...all, null, null, null]],
  ];
  for (const [name, source, want] of layouts) {
    it(name, () => {
      assert.deepEqual(values(source, 'priceJpy'), want);
      // Without edges there are no boxes, and so no telling.
      assert.deepEqual(read(source, false).listings.map((l) => l.priceJpy), want.map(() => null), 'without edges');
    });
  }
  it('is not pushed away by empty boxes', () => {
    const spacer = '<div></div><div><div></div></div>';
    const rows = (f: (i: number) => string) => list(four(f));
    assert.deepEqual(values(head + rows((i) => `<div>¥${i}${i},000</div>${spacer}<div>${link(i)}</div>`), 'priceJpy'), all);
    assert.deepEqual(values(rows((i) => `${i === 1 ? '' : `<div>¥${i}${i},000</div>`}${spacer}<div>${link(i)}</div>`), 'priceJpy'), [null, 22000, 33000, 44000]);
    assert.deepEqual(values(`<div>${four((i) => `<div>${link(i)}</div><div>¥${i}${i},000</div>${spacer}`).join('')}</div>`, 'priceJpy'), none);
  });

  it('keeps the seller link of every item from hiding the price', () => {
    const row = (i: number) => `<div><a href="${Y}x${i}"><img alt="${T[i - 1]}"></a></div><div><h3><a href="${Y}x${i}">${T[i - 1]}</a></h3><dl><dt>落札</dt><dd>${i}${i},000円</dd><dt>開始</dt><dd>1円</dd></dl>
      <div>12/0${i} 21:00終了</div><div><a href="https://auctions.yahoo.co.jp/seller/abc">山田太郎のレリーフ屋</a></div></div>`;
    const { listings } = read(`<div>落札相場 平均価格 25,000円 最安 1,000円</div>${list(four(row))}`);
    assert.deepEqual(listings.map((l) => [l.priceJpy, l.soldOn, l.soldOnApprox, l.title]), four((i) => i as never).map((_, i) => [all[i], `2026-12-0${i + 1}`, false, T[i]]));
  });
  it('gives a badge to the right item', () => {
    assert.deepEqual(values(list([`${link(1)}<div>¥1</div><div>SOLD</div>`, `${link(2)}<div>¥2</div>`]), 'soldStated'), [true, false]);
    assert.deepEqual(values(list([`<div>SOLD</div>${link(1)}<div>¥1</div>`, `${link(2)}<div>¥2</div>`, `<div>SOLD</div>${link(3)}<div>¥3</div>`]), 'soldStated'), [true, false, true]);
    assert.deepEqual(values(`<div><div>販売状況：売り切れのみ</div>${link(1)}<div>¥1</div></div>`, 'soldStated'), [false]);
    assert.deepEqual(values(`${list([`${link(1)}<div>¥1</div>`, `${link(2)}<div>¥2</div>`])}<aside><div>販売状況</div><div>売り切れ</div></aside>`, 'soldStated'), [false, false]);
  });
  it('does not take sales talk in a title for a sale', () => {
    for (const talk of ['落札相場より安く', '成約御礼', '売り切れ続出']) assert.deepEqual(values(list([link(1, `${T[0]} ${talk}`)]), 'soldStated'), [false], talk);
  });
});

describe('dates', () => {
  const cases: [string, string | null][] = [
    ['2026/12/20 21:00 終了', '2026-12-20'], ['12/20 21:00 終了', '2026-12-20'], ['12月20日 21時05分 終了', '2026-12-20'], ['2025年1月5日 終了', '2025-01-05'],
    // Without a year and about to come round again.
    ['12/31 21:00 終了', null], ['1/5 21:00 終了', null], ['1/25 21:00 終了', null], ['1/26 21:00 終了', '~2026-01-26'], ['終了日 12月26日', null], ['12/25 23:00 終了', null],
    ['終了日時 2026/12/31', null], ['2027/01/02 21:00', null], ['出品日 2026/10/01', null], ['2026/10/01に出品', null], ['購入日 2026/11/01', '2026-11-01'], ['鑑定日 2026/01/05', null],
    ['3日前', '~2026-12-22'], ['3日前に出品', null], ['更新 3日前', null], ['2週間前', '~2026-12-11'], ['3か月前', null], ['13時間前', '~2026-12-24'], ['Sold 3 days ago', '~2026-12-22'], ['昨日 23:00 終了', '~2026-12-24'],
    ['状態 9/10', null], ['評価 9/10', null], ['開始日時 12/1 10:00 / 終了日時 12/8 22:00', '2026-12-08'], ['開始日時 / 終了日時 / 12/1 10:00 / 12/8 22:00', null], ['Sold 12/10/2026', null], ['12/27 お届け予定', null], ['支払い後3日以内に発送', null],
    ['令和7年12月20日', null], ["'25年12月20日", null], ['26/12/20 終了', null], ['12/1〜12/8 開催 終了', null], ['2026/12/1〜2026/12/8', null], ['キャンペーン 12/31まで / 12/20終了', '2026-12-20'], ['セール終了 12/1', null], ['セール終了 / 12/1 10:00', null],
  ];
  for (const [text, want] of cases) {
    it(text, () => {
      const l = first(link(1) + lines(`落札 12,000円 / ${text}`));
      assert.equal(l.soldOn && `${l.soldOnApprox ? '~' : ''}${l.soldOn}`, want);
    });
  }
  it('takes "3 days ago" only from an item that was sold', () => {
    assert.deepEqual(values(list([`${link(1)}<div>¥1,000</div><div>3日前</div>`]), 'soldOn'), [null]);
    assert.deepEqual(values(list([`${link(1)}<div>SOLD</div><div>¥1,000</div><div>3日前</div>`]), 'soldOn'), ['2026-12-22']);
  });
});

describe('titles', () => {
  const title = (inner: string) => read(list([`<a href="${M}m1">${inner}</a>`]));
  const first = (inner: string) => title(inner).listings[0]?.title;
  it('are not the name of the shop', () => {
    for (const shop of ['遊戯王専門店あおぞら堂 鑑定品多数取扱 レリーフ', 'とても長い名前のカード専門店 PSA10多数', '遊戯王コレクター田中', '山田太郎のレリーフ屋']) {
      for (const t of T) assert.equal(first(lines(`SOLD / ¥11,000 / ${shop} / ${t}`)), t);
      assert.equal(first(lines(`${shop} / 霧灯書庫の番人 PSA10`)), '霧灯書庫の番人 PSA10');
      assert.equal(title(lines(`${shop} / ¥11,000`)).unreadable, 1, shop);
    }
  });
  it('are not the name of a person', () => {
    for (const name of ['鈴木一郎', '佐藤 花子', 'ゆうき', 'card_taro99', 'たろうさん']) {
      assert.equal(title(lines(`${name} / ¥11,000`)).unreadable, 1, name);
      assert.ok(!first(lines(`${name} / PSA10 / ¥11,000`))?.includes(name), name);
      assert.equal(first(`<img alt="霧灯書庫の番人">${lines(`${name} / PSA10`)}`), '霧灯書庫の番人 PSA10');
    }
    // Two lines without a sign of a card: a title and a name.
    assert.equal(title(lines('霧灯書庫の番人 / カードの好きなひろし / ¥11,000')).unreadable, 1);
  });
  it('take the card from the picture when the text is only a grade', () => {
    assert.equal(first(`<img alt="霧灯書庫の番人 レリーフ [DEMO2-JP001]のサムネイル">${lines('PSA10 / ¥11,000 / SOLD')}`), '霧灯書庫の番人 レリーフ [DEMO2-JP001] PSA10');
    assert.equal(first(`<img alt="霧灯書庫の番人 PSA10の画像">${lines('PSA10 / ¥11,000')}`), '霧灯書庫の番人 PSA10');
  });
});

describe('one item seen twice', () => {
  const l = (change: Partial<PastedListing>): PastedListing =>
    ({ platformId: 'mercari', listingId: 'm1', url: `${M}m1`, title: 'a', priceJpy: null, soldOn: null, soldOnApprox: false, soldStated: false, ...change });
  const both = (a: PastedListing, b: PastedListing) => {
    const [x, y] = [mergeListing(a, b), mergeListing(b, a)];
    assert.deepEqual({ ...x, title: '' }, { ...y, title: '' });
    return x;
  };
  it('believes the copy that was sold', () => {
    const sold = l({ priceJpy: 9000, soldStated: true, title: 'b' });
    assert.deepEqual(both(l({ priceJpy: 12000, soldOn: '2026-12-01' }), sold), sold);
    // The price that was asked is no price of a sale.
    assert.equal(both(l({ priceJpy: 12000 }), l({ soldStated: true })).priceJpy, null);
  });
  it('believes neither of two equal copies that differ', () => {
    for (const soldStated of [true, false]) {
      const x = both(l({ priceJpy: 1, soldOn: '2026-12-01', soldStated }), l({ priceJpy: 2, soldOn: '2026-12-02', soldOnApprox: true, soldStated }));
      assert.deepEqual([x.priceJpy, x.soldOn, x.soldOnApprox, x.soldStated], [null, null, false, soldStated]);
      assert.equal(both(l({ priceJpy: 1, soldStated }), l({ soldStated })).priceJpy, 1);
    }
    assert.equal(both(l({ soldOn: '2026-12-01', soldOnApprox: true }), l({ soldOn: '2026-12-01' })).soldOnApprox, false);
  });
  it('is not talked round by a third copy', () => {
    assert.equal(mergeListings([l({ priceJpy: 1 }), l({ priceJpy: 2 }), l({ priceJpy: 1 })]).priceJpy, null);
  });
});

describe('random pages', () => {
  // Deterministic, so that a failure can be repeated.
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const yen = (n: number) => n.toLocaleString('en-US');
  const forms = [(p: string) => `¥${p}`, (p: string) => `${p}円`, (p: string) => `¥ / ${p}`, (p: string) => `${p} / 円`, (p: string) => `落札 ${p}円`, (p: string) => `落札価格 / ${p}円`, (p: string) => `Sold for ¥${p}`, (p: string) => `${p}円で落札`, (p: string) => `¥${p} SOLD`];
  const noise = [
    (p: string) => `$${p}`, (p: string) => `≈ ¥${p}`, (p: string) => `(約¥${p})`, (p: string) => `HK$${p}`, (p: string) => `CN¥ ${p}`, (p: string) => `Shipping ¥${p}`, (p: string) => `運費 ¥${p}`, (p: string) => `原價 / ¥${p}`,
    (p: string) => `配送料金 / ${p}円`, (p: string) => `送料（全国一律・匿名配送）：${p}円`, (p: string) => `ネコポス ${p}円`, (p: string) => `¥${p}値下げしました`, (p: string) => `${p}円お得`, (p: string) => `鑑定料 ${p}円`, (p: string) => `Retail ¥${p}`,
    (p: string) => `Starting price / ¥${p}`, (p: string) => `開始 ${p}円`, (p: string) => `開始 / ${p}円`, (p: string) => `即決 ${p}円`, (p: string) => `定価 ${p}円`, (p: string) => `相場${p}円`, (p: string) => `元値 / ¥${p}`, (p: string) => `平均落札価格 ${p}円`,
    (p: string) => `<s>¥${p}</s>`, (p: string) => `¥${p}〜`, (p: string) => `最大 ${p}円還元`, (p: string) => `現在 ${p}円`, (p: string) => `+ / ¥${p}`, (p: string) => `¥${p} / ×12回`, (p: string) => `<img alt="送料">¥${p}`, (p: string) => `¥${p} / プレゼント`,
    (p: string) => `残高 / ¥${p}`, (p: string) => `PayPay ¥${p}`, (p: string) => `平均 / 落札価格 / ${p}円`, (p: string) => `この出品者の前の / 落札価格 ¥${p}`, (p: string) => `NT ${p}`, (p: string) => `${p}円 / 送料`, (p: string) => `¥${p} / より`,
    (p: string) => `<div><a href="https://ads.example.com/">広告</a><div>¥${p}</div></div>`, (p: string) => `<a href="https://ads.example.com/">広告</a> / ¥${p}`,
    () => '入札 12', () => '♡ 3', () => '送料無料', () => 'PSA10', () => '鈴木一郎', () => '<a href="/user/profile/1">店</a>', () => '',
    () => '出品日 11/02 10:00', () => '3日前に閲覧', () => '2019/05/01', () => '最終ログイン 2026/12/20', () => 'この出品者は500点が売れました', () => '販売中 / SOLD商品を見る',
  ];
  /** How often each value was read. Throws at the first one that is not there. */
  const run = (from: number, to: number) => {
    const counts = { price: 0, prices: 0, date: 0, dates: 0 };
    for (let seed = from; seed <= to; seed++) {
      const next = random(seed);
      const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!;
      const wrap = (s: string, n: number): string => (n === 0 ? s : wrap(`<div>${s}</div>`, n - 1));
      let used = 1000;
      const amount = () => (used += 1 + Math.floor(next() * 5000));
      const depth = pick([0, 1, 1, 2]);
      const box = pick([(s: string) => wrap(s, depth), (s: string) => `<li>${s}</li>`, (s: string) => `<li><div>${s}</div></li>`]);
      const part = pick([(s: string) => `<div>${s}</div>`, (s: string) => `<p>${s}</p>`, (s: string) => `${s}<br>`, (s: string) => `<div><div>${s}</div></div>`]);
      const place = pick(['after', 'before', 'inside']);
      const isDated = next() < 0.5;
      const hasPicture = next() < 0.4;
      const truth = new Map<string, { price: number | null; date: string | null; sold: boolean }>();
      const items = Array.from({ length: 1 + Math.floor(next() * 5) }, (_, i) => {
        const id = `m${i + 1}`;
        const price = next() < 0.75 ? amount() : null;
        const day = isDated ? `${1 + Math.floor(next() * 24)}`.padStart(2, '0') : null;
        const badge = next() < 0.3;
        const parts = Array.from({ length: pick([0, 0, 1, 2, 3]) }, () => pick(noise)(yen(amount())));
        const put = (text: string) => void parts.splice(Math.floor(next() * (parts.length + 1)), 0, text);
        const form = pick(forms)(price === null ? '' : yen(price));
        if (price !== null) put(form);
        if (day) put(pick([`12/${day} 09:00 終了`, `終了日時 / 2026/12/${day}`]));
        if (badge) put('SOLD');
        truth.set(id, { price, date: day && `2026-12-${day}`, sold: badge || (price !== null && /落札|Sold|SOLD/.test(form)) });
        const rest = parts.map((p) => p.split(' / ').map(part).join('')).join('');
        const title = part(T[i % 4]! + (next() < 0.1 ? ` 定価 ${yen(amount())}円` : ''));
        const picture = hasPicture ? `<a href="${M}${id}"><img alt="x"></a>` : '';
        const open = `<a href="${M}${id}">`;
        if (place === 'inside' && !rest.includes('<a')) return box(`${picture}${open}${title}${rest}</a>`);
        return box(place === 'before' ? `${rest}${picture}${open}${title}</a>` : `${picture}${open}${title}</a>${rest}`);
      });
      const other = () => pick([`<div>¥${yen(amount())}</div>`, `<div>残高 ¥0</div>`, `<div>カート</div><div>¥${yen(amount())}</div>`, `<div>12/02 09:00 終了</div><div>¥${yen(amount())}</div>`, `<div>SOLD</div>`, '<div>検索結果</div>']);
      // Advertisements between the items, with and without a link.
      if (next() < 0.3) items.splice(Math.floor(next() * items.length), 0, wrap(other(), 1 + depth), wrap(`<a href="https://ads.example.com/x">高価買取</a>${other()}`, 1 + depth));
      let page = wrap(items.join(''), 1 + Math.floor(next() * 3));
      const isWhole = next() < 0.6;
      if (next() < 0.6) page = wrap(other(), 1 + Math.floor(next() * 2)) + page;
      if (next() < 0.6) page += wrap(other(), 1 + Math.floor(next() * 2));
      let tokens = html(page, next() < 0.9);
      if (!isWhole) {
        // The selection may start and end anywhere outside a link.
        const cut = () => {
          let at = Math.floor(next() * (tokens.length + 1));
          let depthOfLinks = tokens.slice(0, at).reduce((n, t) => n + (t.type === 'link' ? 1 : t.type === 'endlink' ? -1 : 0), 0);
          for (; depthOfLinks > 0; at++) if (tokens[at]!.type === 'endlink') depthOfLinks--;
          return at;
        };
        const [start, end] = [cut(), cut()].sort((a, b) => a - b) as [number, number];
        tokens = tokens.slice(start, end);
        const last = tokens.at(-1);
        if (last?.type === 'text' && next() < 0.5) tokens[tokens.length - 1] = { ...last, text: last.text.slice(0, 1 + Math.floor(next() * last.text.length)) };
      }
      for (const l of readPaste(tokens, { now }).listings) {
        const { price, date, sold } = truth.get(l.listingId)!;
        if (price !== null) counts.prices++;
        if (date !== null) counts.dates++;
        const what = `seed ${seed}, ${l.listingId}: ${page}`;
        if (l.priceJpy !== null) assert.equal(l.priceJpy, price, what);
        if (l.soldOn !== null) assert.equal(l.soldOn, date, what);
        if (l.soldStated) assert.ok(sold, what);
        if (l.priceJpy !== null) counts.price++;
        if (l.soldOn !== null) counts.date++;
      }
    }
    return counts;
  };
  it('never gave an item what is not its own', () => {
    const counts = run(1, Number(process.env['PASTE_PAGES'] ?? 4000));
    if (process.env['PASTE_PAGES']) console.log(counts);
    // Reading nothing at all would pass the test above.
    assert.ok(counts.price > counts.prices * 0.25, JSON.stringify(counts));
    assert.ok(counts.date > counts.dates * 0.25, JSON.stringify(counts));
  });
});
