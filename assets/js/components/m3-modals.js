import {
  CATEGORY_ICONS,
  CURRENCIES,
  formatCurrencyAmount,
  formatHKD,
  formatHktDate,
  getAllCategories,
  getCurrentHktYearMonth,
  renderIconByKey,
  setRuntimeCategories
} from '../config.js';
import {
  BALANCE_SHEET_GROUPS,
  computeLoanInstallmentSplit,
  computeNetWorthSeries,
  computePendingSplitHkd,
  computeSplitSummary,
  extractGoogleSheetId,
  isLiabilityKind,
  normalizeAccountLast4,
  normalizeBalanceSheetConfig,
  normalizeBalanceSheetKind,
  normalizeLoanProfile
} from '../parser-core.js';
import { LedgerApi } from '../api.js';
import {
  escapeHtml,
  renderCurrentView,
  showToast,
  state,
  updateTopbarChrome
} from '../state.js';
import { closeModal, openConfirmModal, openModal, showUndoToast } from './modals.js';

const SWATCH_COLORS = [
  '#EF4444', '#F97316', '#F59E0B', '#10B981', '#14B8A6',
  '#06B6D4', '#38BDF8', '#6366F1', '#A855F7', '#EC4899', '#64748B'
];

const CATEGORY_PRESETS = [
  { label: '稅務', color: '#64748B', icon_key: 'receipt' },
  { label: '寵物', color: '#F59E0B', icon_key: 'paw' },
  { label: '進修', color: '#38BDF8', icon_key: 'book' },
  { label: '保險', color: '#6366F1', icon_key: 'shield' }
];

export function openAccountModal(existingAccount = null, prefill = null) {
  const isEdit = Boolean(existingAccount && existingAccount.id);
  const seed = existingAccount || prefill || null;
  let pickedColor = (seed && seed.color) || '#6366F1';
  const accType = (seed && seed.type) || 'credit_card';
  const initialActive = seed
    ? (seed.active !== false && String(seed.active).toLowerCase() !== 'false')
    : true;

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${isEdit ? '編輯信用卡／帳戶' : '新增信用卡／帳戶'}</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div class="form-grid" style="margin-bottom:14px;">
      <div class="form-field">
        <label class="field-label" for="acc-name">帳戶名稱</label>
        <input id="acc-name" class="input" placeholder="例如：HSBC Red Card、AEON Visa" value="${escapeHtml(seed ? (seed.name || '') : '')}" autofocus />
      </div>
      <div class="form-field">
        <label class="field-label" for="acc-type">帳戶類型</label>
        <select id="acc-type" class="input">
          <option value="credit_card" ${accType === 'credit_card' ? 'selected' : ''}>信用卡</option>
          <option value="wallet" ${accType === 'wallet' ? 'selected' : ''}>電子錢包</option>
          <option value="cash" ${accType === 'cash' ? 'selected' : ''}>現金 / 銀行戶口</option>
        </select>
      </div>
      <div class="form-field full">
        <label class="field-label" for="acc-aliases">付款方式別名（逗號分隔，自動匹配帳單）</label>
        <input id="acc-aliases" class="input" placeholder="例如：Apple Pay (HSBC Red), HSBC Red, HSBC Red Card" value="${escapeHtml(seed ? (seed.aliases || '') : '')}" />
      </div>
      <div class="form-field full">
        <label class="field-label" for="acc-last4">卡號尾 4 位（選填，自動識別銀行 Email／SMS）</label>
        <input id="acc-last4" class="input num" placeholder="例如：1234（多張附屬卡或換卡可用逗號分隔）" value="${escapeHtml(seed ? (seed.last4 || '') : '')}" />
      </div>
      <div class="form-field">
        <label class="field-label" for="acc-stmt-day">月結單截數日 (0 = 按自然月)</label>
        <input id="acc-stmt-day" class="input num" type="number" min="0" max="31" value="${seed && seed.statement_day !== undefined ? (Number(seed.statement_day) || 0) : 15}" />
      </div>
      <div class="form-field">
        <label class="field-label" for="acc-due-day">還款到期日 (選填)</label>
        <input id="acc-due-day" class="input num" type="number" min="0" max="31" value="${seed && seed.due_day !== undefined ? (Number(seed.due_day) || 0) : 5}" />
      </div>
      <div class="form-field full">
        <label class="field-label" for="acc-target">週期簽帳目標上限 (HKD，0 = 不限)</label>
        <input id="acc-target" class="input num" type="number" min="0" step="100" value="${seed && seed.monthly_target_hkd !== undefined ? (Number(seed.monthly_target_hkd) || 0) : 5000}" />
      </div>
      <div class="form-field full">
        <label class="field-label">帳戶標籤顏色</label>
        <div class="color-swatch-row">
          ${SWATCH_COLORS.map((hex) => `
            <button class="color-swatch ${pickedColor.toUpperCase() === hex ? 'active' : ''}" data-acc-color="${hex}" type="button" style="background:${hex};" aria-label="${hex}"></button>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="toggle-row" style="margin-bottom:16px;">
      <div>
        <div class="toggle-title">於分析週期顯示此帳戶</div>
        <div class="toggle-desc">停用後仍會保留歷史交易記錄，但不會計入週期統計</div>
      </div>
      <label class="switch" aria-label="啟用帳戶">
        <input id="acc-active" type="checkbox" ${initialActive ? 'checked' : ''} />
        <span class="switch-slider"></span>
      </label>
    </div>

    <div style="display:flex;gap:10px;">
      <button id="btn-acc-cancel" class="btn" style="flex:1;" type="button">取消</button>
      <button id="btn-acc-save" class="btn btn-primary" style="flex:1;" type="button">${isEdit ? '儲存帳戶' : '新增帳戶'}</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-acc-cancel').addEventListener('click', closeModal);

  document.querySelectorAll('[data-acc-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickedColor = btn.dataset.accColor;
      document.querySelectorAll('[data-acc-color]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.getElementById('btn-acc-save').addEventListener('click', async () => {
    const name = document.getElementById('acc-name').value.trim();
    if (!name) {
      showToast('請輸入帳戶名稱', 'error');
      document.getElementById('acc-name').focus();
      return;
    }
    const rawLast4 = document.getElementById('acc-last4').value.trim();
    const cleanedTokens = rawLast4 ? rawLast4.split(/[,，/\s]+/).map((s) => s.replace(/^[*＊]+/, '').trim()).filter(Boolean) : [];
    const invalidLast4 = cleanedTokens.some((tok) => !/^\d{4}$/.test(tok));
    if (invalidLast4) {
      showToast('卡號尾 4 位格式不正確（請輸入 4 位數字，多張可用逗號分隔）', 'error');
      document.getElementById('acc-last4').focus();
      return;
    }
    const last4 = normalizeAccountLast4(cleanedTokens);
    const saveBtn = document.getElementById('btn-acc-save');
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';

    const nextItem = {
      id: isEdit ? existingAccount.id : `acc_${Date.now()}`,
      name,
      type: document.getElementById('acc-type').value,
      aliases: document.getElementById('acc-aliases').value.trim(),
      last4,
      statement_day: Math.min(31, Math.max(0, Number(document.getElementById('acc-stmt-day').value) || 0)),
      due_day: Math.min(31, Math.max(0, Number(document.getElementById('acc-due-day').value) || 0)),
      monthly_target_hkd: Math.max(0, Number(document.getElementById('acc-target').value) || 0),
      color: pickedColor,
      active: document.getElementById('acc-active').checked
    };

    const currentList = state.accounts || [];
    const nextList = isEdit
      ? currentList.map((a) => (a.id === existingAccount.id ? nextItem : a))
      : [...currentList, nextItem];

    try {
      state.accounts = await LedgerApi.saveAccounts(nextList);
      closeModal();
      renderCurrentView();
      showToast(isEdit ? '已更新帳戶週期設定' : `已新增帳戶「${name}」`);
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = isEdit ? '儲存帳戶' : '新增帳戶';
      showToast(err.message || '儲存帳戶失敗', 'error');
    }
  });
}

export function openCategoryModal(existingCategory = null, presetData = null) {
  const isEdit = Boolean(existingCategory);
  const seed = existingCategory || presetData || {};
  const isProtectedOther = isEdit && existingCategory.label === '其他';
  let pickedColor = seed.color || '#6366F1';
  let pickedIcon = seed.icon_key && CATEGORY_ICONS[seed.icon_key] ? seed.icon_key : 'receipt';
  const initialActive = existingCategory
    ? (existingCategory.active !== false && String(existingCategory.active).toLowerCase() !== 'false')
    : true;

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${isEdit ? '編輯自訂分類' : '新增消費分類'}</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    ${
      !isEdit
        ? `
      <div style="margin-bottom:14px;">
        <div class="field-label" style="margin-bottom:8px;">快速範本一鍵套用</div>
        <div class="chip-row">
          ${CATEGORY_PRESETS.map((p) => `
            <button class="chip" data-cat-preset="${p.label}" type="button">+ ${p.label}</button>
          `).join('')}
        </div>
      </div>
    `
        : ''
    }

    <div class="form-grid" style="margin-bottom:14px;">
      <div class="form-field full">
        <label class="field-label" for="cat-label">分類名稱</label>
        <input id="cat-label" class="input" placeholder="例如：稅務、寵物、健身進修" value="${escapeHtml(seed.label || '')}" ${isProtectedOther ? 'readonly' : 'autofocus'} />
      </div>
      <div class="form-field full">
        <label class="field-label">分類主題色</label>
        <div class="color-swatch-row">
          ${SWATCH_COLORS.map((hex) => `
            <button class="color-swatch ${pickedColor.toUpperCase() === hex ? 'active' : ''}" data-cat-color="${hex}" type="button" style="background:${hex};" aria-label="${hex}"></button>
          `).join('')}
        </div>
      </div>
      <div class="form-field full">
        <label class="field-label">選擇圖示</label>
        <div class="icon-picker-grid">
          ${Object.keys(CATEGORY_ICONS).map((key) => `
            <button class="icon-pick-btn ${pickedIcon === key ? 'active' : ''}" data-cat-icon="${key}" type="button" title="${key}">
              ${renderIconByKey(key, 18)}
            </button>
          `).join('')}
        </div>
      </div>
    </div>

    ${
      !isProtectedOther
        ? `
      <div class="toggle-row" style="margin-bottom:16px;">
        <div>
          <div class="toggle-title">啟用此分類</div>
          <div class="toggle-desc">停用後不會出現在快速記帳及 AI 自動分類提示中</div>
        </div>
        <label class="switch" aria-label="啟用此分類">
          <input id="cat-active" type="checkbox" ${initialActive ? 'checked' : ''} />
          <span class="switch-slider"></span>
        </label>
      </div>
    `
        : '<input id="cat-active" type="checkbox" checked style="display:none;" />'
    }

    <div style="display:flex;gap:10px;">
      <button id="btn-cat-cancel" class="btn" style="flex:1;" type="button">取消</button>
      <button id="btn-cat-save" class="btn btn-primary" style="flex:1;" type="button">${isEdit ? '儲存分類' : '新增分類'}</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-cat-cancel').addEventListener('click', closeModal);

  const syncColorUI = () => {
    document.querySelectorAll('[data-cat-color]').forEach((b) =>
      b.classList.toggle('active', b.dataset.catColor.toUpperCase() === pickedColor.toUpperCase())
    );
  };
  const syncIconUI = () => {
    document.querySelectorAll('[data-cat-icon]').forEach((b) =>
      b.classList.toggle('active', b.dataset.catIcon === pickedIcon)
    );
  };

  document.querySelectorAll('[data-cat-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickedColor = btn.dataset.catColor;
      syncColorUI();
    });
  });

  document.querySelectorAll('[data-cat-icon]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickedIcon = btn.dataset.catIcon;
      syncIconUI();
    });
  });

  document.querySelectorAll('[data-cat-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = CATEGORY_PRESETS.find((x) => x.label === btn.dataset.catPreset);
      if (!p) return;
      document.getElementById('cat-label').value = p.label;
      pickedColor = p.color;
      pickedIcon = p.icon_key;
      syncColorUI();
      syncIconUI();
    });
  });

  document.getElementById('btn-cat-save').addEventListener('click', async () => {
    const label = document.getElementById('cat-label').value.trim();
    if (!label) {
      showToast('請輸入分類名稱', 'error');
      document.getElementById('cat-label').focus();
      return;
    }
    const baseList = getAllCategories();
    const conflict = baseList.find(
      (c) => c.label === label && (!isEdit || c.id !== existingCategory.id)
    );
    if (conflict) {
      showToast(`分類「${label}」已存在`, 'error');
      return;
    }

    const saveBtn = document.getElementById('btn-cat-save');
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';

    const active = isProtectedOther ? true : document.getElementById('cat-active').checked;
    const nextItem = {
      id: isEdit ? existingCategory.id : label,
      label,
      color: pickedColor,
      icon_key: pickedIcon,
      sort_order: isEdit ? existingCategory.sort_order : baseList.length + 1,
      active
    };

    const nextList = isEdit
      ? baseList.map((c) => (c.id === existingCategory.id ? nextItem : c))
      : [...baseList, nextItem];

    try {
      const saved = await LedgerApi.saveCategories(nextList);
      state.categories = saved;
      setRuntimeCategories(saved);
      closeModal();
      renderCurrentView();
      showToast(isEdit ? `已更新分類「${label}」` : `已新增分類「${label}」`);
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = isEdit ? '儲存分類' : '新增分類';
      showToast(err.message || '儲存分類失敗', 'error');
    }
  });
}

export function openSettleSplitModal(incomingTx = null, prefilterPerson = '') {
  const splitSummary = computeSplitSummary(state.transactions);
  const allPending = splitSummary.pendingTransactions;
  if (!allPending.length) {
    showToast('目前沒有待收 AA 拆帳帳目');
    return;
  }

  // Incoming income/payme/fps candidates eligible to mark as AA settlement transfer
  const candidates = state.transactions.filter(
    (t) =>
      !t.deleted_at &&
      t.type === 'income' &&
      (Number(t.amount_hkd) || 0) > 0 &&
      (t.source === 'payme' || t.source === 'fps' || t.status === 'needs_review' || String(t.merchant || '').toLowerCase().includes('payme'))
  );

  let selectedIncomingId = incomingTx ? incomingTx.id : '';
  if (!selectedIncomingId && candidates.length) {
    const personLower = String(prefilterPerson || '').trim().toLowerCase();
    const matched = candidates.find((c) => {
      if (personLower && `${c.merchant} ${c.merchant_raw} ${c.note}`.toLowerCase().includes(personLower)) return true;
      return c.status === 'needs_review';
    });
    if (matched) selectedIncomingId = matched.id;
  }

  let activePerson = prefilterPerson || 'all';
  const peopleNames = Array.from(new Set(allPending.map((t) => String(t.split_with || '').trim() || '未指定對象')));
  const allocations = new Map();

  const recomputeAutoAllocations = () => {
    allocations.clear();
    const incObj = candidates.find((c) => c.id === selectedIncomingId) || incomingTx;
    let budgetLeft = incObj ? (Number(incObj.amount_hkd) || 0) : Infinity;

    const visiblePending = activePerson === 'all'
      ? allPending
      : allPending.filter((t) => (String(t.split_with || '').trim() || '未指定對象') === activePerson);

    for (const tx of visiblePending) {
      const need = computePendingSplitHkd(tx);
      if (need <= 0) continue;
      const alloc = Math.min(need, budgetLeft);
      if (alloc > 0) {
        allocations.set(tx.id, Math.round(alloc * 100) / 100);
        budgetLeft = Math.max(0, Math.round((budgetLeft - alloc) * 100) / 100);
      } else {
        allocations.set(tx.id, 0);
      }
    }
  };
  recomputeAutoAllocations();

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">🤝 AA 拆帳 1 對多結算</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div class="form-field full" style="margin-bottom:12px;">
      <label class="field-label" for="settle-incoming-select">綁定收款入帳（將自動轉為「內部轉帳 · 已核對」，不入消費/規則）</label>
      <select id="settle-incoming-select" class="input">
        <option value="">不綁定收款紀錄（只扣減下方帳目待收餘額）</option>
        ${(incomingTx && !candidates.some((c) => c.id === incomingTx.id) ? [incomingTx, ...candidates] : candidates).map((c) => `
          <option value="${escapeHtml(c.id)}" ${selectedIncomingId === c.id ? 'selected' : ''}>
            ${escapeHtml(c.date || '')} · ${escapeHtml(c.merchant)} (${formatHKD(c.amount_hkd)})
          </option>
        `).join('')}
      </select>
    </div>

    ${
      peopleNames.length > 1 || activePerson !== 'all'
        ? `
      <div class="chip-row" style="margin-bottom:12px;">
        <button class="chip ${activePerson === 'all' ? 'active' : ''}" data-settle-person="all" type="button">全部對象</button>
        ${peopleNames.map((p) => `
          <button class="chip ${activePerson === p ? 'active' : ''}" data-settle-person="${escapeHtml(p)}" type="button">${escapeHtml(p)}</button>
        `).join('')}
      </div>
    `
        : ''
    }

    <div id="settle-rows-box" class="settle-list"></div>

    <div id="settle-summary-bar" class="settle-summary-bar"></div>

    <div style="display:flex;gap:10px;margin-top:14px;">
      <button id="btn-settle-cancel" class="btn" style="flex:1;" type="button">取消</button>
      <button id="btn-settle-confirm" class="btn btn-primary" style="flex:1;" type="button">確認結算並扣減待收</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-settle-cancel').addEventListener('click', closeModal);

  const getSelectedIncoming = () => {
    if (!selectedIncomingId) return null;
    if (incomingTx && incomingTx.id === selectedIncomingId) return incomingTx;
    return candidates.find((c) => c.id === selectedIncomingId) || null;
  };

  const syncSummary = () => {
    const inc = getSelectedIncoming();
    const total = Math.round(
      Array.from(allocations.values()).reduce((acc, v) => acc + (Number(v) || 0), 0) * 100
    ) / 100;
    const maxAllowed = inc ? (Number(inc.amount_hkd) || 0) : Infinity;
    const overLimit = inc && total > maxAllowed + 0.01;
    const summaryBar = document.getElementById('settle-summary-bar');
    const confirmBtn = document.getElementById('btn-settle-confirm');

    const escAttr = (val) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(String(val)) : String(val).replace(/["\\]/g, '\\$&'));

    summaryBar.innerHTML = `
      <span>本次分配合計：<strong class="num ${overLimit ? 'text-danger' : ''}">${formatHKD(total)}</strong></span>
      ${
        inc
          ? `<span class="num" style="color:${overLimit ? 'var(--text-rose)' : 'var(--text-secondary)'};">收款金額：${formatHKD(maxAllowed)}${overLimit ? '（已超出上限）' : ''}</span>`
          : '<span style="color:var(--text-muted);">直接核銷模式</span>'
      }
    `;
    confirmBtn.disabled = !(total > 0) || overLimit;
  };

  const renderRows = () => {
    const escAttr = (val) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(String(val)) : String(val).replace(/["\\]/g, '\\$&'));
    const visiblePending = activePerson === 'all'
      ? allPending
      : allPending.filter((t) => (String(t.split_with || '').trim() || '未指定對象') === activePerson);

    const box = document.getElementById('settle-rows-box');
    box.innerHTML = visiblePending.length
      ? visiblePending.map((t) => {
          const pending = computePendingSplitHkd(t);
          const curAlloc = allocations.get(t.id) ?? 0;
          const checked = curAlloc > 0;
          return `
            <div class="settle-row" data-settle-tx="${escapeHtml(t.id)}">
              <label class="settle-row-left">
                <input type="checkbox" class="settle-check" data-settle-check="${escapeHtml(t.id)}" ${checked ? 'checked' : ''} />
                <div style="min-width:0;">
                  <div style="font-weight:600;font-size:13px;">${escapeHtml(t.merchant)}</div>
                  <div style="font-size:11.5px;color:var(--text-muted);">
                    ${escapeHtml(t.date || '')} · ${escapeHtml(t.split_with || '未指定')} · 尚欠 <strong class="num">${formatHKD(pending)}</strong>
                  </div>
                </div>
              </label>
              <input class="input num settle-amt-input" data-settle-amt="${escapeHtml(t.id)}" type="number" min="0" max="${pending}" step="0.01" value="${curAlloc}" />
            </div>
          `;
        }).join('')
      : '<div class="empty-state" style="padding:18px 0;">此對象目前沒有待收拆帳紀錄</div>';

    box.querySelectorAll('[data-settle-check]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.settleCheck;
        const tx = allPending.find((x) => x.id === id);
        const inp = box.querySelector(`[data-settle-amt="${escAttr(id)}"]`);
        const val = cb.checked && tx ? computePendingSplitHkd(tx) : 0;
        allocations.set(id, val);
        if (inp) inp.value = val;
        syncSummary();
      });
    });

    box.querySelectorAll('[data-settle-amt]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const id = inp.dataset.settleAmt;
        const val = Math.max(0, Number(inp.value) || 0);
        allocations.set(id, Math.round(val * 100) / 100);
        const cb = box.querySelector(`[data-settle-check="${escAttr(id)}"]`);
        if (cb) cb.checked = val > 0;
        syncSummary();
      });
    });

    syncSummary();
  };

  renderRows();

  document.getElementById('settle-incoming-select').addEventListener('change', (e) => {
    selectedIncomingId = e.target.value;
    recomputeAutoAllocations();
    renderRows();
  });

  document.querySelectorAll('[data-settle-person]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activePerson = btn.dataset.settlePerson;
      document.querySelectorAll('[data-settle-person]').forEach((b) => b.classList.toggle('active', b === btn));
      recomputeAutoAllocations();
      renderRows();
    });
  });

  document.getElementById('btn-settle-confirm').addEventListener('click', async () => {
    const allocList = Array.from(allocations.entries())
      .map(([txId, amount]) => ({ txId, amount: Math.round((Number(amount) || 0) * 100) / 100 }))
      .filter((a) => a.amount > 0);
    if (!allocList.length) {
      showToast('請至少勾選或輸入一筆大於 0 的金額', 'error');
      return;
    }

    const btn = document.getElementById('btn-settle-confirm');
    btn.disabled = true;
    btn.textContent = '結算中...';

    try {
      const res = await LedgerApi.settleSplit({
        incomingTxId: selectedIncomingId || '',
        allocations: allocList
      });
      if (res && Array.isArray(res.updatedTransactions)) {
        const byId = new Map(res.updatedTransactions.map((u) => [u.id, u]));
        state.transactions = state.transactions.map((t) => byId.get(t.id) || t);
      }
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showUndoToast(`已完成 ${allocList.length} 筆 AA 拆帳結算！`, res.undo);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '確認結算並扣減待收';
      showToast(err.message || '結算失敗', 'error');
    }
  });
}

export function openNetWorthModal(targetYm = '') {
  const defaultYm = /^\d{4}-\d{2}$/.test(targetYm) ? targetYm : (state.yearMonth || getCurrentHktYearMonth());
  const todayStr = formatHktDate();
  const fxRates = state.fxRates || {};
  const series = computeNetWorthSeries(state.netWorthSnapshots || [], fxRates);
  const currencyList = ['HKD', 'USD', 'JPY', 'CNY', 'GBP', 'EUR', 'TWD', 'SGD', 'AUD'];
  const getRate = (cur) => {
    const c = String(cur || 'HKD').toUpperCase();
    if (c === 'HKD') return 1;
    return Number(fxRates[c]) > 0 ? Number(fxRates[c]) : (CURRENCIES[c]?.rateToHkd || 1);
  };

  const toEditorRow = (item, keepId = true) => {
    const kind = normalizeBalanceSheetKind(item?.kind);
    const currency = String(item?.currency || 'HKD').trim().toUpperCase() || 'HKD';
    const fxRate = Number(item?.fx_rate) > 0 ? Number(item.fx_rate) : getRate(currency);
    const rawHkd = Math.max(0, Number(item?.balance_hkd) || 0);
    const rawOrig = Number(item?.amount_orig);
    const amountOrig = currency === 'HKD'
      ? rawHkd
      : (!Number.isNaN(rawOrig) && rawOrig > 0 ? rawOrig : (fxRate > 0 ? Math.round((rawHkd / fxRate) * 100) / 100 : rawHkd));
    const balanceHkd = currency === 'HKD' ? amountOrig : Math.round(amountOrig * fxRate * 100) / 100;
    return {
      id: keepId ? (item?.id || '') : '',
      account_name: String(item?.account_name || ''),
      kind,
      currency,
      amount_orig: amountOrig,
      fx_rate: fxRate,
      balance_hkd: balanceHkd,
      source: item?.source || 'manual',
      note: item?.note || ''
    };
  };

  const seedEntriesForYm = (ym) => {
    const existing = (state.netWorthSnapshots || []).filter((item) => item.ym === ym);
    if (existing.length) {
      return existing.map((item) => toEditorRow(item, true));
    }
    if (series.latestEntries && series.latestEntries.length) {
      return series.latestEntries.map((item) => toEditorRow(item, false));
    }
    return [
      toEditorRow({ account_name: '銀行活期 / 儲蓄', kind: 'cash', currency: 'HKD', amount_orig: 0 }, false),
      toEditorRow({ account_name: '強積金 / 固定資產', kind: 'fixed', currency: 'HKD', amount_orig: 0 }, false),
      toEditorRow({ account_name: '信用卡未找數結欠', kind: 'credit_card', currency: 'HKD', amount_orig: 0 }, false)
    ];
  };

  let rows = seedEntriesForYm(defaultYm);
  const ibkrLinked = Boolean(state.balanceSheetConfig?.includeIbkrPortfolio && state.ibkrPortfolio);

  openModal({
    title: '更新資產與負債結餘',
    bodyHtml: `
      <div class="form-grid" style="margin-bottom:12px;">
        <div class="form-field">
          <label class="field-label" for="nw-ym">快照月份</label>
          <input id="nw-ym" class="input num" type="month" value="${escapeHtml(defaultYm)}" />
        </div>
        <div class="form-field">
          <label class="field-label" for="nw-date">記錄日期</label>
          <input id="nw-date" class="input num" type="date" value="${escapeHtml(todayStr)}" />
        </div>
      </div>

      ${ibkrLinked ? `
        <div class="nw-ibkr-tip">IBKR 持倉與現金已啟用自動同步，此處無需重複輸入 IBKR 金額。</div>
      ` : ''}

      <div class="net-worth-kpi-strip modal-nw-kpis nw-4col-kpis" style="margin-bottom:12px;">
        <div><span>手動總資產</span><strong id="nw-preview-assets" class="num">HK$0</strong></div>
        <div><span>手動總負債</span><strong id="nw-preview-debt" class="num" style="color:var(--text-rose);">HK$0</strong></div>
        <div><span>手動淨值</span><strong id="nw-preview-net" class="num" style="color:var(--text-emerald);">HK$0</strong></div>
        <div><span>負債比</span><strong id="nw-preview-ratio" class="num">0%</strong></div>
      </div>

      <div id="nw-rows-wrap" class="nw-rows-wrap"></div>
      <button id="btn-nw-add-row" class="btn btn-sm" type="button" style="margin-top:10px;">+ 新增帳戶項目</button>
    `,
    footerHtml: `
      <div style="display:flex;gap:10px;">
        <button id="btn-nw-cancel" class="btn" style="flex:1;" type="button">取消</button>
        <button id="btn-nw-save" class="btn btn-primary" style="flex:1;" type="button">儲存本月結餘</button>
      </div>
    `
  });

  const updatePreview = () => {
    let assets = 0;
    let debt = 0;
    rows.forEach((r) => {
      const val = Math.max(0, Number(r.balance_hkd) || 0);
      if (isLiabilityKind(r.kind)) debt += val;
      else assets += val;
    });
    const net = assets - debt;
    const ratio = assets > 0 ? Math.round((debt / assets) * 1000) / 10 : 0;
    const assetsEl = document.getElementById('nw-preview-assets');
    const debtEl = document.getElementById('nw-preview-debt');
    const netEl = document.getElementById('nw-preview-net');
    const ratioEl = document.getElementById('nw-preview-ratio');
    if (assetsEl) assetsEl.textContent = formatHKD(assets, { decimals: 0 });
    if (debtEl) debtEl.textContent = formatHKD(debt, { decimals: 0 });
    if (netEl) {
      netEl.textContent = formatHKD(net, { signed: net < 0, decimals: 0 });
      netEl.style.color = net >= 0 ? 'var(--text-emerald)' : 'var(--text-rose)';
    }
    if (ratioEl) ratioEl.textContent = `${ratio}%`;
  };

  const renderRows = () => {
    const wrap = document.getElementById('nw-rows-wrap');
    if (!wrap) return;
    wrap.innerHTML = rows.map((row, idx) => `
      <div class="nw-editor-row nw-editor-row-v2" data-nw-row="${idx}">
        <div class="nw-editor-top">
          <input class="input nw-name-input" type="text" value="${escapeHtml(row.account_name)}" placeholder="帳戶 / 資產或負債名稱" data-nw-name="${idx}" />
          <button class="icon-btn nw-del-row" type="button" data-nw-del="${idx}" aria-label="刪除項目">✕</button>
        </div>
        <div class="nw-editor-bottom">
          <select class="input nw-kind-select" data-nw-kind="${idx}" aria-label="分類">
            ${BALANCE_SHEET_GROUPS.map((g) => `
              <option value="${g.id}" ${row.kind === g.id ? 'selected' : ''}>${escapeHtml(g.label)}</option>
            `).join('')}
          </select>
          <select class="input nw-cur-select" data-nw-cur="${idx}" aria-label="幣種">
            ${currencyList.map((code) => `
              <option value="${code}" ${row.currency === code ? 'selected' : ''}>${code}</option>
            `).join('')}
          </select>
          <input class="input num nw-bal-input" type="number" step="0.01" min="0" value="${Number(row.amount_orig) || 0}" data-nw-amt="${idx}" aria-label="結餘原幣金額" />
        </div>
        <div class="nw-fx-hint num" id="nw-fx-hint-${idx}" ${row.currency === 'HKD' ? 'hidden' : ''}>
          折算約 ${formatHKD(row.balance_hkd, { decimals: 0 })} (1 ${escapeHtml(row.currency)} ≈ ${Number(row.fx_rate).toFixed(3)} HKD)
        </div>
      </div>
    `).join('');

    const refreshRowHkd = (i) => {
      const r = rows[i];
      if (!r) return;
      r.balance_hkd = r.currency === 'HKD'
        ? Math.max(0, Math.round((Number(r.amount_orig) || 0) * 100) / 100)
        : Math.max(0, Math.round((Number(r.amount_orig) || 0) * (Number(r.fx_rate) || 1) * 100) / 100);
      const hint = document.getElementById(`nw-fx-hint-${i}`);
      if (hint) {
        hint.hidden = r.currency === 'HKD';
        if (!hint.hidden) {
          hint.textContent = `折算約 ${formatHKD(r.balance_hkd, { decimals: 0 })} (1 ${r.currency} ≈ ${Number(r.fx_rate).toFixed(3)} HKD)`;
        }
      }
      updatePreview();
    };

    wrap.querySelectorAll('[data-nw-name]').forEach((el) => {
      el.addEventListener('input', () => {
        const i = Number(el.dataset.nwName);
        if (rows[i]) rows[i].account_name = el.value;
      });
    });
    wrap.querySelectorAll('[data-nw-kind]').forEach((el) => {
      el.addEventListener('change', () => {
        const i = Number(el.dataset.nwKind);
        if (rows[i]) {
          rows[i].kind = normalizeBalanceSheetKind(el.value);
          updatePreview();
        }
      });
    });
    wrap.querySelectorAll('[data-nw-cur]').forEach((el) => {
      el.addEventListener('change', () => {
        const i = Number(el.dataset.nwCur);
        if (rows[i]) {
          rows[i].currency = el.value;
          rows[i].fx_rate = getRate(el.value);
          refreshRowHkd(i);
        }
      });
    });
    wrap.querySelectorAll('[data-nw-amt]').forEach((el) => {
      el.addEventListener('input', () => {
        const i = Number(el.dataset.nwAmt);
        if (rows[i]) {
          rows[i].amount_orig = Math.max(0, Number(el.value) || 0);
          refreshRowHkd(i);
        }
      });
    });
    wrap.querySelectorAll('[data-nw-del]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = Number(el.dataset.nwDel);
        rows.splice(i, 1);
        renderRows();
        updatePreview();
      });
    });
    updatePreview();
  };

  renderRows();

  document.getElementById('nw-ym')?.addEventListener('change', (e) => {
    const nextYm = e.target.value;
    if (/^\d{4}-\d{2}$/.test(nextYm)) {
      rows = seedEntriesForYm(nextYm);
      renderRows();
    }
  });
  document.getElementById('btn-nw-add-row')?.addEventListener('click', () => {
    rows.push(toEditorRow({ account_name: '', kind: 'cash', currency: 'HKD', amount_orig: 0 }, false));
    renderRows();
  });
  document.getElementById('btn-nw-cancel')?.addEventListener('click', closeModal);

  const saveBtn = document.getElementById('btn-nw-save');
  saveBtn?.addEventListener('click', async () => {
    if (saveBtn.disabled) return;
    const ym = document.getElementById('nw-ym')?.value || defaultYm;
    const date = document.getElementById('nw-date')?.value || todayStr;
    const cleanEntries = rows
      .map((r) => ({ ...r, account_name: String(r.account_name || '').trim() }))
      .filter((r) => r.account_name);
    if (!cleanEntries.length && !ibkrLinked) {
      showToast('請至少保留一個有名稱的帳戶項目', 'error');
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';
    try {
      const res = await LedgerApi.saveNetWorthSnapshot({ ym, date, entries: cleanEntries });
      state.netWorthSnapshots = res.netWorthSnapshots || state.netWorthSnapshots;
      closeModal();
      renderCurrentView();
      showToast(`已儲存 ${ym} 資產負債結餘`);
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = '儲存本月結餘';
      showToast(err.message || '儲存結餘失敗', 'error');
    }
  });
}

export function openBalanceSheetSettingsModal() {
  const cfg = normalizeBalanceSheetConfig(state.balanceSheetConfig);
  const currentSheetId = String(state.ibkrSheetId || '');
  const assetGroups = BALANCE_SHEET_GROUPS.filter((g) => g.side === 'asset');

  openModal({
    title: '資產負債連動與目標配置',
    bodyHtml: `
      <div class="bs-modal-section">
        <div class="bs-modal-section-title">自動數據連動</div>
        <div class="toggle-row" style="margin-bottom:8px;">
          <div>
            <div class="toggle-title">自動計入 IBKR 投資組合</div>
            <div class="toggle-desc">同步有效 ETF 持倉市值及未投資 USD/HKD 現金</div>
          </div>
          <label class="switch" aria-label="計入 IBKR">
            <input id="bs-inc-ibkr" type="checkbox" ${cfg.includeIbkrPortfolio ? 'checked' : ''} />
            <span class="switch-slider"></span>
          </label>
        </div>
        <div class="toggle-row" style="margin-bottom:8px;">
          <div>
            <div class="toggle-title">自動計入待收 AA 墊支</div>
            <div class="toggle-desc">將未收回的 AA 分帳款項計入「應收款項」</div>
          </div>
          <label class="switch" aria-label="計入待收 AA">
            <input id="bs-inc-aa" type="checkbox" ${cfg.includePendingAA ? 'checked' : ''} />
            <span class="switch-slider"></span>
          </label>
        </div>
        <div class="toggle-row">
          <div>
            <div class="toggle-title">自動計入未還信用卡月結單</div>
            <div class="toggle-desc">將未標記已還款的結單結欠計入「信用卡／短期負債」</div>
          </div>
          <label class="switch" aria-label="計入未還月結單">
            <input id="bs-inc-stmt" type="checkbox" ${cfg.includeUnpaidStatements ? 'checked' : ''} />
            <span class="switch-slider"></span>
          </label>
        </div>
      </div>

      <div class="bs-modal-section">
        <div class="bs-modal-section-head">
          <div class="bs-modal-section-title">目標資產配置比例 (%)</div>
          <span id="bs-target-sum" class="pill num" style="font-size:11.5px;padding:3px 9px;">合計 0%</span>
        </div>
        <p class="bs-modal-desc">留空或設為 0% 代表暫不追蹤目標偏離；建議總和為 100%。</p>
        <div class="form-grid">
          ${assetGroups.map((g) => `
            <div class="form-field">
              <label class="field-label" for="bs-target-${g.id}">${escapeHtml(g.label)} (%)</label>
              <input id="bs-target-${g.id}" class="input num" type="number" min="0" max="100" step="0.5" value="${cfg.targetAllocation[g.id] || 0}" data-bs-target="${g.id}" />
            </div>
          `).join('')}
        </div>
      </div>

      <div class="bs-modal-section">
        <div class="bs-modal-section-title">IBKR 紀錄 Google Sheet（唯讀同步）</div>
        <p class="bs-modal-desc">貼上你 Google Drive 的《Interactive Brokers 月供及調倉紀錄》試算表連結或 Sheet ID；不會上傳至公開程式碼庫。</p>
        <input id="bs-ibkr-sheet-input" class="input" placeholder="https://docs.google.com/spreadsheets/d/..." value="${escapeHtml(currentSheetId)}" />
      </div>
    `,
    footerHtml: `
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button id="btn-bs-cancel" class="btn" style="flex:1;min-width:90px;" type="button">取消</button>
        <button id="btn-bs-save" class="btn" style="flex:1;min-width:110px;" type="button">儲存設定</button>
        <button id="btn-bs-save-sync" class="btn btn-primary" style="flex:1.4;min-width:150px;" type="button">儲存並同步 IBKR</button>
      </div>
    `
  });

  const updateTargetSum = () => {
    let sum = 0;
    document.querySelectorAll('[data-bs-target]').forEach((el) => {
      sum += Math.max(0, Number(el.value) || 0);
    });
    sum = Math.round(sum * 10) / 10;
    const badge = document.getElementById('bs-target-sum');
    if (badge) {
      badge.textContent = sum === 0 ? '未啟用目標 (0%)' : `合計 ${sum}%${Math.abs(sum - 100) < 0.01 ? ' ✓' : ' (建議 100%)'}`;
      badge.style.color = sum === 0 ? 'var(--text-muted)' : (Math.abs(sum - 100) < 0.01 ? 'var(--text-emerald)' : 'var(--text-amber)');
    }
  };
  document.querySelectorAll('[data-bs-target]').forEach((el) => el.addEventListener('input', updateTargetSum));
  updateTargetSum();

  document.getElementById('btn-bs-cancel')?.addEventListener('click', closeModal);

  const collectForm = () => {
    const targetAllocation = {};
    document.querySelectorAll('[data-bs-target]').forEach((el) => {
      targetAllocation[el.dataset.bsTarget] = Math.max(0, Number(el.value) || 0);
    });
    const balanceSheetConfig = normalizeBalanceSheetConfig({
      includeIbkrPortfolio: Boolean(document.getElementById('bs-inc-ibkr')?.checked),
      includePendingAA: Boolean(document.getElementById('bs-inc-aa')?.checked),
      includeUnpaidStatements: Boolean(document.getElementById('bs-inc-stmt')?.checked),
      targetAllocation
    });
    const rawSheetInput = String(document.getElementById('bs-ibkr-sheet-input')?.value || '').trim();
    if (rawSheetInput && rawSheetInput !== 'demo-ibkr-sheet' && !extractGoogleSheetId(rawSheetInput)) {
      throw new Error('請貼上有效的 Google Sheet 網址或試算表 ID');
    }
    return { balanceSheetConfig, rawSheetInput };
  };

  const handleSave = async (withSync) => {
    const saveBtn = document.getElementById('btn-bs-save');
    const syncBtn = document.getElementById('btn-bs-save-sync');
    let form = null;
    try {
      form = collectForm();
    } catch (err) {
      showToast(err.message, 'error');
      return;
    }
    if (saveBtn) saveBtn.disabled = true;
    if (syncBtn) syncBtn.disabled = true;
    if (withSync && syncBtn) syncBtn.textContent = '同步中...';
    else if (saveBtn) saveBtn.textContent = '儲存中...';

    try {
      const cfgRes = await LedgerApi.saveBalanceSheetConfig({
        balanceSheetConfig: form.balanceSheetConfig,
        ibkrSheetId: form.rawSheetInput
      });
      state.balanceSheetConfig = cfgRes.balanceSheetConfig || form.balanceSheetConfig;
      state.ibkrSheetId = String(cfgRes.ibkrSheetId || '');
      if (cfgRes.ibkrPortfolio !== undefined) state.ibkrPortfolio = cfgRes.ibkrPortfolio;

      if (withSync && (form.rawSheetInput || state.ibkrSheetId || state.mode === 'demo')) {
        const syncRes = await LedgerApi.syncIbkrPortfolio({
          sheetId: form.rawSheetInput || state.ibkrSheetId
        });
        state.ibkrPortfolio = syncRes.ibkrPortfolio || state.ibkrPortfolio;
        state.ibkrSheetId = String(syncRes.ibkrSheetId || state.ibkrSheetId || '');
        showToast('已儲存設定並完成 IBKR 投資組合同步');
      } else {
        showToast('已儲存資產負債表設定');
      }
      closeModal();
      renderCurrentView();
    } catch (err) {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '儲存設定';
      }
      if (syncBtn) {
        syncBtn.disabled = false;
        syncBtn.textContent = '儲存並同步 IBKR';
      }
      showToast(err.message || '儲存或同步失敗', 'error');
    }
  };

  document.getElementById('btn-bs-save')?.addEventListener('click', () => handleSave(false));
  document.getElementById('btn-bs-save-sync')?.addEventListener('click', () => handleSave(true));
}

export function openLoanProfileModal(existingLoan = null) {
  const isEdit = Boolean(existingLoan && existingLoan.id);
  const cfg = normalizeBalanceSheetConfig(state.balanceSheetConfig);
  const series = computeNetWorthSeries(state.netWorthSnapshots || [], state.fxRates);
  const existingLoanAccounts = series.latestEntries
    .filter((entry) => normalizeBalanceSheetKind(entry.kind) === 'loan')
    .map((entry) => entry.account_name);
  const accountOptions = (state.accounts || []).map((a) => a.name).filter(Boolean);
  const defaultCats = getAllCategories().filter((c) => c.id !== '收入' && c.id !== '內部轉帳');

  const loan = existingLoan || {
    id: `loan_${Date.now().toString(36)}`,
    name: '',
    accountName: existingLoanAccounts[0] || '',
    remainingPrincipalHkd: '',
    annualRatePct: 3.5,
    monthlyPaymentHkd: '',
    repaymentDay: 15,
    paymentAccount: accountOptions[0] || '銀行自動轉帳',
    category: '居住水電',
    autoRun: false
  };

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${isEdit ? '編輯按揭／貸款檔案' : '新增按揭／貸款檔案'}</h3>
      <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
    </div>
    <div class="modal-body-stack">
      <label class="field">
        <span>貸款名稱</span>
        <input id="loan-name" class="input" type="text" placeholder="例如：住宅按揭 (HSBC)" value="${escapeHtml(loan.name)}" />
      </label>
      <label class="field">
        <span>連動資產負債表項目名稱</span>
        <input id="loan-account-name" class="input" type="text" list="loan-nw-datalist" placeholder="供款後自動扣減此負債餘額" value="${escapeHtml(loan.accountName || loan.name)}" />
        <datalist id="loan-nw-datalist">
          ${existingLoanAccounts.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('')}
        </datalist>
      </label>
      <div class="grid-2">
        <label class="field">
          <span>剩餘本金 (HKD)</span>
          <input id="loan-principal" class="input num" type="number" min="0" step="100" value="${escapeHtml(loan.remainingPrincipalHkd)}" />
        </label>
        <label class="field">
          <span>年利率 (%)</span>
          <input id="loan-rate" class="input num" type="number" min="0" max="50" step="0.01" value="${escapeHtml(loan.annualRatePct)}" />
        </label>
      </div>
      <div class="grid-2">
        <label class="field">
          <span>每月供款 (HKD)</span>
          <input id="loan-payment" class="input num" type="number" min="0" step="10" value="${escapeHtml(loan.monthlyPaymentHkd)}" />
        </label>
        <label class="field">
          <span>每月扣數日 (1-28)</span>
          <input id="loan-day" class="input num" type="number" min="1" max="28" value="${escapeHtml(loan.repaymentDay || 15)}" />
        </label>
      </div>
      <div class="grid-2">
        <label class="field">
          <span>付款帳戶</span>
          <input id="loan-pay-account" class="input" type="text" list="loan-pay-acc-list" value="${escapeHtml(loan.paymentAccount || '')}" />
          <datalist id="loan-pay-acc-list">
            ${accountOptions.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('')}
            <option value="銀行自動轉帳"></option>
          </datalist>
        </label>
        <label class="field">
          <span>利息支出分類</span>
          <select id="loan-category" class="input">
            ${defaultCats.map((c) => `<option value="${escapeHtml(c.id)}" ${loan.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
          </select>
        </label>
      </div>
      <label class="wealth-linkage-chip" style="justify-content:flex-start;">
        <input id="loan-auto-run" type="checkbox" ${loan.autoRun ? 'checked' : ''} />
        <span>每月扣數日自動記帳並扣減貸款餘額</span>
      </label>
      <div id="loan-profile-preview" class="loan-split-preview"></div>
    </div>
    <div class="modal-footer" style="justify-content:${isEdit ? 'space-between' : 'flex-end'};">
      ${isEdit ? '<button id="btn-loan-delete" class="btn btn-danger" type="button">刪除貸款</button>' : ''}
      <div style="display:flex;gap:8px;">
        <button id="btn-loan-cancel" class="btn" type="button">取消</button>
        <button id="btn-loan-save" class="btn btn-primary" type="button">儲存貸款檔案</button>
      </div>
    </div>
  `);

  const updatePreview = () => {
    const p = Number(document.getElementById('loan-principal')?.value) || 0;
    const r = Number(document.getElementById('loan-rate')?.value) || 0;
    const m = Number(document.getElementById('loan-payment')?.value) || 0;
    const split = computeLoanInstallmentSplit(p, r, m);
    const previewEl = document.getElementById('loan-profile-preview');
    if (!previewEl) return;
    previewEl.innerHTML = `
      <div class="loan-preview-row num">
        <span>預估下期本金：<strong>${formatHKD(split.principalHkd, { decimals: 0 })}</strong></span>
        <span>預估下期利息（計入支出）：<strong>${formatHKD(split.interestHkd, { decimals: 0 })}</strong></span>
      </div>
      ${split.negativeAmortization ? '<div class="loan-preview-warn">提醒：每月供款少於當期利息，無法扣減本金。</div>' : ''}
    `;
  };
  ['loan-principal', 'loan-rate', 'loan-payment'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updatePreview);
  });
  updatePreview();

  document.getElementById('modal-close')?.addEventListener('click', closeModal);
  document.getElementById('btn-loan-cancel')?.addEventListener('click', closeModal);

  document.getElementById('btn-loan-save')?.addEventListener('click', async () => {
    const name = String(document.getElementById('loan-name')?.value || '').trim();
    if (!name) {
      showToast('請填寫貸款名稱', 'error');
      return;
    }
    const nextLoan = normalizeLoanProfile({
      id: loan.id,
      name,
      accountName: String(document.getElementById('loan-account-name')?.value || '').trim() || name,
      remainingPrincipalHkd: Number(document.getElementById('loan-principal')?.value) || 0,
      annualRatePct: Number(document.getElementById('loan-rate')?.value) || 0,
      monthlyPaymentHkd: Number(document.getElementById('loan-payment')?.value) || 0,
      repaymentDay: Number(document.getElementById('loan-day')?.value) || 15,
      paymentAccount: String(document.getElementById('loan-pay-account')?.value || '').trim() || '銀行自動轉帳',
      category: document.getElementById('loan-category')?.value || '居住水電',
      autoRun: Boolean(document.getElementById('loan-auto-run')?.checked),
      lastRunYm: loan.lastRunYm || '',
      updatedAt: new Date().toISOString()
    });
    const loans = (cfg.loans || []).slice();
    const idx = loans.findIndex((item) => item.id === nextLoan.id);
    if (idx !== -1) loans[idx] = nextLoan;
    else loans.push(nextLoan);

    const nextCfg = normalizeBalanceSheetConfig({ ...cfg, loans });
    const btn = document.getElementById('btn-loan-save');
    if (btn) { btn.disabled = true; btn.textContent = '儲存中...'; }
    try {
      const res = await LedgerApi.saveBalanceSheetConfig({ balanceSheetConfig: nextCfg });
      state.balanceSheetConfig = normalizeBalanceSheetConfig(res.balanceSheetConfig || nextCfg);
      closeModal();
      showToast(isEdit ? '已更新貸款檔案' : '已新增貸款檔案');
      renderCurrentView();
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = '儲存貸款檔案'; }
      showToast(err.message || '儲存失敗', 'error');
    }
  });

  document.getElementById('btn-loan-delete')?.addEventListener('click', () => {
    openConfirmModal({
      title: '刪除貸款檔案',
      message: `確定要刪除「${loan.name}」？已入帳的供款交易和資產負債表歷史紀錄不會受影響。`,
      confirmText: '確認刪除',
      onConfirm: async () => {
        const nextLoans = (cfg.loans || []).filter((item) => item.id !== loan.id);
        const nextCfg = normalizeBalanceSheetConfig({ ...cfg, loans: nextLoans });
        const res = await LedgerApi.saveBalanceSheetConfig({ balanceSheetConfig: nextCfg });
        state.balanceSheetConfig = normalizeBalanceSheetConfig(res.balanceSheetConfig || nextCfg);
        closeModal();
        showToast('已刪除貸款檔案');
        renderCurrentView();
      }
    });
  });
}

export function openRecordLoanPaymentModal(loan) {
  if (!loan) return;
  const defaultYm = state.yearMonth || getCurrentHktYearMonth();
  const padDay = String(Math.min(28, Math.max(1, Number(loan.repaymentDay) || 15))).padStart(2, '0');
  const defaultDate = `${defaultYm}-${padDay}`;

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">記錄貸款供款 · ${escapeHtml(loan.name)}</h3>
      <button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button>
    </div>
    <div class="modal-body-stack">
      <div class="grid-2">
        <label class="field">
          <span>期數月份</span>
          <input id="pay-loan-ym" class="input" type="month" value="${escapeHtml(defaultYm)}" />
        </label>
        <label class="field">
          <span>扣款日期</span>
          <input id="pay-loan-date" class="input" type="date" value="${escapeHtml(defaultDate)}" />
        </label>
      </div>
      <div class="grid-2">
        <label class="field">
          <span>本期年利率 (%)</span>
          <input id="pay-loan-rate" class="input num" type="number" min="0" max="50" step="0.01" value="${escapeHtml(loan.annualRatePct)}" />
        </label>
        <label class="field">
          <span>本期供款總額 (HKD)</span>
          <input id="pay-loan-amount" class="input num" type="number" min="0" step="1" value="${escapeHtml(loan.monthlyPaymentHkd)}" />
        </label>
      </div>
      <label class="field">
        <span>備註（選填）</span>
        <input id="pay-loan-note" class="input" type="text" placeholder="留空會自動填寫本息明細" />
      </label>
      <div id="pay-loan-preview" class="loan-split-preview"></div>
    </div>
    <div class="modal-footer">
      <button id="btn-pay-loan-cancel" class="btn" type="button">取消</button>
      <button id="btn-pay-loan-submit" class="btn btn-primary" type="button">確認入帳並扣減負債</button>
    </div>
  `);

  const updatePreview = () => {
    const r = Number(document.getElementById('pay-loan-rate')?.value) || 0;
    const m = Number(document.getElementById('pay-loan-amount')?.value) || 0;
    const split = computeLoanInstallmentSplit(loan.remainingPrincipalHkd, r, m);
    const previewEl = document.getElementById('pay-loan-preview');
    if (!previewEl) return;
    previewEl.innerHTML = `
      <div class="loan-preview-row num">
        <span>計入本月支出（利息）：<strong style="color:var(--text-rose);">${formatHKD(split.interestHkd, { decimals: 2 })}</strong></span>
        <span>扣減貸款負債（本金）：<strong style="color:var(--text-emerald);">${formatHKD(split.principalHkd, { decimals: 2 })}</strong></span>
      </div>
      <div class="loan-preview-sub num">
        供款後剩餘本金：${formatHKD(loan.remainingPrincipalHkd, { decimals: 0 })} → <strong>${formatHKD(split.remainingAfterHkd, { decimals: 0 })}</strong>
      </div>
      ${split.negativeAmortization ? '<div class="loan-preview-warn">提醒：本期供款低於利息，本金不會減少。</div>' : ''}
      ${split.isFinalPayment ? '<div class="loan-preview-ok">此期供款後將全數清還貸款本金！</div>' : ''}
    `;
  };
  ['pay-loan-rate', 'pay-loan-amount'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updatePreview);
  });
  updatePreview();

  document.getElementById('modal-close')?.addEventListener('click', closeModal);
  document.getElementById('btn-pay-loan-cancel')?.addEventListener('click', closeModal);
  document.getElementById('btn-pay-loan-submit')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-pay-loan-submit');
    if (btn) { btn.disabled = true; btn.textContent = '入帳中...'; }
    try {
      const res = await LedgerApi.recordLoanRepayment({
        loanId: loan.id,
        ym: document.getElementById('pay-loan-ym')?.value || defaultYm,
        date: document.getElementById('pay-loan-date')?.value || defaultDate,
        annualRatePct: Number(document.getElementById('pay-loan-rate')?.value),
        monthlyPaymentHkd: Number(document.getElementById('pay-loan-amount')?.value),
        note: document.getElementById('pay-loan-note')?.value || ''
      });
      if (res.transaction && !res.idempotent) {
        const existsIdx = state.transactions.findIndex((t) => t.id === res.transaction.id);
        if (existsIdx === -1) state.transactions.unshift(res.transaction);
        else state.transactions[existsIdx] = res.transaction;
      }
      if (res.balanceSheetConfig) state.balanceSheetConfig = normalizeBalanceSheetConfig(res.balanceSheetConfig);
      if (Array.isArray(res.netWorthSnapshots)) state.netWorthSnapshots = res.netWorthSnapshots;
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      if (res.idempotent) {
        showToast('該期供款已經入帳，已自動略過重複建立');
      } else {
        showUndoToast(`已記錄「${loan.name}」供款並扣減負債餘額`, res.undo);
      }
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = '確認入帳並扣減負債'; }
      showToast(err.message || '記錄貸款供款失敗', 'error');
    }
  });
}

