# Auto Ledger — Project Map

Zero-build vanilla ES module PWA (`index.html`, `sw.js`, `assets/js/*`) + Google Apps Script backend (`gas/Code.gs`), deployed via GitHub Pages.

## File & Line Map
- `index.html`: Shell, sidebar, mobile dock (`#mobile-review-badge`), modals (`#modal-backdrop`, `#confirm-backdrop`), PIN overlay, self-hosted `./assets/vendor/chart.umd.min.js`.
- `sw.js`: Network-first Service Worker (`CACHE_NAME = 'auto-ledger-v14'`, precaches `chart.umd.min.js` + `components/m3-modals.js` while keeping `xlsx.full.min.js` lazy) — **always bump `CACHE_NAME` and register new ESM modules on frontend edits**.
- `assets/js/shared-core.js`: Single source of truth (24 exports) for pure FX table, amount parsing, generic merchant guards, email boilerplate/raw merchant helpers, prioritized `matchMerchantRule`, recurring ±3-day / ≤HK$1 dedup, refund-aware spend aggregation, statement-cycle windowing (`getStatementCycleWindow`, `matchAccountForTx`), cash-basis AA helpers (`parseLinkedAllocations`, `formatLinkedAllocations`, `computePendingSplitHkd`), and `#Tag` normalization (synced into `gas/Code.gs` via `node scripts/sync-shared.mjs`).
- `assets/js/config.js`: 20-key `CATEGORY_ICONS`, dynamic runtime categories (`DEFAULT_CATEGORIES`, `setRuntimeCategories`, `getActiveCategories`, `getAllCategories`, `renderIconByKey`), sources, `normalizePaymentMethod` / `getPaymentMethodColor`, currency metadata, HKT helpers.
- `assets/js/parser-core.js`: HSBC/PayMe/Apple Wallet email & SMS parsing, transfer detection, `computeMonthlyStats`, `computeRangeStats`, `computeAccountCycles`, `computeSplitSummary`, `computeTripRollups`, local insights (re-exports 24 helpers from `shared-core.js`).
- `assets/js/api.js`: `LedgerApi`, Demo vs Live storage (`DEMO_STATE` v3), GAS `text/plain;charset=utf-8` POST calls, `INGEST_TOKEN` connection guard, 12-month `bootstrap` metadata (`accounts`, `categories`, `defaultTripTag`), `loadTransactionsByRange`, `saveAccounts`, `saveCategories`, `saveDefaultTripTag`, `settleSplit`, Telegram notification settings.
- `assets/js/state.js`: Shared reactive `state` (with `accounts`, `categories`, `defaultTripTag`, `filters.tag`, `paymentChartMode`, `loadedSince`, `hasOlderTransactions`), HKT month helpers, toast/chrome updaters (desktop + mobile review badges), and cycle-free shell handler registry (`registerAppHandlers`).
- `assets/js/components/modals.js`: Currency picker, Confirm modal, Edit modal (with `#btn-settle-from-edit` lazy-loading `m3-modals.js`), Quick Add modal (auto-filled `#add-tags` from `defaultTripTag`), Recurring modal, and `openRuleModal`.
- `assets/js/components/m3-modals.js`: `openAccountModal`, `openCategoryModal`, and 1-to-many `openSettleSplitModal` (lazy-imported by `modals.js`/`ledger.js` to avoid circular ESM graphs).
- `assets/js/views/overview.js`: Overview KPIs (including `待收 AA` pill & `預設行程 #Tag` badge), review banner, dynamic category budget bars, Donut + Daily Trend charts.
- `assets/js/views/ledger.js`: IME-safe persistent `#ledger-search` shell, cross-month `#ledger-tag-filter` + dynamic categories, grouped list with pending AA pill / inline `結算 AA` / clickable `#tag` chips, non-destructive `#batch-add-tag` bulk modal.
- `assets/js/views/analytics.js`: 6-month trend, `付款工具` / `入帳渠道` breakdown toggle, Top 10 merchants, Recurring CRUD list, **卡片與帳戶週期**, **AA 拆帳與待收結算** (1-to-many settlement), and **行程／專案帳本 (#Tags)** with CSV/Excel export & Ledger jump.
- `assets/js/views/settings.js`: Range-aware Export Center (lazy SheetJS `.xlsx`), Live/Demo & PIN config, Telegram Bot settings, dynamic Budgets HKD + `%` threshold editor, Rules CRUD, **預設行程標籤** bar, **卡片與帳戶設定**, and **自訂分類與圖示** (including 1-click `+ 稅務` and protected `其他`).
- `assets/js/app.js`: Slim entry point — blocking `initPinGate()` before setup/load, hydrating `accounts`/`categories`/`defaultTripTag` + `setRuntimeCategories`, navigation routing, manual sync, 6-month/range `ensureHistoryLoaded`, URL hash setup.
- `assets/js/charts.js`, `assets/js/exporter.js` (CSV/XLSX with `拆帳對象`, `待收AA(HKD)`, `標籤`, `關聯帳目`), `assets/js/demo-data.js`, `assets/css/styles.css`, `assets/vendor/chart.umd.min.js`, `assets/vendor/xlsx.full.min.js`.
- `gas/Code.gs`: Apps Script backend (generated `SharedCore`, additive `ensureColumns_` preserving `A:S` and appending `T:W`, `Accounts`/`Categories` sheets, dynamic active categories in `classifyWithGemini_`, `settleSplit_` 1-to-many LockService handler with zero rule creation, `default_trip_tag`, non-destructive `addTag` batch update, Web App router + chunked `CacheService`).
- `scripts/sync-shared.mjs`: Dev-only zero-dependency sync + drift/mojibake guard (`--check`).
- `tests/parser-core.test.js`: Unit tests exporting `runAllTests()`.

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
