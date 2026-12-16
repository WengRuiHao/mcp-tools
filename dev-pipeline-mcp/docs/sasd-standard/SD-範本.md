| 程式代號 | orders-export | 使用技術 | Node.js 22 / 內建 http / SQLite 3 |
| --- | --- | --- | --- |
| 程式名稱 | 會員匯出訂單 Excel | 系統分析者 | 系統分析師 |
| 上層程式名稱 | 會員中心 | 程式設計者 |  |
| 程式類別 | 查詢＋Excel 匯出 | 審查者 |  |

## 版本管控歷程

| 版次 | 發行日期 | 修訂說明 | 修訂單位 | 修訂人員 |
| --- | --- | --- | --- | --- |
| 0.1 | 2026/11/10 | 初版 |  | 系統分析師 |

## 目錄

- [規格說明](#規格說明)
  - [1. 使用資料表](#1-使用資料表)
  - [2. 前端功能與 API 對應表](#2-前端功能與-api-對應表)
  - [3. 共用方法清單](#3-共用方法清單)
  - [4. 共用回應與錯誤碼](#4-共用回應與錯誤碼)
- [流程圖](#流程圖)
- [API 說明](#api-說明)
  - [1. 查詢訂單列表](#1-查詢訂單列表)
  - [2. 匯出訂單 Excel](#2-匯出訂單-excel)

## 規格說明

### 1. 使用資料表

| Table | 功能 | 說明 | 結構文件 |
| --- | --- | --- | --- |
| members | 會員 | 會員基本資料 | [members 資料表結構](TableSchema/members.md#members) |
| orders_master | 訂單主檔 | 訂單編號、所屬會員、下單時間 | [orders_master 資料表結構](TableSchema/orders_master.md#orders_master) |
| orders_detail | 訂單明細 | 每項商品的名稱、數量、小計 | [orders_detail 資料表結構](TableSchema/orders_master.md#orders_detail) |

### 2. 前端功能與 API 對應表

「成功時」「失敗時」每格一句話、結果導向，只寫前端拿到結果後做什麼（目標 40 字以內，上限 60 字）；畫面細節由 SA 與 API 說明承載，不在這裡重述。

| 前端功能 | 觸發時機 | 呼叫的 API | 成功時 | 失敗時 | 前端位置 |
| --- | --- | --- | --- | --- | --- |
| 查詢訂單列表 | 按下「查詢」（進入頁面與改日期都不自動查詢） | 查詢訂單列表 `GET /api/orders` | 更新列表；沒有訂單時訊息區顯示「此區間沒有訂單」 | 日期有誤不呼叫 API；查詢失敗訊息區提示、列表維持原樣 | public/app.js、public/logic.js |
| 匯出 Excel | 按下「匯出 Excel」（依日期欄位目前的值，不要求先查詢） | 匯出訂單 Excel `GET /api/orders/export` | 瀏覽器存檔，訊息區顯示「匯出完成」 | 日期有誤不呼叫 API；其他錯誤依錯誤碼顯示在訊息區 | public/app.js、public/logic.js |
| 尚未登入或登入失效 | 任一 API 回 401 | 兩支 API 皆適用 | 前往登入頁，登入後回到「我的訂單」頁面 | — | public/logic.js、public/config.js |

### 3. 共用方法清單

| 共用方法 | 位置 | 類型 | 被誰使用 | 說明 |
| --- | --- | --- | --- | --- |
| getMemberId | src/auth.js | 新建共用 | 兩支 API 的控制層 | 取得登入會員 id 的固定介面；目前為測試用實作，登入功能由另一支程式提供 |
| validateRange | src/order-query.js | 新建共用 | 兩支 API 的服務層 | 日期區間驗證（必填、格式、起迄順序、366 天） |
| isValidDateString、nextDay、diffDays | src/date-utils.js | 新建共用 | validateRange、前端 | 日期字串運算；不使用 src/util.js 的 formatDate（以 UTC 輸出，會讓部分訂單日期差一天） |
| sendError | src/http-errors.js | 重用既有 | 兩支 API 的控制層 | 既有統一錯誤輸出工具，兩支 API 的 code 與 message 直接沿用（說明至少 8 字，寫明為什麼適用；位置要是真實檔案、方法名要在檔案內） |
| findOrderRows | src/repositories/order-repository.js | 新建共用 | 兩支 API 的服務層 | 依會員與日期區間查詢訂單明細 |
| buildXlsx | src/xlsx-writer.js | 新建專用 | 匯出 API 的服務層 | 組出 Excel 檔，只有匯出使用 |

### 4. 共用回應與錯誤碼

呼叫這兩支 API 的人會收到的回應都列在下表；被呼叫的下游服務內部錯誤碼、重試與分組失敗等內部機制屬於系統層文件，不放在這裡。整張表連續不空行。

| HTTP | code | message |
| --- | --- | --- |
| 400 | DATE_REQUIRED | 請選擇起日與迄日 |
| 400 | DATE_ORDER | 起日不可晚於迄日 |
| 400 | RANGE_TOO_LONG | 日期區間不可超過 366 天 |
| 400 | DATE_INVALID | 日期格式不正確 |
| 401 | UNAUTHORIZED | 請先登入 |
| 413 | TOO_MANY_ROWS | 匯出筆數超過 10000 列，未產生檔案，請縮小日期區間後再試 |
| 500 | EXPORT_FAILED | 匯出失敗，請稍後再試 |
| 500 | LIST_FAILED | 查詢失敗，請稍後再試 |

前端即時檢核的三項（DATE_REQUIRED、DATE_ORDER、RANGE_TOO_LONG）在改變日期時立即檢查，不通過時不呼叫 API，「查詢」與「匯出 Excel」也都不能按；後端對所有請求一律再檢核一次，前端被略過時由後端以相同 code 與 message 回應，前端顯示在訊息區。

回應格式：`{ "code": "...", "message": "..." }`。

## 流程圖

![匯出訂單流程圖](flow.png)

會員登入後選擇起日與迄日，前端日期檢核通過才能匯出；後端再次檢核並查詢本人訂單，依資料列數決定超過上限、下載只有標題列的檔案，或產生 xlsx 下載；查詢或產檔失敗時在訊息區顯示匯出失敗。

## API 說明

### 1. 查詢訂單列表

**URL:** /api/orders

**METHOD:** GET

**Controller:** src/controllers/orders-controller.js ── listOrders()

**Service:** src/services/order-service.js ── listOrders()

**Repository:** src/repositories/order-repository.js ── findOrderRows()

**使用的共用方法:** getMemberId、validateRange（內含 isValidDateString、nextDay、diffDays）、findOrderRows、sendError

#### INPUT

| ElementName | ElementType | 必填 | 對應 DB 欄位 | 註解 |
| --- | --- | --- | --- | --- |
| start | string | Y | orders_master.ordered_at | 起日，YYYY-MM-DD；缺少回 DATE_REQUIRED |
| end | string | Y | orders_master.ordered_at | 迄日，YYYY-MM-DD，包含當天 |

#### 業務邏輯
1. 先確認登入，未登入回 401。
2. 驗證日期區間（必填、格式、起日不晚於迄日、不超過 366 天），不合法回 400。
3. 只查該會員本人的訂單，下單時間大於等於起日 00:00:00 且小於迄日隔天 00:00:00。
4. 每項商品一列，依下單時間、訂單編號、明細順序由舊到新排列。

#### OUTPUT

| ElementName | ElementType | 說明 |
| --- | --- | --- |
| orderNo | string | 訂單編號 |
| orderedDate | string | 下單日期（取下單時間前 10 個字元，年-月-日） |
| productName | string | 商品名稱 |
| quantity | number | 數量 |
| subtotal | number | 該項商品小計 |

#### 請求範例

```http
GET /api/orders?start=2026-11-01&end=2026-11-30
```

#### 成功回應範例

```json
[
  { "orderNo": "A20261103001", "orderedDate": "2026-11-03", "productName": "隨身水壺", "quantity": 2, "subtotal": 760 }
]
```

#### 失敗回應範例

HTTP 400（最典型的一種，其餘見「共用回應與錯誤碼」）

```json
{ "code": "DATE_ORDER", "message": "起日不可晚於迄日" }
```

---

### 2. 匯出訂單 Excel

**URL:** /api/orders/export

**METHOD:** GET

**Controller:** src/controllers/orders-controller.js ── exportOrders()

**Service:** src/services/order-service.js ── exportOrders()

**Repository:** src/repositories/order-repository.js ── findOrderRows()

**使用的共用方法:** getMemberId、validateRange、findOrderRows、sendError、buildXlsx

#### INPUT

| ElementName | ElementType | 必填 | 對應 DB 欄位 | 註解 |
| --- | --- | --- | --- | --- |
| start | string | Y | orders_master.ordered_at | 起日，YYYY-MM-DD |
| end | string | Y | orders_master.ordered_at | 迄日，YYYY-MM-DD，包含當天 |

#### 業務邏輯
1. 登入與日期驗證同「查詢訂單列表」。
2. 查詢最多取 10001 列，超過 10000 回 413，不產生檔案。
3. 區間內沒有訂單時仍產生只有標題列的檔案，並在回應標頭標示為空。
4. 回應檔名「訂單_起日_迄日.xlsx」，並加上不快取標頭。

#### OUTPUT
HTTP 200，Excel 檔案。欄位：訂單編號、下單日期、商品名稱、數量、金額（數值，千分位）。

#### 請求範例

```http
GET /api/orders/export?start=2026-11-01&end=2026-11-30
```

#### 成功回應範例

```http
HTTP/1.1 200 OK
Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
Content-Disposition: attachment; filename*=UTF-8''%E8%A8%82%E5%96%AE_2026-11-01_2026-11-30.xlsx
```

回應本文為 Excel 檔案。

#### 失敗回應範例

HTTP 413（最典型的一種，其餘見「共用回應與錯誤碼」）

```json
{ "code": "TOO_MANY_ROWS", "message": "匯出筆數超過 10000 列，未產生檔案，請縮小日期區間後再試" }
```
