-- Checks that schema.sql rejects bad rows. Run on a throwaway database after schema.sql:
--   psql -v ON_ERROR_STOP=1 -f schema.sql -f schema.check.sql
-- All rows are demo values, and everything is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.must_fail(label text, expected text, statement text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    actual := SQLSTATE;
  END;
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAILED %: expected %, got %', label, expected, coalesce(actual, 'success');
  END IF;
  RAISE NOTICE 'ok %', label;
END $$;

CREATE FUNCTION pg_temp.expect_ok(label text, statement text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE statement;
  RAISE NOTICE 'ok %', label;
END $$;

-- Inserts a valid sale with some columns overridden.
CREATE FUNCTION pg_temp.sale(overrides jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO sales (%s) VALUES (%s)',
    string_agg(quote_ident(key), ','), string_agg(quote_nullable(value), ','))
  FROM jsonb_each_text(jsonb_build_object(
    'card_print_id', (SELECT min(id) FROM card_prints), 'grading_company', 'PSA', 'grade', '10',
    'platform_id', 'demo_market', 'listing_id', 'new', 'url', 'https://example.com/1',
    'price_jpy', 1000, 'sold_on', '2026-01-05', 'is_demo', true) || overrides)
$$;

INSERT INTO sets (game, code) VALUES ('yugioh', 'SM');
INSERT INTO card_prints (set_id, game, card_number, rarity, era) SELECT id, game, 'SM-51', 'relief', 2 FROM sets;
INSERT INTO platforms (id, name) VALUES ('demo_market', 'Demo'), ('demo_other', 'Demo 2');
INSERT INTO import_batches (source, is_demo) VALUES ('csv', true);
DO $$ BEGIN
  EXECUTE pg_temp.sale('{"listing_id":"x1"}');
  EXECUTE pg_temp.sale('{"listing_id":"x1","platform_id":"demo_other"}');
  EXECUTE pg_temp.sale('{"listing_id":"x2","grading_company":"ARS","grade":"10+"}');
  EXECUTE pg_temp.sale('{"listing_id":"x3","grade":"8.5"}');
  EXECUTE pg_temp.sale(jsonb_build_object('listing_id', 'x4', 'import_batch_id', (SELECT min(id) FROM import_batches)));
END $$;

SELECT pg_temp.must_fail('duplicate platform + listing', '23505', pg_temp.sale('{"listing_id":"x1"}'));
SELECT pg_temp.must_fail('zero price', '23514', pg_temp.sale('{"price_jpy":0}'));
SELECT pg_temp.must_fail('javascript url', '23514', pg_temp.sale('{"url":"javascript:alert(1)"}'));
SELECT pg_temp.must_fail('empty listing id', '23514', pg_temp.sale('{"listing_id":""}'));
SELECT pg_temp.must_fail('PSA 10+', '23514', pg_temp.sale('{"grade":"10+"}'));
SELECT pg_temp.must_fail('PSA 9.5', '23514', pg_temp.sale('{"grade":"9.5"}'));
SELECT pg_temp.must_fail('unknown company', '23514', pg_temp.sale('{"grading_company":"BGS"}'));
SELECT pg_temp.must_fail('unknown platform', '23503', pg_temp.sale('{"platform_id":"nowhere"}'));
SELECT pg_temp.must_fail('unknown card', '23503', pg_temp.sale('{"card_print_id":-1}'));
SELECT pg_temp.must_fail('is_demo missing', '23502', pg_temp.sale('{"is_demo":null}'));
SELECT pg_temp.must_fail('dead link without a check time', '23514', pg_temp.sale('{"link_status":"dead"}'));
SELECT pg_temp.must_fail('real sale in a demo batch', '23503',
  pg_temp.sale(jsonb_build_object('is_demo', false, 'import_batch_id', (SELECT min(id) FROM import_batches))));
SELECT pg_temp.must_fail('era 8', '23514',
  $$INSERT INTO card_prints (set_id, game, card_number, rarity, era) SELECT id, game, 'SM-52', 'relief', 8 FROM sets$$);
SELECT pg_temp.must_fail('era missing', '23514',
  $$INSERT INTO card_prints (set_id, game, card_number, rarity) SELECT id, game, 'SM-52', 'relief' FROM sets$$);
SELECT pg_temp.must_fail('rarity out of scope', '23514',
  $$INSERT INTO card_prints (set_id, game, card_number, rarity, era) SELECT id, game, 'SM-52', 'ultra', 2 FROM sets$$);
SELECT pg_temp.must_fail('English card number', '23514',
  $$INSERT INTO card_prints (set_id, game, card_number, rarity, era) SELECT id, game, 'SM-EN052', 'relief', 2 FROM sets$$);
SELECT pg_temp.must_fail('print in a set of another game', '23503',
  $$INSERT INTO card_prints (set_id, game, card_number, rarity, era) SELECT id, 'pokemon', '001', 'x', 2 FROM sets$$);
SELECT pg_temp.must_fail('duplicate print', '23505',
  $$INSERT INTO card_prints (set_id, game, card_number, rarity, era) SELECT id, game, 'SM-51', 'relief', 2 FROM sets$$);
SELECT pg_temp.must_fail('unknown locale', '23514',
  $$INSERT INTO card_names SELECT id, 'fr', 'x' FROM card_prints$$);
SELECT pg_temp.must_fail('completed batch with rows unaccounted for', '23514',
  $$UPDATE import_batches SET status = 'completed', total_rows = 2, accepted_rows = 1$$);
SELECT pg_temp.must_fail('card with sales cannot be deleted', '23503', $$DELETE FROM card_prints$$);

INSERT INTO review_queue (is_demo, verdict, reasons, title, platform_id, listing_id, url, price_jpy, sold_on, parsed)
VALUES (true, 'needs_review', '{GRADE_NOT_FOUND}', 't', 'demo_market', 'r1', 'https://example.com', 1, '2026-01-05', '{}');
SELECT pg_temp.must_fail('second pending review of a listing', '23505',
  $$INSERT INTO review_queue (is_demo, verdict, reasons, title, platform_id, listing_id, url, price_jpy, sold_on, parsed)
    SELECT is_demo, verdict, reasons, title, platform_id, listing_id, url, price_jpy, sold_on, parsed FROM review_queue$$);
SELECT pg_temp.must_fail('review without a reason', '23514', $$UPDATE review_queue SET reasons = '{}'$$);
SELECT pg_temp.must_fail('approved without a sale', '23514',
  $$UPDATE review_queue SET status = 'approved', resolved_at = now()$$);
SELECT pg_temp.must_fail('zero exchange rate', '23514',
  $$INSERT INTO exchange_rates VALUES ('TWD', '2026-01-05', 0, 'demo')$$);
SELECT pg_temp.must_fail('unsupported currency', '23514',
  $$INSERT INTO exchange_rates VALUES ('EUR', '2026-01-05', 1, 'demo')$$);

-- ---------- pasted pages ----------

SELECT pg_temp.expect_ok('paste batch', $$INSERT INTO import_batches (source, is_demo) VALUES ('paste', true)$$);
SELECT pg_temp.must_fail('unknown import source', '23514', $$UPDATE import_batches SET source = 'crawler'$$);
SELECT pg_temp.must_fail('approximate flag missing', '23502', pg_temp.sale('{"sold_on_approx":null}'));
DO $$ BEGIN
  IF (SELECT count(*) FROM platforms WHERE id IN ('mercari', 'yahoo_auction', 'yahoo_fleamarket', 'snkrdunk') AND is_active) <> 4 THEN
    RAISE EXCEPTION 'FAILED built-in platforms';
  END IF;
  RAISE NOTICE 'ok built-in platforms';
END $$;

-- ---------- admin sessions and audit log ----------

INSERT INTO admin_sessions (token_hash, github_id, login, expires_at)
  VALUES (repeat('a', 64), '1', 'demo', now() + interval '7 days');
INSERT INTO admin_audit_log (github_id, action, target) VALUES ('1', 'sale.create', 'sale:1');
SELECT pg_temp.must_fail('session token not hashed', '23514',
  $$INSERT INTO admin_sessions (token_hash, github_id, login, expires_at) VALUES ('plain', '1', 'd', now() + interval '1 day')$$);
SELECT pg_temp.must_fail('session expiring before it starts', '23514', $$UPDATE admin_sessions SET expires_at = created_at$$);
SELECT pg_temp.must_fail('session of a login name', '23514', $$UPDATE admin_sessions SET github_id = 'octocat'$$);
SELECT pg_temp.must_fail('audit entry without a target', '23514',
  $$INSERT INTO admin_audit_log (github_id, action, target) VALUES ('1', 'x', ' ')$$);

-- ---------- plate character and card images ----------

UPDATE card_prints SET plate_glyph = '闢';
UPDATE card_prints SET plate_glyph = '𠮷'; -- one character outside the basic plane
UPDATE card_prints SET plate_glyph = NULL;
SELECT pg_temp.must_fail('two plate characters', '23514', $$UPDATE card_prints SET plate_glyph = '開闢'$$);
SELECT pg_temp.must_fail('empty plate character', '23514', $$UPDATE card_prints SET plate_glyph = ''$$);
SELECT pg_temp.must_fail('blank plate character', '23514', $$UPDATE card_prints SET plate_glyph = '　'$$);

CREATE FUNCTION pg_temp.expect(label text, expected bigint, actual bigint) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAILED %: expected %, got %', label, expected, actual;
  END IF;
  RAISE NOTICE 'ok %', label;
END $$;

INSERT INTO card_images (card_print_id, storage_key, source, source_url)
  SELECT id, 'cards/sm-51.webp', 'demo', 'https://example.com/a' FROM card_prints;
SELECT pg_temp.expect('a new image is not public', 0, (SELECT count(*) FROM public_card_images));
UPDATE card_images SET permission_status = 'denied';
SELECT pg_temp.expect('a denied image is not public', 0, (SELECT count(*) FROM public_card_images));
UPDATE card_images SET permission_status = 'confirmed', note = 'demo';
SELECT pg_temp.expect('a confirmed image is public', 1, (SELECT count(*) FROM public_card_images));
UPDATE card_images SET note = 'demo 2';
SELECT pg_temp.expect('a new note keeps the permission', 1, (SELECT count(*) FROM public_card_images));
UPDATE card_images SET storage_key = 'cards/other.webp', permission_status = 'confirmed';
SELECT pg_temp.expect('a replaced image needs a new confirmation', 0, (SELECT count(*) FROM public_card_images));

SELECT pg_temp.must_fail('second image of a print', '23505',
  $$INSERT INTO card_images (card_print_id, storage_key, source) SELECT id, 'b.webp', 'demo' FROM card_prints$$);
SELECT pg_temp.must_fail('unknown permission status', '23514', $$UPDATE card_images SET permission_status = 'maybe'$$);
SELECT pg_temp.must_fail('image without a source', '23514', $$UPDATE card_images SET source = ' '$$);
SELECT pg_temp.must_fail('image stored as a URL', '23514', $$UPDATE card_images SET storage_key = 'https://example.com/a.webp'$$);
SELECT pg_temp.must_fail('storage key leaving its folder', '23514', $$UPDATE card_images SET storage_key = '../a.webp'$$);
SELECT pg_temp.must_fail('javascript source url', '23514', $$UPDATE card_images SET source_url = 'javascript:alert(1)'$$);

-- A role that was given only the view cannot reach unconfirmed images. Needs CREATEROLE; rolled back.
CREATE ROLE tcg_radar_check_public;
GRANT SELECT ON public_card_images TO tcg_radar_check_public;
UPDATE card_images SET permission_status = 'confirmed';
DO $$
DECLARE visible bigint; refused boolean := false;
BEGIN
  SET LOCAL ROLE tcg_radar_check_public;
  SELECT count(*) INTO visible FROM public_card_images;
  BEGIN
    PERFORM 1 FROM card_images;
  EXCEPTION WHEN insufficient_privilege THEN
    refused := true;
  END;
  RESET ROLE;
  IF visible <> 1 OR NOT refused THEN
    RAISE EXCEPTION 'FAILED public role: visible %, refused %', visible, refused;
  END IF;
  RAISE NOTICE 'ok public role reads the view only';
END $$;

ROLLBACK;
