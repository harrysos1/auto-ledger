# Auto Ledger — Project Map

Zero-build vanilla ES module PWA (`index.html`, `sw.js`, `assets/js/*`) + Google Apps Script backend (`gas/Code.gs`), deployed via GitHub Pages.

## File & Line Map
- `index.html`: Shell, sidebar, modals (`#modal-backdrop`, `#confirm-backdrop`), PIN overlay.
- `sw.js`: Network-first Service Worker — **always bump `CACHE_NAME` and register new ESM modules on frontend edits**.
- `assets/js/shared-core.js`: Single source of truth for pure FX table, amount parsing, generic merchant guards, dedup, and refund-aware spend aggregation (synced into `gas/Code.gs` via `node scripts/sync-shared.mjs`).
- `assets/js/config.js`: Categories, sources, currency metadata (sourced from `shared-core.js`), HKT helpers (`formatHktDate`, `formatHktTime`, `formatHktTimestamp`, `normalizeTransactionDateTime`).
- `assets/js/parser-core.js`: HSBC/PayMe/Apple Wallet email & SMS parsing, boilerplate stripping, transfer detection, monthly stats, local insights (re-exports shared helpers from `shared-core.js`).
- `assets/js/api.js`: `LedgerApi`, Demo vs Live storage, GAS `text/plain;charset=utf-8` POST calls, Telegram notification settings.
- `assets/js/state.js`: Shared reactive `state`, HKT month helpers, toast/chrome updaters, and cycle-free shell handler registry (`registerAppHandlers`).
- `assets/js/components/modals.js`: Currency picker, Confirm modal, Edit modal, Quick Add modal, Recurring modal.
- `assets/js/views/overview.js`: Overview KPIs, review banner, budget bars, Donut + Daily Trend charts.
- `assets/js/views/ledger.js`: Ledger filters, grouped list, inline quick-approve, batch modals.
- `assets/js/views/analytics.js`: 6-month trend, payment method breakdown, Top 10 merchants, Recurring CRUD list.
- `assets/js/views/settings.js`: Export Center, Live/Demo & PIN config, Telegram Bot settings, Budgets editor, Rules list.
- `assets/js/app.js`: Slim entry point (~185L) — shell bootstrap, navigation routing, manual sync, PIN gate, URL hash setup.
- `assets/js/charts.js`, `assets/js/exporter.js`, `assets/js/demo-data.js`, `assets/css/styles.css`.
- `gas/Code.gs`: Apps Script backend (read targeted slices — includes generated `SharedCore` block, setup/triggers, Web App router, batch endpoints, ingestion/dedup/rules, Gmail sync, recurring, Gemini AI, FX & Sheets CRUD, Telegram alerts).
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
