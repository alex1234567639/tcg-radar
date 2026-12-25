/** Replaces all demo data with a freshly generated set. Every card, platform and price is made up. */
import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';
import { loadConfig } from '../config.ts';
import { DEMO_RATE_SOURCE } from '../core/currency.ts';
import type { Dataset } from '../core/dataset.ts';
import { addDays, toTokyoDate } from '../core/dates.ts';
import { normalizeText } from '../core/normalize.ts';
import type { GradingCompany, Rarity, TokyoDate } from '../core/types.ts';
import { createPool } from '../db/pool.ts';

export class SeedRefused extends Error {}

/** Set codes that no real product uses, one per era. */
const ERAS = [2, 3, 4, 5, 6, 7];
const setCode = (era: number): string => `DEMO${era}`;
const DEMO_SET_CODES = ERAS.map(setCode);

const PLATFORMS = [
  ['demo_market', 'Demo Market'],
  ['demo_auction', 'Demo Auction'],
  ['demo_shop', 'Demo Shop'],
] as const;

interface DemoName {
  zh: string | null;
  ja: string | null;
  en: string | null;
  aliases?: readonly string[];
  glyph?: string;
}

const name = (zh: string | null, ja: string | null, en: string | null, extra: Omit<DemoName, 'zh' | 'ja' | 'en'> = {}): DemoName =>
  ({ zh, ja, en, ...extra });

/** Five per era. The first of each era exists in both rarities. */
const NAMES: readonly DemoName[] = [
  name('霧燈書庫的看守者', '霧灯書庫の番人', 'Keeper of the Mistlamp Library', { aliases: ['書庫番'] }),
  name('紙鳶風車騎士', '紙凧の風車騎士', 'Paper Kite Windmill Knight'),
  name('苔岩郵差龜', '苔岩の配達亀', 'Mossback Courier Tortoise', { glyph: '龜' }),
  name('琉璃雨傘精靈', 'ガラス傘の精', 'Glass Umbrella Sprite'),
  name('深夜麵包坊的巨人', null, 'Giant of the Midnight Bakery'),
  name('星砂鐘錶龍', '星砂の時計竜', 'Stardust-Sand Clockwork Wyrm', { aliases: ['鐘龍'], glyph: '鐘' }),
  name('鏽鐵燈塔魔偶', '錆鉄の灯台ゴーレム', 'Rusted Lighthouse Golem'),
  name('蜜柑色的占卜貓', 'みかん色の占い猫', 'Tangerine Fortune Cat', { aliases: ['橘貓'] }),
  name('雲上茶館的掌櫃', '雲上茶屋の主人', null),
  name('螢火路標少女', 'ホタルの道しるべ', 'Firefly Signpost Maiden'),
  name('潮汐鍵盤海獸', '潮鍵の海獣', 'Tidal Keyboard Leviathan', { aliases: ['琴鯨'], glyph: '鯨' }),
  name('陶瓷翼獅衛兵', '陶翼の獅子兵', 'Porcelain Griffin Sentry'),
  name('迷路地圖的製圖師', '迷い地図の製図師', 'Cartographer of Lost Maps'),
  name(null, '綿雲の羊飼い機兵', 'Cotton Cloud Shepherd Automaton'),
  name('齒輪蒲公英', '歯車たんぽぽ', 'Gearwork Dandelion'),
  name('白堊鯨骨之王', '白亜の鯨骨王', 'Chalk Whalebone Monarch', { aliases: ['鯨王'] }),
  name('折紙鶴劍士', '折鶴の剣士', 'Origami Crane Swordsman'),
  name('炭火鍋爐小妖', '炭火ボイラーの小鬼', 'Charcoal Boiler Imp'),
  name('月台盡頭的站長', 'ホーム端の駅長', 'Stationmaster at Platform\'s End'),
  name('玻璃彈珠占星師', null, null),
  name('極光毛線巨蟒', '極光の毛糸大蛇', 'Aurora Yarn Serpent', { aliases: ['毛線蛇'], glyph: '蛇' }),
  name('舊唱片沙漠旅人', '古レコードの砂旅人', 'Vinyl Desert Wanderer'),
  name('青銅蝸牛戰車', '青銅かたつむり戦車', 'Bronze Snail Chariot'),
  name('墨水瓶海妖', 'インク瓶の人魚', 'Inkwell Siren'),
  name('風鈴森林守護鹿', '風鈴の森の鹿', 'Windchime Forest Stag'),
  name('百葉窗幽靈管家', 'ブラインドの幽霊執事', 'Shutter Phantom Butler'),
  name('火柴盒宇宙飛行員', 'マッチ箱の宇宙飛行士', 'Matchbox Astronaut'),
  name('糖霜城堡的弓手', '砂糖衣の城の射手', 'Archer of the Icing Castle'),
  name(null, null, 'Lantern Moth Apprentice'),
  name('石膏像的午睡魔王', '石膏像の昼寝魔王', 'Napping Plaster Overlord', { aliases: ['午睡王'] }),
];

export interface DemoPrint {
  era: number;
  cardNumber: string;
  rarity: Rarity;
  name: DemoName;
}

export function demoPrints(): DemoPrint[] {
  return ERAS.flatMap((era, e) =>
    NAMES.slice(e * 5, e * 5 + 5).flatMap((n, i) => {
      const cardNumber = `${setCode(era)}-JP00${i + 1}`;
      const rarity: Rarity = i % 2 === 0 ? 'holographic' : 'relief';
      const print = { era, cardNumber, rarity, name: n };
      return i === 0 ? [{ ...print, rarity: 'relief' as const }, print] : [print];
    }));
}

export interface DemoSale {
  print: number;
  company: GradingCompany;
  grade: string;
  priceJpy: number;
  soldOn: TokyoDate;
}

/** Fixed seed: the same day always gives the same data. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const GRADE_FACTOR: Record<string, number> = {
  'PSA 10': 1, 'PSA 9': 0.45, 'PSA 8.5': 0.34, 'PSA 8': 0.28, 'PSA 7.5': 0.22, 'PSA 7': 0.18, 'PSA 6': 0.13,
  'ARS 10+': 1.7, 'ARS 10': 0.85, 'ARS 9': 0.38, 'ARS 8': 0.24, 'ARS 7': 0.16,
};

/** Positions within demoPrints(). */
const NEVER_SOLD = new Set([23, 34, 35]);
/** Sold in the past, nothing in the last 180 days. */
const STALE = new Set([4, 17, 29]);
/** One or two sales only. */
const THIN = new Set([10, 22, 31]);
const RISING = new Set([1, 6, 12, 19]);
const FALLING = new Set([3, 8, 14, 25]);

export function demoSales(today: TokyoDate, seed = 20_240_601): DemoSale[] {
  const rand = random(seed);
  const between = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
  const sales: DemoSale[] = [];
  const prints = demoPrints();

  prints.forEach((_, print) => {
    if (NEVER_SOLD.has(print)) return;
    const base = 6_000 * Math.exp(rand() * 3.4);
    /** `count` sales of one grade between `newest` and `oldest` days ago. */
    const add = (company: GradingCompany, grade: string, count: number, newest: number, oldest: number, factor = 1) => {
      for (let n = 0; n < count; n++) {
        const price = base * GRADE_FACTOR[`${company} ${grade}`]! * factor * (0.9 + rand() * 0.2);
        sales.push({
          print, company, grade,
          priceJpy: Math.max(500, Math.round(price / 100) * 100),
          soldOn: addDays(today, -between(newest, oldest)),
        });
      }
    };

    if (STALE.has(print)) {
      add('PSA', '10', 5, 190, 520);
      add('ARS', '10', 3, 200, 600);
      return;
    }
    if (THIN.has(print)) {
      add('PSA', '10', 2, 3, 150);
      add('ARS', '10+', 1, 20, 170);
      return;
    }
    if (RISING.has(print) || FALLING.has(print)) {
      const step = (RISING.has(print) ? 1.22 : 0.8) + (rand() - 0.5) * 0.12;
      add('PSA', '10', 6, 0, 29, step);
      add('PSA', '10', 6, 30, 59);
      add('PSA', '10', 8, 60, 360);
    } else {
      add('PSA', '10', between(6, 12), 0, 330);
    }
    add('ARS', '10', between(2, 7), 0, 300);
    add('PSA', '9', between(2, 7), 2, 300);
    if (print % 2 === 0) add('ARS', '10+', between(2, 6), 1, 360);
    if (print % 3 === 0) add('PSA', '8.5', between(2, 5), 5, 250);
    if (print % 4 === 0) add('ARS', '9', between(1, 6), 4, 250);
    if (print % 5 === 0) add('PSA', '8', between(2, 5), 4, 320);
    if (print % 7 === 0) add('PSA', '7.5', 2, 10, 170);
    if (print % 9 === 0) add('PSA', '6', 2, 15, 170);
    if (print % 8 === 0) add('ARS', '8', 2, 15, 200);
    if (print % 11 === 0) add('ARS', '7', 2, 30, 160);

    // Long histories, for the quarterly chart.
    if (print % 6 === 0) add('PSA', '10', 18, 200, 860, 0.7);
    // Unusually high and low prices within a well-filled group.
    if (print === 0 || print === 6 || print === 13) {
      add('PSA', '10', 8, 1, 170);
      add('PSA', '10', 1, 10, 80, 3.2);
      add('PSA', '10', 1, 10, 80, 0.3);
    }
    // Something sold today and yesterday, so the home page is never old.
    if (print < 4) {
      add('PSA', '10', 1, 0, 0);
      add('ARS', '10', 1, 1, 1);
    }
  });
  return sales;
}

const DEMO_RATES = [
  ['TWD', 0.2],
  ['USD', 0.0065],
] as const;

async function clearDemoData(db: PoolClient): Promise<void> {
  await db.query('DELETE FROM review_queue WHERE is_demo');
  await db.query('DELETE FROM sales WHERE is_demo');
  await db.query('DELETE FROM import_batches WHERE is_demo');
  await db.query(
    `DELETE FROM card_prints c USING sets t WHERE t.id = c.set_id AND t.game = 'yugioh' AND t.code = ANY($1)`,
    [DEMO_SET_CODES],
  );
  await db.query(`DELETE FROM sets WHERE game = 'yugioh' AND code = ANY($1)`, [DEMO_SET_CODES]);
  await db.query('DELETE FROM exchange_rates WHERE source = $1', [DEMO_RATE_SOURCE]);
}

export async function seedDemo(pool: Pool, dataset: Dataset, now: Date): Promise<{ cards: number; sales: number }> {
  if (dataset !== 'demo') throw new SeedRefused('Demo data is only loaded when DATASET=demo');
  const today = toTokyoDate(now);
  const prints = demoPrints();
  const sales = demoSales(today);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Also keeps a real sale from arriving between the check and the commit.
    await db.query('LOCK TABLE sales IN SHARE ROW EXCLUSIVE MODE');
    const real = await db.query('SELECT 1 FROM sales WHERE NOT is_demo LIMIT 1');
    if (real.rows.length > 0) throw new SeedRefused('This database holds real sales; demo data was not loaded');
    await clearDemoData(db);

    for (const [id, label] of PLATFORMS) {
      await db.query(
        `INSERT INTO platforms (id, name, homepage_url) VALUES ($1, $2, 'https://example.com/')
         ON CONFLICT (id) DO UPDATE SET name = excluded.name`,
        [id, label],
      );
    }

    const sets = new Map<number, string>();
    for (const era of ERAS) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO sets (game, code, name_zh_tw, name_ja, name_en)
         VALUES ('yugioh', $1, $2, $3, $4) RETURNING id`,
        [setCode(era), `示範系列 ${era}`, `デモシリーズ ${era}`, `Demo Series ${era}`],
      );
      sets.set(era, rows[0]!.id);
    }

    const ids: string[] = [];
    for (const [i, print] of prints.entries()) {
      const paired = prints.some((p, j) => j !== i && p.cardNumber === print.cardNumber);
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO card_prints (set_id, game, card_number, rarity, era, other_rarities, plate_glyph)
         VALUES ($1, 'yugioh', $2, $3, $4, $5, $6) RETURNING id`,
        [sets.get(print.era), print.cardNumber, print.rarity, print.era, paired ? 'exist' : 'none', print.name.glyph ?? null],
      );
      const id = rows[0]!.id;
      ids.push(id);
      const { zh, ja, en, aliases = [] } = print.name;
      for (const [locale, value] of [['zh-TW', zh], ['ja', ja], ['en', en]] as const) {
        if (value !== null) {
          await db.query('INSERT INTO card_names (card_print_id, locale, name) VALUES ($1, $2, $3)', [id, locale, value]);
        }
      }
      for (const alias of aliases) {
        await db.query(
          'INSERT INTO card_aliases (card_print_id, locale, alias, alias_normalized) VALUES ($1, $2, $3, $4)',
          [id, 'zh-TW', alias, normalizeText(alias)],
        );
      }
    }

    // Oldest first, so that ids grow with the date as they would in use.
    const rows = sales
      .toSorted((a, b) => (a.soldOn < b.soldOn ? -1 : a.soldOn > b.soldOn ? 1 : 0))
      .map((s, i) => {
        const link = i % 23 === 0 ? 'dead' : i % 3 === 0 ? 'alive' : 'unknown';
        return {
          card_print_id: ids[s.print],
          grading_company: s.company,
          grade: s.grade,
          platform_id: PLATFORMS[(s.print + i) % PLATFORMS.length]![0],
          listing_id: `demo-${i + 1}`,
          url: `https://example.com/demo/${i + 1}`,
          price_jpy: s.priceJpy,
          sold_on: s.soldOn,
          link_status: link,
          link_checked_at: link === 'unknown' ? null : now.toISOString(),
        };
      });
    await db.query(
      `INSERT INTO sales (card_print_id, grading_company, grade, platform_id, listing_id, url, price_jpy,
                          sold_on, link_status, link_checked_at, is_demo)
       SELECT card_print_id, grading_company, grade, platform_id, listing_id, url, price_jpy,
              sold_on, link_status, link_checked_at, true
         FROM json_populate_recordset(NULL::sales, $1)`,
      [JSON.stringify(rows)],
    );

    for (const [quote, rate] of DEMO_RATES) {
      for (let age = 1; age <= 3; age++) {
        // A real rate already stored for the day is left alone.
        await db.query(
          `INSERT INTO exchange_rates (quote_currency, rate_date, rate, source) VALUES ($1, $2, $3, $4)
           ON CONFLICT DO NOTHING`,
          [quote, addDays(today, -age), rate, DEMO_RATE_SOURCE],
        );
      }
    }
    await db.query('COMMIT');
    return { cards: prints.length, sales: rows.length };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = loadConfig(process.env);
  const pool = createPool(config.adminDatabaseUrl);
  try {
    const { cards, sales } = await seedDemo(pool, config.dataset, new Date());
    console.log(`Demo data loaded: ${cards} cards, ${sales} sales`);
  } catch (error) {
    console.error(error instanceof SeedRefused ? error.message : error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
