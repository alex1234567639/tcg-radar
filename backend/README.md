# TCG Radar 後端

目前只有核心邏輯（純函式）與資料庫結構，尚無 API 伺服器。規格見 `../docs/SPEC.md`。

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
psql -v ON_ERROR_STOP=1 -d <資料庫> -f db/schema.check.sql   # 驗證約束會擋下錯誤資料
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

卡片目錄的 `otherRarities` 表示同一卡號是否還有其他稀有度，包含本站不收錄的。
標題沒寫稀有度時，只有值為 `none` 才會自動通過，其餘進人工審核。

CSV 必填欄位：`sold_on`、`price_jpy`、`platform`、`listing_id`、`url`。
另外需要 `title`，或完整的 `card_number`、`rarity`、`grading_company`、`grade`。

## 統計定義

以「卡片 × 鑑定公司 × 分數」為一組，各組不混算。

- **期間**：N 天是指含今天在內的最近 N 個東京日曆日；前一期是緊接在前的 N 天。日期晚於今天的成交不計。
- **去重**：同平台同商品編號只計第一筆，在切分期間之前進行。
- **最近成交**：期間內日期最新的一筆；同日則取 id 較大者（只有日期，沒有時間）。
- **中位數、平均**：四捨五入到整數日圓。中位數包含異常價。
- **低樣本**：少於 3 筆時 `lowSample` 為真，仍輸出價格，但不輸出漲跌幅。
- **漲跌幅**：（本期中位數 − 前期中位數）÷ 前期中位數，取到小數一位。任一期少於 3 筆，或期間為「全部」時不輸出，並附原因。
- **異常價**：取價格的對數，與中位數的距離超過 `max(3.5 × MAD ÷ 0.6745, ln 1.5)` 即標示。
  MAD 為 0 時只剩後者，也就是高於中位數 1.5 倍或低於其 1/1.5。少於 5 筆不判定，此時排除異常後的平均為 `null`。
  異常標記依期間計算，不寫入資料庫。
