import {
  CATEGORY_ICONS,
  formatHKD,
  formatHktDate,
  getAllCategories,
  getCurrentHktYearMonth,
  renderIconByKey,
  setRuntimeCategories
} from '../config.js';
import {
  computeNetWorthSeries,
  computePendingSplitHkd,
  computeSplitSummary
} from '../parser-core.js';
import { LedgerApi } from '../api.js';
import {
  escapeHtml,
  renderCurrentView,
  showToast,
  state,
  updateTopbarChrome
} from '../state.js';
import { closeModal, openModal, showUndoToast } from './modals.js';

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
        <input id="acc-aliases" class="input" placeholder="例如：Apple Pay (HSBC Red), HSBC Red, HSBC 信用卡" value="${escapeHtml(seed ? (seed.aliases || '') : '')}" />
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
    const saveBtn = document.getElementById('btn-acc-save');
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';

    const nextItem = {
      id: isEdit ? existingAccount.id : `acc_${Date.now()}`,
      name,
      type: document.getElementById('acc-type').value,
      aliases: document.getElementById('acc-aliases').value.trim(),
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
  const series = computeNetWorthSeries(state.netWorthSnapshots || []);

  const seedEntriesForYm = (ym) => {
    const existing = (state.netWorthSnapshots || []).filter((item) => item.ym === ym);
    if (existing.length) {
      return existing.map((item) => ({
        id: item.id,
        account_name: item.account_name,
        kind: item.kind || 'cash',
        balance_hkd: Number(item.balance_hkd) || 0,
        note: item.note || ''
      }));
    }
    if (series.latestEntries && series.latestEntries.length) {
      return series.latestEntries.map((item) => ({
        id: '',
        account_name: item.account_name,
        kind: item.kind || 'cash',
        balance_hkd: Number(item.balance_hkd) || 0,
        note: item.note || ''
      }));
    }
    return [
      { id: '', account_name: '銀行活期 / 儲蓄', kind: 'cash', balance_hkd: 0, note: '' },
      { id: '', account_name: '投資戶口 / ETF', kind: 'investment', balance_hkd: 0, note: '' },
      { id: '', account_name: '信用卡 / 貸款結欠', kind: 'debt', balance_hkd: 0, note: '' }
    ];
  };

  let rows = seedEntriesForYm(defaultYm);

  openModal({
    title: '記錄本月資產淨值快照',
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

      <div class="net-worth-kpi-strip modal-nw-kpis" style="margin-bottom:12px;">
        <div><span>總資產</span><strong id="nw-preview-assets" class="num">HK$0</strong></div>
        <div><span>總負債</span><strong id="nw-preview-debt" class="num" style="color:var(--text-rose);">HK$0</strong></div>
        <div><span>資產淨值</span><strong id="nw-preview-net" class="num" style="color:var(--text-emerald);">HK$0</strong></div>
      </div>

      <div id="nw-rows-wrap" class="nw-rows-wrap"></div>
      <button id="btn-nw-add-row" class="btn btn-sm" type="button" style="margin-top:8px;">+ 新增帳戶項目</button>
    `,
    footerHtml: `
      <div style="display:flex;gap:10px;">
        <button id="btn-nw-cancel" class="btn" style="flex:1;" type="button">取消</button>
        <button id="btn-nw-save" class="btn btn-primary" style="flex:1;" type="button">儲存本月快照</button>
      </div>
    `
  });

  const updatePreview = () => {
    let assets = 0;
    let debt = 0;
    rows.forEach((r) => {
      const val = Math.max(0, Number(r.balance_hkd) || 0);
      if (r.kind === 'debt') debt += val;
      else assets += val;
    });
    const net = assets - debt;
    const assetsEl = document.getElementById('nw-preview-assets');
    const debtEl = document.getElementById('nw-preview-debt');
    const netEl = document.getElementById('nw-preview-net');
    if (assetsEl) assetsEl.textContent = formatHKD(assets, { decimals: 0 });
    if (debtEl) debtEl.textContent = formatHKD(debt, { decimals: 0 });
    if (netEl) {
      netEl.textContent = formatHKD(net, { signed: net < 0, decimals: 0 });
      netEl.style.color = net >= 0 ? 'var(--text-emerald)' : 'var(--text-rose)';
    }
  };

  const renderRows = () => {
    const wrap = document.getElementById('nw-rows-wrap');
    if (!wrap) return;
    wrap.innerHTML = rows.map((row, idx) => `
      <div class="nw-editor-row" data-nw-row="${idx}">
        <input class="input nw-name-input" type="text" value="${escapeHtml(row.account_name)}" placeholder="帳戶 / 資產名稱" data-nw-name="${idx}" />
        <select class="input nw-kind-select" data-nw-kind="${idx}" aria-label="類別">
          <option value="cash" ${row.kind === 'cash' ? 'selected' : ''}>現金</option>
          <option value="investment" ${row.kind === 'investment' ? 'selected' : ''}>投資</option>
          <option value="debt" ${row.kind === 'debt' ? 'selected' : ''}>負債</option>
        </select>
        <input class="input num nw-bal-input" type="number" step="0.01" min="0" value="${Number(row.balance_hkd) || 0}" data-nw-bal="${idx}" aria-label="結餘 (HKD)" />
        <button class="icon-btn nw-del-row" type="button" data-nw-del="${idx}" aria-label="刪除項目">✕</button>
      </div>
    `).join('');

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
          rows[i].kind = el.value;
          updatePreview();
        }
      });
    });
    wrap.querySelectorAll('[data-nw-bal]').forEach((el) => {
      el.addEventListener('input', () => {
        const i = Number(el.dataset.nwBal);
        if (rows[i]) {
          rows[i].balance_hkd = Math.max(0, Number(el.value) || 0);
          updatePreview();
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
    rows.push({ id: '', account_name: '', kind: 'cash', balance_hkd: 0, note: '' });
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
    if (!cleanEntries.length) {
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
      showToast(`已儲存 ${ym} 資產淨值快照`);
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = '儲存本月快照';
      showToast(err.message || '儲存快照失敗', 'error');
    }
  });
}
