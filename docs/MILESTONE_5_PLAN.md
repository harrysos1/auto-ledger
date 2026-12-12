# Auto Ledger v2.0 — Milestone 5 Implementation Plan (Remaining)

> Exported from remote agent session on 2026-12-12.  
> Milestones 1, 1.5, 2, 3, and 4 are already completed, verified, and pushed to `main`.  
> Current baseline: `sw.js` (`auto-ledger-v15`), `shared-core.js` (25 exports synced to `gas/Code.gs`), `55 / 55` unit tests passing, `GAS_VM_SMOKE_OK`.

---

## Goal: Milestone 5 — Phase 4 (Native-Feel Mobile PWA UX)

Upgrade the mobile and desktop PWA experience with rapid triage, native-feeling bottom sheets and swipe gestures, an inline safe arithmetic calculator, and Dark / Light / System theme support — while staying strictly **Zero-Build Static PWA + GAS**.

---

## Proposed Changes

### P4.1 Triage Inbox (`modals.js`, `overview.js` / `ledger.js`, `styles.css`)
- **Card-Stack Rapid-Review Modal (`1 / N`)**:
  - Triggered from Overview's review banner / Ledger's pending review pill when `needs_review` items exist.
  - Auto-focuses the amount field for `$0` Octopus drafts (`isPendingOctopusAmount`).
  - Provides 1-tap actions:
    - `✓ 確認` (marks `verified`)
    - `÷2 AA 拆帳` (splits `recovered_hkd = amount_hkd / 2`, `my_share_hkd = amount_hkd / 2`, or sets `split_expected_hkd`)
    - Quick category chip confirm (updates `category` + marks `verified`, with optional `learnRule`)
    - `略過` (advances to next card without modifying)
    - `刪除` (with confirmation or optimistic advance)
  - Optimistically advances to the next pending item and updates `updateTopbarChrome()` + current view on completion.

### P4.2 Mobile Bottom Sheets & Swipe Gestures (`styles.css`, `ledger.js`, `modals.js`)
- **Mobile Bottom Sheets (`@media (max-width: 768px)`)**:
  - Anchor `#modal-panel` to the bottom of the viewport with `22px` top border-radius, a subtle drag pill indicator at top, and `padding-bottom: calc(20px + env(safe-area-inset-bottom))`.
- **`.tx-row` Touch Swipe Gestures (`ledger.js`, `styles.css`)**:
  - Swipe right (`> 64px`): quick verify (`verified`) or AA `÷2`.
  - Swipe left (`> 64px`): quick recategorize or delete.
  - **iOS Safari Guards**:
    - 24px left/right edge exclusion (`startX < 24 || startX > window.innerWidth - 24`) so iOS Safari edge back-swipe is never hijacked.
    - Horizontal axis lock (`|dx| > 12 && |dx| > |dy| * 1.4`).
    - Strictly disabled when `state.batchMode === true`.

### P4.3 Inline Safe Calculator (`shared-core.js`, `modals.js`, `styles.css`)
- **Pure Safe Arithmetic Parser (`evaluateSimpleMath` in `shared-core.js`)**:
  - Recursive-descent arithmetic parser supporting `+`, `-`, `*`, `/`, parentheses `()`, decimals, and unary minus — **strictly NO `eval` or `new Function`**, GAS-safe (no `?.` / `??`), and returning `null` on invalid/injection inputs.
  - Run `node scripts/sync-shared.mjs` after adding to `shared-core.js`.
- **UI Integration (`modals.js`)**:
  - Wire `evaluateSimpleMath()` into amount & AA inputs (`type="text" inputmode="decimal"`) in Quick Add and Edit modals.
  - Show live `= HK$...` preview and compact `+ − × ÷ ÷2 =` toolbar.

### P4.4 Dark / Light / System Theme (`index.html`, `styles.css`, `state.js`, `settings.js`, `charts.js`)
- **Pre-paint Theme Bootstrap (`index.html`)**:
  - Inline `<script>` in `<head>` reading `localStorage` theme preference (`dark` | `light` | `system`, defaulting to `dark`) and setting `document.documentElement.dataset.theme` + `<meta name="theme-color">` before first paint to prevent FOUC.
- **CSS & Chart.js Theme Support (`styles.css`, `charts.js`, `settings.js`)**:
  - Add `[data-theme="light"]` CSS variable overrides in `styles.css`.
  - Add theme switcher (`深色 | 淺色 | 跟隨系統`) in `settings.js`.
  - Make `charts.js` grid/tick/tooltip colors theme-aware when rendering Chart.js canvases.

### Cache & Docs (`sw.js`, `AGENTS.md`, `tests/parser-core.test.js`)
- Bump `sw.js` `CACHE_NAME` to `'auto-ledger-v16'`.
- Add unit tests in `tests/parser-core.test.js` for `evaluateSimpleMath()` (valid expressions, operator precedence, division by zero, injection rejection) and Triage / Theme helpers.
- Update `AGENTS.md` File & Line Map.

---

## Verification Checklist
1. `node scripts/sync-shared.mjs --check` (26 exports, 0 mojibake).
2. `runAllTests()` in `tests/parser-core.test.js` (all passing, 0 failed).
3. Full JS/MJS `node --check` + `vm.Script` on `gas/Code.gs` (`ALL_SYNTAX_OK`).
4. Browser QA: Triage Inbox on pending items + `$0` Octopus draft, mobile bottom sheet (`<= 768px`), inline calculator (`253/2`, `48+17`), and Light/Dark/System theme switching with `0` console errors.
