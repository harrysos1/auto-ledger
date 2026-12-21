import {
  CURRENCIES,
  QUICK_CURRENCIES,
  formatCurrencyAmount,
  formatHKD,
  formatHktDate,
  formatHktTime,
  formatHktTimeWithSeconds,
  getActiveCategories,
  getSourceMeta
} from '../config.js';
import {
  calculateNetShare,
  computePendingSplitHkd,
  computeSplitSummary,
  convertToHkd,
  extractCardLast4,
  formatClassificationMeta,
  isDeletedTransaction,
  isGenericPlaceholderMerchant,
  matchAccountForTx,
  normalizeAccountLast4,
  normalizeCategoryAllocations,
  normalizeTagsString,
  parseCategoryAllocations,
  parseTagsList,
  refundSummaryForTransaction,
  resolvePaymentMethodDisplay
} from '../parser-core.js';
import { evaluateSimpleMath } from '../shared-core.js';
import { LedgerApi } from '../api.js';
import {
  escapeHtml,
  isPendingOctopusAmount,
  renderCurrentView,
  showToast,
  state,
  updateTopbarChrome
} from '../state.js';
import { bindCollapsibles, collapsibleSection, openCollapsible } from '../collapsible.js';

function getRecentCounterparties(transactions = []) {
  const counts = new Map();
  for (const t of transactions) {
    const p = String((t && t.split_with) || '').trim();
    if (!p) continue;
    counts.set(p, (counts.get(p) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name]) => name);
}

function getRecentTags(transactions = [], defaultTag = '') {
  const counts = new Map();
  if (defaultTag) {
    parseTagsList(defaultTag).forEach((tag) => counts.set(tag, 100));
  }
  for (const t of transactions) {
    for (const tag of parseTagsList(t && t.tags)) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([tag]) => tag);
}

function getAccountMethodOptions(accounts = []) {
  const active = (accounts || []).filter(
    (a) => a && a.name && a.active !== false && String(a.active).toLowerCase() !== 'false'
  );
  if (active.length) return active.map((a) => a.name);
  return ['現金', 'PayMe', 'HSBC FPS', 'Apple Pay', '八達通', 'HSBC 信用卡'];
}

export function renderCurrencyPicker(prefix, currentCode = 'HKD') {
  const cur = String(currentCode || 'HKD').toUpperCase();
  const otherCodes = Object.keys(CURRENCIES).filter((c) => !QUICK_CURRENCIES.includes(c));
  const isOther = !QUICK_CURRENCIES.includes(cur);

  return `
    <div class="currency-picker" id="${prefix}-currency-picker">
      ${QUICK_CURRENCIES.map((code) => {
        const meta = CURRENCIES[code];
        const tag = code === 'HKD' ? 'HKD' : `${code} ${meta.symbol}`;
        return `<button class="currency-pill ${cur === code ? 'active' : ''}" data-${prefix}-cur="${code}" type="button">${tag}</button>`;
      }).join('')}
      <select id="${prefix}-currency-more" class="currency-more-select ${isOther ? 'active' : ''}" aria-label="其他幣別">
        <option value="" ${!isOther ? 'selected' : ''}>其他 ▾</option>
        ${otherCodes.map((code) => `<option value="${code}" ${cur === code ? 'selected' : ''}>${CURRENCIES[code].label}</option>`).join('')}
      </select>
    </div>
  `;
}

export function bindCurrencyPicker(prefix, initialCode, onChange) {
  let activeCode = String(initialCode || 'HKD').toUpperCase();
  const pills = document.querySelectorAll(`[data-${prefix}-cur]`);
  const moreSel = document.getElementById(`${prefix}-currency-more`);

  const syncVisual = (code) => {
    activeCode = code;
    const isQuick = QUICK_CURRENCIES.includes(code);
    pills.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset[`${prefix}Cur`] === code);
    });
    if (moreSel) {
      moreSel.value = isQuick ? '' : code;
      moreSel.classList.toggle('active', !isQuick);
    }
  };

  pills.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset[`${prefix}Cur`];
      syncVisual(next);
      onChange(next);
    });
  });

  if (moreSel) {
    moreSel.addEventListener('change', (e) => {
      if (!e.target.value) return;
      syncVisual(e.target.value);
      onChange(e.target.value);
    });
  }

  const getCode = () => activeCode;
  getCode.setCode = (nextCode) => {
    const clean = String(nextCode || 'HKD').toUpperCase();
    if (!CURRENCIES[clean]) return;
    syncVisual(clean);
    onChange(clean);
  };
  return getCode;
}

/* ==================== Modals ==================== */
let isConfirmBusy = false;
let lastFocusedElement = null;
let modalKeyHandler = null;
let activeModalCleanup = null;

function setModalCleanup(fn) {
  if (typeof activeModalCleanup === 'function') {
    try { activeModalCleanup(); } catch (_) {}
  }
  activeModalCleanup = typeof fn === 'function' ? fn : null;
}
function trapModalFocus(backdrop, panel, closeFn, { focusPanel = true } = {}) {
  if (!lastFocusedElement) lastFocusedElement = document.activeElement;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  const focusables = () => Array.from(panel.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
  if (focusPanel) {
    setTimeout(() => { const items = focusables(); const target = panel.querySelector('[autofocus]') || items.find((el) => el.id !== 'modal-close') || items[0]; if (target) target.focus(); }, 30);
  }
  if (modalKeyHandler) document.removeEventListener('keydown', modalKeyHandler, true);
  modalKeyHandler = (event) => {
    const activeBackdrop = document.getElementById('confirm-backdrop')?.classList.contains('open') ? document.getElementById('confirm-backdrop') : document.getElementById('modal-backdrop');
    if (!activeBackdrop || !activeBackdrop.classList.contains('open')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeFn();
      return;
    }
    if (event.key !== 'Tab') return;
    const activePanel = activeBackdrop.querySelector('.modal-panel, .confirm-panel') || activeBackdrop.firstElementChild;
    const items = Array.from(activePanel.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0]; const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', modalKeyHandler, true);
}
function releaseModalFocus() {
  if (modalKeyHandler) document.removeEventListener('keydown', modalKeyHandler, true);
  modalKeyHandler = null;
  if (lastFocusedElement && document.contains(lastFocusedElement)) lastFocusedElement.focus();
  lastFocusedElement = null;
}

export function openModal(html) {
  setModalCleanup(null);
  const backdrop = document.getElementById('modal-backdrop');
  const panel = document.getElementById('modal-panel');
  if (html && typeof html === 'object') {
    panel.innerHTML = `
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(html.title || '')}</h3>
        <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
      </div>
      ${html.bodyHtml || ''}
      ${html.footerHtml ? `<div class="modal-footer">${html.footerHtml}</div>` : ''}
    `;
    const closeBtn = document.getElementById('modal-close');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
  } else {
    panel.innerHTML = html;
  }
  backdrop.classList.add('open');
  bindCollapsibles(document);
  trapModalFocus(backdrop, panel, closeModal);
}

export function closeModal() {
  setModalCleanup(null);
  document.getElementById('modal-backdrop').classList.remove('open');
  if (!document.getElementById('confirm-backdrop')?.classList.contains('open')) releaseModalFocus();
}

export function openInputModal({
  title = '請輸入',
  label = '',
  placeholder = '',
  defaultValue = '',
  confirmText = '確定',
  cancelText = '取消',
  validate = null
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    openModal({
      title,
      bodyHtml: `
        <div class="form-field" style="margin-bottom:8px;">
          ${label ? `<label class="field-label" for="input-modal-field">${escapeHtml(label)}</label>` : ''}
          <input id="input-modal-field" class="input" type="text" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}" autofocus />
          <div id="input-modal-error" style="color:var(--text-rose);font-size:12px;margin-top:6px;min-height:16px;"></div>
        </div>
      `,
      footerHtml: `
        <div style="display:flex;gap:10px;justify-content:flex-end;">
          <button id="input-modal-cancel" class="btn" type="button">${escapeHtml(cancelText)}</button>
          <button id="input-modal-ok" class="btn btn-primary" type="button">${escapeHtml(confirmText)}</button>
        </div>
      `
    });

    setModalCleanup(() => finish(null));

    const inp = document.getElementById('input-modal-field');
    const errEl = document.getElementById('input-modal-error');
    const submit = () => {
      const trimmed = String(inp?.value || '').trim();
      if (typeof validate === 'function') {
        const msg = validate(trimmed);
        if (msg) {
          if (errEl) errEl.textContent = msg;
          inp?.focus();
          return;
        }
      } else if (!trimmed) {
        if (errEl) errEl.textContent = '請輸入內容';
        inp?.focus();
        return;
      }
      finish(trimmed);
      closeModal();
    };

    document.getElementById('input-modal-cancel')?.addEventListener('click', closeModal);
    document.getElementById('input-modal-ok')?.addEventListener('click', submit);
    inp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    setTimeout(() => {
      if (!inp) return;
      inp.focus();
      inp.select();
    }, 35);
  });
}

export function openOutboxModal() {
  const items = LedgerApi.getOutbox();
  state.outbox = items;
  const kindLabel = (k) => (k === 'add' ? '新增帳目' : k === 'update' ? '修改帳目' : k === 'delete' ? '刪除帳目' : k || '離線操作');

  openModal({
    title: `離線待同步 (${items.length})`,
    bodyHtml: items.length
      ? `<div class="outbox-list" style="max-height:360px;overflow-y:auto;">
          ${items.map((item) => {
            const isConflict = item.status === 'conflict';
            const merchant = item.payload?.merchant || item.payload?.updates?.merchant || item.txId || item.client_mutation_id;
            return `
              <div class="outbox-row" style="flex-direction:column;align-items:stretch;gap:6px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong>${escapeHtml(kindLabel(item.kind))} · ${escapeHtml(merchant)}</strong>
                  <span class="tag ${isConflict ? 'review' : 'fx'}">${isConflict ? '衝突' : '待同步'}</span>
                </div>
                ${item.error ? `<small style="color:var(--text-rose);">${escapeHtml(item.error)}</small>` : ''}
                ${isConflict ? `
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    <button class="btn btn-sm btn-primary" type="button" data-modal-outbox-keep="${escapeHtml(item.client_mutation_id)}">保留本機覆蓋</button>
                    <button class="btn btn-sm btn-danger" type="button" data-modal-outbox-discard="${escapeHtml(item.client_mutation_id)}">放棄本機修改</button>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>`
      : '<div class="empty-state" style="padding:18px 0;">目前沒有待同步的離線操作。</div>',
    footerHtml: `
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button id="outbox-modal-close" class="btn" type="button">關閉</button>
        ${items.length ? '<button id="outbox-modal-flush" class="btn btn-primary" type="button">立即重試同步</button>' : ''}
      </div>
    `
  });

  document.getElementById('outbox-modal-close')?.addEventListener('click', closeModal);
  document.getElementById('outbox-modal-flush')?.addEventListener('click', async () => {
    const btn = document.getElementById('outbox-modal-flush');
    if (btn) { btn.disabled = true; btn.textContent = '同步中...'; }
    try {
      const res = await LedgerApi.flushOutbox();
      state.outbox = res.outbox || [];
      updateTopbarChrome();
      if (res.synced > 0) {
        showToast(`已同步 ${res.synced} 項離線操作`);
        const { loadInitialData } = await import('../state.js');
        await loadInitialData();
      }
      if (!state.outbox.length) closeModal();
      else openOutboxModal();
    } catch (err) {
      showToast(err.message || '同步失敗', 'error');
      if (btn) { btn.disabled = false; btn.textContent = '立即重試同步'; }
    }
  });

  document.querySelectorAll('[data-modal-outbox-keep],[data-modal-outbox-discard]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const keep = btn.hasAttribute('data-modal-outbox-keep');
      const id = keep ? btn.dataset.modalOutboxKeep : btn.dataset.modalOutboxDiscard;
      btn.disabled = true;
      try {
        const res = await LedgerApi.resolveOutboxConflict(id, keep);
        state.outbox = res.outbox || [];
        updateTopbarChrome();
        showToast(keep ? '已保留本機修改並重試' : '已放棄本機修改');
        if (keep) {
          const { loadInitialData } = await import('../state.js');
          await loadInitialData();
        }
        if (!state.outbox.length) closeModal();
        else openOutboxModal();
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || '處理衝突失敗', 'error');
      }
    });
  });
}

export function closeConfirmModal() {
  if (isConfirmBusy) return;
  document.getElementById('confirm-backdrop').classList.remove('open');
  const modalBackdrop = document.getElementById('modal-backdrop');
  const modalPanel = document.getElementById('modal-panel');
  if (modalBackdrop && modalBackdrop.classList.contains('open') && modalPanel) {
    trapModalFocus(modalBackdrop, modalPanel, closeModal, { focusPanel: false });
  } else {
    releaseModalFocus();
  }
}

function readMathValue(id, fallback = 0) {
  const el = typeof id === 'string' ? document.getElementById(id) : id;
  if (!el) return fallback;
  const parsed = evaluateSimpleMath(el.value);
  if (parsed !== null) return parsed;
  const num = Number(el.value);
  return Number.isFinite(num) ? num : fallback;
}

function attachMathInput(inputEl, { prefix = 'HK$', allowToolbar = true } = {}) {
  if (!inputEl || inputEl.dataset.mathBound === '1') return;
  inputEl.dataset.mathBound = '1';

  const wrap = document.createElement('div');
  wrap.className = 'calc-input-wrap';
  inputEl.parentNode.insertBefore(wrap, inputEl);
  wrap.appendChild(inputEl);

  const meta = document.createElement('div');
  meta.className = 'calc-meta-row';
  const preview = document.createElement('span');
  preview.className = 'calc-preview';
  meta.appendChild(preview);

  if (allowToolbar) {
    const bar = document.createElement('div');
    bar.className = 'calc-toolbar';
    const ops = [
      { label: '+', insert: '+' },
      { label: '−', insert: '-' },
      { label: '×', insert: '*' },
      { label: '÷', insert: '/' },
      { label: '÷2', action: 'half' },
      { label: '=', action: 'eval' }
    ];
    for (const op of ops) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.tabIndex = -1;
      btn.className = 'calc-op-btn';
      btn.textContent = op.label;
      btn.addEventListener('click', () => {
        if (op.insert) {
          inputEl.value = `${inputEl.value}${op.insert}`;
          inputEl.focus();
          updatePreview();
          return;
        }
        const val = evaluateSimpleMath(inputEl.value);
        if (val === null) return;
        const next = op.action === 'half' ? Math.round((val / 2) * 100) / 100 : val;
        inputEl.value = String(next);
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        updatePreview();
      });
      bar.appendChild(btn);
    }
    meta.appendChild(bar);
  }
  wrap.appendChild(meta);

  function updatePreview() {
    const raw = String(inputEl.value || '').trim();
    const hasOp = /[+\-*/()×÷−]/.test(raw.replace(/^-/, ''));
    if (!hasOp) {
      preview.textContent = '';
      return;
    }
    const val = evaluateSimpleMath(raw);
    const prefixText = typeof prefix === 'function' ? prefix() : prefix;
    preview.textContent = val !== null ? `= ${prefixText ? `${prefixText} ` : ''}${val.toFixed(2)}` : '算式無效';
    preview.classList.toggle('is-error', val === null);
  }

  inputEl.addEventListener('input', updatePreview);
  inputEl.addEventListener('blur', () => {
    const raw = String(inputEl.value || '').trim();
    if (!/[+\-*/()×÷−]/.test(raw.replace(/^-/, ''))) return;
    const val = evaluateSimpleMath(raw);
    if (val !== null) {
      inputEl.value = String(val);
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      updatePreview();
    }
  });
  updatePreview();
}

export function openConfirmModal({
  title,
  message,
  detailsHtml = '',
  confirmLabel = '確認刪除',
  cancelLabel = '取消',
  danger = true,
  onConfirm
}) {
  const backdrop = document.getElementById('confirm-backdrop');
  const panel = document.getElementById('confirm-panel');
  isConfirmBusy = false;

  panel.innerHTML = `
    <div class="confirm-icon ${danger ? '' : 'warn'}" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
      </svg>
    </div>
    <h3 id="confirm-title" class="modal-title" style="margin-bottom:6px;">${escapeHtml(title)}</h3>
    <p style="margin:0;font-size:13px;line-height:1.55;color:var(--text-secondary);">${escapeHtml(message)}</p>
    ${detailsHtml ? `<div class="confirm-summary">${detailsHtml}</div>` : '<div style="height:18px;"></div>'}
    <div class="confirm-actions">
      <button id="confirm-cancel-btn" class="btn" type="button">${escapeHtml(cancelLabel)}</button>
      <button id="confirm-ok-btn" class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}" type="button">${escapeHtml(confirmLabel)}</button>
    </div>
  `;

  backdrop.classList.add('open');
  trapModalFocus(backdrop, panel, closeConfirmModal);

  const cancelBtn = document.getElementById('confirm-cancel-btn');
  const okBtn = document.getElementById('confirm-ok-btn');

  cancelBtn.addEventListener('click', closeConfirmModal);
  okBtn.addEventListener('click', async () => {
    if (isConfirmBusy) return;
    isConfirmBusy = true;
    okBtn.disabled = true;
    cancelBtn.disabled = true;
    okBtn.textContent = '處理中...';
    try {
      await onConfirm();
      isConfirmBusy = false;
      closeConfirmModal();
    } catch (err) {
      isConfirmBusy = false;
      okBtn.disabled = false;
      cancelBtn.disabled = false;
      okBtn.textContent = confirmLabel;
      showToast(err.message || '操作失敗', 'error');
    }
  });
}


/* ==================== Milestone 6.1 Trust UI ==================== */

export function formatRelativeTime(value) {
  if (!value) return '未有紀錄';
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) return '未有紀錄';
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (diffMin < 1) return '剛剛';
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 48) return `${diffHours} 小時前`;
  const diffDays = Math.round(diffHours / 24);
  return `${diffDays} 日前`;
}

export function classificationHtml(tx) {
  const meta = formatClassificationMeta(tx || {});
  return `
    <div class="classification-meta" title="分類來源">
      <span class="classification-meta-label">分類來源</span>
      <span>${escapeHtml(meta.display)}</span>
    </div>
  `;
}

export function applyReturnedTransactions(transactions = []) {
  const list = Array.isArray(transactions) ? transactions : [];
  for (const tx of list) {
    if (!tx || !tx.id) continue;
    const idx = state.transactions.findIndex((item) => item.id === tx.id);
    if (isDeletedTransaction(tx)) {
      if (idx !== -1) state.transactions.splice(idx, 1);
    } else if (idx !== -1) {
      state.transactions[idx] = tx;
    } else {
      state.transactions.unshift(tx);
    }
  }
  state.transactions.sort((a, b) =>
    String(b.timestamp || b.date || '').localeCompare(String(a.timestamp || a.date || ''))
  );
}

export async function refreshAutomationHealthState() {
  try {
    const res = await LedgerApi.getAutomationHealth();
    if (res.automationHealth) state.automationHealth = res.automationHealth;
    if (res.trashCount !== undefined) state.trashCount = Number(res.trashCount) || 0;
    if (res.lastSync !== undefined) state.lastSync = res.lastSync || '';
    return res;
  } catch (_) {
    return null;
  }
}

export function showUndoToast(message, undo, onAfter = null) {
  if (!undo || !undo.actionGroupId) {
    showToast(message);
    return;
  }
  showToast(message, 'success', {
    actionLabel: 'Undo 復原',
    duration: 10000,
    onAction: async () => {
      const res = await LedgerApi.revertActionGroup(undo.actionGroupId);
      applyReturnedTransactions(res.transactions || []);
      if (res.balanceSheetConfig) state.balanceSheetConfig = res.balanceSheetConfig;
      if (Array.isArray(res.netWorthSnapshots)) state.netWorthSnapshots = res.netWorthSnapshots;
      await refreshAutomationHealthState();
      updateTopbarChrome();
      renderCurrentView();
      if (typeof onAfter === 'function') await onAfter(res);
      showToast('已復原上一步操作');
    }
  });
}

function healthStatusLabel(status) {
  return {
    healthy: '正常',
    warning: '需要注意',
    error: '異常',
    idle: '閒置',
    unknown: '未有紀錄'
  }[status] || status || '未知';
}

export async function openAutomationHealthModal() {
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">自動入帳健康中心</h3>
      <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
    </div>
    <div class="empty-state" style="padding:24px 0;">正在讀取自動化狀態...</div>
  `);
  document.getElementById('modal-close').addEventListener('click', closeModal);

  const render = async () => {
    const res = await refreshAutomationHealthState();
    const health = (res && res.automationHealth) || state.automationHealth;
    if (!health) {
      openModal(`
        <div class="modal-header">
          <h3 class="modal-title">自動入帳健康中心</h3>
          <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
        </div>
        <div class="empty-state" style="padding:24px 0;">暫時未能讀取健康狀態，請稍後再試。</div>
      `);
      document.getElementById('modal-close').addEventListener('click', closeModal);
      return;
    }

    const needsAction = Number(health.needsReviewCount) || 0;
    const pendingOctopus = Number(health.pendingOctopusCount) || 0;
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">自動入帳健康中心</h3>
        <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
      </div>
      <div class="health-summary health-${escapeHtml(health.overallStatus || 'unknown')}">
        <strong>${health.overallStatus === 'healthy' ? '自動入帳正常' : health.overallStatus === 'error' ? '自動入帳有異常' : health.overallStatus === 'warning' ? '自動入帳需要注意' : '自動入帳狀態未明'}</strong>
        <span>Gmail ${escapeHtml(formatRelativeTime(health.lastGmailSync))}同步 · 上一筆交易 ${escapeHtml(formatRelativeTime(health.lastTransactionAt))}${needsAction ? ` · ${needsAction} 筆待核對` : ''}${pendingOctopus ? ` · ${pendingOctopus} 筆八達通待補金額` : ''}</span>
      </div>
      <div class="health-source-list">
        ${(health.sources || []).map((source) => collapsibleSection({
          id: `modal.health-source.${source.source || source.label || 'unknown'}`,
          title: escapeHtml(source.label || source.source),
          subtitle: `預期：${escapeHtml(source.expected || '')}`,
          defaultOpen: source.status === 'warning' || source.status === 'error',
          className: 'health-source-card modal-collapsible',
          headingLevel: 4,
          badge: `<span class="health-status-pill health-${escapeHtml(source.status)}">${escapeHtml(healthStatusLabel(source.status))}</span>`,
          summary: `${escapeHtml(source.message || '')} · 最後成功 ${escapeHtml(formatRelativeTime(source.lastSuccessAt))}`,
          content: `
            <div class="health-source-grid">
              <span>最後成功<br><strong>${escapeHtml(formatRelativeTime(source.lastSuccessAt))}</strong></span>
              <span>最後交易<br><strong>${escapeHtml(formatRelativeTime(source.lastTransactionAt))}</strong></span>
              <span>24 小時<br><strong class="num">新增 ${source.created24h || 0} · 合併 ${source.merged24h || 0}</strong></span>
              <span>略過／失敗<br><strong class="num">${source.skipped24h || 0} / ${source.failed24h || 0}</strong></span>
            </div>
            ${source.lastFailure ? `<div class="health-failure">最近失敗（${escapeHtml(formatRelativeTime(source.lastFailureAt))}）：${escapeHtml(source.lastFailure)}</div>` : ''}
            <div class="health-action-text">建議：${escapeHtml(source.action || '')}</div>`
        })).join('')}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px;">
        <button id="btn-health-refresh" class="btn" style="flex:1;" type="button">重新檢查</button>
        <button id="btn-health-sync-gmail" class="btn btn-primary" style="flex:1;" type="button">立即同步 Gmail</button>
      </div>
    `);
    document.getElementById('modal-close').addEventListener('click', closeModal);
    document.getElementById('btn-health-refresh').addEventListener('click', render);
    document.getElementById('btn-health-sync-gmail').addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      btn.textContent = '同步中...';
      try {
        const syncRes = await LedgerApi.syncGmail();
        await render();
        renderCurrentView();
        showToast(`Gmail 同步完成：新增 ${syncRes.added || 0}、合併 ${syncRes.merged || 0}、略過 ${syncRes.skipped || 0}${syncRes.failed ? `、失敗 ${syncRes.failed}` : ''}`);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = '立即同步 Gmail';
        showToast(err.message || 'Gmail 同步失敗', 'error');
      }
    });
  };

  await render();
}

export async function openTrashModal() {
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">回收桶</h3>
      <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
    </div>
    <div class="empty-state" style="padding:24px 0;">正在讀取回收桶...</div>
  `);
  document.getElementById('modal-close').addEventListener('click', closeModal);

  const render = async () => {
    let res;
    try {
      res = await LedgerApi.listTrash(200);
    } catch (err) {
      showToast(err.message || '讀取回收桶失敗', 'error');
      return;
    }
    const trash = res.transactions || [];
    state.trashCount = Number(res.trashCount ?? trash.length) || 0;
    const renderTrashRow = (tx) => `
      <div class="trash-row">
        <label class="trash-row-main">
          <input type="checkbox" data-trash-select="${escapeHtml(tx.id)}" />
          <span><strong>${escapeHtml(tx.merchant || '未知商戶')}</strong><small>${escapeHtml(tx.date || '')} · ${escapeHtml(tx.category || '其他')} · 刪除於 ${escapeHtml(formatRelativeTime(tx.deleted_at))}${tx.purge_eligible ? ' · 可永久清除' : ''}${tx.merged_into_id ? ' · 已合併至另一筆' : ''}</small></span>
        </label>
        <div class="trash-row-actions">
          <strong class="num">${formatHKD(tx.amount_hkd || 0)}</strong>
          ${tx.merged_into_id ? `<button class="btn btn-sm" data-trash-unmerge="${escapeHtml(tx.id)}" type="button">取消合併</button>` : ''}
          <button class="btn btn-sm" data-trash-restore="${escapeHtml(tx.id)}" type="button">還原</button>
          <button class="btn btn-sm btn-danger" data-trash-purge="${escapeHtml(tx.id)}" type="button">永久清除</button>
        </div>
      </div>`;
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">回收桶（${trash.length} 筆）</h3>
        <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
      </div>
      <p class="trust-modal-note">刪除的帳目會保留至少 30 日供還原。超過 30 日只會標示「可永久清除」，系統不會自動永久刪除。</p>
      ${trash.length ? `
        <div class="trust-toolbar">
          <label class="check-row"><input id="trash-select-all" type="checkbox" /> <span>全選</span></label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="btn-trash-restore-selected" class="btn btn-sm btn-primary" type="button">還原所選</button>
            <button id="btn-trash-purge-selected" class="btn btn-sm btn-danger" type="button">永久清除所選</button>
          </div>
        </div>
        <div class="trash-list">
          ${trash.slice(0, 5).map(renderTrashRow).join('')}
          ${trash.length > 5 ? collapsibleSection({
            id: 'modal.trash-more',
            title: `其餘回收桶帳目（${trash.length - 5} 筆）`,
            subtitle: '先顯示最近 5 筆，避免清單過長',
            defaultOpen: false,
            className: 'modal-collapsible trash-more',
            headingLevel: 4,
            summary: `另有 ${trash.length - 5} 筆可還原或永久清除`,
            content: `<div class="trash-list">${trash.slice(5).map(renderTrashRow).join('')}</div>`
          }) : ''}
        </div>
      ` : '<div class="empty-state" style="padding:24px 0;">回收桶暫時無帳目。</div>'}
    `);
    document.getElementById('modal-close').addEventListener('click', closeModal);
    if (!trash.length) return;

    const selectedIds = () => Array.from(document.querySelectorAll('[data-trash-select]:checked'))
      .map((input) => input.dataset.trashSelect);

    document.getElementById('trash-select-all').addEventListener('change', (event) => {
      document.querySelectorAll('[data-trash-select]').forEach((input) => {
        input.checked = event.currentTarget.checked;
      });
    });

    const restoreIds = async (ids) => {
      if (!ids.length) {
        showToast('請先選擇要還原的帳目', 'error');
        return;
      }
      const restoreRes = await LedgerApi.restoreTransactions(ids);
      applyReturnedTransactions(restoreRes.transactions || []);
      await refreshAutomationHealthState();
      updateTopbarChrome();
      renderCurrentView();
      showUndoToast(`已還原 ${restoreRes.restoredCount ?? ids.length} 筆帳目`, restoreRes.undo, render);
      await render();
    };

    const purgeIds = (ids) => {
      if (!ids.length) {
        showToast('請先選擇要永久清除的帳目', 'error');
        return;
      }
      const targets = trash.filter((tx) => ids.includes(tx.id));
      openConfirmModal({
        title: `永久清除 ${ids.length} 筆帳目？`,
        message: '此操作不能復原。只有在你明確確認後，系統才會永久刪除回收桶內的所選帳目。',
        detailsHtml: targets.slice(0, 5).map((tx) => `
          <div class="confirm-summary-row"><span class="confirm-summary-label">${escapeHtml(tx.date || '')}</span><span class="confirm-summary-val">${escapeHtml(tx.merchant || '未知商戶')} · ${formatHKD(tx.amount_hkd || 0)}</span></div>
        `).join(''),
        confirmLabel: '確認永久清除',
        onConfirm: async () => {
          const purgeRes = await LedgerApi.purgeTrash(ids);
          await refreshAutomationHealthState();
          renderCurrentView();
          showToast(`已永久清除 ${purgeRes.purgedCount ?? ids.length} 筆帳目`);
          await render();
        }
      });
    };

    document.getElementById('btn-trash-restore-selected').addEventListener('click', () => {
      restoreIds(selectedIds()).catch((err) => showToast(err.message || '還原失敗', 'error'));
    });
    document.getElementById('btn-trash-purge-selected').addEventListener('click', () => purgeIds(selectedIds()));
    document.querySelectorAll('[data-trash-restore]').forEach((btn) => {
      btn.addEventListener('click', () => {
        restoreIds([btn.dataset.trashRestore]).catch((err) => showToast(err.message || '還原失敗', 'error'));
      });
    });
    document.querySelectorAll('[data-trash-unmerge]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const res = await LedgerApi.unmergeTransaction(btn.dataset.trashUnmerge);
          applyReturnedTransactions(res.transactions || []);
          await refreshAutomationHealthState(); updateTopbarChrome(); renderCurrentView();
          showUndoToast('已取消合併並還原交易', res.undo, render);
          await render();
        } catch (err) { btn.disabled = false; showToast(err.message || '取消合併失敗', 'error'); }
      });
    });
    document.querySelectorAll('[data-trash-purge]').forEach((btn) => {
      btn.addEventListener('click', () => purgeIds([btn.dataset.trashPurge]));
    });
  };

  await render();
}

function auditActionLabel(action) {
  return {
    create_transaction: '建立帳目',
    update_transaction: '修改帳目',
    batch_update_transactions: '批量修改',
    verify_transaction: '核對帳目',
    batch_verify_transactions: '批量核對',
    categorize_transaction: '修改分類',
    batch_categorize_transactions: '批量改分類',
    triage_confirm: 'Triage 確認',
    triage_aa_split: 'Triage AA 拆帳',
    delete_transaction: '刪除帳目',
    batch_delete_transactions: '批量刪除',
    restore_transaction: '還原帳目',
    batch_restore_transactions: '批量還原',
    purge_transaction: '永久清除',
    settle_split: 'AA 結算',
    merge_duplicate: '合併重複通知',
    upgrade_octopus_placeholder: '八達通補填實數',
    revert_action_group: '復原操作', manual_merge_transactions: '手動合併', unmerge_transaction: '取消合併', link_refund: '連結退款', unlink_refund: '取消退款連結', import_csv: 'CSV 匯入', restore_backup_merge: '備份合併還原', restore_backup_replace: '備份取代還原', statement_adjustment: '月結單調整'
  }[action] || action || '操作';
}

function auditFieldLabel(field) {
  return {
    merchant: '商戶', date: '日期', category: '分類', type: '類型', status: '狀態',
    amount_hkd: '港幣金額', amount_orig: '原幣金額', currency: '幣別',
    recovered_hkd: '已收 AA', split_expected_hkd: '待收 AA', split_with: '拆帳對象',
    payment_method: '付款工具', note: '備註', tags: '標籤', deleted_at: '刪除時間',
    deleted_by: '刪除者', classification_source: '分類來源',
    classification_confidence: '分類信心度', classification_reason: '分類原因',
    linked_tx_id: '關聯帳目', category_allocations_json: '分類分配', refund_of_tx_id: '退款原交易', merged_into_id: '合併至', source: '來源', purged: '永久清除'
  }[field] || field;
}

function auditValueText(value) {
  if (value === '' || value === null || value === undefined) return '（空白）';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return String(value);
}

export async function openAuditLogModal() {
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">操作紀錄／Audit Log</h3>
      <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
    </div>
    <div class="empty-state" style="padding:24px 0;">正在讀取操作紀錄...</div>
  `);
  document.getElementById('modal-close').addEventListener('click', closeModal);

  const render = async () => {
    let res;
    try {
      res = await LedgerApi.listAuditLog(100);
    } catch (err) {
      showToast(err.message || '讀取操作紀錄失敗', 'error');
      return;
    }
    const entries = res.entries || [];
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">操作紀錄／Audit Log</h3>
        <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
      </div>
      <p class="trust-modal-note">只顯示被修改欄位、操作者同時間，不包含完整電郵、SMS、Token 或銀行帳戶秘密。</p>
      ${entries.length ? `<div class="audit-list">${entries.map((entry, entryIndex) => {
        const fields = Array.from(new Set([
          ...Object.keys(entry.before || {}),
          ...Object.keys(entry.after || {})
        ]));
        const canRevert = entry.action_group_id && !entry.reverted_at &&
          entry.action !== 'purge_transaction' &&
          (!entry.undo_expires_at || new Date(entry.undo_expires_at).getTime() >= Date.now());
        return collapsibleSection({
          id: `modal.audit-entry.${entry.id || entry.action_group_id || entryIndex}`,
          title: escapeHtml(auditActionLabel(entry.action)),
          subtitle: `${escapeHtml(formatRelativeTime(entry.occurred_at))} · ${escapeHtml(entry.actor || 'user')} · ${escapeHtml(entry.entity_id || '')}`,
          defaultOpen: false,
          className: 'audit-entry modal-collapsible',
          headingLevel: 4,
          headerActions: entry.reverted_at ? '<span class="tag">已復原</span>' : canRevert ? `<button class="btn btn-sm" data-audit-revert="${escapeHtml(entry.action_group_id)}" type="button">Undo</button>` : '',
          summary: fields.length ? `${fields.length} 個欄位變更：${escapeHtml(fields.slice(0, 3).map(auditFieldLabel).join('、'))}${fields.length > 3 ? '…' : ''}` : '無欄位變更摘要',
          content: fields.length ? `<div class="audit-diff-list">${fields.map((field) => `
            <div class="audit-diff-row">
              <span>${escapeHtml(auditFieldLabel(field))}</span>
              <span>${escapeHtml(auditValueText(entry.before ? entry.before[field] : ''))} → <strong>${escapeHtml(auditValueText(entry.after ? entry.after[field] : ''))}</strong></span>
            </div>`).join('')}</div>` : '<div class="audit-diff-row"><span>無欄位變更摘要</span></div>'
        });
      }).join('')}</div>` : '<div class="empty-state" style="padding:24px 0;">暫時無操作紀錄。</div>'}
    `);
    document.getElementById('modal-close').addEventListener('click', closeModal);
    document.querySelectorAll('[data-audit-revert]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = '復原中...';
        try {
          const revertRes = await LedgerApi.revertActionGroup(btn.dataset.auditRevert);
          applyReturnedTransactions(revertRes.transactions || []);
          if (revertRes.balanceSheetConfig) state.balanceSheetConfig = revertRes.balanceSheetConfig;
          if (Array.isArray(revertRes.netWorthSnapshots)) state.netWorthSnapshots = revertRes.netWorthSnapshots;
          await refreshAutomationHealthState();
          updateTopbarChrome();
          renderCurrentView();
          showToast(`已復原 ${revertRes.revertedCount || 0} 項操作`);
          await render();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Undo';
          showToast(err.message || '復原失敗', 'error');
        }
      });
    });
  };

  await render();
}


export function openEditModal(tx) {
  const activeCats = getActiveCategories();
  let selectedCat = tx.category || '其他';
  let selectedType = tx.type || 'expense';
  let selectedCurrency = String(tx.currency || 'HKD').toUpperCase();
  const pendingOctopus = isPendingOctopusAmount(tx);
  const initialMerchantVal =
    pendingOctopus && tx.merchant === '八達通消費（待補金額）'
      ? '八達通消費'
      : (tx.merchant || '');
  const defaultLearnRule = !isGenericPlaceholderMerchant(initialMerchantVal);
  const initialOrig = tx.amount_orig !== undefined && tx.amount_orig !== '' ? Number(tx.amount_orig) : (Number(tx.amount_hkd) || 0);
  const initialHkd = Number(tx.amount_hkd) || 0;
  let recovered = Number(tx.recovered_hkd) || 0;
  const initialExpected = Math.max(0, Number(tx.split_expected_hkd) || 0);
  const initialMarkPending = initialExpected > recovered;
  const dateVal = formatHktDate(tx.date || tx.timestamp || new Date());
  const counterparties = getRecentCounterparties(state.transactions);
  const recentTags = getRecentTags(state.transactions, state.defaultTripTag);
  const methodOptions = getAccountMethodOptions(state.accounts);
  const txCardLast4 = normalizeAccountLast4(tx.card_last4).split(',')[0].trim() || extractCardLast4(tx.payment_method);
  const resolvedPay = resolvePaymentMethodDisplay(tx, state.accounts || [], '');
  const hasPendingAa = computeSplitSummary(state.transactions).totalPending > 0;
  let allocations = parseCategoryAllocations(tx);
  const refundInfo = tx.type === 'expense' ? refundSummaryForTransaction(tx, state.transactions) : null;
  const refundCandidates = state.transactions.filter((item) => item.id !== tx.id && item.type === 'expense' && !isDeletedTransaction(item)).slice(0, 100);
  const isIncomeSettleCandidate =
    hasPendingAa &&
    (tx.type === 'income' || tx.source === 'payme' || tx.source === 'fps');
  const hasAdvancedEditData = Boolean(tx.split_with || initialExpected > 0 || recovered > 0 || tx.tags || tx.note || allocations.length > 1 || tx.refund_of_tx_id || tx.linked_tx_id);
  const advancedEditSummary = [
    initialExpected > recovered ? `AA 待收 ${formatHKD(Math.max(0, initialExpected - recovered), { decimals: 0 })}` : recovered > 0 ? `已收 AA ${formatHKD(recovered, { decimals: 0 })}` : '未設定 AA',
    allocations.length > 1 ? `多分類 ${allocations.length} 項` : '單一分類',
    tx.tags ? `標籤 ${tx.tags}` : '未有標籤'
  ].join(' · ');

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">編輯帳目 · 外幣 / AA 拆帳 / 標籤</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    ${
      pendingOctopus
        ? `<div class="pending-amount-banner">🚇 八達通拍卡待補金額 — 請輸入實際銀碼（可順手填寫商戶或分類）</div>`
        : ''
    }

    ${
      isIncomeSettleCandidate
        ? `<button id="btn-settle-from-edit" class="btn btn-sm" style="width:100%;margin-bottom:14px;border-color:rgba(16,185,129,0.45);color:var(--text-emerald);background:rgba(16,185,129,0.1);" type="button">🤝 將此入帳結算為 AA 找數 (1對多)</button>`
        : ''
    }

    <div class="seg-tabs" style="grid-template-columns: repeat(5, 1fr); margin-bottom:14px;">
      <button class="seg-tab ${selectedType === 'expense' ? 'active' : ''}" data-edit-type="expense" type="button">支出</button>
      <button class="seg-tab ${selectedType === 'investment' ? 'active' : ''}" data-edit-type="investment" type="button">投資</button>
      <button class="seg-tab ${selectedType === 'transfer' ? 'active' : ''}" data-edit-type="transfer" type="button">轉帳</button>
      <button class="seg-tab ${selectedType === 'income' ? 'active' : ''}" data-edit-type="income" type="button">收入</button>
      <button class="seg-tab ${selectedType === 'refund' ? 'active' : ''}" data-edit-type="refund" type="button">退款</button>
    </div>

    <div class="form-grid" style="margin-bottom:12px;">
      <div class="form-field">
        <label class="field-label" for="edit-merchant">商戶名稱</label>
        <input id="edit-merchant" class="input" value="${escapeHtml(initialMerchantVal)}" />
      </div>
      <div class="form-field">
        <label class="field-label" for="edit-date">日期</label>
        <input id="edit-date" class="input" type="date" value="${escapeHtml(dateVal)}" />
      </div>
      <div class="form-field full">
        <label class="field-label" for="edit-method">付款工具 / 帳戶</label>
        <input id="edit-method" class="input" list="edit-method-list" value="${escapeHtml(tx.payment_method || '')}" placeholder="例如：HSBC Red、HSBC EveryMile、PayMe、八達通" />
        <datalist id="edit-method-list">
          ${methodOptions.map((m) => `<option value="${escapeHtml(m)}"></option>`).join('')}
        </datalist>
        ${txCardLast4 ? `<div class="field-hint" style="margin-top:4px;font-size:11.5px;color:var(--text-muted);">識別卡尾：<strong class="num">*${escapeHtml(txCardLast4)}</strong>${resolvedPay.accountName ? ` · 對應帳戶「${escapeHtml(resolvedPay.accountName)}」` : ' · 尚未對應帳戶，可於設定頁填入尾號'}</div>` : ''}
      </div>
      <div class="form-field full">
        <label class="field-label">幣別快捷切換</label>
        ${renderCurrencyPicker('edit', selectedCurrency)}
      </div>
      <div class="form-field" id="edit-orig-wrap">
        <label class="field-label" id="edit-orig-label" for="edit-amount-orig">金額 (${escapeHtml(selectedCurrency)})</label>
        <input id="edit-amount-orig" class="input num" type="text" inputmode="decimal" value="${pendingOctopus ? '' : initialOrig}" ${pendingOctopus ? 'placeholder="例如：17.00 或 48+17"' : ''} />
      </div>
      <div class="form-field" id="edit-hkd-wrap" style="${selectedCurrency === 'HKD' ? 'display:none;' : ''}">
        <label class="field-label" for="edit-amount-hkd">折合港幣 (HKD，可手動微調)</label>
        <input id="edit-amount-hkd" class="input num" type="text" inputmode="decimal" value="${initialHkd}" />
      </div>
    </div>

    <div id="edit-fx-hint" class="fx-hint-box" style="${selectedCurrency === 'HKD' ? 'display:none;' : ''}"></div>

    <div style="margin-bottom:14px;">
      <div id="edit-cat-chips-wrap" style="${selectedType === 'transfer' || selectedType === 'income' || selectedType === 'investment' ? 'display:none;' : ''}">
        <div class="field-label" style="margin-bottom:8px;">快速選擇分類</div>
        <div class="chip-row" id="edit-cat-chips">
          ${activeCats.map((c) => `<button class="chip ${selectedCat === c.id ? 'active' : ''}" data-pick-cat="${escapeHtml(c.id)}" type="button">${escapeHtml(c.label)}</button>`).join('')}
        </div>
      </div>
      <label id="edit-learn-wrap" style="display:${selectedType === 'income' ? 'none' : 'flex'};align-items:center;gap:8px;font-size:12.5px;color:var(--text-secondary);margin-top:10px;cursor:pointer;">
        <input id="edit-learn-rule" type="checkbox" ${defaultLearnRule ? 'checked' : ''} />
        記住此商戶分類規則（下次自動套用）
      </label>
    </div>

    ${collapsibleSection({
      id: 'modal.edit-advanced',
      title: '進階設定：AA、標籤、多分類同來源',
      subtitle: '基本商戶、日期、金額同分類保持顯示；其餘設定可收起',
      defaultOpen: hasAdvancedEditData,
      className: 'modal-collapsible',
      headingLevel: 4,
      summary: escapeHtml(advancedEditSummary),
      content: `
    <div class="aa-box" style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap;">
        <span style="font-size:12.5px;font-weight:700;color:var(--text-indigo);">AA 夾錢 / 待收拆帳</span>
        <div style="display:flex;gap:10px;align-items:center;">
          <span id="aa-pending-preview" class="num" style="font-size:12px;font-weight:700;color:var(--text-amber);">${initialExpected > recovered ? `待收：${formatHKD(Math.max(0, initialExpected - recovered))}` : ''}</span>
          <span id="aa-net-preview" class="num" style="font-size:13px;font-weight:700;color:var(--text-emerald);">個人實付：${formatHKD(calculateNetShare(initialHkd, recovered))}</span>
        </div>
      </div>
      <div class="chip-row" style="margin-bottom:8px;">
        <button class="chip" data-split-div="1" type="button">全額自付</button>
        <button class="chip" data-split-div="2" type="button">2 人平分</button>
        <button class="chip" data-split-div="3" type="button">3 人平分</button>
        <button class="chip" data-split-div="4" type="button">4 人平分</button>
      </div>
      <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);margin-bottom:10px;cursor:pointer;">
        <input id="edit-mark-pending" type="checkbox" ${initialMarkPending ? 'checked' : ''} />
        未收款（點擊平分掣時標記為「待對方找數」，不計為已收）
      </label>
      <div class="form-grid">
        <div class="form-field">
          <label class="field-label" for="edit-split-with">拆帳對象</label>
          <input id="edit-split-with" class="input" value="${escapeHtml(tx.split_with || '')}" placeholder="例如：Abbie" />
        </div>
        <div class="form-field">
          <label class="field-label" for="edit-split-expected">應收對方金額 (HKD)</label>
          <input id="edit-split-expected" class="input num" type="text" inputmode="decimal" value="${initialExpected}" />
        </div>
        <div class="form-field full">
          <label class="field-label" for="edit-recovered">已收返朋友款項 (HKD · 現金收付制)</label>
          <input id="edit-recovered" class="input num" type="text" inputmode="decimal" value="${recovered}" />
        </div>
      </div>
      ${
        counterparties.length
          ? `<div class="chip-row" style="margin-top:8px;">
              ${counterparties.map((p) => `<button class="chip ${(tx.split_with || '').trim() === p ? 'active' : ''}" data-pick-person="${escapeHtml(p)}" type="button">${escapeHtml(p)}</button>`).join('')}
            </div>`
          : ''
      }
    </div>

    <div class="form-grid" style="margin-bottom:14px;">
      <div class="form-field full">
        <label class="field-label" for="edit-tags">行程／專案標籤（逗號或空格分隔，不用打 #）</label>
        <input id="edit-tags" class="input" value="${escapeHtml(tx.tags || '')}" placeholder="例如：東京2026, 家居日用" />
        ${
          recentTags.length
            ? `<div class="chip-row" style="margin-top:6px;">
                ${recentTags.map((tg) => `<button class="chip" data-pick-edit-tag="${escapeHtml(tg)}" type="button">#${escapeHtml(tg)}</button>`).join('')}
              </div>`
            : ''
        }
      </div>
      <div class="form-field full">
        <label class="field-label" for="edit-note">備註</label>
        <input id="edit-note" class="input" value="${escapeHtml(tx.note || '')}" placeholder="例如：3人晚餐、已收 PayMe" />
      </div>
    </div>


    <section class="allocation-editor" aria-label="多分類分配">
      <div class="allocation-head"><div><strong>多分類分配</strong><small>一筆交易可拆入多個分類；總額必須等於港幣總額，AA／退款會按比例分攤。</small></div><button id="btn-add-allocation" class="btn btn-sm" type="button">+ 加入分類</button></div>
      <div id="allocation-rows"></div>
      <div class="allocation-foot"><span id="allocation-remaining" class="num"></span><button id="btn-clear-allocations" class="btn btn-sm" type="button">清除分配（單一分類）</button></div>
    </section>

    ${tx.type === 'expense' && refundInfo ? `<div class="refund-summary-box num">原交易總額 ${formatHKD(refundInfo.grossHkd)} · 已退款 ${formatHKD(refundInfo.refundedHkd)} · 淨額 ${formatHKD(refundInfo.netHkd)} · 尚可退款 ${formatHKD(refundInfo.remainingHkd)}</div>` : ''}
    <div id="edit-refund-link-wrap" class="form-field full refund-link-field" style="${selectedType === 'refund' ? '' : 'display:none;'}"><label class="field-label" for="edit-refund-original">連結原消費交易</label><select id="edit-refund-original" class="input"><option value="">未連結</option>${refundCandidates.map((item) => `<option value="${escapeHtml(item.id)}" ${tx.refund_of_tx_id === item.id ? 'selected' : ''}>${escapeHtml(item.date || '')} ${escapeHtml(item.merchant || '消費')} ${formatHKD(item.amount_hkd || 0, { decimals: 0 })}</option>`).join('')}</select><small>儲存時會驗證退款唔超過原交易尚可退款金額。</small></div>

    <div class="attachment-reserved" aria-disabled="true">
      <strong>收據附件：未啟用</strong>
      <span>為保障私隱，Google Drive 收據原圖保留尚未啟用；需要你先確認 Drive 資料夾、權限同保留期。OCR 後唔會將原圖 base64 存入 Sheets。</span>
      <button class="btn btn-sm" type="button" disabled>上載附件（待確認）</button>
    </div>

    ${classificationHtml(tx)}

    ${
      tx.source || tx.payment_method || tx.merchant_raw || tx.linked_tx_id
        ? `
      <div class="raw-preview-box">
        <div class="raw-preview-meta">
          <span class="tag">${escapeHtml(getSourceMeta(tx.source).label)}</span>
          ${tx.payment_method ? `<span>${escapeHtml(tx.payment_method)}</span>` : ''}
          ${txCardLast4 ? `<span class="tag num">*${escapeHtml(txCardLast4)}</span>` : ''}
          ${dateVal ? `<span>· ${escapeHtml(dateVal)}${formatHktTime(tx.timestamp) ? ` ${escapeHtml(formatHktTime(tx.timestamp))}` : ''}</span>` : ''}
          ${tx.linked_tx_id ? `<span class="tag aa">關聯：${escapeHtml(tx.linked_tx_id)}</span>` : ''}
        </div>
        ${tx.merchant_raw ? `<div class="raw-preview-text">${escapeHtml(tx.merchant_raw)}</div>` : ''}
      </div>
    `
        : ''
    }

      `
    })}
    <div style="display:flex;justify-content:space-between;gap:10px;">
      <button id="btn-delete-tx" class="btn btn-danger" type="button">刪除</button>
      <button id="btn-save-tx" class="btn btn-primary" style="flex:1;" type="button">儲存並確認</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);

  const settleFromEditBtn = document.getElementById('btn-settle-from-edit');
  if (settleFromEditBtn) {
    settleFromEditBtn.addEventListener('click', async () => {
      const { openSettleSplitModal } = await import('./m3-modals.js');
      openSettleSplitModal(tx);
    });
  }

  const origInput = document.getElementById('edit-amount-orig');
  const hkdInput = document.getElementById('edit-amount-hkd');
  attachMathInput(origInput, { prefix: () => (selectedCurrency === 'HKD' ? 'HK$' : selectedCurrency) });
  attachMathInput(hkdInput, { prefix: 'HK$', allowToolbar: false });
  attachMathInput(document.getElementById('edit-split-expected'), { prefix: 'HK$', allowToolbar: false });
  attachMathInput(document.getElementById('edit-recovered'), { prefix: 'HK$', allowToolbar: false });
  const hkdWrap = document.getElementById('edit-hkd-wrap');
  const origLabel = document.getElementById('edit-orig-label');
  const fxHintEl = document.getElementById('edit-fx-hint');

  const getCurrentHkdGross = () => {
    if (selectedCurrency === 'HKD') return readMathValue(origInput, 0);
    return readMathValue(hkdInput, 0);
  };

  const updatePreview = () => {
    const g = getCurrentHkdGross();
    const r = readMathValue('edit-recovered', 0);
    const exp = readMathValue('edit-split-expected', 0);
    const pend = computePendingSplitHkd({ split_expected_hkd: exp, recovered_hkd: r });
    document.getElementById('aa-net-preview').textContent = `個人實付：${formatHKD(calculateNetShare(g, r))}`;
    document.getElementById('aa-pending-preview').textContent = pend > 0 ? `待收：${formatHKD(pend)}` : '';
  };

  const syncFxHint = (recalcHkd = false) => {
    const meta = CURRENCIES[selectedCurrency] || { code: selectedCurrency, symbol: selectedCurrency };
    origLabel.textContent = selectedCurrency === 'HKD'
      ? '帳單總額 (HKD)'
      : `原幣金額 (${selectedCurrency} ${meta.symbol})`;

    const origVal = readMathValue(origInput, 0);
    if (selectedCurrency === 'HKD') {
      hkdWrap.style.display = 'none';
      fxHintEl.style.display = 'none';
      hkdInput.value = origVal;
    } else {
      hkdWrap.style.display = 'flex';
      fxHintEl.style.display = 'flex';
      const { amount_hkd, fx_rate } = convertToHkd(origVal, selectedCurrency, state.fxRates);
      if (recalcHkd) {
        hkdInput.value = amount_hkd;
      }
      const shownHkd = readMathValue(hkdInput, 0) || amount_hkd;
      fxHintEl.innerHTML = `<span>即時參考匯率：1 ${escapeHtml(selectedCurrency)} ≈ HK$${fx_rate}</span><strong class="num">${formatCurrencyAmount(origVal, selectedCurrency)} → ${formatHKD(shownHkd)}</strong>`;
    }
    updatePreview();
  };

  bindCurrencyPicker('edit', selectedCurrency, (nextCode) => {
    selectedCurrency = nextCode;
    origInput.dispatchEvent(new Event('input', { bubbles: true }));
  });

  origInput.addEventListener('input', () => syncFxHint(true));
  hkdInput.addEventListener('input', () => syncFxHint(false));
  document.getElementById('edit-recovered').addEventListener('input', updatePreview);
  document.getElementById('edit-split-expected').addEventListener('input', updatePreview);
  syncFxHint(false);

  const allocationRowsEl = document.getElementById('allocation-rows');
  const updateAllocationSummary = () => {
    const gross = getCurrentHkdGross();
    const total = allocations.reduce((sum, item) => sum + (Number(item.amount_hkd) || 0), 0);
    const remaining = Math.round((gross - total) * 100) / 100;
    const remEl = document.getElementById('allocation-remaining');
    if (remEl) {
      remEl.textContent = allocations.length ? `已分配 ${formatHKD(total)} · 尚差 ${formatHKD(remaining, { signed: true })}` : '';
    }
  };
  const renderAllocations = () => {
    allocationRowsEl.innerHTML = allocations.length ? allocations.map((item, idx) => `
      <div class="allocation-row">
        <select class="input" data-allocation-cat="${idx}" aria-label="分配分類 ${idx + 1}">${activeCats.map((c) => `<option value="${escapeHtml(c.id)}" ${item.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}</select>
        <input class="input num" data-allocation-amt="${idx}" type="number" min="0" step="0.01" value="${item.amount_hkd}" aria-label="分配金額 ${idx + 1}" />
        <button class="btn btn-sm btn-danger" data-allocation-remove="${idx}" type="button" aria-label="移除分配 ${idx + 1}">移除</button>
      </div>`).join('') : '<div class="allocation-empty">目前使用單一分類；加入第二個分類後會按分配入統計。</div>';
    updateAllocationSummary();
    allocationRowsEl.querySelectorAll('[data-allocation-cat]').forEach((el) => el.addEventListener('change', () => {
      const i = Number(el.dataset.allocationCat);
      if (allocations[i]) allocations[i].category = el.value;
    }));
    allocationRowsEl.querySelectorAll('[data-allocation-amt]').forEach((el) => el.addEventListener('input', () => {
      const i = Number(el.dataset.allocationAmt);
      if (!allocations[i]) return;
      const val = Number(el.value);
      allocations[i].amount_hkd = Number.isFinite(val) && val >= 0 ? val : 0;
      updateAllocationSummary();
    }));
    allocationRowsEl.querySelectorAll('[data-allocation-remove]').forEach((el) => el.addEventListener('click', () => { allocations.splice(Number(el.dataset.allocationRemove), 1); renderAllocations(); }));
  };
  document.getElementById('btn-add-allocation').addEventListener('click', () => {
    const gross = getCurrentHkdGross();
    if (!allocations.length) allocations = [{ category: selectedCat, amount_hkd: gross }];
    allocations.push({ category: (activeCats.find((c) => c.id !== allocations[0].category) || activeCats[0] || {}).id || '其他', amount_hkd: 0 });
    renderAllocations();
  });
  document.getElementById('btn-clear-allocations').addEventListener('click', () => { allocations = []; renderAllocations(); });
  origInput.addEventListener('input', updateAllocationSummary);
  hkdInput.addEventListener('input', updateAllocationSummary);
  renderAllocations();
  if (pendingOctopus) {
    setTimeout(() => origInput.focus(), 50);
  }

  document.querySelectorAll('[data-edit-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedType = btn.dataset.editType;
      document.querySelectorAll('[data-edit-type]').forEach((b) => b.classList.toggle('active', b === btn));
      if (selectedType === 'transfer') selectedCat = '內部轉帳';
      else if (selectedType === 'income') selectedCat = '收入';
      else if (selectedType === 'investment') selectedCat = '投資儲蓄';
      else if (selectedCat === '內部轉帳' || selectedCat === '收入' || selectedCat === '投資儲蓄') selectedCat = '其他';

      const catWrap = document.getElementById('edit-cat-chips-wrap');
      if (catWrap) {
        catWrap.style.display = (selectedType === 'transfer' || selectedType === 'income' || selectedType === 'investment') ? 'none' : 'block';
      }
      const learnWrap = document.getElementById('edit-learn-wrap');
      if (learnWrap) learnWrap.style.display = selectedType === 'income' ? 'none' : 'flex';
      const refundWrap = document.getElementById('edit-refund-link-wrap');
      if (refundWrap) refundWrap.style.display = selectedType === 'refund' ? 'flex' : 'none';
    });
  });

  document.querySelectorAll('[data-pick-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCat = btn.dataset.pickCat;
      document.querySelectorAll('[data-pick-cat]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('[data-pick-person]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('edit-split-with').value = btn.dataset.pickPerson;
      document.querySelectorAll('[data-pick-person]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('[data-pick-edit-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = document.getElementById('edit-tags');
      const curList = parseTagsList(inp.value);
      const targetTag = btn.dataset.pickEditTag;
      if (curList.includes(targetTag)) {
        inp.value = curList.filter((t) => t !== targetTag).join(',');
      } else {
        inp.value = normalizeTagsString([...curList, targetTag]);
      }
    });
  });

  document.querySelectorAll('[data-split-div]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const div = Number(btn.dataset.splitDiv);
      const g = getCurrentHkdGross();
      const myPart = Math.round((g / div) * 100) / 100;
      const shareToCollect = Math.round((g - myPart) * 100) / 100;
      if (div === 1) {
        document.getElementById('edit-recovered').value = 0;
        document.getElementById('edit-split-expected').value = 0;
      } else if (document.getElementById('edit-mark-pending').checked) {
        document.getElementById('edit-split-expected').value = shareToCollect;
      } else {
        document.getElementById('edit-recovered').value = shareToCollect;
        document.getElementById('edit-split-expected').value = shareToCollect;
      }
      updatePreview();
    });
  });

  const saveTxBtn = document.getElementById('btn-save-tx');
  saveTxBtn.addEventListener('click', async () => {
    if (saveTxBtn.disabled) return;
    const origBtnText = saveTxBtn.textContent;
    saveTxBtn.disabled = true;
    saveTxBtn.textContent = '儲存中...';
    try {
      const nextOrig = readMathValue(origInput, NaN);
      const keepPendingOctopusDraft =
        pendingOctopus &&
        tx.status === 'needs_review' &&
        Number(nextOrig) === 0 &&
        String(origInput.value || '').trim() === '0';
      if (pendingOctopus && selectedType === 'expense' && (!Number.isFinite(nextOrig) || (nextOrig <= 0 && !keepPendingOctopusDraft))) {
        showToast('請輸入大於 0 的實際金額', 'error');
        origInput.focus();
        return;
      }
      if (!pendingOctopus && (!Number.isFinite(nextOrig) || nextOrig <= 0)) {
        showToast('請輸入大於 0 的有效金額', 'error');
        origInput.focus();
        return;
      }
      const nextHkd = selectedCurrency === 'HKD'
        ? nextOrig
        : (readMathValue(hkdInput, 0) || convertToHkd(nextOrig, selectedCurrency, state.fxRates).amount_hkd);
      if (!keepPendingOctopusDraft && (!Number.isFinite(nextHkd) || nextHkd <= 0)) {
        showToast('請輸入大於 0 的折合港幣金額', 'error');
        return;
      }
      const nextDate = document.getElementById('edit-date').value || dateVal;
      const rawNote = document.getElementById('edit-note').value.trim();
      const cleanedNote =
        pendingOctopus && nextOrig > 0 && rawNote === '八達通拍卡（系統未回傳金額，請補填實付銀碼）'
          ? ''
          : rawNote;
      const updates = {
        type: selectedType,
        date: nextDate,
        merchant: document.getElementById('edit-merchant').value.trim() || initialMerchantVal || tx.merchant,
        payment_method: document.getElementById('edit-method').value.trim() || tx.payment_method || '',
        currency: selectedCurrency,
        amount_orig: nextOrig,
        amount_hkd: nextHkd,
        recovered_hkd: Math.max(0, readMathValue('edit-recovered', 0)),
        split_with: document.getElementById('edit-split-with').value.trim(),
        split_expected_hkd: Math.max(0, readMathValue('edit-split-expected', 0)),
        tags: normalizeTagsString(document.getElementById('edit-tags').value),
        category: selectedType === 'transfer' ? '內部轉帳' : selectedType === 'income' ? '收入' : selectedType === 'investment' ? '投資儲蓄' : selectedCat,
        note: cleanedNote
      };
      if (keepPendingOctopusDraft) updates.status = 'needs_review';
      if (allocations.length) {
        const check = normalizeCategoryAllocations(allocations, nextHkd, selectedCat);
        if (!check.valid) { showToast(`分類分配尚差 ${formatHKD(check.remaining, { signed: true })}，請調整至等於總額`, 'error'); return; }
        updates.category_allocations_json = JSON.stringify(check.allocations);
        updates.category = check.allocations[0].category;
      } else {
        updates.category_allocations_json = '';
      }
      const learnRule = selectedType !== 'income' && document.getElementById('edit-learn-rule').checked;
      const res = await LedgerApi.updateTransaction(tx.id, updates, {
        learnRule,
        auditAction: updates.category !== tx.category ? 'categorize_transaction' : 'update_transaction',
        undoLabel: '復原修改'
      }, state.fxRates);
      const idx = state.transactions.findIndex((item) => item.id === tx.id);
      if (idx !== -1 && res.transaction) state.transactions[idx] = res.transaction;
      if (res.rules) state.rules = res.rules;
      if (selectedType === 'refund') {
        const originalId = document.getElementById('edit-refund-original')?.value || '';
        if (originalId !== (tx.refund_of_tx_id || '')) {
          const linkRes = await LedgerApi.linkRefund(tx.id, originalId);
          applyReturnedTransactions(linkRes.transactions || []);
        }
      }

      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showUndoToast(learnRule ? '已儲存帳目並學習商戶規則' : '已更新帳目', res.undo);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (document.body.contains(saveTxBtn)) {
        saveTxBtn.disabled = false;
        saveTxBtn.textContent = origBtnText;
      }
    }
  });

  document.getElementById('btn-delete-tx').addEventListener('click', () => {
    const net = tx.my_share_hkd ?? calculateNetShare(tx.amount_hkd, tx.recovered_hkd);
    openConfirmModal({
      title: '將此筆帳目移至回收桶？',
      message: '帳目會即時從帳本與統計中移除，但會保留在回收桶至少 30 日，可隨時還原；系統不會自動永久刪除。',
      detailsHtml: `
        <div class="confirm-summary-row"><span class="confirm-summary-label">商戶 / 項目</span><span class="confirm-summary-val">${escapeHtml(tx.merchant || '未知商戶')}</span></div>
        <div class="confirm-summary-row"><span class="confirm-summary-label">日期 / 分類</span><span class="confirm-summary-val">${escapeHtml(tx.date || '')} · ${escapeHtml(tx.category || '其他')}</span></div>
        <div class="confirm-summary-row"><span class="confirm-summary-label">金額</span><span class="confirm-summary-val num">${formatHKD(net)}</span></div>
      `,
      confirmLabel: '移至回收桶',
      onConfirm: async () => {
        const res = await LedgerApi.deleteTransaction(tx.id);
        state.transactions = state.transactions.filter((item) => item.id !== tx.id);
        state.trashCount = (Number(state.trashCount) || 0) + (Number(res.deletedCount) || 0);
        closeModal();
        updateTopbarChrome();
        renderCurrentView();
        showUndoToast('已移至回收桶', res.undo);
      }
    });
  });
}

export function openQuickAddModal() {
  const activeCats = getActiveCategories();
  let txType = 'expense';
  let selectedCat = (activeCats[0] && activeCats[0].id) || '餐飲';
  let selectedCurrency = 'HKD';
  const today = formatHktDate(new Date());
  const methodOptions = getAccountMethodOptions(state.accounts);
  const counterparties = getRecentCounterparties(state.transactions);
  const recentTags = getRecentTags(state.transactions, state.defaultTripTag);
  const canUseOcr = state.mode === 'live' && Boolean(state.capabilities && state.capabilities.hasGemini);
  let ocrClassification = null;
  const hasPrefilledExtras = Boolean(state.defaultTripTag);
  const quickExtrasSummaryText = () => {
    const splitWith = document.getElementById('add-split-with')?.value.trim() || '';
    const splitExp = readMathValue('add-split-expected', 0);
    const rec = readMathValue('add-recovered', 0);
    const tags = normalizeTagsString(document.getElementById('add-tags')?.value || state.defaultTripTag || '');
    const parts = [];
    if (splitWith || splitExp > 0 || rec > 0) {
      parts.push(splitExp > 0 ? `AA 待收 HK$${splitExp.toFixed(0)}` : rec > 0 ? `AA 已收 HK$${rec.toFixed(0)}` : `AA：${splitWith}`);
    } else {
      parts.push('個人全額');
    }
    if (tags) parts.push(`#${tags.split(',')[0]}`);
    return parts.join(' · ');
  };

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">3 秒快速補記</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    ${
      canUseOcr
        ? `
      <div class="ocr-banner" id="ocr-upload-box">
        <input id="ocr-file-input" type="file" accept="image/*" style="display:none;" />
        <button id="btn-ocr-receipt" class="btn btn-sm" type="button" style="width:100%;justify-content:center;">📷 掃描收據 / 截圖自動填寫</button>
        <div id="ocr-status-box" class="ocr-status" style="display:none;"></div>
      </div>
    `
        : ''
    }

    <div class="seg-tabs" style="grid-template-columns: repeat(4, 1fr); margin-bottom:14px;">
      <button class="seg-tab active" data-add-type="expense" type="button">支出</button>
      <button class="seg-tab" data-add-type="investment" type="button">投資儲蓄</button>
      <button class="seg-tab" data-add-type="income" type="button">收入 / 出糧</button>
      <button class="seg-tab" data-add-type="transfer" type="button">內部轉帳</button>
    </div>

    <div class="form-grid" style="margin-bottom:12px;">
      <div class="form-field full">
        <label class="field-label">幣別快捷切換</label>
        ${renderCurrencyPicker('add', selectedCurrency)}
      </div>
      <div class="form-field">
        <label class="field-label" id="add-amount-label" for="add-amount">金額 (HKD)</label>
        <input id="add-amount" class="input num" type="text" inputmode="decimal" placeholder="0.00 或 253/2" autofocus style="font-size:20px;font-weight:700;" />
      </div>
      <div class="form-field">
        <label class="field-label" for="add-merchant">商戶 / 項目</label>
        <input id="add-merchant" class="input" placeholder="例如：現金茶餐廳、月供 ETF" />
      </div>
      <div class="form-field">
        <label class="field-label" for="add-method">付款工具 / 帳戶</label>
        <select id="add-method" class="input">
          ${methodOptions.map((m) => `<option value="${escapeHtml(m)}" ${m === '現金' ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label class="field-label" for="add-date">日期</label>
        <input id="add-date" class="input" type="date" value="${today}" />
      </div>
    </div>

    <div id="add-fx-preview" class="fx-hint-box" style="display:none;"></div>

    <div id="add-cat-section" style="margin-bottom:14px;">
      <div class="field-label" style="margin-bottom:8px;">分類</div>
      <div class="chip-row">
        ${activeCats.map((c) => `<button class="chip ${selectedCat === c.id ? 'active' : ''}" data-add-cat="${escapeHtml(c.id)}" type="button">${escapeHtml(c.label)}</button>`).join('')}
      </div>
    </div>

    ${collapsibleSection({
      id: 'modal.quick-add-extras',
      title: 'AA 拆帳與 #標籤（選填）',
      defaultOpen: hasPrefilledExtras,
      className: 'modal-collapsible',
      headingLevel: 4,
      summary: `<span id="quick-add-extras-summary">${escapeHtml(state.defaultTripTag ? `個人全額 · #${state.defaultTripTag}` : '個人全額')}</span>`,
      content: `
        <div class="chip-row" style="margin-bottom:10px;">
          <button class="chip active" data-add-split-mode="full" type="button">個人全額</button>
          <button class="chip" data-add-split-mode="half-pending" type="button">÷2 待收</button>
          <button class="chip" data-add-split-mode="half-received" type="button">÷2 已收</button>
        </div>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="form-field">
            <label class="field-label" for="add-split-with">拆帳對象</label>
            <input id="add-split-with" class="input" placeholder="例如：Abbie" />
          </div>
          <div class="form-field">
            <label class="field-label" for="add-split-expected">待對方找數 (HKD)</label>
            <input id="add-split-expected" class="input num" type="text" inputmode="decimal" value="0" />
          </div>
          <div class="form-field full">
            <label class="field-label" for="add-recovered">已收 AA 款項 (HKD)</label>
            <input id="add-recovered" class="input num" type="text" inputmode="decimal" value="0" />
          </div>
          ${
            counterparties.length
              ? `<div class="form-field full">
                  <div class="chip-row">
                    ${counterparties.map((p) => `<button class="chip" data-add-person="${escapeHtml(p)}" type="button">${escapeHtml(p)}</button>`).join('')}
                  </div>
                </div>`
              : ''
          }
          <div class="form-field full">
            <label class="field-label" for="add-tags">行程／專案標籤（預設套用目前行程）</label>
            <input id="add-tags" class="input" value="${escapeHtml(state.defaultTripTag || '')}" placeholder="例如：東京2026" />
            ${
              recentTags.length
                ? `<div class="chip-row" style="margin-top:6px;">
                    ${recentTags.map((tg) => `<button class="chip" data-pick-add-tag="${escapeHtml(tg)}" type="button">#${escapeHtml(tg)}</button>`).join('')}
                  </div>`
                : ''
            }
          </div>
        </div>
      `
    })}

    <div class="form-grid" style="margin-bottom:16px;">
      <div class="form-field full">
        <label class="field-label" for="add-note">備註（選填）</label>
        <input id="add-note" class="input" placeholder="備註..." />
      </div>
    </div>

    <button id="btn-submit-add" class="btn btn-primary" style="width:100%;" type="button">寫入帳本</button>
  `);

  const quickExtrasSection = document.querySelector('#modal-panel [data-collapsible-id="modal.quick-add-extras"]');
  if (quickExtrasSection) {
    const bodyEl = quickExtrasSection.querySelector(':scope > .collapsible-body');
    const toggleEl = quickExtrasSection.querySelector('[data-collapse-toggle="modal.quick-add-extras"]');
    quickExtrasSection.classList.toggle('is-open', hasPrefilledExtras);
    quickExtrasSection.classList.toggle('is-closed', !hasPrefilledExtras);
    if (bodyEl) bodyEl.hidden = !hasPrefilledExtras;
    if (toggleEl) toggleEl.setAttribute('aria-expanded', hasPrefilledExtras ? 'true' : 'false');
  }
  const syncQuickExtrasSummary = () => {
    const el = document.getElementById('quick-add-extras-summary');
    if (el) el.textContent = quickExtrasSummaryText();
  };

  document.getElementById('modal-close').addEventListener('click', closeModal);

  const updateFxHint = () => {
    const amt = readMathValue('add-amount', 0);
    const meta = CURRENCIES[selectedCurrency] || { code: selectedCurrency, symbol: selectedCurrency };
    document.getElementById('add-amount-label').textContent =
      selectedCurrency === 'HKD' ? '金額 (HKD)' : `金額 (${selectedCurrency} ${meta.symbol})`;

    const hint = document.getElementById('add-fx-preview');
    if (selectedCurrency !== 'HKD') {
      const { amount_hkd, fx_rate } = convertToHkd(amt, selectedCurrency, state.fxRates);
      hint.style.display = 'flex';
      hint.innerHTML = amt > 0
        ? `<span>即時參考匯率 1 ${escapeHtml(selectedCurrency)} ≈ HK$${fx_rate}</span><strong class="num">約折合 ${formatHKD(amount_hkd)}</strong>`
        : `<span>已切換為 ${escapeHtml(meta.label || selectedCurrency)}（1 ${escapeHtml(selectedCurrency)} ≈ HK$${fx_rate}）</span>`;
    } else {
      hint.style.display = 'none';
      hint.innerHTML = '';
    }
  };

  const currencyCtrl = bindCurrencyPicker('add', selectedCurrency, (nextCode) => {
    selectedCurrency = nextCode;
    document.getElementById('add-amount')?.dispatchEvent(new Event('input', { bubbles: true }));
  });

  const setAddType = (nextType) => {
    txType = nextType;
    document.querySelectorAll('[data-add-type]').forEach((b) => b.classList.toggle('active', b.dataset.addType === nextType));
    document.getElementById('add-cat-section').style.display = txType === 'expense' ? 'block' : 'none';
  };

  const setAddCategory = (catId) => {
    selectedCat = catId;
    document.querySelectorAll('[data-add-cat]').forEach((b) => b.classList.toggle('active', b.dataset.addCat === catId));
  };

  attachMathInput(document.getElementById('add-amount'), {
    prefix: () => (selectedCurrency === 'HKD' ? 'HK$' : selectedCurrency)
  });
  attachMathInput(document.getElementById('add-split-expected'), { prefix: 'HK$', allowToolbar: false });
  attachMathInput(document.getElementById('add-recovered'), { prefix: 'HK$', allowToolbar: false });
  document.getElementById('add-amount').addEventListener('input', updateFxHint);

  document.querySelectorAll('[data-add-type]').forEach((btn) => {
    btn.addEventListener('click', () => setAddType(btn.dataset.addType));
  });

  document.querySelectorAll('[data-add-cat]').forEach((btn) => {
    btn.addEventListener('click', () => setAddCategory(btn.dataset.addCat));
  });

  if (canUseOcr) {
    const ocrBtn = document.getElementById('btn-ocr-receipt');
    const ocrFileInput = document.getElementById('ocr-file-input');
    const ocrStatusEl = document.getElementById('ocr-status-box');

    const showOcrStatus = (msg, kind = 'info') => {
      if (!ocrStatusEl) return;
      ocrStatusEl.style.display = 'block';
      ocrStatusEl.className = `ocr-status ${kind}`;
      ocrStatusEl.textContent = msg;
    };

    ocrBtn.addEventListener('click', () => {
      ocrFileInput.value = '';
      ocrFileInput.click();
    });

    ocrFileInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      ocrBtn.disabled = true;
      ocrBtn.textContent = '⏳ AI 辨識中...';
      showOcrStatus('正在壓縮影像並以 Gemini Vision 擷取收據資料...', 'info');
      try {
        const { compressImageToBase64, normalizeOcrDraft } = await import('../ocr.js');
        const compressed = await compressImageToBase64(file, { maxDim: 1024, quality: 0.72 });
        const rawDraft = await LedgerApi.parseReceiptImage({
          imageBase64: compressed.imageBase64,
          mimeType: compressed.mimeType
        });
        const draft = normalizeOcrDraft(rawDraft, activeCats.map((c) => c.label));
        ocrClassification = {
          classification_source: rawDraft.classification_source || 'gemini',
          classification_confidence: rawDraft.classification_confidence ?? draft.confidence,
          classification_reason: rawDraft.classification_reason || `Gemini 收據辨識信心度 ${Math.round((Number(draft.confidence) || 0) * 100)}%`
        };

        if (draft.amount_orig > 0) {
          document.getElementById('add-amount').value = draft.amount_orig;
        }
        if (draft.merchant) {
          document.getElementById('add-merchant').value = draft.merchant;
        }
        if (draft.date) {
          document.getElementById('add-date').value = draft.date;
        }
        currencyCtrl.setCode(draft.currency);
        updateFxHint();

        if (draft.category === '內部轉帳') {
          setAddType('transfer');
        } else if (draft.category === '投資儲蓄') {
          setAddType('investment');
        } else {
          setAddType('expense');
          const matchedCat = activeCats.find((c) => c.id === draft.category || c.label === draft.category);
          if (matchedCat) setAddCategory(matchedCat.id);
        }

        if (draft.payment_method) {
          const methodSel = document.getElementById('add-method');
          const accMatch = matchAccountForTx({ payment_method: draft.payment_method }, state.accounts || []);
          const targetMethod = (accMatch && accMatch.name) || draft.payment_method;
          const matchingOpt = Array.from(methodSel.options).find(
            (opt) => opt.value.toLowerCase() === targetMethod.toLowerCase()
          );
          if (matchingOpt) {
            methodSel.value = matchingOpt.value;
          }
        }
        if (draft.note) {
          document.getElementById('add-note').value = draft.note;
        }

        const confPct = Math.round((Number(draft.confidence) || 0) * 100);
        showOcrStatus(
          `✅ 已辨識（${draft.merchant || '未命名商戶'}${confPct > 0 ? ` · 信心度 ${confPct}%` : ''}），請核對資料後按「寫入帳本」`,
          'success'
        );
      } catch (err) {
        showOcrStatus(`⚠️ ${err.message || '圖片辨識失敗，請改用手動輸入'}`, 'error');
        showToast(err.message || '收據辨識失敗', 'error');
      } finally {
        ocrBtn.disabled = false;
        ocrBtn.textContent = '📷 重新掃描收據 / 截圖';
      }
    });
  }

  document.querySelectorAll('[data-add-split-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-add-split-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      const mode = btn.dataset.addSplitMode;
      const origAmt = readMathValue('add-amount', 0);
      const hkdAmt = selectedCurrency === 'HKD' ? origAmt : convertToHkd(origAmt, selectedCurrency, state.fxRates).amount_hkd;
      const half = Math.round((hkdAmt / 2) * 100) / 100;
      const expEl = document.getElementById('add-split-expected');
      const recEl = document.getElementById('add-recovered');
      if (mode === 'full') {
        if (expEl) expEl.value = '0';
        if (recEl) recEl.value = '0';
      } else if (mode === 'half-pending') {
        if (expEl) expEl.value = String(half || 0);
        if (recEl) recEl.value = '0';
      } else if (mode === 'half-received') {
        if (expEl) expEl.value = String(half || 0);
        if (recEl) recEl.value = String(half || 0);
      }
      syncQuickExtrasSummary();
    });
  });

  ['add-split-with', 'add-split-expected', 'add-recovered', 'add-tags'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', syncQuickExtrasSummary);
  });

  document.querySelectorAll('[data-add-person]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('add-split-with').value = btn.dataset.addPerson;
      document.querySelectorAll('[data-add-person]').forEach((b) => b.classList.toggle('active', b === btn));
      syncQuickExtrasSummary();
    });
  });

  document.querySelectorAll('[data-pick-add-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = document.getElementById('add-tags');
      const curList = parseTagsList(inp.value);
      const tg = btn.dataset.pickAddTag;
      inp.value = curList.includes(tg)
        ? curList.filter((x) => x !== tg).join(',')
        : normalizeTagsString([...curList, tg]);
      syncQuickExtrasSummary();
    });
  });

  const submitAddBtn = document.getElementById('btn-submit-add');
  submitAddBtn.addEventListener('click', async () => {
    if (submitAddBtn.disabled) return;
    const amountOrig = readMathValue('add-amount', NaN);
    if (!Number.isFinite(amountOrig) || amountOrig <= 0) {
      showToast('請輸入大於 0 的金額', 'error');
      return;
    }
    const origText = submitAddBtn.textContent;
    submitAddBtn.disabled = true;
    submitAddBtn.textContent = '寫入中...';
    const dateVal = document.getElementById('add-date').value || today;
    const nowTime = formatHktTimeWithSeconds(new Date());
    const fallbackMerchant =
      txType === 'income'
        ? '收入入帳'
        : txType === 'investment'
          ? '投資撥備'
          : txType === 'transfer'
            ? '內部轉帳'
            : '手動記帳';
    try {
      const created = await LedgerApi.addTransaction({
        type: txType,
        amount_orig: amountOrig,
        currency: selectedCurrency,
        merchant: document.getElementById('add-merchant').value.trim() || fallbackMerchant,
        category: txType === 'income' ? '收入' : txType === 'transfer' ? '內部轉帳' : txType === 'investment' ? '投資儲蓄' : selectedCat,
        payment_method: document.getElementById('add-method').value,
        recovered_hkd: Math.max(0, readMathValue('add-recovered', 0)),
        split_with: document.getElementById('add-split-with').value.trim(),
        split_expected_hkd: Math.max(0, readMathValue('add-split-expected', 0)),
        tags: normalizeTagsString(document.getElementById('add-tags').value),
        date: dateVal,
        timestamp: `${dateVal}T${nowTime}+08:00`,
        source: 'manual',
        ...(ocrClassification || {}),
        note: document.getElementById('add-note').value.trim()
      }, state.fxRates);
      state.transactions.unshift(created);
      state.yearMonth = dateVal.slice(0, 7);
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showToast('已成功記帳！');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (document.body.contains(submitAddBtn)) {
        submitAddBtn.disabled = false;
        submitAddBtn.textContent = origText;
      }
    }
  });
}

export function openRecurringModal(existingRec = null, prefill = null) {
  const activeCats = getActiveCategories();
  const isEdit = Boolean(existingRec && existingRec.id);
  const seed = existingRec || prefill || null;
  let recType = seed && ['investment', 'income'].includes(seed.type) ? seed.type : 'expense';
  let selectedCurrency = String((seed && seed.currency) || 'HKD').toUpperCase();
  const initialActive = seed
    ? (seed.active !== false && String(seed.active).toLowerCase() !== 'false')
    : true;
  const initialCat = (seed && seed.category && !['投資儲蓄', '收入'].includes(seed.category))
    ? seed.category
    : '訂閱服務';
  const activeCards = (state.accounts || []).filter(
    (a) => a && a.name && a.type === 'credit_card' && a.active !== false && String(a.active).toLowerCase() !== 'false'
  );
  const fallbackRecMethod = (activeCards[0] && activeCards[0].name) || 'HSBC 信用卡';
  const initialMethod = String((seed && seed.payment_method) || fallbackRecMethod).trim() || fallbackRecMethod;
  const methodOptions = [];
  const seenMethods = new Set();
  [
    initialMethod,
    ...getAccountMethodOptions(state.accounts),
    'HSBC FPS',
    '轉數快 FPS',
    'Apple Pay',
    'PayMe',
    '八達通',
    '現金',
    'Cash',
    '銀行自動轉帳'
  ].forEach((method) => {
    const clean = String(method || '').trim();
    const key = clean.toLowerCase();
    if (!clean || seenMethods.has(key)) return;
    seenMethods.add(key);
    methodOptions.push(clean);
  });

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${isEdit ? '編輯每月固定排程' : '新增每月固定排程'}</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div class="seg-tabs" style="grid-template-columns: repeat(3, 1fr); margin-bottom:14px;">
      <button class="seg-tab ${recType === 'expense' ? 'active' : ''}" data-rec-type="expense" type="button">固定支出</button>
      <button class="seg-tab ${recType === 'income' ? 'active' : ''}" data-rec-type="income" type="button">固定收入</button>
      <button class="seg-tab ${recType === 'investment' ? 'active' : ''}" data-rec-type="investment" type="button">投資儲蓄</button>
    </div>

    <div class="form-grid" style="margin-bottom:12px;">
      <div class="form-field full">
        <label class="field-label" for="rec-name">項目名稱</label>
        <input id="rec-name" class="input" placeholder="例如：公司出糧、Spotify、住宅月租、月供 ETF" value="${escapeHtml(seed ? (seed.name || seed.merchant || '') : '')}" />
      </div>
      <div class="form-field full">
        <label class="field-label">扣款幣別</label>
        ${renderCurrencyPicker('rec', selectedCurrency)}
      </div>
      <div class="form-field">
        <label class="field-label" for="rec-day">每月日期 (1-31)</label>
        <input id="rec-day" class="input num" type="number" min="1" max="31" value="${escapeHtml(seed ? (seed.day_of_month || 1) : 1)}" />
      </div>
      <div class="form-field">
        <label class="field-label" id="rec-amt-label" for="rec-amt">金額 (${escapeHtml(selectedCurrency)})</label>
        <input id="rec-amt" class="input num" type="text" inputmode="decimal" placeholder="88 或 253/2" value="${escapeHtml(seed && seed.amount !== undefined ? seed.amount : '')}" />
      </div>
      <div class="form-field" id="rec-cat-wrap" style="${recType !== 'expense' ? 'display:none;' : ''}">
        <label class="field-label" for="rec-cat">分類</label>
        <select id="rec-cat" class="input">
          ${activeCats.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === initialCat ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label class="field-label" for="rec-method">付款方式</label>
        <select id="rec-method" class="input">
          ${methodOptions.map((method) => `<option value="${escapeHtml(method)}" ${method === initialMethod ? 'selected' : ''}>${escapeHtml(method)}</option>`).join('')}
        </select>
      </div>
    </div>

    <div id="rec-fx-preview" class="fx-hint-box" style="display:none;"></div>

    <div class="toggle-row" style="margin-bottom:16px;">
      <div>
        <div class="toggle-title" id="rec-active-title">${recType === 'income' ? '納入現金流預測' : '啟用每月自動入帳'}</div>
        <div class="toggle-desc" id="rec-active-desc">${recType === 'income' ? '固定收入只作預測，唔會自動建立收入交易；實際入帳後先計入收入。' : '暫停後將保留設定但不會自動記帳，隨時可恢復'}</div>
      </div>
      <label class="switch" aria-label="啟用每月自動入帳">
        <input id="rec-active" type="checkbox" ${initialActive ? 'checked' : ''} />
        <span class="switch-slider"></span>
      </label>
    </div>

    <button id="btn-save-rec" class="btn btn-primary" style="width:100%;" type="button">${isEdit ? '儲存變更' : '加入固定排程'}</button>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);

  document.querySelectorAll('[data-rec-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      recType = ['investment', 'income'].includes(btn.dataset.recType) ? btn.dataset.recType : 'expense';
      document.querySelectorAll('[data-rec-type]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('rec-cat-wrap').style.display = recType === 'expense' ? 'flex' : 'none'; document.getElementById('rec-active-title').textContent = recType === 'income' ? '納入現金流預測' : '啟用每月自動入帳'; document.getElementById('rec-active-desc').textContent = recType === 'income' ? '固定收入只作預測，唔會自動建立收入交易；實際入帳後先計入收入。' : '暫停後將保留設定但不會自動記帳，隨時可恢復';
    });
  });

  const updateRecFxHint = () => {
    const amt = readMathValue('rec-amt', 0);
    const meta = CURRENCIES[selectedCurrency] || { code: selectedCurrency, symbol: selectedCurrency };
    document.getElementById('rec-amt-label').textContent =
      selectedCurrency === 'HKD' ? '金額 (HKD)' : `金額 (${selectedCurrency} ${meta.symbol})`;

    const hint = document.getElementById('rec-fx-preview');
    if (selectedCurrency !== 'HKD') {
      const { amount_hkd, fx_rate } = convertToHkd(amt, selectedCurrency, state.fxRates);
      hint.style.display = 'flex';
      hint.innerHTML = amt > 0
        ? `<span>參考匯率 1 ${escapeHtml(selectedCurrency)} ≈ HK$${fx_rate}</span><strong class="num">每月約折合 ${formatHKD(amount_hkd)}</strong>`
        : `<span>已切換為 ${escapeHtml(meta.label || selectedCurrency)}，自動入帳時會按當日即時匯率折算港幣</span>`;
    } else {
      hint.style.display = 'none';
      hint.innerHTML = '';
    }
  };

  bindCurrencyPicker('rec', selectedCurrency, (nextCode) => {
    selectedCurrency = nextCode;
    document.getElementById('rec-amt')?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  attachMathInput(document.getElementById('rec-amt'), {
    prefix: () => (selectedCurrency === 'HKD' ? 'HK$' : selectedCurrency)
  });
  document.getElementById('rec-amt').addEventListener('input', updateRecFxHint);
  updateRecFxHint();

  const saveRecBtn = document.getElementById('btn-save-rec');
  saveRecBtn.addEventListener('click', async () => {
    if (saveRecBtn.disabled) return;
    const name = document.getElementById('rec-name').value.trim();
    const amount = readMathValue('rec-amt', NaN);
    const rawDay = Math.trunc(Number(document.getElementById('rec-day').value));
    if (!name || !Number.isFinite(amount) || amount <= 0) {
      showToast('請填寫項目名稱與大於 0 的金額', 'error');
      return;
    }
    const dayOfMonth = Math.min(31, Math.max(1, Number.isFinite(rawDay) && rawDay >= 1 ? rawDay : 1));
    const origText = saveRecBtn.textContent;
    saveRecBtn.disabled = true;
    saveRecBtn.textContent = '儲存中...';

    const updatedItem = {
      ...(existingRec || {}),
      id: isEdit ? existingRec.id : `rec_${Date.now()}`,
      name,
      day_of_month: dayOfMonth,
      amount: Math.round(amount * 100) / 100,
      currency: selectedCurrency,
      category: recType === 'investment' ? '投資儲蓄' : recType === 'income' ? '收入' : document.getElementById('rec-cat').value,
      type: recType,
      payment_method: document.getElementById('rec-method').value.trim() || 'HSBC 信用卡',
      active: document.getElementById('rec-active').checked,
      last_run_ym: (existingRec && existingRec.last_run_ym) || ''
    };

    const next = isEdit
      ? state.recurring.map((r) => (r.id === existingRec.id ? updatedItem : r))
      : [...state.recurring, updatedItem];

    try {
      state.recurring = await LedgerApi.saveRecurring(next);
      closeModal();
      renderCurrentView();
      showToast(isEdit ? '已更新固定排程項目' : '已新增固定排程項目');
    } catch (err) {
      showToast(err.message || '儲存失敗', 'error');
    } finally {
      if (document.body.contains(saveRecBtn)) {
        saveRecBtn.disabled = false;
        saveRecBtn.textContent = origText;
      }
    }
  });
}

export function openRuleModal(existingRule = null) {
  const activeCats = getActiveCategories();
  const isEdit = Boolean(existingRule);
  let ruleType = (existingRule && existingRule.type) || 'expense';
  const initialMatchType = (existingRule && existingRule.match_type) || 'contains';
  const initialCat = (existingRule && existingRule.category && !['收入', '內部轉帳', '投資儲蓄'].includes(existingRule.category))
    ? existingRule.category
    : ((activeCats[0] && activeCats[0].id) || '餐飲');

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${isEdit ? '編輯商戶自動分類規則' : '新增商戶自動分類規則'}</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div class="seg-tabs" style="grid-template-columns: repeat(4, 1fr); margin-bottom:14px;">
      <button class="seg-tab ${ruleType === 'expense' ? 'active' : ''}" data-rule-type="expense" type="button">支出</button>
      <button class="seg-tab ${ruleType === 'investment' ? 'active' : ''}" data-rule-type="investment" type="button">投資儲蓄</button>
      <button class="seg-tab ${ruleType === 'transfer' ? 'active' : ''}" data-rule-type="transfer" type="button">內部轉帳</button>
      <button class="seg-tab ${ruleType === 'income' ? 'active' : ''}" data-rule-type="income" type="button">收入</button>
    </div>

    <div class="form-grid" style="margin-bottom:14px;">
      <div class="form-field full">
        <label class="field-label" for="rule-pattern">比對關鍵字 (Pattern)</label>
        <input id="rule-pattern" class="input" placeholder="例如：STARBUCKS、CHAN T** M**、^UBER.*EATS" value="${escapeHtml(existingRule ? existingRule.pattern : '')}" autofocus />
      </div>
      <div class="form-field">
        <label class="field-label" for="rule-match-type">比對模式</label>
        <select id="rule-match-type" class="input">
          <option value="contains" ${initialMatchType === 'contains' ? 'selected' : ''}>包含關鍵字 (contains)</option>
          <option value="exact" ${initialMatchType === 'exact' ? 'selected' : ''}>完全相符 (exact · 最高優先)</option>
          <option value="regex" ${initialMatchType === 'regex' ? 'selected' : ''}>正規表達式 (regex)</option>
        </select>
      </div>
      <div class="form-field" id="rule-cat-wrap" style="${ruleType === 'expense' ? '' : 'display:none;'}">
        <label class="field-label" for="rule-cat">套用分類</label>
        <select id="rule-cat" class="input">
          ${activeCats.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === initialCat ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
        </select>
      </div>
      <div class="form-field full">
        <label class="field-label" for="rule-norm-name">顯示商戶名稱（選填，留空沿用關鍵字）</label>
        <input id="rule-norm-name" class="input" placeholder="例如：Starbucks" value="${escapeHtml(existingRule ? (existingRule.normalized_name || '') : '')}" />
      </div>
    </div>

    <div style="display:flex;gap:10px;">
      <button id="btn-rule-cancel" class="btn" style="flex:1;" type="button">取消</button>
      <button id="btn-rule-save" class="btn btn-primary" style="flex:1;" type="button">${isEdit ? '儲存修改' : '新增規則'}</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-rule-cancel').addEventListener('click', closeModal);

  document.querySelectorAll('[data-rule-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ruleType = btn.dataset.ruleType;
      document.querySelectorAll('[data-rule-type]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('rule-cat-wrap').style.display = ruleType === 'expense' ? 'flex' : 'none';
    });
  });

  document.getElementById('btn-rule-save').addEventListener('click', async () => {
    const pattern = document.getElementById('rule-pattern').value.trim();
    if (!pattern) {
      showToast('請輸入商戶比對關鍵字', 'error');
      document.getElementById('rule-pattern').focus();
      return;
    }
    const matchType = document.getElementById('rule-match-type').value;
    if (matchType === 'regex') {
      try {
        new RegExp(pattern, 'i');
      } catch (_) {
        showToast('正規表達式語法不正確，請檢查括號或符號', 'error');
        return;
      }
    }
    const normalizedName = document.getElementById('rule-norm-name').value.trim() || pattern;
    const category = ruleType === 'transfer'
      ? '內部轉帳'
      : (ruleType === 'income' ? '收入' : (ruleType === 'investment' ? '投資儲蓄' : document.getElementById('rule-cat').value));

    const saveBtn = document.getElementById('btn-rule-save');
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';
    try {
      state.rules = await LedgerApi.saveRule({
        ...(existingRule && existingRule.id ? { id: existingRule.id } : {}),
        pattern,
        match_type: matchType,
        type: ruleType,
        category,
        normalized_name: normalizedName
      });
      closeModal();
      renderCurrentView();
      showToast(isEdit ? '已更新商戶規則' : '已新增商戶規則');
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = isEdit ? '儲存修改' : '新增規則';
      showToast(err.message || '儲存規則失敗', 'error');
    }
  });
}

export function openTriageModal(startTxId = null) {
  const queue = state.transactions
    .filter((t) => !isDeletedTransaction(t) && t.status === 'needs_review')
    .sort((a, b) => (b.timestamp || b.date || '').localeCompare(a.timestamp || a.date || ''));

  if (!queue.length) {
    showToast('目前沒有待核對帳目');
    return;
  }

  let idx = startTxId ? Math.max(0, queue.findIndex((t) => t.id === startTxId)) : 0;
  const activeCats = getActiveCategories();

  function renderCard() {
    if (idx >= queue.length) {
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showToast('已完成快速核對！');
      return;
    }

    const tx = queue[idx];
    const pendingOctopus = isPendingOctopusAmount(tx);
    const srcMeta = getSourceMeta(tx.source);
    const currentAmt = Number(tx.amount_hkd) || 0;

    openModal({
      title: `快速核對收件匣 (${idx + 1} / ${queue.length})`,
      bodyHtml: `
        <div class="triage-card">
          <div class="triage-meta">
            <span class="tag">${escapeHtml(srcMeta.label)}</span>
            <span class="tag">${escapeHtml(tx.payment_method || '未指定')}</span>
            <span class="triage-date">${escapeHtml(tx.date || '')} ${escapeHtml(formatHktTime(tx.timestamp || ''))}</span>
          </div>
          <div class="form-field" style="margin-top:8px;">
            <label class="field-label" for="triage-merchant">商戶名稱</label>
            <input id="triage-merchant" class="input triage-merchant-input" type="text" value="${escapeHtml(tx.merchant || '')}" placeholder="輸入商戶名稱" />
            ${tx.merchant_raw && tx.merchant_raw !== tx.merchant ? `<small style="color:var(--text-muted);font-size:11px;margin-top:3px;">原始：${escapeHtml(tx.merchant_raw)}</small>` : ''}
          </div>
          ${tx.note ? `<div class="triage-note">${escapeHtml(tx.note)}</div>` : ''}

          <div class="form-field" style="margin-top:12px;">
            <label class="field-label" for="triage-amount">金額 (HKD)${pendingOctopus ? ' · 請補填八達通實數' : ''}</label>
            <input id="triage-amount" class="input num" type="text" inputmode="decimal" value="${pendingOctopus ? '' : currentAmt}" placeholder="${pendingOctopus ? '輸入實數，例如 17.00' : '0.00'}" style="font-size:20px;font-weight:700;" />
          </div>

          <div style="margin-top:12px;">
            <div class="field-label" style="margin-bottom:6px;">一鍵選分類並確認</div>
            <div class="chip-grid" id="triage-cat-chips">
              ${activeCats
                .map(
                  (c) => `
                <button type="button" class="chip ${c.id === tx.category ? 'active' : ''}" data-triage-cat="${escapeHtml(c.id)}">
                  <span class="chip-dot" style="background:${c.color}"></span>
                  ${escapeHtml(c.label)}
                </button>`
                )
                .join('')}
            </div>
          </div>

          <label class="check-row" style="margin-top:12px;">
            <input id="triage-learn-rule" type="checkbox" ${!isGenericPlaceholderMerchant(tx.merchant) ? 'checked' : ''} />
            <span>記住此商戶規則（下次自動套用）</span>
          </label>
        </div>
      `,
      footerHtml: `
        <div class="triage-actions">
          <button id="triage-delete" class="btn btn-sm btn-danger" type="button">刪除</button>
          <button id="triage-skip" class="btn btn-sm" type="button">略過</button>
          <button id="triage-edit" class="btn btn-sm" type="button">編輯</button>
          <button id="triage-aa" class="btn btn-sm" type="button">÷2 AA 拆帳</button>
          <button id="triage-confirm" class="btn btn-sm btn-primary" type="button">✓ 確認</button>
        </div>
        <div class="triage-shortcut-hint">快捷鍵：Enter / V 確認 · S 略過 · E 編輯 · Esc 關閉</div>
      `
    });

    const merchantInput = document.getElementById('triage-merchant');
    const learnCheckbox = document.getElementById('triage-learn-rule');
    let learnTouched = false;
    learnCheckbox?.addEventListener('change', () => { learnTouched = true; });
    merchantInput?.addEventListener('input', () => {
      if (learnTouched || !learnCheckbox) return;
      const val = merchantInput.value.trim();
      if (val && !isGenericPlaceholderMerchant(val)) {
        learnCheckbox.checked = true;
      }
    });

    const amtInput = document.getElementById('triage-amount');
    attachMathInput(amtInput, { prefix: 'HK$' });
    if (pendingOctopus) {
      setTimeout(() => amtInput?.focus(), 40);
    }

    let isTriageBusy = false;
    const setTriageBusy = (busy) => {
      isTriageBusy = busy;
      ['triage-delete', 'triage-skip', 'triage-edit', 'triage-aa', 'triage-confirm'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.disabled = busy;
      });
      document.querySelectorAll('[data-triage-cat]').forEach((el) => {
        el.disabled = busy;
      });
    };

    async function commitAndNext(patch, auditAction = 'triage_confirm') {
      if (isTriageBusy) return;
      const nextAmt = readMathValue('triage-amount', currentAmt);
      if (!Number.isFinite(nextAmt) || nextAmt <= 0) {
        showToast('請輸入有效金額', 'error');
        amtInput?.focus();
        return;
      }
      setTriageBusy(true);
      const learnRule = Boolean(document.getElementById('triage-learn-rule')?.checked);
      const nextMerchant = merchantInput?.value.trim() || tx.merchant || '未命名商戶';
      const finalPatch = {
        merchant: nextMerchant,
        amount_hkd: nextAmt,
        amount_orig: tx.currency === 'HKD' || !tx.currency ? nextAmt : tx.amount_orig,
        status: 'verified',
        ...patch
      };
      try {
        const res = await LedgerApi.updateTransaction(tx.id, finalPatch, {
          learnRule,
          auditAction,
          undoLabel: '復原 Triage 操作'
        }, state.fxRates);
        const updated = res.transaction || res;
        const i = state.transactions.findIndex((x) => x.id === tx.id);
        if (i !== -1) state.transactions[i] = updated || { ...tx, ...finalPatch };
        if (Array.isArray(res.rules)) state.rules = res.rules;
        showUndoToast('已確認此筆帳目', res.undo);
        idx += 1;
        renderCard();
      } catch (err) {
        setTriageBusy(false);
        showToast(err.message || '更新失敗', 'error');
      }
    }

    const onTriageKeyDown = (event) => {
      if (isTriageBusy) return;
      if (document.getElementById('confirm-backdrop')?.classList.contains('open')) return;
      if (!document.getElementById('modal-backdrop')?.classList.contains('open')) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const activeEl = document.activeElement;
      const tag = activeEl?.tagName || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || activeEl?.isContentEditable) return;
      const key = String(event.key || '').toLowerCase();
      if (key === 'enter' || key === 'v') {
        event.preventDefault();
        commitAndNext({ category: tx.category || '其他' });
      } else if (key === 's') {
        event.preventDefault();
        idx += 1;
        renderCard();
      } else if (key === 'e') {
        event.preventDefault();
        openEditModal(tx);
      }
    };
    document.addEventListener('keydown', onTriageKeyDown);
    setModalCleanup(() => document.removeEventListener('keydown', onTriageKeyDown));

    document.getElementById('triage-edit')?.addEventListener('click', () => {
      if (isTriageBusy) return;
      openEditModal(tx);
    });

    document.querySelectorAll('[data-triage-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        commitAndNext({ category: btn.dataset.triageCat });
      });
    });

    document.getElementById('triage-confirm').addEventListener('click', () => {
      commitAndNext({ category: tx.category || '其他' });
    });

    document.getElementById('triage-aa').addEventListener('click', () => {
      if (isTriageBusy) return;
      const nextAmt = readMathValue('triage-amount', currentAmt);
      if (!Number.isFinite(nextAmt) || nextAmt <= 0) {
        showToast('請先輸入有效金額', 'error');
        amtInput?.focus();
        return;
      }
      const half = Math.round((nextAmt / 2) * 100) / 100;
      commitAndNext({
        category: tx.category || '其他',
        split_expected_hkd: half,
        recovered_hkd: 0
      }, 'triage_aa_split');
    });

    document.getElementById('triage-skip').addEventListener('click', () => {
      if (isTriageBusy) return;
      idx += 1;
      renderCard();
    });

    document.getElementById('triage-delete').addEventListener('click', async () => {
      if (isTriageBusy) return;
      setTriageBusy(true);
      try {
        const res = await LedgerApi.deleteTransaction(tx.id);
        state.transactions = state.transactions.filter((x) => x.id !== tx.id);
        state.trashCount = (Number(state.trashCount) || 0) + (Number(res.deletedCount) || 0);
        showUndoToast('已移至回收桶', res.undo);
        idx += 1;
        renderCard();
      } catch (err) {
        setTriageBusy(false);
        showToast(err.message || '刪除失敗', 'error');
      }
    });
  }

  renderCard();
}
