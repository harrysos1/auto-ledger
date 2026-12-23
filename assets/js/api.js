import { CURRENCIES, formatHktDate, normalizeTransactionDateTime, setRuntimeCategories } from './config.js';
import { DEFAULT_ACCOUNTS, DEFAULT_CATEGORIES, buildDemoLedger } from './demo-data.js';
import {
  activeTransactions,
  buildAuditDiff,
  buildBackupPayload,
  calculateNetShare,
  computeAutomationHealth,
  computeStatementSummary,
  convertToHkd,
  detectCsvMapping,
  generateStatementCycles,
  isDeletedTransaction,
  isTrashPurgeEligible,
  normalizeCategoryAllocations,
  normalizeYearMonth,
  parseCsvText,
  planCsvImport,
  planRestore,
  refundSummaryForTransaction,
  validateBackupPayload
} from './parser-core.js';
import {
  computeLoanInstallmentSplit,
  computeNetWorthSeries,
  extractGoogleSheetId,
  formatLinkedAllocations,
  formatLoanSplitJson,
  isGenericPlaceholderMerchant,
  loanRepaymentRef,
  maxRecurringYearMonth,
  mergeRecurringDefinitions,
  normalizeAccountLast4,
  normalizeBalanceSheetConfig,
  normalizeBalanceSheetKind,
  normalizeRecurringYearMonth,
  normalizeTagsString,
  normalizeTaxReserveConfig,
  parseLinkedAllocations,
  recurringDefinitionSignature,
  recurringOccurrenceDate,
  resolvePaymeExpenseClassification
} from './shared-core.js';

function normalizeRecurringItem(item) {
  if (!item || typeof item !== 'object') return item;
  return {
    ...item,
    last_run_ym: normalizeYearMonth(item.last_run_ym)
  };
}

const STORAGE_KEYS = {
  CONFIG: 'auto_ledger_config_v1',
  DEMO_STATE: 'auto_ledger_demo_state_v4',
  LIVE_CACHE: 'auto_ledger_live_cache_v1',
  OUTBOX: 'auto_ledger_outbox_v1',
  SAVED_VIEWS: 'auto_ledger_saved_views_v1'
};

export function getDefaultFxRates() {
  const map = {};
  for (const [code, meta] of Object.entries(CURRENCIES)) {
    map[code] = meta.rateToHkd;
  }
  return map;
}

export function getDefaultNotificationSettings() {
  return {
    enabled: false,
    scope: 'all',
    skipTransfers: true,
    budgetAlertEnabled: false,
    statementReminderEnabled: false,
    configured: false,
    chatIdMasked: ''
  };
}

function maskChatId(chatId) {
  const s = String(chatId || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}***${s.slice(-3)}`;
}

function applyDemoTxUpdates(current, updates, fxRates = null, defaultStatus = 'verified') {
  const merged = { ...current, ...updates };
  merged.status = (updates.status !== undefined && updates.status !== '') ? updates.status : defaultStatus;

  const hasCurrencyOrOrig = updates.currency !== undefined || updates.amount_orig !== undefined;
  if (hasCurrencyOrOrig) {
    const nextCurrency = String(updates.currency !== undefined ? updates.currency : (current.currency || 'HKD')).toUpperCase();
    const nextOrig = updates.amount_orig !== undefined ? (Number(updates.amount_orig) || 0) : (Number(current.amount_orig ?? current.amount_hkd) || 0);
    merged.currency = nextCurrency;
    merged.amount_orig = nextOrig;
    if (updates.amount_hkd !== undefined && updates.amount_hkd !== null && updates.amount_hkd !== '') {
      merged.amount_hkd = Math.round((Number(updates.amount_hkd) || 0) * 100) / 100;
      merged.fx_rate = nextCurrency === 'HKD'
        ? 1
        : (nextOrig > 0 ? Math.round((merged.amount_hkd / nextOrig) * 100000) / 100000 : (Number(current.fx_rate) || 1));
    } else {
      const fx = convertToHkd(nextOrig, nextCurrency, fxRates);
      merged.amount_hkd = fx.amount_hkd;
      merged.fx_rate = fx.fx_rate;
    }
  } else if (updates.amount_hkd !== undefined) {
    merged.amount_hkd = Math.round((Number(updates.amount_hkd) || 0) * 100) / 100;
    if ((merged.currency || 'HKD') === 'HKD') {
      merged.amount_orig = merged.amount_hkd;
      merged.fx_rate = 1;
    }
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
  } else if (merged.type === 'refund') {
    merged.category_allocations_json = '';
  }

  const nextAmountHkd = Number(merged.amount_hkd) || 0;
  const nextRecovered = Math.min(nextAmountHkd, Math.max(0, Number(merged.recovered_hkd) || 0));
  merged.recovered_hkd = nextRecovered;
  merged.my_share_hkd = calculateNetShare(nextAmountHkd, nextRecovered);
  merged.split_with = String(merged.split_with || '').trim();
  merged.linked_tx_id = String(merged.linked_tx_id || '').trim();
  merged.tags = normalizeTagsString(merged.tags || '');
  merged.split_expected_hkd = Math.round(Math.max(0, Number(merged.split_expected_hkd) || 0) * 100) / 100;
  if (merged.category_allocations_json) {
    let check = normalizeCategoryAllocations(merged.category_allocations_json, nextAmountHkd, merged.category);
    if (!check.valid && updates.category_allocations_json === undefined && check.totalAllocated > 0) {
      const scale = nextAmountHkd / check.totalAllocated;
      const scaled = check.allocations.map((item) => ({ category: item.category, amount_hkd: Math.round(item.amount_hkd * scale * 100) / 100 }));
      const scaledTotal = scaled.reduce((sum, item) => sum + item.amount_hkd, 0);
      if (scaled.length) scaled[scaled.length - 1].amount_hkd = Math.round((scaled[scaled.length - 1].amount_hkd + nextAmountHkd - scaledTotal) * 100) / 100;
      merged.category_allocations_json = JSON.stringify(scaled);
      check = normalizeCategoryAllocations(merged.category_allocations_json, nextAmountHkd, merged.category);
    }
    if (!check.valid) throw new Error(`分類分配總額必須等於交易總額（尚差 HK$${check.remaining.toFixed(2)}）`);
    merged.category_allocations_json = JSON.stringify(check.allocations);
    if (check.allocations.length) merged.category = check.allocations[0].category;
  }

  if (updates.date && updates.date !== current.date) {
    merged.date = String(updates.date).slice(0, 10);
    const oldTs = String(current.timestamp || '');
    const timeSuffix = oldTs.length > 10 ? oldTs.slice(10) : 'T12:00:00+08:00';
    merged.timestamp = `${merged.date}${timeSuffix}`;
  }
  return merged;
}


function demoNowIso() {
  return new Date().toISOString();
}

function demoId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeDemoTx(tx) {
  if (!tx) return tx;
  return {
    deleted_at: '',
    deleted_by: '',
    classification_source: '',
    classification_confidence: '',
    classification_reason: '',
    created_at: tx.timestamp || '',
    updated_at: tx.timestamp || '',
    row_version: 1,
    merged_into_id: '',
    refund_of_tx_id: '',
    category_allocations_json: '',
    attachment_refs_json: '',
    client_mutation_id: '',
    loan_split_json: '',
    ...tx,
    row_version: Math.max(1, Number(tx.row_version) || 1)
  };
}

function touchDemoTx(before, after) {
  after.created_at = before.created_at || after.created_at || before.timestamp || after.timestamp || demoNowIso();
  after.updated_at = demoNowIso();
  after.row_version = Math.max(1, Number(before.row_version) || 1) + 1;
  return normalizeDemoTx(after);
}

function recordDemoAutomationEvent(state, event) {
  state.automationEvents = Array.isArray(state.automationEvents) ? state.automationEvents : [];
  state.automationEvents.push({
    id: demoId('demo_evt'),
    occurred_at: demoNowIso(),
    source: event.source || 'manual',
    event_type: event.event_type || 'created',
    status: event.status || 'success',
    tx_id: event.tx_id || '',
    source_ref_hash: event.source_ref ? 'demo_hash' : '',
    added_count: Number(event.added_count) || 0,
    merged_count: Number(event.merged_count) || 0,
    skipped_count: Number(event.skipped_count) || 0,
    duration_ms: Number(event.duration_ms) || 0,
    error_code: String(event.error_code || '').slice(0, 200),
    details_json: JSON.stringify(event.details || {})
  });
  if (state.automationEvents.length > 1000) {
    state.automationEvents = state.automationEvents.slice(-1000);
  }
}

function recordDemoAuditPairs(state, pairs, { actor = 'user', action = 'update_transaction', label = '復原修改', details = null } = {}) {
  state.auditLog = Array.isArray(state.auditLog) ? state.auditLog : [];
  const actionGroupId = demoId('demo_act');
  const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
  let count = 0;
  for (const pair of pairs || []) {
    const diff = buildAuditDiff(pair.before || {}, pair.after || {});
    if (!diff.changedFields.length && action !== 'purge_transaction') continue;
    state.auditLog.push({
      id: demoId('demo_aud'),
      occurred_at: demoNowIso(),
      actor,
      action,
      entity_type: 'transaction',
      entity_id: pair.after.id || pair.before.id,
      action_group_id: actionGroupId,
      before_json: JSON.stringify(diff.before),
      after_json: JSON.stringify(diff.after),
      undo_expires_at: expiresAt,
      reverted_at: '',
      details_json: details ? JSON.stringify(details) : '{}'
    });
    count += 1;
  }
  return {
    actionGroupId,
    undo: count ? { actionGroupId, action, label, expiresAt } : null
  };
}

function demoHealthPayload(state) {
  const transactions = (state.transactions || []).map(normalizeDemoTx);
  return {
    automationHealth: computeAutomationHealth({
      events: state.automationEvents || [],
      transactions,
      lastGmailSync: state.lastGmailSync || '',
      now: new Date(),
      mode: 'demo'
    }),
    trashCount: transactions.filter((tx) => isDeletedTransaction(tx)).length,
    lastSync: state.lastGmailSync || ''
  };
}

function parseDemoJson(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function getStoredConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CONFIG);
    if (raw) {
      return {
        mode: 'demo',
        gasUrl: '',
        apiToken: '',
        pinHash: '',
        ...JSON.parse(raw)
      };
    }
  } catch (_) {}
  return { mode: 'demo', gasUrl: '', apiToken: '', pinHash: '' };
}

export function saveStoredConfig(partial) {
  const next = { ...getStoredConfig(), ...partial };
  localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(next));
  return next;
}

export async function hashPin(pin) {
  const text = `auto-ledger-pin:${String(pin || '')}`;
  if (window.crypto && window.crypto.subtle) {
    const buf = new TextEncoder().encode(text);
    const digest = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic hash for insecure local contexts
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}`;
}

function loadDemoState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DEMO_STATE);
    if (raw) {
      const parsed = JSON.parse(raw);
      const freshForMigration = buildDemoLedger(new Date());
      return {
        ...parsed,
        transactions: (parsed.transactions || []).map(normalizeDemoTx),
        automationEvents: Array.isArray(parsed.automationEvents) ? parsed.automationEvents : freshForMigration.automationEvents,
        auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : freshForMigration.auditLog,
        lastGmailSync: parsed.lastGmailSync || freshForMigration.lastGmailSync,
        statements: Array.isArray(parsed.statements) ? parsed.statements : freshForMigration.statements,
        netWorthSnapshots: Array.isArray(parsed.netWorthSnapshots) ? parsed.netWorthSnapshots : freshForMigration.netWorthSnapshots,
        balanceSheetConfig: parsed.balanceSheetConfig && typeof parsed.balanceSheetConfig === 'object'
          ? normalizeBalanceSheetConfig({
              ...parsed.balanceSheetConfig,
              loans: parsed.balanceSheetConfig.loans !== undefined
                ? parsed.balanceSheetConfig.loans
                : freshForMigration.balanceSheetConfig.loans
            })
          : freshForMigration.balanceSheetConfig,
        ibkrPortfolio: parsed.ibkrPortfolio !== undefined ? parsed.ibkrPortfolio : freshForMigration.ibkrPortfolio,
        ibkrSheetId: String(parsed.ibkrSheetId || freshForMigration.ibkrSheetId || ''),
        savedViews: Array.isArray(parsed.savedViews) ? parsed.savedViews : freshForMigration.savedViews,
        lastBackupAt: parsed.lastBackupAt || freshForMigration.lastBackupAt || '',
        monthCloseChecks: parsed.monthCloseChecks && typeof parsed.monthCloseChecks === 'object' ? parsed.monthCloseChecks : {},
        accounts: Array.isArray(parsed.accounts) && parsed.accounts.length ? parsed.accounts : structuredClone(DEFAULT_ACCOUNTS),
        categories: Array.isArray(parsed.categories) && parsed.categories.length ? parsed.categories : structuredClone(DEFAULT_CATEGORIES),
        defaultTripTag: String(parsed.defaultTripTag || ''),
        taxReserve: normalizeTaxReserveConfig(parsed.taxReserve),
        notifications: { ...getDefaultNotificationSettings(), ...(parsed.notifications || {}) }
      };
    }
  } catch (_) {}
  const fresh = {
    ...buildDemoLedger(new Date()),
    taxReserve: { mode: 'none', value: 0 },
    notifications: getDefaultNotificationSettings()
  };
  localStorage.setItem(STORAGE_KEYS.DEMO_STATE, JSON.stringify(fresh));
  return fresh;
}

function saveDemoState(state) {
  localStorage.setItem(STORAGE_KEYS.DEMO_STATE, JSON.stringify(state));
}

export function resetDemoState() {
  const fresh = {
    ...buildDemoLedger(new Date()),
    taxReserve: { mode: 'none', value: 0 },
    notifications: getDefaultNotificationSettings()
  };
  saveDemoState(fresh);
  return fresh;
}

/**
 * Apps Script CORS-safe POST (Content-Type: text/plain;charset=utf-8 avoids OPTIONS preflight).
 */
async function callGasApi(action, payload = {}, options = {}) {
  const cfg = getStoredConfig();
  if (!cfg.gasUrl || !cfg.apiToken) {
    throw new Error('請先於設定頁填入 Apps Script 網址同個人 Token');
  }

  const timeoutMs = Number(options && options.timeoutMs) || 0;
  const controller = timeoutMs > 0 && typeof AbortController === 'function' ? new AbortController() : null;
  let timerId = null;
  if (controller) {
    timerId = setTimeout(() => controller.abort(), timeoutMs);
  }

  let res;
  try {
    res = await fetch(cfg.gasUrl.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({
        token: cfg.apiToken.trim(),
        action,
        payload
      }),
      ...(controller ? { signal: controller.signal } : {})
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('AI 辨識逾時（超過 25 秒），請稍後再試或改用手動輸入');
    }
    throw err;
  } finally {
    if (timerId) clearTimeout(timerId);
  }

  if (!res.ok) {
    throw new Error(`後端回應錯誤 (HTTP ${res.status})`);
  }

  const data = await res.json();
  if (!data || data.ok === false) {
    throw new Error((data && data.error) || 'Apps Script 執行失敗');
  }
  return data;
}

function upsertDemoRule(state, tx) {
  if (!tx.merchant || !tx.category || tx.type === 'income' || isGenericPlaceholderMerchant(tx.merchant)) return;
  const pat = tx.merchant.trim();
  if (!pat) return;
  const existingRule = state.rules.find((r) => r.pattern.toLowerCase() === pat.toLowerCase());
  if (existingRule) {
    existingRule.category = tx.category;
    existingRule.type = tx.type;
    existingRule.hit_count = (existingRule.hit_count || 0) + 1;
  } else {
    state.rules.unshift({
      id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      pattern: pat,
      match_type: 'contains',
      category: tx.category,
      type: tx.type,
      normalized_name: pat,
      hit_count: 1
    });
  }
}


function loadSavedViewsLocal() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.SAVED_VIEWS) || '[]');
    return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
  } catch (_) {
    return [];
  }
}

function saveSavedViewsLocal(savedViews) {
  const clean = (Array.isArray(savedViews) ? savedViews : []).slice(0, 50).map((view, idx) => ({
    id: String(view?.id || demoId('view')),
    name: String(view?.name || `檢視 ${idx + 1}`).slice(0, 80),
    filters: view?.filters && typeof view.filters === 'object' ? view.filters : {},
    created_at: view?.created_at || demoNowIso(),
    updated_at: demoNowIso()
  }));
  try { localStorage.setItem(STORAGE_KEYS.SAVED_VIEWS, JSON.stringify(clean)); } catch (_) {}
  return clean;
}

function demoBackupData(demo) {
  return {
    transactions: demo.transactions || [],
    merchantRules: demo.rules || [],
    budgets: demo.budgets || [],
    recurring: demo.recurring || [],
    accounts: demo.accounts || [],
    categories: demo.categories || [],
    statements: demo.statements || [],
    netWorthSnapshots: demo.netWorthSnapshots || [],
    savedViews: loadSavedViewsLocal(),
    settings: {
      defaultTripTag: demo.defaultTripTag || '',
      taxReserve: demo.taxReserve,
      notifications: demo.notifications,
      monthCloseChecks: demo.monthCloseChecks || {},
      balanceSheetConfig: normalizeBalanceSheetConfig(demo.balanceSheetConfig)
    }
  };
}

function demoRestoreKey(collection, item) {
  if (!item) return '';
  if (collection === 'transactions') return item.id ? `id:${item.id}` : item.source_ref ? `ref:${item.source_ref}` : item.client_mutation_id ? `mutation:${item.client_mutation_id}` : '';
  if (collection === 'budgets') return item.category ? `category:${item.category}` : '';
  if (collection === 'categories') return item.id || item.label ? `category:${item.id || item.label}` : '';
  if (collection === 'merchantRules') return item.id ? `id:${item.id}` : item.pattern ? `pattern:${String(item.pattern).toLowerCase()}` : '';
  if (collection === 'netWorthSnapshots') {
    if (item.id) return `id:${item.id}`;
    if (item.ym && item.account_name) return `nw:${item.ym}:${String(item.account_name).trim().toLowerCase()}:${normalizeBalanceSheetKind(item.kind)}`;
    return '';
  }
  if (item.id) return `id:${item.id}`;
  if (item.name) return `name:${String(item.name).toLowerCase()}`;
  return '';
}

function isOfflineError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const message = String(err?.message || err || '');
  return err instanceof TypeError || /failed to fetch|network|offline|load failed/i.test(message);
}

function loadOutbox() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.OUTBOX) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveOutbox(items) {
  try { localStorage.setItem(STORAGE_KEYS.OUTBOX, JSON.stringify(items || [])); } catch (_) {}
  return items || [];
}

function patchLiveCache(mutator) {
  try {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live' || !cfg.gasUrl) return;
    const raw = localStorage.getItem(STORAGE_KEYS.LIVE_CACHE);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.transactions)) return;
    mutator(parsed);
    localStorage.setItem(STORAGE_KEYS.LIVE_CACHE, JSON.stringify(parsed));
  } catch (_) {
    // ignore storage quota / parse errors
  }
}

function buildOfflineOptimisticTx(payload, fxRates = null, existingId = '') {
  const { amount_hkd, fx_rate } = convertToHkd(payload.amount_orig, payload.currency || 'HKD', fxRates);
  const resolvedHkd = payload.amount_hkd ?? amount_hkd;
  return normalizeTransactionDateTime({
    id: existingId || `offline_${payload.client_mutation_id}`,
    date: formatHktDate(payload.date || new Date()),
    timestamp: payload.timestamp || new Date().toISOString(),
    source: payload.source || 'manual',
    type: payload.type || 'expense',
    merchant: payload.merchant || '手動記帳',
    merchant_raw: payload.merchant_raw || payload.merchant || '',
    category: payload.category || '其他',
    amount_orig: Number(payload.amount_orig) || 0,
    currency: payload.currency || 'HKD',
    fx_rate,
    amount_hkd: resolvedHkd,
    recovered_hkd: Number(payload.recovered_hkd) || 0,
    my_share_hkd: calculateNetShare(resolvedHkd, Number(payload.recovered_hkd) || 0),
    payment_method: payload.payment_method || '手動補記',
    status: payload.status || 'verified',
    note: payload.note || '',
    split_with: payload.split_with || '',
    linked_tx_id: payload.linked_tx_id || '',
    tags: normalizeTagsString(payload.tags || ''),
    split_expected_hkd: Number(payload.split_expected_hkd) || 0,
    category_allocations_json: payload.category_allocations_json || '',
    refund_of_tx_id: payload.refund_of_tx_id || '',
    client_mutation_id: payload.client_mutation_id,
    row_version: 1,
    offline_pending: true
  });
}

function cloneDefaultList(list) {
  return typeof structuredClone === 'function' ? structuredClone(list) : JSON.parse(JSON.stringify(list));
}

function normalizeLiveBootstrapState(raw, { savedViews } = {}) {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    transactions: (Array.isArray(data.transactions) ? data.transactions : []).map(normalizeTransactionDateTime),
    rules: Array.isArray(data.rules) ? data.rules : [],
    budgets: Array.isArray(data.budgets) ? data.budgets : [],
    recurring: (Array.isArray(data.recurring) ? data.recurring : []).map(normalizeRecurringItem),
    accounts: Array.isArray(data.accounts) && data.accounts.length ? data.accounts : cloneDefaultList(DEFAULT_ACCOUNTS),
    categories: Array.isArray(data.categories) && data.categories.length ? data.categories : cloneDefaultList(DEFAULT_CATEGORIES),
    defaultTripTag: String(data.defaultTripTag || ''),
    taxReserve: normalizeTaxReserveConfig(data.taxReserve),
    fxRates: { ...getDefaultFxRates(), ...(data.fxRates && typeof data.fxRates === 'object' ? data.fxRates : {}) },
    notifications: { ...getDefaultNotificationSettings(), ...(data.notifications && typeof data.notifications === 'object' ? data.notifications : {}) },
    capabilities: data.capabilities && typeof data.capabilities === 'object' ? data.capabilities : { hasGemini: false },
    loadedSince: data.loadedSince || '',
    hasOlderTransactions: Boolean(data.hasOlderTransactions),
    totalTransactionCount: data.totalTransactionCount ?? (Array.isArray(data.transactions) ? data.transactions.length : 0),
    trashCount: Number(data.trashCount) || 0,
    automationHealth: data.automationHealth || null,
    statements: Array.isArray(data.statements) ? data.statements : [],
    netWorthSnapshots: Array.isArray(data.netWorthSnapshots) ? data.netWorthSnapshots : [],
    balanceSheetConfig: normalizeBalanceSheetConfig(data.balanceSheetConfig),
    ibkrPortfolio: data.ibkrPortfolio && typeof data.ibkrPortfolio === 'object' ? data.ibkrPortfolio : null,
    ibkrSheetId: String(data.ibkrSheetId || ''),
    lastBackupAt: data.lastBackupAt || '',
    savedViews: Array.isArray(savedViews) ? savedViews : (Array.isArray(data.savedViews) ? data.savedViews : loadSavedViewsLocal()),
    monthCloseChecks: data.monthCloseChecks && typeof data.monthCloseChecks === 'object' ? data.monthCloseChecks : {},
    outbox: loadOutbox(),
    lastSync: data.lastSync || ''
  };
}

export function normalizeCachedLiveBootstrapData(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.transactions)) {
    return null;
  }
  try {
    return {
      ...normalizeLiveBootstrapState(parsed),
      recurringDuplicateCleanup: { count: 0, deletedCount: 0, deletions: [], kept: [] },
      octopusJourneyEntryCleanup: { count: 0, deletedCount: 0, deletions: [] },
      octopusExitBalanceCorrection: { count: 0, correctedCount: 0, corrections: [] },
      octopusAccessTapCleanup: { count: 0, deletedCount: 0, deletions: [] },
      paymeChineseReprocess: { count: 0, createdCount: 0, correctedCount: 0, skippedCount: 0 },
      mode: 'live',
      cachedStartup: true,
      offlineFallback: false
    };
  } catch (_) {
    return null;
  }
}

export function getCachedLiveBootstrap() {
  try {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live' || !cfg.gasUrl) return null;
    const cached = localStorage.getItem(STORAGE_KEYS.LIVE_CACHE);
    if (!cached) return null;
    return normalizeCachedLiveBootstrapData(JSON.parse(cached));
  } catch (_) {
    return null;
  }
}

function queueOutbox(item) {
  const items = loadOutbox().filter((entry) => entry.client_mutation_id !== item.client_mutation_id);
  items.push({
    ...item,
    status: 'pending',
    attempts: 0,
    error: '',
    queued_at: demoNowIso()
  });
  saveOutbox(items);
  return items;
}

let activeFlushPromise = null;

async function runFlushOutboxPass(options = {}) {
  const cfg = getStoredConfig();
  if (cfg.mode !== 'live') return { ok: true, synced: 0, flushed: 0, results: [], outbox: loadOutbox() };
  let items = loadOutbox();
  let flushed = 0;
  const results = [];
  const tempIdMap = new Map();
  for (const item of [...items]) {
    const forceThis = options.force === true || Boolean(options.forceMutationId && item.client_mutation_id === options.forceMutationId);
    if (item.status === 'conflict' && !forceThis) continue;
    const resolvedTxId = tempIdMap.get(item.txId) || item.txId;
    try {
      let res;
      if (item.kind === 'add') {
        res = await callGasApi('addTransaction', item.payload);
        if (res && res.transaction && res.transaction.id) {
          tempIdMap.set(`offline_${item.client_mutation_id}`, res.transaction.id);
        }
      } else if (item.kind === 'update') {
        res = await callGasApi('updateTransaction', {
          id: resolvedTxId,
          updates: item.payload.updates,
          learnRule: Boolean(item.payload.learnRule),
          auditAction: item.payload.auditAction || 'offline_update_transaction',
          undoLabel: item.payload.undoLabel || '復原離線修改',
          expectedRowVersion: (item.force || forceThis) ? '' : item.payload.expectedRowVersion,
          clientMutationId: item.client_mutation_id
        });
      } else if (item.kind === 'delete') {
        res = await callGasApi('deleteTransaction', {
          id: resolvedTxId,
          clientMutationId: item.client_mutation_id,
          expectedRowVersion: (item.force || forceThis) ? '' : item.payload.expectedRowVersion
        });
      } else {
        throw new Error('未知離線操作');
      }
      items = items.filter((entry) => entry.client_mutation_id !== item.client_mutation_id);
      flushed += 1;
      results.push({ client_mutation_id: item.client_mutation_id, ok: true, result: res });
    } catch (err) {
      const current = items.find((entry) => entry.client_mutation_id === item.client_mutation_id);
      if (current) {
        current.txId = resolvedTxId;
        current.attempts = (Number(current.attempts) || 0) + 1;
        current.error = String(err.message || err).slice(0, 300);
        current.status = /CONFLICT|ROW_VERSION|其他裝置修改/.test(current.error) ? 'conflict' : 'pending';
        current.last_attempt_at = demoNowIso();
      }
      results.push({ client_mutation_id: item.client_mutation_id, ok: false, error: err.message });
      if (isOfflineError(err)) break;
    }
    saveOutbox(items);
  }
  saveOutbox(items);
  return { ok: true, synced: flushed, flushed, results, outbox: items };
}

async function flushOutboxInternal(options = {}) {
  if (activeFlushPromise) {
    if (!options.force && !options.forceMutationId) {
      return activeFlushPromise;
    }
    await activeFlushPromise.catch(() => {});
  }
  const run = runFlushOutboxPass(options);
  activeFlushPromise = run;
  try {
    return await run;
  } finally {
    if (activeFlushPromise === run) activeFlushPromise = null;
  }
}

export const LedgerApi = {
  async testConnection(gasUrl, apiToken) {
    const res = await fetch(gasUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: apiToken.trim(), action: 'ping', payload: {} })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.ok) throw new Error((data && data.error) || 'Token 驗證失敗');
    if (data.scope === 'ingest') {
      throw new Error('你輸入的是僅供 iPhone 捷徑用的 INGEST_TOKEN，儀表板請使用完整 API_TOKEN');
    }
    return data;
  },

  async bootstrap(since = '') {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live' || !cfg.gasUrl) {
      const demo = loadDemoState();
      const activeDemoTx = activeTransactions(demo.transactions || []);
      return {
        ...demo,
        transactions: activeDemoTx,
        ...demoHealthPayload(demo),
        statements: (await LedgerApi.listStatements()).statements,
        lastBackupAt: demo.lastBackupAt || '',
        savedViews: loadSavedViewsLocal().length ? loadSavedViewsLocal() : (demo.savedViews || []),
        monthCloseChecks: demo.monthCloseChecks || {},
        recurringDuplicateCleanup: { count: 0, deletedCount: 0, deletions: [], kept: [] },
        octopusJourneyEntryCleanup: { count: 0, deletedCount: 0, deletions: [] },
        octopusExitBalanceCorrection: { count: 0, correctedCount: 0, corrections: [] },
        octopusAccessTapCleanup: { count: 0, deletedCount: 0, deletions: [] },
        paymeChineseReprocess: { count: 0, createdCount: 0, correctedCount: 0, skippedCount: 0 },
        outbox: loadOutbox(),
        loadedSince: since || 'all',
        hasOlderTransactions: false,
        totalTransactionCount: activeDemoTx.length,
        fxRates: getDefaultFxRates(),
        capabilities: { hasGemini: false },
        mode: 'demo'
      };
    }
    try {
      const data = await callGasApi('bootstrap', since ? { since } : {});
      const state = normalizeLiveBootstrapState(
        { ...data, loadedSince: data.loadedSince || since || '' },
        { savedViews: Array.isArray(data.savedViews) && data.savedViews.length ? saveSavedViewsLocal(data.savedViews) : loadSavedViewsLocal() }
      );
      localStorage.setItem(STORAGE_KEYS.LIVE_CACHE, JSON.stringify(state));
      return {
        ...state,
        recurringDuplicateCleanup: data.recurringDuplicateCleanup || { count: 0, deletedCount: 0, deletions: [], kept: [] },
        octopusJourneyEntryCleanup: data.octopusJourneyEntryCleanup || { count: 0, deletedCount: 0, deletions: [] },
        octopusExitBalanceCorrection: data.octopusExitBalanceCorrection || { count: 0, correctedCount: 0, corrections: [] },
        octopusAccessTapCleanup: data.octopusAccessTapCleanup || { count: 0, deletedCount: 0, deletions: [] },
        paymeChineseReprocess: data.paymeChineseReprocess || { count: 0, createdCount: 0, correctedCount: 0, skippedCount: 0 },
        mode: 'live'
      };
    } catch (err) {
      // Fallback to cached live data if momentarily offline. Initial startup may
      // already have rendered this same cache; app.js suppresses a duplicate
      // confusing toast in that case while keeping the cached data on screen.
      const cachedData = getCachedLiveBootstrap();
      if (cachedData) {
        return {
          ...cachedData,
          cachedStartup: false,
          offlineFallback: true,
          error: err.message
        };
      }
      throw err;
    }
  },

  async loadTransactionsByRange(start = '', end = '') {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const transactions = activeTransactions(demo.transactions || []).filter((t) => {
        const d = String(t.date || '');
        if (start && (!d || d < start)) return false;
        if (end && (!d || d > end)) return false;
        return true;
      });
      return { ok: true, transactions, start, end };
    }
    const res = await callGasApi('loadTransactionsByRange', { start, end });
    return {
      ...res,
      transactions: (res.transactions || []).map(normalizeTransactionDateTime)
    };
  },

  async addTransaction(txPayload, fxRates = null) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const existingExact = (state.transactions || []).find((tx) =>
        (txPayload.client_mutation_id && String(tx.client_mutation_id || '') === String(txPayload.client_mutation_id)) ||
        (txPayload.source_ref && String(tx.source_ref || '') === String(txPayload.source_ref)) ||
        (txPayload.id && String(tx.id || '') === String(txPayload.id))
      );
      if (existingExact) return normalizeDemoTx(existingExact);
      const { amount_hkd, fx_rate } = convertToHkd(txPayload.amount_orig, txPayload.currency || 'HKD', fxRates);
      const recovered = Math.min(amount_hkd, Math.max(0, Number(txPayload.recovered_hkd) || 0));
      const splitExpected = Math.round(Math.max(0, Number(txPayload.split_expected_hkd) || 0) * 100) / 100;
      const paymeClassification = resolvePaymeExpenseClassification(txPayload, {
        type: txPayload.type || 'expense',
        category: txPayload.category || '',
        confidence: txPayload.classification_confidence ?? 1,
        classification_source: txPayload.classification_source || '',
        classification_reason: txPayload.classification_reason || ''
      }, txPayload.status || '');
      const resolvedType = paymeClassification.type || txPayload.type || 'expense';
      const resolvedCategory = resolvedType === 'income' ? '收入' : (resolvedType === 'transfer' ? '內部轉帳' : (resolvedType === 'investment' ? '投資儲蓄' : (paymeClassification.category || txPayload.category || '其他')));
      const newTx = {
        id: txPayload.id || `demo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        date: formatHktDate(txPayload.date || new Date()),
        timestamp: txPayload.timestamp || new Date().toISOString(),
        source: txPayload.source || 'manual',
        type: resolvedType,
        merchant: txPayload.merchant || '手動記帳',
        merchant_raw: txPayload.merchant || '',
        category: resolvedCategory,
        amount_orig: Number(txPayload.amount_orig) || 0,
        currency: txPayload.currency || 'HKD',
        fx_rate,
        amount_hkd,
        recovered_hkd: recovered,
        my_share_hkd: calculateNetShare(amount_hkd, recovered),
        payment_method: txPayload.payment_method || '手動補記',
        status: txPayload.payme_third_party_expense || txPayload.source === 'payme' ? (paymeClassification.status || 'verified') : 'verified',
        note: txPayload.note || '',
        split_with: String(txPayload.split_with || '').trim(),
        linked_tx_id: String(txPayload.linked_tx_id || '').trim(),
        tags: normalizeTagsString(txPayload.tags || ''),
        split_expected_hkd: splitExpected,
        source_ref: txPayload.source_ref || '',
        deleted_at: '',
        deleted_by: '',
        classification_source: paymeClassification.classification_source || txPayload.classification_source || (txPayload.source === 'recurring' ? 'recurring' : (txPayload.source === 'import' ? 'import' : 'manual')),
        classification_confidence: txPayload.classification_confidence ?? 1,
        classification_reason: paymeClassification.classification_reason || txPayload.classification_reason || (txPayload.source === 'recurring' ? '每月固定排程自動入帳' : '用戶手動分類'),
        created_at: demoNowIso(),
        updated_at: demoNowIso(),
        row_version: 1,
        merged_into_id: '',
        refund_of_tx_id: txPayload.refund_of_tx_id || '',
        category_allocations_json: txPayload.category_allocations_json || '',
        attachment_refs_json: txPayload.attachment_refs_json || '',
        client_mutation_id: txPayload.client_mutation_id || ''
      };
      if (newTx.category_allocations_json) {
        const check = normalizeCategoryAllocations(newTx.category_allocations_json, newTx.amount_hkd, newTx.category);
        if (!check.valid) throw new Error(`分類分配總額必須等於交易總額（尚差 HK$${check.remaining.toFixed(2)}）`);
        newTx.category_allocations_json = JSON.stringify(check.allocations);
        newTx.category = check.allocations[0].category;
      }
      state.transactions.unshift(newTx);
      recordDemoAuditPairs(state, [{
        before: {},
        after: {
          id: newTx.id,
          merchant: newTx.merchant,
          date: newTx.date,
          category: newTx.category,
          amount_hkd: newTx.amount_hkd,
          source: newTx.source,
          status: newTx.status,
          classification_source: newTx.classification_source,
          classification_confidence: newTx.classification_confidence,
          classification_reason: newTx.classification_reason
        }
      }], { actor: newTx.source === 'recurring' ? 'system' : 'user', action: 'create_transaction', label: '復原建立' });
      recordDemoAutomationEvent(state, {
        source: newTx.source === 'recurring' ? 'recurring' : 'manual',
        event_type: 'created',
        tx_id: newTx.id,
        added_count: 1,
        details: { stage: 'demo_manual_created' }
      });
      saveDemoState(state);
      return newTx;
    }
    const payload = { ...txPayload, client_mutation_id: txPayload.client_mutation_id || demoId('mut') };
    try {
      const res = await callGasApi('addTransaction', payload);
      return normalizeTransactionDateTime(res.transaction);
    } catch (err) {
      if (!isOfflineError(err)) throw err;
      const offlineTx = buildOfflineOptimisticTx(payload, fxRates);
      queueOutbox({ kind: 'add', client_mutation_id: payload.client_mutation_id, payload });
      patchLiveCache((cache) => {
        cache.transactions = [offlineTx, ...cache.transactions.filter((t) => t.id !== offlineTx.id)];
        cache.totalTransactionCount = cache.transactions.length;
      });
      return offlineTx;
    }
  },

  async updateTransaction(id, updates, learnRule = false, fxRates = null) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idx = state.transactions.findIndex((t) => t.id === id && !isDeletedTransaction(t));
      if (idx === -1) throw new Error('找不到該筆帳目');
      const before = normalizeDemoTx(state.transactions[idx]);
      let updated = applyDemoTxUpdates(before, updates, fxRates);
      if (updates.classification_source === undefined && (updated.category !== before.category || updated.type !== before.type)) {
        updated = {
          ...updated,
          classification_source: 'manual',
          classification_confidence: 1,
          classification_reason: '用戶手動修改分類'
        };
      }
      updated = touchDemoTx(before, updated);
      state.transactions[idx] = updated;
      const learn = learnRule && typeof learnRule === 'object' ? Boolean(learnRule.learnRule) : Boolean(learnRule);
      if (learn) upsertDemoRule(state, updated);
      const audit = recordDemoAuditPairs(state, [{ before, after: updated }], {
        action: (learnRule && learnRule.auditAction) || 'update_transaction',
        label: (learnRule && learnRule.undoLabel) || '復原修改'
      });
      saveDemoState(state);
      return { transaction: updated, rules: state.rules, undo: audit.undo, actionGroupId: audit.actionGroupId };
    }
    const learn = learnRule && typeof learnRule === 'object' ? Boolean(learnRule.learnRule) : Boolean(learnRule);
    const mutationId = (learnRule && learnRule.clientMutationId) || updates.client_mutation_id || demoId('mut');
    const expectedRowVersion = learnRule && typeof learnRule === 'object' ? learnRule.expectedRowVersion : '';
    if (String(id || '').startsWith('offline_')) {
      const origMutId = String(id).slice('offline_'.length);
      const currentOutbox = loadOutbox();
      const queuedIdx = currentOutbox.findIndex((entry) => entry.kind === 'add' && entry.client_mutation_id === origMutId);
      if (queuedIdx !== -1) {
        const entry = currentOutbox[queuedIdx];
        const baseTx = buildOfflineOptimisticTx(entry.payload, fxRates, id);
        const nextTx = applyDemoTxUpdates(baseTx, updates, fxRates);
        currentOutbox[queuedIdx] = {
          ...entry,
          payload: {
            ...entry.payload,
            date: nextTx.date,
            timestamp: nextTx.timestamp,
            type: nextTx.type,
            merchant: nextTx.merchant,
            merchant_raw: nextTx.merchant_raw,
            category: nextTx.category,
            amount_orig: nextTx.amount_orig,
            currency: nextTx.currency,
            fx_rate: nextTx.fx_rate,
            amount_hkd: nextTx.amount_hkd,
            recovered_hkd: nextTx.recovered_hkd,
            my_share_hkd: nextTx.my_share_hkd,
            payment_method: nextTx.payment_method,
            status: nextTx.status,
            note: nextTx.note,
            split_with: nextTx.split_with,
            linked_tx_id: nextTx.linked_tx_id,
            tags: nextTx.tags,
            split_expected_hkd: nextTx.split_expected_hkd,
            category_allocations_json: nextTx.category_allocations_json,
            refund_of_tx_id: nextTx.refund_of_tx_id
          }
        };
        saveOutbox(currentOutbox);
        const mergedOfflineTx = normalizeTransactionDateTime({ ...nextTx, id, offline_pending: true });
        patchLiveCache((cache) => {
          const hit = cache.transactions.findIndex((t) => t.id === id);
          if (hit !== -1) cache.transactions[hit] = mergedOfflineTx;
          else cache.transactions.unshift(mergedOfflineTx);
        });
        return { ok: true, offlineQueued: true, transaction: mergedOfflineTx, undo: null, outbox: currentOutbox };
      }
    }
    try {
      const res = await callGasApi('updateTransaction', {
        id,
        updates: { ...updates, client_mutation_id: mutationId },
        learnRule: learn,
        auditAction: (learnRule && learnRule.auditAction) || 'update_transaction',
        undoLabel: (learnRule && learnRule.undoLabel) || '復原修改',
        expectedRowVersion,
        clientMutationId: mutationId
      });
      if (res && res.transaction) res.transaction = normalizeTransactionDateTime(res.transaction);
      return res;
    } catch (err) {
      if (!isOfflineError(err)) throw err;
      let updatedCacheTx = null;
      patchLiveCache((cache) => {
        const idx = cache.transactions.findIndex((t) => t.id === id);
        if (idx !== -1) {
          updatedCacheTx = normalizeTransactionDateTime({
            ...applyDemoTxUpdates(cache.transactions[idx], updates, fxRates),
            offline_pending: true
          });
          cache.transactions[idx] = updatedCacheTx;
        }
      });
      queueOutbox({
        kind: 'update',
        client_mutation_id: mutationId,
        txId: id,
        payload: { updates, learnRule: learn, expectedRowVersion }
      });
      return { ok: true, offlineQueued: true, transaction: updatedCacheTx, undo: null, outbox: loadOutbox() };
    }
  },

  async batchUpdateTransactions(ids, updates, learnRule = false) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idSet = new Set(ids);
      const upd = updates || {};
      const cleanUpd = { ...upd };
      delete cleanUpd.addTag;
      const isStrictStatusVerifyOnly = Object.keys(upd).length === 1 && upd.status === 'verified';
      const updatedList = [];
      const auditPairs = [];
      for (let i = 0; i < state.transactions.length; i++) {
        const current = normalizeDemoTx(state.transactions[i]);
        if (!idSet.has(current.id) || isDeletedTransaction(current)) continue;
        const isZeroOctopus = current.source === 'octopus' && Number(current.amount_hkd) === 0;
        if (isZeroOctopus && isStrictStatusVerifyOnly) continue;

        const rowUpdates = { ...cleanUpd };
        if (upd.addTag) {
          rowUpdates.tags = normalizeTagsString([current.tags, upd.addTag]);
        }
        if (isZeroOctopus && upd.amount_orig === undefined && upd.amount_hkd === undefined && upd.status === 'verified') {
          rowUpdates.status = 'needs_review';
        }
        let updated = applyDemoTxUpdates(current, rowUpdates, null, current.status || 'auto');
        if (upd.classification_source === undefined && (updated.category !== current.category || updated.type !== current.type)) {
          updated = {
            ...updated,
            classification_source: 'manual',
            classification_confidence: 1,
            classification_reason: '用戶批量修改分類'
          };
        }
        updated = touchDemoTx(current, updated);
        state.transactions[i] = updated;
        updatedList.push(updated);
        auditPairs.push({ before: current, after: updated });
      }
      const learnBatch = learnRule && typeof learnRule === 'object' ? Boolean(learnRule.learnRule) : Boolean(learnRule);
      if (learnBatch && updatedList.length > 0) {
        const seenMerchants = new Set();
        for (const tx of updatedList) {
          const m = String(tx.merchant || '').trim();
          if (!m || tx.type === 'income' || isGenericPlaceholderMerchant(m)) continue;
          const key = m.toLowerCase();
          if (seenMerchants.has(key)) continue;
          seenMerchants.add(key);
          upsertDemoRule(state, tx);
        }
      }
      const audit = recordDemoAuditPairs(state, auditPairs, {
        action: (learnRule && learnRule.auditAction) || 'batch_update_transactions',
        label: (learnRule && learnRule.undoLabel) || '復原批量修改'
      });
      saveDemoState(state);
      return { updatedCount: updatedList.length, transactions: updatedList, rules: state.rules, undo: audit.undo, actionGroupId: audit.actionGroupId };
    }
    const learn = learnRule && typeof learnRule === 'object' ? Boolean(learnRule.learnRule) : Boolean(learnRule);
    const res = await callGasApi('batchUpdateTransactions', {
      ids,
      updates,
      learnRule: learn,
      auditAction: (learnRule && learnRule.auditAction) || 'batch_update_transactions',
      undoLabel: (learnRule && learnRule.undoLabel) || '復原批量修改'
    });
    if (res && Array.isArray(res.transactions)) {
      res.transactions = res.transactions.map(normalizeTransactionDateTime);
    }
    return res;
  },

  async deleteTransaction(id, options = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idx = state.transactions.findIndex((t) => t.id === id && !isDeletedTransaction(t));
      if (idx === -1) return { ok: true, deletedCount: 0, transactions: [], undo: null };
      const before = normalizeDemoTx(state.transactions[idx]);
      const deletedAt = demoNowIso();
      const after = touchDemoTx(before, { ...before, deleted_at: deletedAt, deleted_by: 'user' });
      state.transactions[idx] = after;
      const audit = recordDemoAuditPairs(state, [{ before, after }], {
        action: 'delete_transaction',
        label: '復原刪除'
      });
      saveDemoState(state);
      return { ok: true, deletedCount: 1, transactions: [after], undo: audit.undo, actionGroupId: audit.actionGroupId };
    }
    const mutationId = options.clientMutationId || demoId('mut');
    if (String(id || '').startsWith('offline_')) {
      const origMutId = String(id).slice('offline_'.length);
      const currentOutbox = loadOutbox();
      if (currentOutbox.some((entry) => entry.kind === 'add' && entry.client_mutation_id === origMutId)) {
        const nextOutbox = currentOutbox.filter((entry) =>
          !(entry.kind === 'add' && entry.client_mutation_id === origMutId) &&
          String(entry.txId || '') !== id
        );
        saveOutbox(nextOutbox);
        patchLiveCache((cache) => {
          cache.transactions = cache.transactions.filter((t) => t.id !== id);
          cache.totalTransactionCount = cache.transactions.length;
        });
        return { ok: true, offlineQueued: true, deletedCount: 1, transactions: [], undo: null, outbox: nextOutbox };
      }
    }
    try {
      const res = await callGasApi('deleteTransaction', {
        id,
        clientMutationId: mutationId,
        expectedRowVersion: options.expectedRowVersion || ''
      });
      if (res && Array.isArray(res.transactions)) res.transactions = res.transactions.map(normalizeTransactionDateTime);
      return res;
    } catch (err) {
      if (!isOfflineError(err)) throw err;
      patchLiveCache((cache) => {
        const beforeLen = cache.transactions.length;
        cache.transactions = cache.transactions.filter((t) => t.id !== id);
        if (cache.transactions.length < beforeLen) {
          cache.trashCount = (Number(cache.trashCount) || 0) + 1;
          cache.totalTransactionCount = cache.transactions.length;
        }
      });
      queueOutbox({
        kind: 'delete',
        client_mutation_id: mutationId,
        txId: id,
        payload: { expectedRowVersion: options.expectedRowVersion || '' }
      });
      return { ok: true, offlineQueued: true, deletedCount: 1, transactions: [], undo: null, outbox: loadOutbox() };
    }
  },

  async batchDeleteTransactions(ids) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idSet = new Set(ids || []);
      const deletedAt = demoNowIso();
      const pairs = [];
      const deleted = [];
      state.transactions = state.transactions.map((tx) => {
        const before = normalizeDemoTx(tx);
        if (!idSet.has(before.id) || isDeletedTransaction(before)) return before;
        const after = touchDemoTx(before, { ...before, deleted_at: deletedAt, deleted_by: 'user' });
        pairs.push({ before, after });
        deleted.push(after);
        return after;
      });
      const audit = recordDemoAuditPairs(state, pairs, {
        action: 'batch_delete_transactions',
        label: '復原批量刪除'
      });
      saveDemoState(state);
      return { ok: true, deletedCount: pairs.length, transactions: deleted, undo: audit.undo, actionGroupId: audit.actionGroupId };
    }
    const res = await callGasApi('batchDeleteTransactions', { ids });
    if (res && Array.isArray(res.transactions)) res.transactions = res.transactions.map(normalizeTransactionDateTime);
    return res;
  },

  async restoreTransactions(ids) {
    const cleanIds = Array.isArray(ids) ? ids : [ids];
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idSet = new Set(cleanIds);
      const pairs = [];
      const restored = [];
      state.transactions = state.transactions.map((tx) => {
        const before = normalizeDemoTx(tx);
        if (!idSet.has(before.id) || !isDeletedTransaction(before)) return before;
        const after = touchDemoTx(before, { ...before, deleted_at: '', deleted_by: '' });
        pairs.push({ before, after });
        restored.push(after);
        return after;
      });
      const audit = recordDemoAuditPairs(state, pairs, {
        action: pairs.length > 1 ? 'batch_restore_transactions' : 'restore_transaction',
        label: '復原還原'
      });
      saveDemoState(state);
      return { ok: true, restoredCount: pairs.length, transactions: restored, undo: audit.undo, actionGroupId: audit.actionGroupId };
    }
    const res = await callGasApi('restoreTransactions', { ids: cleanIds });
    if (res && Array.isArray(res.transactions)) res.transactions = res.transactions.map(normalizeTransactionDateTime);
    return res;
  },

  async listTrash(limit = 200) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const transactions = (state.transactions || [])
        .map(normalizeDemoTx)
        .filter((tx) => isDeletedTransaction(tx))
        .sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)))
        .slice(0, limit)
        .map((tx) => ({ ...tx, purge_eligible: isTrashPurgeEligible(tx, new Date(), 30), retention_days: 30 }));
      return { ok: true, transactions, trashCount: transactions.length, retentionDays: 30 };
    }
    const res = await callGasApi('listTrash', { limit });
    return {
      ...res,
      transactions: (res.transactions || []).map(normalizeTransactionDateTime)
    };
  },

  async purgeTrash(ids) {
    const cleanIds = Array.isArray(ids) ? ids : [ids];
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idSet = new Set(cleanIds);
      const purged = (state.transactions || [])
        .map(normalizeDemoTx)
        .filter((tx) => idSet.has(tx.id) && isDeletedTransaction(tx));
      state.transactions = (state.transactions || []).filter((tx) => !(idSet.has(tx.id) && isDeletedTransaction(tx)));
      if (purged.length) {
        state.auditLog = Array.isArray(state.auditLog) ? state.auditLog : [];
        const groupId = demoId('demo_act');
        for (const tx of purged) {
          state.auditLog.push({
            id: demoId('demo_aud'),
            occurred_at: demoNowIso(),
            actor: 'user',
            action: 'purge_transaction',
            entity_type: 'transaction',
            entity_id: tx.id,
            action_group_id: groupId,
            before_json: JSON.stringify({
              merchant: tx.merchant,
              date: tx.date,
              category: tx.category,
              amount_hkd: tx.amount_hkd,
              source: tx.source,
              deleted_at: tx.deleted_at
            }),
            after_json: JSON.stringify({ purged: true }),
            undo_expires_at: demoNowIso(),
            reverted_at: '',
            details_json: JSON.stringify({ message: '用戶在回收桶明確確認永久清除' })
          });
        }
      }
      saveDemoState(state);
      return { ok: true, purgedCount: purged.length };
    }
    return await callGasApi('purgeTrash', { ids: cleanIds, confirm: true });
  },

  async revertActionGroup(actionGroupId) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.auditLog = Array.isArray(state.auditLog) ? state.auditLog : [];
      const entries = state.auditLog.filter((entry) =>
        entry.action_group_id === actionGroupId && !entry.reverted_at
      );
      if (!entries.length) throw new Error('找不到可復原的操作，或已復原');
      if (entries.some((entry) => entry.action === 'purge_transaction')) {
        throw new Error('永久清除不可復原');
      }
      if (entries.some((entry) => entry.undo_expires_at && new Date(entry.undo_expires_at).getTime() < Date.now())) {
        throw new Error('此操作已超過可復原期限');
      }
      const pairs = [];
      const transactions = [];
      let revertedBalanceSheetConfig = null;
      let revertedSnapshots = null;
      for (const entry of entries.slice().reverse()) {
        const idx = state.transactions.findIndex((tx) => tx.id === entry.entity_id);
        if (idx === -1) throw new Error(`找不到要復原的帳目：${entry.entity_id}`);
        const current = normalizeDemoTx(state.transactions[idx]);
        const before = parseDemoJson(entry.before_json);
        const after = parseDemoJson(entry.after_json);
        for (const [field, afterValue] of Object.entries(after)) {
          if (field === 'purged') continue;
          const currentValue = current[field] ?? '';
          const equal = String(currentValue) === String(afterValue ?? '') ||
            (currentValue !== '' && afterValue !== '' && Number(currentValue) === Number(afterValue));
          if (!equal) throw new Error(`帳目已有後續修改，未能安全復原：${current.merchant || entry.entity_id}`);
        }
        const restoredRaw = ['create_transaction', 'import_transactions', 'statement_adjustment', 'record_loan_repayment'].includes(entry.action) && Object.values(before).every((value) => value === '' || value === null || value === undefined)
          ? { ...current, deleted_at: demoNowIso(), deleted_by: 'undo_create' }
          : { ...current, ...before };
        const restored = touchDemoTx(current, restoredRaw);
        state.transactions[idx] = restored;
        pairs.push({ before: current, after: restored });
        transactions.push(restored);

        if (entry.action === 'record_loan_repayment') {
          const details = parseDemoJson(entry.details_json);
          if (details && details.loanRevert) {
            const lr = details.loanRevert;
            const cfgObj = normalizeBalanceSheetConfig(state.balanceSheetConfig);
            cfgObj.loans = (cfgObj.loans || []).map((loanItem) => {
              if (loanItem.id !== lr.loanId || !lr.prevLoan) return loanItem;
              return { ...loanItem, ...lr.prevLoan, updatedAt: demoNowIso() };
            });
            state.balanceSheetConfig = normalizeBalanceSheetConfig(cfgObj);
            revertedBalanceSheetConfig = state.balanceSheetConfig;
            if (Array.isArray(lr.prevSnapshots)) {
              state.netWorthSnapshots = lr.prevSnapshots;
              revertedSnapshots = state.netWorthSnapshots;
            }
          }
        }
      }
      const revertedAt = demoNowIso();
      for (const entry of entries) entry.reverted_at = revertedAt;
      const audit = recordDemoAuditPairs(state, pairs, {
        action: 'revert_action_group',
        label: '再次套用'
      });
      saveDemoState(state);
      return {
        ok: true,
        revertedCount: entries.length,
        transactions,
        undo: audit.undo,
        actionGroupId: audit.actionGroupId,
        ...(revertedBalanceSheetConfig ? { balanceSheetConfig: revertedBalanceSheetConfig } : {}),
        ...(revertedSnapshots ? { netWorthSnapshots: revertedSnapshots } : {})
      };
    }
    const res = await callGasApi('revertActionGroup', { actionGroupId });
    if (res && Array.isArray(res.transactions)) res.transactions = res.transactions.map(normalizeTransactionDateTime);
    return res;
  },

  async listAuditLog(limit = 100) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const entries = (state.auditLog || [])
        .slice(-limit)
        .reverse()
        .map((entry) => ({
          id: entry.id,
          occurred_at: entry.occurred_at,
          actor: entry.actor,
          action: entry.action,
          entity_type: entry.entity_type,
          entity_id: entry.entity_id,
          action_group_id: entry.action_group_id,
          before: parseDemoJson(entry.before_json),
          after: parseDemoJson(entry.after_json),
          undo_expires_at: entry.undo_expires_at,
          reverted_at: entry.reverted_at,
          details: parseDemoJson(entry.details_json)
        }));
      return { ok: true, entries };
    }
    return await callGasApi('listAuditLog', { limit });
  },

  async getAutomationHealth() {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      return { ok: true, ...demoHealthPayload(state) };
    }
    return await callGasApi('getAutomationHealth', {});
  },

  async saveBudgets(budgets) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.budgets = budgets;
      saveDemoState(state);
      return budgets;
    }
    const res = await callGasApi('saveBudgets', { budgets });
    return res.budgets;
  },

  async saveRecurring(recurringList) {
    const normalizedList = (recurringList || []).map(normalizeRecurringItem);
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.recurring = mergeRecurringDefinitions(state.recurring || [], normalizedList).map(normalizeRecurringItem);
      saveDemoState(state);
      return state.recurring;
    }
    const res = await callGasApi('saveRecurring', { recurring: normalizedList });
    return (res.recurring || []).map(normalizeRecurringItem);
  },

  async saveRule(rule) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const pat = String((rule && rule.pattern) || '').trim();
      if (!pat) throw new Error('規則關鍵字不可為空');
      const ruleType = (rule && rule.type) || 'expense';
      const finalCat = ruleType === 'transfer'
        ? '內部轉帳'
        : (ruleType === 'income' ? '收入' : (ruleType === 'investment' ? '投資儲蓄' : ((rule && rule.category) || '其他')));
      const matchType = (rule && (rule.match_type === 'exact' || rule.match_type === 'regex')) ? rule.match_type : 'contains';
      const normName = String((rule && rule.normalized_name) || pat).trim() || pat;
      const now = new Date().toISOString();

      let idx = rule && rule.id ? state.rules.findIndex((r) => r.id === rule.id) : -1;
      const matchedById = idx !== -1;
      if (idx === -1) {
        idx = state.rules.findIndex((r) => String(r.pattern || '').trim().toLowerCase() === pat.toLowerCase());
      }
      if (idx !== -1) {
        const prev = state.rules[idx];
        state.rules[idx] = {
          ...prev,
          pattern: pat,
          match_type: matchType,
          category: finalCat,
          type: ruleType,
          normalized_name: normName,
          hit_count: matchedById ? (Number(prev.hit_count) || 0) : ((Number(prev.hit_count) || 0) + 1),
          updated_at: now
        };
      } else {
        state.rules.unshift({
          id: `rule_${Date.now()}`,
          pattern: pat,
          match_type: matchType,
          category: finalCat,
          type: ruleType,
          normalized_name: normName,
          hit_count: Number(rule && rule.hit_count) || 1,
          updated_at: now
        });
      }
      saveDemoState(state);
      return state.rules;
    }
    const res = await callGasApi('saveRule', rule);
    return res.rules;
  },

  async deleteRule(ruleIdOrPattern) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.rules = state.rules.filter((r) => r.id !== ruleIdOrPattern && r.pattern !== ruleIdOrPattern);
      saveDemoState(state);
      return state.rules;
    }
    const res = await callGasApi('deleteRule', { id: ruleIdOrPattern, pattern: ruleIdOrPattern });
    return res.rules;
  },

  async saveNotificationSettings(payload) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const cur = state.notifications || getDefaultNotificationSettings();
      if (payload.clearCredentials) {
        state.notifications = {
          ...cur,
          enabled: false,
          budgetAlertEnabled: false,
          statementReminderEnabled: false,
          configured: false,
          chatIdMasked: ''
        };
      } else {
        const hasNewCreds = Boolean(payload.botToken && payload.chatId);
        state.notifications = {
          ...cur,
          enabled: payload.enabled !== undefined ? Boolean(payload.enabled) : cur.enabled,
          scope: payload.scope || cur.scope,
          skipTransfers: payload.skipTransfers !== undefined ? Boolean(payload.skipTransfers) : cur.skipTransfers,
          budgetAlertEnabled: payload.budgetAlertEnabled !== undefined ? Boolean(payload.budgetAlertEnabled) : cur.budgetAlertEnabled,
          statementReminderEnabled: payload.statementReminderEnabled !== undefined ? Boolean(payload.statementReminderEnabled) : Boolean(cur.statementReminderEnabled),
          configured: hasNewCreds ? true : cur.configured,
          chatIdMasked: payload.chatId ? maskChatId(payload.chatId) : cur.chatIdMasked
        };
      }
      saveDemoState(state);
      return { ok: true, notifications: state.notifications };
    }
    return await callGasApi('saveNotificationSettings', payload);
  },

  async testTelegramNotification(payload = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      return {
        ok: true,
        message: 'Demo 模式模擬成功！切換至 Live Google Sheets 模式後即可真機收到 Telegram 通知。'
      };
    }
    return await callGasApi('testTelegramNotification', payload);
  },

  async syncGmail() {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.lastGmailSync = demoNowIso();
      recordDemoAutomationEvent(state, {
        source: 'gmail',
        event_type: 'sync_completed',
        skipped_count: 0,
        details: { stage: 'demo_gmail_sync_completed' }
      });
      saveDemoState(state);
      return { added: 0, merged: 0, skipped: 0, failed: 0, message: 'Demo 模式已更新 Gmail 健康狀態示範。' };
    }
    return await callGasApi('syncGmail', {});
  },

  async generateInsight(yearMonth) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      return null;
    }
    return await callGasApi('generateInsight', { yearMonth });
  },

  async saveAccounts(accounts) {
    const clean = (Array.isArray(accounts) ? accounts : []).map((a, idx) => ({
      id: String((a && a.id) || `acc_${Date.now()}_${idx}`).trim(),
      name: String((a && a.name) || `帳戶 ${idx + 1}`).trim(),
      type: String((a && a.type) || 'credit_card').trim(),
      aliases: String((a && a.aliases) || '').trim(),
      last4: normalizeAccountLast4(a && a.last4),
      statement_day: Math.min(31, Math.max(0, Number(a && a.statement_day) || 0)),
      due_day: Math.min(31, Math.max(0, Number(a && a.due_day) || 0)),
      monthly_target_hkd: Math.max(0, Number(a && a.monthly_target_hkd) || 0),
      color: String((a && a.color) || '#6366F1').trim(),
      active: !a || (a.active !== false && String(a.active).toLowerCase() !== 'false')
    }));
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.accounts = clean;
      saveDemoState(state);
      return clean;
    }
    const res = await callGasApi('saveAccounts', { accounts: clean });
    return res.accounts || clean;
  },

  async saveCategories(categories) {
    const incoming = Array.isArray(categories) ? categories : [];
    const seen = new Set();
    const normalized = [];
    for (let i = 0; i < incoming.length; i++) {
      const item = incoming[i];
      if (!item) continue;
      const lbl = String(item.label || item.id || '').trim();
      if (!lbl || seen.has(lbl)) continue;
      seen.add(lbl);
      const isOther = lbl === '其他';
      normalized.push({
        id: String(item.id || lbl).trim() || lbl,
        label: lbl,
        color: String(item.color || '#94A3B8').trim(),
        icon_key: String(item.icon_key || 'dots').trim(),
        sort_order: Number(item.sort_order) || (normalized.length + 1),
        active: isOther ? true : (item.active !== false && String(item.active).toLowerCase() !== 'false')
      });
    }
    if (!seen.has('其他')) {
      normalized.push({
        id: '其他',
        label: '其他',
        color: '#94A3B8',
        icon_key: 'dots',
        sort_order: normalized.length + 1,
        active: true
      });
    }
    normalized.sort((a, b) => a.sort_order - b.sort_order);
    const reindexed = normalized.map((c, idx) => ({ ...c, sort_order: idx + 1 }));

    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.categories = reindexed;
      saveDemoState(state);
      setRuntimeCategories(reindexed);
      return reindexed;
    }
    const res = await callGasApi('saveCategories', { categories: reindexed });
    const out = res.categories || reindexed;
    setRuntimeCategories(out);
    return out;
  },

  async saveDefaultTripTag(tag = '') {
    const cleanTag = normalizeTagsString(tag || '');
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.defaultTripTag = cleanTag;
      saveDemoState(state);
      return cleanTag;
    }
    const res = await callGasApi('saveDefaultTripTag', { tag: cleanTag });
    return res.defaultTripTag !== undefined ? String(res.defaultTripTag) : cleanTag;
  },

  async saveTaxReserve(taxReserve = {}) {
    const cleanCfg = normalizeTaxReserveConfig(taxReserve);
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.taxReserve = cleanCfg;
      saveDemoState(state);
      return cleanCfg;
    }
    const res = await callGasApi('saveTaxReserve', { taxReserve: cleanCfg });
    return normalizeTaxReserveConfig(res.taxReserve || cleanCfg);
  },

  async settleSplit(payload = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const incomingTxId = String(payload.incomingTxId || '').trim();
      const grouped = new Map();
      for (const a of payload.allocations || []) {
        if (!a) continue;
        const txId = String(a.txId || '').trim();
        const amt = Math.round((Number(a.amount) || 0) * 100) / 100;
        if (!txId || !(amt > 0)) continue;
        if (incomingTxId && txId === incomingTxId) {
          throw new Error('入帳收款與待結算支出不可為同一筆帳目');
        }
        grouped.set(txId, Math.round(((grouped.get(txId) || 0) + amt) * 100) / 100);
      }
      const allocations = Array.from(grouped.entries()).map(([txId, amount]) => ({ txId, amount }));
      if (!allocations.length) {
        throw new Error('請至少選擇一筆大於 0 的待結算帳目');
      }

      const totalAllocated = Math.round(allocations.reduce((acc, a) => acc + a.amount, 0) * 100) / 100;
      let incomingIdx = -1;
      let prevIncLinks = [];
      if (incomingTxId) {
        incomingIdx = state.transactions.findIndex((t) => t.id === incomingTxId && !isDeletedTransaction(t));
        if (incomingIdx === -1) throw new Error('找不到收款入帳紀錄');
        prevIncLinks = parseLinkedAllocations(state.transactions[incomingIdx].linked_tx_id);
        const alreadyAllocated = Math.round(prevIncLinks.reduce((acc, item) => acc + (Number(item.amount) || 0), 0) * 100) / 100;
        const maxInc = Math.max(0, Math.round(((Number(state.transactions[incomingIdx].amount_hkd) || 0) - alreadyAllocated) * 100) / 100);
        if (totalAllocated > maxInc + 0.01) {
          throw new Error(`分配金額合計不可超過該筆收款剩餘可用金額 HK$${maxInc.toFixed(2)}`);
        }
      }

      const updatedTransactions = [];
      const auditPairs = [];
      const appliedIncomingAllocations = [];
      for (const alloc of allocations) {
        const tIdx = state.transactions.findIndex((t) => t.id === alloc.txId && !isDeletedTransaction(t));
        if (tIdx === -1) throw new Error(`找不到待結算帳目: ${alloc.txId}`);
        const targetBefore = normalizeDemoTx(state.transactions[tIdx]);
        const target = { ...targetBefore };
        const gross = Number(target.amount_hkd) || 0;
        const prevRec = Math.max(0, Number(target.recovered_hkd) || 0);
        const nextRec = Math.min(gross, Math.round((prevRec + alloc.amount) * 100) / 100);
        const appliedAmount = Math.max(0, Math.round((nextRec - prevRec) * 100) / 100);
        target.recovered_hkd = nextRec;
        target.my_share_hkd = calculateNetShare(gross, nextRec);
        if (incomingTxId && appliedAmount > 0) {
          const prevLinks = parseLinkedAllocations(target.linked_tx_id);
          target.linked_tx_id = formatLinkedAllocations([...prevLinks, { txId: incomingTxId, amount: appliedAmount }]);
          appliedIncomingAllocations.push({ txId: alloc.txId, amount: appliedAmount });
        }
        const normalizedTarget = touchDemoTx(targetBefore, target);
        state.transactions[tIdx] = normalizedTarget;
        updatedTransactions.push(normalizedTarget);
        auditPairs.push({ before: targetBefore, after: normalizedTarget });
      }

      let incomingTransaction = null;
      if (incomingIdx !== -1) {
        const incBefore = normalizeDemoTx(state.transactions[incomingIdx]);
        const inc = { ...incBefore };
        inc.type = 'transfer';
        inc.category = '內部轉帳';
        inc.status = 'verified';
        inc.linked_tx_id = formatLinkedAllocations([...prevIncLinks, ...appliedIncomingAllocations]);
        const baseNote = String(inc.note || '').trim();
        inc.note = baseNote ? (baseNote.includes('已結算 AA 拆帳') ? baseNote : `${baseNote} · 已結算 AA 拆帳`) : '已結算 AA 拆帳';
        incomingTransaction = touchDemoTx(incBefore, inc);
        state.transactions[incomingIdx] = incomingTransaction;
        updatedTransactions.push(incomingTransaction);
        auditPairs.push({ before: incBefore, after: incomingTransaction });
      }

      // Note: Do NOT learn MerchantRules during AA settlement.
      const audit = recordDemoAuditPairs(state, auditPairs, {
        action: 'settle_split',
        label: '復原 AA 結算'
      });
      saveDemoState(state);
      return { ok: true, updatedTransactions, incomingTransaction, undo: audit.undo, actionGroupId: audit.actionGroupId };
    }

    const res = await callGasApi('settleSplit', payload);
    return {
      ...res,
      updatedTransactions: (res.updatedTransactions || []).map(normalizeTransactionDateTime),
      incomingTransaction: res.incomingTransaction ? normalizeTransactionDateTime(res.incomingTransaction) : null
    };
  },


  async exportBackup(options = {}) {
    const cfg = getStoredConfig();
    const savedViews = loadSavedViewsLocal();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const exportedAt = demoNowIso();
      const backup = buildBackupPayload({
        transactions: demo.transactions || [],
        merchantRules: demo.rules || [],
        budgets: demo.budgets || [],
        recurring: demo.recurring || [],
        accounts: demo.accounts || [],
        categories: demo.categories || [],
        statements: demo.statements || [],
        netWorthSnapshots: demo.netWorthSnapshots || [],
        savedViews,
        auditLog: demo.auditLog || [],
        settings: {
          defaultTripTag: demo.defaultTripTag || '',
          taxReserve: demo.taxReserve,
          notifications: demo.notifications,
          monthCloseChecks: demo.monthCloseChecks || {},
          balanceSheetConfig: normalizeBalanceSheetConfig(demo.balanceSheetConfig)
        }
      }, {
        includeTrash: options.includeTrash !== false,
        includeAuditLog: options.includeAuditLog === true,
        exportedAt,
        milestone: '6.5',
        frontendCache: 'auto-ledger-v20'
      });
      demo.lastBackupAt = exportedAt;
      saveDemoState(demo);
      return { ok: true, backup, lastBackupAt: exportedAt };
    }
    return await callGasApi('exportBackup', { ...options, savedViews });
  },

  async previewRestore(backup, mode = 'merge') {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const current = demoBackupData(demo);
      return { ok: true, preview: planRestore(current, backup, mode) };
    }
    return await callGasApi('previewRestore', { backup, mode });
  },

  async applyRestore(backup, options = {}) {
    const cfg = getStoredConfig();
    const mode = options.mode === 'replace' ? 'replace' : 'merge';
    if (cfg.mode !== 'live') {
      const validation = validateBackupPayload(backup);
      if (!validation.valid) throw new Error(`備份驗證失敗：${validation.errors.join('；')}`);
      if (mode === 'replace') {
        if (!options.currentBackupDownloaded) throw new Error('取代還原前必須先下載現況備份');
        if (String(options.confirmText || '').trim() !== '取代還原') throw new Error('請輸入「取代還原」確認');
      }
      const demo = loadDemoState();
      const current = demoBackupData(demo);
      const preview = planRestore(current, backup, mode);
      if (!preview.valid) throw new Error('還原預覽發現無效紀錄，已停止寫入');
      const incoming = backup.data || {};
      const completed = [];
      const failed = [];
      const collections = [
        ['transactions', 'transactions'],
        ['merchantRules', 'rules'],
        ['budgets', 'budgets'],
        ['recurring', 'recurring'],
        ['accounts', 'accounts'],
        ['categories', 'categories'],
        ['statements', 'statements'],
        ['netWorthSnapshots', 'netWorthSnapshots']
      ];
      for (const [backupKey, stateKey] of collections) {
        try {
          const incomingList = Array.isArray(incoming[backupKey]) ? incoming[backupKey] : [];
          if (backupKey === 'recurring' && mode === 'replace') {
            demo.recurring = mergeRecurringDefinitions(demo.recurring || [], incomingList).map(normalizeRecurringItem);
            completed.push(`recurring:${demo.recurring.length}`);
          } else if (backupKey === 'recurring') {
            const mergedIncoming = mergeRecurringDefinitions(demo.recurring || [], incomingList);
            const finalRecurring = (demo.recurring || []).map((item) => {
              const match = mergedIncoming.find((candidate) =>
                String(candidate.id || '') === String(item.id || '') ||
                recurringDefinitionSignature(candidate) === recurringDefinitionSignature(item)
              );
              return { ...item, last_run_ym: maxRecurringYearMonth(item.last_run_ym, match?.last_run_ym) };
            });
            const currentIds = new Set(finalRecurring.map((item) => String(item.id || '')));
            const currentSignatures = new Set(finalRecurring.map((item) => recurringDefinitionSignature(item)));
            const additions = mergedIncoming.filter((item) =>
              !currentIds.has(String(item.id || '')) && !currentSignatures.has(recurringDefinitionSignature(item))
            );
            demo.recurring = [...finalRecurring, ...structuredClone(additions)].map(normalizeRecurringItem);
            completed.push(`recurring:+${additions.length}`);
          } else if (mode === 'replace') {
            demo[stateKey] = structuredClone(incomingList);
            completed.push(`${backupKey}:${incomingList.length}`);
          } else {
            const existing = Array.isArray(demo[stateKey]) ? demo[stateKey] : [];
            const keys = new Set(existing.map((item) => demoRestoreKey(backupKey, item)).filter(Boolean));
            existing.forEach((item) => {
              if (item && item.source_ref) keys.add(`ref:${item.source_ref}`);
              if (item && item.client_mutation_id) keys.add(`mutation:${item.client_mutation_id}`);
            });
            const additions = incomingList.filter((item) => {
              const key = demoRestoreKey(backupKey, item);
              if (key && keys.has(key)) return false;
              if (item && item.source_ref && keys.has(`ref:${item.source_ref}`)) return false;
              if (item && item.client_mutation_id && keys.has(`mutation:${item.client_mutation_id}`)) return false;
              if (key) keys.add(key);
              return true;
            });
            demo[stateKey] = [...existing, ...structuredClone(additions)];
            completed.push(`${backupKey}:+${additions.length}`);
          }
        } catch (err) {
          failed.push({ collection: backupKey, error: err.message });
        }
      }
      try {
        const incomingViews = Array.isArray(incoming.savedViews) ? incoming.savedViews : [];
        if (mode === 'replace') {
          saveSavedViewsLocal(incomingViews);
          demo.savedViews = structuredClone(incomingViews);
        } else {
          const existingViews = loadSavedViewsLocal();
          const seen = new Set(existingViews.map((view) => String(view.id || view.name)));
          const merged = [...existingViews, ...incomingViews.filter((view) => !seen.has(String(view.id || view.name)))];
          saveSavedViewsLocal(merged);
          demo.savedViews = merged;
        }
        completed.push('savedViews');
      } catch (err) {
        failed.push({ collection: 'savedViews', error: err.message });
      }
      try {
        const settings = incoming.settings || {};
        if (settings.defaultTripTag !== undefined) demo.defaultTripTag = normalizeTagsString(settings.defaultTripTag || '');
        if (settings.taxReserve !== undefined) demo.taxReserve = normalizeTaxReserveConfig(settings.taxReserve);
        if (settings.balanceSheetConfig && typeof settings.balanceSheetConfig === 'object') {
          demo.balanceSheetConfig = normalizeBalanceSheetConfig(settings.balanceSheetConfig);
        }
        if (settings.monthCloseChecks) {
          demo.monthCloseChecks = mode === 'replace'
            ? structuredClone(settings.monthCloseChecks)
            : { ...(demo.monthCloseChecks || {}), ...settings.monthCloseChecks };
        }
        if (settings.notifications) {
          demo.notifications = {
            ...getDefaultNotificationSettings(),
            ...(demo.notifications || {}),
            enabled: Boolean(settings.notifications.enabled),
            scope: settings.notifications.scope === 'review_only' ? 'review_only' : 'all',
            skipTransfers: settings.notifications.skipTransfers !== false,
            budgetAlertEnabled: Boolean(settings.notifications.budgetAlertEnabled),
            statementReminderEnabled: Boolean(settings.notifications.statementReminderEnabled)
          };
        }
        completed.push('settings');
      } catch (err) {
        failed.push({ collection: 'settings', error: err.message });
      }
      demo.transactions = (demo.transactions || []).map(normalizeDemoTx);
      recordDemoAuditPairs(demo, [{
        before: { id: 'backup', merchant: '還原前', amount_hkd: current.transactions.length },
        after: { id: 'backup', merchant: mode === 'replace' ? '取代還原' : '合併還原', amount_hkd: demo.transactions.length }
      }], { action: mode === 'replace' ? 'restore_replace' : 'restore_merge', label: '還原紀錄' });
      saveDemoState(demo);
      return { ok: true, partial: failed.length > 0, mode, preview, completed, failed };
    }
    return await callGasApi('applyRestore', { backup, ...options, mode });
  },

  async previewImport(payload = {}) {
    const cfg = getStoredConfig();
    let records = Array.isArray(payload.records) ? payload.records : [];
    let headers = Array.isArray(payload.headers) ? payload.headers : [];
    if (payload.csvText) {
      const parsed = parseCsvText(payload.csvText);
      headers = parsed.headers;
      records = parsed.rows;
    }
    const mapping = payload.mapping || detectCsvMapping(headers);
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      return {
        ok: true,
        headers,
        mapping,
        preview: planCsvImport(records, mapping, demo.transactions || [], payload)
      };
    }
    return await callGasApi('previewImport', { ...payload, records, headers, mapping });
  },

  async applyImport(payload = {}) {
    const cfg = getStoredConfig();
    let records = Array.isArray(payload.records) ? payload.records : [];
    let headers = Array.isArray(payload.headers) ? payload.headers : [];
    if (payload.csvText) {
      const parsed = parseCsvText(payload.csvText);
      headers = parsed.headers;
      records = parsed.rows;
    }
    const mapping = payload.mapping || detectCsvMapping(headers);
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const preview = planCsvImport(records, mapping, demo.transactions || [], payload);
      const created = [];
      const pairs = [];
      for (const row of preview.rows.filter((item) => item.action === 'create')) {
        const tx = normalizeDemoTx({
          ...row.transaction,
          id: row.transaction.id || demoId('demo_import'),
          created_at: demoNowIso(),
          updated_at: demoNowIso(),
          row_version: 1
        });
        demo.transactions.unshift(tx);
        created.push(tx);
        pairs.push({ before: {}, after: tx });
      }
      const audit = recordDemoAuditPairs(demo, pairs, {
        action: 'import_transactions',
        label: '復原整批匯入'
      });
      saveDemoState(demo);
      return {
        ok: true,
        createdCount: created.length,
        skippedCount: preview.summary.skip,
        invalidCount: preview.summary.invalid,
        transactions: created,
        preview,
        undo: audit.undo,
        actionGroupId: audit.actionGroupId
      };
    }
    const res = await callGasApi('applyImport', { ...payload, records, headers, mapping });
    if (res && Array.isArray(res.transactions)) res.transactions = res.transactions.map(normalizeTransactionDateTime);
    return res;
  },

  async listStatements(referenceDate = '') {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const ref = referenceDate || formatHktDate(new Date());
      const statements = generateStatementCycles(demo.accounts || [], demo.statements || [], demo.transactions || [], ref)
        .map((statement) => {
          const summary = computeStatementSummary(statement, demo.transactions || [], demo.accounts || [], ref);
          return {
            ...statement,
            recorded_total_hkd: summary.recordedTotalHkd,
            difference_hkd: summary.differenceHkd === null ? '' : summary.differenceHkd,
            status: summary.status,
            summary
          };
        });
      return { ok: true, statements, referenceDate: ref };
    }
    return await callGasApi('listStatements', { referenceDate });
  },

  async saveStatement(statement, options = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const incoming = { ...statement };
      if (!incoming.id) {
        incoming.id = `stmt_${String(incoming.account_id).replace(/[^a-zA-Z0-9_-]/g, '_')}_${String(incoming.cycle_end_date).replace(/-/g, '')}`;
      }
      if (incoming.paid_tx_id) {
        const paidTx = (demo.transactions || []).find((tx) => tx.id === incoming.paid_tx_id && !isDeletedTransaction(tx));
        if (!paidTx) throw new Error('找不到還款交易');
        if (paidTx.type !== 'transfer') throw new Error('還款連結必須是內部轉帳／還款交易，避免重複計入消費');
      }
      const summary = computeStatementSummary(incoming, demo.transactions || [], demo.accounts || []);
      incoming.recorded_total_hkd = summary.recordedTotalHkd;
      incoming.difference_hkd = summary.differenceHkd === null ? '' : summary.differenceHkd;
      if (options.markPaid) {
        incoming.status = 'paid';
        incoming.paid_at = incoming.paid_at || demoNowIso();
      } else if (options.markReconciled) {
        incoming.status = 'reconciled';
        incoming.reconciled_at = incoming.reconciled_at || demoNowIso();
      } else {
        incoming.status = summary.status;
        if (incoming.status === 'reconciled' && !incoming.reconciled_at) incoming.reconciled_at = demoNowIso();
      }
      const existing = (demo.statements || []).find((item) => item.id === incoming.id) || null;
      incoming.created_at = existing?.created_at || incoming.created_at || demoNowIso();
      incoming.updated_at = demoNowIso();
      demo.statements = [...(demo.statements || []).filter((item) => item.id !== incoming.id), incoming];
      recordDemoAuditPairs(demo, [{
        before: { id: incoming.id, merchant: existing?.status || '', amount_hkd: existing?.statement_total_hkd || 0 },
        after: { id: incoming.id, merchant: incoming.status, amount_hkd: incoming.statement_total_hkd || 0 }
      }], { action: 'save_statement', label: '結單紀錄' });
      saveDemoState(demo);
      const listed = await this.listStatements();
      return { ok: true, statement: { ...incoming, summary }, statements: listed.statements };
    }
    return await callGasApi('saveStatement', { statement, ...options });
  },

  async createStatementAdjustment(statementId, reason) {
    const cfg = getStoredConfig();
    if (!String(reason || '').trim()) throw new Error('請填寫對帳調整原因');
    if (cfg.mode !== 'live') {
      const listed = await this.listStatements();
      const statement = listed.statements.find((item) => item.id === statementId);
      if (!statement) throw new Error('找不到結單');
      const diff = statement.summary?.differenceHkd;
      if (diff === null || diff === undefined || Math.abs(diff) <= 0.01) throw new Error('結單差額為零，無需調整');
      const demo = loadDemoState();
      const account = (demo.accounts || []).find((acc) => String(acc.id || acc.name) === String(statement.account_id));
      const tx = await this.addTransaction({
        date: statement.cycle_end_date,
        timestamp: `${statement.cycle_end_date}T12:00:00+08:00`,
        source: 'statement_adjustment',
        type: diff > 0 ? 'expense' : 'refund',
        merchant: `${account?.name || '信用卡'} 對帳調整`,
        merchant_raw: `Statement adjustment ${statement.id}`,
        category: '其他',
        amount_orig: Math.abs(diff),
        amount_hkd: Math.abs(diff),
        currency: 'HKD',
        payment_method: account?.name || '信用卡',
        status: 'verified',
        note: `[對帳調整] ${reason} · 結單 ${statement.id}`,
        source_ref: `statement-adjustment:${statement.id}:${Date.now()}`,
        classification_source: 'manual',
        classification_confidence: 1,
        classification_reason: '用戶確認結單對帳調整'
      });
      const refreshed = await this.listStatements();
      return { ok: true, transaction: tx, statements: refreshed.statements };
    }
    const res = await callGasApi('createStatementAdjustment', { statementId, reason });
    if (res.transaction) res.transaction = normalizeTransactionDateTime(res.transaction);
    return res;
  },

  async mergeTransactions(primaryId, secondaryId, options = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const primaryIdx = demo.transactions.findIndex((tx) => tx.id === primaryId && !isDeletedTransaction(tx));
      const secondaryIdx = demo.transactions.findIndex((tx) => tx.id === secondaryId && !isDeletedTransaction(tx));
      if (primaryIdx === -1 || secondaryIdx === -1 || primaryId === secondaryId) throw new Error('請選擇兩筆不同帳目合併');
      const primaryBefore = normalizeDemoTx(demo.transactions[primaryIdx]);
      const secondaryBefore = normalizeDemoTx(demo.transactions[secondaryIdx]);
      if (Math.abs(Number(primaryBefore.amount_hkd) - Number(secondaryBefore.amount_hkd)) > 0.01 && !options.confirmAmountMismatch) {
        throw new Error('兩筆金額不同，合併前必須明確確認；系統不會自動改金額');
      }
      const primaryAfter = touchDemoTx(primaryBefore, {
        ...primaryBefore,
        merchant_raw: primaryBefore.merchant_raw || secondaryBefore.merchant_raw,
        source_ref: primaryBefore.source_ref || secondaryBefore.source_ref,
        payment_method: primaryBefore.payment_method || secondaryBefore.payment_method,
        note: primaryBefore.note?.includes(`已手動合併帳目 ${secondaryId}`)
          ? primaryBefore.note
          : [primaryBefore.note, `已手動合併帳目 ${secondaryId}`].filter(Boolean).join(' · ')
      });
      const secondaryAfter = touchDemoTx(secondaryBefore, {
        ...secondaryBefore,
        deleted_at: demoNowIso(),
        deleted_by: 'manual_merge',
        merged_into_id: primaryId
      });
      demo.transactions[primaryIdx] = primaryAfter;
      demo.transactions[secondaryIdx] = secondaryAfter;
      const audit = recordDemoAuditPairs(demo, [
        { before: primaryBefore, after: primaryAfter },
        { before: secondaryBefore, after: secondaryAfter }
      ], { action: 'merge_transactions', label: '拆開合併' });
      saveDemoState(demo);
      return { ok: true, primary: primaryAfter, secondary: secondaryAfter, undo: audit.undo, actionGroupId: audit.actionGroupId };
    }
    const res = await callGasApi('mergeTransactions', { primaryId, secondaryId, ...options });
    if (res.primary) res.primary = normalizeTransactionDateTime(res.primary);
    if (res.secondary) res.secondary = normalizeTransactionDateTime(res.secondary);
    return res;
  },

  async unmergeTransaction(secondaryId) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const entry = [...(demo.auditLog || [])].reverse().find((item) =>
        item.action === 'merge_transactions' && item.entity_id === secondaryId && !item.reverted_at
      );
      if (!entry) throw new Error('找不到可拆開的合併紀錄');
      const result = await this.revertActionGroup(entry.action_group_id);
      return { ...result, unmerged: true };
    }
    const res = await callGasApi('unmergeTransaction', { secondaryId });
    if (Array.isArray(res.transactions)) res.transactions = res.transactions.map(normalizeTransactionDateTime);
    return res;
  },

  async linkRefund(refundId, originalId = '') {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const refundIdx = demo.transactions.findIndex((tx) => tx.id === refundId);
      if (refundIdx === -1) throw new Error('找不到退款帳目');
      const refundBefore = normalizeDemoTx(demo.transactions[refundIdx]);
      if (refundBefore.type !== 'refund') throw new Error('只有退款交易可以連結原消費');
      let original = null;
      if (originalId) {
        original = demo.transactions.find((tx) => tx.id === originalId) || null;
        if (!original) throw new Error('找不到原消費帳目');
        if (original.type !== 'expense') throw new Error('退款只能連結支出交易');
        const summary = refundSummaryForTransaction(original, demo.transactions.filter((tx) => tx.id !== refundId));
        if (Math.abs(Number(refundBefore.amount_hkd) || 0) > summary.remainingHkd + 0.01) {
          throw new Error(`退款金額超過原消費剩餘可退金額 HK$${summary.remainingHkd.toFixed(2)}`);
        }
      }
      const refundAfter = touchDemoTx(refundBefore, { ...refundBefore, refund_of_tx_id: originalId || '' });
      demo.transactions[refundIdx] = refundAfter;
      const audit = recordDemoAuditPairs(demo, [{ before: refundBefore, after: refundAfter }], {
        action: originalId ? 'link_refund' : 'unlink_refund',
        label: originalId ? '復原退款連結' : '復原解除退款連結'
      });
      saveDemoState(demo);
      return {
        ok: true,
        transaction: refundAfter,
        original,
        refundSummary: original ? refundSummaryForTransaction(original, demo.transactions) : null,
        undo: audit.undo,
        actionGroupId: audit.actionGroupId
      };
    }
    const res = await callGasApi('linkRefund', { refundId, originalId });
    if (res.transaction) res.transaction = normalizeTransactionDateTime(res.transaction);
    if (res.original) res.original = normalizeTransactionDateTime(res.original);
    return res;
  },

  async saveSavedViews(savedViews) {
    const clean = saveSavedViewsLocal(savedViews || []);
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      demo.savedViews = clean;
      saveDemoState(demo);
      return { ok: true, savedViews: clean };
    }
    try {
      const res = await callGasApi('saveSavedViews', { savedViews: clean });
      return { ok: true, savedViews: saveSavedViewsLocal(res.savedViews || clean) };
    } catch (err) {
      if (isOfflineError(err)) return { ok: true, savedViews: clean, localOnly: true };
      throw err;
    }
  },

  async saveMonthCloseCheck(yearMonth, itemId, done) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      demo.monthCloseChecks = { ...(demo.monthCloseChecks || {}) };
      const key = `${yearMonth}:${itemId}`;
      if (done) demo.monthCloseChecks[key] = { done: true, completed_at: demoNowIso() };
      else delete demo.monthCloseChecks[key];
      saveDemoState(demo);
      return { ok: true, monthCloseChecks: demo.monthCloseChecks };
    }
    return await callGasApi('saveMonthCloseCheck', { yearMonth, itemId, done });
  },

  async saveNetWorthSnapshot(payload = {}) {
    const cfg = getStoredConfig();
    const targetYm = String(payload.ym || formatHktDate(new Date()).slice(0, 7)).slice(0, 7);
    const targetDate = String(payload.date || formatHktDate(new Date())).slice(0, 10);
    const defaultFx = getDefaultFxRates();
    const normalizeEntry = (entry, idx) => {
      const kind = normalizeBalanceSheetKind(entry?.kind);
      const currency = String(entry?.currency || 'HKD').trim().toUpperCase() || 'HKD';
      let fxRate = Number(entry?.fx_rate) > 0
        ? Number(entry.fx_rate)
        : (currency === 'HKD' ? 1 : (defaultFx[currency] || 1));
      const hasBal = entry?.balance_hkd !== undefined && entry?.balance_hkd !== '' && !Number.isNaN(Number(entry.balance_hkd));
      const hasOrig = entry?.amount_orig !== undefined && entry?.amount_orig !== '' && !Number.isNaN(Number(entry.amount_orig));
      let bal = hasBal ? Math.max(0, Math.round(Number(entry.balance_hkd) * 100) / 100) : 0;
      let amountOrig = hasOrig ? Math.max(0, Math.round(Number(entry.amount_orig) * 100) / 100) : 0;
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
        id: String(entry?.id || `nw_${targetYm}_${idx + 1}_${Date.now().toString(36)}`).trim(),
        ym: targetYm,
        date: targetDate,
        account_name: String(entry?.account_name || '').trim().slice(0, 80),
        kind,
        currency,
        amount_orig: amountOrig,
        fx_rate: Math.round(fxRate * 10000) / 10000,
        balance_hkd: bal,
        source: String(entry?.source || 'manual').trim().slice(0, 32),
        note: String(entry?.note || '').trim().slice(0, 200),
        updated_at: demoNowIso()
      };
    };
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const existing = Array.isArray(demo.netWorthSnapshots) ? demo.netWorthSnapshots : [];
      if (Array.isArray(payload.entries)) {
        const kept = existing.filter((item) => item.ym !== targetYm);
        const nextEntries = payload.entries
          .filter((entry) => entry && String(entry.account_name || '').trim())
          .map((entry, idx) => normalizeEntry(entry, idx));
        demo.netWorthSnapshots = [...kept, ...nextEntries];
      } else {
        const single = normalizeEntry(payload, 0);
        if (!single.account_name) throw new Error('請填寫帳戶或資產名稱');
        const idx = existing.findIndex((item) => item.id === single.id);
        if (idx !== -1) existing[idx] = single;
        else existing.push(single);
        demo.netWorthSnapshots = existing;
      }
      saveDemoState(demo);
      return { ok: true, netWorthSnapshots: demo.netWorthSnapshots };
    }
    const res = await callGasApi('saveNetWorthSnapshot', payload);
    const nextList = Array.isArray(res.netWorthSnapshots) ? res.netWorthSnapshots : [];
    patchLiveCache((cache) => { cache.netWorthSnapshots = nextList; });
    return { ok: true, netWorthSnapshots: nextList };
  },

  async saveBalanceSheetConfig(payload = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const nextCfg = normalizeBalanceSheetConfig(payload.balanceSheetConfig || payload.config || payload);
      demo.balanceSheetConfig = nextCfg;
      if (payload.ibkrSheetId !== undefined || payload.sheetUrl !== undefined || payload.sheetId !== undefined) {
        const raw = payload.ibkrSheetId !== undefined ? payload.ibkrSheetId : (payload.sheetUrl !== undefined ? payload.sheetUrl : payload.sheetId);
        const rawStr = String(raw || '').trim();
        if (!rawStr) {
          demo.ibkrSheetId = '';
          demo.ibkrPortfolio = null;
        } else if (rawStr === 'demo-ibkr-sheet') {
          demo.ibkrSheetId = 'demo-ibkr-sheet';
        } else {
          const extracted = extractGoogleSheetId(rawStr);
          if (!extracted) throw new Error('Google Sheet 連結或 ID 格式無效');
          demo.ibkrSheetId = extracted;
        }
      }
      saveDemoState(demo);
      return {
        ok: true,
        balanceSheetConfig: demo.balanceSheetConfig,
        ibkrSheetId: demo.ibkrSheetId || '',
        ibkrPortfolio: demo.ibkrPortfolio || null
      };
    }
    const res = await callGasApi('saveBalanceSheetConfig', payload);
    patchLiveCache((cache) => {
      cache.balanceSheetConfig = normalizeBalanceSheetConfig(res.balanceSheetConfig);
      if (res.ibkrSheetId !== undefined) cache.ibkrSheetId = String(res.ibkrSheetId || '');
      if (res.ibkrPortfolio !== undefined) cache.ibkrPortfolio = res.ibkrPortfolio || null;
    });
    return res;
  },

  async recordLoanRepayment(payload = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const bsCfg = normalizeBalanceSheetConfig(demo.balanceSheetConfig);
      const loans = Array.isArray(bsCfg.loans) ? bsCfg.loans : [];
      const loanId = String(payload.loanId || '').trim();
      const loanIdx = loans.findIndex((item) => item.id === loanId);
      if (loanIdx === -1) throw new Error('找不到指定的按揭／貸款檔案');
      const loan = loans[loanIdx];

      const hktToday = formatHktDate(new Date());
      const ym = normalizeRecurringYearMonth(payload.ym || hktToday.slice(0, 7)) || hktToday.slice(0, 7);
      const payDate = String(payload.date || recurringOccurrenceDate(ym, loan.repaymentDay)).slice(0, 10);
      const ratePct = payload.annualRatePct !== undefined && payload.annualRatePct !== ''
        ? Math.max(0, Number(payload.annualRatePct) || 0)
        : loan.annualRatePct;
      const paymentHkd = payload.monthlyPaymentHkd !== undefined && payload.monthlyPaymentHkd !== ''
        ? Math.max(0, Number(payload.monthlyPaymentHkd) || 0)
        : loan.monthlyPaymentHkd;

      const sourceRef = loanRepaymentRef(loan.id, ym);
      const clientMutationId = String(payload.client_mutation_id || sourceRef);
      const existing = (demo.transactions || []).find((tx) =>
        String(tx.source_ref || '') === sourceRef || String(tx.client_mutation_id || '') === clientMutationId
      );
      if (existing && !payload.force) {
        return {
          ok: true,
          idempotent: true,
          transaction: normalizeDemoTx(existing),
          balanceSheetConfig: bsCfg,
          netWorthSnapshots: demo.netWorthSnapshots || []
        };
      }

      const split = computeLoanInstallmentSplit(loan.remainingPrincipalHkd, ratePct, paymentHkd);
      if (split.totalPaymentHkd <= 0) {
        throw new Error('貸款餘額或每月供款為 0，無需入帳');
      }

      const prevLoan = {
        remainingPrincipalHkd: loan.remainingPrincipalHkd,
        annualRatePct: loan.annualRatePct,
        monthlyPaymentHkd: loan.monthlyPaymentHkd,
        lastRunYm: loan.lastRunYm
      };
      const prevSnapshots = structuredClone(demo.netWorthSnapshots || []);
      const nowIso = demoNowIso();

      const updatedLoan = {
        ...loan,
        remainingPrincipalHkd: split.remainingAfterHkd,
        annualRatePct: split.ratePct,
        monthlyPaymentHkd: paymentHkd,
        lastRunYm: maxRecurringYearMonth(loan.lastRunYm, ym),
        updatedAt: nowIso
      };
      const nextLoans = loans.slice();
      nextLoans[loanIdx] = updatedLoan;
      const nextCfg = normalizeBalanceSheetConfig({ ...bsCfg, loans: nextLoans });

      const accName = String(loan.accountName || loan.name).trim();
      const hasTargetYm = prevSnapshots.some((item) => item && item.ym === ym);
      let baseSnaps = structuredClone(prevSnapshots);
      if (!hasTargetYm && prevSnapshots.length > 0) {
        const series = computeNetWorthSeries(prevSnapshots, demo.fxRates);
        const latestYm = series.latest ? series.latest.ym : '';
        if (latestYm) {
          const cloned = prevSnapshots
            .filter((item) => item && item.ym === latestYm)
            .map((item, idx) => ({
              ...item,
              id: `nw_${ym}_clone_${idx}_${Math.random().toString(36).slice(2, 6)}`,
              ym,
              date: payDate,
              updated_at: nowIso
            }));
          baseSnaps = baseSnaps.concat(cloned);
        }
      }
      let snapUpdated = false;
      const nextSnapshots = baseSnaps.map((item) => {
        if (item && item.ym === ym && normalizeBalanceSheetKind(item.kind) === 'loan' && String(item.account_name || '').trim() === accName) {
          snapUpdated = true;
          return {
            ...item,
            date: payDate,
            currency: 'HKD',
            fx_rate: 1,
            amount_orig: split.remainingAfterHkd,
            balance_hkd: split.remainingAfterHkd,
            updated_at: nowIso
          };
        }
        return item;
      });
      if (!snapUpdated && accName) {
        nextSnapshots.push({
          id: `nw_${ym}_loan_${Math.random().toString(36).slice(2, 7)}`,
          ym,
          date: payDate,
          account_name: accName,
          kind: 'loan',
          currency: 'HKD',
          amount_orig: split.remainingAfterHkd,
          fx_rate: 1,
          balance_hkd: split.remainingAfterHkd,
          source: 'loan_schedule',
          note: '按揭／貸款餘額自動更新',
          updated_at: nowIso
        });
      }

      const splitPayload = {
        loan_id: loan.id,
        loan_name: loan.name,
        principal_hkd: split.principalHkd,
        interest_hkd: split.interestHkd,
        rate_pct: split.ratePct,
        remaining_after_hkd: split.remainingAfterHkd,
        total_payment_hkd: split.totalPaymentHkd
      };
      const noteText = String(payload.note || '').trim() || `本金 HK$${split.principalHkd.toLocaleString()} · 利息 HK$${split.interestHkd.toLocaleString()}（年利率 ${split.ratePct}%）`;
      const tx = normalizeDemoTx({
        id: demoId('demo_loan'),
        timestamp: `${payDate}T08:00:00+08:00`,
        date: payDate,
        source: payload.source || 'loan',
        type: 'expense',
        merchant: `${loan.name} 供款`,
        merchant_raw: `${loan.name} 供款`,
        category: loan.category || '居住水電',
        amount_orig: split.totalPaymentHkd,
        currency: 'HKD',
        fx_rate: 1,
        amount_hkd: split.totalPaymentHkd,
        my_share_hkd: split.interestHkd,
        recovered_hkd: 0,
        split_expected_hkd: 0,
        split_with: '',
        payment_method: loan.paymentAccount || '銀行自動轉帳',
        status: 'verified',
        note: noteText,
        source_ref: payload.force ? `${sourceRef}:${Date.now()}` : sourceRef,
        client_mutation_id: payload.force ? `${clientMutationId}:${Date.now()}` : clientMutationId,
        classification_source: 'loan_schedule',
        classification_confidence: 1,
        classification_reason: '按揭／貸款本息自動分拆',
        loan_split_json: formatLoanSplitJson(splitPayload),
        created_at: nowIso,
        updated_at: nowIso
      });

      demo.transactions.unshift(tx);
      demo.balanceSheetConfig = nextCfg;
      demo.netWorthSnapshots = nextSnapshots;
      const audit = recordDemoAuditPairs(demo, [{ before: {}, after: tx }], {
        actor: 'user',
        action: 'record_loan_repayment',
        label: '撤銷貸款供款',
        details: {
          message: `記錄貸款供款：${loan.name}（本金 HK$${split.principalHkd}、利息 HK$${split.interestHkd}）`,
          loanRevert: {
            loanId: loan.id,
            prevLoan,
            prevSnapshots
          }
        }
      });
      saveDemoState(demo);
      return {
        ok: true,
        idempotent: false,
        transaction: tx,
        balanceSheetConfig: nextCfg,
        netWorthSnapshots: nextSnapshots,
        actionGroupId: audit.actionGroupId,
        undo: audit.undo
      };
    }

    const res = await callGasApi('recordLoanRepayment', payload);
    if (res && res.transaction) res.transaction = normalizeTransactionDateTime(res.transaction);
    patchLiveCache((cache) => {
      if (res.balanceSheetConfig) cache.balanceSheetConfig = normalizeBalanceSheetConfig(res.balanceSheetConfig);
      if (Array.isArray(res.netWorthSnapshots)) cache.netWorthSnapshots = res.netWorthSnapshots;
    });
    return res;
  },

  async syncIbkrPortfolio(payload = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const demo = loadDemoState();
      const raw = payload.sheetId || payload.sheetUrl || payload.ibkrSheetId || demo.ibkrSheetId || 'demo-ibkr-sheet';
      const rawStr = String(raw || '').trim();
      if (!rawStr) throw new Error('請先填寫 IBKR Google Sheet 連結或 ID');
      if (rawStr !== 'demo-ibkr-sheet') {
        const extracted = extractGoogleSheetId(rawStr);
        if (!extracted) throw new Error('Google Sheet 連結或 ID 格式無效');
        demo.ibkrSheetId = extracted;
      } else {
        demo.ibkrSheetId = 'demo-ibkr-sheet';
      }
      if (!demo.ibkrPortfolio) {
        demo.ibkrPortfolio = buildDemoLedger(new Date()).ibkrPortfolio;
      }
      demo.ibkrPortfolio = {
        ...demo.ibkrPortfolio,
        syncedAt: demoNowIso()
      };
      saveDemoState(demo);
      return { ok: true, ibkrPortfolio: demo.ibkrPortfolio, ibkrSheetId: demo.ibkrSheetId };
    }
    const res = await callGasApi('syncIbkrPortfolio', payload);
    patchLiveCache((cache) => {
      cache.ibkrPortfolio = res.ibkrPortfolio || null;
      if (res.ibkrSheetId !== undefined) cache.ibkrSheetId = String(res.ibkrSheetId || '');
    });
    return res;
  },

  getOutbox() {
    return loadOutbox();
  },

  async flushOutbox(options = {}) {
    return flushOutboxInternal(options);
  },

  async resolveOutboxConflict(mutationId, keepLocal = true) {
    const items = loadOutbox();
    const item = items.find((entry) => entry.client_mutation_id === mutationId);
    if (!item) throw new Error('找不到離線操作');
    if (!keepLocal) {
      saveOutbox(items.filter((entry) => entry.client_mutation_id !== mutationId));
      return { ok: true, discarded: true, outbox: loadOutbox() };
    }
    item.status = 'pending';
    item.force = true;
    item.error = '';
    if (item.payload) item.payload.expectedRowVersion = '';
    saveOutbox(items);
    return flushOutboxInternal({ forceMutationId: mutationId });
  },

  async parseReceiptImage({ imageBase64, mimeType = 'image/jpeg' } = {}) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live' || !cfg.gasUrl) {
      try {
        const state = loadDemoState();
        recordDemoAutomationEvent(state, {
          source: 'receipt_ocr',
          event_type: 'failed',
          status: 'failed',
          error_code: 'Demo 模式未啟用收據 OCR',
          details: { stage: 'demo_receipt_ocr_unavailable' }
        });
        saveDemoState(state);
      } catch (_) {}
      throw new Error('收據 OCR 僅支援 Live Google Sheets 模式（需設定 GEMINI_API_KEY）');
    }
    const res = await callGasApi(
      'parseReceiptImage',
      { imageBase64, mimeType },
      { timeoutMs: 25000 }
    );
    return res.draft;
  }
};

