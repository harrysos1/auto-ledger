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

/* ==================== Email Boilerplate Cleaning ==================== */

/**
 * Normalize line endings, remove zero-width/image placeholders, strip standalone bank
 * header/greeting lines, and trim HSBC/PayMe/Chong Hing email footers.
 */
export function stripEmailBoilerplate(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\[image:[^\]]*\]/gi, ' ');

  const footerMarkers = [
    /\*?\s*card-not-present transactions refer to/i,
    /\n\s*you may check further details of the above transaction/i,
    /\n\s*if you have any questions,\s*please contact our customer service/i,
    /\n\s*if you didn't make this (?:payment|top up|bank transfer)/i,
    /\n\s*thank you for choosing hsbc/i,
    /\n\s*this is a servicing email from hsbc/i,
    /\n\s*這封是來自[滙匯]豐的服務電郵/,
    /\n\s*please do not reply to this email/i,
    /\n\s*請勿回覆此電郵/,
    /\n\s*please log on to hsbc online/i,
    /\n\s*©\s*copyright\.?\s*the hongkong/i,
    /\n\s*如需協助，請致電本行客戶服務熱線/,
    /\n\s*多謝使用本行服務/,
    /\n\s*創興銀行\s*謹啟/
  ];

  for (let i = 0; i < footerMarkers.length; i++) {
    const idx = text.search(footerMarkers[i]);
    if (idx !== -1) text = text.slice(0, idx);
  }

  const headerBannerLineRe = /^(?:(?:the\s+)?hongkong\s+and\s+shanghai\s+banking\s+corporation(?:\s+limited)?\.?|香港上海[滙匯]豐銀行有限公司|dear\s+(?:valued\s+)?customer[,:]?|尊敬的客戶[:：]?|親愛的客戶[:：]?|致尊貴客戶[:：]?|view\s+this\s+email\s+in\s+(?:a|your)\s+browser.*|如(?:閣下)?無法正常(?:瀏覽|顯示)此電郵.*|personal\s+banking|個人理財|hsbc\s+hong\s+kong|hsbc\s+hk|[滙匯]豐香港)$/i;

  return text
    .split('\n')
    .map(function (line) { return line.replace(/[ \t]+/g, ' ').trim(); })
    .filter(function (line) { return line.length > 0 && !headerBannerLineRe.test(line); })
    .join('\n')
    .trim();
}

/**
 * Build a concise merchant_raw snippet with notification title boilerplate removed
 * before slicing to 160 chars so the actual merchant/details are always preserved.
 */
export function formatEmailMerchantRaw(merchant, subject, cleanBody) {
  const genericTitleLineRe = /^(?:(?:hsbc\s+)?credit\s+card\s+transaction\s+notification|[滙匯]豐信用卡交易通知|fund\s+transfer\s+credit\s+advice(?:\s+轉[賬帳]存款通知書)?|轉[賬帳]存款通知書|successful\s+payment\s+transfer(?:\s*\/\s*付款轉[賬帳]成功)?|付款轉[賬帳]成功|transaction|payme\s+from\s+hsbc|(?:this\s+is\s+to\s+inform\s+you|please\s+note\s+that|謹此通知).*)$/i;

  const lines = String(cleanBody || '')
    .split('\n')
    .map(function (line) { return line.replace(/[ \t]+/g, ' ').trim(); })
    .filter(function (line) { return line.length > 0 && !genericTitleLineRe.test(line); });

  let summary = lines.join(' · ').trim();
  const subj = String(subject || '').replace(/\s+/g, ' ').trim();
  const merch = String(merchant || '').trim();
  if (!summary) summary = subj || merch;

  if (merch && summary.slice(0, 80).toLowerCase().indexOf(merch.toLowerCase()) === -1) {
    summary = merch + ' | ' + summary;
  }
  return summary.slice(0, 160);
}

/* ==================== Merchant Rules ==================== */

/**
 * Match a transaction against MerchantRules using deterministic priority:
 * exact > longest trimmed pattern > newest updated_at > earlier index.
 */
export function matchMerchantRule(merchant, rawText, rules) {
  const list = rules || [];
  const target = String(merchant || '').trim().toLowerCase();
  const combined = (target + ' ' + String(rawText || '').toLowerCase()).trim();

  let best = null;
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r || !r.pattern) continue;
    const pat = String(r.pattern).trim();
    if (!pat) continue;
    const patLower = pat.toLowerCase();
    const matchType = r.match_type || 'contains';

    let matched = false;
    if (matchType === 'exact') {
      matched = target === patLower;
    } else if (matchType === 'regex') {
      try {
        matched = new RegExp(pat, 'i').test(combined);
      } catch (e) {
        matched = false;
      }
    } else {
      matched = combined.indexOf(patLower) !== -1;
    }
    if (!matched) continue;

    const exactRank = matchType === 'exact' ? 1 : 0;
    const patLen = pat.length;
    const parsedTime = r.updated_at ? new Date(r.updated_at).getTime() : 0;
    const updatedAtMs = isNaN(parsedTime) ? 0 : parsedTime;

    if (
      !best ||
      exactRank > best.exactRank ||
      (exactRank === best.exactRank && patLen > best.patLen) ||
      (exactRank === best.exactRank && patLen === best.patLen && updatedAtMs > best.updatedAtMs)
    ) {
      best = { rule: r, exactRank: exactRank, patLen: patLen, updatedAtMs: updatedAtMs };
    }
  }
  return best ? best.rule : null;
}

/* ==================== Deduplication ==================== */

/**
 * Find an existing transaction that the incoming one duplicates.
 * Priority: exact source_ref -> recurring ±3-day guard -> time window + amount tolerance + merchant guard.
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
  const recurringWindowDays = opts.recurringWindowDays !== undefined ? opts.recurringWindowDays : 3;
  const recurringAmountToleranceHkd = opts.recurringAmountToleranceHkd !== undefined ? opts.recurringAmountToleranceHkd : 1.0;
  if (!incoming) return null;

  const incTime = new Date(incoming.timestamp).getTime();
  const incAmt = Number(incoming.amount_hkd);
  const incYm = String(incoming.date || incoming.timestamp || '').slice(0, 7);

  for (let i = list.length - 1; i >= 0; i--) {
    const item = list[i];
    if (!item) continue;

    if (incoming.source_ref && item.source_ref && incoming.source_ref === item.source_ref) return item;
    if (isNaN(incTime) || isNaN(incAmt)) continue;

    const itemAmt = Number(item.amount_hkd);
    if (!(itemAmt > 0)) continue;
    const itemTime = new Date(item.timestamp).getTime();
    if (isNaN(itemTime)) continue;

    const m1 = incoming.merchant || '';
    const m2 = item.merchant || '';
    const isRecurringPair = (incoming.source === 'recurring') !== (item.source === 'recurring');

    if (isRecurringPair) {
      if (incoming.type && item.type && incoming.type !== item.type) continue;
      const itemYm = String(item.date || item.timestamp || '').slice(0, 7);
      if (!incYm || !itemYm || incYm !== itemYm) continue;
      if (Math.abs(incTime - itemTime) > recurringWindowDays * 86400000) continue;
      if (Math.abs(incAmt - itemAmt) > recurringAmountToleranceHkd) continue;
      if (isGenericDedupMerchant(m1) || isGenericDedupMerchant(m2) || !merchantsLikelySame(m1, m2)) continue;
      return item;
    }

    const diffMinutes = Math.abs(incTime - itemTime) / 60000;
    const windowLimit = (incoming.source === 'email' || item.source === 'email') ? emailWindowMinutes : defaultWindowMinutes;
    if (diffMinutes > windowLimit) continue;

    const amtDiff = Math.abs(incAmt - itemAmt);
    if (amtDiff > amountToleranceHkd) continue;

    const sameSource = incoming.source === item.source;
    if (sameSource && diffMinutes > 2) continue;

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

/* ==================== Milestone 3: Splits, Tags & Accounts ==================== */

export function parseLinkedAllocations(linkedStr) {
  const raw = String(linkedStr || '').trim();
  if (!raw) return [];
  const parts = raw.split(',');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const item = parts[i].trim();
    if (!item) continue;
    const colonIdx = item.lastIndexOf(':');
    if (colonIdx <= 0) continue;
    const txId = item.slice(0, colonIdx).trim();
    const amt = Math.round((Number(item.slice(colonIdx + 1).trim()) || 0) * 100) / 100;
    if (!txId || !(amt > 0)) continue;
    out.push({ txId: txId, amount: amt });
  }
  return out;
}

export function formatLinkedAllocations(allocations) {
  const list = Array.isArray(allocations) ? allocations : [];
  const order = [];
  const byId = {};
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (!entry) continue;
    const txId = String(entry.txId || '').trim();
    const amt = Math.round((Number(entry.amount) || 0) * 100) / 100;
    if (!txId || !(amt > 0)) continue;
    if (byId[txId] === undefined) {
      byId[txId] = amt;
      order.push(txId);
    } else {
      byId[txId] = Math.round((byId[txId] + amt) * 100) / 100;
    }
  }
  return order.map(function (id) {
    return id + ':' + byId[id].toFixed(2);
  }).join(',');
}

export function parseTagsList(tagsInput) {
  if (!tagsInput) return [];
  let rawTokens = [];
  if (Array.isArray(tagsInput)) {
    for (let i = 0; i < tagsInput.length; i++) {
      const part = String(tagsInput[i] || '').split(/[,，\s]+/);
      for (let j = 0; j < part.length; j++) rawTokens.push(part[j]);
    }
  } else {
    rawTokens = String(tagsInput).split(/[,，\s]+/);
  }
  const seen = {};
  const out = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const clean = String(rawTokens[i] || '').replace(/^#+/, '').replace(/,/g, '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen[lower]) continue;
    seen[lower] = true;
    out.push(clean);
  }
  return out;
}

export function normalizeTagsString(tagsInput) {
  return parseTagsList(tagsInput).join(',');
}

function daysInMonthUtc_(year, month1To12) {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function formatYmdUtc_(utcMs) {
  return new Date(utcMs).toISOString().slice(0, 10);
}

function makeUtcDateMs_(year, month1To12, day) {
  return Date.UTC(year, month1To12 - 1, day);
}

function shiftYearMonthTuple_(year, month1To12, deltaMonths) {
  const total = year * 12 + (month1To12 - 1) + deltaMonths;
  const nextY = Math.floor(total / 12);
  const nextM = (total % 12 + 12) % 12 + 1;
  return { year: nextY, month: nextM };
}

export function getStatementCycleWindow(statementDay, referenceDateStr) {
  const rawDay = parseInt(statementDay, 10);
  const stmtDay = (!isNaN(rawDay) && rawDay > 0) ? Math.min(31, rawDay) : 0;

  let refStr = String(referenceDateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(refStr)) {
    refStr = formatYmdUtc_(Date.now() + 8 * 3600 * 1000);
  }
  const parts = refStr.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  const refMs = makeUtcDateMs_(y, m, d);

  if (stmtDay === 0) {
    const lastDay = daysInMonthUtc_(y, m);
    const startMs = makeUtcDateMs_(y, m, 1);
    const endMs = makeUtcDateMs_(y, m, lastDay);
    return {
      startDate: formatYmdUtc_(startMs),
      endDate: formatYmdUtc_(endMs),
      statementDay: 0,
      daysRemaining: Math.max(0, Math.round((endMs - refMs) / 86400000))
    };
  }

  const curCloseDay = Math.min(stmtDay, daysInMonthUtc_(y, m));
  let startMs;
  let endMs;

  if (d <= curCloseDay) {
    endMs = makeUtcDateMs_(y, m, curCloseDay);
    const prev = shiftYearMonthTuple_(y, m, -1);
    const prevCloseDay = Math.min(stmtDay, daysInMonthUtc_(prev.year, prev.month));
    startMs = makeUtcDateMs_(prev.year, prev.month, prevCloseDay) + 86400000;
  } else {
    const curCloseMs = makeUtcDateMs_(y, m, curCloseDay);
    startMs = curCloseMs + 86400000;
    const next = shiftYearMonthTuple_(y, m, 1);
    const nextCloseDay = Math.min(stmtDay, daysInMonthUtc_(next.year, next.month));
    endMs = makeUtcDateMs_(next.year, next.month, nextCloseDay);
  }

  return {
    startDate: formatYmdUtc_(startMs),
    endDate: formatYmdUtc_(endMs),
    statementDay: stmtDay,
    daysRemaining: Math.max(0, Math.round((endMs - refMs) / 86400000))
  };
}

export function matchAccountForTx(tx, accounts) {
  const list = Array.isArray(accounts) ? accounts : [];
  const activeAccounts = [];
  for (let i = 0; i < list.length; i++) {
    const acc = list[i];
    if (!acc || !acc.name) continue;
    if (acc.active === false || String(acc.active).toLowerCase() === 'false') continue;
    activeAccounts.push(acc);
  }
  if (!tx || !activeAccounts.length) return null;

  const pm = String(tx.payment_method || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const srcMap = {
    apple_pay: 'apple pay',
    octopus: '八達通',
    payme: 'payme',
    fps: 'hsbc fps',
    email: 'hsbc 信用卡',
    sms: 'hsbc 信用卡',
    manual: '現金'
  };
  const srcFallback = srcMap[String(tx.source || '').trim().toLowerCase()] || '';

  const findBestForString = function (needle) {
    if (!needle) return null;
    let best = null;
    let bestScore = -1;
    for (let i = 0; i < activeAccounts.length; i++) {
      const acc = activeAccounts[i];
      const tokens = [String(acc.name || '')].concat(String(acc.aliases || '').split(/[,，|\n]/));
      for (let j = 0; j < tokens.length; j++) {
        const tok = tokens[j].replace(/\s+/g, ' ').trim().toLowerCase();
        if (!tok) continue;
        let score = -1;
        if (needle === tok) {
          score = 10000 + tok.length;
        } else if (needle.indexOf(tok) !== -1) {
          score = 1000 + tok.length;
        } else if (needle.length >= 3 && tok.indexOf(needle) !== -1) {
          score = 500 + needle.length;
        }
        if (score > bestScore) {
          bestScore = score;
          best = acc;
        }
      }
    }
    return best;
  };

  return findBestForString(pm) || findBestForString(srcFallback);
}

export function computePendingSplitHkd(tx) {
  if (!tx) return 0;
  const expected = Math.max(0, Number(tx.split_expected_hkd) || 0);
  const recovered = Math.max(0, Number(tx.recovered_hkd) || 0);
  return Math.round(Math.max(0, expected - recovered) * 100) / 100;
}

export function normalizeOcrDraft(raw, activeCategories) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawAmt = src.amount_orig;
  const isNeg = (typeof rawAmt === 'number' && rawAmt < 0) || /^\s*-/.test(String(rawAmt || ''));
  const amountOrig = isNeg ? 0 : Math.round(Math.max(0, parseAmountValue(rawAmt)) * 100) / 100;

  const rawCur = String(src.currency || 'HKD').trim().toUpperCase();
  const currency = FALLBACK_FX_RATES[rawCur] ? rawCur : 'HKD';

  const rawDate = String(src.date || '').trim();
  let date = '';
  const dateMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateMatch) {
    const y = Number(dateMatch[1]);
    const m = Number(dateMatch[2]);
    const d = Number(dateMatch[3]);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonthUtc_(y, m)) {
      date = dateMatch[1] + '-' + dateMatch[2] + '-' + dateMatch[3];
    }
  }

  const rawCat = String(src.category || '').trim();
  let category = '其他';
  if (Array.isArray(activeCategories) && activeCategories.length > 0) {
    if (activeCategories.indexOf(rawCat) !== -1 || rawCat === '內部轉帳' || rawCat === '投資儲蓄') {
      category = rawCat;
    }
  } else if (rawCat) {
    category = rawCat;
  }

  const rawConf = Number(src.confidence);
  const confidence = isFinite(rawConf)
    ? Math.round(Math.min(1, Math.max(0, rawConf)) * 100) / 100
    : 0;

  return {
    merchant: String(src.merchant || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    date: date,
    amount_orig: amountOrig,
    currency: currency,
    category: category,
    payment_method: String(src.payment_method || '').replace(/\s+/g, ' ').trim().slice(0, 50),
    note: String(src.note || '').replace(/\s+/g, ' ').trim().slice(0, 120),
    confidence: confidence
  };
}

export function normalizeTaxReserveConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = src.mode === 'rate' || src.mode === 'fixed' ? src.mode : 'none';
  const num = Number(src.value);
  const value = isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
  if (mode === 'none' || value <= 0) {
    return { mode: 'none', value: 0 };
  }
  return {
    mode: mode,
    value: mode === 'rate' ? Math.min(100, value) : value
  };
}

/**
 * Pure recursive-descent arithmetic parser for inline calculator inputs.
 * Supports +, -, *, / (and ×, ÷, −), parentheses (), decimals, unary +/-.
 * Returns rounded 2-decimal number or null on invalid/unsafe input.
 */
export function evaluateSimpleMath(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw)
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/,/g, '')
    .replace(/\s+/g, '');
  if (!s || !/^[0-9+\-*/().]+$/.test(s)) return null;

  let pos = 0;
  function parseExpr() {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const op = s[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '*' || s[pos] === '/')) {
      const op = s[pos++];
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/') {
        if (right === 0) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseFactor() {
    if (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const sign = s[pos++] === '-' ? -1 : 1;
      const val = parseFactor();
      return val === null ? null : sign * val;
    }
    if (pos < s.length && s[pos] === '(') {
      pos++;
      const val = parseExpr();
      if (val === null || pos >= s.length || s[pos] !== ')') return null;
      pos++;
      return val;
    }
    const start = pos;
    let dots = 0;
    while (pos < s.length && ((s[pos] >= '0' && s[pos] <= '9') || s[pos] === '.')) {
      if (s[pos] === '.') dots++;
      if (dots > 1) return null;
      pos++;
    }
    if (pos === start || s.slice(start, pos) === '.') return null;
    const num = Number(s.slice(start, pos));
    return isFinite(num) ? num : null;
  }

  const result = parseExpr();
  if (result === null || pos !== s.length || !isFinite(result)) return null;
  return Math.round(result * 100) / 100;
}



