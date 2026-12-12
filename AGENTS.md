# Auto Ledger — Project Map

Zero-build vanilla ES module PWA (`index.html`, `sw.js`, `assets/js/*`) + Google Apps Script backend (`gas/Code.gs`), deployed via GitHub Pages.

## File & Line Map
- `index.html`: Shell, sidebar, mobile dock (`#mobile-review-badge`), modals (`#modal-backdrop`, `#confirm-backdrop`), PIN overlay, self-hosted `./assets/vendor/chart.umd.min.js`.
- `sw.js`: Network-first Service Worker (`CACHE_NAME = 'auto-ledger-v18'`, precaches `chart.umd.min.js` + `ocr.js` + `components/m3-modals.js` while keeping `xlsx.full.min.js` lazy) — **always bump `CACHE_NAME` and register new ESM modules on frontend edits**.
- `assets/js/shared-core.js`: Single source of truth (52 exports) for pure FX table, amount parsing, generic merchant guards, email boilerplate/raw merchant helpers, prioritized `matchMerchantRule`, recurring ±3-day / ≤HK$1 dedup, refund-aware spend aggregation, statement-cycle windowing (`getStatementCycleWindow`, `matchAccountForTx`), cash-basis AA helpers (`parseLinkedAllocations`, `formatLinkedAllocations`, `computePendingSplitHkd`), `#Tag` normalization, `normalizeOcrDraft`, Milestone 6.1 trust helpers (`isDeletedTransaction`, `activeTransactions`, `computeAutomationHealth`, `formatClassificationMeta`, `buildAuditDiff`, `isTrashPurgeEligible`), and safe amount calculator (synced into `gas/Code.gs` via `node scripts/sync-shared.mjs`).
- `assets/js/config.js`: 20-key `CATEGORY_ICONS`, dynamic runtime categories (`DEFAULT_CATEGORIES`, `setRuntimeCategories`, `getActiveCategories`, `getAllCategories`, `renderIconByKey`), sources, `normalizePaymentMethod` / `getPaymentMethodColor`, currency metadata, HKT helpers.
- `assets/js/parser-core.js`: HSBC/PayMe/Apple Wallet email & SMS parsing, transfer detection, `computeMonthlyStats`, `computeRangeStats`, `resolveAnalyticsPeriod`, `computePeriodAnalytics`, `computeRecurringSchedule`, `computeAccountCycles`, `computeSplitSummary`, `computeTripRollups`, local insights (re-exports all 52 helpers from `shared-core.js`; deleted rows are excluded from stats/split/trip/account analytics).
- `assets/js/ocr.js`: Client-side image decode (`createImageBitmap` + Safari fallback), `computeResizeDimensions`, offscreen `<canvas>` JPEG compression (`1024px`, `0.72`), and `normalizeOcrDraft` re-export.
- `assets/js/api.js`: `LedgerApi`, Demo vs Live storage (`DEMO_STATE` v4 with additive migration), GAS `text/plain;charset=utf-8` POST calls (with `AbortController` timeout support), `INGEST_TOKEN` connection guard, 12-month `bootstrap` metadata plus automation health/trash count, `loadTransactionsByRange`, soft delete/restore/trash purge, audit-backed Undo, `saveAccounts`, `saveCategories`, `saveDefaultTripTag`, `settleSplit`, `parseReceiptImage`, Telegram notification settings. Demo mirrors Live trust behaviour.
- `assets/js/state.js`: Shared reactive `state` (with `accounts`, `categories`, `defaultTripTag`, `automationHealth`, `trashCount`, `lastSync`, `filters.tag`, `analyticsPeriod`, `paymentChartMode`, `loadedSince`, `hasOlderTransactions`), HKT month helpers, action/Undo toast + chrome updaters, dark/light/system theme helpers, and cycle-free shell handler registry (`registerAppHandlers`).
- `assets/js/components/modals.js`: Currency picker (with `.setCode`), Confirm modal, automation health centre, trash and Audit Log modals, classification-source display, audit-backed Undo toast helper, Edit modal (with `#btn-settle-from-edit`), Quick Add modal (amount calculator, auto-filled `#add-tags` + Live-only Gemini Vision OCR upload), Recurring modal, `openRuleModal`, and Milestone 5 Triage Inbox (mobile bottom-sheet presentation via modal CSS).
- `assets/js/components/m3-modals.js`: `openAccountModal`, `openCategoryModal`, and 1-to-many `openSettleSplitModal` with audit-backed Undo (lazy-imported by `modals.js`/`ledger.js` to avoid circular ESM graphs).
- `assets/js/views/overview.js`: Overview KPIs (including `待收 AA` pill & `預設行程 #Tag` badge), automation-health status strip, review/Triage banner, dynamic category budget bars, Donut + Daily Trend charts.
- `assets/js/views/ledger.js`: IME-safe persistent `#ledger-search` shell, cross-month `#ledger-tag-filter` + dynamic categories, grouped list with pending AA pill / inline `結算 AA` / clickable `#tag` chips, mobile swipe (right = verify review item or edit, left = edit), quick verify, batch verify/categorize/soft-delete with Undo, and non-destructive `#batch-add-tag` bulk modal.
- `assets/js/views/analytics.js`: Multi-period switcher (`本月`/`近3個月`/`近6個月`/`本年 YTD`/`自訂區間`, lazy `ensureHistoryLoaded`), 5 KPI cards, income/expense/investment bar trend, Top 5 category trend lines + MoM deltas, `付款工具`/`入帳渠道` breakdown, Top 10 merchants, Recurring annual burn + 14-day upcoming renewals + CRUD, **卡片與帳戶週期**, **AA 拆帳與待收結算**, and **行程／專案帳本 (#Tags)**.
- `assets/js/views/settings.js`: Range-aware Export Center (lazy SheetJS `.xlsx`, deleted rows excluded, classification columns included), Live/Demo & PIN config, automation health/trash/Audit Log entry card, dark/light/system theme switcher, Telegram Bot settings, dynamic Budgets HKD + `%` threshold editor, Rules CRUD, **預設行程標籤** bar, **卡片與帳戶設定**, and **自訂分類與圖示** (including 1-click `+ 稅務` and protected `其他`).
- `assets/js/app.js`: Slim entry point — blocking `initPinGate()` before setup/load, hydrating `accounts`/`categories`/`defaultTripTag`/`automationHealth`/`trashCount`/`lastSync` + `setRuntimeCategories`, navigation routing, manual sync, 6-month/range `ensureHistoryLoaded`, URL hash setup.
- `assets/js/charts.js` (`renderCategoryDonut`, `renderDailyTrendChart`, `renderSixMonthChart` with investment bars, `renderCategoryTrendChart`, `renderPaymentMethodChart`), `assets/js/exporter.js`, `assets/js/demo-data.js` (12-month Demo history plus automation events, Audit Log sample, classification metadata and trash sample), `assets/css/styles.css` (including mobile bottom-sheet modal, swipe hints, calculator, themes and trust UI), `assets/vendor/chart.umd.min.js`, `assets/vendor/xlsx.full.min.js`.
- `gas/Code.gs`: Apps Script backend (generated `SharedCore`, additive `ensureColumns_`/`ensureTrustFoundation_`, `Accounts`/`Categories`/`AutomationEvents`/`AuditLog` sheets, classification source/confidence/reason, automation-event recording, health payload, soft delete/restore/explicit trash purge, audit-backed action-group Undo, dynamic active categories in `classifyWithGemini_`, `settleSplit_`, `parseReceiptImage_` + `callGeminiMultimodal_` + `imageBase64` log redaction, `default_trip_tag`, non-destructive `addTag`, Web App router + chunked `CacheService`). Normal transaction deletion must remain soft delete; permanent purge is only via explicit `purgeTrash` confirmation and must never run automatically.
- `scripts/sync-shared.mjs`: Dev-only zero-dependency sync + drift/mojibake guard (`--check`).
- `tests/parser-core.test.js`: Unit tests exporting `runAllTests()` (70 tests after Milestone 6.5, including health, soft-delete exclusion, classification/audit sanitization and Demo Undo).

## Verification Commands
```zsh
# Shared-core parity & UTF-8 mojibake check
node scripts/sync-shared.mjs --check

# Unit tests (must explicitly invoke runAllTests())
node --input-type=module -e "import { runAllTests } from './tests/parser-core.test.js'; const r = runAllTests(); const f = r.filter(x => !x.passed); console.log('Passed:', r.length - f.length, 'Failed:', f.length); if (f.length) { console.error(f); process.exit(1); }"

# Full JS/MJS syntax + Apps Script syntax check
find assets/js tests sw.js scripts -type f \( -name '*.js' -o -name '*.mjs' \) | xargs -I{} node --check "{}" && node --input-type=commonjs -e "const fs=require('fs'), vm=require('vm'); new vm.Script(fs.readFileSync('gas/Code.gs','utf8'), {filename:'gas/Code.gs'}); console.log('Syntax OK');"
```

## Guardrails
- Keep `assets/js/shared-core.js` pure and GAS-safe (no `?.` or `??`), and run `node scripts/sync-shared.mjs` after edits.
- Keep `assets/js/parser-core.js` and `gas/Code.gs` parsing logic in sync.
- Normalize both `Date` objects and UTC ISO strings to HKT (`+08:00`) in backend & frontend.
- **Public repo**: NEVER commit `.gdrive-sync.json`, `gas/.clasp.json`, or `.agents/rules/local-ids.md`.


## Milestone 6.2–6.5 Notes
- Backup schema v2 (`exportBackup` / `previewRestore` / `applyRestore`) includes all transactions including trash by default, rules, budgets, recurring, accounts, categories, statements, saved views and non-secret settings; secrets/PIN/Telegram credentials are excluded. Merge restore is default; replace requires current-backup confirmation, exact `取代還原`, audit and honest partial-failure reporting.
- CSV import (`previewImport` / `applyImport`) supports Auto Ledger and generic bank/card CSV mapping, duplicate preview, `needs_review` default, one audit action group and whole-batch Undo. It must not auto-create merchant rules.
- Cash-flow forecast is budget-first safe-to-spend with projected month-end range/confidence/assumptions and next-14-days timeline. Fixed income is forecast-only; card repayment and already-logged recurring items must not be double-counted.
- `Statements` sheet/model/API generates cycles from credit-card statement/due days, reconciles gross spend minus refunds plus explicit `[對帳調整]` adjustments (not AA personal net), supports paid transfer linking, in-app due reminders, optional Telegram reminders default off, and month-end close checklist.
- Ledger global filters/saved views, multi-category allocations, manual merge/unmerge, refund linking, Settings four-group IA, privacy hide-amounts/auto-lock/background blur, and offline outbox with `client_mutation_id` idempotency/conflict handling are implemented with Demo parity.
- Receipt Drive attachment remains intentionally disabled pending So confirming Drive folder, permissions and retention. Do not upload receipt originals or store image base64 in Sheets.
