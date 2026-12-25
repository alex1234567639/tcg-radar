import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readPaste } from '../src/core/paste-listings.ts';
import { html } from './helpers/paste-html.ts';

// What belongs to an item is what stands in its own box. All samples are invented.

const now = new Date('2026-12-25T12:00:00+09:00');
const T = 'DEMO2-JP001 レリーフ PSA10';
const M = (i: number) => `https://jp.mercari.com/item/m${i}`;
const Y = (i: number) => `https://auctions.yahoo.co.jp/jp/auction/q${i}`;
const FOOTER = '<footer><div>© Example</div></footer>';
const read = (source: string) => readPaste(html(source), { now });
const link = (i: number, title = T) => `<a href="${M(i)}">${title}</a>`;
/** " / " stands for a new line. */
const lines = (text: string) => text.split(' / ').map((t) => `<div>${t}</div>`).join('');
const prices = (source: string) => read(source).listings.map((l) => l.priceJpy);
/** The item as one of two, and as the only one of its page. */
const pages = (text: string) => [`<ul><li>${link(1)}${lines(text)}</li><li>${link(2)}</li></ul>${FOOTER}`, `<ul><li>${link(1)}${lines(text)}</li></ul>${FOOTER}`];
const inPages = (text: string) => pages(text).map((p) => read(p).listings.find((l) => l.listingId === 'm1'));

describe('layouts that have to be read', () => {
  const pic = (u: string) => `<a href="${u}"><img alt="${T}"></a>`;
  const yahoo = (extra = '', start = true, seller = true) => (i: number, price: string, day: string) =>
    `<li><div>${pic(Y(i))}</div><div><h3><a href="${Y(i)}">${T}</a></h3><div><span>落札</span><span>${price}円</span>${start ? '<span>開始</span><span>1円</span>' : ''}</div>${extra.replace('PRICE', price)}
      <div><span>入札 ${i}件</span><span>${day} 21:05 終了</span></div>${seller ? `<div><a href="https://auctions.yahoo.co.jp/seller/s${i}">shop_${i}</a><span>評価 99.8%</span></div>` : ''}</div></li>`;
  const mercari = (inner: (price: string) => string) => (i: number, price: string) => `<li><a href="${M(i)}">${inner(price)}</a></li>`;
  const layouts: [string, (i: number, price: string, day: string) => string][] = [
    ['Yahoo: final, start, bids, end, seller', yahoo()],
    ['Yahoo: 送料 230円', yahoo('<div>送料 230円</div>')],
    ['Yahoo: ＋送料 230円', yahoo('<div><span>＋送料</span><span>230円</span></div>')],
    ['Yahoo: 送料無料', yahoo('<div>送料無料</div>')],
    ['Yahoo: ストア, 税0円', yahoo('<div>ストア</div><div>（税0円）</div>')],
    ['Yahoo: ポイント', yahoo('<div>PayPayポイント最大15%還元</div>')],
    ['Yahoo: クーポン', yahoo('<div>500円OFFクーポン対象</div>')],
    ['Yahoo: 即決', yahoo('<div><span>即決</span><span>PRICE円</span></div>')],
    ['Yahoo: no start, no seller', yahoo('', false, false)],
    ['Mercari: picture and price', mercari((p) => `<div><img alt="${T}のサムネイル"></div><div><span>¥</span><span>${p}</span></div>`)],
    ['Mercari: SOLD and title', mercari((p) => `<div><img alt="${T}のサムネイル"><div>SOLD</div><span>¥</span><span>${p}</span></div><span>${T}</span>`)],
    ['Mercari: price in the description of the picture', mercari((p) => `<img alt="${T}の画像 売り切れ ${p}円"><div>¥${p}</div><div>${T}</div>`)],
    ['Mercari: Shops', mercari((p) => `<img alt="${T}"><div>SOLD</div><div>¥${p}</div><div>${T}</div><div>送料無料</div>`)],
    ['Mercari: English', mercari((p) => `<img alt="${T}"><div>Sold</div><div>¥${p}</div><div>${T}</div>`)],
    ['price above the link, in a box', (i, p) => `<li><div>¥${p}</div>${link(i)}</li>`],
  ];
  // Amounts of the page's own must not matter.
  const heads = ['<h1>検索結果</h1>', '<header><div>残高 ¥0</div></header>', '<div>価格 1,000円 〜 5,000円</div>', '<div>¥500</div>', '<div><span>カート</span> <span>¥1,200</span></div>', '<div>落札相場</div><div>平均 25,000円 最安 1,000円</div>'];
  for (const [name, item] of layouts) {
    it(name, () => {
      for (const head of heads) {
        const page = `${head}<ul>${[1, 2, 3, 4].map((i) => item(i, `${i},500`, `12/0${i}`)).join('')}</ul><div>¥88,800</div>${FOOTER}`;
        const { listings } = read(page);
        assert.deepEqual(listings.map((l) => [l.priceJpy, l.title]), [1, 2, 3, 4].map((i) => [i * 1000 + 500, T]), head);
        assert.deepEqual(listings.map((l) => l.soldOn), [1, 2, 3, 4].map((i) => (name.startsWith('Yahoo') ? `2026-12-0${i}` : null)), head);
      }
    });
  }
  it('a grid with one card in its last row', () => {
    const card = (i: number) => `<div>${link(i)}<div>¥${i},500</div></div>`;
    assert.deepEqual(prices(`<main><div>${card(1)}${card(2)}</div><div>${card(3)}${card(4)}</div><div>${card(5)}</div></main>${FOOTER}`), [1500, 2500, 3500, 4500, 5500]);
  });
  it('a page with one item that says that it was sold', () => {
    assert.deepEqual(inPages('SOLD / ¥3,000').map((l) => l!.priceJpy), [3000, 3000]);
    assert.deepEqual(inPages('¥3,000').map((l) => l!.priceJpy), [3000, null]);
    // The selection ends with the item: the price could be the next one's.
    assert.deepEqual(prices(`<ul><li>${link(1)}${lines('SOLD / ¥3,000')}</li></ul>`), [null]);
  });
});

describe('text outside of the item', () => {
  const d = (...x: string[]) => x.map((s) => `<div>${s}</div>`).join('');
  const cases: [string, string, (number | null)[]][] = [
    ['flat, price above, cut below', d(d('¥1,111') + link(1) + d('¥2,222') + link(2) + d('¥3,333')), [null, null]],
    ['flat, price above, amount in the footer', d(d('¥1,111') + link(1) + d('¥2,222') + link(2)) + d(d(d('¥88,800'))), [null, null]],
    ['boxes, price above, cut at both ends', `<ul><li>${link(1)}</li><li>${d('¥2,222')}${link(2)}</li><li>${d('¥3,333')}</li></ul>`, [null, null]],
    ['a banner, then the price above, cut', d(d(link(1)) + d(d('¥99,800')) + d(d('¥2,222'))), [null]],
    ['an advertisement with a picture', `<ul><li>${link(1)}</li><li><img alt="広告">${d('¥99,800')}</li><li>${link(2)}${d('¥2,222')}</li></ul>${FOOTER}`, [null, 2222]],
    ['an advertisement of text', `<ul><li>${link(1)}</li><li>${d('¥99,800')}</li><li>${link(2)}${d('¥2,222')}</li></ul>${FOOTER}`, [null, 2222]],
    ['an advertisement in the box of the item', `<ul><li>${link(1)}<div><a href="https://ads.example.com/">高価買取</a>${d('¥99,800')}</div></li><li>${link(2)}${d('¥2,222')}</li></ul>${FOOTER}`, [null, 2222]],
    ['an advertisement without a box in the box of the item', `<ul><li>${link(1)}${d('¥99,800')}<a href="https://ads.example.com/">高価買取</a></li><li>${link(2)}${d('¥2,222')}</li></ul>${FOOTER}`, [null, 2222]],
    ['one item, amounts around it', d(d('¥99,800')) + `<ul><li>${link(1)}</li></ul>` + d(d('¥99,800')) + FOOTER, [null]],
    ['one item, amount above it', d(d('SOLD', '¥11,000') + link(1)) + FOOTER, [null]],
    ['a section with one item above a list', d(`<h2>¥77,700</h2>${d(link(1))}`) + d(d(link(2) + d('¥2,222')) + d(link(3) + d('¥3,333'))) + FOOTER, [null, 2222, 3333]],
    ['one price above its link among prices below', `<ul><li>${d('¥77,700')}${link(1)}</li>${[2, 3].map((i) => `<li>${link(i)}${d(`¥${i},000`)}</li>`).join('')}</ul>${FOOTER}`, [null, 2000, 3000]],
  ];
  for (const [name, source, want] of cases) it(name, () => assert.deepEqual(prices(source), want));
});

describe('what an earlier version took for a price', () => {
  for (const text of [
    'SOLD / ¥13,500 / NT 2,800', 'SOLD / NT 2,800 / ¥13,500', 'SOLD / <img alt="送料">¥750', 'SOLD / ¥750 / 送料別', 'SOLD / ¥750 / （送料）', 'SOLD / ¥750 / 購入者負担', 'SOLD / ¥750 / の送料がかかります', 'SOLD / おくりちん / ¥750',
    'SOLD / ¥750 / 手續費', 'SOLD / S&H / ¥750', 'SOLD / P&P ¥750', 'SOLD / ＋¥750', 'SOLD / + / ¥750', 'SOLD / -¥500', 'SOLD / ▲¥500', 'SOLD / ↓¥500', 'SOLD / ¥1,500 / ×12回', 'SOLD / 1点あたり / ¥750', 'SOLD / 残高 / ¥750',
    'SOLD / ¥500 / プレゼント', 'SOLD / ¥500 / もらえる', 'SOLD / ¥500 / 相当もらえる', 'SOLD / P還元 / ¥500', 'SOLD / キャッシュバック / ¥500', 'SOLD / PayPay / ¥500', 'SOLD / ¥500 / より', 'SOLD / ¥500〜', 'SOLD / ¥500 / 〜', 'SOLD / ¥500 / 〜 / ¥900',
    'SOLD / ¥12 / 千', 'SOLD / ¥12 / 万', 'SOLD / ¥12 / ,000', 'SOLD / ¥12 / 000', 'SOLD / ¥12 000', 'SOLD / ¥12.000', 'SOLD / 推定 / ¥9,000', 'SOLD / アベレージ / ¥9,000', 'SOLD / 中央値 / ¥9,000', 'SOLD / 直近 / ¥9,000', 'SOLD / ¥9,000で買いました',
    '落札予想 / ¥9,000', '落札予想価格 ¥9,000', '予想落札価格 / ¥9,000', '平均 / 落札価格 / ¥9,000', '類似商品の / 落札価格 ¥9,000', 'この出品者の前の / 落札価格 ¥9,000', 'SOLD / ¥ / 12 / 15,000', 'SOLD / ¥15,000 / 3',
    'SOLD / ¥9,000 / クーポン利用で300円', 'SOLD / ¥3,000 / キャンセルされました',
  ]) {
    it(text, () => assert.deepEqual(inPages(text).map((l) => l!.priceJpy), [null, null]));
  }
});

describe('what does not say that it was sold', () => {
  for (const text of [
    'この出品者は500点が売れました', '取引実績 成約100件', '似た商品が最近売れました', '落札 3', '販売中 / SOLD商品を見る', '販売中 | SOLD', '売り切れたら通知', '12 sold', 'Sold: 12 items', '落札者なし', '取引中', '専用', '入札 3件', 'SOLD / キャンセルされました',
  ]) {
    it(text, () => assert.deepEqual(inPages(`¥3,000 / ${text.replace(' | ', ' ／ ')}`).map((l) => l!.soldStated), [false, false]));
  }
  for (const text of ['SOLD', 'Sold out', '売り切れ', '売り切れました', '売却済み', '落札済み', '【SOLD】', '<img alt="売り切れ">', '¥3,000 SOLD', '落札 3,000円', '2日前に落札']) {
    it(`but ${text} does`, () => assert.deepEqual(inPages(text).map((l) => l!.soldStated), [true, true]));
  }
});

describe('dates', () => {
  const day = (text: string) => inPages(`SOLD / ${text}`).map((l) => l!.soldOn && `${l!.soldOnApprox ? '~' : ''}${l!.soldOn}`);
  for (const text of [
    'セール終了日 12/1', 'ポイントアップ終了 12/1', 'ポイントアップ / 終了 12/1', '12/31まで開催', '2018/03/01から利用', '最終ログイン 2026/12/20', '最終ログイン / 3日前', '2019/05/01', 'SOLD 2019/05/01', '評価 2025/03/03', '12/20 発送予定', 'お届け目安 12/20',
    '開始日時 / 終了日時 / 12/1 10:00 / 12/8 22:00', '12/1 〜 12/8 終了', '12/1 / 〜 / 12/8', 'Listed on 2026/10/01', '上架 2026/10/01', '出品 / 2026/10/01', '更新 12/1 10:00', '落札した2019/5/1に鑑定', '認定日 2019/05/01', '認定日 / 2019/05/01', '2000年4月20日発売', '© 2020/1/1',
    '1/20 21:00 終了', '12/25 23:59 終了', '本日 23:59 終了', '3日前に閲覧', '3日前 / 閲覧', '出品 / 3日前', '支払いから2日で発送', 'Updated 3 days ago', 'Ended 12/10/26', 'Sold 10/12/2026',
  ]) {
    it(text, () => assert.deepEqual(day(text), [null, null]));
  }
  for (const [text, want] of [
    ['開始 12/1 10:00 終了 12/8 22:00', '2026-12-08'], ['終了 / 12/8 22:00', '2026-12-08'], ['落札日 / 2026/12/08', '2026-12-08'], ['売却日 2026/12/08', '2026-12-08'], ['購入日 2026/12/08', '2026-12-08'], ['Sold on 2026/12/08', '2026-12-08'], ['Ended 2026/12/08', '2026-12-08'],
    ['入札 3件 12/08 22:00 終了', '2026-12-08'], ['本日 9:00 終了', '~2026-12-25'], ['3日前', '~2026-12-22'], ['1/26 21:00 終了', '~2026-01-26'],
  ] as const) {
    it(`${text} is read`, () => assert.deepEqual(day(text), [want, want]));
  }
});

describe('still for sale', () => {
  for (const text of [
    '現在 3,000円 / 本日 23:00 終了', '現在 3,000円 / 今日終了', '¥3,000 / 本日 23:59 終了', '¥3,000 / 終了まで2日', '¥3,000 / 終了まで / 2日', '¥3,000 / まもなく終了', '¥3,000 / 入札 3 / 12/28 22:00 まで', '¥3,000 / 終了 2026/12/28', '¥3,000 / Ends Dec 28', '¥3,000 / 2 days to go',
    '¥3,000 / 残1日', '¥3,000 / 残り / 約2日', '¥3,000 / Time remaining: 2d',
  ]) {
    it(text, () => {
      for (const page of pages(text)) {
        const r = read(page);
        assert.ok(!r.listings.some((l) => l.listingId === 'm1'));
        assert.deepEqual([r.onSale, r.onSaleListings], [1, [{ platformId: 'mercari', listingId: 'm1' }]]);
      }
    });
  }
  it('is not said by a campaign, nor by an amount that is left', () => {
    for (const text of ['¥3,000 / クーポン まもなく終了', '¥3,000 / 残高 0円', '¥3,000 / 12/20 21:00 終了']) assert.ok(inPages(text).every((l) => l), text);
  });
  it('contradicts a badge', () => assert.deepEqual(inPages('¥3,000 / SOLD / 本日 23:59 終了').map((l) => [l!.priceJpy, l!.soldOn, l!.soldStated]), [[null, null, false], [null, null, false]]));
});

describe('links beside the values', () => {
  const now = new Date('2026-12-25T05:00:00Z');
  const page = (item: (n: number) => string) =>
    readPaste(html(`<header><div>x</div></header><ul>${[1, 2].map((n) => `<li>${item(n)}</li>`).join('')}</ul><footer><div>x</div></footer>`), { now });
  const mercari = (n: number, rest: string) => `<a href="https://jp.mercari.com/item/m${n}">DEMO2-JP002 レリーフ PSA10</a>${rest}<div>SOLD</div>`;

  it('reads a labelled price that shares its box with the link to the seller', () => {
    const { listings } = page((n) => `<h3><a href="https://auctions.yahoo.co.jp/jp/auction/x10000000${n}">DEMO2-JP002 レリーフ PSA10</a></h3>
      <div><dl><dt>落札</dt><dd>101,000円</dd></dl><dl><dt>終了</dt><dd>12/24 21:35</dd></dl><a href="https://auctions.yahoo.co.jp/seller/abc">store_abc</a></div>`);
    assert.deepEqual(listings.map((l) => [l.priceJpy, l.soldOn, l.soldStated]), [[101000, '2026-12-24', true], [101000, '2026-12-24', true]]);
  });
  const others = [
    '<div><div>¥500</div><a href="https://jp.mercari.com/campaign/1">クーポン取得</a></div>',
    '<div><div>¥9,800</div><a href="https://jp.mercari.com/search?category_id=1">この商品の相場</a></div>',
    '<div><div>¥9,800</div><div><a href="https://jp.mercari.com/search?seller=1">出品者の他の商品</a></div></div>',
  ];
  for (const rest of others) {
    it(`does not take the amount in ${rest}`, () => assert.deepEqual(page((n) => mercari(n, rest)).listings.map((l) => l.priceJpy), [null, null]));
  }
});
