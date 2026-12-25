// All back-office copy that is keyed by an API code. No Nuxt imports, so node --test can load this file.
import type { ApiFailure, FieldError } from '../types/api.ts'
import type { FileErrorCode, ImportColumn, RowErrorCode } from '../../../backend/src/core/import-csv.ts'
import type { OtherRarities, Rarity, ReasonCode } from '../../../backend/src/core/types.ts'

export const RARITY_TEXT: Record<Rarity, string> = { relief: '浮雕', holographic: '雷射' }

export const OTHER_RARITIES_TEXT: Record<OtherRarities, string> = { unknown: '不確定', exist: '還有別種', none: '確定沒有' }

export const REVIEW_STATUS_TEXT = { pending: '待審', approved: '已核准', dismissed: '已略過' } as const
export const VERDICT_TEXT = { needs_review: '需要確認', rejected: '建議略過' } as const

export const REASON_TEXT: Record<ReasonCode | 'HELD_BY_OWNER', string> = {
  HELD_BY_OWNER: '貼上時沒有勾選收錄，所以放進待審',
  DELETED_BY_OWNER: '收錄後由你刪除',
  NOT_ACTUALLY_GRADED: '標題寫的是「相当」「狙い」或未鑑定，不是已鑑定的卡',
  LOT: '多張、組合或整批販售',
  COUNTERFEIT_OR_REPRINT: '仿製、自製或復刻',
  NON_JAPANESE_EDITION: '不是日文版',
  UNSUPPORTED_GRADING_COMPANY: '鑑定公司不是 PSA 或 ARS',
  NOT_A_CARD: '空盒、標籤或照片，不是卡片',
  GRADING_COMPANY_NOT_FOUND: '標題沒有鑑定公司',
  MULTIPLE_GRADING_COMPANIES: '標題同時有兩家以上的鑑定公司',
  GRADE_NOT_FOUND: '標題沒有分數',
  MULTIPLE_GRADES: '標題有兩個以上的分數',
  GRADE_AMBIGUOUS: '分數寫得不明確，例如 10 後面的 + 可能是贈品',
  GRADE_INVALID_FOR_COMPANY: '這家鑑定公司沒有這個分數',
  GRADE_QUALIFIER: '分數後面有瑕疵代號，例如 OC、MC、ST',
  POSSIBLY_NOT_GRADED: '可能沒有鑑定過',
  POSSIBLE_LOT: '可能不只一張',
  POSSIBLE_REPRINT: '可能是復刻或重印',
  POSSIBLE_NON_JAPANESE: '可能不是日文版',
  CARD_NUMBER_NOT_FOUND: '標題沒有卡號',
  CARD_NUMBER_UNCERTAIN: '卡號不完整或寫法不確定',
  CARD_NUMBER_UNKNOWN: '站上沒有這個卡號',
  CARD_NAME_MISMATCH: '標題寫的是另一張卡的卡名，和卡號對不上',
  MULTIPLE_CARD_NAMES: '標題有兩張以上的卡名，可能是組合',
  MULTIPLE_CARD_NUMBERS: '標題有兩個以上的卡號',
  MULTIPLE_RARITIES: '這個卡號有浮雕也有雷射，標題看不出是哪一種',
  RARITY_NOT_STATED: '標題沒寫稀有度，而這個卡號可能還有別的稀有度',
  RARITY_MISMATCH: '標題的稀有度和站上這個卡號的不同',
  RARITY_CONFLICT: '標題寫的稀有度互相矛盾',
  OTHER_RARITY_STATED: '標題寫的是其他稀有度',
}

export type InputErrorCode = RowErrorCode | 'UNKNOWN_CARD'

export const INPUT_ERROR_TEXT: Record<InputErrorCode, string> = {
  UNTERMINATED_QUOTE: '引號沒有結尾，這一列之後的內容可能都被併進來',
  STRAY_QUOTE: '引號的位置不對。欄位裡的引號要寫成兩個 ""',
  COLUMN_COUNT_MISMATCH: '欄數和表頭不同，檢查是否多了或少了逗號',
  INVALID_ENCODING: '有無法辨識的字。請把檔案另存成 UTF-8',
  MISSING_VALUE: '沒有填',
  INVALID_DATE: '日期不存在，或早於 1999-01-01。寫成 2026-12-23',
  FUTURE_DATE: '日期晚於今天（東京時間）',
  INVALID_PRICE: '價格要是大於 0 的整數日圓',
  UNKNOWN_PLATFORM: '沒有這個平台，或平台已停用',
  INVALID_LISTING_ID: '商品編號有空白、太長，或被試算表改成 1.23E+11 這種寫法',
  INVALID_URL: '網址要以 http:// 或 https:// 開頭，不能有空白或帳密',
  MISSING_CARD_INFO: '要有標題，或把卡號、稀有度、鑑定公司、分數都填上',
  INVALID_CARD_NUMBER: '卡號格式不對，或不是日文版',
  INVALID_RARITY: '稀有度只收浮雕（relief）和雷射（holographic）',
  INVALID_GRADING_COMPANY: '鑑定公司只收 PSA 和 ARS',
  INVALID_GRADE: '這家鑑定公司沒有這個分數',
  DUPLICATE_LISTING: '這個平台已經有相同的商品編號',
  UNKNOWN_CARD: '站上沒有這張卡',
}

/** Only for cards. Codes shared with sales are in INPUT_ERROR_TEXT. */
export const CARD_ERROR_TEXT = {
  MISSING_NAME: '中文、日文、英文至少要填一個卡名',
  INVALID_SERIES: '期別只有第 2 到第 7 期',
  INVALID_GLYPH: '代表字要剛好一個字，不能是空白',
  INVALID_OTHER_RARITIES: '其他稀有度只能填 none、exist 或 unknown',
  OTHER_RARITY_EXISTS: '同卡號的另一種稀有度已經在目錄裡，所以只能是「還有別種」',
  INVALID_TEXT: '太長，或有無法儲存的字元。卡名與俗稱最多 200 字，俗稱最多 20 個',
  INVALID_VALUE: '內容不合規則',
  SERIES_CONFLICT: '和同卡號另一種稀有度的期別不同，兩張一定同期。要一起改請到單張編輯',
  DUPLICATE_CARD: '檔案裡前面已經有同卡號同稀有度的列',
} as const

export const FILE_ERROR_TEXT: Record<FileErrorCode | 'INVALID_ENCODING', string> = {
  INVALID_ENCODING: '檔案不是 UTF-8，讀不出欄名。用 Excel 的話，請「另存新檔」，格式選「CSV UTF-8（逗號分隔）」',
  EMPTY_FILE: '檔案是空的',
  MALFORMED_HEADER: '表頭的引號不完整',
  MISSING_COLUMN: '缺少必填欄位',
  DUPLICATE_COLUMN: '同一個欄位出現兩次',
}

/** Field names of POST /admin/sales and column names of row errors. */
export const FIELD_TEXT: Record<string, string> = {
  cardId: '卡片',
  soldOn: '成交日',
  soldOnApprox: '約略日期',
  priceJpy: '價格',
  price: '價格',
  platformId: '平台',
  platform: '平台',
  listingId: '商品編號',
  url: '網址',
  linkStatus: '連結狀態',
  title: '標題',
  cardNumber: '卡號',
  rarity: '稀有度',
  gradingCompany: '鑑定公司',
  grade: '分數',
  isDemo: '資料種類',
  note: '附註',
  file: '檔案',
  series: '期別',
  otherRarities: '其他稀有度',
  aliases: '俗稱',
  plateGlyphOverride: '代表字',
  'names.zh-TW': '中文名',
  'names.ja': '日文名',
  'names.en': '英文名',
}

export const inputErrorText = (code: string): string =>
  ({ ...CARD_ERROR_TEXT, ...INPUT_ERROR_TEXT } as Record<string, string>)[code] ?? `不合規則（${code}）`

export function fieldErrorText({ field, code }: FieldError): string {
  if (code === 'MISSING_VALUE') {
    return ['cardId', 'grade', 'platformId', 'isDemo', 'file', 'rarity', 'series', 'otherRarities'].includes(field) ? `還沒選${FIELD_TEXT[field]}` : `還沒填${FIELD_TEXT[field] ?? '這一欄'}`
  }
  if (code === 'PENDING_REVIEW') return '相同的商品編號正在待審'
  // Free text has no file encoding to blame: it is too long, or holds a character that cannot be stored.
  if (code === 'INVALID_ENCODING') return '超過 1,000 字，或有無法儲存的字元'
  return inputErrorText(code)
}

/** Where the rows came from: the file, or a paste. */
export const importName = ({ source, fileName, id }: { source: string, fileName: string | null, id: string | null }): string =>
  source === 'paste' ? `貼上 #${id}` : fileName || `匯入 #${id}`

export const EXPIRED_TEXT = '登入已過期，這次沒有送出。重新登入後再按一次。'
/** Takes the place of EXPIRED_TEXT once the session is back. */
export const RELOGGED_TEXT = '已經重新登入。剛才那次沒有送出，可以再按一次。'

export function failureText({ code, status }: ApiFailure): string {
  if (status === 401) return EXPIRED_TEXT
  if (status === 403) return '伺服器拒絕了這次操作，沒有寫入。重新整理頁面再試。'
  if (code === 'FILE_TOO_LARGE') return '檔案超過 5 MB。請分成幾個檔案。'
  if (code === 'TOO_MANY_REQUESTS') return '操作太頻繁，過一分鐘再試。'
  if (code === 'UNAVAILABLE') return '連不上伺服器，不確定有沒有寫入。連線恢復後再試一次；重複的商品編號不會被寫入兩次。'
  return '伺服器發生錯誤。稍後再試。'
}

/** Sending a card twice cannot make two of it, so the listing number of a sale is not the thing to mention. */
export const cardFailureText = (error: ApiFailure): string =>
  error.code === 'UNAVAILABLE' ? '連不上伺服器，不確定有沒有寫入。連線恢復後再試一次；同一張卡不會出現兩次。' : failureText(error)

/** CSV columns in template order. `names` are the headers the importer accepts; the test keeps them true. */
export const CSV_COLUMNS: readonly { column: ImportColumn, names: readonly string[], need: 'always' | 'card' | 'title', format: string }[] = [
  { column: 'soldOn', names: ['sold_on', '成交日', '落札日'], need: 'always', format: '2026-12-23、2026/12/23 或 2026年12月23日' },
  { column: 'price', names: ['price_jpy', '價格', '価格'], need: 'always', format: '整數日圓，可寫 198000、198,000、¥198,000' },
  { column: 'platform', names: ['platform', '平台', 'プラットフォーム'], need: 'always', format: '平台代號，見下方清單' },
  { column: 'listingId', names: ['listing_id', '商品編號', '商品ID'], need: 'always', format: '平台上的編號，不可有空白。試算表請設成文字格式' },
  { column: 'url', names: ['url', '連結', 'リンク'], need: 'always', format: 'http:// 或 https:// 開頭' },
  { column: 'cardNumber', names: ['card_number', '卡號', 'カード番号'], need: 'card', format: '例：DEMO2-JP001' },
  { column: 'rarity', names: ['rarity', '稀有度', 'レアリティ'], need: 'card', format: '浮雕、relief 或 雷射、holographic' },
  { column: 'gradingCompany', names: ['grading_company', '鑑定公司', '鑑定会社'], need: 'card', format: 'PSA 或 ARS' },
  { column: 'grade', names: ['grade', '分數', 'グレード'], need: 'card', format: '10、9、8.5。ARS 的 10+ 和 10 不同' },
  { column: 'title', names: ['title', '標題', 'タイトル'], need: 'title', format: '平台上的原標題' },
]

export const CARD_CSV_COLUMNS = [
  { column: 'cardNumber', names: ['card_number', '卡號', 'カード番号'], need: 'always', format: '例：DEMO2-JP001。全形和小寫會自動改成標準寫法' },
  { column: 'rarity', names: ['rarity', '稀有度', 'レアリティ'], need: 'always', format: '浮雕、relief 或 雷射、holographic' },
  { column: 'series', names: ['series', '期別', '期'], need: 'newSet', format: '2 到 7 的數字。同系列的卡都同期時，後面的可以不填' },
  { column: 'names.zh-TW', names: ['name_zh', '中文名', '繁中卡名'], need: 'newCard', format: '繁體中文卡名，200 字以內' },
  { column: 'names.ja', names: ['name_ja', '日文名'], need: 'newCard', format: '日文卡名，200 字以內' },
  { column: 'names.en', names: ['name_en', '英文名'], need: 'newCard', format: '英文卡名，200 字以內' },
  { column: 'aliases', names: ['aliases', '俗稱'], need: 'never', format: '最多 20 個，用 | 分隔。有填就整組取代原本的' },
  { column: 'plateGlyphOverride', names: ['plate_glyph', '代表字'], need: 'never', format: '一個字。不填就用中文名第一個字' },
  { column: 'otherRarities', names: ['other_rarities', '其他稀有度'], need: 'never', format: 'none 確定沒有、exist 還有別種、unknown 不確定' },
] as const

/** What `changes[].from` and `.to` read like. */
export function cardValueText(field: string, value: string | null): string {
  if (!value) return '空白'
  if (field === 'series') return `第 ${value} 期`
  if (field === 'aliases') return value.split('|').join('、')
  if (field === 'otherRarities') return (OTHER_RARITIES_TEXT as Record<string, string>)[value] ?? value
  return value
}
