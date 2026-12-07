import { buildDemoLedger } from './demo-data.js';
import { calculateNetShare, convertToHkd } from './parser-core.js';

const STORAGE_KEYS = {
  CONFIG: 'auto_ledger_config_v1',
  DEMO_STATE: 'auto_ledger_demo_state_v1',
  LIVE_CACHE: 'auto_ledger_live_cache_v1'
};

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
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  const fresh = buildDemoLedger(new Date());
  localStorage.setItem(STORAGE_KEYS.DEMO_STATE, JSON.stringify(fresh));
  return fresh;
}

function saveDemoState(state) {
  localStorage.setItem(STORAGE_KEYS.DEMO_STATE, JSON.stringify(state));
}

export function resetDemoState() {
  const fresh = buildDemoLedger(new Date());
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
      return { ...loadDemoState(), mode: 'demo' };
    }
    try {
      const data = await callGasApi('bootstrap', {});
      const state = {
        transactions: data.transactions || [],
        rules: data.rules || [],
        budgets: data.budgets || [],
        recurring: data.recurring || [],
        lastSync: data.lastSync || new Date().toISOString()
      };
      localStorage.setItem(STORAGE_KEYS.LIVE_CACHE, JSON.stringify(state));
      return { ...state, mode: 'live' };
    } catch (err) {
      // Fallback to cached live data if momentarily offline
      const cached = localStorage.getItem(STORAGE_KEYS.LIVE_CACHE);
      if (cached) {
        return { ...JSON.parse(cached), mode: 'live', offlineFallback: true, error: err.message };
      }
      throw err;
    }
  },

  async addTransaction(txPayload) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const { amount_hkd, fx_rate } = convertToHkd(txPayload.amount_orig, txPayload.currency || 'HKD');
      const recovered = Number(txPayload.recovered_hkd) || 0;
      const newTx = {
        id: `demo_${Date.now()}`,
        date: txPayload.date || new Date().toISOString().slice(0, 10),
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
    return res.transaction;
  },

  async updateTransaction(id, updates, learnRule = false) {
    const cfg = getStoredConfig();
    if (cfg.mode !== 'live') {
      const state = loadDemoState();
      const idx = state.transactions.findIndex((t) => t.id === id);
      if (idx === -1) throw new Error('找不到該筆帳目');
      const current = state.transactions[idx];
      const nextAmountHkd = updates.amount_hkd !== undefined ? Number(updates.amount_hkd) : current.amount_hkd;
      const nextRecovered = updates.recovered_hkd !== undefined ? Number(updates.recovered_hkd) : (current.recovered_hkd || 0);
      const updated = {
        ...current,
        ...updates,
        amount_hkd: nextAmountHkd,
        recovered_hkd: nextRecovered,
        my_share_hkd: calculateNetShare(nextAmountHkd, nextRecovered),
        status: 'verified'
      };
      state.transactions[idx] = updated;

      if (learnRule && updated.merchant && updated.category && updated.type !== 'income') {
        const pat = updated.merchant.trim();
        const existingRule = state.rules.find((r) => r.pattern.toLowerCase() === pat.toLowerCase());
        if (existingRule) {
          existingRule.category = updated.category;
          existingRule.type = updated.type;
          existingRule.hit_count = (existingRule.hit_count || 0) + 1;
        } else {
          state.rules.unshift({
            id: `rule_${Date.now()}`,
            pattern: pat,
            match_type: 'contains',
            category: updated.category,
            type: updated.type,
            normalized_name: pat,
            hit_count: 1
          });
        }
      }
      saveDemoState(state);
      return { transaction: updated, rules: state.rules };
    }
    return await callGasApi('updateTransaction', { id, updates, learnRule });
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
