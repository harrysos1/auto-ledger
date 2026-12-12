# Auto Ledger — Milestone 6 Implementation Plan

## Trust & Cash Flow（可信度與現金流）

> Status: Approved by So on 2026-12-13; Phase 6.0–6.5 implemented in coordinated releases. Receipt Drive attachment remains intentionally disabled pending So confirming Drive folder, permissions and retention. Live/iPhone acceptance remains pending.
> Date: 2026-12-13
> Baseline: `main` at `e7e3c95`（Milestone 6 plan）
> Architecture constraint: Zero-Build Static PWA + Google Apps Script + Google Sheets

---

## 1. 背景與目標

Milestone 1–5 已建立完整的自動入帳、去重、AA 拆帳、預算、固定支出、帳戶週期、行程標籤、分析、匯出、收據 OCR、商戶規則、Telegram 通知、快速核對、滑動手勢、金額計算機及深淺色主題。

Milestone 6 不再以增加圖表為主，而是補齊一個個人自動記帳系統最需要的三種能力：

1. **證明資料可信**：知道每個自動化來源最後何時成功運作、有沒有漏帳、失敗或待處理項目。
2. **做錯可以復原**：刪除、批量修改、快速核對及匯入都不應造成不可逆的資料損失。
3. **由回顧過去變成預先決策**：知道未來 14 日要付甚麼、本月預計結餘，以及在不超支下還可以花多少。

### 成功標準

完成 Milestone 6 後，So 應該可以：

- 一開 app 就知道自動入帳是否正常，及哪個來源可能出問題。
- 刪錯或改錯帳目後，在短時間內 Undo，或在 30 日內由回收桶還原。
- 匯出真正完整的備份，並在還原或匯入前預覽影響。
- 在總覽看到「安心可用金額」、預計月底結餘及未來 14 日現金流。
- 逐張信用卡完成結單對帳、還款標記及月底結算檢查。
- 跨月份搜尋帳目，並修正一筆多分類、重複合併及退款連結問題。
- 在手機上以足夠大的觸控範圍及清楚的狀態提示完成日常操作。

---

## 2. 範圍與非目標

### 本里程碑包括

- Milestone 5 收尾驗收
- 自動化健康中心
- Soft delete、Undo、回收桶及 Audit Log
- 完整備份、還原預覽、CSV 匯入預覽
- Safe-to-spend、預算節奏、未來 14 日現金流
- 信用卡結單對帳及月底結算清單
- 全域搜尋、篩選總計及儲存檢視
- 一筆交易多分類、手動合併／拆開、退款連結
- 設定頁資訊架構、手機觸控、無障礙及私隱模式改善
- 離線寫入隊列的基礎設計與第一版實作

### 本里程碑不包括

- 銀行帳戶即時結餘或完整資產淨值管理
- 投資組合市值、股票價格或買賣功能
- 多用戶共同編輯或家庭共享帳本
- AI 聊天助手
- 新增更多純展示型圖表
- 自動永久刪除回收桶資料；永久清除必須由 So 明確確認
- 在未經 So 同意下，把收據或其他私人檔案上載到新的第三方服務

收據附件如需使用 Google Drive，必須先確認 Drive 資料夾、權限及保留方式；未確認前只完成資料模型與介面預留，不啟用上載。

---

## 3. 實作原則

1. **保持 Zero-Build**：繼續使用 vanilla ES modules、GitHub Pages 及 Apps Script，不引入 build step。
2. **Additive migration**：Google Sheets 只新增欄位或工作表，不刪除、不改名現有欄位。
3. **向後相容**：新後端必須兼容舊前端；部署次序以「後端先、前端後」為原則。
4. **Demo 與 Live 同步**：每個新功能都要在 Demo 模式有可操作示範，不能只在 Live 模式出現。
5. **純函數優先**：健康狀態、現金流預測、篩選、備份驗證、匯入去重及對帳計算應寫成可單元測試的 pure functions。
6. **Shared Core 紀律**：只有前後端都需要的邏輯才放入 `assets/js/shared-core.js`；加入後必須執行 `node scripts/sync-shared.mjs`。純前端計算放入 `assets/js/parser-core.js` 或新模組，避免無必要膨脹 GAS。
7. **私隱最小化**：Audit Log、健康事件及備份不得儲存 API token、INGEST token、Gemini key、Telegram bot token、PIN hash 或完整原始電郵內容。
8. **所有寫入可追蹤**：新增、修改、刪除、還原、合併、匯入及結算都要有 actor、時間及 action group。
9. **不做假精確預測**：現金流數字必須標示為估算，並顯示計算依據及資料完整程度。
10. **每次前端發布更新快取**：任何前端檔案變更都要 bump `sw.js` 的 `CACHE_NAME`，並在需要時登記新模組。

---

## 4. 建議發布次序

Milestone 6 應拆成可獨立部署、獨立驗收的六個小版本，避免一次過改動所有資料路徑。

| 版本 | 主題 | 主要價值 | 規模 |
|---|---|---|---|
| 6.0 | Milestone 5 收尾 | 確保現有版本可穩定更新 | S |
| 6.1 | Trust Foundation | 健康中心、Undo、回收桶、Audit Log | L |
| 6.2 | Backup & Import | 完整備份、還原及匯入預覽 | L |
| 6.3 | Cash Flow | 安心可用金額、未來 14 日、預算節奏 | M |
| 6.4 | Reconciliation | 結單對帳、月底結算 | M |
| 6.5 | Find, Fix & Polish | 全域搜尋、修正工具、UX／無障礙 | L |

每個版本完成後都應先部署、驗證及讓 So 試用，再開始下一個版本。不要同時由 BBCHU 與 Antigravity 修改同一批檔案。

---

## 5. Phase 6.0 — Milestone 5 收尾驗收

> Implementation status (2026-12-13): Code complete. `CACHE_NAME` bumped to `auto-ledger-v17`; `AGENTS.md` updated for Milestone 5/6.1; Triage modal object rendering and duplicated confirm summary fixed during QA. Automated syntax/unit checks pass. True iPhone Safari/home-screen PWA console QA still requires So's device or a live-browser session.

### 已知缺口

Milestone 5 commit `733e456` 已通過：

- Shared-core sync check：27 exports
- Unit tests：57/57 passed
- JavaScript 及 Apps Script syntax check

但仍有兩個收尾問題：

- 前端已變更，`sw.js` 的 `CACHE_NAME` 仍為 `auto-ledger-v16`，未有按 guardrail bump。
- `AGENTS.md` 仍描述舊的 cache 版本及 shared-core export 數量。

### 工作項目

- 將 `CACHE_NAME` bump 至下一個版本。
- 更新 `AGENTS.md` 的 Milestone 5 檔案地圖、cache 版本及 export 數量。
- 在桌面及手機寬度檢查 Triage Inbox、bottom sheet、swipe、calculator 及 light/dark/system theme。
- 檢查 swipe 左右方向的實際行為是否與介面提示一致。
- 確認 GitHub Pages 已提供最新前端，Apps Script 部署版本與 repo 的 `gas/Code.gs` 一致。

### 驗收條件

- 舊 PWA 開啟後能取得新版本，不需要手動清除快取。
- `AGENTS.md` 與實際 code 一致。
- Milestone 5 主要流程在 iPhone Safari／主畫面 PWA 無 console error。

---

## 6. Phase 6.1 — Trust Foundation

> Implementation status (2026-12-13): Code complete. Additive transaction fields, `AutomationEvents`, `AuditLog`, automation health centre, classification metadata, soft delete/Undo/trash, explicit-only permanent purge, Demo parity and unit tests are implemented. Apps Script backend deployed before frontend as version 11 on the existing Web App deployment. Live trash must never be purged as part of verification. Direct HTTP ping from the implementation environment timed out, so authenticated bootstrap/migration confirmation remains a device/live-session check; additive migration also runs on the next Gmail/recurring trigger or authenticated request.

本階段建立三個互相配合的基礎：Automation Events、Audit Log 及 Soft Delete。

### 6.1.1 資料模型

#### Transactions 新增欄位

在 `TX_REQUIRED_HEADERS` 以 additive 方式加入：

- `deleted_at`
- `deleted_by`
- `classification_source`
- `classification_confidence`
- `classification_reason`
- `created_at`
- `updated_at`
- `row_version`
- `merged_into_id`
- `refund_of_tx_id`
- `category_allocations_json`
- `attachment_refs_json`
- `client_mutation_id`

現有交易在欄位空白時必須繼續正常顯示及計算：

- `deleted_at` 空白代表未刪除。
- `classification_source` 空白時，介面顯示「舊紀錄／未記錄」，不可猜測。
- `category_allocations_json` 空白時，沿用單一 `category`。
- `row_version` 空白時視為 `1`。

#### 新工作表：AutomationEvents

建議欄位：

- `id`
- `occurred_at`
- `source`
- `event_type`
- `status`
- `tx_id`
- `source_ref_hash`
- `added_count`
- `merged_count`
- `skipped_count`
- `duration_ms`
- `error_code`
- `details_json`

`details_json` 只可儲存已遮蔽的摘要，例如 parser 名稱、失敗階段及計數；不可儲存完整電郵、SMS、token 或銀行帳戶資料。

#### 新工作表：AuditLog

建議欄位：

- `id`
- `occurred_at`
- `actor`
- `action`
- `entity_type`
- `entity_id`
- `action_group_id`
- `before_json`
- `after_json`
- `undo_expires_at`
- `reverted_at`
- `details_json`

`before_json`／`after_json` 只記錄被修改的欄位。批量操作共用同一個 `action_group_id`，方便一次 Undo。

### 6.1.2 自動化事件記錄

在以下入口記錄事件：

- Apple Wallet Shortcut structured ingest
- Apple Wallet notification ingest
- SMS／raw text ingest
- Gmail HSBC／PayMe sync
- Daily recurring check
- Manual transaction creation
- Receipt OCR
- Telegram notification success／failure

事件結果至少包括：

- `received`
- `created`
- `merged`
- `upgraded`
- `skipped`
- `failed`
- `sync_started`
- `sync_completed`
- `sync_failed`

現時多個 early return 只回傳 `skipped` reason；實作時要確保每個 return 前都記錄事件，但不能因記錄事件失敗而令原本交易失敗。事件記錄應以 best-effort 方式執行，並在失敗時寫入 Apps Script log。

### 6.1.3 健康狀態計算

新增 pure function，例如：

```js
computeAutomationHealth({
  events,
  transactions,
  lastGmailSync,
  now,
  mode
})
```

輸出每個來源的：

- `source`
- `label`
- `status`: `healthy`／`warning`／`error`／`unknown`／`idle`
- `lastSeenAt`
- `lastSuccessAt`
- `lastTransactionAt`
- `created24h`
- `merged24h`
- `skipped24h`
- `failed24h`
- `message`
- `action`

狀態規則：

- Gmail 預期每 10 分鐘同步；超過 30 分鐘未成功顯示 warning，超過 2 小時顯示 error。
- Recurring 預期每日執行；超過 36 小時未成功顯示 warning。
- Apple Wallet／SMS 只有消費時才會出現，不能因長時間沒有交易就判定故障；顯示「最後收到」及 `idle`／`unknown`，不可假裝保證正常。
- 有失敗事件但其後已成功，狀態可回復 healthy，但詳情仍保留最近失敗。
- `needs_review` 及待補金額八達通不代表自動化故障，應列作「需要處理」，與系統健康分開。

### 6.1.4 健康中心 UI

#### 總覽狀態列

在 review banner 之前或合併成「需要處理」區域，顯示一行摘要：

> 自動入帳正常 · Gmail 8 分鐘前同步 · 上一筆交易 42 分鐘前 · 3 筆待核對

如有問題，改為清楚的行動提示：

> Gmail 已 2 小時未成功同步 · 查看原因

#### 健康詳情

點擊狀態列開啟 bottom sheet／modal，逐個來源顯示：

- 最後成功時間
- 最後收到交易時間
- 最近 24 小時新增、合併、略過、失敗數量
- 最近一次失敗的簡短原因
- 建議下一步，例如重新同步 Gmail、檢查 Shortcut、補八達通金額

Demo 模式提供固定的健康、警告及待處理示範狀態。

### 6.1.5 Soft Delete、Undo 與回收桶

#### 行為定義

- 一般刪除不再呼叫永久刪除 row，而是寫入 `deleted_at` 及 `deleted_by`。
- 所有正常列表、統計、搜尋、匯出及分析預設排除已刪除交易。
- 刪除後 toast 顯示「已刪除」及 Undo 按鈕，至少保留 10 秒。
- 批量刪除共用 action group，可一次全部還原。
- 回收桶保留 30 日供還原；到期後只顯示「可永久清除」，不自動永久刪除。
- 永久清除必須在回收桶內逐項或批量明確確認。
- 已刪除交易的 `source_ref` 仍應用於 exact idempotency，避免同一通知重新建立已刪除交易；fuzzy dedup 則不應把已刪除交易當成正常合併目標。

#### Undo 範圍

第一版支援：

- 刪除／批量刪除
- 快速核對／批量核對
- 改分類／批量改分類
- Triage 確認、AA 拆帳及刪除
- AA 結算

Undo 必須以 Audit Log 的 before snapshot 還原，不可只靠前端 state 猜測。

#### API

新增或調整：

- `deleteTransaction`：改為 soft delete，回傳 `undo`
- `batchDeleteTransactions`：改為 soft delete，回傳 `undo`
- `restoreTransactions`
- `listTrash`
- `purgeTrash`
- `revertActionGroup`
- `listAuditLog`

舊前端收到新回應時仍應能運作；新欄位只作附加資訊。

### 6.1.6 分類來源與信心度

分類流程要記錄：

- `merchant_rule`
- `gemini`
- `fallback`
- `manual`
- `shortcut_hint`
- `recurring`
- `import`

同時保存 confidence 及簡短 reason，例如：

- 「商戶規則：SUSHIRO → 餐飲」
- 「Gemini 信心度 68%」
- 「未能識別，暫定其他」

編輯交易及 Triage 畫面應顯示這些資料，幫助 So 判斷是否需要建立規則。

### 6.1.7 驗收條件

- Gmail 超過指定時間未同步時，總覽能顯示 warning／error。
- 沒有 Apple Wallet 交易時，不會錯誤顯示系統故障。
- 刪除一筆及批量刪除後，統計即時排除該等交易，Undo 後完全回復。
- 重新整理頁面後，回收桶仍能還原交易。
- 同一 `source_ref` 通知重送，不會令已刪除交易復活。
- Audit Log 能顯示修改前後欄位、actor 及時間，且不含敏感資料。
- Demo 與 Live 行為一致。

---

## 7. Phase 6.2 — Backup, Restore & Import

### 7.2.1 完整備份格式

新增 versioned backup schema：

```json
{
  "schema": "auto-ledger-backup",
  "schemaVersion": 2,
  "exportedAt": "2026-12-13T00:00:00+08:00",
  "app": {
    "milestone": "6.2",
    "frontendCache": "auto-ledger-vNN"
  },
  "data": {
    "transactions": [],
    "merchantRules": [],
    "budgets": [],
    "recurring": [],
    "accounts": [],
    "categories": [],
    "statements": [],
    "savedViews": [],
    "settings": {
      "defaultTripTag": "",
      "taxReserve": {},
      "notifications": {}
    }
  },
  "counts": {},
  "checksum": "..."
}
```

備份必須包括全部交易，而不是目前匯出中心按日期／分類篩選後的子集。是否包括回收桶及 Audit Log 應提供選項，預設包括回收桶、不包括完整 Audit Log。

備份絕不包括：

- Apps Script API token
- INGEST token
- Gemini API key
- Telegram bot token
- PIN hash
- Google 帳戶憑證

Telegram 設定只可備份 enabled、scope、skipTransfers 及 budgetAlertEnabled 等非敏感偏好。

### 7.2.2 備份流程

- Live 模式由後端 `exportBackup` 讀取全部工作表，避免只匯出前端已載入的 12 個月資料。
- Demo 模式由本機 demo state 產生相同 schema。
- 匯出完成後記錄 `last_backup_at` 及交易數量；設定頁顯示上次備份時間。
- 超過 30 日未備份時，在資料安全中心顯示提示，不在總覽造成不必要干擾。
- 檔名包含日期時間，例如 `auto-ledger-backup-20261213-001500.json`。

### 7.2.3 還原預覽

還原分成兩步：

1. `previewRestore`：只驗證及計算影響，不寫入資料。
2. `applyRestore`：So 確認後才寫入。

預覽要顯示：

- 備份日期及 schema version
- 每類資料數量
- 新增、更新、相同、衝突及無效紀錄數量
- 將被覆寫的設定
- 無法識別的分類、帳戶或欄位
- 預計還原後交易總數

還原模式：

- **合併還原（預設）**：以 ID 及 `source_ref` 去重；衝突時預設保留現有資料，並列出衝突。
- **取代還原（進階）**：以備份取代現有資料；必須先下載現況備份、輸入確認字句，並記錄 Audit Log。

Apps Script／Google Sheets 不能提供真正 database transaction，因此取代還原要先完成完整驗證，再在 script lock 內寫入；任何中途失敗都要回報已完成及未完成部分，不能假裝全部成功。

### 7.2.4 CSV 匯入

第一版支援：

- Auto Ledger 自己匯出的 CSV
- 通用銀行／信用卡 CSV 的欄位對應介面

匯入流程：

1. 選擇檔案。
2. 自動偵測日期、商戶、金額、幣別、分類及付款方式欄位。
3. So 可修正欄位對應及日期格式。
4. 預覽每一行將建立、合併、略過或失敗。
5. 以 `source_ref`、日期、金額、商戶相似度及付款方式檢查 duplicate。
6. 確認後以單一 action group 寫入，可整批 Undo。

匯入交易預設 `status = needs_review`，除非來源是 Auto Ledger 備份／CSV 且原狀態可信。匯入不得自動建立商戶規則。

### 7.2.5 驗收條件

- 完整備份包括超過 12 個月的舊交易及所有非敏感設定。
- 將備份還原到空白 Demo／測試帳本後，交易、分類、帳戶、預算及固定支出數量一致。
- 重複匯入同一檔案不會產生重複交易。
- 損壞 JSON、錯誤 schema、缺少必要欄位時，預覽階段已阻止寫入。
- 取代還原前必須成功產生現況備份。
- 備份檔搜尋不到任何 token、API key 或 PIN hash。

---

## 8. Phase 6.3 — Cash Flow & Safe-to-Spend

### 8.3.1 設計原則

Auto Ledger 目前沒有銀行即時結餘，因此不能聲稱知道「戶口實際仲有幾多錢」。本階段提供的是：

- **預算可用額**：按分類預算及已知固定支出計算。
- **預計月底結餘**：按收入、已發生支出及未來已知支出估算。
- **未來現金流**：未來 14 日已知收入、固定支出、信用卡到期還款及 AA 待收。

介面必須清楚標示「估算」及計算依據，避免把預測當成銀行結餘。

### 8.3.2 固定收入

現有 Recurring 主要支援 expense／investment。為預測現金流，應加入 `income` 類型，例如每月薪金：

- 固定收入到期前列入預計收入。
- 實際收入入帳後，以實際交易取代預測，避免重複計算。
- 如固定收入遲遲未入帳，在健康／現金流區域顯示「預計收入尚未確認」。
- 固定收入不應自動建立為已確認收入，除非 So 明確啟用；預設只作預測及提醒。

### 8.3.3 計算模型

新增 pure function：

```js
computeCashFlowForecast({
  transactions,
  budgets,
  recurring,
  accounts,
  statements,
  taxReserve,
  referenceDate,
  horizonDays
})
```

至少輸出：

- `incomeReceivedHkd`
- `expectedRemainingIncomeHkd`
- `expenseMonthToDateHkd`
- `investmentMonthToDateHkd`
- `remainingRecurringExpenseHkd`
- `remainingRecurringInvestmentHkd`
- `variableSpendForecastHkd`
- `projectedMonthEndExpenseHkd`
- `projectedMonthEndNetHkd`
- `budgetHeadroomHkd`
- `safeToSpendTotalHkd`
- `safeToSpendPerDayHkd`
- `pendingAaHkd`
- `upcomingEvents`
- `confidence`
- `assumptions`

#### 預計月底支出

```text
已發生個人淨支出
+ 本月餘下固定支出
+ 餘下日常變動支出預測
```

日常變動支出預測應排除固定支出、內部轉帳、投資及一次性大額項目。第一版可同時計算：

- 本月至今每日平均
- 最近 3 個月相同餘下日數平均
- 分類預算餘額節奏

以中位數或保守值作主要估算，並提供範圍。資料不足時降低 confidence，不輸出過份精確的小數。

#### 安心可用金額

如已設定分類預算：

```text
分類預算總額
- 本月已用預算
- 本月餘下已知固定支出
= 預算可用額
```

再除以本月餘下日數，得出每日安心可用金額。

如未設定足夠預算，改以預計收入、目標儲蓄率及固定支出估算，並標示信心度較低。

信用卡結單還款是現金流出，但相關消費已在發生時計入支出；計算月底消費時不可重複扣除。介面要分開顯示：

- 消費預算餘額
- 即將到期還款金額

### 8.3.4 未來 14 日時間線

事件來源：

- 固定支出
- 固定投資
- 預計固定收入
- 信用卡截數日
- 信用卡還款日及未還結單
- AA 待收最舊項目
- 稅項或其他已設定固定承擔

每項顯示日期、名稱、金額、類型及狀態。點擊事件可跳到相關帳戶、固定支出或 AA 結算畫面。

### 8.3.5 預算節奏

每個分類預算除使用百分比外，加入：

- 本月已過日數百分比
- 預算使用百分比
- 節奏差異：領先／落後多少百分點
- 按目前速度預計月底金額
- 預計超支或剩餘金額

總覽預設只顯示最需要留意的 3 個分類，其餘可展開，避免手機頁面過長。

### 8.3.6 總覽 UI 調整

建議總覽次序：

1. 需要處理／自動化健康狀態
2. 安心可用金額及預計月底結餘
3. 未來 14 日現金流
4. 本月淨支出、收入、儲蓄率
5. 分類佔比及每日趨勢
6. 預算節奏重點
7. AI 洞察

現有 hero 內的投資、AA、稅後口徑及行程標籤應減少同時顯示；只保留與當前決策最相關的 2–3 個標籤，其餘放入詳情。

### 8.3.7 驗收條件

- 固定支出已入帳後，不會再列入「餘下固定支出」。
- 信用卡還款不會令消費預算重複扣減。
- 月初、月底、閏年二月及固定支出日為 31 日時計算正確。
- 沒有預算、沒有固定收入或歷史資料不足時，介面顯示低信心度及原因。
- 所有預測數字可展開查看組成項目。

---

## 9. Phase 6.4 — Statement Reconciliation & Month-End Close

### 9.4.1 Statements 資料模型

新增工作表 `Statements`：

- `id`
- `account_id`
- `cycle_start_date`
- `cycle_end_date`
- `statement_date`
- `due_date`
- `statement_total_hkd`
- `recorded_total_hkd`
- `difference_hkd`
- `status`
- `paid_at`
- `paid_tx_id`
- `reconciled_at`
- `note`
- `created_at`
- `updated_at`

狀態包括：

- `open`
- `ready_to_reconcile`
- `reconciled`
- `paid`
- `overdue`
- `ignored`

### 9.4.2 對帳計算

結單對帳應使用帳單總額口徑，而不是 AA 後的個人實付：

```text
信用卡消費總額
- 退款
+ 利息／年費／手續費調整
= Auto Ledger 記錄總額
```

與結單總額比較後顯示差額。差額不為零時，提供檢查清單：

- 是否有漏帳
- 是否有重複交易
- 是否有外幣結算金額差異
- 是否有利息、年費或手續費未記錄
- 是否有交易日期跨越截數日
- 是否把其他信用卡交易錯誤歸入此帳戶

使用者可新增「對帳調整」交易，但必須標示類型及原因，不可靜默修改差額。

### 9.4.3 還款標記

- 標記已還款時可選擇連結一筆現有內部轉帳／還款交易。
- 如沒有對應交易，只記錄 `paid_at` 及金額，不自動製造支出。
- 還款不可再次計入消費統計。
- 到期前 3 日及到期當日，在總覽現金流區域提醒；Telegram 提醒為可選設定，預設關閉。

### 9.4.4 月底結算清單

新增 `computeMonthCloseChecklist`，按月份顯示：

- 待核對交易是否清零
- 待補金額八達通是否清零
- AA 待收是否已處理或確認保留
- 本月信用卡結單是否已對帳
- 到期結單是否已還款
- 固定支出是否全部入帳
- 預算超支分類是否已查看
- 最近備份是否在 30 日內

每項可點擊跳到處理畫面。清單完成狀態應由資料推導；只有「已查看／確認保留」等主觀項目才需要手動勾選，並保存月份及完成時間。

### 9.4.5 驗收條件

- 每張啟用信用卡可按截數日產生正確週期。
- 結單總額與記錄總額差異計算正確。
- AA 拆帳不影響結單總額口徑。
- 標記還款後，消費統計不重複增加。
- 月底清單能準確反映未處理項目，處理後即時更新。

---

## 10. Phase 6.5 — Find, Fix & Polish

### 10.5.1 全域搜尋

擴充 `state.filters`：

```js
{
  scope: 'month' | 'all' | 'range',
  startDate: '',
  endDate: '',
  search: '',
  category: 'all',
  source: 'all',
  accountId: 'all',
  type: 'all',
  status: 'all',
  tag: 'all',
  minAmountHkd: null,
  maxAmountHkd: null,
  onlyReview: false,
  onlySplit: false,
  showTransfers: true,
  includeDeleted: false
}
```

行為要求：

- 預設仍以當前月份為主，避免改變現有使用習慣。
- 使用者切換至「全部時間」或輸入跨月日期時，呼叫 `ensureHistoryLoaded('all')` 或指定起始日期。
- 搜尋涵蓋商戶、原始商戶、備註、分類、付款方式、拆帳對象、標籤及金額文字。
- 篩選結果頂部顯示筆數、支出、收入、退款、投資、轉帳及淨額。
- 顯示目前啟用的篩選條件，可逐項移除。
- 支援儲存檢視，例如「待核對」、「Abbie AA」、「大額消費」、「東京旅行」。
- 儲存檢視第一版可放 localStorage；如要跨裝置同步，再放入 Settings JSON 並納入備份。

新增 pure functions：

- `filterTransactions(transactions, filters, context)`
- `summarizeFilteredTransactions(transactions)`

現有 Ledger 內部篩選邏輯應遷移到可測試模組，避免 UI 與計算邏輯重複。

### 10.5.2 一筆交易多分類

`category_allocations_json` 格式：

```json
[
  { "category": "餐飲", "amount_hkd": 420 },
  { "category": "日用品", "amount_hkd": 180 }
]
```

規則：

- 分配總額必須等於交易 `amount_hkd`，容許 HK$0.01 四捨五入差異。
- 分類統計按分配比例計算個人實付；如有 AA 已收款，按比例分攤到各分類。
- 退款按相同分配比例扣減。
- 修改交易總額時，介面要提示重新分配或按比例調整，不可靜默令總額不一致。
- 匯出 Excel／CSV 要保留分配明細；舊匯出欄位仍顯示主要分類。
- 商戶規則只學習主要分類，避免一筆混合消費污染規則。

編輯畫面提供「拆分分類」模式，可新增／刪除分配行，並即時顯示剩餘未分配金額。

### 10.5.3 手動合併與拆開

在批量模式選擇兩筆交易後，可執行「合併為一筆」：

- 使用者選擇保留哪一筆作主交易。
- 另一筆寫入 `merged_into_id` 及 `deleted_at`，不永久刪除。
- 主交易保留較完整的商戶、付款方式、來源及備註。
- 合併前後快照寫入 Audit Log。
- 「拆開合併」可還原副交易及主交易原有欄位。
- 如兩筆金額不同，必須明確警告，不可自動改金額。

### 10.5.4 退款連結

- 退款交易可選擇連結原本消費，寫入 `refund_of_tx_id`。
- 原交易詳情顯示已退款金額及剩餘可退金額。
- 分類及商戶統計同時顯示毛支出、退款及淨支出。
- 連結錯誤時可解除，不影響交易本身。

### 10.5.5 收據附件（需 So 確認後啟用）

如 So 同意使用 Google Drive：

- 收據圖片存入專用 Drive 資料夾，檔名只用 transaction ID，不用商戶或金額。
- `attachment_refs_json` 只保存 Drive file ID、MIME type、大小及建立時間。
- 開啟附件時經 Apps Script 驗證 API token 後回傳，不公開 Drive 連結。
- 刪除交易時附件先跟隨回收桶保留；永久清除交易時才詢問是否一併刪除附件。
- OCR 完成後由使用者選擇是否保留原圖，預設不保留。

未確認 Drive 方案前，不應把圖片 base64 存入 Google Sheets。

### 10.5.6 設定頁資訊架構

將現有長設定頁分成四組，並加入 sticky sub-navigation：

1. **財務設定**：預算、帳戶、分類、固定支出入口、稅項、行程標籤
2. **自動化**：連線、健康中心、商戶規則、Telegram 通知
3. **資料與備份**：匯出、完整備份、還原、匯入、回收桶
4. **外觀與私隱**：主題、隱藏金額、PIN、自動上鎖

桌面使用左側或頂部子導覽；手機使用可橫向捲動的 chips。現有設定項目不可因重組而遺失。

### 10.5.7 手機與無障礙改善

- 所有主要觸控目標至少 44×44px，包括 quick approve、month switcher、sync 及 modal close。
- Swipe row 背後顯示動作標籤及圖示，例如「核對」及「編輯」。
- Transaction row 使用 button 語意或 `role="button"`、`tabindex="0"`，支援 Enter／Space。
- Donut legend 改為 button。
- Modal 開啟時 focus 第一個適當控制項，Tab 不離開 modal，關閉後回復原焦點。
- Toast 使用 `aria-live="polite"`；錯誤訊息使用適當 alert 語意。
- 支援 `prefers-reduced-motion`。
- 輔助文字最低字體及對比度要重新檢查；不可只靠顏色表達狀態。
- Light theme 下逐一檢查 badge、chart、progress、modal 及 toast 對比度。

### 10.5.8 私隱模式

- 頂欄加入眼睛圖示，可即時隱藏所有金額及敏感商戶名稱。
- 私隱模式狀態只存本機，不同步到後端。
- PIN 啟用時，可設定閒置 1／5／15 分鐘自動重新上鎖。
- App 切到背景時顯示模糊遮罩；回到前景後按設定決定是否需要 PIN。
- 私隱模式下，系統分享／截圖提示不可靠，不應宣稱能阻止截圖。

### 10.5.9 離線寫入隊列

第一版只支援離線新增、編輯及 soft delete：

- 每個操作產生 `client_mutation_id`。
- 操作先寫入 localStorage outbox，再嘗試送出。
- 後端以 `client_mutation_id` 保證 idempotency，重送不產生重複交易。
- 介面顯示「等待同步 N 項」及失敗原因。
- 網絡恢復或重新開啟 app 時自動重試。
- 如後端 `row_version` 已變更，停止自動覆寫，提示使用者選擇保留本機或伺服器版本。
- 批量刪除、還原備份及匯入不支援離線執行。

localStorage 有容量及清除風險；outbox 只保存操作資料，不保存 token。重要操作仍應在有網絡時完成。

### 10.5.10 驗收條件

- 可搜尋全部歷史並得到正確篩選總計。
- 多分類交易在總覽、分析、預算及匯出的總額一致。
- 合併後可完整拆開，統計回復合併前狀態。
- 退款連結後，毛支出、退款及淨支出正確。
- 設定頁四個分組在手機及桌面都可快速定位。
- 主要操作可用鍵盤完成，觸控目標符合 44px 要求。
- 離線新增交易後恢復網絡，只建立一筆交易。

---

## 11. 檔案改動地圖

實際檔案以實作時 code 為準，預計包括：

### 前端

- `index.html`
  - 健康狀態／私隱模式入口
  - Modal 及 toast accessibility 屬性
- `sw.js`
  - 每個小版本 bump `CACHE_NAME`
  - 登記新增模組
- `assets/js/state.js`
  - automation health、trash、statements、saved views、privacy、outbox 狀態
  - 支援 action toast／Undo
- `assets/js/api.js`
  - 新 API actions
  - Demo parity
  - backup／restore／import client
  - offline outbox
- `assets/js/parser-core.js`
  - cash-flow forecast
  - budget pace
  - global filter／summary
  - statement summary
  - month-close checklist
- `assets/js/shared-core.js`
  - 只加入前後端共用的 allocation、backup validation、dedup 或 health helpers
  - 修改後執行 sync-shared
- `assets/js/views/overview.js`
  - 健康狀態、安心可用金額、未來 14 日、預算節奏
- `assets/js/views/ledger.js`
  - 全域搜尋、篩選總計、儲存檢視、swipe labels、合併入口
- `assets/js/views/analytics.js`
  - 結單對帳、月底結算、現金流詳情
- `assets/js/views/settings.js`
  - 四組設定架構、資料安全中心、回收桶入口
- `assets/js/components/modals.js`
  - Audit history、分類分配、退款連結、健康詳情、還原／匯入預覽
- `assets/js/components/m3-modals.js`
  - 帳戶、分類及 AA 相關調整
- `assets/css/styles.css`
  - 新卡片、狀態列、時間線、設定子導覽、觸控目標、focus states、reduced motion
- `assets/js/demo-data.js`
  - 健康事件、回收桶、結單、現金流及多分類示範資料
  - Demo schema migration

### 後端

- `gas/Code.gs`
  - 新工作表及欄位 migration
  - AutomationEvents／AuditLog 寫入
  - soft delete／restore／purge／revert
  - backup／restore／import
  - statements
  - merge／unmerge／refund link
  - client mutation idempotency

### 文件與測試

- `AGENTS.md`
  - 每個小版本更新檔案地圖及 guardrails
- `docs/MILESTONE_6_PLAN.md`
  - 記錄已完成 phase 及重要決策變更
- `tests/parser-core.test.js`
  - 新增 pure function 單元測試
- `docs/SETUP_GUIDE.md`
  - 如新增 Drive 附件、備份還原或固定收入設定，補充操作說明

---

## 12. API 設計清單

### 新增 actions

- `getAutomationHealth`
- `listAuditLog`
- `listTrash`
- `restoreTransactions`
- `purgeTrash`
- `revertActionGroup`
- `exportBackup`
- `previewRestore`
- `applyRestore`
- `previewImport`
- `applyImport`
- `listStatements`
- `saveStatement`
- `mergeTransactions`
- `unmergeTransaction`
- `linkRefund`
- `saveSavedViews`（如決定跨裝置同步）

### 調整現有 actions

- `bootstrap`
  - 加入 automation health summary
  - 加入 statements
  - 預設不回傳已刪除交易
  - 回傳 trash count 及 last backup time
- `deleteTransaction`／`batchDeleteTransactions`
  - 改為 soft delete
  - 回傳 action group 及 undo expiry
- `updateTransaction`／`batchUpdateTransactions`
  - 寫入 Audit Log
  - 支援 category allocations
  - 檢查 `row_version`
- `syncGmail`
  - 回傳 started／completed 時間、added、merged、skipped、failed
- `ingest`
  - 記錄 automation event
  - 支援 `client_mutation_id` idempotency
- `settleSplit`
  - 寫入 Audit Log 並回傳 undo

所有新 action 都要沿用現有 token scope 檢查。`INGEST_TOKEN` 只可 ingest，不可讀取備份、Audit Log、回收桶或執行還原。

---

## 13. 測試計劃

### 單元測試

至少新增以下 pure-function tests：

- Automation health stale／warning／error／idle 判斷
- Soft-deleted 交易不計入統計、搜尋及匯出
- Undo snapshot 可回復單筆及批量修改
- Backup schema validation 及敏感欄位排除
- Restore preview 的新增／更新／衝突計算
- CSV import duplicate detection
- Cash-flow forecast：固定支出已入帳、未入帳、月底、閏年、31 日
- Budget pace 及 safe-to-spend
- Statement cycle、差額及 AA 口徑分離
- Month-close checklist
- Global filter 及 filtered summary
- Category allocations 總額、AA 比例及退款比例
- Merge／unmerge 資料回復
- Refund link 剩餘金額
- Offline mutation idempotency

### 後端驗證

每個 phase 完成後執行：

```zsh
node scripts/sync-shared.mjs --check
```

```zsh
node --input-type=module -e "import { runAllTests } from './tests/parser-core.test.js'; const r = runAllTests(); const f = r.filter(x => !x.passed); console.log('Passed:', r.length - f.length, 'Failed:', f.length); if (f.length) { console.error(f); process.exit(1); }"
```

```zsh
find assets/js tests sw.js scripts -type f \( -name '*.js' -o -name '*.mjs' \) | xargs -I{} node --check "{}" && node --input-type=commonjs -e "const fs=require('fs'), vm=require('vm'); new vm.Script(fs.readFileSync('gas/Code.gs','utf8'), {filename:'gas/Code.gs'}); console.log('Syntax OK');"
```

### 人手 QA

- Demo 模式完整走一次每個新流程。
- Live 測試帳本或備份副本走一次還原、匯入、刪除及 Undo。
- iPhone Safari 及主畫面 PWA：bottom sheet、swipe、鍵盤、safe area、離線重開。
- Desktop：鍵盤導覽、modal focus、設定子導覽。
- Dark／Light／System theme。
- 舊資料缺少新欄位時正常載入。
- 舊前端連接新後端時不報錯。
- 新前端在後端未部署時顯示清楚升級提示，不靜默失敗。

---

## 14. 部署與回復策略

每個小版本按以下次序：

1. 拉取最新 `main`，確認沒有另一位 agent 正在修改同一批檔案。
2. 完成 code、tests、文件及 cache bump。
3. 如有 shared-core 變更，執行 sync-shared 並檢查 `gas/Code.gs` diff。
4. 先部署 Apps Script 新版本，保留 Web App URL 不變。
5. 用 ping／bootstrap 驗證後端及新欄位 migration。
6. Push 前端到 GitHub，等待 GitHub Pages 更新。
7. 在 iPhone PWA 驗證新 cache 及主要流程。
8. 記錄 commit、Apps Script deployment version 及驗收結果。

回復原則：

- 前端問題：revert 前端 commit 並再次 bump cache。
- 後端問題：回復 Apps Script 至上一 deployment version；新增欄位及工作表保留，不刪除。
- 資料問題：使用 Audit Log、回收桶或部署前完整備份還原。
- 任何涉及取代還原或永久清除的操作，執行前必須有可下載的現況備份。

---

## 15. 風險與應對

### Google Sheets 效能

現有 `readObjects_` 會讀取整張工作表。AutomationEvents 及 Audit Log 長期增長後，bootstrap 不應回傳全部紀錄。

應對：

- Health summary 只讀取最近指定日數或最近 N 筆事件。
- Audit Log 分頁載入。
- 定期把舊事件摘要化；但永久刪除舊紀錄前要得到 So 同意。
- Bootstrap cache 必須在相關寫入後失效。

### 還原造成資料覆寫

應對：

- 預設合併還原。
- 取代還原需要預覽、現況備份及明確確認。
- 所有還原寫入 action group，可追蹤。

### 預測被誤解為實際結餘

應對：

- 使用「估算」、「預算可用額」等字眼。
- 顯示計算組成及信心度。
- 不把信用卡還款與消費重複扣除。

### 私隱資料外洩

應對：

- Audit／health details 只存摘要。
- 備份排除所有 token 及 PIN。
- 收據附件未確認前不啟用。
- Public repo 永遠不 commit `.clasp.json`、本機 ID、token 或私人資料。

### 功能範圍過大

應對：

- 按 6.0–6.5 分段交付。
- 每段有獨立驗收條件。
- 如時間不足，優先保留 6.1、6.2 及 6.3；6.5 的附件及離線隊列可延後。

---

## 16. 待 So 決定的事項與預設方案

以下事項不應阻塞 6.0 及 6.1；如 So 未有特別指示，按預設方案實作。

| 事項 | 預設方案 |
|---|---|
| 回收桶保留多久 | 30 日；到期不自動永久刪除 |
| 備份還原預設模式 | 合併還原；取代還原只作進階選項 |
| Safe-to-spend 依據 | 優先用分類預算；不足時用預計收入及目標儲蓄率 |
| 固定收入處理 | 只作預測及提醒，不自動當作已入帳 |
| 信用卡還款提醒 | App 內提醒；Telegram 預設關閉 |
| 收據原圖保留 | 預設不保留；Drive 附件待 So 確認 |
| 儲存檢視同步 | 第一版只存本機；之後再決定是否跨裝置 |
| Audit Log 保留 | 先完整保留；清理政策另行決定 |

---

## 17. 建議執行清單

- [x] 6.0：Bump cache、更新 AGENTS.md、完成可自動化 Milestone 5 QA（iPhone Safari 真機 console QA 待 So 裝置確認）
- [x] 6.1：AutomationEvents、AuditLog、soft delete、Undo、回收桶、健康中心
- [x] 6.2：完整備份、還原預覽、CSV 匯入預覽及整批 Undo
- [x] 6.3：固定收入預測、safe-to-spend、未來 14 日、預算節奏
- [x] 6.4：Statements、結單對帳、還款標記、月底結算清單
- [x] 6.5：全域搜尋、儲存檢視、多分類、合併／拆開、退款連結
- [x] 6.5：設定頁重組、觸控／無障礙、私隱模式、離線隊列
- [x] 每個 phase：unit tests、syntax check、Demo QA、文件更新（Live/iPhone QA 待 So 裝置驗收）
- [x] Milestone 6 完成後：更新 README、SETUP_GUIDE 及 AGENTS.md

---

## 18. 建議下一步

**6.0–6.5** 已按 So 批准完成實作及自動化驗證。下一步由 So 在 iPhone Safari／主畫面 PWA 驗收現金流、備份／匯入預覽、月結單對帳、全域篩選、多分類、合併／退款、私隱及離線隊列。唯一刻意例外係 Google Drive 收據附件：未確認資料夾、權限及保留期前保持停用。
