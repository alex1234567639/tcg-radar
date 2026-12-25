// The card catalogue. Which values a card may have is decided in core/import-cards.ts; this file holds
// the rules that need the database.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { addDays, toTokyoDate } from '../core/dates.ts';
import { compareIds } from '../core/ids.ts';
import { MAX_ROW_ERRORS } from '../core/import-csv.ts';
import {
  cardKey, looseCardNumber, planCardImport, readCard, setCodeOf, type CardImportPlan, type CardInput,
} from '../core/import-cards.ts';
import type { Series } from '../core/list-query.ts';
import { normalizeText } from '../core/normalize.ts';
import { buildSearchIndex, searchCards, searchKey, type NameLocale } from '../core/search.ts';
import { envelope, type AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import { audit, lockSaleWrites, transaction } from './db.ts';
import { fieldError, invalid, isId, objectBody, type FieldError, type Query } from './input.ts';
import { readMultipart } from './upload.ts';

const PAGE_SIZE = 50;
const MAX_QUERY_LENGTH = 100;
const LOCALES: readonly NameLocale[] = ['zh-TW', 'ja', 'en'];
const RARITIES = ['relief', 'holographic'] as const;
const SERIES = ['2', '3', '4', '5', '6', '7'] as const;
const MISSING = ['zh-TW', 'ja', 'en', 'otherRarities'] as const;
const CONFIRMATIONS = ['CHANGES_SET_SERIES', 'MOVES_SALES'];

interface AdminCard extends CardInput {
  id: string;
  setCode: string;
  plateGlyph: string | null;
  image: { url: string; source: string; sourceUrl: string | null } | null;
  saleCount: number;
  version: string;
}

type Db = Pool | PoolClient;

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** What can be edited, in a fixed order. Nicknames keep their order: a change of it counts too. */
const content = (c: CardInput) => [
  c.cardNumber, c.series, c.rarity, c.names['zh-TW'], c.names.ja, c.names.en, c.aliases, c.plateGlyphOverride,
  c.otherRarities,
];

/** Cards with everything but their sale count. `numberPrefix` narrows to one set code. */
async function loadCards(db: Db, filter: { id?: string; numberPrefix?: string } = {}): Promise<AdminCard[]> {
  const { rows } = await db.query(
    `SELECT c.id, c.card_number, t.code, t.era, c.rarity, c.other_rarities, c.plate_glyph,
            zh.name AS zh, ja.name AS ja, en.name AS en,
            coalesce(c.plate_glyph, left(zh.name, 1)) AS glyph, i.storage_key, i.source, i.source_url,
            ARRAY(SELECT a.alias FROM card_aliases a WHERE a.card_print_id = c.id ORDER BY a.id) AS aliases
       FROM card_prints c
       JOIN sets t ON t.id = c.set_id
       LEFT JOIN card_names zh ON zh.card_print_id = c.id AND zh.locale = 'zh-TW'
       LEFT JOIN card_names ja ON ja.card_print_id = c.id AND ja.locale = 'ja'
       LEFT JOIN card_names en ON en.card_print_id = c.id AND en.locale = 'en'
       LEFT JOIN public_card_images i ON i.card_print_id = c.id
      WHERE c.game = 'yugioh' AND ($1::bigint IS NULL OR c.id = $1)
        AND ($2::text IS NULL OR starts_with(c.card_number, $2 || '-'))
      ORDER BY c.id`,
    [filter.id ?? null, filter.numberPrefix ?? null],
  );
  return rows.map((r) => {
    const card: Omit<AdminCard, 'version'> = {
      id: r.id,
      cardNumber: r.card_number,
      setCode: r.code,
      series: r.era,
      rarity: r.rarity,
      names: { 'zh-TW': r.zh, ja: r.ja, en: r.en },
      aliases: r.aliases,
      plateGlyph: r.glyph,
      plateGlyphOverride: r.plate_glyph,
      otherRarities: r.other_rarities,
      image: r.storage_key === null
        ? null
        : { url: `/media/${r.storage_key}`, source: r.source, sourceUrl: r.source_url },
      saleCount: 0,
    };
    return { ...card, version: digest(content(card)) };
  });
}

/** Demo and real sales together: either kind keeps a card from being deleted or moved. */
async function countSales(db: Db, cards: readonly AdminCard[]): Promise<void> {
  const { rows } = await db.query<{ id: string; n: number }>(
    'SELECT card_print_id AS id, count(*)::int AS n FROM sales WHERE card_print_id = ANY($1) GROUP BY 1',
    [cards.map((c) => c.id)],
  );
  const counts = new Map(rows.map((r) => [r.id, r.n]));
  for (const card of cards) card.saleCount = counts.get(card.id) ?? 0;
}

async function readAdminCard(db: Db, id: string): Promise<AdminCard> {
  const [card] = isId(id) ? await loadCards(db, { id }) : [];
  if (!card) throw new ApiError('CARD_NOT_FOUND', 'No such card');
  await countSales(db, [card]);
  return card;
}

// ---------- writing ----------

/**
 * Creates and replaces cards in batches, so that a file of thousands takes a few statements. Sets are
 * created on the way, and take the series given: callers have checked that this changes no card unasked.
 * Returns the ids of the new cards, in order.
 */
async function writeCards(
  db: PoolClient,
  create: readonly CardInput[],
  update: readonly { id: string; card: CardInput }[],
): Promise<string[]> {
  const sets = new Map([...create, ...update.map((u) => u.card)].map((c) => [setCodeOf(c.cardNumber), c.series]));
  await db.query(
    `INSERT INTO sets (game, code, era)
     SELECT 'yugioh', code, era FROM unnest($1::text[], $2::smallint[]) AS s(code, era)
     ON CONFLICT (game, code) DO UPDATE SET era = excluded.era WHERE sets.era IS DISTINCT FROM excluded.era`,
    [[...sets.keys()], [...sets.values()]],
  );

  const row = (card: CardInput, id: string | null) => ({
    id,
    code: setCodeOf(card.cardNumber),
    number: card.cardNumber,
    rarity: card.rarity,
    other: card.otherRarities,
    glyph: card.plateGlyphOverride,
  });
  const COLUMNS = 'r(id bigint, code text, number text, rarity text, other text, glyph text)';

  let ids: string[] = [];
  if (create.length > 0) {
    const inserted = await db.query<{ id: string; card_number: string; rarity: string }>(
      `INSERT INTO card_prints (set_id, game, card_number, rarity, other_rarities, plate_glyph)
       SELECT t.id, t.game, r.number, r.rarity, r.other, r.glyph
         FROM jsonb_to_recordset($1::jsonb) AS ${COLUMNS}
         JOIN sets t ON t.game = 'yugioh' AND t.code = r.code
       RETURNING id, card_number, rarity`,
      [JSON.stringify(create.map((c) => row(c, null)))],
    );
    const byPrint = new Map(inserted.rows.map((r) => [`${r.card_number} ${r.rarity}`, r.id]));
    ids = create.map((c) => byPrint.get(`${c.cardNumber} ${c.rarity}`)!);
  }
  if (update.length > 0) {
    await db.query(
      `UPDATE card_prints c SET set_id = t.id, card_number = r.number, rarity = r.rarity,
              other_rarities = r.other, plate_glyph = r.glyph
         FROM jsonb_to_recordset($1::jsonb) AS ${COLUMNS}
         JOIN sets t ON t.game = 'yugioh' AND t.code = r.code
        WHERE c.id = r.id`,
      [JSON.stringify(update.map((u) => row(u.card, u.id)))],
    );
  }

  const all = [...create.map((card, i) => ({ id: ids[i]!, card })), ...update];
  const names = all.flatMap(({ id, card }) => LOCALES.map((locale) => ({ id, locale, name: card.names[locale] })));
  const NAME_COLUMNS = 'r(id bigint, locale text, name text)';
  await db.query(
    `DELETE FROM card_names n USING jsonb_to_recordset($1::jsonb) AS ${NAME_COLUMNS}
      WHERE n.card_print_id = r.id AND n.locale = r.locale AND r.name IS NULL`,
    [JSON.stringify(names)],
  );
  await db.query(
    `INSERT INTO card_names (card_print_id, locale, name)
     SELECT id, locale, name FROM jsonb_to_recordset($1::jsonb) AS ${NAME_COLUMNS} WHERE name IS NOT NULL
     ON CONFLICT (card_print_id, locale) DO UPDATE SET name = excluded.name WHERE card_names.name <> excluded.name`,
    [JSON.stringify(names)],
  );

  // Rows that stay the same are left alone, so that they keep their locale.
  const aliases = all.flatMap(({ id, card }) =>
    card.aliases.map((alias) => ({ id, alias, key: normalizeText(alias) })));
  const ALIAS_COLUMNS = 'r(id bigint, alias text, key text)';
  await db.query(
    `DELETE FROM card_aliases a
      WHERE a.card_print_id = ANY($1) AND NOT EXISTS (
        SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS ${ALIAS_COLUMNS}
         WHERE r.id = a.card_print_id AND r.alias = a.alias AND r.key = a.alias_normalized)`,
    [update.map((u) => u.id), JSON.stringify(aliases)],
  );
  await db.query(
    `INSERT INTO card_aliases (card_print_id, alias, alias_normalized)
     SELECT id, alias, key FROM jsonb_to_recordset($1::jsonb) AS ${ALIAS_COLUMNS}
     ON CONFLICT (card_print_id, alias_normalized) DO NOTHING`,
    [JSON.stringify(aliases)],
  );
  return ids;
}

async function markOtherRarities(db: PoolClient, ids: readonly string[]): Promise<void> {
  await db.query(`UPDATE card_prints SET other_rarities = 'exist' WHERE id = ANY($1)`, [ids]);
}

// ---------- one card ----------

function readBody(raw: unknown, isUpdate: boolean) {
  // Deeply nested JSON parses but overflows the stack when an error message writes it back. No field
  // takes such a value, so an empty object stands in and is reported as invalid.
  const body = Object.fromEntries(Object.entries(objectBody(raw)).map(([key, value]) => {
    try {
      JSON.stringify(value);
      return [key, value];
    } catch {
      return [key, {}];
    }
  }));
  const { card, errors } = readCard(body);
  const found: FieldError[] = [...errors];
  const confirm = body.confirm === undefined ? [] : body.confirm;
  if (!Array.isArray(confirm)) found.push(fieldError('confirm', 'INVALID_VALUE', confirm));
  else {
    const unknown = confirm.findIndex((item) =>
      typeof item !== 'object' || item === null || !CONFIRMATIONS.includes((item as { code?: unknown }).code as string));
    if (unknown >= 0) found.push(fieldError('confirm', 'INVALID_VALUE', confirm[unknown]));
  }
  // A new card has no earlier content to be out of date.
  const version = isUpdate ? body.version : null;
  if (isUpdate && (version === undefined || version === null || version === '')) {
    found.push(fieldError('version', 'MISSING_VALUE', version));
  } else if (isUpdate && typeof version !== 'string') {
    found.push(fieldError('version', 'INVALID_VALUE', version));
  }
  if (found.length > 0 || !card) throw invalid(found);
  return { card, confirm: confirm as unknown[], version: version as string | null };
}

const label = (id: string, card: CardInput) => `card:${id} ${card.cardNumber} ${card.rarity}`;

/** Creates a card (`id` null) or replaces one. Returns its id and what the audit log should say. */
async function saveCard(db: PoolClient, id: string | null, { card, confirm, version }: ReturnType<typeof readBody>) {
  const current = id === null ? null : await readAdminCard(db, id);
  if (current && current.version !== version) {
    throw new ApiError('CARD_CHANGED', 'The card was changed after it was loaded', [{ card: current }]);
  }
  const code = setCodeOf(card.cardNumber);
  // One set code holds every card that can share this number.
  const others = (await loadCards(db, { numberPrefix: code })).filter((c) => c.id !== current?.id);

  const key = cardKey(card.cardNumber, card.rarity);
  const duplicate = others.find((c) => cardKey(c.cardNumber, c.rarity) === key);
  if (duplicate) {
    throw new ApiError('DUPLICATE_CARD', 'This card number and rarity is already listed', [{ cardId: duplicate.id }]);
  }

  const number = looseCardNumber(card.cardNumber);
  const siblings = others.filter((c) => looseCardNumber(c.cardNumber) === number && c.rarity !== card.rarity);
  if (siblings.length > 0) {
    // "Unknown" claims nothing, so the catalogue settles it; "none" contradicts the catalogue.
    if (card.otherRarities === 'none') {
      throw invalid([fieldError('otherRarities', 'OTHER_RARITY_EXISTS', card.otherRarities)]);
    }
    card = { ...card, otherRarities: 'exist' };
  }

  // Judged on the data as it is now, under the lock: what was confirmed earlier may have changed.
  const needed: { code: string; [detail: string]: unknown }[] = [];
  const { rows } = await db.query<{ era: Series; n: number }>(
    `SELECT t.era, (SELECT count(*) FROM card_prints c WHERE c.set_id = t.id AND c.id IS DISTINCT FROM $2)::int AS n
       FROM sets t WHERE t.game = 'yugioh' AND t.code = $1`,
    [code, current?.id ?? null],
  );
  const set = rows[0];
  const changesSet = set !== undefined && set.n > 0 && set.era !== card.series;
  if (changesSet) {
    needed.push({
      code: 'CHANGES_SET_SERIES', setCode: code, fromSeries: set.era, toSeries: card.series, cardCount: set.n,
    });
  }
  const renamed = current !== null && (current.cardNumber !== card.cardNumber || current.rarity !== card.rarity);
  if (renamed && current.saleCount > 0) {
    needed.push({ code: 'MOVES_SALES', saleCount: current.saleCount });
  }
  // Exactly what is needed now, in any order: a confirmation of other figures does not count.
  if (confirm.length !== needed.length || !needed.every((n) => confirm.some((c) => isDeepStrictEqual(c, n)))) {
    throw new ApiError('CONFIRMATION_REQUIRED', 'This change affects other data and must be confirmed', needed);
  }

  const created = await writeCards(db, current ? [] : [card], current ? [{ id: current.id, card }] : []);
  await markOtherRarities(db, siblings.filter((c) => c.otherRarities !== 'exist').map((c) => c.id));
  const savedId = current?.id ?? created[0]!;

  let target = renamed
    ? `${label(savedId, current)} -> ${card.cardNumber} ${card.rarity}, sales moved: ${current.saleCount}`
    : label(savedId, card);
  if (changesSet) target += `, set ${code} series ${set.era}->${card.series} (other cards: ${set.n})`;
  else if (current && current.series !== card.series) target += `, series ${current.series}->${card.series}`;
  return { id: savedId, target };
}

// ---------- listing ----------

const badParameter = (name: string) => new ApiError('INVALID_PARAMETER', `${name} is not valid`);

function listParameter<T extends string>(query: Query, name: string, allowed: readonly T[]): readonly T[] | null {
  const value = query[name];
  if (value === undefined || value === '') return null;
  const parts = typeof value === 'string' ? value.split(',') : [];
  if (parts.length === 0 || !parts.every((p): p is T => (allowed as readonly string[]).includes(p))) {
    throw badParameter(name);
  }
  return parts;
}

async function listCards(ctx: AppContext, query: Query) {
  const series = listParameter(query, 'series', SERIES);
  const rarity = listParameter(query, 'rarity', RARITIES);
  const missing = listParameter(query, 'missing', MISSING);
  const q = query.q ?? '';
  if (typeof q !== 'string' || q.length > MAX_QUERY_LENGTH) throw badParameter('q');
  const rawPage = query.page || '1';
  if (typeof rawPage !== 'string' || !/^[1-9]\d{0,8}$/.test(rawPage)) throw badParameter('page');
  const page = Number(rawPage);

  let cards = await loadCards(ctx.adminPool);
  if (q.trim() === '') {
    cards.sort((a, b) =>
      (a.cardNumber < b.cardNumber ? -1 : a.cardNumber > b.cardNumber ? 1 : 0) ||
      RARITIES.indexOf(a.rarity) - RARITIES.indexOf(b.rarity) ||
      compareIds(a.id, b.id));
  } else {
    cards = searchKey(q) === '' ? [] : await search(ctx, cards, q);
  }
  cards = cards.filter((c) =>
    (!series || series.includes(String(c.series) as (typeof SERIES)[number])) &&
    (!rarity || rarity.includes(c.rarity)) &&
    (!missing || missing.every((m) => (m === 'otherRarities' ? c.otherRarities === 'unknown' : c.names[m] === null))));

  const items = cards.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  await countSales(ctx.adminPool, items);
  return {
    total: cards.length,
    page,
    pageSize: PAGE_SIZE,
    pageCount: Math.ceil(cards.length / PAGE_SIZE),
    items,
  };
}

/** The same matching and order as the public search. */
async function search(ctx: AppContext, cards: readonly AdminCard[], q: string): Promise<AdminCard[]> {
  const today = toTokyoDate(ctx.now());
  const { rows } = await ctx.adminPool.query<{ id: string; n: number }>(
    `SELECT card_print_id AS id, count(*)::int AS n FROM sales
      WHERE is_demo = $1 AND sold_on BETWEEN $2 AND $3 GROUP BY 1`,
    [ctx.config.dataset === 'demo', addDays(today, -179), today],
  );
  const recent = new Map(rows.map((r) => [r.id, r.n]));
  const index = buildSearchIndex(cards.map((c) => ({
    id: c.id,
    cardNumber: c.cardNumber,
    rarity: c.rarity,
    names: Object.fromEntries(LOCALES.flatMap((l) => (c.names[l] === null ? [] : [[l, c.names[l]]]))),
    aliases: c.aliases,
    recentSaleCount: recent.get(c.id) ?? 0,
  })));
  const byId = new Map(cards.map((c) => [c.id, c]));
  return searchCards(index, q).map((hit) => byId.get(hit.cardId)!);
}

// ---------- CSV import ----------

async function readUpload(request: FastifyRequest) {
  const form = await readMultipart(request, ['dryRun', 'planHash']);
  const dryRun = form.flag('dryRun', 'false');
  const planHash = form.value('planHash');
  if (!dryRun && !planHash) form.errors.push(fieldError('planHash', 'MISSING_VALUE', null));
  if (form.errors.length > 0) throw invalid(form.errors);
  return { text: form.text(), fileName: form.fileName(), dryRun, planHash };
}

/** Everything the import would do or refuse, and the old content of each card it would change. */
function hashPlan(plan: CardImportPlan, cards: readonly AdminCard[]): string {
  const versions = new Map(cards.map((c) => [c.id, c.version]));
  return digest([
    plan.totalRows,
    plan.unchangedRows,
    plan.failedRowCount,
    plan.rowErrors,
    plan.create.map(content),
    plan.update.map((u) => [u.id, versions.get(u.id), content(u.card)]),
    [...plan.markExist].sort(compareIds).map((id) => [id, versions.get(id)]),
  ]);
}

async function runImport(
  db: PoolClient,
  ctx: AppContext,
  upload: Awaited<ReturnType<typeof readUpload>>,
  githubId: string,
) {
  await lockSaleWrites(db);
  const cards = await loadCards(db);
  // Only sets that have cards: the old series of an emptied set must not hold back new ones.
  const setSeries = new Map(cards.map((c) => [c.setCode, c.series]));
  const plan = planCardImport(upload.text, { cards, setSeries });
  if (plan.fileErrors.length > 0) throw invalid(plan.fileErrors.slice(0, MAX_ROW_ERRORS));

  const planHash = hashPlan(plan, cards);
  if (!upload.dryRun && upload.planHash !== planHash) {
    throw new ApiError('PLAN_CHANGED', 'The catalogue or the file changed since the check; check again');
  }

  const result = {
    fileName: upload.fileName,
    dryRun: upload.dryRun,
    planHash,
    totalRows: plan.totalRows,
    createdRows: plan.create.length,
    updatedRows: plan.update.length,
    unchangedRows: plan.unchangedRows,
    errorRows: plan.failedRowCount,
    changes: plan.changes,
    rowErrors: plan.rowErrors,
    ignoredColumns: plan.ignoredColumns.slice(0, MAX_ROW_ERRORS),
  };
  if (!upload.dryRun) {
    await writeCards(db, plan.create, plan.update);
    await markOtherRarities(db, plan.markExist);
    await audit(
      db, githubId, 'card.import',
      `cards created:${result.createdRows} updated:${result.updatedRows} errors:${result.errorRows}`,
      ctx.now(),
    );
  }
  return result;
}

// ---------- routes ----------

export function registerCardRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/cards', async (request) => envelope(ctx, await listCards(ctx, request.query as Query)));

  app.get('/cards/:id', async (request) => {
    const { id } = request.params as { id: string };
    return envelope(ctx, await readAdminCard(ctx.adminPool, id));
  });

  /** One write to one card: lock, change, audit and re-read in a transaction. */
  async function write(request: FastifyRequest, id: string | null) {
    const session = requireSession(request);
    const body = readBody(request.body, id !== null);
    const saved = await transaction(ctx.adminPool, async (db) => {
      await lockSaleWrites(db);
      const done = await saveCard(db, id, body);
      const action = id === null ? 'card.create' : 'card.update';
      await audit(db, session.githubId, action, done.target, ctx.now());
      return readAdminCard(db, done.id);
    });
    ctx.invalidateCatalogue();
    return envelope(ctx, saved);
  }

  app.post('/cards', async (request, reply) => reply.code(201).send(await write(request, null)));

  app.put('/cards/:id', async (request) => write(request, (request.params as { id: string }).id));

  app.delete('/cards/:id', async (request, reply) => {
    const session = requireSession(request);
    const { id } = request.params as { id: string };
    const hasSales = (saleCount: number) =>
      new ApiError('CARD_HAS_SALES', 'A card with sales cannot be deleted', [{ saleCount }]);
    try {
      await transaction(ctx.adminPool, async (db) => {
        await lockSaleWrites(db);
        const card = await readAdminCard(db, id);
        if (card.saleCount > 0) throw hasSales(card.saleCount);
        // Names, nicknames and the picture record go with it.
        await db.query('DELETE FROM card_prints WHERE id = $1', [card.id]);
        await audit(db, session.githubId, 'card.delete', label(card.id, card), ctx.now());
      });
    } catch (error) {
      // A writer that ignores the lock, such as a script, added a sale in between.
      if ((error as { code?: string }).code !== '23503') throw error;
      throw hasSales((await readAdminCard(ctx.adminPool, id)).saleCount);
    }
    ctx.invalidateCatalogue();
    return reply.code(204).send();
  });

  app.post('/cards/imports', async (request) => {
    const session = requireSession(request);
    const upload = await readUpload(request);
    const result = await transaction(ctx.adminPool, (db) => runImport(db, ctx, upload, session.githubId));
    if (!result.dryRun && result.createdRows + result.updatedRows > 0) ctx.invalidateCatalogue();
    return envelope(ctx, result);
  });
}
