import { formatHktDate, getCurrentHktYearMonth } from './config.js';
import { LedgerApi, getDefaultFxRates, getDefaultNotificationSettings, getStoredConfig } from './api.js';

export function isPendingOctopusAmount(tx) {
  return Boolean(tx && tx.source === 'octopus' && Number(tx.amount_hkd) === 0 && tx.status === 'needs_review');
}

export function currentYearMonth() {
  return getCurrentHktYearMonth();
}

export function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initialStoredMode() {
  try {
    const cfg = getStoredConfig();
    return cfg.mode === 'live' && cfg.gasUrl ? 'live' : 'demo';
  } catch (_) {
    return 'demo';
  }
}

export const state = {
  view: 'overview',
  yearMonth: currentYearMonth(),
  mode: initialStoredMode(),
  isBootstrapping: initialStoredMode() === 'live',
  isRefreshing: false,
  hasLoadedData: false,
  transactions: [],
  rules: [],
  budgets: [],
  recurring: [],
  accounts: [],
  categories: [],
  defaultTripTag: '',
  taxReserve: { mode: 'none', value: 0 },
  fxRates: getDefaultFxRates(),
  notifications: getDefaultNotificationSettings(),
  capabilities: { hasGemini: false },
  automationHealth: null,
  trashCount: 0,
  statements: [],
  netWorthSnapshots: [],
  balanceSheetConfig: {
    includePendingAA: false,
    includeUnpaidStatements: false,
    includeIbkrPortfolio: true,
    targetAllocation: { cash: 0, investment: 0, fixed: 0, receivable: 0 },
    loans: []
  },
  ibkrPortfolio: null,
  ibkrSheetId: '',
  netWorthHeroMode: 'net',
  allocationChartMode: 'group',
  lastBackupAt: '',
  savedViews: [],
  monthCloseChecks: {},
  privacyMode: false,
  autoLockMinutes: 0,
  outbox: [],
  settingsGroup: 'finance',
  settingsFocusId: '',
  analyticsSubTab: 'charts',
  ledgerViewMode: 'list',
  ledgerSelectedDate: '',
  lastSync: '',
  liveInsights: null,
  paymentChartMode: 'method',
  merchantInsightsCategory: 'all',
  merchantInsightsSort: 'count',
  merchantInsightsSelectedKey: '',
  merchantInsightsShowAll: false,
  loadedSince: '',
  hasOlderTransactions: false,
  batchMode: false,
  selectedTxIds: new Set(),
  isSyncing: false,
  filters: {
    scope: 'month',
    startDate: '',
    endDate: '',
    search: '',
    category: 'all',
    source: 'all',
    accountId: 'all',
    type: 'all',
    status: 'all',
    tag: 'all',
    minAmountHkd: '',
    maxAmountHkd: '',
    onlyReview: false,
    onlySplit: false,
    aa: 'all',
    showTransfers: true,
    includeDeleted: false
  },
  exportRange: {
    start: `${currentYearMonth()}-01`,
    end: formatHktDate(new Date()),
    category: 'all',
    includeTransfers: false
  },
  analyticsPeriod: {
    preset: 'month',
    startDate: `${currentYearMonth()}-01`,
    endDate: formatHktDate(new Date())
  }
};

export function exitBatchMode() {
  state.batchMode = false;
  state.selectedTxIds.clear();
  document.body.classList.remove('batch-mode-active');
}

export function showToast(msg, type = 'success', options = {}) {
  const box = document.getElementById('toast-container');
  if (box) {
    box.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
    box.setAttribute('role', type === 'error' ? 'alert' : 'status');
  }
  if (!box) return null;
  const el = document.createElement('div');
  el.className = `toast ${type}${options.actionLabel ? ' has-action' : ''}`;
  const text = document.createElement('span');
  text.className = 'toast-message';
  text.textContent = msg;
  el.appendChild(text);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  };

  if (options.actionLabel && typeof options.onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = options.actionLabel;
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = '處理中...';
      try {
        await options.onAction();
        dismiss();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = options.actionLabel;
        showToast(err.message || '復原失敗', 'error');
      }
    });
    el.appendChild(btn);
  }

  box.appendChild(el);
  const duration = Number(options.duration) || (options.actionLabel ? 10000 : 3000);
  setTimeout(dismiss, duration);
  return el;
}

export function updateTopbarChrome() {
  const monthLabel = document.getElementById('current-month-label');
  if (monthLabel) monthLabel.textContent = state.yearMonth;
  const dot = document.getElementById('mode-dot');
  const txt = document.getElementById('mode-text');
  const pill = document.getElementById('btn-mode-pill');
  const healthStatus = state.automationHealth && state.automationHealth.overallStatus;
  const hasHealthAlert = healthStatus === 'error' || healthStatus === 'warning';
  if (dot) {
    dot.className = `mode-dot ${hasHealthAlert ? (healthStatus === 'error' ? 'error' : 'warning') : (state.mode === 'live' ? 'live' : 'demo')}`;
  }
  const isLiveLoading = state.mode === 'live' && (state.isBootstrapping || state.isRefreshing);
  if (txt) {
    txt.textContent = state.mode === 'live'
      ? (isLiveLoading ? (state.hasLoadedData ? 'Live · 更新中' : 'Live · 載入中') : 'Live')
      : 'Demo 預覽';
  }
  if (pill) {
    pill.classList.toggle('has-alert', Boolean(hasHealthAlert));
    pill.title = hasHealthAlert
      ? '自動入帳需要注意，前往設定查看'
      : (state.mode === 'live'
        ? (isLiveLoading ? 'Live Google Sheets · 正在更新帳目' : 'Live Google Sheets · 前往連線設定')
        : 'Demo 預覽 · 前往連線設定');
  }

  const outboxItems = LedgerApi.getOutbox();
  state.outbox = outboxItems;
  const outboxPill = document.getElementById('btn-outbox-pill');
  const outboxDot = document.getElementById('outbox-dot');
  const outboxText = document.getElementById('outbox-text');
  if (outboxPill) {
    if (outboxItems.length > 0) {
      const hasConflict = outboxItems.some((item) => item.status === 'conflict');
      outboxPill.style.display = 'inline-flex';
      outboxPill.classList.toggle('has-conflict', hasConflict);
      outboxPill.title = hasConflict ? '離線同步發生衝突，點擊處理' : `尚有 ${outboxItems.length} 項離線操作待同步，點擊立即重試`;
      if (outboxDot) outboxDot.className = `mode-dot ${hasConflict ? 'error' : 'warning'}`;
      if (outboxText) outboxText.textContent = hasConflict ? `同步衝突 (${outboxItems.length})` : `離線待同步 (${outboxItems.length})`;
    } else {
      outboxPill.style.display = 'none';
      outboxPill.classList.remove('has-conflict');
    }
  }

  const reviewCount = state.transactions.filter(
    (t) => !t.deleted_at && (t.date || '').startsWith(state.yearMonth) && t.status === 'needs_review'
  ).length;
  const badgeText = reviewCount > 99 ? '99+' : String(reviewCount);
  ['sidebar-review-badge', 'mobile-review-badge'].forEach((elId) => {
    const badge = document.getElementById(elId);
    if (!badge) return;
    if (reviewCount > 0) {
      badge.style.display = 'inline-flex';
      badge.textContent = badgeText;
    } else {
      badge.style.display = 'none';
    }
  });
}

const appHandlers = {
  renderCurrentView: () => {},
  setView: null,
  loadInitialData: async () => {},
  ensureHistoryLoaded: async () => {}
};

export function registerAppHandlers(handlers = {}) {
  if (typeof handlers.renderCurrentView === 'function') {
    appHandlers.renderCurrentView = handlers.renderCurrentView;
  }
  if (typeof handlers.setView === 'function') {
    appHandlers.setView = handlers.setView;
  }
  if (typeof handlers.loadInitialData === 'function') {
    appHandlers.loadInitialData = handlers.loadInitialData;
  }
  if (typeof handlers.ensureHistoryLoaded === 'function') {
    appHandlers.ensureHistoryLoaded = handlers.ensureHistoryLoaded;
  }
}

export function renderCurrentView() {
  appHandlers.renderCurrentView();
}

export function setView(viewName) {
  if (typeof appHandlers.setView === 'function') {
    appHandlers.setView(viewName);
    return;
  }
  if (state.view === 'ledger' && viewName !== 'ledger') {
    exitBatchMode();
  }
  state.view = viewName;
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  renderCurrentView();
}

export function loadInitialData(options = {}) {
  return appHandlers.loadInitialData(options);
}

export function ensureHistoryLoaded(targetDate) {
  return appHandlers.ensureHistoryLoaded(targetDate);
}

const THEME_STORAGE_KEY = 'auto_ledger_theme';

export function getThemePreference() {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    return val === 'light' || val === 'system' ? val : 'dark';
  } catch {
    return 'dark';
  }
}

export function resolveTheme(pref = getThemePreference()) {
  if (pref === 'system') {
    return typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark';
  }
  return pref === 'light' ? 'light' : 'dark';
}

export function applyThemePreference(pref) {
  const normalized = pref === 'light' || pref === 'system' ? pref : 'dark';
  try {
    localStorage.setItem(THEME_STORAGE_KEY, normalized);
  } catch {
    // ignore storage errors
  }
  const resolved = resolveTheme(normalized);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'light' ? '#F8FAFC' : '#06080E');
  }
  return resolved;
}

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const themeMediaQuery = window.matchMedia('(prefers-color-scheme: light)');
  const handleSystemThemeChange = () => {
    if (getThemePreference() !== 'system') return;
    applyThemePreference('system');
    if (state.hasLoadedData) renderCurrentView();
  };
  if (typeof themeMediaQuery.addEventListener === 'function') {
    themeMediaQuery.addEventListener('change', handleSystemThemeChange);
  } else if (typeof themeMediaQuery.addListener === 'function') {
    themeMediaQuery.addListener(handleSystemThemeChange);
  }
}


const PRIVACY_STORAGE_KEY = 'auto_ledger_privacy_v1';

export function loadPrivacyPreferences() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRIVACY_STORAGE_KEY) || '{}');
    state.privacyMode = Boolean(parsed.privacyMode);
    state.autoLockMinutes = [0, 1, 5, 15].includes(Number(parsed.autoLockMinutes)) ? Number(parsed.autoLockMinutes) : 0;
  } catch (_) {
    state.privacyMode = false;
    state.autoLockMinutes = 0;
  }
  applyPrivacyMode();
  return { privacyMode: state.privacyMode, autoLockMinutes: state.autoLockMinutes };
}

export function savePrivacyPreferences() {
  try {
    localStorage.setItem(PRIVACY_STORAGE_KEY, JSON.stringify({
      privacyMode: Boolean(state.privacyMode),
      autoLockMinutes: Number(state.autoLockMinutes) || 0
    }));
  } catch (_) {}
  applyPrivacyMode();
}

export function applyPrivacyMode() {
  if (typeof document === 'undefined') return;
  document.body.classList.toggle('privacy-mode', Boolean(state.privacyMode));
  const btn = document.getElementById('btn-privacy-toggle');
  if (btn) {
    btn.setAttribute('aria-pressed', state.privacyMode ? 'true' : 'false');
    btn.title = state.privacyMode ? '顯示金額' : '隱藏金額';
    btn.setAttribute('aria-label', state.privacyMode ? '顯示金額' : '隱藏金額');
  }
}
