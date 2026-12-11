import {
  LedgerApi,
  getDefaultFxRates,
  getDefaultNotificationSettings,
  getStoredConfig,
  hashPin,
  saveStoredConfig
} from './api.js';
import {
  registerAppHandlers,
  setView,
  shiftMonth,
  showToast,
  state,
  updateTopbarChrome
} from './state.js';
import { renderOverview } from './views/overview.js';
import { renderLedger } from './views/ledger.js';
import { renderAnalytics } from './views/analytics.js';
import { renderSettings } from './views/settings.js';
import { closeConfirmModal, closeModal, openQuickAddModal } from './components/modals.js';

function renderCurrentView() {
  const root = document.getElementById('view-root');
  if (state.view === 'overview') renderOverview(root);
  else if (state.view === 'ledger') renderLedger(root);
  else if (state.view === 'analytics') renderAnalytics(root);
  else if (state.view === 'settings') renderSettings(root);
}

async function loadInitialData() {
  try {
    const data = await LedgerApi.bootstrap();
    state.mode = data.mode || 'demo';
    state.transactions = data.transactions || [];
    state.rules = data.rules || [];
    state.budgets = data.budgets || [];
    state.recurring = data.recurring || [];
    state.fxRates = data.fxRates || getDefaultFxRates();
    state.notifications = data.notifications || getDefaultNotificationSettings();
    state.capabilities = data.capabilities || { hasGemini: false };
    updateTopbarChrome();
    renderCurrentView();
    if (data.offlineFallback) {
      showToast(`離線中，顯示本機快取資料 (${data.error})`, 'error');
    }
  } catch (err) {
    showToast(`載入失敗：${err.message}`, 'error');
  }
}

registerAppHandlers({ renderCurrentView, loadInitialData });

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

async function initPinGate() {
  const cfg = getStoredConfig();
  if (!cfg.pinHash) return;

  const overlay = document.getElementById('pin-overlay');
  overlay.classList.add('open');
  const input = document.getElementById('pin-unlock-input');
  const errEl = document.getElementById('pin-error');

  const attemptUnlock = async () => {
    const hashed = await hashPin(input.value.trim());
    if (hashed === cfg.pinHash) {
      overlay.classList.remove('open');
      errEl.textContent = '';
    } else {
      errEl.textContent = 'PIN 碼不正確，請再試';
      input.value = '';
    }
  };

  document.getElementById('pin-unlock-btn').addEventListener('click', attemptUnlock);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptUnlock();
  });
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
  const hashSetup = applyHashSetup();
  await initPinGate();

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });

  document.getElementById('btn-prev-month').addEventListener('click', () => {
    state.yearMonth = shiftMonth(state.yearMonth, -1);
    state.selectedTxIds.clear();
    updateTopbarChrome();
    renderCurrentView();
  });

  document.getElementById('btn-next-month').addEventListener('click', () => {
    state.yearMonth = shiftMonth(state.yearMonth, 1);
    state.selectedTxIds.clear();
    updateTopbarChrome();
    renderCurrentView();
  });

  document.getElementById('btn-mode-pill').addEventListener('click', () => setView('settings'));
  document.getElementById('btn-quick-add-top').addEventListener('click', openQuickAddModal);
  document.getElementById('fab-add').addEventListener('click', openQuickAddModal);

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

  await loadInitialData();

  if (hashSetup.imported && !hashSetup.hasToken) {
    setView('settings');
    const tokenInput = document.getElementById('cfg-api-token');
    if (tokenInput) tokenInput.focus();
    showToast('已自動填入 Apps Script 網址，請輸入你的 API Token 並測試連線');
  } else if (hashSetup.imported && hashSetup.hasToken) {
    showToast('已一鍵完成連線設定！');
  }
});
