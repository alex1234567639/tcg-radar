# TCG Radar 前端（Nuxt 4）

```sh
npm ci
npm run dev        # http://localhost:3000，後端預設 http://127.0.0.1:3001
npm run typecheck && npm test
npm run build && npm start
```

環境變數見 `.env.example`。`/api/**` 由 `server/routes/api/[...].ts` 代理到 `NUXT_BACKEND_URL`。

- 共用純函式直接 import `#core/*.ts`（`../backend/src/core`），不要複製。
- 樣式在 `app/assets/css/app.css`（移植自 `tcg.css`，class 同名；`holo` → `holographic`，斷點 900／1100）。`.mob-only` 桌機隱藏、`.dsk` 手機隱藏、`.dsk-i` 行內桌機字。
- `components/`、`composables/`、`utils/` 自動匯入。文案改 `i18n/locales/` 三個檔（測試檢查鍵值一致）。複數鍵要寫 `$t(key, { count }, count)`。
- 站內連結用 `useLocalePath()`；列表網址用 `useListLink()(partialListQuery)`。
- `NuxtLink` 對同一路徑、不同 query 的連結也會加 `aria-current`，分頁、稀有度切換等要自己指定 `:aria-current`。

## 資料

```ts
const { data, meta, error, pending, refresh } = await useApi<T>(() => `/cards?${query}`) // 路徑可響應
```
- 永不 throw；`error.value?.code`（含前端自訂的 `UNAVAILABLE`）、`status`、`details`。
- 換路徑或失敗時 `data` 保留上一份；用 `pending` 加 `.dim`。首次無資料顯示 `LoadingRows` 或 `ErrorState`。
- client 端換頁不阻擋；需要先知道結果（如 404）就 `await`。詳情找不到：`throw createError({ statusCode: 404, fatal: true })`（`error.vue` 會處理）。
- 事件中的請求／寫入：setup 內 `const request = useApiClient()`，之後 `await request<T>(path, { method: 'POST', body, headers })` → `{ ok, data, meta }` 或 `{ ok: false, error }`。
- `useSiteState()`：`today`、`isDemo`、`rates`、`attribution`（由 plugin 預先載入 `/rates`）。
- `useCurrency()`：`currency`（cookie；預設 zh-TW→TWD、ja→JPY、en→USD）、`approx(jpy, 'usd'?)` 回「約 …」或 `null`。
- 型別在 `app/types/api.ts`。格式化在 `app/utils/format.ts`：`formatYen`、`formatNumber`、`formatDate(date, today)`、`formatGradeLabel(token)`、`formatPct`、`pickName(names, locale)`。

## 元件

| 元件 | props／slot／事件 |
|---|---|
| `CardThumb` | `card`，`size?: 44\|56\|64`，`detail?`（詳情主圖：不給 size；沒圖時是方牌，尺寸由 `.idn` 控制） |
| `RarityPlate` | `glyph`、`rarity`、`size?`（px，≤64 自動 `.sm`） |
| `RarityMark` | `rarity` |
| `CardName` | `names`（依語系 fallback、副標整段換行） |
| `CardRow` | `card`、`grade?`、`size: 44\|56`；預設 slot 是右欄。整列連到詳情，外層自行包 `<ul class="rows"><li>` |
| `SaleRow` | `card`、`sale`（建在 `CardRow` 上） |
| `Price` | `jpy`；slot 放在換算值下方 |
| `Change` | `pct`（只有 `change.available` 時使用） |
| `DemoTag` | `show?`，建議傳 `meta?.isDemo` |
| `SeriesTabs` | 無（首頁期別標籤） |
| `SearchBox` | `variant: 'hero'\|'compact'\|'overlay'`、`autofocus?`；事件 `done`（送出前）。建議清單做在此元件內 |
| `LocaleCurrencyPanel` | `ref.open(anchorButton)`、`close()`（`AppHeader` 已掛） |
| `LoadingRows` | `rows?` |
| `ErrorState` | `title?`、`note?`；事件 `retry` |
| `EmptyState` | `title`、`note?`；slot 放按鈕 |
| `Clauses` | `text`（子句不拆行） |
| `AppIcon` | `name`（search globe menu close check left right down filter warn dead external）、`small?` |
| `AppHeader`、`AppFooter`、`DemoBanner`、`BrandMark` | 版面用；首頁以外的頂列自動有搜尋 |

標籤直接用 class：`<span class="tag warn">{{ $t('common.lowSample') }}</span>`、`tag mute`。

後台頁：`definePageMeta({ layout: 'admin', i18n: false })`，文案只有中文。
