# TCG Radar 後端

目前只有核心邏輯（純函式）與資料庫結構，尚無 API 伺服器。規格見 `../docs/SPEC.md`，API 契約見 `../docs/API.md`。

## 執行

需要 Node.js 22.18 以上，目前沒有任何 npm 相依。

```sh
npm test                 # 單元測試
npm run typecheck        # 檢查 src/，需要全域 tsc
npm run typecheck:test   # 連同測試一起檢查，需要 @types/node（尚未列入相依）
```

資料庫（請用空的資料庫；第二行只在拋棄式資料庫執行）：

```sh
psql -v ON_ERROR_STOP=1 -d <資料庫> -f db/schema.sql
psql -v ON_ERROR_STOP=1 -d <資料庫> -f db/schema.check.sql   # 驗證約束會擋下錯誤資料，需要能建立角色的帳號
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
| `import-csv.ts` | CSV 解析與逐列驗證 |
| `dataset.ts` | 示範與真實資料分開，混用時丟出錯誤 |
| `search.ts` | 卡片搜尋、排序、相符欄位與底線範圍 |
| `list-query.ts` | 列表網址的解析與產生、分數代號 |
| `rankings.ts` | 首頁漲跌與成交量排行 |
| `currency.ts` | 換算、選取匯率、驗證匯率來源的回應 |
| `ids.ts` | id 比較（資料庫 id 以字串傳遞，`10` 要排在 `9` 之後） |

卡片目錄的 `otherRarities` 表示同一卡號是否還有其他稀有度，包含本站不收錄的。
標題沒寫稀有度時，只有值為 `none` 才會自動通過，其餘進人工審核。

CSV 必填欄位：`sold_on`、`price_jpy`、`platform`、`listing_id`、`url`。
另外需要 `title`，或完整的 `card_number`、`rarity`、`grading_company`、`grade`。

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

## 卡圖

- `card_images` 每張卡最多一張圖，記錄儲存路徑、來源、來源網址、授權狀態與備註。授權狀態預設 `unknown`。
- 公開頁面只能讀 `public_card_images`，它只含 `confirmed` 的圖。部署時給公開 API 的資料庫角色這個 view 的 `SELECT`，不給 `card_images` 任何權限，程式寫錯也讀不到未確認的圖。後台用另一個角色。
- 換了檔案或來源，授權狀態自動回到 `unknown`，要用另一次 `UPDATE` 重新確認。
- 圖檔本身也要擋：未確認的檔案不可放在能公開存取的位置。
- 圖片由站主提供，程式不下載。

代表字存在 `card_prints.plate_glyph`，剛好一個字，可不填；讀取時用 `coalesce(plate_glyph, left(繁中卡名, 1))`。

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

## 匯率

- 換算用 `Math.round(日圓 × 匯率)`，結果是約略值。
- `findRate()` 取指定日期當天或之前最新的一筆，並回傳已過幾天。`source` 為 `demo` 的匯率視為示範資料，真實站台不使用。
- 匯率日期是來源更新時間換成的東京日期。
- `parseRatePayload()` 檢查 `https://open.er-api.com/v6/latest/JPY` 的回應。新台幣或美元任一不是正數就整份拒絕，呼叫端沿用上一次的匯率。
- **未驗證**：開發環境不能連外，欄位（`result`、`base_code`、`time_last_update_unix`、`rates`）憑記憶填寫，沒有對過真實回應。接上之前請先存一份實際回應來比對。
- 資料庫驅動程式通常把 `numeric` 讀成字串，傳入前要轉成數字。
