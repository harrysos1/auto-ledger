# Auto Ledger — Project Map

Zero-build vanilla ES module PWA (`index.html`, `sw.js`, `assets/js/*`) + Google Apps Script backend (`gas/Code.gs`), deployed via GitHub Pages.

## File & Line Map (Read Targeted Slices Only)
- `index.html` (160L): Shell, sidebar, modals (`#modal-backdrop`, `#confirm-backdrop`), PIN overlay.
- `sw.js` (58L): Network-first Service Worker — **always bump `CACHE_NAME` on frontend edits**.
- `assets/js/config.js` (246L): Categories, sources, FX rates, HKT helpers (`formatHktDate`, `formatHktTime`, `formatHktTimestamp`, `normalizeTransactionDateTime`).
- `assets/js/parser-core.js` (774L): HSBC/PayMe email & SMS parsing, boilerplate stripping, transfer detection, dedup, monthly stats, local insights.
- `assets/js/api.js` (467L): `LedgerApi`, Demo vs Live storage, GAS `text/plain;charset=utf-8` POST calls, Telegram notification settings.
- `assets/js/app.js` (2,327L — **do NOT full-read; read targeted slices**):
  - Helpers/state: L1–233 | `renderOverview`: L234–460 | `renderLedger` & batch ops: L461–981
  - `renderAnalytics`: L982–1162 | `renderSettings`: L1163–1572
  - Modals (`openConfirmModal`, `openEditModal`, `openQuickAddModal`, `openRecurringModal`): L1573–2149
  - Init, sync, PIN & hash setup: L2150–2327
- `assets/js/charts.js` (276L), `assets/js/exporter.js` (127L), `assets/js/demo-data.js` (167L), `assets/css/styles.css` (1,652L).
- `gas/Code.gs` (1,212L — **read targeted slices**):
  - Setup/triggers: L31–162 | Web App (`doGet`/`doPost`/`routeAction_`): L163–249 | Ingestion/dedup/rules: L250–445
  - HSBC/PayMe Gmail sync & parser: L446–798 | Recurring: L799–835 | Gemini AI: L836–935
  - FX, HKT normalization (`formatDateHkt_`, `formatTimestampHkt_`, `normalizeSheetCell_`) & Sheets CRUD: L936–1212
- `tests/parser-core.test.js` (444L): Unit tests exporting `runAllTests()`.

## Verification Commands
```zsh
# Unit tests (must explicitly invoke runAllTests())
node --input-type=module -e "import { runAllTests } from './tests/parser-core.test.js'; const r = runAllTests(); const f = r.filter(x => !x.passed); console.log('Passed:', r.length - f.length, 'Failed:', f.length); if (f.length) { console.error(f); process.exit(1); }"

# Apps Script syntax check
node -e "const fs=require('fs'); new Function(fs.readFileSync('./gas/Code.gs','utf8')); console.log('Syntax OK');"
```

## Guardrails
- Keep `assets/js/parser-core.js` and `gas/Code.gs` parsing logic in sync.
- Normalize both `Date` objects and UTC ISO strings to HKT (`+08:00`) in backend & frontend.
- **Public repo**: NEVER commit `.gdrive-sync.json`, `gas/.clasp.json`, or `.agents/rules/local-ids.md`.
