# TCG Radar API 契約（v1 草案）

給前端與後端共用的約定。標「核心已有」的規則已在 `backend/src/core/` 實作並測試。
規格以 `SPEC.md` 為準，畫面規則見 `design/DESIGN.md`。

## 共通約定

- 前綴 `/api/v1`，JSON、UTF-8，欄位用 camelCase。
- `id` 一律是字串。日期是 `YYYY-MM-DD`，以 Asia/Tokyo 計；時間點是 ISO 8601 UTC。
- 金額一律是整數日圓。API 不回傳換算值，前端用 `/rates` 的匯率算 `Math.round(日圓 × 匯率)`，並標「約」。
- 名稱三語系都回傳，API 不看語系：`{"zh-TW": "…", "ja": "…", "en": "…"}`，沒有的語系為 `null`。
- 分數代號：`PSA-10`、`PSA-8.5`、`ARS-10plus`。`+` 在網址會被讀成空白，所以不接受 `ARS-10+`。
- 沒有資料是 `null` 或空陣列，不是錯誤。

### 示範資料
**規則：一個站台只用一種資料，示範與真實成交永遠不進同一個統計。**

- 伺服器以環境變數 `DATASET=demo|real` 啟動，沒設就拒絕啟動。正式站只能是 `real`。
- 查詢成交時，SQL 一律帶 `is_demo = (DATASET = 'demo')`，包含筆數、排序、價格篩選與排行。
- 核心已有：輸入同時含兩種資料時，`stats.ts`、`rankings.ts` 丟出 `MixedDatasetError`（回 500），不會默默算出混合結果。
- 公開端點的回應都有 `meta.isDemo`。為 `true` 時前端顯示 DemoBanner 與各區塊的「示範資料」標籤。
- 每筆成交、統計、匯率另有自己的 `isDemo` 或 `includesDemo`。
- 不提供讓訪客切換資料的參數。

### 回應外層
```json
{ "meta": { "isDemo": true, "today": "2026-12-25" }, "data": {} }
```
`today` 是伺服器的東京日期，前端的期間起訖以它為準。以下各節的 JSON 都是 `data` 的內容。

### 錯誤
```json
{ "error": { "code": "INVALID_PARAMETER", "message": "period must be one of 7, 30, 90, 180, all", "details": [] } }
```
前端依 `code` 顯示自己的文案，`message` 只供除錯。

| HTTP | code | 時機 |
|---|---|---|
| 400 | `INVALID_PARAMETER` | 參數不合法。列表的篩選參數例外，見下 |
| 401 | `UNAUTHENTICATED` | 後台端點未登入 |
| 403 | `FORBIDDEN` | 已登入但沒有權限 |
| 404 | `CARD_NOT_FOUND`、`NOT_FOUND` | 沒有這張卡；沒有這個端點或項目 |
| 409 | `DUPLICATE_LISTING`、`ALREADY_RESOLVED` | 同平台同商品編號已存在（成交或待審）；待審項目已處理過 |
| 413 | `FILE_TOO_LARGE` | CSV 超過 5 MB |
| 422 | `VALIDATION_FAILED` | 欄位內容不合法，`details` 列出每一項 |
| 429 | `TOO_MANY_REQUESTS` | 請求過於頻繁。登入的兩個端點改為 302，見「後台端點」 |
| 500 | `INTERNAL` | 不外洩細節 |

## 共用型別

### CardSummary
```json
{
  "id": "12",
  "cardNumber": "TDGS-JP040",
  "series": 6,
  "rarity": "holographic",
  "names": { "zh-TW": "星塵龍", "ja": "スターダスト・ドラゴン", "en": "Stardust Dragon" },
  "plateGlyph": "星",
  "image": null
}
```
- `rarity`：`relief`（浮雕／Ultimate Rare）或 `holographic`（雷射／Ghost Rare）。有圖時仍要顯示。
- `plateGlyph`：後台指定的字，沒指定時為繁中卡名第一個字。兩者都沒有時為 `null`。
- `image`：`{ "url", "source", "sourceUrl" }` 或 `null`（改顯示稀有度牌）。`sourceUrl` 可為 `null`。
  只來自 `public_card_images` view，也就是授權狀態「已確認」的圖。未確認的圖檔本身也不可放在能公開存取的位置，否則知道路徑就看得到。

### Sale
```json
{
  "id": "981",
  "cardId": "12",
  "grade": "PSA-10",
  "priceJpy": 198000,
  "soldOn": "2026-12-23",
  "soldOnApprox": false,
  "platform": { "id": "demo_market", "name": "Demo" },
  "url": "https://example.com/1",
  "linkStatus": "alive",
  "isDemo": true
}
```
`linkStatus`：`unknown`、`alive`、`dead`。`dead` 時顯示「原連結已失效」，紀錄保留。

### GradeStats
核心已有（`stats.ts`），定義見 `backend/README.md`。API 把 `gradingCompany`、`grade` 合成代號，其餘欄位照舊：
```json
{
  "grade": "PSA-10",
  "period": 180, "from": "2026-06-29", "to": "2026-12-25",
  "count": 14, "lowSample": false,
  "latest": { "saleId": "981", "priceJpy": 198000, "soldOn": "2026-12-23", "soldOnApprox": false },
  "medianJpy": 174000, "meanJpy": 189643, "minJpy": 155000, "maxJpy": 395000,
  "outlierStatus": "evaluated", "outlierSaleIds": ["960"], "meanExcludingOutliersJpy": 173846,
  "change": { "available": true, "pct": 10.5, "previousMedianJpy": 157500, "previousCount": 9 },
  "includesDemo": true
}
```
- `period: "all"` 時 `from` 為 `null`。
- 沒有漲跌時：`{ "available": false, "reason": "low_sample" | "previous_low_sample" | "no_previous_period", "previousCount": 2 }`。
- `lowSample` 在 0 筆時也是 `true`；「樣本少」標籤只在 1 至 2 筆時顯示，0 筆是「無成交」。

## 公開端點

### `GET /home`
```json
{
  "recentSales": [{ "card": "CardSummary", "sale": "Sale" }],
  "movers": {
    "period": 30,
    "up": [{ "card": "CardSummary", "stats": "GradeStats" }],
    "down": []
  },
  "mostTraded": { "period": 30, "items": [{ "card": "CardSummary", "count": 14, "lastSoldOn": "2026-12-23" }] }
}
```
- `recentSales`：最多 10 筆，成交日新到舊，同日 id 大的在前。
- `movers`：核心已有。漲跌各最多 3 筆，以「卡 × 公司 × 分數」為單位，近 30 天中位數對比前 30 天。任一期少於 3 筆的不列入，0% 不列入。同幅度依本期筆數、卡片 id、公司（PSA 先）、分數高低。
- `mostTraded`：核心已有。最多 5 筆，近 30 天所有分數合計**筆數**，不合併價格。同數時最近成交日較新者先，再依卡片 id。

### `GET /cards`
參數與頁面網址 `/cards?…` 完全相同，前端可把查詢字串原樣轉送。核心已有（`list-query.ts`）。

| 參數 | 值 | 預設 |
|---|---|---|
| `q` | 關鍵字，最長 100 字 | 無 |
| `series` | `2` 至 `7`，逗號分隔 | 全部 |
| `rarity` | `relief`、`holographic`，逗號分隔 | 全部 |
| `company` | `PSA` 或 `ARS` | 全部 |
| `grade` | 分數代號，逗號分隔，任一符合即列出 | 無 |
| `min`、`max` | 正整數日圓，含邊界 | 無 |
| `sort` | `recent`、`price-desc`、`price-asc`、`count` | `recent` |
| `page` | 從 1 起，每頁 24 張 | `1` |

- 標準寫法：依上表順序，空值與預設值不寫，多選值由小到大，分數為 PSA 先、高到低。
- 「7.5 以下」「7 以下」沒有專用代號，網址逐一列出該範圍的分數。按鈕與分數的對照是 `GRADE_BUTTONS`。
- 不合法的值**略過並回報**，不回 400。`reason`：`INVALID_VALUE`、`MALFORMED_ENCODING`、`TOO_LONG`、`REPEATED`、`OTHER_COMPANY`（分數屬於 `company` 排除的公司）、`MIN_ABOVE_MAX`（兩個都略過）。不認得的參數直接忽略。

```json
{
  "total": 8, "page": 1, "pageSize": 24, "pageCount": 1,
  "sort": "recent",
  "columns": ["PSA-10", "ARS-10plus", "ARS-10"],
  "items": [{
    "card": "CardSummary",
    "cells": [
      { "grade": "PSA-10", "latest": { "saleId": "981", "priceJpy": 198000, "soldOn": "2026-12-23", "soldOnApprox": false }, "count180": 14, "lowSample": false },
      { "grade": "ARS-10plus", "latest": null, "count180": 0, "lowSample": true }
    ],
    "count180": 56
  }],
  "droppedParams": [{ "param": "series", "value": "9", "reason": "INVALID_VALUE" }],
  "suggestedQuery": null
}
```
- `columns`：所選分數；沒選時為 PSA 10、ARS 10+、ARS 10 中符合 `company` 的。PSA 7.5 以下與 ARS 7 以下的分數，只有在整個篩選結果（不只這一頁）中有成交時才成為欄位。每列的 `cells` 與 `columns` 同順序同數量。
- `cells[].latest` 是該分數最近一次成交，不限期間。`count180` 是近 180 天筆數；列上的 `count180` 是所有公司與分數合計。
- 列出哪些卡：
  - 有 `grade`：任一所選分數有成交。
  - 只有 `company`：該公司有成交。
  - 都沒有：也包含沒有成交的卡。
  - 有 `min` 或 `max`：上述之外，任一**欄位**的 `latest` 落在範圍內。沒選分數時以預設欄位判斷（提案，`DESIGN.md` 未定義）。
- 排序。沒有值的排最後，同值時從未成交的卡排在後面，再依卡號、稀有度（浮雕先）、id：
  - `recent`：欄位中最新的成交日，新到舊。
  - `price-desc`、`price-asc`：第一個欄位的 `latest`。
  - `count`：列上的 `count180`，多到少。
- 有 `q` 時仍依 `sort` 排序，不依相符程度。
- `page` 超過最後一頁：`items` 為空，`total` 與 `pageCount` 照實回傳。沒有結果時 `pageCount` 為 0。
- `suggestedQuery`：沒有結果且關鍵字能拆出分數時，去掉分數的關鍵字，否則 `null`。核心已有。

### `GET /cards/count`
參數與 `GET /cards` 相同，只回 `{ "total": 8 }`。給手機篩選面板的「看 n 張結果」。

### `GET /cards/{id}`
```json
{
  "card": "CardSummary",
  "otherRarities": [{ "id": "13", "rarity": "relief" }],
  "hasSales": true
}
```
`otherRarities`：同卡號、本站有收錄的另一種稀有度。空陣列時不顯示切換。`hasSales` 為 `false` 時不顯示分數表、走勢與紀錄。
找不到，或 `id` 不是正整數：404 `CARD_NOT_FOUND`。

### `GET /cards/{id}/stats?period=180`
`period`：`7`、`30`、`90`、`180`（預設）、`all`。
```json
{ "period": 180, "grades": [{ "stats": "GradeStats", "lastSale": { "saleId": "700", "priceJpy": 39000, "soldOn": "2026-04-02", "soldOnApprox": false } }] }
```
列出至少有一筆成交（不限期間）的分數，PSA 先、高到低。`lastSale` 不限期間，用於「近 180 天無成交，上次…」。預設選取哪一格由前端依 `DESIGN.md` 決定。

### `GET /cards/{id}/sales`
| 參數 | 值 |
|---|---|
| `grade` | 必填，一個分數代號 |
| `period` | 同上，預設 `180` |
| `limit` | 1 至 50，預設 20。詳情頁第一次桌機 8、手機 6，之後 20 |
| `cursor` | 上一頁的 `nextCursor`，內容不透明 |

```json
{ "total": 14, "items": [{ "sale": "Sale", "outlier": "high" }], "nextCursor": "…" }
```
- 成交日新到舊，同日 id 大的在前。`total` 是期間內總筆數。沒有下一頁時 `nextCursor` 為 `null`。
- `cursor` 記錄最後一筆的日期與 id，中途新增成交時不會重複或漏列。改了 `grade` 或 `period` 就從頭開始；格式錯誤回 400。
- `outlier`：`high`、`low` 或 `null`。以整個期間判定，不是以這一頁：`outlierSaleIds` 內的成交，高於中位數為 `high`，低於為 `low`。

### `GET /cards/{id}/chart?grade=PSA-10&compare=ARS-10&period=180`
```json
{
  "from": "2026-06-29", "to": "2026-12-25", "lineUnit": "month",
  "series": [{
    "grade": "PSA-10",
    "points": [{ "saleId": "981", "soldOn": "2026-12-23", "soldOnApprox": false, "priceJpy": 198000, "platform": { "id": "demo_market", "name": "Demo" }, "outlier": null }],
    "line": [{ "on": "2026-12-13", "medianJpy": 190000 }]
  }]
}
```
`compare` 可省略，須為另一家公司。`points` 含期間內全部成交，舊到新。`line` 規則見 `DESIGN.md`「走勢圖」；只畫點時為空陣列。
- `lineUnit`：`month`、`quarter`，7 與 30 天為 `null`。兩條線一律用同一單位：「全部」期間從所有序列最早一筆成交的月份算到今天，超過 24 個日曆月就都改每季。
- `from` 在「全部」期間為所有序列最早一筆成交的日期；沒有任何成交時為 `null`。

### `GET /search/suggestions?q=開闢`
```json
{
  "total": 1,
  "items": [{
    "card": "CardSummary",
    "matches": [
      { "field": "alias", "locale": null, "text": "開闢", "kind": "exact", "ranges": [[0, 2]] },
      { "field": "name", "locale": "zh-TW", "text": "混沌戰士 －開闢的使者－", "kind": "substring", "ranges": [[6, 8]] }
    ]
  }]
}
```
- 核心已有（`search.ts`）。`items` 最多 6 張；`total` 是全部相符張數。
- 忽略全半形、大小寫、平假名片假名、空白、中點與連字號。卡號有沒有寫 `JP` 都找得到；寫了 `JP` 只找有 `JP` 的卡號。
- 順序：卡號完全相符、卡名或俗稱完全相符、開頭相符、其他；同級依近 180 天筆數、卡號、稀有度、id。
- `matches` 是所有相符的欄位，最相符的在前。`field` 為 `cardNumber`、`name`、`alias`。第一項是 `alias` 時顯示「俗稱「開闢」」。
- `ranges` 是要加底線的 `[起, 迄)`，可直接用於 JavaScript 的 `slice`，可能不只一段。用文字節點組合，不要把 `text` 當 HTML 插入。
- 關鍵字太短（英數未滿 2 字、中日文未滿 1 字）時回空清單，不是錯誤。

### `GET /rates`
```json
{
  "base": "JPY",
  "rates": {
    "TWD": { "rate": 0.2, "date": "2026-12-24", "ageDays": 1, "isDemo": true },
    "USD": { "rate": 0.0065, "date": "2026-12-24", "ageDays": 1, "isDemo": true }
  },
  "attribution": { "text": "Rates By Exchange Rate API", "url": "https://www.exchangerate-api.com" }
}
```
- 核心已有（`currency.ts`）。取今天以前最新的一筆；更新失敗時自然沿用上一筆，`ageDays` 說明已過幾天。
- 某幣別沒有匯率時為 `null`，前端只顯示日圓。
- 顯示換算值的頁面要附 `attribution` 連結。文字與網址憑記憶填寫，**上線前須對照該服務的現行條款**。
- `DATASET=real` 時不使用示範匯率。

## 後台端點

### 登入（GitHub 帳號，單一管理者）
以下端點全部需要驗證，未完成前不可對外開放。實作至少要符合：
- 只有站主指定的人能用，沒有公開註冊。所有 `/admin` 路徑預設拒絕。
- 全程 HTTPS；密碼或權杖不進網址、紀錄檔與版控；能登出並撤銷。
- 用 cookie 時要防 CSRF；登入嘗試要限流。
- 留下誰在何時做了哪個寫入動作。

已定案：GitHub OAuth 登入，後端比對 GitHub 的數字使用者 ID（不用可改名的帳號名稱），不在 `ADMIN_GITHUB_ID` 內一律回 `403`。`ADMIN_GITHUB_ID` 未設定時拒絕所有人。OAuth 金鑰只放環境變數。

| 端點 | 作用 |
|---|---|
| `GET /admin/auth/login` | 302 到 GitHub，帶一次性的 `state`。後台未設定 OAuth 時回 403 |
| `GET /admin/auth/callback` | GitHub 導回。成功時建立工作階段並 302 到 `/admin`；失敗時 302 到 `/admin/login?error=forbidden`、`expired` 或 `failed`，網址不帶其他資訊 |
| `GET /admin/me` | `{ "githubId": "1", "login": "name", "csrfToken": "…" }`，未登入回 401 |
| `POST /admin/auth/logout` | 撤銷工作階段，204 |

- `login` 與 `callback` 依來源 IP 限流（各每分鐘 10 次）。超過時不回 JSON，而是 302 到 `/admin/login?error=busy`。`/admin/login` 的 `error` 共有 `forbidden`、`expired`、`failed`、`busy`。來源 IP 的判定見 `backend/README.md`「部署注意」。
- 工作階段是隨機權杖，放在 `HttpOnly`、`SameSite=Lax` 的 cookie（HTTPS 時加 `Secure`），資料庫只存雜湊值，7 天到期。不保存 GitHub 的 access token。
- 每次請求都重新比對 `ADMIN_GITHUB_ID`，改了環境變數舊的工作階段就失效。
- 所有寫入要帶標頭 `X-CSRF-Token`，值取自 `/admin/me`；`Origin` 與 `PUBLIC_ORIGIN` 不同時拒絕。兩者都回 403。
- 寫入動作記在 `admin_audit_log`：時間、GitHub ID、動作、對象。與寫入同一個交易。卡片的對象寫出卡號與稀有度，刪除後仍查得出是哪張；改了卡號或稀有度時寫出前後兩者。
- 後台回應一律 `Cache-Control: no-store`。

後台回應與公開端點用同一個外層。`meta.isDemo` 是站台的資料種類，不代表清單內每一項。

### `GET /admin/platforms`
`{ "items": [{ "id": "demo_market", "name": "Demo", "isActive": true }] }`，給手動新增的平台選單。選卡片用 `GET /search/suggestions`。

### 寫入的共通規則
- `isDemo` 必填，沒有預設值。同一批匯入只能是一種。
- 同平台同商品編號只能有一筆成交，不分示範或真實。
- 後台清單可用 `isDemo=true|false` 篩選，每一項都帶 `isDemo`。

### `POST /admin/sales`：手動新增
```json
{
  "cardId": "12", "grade": "PSA-10",
  "soldOn": "2026-12-23", "priceJpy": 198000,
  "platformId": "demo_market", "listingId": "x123", "url": "https://example.com/1",
  "title": null, "isDemo": true
}
```
201 回傳 `Sale`。422 的 `details` 每項為 `{ "field", "code", "value" }`，`code` 沿用 CSV 的列錯誤代碼，另有 `UNKNOWN_CARD`。重複時 409 `DUPLICATE_LISTING`：已有成交時 `details` 為 `[{ "field": "listingId", "code": "DUPLICATE_LISTING", "value": "x123", "saleId": "981" }]`；沒有成交但同商品編號正在待審（`pending`）時為 `[{ "reviewId": "31" }]`，要先核准或略過那一筆。

### `GET /admin/sales`：成交清單
篩選都可省略：`q`（最長 200 字；卡名、俗稱、卡號、標題、商品編號的一部分，或完整網址、`#成交編號`）、`cardId`、`platform`、`link`（`unknown`、`alive`、`dead`）、`isDemo`、`page`（從 1 起，每頁 50）。依成交日、編號由新到舊。值不合格式回 400 `INVALID_PARAMETER`。

回 `{ "total", "page", "pageSize", "pageCount", "items": [AdminSale] }`。`AdminSale` 是 `Sale` 加上 `card`（`CardSummary`）、`listingId`、`title`、`importId`、`linkCheckedAt`、`createdAt`、`version`。

### `GET /admin/sales/{id}`、`PUT /admin/sales/{id}`
`GET` 回 `AdminSale`，沒有時 404 `SALE_NOT_FOUND`。`PUT` 整筆取代：欄位與手動新增相同但沒有 `isDemo`（示範與真實不能互換），另外必填 `soldOnApprox`、`title`（可為 `null`）、`linkStatus`、`version`。
- 200 回傳新的 `AdminSale`。內容沒有不同時不寫入，也不留稽核。
- `version` 取自讀到的那一筆；之後被改過時 409 `SALE_CHANGED`，`details` 為 `[{ "sale": AdminSale }]`，是目前的內容。
- 已停用的平台可以保留，不能改成它。
- 商品編號重複時 409 `DUPLICATE_LISTING`，`details` 與手動新增相同。
- 改連結狀態時，`linkCheckedAt` 記為當下；改成 `unknown` 時清空。

### `DELETE /admin/sales/{id}?version=`
204。`version` 規則同上。刪除後，這個平台與商品編號在待審留一筆 `dismissed`（`reasons` 含 `DELETED_BY_OWNER`），再貼到同一筆時算已略過；仍可用 `POST /admin/sales` 手動新增。

### `POST /admin/imports`：CSV 匯入
`multipart/form-data`：`file`（UTF-8 CSV）、`isDemo`、`dryRun`（`true` 時只檢查不寫入，預設 `false`）。欄位名稱見 `backend/README.md`。不認得的欄位、重複的欄位、被截斷的值（超過 100 bytes）或不是純文字的值一律 422，什麼都不寫入，`details` 的 `code` 為 `UNKNOWN_FIELD`、`DUPLICATE_FIELD`、`TRUNCATED_VALUE`、`INVALID_VALUE`。
```json
{
  "id": "5", "source": "csv", "fileName": "sales.csv", "isDemo": true, "dryRun": false, "status": "completed",
  "totalRows": 20, "acceptedRows": 15, "reviewRows": 3, "rejectedRows": 1, "errorRows": 1,
  "rowErrors": [{ "line": 7, "endLine": 7, "code": "INVALID_PRICE", "column": "price", "value": "abc" }],
  "ignoredColumns": [],
  "createdAt": "2026-12-25T03:00:00Z"
}
```
- `rowErrors` 最多前 1000 筆（依行號）；`errorRows` 仍是出錯列的實際數量。`value` 最長 200 字。檔案層級的 422 `details` 與 `ignoredColumns` 同樣最多 1000 項。
- 所有欄位都是空白的列（例如試算表尾端的 `,,,,,`）當作空白列：不算 `totalRows`，也不報錯。
- `totalRows` 等於後四項相加。`dryRun` 時 `id` 為 `null`。
- 每一列的去向：有完整卡片欄位就直接對目錄；只有標題就交給 `parseTitle`。`accepted` 寫入成交；`needs_review` 與 `rejected` 進待審清單；格式錯誤只列在 `rowErrors`。
- 商品編號已存在（檔案內、成交紀錄或待處理的待審項目）為 `DUPLICATE_LISTING`；有卡片欄位但目錄沒有這張卡為 `UNKNOWN_CARD`。
- 檔案本身不能讀（空檔、缺欄位、表頭錯誤、表頭不是 UTF-8 時的 `INVALID_ENCODING`）：422，`details` 為 `{ "line", "code", "column" }`，什麼都不寫入。
- 一次匯入在同一個交易內完成。停用的平台視為 `UNKNOWN_PLATFORM`。

### `GET /admin/imports?isDemo=&limit=&cursor=`、`GET /admin/imports/{id}`
清單新到舊，回 `{ "items", "nextCursor" }`，不含 `rowErrors`；單筆與上面的回應相同。

### `GET /admin/reviews`
參數：`status`（`pending` 預設、`approved`、`dismissed`）、`verdict`（`needs_review`、`rejected`）、`importId`、`isDemo`、`limit`、`cursor`。舊到新。
```json
{
  "total": 3,
  "items": [{
    "id": "31", "importId": "5", "isDemo": true, "status": "pending",
    "verdict": "needs_review", "reasons": ["RARITY_NOT_STATED"],
    "title": "PSA10 TDGS-JP040 スターダスト・ドラゴン",
    "platformId": "demo_market", "listingId": "x9", "url": "https://example.com/9",
    "priceJpy": 90000, "soldOn": "2026-12-18", "soldOnApprox": false,
    "parsed": { "gradingCompany": "PSA", "grade": "10", "cardNumber": "TDGS-JP040", "rarity": null, "cardPrintId": null },
    "candidates": ["CardSummary"],
    "saleId": null, "note": null, "createdAt": "2026-12-25T03:00:00Z", "resolvedAt": null
  }],
  "nextCursor": null
}
```
`reasons` 代碼見 `backend/src/core/types.ts`，另有後台的 `HELD_BY_OWNER`：貼上時標題可自動收錄，但站主選擇送審或略過。`candidates` 是卡號對到的卡片，供審核者選擇，不預選。

### `POST /admin/reviews/{id}/approve`
```json
{ "cardId": "12", "grade": "PSA-10", "note": null }
```
卡片與分數由審核者明確送出，不自動採用解析結果。成功 201 回傳 `Sale`，`isDemo` 沿用待審項目，不能更改。已處理過回 409 `ALREADY_RESOLVED`；商品編號已有成交回 409 `DUPLICATE_LISTING`。

### `POST /admin/reviews/{id}/dismiss`
`{ "note": "重複" }`，`note` 可省略。200 回傳更新後的項目，紀錄保留。

### 約略成交日
`soldOnApprox`（布林值）表示 `soldOn` 是約略日期。`Sale`、待審項目，以及統計的 `latest`、`lastSale`、列表的 `latest`、走勢圖的點都帶這個欄位；公開頁要在日期前寫「約」。手動新增可省略（預設 `false`）；CSV 沒有這個欄位，一律 `false`。統計照 `soldOn` 計算，不另外處理。

### `POST /admin/pastes/preview`：檢查貼上的成交
貼上的內容由瀏覽器解析（`backend/src/core/paste-listings.ts`），只送出讀到的成交，原始內容不離開瀏覽器。什麼都不寫入。
```json
{ "rows": [{ "platformId": "mercari", "listingId": "m123", "title": "…", "priceJpy": 198000, "soldOn": "2026-12-23", "soldOnApprox": false }] }
```
- 1 至 500 列；同平台同商品編號在一次請求內不可重複。`soldOn` 可為 `null`（還不知道日期），這時 `soldOnApprox` 為 `false`。`priceJpy` 可為 `null`（讀不到價格）。格式不合 422，`details` 每項為 `{ "row", "field", "code", "value" }`，`row` 從 0 起算。
- 不收網址：網址由平台與商品編號組成。只支援貼上功能認得的平台（`mercari`、`yahoo_auction`、`yahoo_fleamarket`、`snkrdunk`），其他回 422 `UNKNOWN_PLATFORM`。

```json
{
  "items": [{
    "state": "new", "existingId": null,
    "verdict": "needs_review", "reasons": ["CARD_NUMBER_NOT_FOUND"],
    "grade": "PSA-10", "cardId": null,
    "candidates": ["CardSummary"], "matchedBy": "name", "doubtful": false
  }]
}
```
順序與 `rows` 相同。
- `state`：`new`；`recorded`（已有成交，`existingId` 是成交 id）；`pending`、`dismissed`（在待審清單，`existingId` 是待審 id）。不是 `new` 的列其餘欄位照樣提供，但不能再收錄。
- `verdict`、`reasons` 來自 `parseTitle`，再加上卡名檢查：標題含目錄裡另一張卡的完整卡名時不算 `accepted`，改為 `needs_review` 加 `CARD_NAME_MISMATCH`（只有別張的卡名）或 `MULTIPLE_CARD_NAMES`（兩張以上的卡名）；標題有另一種稀有度的跡象（例如浮雕卡寫「ホロ」）時加 `RARITY_MISMATCH`。成交 CSV 匯入用同一個檢查。`accepted` 時 `cardId` 是確定的卡片；其他情況 `cardId` 一律是 `null`。
- `candidates` 是可能的卡片，可能性高的在前，最多 6 張。`matchedBy`：`number`（卡號對到）、`name`（標題含目錄裡的卡名或俗稱）、`null`（沒有候選）。`doubtful` 為 `true` 表示建議不可靠（卡名只是更長名稱的一部分、標題有另一種稀有度的跡象、含多個卡名、寫明是「マンガスタイル」等後來的復刻版），一定要逐筆選，不可整組勾選。

### `POST /admin/pastes`：收錄
```json
{
  "isDemo": false,
  "sales": [{ "platformId": "mercari", "listingId": "m123", "title": "…", "priceJpy": 198000, "soldOn": "2026-12-23", "soldOnApprox": true, "cardId": "12", "grade": "PSA-10" }],
  "reviews": [{ "platformId": "mercari", "listingId": "m124", "title": "…", "priceJpy": 5000, "soldOn": "2026-12-23", "soldOnApprox": true }],
  "dismissed": []
}
```
- `sales` 直接成為成交，卡片與分數由站主確認過。`reviews` 進待審清單。`dismissed` 直接記成已略過，之後再貼到同一筆就不會再出現。三者合計 1 至 500 列，三者之間也不可重複，`soldOn` 都必填。
- 同一個交易內完成，全部成功或全部不寫入。201 回傳與 `POST /admin/imports` 相同形狀的匯入紀錄，`source` 為 `paste`、`fileName` 為 `null`；`acceptedRows`、`reviewRows`、`rejectedRows` 依序是三者的列數。
- 422 的 `details` 每項為 `{ "list", "row", "field", "code", "value" }`，`list` 是 `sales`、`reviews`、`dismissed`。
- 有任何一筆在檢查之後已被收錄或處理：409 `DUPLICATE_LISTING`，`details` 為 `[{ "list", "row", "state", "existingId" }]`，重新檢查即可。

## 卡片目錄端點

規則同「登入」與「寫入的共通規則」的驗證、CSRF、稽核；卡片不分示範或真實，所以沒有 `isDemo`。
一張卡 = 卡號 × 稀有度。期別屬於卡片，不屬於卡號連字號前的系列代號（`setCode`）：BPT、SDX 等代號在下一期又用過。同卡號的兩種稀有度一定同期別。

```json
{
  "id": "12", "cardNumber": "TDGS-JP040", "setCode": "TDGS", "series": 6, "rarity": "relief",
  "names": { "zh-TW": "…", "ja": "…", "en": null },
  "aliases": ["…"],
  "plateGlyph": "星", "plateGlyphOverride": null,
  "otherRarities": "unknown",
  "image": null,
  "saleCount": 3,
  "version": "9f2c…"
}
```
以上稱為 `AdminCard`。
- `version` 是這張卡可編輯內容（含期別）的摘要，內容一變就不同；不含成交筆數。
- `plateGlyph` 是實際顯示的代表字；`plateGlyphOverride` 是站主指定的字，`null` 表示用繁中卡名第一個字。
- `otherRarities`：這個卡號有沒有印過別的稀有度（含本站不收錄的），`none`、`exist`、`unknown`。只有 `none` 時，沒寫稀有度的標題才會自動收錄（`SPEC.md`「標題解析」）。
- 同卡號的另一種稀有度已在目錄時一定是 `exist`：新增第二種時兩張都改成 `exist`，送 `unknown` 也記成 `exist`；送 `none` 和目錄矛盾，回 422 `OTHER_RARITY_EXISTS`。
- 有寫與沒寫 `JP` 的同號（`DEMO-JP001`、`DEMO-001`）視為同一個卡號，不能並存。
- `saleCount` 含示範與真實。

### `GET /admin/cards`
參數：`q`（規則同公開搜尋）、`series`、`rarity`、`missing`（`zh-TW`、`ja`、`en`、`otherRarities`，找出缺資料的卡；後三者可用逗號給多個值，`missing` 多值是同時缺）、`page`（每頁 50）。依卡號、稀有度排序；有 `q` 時依搜尋排序。
`{ "total", "page", "pageSize", "pageCount", "items": ["AdminCard"] }`

### `GET /admin/cards/{id}`
`AdminCard`。沒有這張卡回 404 `CARD_NOT_FOUND`。

### `POST /admin/cards`、`PUT /admin/cards/{id}`
```json
{
  "cardNumber": "TDGS-JP040", "series": 6, "rarity": "relief",
  "names": { "zh-TW": "…", "ja": "…", "en": null },
  "aliases": [], "plateGlyphOverride": null, "otherRarities": "unknown",
  "version": "9f2c…",
  "confirm": []
}
```
- 整張取代，每欄都要送。201／200 回傳 `AdminCard`。
- `version` 只有 `PUT` 要送，是載入時拿到的值。卡片在那之後被改過就回 409 `CARD_CHANGED`，`details` 為 `[{ "card": "AdminCard（目前內容）" }]`，什麼都不寫入。
- 三個語系至少要有一個卡名。卡號接受全形、小寫，存成標準寫法；沒寫 `JP` 的卡號照原樣保存（早期卡號本來就沒有）。
- 422 的 `details` 每項為 `{ "field", "code", "value" }`。`field` 是 `cardNumber`、`series`、`rarity`、`names.zh-TW`、`names.ja`、`names.en`、`aliases`、`plateGlyphOverride`、`otherRarities`、`version`、`confirm`；`code` 是 `MISSING_VALUE`、`MISSING_NAME`、`INVALID_CARD_NUMBER`、`INVALID_SERIES`、`INVALID_RARITY`、`INVALID_GLYPH`、`INVALID_OTHER_RARITIES`、`OTHER_RARITY_EXISTS`、`INVALID_TEXT`（含控制字元或太長：卡名與俗稱 200 字，俗稱最多 20 個）、`INVALID_VALUE`。
- 卡號與稀有度已存在：409 `DUPLICATE_CARD`，`details` 為 `[{ "cardId": "12" }]`。
- 會影響其他資料的修改要再確認一次：409 `CONFIRMATION_REQUIRED`，什麼都不寫入。把 `details` 原樣放進 `confirm` 重送才會執行；內容和當下的情況不同（例如張數變了）就再回一次 409。
  - `CHANGES_TWIN_SERIES`：`{ "code", "cardNumber", "rarity", "fromSeries", "toSeries" }`，同卡號的另一種稀有度會一起改期別。
  - `MOVES_SALES`：`{ "code", "saleCount" }`，改了卡號或稀有度，而這張卡已有成交。

### `DELETE /admin/cards/{id}`
204。已有成交的卡不能刪：409 `CARD_HAS_SALES`，`details` 為 `[{ "saleCount": 3 }]`。

### `POST /admin/cards/imports`：卡片 CSV
`multipart/form-data`：`file`（UTF-8 CSV，5 MB 內）、`dryRun`（規則同成交匯入）、`planHash`（真正匯入時必填，取自 `dryRun` 的回應）。欄位名稱見 `backend/README.md`。
```json
{
  "fileName": "cards.csv", "dryRun": true, "planHash": "51ab…",
  "totalRows": 20, "createdRows": 12, "updatedRows": 3, "unchangedRows": 4, "errorRows": 1,
  "changes": [{ "line": 5, "cardId": "12", "cardNumber": "TDGS-JP040", "rarity": "relief", "field": "names.en", "from": null, "to": "…" }],
  "rowErrors": [{ "line": 7, "endLine": 7, "code": "INVALID_SERIES", "column": "series", "value": "9" }],
  "ignoredColumns": []
}
```
- 一定要先檢查再匯入。`planHash` 是這份檔案對當時目錄會造成的全部變更的摘要（含被改掉的原內容）。匯入時算出來不同，代表目錄或檔案在檢查後變了：409 `PLAN_CHANGED`，什麼都不寫入，重新檢查即可。
- 卡號與稀有度已在目錄就更新，否則新增。**空白欄位表示不改**，匯入不會清除資料；要清除請用單張編輯。`aliases` 有填就整組取代。
- 期別可以不填：依序用這張卡原本的、同卡號另一種稀有度的、同系列代號其他卡的（只在它們都同期時）；都沒有就是列錯誤 `MISSING_VALUE`。和同卡號另一種稀有度不同時是列錯誤 `SERIES_CONFLICT`。
- `mixedSets`：`[{ "setCode": "BPT", "series": [3, 4] }]`，檔案提到的系列中，匯入後會有不同期別的。允許，但通常是填錯，畫面會提醒。
- 列錯誤代碼是上面的欄位代碼，加上成交匯入的 `COLUMN_COUNT_MISMATCH`、`INVALID_ENCODING`、`STRAY_QUOTE`、`UNTERMINATED_QUOTE`；`column` 用上面的 `field` 名稱。
- 新卡至少要有一個卡名。檔案內同卡號同稀有度重複是 `DUPLICATE_CARD`，第二列起算錯誤。
- `totalRows` 等於後四項相加。`changes` 只列更新既有卡片的欄位，最多 1000 筆；`rowErrors`、`ignoredColumns` 的上限與檔案層級錯誤同成交匯入。
- 同一個交易內完成，有錯誤的列略過，其他列照樣寫入。

## 尚未涵蓋
後台設定卡圖（含授權確認）的端點。資料欄位已備妥，等站主提供圖片時再定。
