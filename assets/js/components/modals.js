import {
  CATEGORIES,
  CURRENCIES,
  QUICK_CURRENCIES,
  formatCurrencyAmount,
  formatHKD,
  formatHktDate,
  formatHktTime,
  formatHktTimeWithSeconds,
  getSourceMeta
} from '../config.js';
import {
  calculateNetShare,
  convertToHkd,
  isGenericPlaceholderMerchant
} from '../parser-core.js';
import { LedgerApi } from '../api.js';
import {
  escapeHtml,
  isPendingOctopusAmount,
  renderCurrentView,
  showToast,
  state,
  updateTopbarChrome
} from '../state.js';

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

  return () => activeCode;
}

/* ==================== Modals ==================== */
let isConfirmBusy = false;

export function openModal(html) {
  const backdrop = document.getElementById('modal-backdrop');
  const panel = document.getElementById('modal-panel');
  panel.innerHTML = html;
  backdrop.classList.add('open');
}

export function closeModal() {
  document.getElementById('modal-backdrop').classList.remove('open');
}

export function closeConfirmModal() {
  if (isConfirmBusy) return;
  document.getElementById('confirm-backdrop').classList.remove('open');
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

export function openEditModal(tx) {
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
  const dateVal = formatHktDate(tx.date || tx.timestamp || new Date());

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">編輯帳目 · 外幣 / AA 拆帳</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    ${
      pendingOctopus
        ? `<div class="pending-amount-banner">🚇 八達通拍卡待補金額 — 請輸入實際銀碼（可順手填寫商戶或分類）</div>`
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
        <label class="field-label">幣別快捷切換</label>
        ${renderCurrencyPicker('edit', selectedCurrency)}
      </div>
      <div class="form-field" id="edit-orig-wrap">
        <label class="field-label" id="edit-orig-label" for="edit-amount-orig">金額 (${escapeHtml(selectedCurrency)})</label>
        <input id="edit-amount-orig" class="input num" type="number" step="0.01" value="${pendingOctopus ? '' : initialOrig}" ${pendingOctopus ? 'placeholder="例如：17.00"' : ''} />
      </div>
      <div class="form-field" id="edit-hkd-wrap" style="${selectedCurrency === 'HKD' ? 'display:none;' : ''}">
        <label class="field-label" for="edit-amount-hkd">折合港幣 (HKD，可手動微調)</label>
        <input id="edit-amount-hkd" class="input num" type="number" step="0.01" value="${initialHkd}" />
      </div>
    </div>

    <div id="edit-fx-hint" class="fx-hint-box" style="${selectedCurrency === 'HKD' ? 'display:none;' : ''}"></div>

    <div style="margin-bottom:14px;">
      <div id="edit-cat-chips-wrap" style="${selectedType === 'transfer' || selectedType === 'income' || selectedType === 'investment' ? 'display:none;' : ''}">
        <div class="field-label" style="margin-bottom:8px;">快速選擇分類</div>
        <div class="chip-row" id="edit-cat-chips">
          ${CATEGORIES.map((c) => `<button class="chip ${selectedCat === c.id ? 'active' : ''}" data-pick-cat="${c.id}" type="button">${c.label}</button>`).join('')}
        </div>
      </div>
      <label id="edit-learn-wrap" style="display:${selectedType === 'income' ? 'none' : 'flex'};align-items:center;gap:8px;font-size:12.5px;color:var(--text-secondary);margin-top:10px;cursor:pointer;">
        <input id="edit-learn-rule" type="checkbox" ${defaultLearnRule ? 'checked' : ''} />
        記住此商戶分類規則（下次自動套用）
      </label>
    </div>

    <div class="aa-box" style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <span style="font-size:12.5px;font-weight:700;color:#C7D2FE;">AA 夾錢 / 代付拆帳</span>
        <span id="aa-net-preview" class="num" style="font-size:13px;font-weight:700;color:#34D399;">個人實付：${formatHKD(calculateNetShare(initialHkd, recovered))}</span>
      </div>
      <div class="chip-row" style="margin-bottom:10px;">
        <button class="chip" data-split-div="1" type="button">全額自付</button>
        <button class="chip" data-split-div="2" type="button">2 人平分</button>
        <button class="chip" data-split-div="3" type="button">3 人平分</button>
        <button class="chip" data-split-div="4" type="button">4 人平分</button>
      </div>
      <div class="form-field">
        <label class="field-label">已收返朋友款項 (HKD)</label>
        <input id="edit-recovered" class="input num" type="number" min="0" step="0.01" value="${recovered}" />
      </div>
    </div>

    <div class="form-field full" style="margin-bottom:14px;">
      <label class="field-label">備註</label>
      <input id="edit-note" class="input" value="${escapeHtml(tx.note || '')}" placeholder="例如：3人晚餐、已收 PayMe" />
    </div>

    ${
      tx.source || tx.payment_method || tx.merchant_raw
        ? `
      <div class="raw-preview-box">
        <div class="raw-preview-meta">
          <span class="tag">${escapeHtml(getSourceMeta(tx.source).label)}</span>
          ${tx.payment_method ? `<span>${escapeHtml(tx.payment_method)}</span>` : ''}
          ${dateVal ? `<span>· ${escapeHtml(dateVal)}${formatHktTime(tx.timestamp) ? ` ${escapeHtml(formatHktTime(tx.timestamp))}` : ''}</span>` : ''}
        </div>
        ${tx.merchant_raw ? `<div class="raw-preview-text">${escapeHtml(tx.merchant_raw)}</div>` : ''}
      </div>
    `
        : ''
    }

    <div style="display:flex;justify-content:space-between;gap:10px;">
      <button id="btn-delete-tx" class="btn btn-danger" type="button">刪除</button>
      <button id="btn-save-tx" class="btn btn-primary" style="flex:1;" type="button">儲存並確認</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);

  const origInput = document.getElementById('edit-amount-orig');
  const hkdInput = document.getElementById('edit-amount-hkd');
  const hkdWrap = document.getElementById('edit-hkd-wrap');
  const origLabel = document.getElementById('edit-orig-label');
  const fxHintEl = document.getElementById('edit-fx-hint');

  const getCurrentHkdGross = () => {
    if (selectedCurrency === 'HKD') return Number(origInput.value) || 0;
    return Number(hkdInput.value) || 0;
  };

  const updatePreview = () => {
    const g = getCurrentHkdGross();
    const r = Number(document.getElementById('edit-recovered').value) || 0;
    document.getElementById('aa-net-preview').textContent = `個人實付：${formatHKD(calculateNetShare(g, r))}`;
  };

  const syncFxHint = (recalcHkd = false) => {
    const meta = CURRENCIES[selectedCurrency] || { code: selectedCurrency, symbol: selectedCurrency };
    origLabel.textContent = selectedCurrency === 'HKD'
      ? '帳單總額 (HKD)'
      : `原幣金額 (${selectedCurrency} ${meta.symbol})`;

    const origVal = Number(origInput.value) || 0;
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
      const shownHkd = Number(hkdInput.value) || amount_hkd;
      fxHintEl.innerHTML = `<span>即時參考匯率：1 ${escapeHtml(selectedCurrency)} ≈ HK$${fx_rate}</span><strong class="num">${formatCurrencyAmount(origVal, selectedCurrency)} → ${formatHKD(shownHkd)}</strong>`;
    }
    updatePreview();
  };

  bindCurrencyPicker('edit', selectedCurrency, (nextCode) => {
    selectedCurrency = nextCode;
    syncFxHint(true);
  });

  origInput.addEventListener('input', () => syncFxHint(true));
  hkdInput.addEventListener('input', () => syncFxHint(false));
  document.getElementById('edit-recovered').addEventListener('input', updatePreview);
  syncFxHint(false);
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
    });
  });

  document.querySelectorAll('[data-pick-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCat = btn.dataset.pickCat;
      document.querySelectorAll('[data-pick-cat]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('[data-split-div]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const div = Number(btn.dataset.splitDiv);
      const g = getCurrentHkdGross();
      const myPart = Math.round((g / div) * 100) / 100;
      const rec = Math.round((g - myPart) * 100) / 100;
      document.getElementById('edit-recovered').value = rec;
      updatePreview();
    });
  });

  document.getElementById('btn-save-tx').addEventListener('click', async () => {
    try {
      const nextOrig = Number(origInput.value) || 0;
      if (pendingOctopus && selectedType === 'expense' && !(nextOrig > 0)) {
        showToast('請輸入大於 0 的實際金額', 'error');
        origInput.focus();
        return;
      }
      const nextHkd = selectedCurrency === 'HKD' ? nextOrig : (Number(hkdInput.value) || convertToHkd(nextOrig, selectedCurrency, state.fxRates).amount_hkd);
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
        currency: selectedCurrency,
        amount_orig: nextOrig,
        amount_hkd: nextHkd,
        recovered_hkd: Number(document.getElementById('edit-recovered').value) || 0,
        category: selectedType === 'transfer' ? '內部轉帳' : selectedType === 'income' ? '收入' : selectedType === 'investment' ? '投資儲蓄' : selectedCat,
        note: cleanedNote
      };
      const learnRule = selectedType !== 'income' && document.getElementById('edit-learn-rule').checked;
      const res = await LedgerApi.updateTransaction(tx.id, updates, learnRule, state.fxRates);
      const idx = state.transactions.findIndex((item) => item.id === tx.id);
      if (idx !== -1 && res.transaction) state.transactions[idx] = res.transaction;
      if (res.rules) state.rules = res.rules;

      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showToast(learnRule ? '已儲存帳目並學習商戶規則' : '已更新帳目');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-delete-tx').addEventListener('click', () => {
    const net = tx.my_share_hkd ?? calculateNetShare(tx.amount_hkd, tx.recovered_hkd);
    openConfirmModal({
      title: '確認刪除此筆帳目？',
      message: '刪除後將會從帳本與統計報表中永久移除，無法復原。',
      detailsHtml: `
        <div class="confirm-summary-row"><span class="confirm-summary-label">商戶 / 項目</span><span class="confirm-summary-val">${escapeHtml(tx.merchant || '未知商戶')}</span></div>
        <div class="confirm-summary-row"><span class="confirm-summary-label">日期 / 分類</span><span class="confirm-summary-val">${escapeHtml(tx.date || '')} · ${escapeHtml(tx.category || '其他')}</span></div>
        <div class="confirm-summary-row"><span class="confirm-summary-label">金額</span><span class="confirm-summary-val num">${formatHKD(net)}</span></div>
      `,
      confirmLabel: '確認永久刪除',
      onConfirm: async () => {
        await LedgerApi.deleteTransaction(tx.id);
        state.transactions = state.transactions.filter((item) => item.id !== tx.id);
        closeModal();
        updateTopbarChrome();
        renderCurrentView();
        showToast('已刪除帳目');
      }
    });
  });
}

export function openQuickAddModal() {
  let txType = 'expense';
  let selectedCat = '餐飲';
  let selectedCurrency = 'HKD';
  const today = formatHktDate(new Date());

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">3 秒快速補記</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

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
        <input id="add-amount" class="input num" type="number" step="0.01" placeholder="0.00" autofocus style="font-size:20px;font-weight:700;" />
      </div>
      <div class="form-field">
        <label class="field-label" for="add-merchant">商戶 / 項目</label>
        <input id="add-merchant" class="input" placeholder="例如：現金茶餐廳、月供 ETF" />
      </div>
      <div class="form-field">
        <label class="field-label" for="add-method">付款方式</label>
        <select id="add-method" class="input">
          <option value="現金">現金</option>
          <option value="PayMe">PayMe</option>
          <option value="HSBC FPS">轉數快 FPS</option>
          <option value="Apple Pay">Apple Pay</option>
          <option value="八達通">八達通</option>
          <option value="HSBC 信用卡">HSBC 信用卡</option>
        </select>
      </div>
      <div class="form-field">
        <label class="field-label" for="add-date">日期</label>
        <input id="add-date" class="input" type="date" value="${today}" />
      </div>
      <div class="form-field full">
        <label class="field-label" for="add-recovered">已收 AA 款項 (HKD，選填)</label>
        <input id="add-recovered" class="input num" type="number" min="0" step="0.01" value="0" />
      </div>
    </div>

    <div id="add-fx-preview" class="fx-hint-box" style="display:none;"></div>

    <div id="add-cat-section" style="margin-bottom:14px;">
      <div class="field-label" style="margin-bottom:8px;">分類</div>
      <div class="chip-row">
        ${CATEGORIES.map((c) => `<button class="chip ${selectedCat === c.id ? 'active' : ''}" data-add-cat="${c.id}" type="button">${c.label}</button>`).join('')}
      </div>
    </div>

    <div class="form-field full" style="margin-bottom:16px;">
      <label class="field-label" for="add-note">備註（選填）</label>
      <input id="add-note" class="input" placeholder="備註..." />
    </div>

    <button id="btn-submit-add" class="btn btn-primary" style="width:100%;" type="button">寫入帳本</button>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);

  const updateFxHint = () => {
    const amt = Number(document.getElementById('add-amount').value) || 0;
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

  bindCurrencyPicker('add', selectedCurrency, (nextCode) => {
    selectedCurrency = nextCode;
    updateFxHint();
  });

  document.getElementById('add-amount').addEventListener('input', updateFxHint);

  document.querySelectorAll('[data-add-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      txType = btn.dataset.addType;
      document.querySelectorAll('[data-add-type]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('add-cat-section').style.display = txType === 'expense' ? 'block' : 'none';
    });
  });

  document.querySelectorAll('[data-add-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCat = btn.dataset.addCat;
      document.querySelectorAll('[data-add-cat]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.getElementById('btn-submit-add').addEventListener('click', async () => {
    const amountOrig = Number(document.getElementById('add-amount').value);
    if (!amountOrig || amountOrig <= 0) {
      showToast('請輸入大於 0 的金額', 'error');
      return;
    }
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
        recovered_hkd: Number(document.getElementById('add-recovered').value) || 0,
        date: dateVal,
        timestamp: `${dateVal}T${nowTime}+08:00`,
        source: 'manual',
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
    }
  });
}

export function openRecurringModal(existingRec = null) {
  const isEdit = Boolean(existingRec);
  let recType = (existingRec && existingRec.type === 'investment') ? 'investment' : 'expense';
  let selectedCurrency = String((existingRec && existingRec.currency) || 'HKD').toUpperCase();
  const initialActive = existingRec
    ? (existingRec.active !== false && String(existingRec.active).toLowerCase() !== 'false')
    : true;
  const initialCat = (existingRec && existingRec.category && existingRec.category !== '投資儲蓄')
    ? existingRec.category
    : '訂閱服務';

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${isEdit ? '編輯每月固定排程' : '新增每月固定排程'}</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div class="seg-tabs" style="grid-template-columns: repeat(2, 1fr); margin-bottom:14px;">
      <button class="seg-tab ${recType === 'expense' ? 'active' : ''}" data-rec-type="expense" type="button">固定支出</button>
      <button class="seg-tab ${recType === 'investment' ? 'active' : ''}" data-rec-type="investment" type="button">投資儲蓄</button>
    </div>

    <div class="form-grid" style="margin-bottom:12px;">
      <div class="form-field full">
        <label class="field-label" for="rec-name">項目名稱</label>
        <input id="rec-name" class="input" placeholder="例如：Spotify、住宅月租、月供 ETF" value="${escapeHtml(existingRec ? existingRec.name : '')}" />
      </div>
      <div class="form-field full">
        <label class="field-label">扣款幣別</label>
        ${renderCurrencyPicker('rec', selectedCurrency)}
      </div>
      <div class="form-field">
        <label class="field-label" for="rec-day">每月扣款日 (1-31)</label>
        <input id="rec-day" class="input num" type="number" min="1" max="31" value="${existingRec ? existingRec.day_of_month : 1}" />
      </div>
      <div class="form-field">
        <label class="field-label" id="rec-amt-label" for="rec-amt">金額 (${escapeHtml(selectedCurrency)})</label>
        <input id="rec-amt" class="input num" type="number" step="0.01" placeholder="88" value="${existingRec ? existingRec.amount : ''}" />
      </div>
      <div class="form-field" id="rec-cat-wrap" style="${recType === 'investment' ? 'display:none;' : ''}">
        <label class="field-label" for="rec-cat">分類</label>
        <select id="rec-cat" class="input">
          ${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === initialCat ? 'selected' : ''}>${c.label}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label class="field-label" for="rec-method">付款方式</label>
        <input id="rec-method" class="input" value="${escapeHtml((existingRec && existingRec.payment_method) || 'HSBC 信用卡')}" />
      </div>
    </div>

    <div id="rec-fx-preview" class="fx-hint-box" style="display:none;"></div>

    <div class="toggle-row" style="margin-bottom:16px;">
      <div>
        <div class="toggle-title">啟用每月自動入帳</div>
        <div class="toggle-desc">暫停後將保留設定但不會自動記帳，隨時可恢復</div>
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
      recType = btn.dataset.recType === 'investment' ? 'investment' : 'expense';
      document.querySelectorAll('[data-rec-type]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('rec-cat-wrap').style.display = recType === 'investment' ? 'none' : 'flex';
    });
  });

  const updateRecFxHint = () => {
    const amt = Number(document.getElementById('rec-amt').value) || 0;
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
    updateRecFxHint();
  });
  document.getElementById('rec-amt').addEventListener('input', updateRecFxHint);
  updateRecFxHint();

  document.getElementById('btn-save-rec').addEventListener('click', async () => {
    const name = document.getElementById('rec-name').value.trim();
    const amount = Number(document.getElementById('rec-amt').value);
    if (!name || !amount || amount <= 0) {
      showToast('請填寫項目名稱與大於 0 的金額', 'error');
      return;
    }

    const updatedItem = {
      ...(existingRec || {}),
      id: isEdit ? existingRec.id : `rec_${Date.now()}`,
      name,
      day_of_month: Math.min(31, Math.max(1, Number(document.getElementById('rec-day').value) || 1)),
      amount,
      currency: selectedCurrency,
      category: recType === 'investment' ? '投資儲蓄' : document.getElementById('rec-cat').value,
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
    }
  });
}

export function openRuleModal(existingRule = null) {
  const isEdit = Boolean(existingRule);
  let ruleType = (existingRule && existingRule.type) || 'expense';
  const initialMatchType = (existingRule && existingRule.match_type) || 'contains';
  const initialCat = (existingRule && existingRule.category && !['收入', '內部轉帳', '投資儲蓄'].includes(existingRule.category))
    ? existingRule.category
    : '餐飲';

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
          ${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === initialCat ? 'selected' : ''}>${c.label}</option>`).join('')}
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
