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
const DOLLAR_AMOUNT_RE = /(?:HK\$|港幣|港元|\$)\s*([\d,]+(?:\.\d{1,2})?)/i;
const AMOUNT_ONLY_RE = new RegExp(
  '^[+\\-]?\\s*(?:HK\\$|港幣|港元|\\$|' + CURRENCY_TOKEN_PATTERN + ')?\\s*[\\d,]+(?:\\.\\d{1,2})?(?:\\s*(?:港幣|港元|' + CURRENCY_TOKEN_PATTERN + '))?$',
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

function normalizeOctopusStateSegment_(segment) {
  var s = String(segment || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s\-–—•·|]+|[\s\-–—•·|]+$/g, '')
    .trim();
  if (!s) return '';

  // Strip wallet/transit labels that can prefix the actual status label.
  s = s.replace(/^(?:apple\s+wallet\s*)?(?:octopus|八達通)\s*/i, '');
  s = s.replace(/^(?:mtr|港鐵)\s*/i, '');

  // Strip a trailing balance/amount, e.g. "旅程中 餘額 HK$92.40" or
  // "Journey in progress HK$92.40". The remaining text must still be the
  // whole journey-state label, so real merchant names are not blocked merely
  // for containing journey/trip words.
  s = s.replace(/\s*(?:(?:(?:your\s+)?(?:(?:remaining|new|current|available)(?:\s+(?:balance|value))?|balance|value)(?:\s+is)?)|(?:(?:你的|您的|你嘅|您嘅)\s*)?(?:(?:新|剩餘|目前|現時|可用)\s*)?(?:餘額|餘值)\s*(?:為|是|係)?)\s*[:：]?\s*(?:HK\$|HKD|\$)?\s*[\d,]+(?:\.\d{1,2})?\s*$/i, '');
  s = s.replace(/\s*(?:餘額|餘值|balance)\s*$/i, '');
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * True only when a whole label/segment is an Octopus journey-in-progress or
 * entry-tap state. This intentionally uses segment matching rather than a
 * substring search: "旅程中" / "Journey in progress" are blocked, while a
 * real merchant such as "Journey Cafe" or "旅程咖啡" is not.
 */
export function isOctopusJourneyInProgressText(text) {
  var raw = Array.isArray(text) ? text.join('\n') : String(text || '');
  if (!raw.trim()) return false;
  var segments = raw.split(/[\r\n。.;；,，:：|•·]+/);
  for (var i = 0; i < segments.length; i++) {
    var segment = normalizeOctopusStateSegment_(segments[i]);
    if (!segment) continue;
    if (/^(?:旅程中|旅程進行中|行程中|已入閘|入閘中|入閘)$/.test(segment)) return true;
    if (/^(?:journey|trip)\s+in\s+progress$/i.test(segment)) return true;
    if (/^in\s+journey$/i.test(segment)) return true;
    if (/^(?:entered\s+(?:station|gate)|entry\s+tap|tap\s+in)(?:\s+at\s+.+)?$/i.test(segment)) return true;
  }
  return false;
}

/**
 * True only when a whole label/segment is an Octopus access-control or
 * card-read state, e.g. tapping into a housing estate. Segment matching is
 * deliberate: "已讀取卡" / "access granted" are blocked, while real merchants
 * such as "Cardio Cafe", "Accessorize" or "門禁用品店" are not.
 */
export function isOctopusAccessTapText(text) {
  var raw = Array.isArray(text) ? text.join('\n') : String(text || '');
  if (!raw.trim()) return false;
  var segments = raw.split(/[\r\n。.;；,，:：|•·]+/);
  for (var i = 0; i < segments.length; i++) {
    var segment = normalizeOctopusStateSegment_(segments[i]);
    if (!segment) continue;
    if (/^(?:已讀取卡|讀取卡片|卡已讀取|已拍卡|拍卡成功|成功拍卡|已成功拍卡|讀卡成功|成功讀卡|讀卡完成|門禁|門禁記錄|門禁拍卡|出入記錄|入屋苑|拍卡入屋苑|屋苑門禁|屋苑拍卡)$/.test(segment)) return true;
    if (/^(?:card\s+read|card\s+read\s+successfully|card\s+tapped|tap\s+successful|successfully\s+tapped|access\s+granted|access\s+approved|access\s+control|entry\s+granted|door\s+access|gate\s+access)$/i.test(segment)) return true;
  }
  return false;
}

/** Journey-entry and access-control states are notifications, not charges. */
export function isOctopusNonTransactionStateText(text) {
  return isOctopusJourneyInProgressText(text) || isOctopusAccessTapText(text);
}

/**
 * Plan the approved one-time cleanup for the 2026-12-16 Octopus entry-tap
 * incident. Scope is deliberately exact: active expense, incident date,
 * journey-in-progress merchant/raw, Octopus source/payment, HK$92.40.
 */
export function planOctopusJourneyEntryCleanup(transactions, options) {
  var opts = options || {};
  var incidentDate = String(opts.date || opts.incidentDate || '2026-12-16').slice(0, 10);
  var targetAmount = Number(opts.amountHkd === undefined ? 92.4 : opts.amountHkd);
  var tolerance = opts.tolerance === undefined ? 0.01 : Math.abs(Number(opts.tolerance) || 0);
  var deletions = [];

  (Array.isArray(transactions) ? transactions : []).forEach(function (tx) {
    if (!tx || !tx.id || isDeletedTransaction(tx)) return;
    if (String(tx.type || 'expense') !== 'expense') return;
    if (String(tx.date || '').slice(0, 10) !== incidentDate) return;
    if (!isOctopusJourneyInProgressText(tx.merchant) &&
        !isOctopusJourneyInProgressText(tx.merchant_raw)) return;

    var source = String(tx.source || '').trim().toLowerCase();
    var payment = String(tx.payment_method || '');
    var isOctopus = source === 'octopus' || /octopus|八達通/i.test(payment);
    if (!isOctopus) return;

    var amountHkd = Math.abs(Number(tx.amount_hkd) || 0);
    if (!amountHkd && String(tx.currency || 'HKD').toUpperCase() === 'HKD') {
      amountHkd = Math.abs(Number(tx.amount_orig) || 0);
    }
    if (Math.abs(amountHkd - targetAmount) > tolerance) return;

    deletions.push({
      id: String(tx.id),
      merchant: String(tx.merchant || ''),
      merchant_raw: String(tx.merchant_raw || ''),
      date: incidentDate,
      amount_hkd: Math.round(amountHkd * 100) / 100,
      payment_method: payment,
      source: source,
      reason: 'octopus_journey_entry_20261216'
    });
  });

  deletions.sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
  return {
    date: incidentDate,
    amount_hkd: targetAmount,
    count: deletions.length,
    deleteIds: deletions.map(function (item) { return item.id; }),
    deletions: deletions
  };
}

/**
 * Plan the approved one-time cleanup for the 2026-12-17 housing-estate
 * access tap. Scope is deliberately exact: active expense, incident date,
 * access/card-read merchant/raw, Octopus source/payment, HK$3.50.
 */
export function planOctopusAccessTapCleanup(transactions, options) {
  var opts = options || {};
  var incidentDate = String(opts.date || opts.incidentDate || '2026-12-17').slice(0, 10);
  var targetAmount = Number(opts.amountHkd === undefined ? 3.5 : opts.amountHkd);
  var tolerance = opts.tolerance === undefined ? 0.01 : Math.abs(Number(opts.tolerance) || 0);
  var deletions = [];

  (Array.isArray(transactions) ? transactions : []).forEach(function (tx) {
    if (!tx || !tx.id || isDeletedTransaction(tx)) return;
    if (String(tx.type || 'expense') !== 'expense') return;
    if (String(tx.date || '').slice(0, 10) !== incidentDate) return;
    if (!isOctopusAccessTapText(tx.merchant) &&
        !isOctopusAccessTapText(tx.merchant_raw)) return;

    var source = String(tx.source || '').trim().toLowerCase();
    var payment = String(tx.payment_method || '');
    var isOctopus = source === 'octopus' || /octopus|八達通/i.test(payment);
    if (!isOctopus || source === 'manual') return;

    var amountHkd = Math.abs(Number(tx.amount_hkd) || 0);
    if (!amountHkd && String(tx.currency || 'HKD').toUpperCase() === 'HKD') {
      amountHkd = Math.abs(Number(tx.amount_orig) || 0);
    }
    if (Math.abs(amountHkd - targetAmount) > tolerance) return;

    deletions.push({
      id: String(tx.id),
      merchant: String(tx.merchant || ''),
      merchant_raw: String(tx.merchant_raw || ''),
      date: incidentDate,
      amount_hkd: Math.round(amountHkd * 100) / 100,
      payment_method: payment,
      source: source,
      reason: 'octopus_access_tap_20261217'
    });
  });

  deletions.sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
  return {
    date: incidentDate,
    amount_hkd: targetAmount,
    count: deletions.length,
    deleteIds: deletions.map(function (item) { return item.id; }),
    deletions: deletions
  };
}

/**
 * Plan the approved one-time correction for the 2026-12-16 Octopus exit
 * notification where the new balance (HK$86.50) was recorded instead of the
 * railway fare (HK$5.90). Scope is deliberately exact and evidence-based.
 */
export function planOctopusExitBalanceCorrection(transactions, options) {
  var opts = options || {};
  var incidentDate = String(opts.date || opts.incidentDate || '2026-12-16').slice(0, 10);
  var recordedAmount = Number(opts.recordedAmountHkd === undefined ? 86.5 : opts.recordedAmountHkd);
  var correctAmount = Number(opts.correctAmountHkd === undefined ? 5.9 : opts.correctAmountHkd);
  var tolerance = opts.tolerance === undefined ? 0.01 : Math.abs(Number(opts.tolerance) || 0);
  var corrections = [];

  (Array.isArray(transactions) ? transactions : []).forEach(function (tx) {
    if (!tx || !tx.id || isDeletedTransaction(tx)) return;
    if (String(tx.type || 'expense') !== 'expense') return;
    if (String(tx.date || '').slice(0, 10) !== incidentDate) return;
    if (String(tx.currency || 'HKD').toUpperCase() !== 'HKD') return;

    var source = String(tx.source || '').trim().toLowerCase();
    var payment = String(tx.payment_method || '');
    var isOctopus = source === 'octopus' || /octopus|八達通/i.test(payment);
    if (!isOctopus || source === 'manual') return;

    var amountHkd = Math.abs(Number(tx.amount_hkd) || 0);
    if (!amountHkd) amountHkd = Math.abs(Number(tx.amount_orig) || 0);
    if (Math.abs(amountHkd - recordedAmount) > tolerance) return;

    var merchant = String(tx.merchant || '').trim();
    var merchantRaw = String(tx.merchant_raw || '').trim();
    var evidence = [merchant, merchantRaw, String(tx.note || '')].join('\n');
    var fareLabel = /鐵路\s*[:：]?\s*(?:HK\$|HKD|\$)?\s*5(?:\.9|\.90)?\b/i.test(evidence);
    var railwayLabel = /^(?:鐵路|港鐵(?:\s*MTR)?|MTR|八達通交通|railway|rail)(?:\s*[:：].*)?$/i.test(merchant) ||
      /(?:^|[\n\r])\s*(?:鐵路|港鐵(?:\s*MTR)?|MTR|八達通交通|railway|rail)(?:\s*[:：]|\s*$)/im.test(merchantRaw);
    var balanceEvidence = /(?:新|剩餘|目前|現時|可用)?\s*(?:餘額|餘值)\s*(?:為|是|係)?\s*[:：]?\s*(?:HK\$|HKD|\$)?\s*86(?:\.5|\.50)?\b/i.test(evidence);
    if (!fareLabel && !railwayLabel && !balanceEvidence) return;
    if (!fareLabel && !railwayLabel) return;

    var recovered = Math.min(correctAmount, Math.max(0, Number(tx.recovered_hkd) || 0));
    var note = String(tx.note || '').trim();
    var correctionNote = '系統已更正：出閘車費 HK$5.90（原誤入新餘額 HK$86.50）';
    if (note.indexOf(correctionNote) === -1) {
      note = note ? note + '；' + correctionNote : correctionNote;
    }
    var updates = {
      merchant: '港鐵 MTR',
      category: '交通',
      amount_orig: correctAmount,
      currency: 'HKD',
      fx_rate: 1,
      amount_hkd: correctAmount,
      recovered_hkd: Math.round(recovered * 100) / 100,
      my_share_hkd: Math.round((correctAmount - recovered) * 100) / 100,
      dedup_key: incidentDate + '_' + correctAmount.toFixed(2),
      classification_source: 'fallback',
      classification_confidence: 0.95,
      classification_reason: '系統更正八達通出閘通知：HK$5.90 為車費，HK$86.50 為新餘額',
      note: note
    };
    if (String(tx.category_allocations_json || '').trim()) {
      updates.category_allocations_json = JSON.stringify([
        { category: '交通', amount_hkd: correctAmount }
      ]);
    }

    corrections.push({
      id: String(tx.id),
      merchant: merchant,
      merchant_raw: merchantRaw,
      date: incidentDate,
      recorded_amount_hkd: Math.round(amountHkd * 100) / 100,
      correct_amount_hkd: correctAmount,
      payment_method: payment,
      source: source,
      reason: 'octopus_exit_balance_20261216',
      updates: updates
    });
  });

  corrections.sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
  return {
    date: incidentDate,
    recorded_amount_hkd: recordedAmount,
    correct_amount_hkd: correctAmount,
    count: corrections.length,
    updateIds: corrections.map(function (item) { return item.id; }),
    corrections: corrections
  };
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
  const cardLast4 = extractCardLast4(cleanBody);
  if (cardLast4) {
    const badge = ' [卡尾 *' + cardLast4 + ']';
    if (summary.indexOf('*' + cardLast4) === -1) {
      return summary.slice(0, 160 - badge.length) + badge;
    }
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

/* ==================== PayMe third-party expense ==================== */

/**
 * Automated PayMe payments to a person/business are expenses. PayMe top-ups
 * and bank withdrawals are parsed as transfers, while incoming PayMe is
 * income, so source + expense is the deterministic third-party signal. A
 * parsed flag is also accepted for structured payloads. Manual records are
 * deliberately excluded so an explicit manual transfer stays a transfer.
 */
export function isPaymeThirdPartyExpense(tx) {
  if (!tx) return false;
  if (tx.payme_third_party_expense === true) return true;
  return tx.source === 'payme' && tx.type === 'expense';
}

/**
 * Keep a PayMe third-party payment as an expense even if a merchant rule or
 * Gemini suggests transfer/investment/income. The classifier may still pick
 * a valid expense category and normalized merchant.
 */
export function resolvePaymeExpenseClassification(incoming, candidate, statusHint) {
  var tx = incoming || {};
  var cls = candidate || {};
  if (!isPaymeThirdPartyExpense(tx)) return cls;

  var invalidCategories = {
    '': true,
    '內部轉帳': true,
    '收入': true,
    '投資儲蓄': true
  };
  var candidateCategory = String(cls.category || '').trim();
  var incomingCategory = String(tx.category || tx.category_hint || '').trim();
  var category = !invalidCategories[candidateCategory]
    ? candidateCategory
    : (!invalidCategories[incomingCategory] ? incomingCategory : '其他');
  var confidence = Number(cls.confidence);
  if (isNaN(confidence)) confidence = Number(tx.classification_confidence);
  if (isNaN(confidence)) confidence = category === '其他' ? 0.4 : 0.8;
  confidence = Math.max(0, Math.min(1, confidence));

  var categoryWasRejected = Boolean(invalidCategories[candidateCategory] && invalidCategories[incomingCategory]);
  var status = statusHint === 'needs_review' || categoryWasRejected || confidence < 0.75
    ? 'needs_review'
    : 'auto';
  var reason = String(cls.classification_reason || cls.reason || tx.classification_reason || '').trim();
  var paymeReason = 'PayMe 俾第三者固定計支出';
  if (reason.indexOf(paymeReason) === -1) {
    reason = reason ? reason + '；' + paymeReason : paymeReason;
  }

  return {
    type: 'expense',
    category: category,
    normalized_name: cls.normalized_name || '',
    confidence: confidence,
    classification_source: cls.classification_source || tx.classification_source || 'fallback',
    classification_reason: reason,
    reason: reason,
    status: status
  };
}


function normalizePaymeBackfillMerchant_(value) {
  return String(value || '')
    .replace(/^PayMe\s*收款\s*[-–—:：]?\s*/i, '')
    .replace(/^商戶\s*/i, '')
    .replace(/[\s\-–—_·.,，。:：()（）]/g, '')
    .toLowerCase();
}

function paymeBackfillAmountHkd_(tx) {
  var amount = Math.abs(Number(tx && tx.amount_hkd) || 0);
  if (!amount && String((tx && tx.currency) || 'HKD').toUpperCase() === 'HKD') {
    amount = Math.abs(Number(tx && tx.amount_orig) || 0);
  }
  return amount;
}

/**
 * Plan the one-time Chinese PayMe reprocess. Candidates are parsed official
 * PayMe third-party expenses with Gmail source_ref/timestamp. Exact source_ref
 * wins; otherwise a same-date/amount/recipient row with PayMe evidence (or a
 * close timestamp) is treated as the same payment. Existing expenses are
 * skipped, wrong-type rows are corrected in place, and missing rows created.
 * Deleted exact-source rows are never resurrected.
 */
export function planPaymeChineseReprocess(transactions, candidates) {
  var working = (Array.isArray(transactions) ? transactions : []).map(function (tx) {
    return Object.assign({}, tx || {});
  });
  var decisions = [];

  (Array.isArray(candidates) ? candidates : []).forEach(function (candidate) {
    var parsed = (candidate && candidate.parsed) || candidate || {};
    if (!isPaymeThirdPartyExpense(parsed)) {
      decisions.push({ action: 'skip', reason: 'not_payme_third_party_expense', sourceRef: String((candidate && candidate.sourceRef) || parsed.source_ref || '') });
      return;
    }
    var sourceRef = String((candidate && candidate.sourceRef) || parsed.source_ref || '');
    var timestamp = String((candidate && candidate.timestamp) || parsed.timestamp || '');
    var date = String((candidate && candidate.date) || parsed.date || timestamp || '').slice(0, 10);
    var merchant = String(parsed.merchant || '').trim();
    var amount = Math.abs(Number(parsed.amount_hkd) || Number(parsed.amount_orig) || 0);
    var merchantKey = normalizePaymeBackfillMerchant_(merchant);
    var candidateMs = timestamp ? new Date(timestamp).getTime() : NaN;

    var exact = null;
    if (sourceRef) {
      for (var i = 0; i < working.length; i++) {
        if (String(working[i].source_ref || '') === sourceRef) exact = working[i];
      }
    }
    if (exact) {
      if (isDeletedTransaction(exact)) {
        decisions.push({ action: 'skip', reason: 'exact_source_deleted', id: String(exact.id || ''), sourceRef: sourceRef });
      } else if (String(exact.type || '') === 'expense') {
        decisions.push({ action: 'skip', reason: 'exact_source_existing_expense', id: String(exact.id || ''), sourceRef: sourceRef });
      } else {
        decisions.push({ action: 'correct', id: String(exact.id || ''), sourceRef: sourceRef, candidate: candidate });
        exact.type = 'expense';
        exact.merchant = merchant;
        exact.payment_method = 'PayMe';
      }
      return;
    }

    var fuzzy = null;
    for (var j = working.length - 1; j >= 0; j--) {
      var tx = working[j];
      if (!tx || isDeletedTransaction(tx)) continue;
      if (String(tx.date || tx.timestamp || '').slice(0, 10) !== date) continue;
      if (Math.abs(paymeBackfillAmountHkd_(tx) - amount) > 0.01) continue;
      var txMerchantKey = normalizePaymeBackfillMerchant_(tx.merchant);
      var rawKey = normalizePaymeBackfillMerchant_(tx.merchant_raw);
      if (!merchantKey || (txMerchantKey !== merchantKey && rawKey.indexOf(merchantKey) === -1)) continue;
      var paymeEvidence = String(tx.source || '').toLowerCase() === 'payme' ||
        /payme/i.test(String(tx.payment_method || '')) ||
        /payme/i.test(String(tx.merchant_raw || ''));
      var txMs = tx.timestamp ? new Date(tx.timestamp).getTime() : NaN;
      var closeTime = !isNaN(candidateMs) && !isNaN(txMs) && Math.abs(candidateMs - txMs) <= 2 * 60 * 60 * 1000;
      if (!paymeEvidence && !closeTime) continue;
      fuzzy = tx;
      break;
    }

    if (fuzzy) {
      if (String(fuzzy.type || '') === 'expense') {
        decisions.push({ action: 'skip', reason: 'existing_expense', id: String(fuzzy.id || ''), sourceRef: sourceRef });
      } else {
        decisions.push({ action: 'correct', id: String(fuzzy.id || ''), sourceRef: sourceRef, candidate: candidate });
        fuzzy.type = 'expense';
        fuzzy.merchant = merchant;
        fuzzy.payment_method = 'PayMe';
        if (!fuzzy.source_ref) fuzzy.source_ref = sourceRef;
      }
      return;
    }

    decisions.push({ action: 'create', sourceRef: sourceRef, candidate: candidate });
    working.push({
      id: '__planned_' + decisions.length,
      source: 'payme',
      type: 'expense',
      merchant: merchant,
      merchant_raw: parsed.merchant_raw || merchant,
      amount_hkd: amount,
      amount_orig: amount,
      currency: 'HKD',
      payment_method: 'PayMe',
      date: date,
      timestamp: timestamp,
      source_ref: sourceRef
    });
  });

  return {
    decisions: decisions,
    createCount: decisions.filter(function (d) { return d.action === 'create'; }).length,
    correctCount: decisions.filter(function (d) { return d.action === 'correct'; }).length,
    skipCount: decisions.filter(function (d) { return d.action === 'skip'; }).length
  };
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
    if (isDeletedTransaction(item)) continue;
    // Different transaction types are different ledger legs (e.g. a PayMe
    // third-party expense and the same-amount PayMe top-up transfer), even
    // when amount/time/merchant look alike. Exact source_ref above remains
    // the idempotency exception for a repeated notification.
    if (incoming.type && item.type && incoming.type !== item.type) continue;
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

    const incLast4 = firstCardLast4_(incoming.card_last4) || extractCardLast4(incoming.payment_method);
    const itemLast4 = firstCardLast4_(item.card_last4) || extractCardLast4(item.payment_method);
    if (incLast4 && itemLast4 && incLast4 !== itemLast4) continue;

    if (!isGenericDedupMerchant(m1) && !isGenericDedupMerchant(m2) && !merchantsLikelySame(m1, m2)) {
      if (sameSource || amtDiff > 0.01) continue;
    }

    return item;
  }
  return null;
}

/* ==================== Spend Aggregation ==================== */

/** Parse loan_split_json from a transaction or raw JSON string/object. */
export function parseLoanSplit(txOrJson) {
  if (!txOrJson) return null;
  var raw = typeof txOrJson === 'object' && !Array.isArray(txOrJson) && (txOrJson.loan_split_json !== undefined || txOrJson.loan_split !== undefined)
    ? (txOrJson.loan_split_json !== undefined && txOrJson.loan_split_json !== '' ? txOrJson.loan_split_json : txOrJson.loan_split)
    : txOrJson;
  if (!raw) return null;
  var obj = null;
  if (typeof raw === 'string') {
    var trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch (_e) {
      return null;
    }
  } else if (typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw;
  }
  if (!obj || typeof obj !== 'object') return null;
  var principal = Math.max(0, roundMoney_(Number(obj.principal_hkd) || 0));
  var interest = Math.max(0, roundMoney_(Number(obj.interest_hkd) || 0));
  if (!obj.loan_id && principal <= 0 && interest <= 0) return null;
  var totalPayment = obj.total_payment_hkd !== undefined && obj.total_payment_hkd !== ''
    ? Math.max(0, roundMoney_(Number(obj.total_payment_hkd) || 0))
    : roundMoney_(principal + interest);
  return {
    loan_id: String(obj.loan_id || '').trim(),
    loan_name: String(obj.loan_name || '').trim(),
    principal_hkd: principal,
    interest_hkd: interest,
    rate_pct: Math.max(0, Math.round((Number(obj.rate_pct) || 0) * 1000) / 1000),
    remaining_after_hkd: Math.max(0, roundMoney_(Number(obj.remaining_after_hkd) || 0)),
    total_payment_hkd: totalPayment
  };
}

export function formatLoanSplitJson(split) {
  var parsed = parseLoanSplit(split);
  if (!parsed) return '';
  return JSON.stringify(parsed);
}

/** Personal net amount of a row (loan interest if loan_split_json, else my_share_hkd, or amount_hkd - recovered_hkd). */
export function personalNetHkd(t) {
  if (!t) return 0;
  var loanSplit = parseLoanSplit(t);
  if (loanSplit) return loanSplit.interest_hkd;
  const share = t.my_share_hkd;
  if (share !== undefined && share !== null && share !== '') return Number(share) || 0;
  const gross = Number(t.amount_hkd) || 0;
  const rec = Math.min(gross, Math.max(0, Number(t.recovered_hkd) || 0));
  return Math.round((gross - rec) * 100) / 100;
}

/** Signed contribution to consumption spend: expense = +net, refund = -net, others = 0. */
export function spendContributionHkd(t) {
  if (!t || isDeletedTransaction(t)) return 0;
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
    if (!t || isDeletedTransaction(t) || String(t.date || '').indexOf(yearMonth) !== 0) continue;
    const breakdown = typeof categoryContributionBreakdown === 'function'
      ? categoryContributionBreakdown(t)
      : [{ category: t.category || '其他', amount_hkd: spendContributionHkd(t) }];
    for (let j = 0; j < breakdown.length; j++) {
      const item = breakdown[j];
      if (category && item.category !== category) continue;
      if (!item.amount_hkd) continue;
      byCategory[item.category] = (byCategory[item.category] || 0) + item.amount_hkd;
      total += item.amount_hkd;
    }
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

export function parseAccountLast4List(raw) {
  const input = Array.isArray(raw) ? raw.join(',') : String(raw || '');
  const matches = input.replace(/[*＊]/g, ' ').match(/(?:^|[^\d])(\d{4})(?=$|[^\d])/g) || [];
  const seen = {};
  const out = [];
  for (let i = 0; i < matches.length; i++) {
    const digits = matches[i].match(/\d{4}/);
    if (!digits) continue;
    const code = digits[0];
    if (seen[code]) continue;
    seen[code] = true;
    out.push(code);
  }
  return out;
}

export function normalizeAccountLast4(raw) {
  return parseAccountLast4List(raw).join(', ');
}

function firstCardLast4_(raw) {
  const list = parseAccountLast4List(raw);
  return list.length ? list[0] : '';
}

export function extractCardLast4(text) {
  const s = String(text || '');
  if (!s) return '';
  const patterns = [
    /(?:credit\s+card\s+number|card\s+number|信用卡號碼)[^\d]{0,40}(?:ending\s*(?:with|in)|結尾數字|結尾號碼為?|尾號為?)?[\s:*#\-]*(\d{4})(?!\d)/i,
    /(?:ending\s+(?:with|in)|card\s+ending|last\s*4(?:\s*digits)?|結尾數字|結尾號碼為?|尾號為?|卡尾)[\s:*#\-]*(\d{4})(?!\d)/i,
    /(?:hsbc|dbs|aeon|citi|visa|master(?:card)?|card|信用卡|還款)\s*\(\s*[*＊]\s*(\d{4})\s*\)/i
  ];
  for (let i = 0; i < patterns.length; i++) {
    const m = s.match(patterns[i]);
    if (m && m[1]) return m[1];
  }
  return '';
}

export function isGenericCardPaymentMethod(paymentMethod) {
  const pm = String(paymentMethod || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!pm) return true;
  if (/^(?:hsbc|hsbc\s*[滙匯]豐|[滙匯]豐|hsbc\s*信用卡|hsbc\s*credit\s*card|hsbc_card|hsbc\s*card|apple\s*pay|apple\s*pay\s*\(\s*hsbc(?:\s*visa|\s*master(?:card)?|\s*[滙匯]豐)?\s*\)|credit\s*card|信用卡|card)$/.test(pm)) {
    return true;
  }
  if (/^hsbc\s*\(\s*[*＊]\s*\d{4}\s*\)$/.test(pm)) return true;
  return false;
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
  const txLast4 = firstCardLast4_(tx.card_last4) || extractCardLast4(tx.payment_method);

  if (txLast4) {
    for (let i = 0; i < activeAccounts.length; i++) {
      const acc = activeAccounts[i];
      const codes = parseAccountLast4List(acc.last4);
      if (codes.indexOf(txLast4) !== -1) return acc;
    }
  }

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
  const genericPm = isGenericCardPaymentMethod(pm);

  const findBestForString = function (needle, isGenericNeedle) {
    if (!needle) return null;
    let best = null;
    let bestScore = -1;
    for (let i = 0; i < activeAccounts.length; i++) {
      const acc = activeAccounts[i];
      const accLast4 = parseAccountLast4List(acc.last4);
      // Do not misattribute a transaction with an explicit unmatched last4
      // to a card account that explicitly owns different last4 digits.
      if (txLast4 && accLast4.length && accLast4.indexOf(txLast4) === -1) continue;
      const tokens = [String(acc.name || '')].concat(String(acc.aliases || '').split(/[,，|\n]/));
      for (let j = 0; j < tokens.length; j++) {
        const tok = tokens[j].replace(/\s+/g, ' ').trim().toLowerCase();
        if (!tok) continue;
        let score = -1;
        if (needle === tok) {
          score = 10000 + tok.length;
        } else if (needle.indexOf(tok) !== -1) {
          score = 1000 + tok.length;
        } else if (!isGenericNeedle && needle.length >= 3 && tok.indexOf(needle) !== -1) {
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

  if (pm) {
    const matchedByPm = findBestForString(pm, genericPm);
    if (matchedByPm) return matchedByPm;
    if (txLast4) return null;
    if (genericPm) return null;
  }
  if (txLast4) return null;
  return findBestForString(srcFallback, isGenericCardPaymentMethod(srcFallback));
}

export function resolvePaymentMethodDisplay(tx, accounts, fallbackLabel) {
  const row = tx || {};
  const accList = Array.isArray(accounts) ? accounts : [];
  const rawPm = String(row.payment_method || '').replace(/\s+/g, ' ').trim();
  const cardLast4 = firstCardLast4_(row.card_last4) || extractCardLast4(rawPm);
  const matched = matchAccountForTx(row, accList);
  if (matched) {
    return {
      label: String(matched.name || rawPm || fallbackLabel || '其他'),
      accountId: String(matched.id || matched.name || ''),
      accountName: String(matched.name || ''),
      color: String(matched.color || ''),
      cardLast4: cardLast4,
      isGeneric: false
    };
  }
  const displayLabel = rawPm || String(fallbackLabel || '其他');
  return {
    label: displayLabel,
    accountId: '',
    accountName: '',
    color: '',
    cardLast4: cardLast4,
    isGeneric: isGenericCardPaymentMethod(rawPm)
  };
}

export function computePendingSplitHkd(tx) {
  if (!tx) return 0;
  if (parseLoanSplit(tx)) return 0;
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




/* ==================== Milestone 6.1 Trust Foundation ==================== */

export function isDeletedTransaction(tx) {
  return Boolean(tx && String(tx.deleted_at || '').trim());
}

export function activeTransactions(transactions) {
  return (Array.isArray(transactions) ? transactions : []).filter(function (tx) {
    return tx && !isDeletedTransaction(tx);
  });
}

export function isTrashPurgeEligible(tx, now, retentionDays) {
  if (!isDeletedTransaction(tx)) return false;
  var deletedMs = new Date(tx.deleted_at).getTime();
  var nowMs = now ? new Date(now).getTime() : Date.now();
  var days = retentionDays === undefined || retentionDays === null ? 30 : Number(retentionDays);
  if (isNaN(deletedMs) || isNaN(nowMs) || !(days >= 0)) return false;
  return nowMs - deletedMs >= days * 86400000;
}

export function formatClassificationMeta(tx) {
  var source = String((tx && tx.classification_source) || '').trim();
  var labels = {
    merchant_rule: '商戶規則',
    gemini: 'Gemini AI',
    fallback: '未識別／兜底分類',
    manual: '手動分類',
    shortcut_hint: '捷徑提示',
    recurring: '固定排程',
    import: '匯入資料'
  };
  var rawConfidence = tx ? tx.classification_confidence : '';
  var confidence = rawConfidence === '' || rawConfidence === null || rawConfidence === undefined
    ? null
    : Number(rawConfidence);
  if (confidence !== null && (isNaN(confidence) || !isFinite(confidence))) confidence = null;
  if (confidence !== null) confidence = Math.max(0, Math.min(1, confidence));
  var reason = String((tx && tx.classification_reason) || '').trim();
  var label = source ? (labels[source] || source) : '舊紀錄／未記錄';
  var parts = [label];
  if (confidence !== null) parts.push('信心度 ' + Math.round(confidence * 100) + '%');
  if (reason) parts.push(reason);
  return {
    source: source,
    label: label,
    confidence: confidence,
    reason: reason,
    display: parts.join(' · ')
  };
}

var AUDIT_SENSITIVE_KEYS_ = {
  token: 1, api_token: 1, ingest_token: 1, bot_token: 1, chat_id: 1,
  password: 1, pin: 1, pin_hash: 1, api_key: 1, gemini_api_key: 1,
  imagebase64: 1, image_base64: 1, raw_text: 1, sms: 1, body: 1
};

function auditValueEqual_(a, b) {
  if (a === b) return true;
  var aEmpty = a === '' || a === null || a === undefined;
  var bEmpty = b === '' || b === null || b === undefined;
  if (aEmpty && bEmpty) return true;
  if (typeof a === 'number' || typeof b === 'number') {
    var na = Number(a);
    var nb = Number(b);
    if (!isNaN(na) && !isNaN(nb) && na === nb) return true;
  }
  return String(a) === String(b);
}

export function buildAuditDiff(before, after, fields) {
  var beforeObj = before || {};
  var afterObj = after || {};
  var keys = Array.isArray(fields) && fields.length ? fields.slice() : [];
  if (!keys.length) {
    var seen = {};
    Object.keys(beforeObj).concat(Object.keys(afterObj)).forEach(function (key) {
      if (!seen[key]) { seen[key] = 1; keys.push(key); }
    });
  }
  var beforeDiff = {};
  var afterDiff = {};
  var changedFields = [];
  keys.forEach(function (key) {
    if (AUDIT_SENSITIVE_KEYS_[String(key).toLowerCase()]) return;
    if (key === 'updated_at' || key === 'row_version') return;
    if (!auditValueEqual_(beforeObj[key], afterObj[key])) {
      beforeDiff[key] = beforeObj[key] === undefined ? '' : beforeObj[key];
      afterDiff[key] = afterObj[key] === undefined ? '' : afterObj[key];
      changedFields.push(key);
    }
  });
  return { before: beforeDiff, after: afterDiff, changedFields: changedFields };
}

function automationSourceKey_(source) {
  var s = String(source || '').trim().toLowerCase();
  if (s === 'gmail' || s === 'email' || s === 'fps' || s === 'payme') return 'gmail';
  if (s === 'apple_wallet' || s === 'wallet_notification' || s === 'apple_pay' || s === 'octopus' || s === 'shortcut') return 'apple_wallet';
  if (s === 'sms' || s === 'raw_text' || s === 'raw') return 'sms';
  if (s === 'recurring') return 'recurring';
  if (s === 'manual') return 'manual';
  if (s === 'receipt_ocr' || s === 'ocr') return 'receipt_ocr';
  if (s === 'telegram') return 'telegram';
  return s || 'unknown';
}

function automationTxSourceKey_(tx) {
  var s = String((tx && tx.source) || '').trim().toLowerCase();
  if (s === 'email' || s === 'fps' || s === 'payme') return 'gmail';
  if (s === 'apple_pay' || s === 'octopus') return 'apple_wallet';
  if (s === 'sms') return 'sms';
  if (s === 'recurring') return 'recurring';
  if (s === 'manual') return 'manual';
  return '';
}

function parseAutomationTime_(value) {
  if (!value) return 0;
  var ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return isNaN(ms) ? 0 : ms;
}

function automationIso_(ms) {
  return ms > 0 ? new Date(ms).toISOString() : '';
}

export function computeAutomationHealth(input) {
  var opts = input || {};
  var events = Array.isArray(opts.events) ? opts.events : [];
  var transactions = activeTransactions(opts.transactions || []);
  var nowMs = parseAutomationTime_(opts.now) || Date.now();
  var dayAgo = nowMs - 86400000;
  var defs = [
    { source: 'gmail', label: 'Gmail 銀行電郵', expected: '每 10 分鐘', action: '重新同步 Gmail；如持續失敗，檢查 Apps Script trigger 同 Gmail 授權。' },
    { source: 'apple_wallet', label: 'Apple Wallet／捷徑', expected: '有消費時', action: '檢查 iPhone 捷徑自動化是否仍然啟用；長時間無消費不代表故障。' },
    { source: 'sms', label: 'SMS／原始文字', expected: '有通知時', action: '檢查 iPhone 訊息捷徑；長時間無通知不代表故障。' },
    { source: 'recurring', label: '每月固定排程', expected: '每日檢查', action: '檢查 Apps Script 每日 trigger 同固定排程設定。' },
    { source: 'manual', label: '手動記帳', expected: '手動', action: '可直接用快速補記新增帳目。' },
    { source: 'receipt_ocr', label: '收據 OCR', expected: '手動掃描時', action: '檢查 Gemini 設定，或改用手動輸入。' },
    { source: 'telegram', label: 'Telegram 通知', expected: '有新帳目時', action: '檢查 Telegram Bot Token、Chat ID 同通知開關。' }
  ];
  var bySource = {};
  defs.forEach(function (def) {
    bySource[def.source] = {
      source: def.source,
      label: def.label,
      expected: def.expected,
      status: 'unknown',
      lastSeenAt: '',
      lastSuccessAt: '',
      lastTransactionAt: '',
      lastFailureAt: '',
      lastFailure: '',
      created24h: 0,
      merged24h: 0,
      skipped24h: 0,
      failed24h: 0,
      message: '',
      action: def.action,
      _lastSeenMs: 0,
      _lastSuccessMs: 0,
      _lastTxMs: 0,
      _lastFailureMs: 0
    };
  });

  events.forEach(function (event) {
    if (!event) return;
    var key = automationSourceKey_(event.source);
    var bucket = bySource[key];
    if (!bucket) return;
    var occurredMs = parseAutomationTime_(event.occurred_at || event.created_at || event.timestamp);
    if (!occurredMs) return;
    var type = String(event.event_type || '').trim().toLowerCase();
    var status = String(event.status || '').trim().toLowerCase();
    var isFailure = status === 'failed' || status === 'error' || type === 'failed' || type === 'sync_failed';
    var isSuccess = !isFailure && (
      status === 'success' || status === 'completed' || status === 'ok' ||
      type === 'created' || type === 'merged' || type === 'upgraded' ||
      type === 'skipped' || type === 'sync_completed' || type === 'received'
    );
    if (occurredMs > bucket._lastSeenMs) bucket._lastSeenMs = occurredMs;
    if (isSuccess && occurredMs > bucket._lastSuccessMs) bucket._lastSuccessMs = occurredMs;
    if ((type === 'created' || type === 'upgraded' || event.tx_id) && occurredMs > bucket._lastTxMs) {
      bucket._lastTxMs = occurredMs;
    }
    if (isFailure && occurredMs >= bucket._lastFailureMs) {
      bucket._lastFailureMs = occurredMs;
      var details = event.details_json || event.details || '';
      var detailText = '';
      if (details && typeof details === 'object') {
        detailText = String(details.message || details.reason || details.stage || '');
      } else if (typeof details === 'string' && details) {
        try {
          var parsedDetails = JSON.parse(details);
          detailText = String(parsedDetails.message || parsedDetails.reason || parsedDetails.stage || '');
        } catch (e) {
          detailText = details.slice(0, 160);
        }
      }
      bucket.lastFailure = String(event.error_code || detailText || '最近一次處理失敗').slice(0, 200);
    }
    if (occurredMs >= dayAgo) {
      if (type === 'created' || type === 'upgraded') bucket.created24h += 1;
      else if (type === 'merged') bucket.merged24h += 1;
      else if (type === 'skipped') bucket.skipped24h += 1;
      if (isFailure) bucket.failed24h += 1;
    }
  });

  var lastTransactionMs = 0;
  var needsReviewCount = 0;
  var pendingOctopusCount = 0;
  transactions.forEach(function (tx) {
    if (tx.status === 'needs_review') needsReviewCount += 1;
    if (tx.source === 'octopus' && Number(tx.amount_hkd) === 0 && tx.status === 'needs_review') {
      pendingOctopusCount += 1;
    }
    var txMs = parseAutomationTime_(tx.created_at || tx.timestamp || tx.date);
    if (txMs > lastTransactionMs) lastTransactionMs = txMs;
    var key = automationTxSourceKey_(tx);
    if (key && bySource[key] && txMs > bySource[key]._lastTxMs) {
      bySource[key]._lastTxMs = txMs;
      if (txMs > bySource[key]._lastSeenMs) bySource[key]._lastSeenMs = txMs;
    }
  });

  var gmailSyncMs = parseAutomationTime_(opts.lastGmailSync);
  if (gmailSyncMs > bySource.gmail._lastSuccessMs) bySource.gmail._lastSuccessMs = gmailSyncMs;
  if (gmailSyncMs > bySource.gmail._lastSeenMs) bySource.gmail._lastSeenMs = gmailSyncMs;

  defs.forEach(function (def) {
    var b = bySource[def.source];
    var successAgeMin = b._lastSuccessMs ? (nowMs - b._lastSuccessMs) / 60000 : Infinity;
    var seenAgeMin = b._lastSeenMs ? (nowMs - b._lastSeenMs) / 60000 : Infinity;
    var failedAfterSuccess = b._lastFailureMs > 0 && b._lastFailureMs > b._lastSuccessMs;

    if (def.source === 'gmail') {
      if (!b._lastSuccessMs) {
        b.status = b._lastFailureMs ? 'error' : 'unknown';
        b.message = b._lastFailureMs ? 'Gmail 同步曾失敗，尚未有成功紀錄' : '尚未有 Gmail 成功同步紀錄';
      } else if (successAgeMin > 120) {
        b.status = 'error';
        b.message = 'Gmail 已超過 2 小時未成功同步';
      } else if (successAgeMin > 30 || failedAfterSuccess) {
        b.status = 'warning';
        b.message = failedAfterSuccess ? 'Gmail 最近一次同步失敗' : 'Gmail 已超過 30 分鐘未成功同步';
      } else {
        b.status = 'healthy';
        b.message = 'Gmail 同步正常';
      }
    } else if (def.source === 'recurring') {
      if (!b._lastSuccessMs) {
        b.status = b._lastFailureMs ? 'warning' : 'unknown';
        b.message = b._lastFailureMs ? '固定排程檢查曾失敗' : '尚未有固定排程成功檢查紀錄';
      } else if (successAgeMin > 36 * 60 || failedAfterSuccess) {
        b.status = 'warning';
        b.message = failedAfterSuccess ? '固定排程最近一次檢查失敗' : '固定排程已超過 36 小時未成功檢查';
      } else {
        b.status = 'healthy';
        b.message = '固定排程檢查正常';
      }
    } else if (failedAfterSuccess) {
      b.status = 'warning';
      b.message = def.label + '最近一次處理失敗';
    } else if (!b._lastSeenMs) {
      b.status = 'unknown';
      b.message = '尚未收到' + def.label + '事件';
    } else if (seenAgeMin > 7 * 24 * 60) {
      b.status = 'idle';
      b.message = def.label + '一段時間無新事件；無交易時屬正常';
    } else {
      b.status = 'healthy';
      b.message = def.label + '最近運作正常';
    }

    b.lastSeenAt = automationIso_(b._lastSeenMs);
    b.lastSuccessAt = automationIso_(b._lastSuccessMs);
    b.lastTransactionAt = automationIso_(b._lastTxMs);
    b.lastFailureAt = automationIso_(b._lastFailureMs);
    delete b._lastSeenMs;
    delete b._lastSuccessMs;
    delete b._lastTxMs;
    delete b._lastFailureMs;
  });

  var sources = defs.map(function (def) { return bySource[def.source]; });
  var overallStatus = 'healthy';
  if (sources.some(function (s) { return s.status === 'error'; })) overallStatus = 'error';
  else if (sources.some(function (s) { return s.status === 'warning'; })) overallStatus = 'warning';
  else if (bySource.gmail.status === 'unknown' || bySource.recurring.status === 'unknown') overallStatus = 'unknown';

  return {
    generatedAt: automationIso_(nowMs),
    mode: String(opts.mode || ''),
    overallStatus: overallStatus,
    sources: sources,
    needsReviewCount: needsReviewCount,
    pendingOctopusCount: pendingOctopusCount,
    needsActionCount: needsReviewCount,
    lastTransactionAt: automationIso_(lastTransactionMs),
    lastGmailSync: automationIso_(gmailSyncMs)
  };
}


/* ==================== Milestone 6.2-6.5 Shared Helpers ==================== */

function roundMoney_(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function cloneJsonSafe_(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function parseYmdParts_(value) {
  var match = String(value || '').trim().slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  var y = Number(match[1]);
  var m = Number(match[2]);
  var d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonthUtc_(y, m)) return null;
  return { year: y, month: m, day: d, ms: makeUtcDateMs_(y, m, d), text: match[0] };
}

function ymdFromMs_(ms) {
  return formatYmdUtc_(ms);
}

function addDaysYmd_(ymd, days) {
  var parts = parseYmdParts_(ymd);
  if (!parts) return '';
  return ymdFromMs_(parts.ms + (Number(days) || 0) * 86400000);
}

function diffDaysYmd_(fromYmd, toYmd) {
  var a = parseYmdParts_(fromYmd);
  var b = parseYmdParts_(toYmd);
  if (!a || !b) return 0;
  return Math.round((b.ms - a.ms) / 86400000);
}

function clampDayYmd_(year, month, desiredDay) {
  var day = Math.min(Math.max(1, parseInt(desiredDay, 10) || 1), daysInMonthUtc_(year, month));
  return year + '-' + ('0' + month).slice(-2) + '-' + ('0' + day).slice(-2);
}

function shiftYmdMonth_(ymd, deltaMonths, desiredDay) {
  var parts = parseYmdParts_(ymd);
  if (!parts) return '';
  var shifted = shiftYearMonthTuple_(parts.year, parts.month, Number(deltaMonths) || 0);
  return clampDayYmd_(shifted.year, shifted.month, desiredDay || parts.day);
}

function currentHktYmd_() {
  return formatYmdUtc_(Date.now() + 8 * 3600 * 1000);
}

export function parseCategoryAllocations(input) {
  var raw = input;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    raw = input.category_allocations_json || input.categoryAllocations || input.allocations || '';
  }
  var list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch (e) {
      list = [];
    }
  }
  var byCategory = {};
  var order = [];
  list.forEach(function (item) {
    if (!item) return;
    var category = String(item.category || item.label || '').trim();
    var amount = roundMoney_(item.amount_hkd !== undefined ? item.amount_hkd : item.amount);
    if (!category || !(amount > 0)) return;
    if (byCategory[category] === undefined) {
      byCategory[category] = amount;
      order.push(category);
    } else {
      byCategory[category] = roundMoney_(byCategory[category] + amount);
    }
  });
  return order.map(function (category) {
    return { category: category, amount_hkd: byCategory[category] };
  });
}

export function normalizeCategoryAllocations(input, totalHkd, fallbackCategory) {
  var total = roundMoney_(Math.abs(Number(totalHkd) || 0));
  var allocations = parseCategoryAllocations(input);
  if (!allocations.length) {
    return {
      allocations: total > 0 ? [{ category: String(fallbackCategory || '其他'), amount_hkd: total }] : [],
      totalAllocated: total,
      remaining: 0,
      valid: true,
      explicit: false
    };
  }
  var allocated = roundMoney_(allocations.reduce(function (sum, item) { return sum + item.amount_hkd; }, 0));
  return {
    allocations: allocations,
    totalAllocated: allocated,
    remaining: roundMoney_(total - allocated),
    valid: Math.abs(total - allocated) <= 0.01,
    explicit: true
  };
}

export function categoryContributionBreakdown(tx) {
  if (!tx || isDeletedTransaction(tx) || (tx.type !== 'expense' && tx.type !== 'refund')) return [];
  var gross = Math.abs(Number(tx.amount_hkd) || 0);
  var personal = Math.abs(personalNetHkd(tx));
  var sign = tx.type === 'refund' ? -1 : 1;
  var normalized = normalizeCategoryAllocations(tx.category_allocations_json, gross, tx.category || '其他');
  var allocations = normalized.valid && normalized.allocations.length
    ? normalized.allocations
    : [{ category: String(tx.category || '其他'), amount_hkd: gross }];
  if (!gross) {
    return [{ category: String(tx.category || '其他'), amount_hkd: 0, gross_hkd: 0 }];
  }
  var ratio = personal / gross;
  var out = allocations.map(function (item) {
    return {
      category: item.category,
      amount_hkd: roundMoney_(sign * item.amount_hkd * ratio),
      gross_hkd: roundMoney_(sign * item.amount_hkd)
    };
  });
  var personalSum = roundMoney_(out.reduce(function (sum, item) { return sum + item.amount_hkd; }, 0));
  var target = roundMoney_(sign * personal);
  if (out.length && Math.abs(personalSum - target) > 0.001) {
    out[out.length - 1].amount_hkd = roundMoney_(out[out.length - 1].amount_hkd + target - personalSum);
  }
  return out;
}

export function filterTransactions(transactions, filters, context) {
  var f = filters || {};
  var ctx = context || {};
  var scope = f.scope || (f.tag && f.tag !== 'all' ? 'all' : 'month');
  var yearMonth = String(ctx.yearMonth || f.yearMonth || currentHktYmd_().slice(0, 7));
  var query = String(f.search || '').trim().toLowerCase().replace(/^#+/, '');
  var minAmount = f.minAmountHkd === null || f.minAmountHkd === undefined || f.minAmountHkd === '' ? null : Number(f.minAmountHkd);
  var maxAmount = f.maxAmountHkd === null || f.maxAmountHkd === undefined || f.maxAmountHkd === '' ? null : Number(f.maxAmountHkd);
  var accounts = ctx.accounts || f.accounts || [];
  return (transactions || []).filter(function (tx) {
    if (!tx) return false;
    if (!f.includeDeleted && isDeletedTransaction(tx)) return false;
    var date = String(tx.date || '').slice(0, 10);
    if (scope === 'month' && date.indexOf(yearMonth) !== 0) return false;
    if (scope === 'range') {
      if (f.startDate && (!date || date < String(f.startDate).slice(0, 10))) return false;
      if (f.endDate && (!date || date > String(f.endDate).slice(0, 10))) return false;
    }
    if (f.showTransfers === false && tx.type === 'transfer') return false;
    if (f.onlyReview && tx.status !== 'needs_review') return false;
    if (f.aa === 'pending' && computePendingSplitHkd(tx) <= 0) return false;
    if (f.aa === 'settled' && !((Number(tx.recovered_hkd) || 0) > 0 && computePendingSplitHkd(tx) <= 0)) return false;
    if (f.onlySplit && !((Number(tx.recovered_hkd) || 0) > 0 || (Number(tx.split_expected_hkd) || 0) > 0 || String(tx.split_with || '').trim())) return false;
    if (f.category && f.category !== 'all') {
      var categories = categoryContributionBreakdown(tx).map(function (item) { return item.category; });
      if (String(tx.category || '') !== f.category && categories.indexOf(f.category) === -1) return false;
    }
    if (f.source && f.source !== 'all' && tx.source !== f.source) return false;
    if (f.type && f.type !== 'all' && tx.type !== f.type) return false;
    if (f.status && f.status !== 'all' && tx.status !== f.status) return false;
    if (f.tag && f.tag !== 'all' && parseTagsList(tx.tags).indexOf(f.tag) === -1) return false;
    if (f.accountId && f.accountId !== 'all') {
      var matched = matchAccountForTx(tx, accounts);
      if (!matched || String(matched.id || matched.name) !== String(f.accountId)) return false;
    }
    var amount = Math.abs(Number(tx.amount_hkd) || 0);
    if (minAmount !== null && !isNaN(minAmount) && amount < minAmount) return false;
    if (maxAmount !== null && !isNaN(maxAmount) && amount > maxAmount) return false;
    if (query) {
      var allocationText = parseCategoryAllocations(tx).map(function (item) { return item.category; }).join(' ');
      var matchedForSearch = matchAccountForTx(tx, accounts);
      var haystack = [
        tx.merchant, tx.merchant_raw, tx.note, tx.category, allocationText, tx.split_with,
        tx.tags, tx.payment_method, tx.card_last4, matchedForSearch ? matchedForSearch.name : '',
        tx.source, tx.type, tx.status, tx.amount_hkd,
        tx.amount_orig, tx.my_share_hkd, tx.date
      ].join(' ').toLowerCase();
      if (haystack.indexOf(query) === -1) return false;
    }
    return true;
  });
}

export function summarizeFilteredTransactions(transactions) {
  var summary = {
    count: 0,
    expenseHkd: 0,
    grossExpenseHkd: 0,
    refundHkd: 0,
    incomeHkd: 0,
    investmentHkd: 0,
    transferHkd: 0,
    recoveredHkd: 0,
    netHkd: 0
  };
  (transactions || []).forEach(function (tx) {
    if (!tx || isDeletedTransaction(tx)) return;
    summary.count += 1;
    var gross = Math.abs(Number(tx.amount_hkd) || 0);
    var personal = Math.abs(personalNetHkd(tx));
    if (tx.type === 'expense') {
      summary.expenseHkd += personal;
      summary.grossExpenseHkd += gross;
      summary.recoveredHkd += Math.max(0, Number(tx.recovered_hkd) || 0);
    } else if (tx.type === 'refund') {
      summary.refundHkd += personal;
      summary.expenseHkd -= personal;
      summary.grossExpenseHkd -= gross;
    } else if (tx.type === 'income') {
      summary.incomeHkd += gross;
    } else if (tx.type === 'investment') {
      summary.investmentHkd += personal;
    } else if (tx.type === 'transfer') {
      summary.transferHkd += gross;
    }
  });
  Object.keys(summary).forEach(function (key) {
    if (key !== 'count') summary[key] = roundMoney_(summary[key]);
  });
  summary.expenseHkd = Math.max(0, summary.expenseHkd);
  summary.grossExpenseHkd = Math.max(0, summary.grossExpenseHkd);
  summary.netHkd = roundMoney_(summary.incomeHkd - summary.expenseHkd - summary.investmentHkd);
  return summary;
}

export function refundSummaryForTransaction(tx, transactions) {
  if (!tx) return { grossHkd: 0, refundedHkd: 0, netHkd: 0, remainingHkd: 0, refunds: [] };
  var gross = Math.abs(Number(tx.amount_hkd) || 0);
  var refunds = (transactions || []).filter(function (item) {
    return item && !isDeletedTransaction(item) && item.type === 'refund' && String(item.refund_of_tx_id || '') === String(tx.id || '');
  });
  var refunded = roundMoney_(refunds.reduce(function (sum, item) {
    return sum + Math.abs(Number(item.amount_hkd) || 0);
  }, 0));
  return {
    grossHkd: roundMoney_(gross),
    refundedHkd: refunded,
    netHkd: roundMoney_(Math.max(0, gross - refunded)),
    remainingHkd: roundMoney_(Math.max(0, gross - refunded)),
    refunds: refunds
  };
}

function stableStringify_(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map(function (item) { return stableStringify_(item); }).join(',') + ']';
  }
  return '{' + Object.keys(value).sort().map(function (key) {
    return JSON.stringify(key) + ':' + stableStringify_(value[key]);
  }).join(',') + '}';
}

export function backupChecksum(value) {
  var text = stableStringify_(value || {});
  var h1 = 2166136261;
  var h2 = 5381;
  for (var i = 0; i < text.length; i++) {
    h1 ^= text.charCodeAt(i);
    h1 = Math.imul(h1, 16777619);
    h2 = ((h2 << 5) + h2 + text.charCodeAt(i)) | 0;
  }
  return 'fnv1a-' + ('00000000' + (h1 >>> 0).toString(16)).slice(-8) +
    '-' + ('00000000' + (h2 >>> 0).toString(16)).slice(-8) + '-' + text.length;
}

function isSensitiveBackupKey_(key) {
  return /(token|api[_-]?key|password|pin[_-]?hash|secret|credential|chat[_-]?id|bot[_-]?token)/i.test(String(key || ''));
}

export function sanitizeBackupValue(value) {
  if (Array.isArray(value)) {
    return value.map(function (item) { return sanitizeBackupValue(item); });
  }
  if (!value || typeof value !== 'object') return value;
  var out = {};
  Object.keys(value).forEach(function (key) {
    if (isSensitiveBackupKey_(key)) return;
    out[key] = sanitizeBackupValue(value[key]);
  });
  return out;
}

export function buildBackupPayload(data, options) {
  var opts = options || {};
  var src = data || {};
  var includeTrash = opts.includeTrash !== false;
  var includeAuditLog = opts.includeAuditLog === true;
  var transactions = (src.transactions || []).filter(function (tx) {
    return includeTrash || !isDeletedTransaction(tx);
  });
  var notifications = src.settings && src.settings.notifications
    ? src.settings.notifications
    : (src.notifications || {});
  var payloadData = sanitizeBackupValue({
    transactions: cloneJsonSafe_(transactions) || [],
    merchantRules: cloneJsonSafe_(src.merchantRules || src.rules || []) || [],
    budgets: cloneJsonSafe_(src.budgets || []) || [],
    recurring: cloneJsonSafe_(src.recurring || []) || [],
    accounts: cloneJsonSafe_(src.accounts || []) || [],
    categories: cloneJsonSafe_(src.categories || []) || [],
    statements: cloneJsonSafe_(src.statements || []) || [],
    netWorthSnapshots: cloneJsonSafe_(src.netWorthSnapshots || []) || [],
    savedViews: cloneJsonSafe_(src.savedViews || []) || [],
    auditLog: includeAuditLog ? (cloneJsonSafe_(src.auditLog || []) || []) : [],
    settings: {
      defaultTripTag: String((src.settings && src.settings.defaultTripTag) || src.defaultTripTag || ''),
      taxReserve: normalizeTaxReserveConfig((src.settings && src.settings.taxReserve) || src.taxReserve),
      notifications: {
        enabled: Boolean(notifications.enabled),
        scope: notifications.scope === 'review_only' ? 'review_only' : 'all',
        skipTransfers: notifications.skipTransfers !== false,
        budgetAlertEnabled: Boolean(notifications.budgetAlertEnabled),
        statementReminderEnabled: Boolean(notifications.statementReminderEnabled)
      },
      monthCloseChecks: cloneJsonSafe_((src.settings && src.settings.monthCloseChecks) || src.monthCloseChecks || {}) || {}
    }
  });
  var counts = {};
  Object.keys(payloadData).forEach(function (key) {
    if (Array.isArray(payloadData[key])) counts[key] = payloadData[key].length;
  });
  var payload = {
    schema: 'auto-ledger-backup',
    schemaVersion: 2,
    exportedAt: opts.exportedAt || new Date().toISOString(),
    app: {
      milestone: opts.milestone || '6.5',
      frontendCache: opts.frontendCache || 'auto-ledger-v20'
    },
    options: {
      includeTrash: includeTrash,
      includeAuditLog: includeAuditLog
    },
    data: payloadData,
    counts: counts
  };
  payload.checksum = backupChecksum(payloadData);
  return payload;
}

export function validateBackupPayload(payload) {
  var errors = [];
  var warnings = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['備份內容不是 JSON 物件'], warnings: [], counts: {} };
  }
  if (payload.schema !== 'auto-ledger-backup') errors.push('schema 不是 auto-ledger-backup');
  if (Number(payload.schemaVersion) !== 2) errors.push('只支援 schemaVersion 2 備份');
  if (!payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
    errors.push('缺少 data 物件');
  }
  var data = payload.data || {};
  var requiredArrays = ['transactions', 'merchantRules', 'budgets', 'recurring', 'accounts', 'categories', 'statements', 'savedViews'];
  requiredArrays.forEach(function (key) {
    if (!Array.isArray(data[key])) errors.push('data.' + key + ' 必須是陣列');
  });
  if (data.netWorthSnapshots !== undefined && !Array.isArray(data.netWorthSnapshots)) {
    errors.push('data.netWorthSnapshots 必須是陣列');
  }
  if (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) {
    errors.push('data.settings 必須是物件');
  }
  var serialized = '';
  try { serialized = JSON.stringify(payload); } catch (e) { errors.push('備份內容無法序列化'); }
  if (/(api[_-]?token|ingest[_-]?token|gemini[_-]?api[_-]?key|bot[_-]?token|pin[_-]?hash)"\s*:/i.test(serialized)) {
    errors.push('備份含有敏感欄位，已拒絕還原');
  }
  if (payload.checksum && payload.data && payload.checksum !== backupChecksum(payload.data)) {
    errors.push('備份 checksum 不符，檔案可能已損壞或被修改');
  } else if (!payload.checksum) {
    warnings.push('備份沒有 checksum');
  }
  var counts = {};
  requiredArrays.forEach(function (key) {
    counts[key] = Array.isArray(data[key]) ? data[key].length : 0;
  });
  counts.netWorthSnapshots = Array.isArray(data.netWorthSnapshots) ? data.netWorthSnapshots.length : 0;
  counts.auditLog = Array.isArray(data.auditLog) ? data.auditLog.length : 0;
  return {
    valid: errors.length === 0,
    errors: errors,
    warnings: warnings,
    counts: counts,
    exportedAt: payload.exportedAt || '',
    schemaVersion: payload.schemaVersion || null
  };
}

function restoreIdentityKey_(collection, item) {
  if (!item || typeof item !== 'object') return '';
  if (collection === 'transactions') {
    if (item.id) return 'id:' + item.id;
    if (item.source_ref) return 'ref:' + item.source_ref;
    if (item.client_mutation_id) return 'mutation:' + item.client_mutation_id;
  }
  if (collection === 'budgets') return item.category ? 'category:' + item.category : '';
  if (collection === 'categories') return item.id || item.label ? 'category:' + (item.id || item.label) : '';
  if (collection === 'merchantRules') return item.id ? 'id:' + item.id : (item.pattern ? 'pattern:' + String(item.pattern).toLowerCase() : '');
  if (collection === 'netWorthSnapshots') {
    if (item.id) return 'id:' + item.id;
    if (item.ym && item.account_name) {
      return 'nw:' + String(item.ym) + ':' + String(item.account_name).trim().toLowerCase() + ':' + String(item.kind || 'cash');
    }
    return '';
  }
  if (item.id) return 'id:' + item.id;
  if (item.name) return 'name:' + String(item.name).toLowerCase();
  return '';
}

function restoreRecordComparable_(item) {
  var copy = sanitizeBackupValue(cloneJsonSafe_(item) || {});
  delete copy.updated_at;
  delete copy.row_version;
  return stableStringify_(copy);
}

export function planRestore(currentData, backupPayload, mode) {
  var validation = validateBackupPayload(backupPayload);
  var restoreMode = mode === 'replace' ? 'replace' : 'merge';
  var current = currentData || {};
  var incoming = (backupPayload && backupPayload.data) || {};
  var collections = ['transactions', 'merchantRules', 'budgets', 'recurring', 'accounts', 'categories', 'statements', 'netWorthSnapshots', 'savedViews'];
  var currentByCollection = {
    transactions: current.transactions || [],
    merchantRules: current.merchantRules || current.rules || [],
    budgets: current.budgets || [],
    recurring: current.recurring || [],
    accounts: current.accounts || [],
    categories: current.categories || [],
    statements: current.statements || [],
    netWorthSnapshots: current.netWorthSnapshots || [],
    savedViews: current.savedViews || []
  };
  var summary = {};
  var conflicts = [];
  var invalid = [];
  var unknownCategories = {};
  var unknownAccounts = {};
  var knownCategories = {};
  (currentByCollection.categories || []).forEach(function (cat) {
    if (cat && (cat.id || cat.label)) knownCategories[String(cat.id || cat.label)] = true;
  });
  (incoming.categories || []).forEach(function (cat) {
    if (cat && (cat.id || cat.label)) knownCategories[String(cat.id || cat.label)] = true;
  });
  ['收入', '內部轉帳', '投資儲蓄', '其他'].forEach(function (cat) { knownCategories[cat] = true; });
  var knownAccounts = {};
  (currentByCollection.accounts || []).concat(incoming.accounts || []).forEach(function (acc) {
    if (!acc) return;
    if (acc.id) knownAccounts[String(acc.id)] = true;
    if (acc.name) knownAccounts[String(acc.name)] = true;
  });

  collections.forEach(function (collection) {
    var currentList = Array.isArray(currentByCollection[collection]) ? currentByCollection[collection] : [];
    var incomingList = Array.isArray(incoming[collection]) ? incoming[collection] : [];
    var currentMap = {};
    var currentRefMap = {};
    currentList.forEach(function (item) {
      var key = restoreIdentityKey_(collection, item);
      if (key) currentMap[key] = item;
      if (collection === 'transactions' && item && item.source_ref) currentRefMap['ref:' + item.source_ref] = item;
      if (collection === 'transactions' && item && item.client_mutation_id) currentRefMap['mutation:' + item.client_mutation_id] = item;
    });
    var counts = { current: currentList.length, incoming: incomingList.length, add: 0, update: 0, same: 0, conflict: 0, invalid: 0, remove: 0 };
    var incomingKeys = {};
    incomingList.forEach(function (item, index) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        counts.invalid += 1;
        invalid.push({ collection: collection, index: index, reason: '紀錄不是物件' });
        return;
      }
      if (collection === 'transactions') {
        if (!item.id && !item.source_ref && !item.client_mutation_id) {
          counts.invalid += 1;
          invalid.push({ collection: collection, index: index, reason: '交易缺少 id/source_ref' });
          return;
        }
        if (!parseYmdParts_(item.date) || item.amount_hkd === undefined || isNaN(Number(item.amount_hkd))) {
          counts.invalid += 1;
          invalid.push({ collection: collection, index: index, id: item.id || '', reason: '交易日期或 amount_hkd 無效' });
          return;
        }
        if (item.category && !knownCategories[String(item.category)]) unknownCategories[String(item.category)] = true;
        parseCategoryAllocations(item).forEach(function (alloc) {
          if (!knownCategories[alloc.category]) unknownCategories[alloc.category] = true;
        });
      }
      if (collection === 'statements' && item.account_id && !knownAccounts[String(item.account_id)]) {
        unknownAccounts[String(item.account_id)] = true;
      }
      var key = restoreIdentityKey_(collection, item);
      if (key) incomingKeys[key] = true;
      var existing = key ? currentMap[key] : null;
      if (!existing && collection === 'transactions' && item.source_ref) existing = currentRefMap['ref:' + item.source_ref];
      if (!existing && collection === 'transactions' && item.client_mutation_id) existing = currentRefMap['mutation:' + item.client_mutation_id];
      if (!existing) {
        counts.add += 1;
      } else if (restoreRecordComparable_(existing) === restoreRecordComparable_(item)) {
        counts.same += 1;
      } else if (restoreMode === 'replace') {
        counts.update += 1;
      } else {
        counts.conflict += 1;
        if (conflicts.length < 100) {
          conflicts.push({
            collection: collection,
            key: key,
            id: item.id || existing.id || '',
            label: item.merchant || item.name || item.label || item.category || item.pattern || '',
            resolution: '保留現有資料'
          });
        }
      }
    });
    if (restoreMode === 'replace') {
      currentList.forEach(function (item) {
        var key = restoreIdentityKey_(collection, item);
        if (!key || !incomingKeys[key]) counts.remove += 1;
      });
    }
    summary[collection] = counts;
  });

  var aggregateCounts = { add: 0, update: 0, same: 0, conflict: 0, invalid: 0, remove: 0 };
  collections.forEach(function (collection) {
    Object.keys(aggregateCounts).forEach(function (key) { aggregateCounts[key] += summary[collection][key] || 0; });
  });
  return {
    counts: aggregateCounts,
    valid: validation.valid && invalid.length === 0,
    validation: validation,
    mode: restoreMode,
    exportedAt: backupPayload && backupPayload.exportedAt || '',
    schemaVersion: backupPayload && backupPayload.schemaVersion || null,
    summary: summary,
    conflicts: conflicts,
    invalid: invalid,
    unknownCategories: Object.keys(unknownCategories),
    unknownAccounts: Object.keys(unknownAccounts),
    settingsToOverwrite: incoming.settings ? Object.keys(incoming.settings) : [],
    projectedTransactionCount: restoreMode === 'replace'
      ? (incoming.transactions || []).length
      : (currentByCollection.transactions.length + summary.transactions.add)
  };
}

export function parseCsvText(text) {
  var raw = String(text || '').replace(/^\uFEFF/, '');
  var rows = [];
  var row = [];
  var cell = '';
  var quoted = false;
  for (var i = 0; i < raw.length; i++) {
    var ch = raw[i];
    var next = raw[i + 1] || '';
    if (quoted) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some(function (value) { return String(value).trim() !== ''; })) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    if (row.some(function (value) { return String(value).trim() !== ''; })) rows.push(row);
  }
  if (!rows.length) return { headers: [], rows: [], records: [] };
  var headers = rows[0].map(function (header, index) {
    return String(header || '').trim() || ('欄位 ' + (index + 1));
  });
  var records = rows.slice(1).map(function (values, rowIndex) {
    var record = { __rowNumber: rowIndex + 2 };
    headers.forEach(function (header, index) {
      record[header] = values[index] === undefined ? '' : String(values[index]).trim();
    });
    return record;
  });
  return { headers: headers, rows: records, records: records };
}

export function detectCsvMapping(headers) {
  var aliases = {
    date: ['日期', '交易日期', 'date', 'transaction date', 'posting date', 'value date'],
    time: ['時間', 'time'],
    merchant: ['商戶', 'merchant', 'description', 'details', 'payee', '交易描述', '摘要'],
    merchantRaw: ['原始商戶', 'merchant_raw', 'raw merchant'],
    amount: ['帳單總額(hkd)', 'amount_hkd', '金額', 'amount', 'transaction amount', 'debit', '支出', '個人實付(hkd)'],
    amountOrig: ['原幣金額', 'amount_orig', 'original amount'],
    currency: ['幣別', 'currency', 'ccy'],
    category: ['分類', 'category'],
    type: ['類型', 'type', 'transaction type'],
    paymentMethod: ['付款方式', 'payment_method', 'payment method', 'account', 'card'],
    cardLast4: ['卡尾4位', '卡尾', 'card_last4', 'last4'],
    source: ['來源', 'source'],
    status: ['狀態', 'status'],
    note: ['備註', 'note', 'notes', 'memo'],
    tags: ['標籤', 'tags'],
    splitWith: ['拆帳對象', 'split_with'],
    recovered: ['已收aa款項(hkd)', 'recovered_hkd'],
    sourceRef: ['source_ref', 'reference', 'transaction id', '交易編號', '參考編號'],
    id: ['id', '交易id'],
    allocations: ['分類分配', 'category_allocations_json', 'allocations']
  };
  var normalizedHeaders = (headers || []).map(function (header) {
    return String(header || '').trim().toLowerCase();
  });
  var mapping = {};
  Object.keys(aliases).forEach(function (field) {
    mapping[field] = '';
    for (var i = 0; i < aliases[field].length; i++) {
      var idx = normalizedHeaders.indexOf(aliases[field][i].toLowerCase());
      if (idx !== -1) {
        mapping[field] = headers[idx];
        break;
      }
    }
  });
  mapping.payment_method = mapping.paymentMethod;
  mapping.card_last4 = mapping.cardLast4;
  mapping.source_ref = mapping.sourceRef;
  mapping.category_allocations = mapping.allocations;
  return mapping;
}

function parseImportDate_(value, formatHint) {
  var raw = String(value || '').trim();
  if (!raw) return '';
  var iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return clampDayYmd_(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  var slash = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (slash) {
    var first = Number(slash[1]);
    var second = Number(slash[2]);
    var year = Number(slash[3]);
    if (formatHint === 'MDY' || (first <= 12 && second > 12)) {
      return clampDayYmd_(year, first, second);
    }
    return clampDayYmd_(year, second, first);
  }
  var parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    return formatYmdUtc_(parsed.getTime() + 8 * 3600 * 1000);
  }
  return '';
}

function importTypeFromText_(value, amount) {
  var text = String(value || '').trim().toLowerCase();
  if (/refund|退款/.test(text)) return 'refund';
  if (/income|收入|salary|出糧/.test(text)) return 'income';
  if (/transfer|轉帳|增值|還款/.test(text)) return 'transfer';
  if (/investment|投資/.test(text)) return 'investment';
  if (/expense|支出|debit/.test(text)) return 'expense';
  return amount < 0 ? 'expense' : 'expense';
}

export function planCsvImport(records, mapping, existingTransactions, options) {
  var opts = options || {};
  var map = Object.assign({}, mapping || {});
  if (!map.paymentMethod && map.payment_method) map.paymentMethod = map.payment_method;
  if (!map.cardLast4 && map.card_last4) map.cardLast4 = map.card_last4;
  if (!map.sourceRef && map.source_ref) map.sourceRef = map.source_ref;
  if (!map.allocations && map.category_allocations) map.allocations = map.category_allocations;
  var existing = existingTransactions || [];
  var byId = {};
  var byRef = {};
  existing.forEach(function (tx) {
    if (!tx) return;
    if (tx.id) byId[String(tx.id)] = tx;
    if (tx.source_ref) byRef[String(tx.source_ref)] = tx;
    if (tx.client_mutation_id) byRef['mutation:' + tx.client_mutation_id] = tx;
  });
  var seenImportKeys = {};
  var rows = (records || []).map(function (record, index) {
    var get = function (field) {
      return map[field] ? String(record[map[field]] || '').trim() : '';
    };
    var date = parseImportDate_(get('date'), opts.dateFormat);
    var rawAmountText = get('amount').replace(/,/g, '');
    var rawAmount = Number(rawAmountText.replace(/[^0-9.\-]/g, ''));
    var merchant = get('merchant') || get('merchantRaw') || '匯入交易';
    var type = importTypeFromText_(get('type'), rawAmount);
    var amountHkd = roundMoney_(Math.abs(rawAmount));
    var amountOrigText = get('amountOrig').replace(/,/g, '');
    var amountOrig = amountOrigText ? Math.abs(Number(amountOrigText.replace(/[^0-9.\-]/g, ''))) : amountHkd;
    var currency = String(get('currency') || 'HKD').toUpperCase();
    if (!FALLBACK_FX_RATES[currency]) currency = 'HKD';
    var recovered = Math.min(amountHkd, Math.max(0, Number(get('recovered').replace(/,/g, '')) || 0));
    var sourceRef = get('sourceRef');
    var incomingId = get('id');
    var errors = [];
    if (!date) errors.push('日期無效');
    if (!amountHkd || isNaN(amountHkd)) errors.push('金額無效');
    if (!merchant) errors.push('商戶為空');
    var tx = {
      id: incomingId || '',
      date: date,
      timestamp: date ? date + 'T' + (/^\d{1,2}:\d{2}/.test(get('time')) ? get('time').slice(0, 5) + ':00' : '12:00:00') + '+08:00' : '',
      source: get('source') || 'import',
      type: type,
      merchant: merchant,
      merchant_raw: get('merchantRaw') || merchant,
      category: type === 'income' ? '收入' : type === 'transfer' ? '內部轉帳' : type === 'investment' ? '投資儲蓄' : (get('category') || '其他'),
      amount_orig: roundMoney_(amountOrig || amountHkd),
      currency: currency,
      fx_rate: currency === 'HKD' || !amountOrig ? 1 : Math.round((amountHkd / amountOrig) * 100000) / 100000,
      amount_hkd: amountHkd,
      recovered_hkd: recovered,
      my_share_hkd: roundMoney_(amountHkd - recovered),
      payment_method: get('paymentMethod') || 'CSV 匯入',
      card_last4: normalizeAccountLast4(get('cardLast4')),
      status: opts.trustStatus && get('status') ? get('status') : 'needs_review',
      note: get('note'),
      source_ref: sourceRef,
      split_with: get('splitWith'),
      linked_tx_id: '',
      tags: normalizeTagsString(get('tags')),
      split_expected_hkd: 0,
      deleted_at: '',
      deleted_by: '',
      classification_source: 'import',
      classification_confidence: get('category') ? 0.8 : 0.4,
      classification_reason: get('category') ? 'CSV 匯入分類，待核對' : 'CSV 匯入未有分類',
      merged_into_id: '',
      refund_of_tx_id: '',
      category_allocations_json: get('allocations'),
      attachment_refs_json: '',
      client_mutation_id: ''
    };
    var duplicate = null;
    var duplicateReason = '';
    if (incomingId && byId[incomingId]) {
      duplicate = byId[incomingId];
      duplicateReason = '相同交易 ID';
    } else if (sourceRef && byRef[sourceRef]) {
      duplicate = byRef[sourceRef];
      duplicateReason = '相同 source_ref';
    } else if (!errors.length) {
      duplicate = findDuplicateTransaction(tx, existing.filter(function (item) { return !isDeletedTransaction(item); }));
      if (duplicate) duplicateReason = '日期、金額及商戶相似';
    }
    var importKey = sourceRef || incomingId || [date, amountHkd.toFixed(2), merchant.toLowerCase(), tx.payment_method.toLowerCase()].join('|');
    if (!duplicate && seenImportKeys[importKey]) {
      duplicateReason = '匯入檔內重複';
      duplicate = seenImportKeys[importKey];
    }
    seenImportKeys[importKey] = tx;
    var action = errors.length ? 'invalid' : duplicate ? 'skip' : 'create';
    return {
      rowNumber: record.__rowNumber || index + 2,
      action: action,
      errors: errors,
      duplicateReason: duplicateReason,
      reason: errors.length ? errors.join('；') : duplicateReason,
      duplicateTxId: duplicate && duplicate.id ? duplicate.id : '',
      transaction: tx
    };
  });
  var summary = { total: rows.length, create: 0, skip: 0, invalid: 0 };
  rows.forEach(function (row) { summary[row.action] += 1; });
  return { rows: rows, summary: summary, mapping: map, createCount: summary.create, duplicateCount: summary.skip, invalidCount: summary.invalid };
}

function recurringAmountHkd_(item, fxRates) {
  var amount = Math.abs(Number(item && item.amount) || 0);
  var currency = String((item && item.currency) || 'HKD').toUpperCase();
  var rate = fxRates && Number(fxRates[currency]) > 0
    ? Number(fxRates[currency])
    : (FALLBACK_FX_RATES[currency] || 1);
  return roundMoney_(amount * rate);
}

function recurringOccurrenceInMonth_(item, yearMonth) {
  var parts = String(yearMonth || '').split('-');
  if (parts.length !== 2) return '';
  return clampDayYmd_(Number(parts[0]), Number(parts[1]), item && item.day_of_month);
}

export function normalizeRecurringYearMonth(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return formatYmdUtc_(value.getTime() + 8 * 3600 * 1000).slice(0, 7);
  }
  var raw = String(value || '').trim();
  if (!raw) return '';
  var iso = raw.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?(?:T.*)?$/);
  if (iso) {
    var month = Number(iso[2]);
    return month >= 1 && month <= 12 ? iso[1] + '-' + ('0' + month).slice(-2) : '';
  }
  var slash = raw.match(/^(\d{4})[\/-](\d{1,2})/);
  if (slash) {
    var slashMonth = Number(slash[2]);
    return slashMonth >= 1 && slashMonth <= 12 ? slash[1] + '-' + ('0' + slashMonth).slice(-2) : '';
  }
  var parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) return formatYmdUtc_(parsed.getTime() + 8 * 3600 * 1000).slice(0, 7);
  return '';
}

export function maxRecurringYearMonth(a, b) {
  var left = normalizeRecurringYearMonth(a);
  var right = normalizeRecurringYearMonth(b);
  if (!left) return right;
  if (!right) return left;
  return left >= right ? left : right;
}

export function recurringOccurrenceDate(item, yearMonth) {
  var ym = normalizeRecurringYearMonth(yearMonth);
  if (!ym) return '';
  return recurringOccurrenceInMonth_(item || {}, ym);
}

function recurringNameTokens_(value) {
  return merchantTokens(value).filter(function (token) {
    return ['每月', '固定', '自動', '入帳', '支出', '訂閱', '會籍', '方案', 'monthly', 'subscription'].indexOf(token) === -1;
  });
}

function recurringNamesLikelySame_(a, b) {
  var ta = recurringNameTokens_(a);
  var tb = recurringNameTokens_(b);
  if (!ta.length || !tb.length) return false;
  var ca = ta.join('');
  var cb = tb.join('');
  if (ca === cb) return true;
  var minCompact = /[\u3400-\u9fff]/.test(ca + cb) ? 2 : 4;
  if (ca.length >= minCompact && cb.length >= minCompact && (ca.indexOf(cb) !== -1 || cb.indexOf(ca) !== -1)) return true;
  var overlap = 0;
  ta.forEach(function (token) { if (tb.indexOf(token) !== -1) overlap += 1; });
  if (!overlap) return false;
  var smaller = Math.min(ta.length, tb.length);
  var union = ta.length + tb.length - overlap;
  if (overlap === smaller) return true;
  return union > 0 && overlap / union >= 0.6;
}

function recurringPaymentLikelySame_(a, b) {
  var left = String(a || '').trim().toLowerCase();
  var right = String(b || '').trim().toLowerCase();
  if (!left || !right) return null;
  if (left === right) return true;
  var keywords = ['hsbc', 'aeon', 'dbs', 'payme', 'octopus', '八達通', 'fps', '轉數快', 'cash', '現金', '創興', 'chong hing', '渣打', 'standard chartered', '恒生', 'hang seng', '中銀', 'boc', 'citibank', '花旗'];
  for (var i = 0; i < keywords.length; i++) {
    if (left.indexOf(keywords[i]) !== -1 && right.indexOf(keywords[i]) !== -1) return true;
  }
  if ((left.indexOf('cash') !== -1 || left.indexOf('現金') !== -1) &&
      (right.indexOf('cash') !== -1 || right.indexOf('現金') !== -1)) return true;
  return recurringNamesLikelySame_(left, right);
}

function recurringCategoryForType_(item) {
  var type = String((item && item.type) || 'expense');
  if (type === 'investment') return '投資儲蓄';
  if (type === 'income') return '收入';
  if (type === 'transfer') return '內部轉帳';
  return String((item && item.category) || '其他');
}

export function recurringDefinitionSignature(item) {
  var rec = item || {};
  return [
    String(rec.type || 'expense'),
    String(Math.min(31, Math.max(1, parseInt(rec.day_of_month, 10) || 1))),
    roundMoney_(Math.abs(Number(rec.amount) || 0)).toFixed(2),
    String(rec.currency || 'HKD').toUpperCase(),
    recurringNameTokens_(rec.name).join(''),
    recurringCategoryForType_(rec),
    merchantTokens(rec.payment_method).join('')
  ].join('|');
}

export function recurringOccurrenceRef(item, yearMonth) {
  var ym = normalizeRecurringYearMonth(yearMonth);
  if (!ym) return '';
  var id = String((item && item.id) || '').trim();
  if (id) return 'recurring_' + id + '_' + ym;
  return 'recurring_sig_' + backupChecksum(recurringDefinitionSignature(item)).replace(/[^a-z0-9-]/gi, '') + '_' + ym;
}

function recurringAmountMatch_(item, tx) {
  var expectedOrig = Math.abs(Number(item && item.amount) || 0);
  var expectedCurrency = String((item && item.currency) || 'HKD').toUpperCase();
  var txOrig = Math.abs(Number(tx && tx.amount_orig) || 0);
  var txCurrency = String((tx && tx.currency) || 'HKD').toUpperCase();
  var exactOrig = expectedCurrency === txCurrency && Math.abs(expectedOrig - txOrig) <= 0.01;
  var expectedHkd = recurringAmountHkd_(item, null);
  var txHkd = Math.abs(Number(tx && tx.amount_hkd) || 0);
  var hkdDiff = Math.abs(expectedHkd - txHkd);
  return {
    exactOrig: exactOrig,
    exactHkd: hkdDiff <= 0.01,
    closeHkd: hkdDiff <= Math.max(1, expectedHkd * 0.02),
    expectedHkd: expectedHkd,
    txHkd: txHkd,
    diffHkd: hkdDiff
  };
}

export function findRecurringOccurrenceTransaction(item, yearMonth, transactions) {
  var ym = normalizeRecurringYearMonth(yearMonth);
  if (!item || !ym) return null;
  var occurrenceDate = recurringOccurrenceDate(item, ym);
  var expectedType = String(item.type || 'expense');
  var expectedCategory = recurringCategoryForType_(item);
  var exactRef = recurringOccurrenceRef(item, ym);
  var signatureRef = 'recurring_sig_' + backupChecksum(recurringDefinitionSignature(item)).replace(/[^a-z0-9-]/gi, '') + '_' + ym;
  var list = transactions || [];

  for (var i = 0; i < list.length; i++) {
    var exactTx = list[i];
    if (!exactTx) continue;
    if (String(exactTx.source_ref || '') === exactRef || String(exactTx.source_ref || '') === signatureRef ||
        String(exactTx.client_mutation_id || '') === exactRef || String(exactTx.client_mutation_id || '') === signatureRef) {
      return { transaction: exactTx, reason: 'exact_source_ref', exact: true, deleted: isDeletedTransaction(exactTx) };
    }
  }

  var best = null;
  list.forEach(function (tx) {
    if (!tx || String(tx.date || '').indexOf(ym) !== 0) return;
    if (String(tx.type || 'expense') !== expectedType) return;
    var amount = recurringAmountMatch_(item, tx);
    if (!amount.exactOrig && !amount.closeHkd) return;
    var recurringSource = tx.source === 'recurring' || /^recurring[_:]/.test(String(tx.source_ref || ''));
    var deleted = isDeletedTransaction(tx);
    if (deleted && !recurringSource) return;
    var nameMatch = recurringNamesLikelySame_(item.name, tx.merchant) ||
      recurringNamesLikelySame_(item.name, tx.merchant_raw);
    var categoryMatch = String(tx.category || '') === expectedCategory;
    var paymentMatch = recurringPaymentLikelySame_(item.payment_method, tx.payment_method);
    var dateDiff = Math.abs(diffDaysYmd_(occurrenceDate, String(tx.date || '').slice(0, 10)));
    var score = 0;
    var reason = '';

    if (recurringSource) {
      if (amount.exactOrig) score += 35;
      else if (amount.exactHkd) score += 30;
      else score += 18;
      if (nameMatch) score += 35;
      if (categoryMatch) score += 15;
      if (paymentMatch === true) score += 10;
      else if (paymentMatch === null) score += 4;
      if (dateDiff === 0) score += 15;
      else if (dateDiff <= 3) score += 10;
      else if (dateDiff <= 7) score += 4;
      var strongRecurring = (nameMatch && (categoryMatch || paymentMatch === true || dateDiff <= 7)) ||
        (categoryMatch && paymentMatch === true && dateDiff <= 3 && (amount.exactOrig || amount.exactHkd));
      if (!strongRecurring || score < 65) return;
      reason = deleted ? 'deleted_recurring_occurrence' : 'recurring_equivalent';
    } else {
      if (!nameMatch || !categoryMatch) return;
      if (!amount.exactOrig && !(amount.exactHkd && paymentMatch !== false && dateDiff <= 5)) return;
      if (paymentMatch === false && dateDiff > 5) return;
      if (paymentMatch !== true && dateDiff > 5) return;
      score = 70 + (paymentMatch === true ? 15 : 0) + (dateDiff <= 3 ? 10 : 5) + (amount.exactOrig ? 5 : 0);
      reason = 'manual_or_bank_equivalent';
    }

    if (!best || score > best.score) {
      best = { transaction: tx, reason: reason, exact: false, deleted: deleted, score: score };
    }
  });
  return best;
}

export function isRecurringOccurrenceLogged(item, yearMonth, transactions) {
  return Boolean(findRecurringOccurrenceTransaction(item, yearMonth, transactions));
}

function recurringDefinitionsLikelySame_(a, b) {
  if (!a || !b) return false;
  if (String(a.id || '') && String(a.id || '') === String(b.id || '')) return true;
  if (recurringDefinitionSignature(a) === recurringDefinitionSignature(b)) return true;
  if (String(a.type || 'expense') !== String(b.type || 'expense')) return false;
  if (Number(a.day_of_month || 1) !== Number(b.day_of_month || 1)) return false;
  if (!recurringNamesLikelySame_(a.name, b.name)) return false;
  if (recurringCategoryForType_(a) !== recurringCategoryForType_(b)) return false;
  var paymentMatch = recurringPaymentLikelySame_(a.payment_method, b.payment_method);
  if (paymentMatch === false) return false;
  var amountA = Math.abs(Number(a.amount) || 0);
  var amountB = Math.abs(Number(b.amount) || 0);
  var currencyA = String(a.currency || 'HKD').toUpperCase();
  var currencyB = String(b.currency || 'HKD').toUpperCase();
  if (currencyA === currencyB && Math.abs(amountA - amountB) <= 0.01) return true;
  return paymentMatch === true && currencyA === currencyB && amountA > 0 && amountB > 0 &&
    Math.abs(amountA - amountB) / Math.max(amountA, amountB) <= 0.2;
}

export function mergeRecurringDefinitions(currentList, incomingList) {
  var current = Array.isArray(currentList) ? currentList : [];
  var incoming = Array.isArray(incomingList) ? incomingList : [];
  var usedCurrentIds = {};
  var usedOutputIds = {};

  function findCurrent(item, exactIdOnly) {
    var i;
    if (item && item.id) {
      for (i = 0; i < current.length; i++) {
        if (String(current[i].id || '') === String(item.id)) return current[i];
      }
    }
    if (exactIdOnly) return null;
    for (i = 0; i < current.length; i++) {
      if (recurringDefinitionSignature(current[i]) === recurringDefinitionSignature(item)) return current[i];
    }
    for (i = 0; i < current.length; i++) {
      if (recurringDefinitionsLikelySame_(current[i], item)) return current[i];
    }
    return null;
  }

  return incoming.map(function (rawItem, index) {
    var item = Object.assign({}, rawItem || {});
    var matched = findCurrent(item, false);
    var matchedId = matched ? String(matched.id || '').trim() : '';
    var incomingId = String(item.id || '').trim();
    var nextId = '';

    if (matchedId && !usedCurrentIds[matchedId]) {
      nextId = matchedId;
      usedCurrentIds[matchedId] = true;
    } else if (incomingId && !usedOutputIds[incomingId]) {
      nextId = incomingId;
    } else {
      nextId = 'rec_sig_' + backupChecksum(recurringDefinitionSignature(item)).replace(/[^a-z0-9-]/gi, '').slice(0, 24);
      if (usedOutputIds[nextId]) nextId += '_' + (index + 1);
    }
    usedOutputIds[nextId] = true;
    item.id = nextId;
    item.last_run_ym = maxRecurringYearMonth(matched && matched.last_run_ym, item.last_run_ym);
    return item;
  });
}

export function planRecurringDailyRun(recurringList, transactions, referenceDate) {
  var ref = parseYmdParts_(referenceDate) ? String(referenceDate).slice(0, 10) : currentHktYmd_();
  var ym = ref.slice(0, 7);
  var seenSignatures = {};
  var actions = (recurringList || []).map(function (item, index) {
    var rec = item || {};
    var occurrenceDate = recurringOccurrenceDate(rec, ym);
    var base = {
      index: index,
      item: rec,
      yearMonth: ym,
      occurrenceDate: occurrenceDate,
      timestamp: occurrenceDate ? occurrenceDate + 'T08:00:00+08:00' : '',
      sourceRef: recurringOccurrenceRef(rec, ym),
      clientMutationId: recurringOccurrenceRef(rec, ym),
      signature: recurringDefinitionSignature(rec),
      repairLastRunYm: ''
    };
    if (rec.active === false || String(rec.active).toLowerCase() === 'false') {
      base.action = 'skip_inactive';
      return base;
    }
    if (String(rec.type || 'expense') === 'income') {
      base.action = 'skip_income_forecast_only';
      return base;
    }
    if (!occurrenceDate || occurrenceDate > ref) {
      base.action = 'skip_future';
      return base;
    }
    if (seenSignatures[base.signature]) {
      base.action = 'skip_duplicate_definition';
      base.repairLastRunYm = ym;
      return base;
    }
    seenSignatures[base.signature] = true;
    var lastRun = normalizeRecurringYearMonth(rec.last_run_ym);
    if (lastRun >= ym) {
      base.action = 'skip_already_run';
      return base;
    }
    var existing = findRecurringOccurrenceTransaction(rec, ym, transactions || []);
    if (existing) {
      base.action = 'skip_existing';
      base.existingTransaction = existing.transaction;
      base.reason = existing.reason;
      base.repairLastRunYm = ym;
      return base;
    }
    base.action = 'create';
    base.repairLastRunYm = ym;
    return base;
  });
  return {
    referenceDate: ref,
    yearMonth: ym,
    actions: actions,
    createCount: actions.filter(function (action) { return action.action === 'create'; }).length,
    skipCount: actions.filter(function (action) { return action.action !== 'create'; }).length
  };
}


function recurringCleanupDatePart_(value) {
  var raw = String(value || '').trim();
  var match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function recurringCleanupCreatedKey_(tx) {
  return String((tx && (tx.created_at || tx.timestamp)) || ((tx && tx.date) || '')).trim();
}

function recurringCleanupIsRecurringSource_(tx) {
  return Boolean(tx) && (tx.source === 'recurring' || /^recurring[_:]/.test(String(tx.source_ref || '')) ||
    /^recurring[_:]/.test(String(tx.client_mutation_id || '')));
}

function recurringCleanupMatch_(item, yearMonth, tx) {
  if (!item || !tx || isDeletedTransaction(tx)) return null;
  var ym = normalizeRecurringYearMonth(yearMonth);
  var txDate = recurringCleanupDatePart_(tx.date);
  if (!ym || txDate.indexOf(ym) !== 0) return null;
  var expectedType = String(item.type || 'expense');
  if (expectedType === 'income' || String(tx.type || 'expense') !== expectedType) return null;

  var exactRef = recurringOccurrenceRef(item, ym);
  var signatureRef = 'recurring_sig_' + backupChecksum(recurringDefinitionSignature(item)).replace(/[^a-z0-9-]/gi, '') + '_' + ym;
  var exact = String(tx.source_ref || '') === exactRef || String(tx.source_ref || '') === signatureRef ||
    String(tx.client_mutation_id || '') === exactRef || String(tx.client_mutation_id || '') === signatureRef;
  var amount = recurringAmountMatch_(item, tx);
  if (!exact && !amount.exactOrig && !amount.exactHkd) return null;

  var nameMatch = recurringNamesLikelySame_(item.name, tx.merchant) ||
    recurringNamesLikelySame_(item.name, tx.merchant_raw);
  var categoryMatch = String(tx.category || '') === recurringCategoryForType_(item);
  var paymentMatch = recurringPaymentLikelySame_(item.payment_method, tx.payment_method);
  var occurrenceDate = recurringOccurrenceDate(item, ym);
  var dateDiff = Math.abs(diffDaysYmd_(occurrenceDate, txDate));
  var recurringSource = recurringCleanupIsRecurringSource_(tx);

  if (!exact) {
    // Cleanup deletes data, so it is deliberately stricter than daily-run
    // suppression: a similar amount/category alone is never enough.
    if (!nameMatch) return null;
    if (!categoryMatch && paymentMatch !== true) return null;
    if (!recurringSource && (!categoryMatch || (paymentMatch !== true && dateDiff > 5))) return null;
  }

  var score = exact ? 140 : 0;
  if (amount.exactOrig) score += 35;
  else if (amount.exactHkd) score += 30;
  else if (amount.closeHkd) score += 12;
  if (nameMatch) score += 40;
  if (categoryMatch) score += 15;
  if (paymentMatch === true) score += 10;
  else if (paymentMatch === null) score += 3;
  if (dateDiff === 0) score += 15;
  else if (dateDiff <= 3) score += 8;
  else if (dateDiff <= 7) score += 3;
  if (recurringSource) score += 5;

  return {
    transaction: tx,
    exact: exact,
    recurringSource: recurringSource,
    nameMatch: nameMatch,
    categoryMatch: categoryMatch,
    paymentMatch: paymentMatch,
    dateDiff: dateDiff,
    score: score,
    reason: exact ? 'exact_source_ref' : (recurringSource ? 'recurring_equivalent' : 'manual_or_bank_equivalent')
  };
}

function recurringCleanupKeepCompare_(occurrenceDate) {
  return function (a, b) {
    var aTx = a.transaction;
    var bTx = b.transaction;
    var aDate = recurringCleanupDatePart_(aTx.date);
    var bDate = recurringCleanupDatePart_(bTx.date);
    var aScheduled = aDate === occurrenceDate ? 0 : 1;
    var bScheduled = bDate === occurrenceDate ? 0 : 1;
    if (aScheduled !== bScheduled) return aScheduled - bScheduled;
    if (aDate !== bDate) return aDate < bDate ? -1 : 1;
    var aCreated = recurringCleanupCreatedKey_(aTx);
    var bCreated = recurringCleanupCreatedKey_(bTx);
    if (aCreated !== bCreated) return aCreated < bCreated ? -1 : 1;
    if (a.recurringSource !== b.recurringSource) return a.recurringSource ? 1 : -1;
    if (a.score !== b.score) return b.score - a.score;
    return String(aTx.id || '').localeCompare(String(bTx.id || ''));
  };
}

/**
 * Plan the approved one-time cleanup for duplicate monthly recurring rows
 * created/dated on the incident date. This is intentionally narrow: only
 * later recurring-source duplicates are returned for soft deletion, and only
 * when an original/earliest equivalent occurrence can be identified.
 */
export function planDuplicateRecurringCleanup(recurringList, transactions, options) {
  var opts = options || {};
  var yearMonth = normalizeRecurringYearMonth(opts.yearMonth || '2026-12') || '2026-12';
  var duplicateDate = recurringCleanupDatePart_(opts.duplicateDate || '2026-12-13') || '2026-12-13';
  var txList = Array.isArray(transactions) ? transactions : [];
  var groups = [];
  var groupBySignature = {};

  (recurringList || []).forEach(function (rawItem, index) {
    var item = rawItem || {};
    if (String(item.type || 'expense') === 'income') return;
    var signature = recurringDefinitionSignature(item);
    if (!groupBySignature[signature]) {
      groupBySignature[signature] = {
        signature: signature,
        item: item,
        definitions: [],
        occurrenceDate: recurringOccurrenceDate(item, yearMonth),
        candidates: []
      };
      groups.push(groupBySignature[signature]);
    }
    groupBySignature[signature].definitions.push({ item: item, index: index });
  });

  var matchesByTxId = {};
  groups.forEach(function (group) {
    txList.forEach(function (tx) {
      var match = recurringCleanupMatch_(group.item, yearMonth, tx);
      if (!match || !tx.id) return;
      match.group = group;
      group.candidates.push(match);
      var txId = String(tx.id);
      if (!matchesByTxId[txId]) matchesByTxId[txId] = [];
      matchesByTxId[txId].push(match);
    });
  });

  // A transaction that plausibly belongs to two different definitions is
  // ambiguous for deletion purposes, unless one match is exact.
  var ambiguousTxIds = {};
  Object.keys(matchesByTxId).forEach(function (txId) {
    var matches = matchesByTxId[txId].slice().sort(function (a, b) { return b.score - a.score; });
    if (matches.length > 1 && !matches[0].exact && matches[0].score - matches[1].score < 10) {
      ambiguousTxIds[txId] = true;
    }
  });

  var deletions = [];
  var kept = [];
  var repairRecurringIds = [];
  var repairSeen = {};

  groups.forEach(function (group) {
    var candidates = group.candidates.filter(function (match) {
      return !ambiguousTxIds[String(match.transaction.id)];
    });
    if (candidates.length < 2) return;

    function isIncidentDuplicate(match) {
      if (!match.recurringSource) return false;
      var tx = match.transaction;
      return recurringCleanupDatePart_(tx.date) === duplicateDate ||
        recurringCleanupDatePart_(tx.created_at) === duplicateDate ||
        recurringCleanupDatePart_(tx.timestamp) === duplicateDate;
    }

    var incident = candidates.filter(isIncidentDuplicate);
    if (!incident.length) return;
    var nonIncident = candidates.filter(function (match) { return !isIncidentDuplicate(match); });
    var compare = recurringCleanupKeepCompare_(group.occurrenceDate);
    var keeper = null;
    if (nonIncident.length) {
      keeper = nonIncident.slice().sort(compare)[0];
    } else if (incident.length >= 2) {
      keeper = incident.slice().sort(compare)[0];
    }
    if (!keeper) return;

    var groupDeletions = incident.filter(function (match) {
      return String(match.transaction.id) !== String(keeper.transaction.id);
    });
    if (!groupDeletions.length) return;

    kept.push({
      id: String(keeper.transaction.id),
      merchant: String(keeper.transaction.merchant || group.item.name || ''),
      date: recurringCleanupDatePart_(keeper.transaction.date),
      amount_hkd: Math.abs(Number(keeper.transaction.amount_hkd) || 0),
      recurringId: String(group.item.id || ''),
      recurringName: String(group.item.name || '')
    });

    group.definitions.forEach(function (entry) {
      var id = String(entry.item.id || '').trim();
      if (id && !repairSeen[id]) {
        repairSeen[id] = true;
        repairRecurringIds.push(id);
      }
    });

    groupDeletions.forEach(function (match) {
      var tx = match.transaction;
      deletions.push({
        id: String(tx.id),
        merchant: String(tx.merchant || group.item.name || ''),
        date: recurringCleanupDatePart_(tx.date),
        created_at: String(tx.created_at || tx.timestamp || ''),
        amount_orig: Math.abs(Number(tx.amount_orig) || 0),
        currency: String(tx.currency || 'HKD').toUpperCase(),
        amount_hkd: Math.abs(Number(tx.amount_hkd) || 0),
        keptId: String(keeper.transaction.id),
        keptDate: recurringCleanupDatePart_(keeper.transaction.date),
        recurringId: String(group.item.id || ''),
        recurringName: String(group.item.name || ''),
        occurrenceDate: group.occurrenceDate,
        reason: match.reason
      });
    });
  });

  deletions.sort(function (a, b) {
    return String(a.merchant).localeCompare(String(b.merchant)) ||
      String(a.created_at).localeCompare(String(b.created_at)) ||
      String(a.id).localeCompare(String(b.id));
  });

  return {
    yearMonth: yearMonth,
    duplicateDate: duplicateDate,
    count: deletions.length,
    deleteIds: deletions.map(function (item) { return item.id; }),
    deletions: deletions,
    kept: kept,
    repairRecurringIds: repairRecurringIds
  };
}

function recurringAlreadyLogged_(item, occurrenceDate, transactions) {
  if (!item || !occurrenceDate) return null;
  var found = findRecurringOccurrenceTransaction(item, String(occurrenceDate).slice(0, 7), transactions || []);
  return found && !found.deleted ? found.transaction : null;
}

export function computeBudgetPace(transactions, budgets, referenceDate) {
  var ref = parseYmdParts_(referenceDate) ? String(referenceDate).slice(0, 10) : currentHktYmd_();
  var yearMonth = ref.slice(0, 7);
  var parts = parseYmdParts_(ref);
  var daysInMonth = daysInMonthUtc_(parts.year, parts.month);
  var elapsedPct = Math.round((parts.day / daysInMonth) * 1000) / 10;
  var summary = summarizeNetSpend(transactions || [], yearMonth);
  return (budgets || []).map(function (budget) {
    var category = String(budget.category || '');
    var limit = Math.max(0, Number(budget.monthly_limit_hkd) || 0);
    var spent = roundMoney_(summary.byCategory[category] || 0);
    var budgetPct = limit > 0 ? Math.round((spent / limit) * 1000) / 10 : 0;
    var projected = parts.day > 0 ? roundMoney_((spent / parts.day) * daysInMonth) : spent;
    return {
      category: category,
      limit: limit,
      spent: spent,
      remaining: roundMoney_(limit - spent),
      elapsedPct: elapsedPct,
      budgetPct: budgetPct,
      paceDeltaPct: roundMoney_(budgetPct - elapsedPct),
      spentHkd: spent,
      limitHkd: limit,
      projectedMonthEndHkd: projected,
      projectedSpendHkd: projected,
      dailyAllowanceHkd: roundMoney_((limit - spent) / Math.max(1, daysInMonth - parts.day + 1)),
      projectedOverHkd: roundMoney_(Math.max(0, projected - limit)),
      alertThreshold: Number(budget.alert_threshold_pct) || 80,
      status: limit <= 0 ? 'no_limit' : budgetPct >= 100 ? 'over' : budgetPct > elapsedPct + 10 ? 'fast' : budgetPct < elapsedPct - 10 ? 'slow' : 'on_track'
    };
  }).filter(function (item) { return item.category && (item.limit > 0 || item.spent > 0); })
    .sort(function (a, b) {
      return (b.projectedOverHkd - a.projectedOverHkd) || (b.paceDeltaPct - a.paceDeltaPct) || (b.budgetPct - a.budgetPct);
    });
}

function median_(values) {
  var list = (values || []).filter(function (value) { return isFinite(Number(value)); }).map(Number).sort(function (a, b) { return a - b; });
  if (!list.length) return 0;
  var mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

export function computeCashFlowForecast(input) {
  var opts = input || {};
  var transactions = activeTransactions(opts.transactions || []);
  var budgets = opts.budgets || [];
  var recurring = (opts.recurring || []).filter(function (item) {
    return item && item.active !== false && String(item.active).toLowerCase() !== 'false';
  });
  var accounts = opts.accounts || [];
  var statements = opts.statements || [];
  var referenceDate = parseYmdParts_(opts.referenceDate) ? String(opts.referenceDate).slice(0, 10) : currentHktYmd_();
  var horizonDays = Math.max(1, Math.min(31, Number(opts.horizonDays) || 14));
  var horizonEnd = addDaysYmd_(referenceDate, horizonDays);
  var refParts = parseYmdParts_(referenceDate);
  var yearMonth = referenceDate.slice(0, 7);
  var daysInMonth = daysInMonthUtc_(refParts.year, refParts.month);
  var monthEnd = clampDayYmd_(refParts.year, refParts.month, daysInMonth);
  var remainingDays = Math.max(0, daysInMonth - refParts.day);
  var fxRates = opts.fxRates || null;

  var incomeReceived = 0;
  var expenseMtd = 0;
  var investmentMtd = 0;
  var variableMtd = 0;
  var futureLoggedSameMonthIncome = 0;
  var futureLoggedSameMonthExpense = 0;
  var futureLoggedSameMonthInvestment = 0;
  var pendingAa = 0;
  var oldestPendingAa = null;
  transactions.forEach(function (tx) {
    var date = String(tx.date || '').slice(0, 10);
    var pending = computePendingSplitHkd(tx);
    if (pending > 0) {
      pendingAa += pending;
      if (!oldestPendingAa || date < String(oldestPendingAa.date || '')) oldestPendingAa = tx;
    }
    if (date.indexOf(yearMonth) !== 0) return;
    if (date > referenceDate) {
      if (tx.type === 'income') futureLoggedSameMonthIncome += Math.abs(Number(tx.amount_hkd) || 0);
      else if (tx.type === 'investment') futureLoggedSameMonthInvestment += Math.abs(personalNetHkd(tx));
      else if (tx.type === 'expense' || tx.type === 'refund') futureLoggedSameMonthExpense += spendContributionHkd(tx);
      return;
    }
    if (tx.type === 'income') incomeReceived += Math.abs(Number(tx.amount_hkd) || 0);
    else if (tx.type === 'investment') investmentMtd += Math.abs(personalNetHkd(tx));
    else if (tx.type === 'expense' || tx.type === 'refund') {
      var contribution = spendContributionHkd(tx);
      expenseMtd += contribution;
      var srcRef = String(tx.source_ref || '');
      var isRecurringTx = tx.source === 'recurring' || srcRef.indexOf('recurring_') === 0 || srcRef.indexOf('recurring:') === 0;
      if (!isRecurringTx && Math.abs(contribution) < 5000) variableMtd += contribution;
    }
  });
  incomeReceived = roundMoney_(incomeReceived);
  expenseMtd = roundMoney_(Math.max(0, expenseMtd));
  investmentMtd = roundMoney_(investmentMtd);
  variableMtd = roundMoney_(Math.max(0, variableMtd));
  futureLoggedSameMonthIncome = roundMoney_(futureLoggedSameMonthIncome);
  futureLoggedSameMonthExpense = roundMoney_(Math.max(0, futureLoggedSameMonthExpense));
  futureLoggedSameMonthInvestment = roundMoney_(futureLoggedSameMonthInvestment);
  pendingAa = roundMoney_(pendingAa);

  var expectedRemainingIncome = 0;
  var remainingRecurringExpense = 0;
  var remainingRecurringInvestment = 0;
  var overdueExpectedIncome = [];
  var upcomingEvents = [];
  var recurringCategoryRemaining = {};

  function addRecurringEvent(item, occurrenceDate, status) {
    var amount = recurringAmountHkd_(item, fxRates);
    upcomingEvents.push({
      id: 'recurring:' + (item.id || item.name) + ':' + occurrenceDate,
      date: occurrenceDate,
      daysUntil: diffDaysYmd_(referenceDate, occurrenceDate),
      kind: item.type === 'income' ? 'recurring_income' : item.type === 'investment' ? 'recurring_investment' : 'recurring_expense',
      label: item.name || '固定項目',
      amountHkd: amount,
      direction: item.type === 'income' ? 'in' : 'out',
      status: status || 'expected',
      category: item.category || '',
      paymentMethod: item.payment_method || '',
      recurringId: item.id || ''
    });
  }

  recurring.forEach(function (item) {
    var occurrence = recurringOccurrenceInMonth_(item, yearMonth);
    var amount = recurringAmountHkd_(item, fxRates);
    var logged = recurringAlreadyLogged_(item, occurrence, transactions);
    if (!logged && occurrence >= referenceDate) {
      if (item.type === 'income') expectedRemainingIncome += amount;
      else if (item.type === 'investment') remainingRecurringInvestment += amount;
      else {
        remainingRecurringExpense += amount;
        if (item.category) recurringCategoryRemaining[item.category] = (recurringCategoryRemaining[item.category] || 0) + amount;
      }
    } else if (!logged && occurrence < referenceDate && item.type === 'income') {
      expectedRemainingIncome += amount;
      overdueExpectedIncome.push({
        id: item.id || '',
        name: item.name || '固定收入',
        expectedDate: occurrence,
        amountHkd: amount
      });
    }

    [0, 1].forEach(function (monthOffset) {
      var eventMonth = shiftYmdMonth_(referenceDate, monthOffset, 1).slice(0, 7);
      var eventDate = recurringOccurrenceInMonth_(item, eventMonth);
      if (eventDate < referenceDate || eventDate > horizonEnd) return;
      if (recurringAlreadyLogged_(item, eventDate, transactions)) return;
      addRecurringEvent(item, eventDate, 'expected');
    });
  });
  overdueExpectedIncome.forEach(function (item) {
    upcomingEvents.push({
      id: 'overdue-income:' + (item.id || item.name) + ':' + item.expectedDate,
      date: referenceDate,
      daysUntil: 0,
      kind: 'recurring_income_overdue',
      label: item.name + '（預計收入尚未確認）',
      amountHkd: item.amountHkd,
      direction: 'in',
      status: 'overdue_expected',
      category: '收入',
      paymentMethod: '',
      recurringId: item.id
    });
  });

  var budgetPace = computeBudgetPace(transactions, budgets, referenceDate);
  var budgetedItems = budgetPace.filter(function (item) { return item.limit > 0; });
  var budgetedCategoryMap = {};
  budgetedItems.forEach(function (item) { budgetedCategoryMap[item.category] = true; });
  var remainingBudgetedRecurringExpense = 0;
  Object.keys(recurringCategoryRemaining).forEach(function (cat) {
    if (budgetedCategoryMap[cat]) remainingBudgetedRecurringExpense += recurringCategoryRemaining[cat];
  });
  remainingBudgetedRecurringExpense = roundMoney_(remainingBudgetedRecurringExpense);
  var totalBudget = roundMoney_(budgetedItems.reduce(function (sum, item) { return sum + item.limit; }, 0));
  var budgetSpent = roundMoney_(budgetedItems.reduce(function (sum, item) { return sum + item.spent; }, 0));
  var budgetHeadroom = roundMoney_(totalBudget - budgetSpent - remainingBudgetedRecurringExpense);
  var budgetRemainingForVariable = Math.max(0, budgetHeadroom);

  var variableEstimates = [];
  if (refParts.day > 0 && remainingDays > 0) {
    variableEstimates.push(roundMoney_((variableMtd / refParts.day) * remainingDays));
  }
  var historicalRemaining = [];
  for (var offset = 1; offset <= 3; offset++) {
    var histMonth = shiftYmdMonth_(referenceDate, -offset, 1).slice(0, 7);
    var histParts = histMonth.split('-');
    var histDays = daysInMonthUtc_(Number(histParts[0]), Number(histParts[1]));
    var histStartDay = Math.min(histDays, refParts.day + 1);
    var histTotal = 0;
    var histCount = 0;
    transactions.forEach(function (tx) {
      var date = String(tx.date || '').slice(0, 10);
      if (date.indexOf(histMonth) !== 0) return;
      var day = Number(date.slice(8, 10));
      if (day < histStartDay) return;
      if (tx.type !== 'expense' && tx.type !== 'refund') return;
      var histSrcRef = String(tx.source_ref || '');
      if (tx.source === 'recurring' || histSrcRef.indexOf('recurring_') === 0 || histSrcRef.indexOf('recurring:') === 0) return;
      var contribution = spendContributionHkd(tx);
      if (Math.abs(contribution) >= 5000) return;
      histTotal += contribution;
      histCount += 1;
    });
    if (histCount > 0) historicalRemaining.push(Math.max(0, histTotal));
  }
  if (historicalRemaining.length) variableEstimates.push(roundMoney_(median_(historicalRemaining)));
  if (totalBudget > 0) variableEstimates.push(roundMoney_(budgetRemainingForVariable));

  var variableForecast = remainingDays === 0 ? 0 : roundMoney_(median_(variableEstimates));
  var variableLow = remainingDays === 0 || !variableEstimates.length ? 0 : roundMoney_(Math.min.apply(null, variableEstimates));
  var variableHigh = remainingDays === 0 || !variableEstimates.length ? 0 : roundMoney_(Math.max.apply(null, variableEstimates));
  if (variableLow > variableForecast) variableLow = variableForecast;
  if (variableHigh < variableForecast) variableHigh = variableForecast;

  var projectedExpense = roundMoney_(Math.max(0, expenseMtd + futureLoggedSameMonthExpense + remainingRecurringExpense + variableForecast));
  var projectedExpenseLow = roundMoney_(Math.max(0, expenseMtd + futureLoggedSameMonthExpense + remainingRecurringExpense + variableLow));
  var projectedExpenseHigh = roundMoney_(Math.max(0, expenseMtd + futureLoggedSameMonthExpense + remainingRecurringExpense + variableHigh));
  var projectedIncome = roundMoney_(incomeReceived + futureLoggedSameMonthIncome + expectedRemainingIncome);
  var projectedInvestment = roundMoney_(investmentMtd + futureLoggedSameMonthInvestment + remainingRecurringInvestment);
  var taxCfg = normalizeTaxReserveConfig(opts.taxReserve);
  var estimatedTax = 0;
  if (projectedIncome > 0 && taxCfg.mode === 'rate') estimatedTax = roundMoney_(projectedIncome * taxCfg.value / 100);
  else if (projectedIncome > 0 && taxCfg.mode === 'fixed') estimatedTax = roundMoney_(taxCfg.value);
  var projectedNet = roundMoney_(projectedIncome - estimatedTax - projectedExpense - projectedInvestment);
  var projectedNetLow = roundMoney_(projectedIncome - estimatedTax - projectedExpenseHigh - projectedInvestment);
  var projectedNetHigh = roundMoney_(projectedIncome - estimatedTax - projectedExpenseLow - projectedInvestment);

  var targetSavingsRate = Math.max(0, Math.min(80, Number(opts.targetSavingsRate) || 20));
  var incomeBasedSafe = roundMoney_(
    projectedIncome - estimatedTax - expenseMtd - futureLoggedSameMonthExpense - remainingRecurringExpense -
    projectedInvestment - (projectedIncome * targetSavingsRate / 100)
  );
  var safeBasis = totalBudget > 0 ? 'budget' : 'income_target';
  var safeToSpendTotal = roundMoney_(Math.max(0, safeBasis === 'budget' ? budgetHeadroom : incomeBasedSafe));
  var safeDays = Math.max(1, remainingDays + 1);
  var safePerDay = roundMoney_(safeToSpendTotal / safeDays);

  var statementDueNext14 = 0;
  var generatedStatements = generateStatementCycles(accounts, statements, transactions, referenceDate);
  generatedStatements.forEach(function (statement) {
    var summary = computeStatementSummary(statement, transactions, accounts, referenceDate);
    var account = accounts.filter(function (acc) { return String(acc.id || acc.name) === String(statement.account_id); })[0] || {};
    if (statement.cycle_end_date >= referenceDate && statement.cycle_end_date <= horizonEnd) {
      upcomingEvents.push({
        id: 'statement-close:' + statement.id,
        date: statement.cycle_end_date,
        daysUntil: diffDaysYmd_(referenceDate, statement.cycle_end_date),
        kind: 'statement_close',
        label: (account.name || '信用卡') + ' 截數',
        amountHkd: summary.recordedTotalHkd,
        direction: 'info',
        status: summary.status,
        accountId: statement.account_id,
        statementId: statement.id
      });
    }
    if (statement.due_date && statement.due_date >= referenceDate && statement.due_date <= horizonEnd && summary.status !== 'paid' && summary.status !== 'ignored') {
      var dueAmount = Number(statement.statement_total_hkd) > 0 ? Number(statement.statement_total_hkd) : summary.recordedTotalHkd;
      statementDueNext14 += dueAmount;
      upcomingEvents.push({
        id: 'statement-due:' + statement.id,
        date: statement.due_date,
        daysUntil: diffDaysYmd_(referenceDate, statement.due_date),
        kind: 'statement_due',
        label: (account.name || '信用卡') + ' 還款到期',
        amountHkd: roundMoney_(dueAmount),
        direction: 'cash_out',
        status: summary.status,
        accountId: statement.account_id,
        statementId: statement.id
      });
    }
  });

  if (oldestPendingAa && pendingAa > 0) {
    upcomingEvents.push({
      id: 'aa-pending:' + oldestPendingAa.id,
      date: referenceDate,
      daysUntil: 0,
      kind: 'aa_pending',
      label: 'AA 待收（最舊：' + (oldestPendingAa.merchant || '未命名') + '）',
      amountHkd: pendingAa,
      direction: 'in_expected',
      status: 'pending',
      transactionId: oldestPendingAa.id
    });
  }
  if (estimatedTax > 0 && monthEnd <= horizonEnd) {
    upcomingEvents.push({
      id: 'tax-reserve:' + yearMonth,
      date: monthEnd,
      daysUntil: diffDaysYmd_(referenceDate, monthEnd),
      kind: 'tax_reserve',
      label: '稅項預留（估算，唔係實際繳稅日）',
      amountHkd: estimatedTax,
      direction: 'reserve',
      status: 'estimate'
    });
  }

  upcomingEvents.sort(function (a, b) {
    return String(a.date).localeCompare(String(b.date)) || (b.amountHkd - a.amountHkd);
  });

  var confidenceScore = 100;
  var assumptions = [];
  if (!totalBudget) {
    confidenceScore -= 25;
    assumptions.push('未設定足夠分類預算，安心可用金額改按預計收入及目標儲蓄率估算');
  } else {
    assumptions.push('安心可用金額按分類預算總額減已用預算及餘下固定支出計算');
  }
  if (!expectedRemainingIncome && !incomeReceived) {
    confidenceScore -= 20;
    assumptions.push('未有本月收入或固定收入預測');
  }
  if (historicalRemaining.length < 2) {
    confidenceScore -= 15;
    assumptions.push('歷史日常支出資料少於兩個完整對照月份');
  }
  if (overdueExpectedIncome.length) {
    confidenceScore -= 10;
    assumptions.push('有預計固定收入已過預期日期但尚未確認入帳');
  }
  assumptions.push('信用卡還款只列作現金流出，唔會同已發生消費重複扣除');
  assumptions.push('固定收入只作預測，唔會自動建立已確認收入');
  var confidence = confidenceScore >= 80 ? 'high' : confidenceScore >= 55 ? 'medium' : 'low';

  return {
    referenceDate: referenceDate,
    yearMonth: yearMonth,
    monthEnd: monthEnd,
    daysInMonth: daysInMonth,
    remainingDays: remainingDays,
    incomeReceivedHkd: incomeReceived,
    expectedRemainingIncomeHkd: roundMoney_(expectedRemainingIncome),
    expectedIncomeRemainingHkd: roundMoney_(expectedRemainingIncome),
    overdueIncomeHkd: roundMoney_(overdueExpectedIncome.reduce(function (sum, item) { return sum + item.amountHkd; }, 0)),
    projectedIncomeHkd: projectedIncome,
    expenseMonthToDateHkd: expenseMtd,
    expenseMtdHkd: expenseMtd,
    investmentMonthToDateHkd: investmentMtd,
    investmentMtdHkd: investmentMtd,
    remainingRecurringExpenseHkd: roundMoney_(remainingRecurringExpense),
    remainingRecurringInvestmentHkd: roundMoney_(remainingRecurringInvestment),
    variableSpendForecastHkd: variableForecast,
    variableSpendRangeHkd: { low: variableLow, high: variableHigh },
    projectedMonthEndExpenseHkd: projectedExpense,
    projectedMonthEndExpenseRangeHkd: { low: projectedExpenseLow, high: projectedExpenseHigh },
    projectedInvestmentHkd: projectedInvestment,
    estimatedTaxHkd: estimatedTax,
    projectedMonthEndNetHkd: projectedNet,
    projectedMonthEndNetRangeHkd: { low: projectedNetLow, high: projectedNetHigh },
    projectedRangeLowHkd: projectedNetLow,
    projectedRangeHighHkd: projectedNetHigh,
    totalBudgetHkd: totalBudget,
    budgetTotalHkd: totalBudget,
    budgetSpentHkd: budgetSpent,
    budgetHeadroomHkd: budgetHeadroom,
    safeToSpendTotalHkd: safeToSpendTotal,
    safeToSpendTotal: safeToSpendTotal,
    safeToSpendPerDayHkd: safePerDay,
    safeToSpendPerDay: safePerDay,
    safeToSpendBasis: safeBasis,
    statementDueNext14Hkd: roundMoney_(statementDueNext14),
    pendingAaHkd: pendingAa,
    overdueExpectedIncome: overdueExpectedIncome,
    budgetPace: budgetPace,
    upcomingEvents: upcomingEvents,
    timeline: upcomingEvents.map(function (event) {
      return Object.assign({}, event, {
        title: event.label,
        note: event.kind === 'statement_due' ? '現金流還款，唔會重複計消費' : event.kind === 'recurring_income' || event.kind === 'recurring_income_overdue' ? '固定收入只作預測' : event.category || event.paymentMethod || '',
        direction: event.direction === 'cash_out' || event.direction === 'reserve' ? 'out' : event.direction === 'in_expected' ? 'in' : event.direction
      });
    }),
    confidence: confidence,
    confidenceLevel: confidence,
    confidenceScore: Math.max(0, confidenceScore),
    assumptions: assumptions
  };
}

function statementDueDate_(cycleEndDate, dueDay) {
  var end = parseYmdParts_(cycleEndDate);
  var day = Math.min(31, Math.max(0, parseInt(dueDay, 10) || 0));
  if (!end || !day) return '';
  var candidate = clampDayYmd_(end.year, end.month, day);
  if (candidate <= cycleEndDate) {
    var next = shiftYearMonthTuple_(end.year, end.month, 1);
    candidate = clampDayYmd_(next.year, next.month, day);
  }
  return candidate;
}

export function generateStatementCycles(accounts, existingStatements, transactions, referenceDate) {
  var ref = parseYmdParts_(referenceDate) ? String(referenceDate).slice(0, 10) : currentHktYmd_();
  var existing = existingStatements || [];
  var byKey = {};
  existing.forEach(function (statement) {
    if (!statement) return;
    byKey[String(statement.account_id) + '|' + String(statement.cycle_end_date)] = statement;
    if (statement.id) byKey['id:' + statement.id] = statement;
  });
  var out = [];
  (accounts || []).filter(function (account) {
    return account && account.name && account.active !== false && String(account.active).toLowerCase() !== 'false' &&
      Number(account.statement_day) > 0 && (!account.type || account.type === 'credit_card');
  }).forEach(function (account) {
    var accountId = String(account.id || account.name);
    [-1, 0].forEach(function (offset) {
      var cycleRef = offset === 0 ? ref : addDaysYmd_(getStatementCycleWindow(account.statement_day, ref).startDate, -1);
      var cycle = getStatementCycleWindow(account.statement_day, cycleRef);
      var key = accountId + '|' + cycle.endDate;
      var saved = byKey[key] || {};
      var statement = {
        id: saved.id || ('stmt_' + accountId.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' + cycle.endDate.replace(/-/g, '')),
        account_id: accountId,
        cycle_start_date: saved.cycle_start_date || cycle.startDate,
        cycle_end_date: saved.cycle_end_date || cycle.endDate,
        statement_date: saved.statement_date || cycle.endDate,
        due_date: saved.due_date || statementDueDate_(cycle.endDate, account.due_day),
        statement_total_hkd: saved.statement_total_hkd === undefined ? '' : saved.statement_total_hkd,
        recorded_total_hkd: saved.recorded_total_hkd === undefined ? '' : saved.recorded_total_hkd,
        difference_hkd: saved.difference_hkd === undefined ? '' : saved.difference_hkd,
        status: saved.status || (cycle.endDate < ref ? 'ready_to_reconcile' : 'open'),
        paid_at: saved.paid_at || '',
        paid_tx_id: saved.paid_tx_id || '',
        reconciled_at: saved.reconciled_at || '',
        note: saved.note || '',
        created_at: saved.created_at || '',
        updated_at: saved.updated_at || '',
        generated: !saved.id
      };
      var summary = computeStatementSummary(statement, transactions || [], accounts, ref);
      statement.recorded_total_hkd = summary.recordedTotalHkd;
      statement.difference_hkd = summary.differenceHkd;
      statement.status = summary.status;
      statement.gross_spend_hkd = summary.grossExpenseHkd;
      statement.refund_hkd = summary.refundHkd;
      statement.adjustment_hkd = summary.adjustmentHkd;
      statement.personal_net_hkd = summary.personalNetHkd;
      statement.difference_checklist = summary.checklist;
      statement.summary = summary;
      out.push(statement);
    });
  });
  existing.forEach(function (statement) {
    if (!statement || !statement.id) return;
    var exists = out.some(function (item) { return item.id === statement.id; });
    if (!exists) out.push(cloneJsonSafe_(statement));
  });
  return out.sort(function (a, b) {
    return String(b.cycle_end_date || '').localeCompare(String(a.cycle_end_date || '')) ||
      String(a.account_id).localeCompare(String(b.account_id));
  });
}

export function computeStatementSummary(statement, transactions, accounts, referenceDate) {
  var stmt = statement || {};
  var ref = parseYmdParts_(referenceDate) ? String(referenceDate).slice(0, 10) : currentHktYmd_();
  var accountList = accounts || [];
  var account = accountList.filter(function (acc) {
    return String(acc.id || acc.name) === String(stmt.account_id);
  })[0] || null;
  var activePool = accountList.filter(function (acc) {
    return acc && acc.active !== false && String(acc.active).toLowerCase() !== 'false';
  });
  var matchPool = activePool.slice();
  if (account && !matchPool.some(function (acc) { return String(acc.id || acc.name) === String(account.id || account.name); })) {
    matchPool.push(account);
  }
  var grossExpense = 0;
  var refunds = 0;
  var adjustments = 0;
  var personalNet = 0;
  var txCount = 0;
  var matchedTransactions = [];
  (transactions || []).forEach(function (tx) {
    if (!tx || isDeletedTransaction(tx)) return;
    var date = String(tx.date || '').slice(0, 10);
    if (!date || date < String(stmt.cycle_start_date || '') || date > String(stmt.cycle_end_date || '')) return;
    var matched = account ? matchAccountForTx(tx, matchPool) : null;
    if (!matched || String(matched.id || matched.name) !== String(account.id || account.name)) return;
    var isAdjustment = String(tx.note || '').indexOf('[對帳調整]') !== -1 || tx.source === 'statement_adjustment';
    if (tx.type === 'expense') {
      if (isAdjustment) adjustments += Math.abs(Number(tx.amount_hkd) || 0);
      else grossExpense += Math.abs(Number(tx.amount_hkd) || 0);
      personalNet += Math.abs(personalNetHkd(tx));
      txCount += 1;
      matchedTransactions.push(tx);
    } else if (tx.type === 'refund') {
      if (isAdjustment) adjustments -= Math.abs(Number(tx.amount_hkd) || 0);
      else refunds += Math.abs(Number(tx.amount_hkd) || 0);
      personalNet -= Math.abs(personalNetHkd(tx));
      txCount += 1;
      matchedTransactions.push(tx);
    }
  });
  var recordedTotal = roundMoney_(grossExpense - refunds + adjustments);
  var hasStatementTotal = stmt.statement_total_hkd !== '' && stmt.statement_total_hkd !== null && stmt.statement_total_hkd !== undefined && !isNaN(Number(stmt.statement_total_hkd));
  var statementTotal = hasStatementTotal ? roundMoney_(Number(stmt.statement_total_hkd)) : null;
  var difference = hasStatementTotal ? roundMoney_(statementTotal - recordedTotal) : null;
  var status = String(stmt.status || '');
  if (status !== 'paid' && status !== 'ignored') {
    if (stmt.paid_at) status = 'paid';
    else if (stmt.due_date && String(stmt.due_date) < ref && String(stmt.cycle_end_date || '') < ref) status = 'overdue';
    else if (hasStatementTotal && Math.abs(difference) <= 0.01) status = 'reconciled';
    else if (String(stmt.cycle_end_date || '') < ref) status = 'ready_to_reconcile';
    else status = 'open';
  }
  return {
    statementId: stmt.id || '',
    accountId: stmt.account_id || '',
    accountName: account ? account.name : '',
    cycleStartDate: stmt.cycle_start_date || '',
    cycleEndDate: stmt.cycle_end_date || '',
    dueDate: stmt.due_date || '',
    grossExpenseHkd: roundMoney_(grossExpense),
    refundHkd: roundMoney_(refunds),
    adjustmentHkd: roundMoney_(adjustments),
    recordedTotalHkd: recordedTotal,
    personalNetHkd: roundMoney_(Math.max(0, personalNet)),
    statementTotalHkd: statementTotal,
    differenceHkd: difference,
    txCount: txCount,
    status: status,
    dueInDays: stmt.due_date ? diffDaysYmd_(ref, String(stmt.due_date).slice(0, 10)) : null,
    transactions: matchedTransactions,
    gross_spend_hkd: roundMoney_(grossExpense),
    refund_hkd: roundMoney_(refunds),
    adjustment_hkd: roundMoney_(adjustments),
    recorded_total_hkd: recordedTotal,
    personal_net_hkd: roundMoney_(Math.max(0, personalNet)),
    difference_hkd: difference,
    difference_checklist: difference !== null && Math.abs(difference) > 0.01 ? [
      '檢查有冇漏帳或重複交易',
      '檢查外幣結算金額差異',
      '檢查利息、年費或手續費未記錄',
      '檢查交易日期有冇跨越截數日',
      '檢查有冇其他信用卡交易錯誤歸入此帳戶'
    ] : [],
    checklist: difference !== null && Math.abs(difference) > 0.01 ? [
      '檢查有冇漏帳或重複交易',
      '檢查外幣結算金額差異',
      '檢查利息、年費或手續費未記錄',
      '檢查交易日期有冇跨越截數日',
      '檢查有冇其他信用卡交易錯誤歸入此帳戶'
    ] : []
  };
}

export function computeMonthCloseChecklist(input) {
  var opts = input || {};
  var transactions = activeTransactions(opts.transactions || []);
  var yearMonth = String(opts.yearMonth || currentHktYmd_().slice(0, 7));
  var referenceDate = parseYmdParts_(opts.referenceDate) ? String(opts.referenceDate).slice(0, 10) : currentHktYmd_();
  var manualChecks = opts.manualChecks || {};
  var monthTx = transactions.filter(function (tx) { return String(tx.date || '').indexOf(yearMonth) === 0; });
  var needsReview = monthTx.filter(function (tx) { return tx.status === 'needs_review' && !(tx.source === 'octopus' && Number(tx.amount_hkd) === 0); });
  var pendingOctopus = monthTx.filter(function (tx) { return tx.source === 'octopus' && Number(tx.amount_hkd) === 0 && tx.status === 'needs_review'; });
  var pendingAa = monthTx.filter(function (tx) { return computePendingSplitHkd(tx) > 0; });
  var statements = generateStatementCycles(opts.accounts || [], opts.statements || [], transactions, referenceDate)
    .filter(function (statement) { return String(statement.cycle_end_date || '').indexOf(yearMonth) === 0; });
  var statementSummaries = statements.map(function (statement) {
    return computeStatementSummary(statement, transactions, opts.accounts || [], referenceDate);
  });
  var unreconciled = statementSummaries.filter(function (summary) {
    return ['ready_to_reconcile', 'overdue'].indexOf(summary.status) !== -1 ||
      (summary.differenceHkd !== null && Math.abs(summary.differenceHkd) > 0.01 && summary.status !== 'ignored');
  });
  var unpaidDue = statementSummaries.filter(function (summary) {
    return summary.dueDate && summary.dueDate <= referenceDate && summary.status !== 'paid' && summary.status !== 'ignored';
  });
  var recurring = (opts.recurring || []).filter(function (item) {
    return item && item.active !== false && String(item.active).toLowerCase() !== 'false' && item.type !== 'income';
  });
  var missingRecurring = recurring.filter(function (item) {
    var occurrence = recurringOccurrenceInMonth_(item, yearMonth);
    return occurrence <= referenceDate && !recurringAlreadyLogged_(item, occurrence, transactions);
  });
  var budgetRefDate = referenceDate;
  if (yearMonth !== referenceDate.slice(0, 7)) {
    var ymParts = yearMonth.split('-');
    var ymY = Number(ymParts[0]);
    var ymM = Number(ymParts[1]);
    if (ymY && ymM >= 1 && ymM <= 12) {
      budgetRefDate = clampDayYmd_(ymY, ymM, daysInMonthUtc_(ymY, ymM));
    }
  }
  var budgetPace = computeBudgetPace(transactions, opts.budgets || [], budgetRefDate);
  var overBudget = budgetPace.filter(function (item) { return item.budgetPct >= 100; });
  var lastBackupAt = String(opts.lastBackupAt || '');
  var backupAgeDays = lastBackupAt ? Math.floor((Date.now() - new Date(lastBackupAt).getTime()) / 86400000) : null;
  var backupStale = !lastBackupAt || isNaN(backupAgeDays) || backupAgeDays > 30;

  function item(id, label, count, action, manual) {
    var manualDone = Boolean(manualChecks[yearMonth + ':' + id] || manualChecks[id]);
    return {
      id: id,
      label: label,
      count: count,
      done: manual ? manualDone : count === 0,
      manual: Boolean(manual),
      manualDone: manualDone,
      detail: manual ? (count ? '尚有 ' + count + ' 項需要確認' : '目前無待處理項目') : (count ? '尚有 ' + count + ' 項未完成' : '已完成'),
      action: action || ''
    };
  }
  var items = [
    item('needs_review', '待核對交易清零', needsReview.length, 'ledger_review'),
    item('pending_octopus', '待補金額八達通清零', pendingOctopus.length, 'ledger_review'),
    item('pending_aa', 'AA 待收已處理或確認保留', pendingAa.length, 'analytics_aa', true),
    item('statements_reconciled', '本月信用卡結單已對帳', unreconciled.length, 'analytics_statements'),
    item('statements_paid', '到期結單已還款', unpaidDue.length, 'analytics_statements'),
    item('recurring_logged', '固定支出／投資已全部入帳', missingRecurring.length, 'analytics_recurring'),
    item('budget_reviewed', '預算超支分類已查看', overBudget.length, 'overview_budget', true),
    item('backup_recent', '最近 30 日內有完整備份', backupStale ? 1 : 0, 'settings_backup')
  ];
  items[2].done = pendingAa.length === 0 || items[2].manualDone;
  items[6].done = overBudget.length === 0 || items[6].manualDone;
  return {
    yearMonth: yearMonth,
    referenceDate: referenceDate,
    items: items,
    completedCount: items.filter(function (entry) { return entry.done; }).length,
    totalCount: items.length,
    completionPct: items.length ? Math.round((items.filter(function (entry) { return entry.done; }).length / items.length) * 100) : 100,
    complete: items.every(function (entry) { return entry.done; }),
    lastBackupAt: lastBackupAt,
    backupAgeDays: backupAgeDays
  };
}

/* ==================== Phase 2: Financial Copilot & Net Worth ==================== */

function ymToIndex_(ym) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return -1;
  return Number(m[1]) * 12 + (Number(m[2]) - 1);
}

function circularDayDiff_(d1, d2) {
  var diff = Math.abs(d1 - d2);
  return Math.min(diff, 31 - diff);
}

function medianNumber_(nums) {
  if (!nums || !nums.length) return 0;
  var sorted = nums.slice().sort(function (a, b) { return a - b; });
  var mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function normalizeCopilotMerchantKey_(merchant) {
  var toks = merchantTokens(merchant);
  if (toks.length) return toks.join(' ');
  return String(merchant || '').trim().toLowerCase();
}

function isTxCoveredByRecurring_(merchant, tx, ym, recurringList) {
  var recs = Array.isArray(recurringList) ? recurringList : [];
  for (var i = 0; i < recs.length; i++) {
    var rec = recs[i];
    if (!rec) continue;
    if (tx && findRecurringOccurrenceTransaction(rec, ym, [tx])) return true;
    if (recurringNamesLikelySame_(rec.name, merchant)) return true;
    if (merchantsLikelySame(rec.name, merchant)) return true;
  }
  return false;
}

export function detectRecurringCandidates(transactions, recurringList, options) {
  var opts = options || {};
  var active = activeTransactions(transactions || []);
  var recList = Array.isArray(recurringList) ? recurringList : [];
  var groups = {};

  active.forEach(function (tx) {
    if (!tx || String(tx.type || 'expense') !== 'expense') return;
    if (String(tx.source || '') === 'recurring') return;
    var merchant = String(tx.merchant || '').trim();
    if (!merchant || isGenericPlaceholderMerchant(merchant)) return;
    var amtHkd = Math.abs(Number(tx.amount_hkd) || 0);
    if (amtHkd <= 0) return;
    var dateStr = String(tx.date || '').slice(0, 10);
    if (!parseYmdParts_(dateStr)) return;
    var key = normalizeCopilotMerchantKey_(merchant);
    if (!key) return;
    if (!groups[key]) groups[key] = { key: key, items: [] };
    groups[key].items.push(tx);
  });

  var candidates = [];
  Object.keys(groups).forEach(function (key) {
    var list = groups[key].items.slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    });
    var byYm = {};
    list.forEach(function (tx) {
      var ym = String(tx.date || '').slice(0, 7);
      if (!byYm[ym]) byYm[ym] = [];
      byYm[ym].push(tx);
    });
    var allYms = Object.keys(byYm).sort().reverse();
    if (allYms.length < 2) return;

    var monthlyCounts = allYms.map(function (ym) { return byYm[ym].length; });
    if (medianNumber_(monthlyCounts) > 2) return;

    var qualifyingYms = allYms.filter(function (ym) { return byYm[ym].length <= 2; }).slice(0, 6);
    if (qualifyingYms.length < 2) return;
    if (ymToIndex_(qualifyingYms[0]) - ymToIndex_(qualifyingYms[1]) > 2) return;

    var reps = qualifyingYms.map(function (ym) { return byYm[ym][0]; });
    var days = reps.map(function (tx) { return Number(String(tx.date || '').slice(8, 10)) || 1; });
    var medianDay = Math.round(medianNumber_(days));
    var maxDayDev = 0;
    days.forEach(function (d) {
      var dev = circularDayDiff_(d, medianDay);
      if (dev > maxDayDev) maxDayDev = dev;
    });
    if (maxDayDev > 4) return;

    var latestTx = reps[0];
    var latestHkd = Math.abs(Number(latestTx.amount_hkd) || 0);
    var amountConsistent = true;
    for (var i = 1; i < reps.length; i++) {
      var prevHkd = Math.abs(Number(reps[i].amount_hkd) || 0);
      var diff = Math.abs(latestHkd - prevHkd);
      var tol = Math.max(15, Math.min(latestHkd, prevHkd) * 0.10);
      if (diff > tol) {
        amountConsistent = false;
        break;
      }
    }
    if (!amountConsistent) return;

    var displayMerchant = String(latestTx.merchant || '').trim();
    if (isTxCoveredByRecurring_(displayMerchant, latestTx, qualifyingYms[0], recList)) return;

    var currency = String(latestTx.currency || 'HKD').toUpperCase();
    var origAmt = Math.abs(Number(latestTx.amount_orig) || 0);
    var confidence = Math.min(0.98, Math.round((0.68 + qualifyingYms.length * 0.06 - maxDayDev * 0.03) * 100) / 100);
    candidates.push({
      merchant: displayMerchant,
      category: String(latestTx.category || '訂閱服務'),
      payment_method: String(latestTx.payment_method || 'HSBC 信用卡'),
      currency: currency,
      amount: origAmt > 0 ? roundMoney_(origAmt) : roundMoney_(latestHkd),
      amount_hkd: roundMoney_(latestHkd),
      day_of_month: Math.min(31, Math.max(1, medianDay)),
      monthsCount: qualifyingYms.length,
      months: qualifyingYms.slice().reverse(),
      latestDate: String(latestTx.date || '').slice(0, 10),
      confidence: confidence
    });
  });

  candidates.sort(function (a, b) {
    if (b.monthsCount !== a.monthsCount) return b.monthsCount - a.monthsCount;
    return b.amount_hkd - a.amount_hkd;
  });
  var limit = Number(opts.limit) || 0;
  return limit > 0 ? candidates.slice(0, limit) : candidates;
}

export function detectSubscriptionPriceChanges(transactions, recurringList, options) {
  var opts = options || {};
  var active = activeTransactions(transactions || []);
  var recList = Array.isArray(recurringList) ? recurringList : [];
  var alertsByKey = {};

  function pushAlert(alert) {
    var key = normalizeCopilotMerchantKey_(alert.merchant);
    if (!key) return;
    if (!alertsByKey[key] || alert.deltaHkd > alertsByKey[key].deltaHkd) {
      alertsByKey[key] = alert;
    }
  }

  // 1. Check active recurring expense items against actual transactions
  recList.forEach(function (rec) {
    if (!rec || String(rec.type || 'expense') !== 'expense') return;
    if (rec.active === false || String(rec.active).toLowerCase() === 'false') return;
    var idPrefix = rec.id ? 'recurring_' + String(rec.id) + '_' : '';
    var matched = active.filter(function (tx) {
      if (!tx || String(tx.type || 'expense') !== 'expense') return false;
      if (idPrefix && String(tx.source_ref || '').indexOf(idPrefix) === 0) return true;
      return recurringNamesLikelySame_(rec.name, tx.merchant) || merchantsLikelySame(rec.name, tx.merchant);
    }).sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    });
    if (!matched.length) return;

    var byYm = {};
    matched.forEach(function (tx) {
      var ym = String(tx.date || '').slice(0, 7);
      if (ym && !byYm[ym]) byYm[ym] = tx;
    });
    var yms = Object.keys(byYm).sort().reverse();
    var latestTx = byYm[yms[0]];
    var latestHkd = Math.abs(Number(latestTx.amount_hkd) || 0);
    var prevHkd = 0;
    var prevDate = '';
    if (yms.length >= 2) {
      var prevTx = byYm[yms[1]];
      prevHkd = Math.abs(Number(prevTx.amount_hkd) || 0);
      prevDate = String(prevTx.date || '').slice(0, 10);
    } else {
      prevHkd = recurringAmountHkd_(rec, null);
    }
    if (prevHkd <= 0) return;
    var deltaHkd = roundMoney_(latestHkd - prevHkd);
    var deltaPct = Math.round((deltaHkd / prevHkd) * 1000) / 10;
    if (deltaHkd >= 5 && deltaHkd / prevHkd >= 0.05) {
      pushAlert({
        merchant: String(rec.name || latestTx.merchant || ''),
        recurringId: String(rec.id || ''),
        category: String(rec.category || latestTx.category || '訂閱服務'),
        payment_method: String(latestTx.payment_method || rec.payment_method || 'HSBC 信用卡'),
        previousAmountHkd: roundMoney_(prevHkd),
        latestAmountHkd: roundMoney_(latestHkd),
        deltaHkd: deltaHkd,
        deltaPct: deltaPct,
        previousDate: prevDate,
        latestDate: String(latestTx.date || '').slice(0, 10),
        day_of_month: Number(rec.day_of_month) || Number(String(latestTx.date || '').slice(8, 10)) || 1,
        currency: String(latestTx.currency || rec.currency || 'HKD').toUpperCase(),
        latestAmountOrig: roundMoney_(Math.abs(Number(latestTx.amount_orig) || latestHkd))
      });
    }
  });

  // 2. Check repeating non-recurring subscription/utility merchants
  var groups = {};
  active.forEach(function (tx) {
    if (!tx || String(tx.type || 'expense') !== 'expense') return;
    if (String(tx.source || '') === 'recurring') return;
    var merchant = String(tx.merchant || '').trim();
    if (!merchant || isGenericPlaceholderMerchant(merchant)) return;
    var key = normalizeCopilotMerchantKey_(merchant);
    if (!key) return;
    if (!groups[key]) groups[key] = [];
    groups[key].push(tx);
  });

  var subCategories = { '訂閱服務': true, '居住水電': true, '醫療健康': true };
  Object.keys(groups).forEach(function (key) {
    if (alertsByKey[key]) return;
    var list = groups[key].slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    });
    var byYm = {};
    list.forEach(function (tx) {
      var ym = String(tx.date || '').slice(0, 7);
      if (!byYm[ym]) byYm[ym] = [];
      byYm[ym].push(tx);
    });
    var yms = Object.keys(byYm).sort().reverse();
    if (yms.length < 2) return;
    var counts = yms.map(function (ym) { return byYm[ym].length; });
    if (medianNumber_(counts) > 2) return;
    if (ymToIndex_(yms[0]) - ymToIndex_(yms[1]) > 2) return;

    var latestTx = byYm[yms[0]][0];
    var prevTx = byYm[yms[1]][0];
    var d1 = Number(String(latestTx.date || '').slice(8, 10)) || 1;
    var d2 = Number(String(prevTx.date || '').slice(8, 10)) || 1;
    if (circularDayDiff_(d1, d2) > 5) return;

    var latestHkd = Math.abs(Number(latestTx.amount_hkd) || 0);
    var prevHkd = Math.abs(Number(prevTx.amount_hkd) || 0);
    if (prevHkd <= 0) return;
    var deltaHkd = roundMoney_(latestHkd - prevHkd);
    var ratio = deltaHkd / prevHkd;
    if (deltaHkd < 5 || ratio < 0.05) return;
    var cat = String(latestTx.category || '');
    if (!subCategories[cat] && ratio > 1.0) return;

    pushAlert({
      merchant: String(latestTx.merchant || '').trim(),
      recurringId: '',
      category: cat || '訂閱服務',
      payment_method: String(latestTx.payment_method || 'HSBC 信用卡'),
      previousAmountHkd: roundMoney_(prevHkd),
      latestAmountHkd: roundMoney_(latestHkd),
      deltaHkd: deltaHkd,
      deltaPct: Math.round(ratio * 1000) / 10,
      previousDate: String(prevTx.date || '').slice(0, 10),
      latestDate: String(latestTx.date || '').slice(0, 10),
      day_of_month: d1,
      currency: String(latestTx.currency || 'HKD').toUpperCase(),
      latestAmountOrig: roundMoney_(Math.abs(Number(latestTx.amount_orig) || latestHkd))
    });
  });

  var out = Object.keys(alertsByKey).map(function (k) { return alertsByKey[k]; });
  out.sort(function (a, b) { return b.deltaHkd - a.deltaHkd; });
  var limit = Number(opts.limit) || 0;
  return limit > 0 ? out.slice(0, limit) : out;
}

export function findUnconfiguredCardPaymentMethods(transactions, accounts, options) {
  var opts = options || {};
  var minCount = Math.max(1, Number(opts.minCount) || 2);
  var active = activeTransactions(transactions || []);
  var accList = Array.isArray(accounts) ? accounts : [];
  var excluded = {
    '現金': true, 'cash': true, '手動補記': true, 'manual': true,
    '未指定': true, 'unknown': true, '其他': true,
    '八達通': true, 'octopus': true, 'apple wallet 八達通': true, 'mobile octopus': true,
    'payme': true, 'alipay': true, '支付寶': true, 'wechat': true, 'wechat pay': true, '微信': true,
    'fps': true, 'hsbc fps': true, '轉數快': true, '轉數快 fps': true,
    '銀行自動轉帳': true, '銀行轉帳': true, 'autopay': true, 'apple pay': true
  };
  var cardHintRe = /(visa|master|amex|unionpay|jcb|credit|card|信用卡|red|black|platinum|signature|infinite|miles|cash back|live fresh|earnmore|mox|citi|sc |standard chartered|hang seng|恒生|中銀|boc|aeon|dbs|bea|東亞)/i;

  var grouped = {};
  active.forEach(function (tx) {
    if (!tx) return;
    var type = String(tx.type || 'expense');
    if (type !== 'expense' && type !== 'refund') return;
    var rawPm = String(tx.payment_method || '').replace(/\s+/g, ' ').trim();
    if (!rawPm) return;
    var lower = rawPm.toLowerCase();
    if (excluded[lower]) return;
    // CRITICAL: omit tx.source so source fallback ('email' -> 'hsbc 信用卡') does not falsely match!
    // Also ignore 'cash' account substring matches (e.g. 'Citi Cash Back Visa' matching 'Cash').
    var txLast4 = firstCardLast4_(tx.card_last4) || extractCardLast4(rawPm);
    var matchedAcc = matchAccountForTx({ payment_method: rawPm, card_last4: txLast4 }, accList);
    if (matchedAcc && !(matchedAcc.type === 'cash' && cardHintRe.test(rawPm))) return;

    var keyLabel = txLast4 && rawPm.indexOf(txLast4) === -1 ? (rawPm + ' (*' + txLast4 + ')') : rawPm;
    var groupKey = keyLabel.toLowerCase();
    if (!grouped[groupKey]) {
      grouped[groupKey] = {
        paymentMethod: keyLabel,
        last4: txLast4,
        count: 0,
        totalHkd: 0,
        lastDate: ''
      };
    }
    var g = grouped[groupKey];
    g.count += 1;
    g.totalHkd = roundMoney_(g.totalHkd + Math.abs(Number(tx.amount_hkd) || 0));
    var d = String(tx.date || '').slice(0, 10);
    if (d && d > g.lastDate) g.lastDate = d;
  });

  var out = [];
  Object.keys(grouped).forEach(function (lower) {
    var g = grouped[lower];
    var looksLikeCard = cardHintRe.test(g.paymentMethod);
    if (g.count < minCount && !(g.count >= 1 && looksLikeCard)) return;
    var appleMatch = /^apple\s*pay\s*\(([^)]+)\)$/i.exec(g.paymentMethod);
    var suggestedName = appleMatch ? appleMatch[1].trim() : g.paymentMethod;
    var aliases = [g.paymentMethod];
    if (suggestedName && aliases.indexOf(suggestedName) === -1) aliases.push(suggestedName);
    out.push({
      paymentMethod: g.paymentMethod,
      last4: g.last4 || '',
      suggestedName: suggestedName,
      suggestedAliases: aliases.join(', '),
      count: g.count,
      totalHkd: g.totalHkd,
      lastDate: g.lastDate
    });
  });

  out.sort(function (a, b) {
    if (b.count !== a.count) return b.count - a.count;
    return b.totalHkd - a.totalHkd;
  });
  return out;
}

export const BALANCE_SHEET_GROUPS = [
  { id: 'cash', label: '現金／存款', shortLabel: '現金', side: 'asset', liquid: true, color: '#38BDF8' },
  { id: 'investment', label: '投資／ETF', shortLabel: '投資', side: 'asset', liquid: true, color: '#8B5CF6' },
  { id: 'fixed', label: '固定／退休資產', shortLabel: '固定資產', side: 'asset', liquid: false, color: '#14B8A6' },
  { id: 'receivable', label: '應收款項', shortLabel: '應收', side: 'asset', liquid: true, color: '#F59E0B' },
  { id: 'credit_card', label: '信用卡／短期負債', shortLabel: '信用卡', side: 'liability', liquid: false, color: '#FB7185' },
  { id: 'loan', label: '貸款／按揭', shortLabel: '貸款', side: 'liability', liquid: false, color: '#E11D48' }
];

const BALANCE_SHEET_ITEM_PALETTE_ = [
  '#8B5CF6', '#38BDF8', '#14B8A6', '#10B981', '#F59E0B', '#EC4899', '#6366F1', '#94A3B8'
];

export function normalizeBalanceSheetKind(kind) {
  var raw = String(kind || 'cash').trim().toLowerCase();
  if (raw === 'cash' || raw === 'investment' || raw === 'fixed' || raw === 'receivable' || raw === 'credit_card' || raw === 'loan') {
    return raw;
  }
  if (raw === 'debt' || raw === 'mortgage') return 'loan';
  if (raw === 'card' || raw === 'short_term_debt' || raw === 'credit') return 'credit_card';
  if (raw === 'property' || raw === 'mpf' || raw === 'retirement' || raw === 'fixed_asset') return 'fixed';
  if (raw === 'aa' || raw === 'receivables') return 'receivable';
  return 'cash';
}

export function isLiabilityKind(kind) {
  var k = normalizeBalanceSheetKind(kind);
  return k === 'credit_card' || k === 'loan';
}

function clampAllocPct_(val) {
  var num = Number(val);
  if (!isFinite(num) || num <= 0) return 0;
  return Math.min(100, Math.round(num * 10) / 10);
}

export function normalizeLoanProfile(raw, idx) {
  var src = raw && typeof raw === 'object' ? raw : null;
  if (!src) return null;
  var name = String(src.name || src.loan_name || '').trim();
  if (!name) return null;
  var id = String(src.id || '').trim() || ('loan_' + ((Number(idx) || 0) + 1));
  var dayNum = Math.round(Number(src.repaymentDay !== undefined ? src.repaymentDay : src.repayment_day) || 1);
  if (dayNum < 1) dayNum = 1;
  if (dayNum > 28) dayNum = 28;
  var lastRun = normalizeRecurringYearMonth(src.lastRunYm !== undefined ? src.lastRunYm : src.last_run_ym);
  return {
    id: id,
    name: name,
    accountName: String(src.accountName !== undefined ? src.accountName : (src.account_name || name)).trim() || name,
    remainingPrincipalHkd: Math.max(0, roundMoney_(Number(src.remainingPrincipalHkd !== undefined ? src.remainingPrincipalHkd : src.remaining_principal_hkd) || 0)),
    annualRatePct: Math.max(0, Math.min(100, Math.round((Number(src.annualRatePct !== undefined ? src.annualRatePct : src.annual_rate_pct) || 0) * 1000) / 1000)),
    monthlyPaymentHkd: Math.max(0, roundMoney_(Number(src.monthlyPaymentHkd !== undefined ? src.monthlyPaymentHkd : src.monthly_payment_hkd) || 0)),
    repaymentDay: dayNum,
    paymentAccount: String(src.paymentAccount !== undefined ? src.paymentAccount : (src.payment_account || '銀行自動轉帳')).trim() || '銀行自動轉帳',
    category: String(src.category || '居住水電').trim() || '居住水電',
    autoRun: Boolean(src.autoRun !== undefined ? src.autoRun : src.auto_run),
    lastRunYm: lastRun,
    updatedAt: String(src.updatedAt !== undefined ? src.updatedAt : (src.updated_at || '')).trim()
  };
}

export function normalizeBalanceSheetConfig(raw) {
  var src = raw && typeof raw === 'object' ? raw : {};
  var target = src.targetAllocation && typeof src.targetAllocation === 'object' ? src.targetAllocation : {};
  var rawLoans = Array.isArray(src.loans) ? src.loans : [];
  var loans = [];
  var seenLoanIds = {};
  for (var i = 0; i < rawLoans.length; i++) {
    var normLoan = normalizeLoanProfile(rawLoans[i], i);
    if (!normLoan) continue;
    if (seenLoanIds[normLoan.id]) continue;
    seenLoanIds[normLoan.id] = true;
    loans.push(normLoan);
  }
  return {
    includePendingAA: Boolean(src.includePendingAA),
    includeUnpaidStatements: Boolean(src.includeUnpaidStatements),
    includeIbkrPortfolio: src.includeIbkrPortfolio !== false,
    targetAllocation: {
      cash: clampAllocPct_(target.cash),
      investment: clampAllocPct_(target.investment),
      fixed: clampAllocPct_(target.fixed),
      receivable: clampAllocPct_(target.receivable)
    },
    loans: loans
  };
}

export function extractGoogleSheetId(input) {
  var text = String(input || '').trim();
  if (!text) return '';
  var urlMatch = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
  if (urlMatch && urlMatch[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(text)) return text;
  return '';
}

function stripSheetNumberText_(val) {
  var s = String(val === undefined || val === null ? '' : val).trim();
  if (!s || s === '-' || s === '—') return { cleaned: '', negative: false };
  var isParenNeg = /^\(.*\)$/.test(s);
  if (isParenNeg) s = s.slice(1, -1).trim();
  var cleaned = s.replace(/HK\$|US\$|\$|,|%|\s+/gi, '');
  return { cleaned: cleaned, negative: isParenNeg };
}

function parseLooseSheetNumber_(val) {
  if (typeof val === 'number') return isFinite(val) ? val : 0;
  var info = stripSheetNumberText_(val);
  if (!info.cleaned) return 0;
  var parsed = parseFloat(info.cleaned);
  if (!isFinite(parsed)) return 0;
  return info.negative && parsed > 0 ? -parsed : parsed;
}

function hasSheetNumeric_(val) {
  if (typeof val === 'number') return isFinite(val);
  var info = stripSheetNumberText_(val);
  if (!info.cleaned || !/[0-9]/.test(info.cleaned)) return false;
  var parsed = Number(info.cleaned);
  return isFinite(parsed);
}

function parseSheetYearMonth_(val) {
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return formatYmdUtc_(val.getTime() + 8 * 3600 * 1000).slice(0, 7);
  }
  var s = String(val === undefined || val === null ? '' : val).trim();
  var m = s.match(/^(\d{4})[-\/](\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2);
  return '';
}

export function parseIbkrSheetData(dashboardRows, monthlyRows, baselineRows, syncedAt) {
  var dash = Array.isArray(dashboardRows) ? dashboardRows : [];
  var monthly = Array.isArray(monthlyRows) ? monthlyRows : [];
  var baseline = Array.isArray(baselineRows) ? baselineRows : [];

  var baselineFxRate = 0;
  for (var br = 0; br < baseline.length; br++) {
    var bRow = Array.isArray(baseline[br]) ? baseline[br] : [];
    var rowHasFxLabel = false;
    for (var bc = 0; bc < bRow.length; bc++) {
      var bText = String(bRow[bc] === undefined || bRow[bc] === null ? '' : bRow[bc]);
      if (bText.indexOf('參考匯率') !== -1 || bText.indexOf('USD/HKD') !== -1 || bText.indexOf('USDHKD') !== -1) {
        rowHasFxLabel = true;
      } else if (rowHasFxLabel && hasSheetNumeric_(bRow[bc])) {
        var candidateFx = parseLooseSheetNumber_(bRow[bc]);
        if (candidateFx > 5 && candidateFx < 12) {
          baselineFxRate = Math.round(candidateFx * 10000) / 10000;
          break;
        }
      }
    }
    if (baselineFxRate > 0) break;
  }

  var navUsd = 0;
  var navHkd = 0;
  var holdingsValueUsd = 0;
  var netContributionUsd = 0;
  var cashUsd = 0;
  var cashHkd = 0;
  var unrealizedPnlUsd = 0;
  var unrealizedReturnPct = null;

  var kpiScanLimit = Math.min(dash.length, 20);
  for (var dr = 0; dr < kpiScanLimit; dr++) {
    var dRow = Array.isArray(dash[dr]) ? dash[dr] : [];
    var nextRow = dr + 1 < dash.length && Array.isArray(dash[dr + 1]) ? dash[dr + 1] : null;
    if (!nextRow) continue;
    for (var dc = 0; dc < dRow.length; dc++) {
      var label = String(dRow[dc] === undefined || dRow[dc] === null ? '' : dRow[dc]).trim();
      if (!label) continue;
      var rawBelow = dc < nextRow.length ? nextRow[dc] : '';
      if (!hasSheetNumeric_(rawBelow)) continue;
      var numBelow = parseLooseSheetNumber_(rawBelow);
      if (label.indexOf('總資產淨值 NAV (USD)') !== -1 || (label.indexOf('NAV (USD)') !== -1 && label.indexOf('月底') === -1)) {
        navUsd = roundMoney_(numBelow);
      } else if (label.indexOf('總資產淨值 NAV (HKD)') !== -1 || label.indexOf('NAV (HKD)') !== -1) {
        navHkd = roundMoney_(numBelow);
      } else if (label.indexOf('持倉總市值') !== -1) {
        holdingsValueUsd = roundMoney_(numBelow);
      } else if (label.indexOf('累計淨投入本金') !== -1) {
        netContributionUsd = roundMoney_(numBelow);
      } else if (label.indexOf('USD 現金結餘') !== -1) {
        cashUsd = roundMoney_(numBelow);
      } else if (label.indexOf('HKD 現金結餘') !== -1) {
        cashHkd = roundMoney_(numBelow);
      } else if (label.indexOf('總未實現盈虧') !== -1) {
        unrealizedPnlUsd = roundMoney_(numBelow);
      } else if (label.indexOf('總未實現回報率') !== -1) {
        var rawRetStr = String(rawBelow);
        if (rawRetStr.indexOf('%') !== -1) {
          unrealizedReturnPct = Math.round(numBelow * 100) / 100;
        } else {
          unrealizedReturnPct = Math.abs(numBelow) <= 5
            ? Math.round(numBelow * 10000) / 100
            : Math.round(numBelow * 100) / 100;
        }
      }
    }
  }

  var holdingsHeaderRow = -1;
  var codeCol = -1;
  var exchangeCol = -1;
  var sharesCol = -1;
  var manualPriceCol = -1;
  var refPriceCol = -1;
  var marketValueCol = -1;
  var weightCol = -1;

  for (var hr = 0; hr < dash.length; hr++) {
    var hRow = Array.isArray(dash[hr]) ? dash[hr] : [];
    var cIdx = -1;
    var sIdx = -1;
    for (var hc = 0; hc < hRow.length; hc++) {
      var cellTxt = String(hRow[hc] === undefined || hRow[hc] === null ? '' : hRow[hc]).trim();
      if (cellTxt === '代碼' || cellTxt.indexOf('代碼') === 0) cIdx = hc;
      if (cellTxt.indexOf('持有股數') !== -1 || cellTxt.indexOf('當前市值') !== -1) sIdx = hc;
    }
    if (cIdx !== -1 && sIdx !== -1) {
      holdingsHeaderRow = hr;
      for (var hc2 = 0; hc2 < hRow.length; hc2++) {
        var colTxt = String(hRow[hc2] === undefined || hRow[hc2] === null ? '' : hRow[hc2]).trim();
        if (colTxt === '代碼' || colTxt.indexOf('代碼') === 0) codeCol = hc2;
        else if (colTxt.indexOf('交易所') !== -1 || colTxt.indexOf('類型') !== -1) exchangeCol = hc2;
        else if (colTxt.indexOf('當前持有股數') !== -1 || colTxt.indexOf('持有股數') !== -1) sharesCol = hc2;
        else if (colTxt.indexOf('手動現價') !== -1) manualPriceCol = hc2;
        else if (colTxt.indexOf('參考現價') !== -1) refPriceCol = hc2;
        else if (colTxt.indexOf('當前市值') !== -1) marketValueCol = hc2;
        else if (colTxt.indexOf('實際佔比') !== -1) weightCol = hc2;
      }
      break;
    }
  }

  var holdingsRaw = [];
  if (holdingsHeaderRow !== -1 && codeCol !== -1) {
    for (var tr = holdingsHeaderRow + 1; tr < dash.length; tr++) {
      var tRow = Array.isArray(dash[tr]) ? dash[tr] : [];
      var sym = String(tRow[codeCol] === undefined || tRow[codeCol] === null ? '' : tRow[codeCol]).trim();
      if (!sym || sym.indexOf('合計') !== -1 || sym.indexOf('總體狀態') !== -1) break;
      var shares = sharesCol !== -1 ? parseLooseSheetNumber_(tRow[sharesCol]) : 0;
      var refPrice = refPriceCol !== -1 && hasSheetNumeric_(tRow[refPriceCol]) ? parseLooseSheetNumber_(tRow[refPriceCol]) : 0;
      var manualPrice = manualPriceCol !== -1 && hasSheetNumeric_(tRow[manualPriceCol]) ? parseLooseSheetNumber_(tRow[manualPriceCol]) : 0;
      var priceUsd = refPrice > 0 ? refPrice : manualPrice;
      var mvUsd = marketValueCol !== -1 && hasSheetNumeric_(tRow[marketValueCol])
        ? parseLooseSheetNumber_(tRow[marketValueCol])
        : roundMoney_(shares * priceUsd);
      if (shares > 0 && mvUsd > 0) {
        var rawWeight = weightCol !== -1 && hasSheetNumeric_(tRow[weightCol]) ? parseLooseSheetNumber_(tRow[weightCol]) : 0;
        holdingsRaw.push({
          symbol: sym,
          exchange: exchangeCol !== -1 ? String(tRow[exchangeCol] || '').trim() : '',
          shares: Math.round(shares * 10000) / 10000,
          priceUsd: Math.round(priceUsd * 10000) / 10000,
          marketValueUsd: roundMoney_(mvUsd),
          rawWeight: rawWeight
        });
      }
    }
  }

  var usdToHkd = baselineFxRate > 0
    ? baselineFxRate
    : (navUsd > 0 && navHkd > 0 ? Math.round((navHkd / navUsd) * 10000) / 10000 : FALLBACK_FX_RATES.USD);

  var sumHoldingsUsd = 0;
  holdingsRaw.forEach(function (h) { sumHoldingsUsd = roundMoney_(sumHoldingsUsd + h.marketValueUsd); });
  if (holdingsValueUsd <= 0 && sumHoldingsUsd > 0) holdingsValueUsd = sumHoldingsUsd;
  if (navUsd <= 0 && (holdingsValueUsd > 0 || cashUsd !== 0 || cashHkd !== 0)) {
    navUsd = roundMoney_(holdingsValueUsd + cashUsd + (usdToHkd > 0 ? cashHkd / usdToHkd : 0));
  }
  if (navHkd <= 0 && navUsd > 0) {
    navHkd = roundMoney_(navUsd * usdToHkd);
  }

  var holdings = holdingsRaw.map(function (h) {
    var weightPct = holdingsValueUsd > 0
      ? Math.round((h.marketValueUsd / holdingsValueUsd) * 1000) / 10
      : (h.rawWeight > 0 && h.rawWeight <= 1 ? Math.round(h.rawWeight * 1000) / 10 : Math.round(h.rawWeight * 10) / 10);
    return {
      symbol: h.symbol,
      exchange: h.exchange,
      shares: h.shares,
      priceUsd: h.priceUsd,
      marketValueUsd: h.marketValueUsd,
      marketValueHkd: roundMoney_(h.marketValueUsd * usdToHkd),
      weightPct: weightPct
    };
  }).sort(function (a, b) {
    return b.marketValueUsd - a.marketValueUsd;
  });

  var holdingsValueHkd = roundMoney_(holdingsValueUsd * usdToHkd);
  var cashUsdHkd = roundMoney_(cashUsd * usdToHkd);
  var totalCashHkd = roundMoney_(cashUsdHkd + cashHkd);
  var netContributionHkd = roundMoney_(netContributionUsd * usdToHkd);
  var unrealizedPnlHkd = roundMoney_(unrealizedPnlUsd * usdToHkd);
  if (unrealizedReturnPct === null) {
    unrealizedReturnPct = netContributionUsd > 0
      ? Math.round((unrealizedPnlUsd / netContributionUsd) * 10000) / 100
      : 0;
  }

  var mHeaderRow = -1;
  var ymCol = -1;
  var contribCol = -1;
  var mNavCol = -1;
  for (var mr = 0; mr < monthly.length; mr++) {
    var mRow = Array.isArray(monthly[mr]) ? monthly[mr] : [];
    var hasYm = false;
    var hasNav = false;
    for (var mc = 0; mc < mRow.length; mc++) {
      var mTxt = String(mRow[mc] === undefined || mRow[mc] === null ? '' : mRow[mc]).trim();
      if (mTxt === '月份') hasYm = true;
      if (mTxt.indexOf('月底資產淨值') !== -1 || mTxt.indexOf('NAV') !== -1) hasNav = true;
    }
    if (hasYm && hasNav) {
      mHeaderRow = mr;
      for (var mc2 = 0; mc2 < mRow.length; mc2++) {
        var mColTxt = String(mRow[mc2] === undefined || mRow[mc2] === null ? '' : mRow[mc2]).trim();
        if (mColTxt === '月份') ymCol = mc2;
        else if (mColTxt.indexOf('累計淨投入本金') !== -1) contribCol = mc2;
        else if (mColTxt.indexOf('月底資產淨值') !== -1 || mColTxt.indexOf('NAV') !== -1) mNavCol = mc2;
      }
      break;
    }
  }

  var monthlyMap = {};
  if (mHeaderRow !== -1 && ymCol !== -1 && mNavCol !== -1) {
    for (var mr2 = mHeaderRow + 1; mr2 < monthly.length; mr2++) {
      var mRow2 = Array.isArray(monthly[mr2]) ? monthly[mr2] : [];
      var ymStr = parseSheetYearMonth_(mRow2[ymCol]);
      if (!/^\d{4}-\d{2}$/.test(ymStr)) continue;
      if (!hasSheetNumeric_(mRow2[mNavCol])) continue;
      var mNavUsd = roundMoney_(parseLooseSheetNumber_(mRow2[mNavCol]));
      if (mNavUsd <= 0) continue;
      var mContribUsd = contribCol !== -1 && hasSheetNumeric_(mRow2[contribCol])
        ? roundMoney_(parseLooseSheetNumber_(mRow2[contribCol]))
        : 0;
      monthlyMap[ymStr] = {
        ym: ymStr,
        netContributionUsd: mContribUsd,
        navUsd: mNavUsd,
        navHkd: roundMoney_(mNavUsd * usdToHkd)
      };
    }
  }

  var monthlyNav = Object.keys(monthlyMap).sort().map(function (ymKey) {
    return monthlyMap[ymKey];
  });

  return {
    source: 'ibkr_sheet',
    syncedAt: String(syncedAt || ''),
    usdToHkd: usdToHkd,
    navUsd: navUsd,
    navHkd: navHkd,
    holdingsValueUsd: holdingsValueUsd,
    holdingsValueHkd: holdingsValueHkd,
    cashUsd: cashUsd,
    cashUsdHkd: cashUsdHkd,
    cashHkd: cashHkd,
    totalCashHkd: totalCashHkd,
    netContributionUsd: netContributionUsd,
    netContributionHkd: netContributionHkd,
    unrealizedPnlUsd: unrealizedPnlUsd,
    unrealizedPnlHkd: unrealizedPnlHkd,
    unrealizedReturnPct: unrealizedReturnPct,
    holdings: holdings,
    monthlyNav: monthlyNav
  };
}

export function computeNetWorthSeries(snapshots, fxRates) {
  var list = Array.isArray(snapshots) ? snapshots : [];
  var fxMap = Object.assign({}, FALLBACK_FX_RATES, fxRates && typeof fxRates === 'object' ? fxRates : {});
  var byYm = {};
  var normalizedRows = [];

  list.forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    var ym = String(item.ym || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    var kind = normalizeBalanceSheetKind(item.kind);
    var currency = String(item.currency || 'HKD').trim().toUpperCase() || 'HKD';
    var fxRate = Number(item.fx_rate) > 0 ? Number(item.fx_rate) : (fxMap[currency] || 1);
    var hasBal = item.balance_hkd !== undefined && item.balance_hkd !== '' && !isNaN(Number(item.balance_hkd));
    var hasOrig = item.amount_orig !== undefined && item.amount_orig !== '' && !isNaN(Number(item.amount_orig));
    var bal = hasBal ? Math.max(0, roundMoney_(Number(item.balance_hkd))) : 0;
    var amountOrig = hasOrig ? Math.max(0, roundMoney_(Number(item.amount_orig))) : 0;
    if (currency === 'HKD') {
      if (!hasBal && hasOrig) bal = amountOrig;
      amountOrig = bal;
      fxRate = 1;
    } else if (hasOrig && amountOrig > 0) {
      if (!hasBal || bal <= 0) bal = roundMoney_(amountOrig * fxRate);
    } else if (hasBal && bal > 0) {
      amountOrig = fxRate > 0 ? roundMoney_(bal / fxRate) : bal;
    }

    var norm = {
      id: String(item.id || ''),
      ym: ym,
      date: String(item.date || '').slice(0, 10),
      account_name: String(item.account_name || '').trim(),
      kind: kind,
      currency: currency,
      amount_orig: amountOrig,
      fx_rate: fxRate,
      balance_hkd: bal,
      source: String(item.source || 'manual'),
      note: String(item.note || ''),
      updated_at: String(item.updated_at || '')
    };
    normalizedRows.push(norm);
    if (!byYm[ym]) {
      byYm[ym] = {
        ym: ym,
        cash: 0,
        investment: 0,
        fixed: 0,
        receivable: 0,
        credit_card: 0,
        loan: 0,
        debt: 0,
        totalAssets: 0,
        totalDebt: 0,
        netWorth: 0,
        count: 0
      };
    }
    byYm[ym][kind] = roundMoney_(byYm[ym][kind] + bal);
    byYm[ym].count += 1;
  });

  var months = Object.keys(byYm).sort().map(function (ym) {
    var m = byYm[ym];
    m.totalAssets = roundMoney_(m.cash + m.investment + m.fixed + m.receivable);
    m.debt = roundMoney_(m.credit_card + m.loan);
    m.totalDebt = m.debt;
    m.netWorth = roundMoney_(m.totalAssets - m.totalDebt);
    return m;
  });

  var latest = months.length ? months[months.length - 1] : null;
  var previous = months.length >= 2 ? months[months.length - 2] : null;
  var momDeltaHkd = latest && previous ? roundMoney_(latest.netWorth - previous.netWorth) : null;
  var momDeltaPct = latest && previous && previous.netWorth !== 0
    ? Math.round((momDeltaHkd / Math.abs(previous.netWorth)) * 1000) / 10
    : null;
  var latestEntries = latest
    ? normalizedRows.filter(function (row) { return row.ym === latest.ym; })
    : [];

  return {
    months: months,
    latest: latest,
    previous: previous,
    momDeltaHkd: momDeltaHkd,
    momDeltaPct: momDeltaPct,
    latestEntries: latestEntries
  };
}

export function computeBalanceSheet(options) {
  var opts = options || {};
  var cfg = normalizeBalanceSheetConfig(opts.config);
  var series = computeNetWorthSeries(opts.snapshots || [], opts.fxRates);
  var ibkr = opts.ibkrPortfolio && typeof opts.ibkrPortfolio === 'object' ? opts.ibkrPortfolio : null;
  var items = [];
  var hasPotentialIbkrOverlap = false;

  series.latestEntries.forEach(function (entry) {
    if (!entry || !entry.account_name) return;
    if (cfg.includeIbkrPortfolio && ibkr && Number(ibkr.navHkd) > 0 && /\bibkr\b|interactive\s*brokers/i.test(entry.account_name)) {
      hasPotentialIbkrOverlap = true;
    }
    var kind = normalizeBalanceSheetKind(entry.kind);
    items.push({
      id: entry.id || ('manual_' + items.length),
      account_name: entry.account_name,
      display_sub: entry.note || '',
      kind: kind,
      side: isLiabilityKind(kind) ? 'liability' : 'asset',
      currency: entry.currency || 'HKD',
      amount_orig: Number(entry.amount_orig) || Number(entry.balance_hkd) || 0,
      fx_rate: Number(entry.fx_rate) || 1,
      balance_hkd: Math.max(0, roundMoney_(entry.balance_hkd)),
      source: entry.source || 'manual',
      readonly: false
    });
  });

  if (cfg.includeIbkrPortfolio && ibkr && (Number(ibkr.navHkd) > 0 || (Array.isArray(ibkr.holdings) && ibkr.holdings.length > 0))) {
    var fx = Number(ibkr.usdToHkd) > 0 ? Number(ibkr.usdToHkd) : FALLBACK_FX_RATES.USD;
    var holdings = Array.isArray(ibkr.holdings) ? ibkr.holdings : [];
    holdings.forEach(function (h) {
      if (!h || !h.symbol || !(Number(h.marketValueHkd) > 0)) return;
      items.push({
        id: 'ibkr_etf_' + h.symbol,
        account_name: 'IBKR · ' + h.symbol,
        display_sub: (Number(h.shares) || 0) + ' 股' + (h.exchange ? ' · ' + h.exchange : ''),
        kind: 'investment',
        side: 'asset',
        currency: 'USD',
        amount_orig: roundMoney_(h.marketValueUsd),
        fx_rate: fx,
        balance_hkd: roundMoney_(h.marketValueHkd),
        source: 'ibkr',
        symbol: h.symbol,
        readonly: true
      });
    });

    var cashUsd = Number(ibkr.cashUsd) || 0;
    if (Math.abs(cashUsd) >= 0.01) {
      items.push({
        id: 'ibkr_cash_usd',
        account_name: 'IBKR USD 現金',
        display_sub: cashUsd < 0 ? '保證金負現金' : 'IBKR 未投資美元',
        kind: cashUsd >= 0 ? 'cash' : 'loan',
        side: cashUsd >= 0 ? 'asset' : 'liability',
        currency: 'USD',
        amount_orig: roundMoney_(Math.abs(cashUsd)),
        fx_rate: fx,
        balance_hkd: roundMoney_(Math.abs(cashUsd) * fx),
        source: 'ibkr',
        readonly: true
      });
    }

    var cashHkd = Number(ibkr.cashHkd) || 0;
    if (Math.abs(cashHkd) >= 0.01) {
      items.push({
        id: 'ibkr_cash_hkd',
        account_name: 'IBKR HKD 現金',
        display_sub: cashHkd < 0 ? '保證金負現金' : 'IBKR 未投資港元',
        kind: cashHkd >= 0 ? 'cash' : 'loan',
        side: cashHkd >= 0 ? 'asset' : 'liability',
        currency: 'HKD',
        amount_orig: roundMoney_(Math.abs(cashHkd)),
        fx_rate: 1,
        balance_hkd: roundMoney_(Math.abs(cashHkd)),
        source: 'ibkr',
        readonly: true
      });
    }
  }

  var pendingAaPreviewHkd = 0;
  activeTransactions(opts.transactions || []).forEach(function (t) {
    if (!t || (t.type !== 'expense' && t.type !== 'refund')) return;
    var recovered = Math.max(0, Number(t.recovered_hkd) || 0);
    var expected = Math.max(0, Number(t.split_expected_hkd) || 0);
    var personRaw = String(t.split_with || '').trim();
    if (!recovered && !expected && !personRaw) return;
    pendingAaPreviewHkd += computePendingSplitHkd(t);
  });
  pendingAaPreviewHkd = roundMoney_(pendingAaPreviewHkd);

  if (cfg.includePendingAA && pendingAaPreviewHkd > 0) {
    items.push({
      id: 'auto_pending_aa',
      account_name: '待收 AA 墊支款項',
      display_sub: '自動彙總未收回分帳',
      kind: 'receivable',
      side: 'asset',
      currency: 'HKD',
      amount_orig: pendingAaPreviewHkd,
      fx_rate: 1,
      balance_hkd: pendingAaPreviewHkd,
      source: 'auto_aa',
      readonly: true
    });
  }

  var unpaidCycles = [];
  var unpaidStatementsPreviewHkd = 0;
  if ((opts.accounts && opts.accounts.length) || (opts.statements && opts.statements.length)) {
    var accList = opts.accounts || [];
    var accNameById = {};
    accList.forEach(function (acc) {
      if (acc) accNameById[String(acc.id || acc.name)] = acc.name || acc.id;
    });
    var cycles = generateStatementCycles(accList, opts.statements || [], opts.transactions || [], opts.referenceDate);
    cycles.forEach(function (st) {
      if (!st || st.status === 'paid' || st.status === 'ignored') return;
      var hasStmtTot = st.statement_total_hkd !== '' && st.statement_total_hkd !== null && st.statement_total_hkd !== undefined && !isNaN(Number(st.statement_total_hkd));
      var amt = Math.max(0, roundMoney_(hasStmtTot ? Number(st.statement_total_hkd) : (Number(st.recorded_total_hkd) || 0)));
      if (amt <= 0) return;
      unpaidStatementsPreviewHkd = roundMoney_(unpaidStatementsPreviewHkd + amt);
      var cardName = accNameById[String(st.account_id)] || String(st.account_id || '信用卡');
      unpaidCycles.push({
        id: 'auto_stmt_' + String(st.id || unpaidCycles.length),
        account_name: cardName + ' 結單結欠',
        display_sub: '截數 ' + String(st.cycle_end_date || '').slice(5) + (st.due_date ? ' · 到期 ' + String(st.due_date).slice(5) : ''),
        kind: 'credit_card',
        side: 'liability',
        currency: 'HKD',
        amount_orig: amt,
        fx_rate: 1,
        balance_hkd: amt,
        source: 'auto_statement',
        readonly: true
      });
    });
  }
  if (cfg.includeUnpaidStatements && unpaidCycles.length) {
    unpaidCycles.forEach(function (item) { items.push(item); });
  }

  var groupTotals = {};
  var groupItems = {};
  BALANCE_SHEET_GROUPS.forEach(function (g) {
    groupTotals[g.id] = 0;
    groupItems[g.id] = [];
  });
  items.forEach(function (item) {
    var k = normalizeBalanceSheetKind(item.kind);
    groupTotals[k] = roundMoney_(groupTotals[k] + item.balance_hkd);
    groupItems[k].push(item);
  });

  var totalAssetsHkd = roundMoney_(groupTotals.cash + groupTotals.investment + groupTotals.fixed + groupTotals.receivable);
  var totalLiabilitiesHkd = roundMoney_(groupTotals.credit_card + groupTotals.loan);
  var netWorthHkd = roundMoney_(totalAssetsHkd - totalLiabilitiesHkd);
  var liquidAssetsHkd = roundMoney_(groupTotals.cash + groupTotals.investment + groupTotals.receivable);
  var debtToAssetRatioPct = totalAssetsHkd > 0 ? Math.round((totalLiabilitiesHkd / totalAssetsHkd) * 1000) / 10 : 0;
  var liquidRatioPct = totalAssetsHkd > 0 ? Math.round((liquidAssetsHkd / totalAssetsHkd) * 1000) / 10 : 0;

  var targetSum = roundMoney_(
    (cfg.targetAllocation.cash || 0) +
    (cfg.targetAllocation.investment || 0) +
    (cfg.targetAllocation.fixed || 0) +
    (cfg.targetAllocation.receivable || 0)
  );
  var hasTargetAllocation = targetSum > 0;

  var groups = BALANCE_SHEET_GROUPS.map(function (g) {
    var total = groupTotals[g.id] || 0;
    var denom = g.side === 'asset' ? totalAssetsHkd : totalLiabilitiesHkd;
    var actualPct = denom > 0 ? Math.round((total / denom) * 1000) / 10 : 0;
    var targetPct = g.side === 'asset' ? (cfg.targetAllocation[g.id] || 0) : 0;
    var driftPct = g.side === 'asset' && hasTargetAllocation ? Math.round((actualPct - targetPct) * 10) / 10 : null;
    var rebalanceDeltaHkd = g.side === 'asset' && hasTargetAllocation && totalAssetsHkd > 0
      ? roundMoney_((targetPct / 100) * totalAssetsHkd - total)
      : null;
    var sortedItems = (groupItems[g.id] || []).slice().sort(function (a, b) {
      return b.balance_hkd - a.balance_hkd;
    });
    return {
      id: g.id,
      label: g.label,
      shortLabel: g.shortLabel,
      side: g.side,
      liquid: g.liquid,
      color: g.color,
      totalHkd: total,
      pctOfSide: actualPct,
      targetPct: targetPct,
      driftPct: driftPct,
      rebalanceDeltaHkd: rebalanceDeltaHkd,
      items: sortedItems
    };
  });

  var allocationByGroup = groups
    .filter(function (g) { return g.side === 'asset' && g.totalHkd > 0; })
    .map(function (g) {
      return {
        id: g.id,
        label: g.label,
        shortLabel: g.shortLabel,
        amountHkd: g.totalHkd,
        pct: g.pctOfSide,
        color: g.color,
        targetPct: g.targetPct,
        driftPct: g.driftPct,
        rebalanceDeltaHkd: g.rebalanceDeltaHkd
      };
    })
    .sort(function (a, b) { return b.amountHkd - a.amountHkd; });

  var assetItems = items
    .filter(function (item) { return item.side === 'asset' && item.balance_hkd > 0; })
    .slice()
    .sort(function (a, b) { return b.balance_hkd - a.balance_hkd; });

  var allocationByItem = [];
  if (assetItems.length <= 8) {
    allocationByItem = assetItems.map(function (item, idx) {
      return {
        id: item.id,
        label: item.account_name,
        amountHkd: item.balance_hkd,
        pct: totalAssetsHkd > 0 ? Math.round((item.balance_hkd / totalAssetsHkd) * 1000) / 10 : 0,
        color: BALANCE_SHEET_ITEM_PALETTE_[idx % BALANCE_SHEET_ITEM_PALETTE_.length]
      };
    });
  } else {
    var top7 = assetItems.slice(0, 7);
    var otherTotal = 0;
    assetItems.slice(7).forEach(function (item) { otherTotal = roundMoney_(otherTotal + item.balance_hkd); });
    top7.forEach(function (item, idx) {
      allocationByItem.push({
        id: item.id,
        label: item.account_name,
        amountHkd: item.balance_hkd,
        pct: totalAssetsHkd > 0 ? Math.round((item.balance_hkd / totalAssetsHkd) * 1000) / 10 : 0,
        color: BALANCE_SHEET_ITEM_PALETTE_[idx % 7]
      });
    });
    if (otherTotal > 0) {
      allocationByItem.push({
        id: 'other_assets',
        label: '其他資產 (' + (assetItems.length - 7) + ' 項)',
        amountHkd: otherTotal,
        pct: totalAssetsHkd > 0 ? Math.round((otherTotal / totalAssetsHkd) * 1000) / 10 : 0,
        color: '#94A3B8'
      });
    }
  }

  // Merge manual NetWorthSnapshots series with IBKR monthlyNav when enabled
  var combinedMap = {};
  series.months.forEach(function (m) {
    combinedMap[m.ym] = {
      ym: m.ym,
      cash: m.cash || 0,
      investment: m.investment || 0,
      fixed: m.fixed || 0,
      receivable: m.receivable || 0,
      credit_card: m.credit_card || 0,
      loan: m.loan || 0,
      debt: m.debt || 0,
      totalAssets: m.totalAssets || 0,
      totalDebt: m.totalDebt || 0,
      netWorth: m.netWorth || 0
    };
  });

  if (cfg.includeIbkrPortfolio && ibkr) {
    var ibkrMonthly = Array.isArray(ibkr.monthlyNav) ? ibkr.monthlyNav : [];
    var ibkrNavByYm = {};
    ibkrMonthly.forEach(function (row) {
      if (row && /^\d{4}-\d{2}$/.test(String(row.ym || '')) && Number(row.navHkd) > 0) {
        ibkrNavByYm[row.ym] = roundMoney_(row.navHkd);
      }
    });
    var refYm = parseYmdParts_(opts.referenceDate) ? String(opts.referenceDate).slice(0, 7) : currentHktYmd_().slice(0, 7);
    if (Number(ibkr.navHkd) > 0 && !ibkrNavByYm[refYm] && (series.months.length === 0 || (series.latest && series.latest.ym === refYm))) {
      ibkrNavByYm[refYm] = roundMoney_(ibkr.navHkd);
    }
    Object.keys(ibkrNavByYm).forEach(function (ymKey) {
      var addInv = ibkrNavByYm[ymKey];
      if (!combinedMap[ymKey]) {
        combinedMap[ymKey] = {
          ym: ymKey,
          cash: 0,
          investment: 0,
          fixed: 0,
          receivable: 0,
          credit_card: 0,
          loan: 0,
          debt: 0,
          totalAssets: 0,
          totalDebt: 0,
          netWorth: 0
        };
      }
      var bucket = combinedMap[ymKey];
      if (ymKey === refYm && Number(ibkr.navHkd) > 0) {
        bucket.investment = roundMoney_(bucket.investment + (Number(ibkr.holdingsValueHkd) || 0));
        bucket.cash = roundMoney_(bucket.cash + (Number(ibkr.cashUsdHkd) || 0) + (Number(ibkr.cashHkd) || 0));
      } else {
        bucket.investment = roundMoney_(bucket.investment + addInv);
      }
      bucket.totalAssets = roundMoney_(bucket.cash + bucket.investment + bucket.fixed + bucket.receivable);
      bucket.debt = roundMoney_(bucket.credit_card + bucket.loan);
      bucket.totalDebt = bucket.debt;
      bucket.netWorth = roundMoney_(bucket.totalAssets - bucket.totalDebt);
    });
  }

  var combinedSeries = Object.keys(combinedMap).sort().map(function (ymKey) {
    return combinedMap[ymKey];
  });
  var latestCombined = combinedSeries.length ? combinedSeries[combinedSeries.length - 1] : null;
  var prevCombined = combinedSeries.length >= 2 ? combinedSeries[combinedSeries.length - 2] : null;
  var momDeltaHkd = latestCombined && prevCombined ? roundMoney_(latestCombined.netWorth - prevCombined.netWorth) : null;
  var momDeltaPct = latestCombined && prevCombined && prevCombined.netWorth !== 0
    ? Math.round((momDeltaHkd / Math.abs(prevCombined.netWorth)) * 1000) / 10
    : null;

  return {
    config: cfg,
    items: items,
    groups: groups,
    totalAssetsHkd: totalAssetsHkd,
    totalLiabilitiesHkd: totalLiabilitiesHkd,
    netWorthHkd: netWorthHkd,
    liquidAssetsHkd: liquidAssetsHkd,
    debtToAssetRatioPct: debtToAssetRatioPct,
    liquidRatioPct: liquidRatioPct,
    hasTargetAllocation: hasTargetAllocation,
    targetAllocationSumPct: targetSum,
    allocationByGroup: allocationByGroup,
    allocationByItem: allocationByItem,
    combinedSeries: combinedSeries,
    momDeltaHkd: momDeltaHkd,
    momDeltaPct: momDeltaPct,
    latestSnapshotYm: series.latest ? series.latest.ym : '',
    hasPotentialIbkrOverlap: hasPotentialIbkrOverlap,
    pendingAaPreviewHkd: pendingAaPreviewHkd,
    unpaidStatementsPreviewHkd: unpaidStatementsPreviewHkd,
    hasData: items.length > 0 || combinedSeries.length > 0
  };
}

export function computeLoanInstallmentSplit(remainingPrincipalHkd, annualRatePct, monthlyPaymentHkd) {
  var principalBefore = Math.max(0, roundMoney_(Number(remainingPrincipalHkd) || 0));
  var rate = Math.max(0, Number(annualRatePct) || 0);
  var payment = Math.max(0, roundMoney_(Number(monthlyPaymentHkd) || 0));
  if (principalBefore <= 0) {
    return {
      principalBeforeHkd: 0,
      monthlyInterestAccruedHkd: 0,
      interestHkd: 0,
      principalHkd: 0,
      totalPaymentHkd: 0,
      remainingAfterHkd: 0,
      unpaidInterestHkd: 0,
      ratePct: Math.round(rate * 1000) / 1000,
      isFinalPayment: true,
      negativeAmortization: false
    };
  }
  var monthlyInterest = roundMoney_(principalBefore * (rate / 100) / 12);
  var negativeAmortization = payment > 0 && payment < monthlyInterest;
  var interestHkd = roundMoney_(Math.min(payment, monthlyInterest));
  var unpaidInterestHkd = roundMoney_(Math.max(0, monthlyInterest - payment));
  var rawPrincipal = roundMoney_(Math.max(0, payment - monthlyInterest));
  var principalHkd = roundMoney_(Math.min(principalBefore, rawPrincipal));
  var totalPaymentHkd = roundMoney_(interestHkd + principalHkd);
  var remainingAfterHkd = roundMoney_(Math.max(0, principalBefore - principalHkd));
  return {
    principalBeforeHkd: principalBefore,
    monthlyInterestAccruedHkd: monthlyInterest,
    interestHkd: interestHkd,
    principalHkd: principalHkd,
    totalPaymentHkd: totalPaymentHkd,
    remainingAfterHkd: remainingAfterHkd,
    unpaidInterestHkd: unpaidInterestHkd,
    ratePct: Math.round(rate * 1000) / 1000,
    isFinalPayment: remainingAfterHkd <= 0.01,
    negativeAmortization: negativeAmortization
  };
}

export function loanRepaymentRef(loanId, yearMonth) {
  var id = String(loanId || '').trim();
  var ym = normalizeRecurringYearMonth(yearMonth);
  if (!id || !ym) return '';
  return 'loan:' + id + ':' + ym;
}

function pad2_(n) {
  var num = Math.max(0, Math.floor(Number(n) || 0));
  return num < 10 ? ('0' + num) : String(num);
}

export function planLoanRepaymentDailyRun(loans, transactions, referenceDate) {
  var refParts = parseYmdParts_(referenceDate);
  var ymd = refParts
    ? (String(refParts.year) + '-' + pad2_(refParts.month) + '-' + pad2_(refParts.day))
    : currentHktYmd_();
  var ym = ymd.slice(0, 7);
  var dayOfMonth = Number(ymd.slice(8, 10)) || 1;
  var list = Array.isArray(loans) ? loans : [];
  var txList = Array.isArray(transactions) ? transactions : [];
  var actions = [];

  for (var i = 0; i < list.length; i++) {
    var loan = normalizeLoanProfile(list[i], i);
    if (!loan || !loan.autoRun || loan.remainingPrincipalHkd <= 0 || loan.monthlyPaymentHkd <= 0) continue;
    var sourceRef = loanRepaymentRef(loan.id, ym);
    var clientMutationId = sourceRef;
    var existing = null;
    for (var j = 0; j < txList.length; j++) {
      var tx = txList[j];
      if (!tx) continue;
      if (String(tx.source_ref || '') === sourceRef || String(tx.client_mutation_id || '') === clientMutationId) {
        existing = tx;
        break;
      }
    }
    if (existing) {
      actions.push({
        action: 'skip_existing',
        index: i,
        loan: loan,
        ym: ym,
        sourceRef: sourceRef,
        repairLastRunYm: ym
      });
      continue;
    }
    if (loan.lastRunYm && loan.lastRunYm >= ym) {
      actions.push({
        action: 'skip_already_run',
        index: i,
        loan: loan,
        ym: ym,
        sourceRef: sourceRef
      });
      continue;
    }
    if (dayOfMonth < loan.repaymentDay) {
      actions.push({
        action: 'skip_not_due',
        index: i,
        loan: loan,
        ym: ym,
        sourceRef: sourceRef
      });
      continue;
    }
    var occurrenceDate = recurringOccurrenceDate(ym, loan.repaymentDay);
    var split = computeLoanInstallmentSplit(loan.remainingPrincipalHkd, loan.annualRatePct, loan.monthlyPaymentHkd);
    actions.push({
      action: 'create',
      index: i,
      loan: loan,
      ym: ym,
      occurrenceDate: occurrenceDate,
      timestamp: occurrenceDate + 'T08:00:00+08:00',
      sourceRef: sourceRef,
      clientMutationId: clientMutationId,
      split: split
    });
  }
  return {
    referenceDate: ymd,
    yearMonth: ym,
    actions: actions
  };
}

export function computeSpendingCalendarMonth(transactions, yearMonth) {
  var ym = normalizeRecurringYearMonth(yearMonth) || currentHktYmd_().slice(0, 7);
  var year = Number(ym.slice(0, 4));
  var month = Number(ym.slice(5, 7));
  var totalDays = daysInMonthUtc_(year, month);
  var firstJsDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  var firstWeekdayMon0 = (firstJsDow + 6) % 7;

  var dayBuckets = {};
  for (var d = 1; d <= totalDays; d++) {
    var dateStr = ym + '-' + pad2_(d);
    dayBuckets[dateStr] = {
      date: dateStr,
      day: d,
      rawNetHkd: 0,
      netExpenseHkd: 0,
      incomeHkd: 0,
      investmentHkd: 0,
      count: 0,
      intensity: 0
    };
  }

  var active = activeTransactions(transactions || []);
  for (var i = 0; i < active.length; i++) {
    var tx = active[i];
    if (!tx || tx.type === 'transfer') continue;
    var txDate = String(tx.date || '').slice(0, 10);
    if (txDate.indexOf(ym) !== 0 || !dayBuckets[txDate]) continue;
    var bucket = dayBuckets[txDate];
    if (tx.type === 'income') {
      bucket.incomeHkd = roundMoney_(bucket.incomeHkd + (Number(tx.amount_hkd) || 0));
      bucket.count += 1;
    } else if (tx.type === 'investment') {
      bucket.investmentHkd = roundMoney_(bucket.investmentHkd + personalNetHkd(tx));
      bucket.count += 1;
    } else if (tx.type === 'expense' || tx.type === 'refund') {
      bucket.rawNetHkd += spendContributionHkd(tx);
      bucket.count += 1;
    }
  }

  var nonZero = [];
  var totalExpenseHkd = 0;
  var totalIncomeHkd = 0;
  var maxDayExpenseHkd = 0;
  var activeDays = 0;
  var days = [];

  for (var dayNum = 1; dayNum <= totalDays; dayNum++) {
    var key = ym + '-' + pad2_(dayNum);
    var item = dayBuckets[key];
    item.netExpenseHkd = Math.max(0, roundMoney_(item.rawNetHkd));
    delete item.rawNetHkd;
    totalExpenseHkd = roundMoney_(totalExpenseHkd + item.netExpenseHkd);
    totalIncomeHkd = roundMoney_(totalIncomeHkd + item.incomeHkd);
    if (item.netExpenseHkd > 0) {
      nonZero.push(item.netExpenseHkd);
      activeDays += 1;
      if (item.netExpenseHkd > maxDayExpenseHkd) maxDayExpenseHkd = item.netExpenseHkd;
    }
    days.push(item);
  }

  if (nonZero.length === 1) {
    for (var j = 0; j < days.length; j++) {
      if (days[j].netExpenseHkd > 0) days[j].intensity = 3;
    }
  } else if (nonZero.length > 1) {
    var sorted = nonZero.slice().sort(function (a, b) { return a - b; });
    var q1 = sorted[Math.floor((sorted.length - 1) * 0.25)];
    var q2 = sorted[Math.floor((sorted.length - 1) * 0.50)];
    var q3 = sorted[Math.floor((sorted.length - 1) * 0.75)];
    for (var k = 0; k < days.length; k++) {
      var val = days[k].netExpenseHkd;
      if (val <= 0) {
        days[k].intensity = 0;
      } else if (val <= q1 && q1 < q3) {
        days[k].intensity = 1;
      } else if (val <= q2 && q2 < q3) {
        days[k].intensity = 2;
      } else if (val <= q3 && q3 < maxDayExpenseHkd) {
        days[k].intensity = 3;
      } else {
        days[k].intensity = 4;
      }
    }
  }

  return {
    yearMonth: ym,
    daysInMonth: totalDays,
    firstWeekdayMon0: firstWeekdayMon0,
    totalExpenseHkd: totalExpenseHkd,
    totalIncomeHkd: totalIncomeHkd,
    activeDays: activeDays,
    maxDayExpenseHkd: maxDayExpenseHkd,
    days: days
  };
}

export function computeFinancialWeather(options) {
  var opts = options || {};
  var stats = opts.stats || {};
  var forecast = opts.forecast || {};
  var statements = Array.isArray(opts.statements) ? opts.statements : [];
  var todayHkt = parseYmdParts_(opts.todayHkt) ? String(opts.todayHkt).slice(0, 10) : currentHktYmd_();
  var targetSavingsPct = Number(opts.savingsTargetPct) > 0 ? Number(opts.savingsTargetPct) : 20;

  var breakdown = Array.isArray(stats.categoryBreakdown) ? stats.categoryBreakdown : [];
  var overBudget = [];
  var nearBudget = [];
  for (var i = 0; i < breakdown.length; i++) {
    var b = breakdown[i];
    if (!b || !(Number(b.limit) > 0)) continue;
    var threshold = Number(b.alertThreshold) || 80;
    if (Number(b.budgetPct) >= 100) overBudget.push(b);
    else if (Number(b.budgetPct) >= threshold) nearBudget.push(b);
  }

  var safeToSpend = Number(forecast.safeToSpendTotal);
  var hasSafeToSpend = forecast.safeToSpendTotal !== undefined && forecast.safeToSpendTotal !== null && isFinite(safeToSpend);
  var budgetStatus = 'sunny';
  var budgetDetail = '所有分類均在預算範圍內';
  if ((hasSafeToSpend && safeToSpend < 0) || overBudget.length >= 2) {
    budgetStatus = 'stormy';
    if (hasSafeToSpend && safeToSpend < 0) {
      budgetDetail = '安全可使已透支 HK$' + Math.round(Math.abs(safeToSpend)).toLocaleString() + (overBudget.length ? '，且有 ' + overBudget.length + ' 個分類超支' : '');
    } else {
      budgetDetail = overBudget.length + ' 個分類已超出本月預算上限';
    }
  } else if (overBudget.length === 1 || nearBudget.length > 0) {
    budgetStatus = 'cloudy';
    if (overBudget.length === 1) {
      budgetDetail = '「' + overBudget[0].category + '」已達預算 ' + overBudget[0].budgetPct + '%';
    } else {
      budgetDetail = nearBudget.length + ' 個分類接近預算上限（' + nearBudget[0].category + ' ' + nearBudget[0].budgetPct + '%）';
    }
  } else if (hasSafeToSpend) {
    budgetDetail = '安全可使空間尚餘 HK$' + Math.round(safeToSpend).toLocaleString();
  }

  var afterTaxIncome = Number(stats.hasTaxReserve ? stats.afterTaxIncome : stats.totalIncome) || 0;
  var savingsRate = Number(stats.savingsRate) || 0;
  var netSavings = Number(stats.netSavings) || 0;
  var savingsStatus = 'neutral';
  var savingsDetail = '本月暫未錄得收入，待入帳後自動評估';
  if (afterTaxIncome > 0) {
    if (netSavings < 0) {
      savingsStatus = 'stormy';
      savingsDetail = '本月淨支出已高於稅後收入（赤字 HK$' + Math.round(Math.abs(netSavings)).toLocaleString() + '）';
    } else if (savingsRate < targetSavingsPct) {
      savingsStatus = 'cloudy';
      savingsDetail = '儲蓄率 ' + savingsRate + '%，低於目標 ' + targetSavingsPct + '%';
    } else {
      savingsStatus = 'sunny';
      savingsDetail = '儲蓄率 ' + savingsRate + '%，穩步高於目標 ' + targetSavingsPct + '%';
    }
  }

  var overdueStatements = [];
  var dueSoonStatements = [];
  var todayParts = parseYmdParts_(todayHkt);
  var todayUtcMs = todayParts ? Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day) : 0;
  for (var s = 0; s < statements.length; s++) {
    var st = statements[s];
    if (!st || st.status === 'paid') continue;
    var dueStr = String(st.due_date || '').slice(0, 10);
    var dueParts = parseYmdParts_(dueStr);
    if (!dueParts || !todayUtcMs) continue;
    var dueUtcMs = Date.UTC(dueParts.year, dueParts.month - 1, dueParts.day);
    var diffDays = Math.round((dueUtcMs - todayUtcMs) / 86400000);
    if (diffDays < 0) overdueStatements.push(st);
    else if (diffDays <= 5) dueSoonStatements.push({ statement: st, diffDays: diffDays });
  }
  var overdueIncomeHkd = Number(forecast.overdueIncomeHkd) || 0;
  var billsStatus = 'sunny';
  var billsDetail = '沒有逾期帳單或卡數';
  if (overdueStatements.length > 0) {
    billsStatus = 'stormy';
    billsDetail = '有 ' + overdueStatements.length + ' 張信用卡結單已過期未繳';
  } else if (dueSoonStatements.length > 0 || overdueIncomeHkd > 0) {
    billsStatus = 'cloudy';
    if (dueSoonStatements.length > 0) {
      billsDetail = dueSoonStatements.length + ' 張卡數將於 ' + dueSoonStatements[0].diffDays + ' 日內到期';
    } else {
      billsDetail = '有 HK$' + Math.round(overdueIncomeHkd).toLocaleString() + ' 固定收入已過預計日期未入帳';
    }
  }

  var reasons = [
    { key: 'budget', status: budgetStatus, title: '預算與安全可使', detail: budgetDetail },
    { key: 'savings', status: savingsStatus, title: '本月儲蓄進度', detail: savingsDetail },
    { key: 'bills', status: billsStatus, title: '卡數與現金流', detail: billsDetail }
  ];

  var level = 'sunny';
  for (var r = 0; r < reasons.length; r++) {
    if (reasons[r].status === 'stormy') {
      level = 'stormy';
      break;
    }
    if (reasons[r].status === 'cloudy') {
      level = 'cloudy';
    }
  }

  var label = level === 'stormy' ? '留意警示' : (level === 'cloudy' ? '預算偏緊' : '財務穩健');
  var icon = level === 'stormy' ? '🌧️' : (level === 'cloudy' ? '⛅' : '☀️');
  var summary = level === 'stormy'
    ? '部分指標出現警示，建議檢視預算或到期帳單'
    : (level === 'cloudy' ? '整體尚算可控，有個別項目接近上限' : '預算、儲蓄與帳單節奏保持良好');

  return {
    level: level,
    label: label,
    icon: icon,
    summary: summary,
    reasons: reasons
  };
}

