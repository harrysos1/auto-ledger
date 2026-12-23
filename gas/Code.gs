/**
 * Auto Ledger — Google Apps Script Backend
 *
 * 1. Open your Google Sheet -> Extensions -> Apps Script
 * 2. Paste this entire file into Code.gs and save.
 * 3. Run `setupSpreadsheet()` once to initialize all 5 sheets & HK starter rules.
 * 4. Go to Project Settings -> Script Properties and add:
 *      - API_TOKEN: your full admin secret token (e.g. my-secret-token-2026)
 *      - INGEST_TOKEN: (optional) scoped token restricted to `ingest` & `ping` for iPhone Shortcuts
 *      - GEMINI_API_KEY: (optional) your Gemini API key from aistudio.google.com
 * 5. Deploy -> New deployment -> Web app -> Execute as: Me, Who has access: Anyone.
 * 6. Run `installTriggers()` once to enable 10-min Gmail sync & daily recurring billing.
 */

const SHEETS = {
  TX: 'Transactions',
  RULES: 'MerchantRules',
  BUDGETS: 'Budgets',
  RECURRING: 'Recurring',
  SETTINGS: 'Settings',
  ACCOUNTS: 'Accounts',
  CATEGORIES: 'Categories',
  AUTOMATION_EVENTS: 'AutomationEvents',
  AUDIT_LOG: 'AuditLog',
  STATEMENTS: 'Statements',
  NET_WORTH_SNAPSHOTS: 'NetWorthSnapshots'
};

const CATEGORIES = [
  '餐飲', '交通', '購物', '日用品', '娛樂社交',
  '訂閱服務', '居住水電', '醫療健康', '旅行', '其他'
];

const TX_REQUIRED_HEADERS = [
  'id', 'timestamp', 'date', 'source', 'type', 'merchant', 'merchant_raw',
  'category', 'amount_orig', 'currency', 'fx_rate', 'amount_hkd',
  'my_share_hkd', 'recovered_hkd', 'payment_method', 'status', 'note',
  'dedup_key', 'source_ref',
  'split_with', 'linked_tx_id', 'tags', 'split_expected_hkd',
  'deleted_at', 'deleted_by', 'classification_source', 'classification_confidence',
  'classification_reason', 'created_at', 'updated_at', 'row_version',
  'merged_into_id', 'refund_of_tx_id', 'category_allocations_json',
  'attachment_refs_json', 'client_mutation_id', 'card_last4', 'loan_split_json'
];

const AUTOMATION_EVENT_HEADERS = [
  'id', 'occurred_at', 'source', 'event_type', 'status', 'tx_id',
  'source_ref_hash', 'added_count', 'merged_count', 'skipped_count',
  'duration_ms', 'error_code', 'details_json'
];

const AUDIT_LOG_HEADERS = [
  'id', 'occurred_at', 'actor', 'action', 'entity_type', 'entity_id',
  'action_group_id', 'before_json', 'after_json', 'undo_expires_at',
  'reverted_at', 'details_json'
];

const STATEMENT_HEADERS = [
  'id', 'account_id', 'cycle_start_date', 'cycle_end_date', 'statement_date',
  'due_date', 'statement_total_hkd', 'recorded_total_hkd', 'difference_hkd',
  'status', 'paid_at', 'paid_tx_id', 'reconciled_at', 'note', 'created_at', 'updated_at'
];

const ACCOUNT_HEADERS = [
  'id', 'name', 'type', 'aliases', 'statement_day', 'due_day',
  'monthly_target_hkd', 'color', 'active', 'last4'
];

const CATEGORY_HEADERS = [
  'id', 'label', 'color', 'icon_key', 'sort_order', 'active'
];

const NET_WORTH_SNAPSHOT_HEADERS = [
  'id', 'ym', 'date', 'account_name', 'kind', 'balance_hkd',
  'note', 'updated_at', 'currency', 'amount_orig', 'fx_rate', 'source'
];

const DEFAULT_ACCOUNTS_ = [
  { id: 'acc_hsbc_red', name: 'HSBC Red', type: 'credit_card', aliases: 'HSBC Red,HSBC Red Card,Apple Pay (HSBC Red)', last4: '', statement_day: 0, due_day: 0, monthly_target_hkd: 5000, color: '#EF4444', active: true },
  { id: 'acc_hsbc_everymile', name: 'HSBC EveryMile', type: 'credit_card', aliases: 'HSBC EveryMile,HSBC EveryMile Card,HSBC Visa,Apple Pay (HSBC EveryMile),Apple Pay (HSBC Visa)', last4: '', statement_day: 0, due_day: 0, monthly_target_hkd: 5000, color: '#0EA5E9', active: true },
  { id: 'acc_aeon', name: 'AEON Visa Credit Card', type: 'credit_card', aliases: 'AEON,AEON Visa,AEON Visa Credit Card', last4: '', statement_day: 20, due_day: 10, monthly_target_hkd: 3000, color: '#A855F7', active: true },
  { id: 'acc_dbs', name: 'DBS 信用卡', type: 'credit_card', aliases: 'DBS,DBS 信用卡,DBS信用卡,DBS Live Fresh,Apple Pay (DBS)', last4: '', statement_day: 25, due_day: 15, monthly_target_hkd: 3000, color: '#F59E0B', active: true },
  { id: 'acc_octopus', name: '八達通', type: 'wallet', aliases: '八達通,Octopus,Apple Wallet 八達通,Mobile Octopus', last4: '', statement_day: 0, due_day: 0, monthly_target_hkd: 1500, color: '#F97316', active: true },
  { id: 'acc_payme', name: 'PayMe', type: 'wallet', aliases: 'PayMe,payme', last4: '', statement_day: 0, due_day: 0, monthly_target_hkd: 2000, color: '#E11D48', active: true },
  { id: 'acc_cash', name: '現金', type: 'cash', aliases: '現金,Cash', last4: '', statement_day: 0, due_day: 0, monthly_target_hkd: 1000, color: '#10B981', active: true }
];

const DEFAULT_CATEGORIES_ = [
  { id: '餐飲', label: '餐飲', color: '#F59E0B', icon_key: 'utensils', sort_order: 1, active: true },
  { id: '交通', label: '交通', color: '#38BDF8', icon_key: 'train', sort_order: 2, active: true },
  { id: '購物', label: '購物', color: '#EC4899', icon_key: 'bag', sort_order: 3, active: true },
  { id: '日用品', label: '日用品', color: '#14B8A6', icon_key: 'cart', sort_order: 4, active: true },
  { id: '娛樂社交', label: '娛樂社交', color: '#A855F7', icon_key: 'sparkles', sort_order: 5, active: true },
  { id: '訂閱服務', label: '訂閱服務', color: '#6366F1', icon_key: 'monitor', sort_order: 6, active: true },
  { id: '居住水電', label: '居住水電', color: '#F97316', icon_key: 'home', sort_order: 7, active: true },
  { id: '醫療健康', label: '醫療健康', color: '#EF4444', icon_key: 'heart', sort_order: 8, active: true },
  { id: '旅行', label: '旅行', color: '#06B6D4', icon_key: 'plane', sort_order: 9, active: true },
  { id: '其他', label: '其他', color: '#94A3B8', icon_key: 'dots', sort_order: 10, active: true }
];

/* ==== BEGIN SHARED CORE — generated by scripts/sync-shared.mjs from assets/js/shared-core.js. DO NOT EDIT HERE. ==== */
const SharedCore = (function () {
'use strict';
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
const FALLBACK_FX_RATES = {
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

const SUPPORTED_CURRENCY_CODES = Object.keys(FALLBACK_FX_RATES);

// RMB is accepted as an alias of CNY when parsing notification text.
const CURRENCY_TOKEN_PATTERN = SUPPORTED_CURRENCY_CODES.concat(['RMB']).join('|');
const CURRENCY_AMOUNT_RE = new RegExp('(' + CURRENCY_TOKEN_PATTERN + ')\\s*([\\d,]+(?:\\.\\d{1,2})?)', 'i');
const DOLLAR_AMOUNT_RE = /(?:HK\$|港幣|港元|\$)\s*([\d,]+(?:\.\d{1,2})?)/i;
const AMOUNT_ONLY_RE = new RegExp(
  '^[+\\-]?\\s*(?:HK\\$|港幣|港元|\\$|' + CURRENCY_TOKEN_PATTERN + ')?\\s*[\\d,]+(?:\\.\\d{1,2})?(?:\\s*(?:港幣|港元|' + CURRENCY_TOKEN_PATTERN + '))?$',
  'i'
);

/** Parse a loose amount value ("1,234.50", "-$12", 42) into a positive number. */
function parseAmountValue(val) {
  if (typeof val === 'number') return Math.abs(val);
  const cleaned = String(val || '').replace(/[^0-9.-]/g, '');
  return Math.abs(parseFloat(cleaned) || 0);
}

/** Extract the first currency + amount pair from free text. Returns null if none. */
function extractCurrencyAmount(str) {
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
function isAmountOnlyText(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  return AMOUNT_ONLY_RE.test(s);
}

/* ==================== Merchant Guards ==================== */

function isGenericOctopusMerchant(merchant) {
  const s = String(merchant || '').trim();
  if (!s) return true;
  // Tolerate an amount prefix/suffix, e.g. Octopus notification line "HK$25.00 Purchase".
  const amt = '(?:(?:HK\\$|HKD|\\$)\\s*[\\d,]+(?:\\.\\d{1,2})?)';
  return new RegExp('^(?:' + amt + '\\s*)?(?:purchase|payment|消費|付款|octopus|八達通|paid\\s+with\\s+octopus|apple\\s+wallet\\s*八達通|八達通消費(?:（待補金額）|\\(待補金額\\))?)(?:\\s*' + amt + ')?$', 'i').test(s);
}

function isGenericPlaceholderMerchant(merchant) {
  const s = String(merchant || '').trim();
  if (!s) return true;
  if (isGenericOctopusMerchant(s)) return true;
  return /^(apple\s+pay\s*消費|未知商戶|手動記帳|hsbc\s*信用卡消費)$/i.test(s);
}

/** Merchants too generic to tell two purchases apart (bank/wallet labels, placeholders). */
function isGenericDedupMerchant(merchant) {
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
function isOctopusJourneyInProgressText(text) {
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
function isOctopusAccessTapText(text) {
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
function isOctopusNonTransactionStateText(text) {
  return isOctopusJourneyInProgressText(text) || isOctopusAccessTapText(text);
}

/**
 * Plan the approved one-time cleanup for the 2026-12-16 Octopus entry-tap
 * incident. Scope is deliberately exact: active expense, incident date,
 * journey-in-progress merchant/raw, Octopus source/payment, HK$92.40.
 */
function planOctopusJourneyEntryCleanup(transactions, options) {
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
function planOctopusAccessTapCleanup(transactions, options) {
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
function planOctopusExitBalanceCorrection(transactions, options) {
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
function merchantTokens(merchant) {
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
function merchantsLikelySame(a, b) {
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
function stripEmailBoilerplate(raw) {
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
function formatEmailMerchantRaw(merchant, subject, cleanBody) {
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
function matchMerchantRule(merchant, rawText, rules) {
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
function isPaymeThirdPartyExpense(tx) {
  if (!tx) return false;
  if (tx.payme_third_party_expense === true) return true;
  return tx.source === 'payme' && tx.type === 'expense';
}

/**
 * Keep a PayMe third-party payment as an expense even if a merchant rule or
 * Gemini suggests transfer/investment/income. The classifier may still pick
 * a valid expense category and normalized merchant.
 */
function resolvePaymeExpenseClassification(incoming, candidate, statusHint) {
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
function planPaymeChineseReprocess(transactions, candidates) {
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
function findDuplicateTransaction(incoming, existingList, options) {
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
function parseLoanSplit(txOrJson) {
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

function formatLoanSplitJson(split) {
  var parsed = parseLoanSplit(split);
  if (!parsed) return '';
  return JSON.stringify(parsed);
}

/** Personal net amount of a row (loan interest if loan_split_json, else my_share_hkd, or amount_hkd - recovered_hkd). */
function personalNetHkd(t) {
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
function spendContributionHkd(t) {
  if (!t || isDeletedTransaction(t)) return 0;
  if (t.type === 'expense') return personalNetHkd(t);
  if (t.type === 'refund') return -personalNetHkd(t);
  return 0;
}

/**
 * Refund-aware net spend for a month (optionally one category).
 * Returns { total, byCategory } with totals clamped at >= 0 and rounded to cents.
 */
function summarizeNetSpend(transactions, yearMonth, category) {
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

function parseLinkedAllocations(linkedStr) {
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

function formatLinkedAllocations(allocations) {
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

function parseTagsList(tagsInput) {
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

function normalizeTagsString(tagsInput) {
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

function getStatementCycleWindow(statementDay, referenceDateStr) {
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

function parseAccountLast4List(raw) {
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

function normalizeAccountLast4(raw) {
  return parseAccountLast4List(raw).join(', ');
}

function firstCardLast4_(raw) {
  const list = parseAccountLast4List(raw);
  return list.length ? list[0] : '';
}

function extractCardLast4(text) {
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

function isGenericCardPaymentMethod(paymentMethod) {
  const pm = String(paymentMethod || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!pm) return true;
  if (/^(?:hsbc|hsbc\s*[滙匯]豐|[滙匯]豐|hsbc\s*信用卡|hsbc\s*credit\s*card|hsbc_card|hsbc\s*card|apple\s*pay|apple\s*pay\s*\(\s*hsbc(?:\s*visa|\s*master(?:card)?|\s*[滙匯]豐)?\s*\)|credit\s*card|信用卡|card)$/.test(pm)) {
    return true;
  }
  if (/^hsbc\s*\(\s*[*＊]\s*\d{4}\s*\)$/.test(pm)) return true;
  return false;
}

function matchAccountForTx(tx, accounts) {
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

function resolvePaymentMethodDisplay(tx, accounts, fallbackLabel) {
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

function computePendingSplitHkd(tx) {
  if (!tx) return 0;
  if (parseLoanSplit(tx)) return 0;
  const expected = Math.max(0, Number(tx.split_expected_hkd) || 0);
  const recovered = Math.max(0, Number(tx.recovered_hkd) || 0);
  return Math.round(Math.max(0, expected - recovered) * 100) / 100;
}

function normalizeOcrDraft(raw, activeCategories) {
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

function normalizeTaxReserveConfig(raw) {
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
function evaluateSimpleMath(raw) {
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

function isDeletedTransaction(tx) {
  return Boolean(tx && String(tx.deleted_at || '').trim());
}

function activeTransactions(transactions) {
  return (Array.isArray(transactions) ? transactions : []).filter(function (tx) {
    return tx && !isDeletedTransaction(tx);
  });
}

function isTrashPurgeEligible(tx, now, retentionDays) {
  if (!isDeletedTransaction(tx)) return false;
  var deletedMs = new Date(tx.deleted_at).getTime();
  var nowMs = now ? new Date(now).getTime() : Date.now();
  var days = retentionDays === undefined || retentionDays === null ? 30 : Number(retentionDays);
  if (isNaN(deletedMs) || isNaN(nowMs) || !(days >= 0)) return false;
  return nowMs - deletedMs >= days * 86400000;
}

function formatClassificationMeta(tx) {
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

function buildAuditDiff(before, after, fields) {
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

function computeAutomationHealth(input) {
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

function parseCategoryAllocations(input) {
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

function normalizeCategoryAllocations(input, totalHkd, fallbackCategory) {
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

function categoryContributionBreakdown(tx) {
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

function filterTransactions(transactions, filters, context) {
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

function summarizeFilteredTransactions(transactions) {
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

function refundSummaryForTransaction(tx, transactions) {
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

function backupChecksum(value) {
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

function sanitizeBackupValue(value) {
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

function buildBackupPayload(data, options) {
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

function validateBackupPayload(payload) {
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

function planRestore(currentData, backupPayload, mode) {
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

function parseCsvText(text) {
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

function detectCsvMapping(headers) {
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

function planCsvImport(records, mapping, existingTransactions, options) {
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

function normalizeRecurringYearMonth(value) {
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

function maxRecurringYearMonth(a, b) {
  var left = normalizeRecurringYearMonth(a);
  var right = normalizeRecurringYearMonth(b);
  if (!left) return right;
  if (!right) return left;
  return left >= right ? left : right;
}

function recurringOccurrenceDate(item, yearMonth) {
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

function recurringDefinitionSignature(item) {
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

function recurringOccurrenceRef(item, yearMonth) {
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

function findRecurringOccurrenceTransaction(item, yearMonth, transactions) {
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

function isRecurringOccurrenceLogged(item, yearMonth, transactions) {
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

function mergeRecurringDefinitions(currentList, incomingList) {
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

function planRecurringDailyRun(recurringList, transactions, referenceDate) {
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
function planDuplicateRecurringCleanup(recurringList, transactions, options) {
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

function computeBudgetPace(transactions, budgets, referenceDate) {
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

function computeCashFlowForecast(input) {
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

function generateStatementCycles(accounts, existingStatements, transactions, referenceDate) {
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

function computeStatementSummary(statement, transactions, accounts, referenceDate) {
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

function computeMonthCloseChecklist(input) {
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

function detectRecurringCandidates(transactions, recurringList, options) {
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

function detectSubscriptionPriceChanges(transactions, recurringList, options) {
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

function findUnconfiguredCardPaymentMethods(transactions, accounts, options) {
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

const BALANCE_SHEET_GROUPS = [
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

function normalizeBalanceSheetKind(kind) {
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

function isLiabilityKind(kind) {
  var k = normalizeBalanceSheetKind(kind);
  return k === 'credit_card' || k === 'loan';
}

function clampAllocPct_(val) {
  var num = Number(val);
  if (!isFinite(num) || num <= 0) return 0;
  return Math.min(100, Math.round(num * 10) / 10);
}

function normalizeLoanProfile(raw, idx) {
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

function normalizeBalanceSheetConfig(raw) {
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

function extractGoogleSheetId(input) {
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

function parseIbkrSheetData(dashboardRows, monthlyRows, baselineRows, syncedAt) {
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

function computeNetWorthSeries(snapshots, fxRates) {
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

function computeBalanceSheet(options) {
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

function computeLoanInstallmentSplit(remainingPrincipalHkd, annualRatePct, monthlyPaymentHkd) {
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

function loanRepaymentRef(loanId, yearMonth) {
  var id = String(loanId || '').trim();
  var ym = normalizeRecurringYearMonth(yearMonth);
  if (!id || !ym) return '';
  return 'loan:' + id + ':' + ym;
}

function pad2_(n) {
  var num = Math.max(0, Math.floor(Number(n) || 0));
  return num < 10 ? ('0' + num) : String(num);
}

function planLoanRepaymentDailyRun(loans, transactions, referenceDate) {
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

function computeSpendingCalendarMonth(transactions, yearMonth) {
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

function computeFinancialWeather(options) {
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

  return {
    FALLBACK_FX_RATES: FALLBACK_FX_RATES,
    SUPPORTED_CURRENCY_CODES: SUPPORTED_CURRENCY_CODES,
    parseAmountValue: parseAmountValue,
    extractCurrencyAmount: extractCurrencyAmount,
    isAmountOnlyText: isAmountOnlyText,
    isGenericOctopusMerchant: isGenericOctopusMerchant,
    isGenericPlaceholderMerchant: isGenericPlaceholderMerchant,
    isGenericDedupMerchant: isGenericDedupMerchant,
    isOctopusJourneyInProgressText: isOctopusJourneyInProgressText,
    isOctopusAccessTapText: isOctopusAccessTapText,
    isOctopusNonTransactionStateText: isOctopusNonTransactionStateText,
    planOctopusJourneyEntryCleanup: planOctopusJourneyEntryCleanup,
    planOctopusAccessTapCleanup: planOctopusAccessTapCleanup,
    planOctopusExitBalanceCorrection: planOctopusExitBalanceCorrection,
    merchantTokens: merchantTokens,
    merchantsLikelySame: merchantsLikelySame,
    stripEmailBoilerplate: stripEmailBoilerplate,
    formatEmailMerchantRaw: formatEmailMerchantRaw,
    matchMerchantRule: matchMerchantRule,
    isPaymeThirdPartyExpense: isPaymeThirdPartyExpense,
    resolvePaymeExpenseClassification: resolvePaymeExpenseClassification,
    planPaymeChineseReprocess: planPaymeChineseReprocess,
    findDuplicateTransaction: findDuplicateTransaction,
    parseLoanSplit: parseLoanSplit,
    formatLoanSplitJson: formatLoanSplitJson,
    personalNetHkd: personalNetHkd,
    spendContributionHkd: spendContributionHkd,
    summarizeNetSpend: summarizeNetSpend,
    parseLinkedAllocations: parseLinkedAllocations,
    formatLinkedAllocations: formatLinkedAllocations,
    parseTagsList: parseTagsList,
    normalizeTagsString: normalizeTagsString,
    getStatementCycleWindow: getStatementCycleWindow,
    parseAccountLast4List: parseAccountLast4List,
    normalizeAccountLast4: normalizeAccountLast4,
    extractCardLast4: extractCardLast4,
    isGenericCardPaymentMethod: isGenericCardPaymentMethod,
    matchAccountForTx: matchAccountForTx,
    resolvePaymentMethodDisplay: resolvePaymentMethodDisplay,
    computePendingSplitHkd: computePendingSplitHkd,
    normalizeOcrDraft: normalizeOcrDraft,
    normalizeTaxReserveConfig: normalizeTaxReserveConfig,
    evaluateSimpleMath: evaluateSimpleMath,
    isDeletedTransaction: isDeletedTransaction,
    activeTransactions: activeTransactions,
    isTrashPurgeEligible: isTrashPurgeEligible,
    formatClassificationMeta: formatClassificationMeta,
    buildAuditDiff: buildAuditDiff,
    computeAutomationHealth: computeAutomationHealth,
    parseCategoryAllocations: parseCategoryAllocations,
    normalizeCategoryAllocations: normalizeCategoryAllocations,
    categoryContributionBreakdown: categoryContributionBreakdown,
    filterTransactions: filterTransactions,
    summarizeFilteredTransactions: summarizeFilteredTransactions,
    refundSummaryForTransaction: refundSummaryForTransaction,
    backupChecksum: backupChecksum,
    sanitizeBackupValue: sanitizeBackupValue,
    buildBackupPayload: buildBackupPayload,
    validateBackupPayload: validateBackupPayload,
    planRestore: planRestore,
    parseCsvText: parseCsvText,
    detectCsvMapping: detectCsvMapping,
    planCsvImport: planCsvImport,
    normalizeRecurringYearMonth: normalizeRecurringYearMonth,
    maxRecurringYearMonth: maxRecurringYearMonth,
    recurringOccurrenceDate: recurringOccurrenceDate,
    recurringDefinitionSignature: recurringDefinitionSignature,
    recurringOccurrenceRef: recurringOccurrenceRef,
    findRecurringOccurrenceTransaction: findRecurringOccurrenceTransaction,
    isRecurringOccurrenceLogged: isRecurringOccurrenceLogged,
    mergeRecurringDefinitions: mergeRecurringDefinitions,
    planRecurringDailyRun: planRecurringDailyRun,
    planDuplicateRecurringCleanup: planDuplicateRecurringCleanup,
    computeBudgetPace: computeBudgetPace,
    computeCashFlowForecast: computeCashFlowForecast,
    generateStatementCycles: generateStatementCycles,
    computeStatementSummary: computeStatementSummary,
    computeMonthCloseChecklist: computeMonthCloseChecklist,
    detectRecurringCandidates: detectRecurringCandidates,
    detectSubscriptionPriceChanges: detectSubscriptionPriceChanges,
    findUnconfiguredCardPaymentMethods: findUnconfiguredCardPaymentMethods,
    BALANCE_SHEET_GROUPS: BALANCE_SHEET_GROUPS,
    normalizeBalanceSheetKind: normalizeBalanceSheetKind,
    isLiabilityKind: isLiabilityKind,
    normalizeLoanProfile: normalizeLoanProfile,
    normalizeBalanceSheetConfig: normalizeBalanceSheetConfig,
    extractGoogleSheetId: extractGoogleSheetId,
    parseIbkrSheetData: parseIbkrSheetData,
    computeNetWorthSeries: computeNetWorthSeries,
    computeBalanceSheet: computeBalanceSheet,
    computeLoanInstallmentSplit: computeLoanInstallmentSplit,
    loanRepaymentRef: loanRepaymentRef,
    planLoanRepaymentDailyRun: planLoanRepaymentDailyRun,
    computeSpendingCalendarMonth: computeSpendingCalendarMonth,
    computeFinancialWeather: computeFinancialWeather
  };
})();
/* ==== END SHARED CORE ==== */

/* ==================== Setup & Triggers ==================== */

function setupSpreadsheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const txSheet = ensureSheet_(ss, SHEETS.TX, TX_REQUIRED_HEADERS, '#0F172A');
  ensureColumns_(txSheet, TX_REQUIRED_HEADERS, '#0F172A');
  ensureSheet_(ss, SHEETS.AUTOMATION_EVENTS, AUTOMATION_EVENT_HEADERS, '#155E75');
  ensureColumns_(ss.getSheetByName(SHEETS.AUTOMATION_EVENTS), AUTOMATION_EVENT_HEADERS, '#155E75');
  ensureSheet_(ss, SHEETS.AUDIT_LOG, AUDIT_LOG_HEADERS, '#713F12');
  ensureColumns_(ss.getSheetByName(SHEETS.AUDIT_LOG), AUDIT_LOG_HEADERS, '#713F12');
  ensureSheet_(ss, SHEETS.STATEMENTS, STATEMENT_HEADERS, '#7C3AED');
  ensureColumns_(ss.getSheetByName(SHEETS.STATEMENTS), STATEMENT_HEADERS, '#7C3AED');

  const ruleHeaders = [
    'id', 'pattern', 'match_type', 'category', 'type', 'normalized_name', 'hit_count', 'updated_at'
  ];
  const ruleSheet = ensureSheet_(ss, SHEETS.RULES, ruleHeaders, '#1E1B4B');
  if (ruleSheet.getLastRow() <= 1) {
    const now = new Date().toISOString();
    const starterRules = [
      ['MTR', 'contains', '交通', 'expense', '港鐵 MTR'],
      ['KMB', 'contains', '交通', 'expense', '九巴 KMB'],
      ['CITYBUS', 'contains', '交通', 'expense', '城巴 Citybus'],
      ['LONG WIN', 'contains', '交通', 'expense', '龍運巴士'],
      ['UBER', 'contains', '交通', 'expense', 'Uber'],
      ['TAXI', 'contains', '交通', 'expense', '的士'],
      ['7-ELEVEN', 'contains', '日用品', 'expense', '7-Eleven'],
      ['CIRCLE K', 'contains', '日用品', 'expense', 'Circle K'],
      ['WELLCOME', 'contains', '日用品', 'expense', '惠康 Wellcome'],
      ['PARKNSHOP', 'contains', '日用品', 'expense', '百佳 PARKnSHOP'],
      ['MARKET PLACE', 'contains', '日用品', 'expense', 'Market Place'],
      ['DON DON DONKI', 'contains', '日用品', 'expense', 'DON DON DONKI'],
      ['HKTVMALL', 'contains', '購物', 'expense', 'HKTVmall'],
      ['UNIQLO', 'contains', '購物', 'expense', 'Uniqlo'],
      ['APPLE STORE', 'contains', '購物', 'expense', 'Apple Store'],
      ['AMAZON', 'contains', '購物', 'expense', 'Amazon'],
      ['TAOBAO', 'contains', '購物', 'expense', '淘寶 Taobao'],
      ['STARBUCKS', 'contains', '餐飲', 'expense', 'Starbucks'],
      ['PACIFIC COFFEE', 'contains', '餐飲', 'expense', 'Pacific Coffee'],
      ['CAFE DE CORAL', 'contains', '餐飲', 'expense', '大家樂'],
      ['FAIRWOOD', 'contains', '餐飲', 'expense', '大快活'],
      ['MAXIM', 'contains', '餐飲', 'expense', '美心'],
      ['TAMJAI', 'contains', '餐飲', 'expense', '譚仔三哥'],
      ['SAMGOR', 'contains', '餐飲', 'expense', '譚仔三哥'],
      ['SUSHIRO', 'contains', '餐飲', 'expense', '壽司郎 Sushiro'],
      ['MCDONALD', 'contains', '餐飲', 'expense', '麥當勞'],
      ['GENKI', 'contains', '餐飲', 'expense', '元気壽司'],
      ['DELIVEROO', 'contains', '餐飲', 'expense', 'Deliveroo'],
      ['FOODPANDA', 'contains', '餐飲', 'expense', 'foodpanda'],
      ['KEETA', 'contains', '餐飲', 'expense', 'Keeta'],
      ['NETFLIX', 'contains', '訂閱服務', 'expense', 'Netflix'],
      ['SPOTIFY', 'contains', '訂閱服務', 'expense', 'Spotify'],
      ['ICLOUD', 'contains', '訂閱服務', 'expense', 'Apple iCloud+'],
      ['APPLE.COM/BILL', 'contains', '訂閱服務', 'expense', 'Apple 訂閱'],
      ['OPENAI', 'contains', '訂閱服務', 'expense', 'OpenAI ChatGPT'],
      ['YOUTUBE', 'contains', '訂閱服務', 'expense', 'YouTube Premium'],
      ['MCL', 'contains', '娛樂社交', 'expense', 'MCL Cinema'],
      ['BROADWAY', 'contains', '娛樂社交', 'expense', '百老匯戲院'],
      ['OCTOPUS ADD VALUE', 'contains', '內部轉帳', 'transfer', '八達通增值'],
      ['八達通增值', 'contains', '內部轉帳', 'transfer', '八達通增值'],
      ['PAYME TOP', 'contains', '內部轉帳', 'transfer', 'PayMe 增值'],
      ['PAYME FROM HSBC', 'contains', '內部轉帳', 'transfer', 'PayMe 增值'],
      ['CARD PAYMENT', 'contains', '內部轉帳', 'transfer', '信用卡還款'],
      ['FOOD PANDA', 'contains', '餐飲', 'expense', 'foodpanda'],
      ['SUICA', 'contains', '交通', 'expense', 'Suica Charge']
    ];
    const rows = starterRules.map((r, idx) => [
      'rule_' + (idx + 1), r[0], r[1], r[2], r[3], r[4], 0, now
    ]);
    ruleSheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  }

  const budgetHeaders = ['category', 'monthly_limit_hkd', 'alert_threshold_pct'];
  const budgetSheet = ensureSheet_(ss, SHEETS.BUDGETS, budgetHeaders, '#064E3B');
  if (budgetSheet.getLastRow() <= 1) {
    const defaults = [
      ['餐飲', 4500, 80],
      ['交通', 1200, 80],
      ['購物', 2500, 80],
      ['日用品', 1800, 80],
      ['娛樂社交', 1500, 80],
      ['訂閱服務', 800, 80],
      ['居住水電', 9500, 90],
      ['醫療健康', 1000, 80],
      ['旅行', 3000, 80],
      ['其他', 1000, 80]
    ];
    budgetSheet.getRange(2, 1, defaults.length, 3).setValues(defaults);
  }

  const recHeaders = [
    'id', 'name', 'day_of_month', 'amount', 'currency',
    'category', 'type', 'payment_method', 'active', 'last_run_ym'
  ];
  const recSheet = ensureSheet_(ss, SHEETS.RECURRING, recHeaders, '#312E81');
  recSheet.getRange('J:J').setNumberFormat('@');

  const accSheet = ensureSheet_(ss, SHEETS.ACCOUNTS, ACCOUNT_HEADERS, '#0F766E');
  if (accSheet.getLastRow() <= 1) {
    const accRows = DEFAULT_ACCOUNTS_.map(function (a) {
      return ACCOUNT_HEADERS.map(function (h) { return a[h]; });
    });
    accSheet.getRange(2, 1, accRows.length, ACCOUNT_HEADERS.length).setValues(accRows);
  }

  const catSheet = ensureSheet_(ss, SHEETS.CATEGORIES, CATEGORY_HEADERS, '#7C2D12');
  if (catSheet.getLastRow() <= 1) {
    const catRows = DEFAULT_CATEGORIES_.map(function (c) {
      return CATEGORY_HEADERS.map(function (h) { return c[h]; });
    });
    catSheet.getRange(2, 1, catRows.length, CATEGORY_HEADERS.length).setValues(catRows);
  }

  const setHeaders = ['key', 'value'];
  const setSheet = ensureSheet_(ss, SHEETS.SETTINGS, setHeaders, '#1E293B');
  if (setSheet.getLastRow() <= 1) {
    setSheet.getRange(2, 1, 4, 2).setValues([
      ['last_gmail_sync', ''],
      ['currency_base', 'HKD'],
      ['default_trip_tag', ''],
      ['tax_reserve_json', '{"mode":"none","value":0}']
    ]);
  }
}

function ensureSheet_(ss, name, headers, headerBg) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    const hdrRange = sheet.getRange(1, 1, 1, headers.length);
    if (hdrRange.setBackground) {
      hdrRange.setBackground(headerBg).setFontColor('#F8FAFC').setFontWeight('bold');
    }
    if (sheet.setFrozenRows) sheet.setFrozenRows(1);
  }
  return sheet;
}

function ensureColumns_(sheet, requiredHeaders, headerBg) {
  if (!sheet || !Array.isArray(requiredHeaders) || !requiredHeaders.length) return [];
  if (sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
    sheet.appendRow(requiredHeaders);
    const fullHdr = sheet.getRange(1, 1, 1, requiredHeaders.length);
    if (fullHdr.setBackground) {
      fullHdr.setBackground(headerBg || '#0F172A').setFontColor('#F8FAFC').setFontWeight('bold');
    }
    if (sheet.setFrozenRows) sheet.setFrozenRows(1);
    return requiredHeaders.slice();
  }
  const colCount = sheet.getLastColumn();
  const existing = sheet.getRange(1, 1, 1, colCount).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
  const missing = [];
  for (let i = 0; i < requiredHeaders.length; i++) {
    if (existing.indexOf(requiredHeaders[i]) === -1) {
      missing.push(requiredHeaders[i]);
    }
  }
  if (missing.length > 0) {
    const startCol = existing.length + 1;
    const rng = sheet.getRange(1, startCol, 1, missing.length);
    rng.setValues([missing]);
    if (rng.setBackground) {
      rng.setBackground(headerBg || '#0F172A').setFontColor('#F8FAFC').setFontWeight('bold');
    }
  }
  return existing.concat(missing);
}

/* ==================== Milestone 6.1 Trust Foundation ==================== */

let TRUST_FOUNDATION_READY_ = false;
let TELEGRAM_EVENT_CONTEXT_ = '';
let SCRIPT_LOCK_DEPTH_ = 0;

function withScriptLock_(fn, timeoutMs) {
  if (SCRIPT_LOCK_DEPTH_ > 0) return fn();
  const lock = LockService.getScriptLock();
  lock.waitLock(timeoutMs || 20000);
  SCRIPT_LOCK_DEPTH_ += 1;
  try {
    return fn();
  } finally {
    SCRIPT_LOCK_DEPTH_ -= 1;
    if (SCRIPT_LOCK_DEPTH_ === 0) lock.releaseLock();
  }
}

function tryWithScriptLock_(fn, timeoutMs) {
  if (SCRIPT_LOCK_DEPTH_ > 0) return { acquired: true, result: fn() };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(timeoutMs || 5000)) return { acquired: false, result: null };
  SCRIPT_LOCK_DEPTH_ += 1;
  try {
    return { acquired: true, result: fn() };
  } finally {
    SCRIPT_LOCK_DEPTH_ -= 1;
    if (SCRIPT_LOCK_DEPTH_ === 0) lock.releaseLock();
  }
}

const TEXT_ONLY_DATE_HEADERS_ = {
  date: true,
  ym: true,
  last_run_ym: true,
  cycle_start_date: true,
  cycle_end_date: true,
  statement_date: true,
  due_date: true
};

const NUMERIC_HEADERS_ = {
  amount_orig: true,
  fx_rate: true,
  amount_hkd: true,
  my_share_hkd: true,
  recovered_hkd: true,
  split_expected_hkd: true,
  classification_confidence: true,
  row_version: true,
  monthly_limit_hkd: true,
  alert_threshold_pct: true,
  day_of_month: true,
  amount: true,
  statement_day: true,
  due_day: true,
  monthly_target_hkd: true,
  sort_order: true,
  hit_count: true,
  added_count: true,
  merged_count: true,
  skipped_count: true,
  duration_ms: true,
  statement_total_hkd: true,
  recorded_total_hkd: true,
  difference_hkd: true,
  balance_hkd: true
};

function sanitizeSheetValue_(header, val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') {
    if (!NUMERIC_HEADERS_[header] && /^[=+\-@\t\r]/.test(val)) {
      return "'" + val;
    }
    return val;
  }
  return val;
}

function applyTextFormatsForColumns_(sheet, startRow, numRows, headers) {
  if (!sheet || !Array.isArray(headers) || numRows <= 0 || startRow < 1) return;
  for (let c = 0; c < headers.length; c++) {
    if (TEXT_ONLY_DATE_HEADERS_[headers[c]]) {
      sheet.getRange(startRow, c + 1, numRows, 1).setNumberFormat('@');
    }
  }
}

function redactSecrets_(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/([?&](?:key|api[_-]?key|token|access_token)=)[^&\s"'<>]+/gi, '$1***')
    .replace(/(\/bot)[0-9]+:[A-Za-z0-9_-]+/g, '$1***')
    .replace(/(token|api[_-]?key|password|pin)\s*[:=]\s*\S+/gi, '$1=***');
}

function ensureTrustFoundation_() {
  if (TRUST_FOUNDATION_READY_) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const txSheet = ensureSheet_(ss, SHEETS.TX, TX_REQUIRED_HEADERS, '#0F172A');
  ensureColumns_(txSheet, TX_REQUIRED_HEADERS, '#0F172A');
  const eventSheet = ensureSheet_(ss, SHEETS.AUTOMATION_EVENTS, AUTOMATION_EVENT_HEADERS, '#155E75');
  ensureColumns_(eventSheet, AUTOMATION_EVENT_HEADERS, '#155E75');
  const auditSheet = ensureSheet_(ss, SHEETS.AUDIT_LOG, AUDIT_LOG_HEADERS, '#713F12');
  ensureColumns_(auditSheet, AUDIT_LOG_HEADERS, '#713F12');
  const statementSheet = ensureSheet_(ss, SHEETS.STATEMENTS, STATEMENT_HEADERS, '#7C3AED');
  ensureColumns_(statementSheet, STATEMENT_HEADERS, '#7C3AED');
  const netWorthSheet = ensureSheet_(ss, SHEETS.NET_WORTH_SNAPSHOTS, NET_WORTH_SNAPSHOT_HEADERS, '#0E7490');
  ensureColumns_(netWorthSheet, NET_WORTH_SNAPSHOT_HEADERS, '#0E7490');
  const settingsSheet = ensureSheet_(ss, SHEETS.SETTINGS, ['key', 'value'], '#1E293B');
  ensureColumns_(settingsSheet, ['key', 'value'], '#1E293B');
  TRUST_FOUNDATION_READY_ = true;
}

function nowHkt_() {
  return formatTimestampHkt_(new Date());
}

function addDaysHkt_(dateObj, days) {
  return formatTimestampHkt_(new Date(dateObj.getTime() + days * 86400000));
}

function hashSourceRef_(sourceRef) {
  const raw = String(sourceRef || '').trim();
  if (!raw) return '';
  try {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
    return bytes.map(function (b) {
      const v = b < 0 ? b + 256 : b;
      return ('0' + v.toString(16)).slice(-2);
    }).join('').slice(0, 32);
  } catch (e) {
    let h1 = 2166136261;
    let h2 = 5381;
    for (let i = 0; i < raw.length; i++) {
      h1 ^= raw.charCodeAt(i);
      h1 = Math.imul(h1, 16777619);
      h2 = ((h2 << 5) + h2 + raw.charCodeAt(i)) | 0;
    }
    return ('00000000' + (h1 >>> 0).toString(16)).slice(-8) + ('00000000' + (h2 >>> 0).toString(16)).slice(-8);
  }
}

function sanitizeAutomationDetails_(details) {
  const input = details && typeof details === 'object' ? details : {};
  const allowed = [
    'message', 'reason', 'stage', 'parser', 'kind', 'action', 'category',
    'confidence', 'added', 'merged', 'skipped', 'failed', 'count'
  ];
  const out = {};
  allowed.forEach(function (key) {
    if (input[key] === undefined || input[key] === null || input[key] === '') return;
    if (typeof input[key] === 'number' || typeof input[key] === 'boolean') {
      out[key] = input[key];
    } else {
      out[key] = redactSecrets_(input[key]).slice(0, 200);
    }
  });
  return out;
}

function recordAutomationEvent_(event) {
  try {
    ensureTrustFoundation_();
    const opts = event || {};
    const row = {
      id: 'evt_' + Utilities.getUuid().slice(0, 12),
      occurred_at: opts.occurred_at || nowHkt_(),
      source: String(opts.source || 'unknown').slice(0, 60),
      event_type: String(opts.event_type || 'received').slice(0, 60),
      status: String(opts.status || 'success').slice(0, 30),
      tx_id: String(opts.tx_id || '').slice(0, 80),
      source_ref_hash: hashSourceRef_(opts.source_ref || ''),
      added_count: Number(opts.added_count) || 0,
      merged_count: Number(opts.merged_count) || 0,
      skipped_count: Number(opts.skipped_count) || 0,
      duration_ms: Math.max(0, Math.round(Number(opts.duration_ms) || 0)),
      error_code: redactSecrets_(opts.error_code || '').slice(0, 200),
      details_json: JSON.stringify(sanitizeAutomationDetails_(opts.details || {}))
    };
    appendObject_(SHEETS.AUTOMATION_EVENTS, row);
    invalidateBootstrapCache_();
    return row;
  } catch (err) {
    try { console.error('Automation event logging failed:', redactSecrets_(err && err.message)); } catch (e) {}
    return null;
  }
}

function pruneAutomationEvents_(maxRows) {
  const limit = Math.max(50, Math.min(2000, Number(maxRows) || 500));
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.AUTOMATION_EVENTS);
    if (!sheet) return { pruned: 0, remaining: 0 };
    const lastRow = sheet.getLastRow();
    const dataRows = Math.max(0, lastRow - 1);
    if (dataRows <= limit) return { pruned: 0, remaining: dataRows };
    const excess = dataRows - limit;
    sheet.deleteRows(2, excess);
    return { pruned: excess, remaining: limit };
  }, 15000);
}

function readRecentObjects_(sheetName, limit) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const maxRows = Math.max(1, Math.min(2000, Number(limit) || 200));
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  const startRow = Math.max(2, lastRow - maxRows + 1);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const values = sheet.getRange(startRow, 1, lastRow - startRow + 1, lastCol).getValues();
  const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
  const out = [];
  values.forEach(function (row) {
    const obj = {};
    let hasAny = false;
    headers.forEach(function (header, idx) {
      if (row[idx] !== '' && row[idx] !== null && row[idx] !== undefined) hasAny = true;
      obj[header] = normalizeSheetCell_(header, row[idx], ssTz);
    });
    if (hasAny) out.push(obj);
  });
  return out;
}

function normalizeTransactionForOutput_(tx) {
  if (!tx) return tx;
  const out = Object.assign({}, tx);
  out.deleted_at = String(out.deleted_at || '');
  out.deleted_by = String(out.deleted_by || '');
  out.classification_source = String(out.classification_source || '');
  out.classification_confidence = out.classification_confidence === '' || out.classification_confidence === undefined || out.classification_confidence === null
    ? ''
    : Number(out.classification_confidence);
  out.classification_reason = String(out.classification_reason || '');
  out.created_at = String(out.created_at || '');
  out.updated_at = String(out.updated_at || '');
  out.row_version = Math.max(1, Number(out.row_version) || 1);
  out.merged_into_id = String(out.merged_into_id || '');
  out.refund_of_tx_id = String(out.refund_of_tx_id || '');
  out.category_allocations_json = String(out.category_allocations_json || '');
  out.attachment_refs_json = String(out.attachment_refs_json || '');
  out.client_mutation_id = String(out.client_mutation_id || '');
  out.card_last4 = SharedCore.normalizeAccountLast4(out.card_last4 || '');
  out.loan_split_json = String(out.loan_split_json || '');
  return out;
}

function touchTransactionMetadata_(before, after, nowValue) {
  const now = nowValue || nowHkt_();
  after.created_at = String((before && before.created_at) || after.created_at || (before && before.timestamp) || after.timestamp || now);
  after.updated_at = now;
  after.row_version = Math.max(1, Number(before && before.row_version) || 1) + 1;
  return after;
}

function makeActionGroupId_() {
  return 'act_' + Utilities.getUuid().slice(0, 12);
}

function makeUndoPayload_(actionGroupId, action, label, expiresAt) {
  if (!actionGroupId) return null;
  return {
    actionGroupId: actionGroupId,
    action: action || '',
    label: label || '復原',
    expiresAt: expiresAt || addDaysHkt_(new Date(), 30)
  };
}

function appendAuditRows_(rows) {
  if (!rows || !rows.length) return [];
  ensureTrustFoundation_();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.AUDIT_LOG);
  const headers = ensureColumns_(sheet, AUDIT_LOG_HEADERS, '#713F12');
  const values = rows.map(function (row) {
    return headers.map(function (header) { return sanitizeSheetValue_(header, row[header]); });
  });
  sheet.getRange(sheet.getLastRow() + 1, 1, values.length, headers.length).setValues(values);
  return rows;
}

function recordAuditEntries_(entries) {
  try {
    const list = Array.isArray(entries) ? entries : [];
    if (!list.length) return [];
    const now = new Date();
    const occurredAt = formatTimestampHkt_(now);
    const rows = list.map(function (entry) {
      const before = entry.before || {};
      const after = entry.after || {};
      const diff = entry.diff || SharedCore.buildAuditDiff(before, after);
      return {
        id: 'aud_' + Utilities.getUuid().slice(0, 12),
        occurred_at: occurredAt,
        actor: String(entry.actor || 'user').slice(0, 60),
        action: String(entry.action || 'update_transaction').slice(0, 80),
        entity_type: String(entry.entity_type || 'transaction').slice(0, 60),
        entity_id: String(entry.entity_id || '').slice(0, 100),
        action_group_id: String(entry.action_group_id || '').slice(0, 100),
        before_json: JSON.stringify(diff.before || {}),
        after_json: JSON.stringify(diff.after || {}),
        undo_expires_at: entry.undo_expires_at || addDaysHkt_(now, 30),
        reverted_at: '',
        details_json: JSON.stringify(sanitizeAutomationDetails_(entry.details || {}))
      };
    }).filter(function (row) {
      return row.before_json !== '{}' || row.after_json !== '{}' || row.action === 'purge_transaction';
    });
    return appendAuditRows_(rows);
  } catch (err) {
    try { console.error('Audit log writing failed:', err.message); } catch (e) {}
    return [];
  }
}

function auditTransactionPairs_(pairs, options) {
  const opts = options || {};
  const groupId = opts.actionGroupId || makeActionGroupId_();
  const expiresAt = opts.undoExpiresAt || addDaysHkt_(new Date(), 30);
  const entries = (pairs || []).map(function (pair) {
    return {
      actor: opts.actor || 'user',
      action: opts.action || 'update_transaction',
      entity_type: 'transaction',
      entity_id: pair.after.id || pair.before.id,
      action_group_id: groupId,
      before: pair.before,
      after: pair.after,
      undo_expires_at: expiresAt,
      details: opts.details || {}
    };
  });
  const rows = recordAuditEntries_(entries);
  return {
    actionGroupId: groupId,
    undo: rows.length ? makeUndoPayload_(groupId, opts.action, opts.label || '復原', expiresAt) : null,
    auditCount: rows.length
  };
}

function parseJsonObject_(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function readSettingsMap_() {
  const rows = readObjects_(SHEETS.SETTINGS);
  const map = {};
  for (let i = 0; i < rows.length; i++) {
    const k = String(rows[i].key || '');
    if (k) map[k] = rows[i].value;
  }
  return map;
}

function getAutomationHealthPayload_(preloaded) {
  ensureTrustFoundation_();
  const ctx = preloaded || {};
  const allTx = ctx.transactions || readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
  const events = readRecentObjects_(SHEETS.AUTOMATION_EVENTS, 1000);
  const lastGmailSync = ctx.settingsMap ? (ctx.settingsMap.last_gmail_sync || '') : getSetting_('last_gmail_sync');
  const health = SharedCore.computeAutomationHealth({
    events: events,
    transactions: allTx,
    lastGmailSync: lastGmailSync,
    now: new Date().toISOString(),
    mode: 'live'
  });
  const trashCount = allTx.filter(function (tx) { return SharedCore.isDeletedTransaction(tx); }).length;
  return { health: health, trashCount: trashCount, transactions: allTx, lastSync: lastGmailSync };
}

function getAutomationHealth_() {
  const result = getAutomationHealthPayload_();
  return {
    ok: true,
    automationHealth: result.health,
    trashCount: result.trashCount,
    lastSync: result.lastSync
  };
}


function getAccountsList_() {
  const rows = readObjects_(SHEETS.ACCOUNTS);
  if (!rows.length) {
    return DEFAULT_ACCOUNTS_.map(function (a) { return Object.assign({}, a); });
  }
  return rows.map(function (r) {
    return {
      id: String(r.id || '').trim() || ('acc_' + Utilities.getUuid().slice(0, 6)),
      name: String(r.name || '').trim(),
      type: String(r.type || 'credit_card').trim(),
      aliases: String(r.aliases || '').trim(),
      last4: SharedCore.normalizeAccountLast4(r.last4 || ''),
      statement_day: Math.min(31, Math.max(0, Number(r.statement_day) || 0)),
      due_day: Math.min(31, Math.max(0, Number(r.due_day) || 0)),
      monthly_target_hkd: Math.max(0, Number(r.monthly_target_hkd) || 0),
      color: String(r.color || '#6366F1').trim(),
      active: r.active !== false && String(r.active).toLowerCase() !== 'false'
    };
  }).filter(function (a) { return a.name; });
}

function getCategoriesList_() {
  const rows = readObjects_(SHEETS.CATEGORIES);
  if (!rows.length) {
    return DEFAULT_CATEGORIES_.map(function (c) { return Object.assign({}, c); });
  }
  return rows.map(function (r, idx) {
    const lbl = String(r.label || r.id || '').trim();
    return {
      id: String(r.id || lbl).trim(),
      label: lbl,
      color: String(r.color || '#94A3B8').trim(),
      icon_key: String(r.icon_key || 'dots').trim(),
      sort_order: Number(r.sort_order) || (idx + 1),
      active: r.active !== false && String(r.active).toLowerCase() !== 'false'
    };
  }).filter(function (c) { return c.label; })
    .sort(function (a, b) { return a.sort_order - b.sort_order; });
}

function getActiveCategoryLabels_() {
  const list = getCategoriesList_().filter(function (c) { return c.active; });
  if (!list.length) return CATEGORIES.slice();
  return list.map(function (c) { return c.label; });
}

function installTriggers() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    const fn = existing[i].getHandlerFunction();
    if (fn === 'syncHsbcPaymeEmails' || fn === 'runDailyRecurringCheck') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }
  ScriptApp.newTrigger('syncHsbcPaymeEmails').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('runDailyRecurringCheck').timeBased().everyDays(1).atHour(8).create();
}

/* ==================== Web App Endpoints ==================== */

const DOGET_ALLOWED_ACTIONS_ = { ping: true };

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || 'ping');
    if (!DOGET_ALLOWED_ACTIONS_[action]) {
      return jsonResponse_({ ok: false, error: '此操作必須使用 POST 請求' });
    }
    const tokenScope = verifyToken_(params.token, action);
    return jsonResponse_(routeAction_(action, params, tokenScope));
  } catch (err) {
    return jsonResponse_({ ok: false, error: redactSecrets_(err && err.message) });
  }
}

function sanitizeLogObject_(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Object.assign({}, obj);
  if (out.token) out.token = '***';
  if (out.botToken) out.botToken = '***';
  if (out.chatId) out.chatId = '***';
  if (out.imageBase64) out.imageBase64 = '<base64:' + String(out.imageBase64).length + '>';
  if (out.backup !== undefined) out.backup = '<redacted:backup>';
  if (out.csvText !== undefined) out.csvText = '<redacted:csv:' + String(out.csvText).length + '>';
  if (out.raw_text !== undefined) out.raw_text = '<redacted:raw_text:' + String(out.raw_text).length + '>';
  if (out.sms !== undefined) out.sms = '<redacted:sms:' + String(out.sms).length + '>';
  if (out.text !== undefined) out.text = '<redacted:text:' + String(out.text).length + '>';
  return out;
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const safePayload = (body.payload && typeof body.payload === 'object')
      ? sanitizeLogObject_(body.payload)
      : body.payload;
    const safeLog = Object.assign(sanitizeLogObject_(body), { payload: safePayload });
    console.log('doPost received:', JSON.stringify(safeLog));
    const action = body.action || 'ingest';
    const tokenScope = verifyToken_(body.token, action);
    const payload = body.payload !== undefined ? body.payload : body;
    const result = routeAction_(action, payload, tokenScope);
    console.log('doPost result:', JSON.stringify({ ok: result.ok, action: result.action, skipped: result.skipped, reason: result.reason }));
    return jsonResponse_(result);
  } catch (err) {
    const safeErr = redactSecrets_(err && err.message);
    console.error('doPost error:', safeErr);
    return jsonResponse_({ ok: false, error: safeErr });
  }
}

function verifyToken_(provided, action) {
  const props = PropertiesService.getScriptProperties();
  const expected = props.getProperty('API_TOKEN');
  if (!expected) {
    throw new Error('尚未於 Script Properties 設定 API_TOKEN');
  }
  const cleanProvided = provided ? String(provided).trim() : '';
  if (cleanProvided && cleanProvided === String(expected).trim()) {
    return 'admin';
  }
  const ingestToken = String(props.getProperty('INGEST_TOKEN') || '').trim();
  if (ingestToken && cleanProvided && cleanProvided === ingestToken) {
    if (action === 'ingest' || action === 'ping') {
      return 'ingest';
    }
    throw new Error('權限不足：此 Token 僅限自動入帳 (ingest)');
  }
  throw new Error('API Token 驗證失敗');
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

const BOOTSTRAP_CACHE_CHUNK_SIZE = 25000;
const BOOTSTRAP_CACHE_TTL = 600;
const BOOTSTRAP_VER_TTL = 21600;

function defaultBootstrapSince_() {
  const ym = Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM');
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  const totalMonths = y * 12 + (m - 1) - 12;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  return targetYear + '-' + ('0' + targetMonth).slice(-2) + '-01';
}

function getBootstrapCacheVersion_() {
  try {
    const cache = CacheService.getScriptCache();
    let ver = cache.get('boot_v');
    if (!ver) {
      ver = Utilities.getUuid().slice(0, 8) + '_' + Date.now() + '_' + Math.floor(Math.random() * 100000);
      cache.put('boot_v', ver, BOOTSTRAP_VER_TTL);
    }
    return ver;
  } catch (e) {
    return '';
  }
}

function getBootstrapCache_(cacheKey, expectedVer) {
  try {
    const cache = CacheService.getScriptCache();
    const ver = expectedVer || cache.get('boot_v');
    if (!ver) return null;
    const prefix = 'boot_m65_' + ver + '_' + cacheKey + '_';
    const count = Number(cache.get(prefix + 'n')) || 0;
    if (count <= 0 || count > 25) return null;
    const keys = [];
    for (let i = 0; i < count; i++) keys.push(prefix + i);
    const map = cache.getAll(keys);
    const parts = [];
    for (let i = 0; i < count; i++) {
      const chunk = map[prefix + i];
      if (chunk === null || chunk === undefined) return null;
      parts.push(chunk);
    }
    return JSON.parse(parts.join(''));
  } catch (e) {
    return null;
  }
}

function setBootstrapCache_(cacheKey, obj, expectedVer) {
  try {
    const cache = CacheService.getScriptCache();
    let ver = expectedVer || cache.get('boot_v');
    if (!ver) {
      ver = Utilities.getUuid().slice(0, 8) + '_' + Date.now() + '_' + Math.floor(Math.random() * 100000);
      cache.put('boot_v', ver, BOOTSTRAP_VER_TTL);
    } else if (cache.get('boot_v') !== ver) {
      // A concurrent mutation invalidated boot_v while this payload was being built; skip caching stale data.
      return;
    }
    const raw = JSON.stringify(obj);
    const chunks = [];
    for (let i = 0; i < raw.length; i += BOOTSTRAP_CACHE_CHUNK_SIZE) {
      chunks.push(raw.slice(i, i + BOOTSTRAP_CACHE_CHUNK_SIZE));
    }
    if (!chunks.length || chunks.length > 25) return;
    const prefix = 'boot_m65_' + ver + '_' + cacheKey + '_';
    const entries = {};
    for (let i = 0; i < chunks.length; i++) {
      entries[prefix + i] = chunks[i];
    }
    entries[prefix + 'n'] = String(chunks.length);
    if (cache.get('boot_v') !== ver) return;
    cache.putAll(entries, BOOTSTRAP_CACHE_TTL);
  } catch (e) {}
}

function invalidateBootstrapCache_() {
  try {
    const cache = CacheService.getScriptCache();
    const ver = Utilities.getUuid().slice(0, 8) + '_' + Date.now() + '_' + Math.floor(Math.random() * 100000);
    cache.put('boot_v', ver, BOOTSTRAP_VER_TTL);
  } catch (e) {}
}

function getTaxReserveConfig_(settingsMap) {
  const raw = settingsMap ? settingsMap.tax_reserve_json : getSetting_('tax_reserve_json');
  if (!raw) return { mode: 'none', value: 0 };
  try {
    return SharedCore.normalizeTaxReserveConfig(JSON.parse(raw));
  } catch (e) {
    return { mode: 'none', value: 0 };
  }
}

function refreshCachedAutomationHealth_(health, lastGmailSync) {
  if (!health || !Array.isArray(health.sources)) return health;
  const nowMs = Date.now();
  const gmailIso = lastGmailSync ? String(lastGmailSync) : '';
  const gmailMs = gmailIso ? new Date(gmailIso).getTime() : 0;
  const nextSources = health.sources.map(function (src) {
    if (!src || src.source !== 'gmail') return src;
    const copy = Object.assign({}, src);
    const prevSuccessMs = copy.lastSuccessAt ? new Date(copy.lastSuccessAt).getTime() : 0;
    const prevSeenMs = copy.lastSeenAt ? new Date(copy.lastSeenAt).getTime() : 0;
    const prevFailureMs = copy.lastFailureAt ? new Date(copy.lastFailureAt).getTime() : 0;
    const effectiveSuccessMs = Math.max(isNaN(prevSuccessMs) ? 0 : prevSuccessMs, isNaN(gmailMs) ? 0 : gmailMs);
    const effectiveSeenMs = Math.max(isNaN(prevSeenMs) ? 0 : prevSeenMs, effectiveSuccessMs);
    const successAgeMin = effectiveSuccessMs ? (nowMs - effectiveSuccessMs) / 60000 : Infinity;
    const failedAfterSuccess = prevFailureMs > 0 && prevFailureMs > effectiveSuccessMs;
    if (!effectiveSuccessMs) {
      copy.status = prevFailureMs ? 'error' : 'unknown';
      copy.message = prevFailureMs ? 'Gmail 同步曾失敗，尚未有成功紀錄' : '尚未有 Gmail 成功同步紀錄';
    } else if (successAgeMin > 120) {
      copy.status = 'error';
      copy.message = 'Gmail 已超過 2 小時未成功同步';
    } else if (successAgeMin > 30 || failedAfterSuccess) {
      copy.status = 'warning';
      copy.message = failedAfterSuccess ? 'Gmail 最近一次同步失敗' : 'Gmail 已超過 30 分鐘未成功同步';
    } else {
      copy.status = 'healthy';
      copy.message = 'Gmail 同步正常';
    }
    if (effectiveSuccessMs) copy.lastSuccessAt = formatTimestampHkt_(new Date(effectiveSuccessMs));
    if (effectiveSeenMs) copy.lastSeenAt = formatTimestampHkt_(new Date(effectiveSeenMs));
    return copy;
  });
  let overallStatus = 'healthy';
  const gmailBucket = nextSources.filter(function (s) { return s.source === 'gmail'; })[0];
  const recurringBucket = nextSources.filter(function (s) { return s.source === 'recurring'; })[0];
  if (nextSources.some(function (s) { return s.status === 'error'; })) overallStatus = 'error';
  else if (nextSources.some(function (s) { return s.status === 'warning'; })) overallStatus = 'warning';
  else if ((gmailBucket && gmailBucket.status === 'unknown') || (recurringBucket && recurringBucket.status === 'unknown')) overallStatus = 'unknown';
  return Object.assign({}, health, {
    generatedAt: formatTimestampHkt_(new Date(nowMs)),
    sources: nextSources,
    overallStatus: overallStatus
  });
}

function buildBootstrapPayload_(payload) {
  ensureTrustFoundation_();
  let settingsMap = readSettingsMap_();
  const recurringDuplicateCleanup = runRecurringDuplicateCleanup20261213_('bootstrap', settingsMap);
  const octopusJourneyEntryCleanup = runOctopusJourneyEntryCleanup20261216_('bootstrap', settingsMap);
  const octopusExitBalanceCorrection = runOctopusExitBalanceCorrection20261216_('bootstrap', settingsMap);
  const octopusAccessTapCleanup = runOctopusAccessTapCleanup20261217_('bootstrap', settingsMap);
  const paymeChineseReprocess = runPaymeChineseReprocess20261223_('bootstrap', settingsMap);
  if (
    !recurringDuplicateCleanup.alreadyDone ||
    !octopusJourneyEntryCleanup.alreadyDone ||
    !octopusExitBalanceCorrection.alreadyDone ||
    !octopusAccessTapCleanup.alreadyDone ||
    !paymeChineseReprocess.alreadyDone
  ) {
    settingsMap = readSettingsMap_();
  }
  const opts = payload || {};
  const since = opts.since === 'all'
    ? ''
    : (opts.since ? String(opts.since).slice(0, 10) : defaultBootstrapSince_());
  const cacheKey = since || 'all';
  const cacheVer = getBootstrapCacheVersion_();
  const cached = getBootstrapCache_(cacheKey, cacheVer);
  if (cached) {
    cached.lastSync = String(settingsMap.last_gmail_sync || '');
    cached.automationHealth = refreshCachedAutomationHealth_(cached.automationHealth, cached.lastSync);
    cached.capabilities = getCapabilities_();
    cached.recurringDuplicateCleanup = recurringDuplicateCleanup;
    cached.octopusJourneyEntryCleanup = octopusJourneyEntryCleanup;
    cached.octopusExitBalanceCorrection = octopusExitBalanceCorrection;
    cached.octopusAccessTapCleanup = octopusAccessTapCleanup;
    cached.paymeChineseReprocess = paymeChineseReprocess;
    return cached;
  }

  const rawAllTx = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
  const accounts = getAccountsList_();
  const healthPayload = getAutomationHealthPayload_({ transactions: rawAllTx, settingsMap: settingsMap });
  const allTx = SharedCore.activeTransactions(rawAllTx);
  const filteredTx = since
    ? allTx.filter(function (t) { return !t.date || String(t.date) >= since; })
    : allTx;

  const result = {
    ok: true,
    transactions: filteredTx.slice().reverse(),
    loadedSince: cacheKey,
    hasOlderTransactions: filteredTx.length < allTx.length,
    totalTransactionCount: allTx.length,
    trashCount: healthPayload.trashCount,
    automationHealth: healthPayload.health,
    rules: readObjects_(SHEETS.RULES),
    budgets: readObjects_(SHEETS.BUDGETS),
    recurring: readObjects_(SHEETS.RECURRING),
    accounts: accounts,
    categories: getCategoriesList_(),
    defaultTripTag: String(settingsMap.default_trip_tag || ''),
    taxReserve: getTaxReserveConfig_(settingsMap),
    notifications: getNotificationSettingsSummary_(),
    statements: listStatements_({ preloaded: { transactions: rawAllTx, accounts: accounts } }).statements,
    netWorthSnapshots: readNetWorthSnapshots_(),
    balanceSheetConfig: getBalanceSheetConfig_(settingsMap),
    ibkrPortfolio: getIbkrPortfolioCache_(settingsMap),
    ibkrSheetId: getIbkrSheetId_(settingsMap),
    lastBackupAt: String(settingsMap.last_backup_at || ''),
    savedViews: getSavedViews_(settingsMap),
    monthCloseChecks: getMonthCloseChecks_(settingsMap),
    lastSync: String(settingsMap.last_gmail_sync || ''),
    fxRates: getFxRatesMap_(),
    capabilities: getCapabilities_(),
    recurringDuplicateCleanup: recurringDuplicateCleanup,
    octopusJourneyEntryCleanup: octopusJourneyEntryCleanup,
    octopusExitBalanceCorrection: octopusExitBalanceCorrection,
    octopusAccessTapCleanup: octopusAccessTapCleanup,
    paymeChineseReprocess: paymeChineseReprocess
  };
  setBootstrapCache_(cacheKey, result, cacheVer);
  return result;
}

function loadTransactionsByRange_(payload) {
  ensureTrustFoundation_();
  const opts = payload || {};
  const start = opts.start ? String(opts.start).slice(0, 10) : '';
  const end = opts.end ? String(opts.end).slice(0, 10) : '';
  const allTx = SharedCore.activeTransactions(readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_));
  const filtered = allTx.filter(function (t) {
    const d = String(t.date || '');
    if (start && (!d || d < start)) return false;
    if (end && (!d || d > end)) return false;
    return true;
  });
  return {
    ok: true,
    transactions: filtered.slice().reverse(),
    start: start,
    end: end
  };
}

function routeAction_(action, payload, tokenScope) {
  if (action !== 'ping') ensureTrustFoundation_();
  switch (action) {
    case 'ping':
      return { ok: true, status: 'connected', scope: tokenScope || 'admin', serverTime: new Date().toISOString() };
    case 'bootstrap':
      return buildBootstrapPayload_(payload || {});
    case 'loadTransactionsByRange':
      return loadTransactionsByRange_(payload || {});
    case 'ingest':
      return processIncomingTransaction_(payload);
    case 'addTransaction':
      return addManualTransaction_(payload);
    case 'updateTransaction':
      return updateTransactionById_(payload.id, payload.updates || {}, !!payload.learnRule, { actor: 'user', action: payload.auditAction || 'update_transaction', label: payload.undoLabel || '復原修改', expectedRowVersion: payload.expectedRowVersion, clientMutationId: payload.clientMutationId });
    case 'batchUpdateTransactions':
      return batchUpdateTransactions_(payload.ids || [], payload.updates || {}, !!payload.learnRule, { actor: 'user', action: payload.auditAction || 'batch_update_transactions', label: payload.undoLabel || '復原批量修改' });
    case 'deleteTransaction':
      return deleteTransaction_(payload.id, payload || {});
    case 'restoreTransactions':
      return restoreTransactions_(payload.ids || (payload.id ? [payload.id] : []));
    case 'listTrash':
      return listTrash_(payload || {});
    case 'purgeTrash':
      return purgeTrash_(payload || {});
    case 'revertActionGroup':
      return revertActionGroup_(payload || {});
    case 'listAuditLog':
      return listAuditLog_(payload || {});
    case 'getAutomationHealth':
      return getAutomationHealth_();
    case 'batchDeleteTransactions':
      return batchDeleteTransactions_(payload.ids || []);
    case 'saveBudgets':
      return { ok: true, budgets: replaceBudgets_(payload.budgets || []) };
    case 'saveRecurring':
      return { ok: true, recurring: replaceRecurring_(payload.recurring || []) };
    case 'saveAccounts':
      return { ok: true, accounts: replaceAccounts_(payload.accounts || []) };
    case 'saveCategories':
      return { ok: true, categories: replaceCategories_(payload.categories || []) };
    case 'saveDefaultTripTag': {
      return withScriptLock_(function () {
        const nextTag = SharedCore.normalizeTagsString((payload && payload.tag) || '');
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        ensureSheet_(ss, SHEETS.SETTINGS, ['key', 'value'], '#1E293B');
        setSetting_('default_trip_tag', nextTag);
        invalidateBootstrapCache_();
        return { ok: true, defaultTripTag: nextTag };
      });
    }
    case 'saveTaxReserve': {
      return withScriptLock_(function () {
        const nextCfg = SharedCore.normalizeTaxReserveConfig(payload && payload.taxReserve);
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        ensureSheet_(ss, SHEETS.SETTINGS, ['key', 'value'], '#1E293B');
        setSetting_('tax_reserve_json', JSON.stringify(nextCfg));
        invalidateBootstrapCache_();
        return { ok: true, taxReserve: nextCfg };
      });
    }
    case 'exportBackup':
      return exportBackup_(payload || {});
    case 'previewRestore':
      return previewRestore_(payload || {});
    case 'applyRestore':
      return applyRestore_(payload || {});
    case 'previewImport':
      return previewImport_(payload || {});
    case 'applyImport':
      return applyImport_(payload || {});
    case 'listStatements':
      return listStatements_(payload || {});
    case 'saveStatement':
      return saveStatement_(payload || {});
    case 'createStatementAdjustment':
      return createStatementAdjustment_(payload || {});
    case 'mergeTransactions':
      return mergeTransactions_(payload || {});
    case 'unmergeTransaction':
      return unmergeTransaction_(payload || {});
    case 'linkRefund':
      return linkRefund_(payload || {});
    case 'saveSavedViews':
      return saveSavedViews_(payload || {});
    case 'saveMonthCloseCheck':
      return saveMonthCloseCheck_(payload || {});
    case 'saveNetWorthSnapshot':
      return saveNetWorthSnapshot_(payload || {});
    case 'saveBalanceSheetConfig':
      return saveBalanceSheetConfig_(payload || {});
    case 'recordLoanRepayment':
      return recordLoanRepayment_(payload || {});
    case 'syncIbkrPortfolio':
      return syncIbkrPortfolio_(payload || {});
    case 'settleSplit':
      return settleSplit_(payload || {});
    case 'saveRule':
      return { ok: true, rules: upsertRule_(payload) };
    case 'deleteRule':
      deleteRule_(payload.id, payload.pattern);
      return { ok: true, rules: readObjects_(SHEETS.RULES) };
    case 'saveNotificationSettings':
      return saveNotificationSettings_(payload || {});
    case 'testTelegramNotification':
      return testTelegramNotification_(payload || {});
    case 'syncGmail':
      return syncHsbcPaymeEmails();
    case 'generateInsight':
      return generateMonthlyInsight_(payload.yearMonth);
    case 'parseReceiptImage':
      return parseReceiptImage_(payload || {});
    default:
      throw new Error('未知的操作類型: ' + action);
  }
}

/* ==================== Ingestion, Dedup & Classification ==================== */

function setClassification_(tx, source, confidence, reason) {
  tx.classification_source = source || 'fallback';
  const conf = Number(confidence);
  tx.classification_confidence = isNaN(conf) ? '' : Math.max(0, Math.min(1, conf));
  tx.classification_reason = String(reason || '').slice(0, 200);
  return tx;
}

function classifyIncomingTransaction_(incoming, statusHint) {
  if (incoming.source === 'octopus' && Number(incoming.amount_hkd) === 0) {
    incoming.status = statusHint || 'needs_review';
    if (!incoming.category) incoming.category = '其他';
    setClassification_(incoming, 'fallback', 0.4, '八達通待補金額，未能可靠分類');
    return;
  }

  // Check MerchantRules first so user-defined transfer/investment rules override income/expense
  const matchedRule = matchRuleOnly_(incoming.merchant, incoming.merchant_raw + ' ' + incoming.note);

  if (SharedCore.isPaymeThirdPartyExpense(incoming)) {
    let candidate;
    const invalidExpenseCategories = { '': true, '內部轉帳': true, '收入': true, '投資儲蓄': true };
    if (!invalidExpenseCategories[String(incoming.category || '').trim()]) {
      candidate = {
        type: 'expense',
        category: incoming.category,
        normalized_name: matchedRule && matchedRule.category === incoming.category ? matchedRule.normalized_name : '',
        confidence: incoming.classification_confidence === '' || incoming.classification_confidence === undefined ? 0.9 : incoming.classification_confidence,
        classification_source: incoming.classification_source || (matchedRule && matchedRule.category === incoming.category ? 'merchant_rule' : 'fallback'),
        classification_reason: incoming.classification_reason || (matchedRule && matchedRule.category === incoming.category ? matchedRule.reason : '來源已提供分類提示：' + incoming.category)
      };
    } else {
      candidate = classifyTransaction_(incoming.merchant, incoming.merchant_raw + ' ' + incoming.note, incoming.amount_hkd, matchedRule);
    }
    const resolved = SharedCore.resolvePaymeExpenseClassification(incoming, candidate, statusHint);
    incoming.type = 'expense';
    incoming.category = resolved.category;
    if (resolved.normalized_name) incoming.merchant = resolved.normalized_name;
    incoming.status = resolved.status;
    setClassification_(incoming, resolved.classification_source, resolved.confidence, resolved.classification_reason);
    return;
  }

  if (incoming.type === 'transfer' || (matchedRule && matchedRule.type === 'transfer')) {
    incoming.type = 'transfer';
    incoming.category = '內部轉帳';
    if (matchedRule && matchedRule.normalized_name) incoming.merchant = matchedRule.normalized_name;
    incoming.status = 'auto';
    if (matchedRule) {
      setClassification_(incoming, 'merchant_rule', 1, matchedRule.reason);
    } else {
      setClassification_(incoming, 'fallback', 0.95, '系統識別為內部轉帳');
    }
  } else if (incoming.type === 'investment' || (matchedRule && matchedRule.type === 'investment')) {
    incoming.type = 'investment';
    incoming.category = '投資儲蓄';
    if (matchedRule && matchedRule.normalized_name) incoming.merchant = matchedRule.normalized_name;
    incoming.status = 'auto';
    if (matchedRule) {
      setClassification_(incoming, 'merchant_rule', 1, matchedRule.reason);
    } else {
      setClassification_(incoming, 'fallback', 0.95, '系統識別為投資儲蓄');
    }
  } else if (incoming.type === 'income') {
    incoming.category = '收入';
    incoming.status = statusHint || 'auto';
    if (matchedRule && matchedRule.type === 'income') {
      setClassification_(incoming, 'merchant_rule', 1, matchedRule.reason);
    } else {
      setClassification_(incoming, 'fallback', 0.95, '系統識別為收入');
    }
  } else if (incoming.category) {
    if (matchedRule && matchedRule.category === incoming.category) {
      if (matchedRule.normalized_name) incoming.merchant = matchedRule.normalized_name;
      setClassification_(incoming, 'merchant_rule', 1, matchedRule.reason);
    } else if (incoming.classification_source) {
      setClassification_(
        incoming,
        incoming.classification_source,
        incoming.classification_confidence === '' ? 0.8 : incoming.classification_confidence,
        incoming.classification_reason || '來源已提供分類提示'
      );
    } else if (incoming.source === 'apple_pay' || incoming.source === 'octopus' || incoming.source === 'manual') {
      setClassification_(incoming, 'shortcut_hint', 0.9, '捷徑／Wallet 提供分類提示：' + incoming.category);
    } else {
      setClassification_(incoming, 'fallback', 0.85, '通知內容識別為：' + incoming.category);
    }
    if (!incoming.status) incoming.status = statusHint || 'auto';
  } else {
    const cls = classifyTransaction_(incoming.merchant, incoming.merchant_raw + ' ' + incoming.note, incoming.amount_hkd, matchedRule);
    incoming.category = cls.category;
    if (cls.normalized_name) incoming.merchant = cls.normalized_name;
    if (cls.type) incoming.type = cls.type;
    setClassification_(incoming, cls.classification_source, cls.confidence, cls.classification_reason);
    if (statusHint === 'needs_review') {
      incoming.status = 'needs_review';
    } else {
      incoming.status = cls.confidence < 0.75 ? 'needs_review' : 'auto';
    }
  }
}

function processIncomingTransactionInternal_(payload) {
  return withScriptLock_(function () {
    payload = payload || {};
    let parsed = null;
    const isWalletNotif =
      payload.source === 'wallet_notification' ||
      payload.notification_body !== undefined ||
      (payload.body !== undefined && (payload.title !== undefined || payload.subtitle !== undefined));

    // 1. iOS 27 Apple Wallet Notification trigger (handles Octopus real amounts & in-app Apple Pay)
    if (isWalletNotif) {
      const notifBody = payload.body !== undefined ? payload.body : payload.notification_body;
      parsed = parseWalletNotification_(payload.title, payload.subtitle, notifBody);
      if (!parsed) {
        return { ok: true, skipped: true, reason: '非交易 Apple Wallet 通知（如低餘額、入閘或門禁讀卡提示），已略過' };
      }
      if (payload.source_ref) parsed.source_ref = payload.source_ref;
      if (payload.timestamp) parsed.timestamp = payload.timestamp;
    } else if (payload.raw_text || payload.sms || payload.text) {
      // 2. Raw SMS or Email body sent from iPhone Shortcut or Gmail
      const txt = payload.raw_text || payload.sms || payload.text;
      const subj = payload.subject || '';
      const sender = payload.sender || '';
      if (isNonTransactionEmail_(txt, subj, sender)) {
        return { ok: true, skipped: true, reason: '非交易通知或推廣電郵，已略過' };
      }
      parsed = parseHsbcOrPaymeText_(txt, subj, sender);
      if (!parsed && (!sender || String(sender).toLowerCase().indexOf('notification.hsbc.com.hk') !== -1)) {
        parsed = parseWithGeminiFallback_(txt, subj);
        if (parsed) parsed.status_hint = 'needs_review';
      }
      if (!parsed) {
        return { ok: true, skipped: true, reason: '未能識別為有效銀行交易通知' };
      }
      if (payload.source) parsed.source = payload.source;
      if (payload.source_ref) parsed.source_ref = payload.source_ref;
      if (payload.timestamp) parsed.timestamp = payload.timestamp;
    } else {
      // 3. Structured payload from iPhone Shortcuts Transaction automation (Apple Pay / Octopus)
      const amt = parseAmount_(payload.amount !== undefined ? payload.amount : payload.amount_orig);
      const cardName = String(payload.card || payload.payment_method || '').trim();
      const isOctopus = cardName.toLowerCase().indexOf('octopus') !== -1 || cardName.indexOf('八達通') !== -1 || payload.source === 'octopus';
      const rawMerch = String(payload.merchant || payload.merchant_raw || '').trim();
      const transferType = detectTransferType_(rawMerch, cardName);

      const octopusStateText = [
        payload.merchant,
        payload.merchant_raw,
        payload.note,
        payload.status,
        payload.title,
        payload.subtitle,
        payload.body
      ].filter(Boolean).join('\n');
      if (isOctopus && SharedCore.isOctopusAccessTapText(octopusStateText)) {
        return { ok: true, skipped: true, reason: '八達通門禁／讀卡提示，唔係消費或車費，已略過' };
      }
      if (isOctopus && SharedCore.isOctopusJourneyInProgressText(octopusStateText)) {
        return { ok: true, skipped: true, reason: '八達通入閘／旅程中提示，顯示金額為餘額而非車費，已略過' };
      }

      if (isOctopus && amt <= 0) {
        parsed = {
          source: 'octopus',
          type: 'expense',
          merchant: '八達通消費（待補金額）',
          merchant_raw: rawMerch || cardName || 'Octopus',
          amount_orig: 0,
          currency: String(payload.currency || 'HKD').toUpperCase(),
          payment_method: cardName || 'Apple Wallet 八達通',
          category_hint: '其他',
          status_hint: 'needs_review',
          allow_zero_amount: true,
          source_ref: payload.source_ref || '',
          timestamp: payload.timestamp || new Date().toISOString(),
          note: payload.note || '八達通拍卡（系統未回傳金額，請補填實付銀碼）'
        };
      } else {
        let finalMerchant = rawMerch || 'Apple Pay 消費';
        let statusHint = payload.status || '';
        if (isOctopus) {
          if (!rawMerch || isGenericOctopusMerchant_(rawMerch)) {
            finalMerchant = '八達通消費';
            statusHint = transferType ? 'auto' : 'needs_review';
          } else {
            finalMerchant = normalizeMerchant_(rawMerch);
          }
        } else {
          finalMerchant = normalizeMerchant_(finalMerchant);
        }

        const finalType = payload.type || transferType || 'expense';
        const isPayme = payload.source === 'payme' || /\bpayme\b/i.test(cardName);
        const paymeThirdPartyExpense = isPayme && finalType === 'expense' && !transferType;
        parsed = {
          source: payload.source || (isOctopus ? 'octopus' : (isPayme ? 'payme' : 'apple_pay')),
          type: finalType,
          merchant: finalMerchant,
          merchant_raw: rawMerch || finalMerchant,
          amount_orig: amt,
          currency: String(payload.currency || 'HKD').toUpperCase(),
          payment_method: cardName || (isOctopus ? 'Apple Wallet 八達通' : 'Apple Pay'),
          category_hint: transferType ? '內部轉帳' : payload.category,
          payme_third_party_expense: paymeThirdPartyExpense,
          classification_source: payload.category ? 'shortcut_hint' : '',
          classification_confidence: payload.category ? 0.9 : '',
          classification_reason: paymeThirdPartyExpense ? 'PayMe 俾第三者固定計支出' : (payload.category ? '捷徑提供分類提示：' + payload.category : ''),
          status_hint: statusHint,
          source_ref: payload.source_ref || '',
          timestamp: payload.timestamp || new Date().toISOString(),
          note: payload.note || ''
        };
      }
    }

    if ((!parsed.amount_orig || parsed.amount_orig <= 0) && !parsed.allow_zero_amount) {
      return { ok: true, skipped: true, reason: '金額為 0，已略過' };
    }

    const fx = convertToHkd_(parsed.amount_orig, parsed.currency || 'HKD');
    const tsDate = parsed.timestamp ? new Date(parsed.timestamp) : new Date();
    const ts = formatTimestampHkt_(tsDate);
    const dateStr = formatDateHkt_(tsDate);

    const parsedCardLast4 = SharedCore.normalizeAccountLast4(parsed.card_last4 || '') || SharedCore.extractCardLast4(parsed.payment_method || '');
    const accountsList = getAccountsList_();
    let resolvedPaymentMethod = parsed.payment_method || '';
    if (parsedCardLast4 || (resolvedPaymentMethod && parsed.type !== 'transfer')) {
      const matchedAcc = parsed.type === 'transfer' && resolvedPaymentMethod === 'HSBC 戶口'
        ? null
        : SharedCore.matchAccountForTx({ payment_method: resolvedPaymentMethod, card_last4: parsedCardLast4, source: parsed.source || '' }, accountsList);
      if (matchedAcc && matchedAcc.name && (parsedCardLast4 || !SharedCore.isGenericCardPaymentMethod(resolvedPaymentMethod))) {
        resolvedPaymentMethod = matchedAcc.name;
      }
    }

    const incoming = {
      id: String(payload.id || ('tx_' + Utilities.getUuid().slice(0, 8))),
      timestamp: ts,
      date: dateStr,
      source: parsed.source || 'manual',
      type: parsed.type || 'expense',
      merchant: parsed.merchant || '未知商戶',
      merchant_raw: parsed.merchant_raw || parsed.merchant || '',
      category: parsed.category_hint || '',
      amount_orig: parsed.amount_orig,
      currency: parsed.currency || 'HKD',
      fx_rate: fx.fx_rate,
      amount_hkd: fx.amount_hkd,
      my_share_hkd: fx.amount_hkd,
      recovered_hkd: 0,
      payment_method: resolvedPaymentMethod,
      card_last4: parsedCardLast4,
      status: parsed.status_hint || 'auto',
      note: parsed.note || '',
      dedup_key: dateStr + '_' + fx.amount_hkd.toFixed(2),
      source_ref: parsed.source_ref || '',
      split_with: String(parsed.split_with || '').trim(),
      linked_tx_id: String(parsed.linked_tx_id || '').trim(),
      tags: SharedCore.normalizeTagsString(parsed.tags || ''),
      split_expected_hkd: Math.round(Math.max(0, Number(parsed.split_expected_hkd) || 0) * 100) / 100,
      deleted_at: '',
      deleted_by: '',
      classification_source: parsed.classification_source || '',
      classification_confidence: parsed.classification_confidence === undefined ? '' : parsed.classification_confidence,
      classification_reason: parsed.classification_reason || '',
      payme_third_party_expense: parsed.payme_third_party_expense === true,
      created_at: nowHkt_(),
      updated_at: nowHkt_(),
      row_version: 1,
      merged_into_id: '',
      refund_of_tx_id: String(parsed.refund_of_tx_id || ''),
      category_allocations_json: String(parsed.category_allocations_json || ''),
      attachment_refs_json: String(parsed.attachment_refs_json || ''),
      client_mutation_id: String(payload.client_mutation_id || parsed.client_mutation_id || '')
    };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const txSheet = ss.getSheetByName(SHEETS.TX);
    const defaultTripTag = SharedCore.normalizeTagsString(getSetting_('default_trip_tag') || '');
    const allRows = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
    const recentRows = allRows.slice(-120);

    // Ensure incoming ID never collides with an existing transaction ID.
    if (allRows.some(function (row) { return String(row.id || '') === incoming.id; })) {
      incoming.id = 'tx_' + Utilities.getUuid().slice(0, 8);
    }

    // Exact source_ref idempotency includes soft-deleted rows, so a repeated
    // notification can never resurrect a deleted row or hijack another $0 draft.
    if (incoming.source_ref) {
      const exactRef = allRows.filter(function (row) {
        return row.source_ref && String(row.source_ref) === String(incoming.source_ref);
      }).pop();
      if (exactRef && SharedCore.isDeletedTransaction(exactRef)) {
        return { ok: true, action: 'skipped', skipped: true, id: exactRef.id, reason: '同一通知對應的帳目已刪除，不會重新建立' };
      }
      if (exactRef) {
        return { ok: true, action: 'merged', id: exactRef.id, reason: '同一通知已入帳' };
      }
    }

    // 1. Incoming $0 Octopus draft: skip if an Octopus transaction or $0 draft was already recorded just now
    if (incoming.source === 'octopus' && incoming.amount_hkd === 0) {
      const zeroDup = findRecentOctopusForZeroDraft_(incoming, recentRows);
      if (zeroDup) {
        return { ok: true, action: 'merged', skipped: true, id: zeroDup.id, reason: '近期已有八達通紀錄，略過重複草稿' };
      }
    }

    // 2. Real-amount Octopus transaction: upgrade recent $0 Octopus draft in place if present
    if (incoming.source === 'octopus' && incoming.amount_hkd > 0) {
      const placeholder = findRecentOctopusPlaceholder_(incoming, recentRows);
      if (placeholder) {
        classifyIncomingTransaction_(incoming, parsed.status_hint);
        if (incoming.type === 'expense' && defaultTripTag) {
          incoming.tags = SharedCore.normalizeTagsString([placeholder.tags, incoming.tags, defaultTripTag]);
        }
        const upgraded = updateTransactionById_(placeholder.id, {
          merchant: incoming.merchant,
          merchant_raw: incoming.merchant_raw,
          type: incoming.type,
          category: incoming.category,
          amount_orig: incoming.amount_orig,
          currency: incoming.currency,
          fx_rate: incoming.fx_rate,
          amount_hkd: incoming.amount_hkd,
          my_share_hkd: incoming.amount_hkd,
          recovered_hkd: 0,
          payment_method: incoming.payment_method,
          status: incoming.status,
          dedup_key: incoming.dedup_key,
          tags: incoming.tags || placeholder.tags || '',
          note: '已由 Apple Wallet 通知自動補填實數',
          classification_source: incoming.classification_source,
          classification_confidence: incoming.classification_confidence,
          classification_reason: incoming.classification_reason,
          source_ref: placeholder.source_ref || incoming.source_ref || ''
        }, false, { actor: 'automation', action: 'upgrade_octopus_placeholder', label: '復原八達通補填' });
        try {
          if (upgraded && upgraded.transaction) {
            notifyNewTransactionIfEnabled_(upgraded.transaction);
            checkAndNotifyBudgetAlert_(upgraded.transaction);
          }
        } catch (notifyErr) {
          console.error('Telegram upgrade notification error:', redactSecrets_(notifyErr && notifyErr.message));
        }
        return { ok: true, action: 'upgraded', id: placeholder.id, transaction: upgraded.transaction };
      }
    }

    // 3. Standard deduplication check against recent rows
    const dup = findDuplicate_(incoming, recentRows);
    if (dup && SharedCore.isDeletedTransaction(dup)) {
      return { ok: true, action: 'skipped', skipped: true, id: dup.id, reason: '對應帳目已刪除，不會重新建立' };
    }
    if (dup) {
      const mergedNote = appendNote_(dup.note, '已合併 ' + incoming.source);
      const updates = { note: mergedNote, status: dup.status };
      if ((!dup.merchant || dup.merchant.indexOf('HSBC') === 0 || isGenericOctopusMerchant_(dup.merchant)) && incoming.merchant && incoming.merchant.indexOf('HSBC') !== 0 && !isGenericOctopusMerchant_(incoming.merchant)) {
        updates.merchant = incoming.merchant;
      }
      const dupLast4 = SharedCore.normalizeAccountLast4(dup.card_last4 || '').split(',')[0].trim() || SharedCore.extractCardLast4(dup.payment_method || '');
      const incLast4 = SharedCore.normalizeAccountLast4(incoming.card_last4 || '').split(',')[0].trim() || SharedCore.extractCardLast4(incoming.payment_method || '');
      const dupIsGeneric = SharedCore.isGenericCardPaymentMethod(dup.payment_method);
      const incIsGeneric = SharedCore.isGenericCardPaymentMethod(incoming.payment_method);
      if (incLast4 && !dupLast4 && (dupIsGeneric || dup.source === 'email' || dup.source === 'sms' || dup.source === incoming.source)) {
        updates.card_last4 = incLast4;
      }
      if (incoming.payment_method && dupIsGeneric && (!incIsGeneric || (incLast4 && !dupLast4))) {
        updates.payment_method = incoming.payment_method;
      }
      updateTransactionById_(dup.id, updates, false, { actor: 'automation', action: 'merge_duplicate', label: '復原合併' });
      return { ok: true, action: 'merged', id: dup.id };
    }

    classifyIncomingTransaction_(incoming, parsed.status_hint);
    if (incoming.type === 'expense' && defaultTripTag) {
      incoming.tags = SharedCore.normalizeTagsString([incoming.tags, defaultTripTag]);
    }

    ensureColumns_(txSheet, TX_REQUIRED_HEADERS, '#0F172A');
    appendObject_(SHEETS.TX, incoming);
    recordAuditEntries_([{
      actor: 'automation',
      action: 'create_transaction',
      entity_type: 'transaction',
      entity_id: incoming.id,
      action_group_id: makeActionGroupId_(),
      before: {},
      after: {
        merchant: incoming.merchant,
        date: incoming.date,
        category: incoming.category,
        amount_hkd: incoming.amount_hkd,
        source: incoming.source,
        status: incoming.status,
        classification_source: incoming.classification_source,
        classification_confidence: incoming.classification_confidence,
        classification_reason: incoming.classification_reason
      },
      details: { message: '自動入帳建立' }
    }]);
    invalidateBootstrapCache_();
    try {
      notifyNewTransactionIfEnabled_(incoming);
      checkAndNotifyBudgetAlert_(incoming);
    } catch (notifyErr) {
      console.error('Telegram notification error:', redactSecrets_(notifyErr && notifyErr.message));
    }
    return { ok: true, action: 'created', transaction: normalizeTransactionForOutput_(incoming) };
  }, 15000);
}


function automationSourceForIngest_(payload, result) {
  const opts = payload || {};
  if (opts.automation_source) return String(opts.automation_source);
  if (opts.source === 'wallet_notification' || opts.notification_body !== undefined ||
      (opts.body !== undefined && (opts.title !== undefined || opts.subtitle !== undefined))) {
    return 'apple_wallet';
  }
  if (opts.raw_text || opts.sms || opts.text) return opts.sender ? 'gmail' : 'sms';
  const txSource = result && result.transaction && result.transaction.source;
  if (txSource === 'apple_pay' || txSource === 'octopus') return 'apple_wallet';
  if (txSource === 'email' || txSource === 'fps' || txSource === 'payme') return 'gmail';
  if (txSource === 'sms') return 'sms';
  return 'apple_wallet';
}

function processIncomingTransaction_(payload) {
  const startedAt = Date.now();
  const opts = payload || {};
  const initialSource = automationSourceForIngest_(opts, null);
  recordAutomationEvent_({
    source: initialSource,
    event_type: 'received',
    status: 'success',
    source_ref: opts.source_ref || '',
    details: { stage: 'ingest_received' }
  });
  try {
    const result = processIncomingTransactionInternal_(opts);
    const source = automationSourceForIngest_(opts, result);
    let eventType = 'skipped';
    if (result && result.action === 'created') eventType = 'created';
    else if (result && result.action === 'merged') eventType = 'merged';
    else if (result && result.action === 'upgraded') eventType = 'upgraded';
    recordAutomationEvent_({
      source: source,
      event_type: eventType,
      status: 'success',
      tx_id: (result && (result.id || (result.transaction && result.transaction.id))) || '',
      source_ref: opts.source_ref || (result && result.transaction && result.transaction.source_ref) || '',
      added_count: eventType === 'created' ? 1 : 0,
      merged_count: eventType === 'merged' || eventType === 'upgraded' ? 1 : 0,
      skipped_count: eventType === 'skipped' ? 1 : 0,
      duration_ms: Date.now() - startedAt,
      details: { reason: (result && result.reason) || '', stage: 'ingest_' + eventType }
    });
    return result;
  } catch (err) {
    recordAutomationEvent_({
      source: initialSource,
      event_type: 'failed',
      status: 'failed',
      source_ref: opts.source_ref || '',
      duration_ms: Date.now() - startedAt,
      error_code: err.message || 'ingest_failed',
      details: { stage: 'ingest_failed' }
    });
    throw err;
  }
}

function addManualTransactionInternal_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureColumns_(ss.getSheetByName(SHEETS.TX), TX_REQUIRED_HEADERS, '#0F172A');
  const existingTransactions = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
  if (payload.client_mutation_id) {
    const existingMutation = existingTransactions.filter(function (tx) {
      return String(tx.client_mutation_id || '') === String(payload.client_mutation_id);
    })[0];
    if (existingMutation) {
      return { ok: true, transaction: existingMutation, idempotent: true, reason: 'exact_client_mutation_id' };
    }
  }
  if (payload.source_ref) {
    const existingSourceRef = existingTransactions.filter(function (tx) {
      return String(tx.source_ref || '') === String(payload.source_ref);
    })[0];
    if (existingSourceRef) {
      return { ok: true, transaction: existingSourceRef, idempotent: true, reason: 'exact_source_ref' };
    }
  }
  if (payload.id) {
    const existingById = existingTransactions.filter(function (tx) {
      return String(tx.id || '') === String(payload.id);
    })[0];
    if (existingById) return { ok: true, transaction: existingById, idempotent: true, reason: 'exact_id' };
  }
  const converted = convertToHkd_(payload.amount_orig || 0, payload.currency || 'HKD');
  const fx = payload.amount_hkd !== undefined && payload.amount_hkd !== null && payload.amount_hkd !== ''
    ? {
        amount_hkd: Math.round(Math.abs(Number(payload.amount_hkd) || 0) * 100) / 100,
        fx_rate: payload.fx_rate !== undefined ? Number(payload.fx_rate) || converted.fx_rate : converted.fx_rate
      }
    : converted;
  const loanSplit = SharedCore.parseLoanSplit(payload.loan_split_json || '');
  const rec = loanSplit ? 0 : Math.min(fx.amount_hkd, Math.max(0, Number(payload.recovered_hkd) || 0));
  const splitExpected = loanSplit ? 0 : Math.round(Math.max(0, Number(payload.split_expected_hkd) || 0) * 100) / 100;
  const tsDate = payload.timestamp ? new Date(payload.timestamp) : new Date();
  const ts = formatTimestampHkt_(tsDate);
  const dateStr = payload.date ? String(payload.date).slice(0, 10) : formatDateHkt_(tsDate);
  const tx = {
    id: 'tx_' + Utilities.getUuid().slice(0, 8),
    timestamp: ts,
    date: dateStr,
    source: payload.source || 'manual',
    type: payload.type || 'expense',
    merchant: payload.merchant || '手動記帳',
    merchant_raw: payload.merchant_raw || payload.merchant || '',
    category: payload.type === 'income' ? '收入' : (payload.type === 'transfer' ? '內部轉帳' : (payload.type === 'investment' ? '投資儲蓄' : (payload.category || '其他'))),
    amount_orig: Number(payload.amount_orig) || 0,
    currency: payload.currency || 'HKD',
    fx_rate: fx.fx_rate,
    amount_hkd: fx.amount_hkd,
    my_share_hkd: loanSplit ? loanSplit.interest_hkd : Math.round((fx.amount_hkd - rec) * 100) / 100,
    recovered_hkd: rec,
    payment_method: payload.payment_method || '手動補記',
    status: payload.status || 'verified',
    note: payload.note || '',
    dedup_key: dateStr + '_' + fx.amount_hkd.toFixed(2),
    source_ref: payload.source_ref || '',
    split_with: loanSplit ? '' : String(payload.split_with || '').trim(),
    linked_tx_id: String(payload.linked_tx_id || '').trim(),
    tags: SharedCore.normalizeTagsString(payload.tags || ''),
    split_expected_hkd: splitExpected,
    deleted_at: '',
    deleted_by: '',
    classification_source: payload.classification_source || (payload.source === 'recurring' ? 'recurring' : (payload.source === 'import' ? 'import' : 'manual')),
    classification_confidence: payload.classification_confidence === undefined ? 1 : payload.classification_confidence,
    classification_reason: payload.classification_reason || (payload.source === 'recurring' ? '每月固定排程自動入帳' : '用戶手動分類'),
    created_at: nowHkt_(),
    updated_at: nowHkt_(),
    row_version: 1,
    merged_into_id: '',
    refund_of_tx_id: String(payload.refund_of_tx_id || ''),
    category_allocations_json: String(payload.category_allocations_json || ''),
    attachment_refs_json: String(payload.attachment_refs_json || ''),
    client_mutation_id: String(payload.client_mutation_id || ''),
    card_last4: SharedCore.normalizeAccountLast4(payload.card_last4 || ''),
    loan_split_json: loanSplit ? SharedCore.formatLoanSplitJson(loanSplit) : ''
  };
  if (tx.category_allocations_json) {
    const allocationCheck = SharedCore.normalizeCategoryAllocations(tx.category_allocations_json, tx.amount_hkd, tx.category);
    if (!allocationCheck.valid) {
      throw new Error('分類分配總額必須等於交易總額（尚差 HK$' + allocationCheck.remaining.toFixed(2) + '）');
    }
    tx.category_allocations_json = JSON.stringify(allocationCheck.allocations);
    tx.category = allocationCheck.allocations[0].category;
  }
  appendObject_(SHEETS.TX, tx);
  recordAuditEntries_([{
    actor: payload.audit_actor || (tx.source === 'recurring' ? 'system' : 'user'),
    action: payload.audit_action || 'create_transaction',
    entity_type: 'transaction',
    entity_id: tx.id,
    action_group_id: payload.audit_action_group_id || makeActionGroupId_(),
    before: {},
    after: {
      merchant: tx.merchant,
      date: tx.date,
      category: tx.category,
      amount_hkd: tx.amount_hkd,
      source: tx.source,
      status: tx.status,
      classification_source: tx.classification_source,
      classification_confidence: tx.classification_confidence,
      classification_reason: tx.classification_reason
    },
    details: payload.audit_details || { message: tx.source === 'recurring' ? '固定排程建立' : '手動建立' }
  }]);
  invalidateBootstrapCache_();
  try {
    checkAndNotifyBudgetAlert_(tx);
  } catch (notifyErr) {
    console.error('Telegram budget alert error:', notifyErr.message);
  }
  return { ok: true, transaction: normalizeTransactionForOutput_(tx) };
}

function addManualTransaction_(payload, options) {
  const startedAt = Date.now();
  const source = payload && payload.source === 'recurring' ? 'recurring' : 'manual';
  return withScriptLock_(function () {
    try {
      const result = addManualTransactionInternal_(payload || {});
      const idempotent = Boolean(result && result.idempotent);
      recordAutomationEvent_({
        source: source,
        event_type: idempotent ? 'skipped' : 'created',
        status: 'success',
        tx_id: result.transaction && result.transaction.id,
        source_ref: (payload && payload.source_ref) || '',
        added_count: idempotent ? 0 : 1,
        skipped_count: idempotent ? 1 : 0,
        duration_ms: Date.now() - startedAt,
        details: { stage: idempotent ? 'idempotent_skip' : (source === 'recurring' ? 'recurring_created' : 'manual_created'), reason: result.reason || '' }
      });
      return result;
    } catch (err) {
      recordAutomationEvent_({
        source: source,
        event_type: 'failed',
        status: 'failed',
        source_ref: (payload && payload.source_ref) || '',
        duration_ms: Date.now() - startedAt,
        error_code: redactSecrets_(err && err.message) || 'manual_create_failed',
        details: { stage: 'manual_create_failed' }
      });
      throw err;
    }
  }, 15000);
}

function matchRuleOnly_(merchant, rawText) {
  const rules = readObjects_(SHEETS.RULES);
  const hit = SharedCore.matchMerchantRule(merchant, rawText, rules);
  if (!hit) return null;
  incrementRuleHit_(hit.id);
  return {
    category: hit.category || '其他',
    normalized_name: hit.normalized_name || '',
    type: hit.type || 'expense',
    confidence: 1.0,
    classification_source: 'merchant_rule',
    classification_reason: '商戶規則：' + String(hit.pattern || merchant || '') + ' → ' + String(hit.category || '其他'),
    reason: '商戶規則：' + String(hit.pattern || merchant || '') + ' → ' + String(hit.category || '其他'),
    pattern: hit.pattern || ''
  };
}

function classifyTransaction_(merchant, rawText, amountHkd, existingRuleHit) {
  const ruleHit = existingRuleHit || matchRuleOnly_(merchant, rawText);
  if (ruleHit) return ruleHit;

  const aiRes = classifyWithGemini_(merchant, rawText, amountHkd);
  if (aiRes) {
    const conf = Number(aiRes.confidence);
    aiRes.confidence = isNaN(conf) ? 0.7 : Math.max(0, Math.min(1, conf));
    aiRes.classification_source = 'gemini';
    aiRes.classification_reason = 'Gemini 信心度 ' + Math.round(aiRes.confidence * 100) + '%';
    return aiRes;
  }

  return {
    category: '其他',
    normalized_name: '',
    type: 'expense',
    confidence: 0.4,
    classification_source: 'fallback',
    classification_reason: '未能識別，暫定其他'
  };
}

/* ==================== HSBC / PayMe & Gmail Sync ==================== */

function extractCleanEmailText_(msg) {
  let plain = '';
  try { plain = msg.getPlainBody() || ''; } catch (e) { plain = ''; }
  if (plain && !/<html|<table|<body|<div/i.test(plain)) {
    return plain;
  }
  let htmlBody = '';
  try { htmlBody = msg.getBody() || ''; } catch (e) { htmlBody = ''; }
  if (!htmlBody) return plain;
  return htmlBody
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|td|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"');
}

const GMAIL_SENDER_QUERY =
  'from:(no-reply-payme@notification.hsbc.com.hk OR HSBC_CNP@notification.hsbc.com.hk OR HSBC@notification.hsbc.com.hk OR @chbank.com OR @chbank.com.hk)';

function syncHsbcPaymeEmailsInternal_() {
  ensureTrustFoundation_();
  const labelName = 'AutoLedger/Processed';
  let label = GmailApp.getUserLabelByName(labelName);
  if (!label) label = GmailApp.createLabel(labelName);

  const query = GMAIL_SENDER_QUERY + ' -label:' + labelName + ' newer_than:7d';
  const threads = GmailApp.search(query, 0, 25);

  let added = 0;
  let merged = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < threads.length; i++) {
    const msgs = threads[i].getMessages();
    let threadFailed = false;
    for (let j = 0; j < msgs.length; j++) {
      const m = msgs[j];
      try {
        const msgId = m.getId();
        const subject = m.getSubject() || '';
        const sender = m.getFrom() || '';
        const body = extractCleanEmailText_(m);
        const dateIso = formatTimestampHkt_(m.getDate());

        const res = processIncomingTransaction_({
          raw_text: body,
          subject: subject,
          sender: sender,
          timestamp: dateIso,
          source_ref: 'gmail_' + msgId,
          automation_source: 'gmail'
        });
        if (res && res.action === 'created') added++;
        else if (res && (res.action === 'merged' || res.action === 'upgraded')) merged++;
        else skipped++;
      } catch (err) {
        failed++;
        threadFailed = true;
        console.error('Gmail message processing failed:', err.message);
      }
    }
    if (!threadFailed) threads[i].addLabel(label);
  }

  if (failed === 0) {
    setSetting_('last_gmail_sync', formatTimestampHkt_(new Date()));
  }
  if (added > 0 || merged > 0) {
    invalidateBootstrapCache_();
  }
  return { ok: true, added: added, merged: merged, skipped: skipped, failed: failed };
}

function syncHsbcPaymeEmails() {
  const startedAt = Date.now();
  const locked = tryWithScriptLock_(function () {
    try {
      const result = syncHsbcPaymeEmailsInternal_();
      const added = Number(result.added) || 0;
      const merged = Number(result.merged) || 0;
      const skipped = Number(result.skipped) || 0;
      const failed = Number(result.failed) || 0;
      if (added > 0 || merged > 0 || skipped > 0 || failed > 0) {
        recordAutomationEvent_({
          source: 'gmail',
          event_type: failed > 0 ? 'sync_failed' : 'sync_completed',
          status: failed > 0 ? 'failed' : 'success',
          added_count: added,
          merged_count: merged,
          skipped_count: skipped,
          duration_ms: Date.now() - startedAt,
          error_code: failed > 0 ? failed + ' 封電郵處理失敗，將於下次同步重試' : '',
          details: {
            stage: failed > 0 ? 'gmail_sync_partial_failure' : 'gmail_sync_completed',
            added: added,
            merged: merged,
            skipped: skipped,
            failed: failed
          }
        });
      }
      return result;
    } catch (err) {
      recordAutomationEvent_({
        source: 'gmail',
        event_type: 'sync_failed',
        status: 'failed',
        duration_ms: Date.now() - startedAt,
        error_code: redactSecrets_(err && err.message) || 'gmail_sync_failed',
        details: { stage: 'gmail_sync_failed' }
      });
      throw err;
    }
  }, 5000);
  if (!locked.acquired) {
    return { ok: true, added: 0, merged: 0, skipped: 0, failed: 0, busy: true };
  }
  return locked.result;
}

/**
 * One-time helper to re-scan recent emails after updating parsing rules.
 * Run manually from Apps Script editor after deleting misclassified rows in Sheets.
 */
function reprocessRecentEmails(days) {
  const lookback = Number(days) || 7;
  const labelName = 'AutoLedger/Processed';
  const label = GmailApp.getUserLabelByName(labelName);
  if (label) {
    const query = GMAIL_SENDER_QUERY + ' label:' + labelName + ' newer_than:' + lookback + 'd';
    const threads = GmailApp.search(query, 0, 50);
    for (let i = 0; i < threads.length; i++) {
      threads[i].removeLabel(label);
    }
  }
  return syncHsbcPaymeEmails();
}

function stripEmailBoilerplate_(raw) {
  return SharedCore.stripEmailBoilerplate(raw);
}

function isNonTransactionEmail_(text, subject, sender) {
  const s = String(sender || '').toLowerCase();
  if (
    s.indexOf('mail.payme.hsbc.com.hk') !== -1 ||
    s.indexOf('secure-app.payme.hsbc.com.hk') !== -1 ||
    s.indexOf('hsbc.communications') !== -1 ||
    s.indexOf('hsbc.notification') !== -1
  ) {
    return true;
  }

  const combined = String(subject || '') + '\n' + String(text || '');
  if (/unable\s+to\s+pay|reached\s+your\s+top[- ]?up\s+limit|payment\s+(?:failed|declined|unsuccessful)|transaction\s+(?:declined|failed|unsuccessful)|未能付款|交易失敗|付款失敗|已被拒絕|被拒收|拒收|拒絕交易|交易被拒/i.test(combined)) {
    return true;
  }
  if (/converted\s+rewardcash|rewardcash\s+to\s+moneyback|獎賞錢.{0,12}易賞錢|system\s+maintenance|系統維護|complete\s+your\s+mobile\s+wallet\s+setup|one[- ]time\s+password|\botp\b|一次性密碼|驗證碼|estatement|電子結單|「個人預算」/i.test(combined)) {
    return true;
  }
  if (/\bunsubscribe\b|promotional\s+emails|取消訂閱|推廣電郵|offer\s+extended|save\s+big|final\s+call!|don't\s+miss\s+out|promotion\s+period|earn\s+hsbc\s+redcoin|redcoin\s+(?:reward|mission)|mystery\s+voucher|\b\d+%\s*(?:rebate|off)\b|抽獎|優惠期/i.test(combined)) {
    return true;
  }
  return false;
}

function extractCurrencyAmount_(str) {
  return SharedCore.extractCurrencyAmount(str);
}


const PAYME_AMOUNT_TOKEN_ = '(?:HKD|HK\\$|港幣|港元|\\$)';
function paymeSignedAmount_(body, sign) {
  const re = new RegExp((sign === '+' ? '\\+' : '-') + '\\s*' + PAYME_AMOUNT_TOKEN_ + '\\s*([\\d,]+(?:\\.\\d{1,2})?)', 'i');
  const m = String(body || '').match(re);
  return m ? parseAmount_(m[1]) : 0;
}
function paymeNoteAfterSignedAmount_(body, sign) {
  const re = new RegExp((sign === '+' ? '\\+' : '-') + '\\s*' + PAYME_AMOUNT_TOKEN_ + '\\s*[\\d,]+(?:\\.\\d{1,2})?\\s*\\n+([^\\n]+)', 'i');
  const m = String(body || '').match(re);
  if (!m) return '';
  const note = m[1].trim();
  if (/^\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(note)) return '';
  if (/^(?:交易|transaction|付款狀態|payment status|交易編號|transaction id)$/i.test(note)) return '';
  return note;
}
function cleanPaymePartyName_(value) {
  return normalizeMerchant_(String(value || '')
    .replace(/^商戶\s*/i, '')
    .replace(/[。.!！]+$/g, '')
    .trim());
}

function parseHsbcOrPaymeText_(text, subject, sender) {
  if (isNonTransactionEmail_(text, subject, sender)) return null;

  const cleanSubj = String(subject || '').replace(/\s+/g, ' ').trim();
  const cleanBody = stripEmailBoilerplate_(text || '');
  const full = ((cleanSubj ? cleanSubj + '\n' : '') + cleanBody).trim();
  if (!full) return null;
  const lower = full.toLowerCase();
  const senderLower = String(sender || '').toLowerCase();

  const isCardNotice =
    senderLower.indexOf('hsbc_cnp@notification.hsbc.com.hk') !== -1 ||
    /credit\s+card\s+transaction\s+notification|滙豐信用卡交易通知|card-not-present/i.test(full);
  const isPaymeSender = senderLower.indexOf('no-reply-payme@notification.hsbc.com.hk') !== -1;
  const isPaymeText = /\bpayme\b/i.test(full) || /\bpaid\s+you\b/i.test(cleanSubj) || /^you(?:'ve)?\s+paid\b/i.test(cleanSubj) || /^(?:你已向.+?(?:過數|付款|轉賬|轉帳)|你已付款(?:俾|給|予).+|你已收到.+?(?:過數|付款|轉賬|轉帳)|.+?(?:已)?向你(?:過數|付款|轉賬|轉帳)|你已增值|成功增值|銀行轉賬成功|你已轉賬至銀行)/.test(cleanSubj);

  if (!isCardNotice && (isPaymeSender || isPaymeText)) {
    if (/your\s+bank\s+transfer\s+was\s+successful|from\s+your\s+payme\s+wallet\s+to\s+your\s+bank\s+account|銀行轉賬成功|你已轉賬至銀行(?:賬戶|帳戶)?|已轉賬至銀行(?:賬戶|帳戶)?|從\s*PayMe\s*錢包轉至銀行|PayMe\s*錢包.*轉至銀行/i.test(full)) {
      const amt = extractCurrencyAmount_(cleanBody) || extractCurrencyAmount_(full);
      if (!amt) return null;
      return {
        source: 'payme', type: 'transfer', merchant: 'PayMe 提現至銀行',
        merchant_raw: SharedCore.formatEmailMerchantRaw('PayMe 提現至銀行', cleanSubj, cleanBody),
        amount_orig: amt.amount, currency: 'HKD',
        payment_method: 'PayMe', category_hint: '內部轉帳', status_hint: 'auto'
      };
    }

    if (/you\s+topped\s+up\s+your\s+payme\s+wallet|top[- ]?up|added\s+.*to\s+your\s+payme|你已增值\s*PayMe|成功增值.*PayMe|已為\s*PayMe\s*增值|增值\s*PayMe\s*(?:賬戶|帳戶|錢包)|PayMe\s*(?:賬戶|帳戶|錢包).*增值成功/i.test(full)) {
      const amt = extractCurrencyAmount_(cleanBody) || extractCurrencyAmount_(full);
      if (!amt) return null;
      return {
        source: 'payme', type: 'transfer', merchant: 'PayMe 增值',
        merchant_raw: SharedCore.formatEmailMerchantRaw('PayMe 增值', cleanSubj, cleanBody),
        amount_orig: amt.amount, currency: 'HKD',
        payment_method: 'PayMe', category_hint: '內部轉帳', status_hint: 'auto'
      };
    }

    const subjPaidYou = cleanSubj.match(/^(.+?)\s+paid\s+you\.?$/i);
    const bodyPaidYou = cleanBody.match(/(?:^|\n)([^\n]{1,60}?)\s*\n+\s*paid\s+you\.?/i);
    const legacyRec = full.match(/(?:received|收到)\s*(?:HK\$|HKD|港幣|港元|\$)\s*[\d,.]+\s*(?:from|來自)\s*([^\n.,]+)/i);
    const subjPaidYouZh = cleanSubj.match(/^(.+?)(?:已)?向你(?:過數|付款|轉賬|轉帳)[。.]?$/);
    const bodyPaidYouZh = cleanBody.match(/(?:^|\n)([^\n]{1,60}?)(?:已)?向你(?:過數|付款|轉賬|轉帳)[。.]?(?:\n|$)/);
    const subjReceivedZh = cleanSubj.match(/^你已收到\s*(.+?)(?:嘅|的)?(?:過數|付款|轉賬|轉帳)[。.]?$/);
    const bodyReceivedZh = cleanBody.match(/(?:^|\n)你已收到\s*([^\n]+?)(?:嘅|的)?(?:過數|付款|轉賬|轉帳)[。.]?(?:\n|$)/);
    if (subjPaidYou || bodyPaidYou || legacyRec || subjPaidYouZh || bodyPaidYouZh || subjReceivedZh || bodyReceivedZh) {
      const payer = cleanPaymePartyName_((subjPaidYou && subjPaidYou[1]) || (bodyPaidYou && bodyPaidYou[1]) || (legacyRec && legacyRec[1]) || (subjPaidYouZh && subjPaidYouZh[1]) || (bodyPaidYouZh && bodyPaidYouZh[1]) || (subjReceivedZh && subjReceivedZh[1]) || (bodyReceivedZh && bodyReceivedZh[1]));
      const signedAmt = paymeSignedAmount_(cleanBody, '+') || extractCurrencyAmount_(full);
      const amount = signedAmt ? (typeof signedAmt === 'number' ? signedAmt : signedAmt.amount) : 0;
      if (!amount || amount <= 0) return null;

      const p2pNote = paymeNoteAfterSignedAmount_(cleanBody, '+');
      const merchName = 'PayMe 收款 - ' + payer;
      return {
        source: 'payme', type: 'income', merchant: merchName,
        merchant_raw: SharedCore.formatEmailMerchantRaw(merchName, cleanSubj, cleanBody),
        amount_orig: amount, currency: 'HKD',
        payment_method: 'PayMe', category_hint: '收入', status_hint: 'needs_review', note: p2pNote
      };
    }

    const subjBiz = cleanSubj.match(/^you(?:'ve)?\s+paid\s+the\s+business\s+(.+)$/i);
    const bodyBiz = cleanBody.match(/you(?:'ve)?\s+paid\s+the\s+business\s*\n+\s*([^\n]+)/i);
    const subjBizZh = cleanSubj.match(/^你已向商戶\s*(.+?)(?:付款|過數|轉賬|轉帳)[。.]?$/) || cleanSubj.match(/^你已付款(?:俾|給|予)商戶\s*(.+?)[。.]?$/);
    const bodyBizZh = cleanBody.match(/(?:^|\n)你已向商戶\s*([^\n]+?)(?:付款|過數|轉賬|轉帳)[。.]?(?:\n|$)/) || cleanBody.match(/(?:^|\n)你已付款(?:俾|給|予)商戶\s*([^\n]+?)[。.]?(?:\n|$)/);
    if (subjBiz || bodyBiz || subjBizZh || bodyBizZh) {
      if (/payment\s+status\s*\n?\s*(?:declined|failed|cancelled|rejected|unsuccessful)|付款狀態\s*\n?\s*(?:失敗|被拒|取消|拒絕)/i.test(cleanBody)) return null;
      const bizName = cleanPaymePartyName_((subjBiz && subjBiz[1]) || (bodyBiz && bodyBiz[1]) || (subjBizZh && subjBizZh[1]) || (bodyBizZh && bodyBizZh[1]));
      const billedMatch = paymeSignedAmount_(cleanBody, '-') || extractCurrencyAmount_(cleanBody);
      const amount = billedMatch ? (typeof billedMatch === 'number' ? billedMatch : billedMatch.amount) : 0;
      if (!amount || amount <= 0) return null;

      const noteParts = [];
      const fxMatch = cleanBody.match(/\(-\s*(USD|JPY|GBP|EUR|TWD|CNY|RMB)\s*([\d,]+(?:\.\d{1,2})?)\)/i);
      if (fxMatch) noteParts.push('原幣 ' + fxMatch[1].toUpperCase() + ' ' + fxMatch[2]);
      const feeMatch = cleanBody.match(/(?:transaction\s+fee|手續費)\s*\n?\s*(?:HKD|HK\$|港幣|港元|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
      if (feeMatch) noteParts.push('手續費 HK$' + feeMatch[1]);

      return {
        source: 'payme', type: 'expense', merchant: bizName,
        merchant_raw: SharedCore.formatEmailMerchantRaw(bizName, cleanSubj, cleanBody),
        amount_orig: amount, currency: 'HKD',
        payment_method: 'PayMe', payme_third_party_expense: true,
        classification_reason: 'PayMe 俾第三者固定計支出', note: noteParts.join(' · ')
      };
    }

    const subjP2pOut = cleanSubj.match(/^you(?:'ve)?\s+paid\s+(?!the\s+business\b)(.+)$/i);
    const bodyP2pOut = cleanBody.match(/(?:^|\n)you(?:'ve)?\s+paid\s*\n+\s*(?!the\s+business\b)([^\n]+)/i);
    const legacyPaid = full.match(/(?:paid|sent|付款|轉帳)\s*(?:HK\$|HKD|港幣|港元|\$)?\s*[\d,.]*\s*(?:to|給|予)\s*([^\n.,(]+)/i);
    const subjP2pOutZh = cleanSubj.match(/^你已向\s*(.+?)\s*(?:過數|付款|轉賬|轉帳)[。.]?$/) || cleanSubj.match(/^你已付款(?:俾|給|予)\s*(.+?)[。.]?$/) || cleanSubj.match(/^已向\s*(.+?)\s*(?:過數|付款|轉賬|轉帳)[。.]?$/);
    const bodyP2pOutZh = cleanBody.match(/(?:^|\n)你已向\s*([^\n]+?)\s*(?:過數|付款|轉賬|轉帳)[。.]?(?:\n|$)/) || cleanBody.match(/(?:^|\n)你已付款(?:俾|給|予)\s*([^\n]+?)[。.]?(?:\n|$)/) || cleanBody.match(/(?:^|\n)已向\s*([^\n]+?)\s*(?:過數|付款|轉賬|轉帳)[。.]?(?:\n|$)/);
    if (subjP2pOut || bodyP2pOut || legacyPaid || subjP2pOutZh || bodyP2pOutZh) {
      const recipient = cleanPaymePartyName_((subjP2pOut && subjP2pOut[1]) || (bodyP2pOut && bodyP2pOut[1]) || (subjP2pOutZh && subjP2pOutZh[1]) || (bodyP2pOutZh && bodyP2pOutZh[1]) || (legacyPaid && legacyPaid[1]));
      const amtMatch = paymeSignedAmount_(cleanBody, '-') || extractCurrencyAmount_(full);
      const amount = amtMatch ? (typeof amtMatch === 'number' ? amtMatch : amtMatch.amount) : 0;
      if (!amount || amount <= 0) return null;

      const p2pNote = paymeNoteAfterSignedAmount_(cleanBody, '-');
      return {
        source: 'payme', type: 'expense', merchant: recipient,
        merchant_raw: SharedCore.formatEmailMerchantRaw(recipient + (p2pNote ? ' - ' + p2pNote : ''), cleanSubj, cleanBody),
        amount_orig: amount, currency: 'HKD', payment_method: 'PayMe',
        payme_third_party_expense: true,
        classification_reason: 'PayMe 俾第三者固定計支出', note: p2pNote
      };
    }

    return null;
  }

  if (/您已繳付信用卡款項|繳付您的信用卡款項|credit\s+card\s+payment\s+confirmation/i.test(full)) {
    const amt = extractCurrencyAmount_(cleanBody) || extractCurrencyAmount_(full);
    if (!amt) return null;
    const cardMatch = cleanBody.match(/(?:結尾號碼為|結尾數字|ending\s+(?:with|in))[:：\s]*(\d{4})/i);
    const cardLast4 = cardMatch ? cardMatch[1] : SharedCore.extractCardLast4(cleanBody);
    const repayMerch = cardLast4 ? '信用卡還款 (*' + cardLast4 + ')' : '信用卡還款';
    return {
      source: 'email', type: 'transfer',
      merchant: repayMerch,
      merchant_raw: SharedCore.formatEmailMerchantRaw(repayMerch, cleanSubj, cleanBody),
      amount_orig: amt.amount, currency: amt.currency,
      payment_method: 'HSBC 戶口', card_last4: cardLast4, category_hint: '內部轉帳', status_hint: 'auto'
    };
  }

  if (/fund\s+transfer\s+credit\s+advice|轉賬存款通知書|已將一筆轉賬存款存入您的戶口/i.test(full)) {
    const amtLine = cleanBody.match(/(?:payment\s+amount|付款金額)[:：\s]*\n?\s*(?:[A-Z]{3}\s*[\d,.]+|HK\$[\d,.]+)/i);
    const amt = (amtLine && extractCurrencyAmount_(amtLine[0])) || extractCurrencyAmount_(cleanBody);
    if (!amt) return null;

    const payerMatch = cleanBody.match(/(?:payer|付款人)[:：\s]*\n+(?:付款人[:：\s]*\n+)?([^\n]+)/i);
    const bankMatch = cleanBody.match(/(?:payer\s+bank[^\n]*|付款銀行[^\n]*)[:：\s]*\n+(?:付款銀行[^\n]*\n+)?([^\n]+)/i);
    const payer = payerMatch ? normalizeMerchant_(payerMatch[1]) : 'FPS 轉數快入帳';
    const bankName = bankMatch ? bankMatch[1].trim() : '';

    return {
      source: 'fps', type: 'income', merchant: payer,
      merchant_raw: SharedCore.formatEmailMerchantRaw(payer, cleanSubj, cleanBody),
      amount_orig: amt.amount, currency: amt.currency,
      payment_method: 'HSBC FPS', category_hint: '收入', status_hint: 'needs_review',
      note: bankName ? '來源銀行：' + bankName : ''
    };
  }

  if (
    /successful\s+payment\s+transfer|付款轉賬成功/i.test(full) ||
    ((lower.indexOf('faster payment') !== -1 || lower.indexOf('fps') !== -1 || full.indexOf('轉數快') !== -1) &&
      /credited|received|存入|收到|debited|transferred|轉出|轉賬/i.test(full))
  ) {
    const amtLine = cleanBody.match(/(?:^|\n)(?:payment\s+amount|付款金額|金額)[:：\s]*\n?\s*(?:[A-Z]{3}\s*[\d,.]+|HK\$[\d,.]+)/i);
    const amt = (amtLine && extractCurrencyAmount_(amtLine[0])) || extractCurrencyAmount_(full);
    if (!amt) return null;

    const isChongHing = senderLower.indexOf('chbank') !== -1 || /chong\s+hing\s+bank|創興銀行/i.test(full + '\n' + String(text || ''));
    const isIncoming = /credited|received|存入|收到/i.test(full) && !/debited|payee\s+name|收款人|轉賬至|支付/i.test(full);
    const partyMatch = cleanBody.match(/(?:payee\s+name|收款人姓名|收款人|付款人姓名|付款人)[:：\s]+([^\n\r]+)/i)
      || full.match(/(?:to|from|收款人姓名|收款人|付款人姓名|付款人)[:：\s]+([^\n\r,]+)/i);

    const noteParts = [];
    const targetMatch = cleanBody.match(/(?:^|\n)轉賬至[:：\s]+([^\n\r]+)/i);
    if (targetMatch) noteParts.push('轉賬至 ' + targetMatch[1].trim());
    const feeMatch = cleanBody.match(/(?:^|\n)手續費[:：\s]+(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (feeMatch && parseAmount_(feeMatch[1]) > 0) noteParts.push('手續費 HK$' + feeMatch[1]);

    const fpsMerch = partyMatch ? normalizeMerchant_(partyMatch[1]) : (isIncoming ? 'FPS 轉數快入帳' : 'FPS 轉數快轉出');
    return {
      source: 'fps', type: isIncoming ? 'income' : 'expense',
      merchant: fpsMerch,
      merchant_raw: SharedCore.formatEmailMerchantRaw(fpsMerch, cleanSubj, cleanBody),
      amount_orig: amt.amount, currency: amt.currency,
      payment_method: isChongHing ? '創興銀行 FPS' : 'HSBC FPS',
      category_hint: isIncoming ? '收入' : '', status_hint: 'needs_review',
      note: noteParts.join(' · ')
    };
  }

  const isCardSignal =
    senderLower.indexOf('hsbc_cnp@notification.hsbc.com.hk') !== -1 ||
    /credit\s+card\s+transaction\s+notification|滙豐信用卡交易通知|card-not-present|transaction\s+alert|was\s+used\s+for|has\s+been\s+approved|已批核|已授權|hsbc\s+sms|^hsbc:/i.test(full);

  if (isCardSignal) {
    const amtLine = cleanBody.match(/(?:^|\n)amount\s*[:：]?\s*\n?\s*([^\n]+)/i);
    const amt = (amtLine && extractCurrencyAmount_(amtLine[1])) || extractCurrencyAmount_(cleanBody) || extractCurrencyAmount_(full);
    if (!amt) return null;

    const tableMerch = cleanBody.match(/(?:^|\n)merchant\s*[:：]?\s*\n+\s*([^\n\r]+)/i);
    const inlineMerch = cleanBody.match(/(?:\bat\b|於)\s*([A-Za-z0-9\u4e00-\u9fff'&.*\-/ ]{2,45}?)(?=\s*(?:on|on your|using|Card|於|\d{2}\/\d{2}|\d{4}-\d{2}|has been|已批核|已授權)|[.,\n]|$)/i)
      || cleanBody.match(/Merchant[:\s]+([^\n\r]+)/i);
    const rawMerch = (tableMerch && tableMerch[1]) || (inlineMerch && inlineMerch[1]) || 'HSBC 信用卡消費';
    const merchant = normalizeMerchant_(rawMerch);
    const transferType = detectTransferType_(merchant, cleanBody);
    const cardLast4 = SharedCore.extractCardLast4(cleanBody) || SharedCore.extractCardLast4(full);

    return {
      source: lower.indexOf('sms') !== -1 || full.length < 220 ? 'sms' : 'email',
      type: transferType || 'expense',
      merchant: merchant,
      merchant_raw: SharedCore.formatEmailMerchantRaw(merchant, cleanSubj, cleanBody),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: cardLast4 ? ('HSBC (*' + cardLast4 + ')') : 'HSBC 信用卡',
      card_last4: cardLast4,
      category_hint: transferType ? '內部轉帳' : '',
      status_hint: transferType ? 'auto' : ''
    };
  }
  return null;
}

/* ==================== Recurring Check ==================== */

function isRecurringAlreadyLogged_(rec, ym, existingTx) {
  return SharedCore.isRecurringOccurrenceLogged(rec, ym, existingTx || []);
}

function runDailyRecurringCheckInternal_() {
  return withScriptLock_(function () {
    const hktStr = Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM-dd');
    const ym = hktStr.slice(0, 7);

    ensureTrustFoundation_();
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RECURRING);
    let touched = false;
    let added = 0;
    let skipped = 0;

    if (sheet && sheet.getLastRow() > 1) {
      const rawEntries = readObjectsWithRow_(SHEETS.RECURRING);
      const rawRows = rawEntries.map(function (entry) { return entry.obj; });
      const rowNumbers = rawEntries.map(function (entry) { return entry.rowNumber; });
      if (rawRows.length) {
        const rows = SharedCore.mergeRecurringDefinitions(rawRows, rawRows);
        const existingTx = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
        const rawLastRuns = sheet.getRange(2, 10, sheet.getLastRow() - 1, 1).getValues();
        const plan = SharedCore.planRecurringDailyRun(rows, existingTx, hktStr);

        function writeLastRun(rowIndex, value) {
          const next = SharedCore.maxRecurringYearMonth(rows[rowIndex] && rows[rowIndex].last_run_ym, value);
          const sheetRow = rowNumbers[rowIndex];
          if (!next || !sheetRow) return;
          const rawCell = rawLastRuns[sheetRow - 2] ? rawLastRuns[sheetRow - 2][0] : '';
          if (rawCell instanceof Date || String(rawCell || '') !== next) {
            sheet.getRange(sheetRow, 10).setNumberFormat('@').setValue(next);
            if (rawLastRuns[sheetRow - 2]) rawLastRuns[sheetRow - 2][0] = next;
            touched = true;
          }
          rows[rowIndex].last_run_ym = next;
        }

        rows.forEach(function (row, index) {
          const sheetRow = rowNumbers[index];
          if (!sheetRow) return;
          if (String(rawRows[index].id || '') !== String(row.id || '')) {
            sheet.getRange(sheetRow, 1).setValue(sanitizeSheetValue_('id', row.id));
            touched = true;
          }
          if (SharedCore.normalizeRecurringYearMonth(rawRows[index].last_run_ym) !== SharedCore.normalizeRecurringYearMonth(row.last_run_ym)) {
            writeLastRun(index, row.last_run_ym);
          }
        });

        plan.actions.forEach(function (action) {
          const r = action.item;
          if (action.action === 'skip_already_run') {
            writeLastRun(action.index, ym);
            skipped++;
            return;
          }
          if (action.action === 'skip_existing' || action.action === 'skip_duplicate_definition') {
            writeLastRun(action.index, action.repairLastRunYm || ym);
            skipped++;
            return;
          }
          if (action.action !== 'create') return;

          const created = addManualTransaction_({
            date: action.occurrenceDate,
            timestamp: action.timestamp,
            source: 'recurring',
            type: r.type || 'expense',
            merchant: r.name,
            category: r.category || '訂閱服務',
            amount_orig: r.amount,
            currency: r.currency || 'HKD',
            payment_method: r.payment_method || 'HSBC 信用卡',
            note: '每月固定自動入帳',
            source_ref: action.sourceRef,
            client_mutation_id: action.clientMutationId
          }, { alreadyLocked: true });

          if (created && created.transaction) {
            existingTx.push(created.transaction);
            if (created.idempotent) skipped++;
            else added++;
          }
          writeLastRun(action.index, ym);
          try {
            if (created && created.transaction && !created.idempotent) {
              notifyNewTransactionIfEnabled_(created.transaction);
            }
          } catch (notifyErr) {
            console.error('Telegram recurring notification error:', redactSecrets_(notifyErr && notifyErr.message));
          }
        });
      }
    }

    const loanRes = runDailyLoanRepaymentsInternal_(hktStr);
    added += loanRes.added || 0;
    skipped += loanRes.skipped || 0;
    if (loanRes.touched) touched = true;

    if (touched) invalidateBootstrapCache_();
    return { ok: true, added: added, merged: 0, skipped: skipped, failed: 0 };
  }, 30000);
}


function runDailyRecurringCheck() {
  const startedAt = Date.now();
  try {
    const recurringDuplicateCleanup = runRecurringDuplicateCleanup20261213_('daily_recurring_trigger');
    const octopusJourneyEntryCleanup = runOctopusJourneyEntryCleanup20261216_('daily_recurring_trigger');
    const octopusExitBalanceCorrection = runOctopusExitBalanceCorrection20261216_('daily_recurring_trigger');
    const octopusAccessTapCleanup = runOctopusAccessTapCleanup20261217_('daily_recurring_trigger');
    const paymeChineseReprocess = runPaymeChineseReprocess20261223_('daily_recurring_trigger');
    const result = runDailyRecurringCheckInternal_() || { added: 0, skipped: 0 };
    result.recurringDuplicateCleanup = recurringDuplicateCleanup;
    result.octopusJourneyEntryCleanup = octopusJourneyEntryCleanup;
    result.octopusExitBalanceCorrection = octopusExitBalanceCorrection;
    result.octopusAccessTapCleanup = octopusAccessTapCleanup;
    result.paymeChineseReprocess = paymeChineseReprocess;
    try { checkAndNotifyStatementReminders_(); } catch (reminderErr) { console.error('Statement reminder error:', redactSecrets_(reminderErr && reminderErr.message)); }
    try {
      if (getSetting_('ibkr_sheet_id')) {
        result.ibkrSync = syncIbkrPortfolio_({ fromTrigger: true });
      }
    } catch (ibkrErr) {
      console.error('IBKR daily sync error:', redactSecrets_(ibkrErr && ibkrErr.message));
    }
    try { result.prunedAutomationEvents = pruneAutomationEvents_(500); } catch (pruneErr) { console.error('AutomationEvents prune error:', redactSecrets_(pruneErr && pruneErr.message)); }
    recordAutomationEvent_({
      source: 'recurring',
      event_type: 'sync_completed',
      status: 'success',
      added_count: result.added || 0,
      skipped_count: result.skipped || 0,
      duration_ms: Date.now() - startedAt,
      details: { stage: 'recurring_check_completed', added: result.added || 0, skipped: result.skipped || 0 }
    });
    return result;
  } catch (err) {
    recordAutomationEvent_({
      source: 'recurring',
      event_type: 'sync_failed',
      status: 'failed',
      duration_ms: Date.now() - startedAt,
      error_code: redactSecrets_(err && err.message) || 'recurring_check_failed',
      details: { stage: 'recurring_check_failed' }
    });
    throw err;
  }
}

/* ==================== Gemini AI Integration ==================== */

function classifyWithGemini_(merchant, rawText, amountHkd) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) return null;

  const activeLabels = getActiveCategoryLabels_();
  const prompt = '你是香港個人記帳助手。請將以下交易分類至以下其中一個分類：' +
    activeLabels.join('、') +
    '。\n商戶：' + merchant + '\n原始文字：' + rawText + '\n港幣金額：' + amountHkd +
    '\n只回覆純 JSON：{"category":"分類名稱","normalized_name":"簡潔商戶名","type":"expense或transfer","confidence":0.0到1.0}';

  const text = callGeminiText_(apiKey, prompt);
  if (!text) return null;
  try {
    const clean = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(clean);
    if (activeLabels.indexOf(parsed.category) === -1 && parsed.category !== '內部轉帳' && parsed.category !== '投資儲蓄') {
      parsed.category = '其他';
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

function parseWithGeminiFallback_(rawText, subject) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) return null;

  const cleanText = stripEmailBoilerplate_(rawText).slice(0, 800);
  const prompt = '你是香港個人記帳解析助手。請判斷以下銀行電郵是否為「已完成且涉及實際金錢流動」的交易。\n' +
    '凡屬以下情況一律回覆 {"is_transaction":false}：\n' +
    '- 推廣優惠、回贈宣傳、優惠券、RedCoin 活動\n' +
    '- 扣款失敗、達交易/增值上限 (Unable to pay / top up limit)\n' +
    '- 獎賞錢/積分轉換 (RewardCash to MoneyBack)\n' +
    '- 一次性密碼 OTP、系統維護、電子結單或錢包設定提示\n' +
    '主旨：' + subject + '\n內容：' + cleanText +
    '\n只回覆純 JSON：{"is_transaction":true,"merchant":"商戶或對方姓名","amount_orig":0,"currency":"HKD","type":"expense或income或transfer或refund","payment_method":"HSBC或PayMe","card_last4":"如有卡尾4位數字，否則留空"}';

  const text = callGeminiText_(apiKey, prompt);
  if (!text) return null;
  try {
    const obj = JSON.parse(text.replace(/```json|```/g, '').trim());
    if (!obj.is_transaction) return null;
    obj.source = 'email';
    obj.merchant_raw = cleanText.slice(0, 160);
    obj.classification_source = 'gemini';
    obj.classification_confidence = 0.65;
    obj.classification_reason = 'Gemini 解析銀行通知，信心度 65%';
    return obj;
  } catch (e) {
    return null;
  }
}

function generateMonthlyInsight_(yearMonth) {
  const ym = yearMonth || Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM');
  // Refund-aware net spend (shared with the PWA so both sides agree)
  const spend = SharedCore.summarizeNetSpend(readObjects_(SHEETS.TX), ym);
  const totalExp = spend.total;
  const catTotals = spend.byCategory;

  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    return {
      ok: true,
      insights: ['本月累計淨支出 HK$' + totalExp.toFixed(0) + '（尚未設定 GEMINI_API_KEY，顯示統計摘要）。']
    };
  }

  const prompt = '以下是香港用戶 ' + ym + ' 的消費分類統計（不含個人隱私資料）：\n總淨支出：HK$' +
    totalExp.toFixed(2) + '\n各分類：' + JSON.stringify(catTotals) +
    '\n請用親切簡潔的香港繁體中文寫 3 點重點消費洞察與實用建議。只回覆 JSON 陣列：["點1","點2","點3"]';

  const text = callGeminiText_(apiKey, prompt);
  try {
    const arr = JSON.parse(text.replace(/```json|```/g, '').trim());
    if (Array.isArray(arr)) return { ok: true, insights: arr };
  } catch (e) {}
  return { ok: true, insights: ['本月累計淨支出 HK$' + totalExp.toFixed(0) + '。'] };
}

function callGeminiText_(apiKey, prompt) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': String(apiKey || '').trim() },
    muteHttpExceptions: true,
    payload: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2 }
    })
  });
  if (res.getResponseCode() !== 200) return null;
  const json = JSON.parse(res.getContentText());
  return json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts[0].text;
}

function callGeminiMultimodal_(apiKey, prompt, mimeType, base64Data) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': String(apiKey || '').trim() },
    muteHttpExceptions: true,
    payload: JSON.stringify({
      contents: [{
        parts: [
          { text: prompt },
          { inline_data: { mime_type: mimeType, data: base64Data } }
        ]
      }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('Gemini 影像辨識失敗 (HTTP ' + res.getResponseCode() + ')');
  }
  const json = JSON.parse(res.getContentText());
  const parts = json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts;
  return parts && parts[0] ? parts[0].text : null;
}

function parseReceiptImageInternal_(payload) {
  const apiKey = String(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY') || '').trim();
  if (!apiKey) {
    throw new Error('尚未於 Script Properties 設定 GEMINI_API_KEY，無法使用收據辨識');
  }
  const opts = payload || {};
  let rawB64 = String(opts.imageBase64 || '').trim();
  rawB64 = rawB64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');
  if (!rawB64) {
    throw new Error('請先選擇要辨識的收據或截圖圖片');
  }
  if (rawB64.length > 2500000) {
    throw new Error('圖片檔案過大，請縮小後再試');
  }

  const rawMime = String(opts.mimeType || 'image/jpeg').trim().toLowerCase();
  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
  const mimeType = allowedMimes.indexOf(rawMime) !== -1 ? rawMime : 'image/jpeg';

  const activeLabels = getActiveCategoryLabels_();
  const activeAccountNames = getAccountsList_()
    .filter(function (a) { return a && a.name && a.active !== false && String(a.active).toLowerCase() !== 'false'; })
    .map(function (a) { return a.name; });
  const todayHkt = Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM-dd');

  const prompt = '你是香港個人記帳收據及支付截圖解析助手（今天香港日期：' + todayHkt + '）。\n' +
    '請從圖片（實體收據、PayMe／轉數快／八達通／Apple Pay／銀行手機截圖）擷取單筆帳目資料，並只回覆純 JSON：\n' +
    '{"merchant":"簡潔商戶名稱","date":"YYYY-MM-DD或空字串","amount_orig":數字,"currency":"HKD或USD/JPY/GBP/EUR/TWD/CNY/KRW/THB/SGD/AUD","category":"以下其中一個分類","payment_method":"付款方式","note":"簡短品項或交易備註(可空)","confidence":0.0到1.0}\n' +
    '可用分類：' + activeLabels.join('、') + '、內部轉帳、投資儲蓄。\n' +
    (activeAccountNames.length ? ('常用帳戶／卡別：' + activeAccountNames.join('、') + '。\n') : '') +
    '規則：若圖片沒有明確年份請補上合理年份；金額必須為正數純數字；無法判別分類時填入「其他」；不要編造圖片中不存在的資料。';

  const rawText = callGeminiMultimodal_(apiKey, prompt, mimeType, rawB64);
  if (!rawText) {
    throw new Error('AI 未能辨識圖片中的帳目資料，請改用手動輸入');
  }

  let parsed = null;
  try {
    const cleaned = String(rawText).replace(/```json|```/gi, '').trim();
    parsed = JSON.parse(cleaned);
  } catch (e) {
    const objMatch = String(rawText).match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        parsed = JSON.parse(objMatch[0]);
      } catch (e2) {}
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('AI 回傳格式異常，未能辨識收據資料，請改用手動輸入');
  }

  const draft = SharedCore.normalizeOcrDraft(parsed, activeLabels);
  draft.classification_source = 'gemini';
  draft.classification_confidence = draft.confidence;
  draft.classification_reason = 'Gemini 收據辨識信心度 ' + Math.round((Number(draft.confidence) || 0) * 100) + '%';
  return { ok: true, draft: draft };
}



function parseReceiptImage_(payload) {
  const startedAt = Date.now();
  recordAutomationEvent_({
    source: 'receipt_ocr',
    event_type: 'received',
    status: 'success',
    details: { stage: 'receipt_ocr_received' }
  });
  try {
    const result = parseReceiptImageInternal_(payload || {});
    recordAutomationEvent_({
      source: 'receipt_ocr',
      event_type: 'created',
      status: 'success',
      duration_ms: Date.now() - startedAt,
      details: {
        stage: 'receipt_ocr_completed',
        category: result.draft && result.draft.category,
        confidence: result.draft && result.draft.confidence
      }
    });
    return result;
  } catch (err) {
    recordAutomationEvent_({
      source: 'receipt_ocr',
      event_type: 'failed',
      status: 'failed',
      duration_ms: Date.now() - startedAt,
      error_code: err.message || 'receipt_ocr_failed',
      details: { stage: 'receipt_ocr_failed' }
    });
    throw err;
  }
}

/* ==================== FX, Dedup & Sheet Helpers ==================== */

let FX_RATES_MEMO_ = null;

/**
 * HKD conversion map for all supported currencies ({ CODE: HKD per 1 unit }).
 * Live rates from open.er-api.com cached 12h in CacheService; falls back to SharedCore.FALLBACK_FX_RATES.
 */
function getFxRatesMap_() {
  if (FX_RATES_MEMO_) return FX_RATES_MEMO_;
  const map = Object.assign({}, SharedCore.FALLBACK_FX_RATES);
  const cache = CacheService.getScriptCache();
  let ratesJson = cache.get('fx_hkd_rates');
  if (!ratesJson) {
    try {
      const res = UrlFetchApp.fetch('https://open.er-api.com/v6/latest/HKD', { muteHttpExceptions: true });
      if (res.getResponseCode() === 200) {
        const data = JSON.parse(res.getContentText());
        if (data && data.rates) {
          ratesJson = JSON.stringify(data.rates);
          cache.put('fx_hkd_rates', ratesJson, 43200);
        }
      }
    } catch (e) {}
  }
  if (ratesJson) {
    try {
      const perHkd = JSON.parse(ratesJson);
      SharedCore.SUPPORTED_CURRENCY_CODES.forEach(function (code) {
        if (code !== 'HKD' && perHkd[code] > 0) {
          map[code] = Math.round((1 / perHkd[code]) * 1000000) / 1000000;
        }
      });
    } catch (e) {}
  }
  FX_RATES_MEMO_ = map;
  return map;
}

function convertToHkd_(amountOrig, currency) {
  const amt = Number(amountOrig) || 0;
  const code = String(currency || 'HKD').toUpperCase();
  if (code === 'HKD') return { amount_hkd: Math.round(amt * 100) / 100, fx_rate: 1 };
  const rate = getFxRatesMap_()[code] || 1;
  return { amount_hkd: Math.round(amt * rate * 100) / 100, fx_rate: rate };
}

function getCapabilities_() {
  const props = PropertiesService.getScriptProperties();
  return {
    hasGemini: Boolean(String(props.getProperty('GEMINI_API_KEY') || '').trim()),
    hasIngestToken: Boolean(String(props.getProperty('INGEST_TOKEN') || '').trim()),
    trustFoundation: true,
    milestone65: true,
    backupSchemaVersion: 2,
    receiptAttachmentsEnabled: false,
    currencies: SharedCore.SUPPORTED_CURRENCY_CODES
  };
}

function findDuplicate_(incoming, existingList) {
  return SharedCore.findDuplicateTransaction(incoming, existingList);
}

function isGenericOctopusMerchant_(merchant) {
  return SharedCore.isGenericOctopusMerchant(merchant);
}

function isGenericPlaceholderMerchant_(merchant) {
  return SharedCore.isGenericPlaceholderMerchant(merchant);
}

function stripBalanceSuffix_(text) {
  return String(text || '')
    .replace(
      /(?:^|[\s，,。.;；])(?:(?:你的|您的|你嘅|您嘅)\s*)?(?:(?:新|剩餘|目前|現時|可用)\s*)?(?:餘額|餘值)\s*(?:為|是|係)?\s*[:：]?\s*(?:HK\$|HKD|\$)?\s*[\d,]+(?:\.\d{1,2})?\s*[。.]?/gi,
      ' '
    )
    .replace(
      /(?:^|[\s，,。.;；])(?:your\s+)?(?:(?:remaining|new|current|available)(?:\s+(?:balance|value))?|balance|value)(?:\s+is)?\s*[:：]?\s*(?:HK\$|HKD|\$)?\s*[\d,]+(?:\.\d{1,2})?\s*[。.]?/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanWalletMerchantLabel_(text) {
  return normalizeMerchant_(
    String(text || '')
      .replace(/(?:HK\$|HKD|\$)\s*[\d,]+(?:\.\d{1,2})?/gi, ' ')
      .replace(/\b(?:purchase|payment)\b/gi, ' ')
      .replace(/\s*[:：]\s*$/g, '')
      .replace(/^\s*[:：]\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function isAmountOnlyText_(text) {
  return SharedCore.isAmountOnlyText(text);
}

function parseWalletNotification_(title, subtitle, body) {
  const t = String(title || '').trim();
  const sub = String(subtitle || '').trim();
  const b = String(body || '').trim();
  const combined = [t, sub, b].filter(Boolean).join('\n');
  if (!combined) return null;

  const isOctopus =
    /octopus|八達通/i.test(t) ||
    (!t || /^(?:wallet|銀包|apple\s*pay)$/i.test(t)
      ? /octopus|八達通/i.test(combined)
      : /paid\s+with\s+octopus|八達通付款|八達通自動增值/i.test(combined));

  // Filter non-transaction notifications (low balance, card setup/verification, declined, entry tap without fare)
  if (isOctopus && SharedCore.isOctopusNonTransactionStateText(combined)) return null;
  if (/low\s+balance|balance\s+is\s+low|餘額不足|低餘額/i.test(combined)) return null;
  if (/declined|failed|unsuccessful|cancelled|rejected|未能付款|交易失敗|付款失敗|已被拒絕|被拒收|拒收|拒絕交易|交易被拒/i.test(combined)) return null;
  if (/ready\s+for\s+apple\s+pay|added\s+to\s+wallet|card\s+added|verification\s+code|驗證碼|已加入銀包|可以使用/i.test(combined)) return null;

  const cleanBody = stripBalanceSuffix_(b);
  const cleanSub = stripBalanceSuffix_(sub);
  const cleanCombined = stripBalanceSuffix_(combined);

  const amt =
    extractCurrencyAmount_(cleanSub) ||
    extractCurrencyAmount_(cleanBody) ||
    extractCurrencyAmount_(cleanCombined);
  if (!amt || !(amt.amount > 0)) return null;

  if (isOctopus) {
    // 1. Top-up / Auto-reload
    if (/add\s*value|auto[- ]?reload|top[- ]?up|reload|aavs|自動增值|增值/i.test(combined)) {
      return {
        source: 'octopus',
        type: 'transfer',
        merchant: '八達通增值',
        merchant_raw: combined.slice(0, 160),
        amount_orig: amt.amount,
        currency: amt.currency,
        payment_method: 'Apple Wallet 八達通',
        category_hint: '內部轉帳',
        status_hint: 'auto',
        note: '由 Apple Wallet 通知自動記錄'
      };
    }

    // 2. Transit (MTR / KMB / Citybus / Minibus / Ferry / Tram)
    if (/\b(?:mtr|kmb|citybus|nwfb|long\s*win|lrt|light\s*rail|railway|rail|tram|ferry|minibus|bus|transit)\b|港鐵|鐵路|九巴|城巴|新巴|龍運|輕鐵|電車|渡輪|小巴|巴士|交通/i.test(combined)) {
      let transitMerchant = '八達通交通';
      if (/mtr|港鐵|鐵路|railway|\brail\b/i.test(combined)) {
        transitMerchant = '港鐵 MTR';
      } else if (sub && !isGenericOctopusMerchant_(cleanSub) && !isAmountOnlyText_(cleanSub)) {
        transitMerchant = cleanWalletMerchantLabel_(cleanSub);
      } else if (/mtr|港鐵/i.test(combined)) {
        transitMerchant = '港鐵 MTR';
      } else if (/kmb|九巴/i.test(combined)) {
        transitMerchant = '九巴 KMB';
      } else if (/citybus|城巴/i.test(combined)) {
        transitMerchant = '城巴 Citybus';
      }
      return {
        source: 'octopus',
        type: 'expense',
        merchant: transitMerchant,
        merchant_raw: combined.slice(0, 160),
        amount_orig: amt.amount,
        currency: amt.currency,
        payment_method: 'Apple Wallet 八達通',
        category_hint: '交通',
        status_hint: 'auto',
        note: '由 Apple Wallet 通知自動記錄'
      };
    }

    // 3. General Octopus purchase
    const hasSpecificSub = Boolean(cleanSub && !isGenericOctopusMerchant_(cleanSub) && !isAmountOnlyText_(cleanSub));
    const merchant = hasSpecificSub ? cleanWalletMerchantLabel_(cleanSub) : '八達通消費';
    return {
      source: 'octopus',
      type: 'expense',
      merchant: merchant,
      merchant_raw: combined.slice(0, 160),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: 'Apple Wallet 八達通',
      category_hint: '',
      status_hint: hasSpecificSub ? '' : 'needs_review',
      note: '由 Apple Wallet 通知自動記錄'
    };
  }

  // Non-Octopus Apple Pay card notification (including in-app / online Apple Pay)
  const cardName = t || 'Apple Pay';
  let merchantCandidate = '';
  if (cleanSub && !isAmountOnlyText_(cleanSub)) {
    merchantCandidate = cleanSub;
  } else {
    const bodyLines = cleanBody.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    for (let i = 0; i < bodyLines.length; i++) {
      if (!isAmountOnlyText_(bodyLines[i])) {
        merchantCandidate = bodyLines[i];
        break;
      }
    }
  }
  const merchant = cleanWalletMerchantLabel_(merchantCandidate || 'Apple Pay 消費');
  const transferType = detectTransferType_(merchant, combined);

  return {
    source: 'apple_pay',
    type: transferType || 'expense',
    merchant: merchant,
    merchant_raw: combined.slice(0, 160),
    amount_orig: amt.amount,
    currency: amt.currency,
    payment_method: cardName,
    category_hint: transferType ? '內部轉帳' : '',
    status_hint: transferType ? 'auto' : '',
    note: '由 Apple Wallet 通知自動記錄'
  };
}

function findRecentOctopusPlaceholder_(incoming, existingList) {
  if (!incoming || incoming.source !== 'octopus' || !(Number(incoming.amount_hkd) > 0)) return null;
  const incTime = new Date(incoming.timestamp).getTime();
  if (isNaN(incTime)) return null;

  for (let i = existingList.length - 1; i >= 0; i--) {
    const item = existingList[i];
    if (!item || SharedCore.isDeletedTransaction(item) || item.source !== 'octopus') continue;
    if (Number(item.amount_hkd) !== 0 || item.status !== 'needs_review') continue;
    const itemTime = new Date(item.timestamp).getTime();
    if (isNaN(itemTime)) continue;
    const diffMin = Math.abs(incTime - itemTime) / 60000;
    if (diffMin <= 5) return item;
  }
  return null;
}

function findRecentOctopusForZeroDraft_(incoming, existingList) {
  if (!incoming || incoming.source !== 'octopus' || Number(incoming.amount_hkd) !== 0) return null;
  const incTime = new Date(incoming.timestamp).getTime();
  if (isNaN(incTime)) return null;

  for (let i = existingList.length - 1; i >= 0; i--) {
    const item = existingList[i];
    if (!item || SharedCore.isDeletedTransaction(item) || item.source !== 'octopus') continue;
    const itemTime = new Date(item.timestamp).getTime();
    if (isNaN(itemTime)) continue;
    const diffMin = Math.abs(incTime - itemTime) / 60000;
    const itemAmt = Number(item.amount_hkd) || 0;
    if (itemAmt > 0 && diffMin <= 2) return item;
    if (itemAmt === 0 && diffMin <= 1) return item;
  }
  return null;
}

function normalizeMerchant_(raw) {
  return String(raw || '未知商戶').replace(/\s+/g, ' ').trim().replace(/\s+(HK|HONG KONG|KOWLOON|NT)$/i, '').trim();
}

function detectTransferType_(merchant, rawText) {
  const s = (String(merchant || '') + ' ' + String(rawText || '')).toLowerCase();
  const kws = [
    'octopus add value', 'octopus top', 'aavs', '八達通自動增值', '八達通增值',
    'payme top', 'payme 增值', '增值 payme', 'payme from hsbc', 'payme 提現',
    'bank transfer was successful', 'from your payme wallet to your bank account',
    'card payment', 'autopay card', '信用卡還款', '繳付信用卡', '您已繳付信用卡款項', '繳付您的信用卡款項'
  ];
  for (let i = 0; i < kws.length; i++) {
    if (s.indexOf(kws[i]) !== -1) return 'transfer';
  }
  return null;
}

function parseAmount_(val) {
  return SharedCore.parseAmountValue(val);
}

function formatDateHkt_(dateObj) {
  const d = (dateObj instanceof Date && !isNaN(dateObj.getTime())) ? dateObj : new Date();
  return Utilities.formatDate(d, 'Asia/Hong_Kong', 'yyyy-MM-dd');
}

function formatTimestampHkt_(dateObj) {
  const d = (dateObj instanceof Date && !isNaN(dateObj.getTime())) ? dateObj : new Date();
  return Utilities.formatDate(d, 'Asia/Hong_Kong', "yyyy-MM-dd'T'HH:mm:ss'+08:00'");
}

function normalizeYearMonth_(val, tz) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz || 'Asia/Hong_Kong', 'yyyy-MM');
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}$/.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(0, 7);
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
      const parsed = new Date(s);
      if (!isNaN(parsed.getTime())) {
        return Utilities.formatDate(parsed, 'Asia/Hong_Kong', 'yyyy-MM');
      }
    }
    const m = s.match(/^(\d{4})[\/\-](\d{1,2})/);
    if (m) return m[1] + '-' + ('0' + m[2]).slice(-2);
  }
  return '';
}

function normalizeSheetCell_(header, val, ssTz) {
  if (header === 'last_run_ym') {
    if (val instanceof Date) {
      return Utilities.formatDate(val, ssTz || 'Asia/Hong_Kong', 'yyyy-MM');
    }
    if (typeof val === 'string') {
      return normalizeYearMonth_(val, ssTz);
    }
    return val === '' || val === null || val === undefined ? '' : String(val);
  }
  const isDateOnlyHeader = header === 'date' || header === 'cycle_start_date' || header === 'cycle_end_date' || header === 'statement_date' || header === 'due_date';
  if (val instanceof Date) {
    if (isDateOnlyHeader) {
      return Utilities.formatDate(val, ssTz || 'Asia/Hong_Kong', 'yyyy-MM-dd');
    }
    return formatTimestampHkt_(val);
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (isDateOnlyHeader && /^\d{4}-\d{2}-\d{2}T/.test(s)) {
      return formatDateHkt_(new Date(s));
    }
    if ((header === 'timestamp' || header === 'updated_at' || header === 'created_at' || header === 'deleted_at' || header === 'occurred_at' || header === 'undo_expires_at' || header === 'reverted_at' || header === 'paid_at' || header === 'reconciled_at') && /^\d{4}-\d{2}-\d{2}T/.test(s)) {
      const parsed = new Date(s);
      if (!isNaN(parsed.getTime())) {
        return formatTimestampHkt_(parsed);
      }
    }
  }
  return val;
}

function appendNote_(oldNote, tag) {
  if (!oldNote) return tag;
  return oldNote.indexOf(tag) !== -1 ? oldNote : oldNote + ' · ' + tag;
}

function readObjectsWithRow_(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const out = [];
  for (let r = 1; r < data.length; r++) {
    const obj = {};
    let hasAnyVal = false;
    for (let c = 0; c < headers.length; c++) {
      const cellVal = data[r][c];
      if (cellVal !== '' && cellVal !== null && cellVal !== undefined) hasAnyVal = true;
      obj[headers[c]] = normalizeSheetCell_(headers[c], cellVal, ssTz);
    }
    if (hasAnyVal) out.push({ obj: obj, rowNumber: r + 1 });
  }
  return out;
}

function readObjects_(sheetName) {
  return readObjectsWithRow_(sheetName).map(function (entry) { return entry.obj; });
}

function appendObject_(sheetName, obj) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
  const nextRow = Math.max(2, sheet.getLastRow() + 1);
  applyTextFormatsForColumns_(sheet, nextRow, 1, headers);
  const row = headers.map(function (h) { return sanitizeSheetValue_(h, obj ? obj[h] : ''); });
  sheet.getRange(nextRow, 1, 1, headers.length).setValues([row]);
}

function updateTransactionById_(id, updates, learnRule, options) {
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.TX);
    const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
    const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
    const data = sheet.getDataRange().getValues();
    const idCol = headers.indexOf('id');

    for (let r = 1; r < data.length; r++) {
      if (data[r][idCol] === id) {
        const currentRaw = {};
        headers.forEach(function (h, idx) {
          currentRaw[h] = normalizeSheetCell_(h, data[r][idx], ssTz);
        });
        const current = normalizeTransactionForOutput_(currentRaw);
        const earlyOptions = options || {};
        const mutationId = String(earlyOptions.clientMutationId || (updates && updates.client_mutation_id) || '');
        if (mutationId && String(current.client_mutation_id || '') === mutationId) {
          return {
            ok: true,
            transaction: current,
            rules: readObjects_(SHEETS.RULES),
            undo: null,
            idempotent: true
          };
        }
        if (SharedCore.isDeletedTransaction(current)) {
          throw new Error('此帳目已在回收桶，請先還原再編輯');
        }
        if (earlyOptions.expectedRowVersion !== undefined && earlyOptions.expectedRowVersion !== null && earlyOptions.expectedRowVersion !== '' &&
            Number(earlyOptions.expectedRowVersion) !== Number(current.row_version || 1)) {
          const conflictError = new Error('CONFLICT: 帳目已在其他裝置修改（目前版本 ' + current.row_version + '）');
          conflictError.code = 'ROW_VERSION_CONFLICT';
          throw conflictError;
        }
        const nextStatus = (updates && updates.status !== undefined && updates.status !== '')
          ? updates.status
          : 'verified';
        const merged = Object.assign({}, current, updates, { status: nextStatus });
        if (merged.type === 'transfer') {
          merged.category = '內部轉帳';
          merged.category_allocations_json = '';
        } else if (merged.type === 'income') {
          merged.category = '收入';
          merged.category_allocations_json = '';
        } else if (merged.type === 'investment') {
          merged.category = '投資儲蓄';
          merged.category_allocations_json = '';
        }

        if (merged.date) merged.date = String(merged.date).slice(0, 10);
        if (typeof merged.timestamp === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(merged.timestamp.trim())) {
          const tsParsed = new Date(merged.timestamp.trim());
          if (!isNaN(tsParsed.getTime())) merged.timestamp = formatTimestampHkt_(tsParsed);
        }
        const gross = Number(merged.amount_hkd) || 0;
        const rec = Math.min(gross, Math.max(0, Number(merged.recovered_hkd) || 0));
        merged.recovered_hkd = rec;
        merged.my_share_hkd = Math.round((gross - rec) * 100) / 100;
        merged.dedup_key = (merged.date || formatDateHkt_(new Date())) + '_' + gross.toFixed(2);
        merged.split_with = String(merged.split_with || '').trim();
        merged.linked_tx_id = String(merged.linked_tx_id || '').trim();
        merged.tags = SharedCore.normalizeTagsString(merged.tags || '');
        merged.split_expected_hkd = Math.round(Math.max(0, Number(merged.split_expected_hkd) || 0) * 100) / 100;
        if (mutationId) merged.client_mutation_id = mutationId;
        if (merged.category_allocations_json) {
          let allocationCheck = SharedCore.normalizeCategoryAllocations(merged.category_allocations_json, gross, merged.category);
          if (!allocationCheck.valid && updates.category_allocations_json === undefined && allocationCheck.totalAllocated > 0) {
            const scale = gross / allocationCheck.totalAllocated;
            const scaled = allocationCheck.allocations.map(function (item) {
              return { category: item.category, amount_hkd: Math.round(item.amount_hkd * scale * 100) / 100 };
            });
            const scaledTotal = scaled.reduce(function (sum, item) { return sum + item.amount_hkd; }, 0);
            if (scaled.length) scaled[scaled.length - 1].amount_hkd = Math.round((scaled[scaled.length - 1].amount_hkd + gross - scaledTotal) * 100) / 100;
            merged.category_allocations_json = JSON.stringify(scaled);
            allocationCheck = SharedCore.normalizeCategoryAllocations(merged.category_allocations_json, gross, merged.category);
          }
          if (!allocationCheck.valid) {
            throw new Error('分類分配總額必須等於交易總額（尚差 HK$' + allocationCheck.remaining.toFixed(2) + '）');
          }
          merged.category_allocations_json = JSON.stringify(allocationCheck.allocations);
          if (allocationCheck.allocations.length) merged.category = allocationCheck.allocations[0].category;
        }
        const updateOptions = options || {};
        if (
          updateOptions.actor === 'user' &&
          updates.classification_source === undefined &&
          (merged.category !== current.category || merged.type !== current.type)
        ) {
          setClassification_(merged, 'manual', 1, '用戶手動修改分類');
        }
        touchTransactionMetadata_(current, merged);

        applyTextFormatsForColumns_(sheet, r + 1, 1, headers);
        const rowVals = headers.map(function (h) { return sanitizeSheetValue_(h, merged[h]); });
        sheet.getRange(r + 1, 1, 1, headers.length).setValues([rowVals]);
        invalidateBootstrapCache_();

        if (learnRule && merged.merchant && merged.type !== 'income' && !isGenericPlaceholderMerchant_(merged.merchant)) {
          upsertRule_({
            pattern: merged.merchant,
            match_type: 'contains',
            category: merged.category,
            type: merged.type,
            normalized_name: merged.merchant
          });
        }
        const auditResult = auditTransactionPairs_(
          [{ before: current, after: normalizeTransactionForOutput_(merged) }],
          {
            actor: updateOptions.actor || 'user',
            action: updateOptions.action || 'update_transaction',
            label: updateOptions.label || '復原修改'
          }
        );
        return {
          ok: true,
          transaction: normalizeTransactionForOutput_(merged),
          rules: readObjects_(SHEETS.RULES),
          undo: auditResult.undo,
          actionGroupId: auditResult.actionGroupId
        };
      }
    }
    throw new Error('找不到帳目 ID: ' + id);
  }, 15000);
}

function softDeleteTransactions_(ids, actor, options) {
  const cleanIds = Array.from(new Set((Array.isArray(ids) ? ids : [ids]).map(function (id) {
    return String(id || '').trim();
  }).filter(Boolean)));
  if (!cleanIds.length) {
    return { ok: true, deletedCount: 0, transactions: [], undo: null };
  }
  const deleteOpts = options || {};
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.TX);
    if (!sheet || sheet.getLastRow() <= 1) {
      return { ok: true, deletedCount: 0, transactions: [], undo: null };
    }
    const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
    const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
    const data = sheet.getDataRange().getValues();
    const idCol = headers.indexOf('id');
    const idSet = {};
    cleanIds.forEach(function (id) { idSet[id] = true; });
    const deletedAt = nowHkt_();
    const pairs = [];
    const deletedTransactions = [];
    const modifiedRows = [];

    for (let r = 1; r < data.length; r++) {
      const rowId = String(data[r][idCol] || '');
      if (!idSet[rowId]) continue;
      const beforeRaw = {};
      headers.forEach(function (header, idx) {
        beforeRaw[header] = normalizeSheetCell_(header, data[r][idx], ssTz);
      });
      const before = normalizeTransactionForOutput_(beforeRaw);
      const deleteOptions = options || {};
      if (deleteOptions.clientMutationId && String(before.client_mutation_id || '') === String(deleteOptions.clientMutationId) && SharedCore.isDeletedTransaction(before)) {
        deletedTransactions.push(before);
        continue;
      }
      if (SharedCore.isDeletedTransaction(before)) continue;
      if (deleteOptions.expectedRowVersion !== undefined && deleteOptions.expectedRowVersion !== null && deleteOptions.expectedRowVersion !== '' &&
          Number(deleteOptions.expectedRowVersion) !== Number(before.row_version || 1)) {
        throw new Error('CONFLICT: 帳目已在其他裝置修改（目前版本 ' + before.row_version + '）');
      }
      const after = Object.assign({}, before, {
        deleted_at: deletedAt,
        deleted_by: actor || 'user',
        client_mutation_id: deleteOptions.clientMutationId || before.client_mutation_id || ''
      });
      touchTransactionMetadata_(before, after, deletedAt);
      const rowVals = headers.map(function (header) { return sanitizeSheetValue_(header, after[header]); });
      data[r] = rowVals;
      modifiedRows.push({ rowIndex: r, rowVals: rowVals });
      const normalizedAfter = normalizeTransactionForOutput_(after);
      pairs.push({ before: before, after: normalizedAfter });
      deletedTransactions.push(normalizedAfter);
    }

    if (modifiedRows.length === 1) {
      const only = modifiedRows[0];
      applyTextFormatsForColumns_(sheet, only.rowIndex + 1, 1, headers);
      sheet.getRange(only.rowIndex + 1, 1, 1, headers.length).setValues([only.rowVals]);
    } else if (modifiedRows.length > 1) {
      const modifiedSet = {};
      modifiedRows.forEach(function (m) { modifiedSet[m.rowIndex] = true; });
      for (let r = 1; r < data.length; r++) {
        if (modifiedSet[r]) continue;
        data[r] = headers.map(function (header, idx) {
          const val = TEXT_ONLY_DATE_HEADERS_[header]
            ? normalizeSheetCell_(header, data[r][idx], ssTz)
            : data[r][idx];
          return sanitizeSheetValue_(header, val);
        });
      }
      applyTextFormatsForColumns_(sheet, 2, data.length - 1, headers);
      sheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
    }

    if (pairs.length) invalidateBootstrapCache_();
    const auditResult = auditTransactionPairs_(pairs, {
      actor: actor || 'user',
      action: deleteOpts.action || (pairs.length > 1 ? 'batch_delete_transactions' : 'delete_transaction'),
      label: deleteOpts.label || (pairs.length > 1 ? '復原批量刪除' : '復原刪除'),
      details: deleteOpts.details || {}
    });
    return {
      ok: true,
      deletedCount: pairs.length,
      transactions: deletedTransactions,
      undo: auditResult.undo,
      actionGroupId: auditResult.actionGroupId
    };
  }, 15000);
}

function deleteTransaction_(id, payload) {
  const opts = payload || {};
  return softDeleteTransactions_([id], 'user', {
    clientMutationId: opts.clientMutationId || opts.client_mutation_id || '',
    expectedRowVersion: opts.expectedRowVersion
  });
}



const PAYME_CHINESE_REPROCESS_20261223_KEY_ = 'payme_chinese_reprocess_20261223_done';

function paymeChineseReprocessGateDone_(settingsMap) {
  const raw = settingsMap ? settingsMap[PAYME_CHINESE_REPROCESS_20261223_KEY_] : getSetting_(PAYME_CHINESE_REPROCESS_20261223_KEY_);
  return parseCleanupDoneFlag_(raw);
}

function isChinesePaymeTemplate_(subject, body) {
  const text = String(subject || '') + '\n' + String(body || '');
  return /(?:你已向.+?(?:過數|付款|轉賬|轉帳)|你已付款(?:俾|給|予).+|你已收到.+?(?:過數|付款|轉賬|轉帳)|.+?(?:已)?向你(?:過數|付款|轉賬|轉帳)|你已增值\s*PayMe|成功增值.*PayMe|已為\s*PayMe\s*增值|銀行轉賬成功|你已轉賬至銀行|從\s*PayMe\s*錢包轉至銀行)/.test(text);
}

/**
 * One-time reprocess for Chinese PayMe mail that the English-only parser
 * skipped and Gmail sync may already have labelled AutoLedger/Processed.
 * Scope is deliberately narrow: official PayMe sender, last 7 days, Chinese
 * transaction templates only. Exact gmail_<id> source_ref and the shared
 * planner prevent duplicates; wrong-type Angus-style rows are corrected in
 * place with audit instead of creating a second row.
 */
function runPaymeChineseReprocess20261223_(trigger, settingsMap) {
  const emptyResult = {
    count: 0,
    createdCount: 0,
    correctedCount: 0,
    skippedCount: 0,
    alreadyDone: false,
    trigger: trigger || ''
  };
  try {
    ensureTrustFoundation_();
    if (paymeChineseReprocessGateDone_(settingsMap)) {
      emptyResult.alreadyDone = true;
      return emptyResult;
    }
    return withScriptLock_(function () {
      if (paymeChineseReprocessGateDone_()) {
        emptyResult.alreadyDone = true;
        return emptyResult;
      }

      const query = 'from:no-reply-payme@notification.hsbc.com.hk newer_than:7d';
      const threads = GmailApp.search(query, 0, 50);
      const messages = [];
      for (let i = 0; i < threads.length; i++) {
        const threadMessages = threads[i].getMessages();
        for (let j = 0; j < threadMessages.length; j++) {
          const msg = threadMessages[j];
          const subject = msg.getSubject() || '';
          const sender = msg.getFrom() || '';
          if (String(sender).toLowerCase().indexOf('no-reply-payme@notification.hsbc.com.hk') === -1) continue;
          const body = extractCleanEmailText_(msg);
          if (!isChinesePaymeTemplate_(subject, body)) continue;
          const parsed = parseHsbcOrPaymeText_(body, subject, sender);
          if (!parsed) continue;
          const timestamp = formatTimestampHkt_(msg.getDate());
          messages.push({
            body: body,
            subject: subject,
            sender: sender,
            timestamp: timestamp,
            date: timestamp.slice(0, 10),
            sourceRef: 'gmail_' + msg.getId(),
            parsed: parsed
          });
        }
      }
      messages.sort(function (a, b) { return String(a.timestamp).localeCompare(String(b.timestamp)); });

      const transactions = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
      const expenseCandidates = messages.filter(function (m) {
        return SharedCore.isPaymeThirdPartyExpense(m.parsed);
      });
      const plan = SharedCore.planPaymeChineseReprocess(transactions, expenseCandidates);
      const decisionByRef = {};
      plan.decisions.forEach(function (decision) {
        if (decision.sourceRef) decisionByRef[decision.sourceRef] = decision;
      });
      const txById = {};
      transactions.forEach(function (tx) { if (tx && tx.id) txById[String(tx.id)] = tx; });

      let createdCount = 0;
      let correctedCount = 0;
      let skippedCount = 0;

      messages.forEach(function (message) {
        const parsed = message.parsed;
        const isExpense = SharedCore.isPaymeThirdPartyExpense(parsed);
        const decision = isExpense ? decisionByRef[message.sourceRef] : null;

        if (decision && decision.action === 'skip') {
          skippedCount++;
          return;
        }

        if (decision && decision.action === 'correct') {
          const existing = txById[String(decision.id || '')] || {};
          const classifyCandidate = {
            source: 'payme',
            type: 'expense',
            merchant: parsed.merchant,
            merchant_raw: parsed.merchant_raw || parsed.merchant,
            note: parsed.note || '',
            amount_hkd: Number(parsed.amount_orig) || 0,
            category: '',
            classification_source: parsed.classification_source || '',
            classification_confidence: parsed.classification_confidence === undefined ? '' : parsed.classification_confidence,
            classification_reason: parsed.classification_reason || 'PayMe 俾第三者固定計支出',
            payme_third_party_expense: true
          };
          classifyIncomingTransaction_(classifyCandidate, parsed.status_hint || '');
          updateTransactionById_(decision.id, {
            source: 'payme',
            type: 'expense',
            merchant: classifyCandidate.merchant || parsed.merchant,
            merchant_raw: parsed.merchant_raw || existing.merchant_raw || parsed.merchant,
            category: classifyCandidate.category || '其他',
            category_allocations_json: '',
            amount_orig: Number(parsed.amount_orig) || Number(existing.amount_orig) || 0,
            currency: 'HKD',
            fx_rate: 1,
            amount_hkd: Number(parsed.amount_orig) || Number(existing.amount_hkd) || 0,
            payment_method: 'PayMe',
            status: classifyCandidate.status || 'needs_review',
            note: parsed.note || existing.note || '',
            source_ref: existing.source_ref || message.sourceRef,
            timestamp: existing.timestamp || message.timestamp,
            date: existing.date || message.date,
            classification_source: classifyCandidate.classification_source || 'fallback',
            classification_confidence: classifyCandidate.classification_confidence,
            classification_reason: classifyCandidate.classification_reason || 'PayMe 俾第三者固定計支出；中文通知補帳更正'
          }, false, {
            actor: 'system',
            action: 'backfill_payme_chinese_20261223',
            label: '復原 PayMe 中文補帳更正'
          });
          correctedCount++;
          return;
        }

        const result = processIncomingTransaction_({
          raw_text: message.body,
          subject: message.subject,
          sender: message.sender,
          timestamp: message.timestamp,
          source_ref: message.sourceRef,
          automation_source: 'gmail'
        });
        if (result && result.action === 'created') {
          if (isExpense) createdCount++;
        } else {
          skippedCount++;
        }
      });

      const count = createdCount + correctedCount;
      const completedAt = nowHkt_();
      setSetting_(PAYME_CHINESE_REPROCESS_20261223_KEY_, JSON.stringify({
        done: true,
        completed_at: completedAt,
        count: count,
        created_count: createdCount,
        corrected_count: correctedCount,
        skipped_count: skippedCount,
        trigger: trigger || ''
      }));
      invalidateBootstrapCache_();
      recordAutomationEvent_({
        source: 'gmail',
        event_type: 'sync_completed',
        status: 'success',
        added_count: createdCount,
        skipped_count: skippedCount,
        details: {
          stage: 'payme_chinese_reprocess_20261223_completed',
          count: count,
          created_count: createdCount,
          corrected_count: correctedCount,
          skipped_count: skippedCount,
          message: 'One-time Chinese PayMe reprocess completed for official PayMe mail from the last 7 days.'
        }
      });
      return {
        count: count,
        createdCount: createdCount,
        correctedCount: correctedCount,
        skippedCount: skippedCount,
        completedAt: completedAt,
        alreadyDone: false,
        trigger: trigger || ''
      };
    }, 30000);
  } catch (err) {
    try {
      recordAutomationEvent_({
        source: 'gmail',
        event_type: 'sync_failed',
        status: 'failed',
        error_code: err && err.message ? err.message : 'payme_chinese_reprocess_failed',
        details: {
          stage: 'payme_chinese_reprocess_20261223_failed',
          message: 'One-time Chinese PayMe reprocess failed; gate left unset for retry.'
        }
      });
    } catch (logErr) {}
    try { console.error('Chinese PayMe reprocess failed:', redactSecrets_(err && err.message)); } catch (e) {}
    return Object.assign({}, emptyResult, { error: redactSecrets_((err && err.message) || err || 'payme_chinese_reprocess_failed').slice(0, 200) });
  }
}

const RECURRING_DUPLICATE_CLEANUP_20261213_KEY_ = 'recurring_duplicate_cleanup_20261213_done';

function parseCleanupDoneFlag_(rawVal) {
  const raw = String(rawVal || '').trim();
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return Boolean(parsed && parsed.done);
  } catch (e) {
    return true;
  }
}

function recurringDuplicateCleanupGateDone_(settingsMap) {
  const raw = settingsMap ? settingsMap[RECURRING_DUPLICATE_CLEANUP_20261213_KEY_] : getSetting_(RECURRING_DUPLICATE_CLEANUP_20261213_KEY_);
  return parseCleanupDoneFlag_(raw);
}

function repairRecurringLastRunForCleanup_(recurringIds, yearMonth) {
  const wanted = {};
  (recurringIds || []).forEach(function (id) { if (id) wanted[String(id)] = true; });
  if (!Object.keys(wanted).length) return 0;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const headers = ['id', 'name', 'day_of_month', 'amount', 'currency', 'category', 'type', 'payment_method', 'active', 'last_run_ym'];
  const sheet = ensureSheet_(ss, SHEETS.RECURRING, headers, '#312E81');
  const actualHeaders = ensureColumns_(sheet, headers, '#312E81');
  if (sheet.getLastRow() <= 1) return 0;
  const idCol = actualHeaders.indexOf('id');
  const lastRunCol = actualHeaders.indexOf('last_run_ym');
  if (idCol === -1 || lastRunCol === -1) return 0;
  const data = sheet.getDataRange().getValues();
  let repaired = 0;
  for (let r = 1; r < data.length; r++) {
    if (!wanted[String(data[r][idCol] || '')]) continue;
    const next = SharedCore.maxRecurringYearMonth(data[r][lastRunCol], yearMonth);
    if (String(data[r][lastRunCol] || '') !== next) {
      sheet.getRange(r + 1, lastRunCol + 1).setNumberFormat('@').setValue(next);
      repaired++;
    }
  }
  return repaired;
}

function runRecurringDuplicateCleanup20261213_(trigger, settingsMap) {
  const emptyResult = {
    count: 0,
    deletedCount: 0,
    deletions: [],
    kept: [],
    alreadyDone: false,
    trigger: trigger || ''
  };
  try {
    ensureTrustFoundation_();
    if (recurringDuplicateCleanupGateDone_(settingsMap)) {
      emptyResult.alreadyDone = true;
      return emptyResult;
    }
    return withScriptLock_(function () {
      // Re-check under lock directly from Settings sheet.
      if (recurringDuplicateCleanupGateDone_()) {
        emptyResult.alreadyDone = true;
        return emptyResult;
      }
      const recurring = readObjects_(SHEETS.RECURRING);
      const transactions = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
      const plan = SharedCore.planDuplicateRecurringCleanup(recurring, transactions, {
        yearMonth: '2026-12',
        duplicateDate: '2026-12-13'
      });

      repairRecurringLastRunForCleanup_(plan.repairRecurringIds, plan.yearMonth);

      let deleteResult = { deletedCount: 0, actionGroupId: '', undo: null };
      if (plan.deleteIds.length) {
        deleteResult = softDeleteTransactions_(plan.deleteIds, 'system', {
          alreadyLocked: true,
          action: 'cleanup_duplicate_recurring_20261213',
          label: '復原重複固定支出清理',
          details: {
            message: 'Approved one-time cleanup of duplicate monthly recurring expenses created/dated 2026-12-13; originals kept, duplicates soft-deleted to trash.',
            reason: 'duplicate_recurring_20261213',
            stage: 'recurring_duplicate_cleanup',
            count: plan.deleteIds.length
          }
        });
        if (Number(deleteResult.deletedCount) !== plan.deleteIds.length) {
          throw new Error('Recurring duplicate cleanup deleted ' + deleteResult.deletedCount + ' of ' + plan.deleteIds.length + ' planned rows');
        }
      }

      const completedAt = nowHkt_();
      setSetting_(RECURRING_DUPLICATE_CLEANUP_20261213_KEY_, JSON.stringify({
        done: true,
        completed_at: completedAt,
        count: Number(deleteResult.deletedCount) || 0,
        trigger: trigger || ''
      }));
      invalidateBootstrapCache_();
      recordAutomationEvent_({
        source: 'recurring',
        event_type: 'sync_completed',
        status: 'success',
        skipped_count: Number(deleteResult.deletedCount) || 0,
        details: {
          stage: 'recurring_duplicate_cleanup_20261213_completed',
          count: Number(deleteResult.deletedCount) || 0,
          message: 'One-time duplicate recurring cleanup completed; duplicates soft-deleted to trash.'
        }
      });
      return {
        count: Number(deleteResult.deletedCount) || 0,
        deletedCount: Number(deleteResult.deletedCount) || 0,
        deletions: plan.deletions,
        kept: plan.kept,
        repairRecurringIds: plan.repairRecurringIds,
        actionGroupId: deleteResult.actionGroupId || '',
        undo: deleteResult.undo || null,
        completedAt: completedAt,
        alreadyDone: false,
        trigger: trigger || ''
      };
    }, 30000);
  } catch (err) {
    try {
      recordAutomationEvent_({
        source: 'recurring',
        event_type: 'sync_failed',
        status: 'failed',
        error_code: err && err.message ? err.message : 'recurring_duplicate_cleanup_failed',
        details: {
          stage: 'recurring_duplicate_cleanup_20261213_failed',
          message: 'One-time duplicate recurring cleanup failed; gate left unset for retry.'
        }
      });
    } catch (logErr) {}
    try { console.error('Recurring duplicate cleanup failed:', redactSecrets_(err && err.message)); } catch (e) {}
    return Object.assign({}, emptyResult, { error: redactSecrets_((err && err.message) || err || 'cleanup_failed').slice(0, 200) });
  }
}

const OCTOPUS_JOURNEY_ENTRY_CLEANUP_20261216_KEY_ = 'octopus_journey_entry_cleanup_20261216_done';

function octopusJourneyEntryCleanupGateDone_(settingsMap) {
  const raw = settingsMap ? settingsMap[OCTOPUS_JOURNEY_ENTRY_CLEANUP_20261216_KEY_] : getSetting_(OCTOPUS_JOURNEY_ENTRY_CLEANUP_20261216_KEY_);
  return parseCleanupDoneFlag_(raw);
}

function runOctopusJourneyEntryCleanup20261216_(trigger, settingsMap) {
  const emptyResult = {
    count: 0,
    deletedCount: 0,
    deletions: [],
    alreadyDone: false,
    trigger: trigger || ''
  };
  try {
    ensureTrustFoundation_();
    if (octopusJourneyEntryCleanupGateDone_(settingsMap)) {
      emptyResult.alreadyDone = true;
      return emptyResult;
    }
    return withScriptLock_(function () {
      if (octopusJourneyEntryCleanupGateDone_()) {
        emptyResult.alreadyDone = true;
        return emptyResult;
      }
      const transactions = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
      const plan = SharedCore.planOctopusJourneyEntryCleanup(transactions, {
        date: '2026-12-16',
        amountHkd: 92.4,
        tolerance: 0.01
      });

      let deleteResult = { deletedCount: 0, actionGroupId: '', undo: null };
      if (plan.deleteIds.length) {
        deleteResult = softDeleteTransactions_(plan.deleteIds, 'system', {
          alreadyLocked: true,
          action: 'cleanup_octopus_journey_entry_20261216',
          label: '復原八達通入閘誤入清理',
          details: {
            message: 'One-time cleanup of Octopus MTR entry-tap balance mistakenly recorded as an expense on 2026-12-16; soft-deleted to trash only.',
            reason: 'octopus_journey_entry_20261216',
            stage: 'octopus_journey_entry_cleanup',
            count: plan.deleteIds.length
          }
        });
        if (Number(deleteResult.deletedCount) !== plan.deleteIds.length) {
          throw new Error('Octopus journey entry cleanup deleted ' + deleteResult.deletedCount + ' of ' + plan.deleteIds.length + ' planned rows');
        }
      }

      const completedAt = nowHkt_();
      setSetting_(OCTOPUS_JOURNEY_ENTRY_CLEANUP_20261216_KEY_, JSON.stringify({
        done: true,
        completed_at: completedAt,
        count: Number(deleteResult.deletedCount) || 0,
        trigger: trigger || ''
      }));
      invalidateBootstrapCache_();
      recordAutomationEvent_({
        source: 'apple_wallet',
        event_type: 'sync_completed',
        status: 'success',
        skipped_count: Number(deleteResult.deletedCount) || 0,
        details: {
          stage: 'octopus_journey_entry_cleanup_20261216_completed',
          count: Number(deleteResult.deletedCount) || 0,
          message: 'One-time Octopus journey-entry cleanup completed; erroneous balance row soft-deleted to trash if present.'
        }
      });
      return {
        count: Number(deleteResult.deletedCount) || 0,
        deletedCount: Number(deleteResult.deletedCount) || 0,
        deletions: plan.deletions,
        actionGroupId: deleteResult.actionGroupId || '',
        undo: deleteResult.undo || null,
        completedAt: completedAt,
        alreadyDone: false,
        trigger: trigger || ''
      };
    }, 30000);
  } catch (err) {
    try {
      recordAutomationEvent_({
        source: 'apple_wallet',
        event_type: 'sync_failed',
        status: 'failed',
        error_code: err && err.message ? err.message : 'octopus_journey_entry_cleanup_failed',
        details: {
          stage: 'octopus_journey_entry_cleanup_20261216_failed',
          message: 'One-time Octopus journey-entry cleanup failed; gate left unset for retry.'
        }
      });
    } catch (logErr) {}
    try { console.error('Octopus journey entry cleanup failed:', redactSecrets_(err && err.message)); } catch (e) {}
    return Object.assign({}, emptyResult, { error: redactSecrets_((err && err.message) || err || 'cleanup_failed').slice(0, 200) });
  }
}

const OCTOPUS_ACCESS_TAP_CLEANUP_20261217_KEY_ = 'octopus_access_tap_cleanup_20261217_done';

function octopusAccessTapCleanupGateDone_(settingsMap) {
  const raw = settingsMap ? settingsMap[OCTOPUS_ACCESS_TAP_CLEANUP_20261217_KEY_] : getSetting_(OCTOPUS_ACCESS_TAP_CLEANUP_20261217_KEY_);
  return parseCleanupDoneFlag_(raw);
}

function runOctopusAccessTapCleanup20261217_(trigger, settingsMap) {
  const emptyResult = {
    count: 0,
    deletedCount: 0,
    deletions: [],
    alreadyDone: false,
    trigger: trigger || ''
  };
  try {
    ensureTrustFoundation_();
    if (octopusAccessTapCleanupGateDone_(settingsMap)) {
      emptyResult.alreadyDone = true;
      return emptyResult;
    }
    return withScriptLock_(function () {
      if (octopusAccessTapCleanupGateDone_()) {
        emptyResult.alreadyDone = true;
        return emptyResult;
      }
      const transactions = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
      const plan = SharedCore.planOctopusAccessTapCleanup(transactions, {
        date: '2026-12-17',
        amountHkd: 3.5,
        tolerance: 0.01
      });

      let deleteResult = { deletedCount: 0, actionGroupId: '', undo: null };
      if (plan.deleteIds.length) {
        deleteResult = softDeleteTransactions_(plan.deleteIds, 'system', {
          alreadyLocked: true,
          action: 'cleanup_octopus_access_tap_20261217',
          label: '復原八達通入屋苑拍卡誤入清理',
          details: {
            message: 'One-time cleanup of Octopus housing-estate access tap mistakenly recorded as an expense on 2026-12-17; soft-deleted to trash only.',
            reason: 'octopus_access_tap_20261217',
            stage: 'octopus_access_tap_cleanup',
            count: plan.deleteIds.length
          }
        });
        if (Number(deleteResult.deletedCount) !== plan.deleteIds.length) {
          throw new Error('Octopus access tap cleanup deleted ' + deleteResult.deletedCount + ' of ' + plan.deleteIds.length + ' planned rows');
        }
      }

      const completedAt = nowHkt_();
      setSetting_(OCTOPUS_ACCESS_TAP_CLEANUP_20261217_KEY_, JSON.stringify({
        done: true,
        completed_at: completedAt,
        count: Number(deleteResult.deletedCount) || 0,
        trigger: trigger || ''
      }));
      invalidateBootstrapCache_();
      recordAutomationEvent_({
        source: 'apple_wallet',
        event_type: 'sync_completed',
        status: 'success',
        skipped_count: Number(deleteResult.deletedCount) || 0,
        details: {
          stage: 'octopus_access_tap_cleanup_20261217_completed',
          count: Number(deleteResult.deletedCount) || 0,
          message: 'One-time Octopus access-tap cleanup completed; erroneous access row soft-deleted to trash if present.'
        }
      });
      return {
        count: Number(deleteResult.deletedCount) || 0,
        deletedCount: Number(deleteResult.deletedCount) || 0,
        deletions: plan.deletions,
        actionGroupId: deleteResult.actionGroupId || '',
        undo: deleteResult.undo || null,
        completedAt: completedAt,
        alreadyDone: false,
        trigger: trigger || ''
      };
    }, 30000);
  } catch (err) {
    try {
      recordAutomationEvent_({
        source: 'apple_wallet',
        event_type: 'sync_failed',
        status: 'failed',
        error_code: err && err.message ? err.message : 'octopus_access_tap_cleanup_failed',
        details: {
          stage: 'octopus_access_tap_cleanup_20261217_failed',
          message: 'One-time Octopus access-tap cleanup failed; gate left unset for retry.'
        }
      });
    } catch (logErr) {}
    try { console.error('Octopus access tap cleanup failed:', redactSecrets_(err && err.message)); } catch (e) {}
    return Object.assign({}, emptyResult, { error: redactSecrets_((err && err.message) || err || 'cleanup_failed').slice(0, 200) });
  }
}

const OCTOPUS_EXIT_BALANCE_CORRECTION_20261216_KEY_ = 'octopus_exit_balance_correction_20261216_done';

function octopusExitBalanceCorrectionGateDone_(settingsMap) {
  const raw = settingsMap ? settingsMap[OCTOPUS_EXIT_BALANCE_CORRECTION_20261216_KEY_] : getSetting_(OCTOPUS_EXIT_BALANCE_CORRECTION_20261216_KEY_);
  return parseCleanupDoneFlag_(raw);
}

function runOctopusExitBalanceCorrection20261216_(trigger, settingsMap) {
  const emptyResult = {
    count: 0,
    correctedCount: 0,
    corrections: [],
    alreadyDone: false,
    trigger: trigger || ''
  };
  try {
    ensureTrustFoundation_();
    if (octopusExitBalanceCorrectionGateDone_(settingsMap)) {
      emptyResult.alreadyDone = true;
      return emptyResult;
    }
    return withScriptLock_(function () {
      if (octopusExitBalanceCorrectionGateDone_()) {
        emptyResult.alreadyDone = true;
        return emptyResult;
      }

      const transactions = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
      const plan = SharedCore.planOctopusExitBalanceCorrection(transactions, {
        date: '2026-12-16',
        recordedAmountHkd: 86.5,
        correctAmountHkd: 5.9,
        tolerance: 0.01
      });

      let correctedCount = 0;
      let actionGroupId = '';
      let undo = null;
      if (plan.corrections.length) {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const sheet = ss.getSheetByName(SHEETS.TX);
        if (!sheet || sheet.getLastRow() <= 1) {
          throw new Error('Octopus exit balance correction could not find the transaction sheet rows');
        }
        const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
        const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
        const data = sheet.getDataRange().getValues();
        const idCol = headers.indexOf('id');
        const correctionById = {};
        plan.corrections.forEach(function (correction) {
          correctionById[correction.id] = correction;
        });

        // Prevalidate every planned row before writing any of them.
        const prepared = [];
        for (let r = 1; r < data.length; r++) {
          const rowId = String(data[r][idCol] || '');
          const correction = correctionById[rowId];
          if (!correction) continue;
          const beforeRaw = {};
          headers.forEach(function (header, idx) {
            beforeRaw[header] = normalizeSheetCell_(header, data[r][idx], ssTz);
          });
          const before = normalizeTransactionForOutput_(beforeRaw);
          const recheck = SharedCore.planOctopusExitBalanceCorrection([before], {
            date: '2026-12-16',
            recordedAmountHkd: 86.5,
            correctAmountHkd: 5.9,
            tolerance: 0.01
          });
          if (recheck.count !== 1) continue;
          const after = Object.assign({}, before, recheck.corrections[0].updates);
          touchTransactionMetadata_(before, after);
          prepared.push({
            rowIndex: r,
            before: before,
            after: normalizeTransactionForOutput_(after)
          });
        }
        if (prepared.length !== plan.corrections.length) {
          throw new Error('Octopus exit balance correction prepared ' + prepared.length + ' of ' + plan.corrections.length + ' planned rows');
        }

        prepared.forEach(function (item) {
          applyTextFormatsForColumns_(sheet, item.rowIndex + 1, 1, headers);
          const rowVals = headers.map(function (header) {
            return sanitizeSheetValue_(header, item.after[header]);
          });
          sheet.getRange(item.rowIndex + 1, 1, 1, headers.length).setValues([rowVals]);
        });
        correctedCount = prepared.length;
        invalidateBootstrapCache_();
        const auditResult = auditTransactionPairs_(
          prepared.map(function (item) { return { before: item.before, after: item.after }; }),
          {
            actor: 'system',
            action: 'correct_octopus_exit_balance_20261216',
            label: '復原八達通出閘車費更正',
            details: {
              message: 'One-time correction of Octopus exit notification on 2026-12-16: HK$5.90 railway fare was recorded as HK$86.50 new balance; updated in place.',
              reason: 'octopus_exit_balance_20261216',
              stage: 'octopus_exit_balance_correction',
              count: correctedCount
            }
          }
        );
        actionGroupId = auditResult.actionGroupId || '';
        undo = auditResult.undo || null;
      }

      const completedAt = nowHkt_();
      setSetting_(OCTOPUS_EXIT_BALANCE_CORRECTION_20261216_KEY_, JSON.stringify({
        done: true,
        completed_at: completedAt,
        count: correctedCount,
        trigger: trigger || ''
      }));
      invalidateBootstrapCache_();
      recordAutomationEvent_({
        source: 'apple_wallet',
        event_type: 'sync_completed',
        status: 'success',
        skipped_count: correctedCount,
        details: {
          stage: 'octopus_exit_balance_correction_20261216_completed',
          count: correctedCount,
          message: 'One-time Octopus exit balance correction completed; HK$86.50 balance row updated to HK$5.90 fare if present.'
        }
      });
      return {
        count: correctedCount,
        correctedCount: correctedCount,
        corrections: plan.corrections,
        actionGroupId: actionGroupId,
        undo: undo,
        completedAt: completedAt,
        alreadyDone: false,
        trigger: trigger || ''
      };
    }, 30000);
  } catch (err) {
    try {
      recordAutomationEvent_({
        source: 'apple_wallet',
        event_type: 'sync_failed',
        status: 'failed',
        error_code: err && err.message ? err.message : 'octopus_exit_balance_correction_failed',
        details: {
          stage: 'octopus_exit_balance_correction_20261216_failed',
          message: 'One-time Octopus exit balance correction failed; gate left unset for retry.'
        }
      });
    } catch (logErr) {}
    try { console.error('Octopus exit balance correction failed:', redactSecrets_(err && err.message)); } catch (e) {}
    return Object.assign({}, emptyResult, { error: redactSecrets_((err && err.message) || err || 'correction_failed').slice(0, 200) });
  }
}

function restoreTransactions_(ids) {
  const cleanIds = Array.from(new Set((Array.isArray(ids) ? ids : [ids]).map(function (id) {
    return String(id || '').trim();
  }).filter(Boolean)));
  if (!cleanIds.length) return { ok: true, restoredCount: 0, transactions: [], undo: null };
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.TX);
    if (!sheet || sheet.getLastRow() <= 1) {
      return { ok: true, restoredCount: 0, transactions: [], undo: null };
    }
    const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
    const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
    const data = sheet.getDataRange().getValues();
    const idCol = headers.indexOf('id');
    const idSet = {};
    cleanIds.forEach(function (id) { idSet[id] = true; });
    const pairs = [];
    const restored = [];
    const modifiedRows = [];
    for (let r = 1; r < data.length; r++) {
      const rowId = String(data[r][idCol] || '');
      if (!idSet[rowId]) continue;
      const beforeRaw = {};
      headers.forEach(function (header, idx) {
        beforeRaw[header] = normalizeSheetCell_(header, data[r][idx], ssTz);
      });
      const before = normalizeTransactionForOutput_(beforeRaw);
      if (!SharedCore.isDeletedTransaction(before)) continue;
      const after = Object.assign({}, before, { deleted_at: '', deleted_by: '' });
      touchTransactionMetadata_(before, after);
      const rowVals = headers.map(function (header) { return sanitizeSheetValue_(header, after[header]); });
      data[r] = rowVals;
      modifiedRows.push({ rowIndex: r, rowVals: rowVals });
      const normalizedAfter = normalizeTransactionForOutput_(after);
      pairs.push({ before: before, after: normalizedAfter });
      restored.push(normalizedAfter);
    }
    if (modifiedRows.length === 1) {
      const only = modifiedRows[0];
      applyTextFormatsForColumns_(sheet, only.rowIndex + 1, 1, headers);
      sheet.getRange(only.rowIndex + 1, 1, 1, headers.length).setValues([only.rowVals]);
    } else if (modifiedRows.length > 1) {
      const modifiedSet = {};
      modifiedRows.forEach(function (m) { modifiedSet[m.rowIndex] = true; });
      for (let r = 1; r < data.length; r++) {
        if (modifiedSet[r]) continue;
        data[r] = headers.map(function (header, idx) {
          const val = TEXT_ONLY_DATE_HEADERS_[header]
            ? normalizeSheetCell_(header, data[r][idx], ssTz)
            : data[r][idx];
          return sanitizeSheetValue_(header, val);
        });
      }
      applyTextFormatsForColumns_(sheet, 2, data.length - 1, headers);
      sheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
    }
    if (pairs.length) invalidateBootstrapCache_();
    const auditResult = auditTransactionPairs_(pairs, {
      actor: 'user',
      action: pairs.length > 1 ? 'batch_restore_transactions' : 'restore_transaction',
      label: '復原還原'
    });
    return {
      ok: true,
      restoredCount: pairs.length,
      transactions: restored,
      undo: auditResult.undo,
      actionGroupId: auditResult.actionGroupId
    };
  }, 15000);
}

function listTrash_(payload) {
  ensureTrustFoundation_();
  const limit = Math.max(1, Math.min(500, Number(payload && payload.limit) || 200));
  const now = new Date();
  const trash = readObjects_(SHEETS.TX)
    .map(normalizeTransactionForOutput_)
    .filter(function (tx) { return SharedCore.isDeletedTransaction(tx); })
    .sort(function (a, b) { return String(b.deleted_at).localeCompare(String(a.deleted_at)); })
    .slice(0, limit)
    .map(function (tx) {
      return Object.assign({}, tx, {
        purge_eligible: SharedCore.isTrashPurgeEligible(tx, now, 30),
        retention_days: 30
      });
    });
  return { ok: true, transactions: trash, trashCount: trash.length, retentionDays: 30 };
}

function purgeTrash_(payload) {
  const opts = payload || {};
  if (opts.confirm !== true) {
    throw new Error('永久清除需要明確確認');
  }
  const cleanIds = Array.from(new Set((Array.isArray(opts.ids) ? opts.ids : [opts.id]).map(function (id) {
    return String(id || '').trim();
  }).filter(Boolean)));
  if (!cleanIds.length) return { ok: true, purgedCount: 0 };
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.TX);
    if (!sheet || sheet.getLastRow() <= 1) return { ok: true, purgedCount: 0 };
    const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
    const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
    const data = sheet.getDataRange().getValues();
    const idCol = headers.indexOf('id');
    const idSet = {};
    cleanIds.forEach(function (id) { idSet[id] = true; });
    const rowsToPurge = [];
    const auditEntries = [];
    const groupId = makeActionGroupId_();
    for (let r = 1; r < data.length; r++) {
      const rowId = String(data[r][idCol] || '');
      if (!idSet[rowId]) continue;
      const raw = {};
      headers.forEach(function (header, idx) {
        raw[header] = normalizeSheetCell_(header, data[r][idx], ssTz);
      });
      const tx = normalizeTransactionForOutput_(raw);
      if (!SharedCore.isDeletedTransaction(tx)) continue;
      rowsToPurge.push(r + 1);
      auditEntries.push({
        actor: 'user',
        action: 'purge_transaction',
        entity_type: 'transaction',
        entity_id: tx.id,
        action_group_id: groupId,
        diff: {
          before: {
            merchant: tx.merchant,
            date: tx.date,
            category: tx.category,
            amount_hkd: tx.amount_hkd,
            source: tx.source,
            deleted_at: tx.deleted_at
          },
          after: { purged: true }
        },
        undo_expires_at: nowHkt_(),
        details: { message: '用戶在回收桶明確確認永久清除' }
      });
    }
    rowsToPurge.sort(function (a, b) { return b - a; }).forEach(function (rowNumber) {
      sheet.deleteRow(rowNumber);
    });
    if (rowsToPurge.length) {
      recordAuditEntries_(auditEntries);
      invalidateBootstrapCache_();
    }
    return { ok: true, purgedCount: rowsToPurge.length, actionGroupId: groupId };
  }, 15000);
}

function listAuditLog_(payload) {
  ensureTrustFoundation_();
  const limit = Math.max(1, Math.min(200, Number(payload && payload.limit) || 100));
  const entries = readRecentObjects_(SHEETS.AUDIT_LOG, limit)
    .slice()
    .reverse()
    .map(function (entry) {
      return {
        id: entry.id,
        occurred_at: entry.occurred_at,
        actor: entry.actor,
        action: entry.action,
        entity_type: entry.entity_type,
        entity_id: entry.entity_id,
        action_group_id: entry.action_group_id,
        before: parseJsonObject_(entry.before_json),
        after: parseJsonObject_(entry.after_json),
        undo_expires_at: entry.undo_expires_at,
        reverted_at: entry.reverted_at,
        details: parseJsonObject_(entry.details_json)
      };
    });
  return { ok: true, entries: entries };
}

function revertActionGroup_(payload) {
  const actionGroupId = String((payload && payload.actionGroupId) || '').trim();
  if (!actionGroupId) throw new Error('缺少 Undo action group');
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const auditSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.AUDIT_LOG);
    const auditHeaders = ensureColumns_(auditSheet, AUDIT_LOG_HEADERS, '#713F12');
    const auditData = auditSheet.getDataRange().getValues();
    const auditIdx = {};
    auditHeaders.forEach(function (header, idx) { auditIdx[header] = idx; });
    const entries = [];
    for (let r = 1; r < auditData.length; r++) {
      if (String(auditData[r][auditIdx.action_group_id] || '') !== actionGroupId) continue;
      if (String(auditData[r][auditIdx.reverted_at] || '').trim()) continue;
      const expiresAt = auditData[r][auditIdx.undo_expires_at];
      if (expiresAt && new Date(expiresAt).getTime() < Date.now()) {
        throw new Error('此操作已超過可復原期限');
      }
      entries.push({
        rowNumber: r + 1,
        action: String(auditData[r][auditIdx.action] || ''),
        entityId: String(auditData[r][auditIdx.entity_id] || ''),
        before: parseJsonObject_(auditData[r][auditIdx.before_json]),
        after: parseJsonObject_(auditData[r][auditIdx.after_json]),
        details: parseJsonObject_(auditData[r][auditIdx.details_json])
      });
    }
    if (!entries.length) throw new Error('找不到可復原的操作，或已復原');
    if (entries.some(function (entry) { return entry.action === 'purge_transaction'; })) {
      throw new Error('永久清除不可復原');
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.TX);
    const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
    const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
    const data = sheet.getDataRange().getValues();
    const idCol = headers.indexOf('id');
    const rowById = {};
    for (let r = 1; r < data.length; r++) {
      rowById[String(data[r][idCol] || '')] = r;
    }

    // Phase 1: Validate and prepare all reverted rows purely in memory before any sheet write.
    const pairs = [];
    const revertedTransactions = [];
    const modifiedSet = {};
    entries.slice().reverse().forEach(function (entry) {
      const rowIdx = rowById[entry.entityId];
      if (rowIdx === undefined) throw new Error('找不到要復原的帳目：' + entry.entityId);
      const beforeRaw = {};
      headers.forEach(function (header, idx) {
        beforeRaw[header] = normalizeSheetCell_(header, data[rowIdx][idx], ssTz);
      });
      const current = normalizeTransactionForOutput_(beforeRaw);

      Object.keys(entry.after).forEach(function (field) {
        if (field === 'purged') return;
        const currentValue = current[field] === undefined ? '' : current[field];
        const afterValue = entry.after[field] === undefined ? '' : entry.after[field];
        const equal = String(currentValue) === String(afterValue) ||
          (Number(currentValue) === Number(afterValue) && currentValue !== '' && afterValue !== '');
        if (!equal) {
          throw new Error('帳目已有後續修改，未能安全復原：' + (current.merchant || entry.entityId));
        }
      });

      let restored;
      if (['create_transaction', 'import_transactions', 'statement_adjustment', 'record_loan_repayment'].indexOf(entry.action) !== -1 && Object.keys(entry.before).every(function (field) { return entry.before[field] === '' || entry.before[field] === null || entry.before[field] === undefined; })) {
        restored = Object.assign({}, current, {
          deleted_at: nowHkt_(),
          deleted_by: 'undo_create'
        });
      } else {
        restored = Object.assign({}, current, entry.before);
      }
      touchTransactionMetadata_(current, restored);
      data[rowIdx] = headers.map(function (header) { return sanitizeSheetValue_(header, restored[header]); });
      modifiedSet[rowIdx] = true;
      const normalizedRestored = normalizeTransactionForOutput_(restored);
      pairs.push({ before: current, after: normalizedRestored });
      revertedTransactions.push(normalizedRestored);
    });

    // Phase 2: Commit transaction mutations and audit reverted_at in batched writes.
    const modifiedIndices = Object.keys(modifiedSet).map(Number);
    if (modifiedIndices.length === 1) {
      const onlyIdx = modifiedIndices[0];
      applyTextFormatsForColumns_(sheet, onlyIdx + 1, 1, headers);
      sheet.getRange(onlyIdx + 1, 1, 1, headers.length).setValues([data[onlyIdx]]);
    } else if (modifiedIndices.length > 1) {
      for (let r = 1; r < data.length; r++) {
        if (modifiedSet[r]) continue;
        data[r] = headers.map(function (header, idx) {
          const val = TEXT_ONLY_DATE_HEADERS_[header]
            ? normalizeSheetCell_(header, data[r][idx], ssTz)
            : data[r][idx];
          return sanitizeSheetValue_(header, val);
        });
      }
      applyTextFormatsForColumns_(sheet, 2, data.length - 1, headers);
      sheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
    }

    const revertedAt = nowHkt_();
    const revertedCol = auditIdx.reverted_at + 1;
    if (entries.length === 1) {
      auditSheet.getRange(entries[0].rowNumber, revertedCol).setValue(revertedAt);
    } else if (auditData.length > 1) {
      const auditColIdx = auditIdx.reverted_at;
      const colVals = [];
      const rowNumSet = {};
      entries.forEach(function (entry) { rowNumSet[entry.rowNumber] = true; });
      for (let r = 1; r < auditData.length; r++) {
        colVals.push([rowNumSet[r + 1] ? revertedAt : auditData[r][auditColIdx]]);
      }
      auditSheet.getRange(2, revertedCol, colVals.length, 1).setValues(colVals);
    }
    let revertedBalanceSheetConfig = null;
    let revertedSnapshots = null;
    entries.forEach(function (entry) {
      if (entry.action !== 'record_loan_repayment' || !entry.details || !entry.details.loanRevert) return;
      const lr = entry.details.loanRevert;
      const cfg = getBalanceSheetConfig_();
      const updatedLoans = (cfg.loans || []).map(function (loanItem) {
        if (loanItem.id !== lr.loanId || !lr.prevLoan) return loanItem;
        return Object.assign({}, loanItem, lr.prevLoan, { updatedAt: nowHkt_() });
      });
      const nextCfg = SharedCore.normalizeBalanceSheetConfig(Object.assign({}, cfg, { loans: updatedLoans }));
      setJsonSetting_('balance_sheet_config_json', nextCfg);
      revertedBalanceSheetConfig = nextCfg;
      if (Array.isArray(lr.prevSnapshots)) {
        replaceSheetObjects_(SHEETS.NET_WORTH_SNAPSHOTS, lr.prevSnapshots);
        revertedSnapshots = readNetWorthSnapshots_();
      }
    });

    invalidateBootstrapCache_();
    const auditResult = auditTransactionPairs_(pairs, {
      actor: 'user',
      action: 'revert_action_group',
      label: '再次套用',
      details: { message: '復原操作群組 ' + actionGroupId }
    });
    const out = {
      ok: true,
      revertedCount: entries.length,
      transactions: revertedTransactions,
      undo: auditResult.undo,
      actionGroupId: auditResult.actionGroupId
    };
    if (revertedBalanceSheetConfig) out.balanceSheetConfig = revertedBalanceSheetConfig;
    if (revertedSnapshots) out.netWorthSnapshots = revertedSnapshots;
    return out;
  }, 15000);
}

function batchUpdateTransactions_(ids, updates, learnRule, options) {
  if (!Array.isArray(ids) || !ids.length) {
    return { ok: true, updatedCount: 0, transactions: [], rules: readObjects_(SHEETS.RULES) };
  }
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.TX);
    if (!sheet || sheet.getLastRow() <= 1) {
      return { ok: true, updatedCount: 0, transactions: [], rules: readObjects_(SHEETS.RULES) };
    }
    const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
    const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
    const data = sheet.getDataRange().getValues();
    const idCol = headers.indexOf('id');

    const idSet = {};
    for (let i = 0; i < ids.length; i++) {
      idSet[String(ids[i])] = true;
    }

    const upd = updates || {};
    const updKeys = Object.keys(upd);
    const isStrictStatusVerifyOnly = updKeys.length === 1 && upd.status === 'verified';
    const cleanUpd = Object.assign({}, upd);
    delete cleanUpd.addTag;

    const updatedList = [];
    const auditPairs = [];
    const modifiedIndices = [];
    const updateOptions = options || {};
    for (let r = 1; r < data.length; r++) {
      const rowId = String(data[r][idCol] || '');
      if (!idSet[rowId]) {
        data[r] = headers.map(function (h, idx) {
          const val = TEXT_ONLY_DATE_HEADERS_[h]
            ? normalizeSheetCell_(h, data[r][idx], ssTz)
            : data[r][idx];
          return sanitizeSheetValue_(h, val);
        });
        continue;
      }

      const currentRaw = {};
      for (let idx = 0; idx < headers.length; idx++) {
        currentRaw[headers[idx]] = normalizeSheetCell_(headers[idx], data[r][idx], ssTz);
      }
      const current = normalizeTransactionForOutput_(currentRaw);
      if (SharedCore.isDeletedTransaction(current)) {
        data[r] = headers.map(function (h) { return sanitizeSheetValue_(h, current[h]); });
        continue;
      }

      const isZeroOctopus = current.source === 'octopus' && Number(current.amount_hkd) === 0;
      if (isZeroOctopus && isStrictStatusVerifyOnly) {
        data[r] = headers.map(function (h) { return sanitizeSheetValue_(h, current[h]); });
        continue;
      }

      let nextStatus = (upd.status !== undefined && upd.status !== '')
        ? upd.status
        : (current.status || 'auto');
      if (isZeroOctopus && upd.amount_orig === undefined && upd.amount_hkd === undefined && upd.status === 'verified') {
        nextStatus = 'needs_review';
      }
      const merged = Object.assign({}, current, cleanUpd, { status: nextStatus });

      const hasCurrencyOrOrig = upd.currency !== undefined || upd.amount_orig !== undefined;
      if (hasCurrencyOrOrig) {
        const nextCurrency = String(upd.currency !== undefined ? upd.currency : (current.currency || 'HKD')).toUpperCase();
        const fallbackOrig = (current.amount_orig !== undefined && current.amount_orig !== '') ? current.amount_orig : current.amount_hkd;
        const nextOrig = upd.amount_orig !== undefined ? (Number(upd.amount_orig) || 0) : (Number(fallbackOrig) || 0);
        merged.currency = nextCurrency;
        merged.amount_orig = nextOrig;
        if (upd.amount_hkd !== undefined && upd.amount_hkd !== null && upd.amount_hkd !== '') {
          merged.amount_hkd = Math.round((Number(upd.amount_hkd) || 0) * 100) / 100;
          merged.fx_rate = nextCurrency === 'HKD'
            ? 1
            : (nextOrig > 0 ? Math.round((merged.amount_hkd / nextOrig) * 100000) / 100000 : (Number(current.fx_rate) || 1));
        } else {
          const fx = convertToHkd_(nextOrig, nextCurrency);
          merged.amount_hkd = fx.amount_hkd;
          merged.fx_rate = fx.fx_rate;
        }
      } else if (upd.amount_hkd !== undefined && upd.amount_hkd !== null && upd.amount_hkd !== '') {
        merged.amount_hkd = Math.round((Number(upd.amount_hkd) || 0) * 100) / 100;
        if ((merged.currency || 'HKD') === 'HKD') {
          merged.amount_orig = merged.amount_hkd;
          merged.fx_rate = 1;
        }
      }

      if (
        upd.category_allocations_json === undefined &&
        (upd.category !== undefined || (upd.type !== undefined && upd.type !== current.type) || upd.amount_hkd !== undefined || upd.amount_orig !== undefined)
      ) {
        merged.category_allocations_json = '';
      }

      if (merged.type === 'transfer') {
        merged.category = '內部轉帳';
        merged.category_allocations_json = '';
      } else if (merged.type === 'income') {
        merged.category = '收入';
        merged.category_allocations_json = '';
      } else if (merged.type === 'investment') {
        merged.category = '投資儲蓄';
        merged.category_allocations_json = '';
      }

      if (merged.date) merged.date = String(merged.date).slice(0, 10);
      if (typeof merged.timestamp === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(merged.timestamp.trim())) {
        const tsParsed = new Date(merged.timestamp.trim());
        if (!isNaN(tsParsed.getTime())) merged.timestamp = formatTimestampHkt_(tsParsed);
      }

      const gross = Number(merged.amount_hkd) || 0;
      const rec = Math.min(gross, Math.max(0, Number(merged.recovered_hkd) || 0));
      merged.recovered_hkd = rec;
      merged.my_share_hkd = Math.round((gross - rec) * 100) / 100;
      merged.dedup_key = (merged.date || formatDateHkt_(new Date())) + '_' + gross.toFixed(2);
      merged.split_with = String(merged.split_with || '').trim();
      merged.linked_tx_id = String(merged.linked_tx_id || '').trim();
      if (upd.addTag) {
        merged.tags = SharedCore.normalizeTagsString([current.tags, upd.addTag]);
      } else {
        merged.tags = SharedCore.normalizeTagsString(merged.tags || '');
      }
      merged.split_expected_hkd = Math.round(Math.max(0, Number(merged.split_expected_hkd) || 0) * 100) / 100;

      if (
        updateOptions.actor === 'user' &&
        upd.classification_source === undefined &&
        (merged.category !== current.category || merged.type !== current.type)
      ) {
        setClassification_(merged, 'manual', 1, '用戶批量修改分類');
      }
      touchTransactionMetadata_(current, merged);
      data[r] = headers.map(function (h) { return sanitizeSheetValue_(h, merged[h]); });
      modifiedIndices.push(r);
      const normalizedMerged = normalizeTransactionForOutput_(merged);
      updatedList.push(normalizedMerged);
      auditPairs.push({ before: current, after: normalizedMerged });
    }

    if (modifiedIndices.length === 1) {
      const onlyIdx = modifiedIndices[0];
      applyTextFormatsForColumns_(sheet, onlyIdx + 1, 1, headers);
      sheet.getRange(onlyIdx + 1, 1, 1, headers.length).setValues([data[onlyIdx]]);
      invalidateBootstrapCache_();
    } else if (modifiedIndices.length > 1) {
      applyTextFormatsForColumns_(sheet, 2, data.length - 1, headers);
      sheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
      invalidateBootstrapCache_();
    }

    if (learnRule && updatedList.length > 0) {
      const seenMerchants = {};
      for (let i = 0; i < updatedList.length; i++) {
        const tx = updatedList[i];
        const m = String(tx.merchant || '').trim();
        if (!m || tx.type === 'income' || isGenericPlaceholderMerchant_(m)) continue;
        const key = m.toLowerCase();
        if (seenMerchants[key]) continue;
        seenMerchants[key] = true;
        upsertRule_({
          pattern: m,
          match_type: 'contains',
          category: tx.category,
          type: tx.type,
          normalized_name: m
        });
      }
    }

    const auditResult = auditTransactionPairs_(auditPairs, {
      actor: updateOptions.actor || 'user',
      action: updateOptions.action || 'batch_update_transactions',
      label: updateOptions.label || '復原批量修改'
    });
    return {
      ok: true,
      updatedCount: updatedList.length,
      transactions: updatedList,
      rules: readObjects_(SHEETS.RULES),
      undo: auditResult.undo,
      actionGroupId: auditResult.actionGroupId
    };
  }, 15000);
}

function batchDeleteTransactions_(ids) {
  return softDeleteTransactions_(ids || [], 'user');
}

function replaceBudgets_(budgets) {
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const headers = ['category', 'monthly_limit_hkd', 'alert_threshold_pct'];
    const sheet = ensureSheet_(ss, SHEETS.BUDGETS, headers, '#334155');
    ensureColumns_(sheet, headers, '#334155');
    const oldLastRow = sheet.getLastRow();
    if (oldLastRow > 1) sheet.getRange(2, 1, oldLastRow - 1, headers.length).clearContent();
    const list = Array.isArray(budgets) ? budgets : [];
    if (list.length) {
      const rows = list.map(function (b) {
        const thresh = Math.min(100, Math.max(10, Number(b && b.alert_threshold_pct) || 80));
        return [
          sanitizeSheetValue_('category', String((b && b.category) || '').trim()),
          Math.max(0, Number(b && b.monthly_limit_hkd) || 0),
          thresh
        ];
      });
      sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
      if (oldLastRow - 1 > rows.length) {
        sheet.deleteRows(rows.length + 2, (oldLastRow - 1) - rows.length);
      }
    } else if (oldLastRow > 1) {
      sheet.deleteRows(2, oldLastRow - 1);
    }
    invalidateBootstrapCache_();
    return readObjects_(SHEETS.BUDGETS);
  }, 20000);
}

function replaceRecurring_(list) {
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const headers = ['id', 'name', 'day_of_month', 'amount', 'currency', 'category', 'type', 'payment_method', 'active', 'last_run_ym'];
    const sheet = ensureSheet_(ss, SHEETS.RECURRING, headers, '#312E81');
    ensureColumns_(sheet, headers, '#312E81');
    const current = readObjects_(SHEETS.RECURRING);
    const merged = SharedCore.mergeRecurringDefinitions(current, Array.isArray(list) ? list : []);
    const oldLastRow = sheet.getLastRow();
    if (oldLastRow > 1) sheet.getRange(2, 1, oldLastRow - 1, headers.length).clearContent();
    if (merged.length) {
      const rows = merged.map(function (r) {
        return [
          sanitizeSheetValue_('id', r.id),
          sanitizeSheetValue_('name', r.name),
          Number(r.day_of_month) || 1,
          Number(r.amount) || 0,
          sanitizeSheetValue_('currency', r.currency || 'HKD'),
          sanitizeSheetValue_('category', r.category),
          sanitizeSheetValue_('type', r.type || 'expense'),
          sanitizeSheetValue_('payment_method', r.payment_method || ''),
          r.active !== false && String(r.active).toLowerCase() !== 'false',
          SharedCore.normalizeRecurringYearMonth(r.last_run_ym)
        ];
      });
      applyTextFormatsForColumns_(sheet, 2, rows.length, headers);
      sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
      if (oldLastRow - 1 > rows.length) {
        sheet.deleteRows(rows.length + 2, (oldLastRow - 1) - rows.length);
      }
    } else if (oldLastRow > 1) {
      sheet.deleteRows(2, oldLastRow - 1);
    }
    invalidateBootstrapCache_();
    return readObjects_(SHEETS.RECURRING);
  }, 30000);
}

function replaceAccounts_(list) {
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureSheet_(ss, SHEETS.ACCOUNTS, ACCOUNT_HEADERS, '#0F766E');
    ensureColumns_(sheet, ACCOUNT_HEADERS, '#0F766E');
    const oldLastRow = sheet.getLastRow();
    if (oldLastRow > 1) {
      sheet.getRange(2, 1, oldLastRow - 1, ACCOUNT_HEADERS.length).clearContent();
    }
    const cleanList = Array.isArray(list) ? list : [];
    if (cleanList.length) {
      const rows = cleanList.map(function (a, idx) {
        const rawColor = String((a && a.color) || '#6366F1').trim();
        const safeColor = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(rawColor) ? rawColor : '#6366F1';
        return [
          sanitizeSheetValue_('id', String((a && a.id) || ('acc_' + Utilities.getUuid().slice(0, 6))).trim()),
          sanitizeSheetValue_('name', String((a && a.name) || ('帳戶 ' + (idx + 1))).trim()),
          sanitizeSheetValue_('type', String((a && a.type) || 'credit_card').trim()),
          sanitizeSheetValue_('aliases', String((a && a.aliases) || '').trim()),
          Math.min(31, Math.max(0, Number(a && a.statement_day) || 0)),
          Math.min(31, Math.max(0, Number(a && a.due_day) || 0)),
          Math.max(0, Number(a && a.monthly_target_hkd) || 0),
          sanitizeSheetValue_('color', safeColor),
          !a || a.active !== false,
          sanitizeSheetValue_('last4', SharedCore.normalizeAccountLast4(a && a.last4))
        ];
      });
      sheet.getRange(2, 1, rows.length, ACCOUNT_HEADERS.length).setValues(rows);
      if (oldLastRow - 1 > rows.length) {
        sheet.deleteRows(rows.length + 2, (oldLastRow - 1) - rows.length);
      }
    } else if (oldLastRow > 1) {
      sheet.deleteRows(2, oldLastRow - 1);
    }
    invalidateBootstrapCache_();
    return getAccountsList_();
  }, 20000);
}

function replaceCategories_(list) {
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureSheet_(ss, SHEETS.CATEGORIES, CATEGORY_HEADERS, '#7C2D12');
    ensureColumns_(sheet, CATEGORY_HEADERS, '#7C2D12');
    const incoming = Array.isArray(list) ? list : [];
    const normalized = [];
    const seen = {};

    for (let i = 0; i < incoming.length; i++) {
      const item = incoming[i];
      if (!item) continue;
      const lbl = String(item.label || item.id || '').trim();
      if (!lbl || seen[lbl]) continue;
      seen[lbl] = true;
      const isOther = lbl === '其他';
      const rawColor = String(item.color || '#94A3B8').trim();
      const safeColor = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(rawColor) ? rawColor : '#94A3B8';
      normalized.push({
        id: String(item.id || lbl).trim() || lbl,
        label: lbl,
        color: safeColor,
        icon_key: String(item.icon_key || 'dots').trim(),
        sort_order: Number(item.sort_order) || (normalized.length + 1),
        active: isOther ? true : (item.active !== false && String(item.active).toLowerCase() !== 'false')
      });
    }
    if (!seen['其他']) {
      normalized.push({
        id: '其他',
        label: '其他',
        color: '#94A3B8',
        icon_key: 'dots',
        sort_order: normalized.length + 1,
        active: true
      });
    }
    normalized.sort(function (a, b) { return a.sort_order - b.sort_order; });

    const oldLastRow = sheet.getLastRow();
    if (oldLastRow > 1) {
      sheet.getRange(2, 1, oldLastRow - 1, CATEGORY_HEADERS.length).clearContent();
    }
    if (normalized.length) {
      const rows = normalized.map(function (c, idx) {
        return [
          sanitizeSheetValue_('id', c.id),
          sanitizeSheetValue_('label', c.label),
          sanitizeSheetValue_('color', c.color),
          sanitizeSheetValue_('icon_key', c.icon_key),
          idx + 1,
          c.active
        ];
      });
      sheet.getRange(2, 1, rows.length, CATEGORY_HEADERS.length).setValues(rows);
      if (oldLastRow - 1 > rows.length) {
        sheet.deleteRows(rows.length + 2, (oldLastRow - 1) - rows.length);
      }
    } else if (oldLastRow > 1) {
      sheet.deleteRows(2, oldLastRow - 1);
    }
    invalidateBootstrapCache_();
    return getCategoriesList_();
  }, 20000);
}

/* ==================== Milestone 6.2-6.5 Backend ==================== */

function getJsonSetting_(key, fallback, settingsMap) {
  const raw = settingsMap && Object.prototype.hasOwnProperty.call(settingsMap, key)
    ? settingsMap[key]
    : getSetting_(key);
  if (!raw) return fallback;
  try {
    const parsed = typeof raw === 'object' ? raw : JSON.parse(String(raw));
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (e) {
    return fallback;
  }
}

function setJsonSetting_(key, value) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet_(ss, SHEETS.SETTINGS, ['key', 'value'], '#1E293B');
  setSetting_(key, JSON.stringify(value || {}));
}

function getSavedViews_(settingsMap) {
  const views = getJsonSetting_('saved_views_json', [], settingsMap);
  return Array.isArray(views) ? views.slice(0, 50) : [];
}

function saveSavedViews_(payload) {
  return withScriptLock_(function () {
    const incoming = Array.isArray(payload && payload.savedViews) ? payload.savedViews : [];
    const clean = incoming.slice(0, 50).map(function (view, idx) {
      return {
        id: String((view && view.id) || ('view_' + Utilities.getUuid().slice(0, 8))),
        name: String((view && view.name) || ('檢視 ' + (idx + 1))).slice(0, 80),
        filters: SharedCore.sanitizeBackupValue((view && view.filters) || {}),
        created_at: String((view && view.created_at) || nowHkt_()),
        updated_at: nowHkt_()
      };
    });
    setJsonSetting_('saved_views_json', clean);
    invalidateBootstrapCache_();
    return { ok: true, savedViews: clean };
  }, 20000);
}

function getMonthCloseChecks_(settingsMap) {
  const checks = getJsonSetting_('month_close_checks_json', {}, settingsMap);
  return checks && typeof checks === 'object' && !Array.isArray(checks) ? checks : {};
}

function saveMonthCloseCheck_(payload) {
  const opts = payload || {};
  const yearMonth = String(opts.yearMonth || '').slice(0, 7);
  const itemId = String(opts.itemId || '').trim();
  if (!/^\d{4}-\d{2}$/.test(yearMonth) || !itemId) throw new Error('缺少月份或結算項目');
  return withScriptLock_(function () {
    const checks = Object.assign({}, getMonthCloseChecks_());
    const key = yearMonth + ':' + itemId;
    if (opts.done) {
      checks[key] = { done: true, completed_at: nowHkt_() };
    } else {
      delete checks[key];
    }
    setJsonSetting_('month_close_checks_json', checks);
    invalidateBootstrapCache_();
    return { ok: true, monthCloseChecks: checks };
  }, 20000);
}

function normalizeNetWorthSnapshot_(row, fallbackYm, fallbackDate, idx, fxMap) {
  const src = row || {};
  const ym = String(src.ym || fallbackYm || '').slice(0, 7);
  const dateStr = String(src.date || fallbackDate || formatDateHkt_(new Date())).slice(0, 10);
  const kind = SharedCore.normalizeBalanceSheetKind(src.kind);
  const currency = String(src.currency || 'HKD').trim().toUpperCase() || 'HKD';
  const rates = fxMap || SharedCore.FALLBACK_FX_RATES;
  let fxRate = Number(src.fx_rate) > 0
    ? Number(src.fx_rate)
    : (currency === 'HKD' ? 1 : (rates[currency] || SharedCore.FALLBACK_FX_RATES[currency] || 1));
  const hasBal = src.balance_hkd !== undefined && src.balance_hkd !== '' && !isNaN(Number(src.balance_hkd));
  const hasOrig = src.amount_orig !== undefined && src.amount_orig !== '' && !isNaN(Number(src.amount_orig));
  let bal = hasBal ? Math.max(0, Math.round(Number(src.balance_hkd) * 100) / 100) : 0;
  let amountOrig = hasOrig ? Math.max(0, Math.round(Number(src.amount_orig) * 100) / 100) : 0;
  if (currency === 'HKD') {
    if (!hasBal && hasOrig) bal = amountOrig;
    amountOrig = bal;
    fxRate = 1;
  } else if (hasOrig && amountOrig > 0) {
    bal = Math.round(amountOrig * fxRate * 100) / 100;
  } else if (hasBal && bal > 0) {
    amountOrig = fxRate > 0 ? Math.round((bal / fxRate) * 100) / 100 : bal;
  }
  return {
    id: String(src.id || ('nw_' + ym + '_' + (idx + 1) + '_' + Utilities.getUuid().slice(0, 6))).trim(),
    ym: ym,
    date: dateStr,
    account_name: String(src.account_name || '').trim().slice(0, 80),
    kind: kind,
    currency: currency,
    amount_orig: amountOrig,
    fx_rate: Math.round(fxRate * 10000) / 10000,
    balance_hkd: bal,
    source: String(src.source || 'manual').trim().slice(0, 32),
    note: String(src.note || '').trim().slice(0, 200),
    updated_at: String(src.updated_at || nowHkt_())
  };
}

function readNetWorthSnapshots_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(SHEETS.NET_WORTH_SNAPSHOTS)) return [];
  const fxMap = getFxRatesMap_();
  return readObjects_(SHEETS.NET_WORTH_SNAPSHOTS).map(function (row, idx) {
    return normalizeNetWorthSnapshot_(row, row && row.ym, row && row.date, idx, fxMap);
  }).filter(function (row) {
    return /^\d{4}-\d{2}$/.test(row.ym) && row.account_name;
  });
}

function saveNetWorthSnapshot_(payload) {
  const opts = payload || {};
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const targetYm = String(opts.ym || Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM')).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(targetYm)) {
      throw new Error('月份格式無效 (YYYY-MM)');
    }
    const targetDate = String(opts.date || formatDateHkt_(new Date())).slice(0, 10);
    const existing = readNetWorthSnapshots_();
    const fxMap = getFxRatesMap_();
    const nowIso = nowHkt_();
    let merged = [];

    if (Array.isArray(opts.entries)) {
      const kept = existing.filter(function (item) { return item.ym !== targetYm; });
      const nextEntries = opts.entries
        .filter(function (entry) { return entry && String(entry.account_name || '').trim(); })
        .map(function (entry, idx) {
          return normalizeNetWorthSnapshot_(Object.assign({}, entry, {
            ym: targetYm,
            date: targetDate,
            updated_at: nowIso
          }), targetYm, targetDate, idx, fxMap);
        });
      merged = kept.concat(nextEntries);
    } else {
      const single = normalizeNetWorthSnapshot_(Object.assign({}, opts, {
        ym: targetYm,
        date: targetDate,
        updated_at: nowIso
      }), targetYm, targetDate, 0, fxMap);
      if (!single.account_name) throw new Error('請填寫帳戶或資產名稱');
      let replaced = false;
      merged = existing.map(function (item) {
        if (item.id === single.id) {
          replaced = true;
          return single;
        }
        return item;
      });
      if (!replaced) merged.push(single);
    }

    replaceSheetObjects_(SHEETS.NET_WORTH_SNAPSHOTS, merged);
    invalidateBootstrapCache_();
    return { ok: true, netWorthSnapshots: readNetWorthSnapshots_() };
  }, 20000);
}

function getBalanceSheetConfig_(settingsMap) {
  const raw = getJsonSetting_('balance_sheet_config_json', {}, settingsMap);
  return SharedCore.normalizeBalanceSheetConfig(raw);
}

function getIbkrSheetId_(settingsMap) {
  const val = settingsMap && Object.prototype.hasOwnProperty.call(settingsMap, 'ibkr_sheet_id')
    ? settingsMap.ibkr_sheet_id
    : getSetting_('ibkr_sheet_id');
  return SharedCore.extractGoogleSheetId(val || '');
}

function getIbkrPortfolioCache_(settingsMap) {
  const parsed = getJsonSetting_('ibkr_portfolio_cache_json', null, settingsMap);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}

function saveBalanceSheetConfig_(payload) {
  const opts = payload || {};
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const nextCfg = SharedCore.normalizeBalanceSheetConfig(opts.balanceSheetConfig || opts.config || opts);
    setJsonSetting_('balance_sheet_config_json', nextCfg);
    let nextSheetId = getIbkrSheetId_();
    if (opts.ibkrSheetId !== undefined || opts.sheetUrl !== undefined || opts.sheetId !== undefined) {
      const rawId = opts.ibkrSheetId !== undefined ? opts.ibkrSheetId : (opts.sheetUrl !== undefined ? opts.sheetUrl : opts.sheetId);
      const extracted = SharedCore.extractGoogleSheetId(rawId);
      if (String(rawId || '').trim() && !extracted) {
        throw new Error('Google Sheet 連結或 ID 格式無效');
      }
      setSetting_('ibkr_sheet_id', extracted);
      if (!extracted) {
        setSetting_('ibkr_portfolio_cache_json', '');
      }
      nextSheetId = extracted;
    }
    invalidateBootstrapCache_();
    return {
      ok: true,
      balanceSheetConfig: getBalanceSheetConfig_(),
      ibkrSheetId: nextSheetId,
      ibkrPortfolio: getIbkrPortfolioCache_()
    };
  }, 20000);
}

function updateLoanSnapshotBalance_(existingSnapshots, targetYm, targetDate, accountName, newBalanceHkd, nowIso) {
  const ym = String(targetYm || '').slice(0, 7);
  const accName = String(accountName || '').trim();
  if (!/^\d{4}-\d{2}$/.test(ym) || !accName) return existingSnapshots.slice();
  const fxMap = getFxRatesMap_();
  const hasTargetYm = existingSnapshots.some(function (item) { return item && item.ym === ym; });
  let baseRows = existingSnapshots.slice();

  if (!hasTargetYm && existingSnapshots.length > 0) {
    const series = SharedCore.computeNetWorthSeries(existingSnapshots, fxMap);
    const latestYm = series.latest ? series.latest.ym : '';
    if (latestYm) {
      const cloned = existingSnapshots
        .filter(function (item) { return item && item.ym === latestYm; })
        .map(function (item, idx) {
          return normalizeNetWorthSnapshot_(Object.assign({}, item, {
            id: 'nw_' + ym + '_clone_' + idx + '_' + Utilities.getUuid().slice(0, 4),
            ym: ym,
            date: targetDate,
            updated_at: nowIso
          }), ym, targetDate, idx, fxMap);
        });
      baseRows = baseRows.concat(cloned);
    }
  }

  let updated = false;
  const nextRows = baseRows.map(function (item) {
    if (item && item.ym === ym && SharedCore.normalizeBalanceSheetKind(item.kind) === 'loan' && String(item.account_name || '').trim() === accName) {
      updated = true;
      return normalizeNetWorthSnapshot_(Object.assign({}, item, {
        date: targetDate,
        currency: 'HKD',
        fx_rate: 1,
        amount_orig: newBalanceHkd,
        balance_hkd: newBalanceHkd,
        updated_at: nowIso
      }), ym, targetDate, 0, fxMap);
    }
    return item;
  });

  if (!updated) {
    nextRows.push(normalizeNetWorthSnapshot_({
      id: 'nw_' + ym + '_loan_' + Utilities.getUuid().slice(0, 6),
      ym: ym,
      date: targetDate,
      account_name: accName,
      kind: 'loan',
      currency: 'HKD',
      amount_orig: newBalanceHkd,
      fx_rate: 1,
      balance_hkd: newBalanceHkd,
      source: 'loan_schedule',
      note: '按揭／貸款餘額自動更新',
      updated_at: nowIso
    }, ym, targetDate, nextRows.length, fxMap));
  }
  return nextRows;
}

function recordLoanRepayment_(payload, options) {
  const opts = payload || {};
  const runBody = function () {
    ensureTrustFoundation_();
    const cfg = getBalanceSheetConfig_();
    const loans = Array.isArray(cfg.loans) ? cfg.loans : [];
    const loanId = String(opts.loanId || '').trim();
    const loanIdx = loans.findIndex(function (item) { return item.id === loanId; });
    if (loanIdx === -1) throw new Error('找不到指定的按揭／貸款檔案');
    const loan = loans[loanIdx];

    const hktToday = formatDateHkt_(new Date());
    const ym = SharedCore.normalizeRecurringYearMonth(opts.ym || hktToday.slice(0, 7)) || hktToday.slice(0, 7);
    const payDate = String(opts.date || SharedCore.recurringOccurrenceDate(ym, loan.repaymentDay)).slice(0, 10);
    const ratePct = opts.annualRatePct !== undefined && opts.annualRatePct !== ''
      ? Math.max(0, Number(opts.annualRatePct) || 0)
      : loan.annualRatePct;
    const paymentHkd = opts.monthlyPaymentHkd !== undefined && opts.monthlyPaymentHkd !== ''
      ? Math.max(0, Number(opts.monthlyPaymentHkd) || 0)
      : loan.monthlyPaymentHkd;

    const sourceRef = SharedCore.loanRepaymentRef(loan.id, ym);
    const clientMutationId = String(opts.client_mutation_id || sourceRef);
    const existingTx = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
    const duplicate = existingTx.filter(function (tx) {
      return String(tx.source_ref || '') === sourceRef || String(tx.client_mutation_id || '') === clientMutationId;
    })[0];
    if (duplicate && !opts.force) {
      return {
        ok: true,
        idempotent: true,
        transaction: duplicate,
        balanceSheetConfig: cfg,
        netWorthSnapshots: readNetWorthSnapshots_()
      };
    }

    const split = SharedCore.computeLoanInstallmentSplit(loan.remainingPrincipalHkd, ratePct, paymentHkd);
    if (split.totalPaymentHkd <= 0) {
      throw new Error('貸款餘額或每月供款為 0，無需入帳');
    }

    const prevLoan = {
      remainingPrincipalHkd: loan.remainingPrincipalHkd,
      annualRatePct: loan.annualRatePct,
      monthlyPaymentHkd: loan.monthlyPaymentHkd,
      lastRunYm: loan.lastRunYm
    };
    const prevSnapshots = readNetWorthSnapshots_();
    const nowIso = nowHkt_();

    const updatedLoan = Object.assign({}, loan, {
      remainingPrincipalHkd: split.remainingAfterHkd,
      annualRatePct: split.ratePct,
      monthlyPaymentHkd: paymentHkd,
      lastRunYm: SharedCore.maxRecurringYearMonth(loan.lastRunYm, ym),
      updatedAt: nowIso
    });
    const nextLoans = loans.slice();
    nextLoans[loanIdx] = updatedLoan;
    const nextCfg = SharedCore.normalizeBalanceSheetConfig(Object.assign({}, cfg, { loans: nextLoans }));
    const nextSnapshots = updateLoanSnapshotBalance_(prevSnapshots, ym, payDate, loan.accountName || loan.name, split.remainingAfterHkd, nowIso);

    const actionGroupId = makeActionGroupId_();
    const splitPayload = {
      loan_id: loan.id,
      loan_name: loan.name,
      principal_hkd: split.principalHkd,
      interest_hkd: split.interestHkd,
      rate_pct: split.ratePct,
      remaining_after_hkd: split.remainingAfterHkd,
      total_payment_hkd: split.totalPaymentHkd
    };
    const noteText = String(opts.note || '').trim() || ('本金 HK$' + split.principalHkd.toLocaleString() + ' · 利息 HK$' + split.interestHkd.toLocaleString() + '（年利率 ' + split.ratePct + '%）');

    const created = addManualTransactionInternal_({
      date: payDate,
      timestamp: payDate + 'T08:00:00+08:00',
      source: opts.source || 'loan',
      type: 'expense',
      merchant: loan.name + ' 供款',
      category: loan.category || '居住水電',
      amount_orig: split.totalPaymentHkd,
      currency: 'HKD',
      amount_hkd: split.totalPaymentHkd,
      payment_method: loan.paymentAccount || '銀行自動轉帳',
      status: 'verified',
      note: noteText,
      source_ref: opts.force ? (sourceRef + ':' + Date.now()) : sourceRef,
      client_mutation_id: opts.force ? (clientMutationId + ':' + Date.now()) : clientMutationId,
      classification_source: 'loan_schedule',
      classification_confidence: 1,
      classification_reason: '按揭／貸款本息自動分拆',
      loan_split_json: SharedCore.formatLoanSplitJson(splitPayload),
      audit_action_group_id: actionGroupId,
      audit_actor: opts.actor || 'user',
      audit_action: 'record_loan_repayment',
      audit_details: {
        message: '記錄貸款供款：' + loan.name + '（本金 HK$' + split.principalHkd + '、利息 HK$' + split.interestHkd + '）',
        loanRevert: {
          loanId: loan.id,
          prevLoan: prevLoan,
          prevSnapshots: prevSnapshots
        }
      }
    });

    setJsonSetting_('balance_sheet_config_json', nextCfg);
    replaceSheetObjects_(SHEETS.NET_WORTH_SNAPSHOTS, nextSnapshots);
    invalidateBootstrapCache_();

    return {
      ok: true,
      idempotent: Boolean(created && created.idempotent),
      transaction: created && created.transaction ? created.transaction : null,
      balanceSheetConfig: nextCfg,
      netWorthSnapshots: readNetWorthSnapshots_(),
      actionGroupId: actionGroupId,
      undo: makeUndoPayload_(actionGroupId, 'record_loan_repayment', '撤銷貸款供款')
    };
  };

  if (options && options.alreadyLocked) return runBody();
  return withScriptLock_(runBody, 20000);
}

function runDailyLoanRepaymentsInternal_(referenceDate) {
  const cfg = getBalanceSheetConfig_();
  const loans = Array.isArray(cfg.loans) ? cfg.loans : [];
  if (!loans.length) return { added: 0, skipped: 0, touched: false };
  const existingTx = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
  const plan = SharedCore.planLoanRepaymentDailyRun(loans, existingTx, referenceDate);
  let added = 0;
  let skipped = 0;
  let touched = false;

  plan.actions.forEach(function (action) {
    if (action.action === 'skip_existing') {
      const latestCfg = getBalanceSheetConfig_();
      const idx = (latestCfg.loans || []).findIndex(function (l) { return l.id === action.loan.id; });
      if (idx !== -1 && latestCfg.loans[idx].lastRunYm !== action.repairLastRunYm) {
        latestCfg.loans[idx].lastRunYm = SharedCore.maxRecurringYearMonth(latestCfg.loans[idx].lastRunYm, action.repairLastRunYm);
        setJsonSetting_('balance_sheet_config_json', SharedCore.normalizeBalanceSheetConfig(latestCfg));
        touched = true;
      }
      skipped++;
      return;
    }
    if (action.action === 'skip_already_run' || action.action === 'skip_not_due') {
      skipped++;
      return;
    }
    if (action.action !== 'create') return;
    const res = recordLoanRepayment_({
      loanId: action.loan.id,
      ym: action.ym,
      date: action.occurrenceDate,
      source: 'recurring',
      actor: 'system'
    }, { alreadyLocked: true });
    if (res && res.idempotent) skipped++;
    else if (res && res.transaction) {
      added++;
      touched = true;
      try {
        notifyNewTransactionIfEnabled_(res.transaction);
      } catch (notifyErr) {
        console.error('Telegram loan notification error:', redactSecrets_(notifyErr && notifyErr.message));
      }
    }
  });

  return { added: added, skipped: skipped, touched: touched };
}

function syncIbkrPortfolio_(payload) {
  const opts = payload || {};
  const startedAt = Date.now();
  const eventSource = opts.fromTrigger ? 'recurring' : 'manual';
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const rawInput = opts.sheetId || opts.sheetUrl || opts.ibkrSheetId || getSetting_('ibkr_sheet_id') || '';
    const sheetId = SharedCore.extractGoogleSheetId(rawInput);
    if (!sheetId) {
      throw new Error('請先於設定填寫有效的 IBKR Google Sheet 連結或 ID');
    }
    let extSs = null;
    try {
      extSs = SpreadsheetApp.openById(sheetId);
    } catch (openErr) {
      const msg = redactSecrets_(openErr && openErr.message) || 'open_failed';
      recordAutomationEvent_({
        source: eventSource,
        event_type: 'sync_failed',
        status: 'failed',
        duration_ms: Date.now() - startedAt,
        error_code: msg,
        details: { stage: 'ibkr_open_failed' }
      });
      throw new Error('無法開啟 IBKR Google Sheet，請確認連結正確及已授權 Apps Script 存取：' + msg);
    }

    const dashSheet = extSs.getSheetByName('帳戶總覽 Dashboard') || extSs.getSheets()[0];
    if (!dashSheet) {
      throw new Error('目標試算表缺少「帳戶總覽 Dashboard」分頁');
    }
    const monthlySheet = extSs.getSheetByName('每月彙總');
    const baselineSheet = extSs.getSheetByName('期初持倉基準');
    const dashRows = dashSheet.getDataRange().getValues();
    const monthlyRows = monthlySheet ? monthlySheet.getDataRange().getValues() : [];
    const baselineRows = baselineSheet ? baselineSheet.getDataRange().getValues() : [];
    const portfolio = SharedCore.parseIbkrSheetData(dashRows, monthlyRows, baselineRows, nowHkt_());

    if (!portfolio || (portfolio.navHkd <= 0 && (!portfolio.holdings || !portfolio.holdings.length))) {
      recordAutomationEvent_({
        source: eventSource,
        event_type: 'sync_failed',
        status: 'failed',
        duration_ms: Date.now() - startedAt,
        error_code: 'ibkr_parse_empty',
        details: { stage: 'ibkr_parse_empty' }
      });
      throw new Error('未能於目標試算表解析到 IBKR 持倉或 NAV 資料');
    }

    setSetting_('ibkr_sheet_id', sheetId);
    setSetting_('ibkr_portfolio_cache_json', JSON.stringify(portfolio));
    invalidateBootstrapCache_();
    recordAutomationEvent_({
      source: eventSource,
      event_type: 'sync_completed',
      status: 'success',
      added_count: portfolio.holdings.length,
      duration_ms: Date.now() - startedAt,
      details: { stage: 'ibkr_sync', holdings: portfolio.holdings.length, navHkd: portfolio.navHkd }
    });
    return { ok: true, ibkrPortfolio: portfolio, ibkrSheetId: sheetId };
  }, 25000);
}

function sheetHeadersFor_(sheetName) {
  if (sheetName === SHEETS.TX) return TX_REQUIRED_HEADERS;
  if (sheetName === SHEETS.STATEMENTS) return STATEMENT_HEADERS;
  if (sheetName === SHEETS.NET_WORTH_SNAPSHOTS) return NET_WORTH_SNAPSHOT_HEADERS;
  if (sheetName === SHEETS.ACCOUNTS) return ACCOUNT_HEADERS;
  if (sheetName === SHEETS.CATEGORIES) return CATEGORY_HEADERS;
  if (sheetName === SHEETS.RULES) return ['id', 'pattern', 'match_type', 'category', 'type', 'normalized_name', 'hit_count', 'updated_at'];
  if (sheetName === SHEETS.BUDGETS) return ['category', 'monthly_limit_hkd', 'alert_threshold_pct'];
  if (sheetName === SHEETS.RECURRING) return ['id', 'name', 'day_of_month', 'amount', 'currency', 'category', 'type', 'payment_method', 'active', 'last_run_ym'];
  if (sheetName === SHEETS.AUDIT_LOG) return AUDIT_LOG_HEADERS;
  if (sheetName === SHEETS.AUTOMATION_EVENTS) return AUTOMATION_EVENT_HEADERS;
  return ['key', 'value'];
}

function ensureDataSheet_(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const headers = sheetHeadersFor_(sheetName);
  const sheet = ensureSheet_(ss, sheetName, headers, '#334155');
  const actualHeaders = ensureColumns_(sheet, headers, '#334155');
  return { sheet: sheet, headers: actualHeaders };
}

function appendSheetObjects_(sheetName, objects) {
  const list = Array.isArray(objects) ? objects : [];
  if (!list.length) return 0;
  const ensured = ensureDataSheet_(sheetName);
  const sheet = ensured.sheet;
  const headers = ensured.headers;
  const startRow = sheet.getLastRow() + 1;
  const values = list.map(function (obj) {
    return headers.map(function (header) {
      return sanitizeSheetValue_(header, obj && obj[header] !== undefined ? obj[header] : '');
    });
  });
  applyTextFormatsForColumns_(sheet, startRow, values.length, headers);
  sheet.getRange(startRow, 1, values.length, headers.length).setValues(values);
  return values.length;
}

function replaceSheetObjects_(sheetName, objects) {
  const list = Array.isArray(objects) ? objects : [];
  const ensured = ensureDataSheet_(sheetName);
  const sheet = ensured.sheet;
  const headers = ensured.headers;
  const oldLastRow = sheet.getLastRow();
  if (oldLastRow > 1) {
    sheet.getRange(2, 1, oldLastRow - 1, headers.length).clearContent();
  }
  if (list.length) {
    const values = list.map(function (obj) {
      return headers.map(function (header) {
        return sanitizeSheetValue_(header, obj && obj[header] !== undefined ? obj[header] : '');
      });
    });
    applyTextFormatsForColumns_(sheet, 2, values.length, headers);
    sheet.getRange(2, 1, values.length, headers.length).setValues(values);
    if (oldLastRow - 1 > values.length) {
      sheet.deleteRows(values.length + 2, (oldLastRow - 1) - values.length);
    }
  } else if (oldLastRow > 1) {
    sheet.deleteRows(2, oldLastRow - 1);
  }
  return list.length;
}

function normalizeStatement_(statement) {
  const src = statement || {};
  return {
    id: String(src.id || ''),
    account_id: String(src.account_id || ''),
    cycle_start_date: String(src.cycle_start_date || '').slice(0, 10),
    cycle_end_date: String(src.cycle_end_date || '').slice(0, 10),
    statement_date: String(src.statement_date || src.cycle_end_date || '').slice(0, 10),
    due_date: String(src.due_date || '').slice(0, 10),
    statement_total_hkd: src.statement_total_hkd === '' || src.statement_total_hkd === null || src.statement_total_hkd === undefined
      ? '' : Math.round(Number(src.statement_total_hkd) * 100) / 100,
    recorded_total_hkd: src.recorded_total_hkd === '' || src.recorded_total_hkd === null || src.recorded_total_hkd === undefined
      ? '' : Math.round(Number(src.recorded_total_hkd) * 100) / 100,
    difference_hkd: src.difference_hkd === '' || src.difference_hkd === null || src.difference_hkd === undefined
      ? '' : Math.round(Number(src.difference_hkd) * 100) / 100,
    status: String(src.status || 'open'),
    paid_at: String(src.paid_at || ''),
    paid_tx_id: String(src.paid_tx_id || ''),
    reconciled_at: String(src.reconciled_at || ''),
    note: String(src.note || ''),
    created_at: String(src.created_at || ''),
    updated_at: String(src.updated_at || '')
  };
}

function readStatements_() {
  ensureTrustFoundation_();
  return readObjects_(SHEETS.STATEMENTS).map(normalizeStatement_).filter(function (statement) {
    return statement.id && statement.account_id;
  });
}

function listStatements_(payload) {
  ensureTrustFoundation_();
  const preloaded = payload && payload.preloaded && typeof payload.preloaded === 'object' ? payload.preloaded : null;
  const accounts = preloaded && Array.isArray(preloaded.accounts) ? preloaded.accounts : getAccountsList_();
  const transactions = preloaded && Array.isArray(preloaded.transactions)
    ? preloaded.transactions
    : readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
  const savedStatements = preloaded && Array.isArray(preloaded.statements) ? preloaded.statements : readStatements_();
  const referenceDate = payload && payload.referenceDate
    ? String(payload.referenceDate).slice(0, 10)
    : Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM-dd');
  const statements = SharedCore.generateStatementCycles(accounts, savedStatements, transactions, referenceDate)
    .map(function (statement) {
      const summary = SharedCore.computeStatementSummary(statement, transactions, accounts, referenceDate);
      return Object.assign({}, normalizeStatement_(statement), {
        recorded_total_hkd: summary.recordedTotalHkd,
        difference_hkd: summary.differenceHkd === null ? '' : summary.differenceHkd,
        status: summary.status,
        summary: summary
      });
    });
  return { ok: true, statements: statements, referenceDate: referenceDate };
}

function saveStatement_(payload) {
  const opts = payload || {};
  const incoming = normalizeStatement_(opts.statement || opts);
  if (!incoming.account_id || !incoming.cycle_start_date || !incoming.cycle_end_date) {
    throw new Error('結單缺少帳戶或週期日期');
  }
  if (!incoming.id) {
    incoming.id = 'stmt_' + incoming.account_id.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' + incoming.cycle_end_date.replace(/-/g, '');
  }
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const accounts = getAccountsList_();
    const account = accounts.filter(function (acc) { return String(acc.id || acc.name) === incoming.account_id; })[0];
    if (!account) throw new Error('找不到結單帳戶');
    const transactions = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
    if (incoming.paid_tx_id) {
      const paidTx = transactions.filter(function (tx) {
        return String(tx.id) === incoming.paid_tx_id && !SharedCore.isDeletedTransaction(tx);
      })[0];
      if (!paidTx) throw new Error('找不到還款交易');
      if (paidTx.type !== 'transfer') throw new Error('還款連結必須是內部轉帳／還款交易，避免重複計入消費');
    }
    const existingList = readStatements_();
    const existing = existingList.filter(function (statement) { return statement.id === incoming.id; })[0] || null;
    const summary = SharedCore.computeStatementSummary(incoming, transactions, accounts);
    incoming.recorded_total_hkd = summary.recordedTotalHkd;
    incoming.difference_hkd = summary.differenceHkd === null ? '' : summary.differenceHkd;
    if (opts.markPaid) {
      incoming.status = 'paid';
      incoming.paid_at = incoming.paid_at || nowHkt_();
    } else if (opts.markReconciled) {
      incoming.status = 'reconciled';
      incoming.reconciled_at = incoming.reconciled_at || nowHkt_();
    } else {
      incoming.status = summary.status;
      if (incoming.status === 'reconciled' && !incoming.reconciled_at) incoming.reconciled_at = nowHkt_();
    }
    incoming.created_at = existing && existing.created_at ? existing.created_at : (incoming.created_at || nowHkt_());
    incoming.updated_at = nowHkt_();
    const nextList = existingList.filter(function (statement) { return statement.id !== incoming.id; });
    nextList.push(incoming);
    replaceSheetObjects_(SHEETS.STATEMENTS, nextList);
    recordAuditEntries_([{
      actor: 'user',
      action: 'save_statement',
      entity_type: 'statement',
      entity_id: incoming.id,
      action_group_id: makeActionGroupId_(),
      before: existing || {},
      after: incoming,
      details: { message: '儲存信用卡結單對帳' }
    }]);
    invalidateBootstrapCache_();
    const savedSummary = SharedCore.computeStatementSummary(incoming, transactions, accounts);
    return {
      ok: true,
      statement: Object.assign({}, incoming, { summary: savedSummary }),
      statements: listStatements_({ preloaded: { accounts: accounts, transactions: transactions, statements: nextList } }).statements
    };
  }, 15000);
}

function createStatementAdjustment_(payload) {
  const opts = payload || {};
  const statementId = String(opts.statementId || '').trim();
  const reason = String(opts.reason || '').trim();
  if (!statementId) throw new Error('缺少結單 ID');
  if (!reason) throw new Error('請填寫對帳調整原因');
  return withScriptLock_(function () {
    const accounts = getAccountsList_();
    const transactions = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
    const listed = listStatements_({ preloaded: { accounts: accounts, transactions: transactions } }).statements;
    const statement = listed.filter(function (item) { return item.id === statementId; })[0];
    if (!statement) throw new Error('找不到結單');
    const summary = statement.summary || SharedCore.computeStatementSummary(statement, transactions, accounts);
    if (summary.differenceHkd === null || Math.abs(summary.differenceHkd) <= 0.01) {
      throw new Error('結單差額為零，無需調整');
    }
    const account = accounts.filter(function (acc) {
      return String(acc.id || acc.name) === String(statement.account_id);
    })[0];
    const diff = summary.differenceHkd;
    const result = addManualTransaction_({
      date: statement.cycle_end_date,
      timestamp: statement.cycle_end_date + 'T12:00:00+08:00',
      source: 'statement_adjustment',
      type: diff > 0 ? 'expense' : 'refund',
      merchant: (account ? account.name : '信用卡') + ' 對帳調整',
      merchant_raw: 'Statement adjustment ' + statement.id,
      category: '其他',
      amount_orig: Math.abs(diff),
      amount_hkd: Math.abs(diff),
      currency: 'HKD',
      payment_method: account ? account.name : '信用卡',
      status: 'verified',
      note: '[對帳調整] ' + reason + ' · 結單 ' + statement.id,
      source_ref: 'statement-adjustment:' + statement.id + ':' + Utilities.getUuid().slice(0, 8),
      classification_source: 'manual',
      classification_confidence: 1,
      classification_reason: '用戶確認結單對帳調整'
    });
    return {
      ok: true,
      transaction: result.transaction,
      statements: listStatements_({}).statements
    };
  }, 20000);
}

function collectBackupData_(options) {
  ensureTrustFoundation_();
  const opts = options || {};
  const notifications = getNotificationSettingsSummary_();
  return {
    transactions: readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_),
    merchantRules: readObjects_(SHEETS.RULES),
    budgets: readObjects_(SHEETS.BUDGETS),
    recurring: readObjects_(SHEETS.RECURRING),
    accounts: getAccountsList_(),
    categories: getCategoriesList_(),
    statements: readStatements_(),
    netWorthSnapshots: readNetWorthSnapshots_(),
    savedViews: opts.savedViews && Array.isArray(opts.savedViews) ? opts.savedViews : getSavedViews_(),
    auditLog: opts.includeAuditLog ? readRecentObjects_(SHEETS.AUDIT_LOG, 2000) : [],
    settings: {
      defaultTripTag: String(getSetting_('default_trip_tag') || ''),
      taxReserve: getTaxReserveConfig_(),
      notifications: {
        enabled: Boolean(notifications.enabled),
        scope: notifications.scope,
        skipTransfers: notifications.skipTransfers !== false,
        budgetAlertEnabled: Boolean(notifications.budgetAlertEnabled),
        statementReminderEnabled: Boolean(notifications.statementReminderEnabled)
      },
      monthCloseChecks: getMonthCloseChecks_(),
      balanceSheetConfig: getBalanceSheetConfig_()
    }
  };
}

function exportBackup_(payload) {
  const opts = payload || {};
  const exportedAt = nowHkt_();
  const backup = SharedCore.buildBackupPayload(collectBackupData_(opts), {
    includeTrash: opts.includeTrash !== false,
    includeAuditLog: opts.includeAuditLog === true,
    exportedAt: exportedAt,
    milestone: '6.5',
    frontendCache: 'auto-ledger-v20'
  });
  setSetting_('last_backup_at', exportedAt);
  setSetting_('last_backup_transaction_count', String(backup.counts.transactions || 0));
  invalidateBootstrapCache_();
  recordAutomationEvent_({
    source: 'manual',
    event_type: 'sync_completed',
    status: 'success',
    added_count: backup.counts.transactions || 0,
    details: { stage: 'backup_exported', count: backup.counts.transactions || 0 }
  });
  return { ok: true, backup: backup, lastBackupAt: exportedAt };
}

function previewRestore_(payload) {
  const opts = payload || {};
  const backup = opts.backup || opts;
  const current = collectBackupData_({ includeAuditLog: false });
  const plan = SharedCore.planRestore(current, backup, opts.mode || 'merge');
  return { ok: true, preview: plan };
}

function restoreCollectionKey_(collection, item) {
  if (!item) return '';
  if (collection === 'transactions') return item.id ? 'id:' + item.id : item.source_ref ? 'ref:' + item.source_ref : item.client_mutation_id ? 'mutation:' + item.client_mutation_id : '';
  if (collection === 'budgets') return item.category ? 'category:' + item.category : '';
  if (collection === 'categories') return item.id || item.label ? 'category:' + (item.id || item.label) : '';
  if (collection === 'merchantRules') return item.id ? 'id:' + item.id : item.pattern ? 'pattern:' + String(item.pattern).toLowerCase() : '';
  if (collection === 'netWorthSnapshots') {
    if (item.id) return 'id:' + item.id;
    if (item.ym && item.account_name) return 'nw:' + String(item.ym) + ':' + String(item.account_name).trim().toLowerCase() + ':' + SharedCore.normalizeBalanceSheetKind(item.kind);
    return '';
  }
  if (item.id) return 'id:' + item.id;
  if (item.name) return 'name:' + String(item.name).toLowerCase();
  return '';
}

function applyRestoreSettings_(settings, mode) {
  const incoming = settings || {};
  const completed = [];
  if (incoming.defaultTripTag !== undefined) {
    setSetting_('default_trip_tag', SharedCore.normalizeTagsString(incoming.defaultTripTag || ''));
    completed.push('defaultTripTag');
  }
  if (incoming.taxReserve !== undefined) {
    setSetting_('tax_reserve_json', JSON.stringify(SharedCore.normalizeTaxReserveConfig(incoming.taxReserve)));
    completed.push('taxReserve');
  }
  if (incoming.balanceSheetConfig && typeof incoming.balanceSheetConfig === 'object') {
    setJsonSetting_('balance_sheet_config_json', SharedCore.normalizeBalanceSheetConfig(incoming.balanceSheetConfig));
    completed.push('balanceSheetConfig');
  }
  if (incoming.monthCloseChecks && typeof incoming.monthCloseChecks === 'object') {
    const nextChecks = mode === 'replace'
      ? incoming.monthCloseChecks
      : Object.assign({}, getMonthCloseChecks_(), incoming.monthCloseChecks);
    setJsonSetting_('month_close_checks_json', nextChecks);
    completed.push('monthCloseChecks');
  }
  if (incoming.notifications && typeof incoming.notifications === 'object') {
    const props = PropertiesService.getScriptProperties();
    const updates = {};
    if (incoming.notifications.scope !== undefined) updates[TG_PROPS.SCOPE] = incoming.notifications.scope === 'review_only' ? 'review_only' : 'all';
    if (incoming.notifications.skipTransfers !== undefined) updates[TG_PROPS.SKIP_TRANSFERS] = incoming.notifications.skipTransfers ? 'true' : 'false';
    // Enabled/budget/statement flags are preferences only; credentials are never restored.
    if (incoming.notifications.enabled !== undefined) updates[TG_PROPS.ENABLED] = incoming.notifications.enabled ? 'true' : 'false';
    if (incoming.notifications.budgetAlertEnabled !== undefined) updates[TG_PROPS.BUDGET_ALERT_ENABLED] = incoming.notifications.budgetAlertEnabled ? 'true' : 'false';
    if (incoming.notifications.statementReminderEnabled !== undefined) updates[TG_PROPS.STATEMENT_REMINDER_ENABLED] = incoming.notifications.statementReminderEnabled ? 'true' : 'false';
    if (Object.keys(updates).length) props.setProperties(updates);
    completed.push('notifications');
  }
  return completed;
}

function applyRestore_(payload) {
  const opts = payload || {};
  const backup = opts.backup || {};
  const mode = opts.mode === 'replace' ? 'replace' : 'merge';
  const validation = SharedCore.validateBackupPayload(backup);
  if (!validation.valid) {
    throw new Error('備份驗證失敗：' + validation.errors.join('；'));
  }
  if (mode === 'replace') {
    if (opts.currentBackupDownloaded !== true) throw new Error('取代還原前必須先下載現況備份');
    if (String(opts.confirmText || '').trim() !== '取代還原') throw new Error('請輸入「取代還原」確認');
  }
  return withScriptLock_(function () {
    const completed = [];
    const failed = [];
    let preview = null;
    try {
      ensureTrustFoundation_();
      const current = collectBackupData_({ includeAuditLog: false });
      preview = SharedCore.planRestore(current, backup, mode);
      if (!preview.valid) {
        throw new Error('還原預覽發現無效紀錄，已停止寫入');
      }
      const incoming = backup.data || {};
      const collectionSheets = {
        transactions: SHEETS.TX,
        merchantRules: SHEETS.RULES,
        budgets: SHEETS.BUDGETS,
        recurring: SHEETS.RECURRING,
        accounts: SHEETS.ACCOUNTS,
        categories: SHEETS.CATEGORIES,
        statements: SHEETS.STATEMENTS,
        netWorthSnapshots: SHEETS.NET_WORTH_SNAPSHOTS
      };
      const currentByCollection = {
        transactions: current.transactions,
        merchantRules: current.merchantRules,
        budgets: current.budgets,
        recurring: current.recurring,
        accounts: current.accounts,
        categories: current.categories,
        statements: current.statements,
        netWorthSnapshots: current.netWorthSnapshots
      };
      Object.keys(collectionSheets).forEach(function (collection) {
        try {
          const incomingList = Array.isArray(incoming[collection]) ? incoming[collection] : [];
          if (collection === 'recurring' && mode === 'replace') {
            const mergedRecurring = SharedCore.mergeRecurringDefinitions(currentByCollection.recurring || [], incomingList);
            replaceSheetObjects_(collectionSheets[collection], mergedRecurring);
            completed.push(collection + ':' + mergedRecurring.length);
          } else if (collection === 'recurring') {
            const mergedIncoming = SharedCore.mergeRecurringDefinitions(currentByCollection.recurring || [], incomingList);
            const finalRecurring = (currentByCollection.recurring || []).map(function (item) {
              const match = mergedIncoming.filter(function (candidate) {
                return String(candidate.id || '') === String(item.id || '') ||
                  SharedCore.recurringDefinitionSignature(candidate) === SharedCore.recurringDefinitionSignature(item);
              })[0];
              return Object.assign({}, item, {
                last_run_ym: SharedCore.maxRecurringYearMonth(item.last_run_ym, match && match.last_run_ym)
              });
            });
            const currentIds = {};
            const currentSignatures = {};
            finalRecurring.forEach(function (item) {
              currentIds[String(item.id || '')] = true;
              currentSignatures[SharedCore.recurringDefinitionSignature(item)] = true;
            });
            const recurringAdditions = mergedIncoming.filter(function (item) {
              return !currentIds[String(item.id || '')] &&
                !currentSignatures[SharedCore.recurringDefinitionSignature(item)];
            });
            replaceSheetObjects_(collectionSheets[collection], finalRecurring.concat(recurringAdditions));
            completed.push(collection + ':+' + recurringAdditions.length);
          } else if (mode === 'replace') {
            replaceSheetObjects_(collectionSheets[collection], incomingList);
            completed.push(collection + ':' + incomingList.length);
          } else {
            const existingKeys = {};
            (currentByCollection[collection] || []).forEach(function (item) {
              const key = restoreCollectionKey_(collection, item);
              if (key) existingKeys[key] = true;
              if (collection === 'transactions' && item.source_ref) existingKeys['ref:' + item.source_ref] = true;
              if (collection === 'transactions' && item.client_mutation_id) existingKeys['mutation:' + item.client_mutation_id] = true;
            });
            const additions = incomingList.filter(function (item) {
              const key = restoreCollectionKey_(collection, item);
              if (key && existingKeys[key]) return false;
              if (collection === 'transactions' && item.source_ref && existingKeys['ref:' + item.source_ref]) return false;
              if (collection === 'transactions' && item.client_mutation_id && existingKeys['mutation:' + item.client_mutation_id]) return false;
              if (key) existingKeys[key] = true;
              return true;
            });
            appendSheetObjects_(collectionSheets[collection], additions);
            completed.push(collection + ':+' + additions.length);
          }
        } catch (err) {
          failed.push({ collection: collection, error: redactSecrets_(err && err.message ? err.message : err).slice(0, 300) });
        }
      });
      try {
        const incomingViews = Array.isArray(incoming.savedViews) ? incoming.savedViews : [];
        if (mode === 'replace') {
          saveSavedViews_({ savedViews: incomingViews });
        } else {
          const existingViews = getSavedViews_();
          const seen = {};
          existingViews.forEach(function (view) { seen[String(view.id || view.name)] = true; });
          const mergedViews = existingViews.concat(incomingViews.filter(function (view) {
            return !seen[String(view.id || view.name)];
          }));
          saveSavedViews_({ savedViews: mergedViews });
        }
        completed.push('savedViews');
      } catch (err) {
        failed.push({ collection: 'savedViews', error: redactSecrets_(err && err.message ? err.message : err).slice(0, 300) });
      }
      try {
        completed.push.apply(completed, applyRestoreSettings_(incoming.settings || {}, mode).map(function (key) {
          return 'settings.' + key;
        }));
      } catch (err) {
        failed.push({ collection: 'settings', error: redactSecrets_(err && err.message ? err.message : err).slice(0, 300) });
      }
      const groupId = makeActionGroupId_();
      recordAuditEntries_([{
        actor: 'user',
        action: mode === 'replace' ? 'restore_replace' : 'restore_merge',
        entity_type: 'backup',
        entity_id: String(backup.exportedAt || ''),
        action_group_id: groupId,
        diff: {
          before: { transactionCount: current.transactions.length },
          after: {
            mode: mode,
            completed: completed,
            failedCount: failed.length,
            projectedTransactionCount: preview.projectedTransactionCount
          }
        },
        details: { message: failed.length ? '還原部分完成' : '還原完成', count: completed.length }
      }]);
      invalidateBootstrapCache_();
      return {
        ok: true,
        partial: failed.length > 0,
        mode: mode,
        preview: preview,
        completed: completed,
        failed: failed,
        actionGroupId: groupId
      };
    } catch (err) {
      if (completed.length) {
        invalidateBootstrapCache_();
        return {
          ok: true,
          partial: true,
          mode: mode,
          preview: preview,
          completed: completed,
          failed: failed.concat([{ collection: 'restore', error: redactSecrets_(err && err.message ? err.message : err).slice(0, 300) }])
        };
      }
      throw err;
    }
  }, 30000);
}

function previewImport_(payload) {
  const opts = payload || {};
  let records = Array.isArray(opts.records) ? opts.records : [];
  let headers = Array.isArray(opts.headers) ? opts.headers : [];
  if (opts.csvText) {
    const parsed = SharedCore.parseCsvText(opts.csvText);
    headers = parsed.headers;
    records = parsed.rows;
  }
  const mapping = opts.mapping || SharedCore.detectCsvMapping(headers);
  const existing = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
  const plan = SharedCore.planCsvImport(records, mapping, existing, {
    dateFormat: opts.dateFormat || '',
    trustStatus: opts.trustStatus === true
  });
  return { ok: true, headers: headers, mapping: mapping, preview: plan };
}

function applyImport_(payload) {
  const opts = payload || {};
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    let records = Array.isArray(opts.records) ? opts.records : [];
    let headers = Array.isArray(opts.headers) ? opts.headers : [];
    if (opts.csvText) {
      const parsed = SharedCore.parseCsvText(opts.csvText);
      headers = parsed.headers;
      records = parsed.rows;
    }
    const mapping = opts.mapping || SharedCore.detectCsvMapping(headers);
    const existing = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
    const plan = SharedCore.planCsvImport(records, mapping, existing, {
      dateFormat: opts.dateFormat || '',
      trustStatus: opts.trustStatus === true
    });
    const groupId = makeActionGroupId_();
    const toAppend = [];
    const created = [];
    const auditPairs = [];
    plan.rows.filter(function (row) { return row.action === 'create'; }).forEach(function (row) {
      const tx = Object.assign({}, row.transaction);
      tx.id = tx.id || ('tx_import_' + Utilities.getUuid().slice(0, 10));
      tx.dedup_key = tx.date + '_' + Number(tx.amount_hkd || 0).toFixed(2);
      tx.created_at = nowHkt_();
      tx.updated_at = nowHkt_();
      tx.row_version = 1;
      if (tx.category_allocations_json) {
        const check = SharedCore.normalizeCategoryAllocations(tx.category_allocations_json, tx.amount_hkd, tx.category);
        if (!check.valid) {
          tx.category_allocations_json = '';
        } else {
          tx.category_allocations_json = JSON.stringify(check.allocations);
          tx.category = check.allocations[0].category;
        }
      }
      toAppend.push(tx);
      const normalized = normalizeTransactionForOutput_(tx);
      created.push(normalized);
      auditPairs.push({ before: {}, after: normalized });
    });
    if (toAppend.length) {
      appendSheetObjects_(SHEETS.TX, toAppend);
    }
    const audit = auditTransactionPairs_(auditPairs, {
      actor: 'user',
      action: 'import_transactions',
      label: '復原整批匯入',
      actionGroupId: groupId
    });
    recordAutomationEvent_({
      source: 'manual',
      event_type: 'sync_completed',
      status: 'success',
      added_count: created.length,
      skipped_count: plan.summary.skip,
      details: { stage: 'csv_import_completed', added: created.length, skipped: plan.summary.skip, failed: plan.summary.invalid }
    });
    invalidateBootstrapCache_();
    return {
      ok: true,
      createdCount: created.length,
      skippedCount: plan.summary.skip,
      invalidCount: plan.summary.invalid,
      transactions: created,
      preview: plan,
      undo: audit.undo,
      actionGroupId: groupId
    };
  }, 30000);
}

function findTransactionRow_(id) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEETS.TX);
  const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
  const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
  const data = sheet.getDataRange().getValues();
  const idCol = headers.indexOf('id');
  for (let r = 1; r < data.length; r++) {
    if (String(data[r][idCol] || '') !== String(id || '')) continue;
    const raw = {};
    headers.forEach(function (header, idx) {
      raw[header] = normalizeSheetCell_(header, data[r][idx], ssTz);
    });
    return {
      sheet: sheet,
      headers: headers,
      data: data,
      rowIndex: r,
      transaction: normalizeTransactionForOutput_(raw)
    };
  }
  return null;
}

function writeTransactionRow_(found, tx) {
  const rowVals = found.headers.map(function (header) {
    return sanitizeSheetValue_(header, tx[header] !== undefined ? tx[header] : '');
  });
  applyTextFormatsForColumns_(found.sheet, found.rowIndex + 1, 1, found.headers);
  found.sheet.getRange(found.rowIndex + 1, 1, 1, found.headers.length).setValues([rowVals]);
  found.data[found.rowIndex] = rowVals;
}

function mergeTransactions_(payload) {
  const opts = payload || {};
  const primaryId = String(opts.primaryId || '').trim();
  const secondaryId = String(opts.secondaryId || '').trim();
  if (!primaryId || !secondaryId || primaryId === secondaryId) throw new Error('請選擇兩筆不同帳目合併');
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const primaryFound = findTransactionRow_(primaryId);
    const secondaryFound = findTransactionRow_(secondaryId);
    if (!primaryFound || !secondaryFound) throw new Error('找不到要合併的帳目');
    const primaryBefore = primaryFound.transaction;
    const secondaryBefore = secondaryFound.transaction;
    if (SharedCore.isDeletedTransaction(primaryBefore) || SharedCore.isDeletedTransaction(secondaryBefore)) {
      throw new Error('回收桶帳目不可合併');
    }
    const amountDiff = Math.abs(Number(primaryBefore.amount_hkd) - Number(secondaryBefore.amount_hkd));
    if (amountDiff > 0.01 && opts.confirmAmountMismatch !== true) {
      throw new Error('兩筆金額不同，合併前必須明確確認；系統不會自動改金額');
    }
    const primaryAfter = Object.assign({}, primaryBefore);
    if (!primaryAfter.merchant_raw && secondaryBefore.merchant_raw) primaryAfter.merchant_raw = secondaryBefore.merchant_raw;
    if (!primaryAfter.source_ref && secondaryBefore.source_ref) primaryAfter.source_ref = secondaryBefore.source_ref;
    if (!primaryAfter.payment_method && secondaryBefore.payment_method) primaryAfter.payment_method = secondaryBefore.payment_method;
    primaryAfter.note = appendNote_(primaryAfter.note, '已手動合併帳目 ' + secondaryId);
    touchTransactionMetadata_(primaryBefore, primaryAfter);
    const secondaryAfter = Object.assign({}, secondaryBefore, {
      deleted_at: nowHkt_(),
      deleted_by: 'manual_merge',
      merged_into_id: primaryId
    });
    touchTransactionMetadata_(secondaryBefore, secondaryAfter);
    writeTransactionRow_(primaryFound, primaryAfter);
    writeTransactionRow_(secondaryFound, secondaryAfter);
    const audit = auditTransactionPairs_([
      { before: primaryBefore, after: normalizeTransactionForOutput_(primaryAfter) },
      { before: secondaryBefore, after: normalizeTransactionForOutput_(secondaryAfter) }
    ], {
      actor: 'user',
      action: 'merge_transactions',
      label: '拆開合併'
    });
    invalidateBootstrapCache_();
    return {
      ok: true,
      primary: normalizeTransactionForOutput_(primaryAfter),
      secondary: normalizeTransactionForOutput_(secondaryAfter),
      undo: audit.undo,
      actionGroupId: audit.actionGroupId
    };
  }, 15000);
}

function unmergeTransaction_(payload) {
  const opts = payload || {};
  const secondaryId = String(opts.secondaryId || opts.id || '').trim();
  if (!secondaryId) throw new Error('缺少要拆開的帳目');
  const auditEntries = readObjects_(SHEETS.AUDIT_LOG).filter(function (entry) {
    return entry.action === 'merge_transactions' && String(entry.entity_id) === secondaryId && !entry.reverted_at;
  });
  if (!auditEntries.length) throw new Error('找不到可拆開的合併紀錄');
  const groupId = auditEntries[auditEntries.length - 1].action_group_id;
  const result = revertActionGroup_({ actionGroupId: groupId });
  result.unmerged = true;
  return result;
}

function linkRefund_(payload) {
  const opts = payload || {};
  const refundId = String(opts.refundId || '').trim();
  const originalId = String(opts.originalId || '').trim();
  if (!refundId) throw new Error('缺少退款帳目');
  return withScriptLock_(function () {
    ensureTrustFoundation_();
    const refundFound = findTransactionRow_(refundId);
    if (!refundFound) throw new Error('找不到退款帳目');
    const refundBefore = refundFound.transaction;
    if (refundBefore.type !== 'refund') throw new Error('只有退款交易可以連結原消費');
    let original = null;
    if (originalId) {
      const originalFound = findTransactionRow_(originalId);
      if (!originalFound) throw new Error('找不到原消費帳目');
      original = originalFound.transaction;
      if (original.type !== 'expense') throw new Error('退款只能連結支出交易');
      const allTx = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
      const summary = SharedCore.refundSummaryForTransaction(original, allTx.filter(function (tx) {
        return String(tx.id) !== refundId;
      }));
      if (Math.abs(Number(refundBefore.amount_hkd) || 0) > summary.remainingHkd + 0.01) {
        throw new Error('退款金額超過原消費剩餘可退金額 HK$' + summary.remainingHkd.toFixed(2));
      }
    }
    const refundAfter = Object.assign({}, refundBefore, { refund_of_tx_id: originalId });
    touchTransactionMetadata_(refundBefore, refundAfter);
    writeTransactionRow_(refundFound, refundAfter);
    const audit = auditTransactionPairs_([
      { before: refundBefore, after: normalizeTransactionForOutput_(refundAfter) }
    ], {
      actor: 'user',
      action: originalId ? 'link_refund' : 'unlink_refund',
      label: originalId ? '復原退款連結' : '復原解除退款連結'
    });
    invalidateBootstrapCache_();
    const allTxAfter = readObjects_(SHEETS.TX).map(normalizeTransactionForOutput_);
    return {
      ok: true,
      transaction: normalizeTransactionForOutput_(refundAfter),
      original: original,
      refundSummary: original ? SharedCore.refundSummaryForTransaction(original, allTxAfter) : null,
      undo: audit.undo,
      actionGroupId: audit.actionGroupId
    };
  }, 15000);
}

function checkAndNotifyStatementReminders_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(TG_PROPS.STATEMENT_REMINDER_ENABLED) !== 'true') return { ok: true, sent: 0, skipped: 0 };
  const botToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();
  if (!botToken || !chatId) return { ok: true, sent: 0, skipped: 0 };
  const today = Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM-dd');
  const sentMap = getJsonSetting_('statement_reminders_sent_json', {});
  let sent = 0;
  let skipped = 0;
  listStatements_({ referenceDate: today }).statements.forEach(function (statement) {
    const summary = statement.summary || {};
    if (!statement.due_date || summary.status === 'paid' || summary.status === 'ignored') return;
    const days = Math.round((new Date(statement.due_date + 'T00:00:00+08:00').getTime() -
      new Date(today + 'T00:00:00+08:00').getTime()) / 86400000);
    if (days !== 3 && days !== 0) return;
    const key = statement.id + ':' + statement.due_date + ':' + days;
    if (sentMap[key]) {
      skipped += 1;
      return;
    }
    const amount = Number(statement.statement_total_hkd) > 0
      ? Number(statement.statement_total_hkd)
      : Number(summary.recordedTotalHkd) || 0;
    sendTelegramMessage_(botToken, chatId, [
      '💳 <b>信用卡還款提醒</b>',
      '帳戶：<b>' + escapeTelegramHtml_(summary.accountName || statement.account_id) + '</b>',
      '到期日：' + escapeTelegramHtml_(statement.due_date) + (days === 0 ? '（今日）' : '（3 日後）'),
      '金額：<b>HK$' + amount.toFixed(2) + '</b>'
    ].join('\n'));
    sentMap[key] = nowHkt_();
    sent += 1;
  });
  setJsonSetting_('statement_reminders_sent_json', sentMap);
  return { ok: true, sent: sent, skipped: skipped };
}


function settleSplit_(payload) {
  return withScriptLock_(function () {
    const opts = payload || {};
    const incomingTxId = String(opts.incomingTxId || '').trim();
    const rawAllocations = Array.isArray(opts.allocations) ? opts.allocations : [];
    const grouped = {};
    const allocOrder = [];

    for (let i = 0; i < rawAllocations.length; i++) {
      const a = rawAllocations[i];
      if (!a) continue;
      const txId = String(a.txId || '').trim();
      const amt = Math.round((Number(a.amount) || 0) * 100) / 100;
      if (!txId || !(amt > 0)) continue;
      if (incomingTxId && txId === incomingTxId) {
        throw new Error('入帳收款與待結算支出不可為同一筆帳目');
      }
      if (grouped[txId] === undefined) {
        grouped[txId] = amt;
        allocOrder.push(txId);
      } else {
        grouped[txId] = Math.round((grouped[txId] + amt) * 100) / 100;
      }
    }

    const allocations = allocOrder.map(function (id) {
      return { txId: id, amount: grouped[id] };
    });
    if (!allocations.length) {
      throw new Error('請至少選擇一筆大於 0 的待結算帳目');
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.TX);
    if (!sheet || sheet.getLastRow() <= 1) {
      throw new Error('帳本暫無可結算的紀錄');
    }
    const headers = ensureColumns_(sheet, TX_REQUIRED_HEADERS, '#0F172A');
    const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
    const data = sheet.getDataRange().getValues();
    const idCol = headers.indexOf('id');
    const dateCol = headers.indexOf('date');

    const rowIdxById = {};
    for (let r = 1; r < data.length; r++) {
      const rid = String(data[r][idCol] || '');
      if (rid) rowIdxById[rid] = r;
      if (dateCol !== -1) {
        data[r][dateCol] = normalizeSheetCell_('date', data[r][dateCol], ssTz);
      }
    }

    const readRowObj = function (rIdx) {
      const obj = {};
      for (let c = 0; c < headers.length; c++) {
        obj[headers[c]] = normalizeSheetCell_(headers[c], data[rIdx][c], ssTz);
      }
      return normalizeTransactionForOutput_(obj);
    };

    let incomingObj = null;
    let incomingRowIdx = -1;
    let existingIncLinks = [];
    let totalAllocated = 0;
    for (let i = 0; i < allocations.length; i++) {
      totalAllocated = Math.round((totalAllocated + allocations[i].amount) * 100) / 100;
    }

    if (incomingTxId) {
      incomingRowIdx = rowIdxById[incomingTxId] !== undefined ? rowIdxById[incomingTxId] : -1;
      if (incomingRowIdx === -1) {
        throw new Error('找不到收款入帳紀錄: ' + incomingTxId);
      }
      incomingObj = readRowObj(incomingRowIdx);
      if (SharedCore.isDeletedTransaction(incomingObj)) {
        throw new Error('收款入帳已在回收桶，請先還原再結算');
      }
      existingIncLinks = SharedCore.parseLinkedAllocations(incomingObj.linked_tx_id);
      let alreadyAllocated = 0;
      for (let i = 0; i < existingIncLinks.length; i++) {
        alreadyAllocated = Math.round((alreadyAllocated + (Number(existingIncLinks[i].amount) || 0)) * 100) / 100;
      }
      const maxIncoming = Math.max(0, Math.round(((Number(incomingObj.amount_hkd) || 0) - alreadyAllocated) * 100) / 100);
      if (totalAllocated > maxIncoming + 0.01) {
        throw new Error('分配金額合計不可超過該筆收款剩餘可用金額 HK$' + maxIncoming.toFixed(2));
      }
    }

    const updatedTransactions = [];
    const auditPairs = [];
    const appliedIncomingAllocations = [];
    const modifiedSet = {};
    for (let i = 0; i < allocations.length; i++) {
      const alloc = allocations[i];
      const tIdx = rowIdxById[alloc.txId] !== undefined ? rowIdxById[alloc.txId] : -1;
      if (tIdx === -1) {
        throw new Error('找不到待結算帳目: ' + alloc.txId);
      }
      const targetBefore = readRowObj(tIdx);
      if (SharedCore.isDeletedTransaction(targetBefore)) {
        throw new Error('待結算帳目已在回收桶，請先還原再結算');
      }
      const target = Object.assign({}, targetBefore);
      const gross = Number(target.amount_hkd) || 0;
      const prevRec = Math.max(0, Number(target.recovered_hkd) || 0);
      const nextRec = Math.min(gross, Math.round((prevRec + alloc.amount) * 100) / 100);
      const appliedAmount = Math.max(0, Math.round((nextRec - prevRec) * 100) / 100);
      target.recovered_hkd = nextRec;
      target.my_share_hkd = Math.round((gross - nextRec) * 100) / 100;
      if (incomingTxId && appliedAmount > 0) {
        const existingTargetLinks = SharedCore.parseLinkedAllocations(target.linked_tx_id);
        target.linked_tx_id = SharedCore.formatLinkedAllocations(
          existingTargetLinks.concat([{ txId: incomingTxId, amount: appliedAmount }])
        );
        appliedIncomingAllocations.push({ txId: alloc.txId, amount: appliedAmount });
      }
      touchTransactionMetadata_(targetBefore, target);
      data[tIdx] = headers.map(function (h) {
        return sanitizeSheetValue_(h, target[h] !== undefined ? target[h] : '');
      });
      modifiedSet[tIdx] = true;
      const normalizedTarget = normalizeTransactionForOutput_(target);
      updatedTransactions.push(normalizedTarget);
      auditPairs.push({ before: targetBefore, after: normalizedTarget });
    }

    if (incomingObj && incomingRowIdx !== -1) {
      const incomingBefore = Object.assign({}, incomingObj);
      incomingObj.type = 'transfer';
      incomingObj.category = '內部轉帳';
      incomingObj.status = 'verified';
      incomingObj.linked_tx_id = SharedCore.formatLinkedAllocations(existingIncLinks.concat(appliedIncomingAllocations));
      incomingObj.note = appendNote_(incomingObj.note, '已結算 AA 拆帳');
      touchTransactionMetadata_(incomingBefore, incomingObj);
      data[incomingRowIdx] = headers.map(function (h) {
        return sanitizeSheetValue_(h, incomingObj[h] !== undefined ? incomingObj[h] : '');
      });
      modifiedSet[incomingRowIdx] = true;
      incomingObj = normalizeTransactionForOutput_(incomingObj);
      updatedTransactions.push(incomingObj);
      auditPairs.push({ before: incomingBefore, after: incomingObj });
    }

    for (let r = 1; r < data.length; r++) {
      if (modifiedSet[r]) continue;
      data[r] = headers.map(function (header, idx) {
        const val = TEXT_ONLY_DATE_HEADERS_[header]
          ? normalizeSheetCell_(header, data[r][idx], ssTz)
          : data[r][idx];
        return sanitizeSheetValue_(header, val);
      });
    }
    applyTextFormatsForColumns_(sheet, 2, data.length - 1, headers);
    sheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
    invalidateBootstrapCache_();

    const auditResult = auditTransactionPairs_(auditPairs, {
      actor: 'user',
      action: 'settle_split',
      label: '復原 AA 結算'
    });
    return {
      ok: true,
      updatedTransactions: updatedTransactions,
      incomingTransaction: incomingObj,
      undo: auditResult.undo,
      actionGroupId: auditResult.actionGroupId
    };
  }, 15000);
}

function upsertRule_(rule) {
  const pat = String((rule && rule.pattern) || '').trim();
  if (!pat) throw new Error('規則關鍵字不可為空');
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const ruleHeaders = ['id', 'pattern', 'match_type', 'category', 'type', 'normalized_name', 'hit_count', 'updated_at'];
    const sheet = ensureSheet_(ss, SHEETS.RULES, ruleHeaders, '#475569');
    const entries = readObjectsWithRow_(SHEETS.RULES);
    const patLower = pat.toLowerCase();
    const ruleType = (rule && rule.type) || 'expense';
    const finalCat = ruleType === 'transfer'
      ? '內部轉帳'
      : (ruleType === 'income' ? '收入' : (ruleType === 'investment' ? '投資儲蓄' : ((rule && rule.category) || '其他')));
    const matchType = (rule && (rule.match_type === 'exact' || rule.match_type === 'regex')) ? rule.match_type : 'contains';
    const normName = String((rule && rule.normalized_name) || pat).trim() || pat;
    const now = new Date().toISOString();

    let hitEntry = null;
    let matchedById = false;
    if (rule && rule.id) {
      for (let i = 0; i < entries.length; i++) {
        if (String(entries[i].obj.id || '') === String(rule.id)) {
          hitEntry = entries[i];
          matchedById = true;
          break;
        }
      }
    }
    if (!hitEntry) {
      for (let i = 0; i < entries.length; i++) {
        if (String(entries[i].obj.pattern || '').trim().toLowerCase() === patLower) {
          hitEntry = entries[i];
          break;
        }
      }
    }

    if (hitEntry) {
      const prevHits = Number(hitEntry.obj.hit_count) || 0;
      const nextHits = matchedById ? prevHits : prevHits + 1;
      sheet.getRange(hitEntry.rowNumber, 2, 1, 7).setValues([[
        sanitizeSheetValue_('pattern', pat),
        sanitizeSheetValue_('match_type', matchType),
        sanitizeSheetValue_('category', finalCat),
        sanitizeSheetValue_('type', ruleType),
        sanitizeSheetValue_('normalized_name', normName),
        nextHits,
        sanitizeSheetValue_('updated_at', now)
      ]]);
      invalidateBootstrapCache_();
      return readObjects_(SHEETS.RULES);
    }

    appendObject_(SHEETS.RULES, {
      id: 'rule_' + Utilities.getUuid().slice(0, 6),
      pattern: pat,
      match_type: matchType,
      category: finalCat,
      type: ruleType,
      normalized_name: normName,
      hit_count: (rule && rule.hit_count !== undefined) ? (Number(rule.hit_count) || 1) : 1,
      updated_at: now
    });
    invalidateBootstrapCache_();
    return readObjects_(SHEETS.RULES);
  }, 15000);
}

function deleteRule_(id, pattern) {
  return withScriptLock_(function () {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RULES);
    if (!sheet || sheet.getLastRow() <= 1) return;
    const data = sheet.getDataRange().getValues();
    let deleted = false;
    for (let r = data.length - 1; r >= 1; r--) {
      if ((id && data[r][0] === id) || (pattern && data[r][1] === pattern)) {
        sheet.deleteRow(r + 1);
        deleted = true;
      }
    }
    if (deleted) invalidateBootstrapCache_();
  }, 15000);
}

function incrementRuleHit_(id) {
  if (!id) return;
  return withScriptLock_(function () {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RULES);
    if (!sheet || sheet.getLastRow() <= 1) return;
    const data = sheet.getDataRange().getValues();
    for (let r = 1; r < data.length; r++) {
      if (data[r][0] === id) {
        sheet.getRange(r + 1, 7).setValue((Number(data[r][6]) || 0) + 1);
        break;
      }
    }
  }, 15000);
}

function getSetting_(key) {
  const rows = readObjects_(SHEETS.SETTINGS);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].key === key) return rows[i].value;
  }
  return '';
}

function setSetting_(key, value) {
  const k = String(key || '');
  if (!k) return;
  return withScriptLock_(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureSheet_(ss, SHEETS.SETTINGS, ['key', 'value'], '#1E293B');
    const entries = readObjectsWithRow_(SHEETS.SETTINGS);
    const safeVal = sanitizeSheetValue_('value', value);
    for (let i = 0; i < entries.length; i++) {
      if (String(entries[i].obj.key || '') === k) {
        sheet.getRange(entries[i].rowNumber, 2).setValue(safeVal);
        return;
      }
    }
    const nextRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(nextRow, 1, 1, 2).setValues([[sanitizeSheetValue_('key', k), safeVal]]);
  }, 15000);
}

/* ==================== Telegram Push Notifications ==================== */

const TG_PROPS = {
  BOT_TOKEN: 'TG_BOT_TOKEN',
  CHAT_ID: 'TG_CHAT_ID',
  ENABLED: 'TG_NOTIFY_ENABLED',
  SCOPE: 'TG_NOTIFY_SCOPE',
  SKIP_TRANSFERS: 'TG_SKIP_TRANSFERS',
  BUDGET_ALERT_ENABLED: 'TG_BUDGET_ALERT_ENABLED',
  BUDGET_ALERTS_SENT: 'TG_BUDGET_ALERTS_SENT',
  STATEMENT_REMINDER_ENABLED: 'TG_STATEMENT_REMINDER_ENABLED',
  STATEMENT_REMINDERS_SENT: 'TG_STATEMENT_REMINDERS_SENT'
};

function maskChatId_(chatId) {
  const s = String(chatId || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return s.slice(0, 2) + '***' + s.slice(-3);
}

function escapeTelegramHtml_(val) {
  return String(val === undefined || val === null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getNotificationSettingsSummary_() {
  const props = PropertiesService.getScriptProperties();
  const botToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();
  const configured = Boolean(botToken && chatId);
  return {
    enabled: configured && props.getProperty(TG_PROPS.ENABLED) === 'true',
    scope: props.getProperty(TG_PROPS.SCOPE) === 'review_only' ? 'review_only' : 'all',
    skipTransfers: props.getProperty(TG_PROPS.SKIP_TRANSFERS) !== 'false',
    budgetAlertEnabled: configured && props.getProperty(TG_PROPS.BUDGET_ALERT_ENABLED) === 'true',
    statementReminderEnabled: configured && props.getProperty(TG_PROPS.STATEMENT_REMINDER_ENABLED) === 'true',
    configured: configured,
    chatIdMasked: maskChatId_(chatId)
  };
}

function saveNotificationSettings_(payload) {
  const props = PropertiesService.getScriptProperties();

  if (payload && payload.clearCredentials) {
    props.deleteProperty(TG_PROPS.BOT_TOKEN);
    props.deleteProperty(TG_PROPS.CHAT_ID);
    props.setProperties({
      [TG_PROPS.ENABLED]: 'false',
      [TG_PROPS.BUDGET_ALERT_ENABLED]: 'false',
      [TG_PROPS.STATEMENT_REMINDER_ENABLED]: 'false'
    });
    invalidateBootstrapCache_();
    return { ok: true, notifications: getNotificationSettingsSummary_() };
  }

  const incomingToken = String((payload && payload.botToken) || '').trim();
  const incomingChatId = String((payload && payload.chatId) || '').trim();
  const existingToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const existingChatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();

  if (incomingToken && !/^\d+:[A-Za-z0-9_-]+$/.test(incomingToken)) {
    throw new Error('Telegram Bot Token 格式不正確（應類似 123456789:AAH...）');
  }
  if (incomingChatId && !/^-?\d+$/.test(incomingChatId)) {
    throw new Error('Telegram Chat ID 必須為數字');
  }

  const finalToken = incomingToken || existingToken;
  const finalChatId = incomingChatId || existingChatId;

  const nextEnabled = (payload && payload.enabled !== undefined)
    ? Boolean(payload.enabled)
    : props.getProperty(TG_PROPS.ENABLED) === 'true';
  const nextBudgetAlert = (payload && payload.budgetAlertEnabled !== undefined)
    ? Boolean(payload.budgetAlertEnabled)
    : props.getProperty(TG_PROPS.BUDGET_ALERT_ENABLED) === 'true';
  const nextStatementReminder = (payload && payload.statementReminderEnabled !== undefined)
    ? Boolean(payload.statementReminderEnabled)
    : props.getProperty(TG_PROPS.STATEMENT_REMINDER_ENABLED) === 'true';

  if ((nextEnabled || nextBudgetAlert || nextStatementReminder) && (!finalToken || !finalChatId)) {
    throw new Error('請先填入 Telegram Bot Token 同 Chat ID');
  }

  const updates = {};
  if (incomingToken) updates[TG_PROPS.BOT_TOKEN] = incomingToken;
  if (incomingChatId) updates[TG_PROPS.CHAT_ID] = incomingChatId;
  if (payload && payload.enabled !== undefined) {
    updates[TG_PROPS.ENABLED] = nextEnabled ? 'true' : 'false';
  }
  if (payload && payload.scope !== undefined) {
    updates[TG_PROPS.SCOPE] = payload.scope === 'review_only' ? 'review_only' : 'all';
  }
  if (payload && payload.skipTransfers !== undefined) {
    updates[TG_PROPS.SKIP_TRANSFERS] = payload.skipTransfers ? 'true' : 'false';
  }
  if (payload && payload.budgetAlertEnabled !== undefined) {
    updates[TG_PROPS.BUDGET_ALERT_ENABLED] = nextBudgetAlert ? 'true' : 'false';
  }
  if (payload && payload.statementReminderEnabled !== undefined) {
    updates[TG_PROPS.STATEMENT_REMINDER_ENABLED] = nextStatementReminder ? 'true' : 'false';
  }

  if (Object.keys(updates).length > 0) {
    props.setProperties(updates);
  }
  invalidateBootstrapCache_();

  return { ok: true, notifications: getNotificationSettingsSummary_() };
}

function testTelegramNotification_(payload) {
  const props = PropertiesService.getScriptProperties();
  const botToken = String((payload && payload.botToken) || props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String((payload && payload.chatId) || props.getProperty(TG_PROPS.CHAT_ID) || '').trim();

  if (!botToken || !chatId) {
    throw new Error('尚未設定 Telegram Bot Token 或 Chat ID');
  }

  const nowStr = Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM-dd HH:mm');
  const msg = [
    '✅ <b>Auto Ledger 測試通知成功</b>',
    '',
    '你的 iPhone Telegram 自動入帳通知已成功連線！',
    '時間：' + escapeTelegramHtml_(nowStr) + ' (HKT)'
  ].join('\n');

  TELEGRAM_EVENT_CONTEXT_ = 'test_notification';
  try { sendTelegramMessage_(botToken, chatId, msg); } finally { TELEGRAM_EVENT_CONTEXT_ = ''; }
  return { ok: true, message: '測試通知已發送至 Telegram！請檢查 iPhone 通知。' };
}

function sendTelegramMessageInternal_(botToken, chatId, htmlText) {
  const cleanToken = String(botToken || '').trim();
  const cleanChatId = String(chatId || '').trim();
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(cleanToken)) {
    throw new Error('Telegram Bot Token 格式不正確（應類似 123456789:AAH...）');
  }
  if (!/^-?\d+$/.test(cleanChatId)) {
    throw new Error('Telegram Chat ID 必須為數字');
  }

  const url = 'https://api.telegram.org/bot' + cleanToken + '/sendMessage';
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({
      chat_id: cleanChatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    })
  });

  const code = res.getResponseCode();
  let data = null;
  try {
    data = JSON.parse(res.getContentText() || '{}');
  } catch (e) {
    data = {};
  }

  if (code !== 200 || !data.ok) {
    const desc = String(data.description || ('HTTP ' + code));
    if (code === 401 || /unauthorized/i.test(desc)) {
      throw new Error('Telegram Bot Token 無效，請檢查從 @BotFather 複製的 Token');
    }
    if (/chat not found/i.test(desc)) {
      throw new Error('找不到 Telegram Chat ID，請先點入你的 Bot 對話按 Start 再重試');
    }
    if (/bot was blocked/i.test(desc)) {
      throw new Error('Bot 已被封鎖，請先在 Telegram 解除封鎖後再重試');
    }
    throw new Error('Telegram 發送失敗：' + desc);
  }
  return data;
}



function sendTelegramMessage_(botToken, chatId, htmlText) {
  const startedAt = Date.now();
  const kind = TELEGRAM_EVENT_CONTEXT_ || 'telegram_message';
  try {
    const result = sendTelegramMessageInternal_(botToken, chatId, htmlText);
    recordAutomationEvent_({
      source: 'telegram',
      event_type: 'created',
      status: 'success',
      duration_ms: Date.now() - startedAt,
      details: { stage: 'telegram_sent', kind: kind }
    });
    return result;
  } catch (err) {
    recordAutomationEvent_({
      source: 'telegram',
      event_type: 'failed',
      status: 'failed',
      duration_ms: Date.now() - startedAt,
      error_code: redactSecrets_(err && err.message ? err.message : err) || 'telegram_failed',
      details: { stage: 'telegram_failed', kind: kind }
    });
    throw err;
  }
}

function formatSourceLabel_(source) {
  const map = {
    apple_pay: 'Apple Pay',
    octopus: '八達通',
    email: '銀行電郵',
    sms: '銀行短訊',
    fps: '轉數快 FPS',
    recurring: '每月固定支出',
    manual: '手動記帳'
  };
  return map[source] || source || '自動入帳';
}

function notifyNewTransactionIfEnabled_(tx) {
  if (!tx) return;
  const props = PropertiesService.getScriptProperties();
  const botToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();
  if (!botToken || !chatId) return;
  if (props.getProperty(TG_PROPS.ENABLED) !== 'true') return;

  const skipTransfers = props.getProperty(TG_PROPS.SKIP_TRANSFERS) !== 'false';
  if (skipTransfers && tx.type === 'transfer') return;

  const scope = props.getProperty(TG_PROPS.SCOPE) === 'review_only' ? 'review_only' : 'all';
  if (scope === 'review_only' && tx.status !== 'needs_review') return;

  const currency = String(tx.currency || 'HKD').toUpperCase();
  const amtOrig = Number(tx.amount_orig) || 0;
  const amtHkd = Number(tx.amount_hkd) || 0;
  const isPendingOctopus = tx.source === 'octopus' && amtHkd === 0;

  let header = '💳 <b>自動入帳</b>';
  if (isPendingOctopus) {
    header = '🚇 <b>八達通拍卡（待補金額）</b>';
  } else if (tx.status === 'needs_review') {
    header = '⚠️ <b>待核對自動入帳</b>';
  } else if (tx.type === 'income') {
    header = '💰 <b>自動入帳（收入）</b>';
  } else if (tx.type === 'investment') {
    header = '📈 <b>自動入帳（投資儲蓄）</b>';
  } else if (tx.type === 'transfer') {
    header = '🔄 <b>自動入帳（內部轉帳）</b>';
  }

  const amountLine = isPendingOctopus
    ? '待補填（HK$0.00）'
    : (currency !== 'HKD'
      ? (currency + ' ' + amtOrig.toFixed(2) + ' (≈ HK$' + amtHkd.toFixed(2) + ')')
      : ('HK$' + amtHkd.toFixed(2)));

  const timePart = String(tx.timestamp || '').length >= 16
    ? String(tx.timestamp).slice(0, 16).replace('T', ' ')
    : String(tx.date || '');

  const baseSrcLabel = tx.payment_method || formatSourceLabel_(tx.source);
  const srcLabel = tx.card_last4 && baseSrcLabel.indexOf(tx.card_last4) === -1
    ? (baseSrcLabel + ' (*' + tx.card_last4 + ')')
    : baseSrcLabel;
  const lines = [
    header,
    '商戶：<b>' + escapeTelegramHtml_(tx.merchant || '未知商戶') + '</b>',
    '金額：<b>' + escapeTelegramHtml_(amountLine) + '</b>',
    '分類：' + escapeTelegramHtml_(tx.category || '其他'),
    '來源：' + escapeTelegramHtml_(srcLabel),
    '時間：' + escapeTelegramHtml_(timePart)
  ];
  if (isPendingOctopus) {
    lines.push('提示：系統未回傳銀碼，請打開 Auto Ledger 點擊此筆補填金額');
  } else if (tx.note) {
    lines.push('備註：' + escapeTelegramHtml_(tx.note));
  }

  TELEGRAM_EVENT_CONTEXT_ = 'new_transaction';
  try { sendTelegramMessage_(botToken, chatId, lines.join('\n')); } finally { TELEGRAM_EVENT_CONTEXT_ = ''; }
}

function checkAndNotifyBudgetAlert_(tx) {
  if (!tx || tx.type !== 'expense' || !tx.category || !(Number(tx.amount_hkd) > 0)) return;
  const props = PropertiesService.getScriptProperties();
  const botToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();
  if (!botToken || !chatId) return;
  if (props.getProperty(TG_PROPS.BUDGET_ALERT_ENABLED) !== 'true') return;

  const budgets = readObjects_(SHEETS.BUDGETS);
  let limit = 0;
  let warnThreshold = 80;
  for (let i = 0; i < budgets.length; i++) {
    if (budgets[i].category === tx.category) {
      limit = Number(budgets[i].monthly_limit_hkd) || 0;
      warnThreshold = Math.min(100, Math.max(1, Number(budgets[i].alert_threshold_pct) || 80));
      break;
    }
  }
  if (limit <= 0) return;

  const ym = String(tx.date || formatDateHkt_(new Date())).slice(0, 7);
  const allTx = readObjects_(SHEETS.TX);
  const spent = SharedCore.summarizeNetSpend(allTx, ym, tx.category).total;

  const pct = (spent / limit) * 100;
  if (pct < warnThreshold) return;

  const level = pct >= 100 ? 100 : warnThreshold;
  let sentMap = {};
  try {
    sentMap = JSON.parse(props.getProperty(TG_PROPS.BUDGET_ALERTS_SENT) || '{}') || {};
  } catch (e) {
    sentMap = {};
  }

  // Keep only current month to avoid property bloat
  const monthSent = (sentMap[ym] && typeof sentMap[ym] === 'object') ? sentMap[ym] : {};
  const key = tx.category + ':' + level;
  if (monthSent[key]) return;

  const title = level >= 100
    ? '🚨 <b>分類預算已超支（' + pct.toFixed(0) + '%）</b>'
    : '⚠️ <b>分類預算提醒（已達 ' + pct.toFixed(0) + '%）</b>';

  const msg = [
    title,
    '分類：<b>' + escapeTelegramHtml_(tx.category) + '</b>（' + escapeTelegramHtml_(ym) + '）',
    '本月累計：<b>HK$' + spent.toFixed(2) + '</b> / HK$' + limit.toFixed(0),
    '最新入帳：' + escapeTelegramHtml_(tx.merchant || '') + ' HK$' + SharedCore.personalNetHkd(tx).toFixed(2)
  ].join('\n');

  TELEGRAM_EVENT_CONTEXT_ = 'budget_alert';
  try { sendTelegramMessage_(botToken, chatId, msg); } finally { TELEGRAM_EVENT_CONTEXT_ = ''; }

  monthSent[key] = true;
  if (level >= 100) {
    monthSent[tx.category + ':' + warnThreshold] = true;
  }
  const nextSentMap = {};
  nextSentMap[ym] = monthSent;
  props.setProperty(TG_PROPS.BUDGET_ALERTS_SENT, JSON.stringify(nextSentMap));
}

