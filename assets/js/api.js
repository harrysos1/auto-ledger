import { CURRENCIES, formatHktDate, normalizeTransactionDateTime } from './config.js';
import { buildDemoLedger } from './demo-data.js';
import { calculateNetShare, convertToHkd } from './parser-core.js';

const STORAGE_KEYS = {
  CONFIG: 'auto_ledger_config_v1',
  DEMO_STATE: 'auto_ledger_demo_state_v1',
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

function applyDemoTxUpdates(current, updates, fxRates = null) {
  const merged = { ...current, ...updates };
  merged.status = updates.status !== undefined ? updates.status : 'verified';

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

  const nextAmountHkd = Number(merged.amount_hkd) || 0;
  const nextRecovered = Math.min(nextAmountHkd, Math.max(0, Number(merged.recovered_hkd) || 0));
  merged.recovered_hkd = nextRecovered;
  merged.my_share_hkd = calculateNetShare(nextAmountHkd, nextRecovered);

  if (updates.date && updates.date !== current.date) {
    merged.date = String(updates.date).slice(0, 10);
    const oldTs = String(current.timestamp || '');
    const timeSuffix = oldTs.length > 10 ? oldTs.slice(10) : 'T12:00:00+08:00';
    merged.timestamp = `${merged.date}${timeSuffix}`;
  }
  return merged;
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
      return {
        ...parsed,
        notifications: { ...getDefaultNotificationSettings(), ...(parsed.notifications || {}) }
      };
    }
  } catch (_) {}
  const fresh = {
    ...buildDemoLedger(new Date()),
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
    notifications: getDefaultNotificationSettings()
  };
  saveDemoState(fresh);
  return fresh;
}

/**
 * Apps Script CORS-safe POST (Content-Type: text/plain;charset=utf-8 avoids OPTIONS preflight).
 */
async function callGasApi(action, payload = {}) {
  const cfg = getStoredConfig();
  if (!cfg.gasUrl || !cfg.apiToken) {
    throw new Error('請先於設定頁填入 Apps Script 網址同個人 Token');
  }

  const res = await fetch(cfg.gasUrl.trim(), {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8'
    },
    body: JSON.stringify({
      token: cfg.apiToken.trim(),
      action,
      payload
    })
  });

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
  if (!tx.merchant || !tx.category || tx.type === 'income') return;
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
    return data;
  },

  async bootstrap() {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live' || !cfg.gasUrl) {
      return {
        ...loadDemoState(),
        fxRates: getDefaultFxRates(),
        mode: 'demo'
      };
    }
    try {
      const data = await callGasApi('bootstrap', {});
      const state = {
        transactions: (data.transactions || []).map(normalizeTransactionDateTime),
        rules: data.rules || [],
        budgets: data.budgets || [],
        recurring: data.recurring || [],
        fxRates: { ...getDefaultFxRates(), ...(data.fxRates || {}) },
        notifications: { ...getDefaultNotificationSettings(), ...(data.notifications || {}) },
        lastSync: data.lastSync || new Date().toISOString()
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
          fxRates: { ...getDefaultFxRates(), ...(parsed.fxRates || {}) },
          notifications: { ...getDefaultNotificationSettings(), ...(parsed.notifications || {}) },
          mode: 'live',
          offlineFallback: true,
          error: err.message
        };
      }
      throw err;
    }
  },

  async addTransaction(txPayload, fxRates = null) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const { amount_hkd, fx_rate } = convertToHkd(txPayload.amount_orig, txPayload.currency || 'HKD', fxRates);
      const recovered = Number(txPayload.recovered_hkd) || 0;
      const newTx = {
        id: `demo_${Date.now()}`,
        date: formatHktDate(txPayload.date || new Date()),
        timestamp: txPayload.timestamp || new Date().toISOString(),
        source: txPayload.source || 'manual',
        type: txPayload.type || 'expense',
        merchant: txPayload.merchant || '手動記帳',
        merchant_raw: txPayload.merchant || '',
        category: txPayload.type === 'income' ? '收入' : (txPayload.type === 'transfer' ? '內部轉帳' : (txPayload.category || '其他')),
        amount_orig: Number(txPayload.amount_orig) || 0,
        currency: txPayload.currency || 'HKD',
        fx_rate,
        amount_hkd,
        recovered_hkd: recovered,
        my_share_hkd: calculateNetShare(amount_hkd, recovered),
        payment_method: txPayload.payment_method || '手動補記',
        status: 'verified',
        note: txPayload.note || ''
      };
      state.transactions.unshift(newTx);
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
      const idx = state.transactions.findIndex((t) => t.id === id);
      if (idx === -1) throw new Error('找不到該筆帳目');
      const updated = applyDemoTxUpdates(state.transactions[idx], updates, fxRates);
      state.transactions[idx] = updated;
      if (learnRule) upsertDemoRule(state, updated);
      saveDemoState(state);
      return { transaction: updated, rules: state.rules };
    }
    const res = await callGasApi('updateTransaction', { id, updates, learnRule });
    if (res && res.transaction) res.transaction = normalizeTransactionDateTime(res.transaction);
    return res;
  },

  async batchUpdateTransactions(ids, updates, learnRule = false) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idSet = new Set(ids);
      const updatedList = [];
      for (let i = 0; i < state.transactions.length; i++) {
        if (!idSet.has(state.transactions[i].id)) continue;
        const updated = applyDemoTxUpdates(state.transactions[i], updates);
        state.transactions[i] = updated;
        updatedList.push(updated);
        if (learnRule) upsertDemoRule(state, updated);
      }
      saveDemoState(state);
      return { updatedCount: updatedList.length, transactions: updatedList, rules: state.rules };
    }
    const res = await callGasApi('batchUpdateTransactions', { ids, updates, learnRule });
    if (res && Array.isArray(res.transactions)) {
      res.transactions = res.transactions.map(normalizeTransactionDateTime);
    }
    return res;
  },

  async deleteTransaction(id) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.transactions = state.transactions.filter((t) => t.id !== id);
      saveDemoState(state);
      return true;
    }
    await callGasApi('deleteTransaction', { id });
    return true;
  },

  async batchDeleteTransactions(ids) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idSet = new Set(ids);
      const before = state.transactions.length;
      state.transactions = state.transactions.filter((t) => !idSet.has(t.id));
      saveDemoState(state);
      return { deletedCount: before - state.transactions.length };
    }
    return await callGasApi('batchDeleteTransactions', { ids });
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
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      state.recurring = recurringList;
      saveDemoState(state);
      return recurringList;
    }
    const res = await callGasApi('saveRecurring', { recurring: recurringList });
    return res.recurring;
  },

  async saveRule(rule) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const newRule = { id: rule.id || `rule_${Date.now()}`, hit_count: 1, ...rule };
      state.rules.unshift(newRule);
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
      return { added: 0, merged: 0, message: 'Demo 模式無需同步 Gmail，可於設定切換至 Live 模式。' };
    }
    return await callGasApi('syncGmail', {});
  },

  async generateInsight(yearMonth) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      return null;
    }
    return await callGasApi('generateInsight', { yearMonth });
  }
};

