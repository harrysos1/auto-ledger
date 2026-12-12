import { CURRENCIES, formatHktDate, normalizeTransactionDateTime, setRuntimeCategories } from './config.js';
import { DEFAULT_ACCOUNTS, DEFAULT_CATEGORIES, buildDemoLedger } from './demo-data.js';
import {
  activeTransactions,
  buildAuditDiff,
  calculateNetShare,
  computeAutomationHealth,
  convertToHkd,
  isDeletedTransaction,
  isTrashPurgeEligible,
  normalizeYearMonth
} from './parser-core.js';
import {
  formatLinkedAllocations,
  isGenericPlaceholderMerchant,
  normalizeTagsString,
  normalizeTaxReserveConfig,
  parseLinkedAllocations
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
  LIVE_CACHE: 'auto_ledger_live_cache_v1'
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

  if (merged.type === 'transfer') merged.category = '內部轉帳';
  else if (merged.type === 'income') merged.category = '收入';
  else if (merged.type === 'investment') merged.category = '投資儲蓄';

  const nextAmountHkd = Number(merged.amount_hkd) || 0;
  const nextRecovered = Math.min(nextAmountHkd, Math.max(0, Number(merged.recovered_hkd) || 0));
  merged.recovered_hkd = nextRecovered;
  merged.my_share_hkd = calculateNetShare(nextAmountHkd, nextRecovered);
  merged.split_with = String(merged.split_with || '').trim();
  merged.linked_tx_id = String(merged.linked_tx_id || '').trim();
  merged.tags = normalizeTagsString(merged.tags || '');
  merged.split_expected_hkd = Math.round(Math.max(0, Number(merged.split_expected_hkd) || 0) * 100) / 100;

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

function recordDemoAuditPairs(state, pairs, { actor = 'user', action = 'update_transaction', label = '復原修改' } = {}) {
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
      details_json: '{}'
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
      const state = {
        transactions: (data.transactions || []).map(normalizeTransactionDateTime),
        rules: data.rules || [],
        budgets: data.budgets || [],
        recurring: (data.recurring || []).map(normalizeRecurringItem),
        accounts: Array.isArray(data.accounts) && data.accounts.length ? data.accounts : structuredClone(DEFAULT_ACCOUNTS),
        categories: Array.isArray(data.categories) && data.categories.length ? data.categories : structuredClone(DEFAULT_CATEGORIES),
        defaultTripTag: String(data.defaultTripTag || ''),
        taxReserve: normalizeTaxReserveConfig(data.taxReserve),
        fxRates: { ...getDefaultFxRates(), ...(data.fxRates || {}) },
        notifications: { ...getDefaultNotificationSettings(), ...(data.notifications || {}) },
        capabilities: data.capabilities || { hasGemini: false },
        loadedSince: data.loadedSince || since || '',
        hasOlderTransactions: Boolean(data.hasOlderTransactions),
        totalTransactionCount: data.totalTransactionCount ?? (data.transactions || []).length,
        trashCount: Number(data.trashCount) || 0,
        automationHealth: data.automationHealth || null,
        lastSync: data.lastSync || ''
      };
      localStorage.setItem(STORAGE_KEYS.LIVE_CACHE, JSON.stringify(state));
      return { ...state, mode: 'live' };
    } catch (err) {
      // Fallback to cached live data if momentarily offline
      const cached = localStorage.getItem(STORAGE_KEYS.LIVE_CACHE);
      if (cached) {
        const parsed = JSON.parse(cached);
        return {
          ...parsed,
          transactions: (parsed.transactions || []).map(normalizeTransactionDateTime),
          recurring: (parsed.recurring || []).map(normalizeRecurringItem),
          accounts: Array.isArray(parsed.accounts) && parsed.accounts.length ? parsed.accounts : structuredClone(DEFAULT_ACCOUNTS),
          categories: Array.isArray(parsed.categories) && parsed.categories.length ? parsed.categories : structuredClone(DEFAULT_CATEGORIES),
          defaultTripTag: String(parsed.defaultTripTag || ''),
          taxReserve: normalizeTaxReserveConfig(parsed.taxReserve),
          fxRates: { ...getDefaultFxRates(), ...(parsed.fxRates || {}) },
          notifications: { ...getDefaultNotificationSettings(), ...(parsed.notifications || {}) },
          capabilities: parsed.capabilities || { hasGemini: false },
          loadedSince: parsed.loadedSince || '',
          hasOlderTransactions: Boolean(parsed.hasOlderTransactions),
          totalTransactionCount: parsed.totalTransactionCount ?? (parsed.transactions || []).length,
          trashCount: Number(parsed.trashCount) || 0,
          automationHealth: parsed.automationHealth || null,
          lastSync: parsed.lastSync || '',
          mode: 'live',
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
      const { amount_hkd, fx_rate } = convertToHkd(txPayload.amount_orig, txPayload.currency || 'HKD', fxRates);
      const recovered = Math.min(amount_hkd, Math.max(0, Number(txPayload.recovered_hkd) || 0));
      const splitExpected = Math.round(Math.max(0, Number(txPayload.split_expected_hkd) || 0) * 100) / 100;
      const newTx = {
        id: `demo_${Date.now()}`,
        date: formatHktDate(txPayload.date || new Date()),
        timestamp: txPayload.timestamp || new Date().toISOString(),
        source: txPayload.source || 'manual',
        type: txPayload.type || 'expense',
        merchant: txPayload.merchant || '手動記帳',
        merchant_raw: txPayload.merchant || '',
        category: txPayload.type === 'income' ? '收入' : (txPayload.type === 'transfer' ? '內部轉帳' : (txPayload.type === 'investment' ? '投資儲蓄' : (txPayload.category || '其他'))),
        amount_orig: Number(txPayload.amount_orig) || 0,
        currency: txPayload.currency || 'HKD',
        fx_rate,
        amount_hkd,
        recovered_hkd: recovered,
        my_share_hkd: calculateNetShare(amount_hkd, recovered),
        payment_method: txPayload.payment_method || '手動補記',
        status: 'verified',
        note: txPayload.note || '',
        split_with: String(txPayload.split_with || '').trim(),
        linked_tx_id: String(txPayload.linked_tx_id || '').trim(),
        tags: normalizeTagsString(txPayload.tags || ''),
        split_expected_hkd: splitExpected,
        deleted_at: '',
        deleted_by: '',
        classification_source: txPayload.classification_source || (txPayload.source === 'recurring' ? 'recurring' : (txPayload.source === 'import' ? 'import' : 'manual')),
        classification_confidence: txPayload.classification_confidence ?? 1,
        classification_reason: txPayload.classification_reason || (txPayload.source === 'recurring' ? '每月固定排程自動入帳' : '用戶手動分類'),
        created_at: demoNowIso(),
        updated_at: demoNowIso(),
        row_version: 1,
        merged_into_id: '',
        refund_of_tx_id: txPayload.refund_of_tx_id || '',
        category_allocations_json: txPayload.category_allocations_json || '',
        attachment_refs_json: txPayload.attachment_refs_json || '',
        client_mutation_id: txPayload.client_mutation_id || ''
      };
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
    const res = await callGasApi('addTransaction', txPayload);
    return normalizeTransactionDateTime(res.transaction);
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
    const res = await callGasApi('updateTransaction', {
      id,
      updates,
      learnRule: learn,
      auditAction: (learnRule && learnRule.auditAction) || 'update_transaction',
      undoLabel: (learnRule && learnRule.undoLabel) || '復原修改'
    });
    if (res && res.transaction) res.transaction = normalizeTransactionDateTime(res.transaction);
    return res;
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

  async deleteTransaction(id) {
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
    const res = await callGasApi('deleteTransaction', { id });
    if (res && Array.isArray(res.transactions)) res.transactions = res.transactions.map(normalizeTransactionDateTime);
    return res;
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
        const restoredRaw = entry.action === 'create_transaction' && !Object.keys(before).length
          ? { ...current, deleted_at: demoNowIso(), deleted_by: 'undo_create' }
          : { ...current, ...before };
        const restored = touchDemoTx(current, restoredRaw);
        state.transactions[idx] = restored;
        pairs.push({ before: current, after: restored });
        transactions.push(restored);
      }
      const revertedAt = demoNowIso();
      for (const entry of entries) entry.reverted_at = revertedAt;
      const audit = recordDemoAuditPairs(state, pairs, {
        action: 'revert_action_group',
        label: '再次套用'
      });
      saveDemoState(state);
      return { ok: true, revertedCount: entries.length, transactions, undo: audit.undo, actionGroupId: audit.actionGroupId };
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
      state.recurring = normalizedList;
      saveDemoState(state);
      return normalizedList;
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
      if (incomingTxId) {
        incomingIdx = state.transactions.findIndex((t) => t.id === incomingTxId && !isDeletedTransaction(t));
        if (incomingIdx === -1) throw new Error('找不到收款入帳紀錄');
        const maxInc = Number(state.transactions[incomingIdx].amount_hkd) || 0;
        if (totalAllocated > maxInc + 0.01) {
          throw new Error(`分配金額合計不可超過該筆收款金額 HK$${maxInc.toFixed(2)}`);
        }
      }

      const updatedTransactions = [];
      const auditPairs = [];
      for (const alloc of allocations) {
        const tIdx = state.transactions.findIndex((t) => t.id === alloc.txId && !isDeletedTransaction(t));
        if (tIdx === -1) throw new Error(`找不到待結算帳目: ${alloc.txId}`);
        const targetBefore = normalizeDemoTx(state.transactions[tIdx]);
        const target = { ...targetBefore };
        const gross = Number(target.amount_hkd) || 0;
        const nextRec = Math.min(gross, Math.round(((Math.max(0, Number(target.recovered_hkd) || 0)) + alloc.amount) * 100) / 100);
        target.recovered_hkd = nextRec;
        target.my_share_hkd = calculateNetShare(gross, nextRec);
        if (incomingTxId) {
          const prevLinks = parseLinkedAllocations(target.linked_tx_id);
          target.linked_tx_id = formatLinkedAllocations([...prevLinks, { txId: incomingTxId, amount: alloc.amount }]);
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
        const prevIncLinks = parseLinkedAllocations(inc.linked_tx_id);
        inc.type = 'transfer';
        inc.category = '內部轉帳';
        inc.status = 'verified';
        inc.linked_tx_id = formatLinkedAllocations([...prevIncLinks, ...allocations]);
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

