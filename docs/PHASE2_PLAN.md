# Auto Ledger — Phase 2 Upgrade Plan (Desktop Antigravity Handoff)

> **Baseline**: Phase 1 audit remediation is complete, verified (`Passed: 100 Failed: 0`, `68` `SharedCore` exports, Browser QA `0` errors), and pushed to `main` at commit `2a8473a` (`sw.js` `CACHE_NAME = 'auto-ledger-v29'`).
> **Purpose**: This document is the self-contained handoff plan for **Desktop Antigravity** to implement **Phase 2 (UX, Financial Copilot, and Net Worth Snapshots)** without losing context.

---

## Guardrails (Must Follow)
1. **Shared Core Parity**: Keep `assets/js/shared-core.js` pure and GAS-safe (no `?.` or `??`). After any edit, run `node scripts/sync-shared.mjs` and verify with `node scripts/sync-shared.mjs --check`.
2. **Live Data Safety**: Never auto-modify or auto-delete existing `Transactions` rows on the Live Google Sheet. All new Sheets/columns must be additive (`ensureColumns_` / additive sheet creation).
3. **GAS Backend Discipline**: Protect every mutating handler in `gas/Code.gs` with reentrant `withScriptLock_`, sanitize written values with `sanitizeSheetValue_`, apply `@` text number formats to `date` / `ym` / `last_run_ym` columns, and invalidate `BootstrapCache` cleanly.
4. **Demo Parity & Privacy**: Every new Live API feature must have matching Demo storage behaviour (`assets/js/api.js` + `assets/js/demo-data.js`), respect `body.privacy-mode` blur in `assets/css/styles.css`, and work cleanly in both **Dark** and **Light** themes on **Mobile (`390×844`)** and **Desktop (`1280×800`)**.
5. **PWA Cache & Mobile UI**: Keep the 5-slot iOS bottom dock (`#dock-add-btn`, no floating `#fab-add`), use `assets/js/collapsible.js` for new collapsible sections, and bump `CACHE_NAME` in `sw.js` (`auto-ledger-v29` → `auto-ledger-v30`+) on frontend changes.

---

## Workstream A — 零摩擦每日記帳 (Zero-Friction Daily Capture)

### A1. Triage Inbox 一鍵改商戶名＋鍵盤快捷鍵
- **Target**: `assets/js/components/modals.js` (`openTriageModal`)
- **Changes**:
  - Add an inline editable merchant input inside the Triage card so `$0` / `needs_review` items can rename the merchant before verifying, plus an optional checkbox **"記住此商戶規則"** to upsert a `MerchantRules` entry.
  - Add keyboard shortcuts when Triage Modal is active (and focus is not inside `<input>`/`<select>`/`<textarea>`): `Enter` / `V` = Verify & Next, `S` = Skip, `E` = Open Full Edit, `Escape` = Close.
  - Keep existing busy/double-submit guards and `state.fxRates` passing intact.

### A2. Quick Add 折疊 AA 與 `#Tags`
- **Target**: `assets/js/components/modals.js` (`openQuickAddModal`)
- **Changes**:
  - Group optional AA split (`split_type`, `my_share_hkd`) and `#Tags` inside a sleek collapsed-by-default collapsible section (`assets/js/collapsible.js`) with a visible summary (e.g. active tag or `個人全額`), keeping 1-handed iPhone entry ultra-compact while auto-opening if pre-filled (e.g. `defaultTripTag` or OCR draft).

### A3. 以自訂 Modal 取代所有原生 `window.prompt()`
- **Target**: Search all `prompt(` / `window.prompt(` usages in `assets/js/` (e.g. `views/ledger.js` saved view / bulk tag, `views/settings.js`, etc.).
- **Changes**:
  - Add a reusable `openInputModal({ title, label, placeholder, defaultValue, confirmText, validate })` helper in `assets/js/components/modals.js` (using `#modal-backdrop`, `trapModalFocus`, and `Escape` isolation).
  - Replace every native `window.prompt()` call so iOS standalone PWA never triggers jarring native browser dialogs.

### A4. 頂欄離線 Outbox 狀態膠囊
- **Target**: `index.html`, `assets/js/state.js`, `assets/js/app.js`, `assets/js/api.js`, `assets/css/styles.css`
- **Changes**:
  - Render a compact topbar status pill when `Api.getOutbox().length > 0` (showing pending count, e.g. `離線待同步 (2)`, or conflict warning badge if any item has `conflict`).
  - Clicking the pill triggers immediate `Api.flushOutbox()` or opens a lightweight conflict resolution modal using existing `resolveOutboxConflict`.

---

## Workstream B — 財務 Copilot (Proactive Insights & Onboarding)

### B1. 自動偵測重複開支 & 漲價異常提醒
- **Target**: `assets/js/shared-core.js`, `assets/js/parser-core.js`, `assets/js/views/overview.js`, `assets/js/views/analytics.js`, `assets/js/components/modals.js`
- **Changes**:
  - Add pure functions in `shared-core.js` (and re-export in `parser-core.js`):
    - `detectRecurringCandidates(transactions, recurringList)`: Detect active expense merchants appearing in >= 2 distinct consecutive/recent months on a similar day-of-month (±4 days) with similar amount (±10% or ≤HK$15) that are not already covered by `recurringList` (`findRecurringOccurrenceTransaction` / signature check).
    - `detectSubscriptionPriceChanges(transactions, recurringList)`: Flag active recurring or repeating subscription merchants whose latest charge increased by >= 5% (and >= HK$5) vs previous charge.
  - Surface actionable Copilot cards in Analytics (`帳單與月結`) and Overview (`AI 消費洞察`) with a 1-click **"加入固定排程"** button that opens `openRecurringModal` pre-filled with merchant, amount, category, payment method, and day-of-month.

### B2. 從現有 `payment_method` 一鍵引導設定信用卡帳戶與月結日
- **Target**: `assets/js/shared-core.js`, `assets/js/views/analytics.js`, `assets/js/views/settings.js`, `assets/js/components/m3-modals.js`
- **Changes**:
  - Add pure helper `findUnconfiguredCardPaymentMethods(transactions, accounts)` in `shared-core.js` to identify frequently used card/bank `payment_method` strings (e.g. `HSBC Visa`, `HSBC Red`, `Red Card`, etc.) that return `null` from `matchAccountForTx(tx, accounts)` (excluding cash/Octopus/PayMe/FPS unless user wants them).
  - Show a compact setup prompt in Analytics `帳單與月結` (and Settings `帳戶管理`) with a 1-click **"設定月結日啟用對帳"** action that opens `openAccountModal` pre-filled with `type: 'credit_card'`, `name`, and `aliases` so `Statements` reconciliation activates effortlessly.

---

## Workstream C — 資產淨值快照 (Net Worth Snapshots)

### C1. 資料模型與雙端儲存 (`gas/Code.gs` + `api.js` + `demo-data.js`)
- **Schema**:
  - Sheet `NetWorthSnapshots` (additive): `id`, `ym` (`@` text `YYYY-MM`), `date` (`@` text `YYYY-MM-DD`), `account_name`, `kind` (`cash` | `investment` | `debt`), `balance_hkd`, `note`, `updated_at`.
  - Backend actions in `gas/Code.gs`: `saveNetWorthSnapshot` (reentrant `withScriptLock_`, `sanitizeSheetValue_`, `@` text format on `ym`/`date`, cache invalidation), included in `bootstrap` payload and `exportBackup` v2 / `applyRestore_` (`merge` & `replace`).
  - Full Demo parity in `assets/js/api.js` and sample 6-month history in `assets/js/demo-data.js`.

### C2. Net Worth UI 與趨勢圖 (`views/analytics.js` + `charts.js` + `components/m3-modals.js`)
- **Changes**:
  - Add a **"資產淨值 (Net Worth)"** collapsible section in Analytics `趨勢圖表` showing:
    - Latest Net Worth KPI (`總資產 − 總負債`), month-over-month delta, and breakdown (`現金 / 投資 / 負債`).
    - Line/bar trend chart in `assets/js/charts.js` using `getChartThemeColors()` (Dark & Light readable) and `destroyAllCharts()` cleanup.
    - **"記錄本月快照"** modal in `assets/js/components/m3-modals.js` that pre-populates last month's accounts/balances for fast 10-second monthly updates.
  - Ensure all Net Worth numbers and the Net Worth chart canvas blur cleanly under `body.privacy-mode`.

---

## Verification & Release Checklist
1. `node scripts/sync-shared.mjs --check` → `0` drift, `0` mojibake.
2. Add unit tests in `tests/parser-core.test.js` for `detectRecurringCandidates`, `detectSubscriptionPriceChanges`, `findUnconfiguredCardPaymentMethods`, and Net Worth aggregation/Demo CRUD; run `runAllTests()` → `0` failures.
3. Full syntax check (`node --check` on all JS/MJS + `vm.Script` on `gas/Code.gs`).
4. Browser QA in Demo mode on **Desktop (`1280×800`)** & **Mobile (`390×844`)** in both **Dark & Light** themes (`0` console errors, `scrollWidth <= innerWidth`, Privacy Mode blur verified).
5. Bump `CACHE_NAME` in `sw.js` (`auto-ledger-v30`), commit & push to GitHub `main`, sync updated files to Google Drive (`Antigravity Remote Hub/websites/auto-ledger`), and remind user to deploy a **New version** in Google Apps Script if `gas/Code.gs` changed.
