import { setRuntimeCategories } from './config.js';
import { normalizeBalanceSheetConfig, normalizeTaxReserveConfig } from './shared-core.js';
import {
  LedgerApi,
  getCachedLiveBootstrap,
  getDefaultFxRates,
  getDefaultNotificationSettings,
  getStoredConfig,
  hashPin,
  saveStoredConfig
} from './api.js';
import {
  applyPrivacyMode,
  loadPrivacyPreferences,
  registerAppHandlers,
  savePrivacyPreferences,
  setView,
  shiftMonth,
  showToast,
  state,
  updateTopbarChrome
} from './state.js';
import { destroyAllCharts } from './charts.js';
import { renderOverview } from './views/overview.js';
import { renderLedger } from './views/ledger.js';
import { renderAnalytics } from './views/analytics.js';
import { renderSettings } from './views/settings.js';
import { closeConfirmModal, closeModal, openOutboxModal, openQuickAddModal } from './components/modals.js';

function renderCurrentView() {
  destroyAllCharts();
  const root = document.getElementById('view-root');
  if (state.view === 'overview') renderOverview(root);
  else if (state.view === 'ledger') renderLedger(root);
  else if (state.view === 'analytics') renderAnalytics(root);
  else if (state.view === 'settings') renderSettings(root);
}

function applyBootstrapData(data, { showCleanupToasts = false } = {}) {
  state.mode = data.mode || 'demo';
  state.transactions = data.transactions || [];
  state.rules = data.rules || [];
  state.budgets = data.budgets || [];
  state.recurring = data.recurring || [];
  state.accounts = data.accounts || [];
  state.categories = data.categories || [];
  state.defaultTripTag = data.defaultTripTag || '';
  state.taxReserve = normalizeTaxReserveConfig(data.taxReserve);
  setRuntimeCategories(state.categories);
  state.fxRates = data.fxRates || getDefaultFxRates();
  state.notifications = data.notifications || getDefaultNotificationSettings();
  state.capabilities = data.capabilities || { hasGemini: false };
  state.automationHealth = data.automationHealth || null;
  state.trashCount = Number(data.trashCount) || 0;
  state.lastSync = data.lastSync || '';
  state.loadedSince = data.loadedSince || '';
  state.hasOlderTransactions = Boolean(data.hasOlderTransactions);
  state.statements = data.statements || [];
  state.netWorthSnapshots = data.netWorthSnapshots || [];
  state.balanceSheetConfig = normalizeBalanceSheetConfig(data.balanceSheetConfig);
  state.ibkrPortfolio = data.ibkrPortfolio || null;
  state.ibkrSheetId = String(data.ibkrSheetId || '');
  state.lastBackupAt = data.lastBackupAt || '';
  state.savedViews = data.savedViews || [];
  state.monthCloseChecks = data.monthCloseChecks || {};
  state.outbox = data.outbox || [];
  state.hasLoadedData = true;
  updateTopbarChrome();
  renderCurrentView();

  if (!showCleanupToasts) return;
  const cleanupCount = Number(data.recurringDuplicateCleanup && data.recurringDuplicateCleanup.count) || 0;
  if (cleanupCount > 0) {
    showToast(`已軟刪除 ${cleanupCount} 筆今日重複固定支出，可喺回收桶還原`);
  }
  const octopusCleanupCount = Number(data.octopusJourneyEntryCleanup && data.octopusJourneyEntryCleanup.count) || 0;
  if (octopusCleanupCount > 0) {
    showToast(`已軟刪除 ${octopusCleanupCount} 筆入閘誤入嘅八達通餘額紀錄，可喺回收桶還原`);
  }
  const octopusCorrectionCount = Number(data.octopusExitBalanceCorrection && data.octopusExitBalanceCorrection.count) || 0;
  if (octopusCorrectionCount > 0) {
    showToast('已更正出閘八達通車費為 HK$5.90');
  }
  const octopusAccessCleanupCount = Number(data.octopusAccessTapCleanup && data.octopusAccessTapCleanup.count) || 0;
  if (octopusAccessCleanupCount > 0) {
    showToast(`已軟刪除 ${octopusAccessCleanupCount} 筆入屋苑拍卡誤入紀錄，可喺回收桶還原`);
  }
  const paymeChineseReprocessCount = Number(data.paymeChineseReprocess && data.paymeChineseReprocess.count) || 0;
  if (paymeChineseReprocessCount > 0) {
    showToast(paymeChineseReprocessCount > 1
      ? `已補返 ${paymeChineseReprocessCount} 筆 PayMe 俾第三者支出`
      : '已補返 PayMe 俾第三者支出');
  }
}

function renderLiveLoadingSkeleton() {
  const root = document.getElementById('view-root');
  if (!root) return;
  root.innerHTML = `
    <div class="startup-loading" role="status" aria-live="polite" aria-label="載入你嘅帳目">
      <div class="startup-loading-title">載入你嘅帳目…</div>
      <div class="startup-skeleton startup-skeleton-hero"></div>
      <div class="startup-skeleton-grid">
        <div class="startup-skeleton"></div>
        <div class="startup-skeleton"></div>
      </div>
      <div class="startup-skeleton startup-skeleton-list"></div>
    </div>`;
}

let loadSeq = 0;

async function loadInitialData(options = {}) {
  const mySeq = ++loadSeq;
  const cacheFirst = Boolean(options && options.cacheFirst);
  const cfg = getStoredConfig();
  const isLiveConfig = cfg.mode === 'live' && Boolean(cfg.gasUrl);
  let renderedCachedStartup = false;

  const nextMode = isLiveConfig ? 'live' : 'demo';
  if (state.mode !== nextMode) state.hasLoadedData = false;
  state.mode = nextMode;
  state.isBootstrapping = true;
  state.isRefreshing = true;

  if (cacheFirst && isLiveConfig) {
    const cachedData = getCachedLiveBootstrap();
    if (cachedData) {
      // PIN gate has already completed before initial load is called, so cached
      // financial data is only rendered after unlock.
      applyBootstrapData(cachedData, { showCleanupToasts: false });
      renderedCachedStartup = true;
    } else if (!state.hasLoadedData) {
      renderLiveLoadingSkeleton();
    }
  } else if (isLiveConfig && !state.hasLoadedData) {
    renderLiveLoadingSkeleton();
  }
  updateTopbarChrome();

  try {
    const data = await LedgerApi.bootstrap();
    if (mySeq !== loadSeq) return;
    const latestCfg = getStoredConfig();
    const latestMode = latestCfg.mode === 'live' && Boolean(latestCfg.gasUrl) ? 'live' : 'demo';
    if (latestMode !== nextMode) return;
    state.isBootstrapping = false;
    state.isRefreshing = false;
    if (data.offlineFallback && renderedCachedStartup) {
      state.outbox = data.outbox || state.outbox;
      updateTopbarChrome();
    } else {
      applyBootstrapData(data, { showCleanupToasts: true });
    }
    if (state.outbox.length && navigator.onLine) {
      LedgerApi.flushOutbox().then(async (res) => {
        if (mySeq !== loadSeq) return;
        state.outbox = res.outbox || [];
        updateTopbarChrome();
        if (res.synced) { showToast(`已同步 ${res.synced} 項離線操作`); await loadInitialData(); }
        else if (state.outbox.some((item) => item.status === 'conflict')) showToast('離線操作有衝突，請點擊頂欄狀態膠囊處理', 'error');
      }).catch(() => {});
    }
    if (data.offlineFallback) {
      showToast(
        renderedCachedStartup
          ? '暫時連唔到 Google Sheets，顯示上次同步嘅帳目'
          : `離線中，顯示本機快取資料 (${data.error})`,
        'error'
      );
    }
  } catch (err) {
    if (mySeq !== loadSeq) return;
    state.isBootstrapping = false;
    state.isRefreshing = false;
    updateTopbarChrome();
    if (renderedCachedStartup) {
      showToast('暫時連唔到 Google Sheets，顯示上次同步嘅帳目', 'error');
    } else {
      showToast(`載入失敗：${err.message}`, 'error');
    }
  }
}

async function ensureHistoryLoaded(targetStartDate) {
  if (
    state.mode !== 'live' ||
    !state.hasOlderTransactions ||
    !targetStartDate ||
    !state.loadedSince ||
    state.loadedSince === 'all'
  ) {
    return;
  }
  const isAll = targetStartDate === 'all';
  if (!isAll && targetStartDate >= state.loadedSince) {
    return;
  }
  try {
    const res = await LedgerApi.loadTransactionsByRange(isAll ? '' : targetStartDate, state.loadedSince);
    const existingIds = new Set(state.transactions.map((t) => t.id));
    const extras = (res.transactions || []).filter((t) => t && !existingIds.has(t.id));
    if (extras.length > 0) {
      state.transactions = [...state.transactions, ...extras].sort((a, b) =>
        String(b.timestamp || b.date || '').localeCompare(String(a.timestamp || a.date || ''))
      );
      updateTopbarChrome();
    }
    state.loadedSince = targetStartDate;
    if (isAll) state.hasOlderTransactions = false;
  } catch (err) {
    showToast(`載入較早帳目失敗：${err.message}`, 'error');
  }
}

registerAppHandlers({ renderCurrentView, loadInitialData, ensureHistoryLoaded });

async function handleManualSync() {
  if (state.isSyncing) return;
  state.isSyncing = true;
  const btns = [
    document.getElementById('btn-sync-sidebar'),
    document.getElementById('btn-sync-mobile')
  ].filter(Boolean);
  btns.forEach((b) => {
    b.disabled = true;
    b.classList.add('spinning');
  });

  try {
    if (state.outbox && state.outbox.length) {
      const outboxRes = await LedgerApi.flushOutbox();
      state.outbox = outboxRes.outbox || [];
      updateTopbarChrome();
      if (state.outbox.some((item) => item.status === 'conflict')) showToast('離線操作有衝突，請點擊頂欄狀態膠囊處理', 'error');
    }
    if (state.mode === 'live') {
      showToast('正在同步 Gmail 銀行通知...');
      const res = await LedgerApi.syncGmail();
      await loadInitialData();
      const skippedText = res.skipped ? `、略過 ${res.skipped} 封非交易信件` : '';
      showToast(`同步完成：新增 ${res.added || 0} 筆、合併 ${res.merged || 0} 筆${skippedText}`);
    } else {
      await loadInitialData();
      showToast('Demo 資料已重新整理');
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.isSyncing = false;
    btns.forEach((b) => {
      b.disabled = false;
      b.classList.remove('spinning');
    });
  }
}

let isPinLocked = false;
let activePinPromise = null;
let lastActivityAt = Date.now();
let hiddenAt = 0;
function initPinGate(force = false) {
  if (isPinLocked && !force) return activePinPromise || Promise.resolve();
  const cfg = getStoredConfig();
  if (!cfg.pinHash) return Promise.resolve();

  const overlay = document.getElementById('pin-overlay');
  const input = document.getElementById('pin-unlock-input');
  const errEl = document.getElementById('pin-error');
  const unlockBtn = document.getElementById('pin-unlock-btn');
  errEl.textContent = '';
  input.value = '';
  overlay.classList.add('open');
  isPinLocked = true;
  setTimeout(() => input.focus(), 40);

  if (activePinPromise) return activePinPromise;

  activePinPromise = new Promise((resolve) => {
    const attemptUnlock = async () => {
      const hashed = await hashPin(input.value.trim());
      if (hashed === cfg.pinHash) {
        unlockBtn.removeEventListener('click', attemptUnlock);
        input.removeEventListener('keydown', onKeyDown);
        overlay.classList.remove('open');
        isPinLocked = false;
        activePinPromise = null;
        lastActivityAt = Date.now();
        errEl.textContent = '';
        resolve();
      } else {
        errEl.textContent = 'PIN 碼不正確，請再試';
        input.value = '';
        input.focus();
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Enter') attemptUnlock();
    };

    unlockBtn.addEventListener('click', attemptUnlock);
    input.addEventListener('keydown', onKeyDown);
  });
  return activePinPromise;
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function applyHashSetup() {
  const hash = window.location.hash;
  if (!hash || hash.length < 2) return { imported: false };

  const params = new URLSearchParams(hash.slice(1));
  const gas = params.get('gas');
  const token = params.get('token');

  if (gas && gas.trim().startsWith('https://script.google.com/macros/s/')) {
    saveStoredConfig(
      token
        ? { gasUrl: gas.trim(), apiToken: token.trim(), mode: 'live' }
        : { gasUrl: gas.trim() }
    );
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return { imported: true, hasToken: Boolean(token) };
  }
  return { imported: false };
}

document.addEventListener('DOMContentLoaded', async () => {
  registerServiceWorker();
  loadPrivacyPreferences();
  await initPinGate();
  const hashSetup = applyHashSetup();

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });

  document.getElementById('btn-prev-month').addEventListener('click', async () => {
    state.yearMonth = shiftMonth(state.yearMonth, -1);
    if (state.ledgerSelectedDate && !state.ledgerSelectedDate.startsWith(state.yearMonth)) {
      state.ledgerSelectedDate = '';
    }
    state.selectedTxIds.clear();
    updateTopbarChrome();
    await ensureHistoryLoaded(`${shiftMonth(state.yearMonth, -5)}-01`);
    renderCurrentView();
  });

  document.getElementById('btn-next-month').addEventListener('click', () => {
    state.yearMonth = shiftMonth(state.yearMonth, 1);
    if (state.ledgerSelectedDate && !state.ledgerSelectedDate.startsWith(state.yearMonth)) {
      state.ledgerSelectedDate = '';
    }
    state.selectedTxIds.clear();
    updateTopbarChrome();
    renderCurrentView();
  });

  document.getElementById('btn-mode-pill').addEventListener('click', () => setView('settings'));
  document.getElementById('btn-outbox-pill')?.addEventListener('click', async () => {
    const items = LedgerApi.getOutbox();
    state.outbox = items;
    if (!items.length) {
      updateTopbarChrome();
      return;
    }
    if (items.some((item) => item.status === 'conflict')) {
      openOutboxModal();
      return;
    }
    try {
      const res = await LedgerApi.flushOutbox();
      state.outbox = res.outbox || [];
      updateTopbarChrome();
      if (res.synced > 0) {
        showToast(`已同步 ${res.synced} 項離線操作`);
        await loadInitialData();
      } else if (state.outbox.length > 0) {
        openOutboxModal();
      }
    } catch (err) {
      showToast(err.message || '同步失敗', 'error');
      openOutboxModal();
    }
  });
  document.getElementById('btn-privacy-toggle')?.addEventListener('click', () => {
    state.privacyMode = !state.privacyMode;
    savePrivacyPreferences();
    applyPrivacyMode();
    showToast(state.privacyMode ? '已隱藏金額與商戶' : '已顯示金額');
  });
  ['pointerdown', 'keydown', 'touchstart'].forEach((eventName) => document.addEventListener(eventName, () => { lastActivityAt = Date.now(); }, { passive: true }));
  setInterval(() => {
    if (!state.autoLockMinutes || isPinLocked || !getStoredConfig().pinHash) return;
    if (Date.now() - lastActivityAt >= state.autoLockMinutes * 60000) initPinGate(true);
  }, 15000);
  document.addEventListener('visibilitychange', async () => {
    const overlay = document.getElementById('privacy-blur-overlay');
    if (document.hidden) {
      hiddenAt = Date.now();
      if (overlay) overlay.classList.add('open');
      return;
    }
    if (overlay) overlay.classList.remove('open');
    const awayMs = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    const idleMs = Math.max(awayMs, Date.now() - lastActivityAt);
    if (state.autoLockMinutes && getStoredConfig().pinHash && idleMs >= state.autoLockMinutes * 60000) {
      await initPinGate(true);
    }
  });
  window.addEventListener('online', async () => {
    if (!state.outbox || !state.outbox.length) return;
    try {
      const res = await LedgerApi.flushOutbox();
      state.outbox = res.outbox || [];
      updateTopbarChrome();
      if (res.synced) { showToast(`已同步 ${res.synced} 項離線操作`); await loadInitialData(); }
      else if (state.outbox.some((item) => item.status === 'conflict')) showToast('離線操作有衝突，請點擊頂欄狀態膠囊處理', 'error');
    } catch (_) {}
  });
  document.getElementById('btn-quick-add-top')?.addEventListener('click', openQuickAddModal);
  document.getElementById('dock-add-btn')?.addEventListener('click', openQuickAddModal);

  const syncSidebarBtn = document.getElementById('btn-sync-sidebar');
  if (syncSidebarBtn) syncSidebarBtn.addEventListener('click', handleManualSync);
  const syncMobileBtn = document.getElementById('btn-sync-mobile');
  if (syncMobileBtn) syncMobileBtn.addEventListener('click', handleManualSync);

  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  document.getElementById('confirm-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'confirm-backdrop') closeConfirmModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const confirmBackdrop = document.getElementById('confirm-backdrop');
    if (confirmBackdrop && confirmBackdrop.classList.contains('open')) {
      closeConfirmModal();
      return;
    }
    const modalBackdrop = document.getElementById('modal-backdrop');
    if (modalBackdrop && modalBackdrop.classList.contains('open')) {
      closeModal();
    }
  });

  await loadInitialData({ cacheFirst: true });

  if (hashSetup.imported && !hashSetup.hasToken) {
    setView('settings');
    const tokenInput = document.getElementById('cfg-api-token');
    if (tokenInput) tokenInput.focus();
    showToast('已自動填入 Apps Script 網址，請輸入你的 API Token 並測試連線');
  } else if (hashSetup.imported && hashSetup.hasToken) {
    showToast('已一鍵完成連線設定！');
  }
});
