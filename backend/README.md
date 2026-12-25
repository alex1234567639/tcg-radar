# TCG Radar 後端

規格見 `../docs/SPEC.md`，API 契約見 `../docs/API.md`。

## 執行

需要 Node.js 22.18 以上（直接執行 TypeScript，不需編譯）與 PostgreSQL。

```sh
npm install
cp .env.example .env     # 填 DATASET（demo 或 real）與 DATABASE_URL
psql -v ON_ERROR_STOP=1 -d <空的資料庫> -f db/schema.sql
npm run seed:demo        # 只限 DATASET=demo
npm run dev              # 或 npm start；預設 http://127.0.0.1:3001
```

- `seed:demo` 載入虛構的卡片（卡號 `DEMO2` 至 `DEMO7`）、平台、成交與匯率，可重複執行：先清掉示範資料再重建，卡片 id 會改變。`DATASET` 不是 `demo`，或資料庫已有真實成交時拒絕執行。它使用 `ADMIN_DATABASE_URL`，需要能新增與刪除上述資料表的角色（開發時用資料表擁有者）。
- `DATASET=real` 時伺服器啟動後及每小時檢查一次，當天（東京）還沒成功抓過匯率就更新；失敗只記 log，沿用舊值。也可手動執行 `npm run rates:update`。`DATASET=demo` 不連外。寫入匯率走 `ADMIN_DATABASE_URL`。
- 目錄與搜尋索引放在記憶體。後台寫入後立即重建；從程序外改資料庫（例如跑 seed），最多 30 秒後生效。

```sh
npm test                 # 沒設 TEST_DATABASE_URL 時略過資料庫測試
npm run typecheck
npm run typecheck:test
```

`TEST_DATABASE_URL` 指向可建立資料庫的 PostgreSQL，例如 `postgres://USER:PASSWORD@localhost:5432/postgres`；測試會建立並刪除暫時的資料庫。

驗證資料庫約束（只在拋棄式資料庫執行，需要能建立角色的帳號）：

```sh
psql -v ON_ERROR_STOP=1 -d <資料庫> -f db/schema.check.sql
```

## 模組（`src/core/`）

| 檔案 | 內容 |
| --- | --- |
| `types.ts` | 共用型別與原因代碼 |
| `normalize.ts` | 全形半形、大小寫、空白、連字號正規化 |
| `card-number.ts` | 卡號辨識與卡片目錄查詢 |
| `grades.ts` | 各鑑定公司的有效分數 |
| `parse-title.ts` | 標題解析：`accepted`／`needs_review`／`rejected` |
| `dates.ts` | 東京日期計算 |
| `stats.ts` | 成交統計 |
| `csv.ts` | CSV 解析、表頭對應、稀有度文字，成交與卡片匯入共用 |
| `import-csv.ts` | 成交 CSV 逐列驗證 |
| `import-cards.ts` | 單張卡片驗證、卡片 CSV 與目錄比對 |
| `paste-listings.ts` | 貼上頁面內容的解析：商品連結、標題、價格、成交日 |
| `suggest-cards.ts` | 依卡號或卡名列出可能的卡片，只供站主確認；檢查卡名與卡號是否矛盾 |
| `dataset.ts` | 示範與真實資料分開，混用時丟出錯誤 |
| `search.ts` | 卡片搜尋、排序、相符欄位與底線範圍 |
| `list-query.ts` | 列表網址的解析與產生、分數代號 |
| `card-list.ts` | 卡片列表的篩選、欄位、排序與分頁 |
| `price-line.ts` | 走勢圖的每月或每季中位數線 |
| `rankings.ts` | 首頁漲跌與成交量排行 |
| `currency.ts` | 換算、選取匯率、驗證匯率來源的回應 |
| `ids.ts` | id 比較（資料庫 id 以字串傳遞，`10` 要排在 `9` 之後） |

卡片目錄的 `otherRarities` 表示同一卡號是否還有其他稀有度，包含本站不收錄的。
標題沒寫稀有度時，只有值為 `none` 才會自動通過，其餘進人工審核。

成交 CSV 必填欄位：`sold_on`、`price_jpy`、`platform`、`listing_id`、`url`。
另外需要 `title`，或完整的 `card_number`、`rarity`、`grading_company`、`grade`。

成交與卡片 CSV 都要是 UTF-8。表頭解不出來（例如 Big5、UTF-16）時整個檔案回 `INVALID_ENCODING`，不再列出缺少的欄位。

## 卡片 CSV 欄位

UTF-8，第一列是欄名，不分大小寫與欄位順序。必填欄只有 `card_number`、`rarity`；其他欄可以整欄不放，效果同空白。端點見 `../docs/API.md`「卡片 CSV」。

| 欄名 | 也接受 | 內容 |
| --- | --- | --- |
| `card_number` | 卡號、カード番号 | 接受全形、小寫；只收日文版（`JP` 或沒寫地區） |
| `rarity` | 稀有度、レアリティ | `relief`、浮雕、レリーフ；`holographic`、雷射、ホログラフィックレア |
| `series` | 期別、期 | `6`、`6期`、`第6期`、`第 6 期`，2 至 7 |
| `name_zh` | 中文名、繁中卡名 | 最多 200 字 |
| `name_ja` | 日文名 | 同上 |
| `name_en` | 英文名 | 同上 |
| `aliases` | 俗稱 | 以 `\|` 或 `｜` 分隔，每個最多 200 字，最多 20 個；填了就整組取代 |
| `plate_glyph` | 代表字 | 一個字 |
| `other_rarities` | 其他稀有度 | `none`、沒有、無、なし；`exist`、有、あり；`unknown`、不確定、不明、未知 |

- **空白表示不改**。新卡沒填 `other_rarities` 時是 `unknown`。
- 由上往下逐列處理，每列對照「目錄加上前面通過的列」，等於依序手動輸入。錯誤列完全不算數：不佔用卡號、不影響後面列的期別，也不算另一種稀有度。
- 期別屬於卡片。`series` 空白時依序用這張卡原本的、同卡號另一種稀有度的、同系列其他卡的（只在都同期時）；都沒有就是錯誤。同卡號的兩種稀有度必須同期。
- 同系列不同期別允許（BPT、SDX 真的如此），列在 `mixedSets` 提醒站主。
- 有寫 `JP` 與沒寫的同號同稀有度視為同一張卡（`cardKey()`），因為沒寫 `JP` 的成交卡號會同時對到兩者。更新時卡號維持目錄既有的寫法。
- 同卡號的另一種稀有度已在目錄或前面的列時，這一列與那張卡都是 `exist`；寫 `unknown` 也一樣；明寫 `none` 是錯誤 `OTHER_RARITY_EXISTS`。
- 俗稱只有順序不同不算更改；空白與重複（不分全半形、大小寫）的俗稱自動略過。
- 列錯誤的 `column` 與更改的 `field` 用 API 欄位名（`cardNumber`、`names.zh-TW`、`plateGlyphOverride`…），整列無法讀取時 `column` 為 `null`。

## 貼上頁面內容

`readPaste()` 讀瀏覽器複製的已售出搜尋結果，規則依公開知識撰寫，**尚未用真實頁面驗證**。只讀傳入的 token，不連線。

- 只認商品連結：Mercari `/item/m…`、`/shops/product/…`；Yahoo 拍賣 `/jp/auction/…`；Yahoo!フリマ `/item/z…`；SNKRDUNK `/apparels/<商品>/used/<編號>`。SNKRDUNK 的商品編號存成 `<商品>-<編號>`，因為網址需要兩者。商品目錄頁不收，也不讓它的文字混進鄰近商品。Yahoo 拍賣的落札相場混有 Yahoo!フリマ 的商品，讀法相同，記成 `yahoo_fleamarket`。
- **原則**：錯的資料比空白糟糕。只採用認得出、沒有其他解釋的值，其餘留 `null` 由站主填寫。放寬任何規則前，先想運費、定價、換算金額套進去會不會被當成成交價。
- **歸屬只看框**：由 `break` 的 `edge`（`open`、`close`、`point`）還原區塊樹，不比較文字離連結多遠。商品的框是「含該商品連結、不含其他商品連結」的最大區塊，而且必須和其他商品的框同層（清單、格狀的重複結構）。價格、日期、售出標示只從框內讀，頁首的「残高 ¥0」、頁尾、商品之間的廣告都不影響。
  - 商品沒有各自外框的扁平清單、只選到框的一部分、或沒有 `edge` 時，只採用連結本身裡面的值。
  - 連到外站的連結視為廣告，所在的子區塊整塊不採用。平台自己的連結只排除連結本身與後面的文字。除了賣家頁，框內有任何其他連結（優惠券、分類、其他商品）時，沒有「落札」等標示的價格一律不採用。
  - 整頁只有一件商品時沒有東西可比對，條件較嚴：採用連結所在的那個區塊裡、連結以下的內容，且必須寫明已售出，後面還要有其他內容（證明選取範圍不是斷在這裡）。否則價格、日期為 `null`。
  - 整頁第一行的價格，以及最後一行沒有「落札…円」這種完整標示的價格，可能只選到一半，不採用。
  - 價格寫在連結上方時，至少兩件商品、且多於寫在下方的，才採用。
- **表格**：一列是一框，依表頭逐欄判讀（「落札価格」「開始価格」「終了日時」…）。沒有表頭或欄數不符時，連結以外都是 `null`。需要 td、th 的 `break` token 帶 `cell: true`；沒帶時當一般區塊讀，兩個金額就是 `null`。
- 價格只有兩種情況採用：
  1. 「落札」「落札価格」「成約」「売却価格」「Sold for」等成交標示緊鄰的日圓金額，同一行其餘文字也都認得，上一行不是「平均」「予想」這類認不得的文字。
  2. 框內只有一個金額、整行就是日圓金額（`¥` 與數字可以分開；可帶「税込」「SOLD」），而且除了標題、分數、售出徽章、日期、按讚數、入札數、商品狀況等認得的行之外，沒有其他含數字或金錢意味的行，緊鄰的上下行也都認得。
- 範圍內有其他幣別（含「NT 2,800」）時一律 `null`；兩種情況都不採用帶「約」「≈」的金額。標題內的價格不採用；單獨接在標題後的金額會從標題去掉，「定価 5,000円」這類文字則原樣保留。
- 刪除線文字用 `struck` token 傳入，不當成價格。
- 已售出：整行或整個圖片說明恰好是 `SOLD`、`SOLD OUT`、`売り切れ`、`売り切れました`、`売却済み`、`落札済み`，或有上述成交標示的價格、「2日前に落札」這類日期。「500点が売れました」「落札 3」「販売中 / SOLD」、和標題寫在同一行的 SOLD 都不算。
- 還在販售：「残り2日」「終了まで」「まもなく終了」「2 days left」「Ends …」「終了予定」「出品中」、未來的「…まで」「…終了」，或只有「現在」價，而沒寫已售出。不列入 `listings`，計入 `onSale`，平台與編號列在 `onSaleListings`，讓前端取消先前貼上的同一筆。同時寫已售出又寫還在販售（或已取消）時照列，但價格、日期為 `null`，`soldStated` 為 `false`。
- 成交日：只採用同一行、或緊接的上一行恰好是「終了」「終了日時」「落札日」「売却日」「購入日」「Sold on」「Ended」等標示的日期。沒有標示的日期、「SOLD」徽章旁的日期、上架、更新、認定、評価、ログイン、ポイント…終了 都是 `null`。整行恰好是「N 日前」「昨日」時，只有寫明已售出才採用，一律約略；「N か月前」以上、和暦、兩位數年份為 `null`。沒寫年份的日期，若 31 天內會再遇到同一天就是 `null`，否則取最近一次，超過 180 天時改為約略。
- 標題只取商品連結內的文字或圖片說明，優先取含卡號、鑑定分數、稀有度的行；像店名或人名的行不採用。連結內只有「PSA10」時用圖片說明補上卡名。取不到時才用旁邊提到鑑定、稀有度或卡號的文字，否則計入 `unreadable`。
- 同一商品出現多次用 `mergeListings()`（兩筆時 `mergeListing()`）：只看寫明已售出的那幾次，都沒寫就看全部；不同的價格、日期為 `null`。三次以上要一次傳入，逐次合併會讓已經矛盾的欄位又被填回。
- **已知限制**：每個區塊只有一件商品、又各有自己的標題與金額時，那個金額和商品價格沒有差別。請整頁全選，包含頁首與頁尾。

`suggestCards()` 不影響 `parseTitle()` 的判定。

- 目錄裡有標題的卡號就只用卡號：同卡號的稀有度都列，標題寫明的排前面。
- 否則用卡名與俗稱，忽略中點、空白、連字號、長音、全半形與平假名片假名的差異，取最長的名稱。標題寫明稀有度時，只列該稀有度的卡。
- 一個字、兩個假名、兩個英數字，或只由「PSA」「レリーフ」這類常見字組成的名稱不比對；兩個漢字、三個假名與英數名稱必須獨立成詞。
- 繁簡與日文漢字（龍、竜）不自動轉換，請建成俗稱。
- `doubtful`：卡名前後緊接其他文字、標題有另一種或不收錄的稀有度的簡稱（ホロ、シク、ウルトラ、UR、25th、QC 等；「パラ傷なし」「スーパー美品」這類描述狀況的不算）、含多張卡的名稱或卡號、卡號與候選不符、卡名三個字以內。

`checkCardName()` 在 `parseTitle()` 判定 `accepted` 後檢查卡名，貼上與成交 CSV 都會用：標題含目錄裡另一張卡的完整卡名或俗稱時改為 `needs_review`，代碼是 `CARD_NAME_MISMATCH`（只有別張）或 `MULTIPLE_CARD_NAMES`（也有這張），且不帶 `cardPrintId`。同名卡、這張卡的俗稱與各語系卡名、包在較長名稱裡的短名不算。

## 統計定義

以「卡片 × 鑑定公司 × 分數」為一組，各組不混算。

- **期間**：N 天是指含今天在內的最近 N 個東京日曆日；前一期是緊接在前的 N 天。日期晚於今天的成交不計。
- **去重**：同平台同商品編號只計第一筆，在切分期間之前進行。
- **最近成交**：期間內日期最新的一筆；同日則取 id 較大者（只有日期，沒有時間）。
- **資料種類**：輸入同時含示範與真實成交時丟出 `MixedDatasetError`；呼叫端先用 SQL 或 `selectDataset` 選定一種。
- **中位數、平均**：四捨五入到整數日圓。中位數包含異常價。
- **低樣本**：少於 3 筆時 `lowSample` 為真，仍輸出價格，但不輸出漲跌幅。
- **漲跌幅**：（本期中位數 − 前期中位數）÷ 前期中位數，取到小數一位。任一期少於 3 筆，或期間為「全部」時不輸出，並附原因。
- **異常價**：取價格的對數，與中位數的距離超過 `max(3.5 × MAD ÷ 0.6745, ln 1.5)` 即標示。
  MAD 為 0 時只剩後者，也就是高於中位數 1.5 倍或低於其 1/1.5。少於 5 筆不判定，此時排除異常後的平均為 `null`。
  異常標記依期間計算，不寫入資料庫。
- **走勢線**：點放在該月（季）落在期間內部分的中間日；天數為偶數時取較早的那天。「全部」期間含頭尾超過 24 個日曆月時改每季。

## 卡圖

- `card_images` 每張卡最多一張圖，記錄儲存路徑、來源、來源網址、授權狀態與備註。授權狀態預設 `unknown`。
- 公開頁面只能讀 `public_card_images`，它只含 `confirmed` 的圖。部署時給公開 API 的資料庫角色這個 view 的 `SELECT`，不給 `card_images` 任何權限，程式寫錯也讀不到未確認的圖。後台用另一個角色。
- 換了檔案或來源，授權狀態自動回到 `unknown`，要用另一次 `UPDATE` 重新確認。
- 圖檔本身也要擋：未確認的檔案不可放在能公開存取的位置。
- 圖片由站主提供，程式不下載。

代表字存在 `card_prints.plate_glyph`，剛好一個字，可不填；讀取時用 `coalesce(plate_glyph, left(繁中卡名, 1))`。

## 後台登入與資料庫角色

端點契約見 `../docs/API.md`「後台端點」。

**GitHub OAuth App**：Authorization callback URL 填 `<PUBLIC_ORIGIN>/api/v1/admin/auth/callback`。設定 `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`ADMIN_GITHUB_ID`（數字 id，可從 `https://api.github.com/users/<帳號>` 查）；缺任何一個，後台拒絕所有人。不要求任何 scope。`PUBLIC_ORIGIN` 必須是瀏覽器實際使用的來源，正式站用 `https:`，cookie 才會加 `Secure`。

**部署注意**：

- 登入兩端點每個來源 IP 每分鐘各 10 次，超過時導到 `/admin/login?error=busy`。
- 來源 IP 由 `TRUST_PROXY` 決定：只有從這些位址連進來的請求，它的 `X-Forwarded-For` 才會採信，而且從尾端往前讀，取第一個不在清單內的位址。值是逗號分隔的 IP、CIDR，或 `loopback`、`linklocal`、`uniquelocal`，預設 `loopback`。不接受 `true` 或 `/0`。
  - 前端的 `/api` 代理會把連到它的位址接在 `X-Forwarded-For` 尾端。前端與後端在同一台機器時用預設值即可；不同機器時填前端伺服器的位址。
  - 前端前面還有反向代理（例如 nginx）時，該代理**必須**附加或覆寫 `X-Forwarded-For`（nginx：`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`），否則訪客自填的值會原樣通過、可藉此繞過限流；代理不在本機時，它的位址也要加進 `TRUST_PROXY`。CDN 同理。
  - 清單只放自己的代理。範圍開太大（例如整個內網），範圍內的任何機器都能冒充任意 IP。
  - 前端代理拿不到連線位址時（`nuxt dev`，或以 Unix socket 監聽）不轉送這個標頭，所有人共用同一個額度。
- 本程式的紀錄不記任何 `/admin` 網址的查詢字串。
- callback 的網址帶 OAuth `code`，代理的存取紀錄也要略過它的查詢字串。
- 尚未完成的登入狀態存在記憶體，只支援單一伺服器程序。

**資料庫角色**：`DATABASE_URL`（公開端點）與 `ADMIN_DATABASE_URL`（後台）用兩個不同的角色，都不是資料表擁有者。以擁有者執行一次（角色名稱與密碼自訂，密碼不進版控）：

```sql
CREATE ROLE tcg_public LOGIN;
CREATE ROLE tcg_admin LOGIN;

GRANT SELECT ON games, sets, card_prints, card_names, card_aliases, public_card_images,
  platforms, sales, exchange_rates TO tcg_public;

GRANT SELECT ON games, sets, card_prints, card_names, card_aliases, public_card_images, platforms TO tcg_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales TO tcg_admin;
-- 卡片目錄（後台的新增、修改、刪除與卡片 CSV）
GRANT INSERT, UPDATE ON sets TO tcg_admin;
GRANT INSERT, UPDATE, DELETE ON card_prints, card_names TO tcg_admin;
GRANT INSERT, DELETE ON card_aliases TO tcg_admin;
GRANT SELECT, INSERT, UPDATE ON import_batches, review_queue TO tcg_admin;
GRANT SELECT, INSERT, DELETE ON admin_sessions TO tcg_admin;
GRANT INSERT ON admin_audit_log TO tcg_admin;
GRANT SELECT, INSERT, UPDATE ON exchange_rates TO tcg_admin;  -- 匯率更新
```

**修改與刪除成交功能之前建立的資料庫**：以資料表擁有者補上授權，結構沒有改。

```sql
GRANT UPDATE, DELETE ON sales TO tcg_admin;
```

**貼上頁面內容功能之前建立的資料庫**（開發用）：以資料表擁有者執行一次。`schema.sql` 只用於空資料庫。角色不需要新的授權。

```sql
ALTER TABLE sales        ADD COLUMN IF NOT EXISTS sold_on_approx boolean NOT NULL DEFAULT false;
ALTER TABLE review_queue ADD COLUMN IF NOT EXISTS sold_on_approx boolean NOT NULL DEFAULT false;
ALTER TABLE import_batches DROP CONSTRAINT import_batches_source_check,
  ADD CONSTRAINT import_batches_source_check CHECK (source IN ('manual', 'csv', 'adapter', 'paste'));
INSERT INTO platforms (id, name, homepage_url) VALUES
  ('mercari', 'メルカリ', 'https://jp.mercari.com/'),
  ('yahoo_auction', 'Yahoo!オークション', 'https://auctions.yahoo.co.jp/'),
  ('snkrdunk', 'SNKRDUNK', 'https://snkrdunk.com/')
ON CONFLICT (id) DO NOTHING;
```

**期別改為跟著卡片、加入 Yahoo!フリマ 之前建立的資料庫**（開發用）：以資料表擁有者執行一次。角色不需要新的授權。

```sql
BEGIN;
ALTER TABLE card_prints ADD COLUMN era smallint;
UPDATE card_prints c SET era = s.era FROM sets s WHERE s.id = c.set_id;
ALTER TABLE card_prints DROP CONSTRAINT card_prints_yugioh_shape,
  ADD CONSTRAINT card_prints_yugioh_shape CHECK (
    game <> 'yugioh'
    OR (era IS NOT NULL AND era BETWEEN 2 AND 7
        AND rarity IN ('relief', 'holographic') AND card_number ~ '^[A-Z0-9]{2,6}-(JP)?[A-Z]?[0-9]{2,3}$'));
CREATE INDEX card_prints_game_era_idx ON card_prints (game, era);
ALTER TABLE sets DROP COLUMN era;  -- 連同 sets_era_scope 與 sets_game_era_idx
INSERT INTO platforms (id, name, homepage_url) VALUES
  ('yahoo_fleamarket', 'Yahoo!フリマ', 'https://paypayfleamarket.yahoo.co.jp/')
ON CONFLICT (id) DO NOTHING;
COMMIT;
```

`platforms` 內建 `mercari`、`yahoo_auction`、`yahoo_fleamarket`、`snkrdunk` 四筆（貼上功能認得的網站）。`sales` 與 `review_queue` 的 `sold_on_approx` 表示成交日是約略值，公開頁在日期前寫「約」。

公開角色讀不到 `card_images`、工作階段、紀錄與待審清單。後台角色不能修改或刪除稽核紀錄，也讀不到 `card_images`。刪除卡片時，`card_names`、`card_aliases`、`card_images` 的列由外鍵連帶刪除，不需要另外授權。

**CSV 上限**：5 MB（`src/admin/imports.ts` 的 `MAX_CSV_BYTES`）。商品編號最長 200 字、網址 2000 字、標題與備註 1000 字（手動輸入）。

## 搜尋

`searchKey()` 統一全半形、大小寫、平假名片假名，並去掉空白、中點與連字號。長音「ー」保留，只有夾在英數之間時視為連字號。繁簡或日文漢字的差異（龍、竜）不自動轉換，請建成俗稱。

### 建議做法：在記憶體內搜尋
啟動時與目錄異動後，讀出全部卡片、卡名、俗稱與近 180 天筆數，用 `buildSearchIndex()` 建索引；列表的關鍵字用搜尋結果的 id 帶入 `WHERE id = ANY($1)`。收錄範圍有限，這樣只有一套比對與排序規則。
合成資料 2,000 張卡在開發環境實測：建索引約 0.3 秒，暖機後每次搜尋約 1 毫秒。實際卡片數尚未統計。

### 日後目錄變大：`pg_trgm`
以下已在 PostgreSQL 16 驗證，**尚未放進 `schema.sql`**。`search_key` 由程式以 `searchKey()` 寫入。

```sql
CREATE EXTENSION pg_trgm;
ALTER TABLE card_names   ADD COLUMN search_key text NOT NULL;
ALTER TABLE card_aliases ADD COLUMN search_key text NOT NULL;
CREATE INDEX card_names_trgm_idx   ON card_names   USING gin (search_key gin_trgm_ops);
CREATE INDEX card_aliases_trgm_idx ON card_aliases USING gin (search_key gin_trgm_ops);

-- $1 是 searchKey(關鍵字)。只取候選卡片，排序仍交給 searchCards()。
WITH pattern AS (
  SELECT '%' || regexp_replace($1, '([\\%_])', '\\\1', 'g') || '%' AS p
)
SELECT card_print_id FROM card_names, pattern WHERE search_key LIKE p
UNION
SELECT card_print_id FROM card_aliases, pattern WHERE search_key LIKE p
UNION
SELECT id FROM card_prints, pattern
WHERE card_number_key LIKE p OR regexp_replace(card_number, '-(JP)?', '') LIKE p;
```

實測（每張卡 4 列；10 萬張卡為 40 萬列）：

| 關鍵字 | 2,000 張 | 10 萬張 |
|---|---|---|
| 1 至 2 個中文字 | 循序掃描，約 1 ms | 循序掃描，約 45 至 50 ms |
| 3 個字以上 | 用索引，1 ms 以內 | 用索引，0.3 至 53 ms，看符合筆數 |

- 三字元索引對 1 至 2 個字的關鍵字沒有幫助，而中文常用 1 至 2 個字，所以現階段加了也沒有好處。
- 資料庫的 `LC_CTYPE` 不可為 `C`：此時 `pg_trgm` 會忽略所有中日文，查詢結果仍正確，但中日文用不到索引。`C.UTF-8` 正常。

## 列表網址

參數與規則見 `../docs/API.md` 的 `GET /cards`。`parseListQuery()` 不會丟出例外，略過的值列在 `dropped`。`serializeListQuery()` 產生唯一的標準寫法，再解析會得到相同內容。

`selectCards()` 的順序：先篩選（價格以所有可能的欄位判斷），再去掉篩選結果中沒有成交的低分欄，最後依留下的欄位排序。低分欄若沒有成交，也不可能讓任何卡通過價格篩選，所以先後不影響結果。

## 匯率

- 換算用 `Math.round(日圓 × 匯率)`，結果是約略值。
- `findRate()` 取指定日期當天或之前最新的一筆，並回傳已過幾天。`source` 為 `demo` 的匯率視為示範資料，真實站台不使用。
- 匯率日期是來源更新時間換成的東京日期。
- `parseRatePayload()` 檢查 `https://open.er-api.com/v6/latest/JPY` 的回應。新台幣或美元任一不是正數就整份拒絕，呼叫端沿用上一次的匯率。
- **未驗證**：開發環境不能連外，欄位（`result`、`base_code`、`time_last_update_unix`、`rates`）憑記憶填寫，沒有對過真實回應。接上之前請先存一份實際回應來比對。
- 資料庫驅動程式通常把 `numeric` 讀成字串，傳入前要轉成數字。
