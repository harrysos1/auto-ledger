/**
 * Auto Ledger — Shared Core
 *
 * Single source of truth for pure business logic shared by the PWA frontend
 * (imported as an ES module) and the Google Apps Script backend (injected into
 * gas/Code.gs as the `SharedCore` namespace by `node scripts/sync-shared.mjs`).
 *
 * Rules for this file:
 *   - Pure functions / constants only: no imports, no DOM, no GAS services.
 *   - Only top-level `export function` / `export const` declarations are exposed.
 *   - Keep syntax GAS-safe: no optional chaining (?.) or nullish coalescing (??).
 *   - After editing, run `node scripts/sync-shared.mjs` and redeploy Apps Script.
 */

/* ==================== Currencies & Amounts ==================== */

/** Fallback HKD conversion rates (1 unit of currency = N HKD). */
export const FALLBACK_FX_RATES = {
  HKD: 1,
  USD: 7.78,
  JPY: 0.052,
  EUR: 8.45,
  GBP: 9.88,
  TWD: 0.242,
  CNY: 1.07,
  KRW: 0.0056,
  THB: 0.228,
  SGD: 5.82,
  AUD: 5.08
};

export const SUPPORTED_CURRENCY_CODES = Object.keys(FALLBACK_FX_RATES);

// RMB is accepted as an alias of CNY when parsing notification text.
const CURRENCY_TOKEN_PATTERN = SUPPORTED_CURRENCY_CODES.concat(['RMB']).join('|');
const CURRENCY_AMOUNT_RE = new RegExp('(' + CURRENCY_TOKEN_PATTERN + ')\\s*([\\d,]+(?:\\.\\d{1,2})?)', 'i');
const DOLLAR_AMOUNT_RE = /(?:HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i;
const AMOUNT_ONLY_RE = new RegExp(
  '^[+\\-]?\\s*(?:HK\\$|\\$|' + CURRENCY_TOKEN_PATTERN + ')?\\s*[\\d,]+(?:\\.\\d{1,2})?(?:\\s*(?:' + CURRENCY_TOKEN_PATTERN + '))?$',
  'i'
);

/** Parse a loose amount value ("1,234.50", "-$12", 42) into a positive number. */
export function parseAmountValue(val) {
  if (typeof val === 'number') return Math.abs(val);
  const cleaned = String(val || '').replace(/[^0-9.-]/g, '');
  return Math.abs(parseFloat(cleaned) || 0);
}

/** Extract the first currency + amount pair from free text. Returns null if none. */
export function extractCurrencyAmount(str) {
  if (!str) return null;
  const s = String(str);
  const m = s.match(CURRENCY_AMOUNT_RE) || s.match(DOLLAR_AMOUNT_RE);
  if (!m) return null;
  const currency = m[2] ? m[1].toUpperCase().replace('RMB', 'CNY') : 'HKD';
  const amount = parseAmountValue(m[2] || m[1]);
  if (!amount || amount <= 0) return null;
  return { currency: currency, amount: amount };
}

/** True when text is empty or only an amount (e.g. "HK$17.00", "SGD 12.50"). */
export function isAmountOnlyText(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  return AMOUNT_ONLY_RE.test(s);
}

/* ==================== Merchant Guards ==================== */

export function isGenericOctopusMerchant(merchant) {
  const s = String(merchant || '').trim();
  if (!s) return true;
  // Tolerate an amount prefix/suffix, e.g. Octopus notification line "HK$25.00 Purchase".
  const amt = '(?:(?:HK\\$|HKD|\\$)\\s*[\\d,]+(?:\\.\\d{1,2})?)';
  return new RegExp('^(?:' + amt + '\\s*)?(?:purchase|payment|消費|付款|octopus|八達通|paid\\s+with\\s+octopus|apple\\s+wallet\\s*八達通|八達通消費(?:（待補金額）|\\(待補金額\\))?)(?:\\s*' + amt + ')?$', 'i').test(s);
}

export function isGenericPlaceholderMerchant(merchant) {
  const s = String(merchant || '').trim();
  if (!s) return true;
  if (isGenericOctopusMerchant(s)) return true;
  return /^(apple\s+pay\s*消費|未知商戶|手動記帳|hsbc\s*信用卡消費)$/i.test(s);
}

/** Merchants too generic to tell two purchases apart (bank/wallet labels, placeholders). */
export function isGenericDedupMerchant(merchant) {
  const s = String(merchant || '').trim();
  if (isGenericPlaceholderMerchant(s)) return true;
  return /hsbc|payme|未知/i.test(s);
}

const MERCHANT_STOPWORDS = {
  hk: 1, hkg: 1, hong: 1, kong: 1, kowloon: 1, nt: 1, ltd: 1, limited: 1, co: 1,
  company: 1, inc: 1, the: 1, and: 1, of: 1, intl: 1, international: 1,
  store: 1, shop: 1, branch: 1, payment: 1, purchase: 1, online: 1
};

/** Normalize a merchant name into comparable lowercase tokens (stopwords removed). */
export function merchantTokens(merchant) {
  return String(merchant || '')
    .toLowerCase()
    .replace(/[^0-9a-z\u3400-\u9fff]+/g, ' ')
    .split(' ')
    .filter(function (t) { return t && !MERCHANT_STOPWORDS[t]; });
}

/**
 * Heuristic: could two merchant labels describe the same purchase?
 * Handles "Pacific Coffee" vs "PACIFIC COFFEE CENTRAL", "7-Eleven" vs "SEVEN-ELEVEN",
 * and CJK containment such as "惠康" vs "惠康超級市場".
 */
export function merchantsLikelySame(a, b) {
  const ta = merchantTokens(a);
  const tb = merchantTokens(b);
  if (!ta.length || !tb.length) return true;
  const ca = ta.join('');
  const cb = tb.join('');
  if (ca === cb) return true;
  const minLen = /[\u3400-\u9fff]/.test(ca + cb) ? 2 : 4;
  if (ca.length >= minLen && cb.length >= minLen && (ca.indexOf(cb) !== -1 || cb.indexOf(ca) !== -1)) return true;
  if (ca.length >= 4 && cb.length >= 4 && ca.slice(0, 4) === cb.slice(0, 4)) return true;
  for (let i = 0; i < ta.length; i++) {
    if (ta[i].length >= 3 && tb.indexOf(ta[i]) !== -1) return true;
  }
  return false;
}

/* ==================== Deduplication ==================== */

/**
 * Find an existing transaction that the incoming one duplicates.
 * Priority: exact source_ref -> time window + amount tolerance + merchant guard.
 * Distinct non-generic merchants only merge across different sources with an exact amount match
 * (e.g. Apple Pay "McDonald's" vs bank email "MCD RESTAURANTS" for the same HK$42.00).
 * Scans newest-first.
 */
export function findDuplicateTransaction(incoming, existingList, options) {
  const list = existingList || [];
  const opts = options || {};
  const defaultWindowMinutes = opts.defaultWindowMinutes || 15;
  const emailWindowMinutes = opts.emailWindowMinutes || 120;
  const amountToleranceHkd = opts.amountToleranceHkd !== undefined ? opts.amountToleranceHkd : 0.5;
  if (!incoming) return null;

  const incTime = new Date(incoming.timestamp).getTime();
  const incAmt = Number(incoming.amount_hkd);

  for (let i = list.length - 1; i >= 0; i--) {
    const item = list[i];
    if (!item) continue;

    if (incoming.source_ref && item.source_ref && incoming.source_ref === item.source_ref) return item;
    if (isNaN(incTime) || isNaN(incAmt)) continue;

    const itemAmt = Number(item.amount_hkd);
    if (!(itemAmt > 0)) continue;
    const itemTime = new Date(item.timestamp).getTime();
    if (isNaN(itemTime)) continue;

    const diffMinutes = Math.abs(incTime - itemTime) / 60000;
    const windowLimit = (incoming.source === 'email' || item.source === 'email') ? emailWindowMinutes : defaultWindowMinutes;
    if (diffMinutes > windowLimit) continue;

    const amtDiff = Math.abs(incAmt - itemAmt);
    if (amtDiff > amountToleranceHkd) continue;

    const sameSource = incoming.source === item.source;
    if (sameSource && diffMinutes > 2) continue;

    const m1 = incoming.merchant || '';
    const m2 = item.merchant || '';
    if (!isGenericDedupMerchant(m1) && !isGenericDedupMerchant(m2) && !merchantsLikelySame(m1, m2)) {
      if (sameSource || amtDiff > 0.01) continue;
    }

    return item;
  }
  return null;
}

/* ==================== Spend Aggregation ==================== */

/** Personal net amount of a row (my_share_hkd, or amount_hkd - recovered_hkd). */
export function personalNetHkd(t) {
  if (!t) return 0;
  const share = t.my_share_hkd;
  if (share !== undefined && share !== null && share !== '') return Number(share) || 0;
  const gross = Number(t.amount_hkd) || 0;
  const rec = Math.min(gross, Math.max(0, Number(t.recovered_hkd) || 0));
  return Math.round((gross - rec) * 100) / 100;
}

/** Signed contribution to consumption spend: expense = +net, refund = -net, others = 0. */
export function spendContributionHkd(t) {
  if (!t) return 0;
  if (t.type === 'expense') return personalNetHkd(t);
  if (t.type === 'refund') return -personalNetHkd(t);
  return 0;
}

/**
 * Refund-aware net spend for a month (optionally one category).
 * Returns { total, byCategory } with totals clamped at >= 0 and rounded to cents.
 */
export function summarizeNetSpend(transactions, yearMonth, category) {
  const list = transactions || [];
  const byCategory = {};
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t || String(t.date || '').indexOf(yearMonth) !== 0) continue;
    if (category && t.category !== category) continue;
    const delta = spendContributionHkd(t);
    if (!delta) continue;
    const cat = t.category || '其他';
    byCategory[cat] = (byCategory[cat] || 0) + delta;
    total += delta;
  }
  Object.keys(byCategory).forEach(function (k) {
    byCategory[k] = Math.round(Math.max(0, byCategory[k]) * 100) / 100;
  });
  return { total: Math.round(Math.max(0, total) * 100) / 100, byCategory: byCategory };
}
