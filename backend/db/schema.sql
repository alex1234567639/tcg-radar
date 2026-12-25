-- TCG Radar schema (PostgreSQL 14+). Load into an empty database.
-- Prices are whole Japanese yen. Dates of sale are calendar dates in Asia/Tokyo.

BEGIN;

CREATE TABLE games (
  id         text PRIMARY KEY CHECK (id IN ('yugioh', 'pokemon', 'onepiece')),
  is_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO games (id, is_enabled) VALUES ('yugioh', true), ('pokemon', false), ('onepiece', false);

CREATE TABLE sets (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  game        text NOT NULL REFERENCES games (id),
  code        text NOT NULL CHECK (code ~ '^[A-Z0-9]+$'),
  name_ja     text,
  name_zh_tw  text,
  name_en     text,
  released_on date,
  UNIQUE (game, code),
  UNIQUE (id, game)
);

CREATE TABLE card_prints (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  set_id          bigint NOT NULL,
  game            text NOT NULL,
  card_number     text NOT NULL CHECK (card_number = upper(btrim(card_number)) AND card_number <> ''),
  -- For searches typed without the hyphen.
  card_number_key text GENERATED ALWAYS AS (replace(card_number, '-', '')) STORED,
  rarity          text NOT NULL,
  -- Per card, not per set: BPT and SDX were reused for a product of the next era.
  era             smallint,
  -- Whether the number also exists in a rarity not recorded here; see parse-title.ts.
  other_rarities  text NOT NULL DEFAULT 'unknown' CHECK (other_rarities IN ('none', 'exist', 'unknown')),
  -- The character on the rarity plate. Null means the first character of the zh-TW name.
  plate_glyph     text CHECK (char_length(plate_glyph) = 1 AND plate_glyph !~ '[[:space:]\u3000]'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (set_id, game) REFERENCES sets (id, game),
  UNIQUE (game, card_number, rarity),
  CONSTRAINT card_prints_yugioh_shape CHECK (
    game <> 'yugioh'
    -- v1 scope: eras 2 to 7.
    OR (era IS NOT NULL AND era BETWEEN 2 AND 7
        AND rarity IN ('relief', 'holographic') AND card_number ~ '^[A-Z0-9]{2,6}-(JP)?[A-Z]?[0-9]{2,3}$')
  )
);
CREATE INDEX card_prints_game_era_idx ON card_prints (game, era);
CREATE INDEX card_prints_set_idx ON card_prints (set_id, game);
CREATE INDEX card_prints_number_key_idx ON card_prints (card_number_key text_pattern_ops);

CREATE TABLE card_names (
  card_print_id bigint NOT NULL REFERENCES card_prints (id) ON DELETE CASCADE,
  locale        text NOT NULL CHECK (locale IN ('zh-TW', 'ja', 'en')),
  name          text NOT NULL CHECK (btrim(name) <> ''),
  PRIMARY KEY (card_print_id, locale)
);

-- Extra search terms: nicknames, readings, alternative translations.
CREATE TABLE card_aliases (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  card_print_id    bigint NOT NULL REFERENCES card_prints (id) ON DELETE CASCADE,
  locale           text CHECK (locale IN ('zh-TW', 'ja', 'en')),
  alias            text NOT NULL CHECK (btrim(alias) <> ''),
  -- Written by the application with normalizeText(), so searches and titles use one rule.
  alias_normalized text NOT NULL CHECK (btrim(alias_normalized) <> ''),
  UNIQUE (card_print_id, alias_normalized)
);
CREATE INDEX card_aliases_search_idx ON card_aliases (alias_normalized text_pattern_ops);

-- One picture per print, supplied by the site owner and never fetched automatically.
-- Public pages must read public_card_images below, not this table.
CREATE TABLE card_images (
  card_print_id     bigint PRIMARY KEY REFERENCES card_prints (id) ON DELETE CASCADE,
  -- Path inside our own storage, not a URL.
  storage_key       text NOT NULL CHECK (
    storage_key ~ '^[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$'
  ),
  source            text NOT NULL CHECK (btrim(source) <> ''),
  source_url        text CHECK (source_url ~* '^https?://[^[:space:]/]+[^[:space:]]*$'),
  permission_status text NOT NULL DEFAULT 'unknown' CHECK (permission_status IN ('unknown', 'confirmed', 'denied')),
  note              text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Permission belongs to one picture. Replacing the file or its source needs a new confirmation,
-- given in a separate UPDATE.
CREATE FUNCTION card_images_reset_permission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.permission_status := 'unknown';
  RETURN NEW;
END $$;
CREATE TRIGGER card_images_reset_permission BEFORE UPDATE ON card_images
  FOR EACH ROW WHEN (
    (OLD.card_print_id, OLD.storage_key, OLD.source, OLD.source_url)
      IS DISTINCT FROM (NEW.card_print_id, NEW.storage_key, NEW.source, NEW.source_url)
  )
  EXECUTE FUNCTION card_images_reset_permission();

-- The only pictures that may be shown. Give the public API's role SELECT on this view and
-- nothing on card_images.
CREATE VIEW public_card_images WITH (security_barrier) AS
  SELECT card_print_id, storage_key, source, source_url
  FROM card_images
  WHERE permission_status = 'confirmed';

CREATE TABLE platforms (
  id           text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]*$'),
  name         text NOT NULL CHECK (btrim(name) <> ''),
  homepage_url text CHECK (homepage_url ~* '^https?://[^[:space:]/]+'),
  is_active    boolean NOT NULL DEFAULT true
);
-- The sites whose pasted pages the admin understands (core/paste-listings.ts).
INSERT INTO platforms (id, name, homepage_url) VALUES
  ('mercari', 'メルカリ', 'https://jp.mercari.com/'),
  ('yahoo_auction', 'Yahoo!オークション', 'https://auctions.yahoo.co.jp/'),
  ('yahoo_fleamarket', 'Yahoo!フリマ', 'https://paypayfleamarket.yahoo.co.jp/'),
  ('snkrdunk', 'SNKRDUNK', 'https://snkrdunk.com/');

CREATE TABLE import_batches (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source        text NOT NULL CHECK (source IN ('manual', 'csv', 'adapter', 'paste')),
  file_name     text,
  is_demo       boolean NOT NULL,
  status        text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'completed', 'failed')),
  total_rows    integer NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  accepted_rows integer NOT NULL DEFAULT 0 CHECK (accepted_rows >= 0),
  review_rows   integer NOT NULL DEFAULT 0 CHECK (review_rows >= 0),
  rejected_rows integer NOT NULL DEFAULT 0 CHECK (rejected_rows >= 0),
  error_rows    integer NOT NULL DEFAULT 0 CHECK (error_rows >= 0),
  row_errors    jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(row_errors) = 'array'),
  -- Headers of the file that no field uses, kept so an old import reads the same as when it was made.
  ignored_columns text[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, is_demo),
  -- A finished import accounts for every row.
  CONSTRAINT import_batches_rows_add_up CHECK (
    status <> 'completed' OR total_rows = accepted_rows + review_rows + rejected_rows + error_rows
  )
);

CREATE TABLE sales (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  card_print_id   bigint NOT NULL REFERENCES card_prints (id),
  grading_company text NOT NULL,
  grade           text NOT NULL,
  platform_id     text NOT NULL REFERENCES platforms (id),
  listing_id      text NOT NULL CHECK (listing_id ~ '^[^[:space:]]+$'),
  url             text NOT NULL CHECK (url ~* '^https?://[^[:space:]/]+[^[:space:]]*$'),
  price_jpy       integer NOT NULL CHECK (price_jpy > 0),
  sold_on         date NOT NULL CHECK (sold_on >= DATE '1999-01-01'),
  -- True when sold_on is only approximately known; pages must say so.
  sold_on_approx  boolean NOT NULL DEFAULT false,
  title           text,
  -- No default: every writer must say whether the row is demo data.
  is_demo         boolean NOT NULL,
  link_status     text NOT NULL DEFAULT 'unknown' CHECK (link_status IN ('unknown', 'alive', 'dead')),
  link_checked_at timestamptz,
  import_batch_id bigint,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform_id, listing_id),
  FOREIGN KEY (import_batch_id, is_demo) REFERENCES import_batches (id, is_demo),
  CONSTRAINT sales_grade_valid CHECK (
    (grading_company = 'PSA' AND grade ~ '^([1-9]|10|[1-8]\.5)$')
    OR (grading_company = 'ARS' AND grade ~ '^([1-9]|10|10\+)$')
  ),
  CONSTRAINT sales_link_checked CHECK (link_status = 'unknown' OR link_checked_at IS NOT NULL)
);
CREATE INDEX sales_stats_idx ON sales (card_print_id, grading_company, grade, sold_on DESC);
CREATE INDEX sales_recent_idx ON sales (sold_on DESC, id DESC);
CREATE INDEX sales_batch_idx ON sales (import_batch_id);

COMMENT ON TABLE sales IS
  'Outliers are computed when statistics are read and are neither stored nor deleted. Dead links keep their row.';

CREATE TABLE review_queue (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  import_batch_id bigint,
  is_demo         boolean NOT NULL,
  verdict         text NOT NULL CHECK (verdict IN ('needs_review', 'rejected')),
  reasons         text[] NOT NULL CHECK (cardinality(reasons) > 0),
  title           text NOT NULL,
  platform_id     text NOT NULL REFERENCES platforms (id),
  listing_id      text NOT NULL CHECK (listing_id ~ '^[^[:space:]]+$'),
  url             text NOT NULL CHECK (url ~* '^https?://[^[:space:]/]+[^[:space:]]*$'),
  price_jpy       integer NOT NULL CHECK (price_jpy > 0),
  sold_on         date NOT NULL CHECK (sold_on >= DATE '1999-01-01'),
  sold_on_approx  boolean NOT NULL DEFAULT false,
  -- The parser's partial reading, shown to the reviewer as a suggestion.
  parsed          jsonb NOT NULL CHECK (jsonb_typeof(parsed) = 'object'),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed')),
  sale_id         bigint UNIQUE REFERENCES sales (id),
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  FOREIGN KEY (import_batch_id, is_demo) REFERENCES import_batches (id, is_demo),
  CONSTRAINT review_queue_resolution CHECK (
    (status = 'pending' AND sale_id IS NULL AND resolved_at IS NULL)
    OR (status = 'approved' AND sale_id IS NOT NULL AND resolved_at IS NOT NULL)
    OR (status = 'dismissed' AND sale_id IS NULL AND resolved_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX review_queue_one_pending_idx ON review_queue (platform_id, listing_id) WHERE status = 'pending';
CREATE INDEX review_queue_status_idx ON review_queue (status, created_at);
CREATE INDEX review_queue_batch_idx ON review_queue (import_batch_id);

CREATE TABLE exchange_rates (
  quote_currency text NOT NULL CHECK (quote_currency IN ('TWD', 'USD')),
  rate_date      date NOT NULL,
  -- Units of quote_currency for 1 JPY.
  rate           numeric(18, 10) NOT NULL CHECK (rate > 0 AND rate <> 'NaN'),
  source         text NOT NULL CHECK (btrim(source) <> ''),
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quote_currency, rate_date)
);

-- Sign-in sessions of the site owner. Only a hash of the cookie's token is stored.
CREATE TABLE admin_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  github_id  text NOT NULL CHECK (github_id ~ '^[1-9][0-9]*$'),
  login      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at)
);

-- Who changed what and when. Written in the same transaction as the change.
CREATE TABLE admin_audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  github_id  text NOT NULL CHECK (github_id ~ '^[1-9][0-9]*$'),
  action     text NOT NULL CHECK (btrim(action) <> ''),
  target     text NOT NULL CHECK (btrim(target) <> '')
);

COMMIT;
