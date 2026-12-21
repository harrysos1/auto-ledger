import {
  PAYMENT_SOURCES,
  formatHKD,
  formatHktDate,
  formatHktTime,
  getActiveCategories,
  getCategoryMeta,
  getSourceMeta,
  renderCategoryIcon
} from '../config.js';
import {
  calculateNetShare,
  computePendingSplitHkd,
  computeSpendingCalendarMonth,
  computeSplitSummary,
  filterTransactions,
  isDeletedTransaction,
  normalizeTagsString,
  parseCategoryAllocations,
  parseLoanSplit,
  parseTagsList,
  refundSummaryForTransaction,
  resolvePaymentMethodDisplay,
  summarizeFilteredTransactions
} from '../parser-core.js';
import { LedgerApi } from '../api.js';
import {
  ensureHistoryLoaded,
  escapeHtml,
  exitBatchMode,
  isPendingOctopusAmount,
  renderCurrentView,
  showToast,
  state,
  updateTopbarChrome
} from '../state.js';
import {
  closeModal,
  openConfirmModal,
  openEditModal,
  openInputModal,
  openModal,
  showUndoToast
} from '../components/modals.js';
import { isCollapsibleOpen, setCollapsibleOpen } from '../collapsible.js';

function getAllDistinctTags(transactions = []) {
  const tagsSet = new Set();
  for (const t of transactions) {
    if (!t || isDeletedTransaction(t)) continue;
    for (const tg of parseTagsList(t && t.tags)) {
      tagsSet.add(tg);
    }
  }
  return Array.from(tagsSet).sort((a, b) => a.localeCompare(b));
}

function getBaseFilteredTransactions() {
  return filterTransactions(state.transactions, state.filters, { yearMonth: state.yearMonth, accounts: state.accounts || [] })
    .slice()
    .sort((a, b) => String(b.timestamp || b.date || '').localeCompare(String(a.timestamp || a.date || '')));
}

function getFilteredTransactions() {
  const base = getBaseFilteredTransactions();
  if (state.ledgerViewMode === 'calendar' && state.ledgerSelectedDate) {
    return base.filter((t) => String(t.date || '').slice(0, 10) === state.ledgerSelectedDate);
  }
  return base;
}

function defaultFilters() {
  return { scope: 'month', startDate: '', endDate: '', search: '', category: 'all', source: 'all', accountId: 'all', type: 'all', status: 'all', tag: 'all', minAmountHkd: '', maxAmountHkd: '', onlyReview: false, onlySplit: false, aa: 'all', showTransfers: true, includeDeleted: false };
}

async function ensureFilterHistory() {
  const f = state.filters;
  if (state.mode !== 'live' || !state.hasOlderTransactions) return;
  if (f.scope === 'all') await ensureHistoryLoaded('all');
  else if (f.scope === 'range' && f.startDate) await ensureHistoryLoaded(f.startDate);
  else if (f.tag && f.tag !== 'all') await ensureHistoryLoaded('all');
}

function buildFilterSelectOptions() {
  const f = state.filters;
  const activeCats = getActiveCategories();
  const catOptions = ['<option value="all">全部分類</option>']
    .concat(activeCats.map((c) => `<option value="${escapeHtml(c.id)}" ${f.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`))
    .concat([`<option value="投資儲蓄" ${f.category === '投資儲蓄' ? 'selected' : ''}>投資儲蓄</option>`])
    .concat([`<option value="收入" ${f.category === '收入' ? 'selected' : ''}>收入</option>`])
    .concat([`<option value="內部轉帳" ${f.category === '內部轉帳' ? 'selected' : ''}>內部轉帳</option>`])
    .join('');

  const srcOptions = ['<option value="all">全部來源</option>']
    .concat(Object.values(PAYMENT_SOURCES).map((s) => `<option value="${s.id}" ${f.source === s.id ? 'selected' : ''}>${s.label}</option>`))
    .join('');

  const tags = getAllDistinctTags(state.transactions);
  const tagOptions = ['<option value="all">全部標籤</option>']
    .concat(tags.map((tg) => `<option value="${escapeHtml(tg)}" ${f.tag === tg ? 'selected' : ''}>#${escapeHtml(tg)}</option>`))
    .join('');

  const accountOptions = ['<option value="all">全部帳戶</option>']
    .concat((state.accounts || []).map((a) => `<option value="${escapeHtml(a.id)}" ${f.accountId === a.id ? 'selected' : ''}>${escapeHtml(a.name)}${a.last4 ? ` (*${escapeHtml(String(a.last4).split(',')[0].trim())})` : ''}</option>`))
    .join('');
  const savedViewOptions = ['<option value="">已儲存檢視</option>']
    .concat((state.savedViews || []).map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.name)}</option>`))
    .join('');
  return { catOptions, srcOptions, tagOptions, accountOptions, savedViewOptions, hasTags: tags.length > 0 };
}


function countDrawerFilters() {
  const f = state.filters;
  let count = 0;
  if (f.category && f.category !== 'all') count += 1;
  if (f.source && f.source !== 'all') count += 1;
  if (f.tag && f.tag !== 'all') count += 1;
  if (f.scope && f.scope !== 'month') count += 1;
  if (f.startDate) count += 1;
  if (f.endDate) count += 1;
  if (f.accountId && f.accountId !== 'all') count += 1;
  if (f.type && f.type !== 'all') count += 1;
  if (f.status && f.status !== 'all') count += 1;
  if (f.aa && f.aa !== 'all') count += 1;
  if (f.minAmountHkd !== '' && f.minAmountHkd !== undefined && f.minAmountHkd !== null) count += 1;
  if (f.maxAmountHkd !== '' && f.maxAmountHkd !== undefined && f.maxAmountHkd !== null) count += 1;
  return count;
}

function hasAnyActiveFilterOrMode() {
  const f = state.filters;
  return Boolean(
    state.batchMode ||
      f.search ||
      countDrawerFilters() > 0 ||
      f.onlyReview ||
      f.onlySplit ||
      f.showTransfers === false
  );
}

function syncFilterBarControls(root) {
  const f = state.filters;
  const searchEl = root.querySelector('#ledger-search');
  if (searchEl && document.activeElement !== searchEl) {
    searchEl.value = f.search;
  }

  const { catOptions, tagOptions, accountOptions, savedViewOptions, hasTags } = buildFilterSelectOptions();
  const catEl = root.querySelector('#ledger-cat-filter');
  if (catEl) {
    catEl.innerHTML = catOptions;
    catEl.value = f.category;
  }
  const srcEl = root.querySelector('#ledger-src-filter');
  if (srcEl) srcEl.value = f.source;
  const tagField = root.querySelector('#ledger-tag-field');
  const tagEl = root.querySelector('#ledger-tag-filter');
  const showTagFilter = hasTags || (f.tag && f.tag !== 'all');
  if (tagField) tagField.style.display = showTagFilter ? '' : 'none';
  if (tagEl) {
    tagEl.innerHTML = tagOptions;
    tagEl.value = f.tag || 'all';
  }

  const setVal = (sel, val) => {
    const el = root.querySelector(sel);
    if (el && document.activeElement !== el) el.value = val ?? '';
  };
  setVal('#ledger-scope-filter', f.scope || 'month');
  setVal('#ledger-start-date', f.startDate || '');
  setVal('#ledger-end-date', f.endDate || '');
  const accEl = root.querySelector('#ledger-account-filter');
  if (accEl) {
    accEl.innerHTML = accountOptions;
    accEl.value = f.accountId || 'all';
  }
  setVal('#ledger-type-filter', f.type || 'all');
  setVal('#ledger-status-filter', f.status || 'all');
  setVal('#ledger-aa-filter', f.aa || 'all');
  setVal('#ledger-min-amount', f.minAmountHkd ?? '');
  setVal('#ledger-max-amount', f.maxAmountHkd ?? '');
  const savedEl = root.querySelector('#ledger-saved-view');
  if (savedEl) savedEl.innerHTML = savedViewOptions;

  const drawerCount = countDrawerFilters();
  const toggleBtn = root.querySelector('#btn-toggle-filters');
  const countBadge = root.querySelector('#ledger-filter-count');
  if (toggleBtn) toggleBtn.classList.toggle('has-active', drawerCount > 0);
  if (countBadge) {
    countBadge.textContent = String(drawerCount);
    countBadge.style.display = drawerCount > 0 ? 'inline-flex' : 'none';
  }
  const clearBtn = root.querySelector('#btn-clear-advanced-filters');
  if (clearBtn) clearBtn.disabled = drawerCount === 0;

  const chipReview = root.querySelector('#chip-review');
  if (chipReview) chipReview.classList.toggle('active', Boolean(f.onlyReview));
  const chipSplit = root.querySelector('#chip-split');
  if (chipSplit) chipSplit.classList.toggle('active', Boolean(f.onlySplit));
  const chipTransfers = root.querySelector('#chip-transfers');
  if (chipTransfers) chipTransfers.classList.toggle('active', Boolean(f.showTransfers));
  const chipBatch = root.querySelector('#chip-batch-mode');
  if (chipBatch) chipBatch.classList.toggle('active', Boolean(state.batchMode));
  const isCal = state.ledgerViewMode === 'calendar';
  root.querySelector('#btn-ledger-view-list')?.classList.toggle('is-active', !isCal);
  root.querySelector('#btn-ledger-view-calendar')?.classList.toggle('is-active', isCal);
  const chipReset = root.querySelector('#chip-reset-filters');
  if (chipReset) chipReset.style.display = hasAnyActiveFilterOrMode() ? 'inline-flex' : 'none';
}

function mountLedgerShell(root) {
  const { catOptions, srcOptions, tagOptions, accountOptions, savedViewOptions, hasTags } = buildFilterSelectOptions();
  const drawerOpen = isCollapsibleOpen('ledger.filter-drawer', false);
  const showTagFilter = hasTags || (state.filters.tag && state.filters.tag !== 'all');

  root.innerHTML = `
    <div id="ledger-shell">
      <div class="card filter-bar">
        <div class="ledger-search-bar">
          <input id="ledger-search" class="input search-input" type="search" placeholder="搜尋商戶、分類、#標籤或備註..." value="${escapeHtml(state.filters.search)}" />
          <div class="ledger-view-toggle" role="group" aria-label="明細顯示模式">
            <button id="btn-ledger-view-list" class="ledger-view-btn ${state.ledgerViewMode !== 'calendar' ? 'is-active' : ''}" type="button">列表</button>
            <button id="btn-ledger-view-calendar" class="ledger-view-btn ${state.ledgerViewMode === 'calendar' ? 'is-active' : ''}" type="button">日曆</button>
          </div>
          <button id="btn-toggle-filters" class="btn filter-drawer-btn ${drawerOpen ? 'is-open' : ''}" type="button" aria-expanded="${drawerOpen ? 'true' : 'false'}" aria-controls="ledger-filter-drawer">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
            <span>篩選</span>
            <span id="ledger-filter-count" class="filter-count-badge" style="display:none;">0</span>
          </button>
        </div>

        <div class="chip-row ledger-chip-row" aria-label="快捷篩選">
          <button class="chip" id="chip-review" type="button">只看待核對</button>
          <button class="chip" id="chip-split" type="button">AA 拆帳</button>
          <button class="chip" id="chip-transfers" type="button">顯示轉帳</button>
          <button class="chip" id="chip-batch-mode" type="button">批量管理</button>
          <button class="chip chip-reset" id="chip-reset-filters" type="button" style="display:none;">重設</button>
        </div>

        <div id="ledger-filter-drawer" class="ledger-filter-drawer" ${drawerOpen ? '' : 'hidden'}>
          <div class="ledger-advanced-filters" aria-label="篩選選項">
            <label>分類 <select id="ledger-cat-filter" class="input">${catOptions}</select></label>
            <label>來源 <select id="ledger-src-filter" class="input">${srcOptions}</select></label>
            <label id="ledger-tag-field" style="${showTagFilter ? '' : 'display:none;'}">標籤 <select id="ledger-tag-filter" class="input">${tagOptions}</select></label>
            <label>範圍 <select id="ledger-scope-filter" class="input"><option value="month">本月</option><option value="all">全部歷史</option><option value="range">日期範圍</option></select></label>
            <label>開始 <input id="ledger-start-date" class="input" type="date" /></label>
            <label>結束 <input id="ledger-end-date" class="input" type="date" /></label>
            <label>帳戶 <select id="ledger-account-filter" class="input">${accountOptions}</select></label>
            <label>類型 <select id="ledger-type-filter" class="input"><option value="all">全部類型</option><option value="expense">支出</option><option value="income">收入</option><option value="refund">退款</option><option value="investment">投資</option><option value="transfer">轉帳</option></select></label>
            <label>狀態 <select id="ledger-status-filter" class="input"><option value="all">全部狀態</option><option value="verified">已核對</option><option value="needs_review">待核對</option></select></label>
            <label>AA <select id="ledger-aa-filter" class="input"><option value="all">全部 AA</option><option value="pending">待收</option><option value="settled">已收回</option></select></label>
            <label>最低金額 <input id="ledger-min-amount" class="input num" type="number" min="0" step="1" placeholder="HKD" /></label>
            <label>最高金額 <input id="ledger-max-amount" class="input num" type="number" min="0" step="1" placeholder="HKD" /></label>
          </div>
          <div class="ledger-drawer-footer">
            <div class="ledger-saved-views-group">
              <select id="ledger-saved-view" class="input" aria-label="已儲存檢視">${savedViewOptions}</select>
              <button id="btn-save-view" class="btn btn-sm" type="button">儲存檢視</button>
              <button id="btn-delete-view" class="btn btn-sm" type="button">刪除</button>
            </div>
            <button id="btn-clear-advanced-filters" class="btn btn-sm" type="button">清除篩選</button>
          </div>
        </div>

        <div id="ledger-active-filters"></div>
        <div id="ledger-filter-summary"></div>
      </div>
      <div id="ledger-batch-banner"></div>
      <div id="ledger-calendar-container"></div>
      <div id="ledger-list-container"></div>
      <div id="ledger-batch-action-bar"></div>
    </div>
  `;

  const searchEl = root.querySelector('#ledger-search');
  let isComposing = false;
  let searchDebounce = null;
  const applySearch = () => {
    state.filters.search = searchEl.value;
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  };

  searchEl.addEventListener('compositionstart', () => {
    isComposing = true;
    clearTimeout(searchDebounce);
  });
  searchEl.addEventListener('compositionend', () => {
    isComposing = false;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(applySearch, 150);
  });
  searchEl.addEventListener('input', () => {
    if (isComposing) return;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(applySearch, 150);
  });

  const syncViewToggle = () => {
    const isCal = state.ledgerViewMode === 'calendar';
    root.querySelector('#btn-ledger-view-list')?.classList.toggle('is-active', !isCal);
    root.querySelector('#btn-ledger-view-calendar')?.classList.toggle('is-active', isCal);
  };
  root.querySelector('#btn-ledger-view-list')?.addEventListener('click', () => {
    if (state.ledgerViewMode === 'list') return;
    state.ledgerViewMode = 'list';
    state.ledgerSelectedDate = '';
    syncViewToggle();
    renderLedgerListOnly(root);
  });
  root.querySelector('#btn-ledger-view-calendar')?.addEventListener('click', () => {
    if (state.ledgerViewMode === 'calendar') return;
    state.ledgerViewMode = 'calendar';
    syncViewToggle();
    renderLedgerListOnly(root);
  });

  const toggleBtn = root.querySelector('#btn-toggle-filters');
  const drawerEl = root.querySelector('#ledger-filter-drawer');
  toggleBtn?.addEventListener('click', () => {
    const nextOpen = drawerEl ? drawerEl.hidden : false;
    if (drawerEl) drawerEl.hidden = !nextOpen;
    toggleBtn.classList.toggle('is-open', nextOpen);
    toggleBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    setCollapsibleOpen('ledger.filter-drawer', nextOpen);
  });

  root.querySelector('#btn-clear-advanced-filters')?.addEventListener('click', () => {
    const defaults = defaultFilters();
    ['category', 'source', 'tag', 'scope', 'startDate', 'endDate', 'accountId', 'type', 'status', 'aa', 'minAmountHkd', 'maxAmountHkd'].forEach((key) => {
      state.filters[key] = defaults[key];
    });
    const saved = root.querySelector('#ledger-saved-view');
    if (saved) saved.value = '';
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });

  root.querySelector('#ledger-cat-filter').addEventListener('change', (e) => {
    state.filters.category = e.target.value;
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });
  root.querySelector('#ledger-src-filter').addEventListener('change', (e) => {
    state.filters.source = e.target.value;
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });
  root.querySelector('#ledger-tag-filter').addEventListener('change', async (e) => {
    state.filters.tag = e.target.value;
    await ensureFilterHistory();
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });

  const bindFilter = (sel, key, transform = (v) => v) => {
    const el = root.querySelector(sel);
    if (!el) return;
    el.addEventListener('change', async (e) => {
      state.filters[key] = transform(e.target.value);
      if (key === 'startDate' || key === 'endDate') state.filters.scope = 'range';
      await ensureFilterHistory();
      syncFilterBarControls(root);
      renderLedgerListOnly(root);
    });
  };
  bindFilter('#ledger-scope-filter', 'scope');
  bindFilter('#ledger-start-date', 'startDate');
  bindFilter('#ledger-end-date', 'endDate');
  bindFilter('#ledger-account-filter', 'accountId');
  bindFilter('#ledger-type-filter', 'type');
  bindFilter('#ledger-status-filter', 'status');
  bindFilter('#ledger-aa-filter', 'aa');
  bindFilter('#ledger-min-amount', 'minAmountHkd');
  bindFilter('#ledger-max-amount', 'maxAmountHkd');
  root.querySelector('#ledger-saved-view')?.addEventListener('change', async (e) => {
    const view = (state.savedViews || []).find((v) => v.id === e.target.value);
    if (!view) return;
    state.filters = { ...defaultFilters(), ...(view.filters || {}) };
    if (view.yearMonth) state.yearMonth = view.yearMonth;
    await ensureFilterHistory();
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });
  root.querySelector('#btn-save-view')?.addEventListener('click', async () => {
    const name = await openInputModal({
      title: '儲存目前篩選檢視',
      label: '檢視名稱',
      placeholder: '例如：待核對、東京旅行、大額支出',
      confirmText: '儲存檢視',
      validate: (val) => (!val ? '請輸入檢視名稱' : val.length > 40 ? '名稱最多 40 字' : '')
    });
    if (!name) return;
    const view = { id: `view_${Date.now()}`, name: name.trim().slice(0, 40), filters: { ...state.filters }, yearMonth: state.yearMonth, created_at: new Date().toISOString() };
    state.savedViews = [...(state.savedViews || []), view].slice(-30);
    try { const res = await LedgerApi.saveSavedViews(state.savedViews); state.savedViews = res.savedViews || state.savedViews; showToast('已儲存檢視'); }
    catch (err) { showToast(err.message || '儲存檢視失敗', 'error'); }
    syncFilterBarControls(root);
  });
  root.querySelector('#btn-delete-view')?.addEventListener('click', async () => {
    const id = root.querySelector('#ledger-saved-view')?.value;
    if (!id) { showToast('請先選擇已儲存檢視', 'error'); return; }
    state.savedViews = (state.savedViews || []).filter((v) => v.id !== id);
    try { const res = await LedgerApi.saveSavedViews(state.savedViews); state.savedViews = res.savedViews || state.savedViews; showToast('已刪除檢視'); }
    catch (err) { showToast(err.message || '刪除檢視失敗', 'error'); }
    syncFilterBarControls(root);
  });
  root.querySelector('#chip-review').addEventListener('click', () => {
    state.filters.onlyReview = !state.filters.onlyReview;
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });
  root.querySelector('#chip-split').addEventListener('click', () => {
    state.filters.onlySplit = !state.filters.onlySplit;
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });
  root.querySelector('#chip-transfers').addEventListener('click', () => {
    state.filters.showTransfers = !state.filters.showTransfers;
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });
  root.querySelector('#chip-batch-mode').addEventListener('click', () => {
    if (state.batchMode) {
      exitBatchMode();
    } else {
      state.batchMode = true;
      state.selectedTxIds.clear();
    }
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });
  root.querySelector('#chip-reset-filters').addEventListener('click', () => {
    clearTimeout(searchDebounce);
    state.filters = defaultFilters();
    state.ledgerSelectedDate = '';
    exitBatchMode();
    searchEl.value = '';
    syncFilterBarControls(root);
    renderLedgerListOnly(root);
  });
}

export function renderLedger(root) {
  if (!root.querySelector('#ledger-shell')) mountLedgerShell(root);
  syncFilterBarControls(root);
  renderLedgerListOnly(root);
  ensureFilterHistory().then(() => { if (state.view === 'ledger') renderLedgerListOnly(root); }).catch(() => {});
}

function formatCompactCalendarAmount(amount) {
  const n = Math.round(Number(amount) || 0);
  if (n <= 0) return '';
  if (n >= 10000) return `$${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `$${n.toLocaleString()}`;
}

function renderLedgerCalendar(root, baseRows) {
  const calEl = root.querySelector('#ledger-calendar-container');
  if (!calEl) return;
  if (state.ledgerViewMode !== 'calendar') {
    calEl.innerHTML = '';
    return;
  }
  const cal = computeSpendingCalendarMonth(baseRows, state.yearMonth);
  const todayStr = formatHktDate();
  if (state.ledgerSelectedDate && !state.ledgerSelectedDate.startsWith(cal.yearMonth)) {
    state.ledgerSelectedDate = '';
  }

  const blanks = Array.from({ length: cal.firstWeekdayMon0 }, () => '<div class="cal-day cal-day-empty" aria-hidden="true"></div>').join('');
  const dayCells = cal.days.map((d) => {
    const isSelected = state.ledgerSelectedDate === d.date;
    const isToday = d.date === todayStr;
    const compactAmt = formatCompactCalendarAmount(d.netExpenseHkd);
    return `
      <button
        type="button"
        class="cal-day heat-${d.intensity} ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}"
        data-cal-date="${d.date}"
        aria-pressed="${isSelected ? 'true' : 'false'}"
        aria-label="${d.date} 淨支出 ${formatHKD(d.netExpenseHkd, { decimals: 0 })}"
      >
        <span class="cal-day-num">${d.day}${d.incomeHkd > 0 ? '<span class="cal-income-dot" title="有收入入帳"></span>' : ''}</span>
        <span class="cal-day-amt num">${compactAmt || (d.count > 0 ? '·' : '')}</span>
      </button>
    `;
  }).join('');

  calEl.innerHTML = `
    <div class="card cal-card">
      <div class="cal-header">
        <div>
          <div class="cal-title">${escapeHtml(cal.yearMonth)} 支出日曆熱力圖</div>
          <div class="cal-subtitle">${cal.activeDays} 天有消費 · 單日最高 <span class="num">${formatHKD(cal.maxDayExpenseHkd, { decimals: 0 })}</span></div>
        </div>
        <div class="cal-header-right">
          ${state.ledgerSelectedDate ? `<button id="btn-cal-clear-date" class="cal-selected-pill" type="button">已篩選 ${escapeHtml(state.ledgerSelectedDate)} ×</button>` : ''}
          <div class="cal-legend" aria-hidden="true">
            <span>低</span>
            <span class="cal-legend-dot heat-1"></span>
            <span class="cal-legend-dot heat-2"></span>
            <span class="cal-legend-dot heat-3"></span>
            <span class="cal-legend-dot heat-4"></span>
            <span>高</span>
          </div>
        </div>
      </div>
      <div class="cal-weekdays" aria-hidden="true">
        <span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span>
      </div>
      <div class="cal-grid">
        ${blanks}${dayCells}
      </div>
    </div>
  `;

  calEl.querySelector('#btn-cal-clear-date')?.addEventListener('click', () => {
    state.ledgerSelectedDate = '';
    renderLedgerListOnly(root);
  });
  calEl.querySelectorAll('[data-cal-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const clicked = btn.dataset.calDate;
      state.ledgerSelectedDate = state.ledgerSelectedDate === clicked ? '' : clicked;
      renderLedgerListOnly(root);
    });
  });
}

function renderLedgerListOnly(root = document.getElementById('view-root')) {
  if (!root) return;
  const baseRows = getBaseFilteredTransactions();
  renderLedgerCalendar(root, baseRows);
  const rows = state.ledgerViewMode === 'calendar' && state.ledgerSelectedDate
    ? baseRows.filter((t) => String(t.date || '').slice(0, 10) === state.ledgerSelectedDate)
    : baseRows;
  const f = state.filters;
  const visibleIds = new Set(rows.map((r) => r.id));

  // Keep selected set pruned to currently visible filtered transactions
  for (const id of Array.from(state.selectedTxIds)) {
    if (!visibleIds.has(id)) state.selectedTxIds.delete(id);
  }
  document.body.classList.toggle('batch-mode-active', state.batchMode);

  const filteredSummary = summarizeFilteredTransactions(rows);
  const activeFilterDefs = [
    ['search', f.search ? `搜尋：${f.search}` : ''],
    ['scope', f.scope && f.scope !== 'month' ? (f.scope === 'all' ? '全部歷史' : '日期範圍') : ''],
    ['startDate', f.startDate ? `由 ${f.startDate}` : ''],
    ['endDate', f.endDate ? `至 ${f.endDate}` : ''],
    ['category', f.category !== 'all' ? `分類：${f.category}` : ''],
    ['source', f.source !== 'all' ? `來源：${f.source}` : ''],
    ['accountId', f.accountId !== 'all' ? `帳戶：${(state.accounts || []).find((a) => a.id === f.accountId)?.name || f.accountId}` : ''],
    ['type', f.type !== 'all' ? `類型：${f.type}` : ''],
    ['status', f.status !== 'all' ? `狀態：${f.status}` : ''],
    ['aa', f.aa && f.aa !== 'all' ? `AA：${f.aa === 'pending' ? '待收' : '已收回'}` : ''],
    ['tag', f.tag !== 'all' ? `#${f.tag}` : ''],
    ['minAmountHkd', f.minAmountHkd !== '' && f.minAmountHkd !== undefined ? `≥ ${formatHKD(f.minAmountHkd, { decimals: 0 })}` : ''],
    ['maxAmountHkd', f.maxAmountHkd !== '' && f.maxAmountHkd !== undefined ? `≤ ${formatHKD(f.maxAmountHkd, { decimals: 0 })}` : ''],
    ['onlyReview', f.onlyReview ? '只看待核對' : ''],
    ['onlySplit', f.onlySplit ? '只看 AA' : ''],
    ['showTransfers', f.showTransfers === false ? '隱藏轉帳' : '']
  ].filter((item) => item[1]);

  const summaryParts = [
    `<span>${filteredSummary.count} 筆</span>`,
    `<span>個人支出 ${formatHKD(filteredSummary.expenseHkd, { decimals: 0 })}</span>`
  ];
  if (Math.abs(filteredSummary.grossExpenseHkd - filteredSummary.expenseHkd) > 1) {
    summaryParts.push(`<span>總消費 ${formatHKD(filteredSummary.grossExpenseHkd, { decimals: 0 })}</span>`);
  }
  if (filteredSummary.incomeHkd > 0) summaryParts.push(`<span>收入 ${formatHKD(filteredSummary.incomeHkd, { decimals: 0 })}</span>`);
  if (filteredSummary.refundHkd > 0) summaryParts.push(`<span>退款 ${formatHKD(filteredSummary.refundHkd, { decimals: 0 })}</span>`);
  if (filteredSummary.investmentHkd > 0) summaryParts.push(`<span>投資 ${formatHKD(filteredSummary.investmentHkd, { decimals: 0 })}</span>`);
  if (filteredSummary.transferHkd > 0 && f.showTransfers !== false) summaryParts.push(`<span>轉帳 ${formatHKD(filteredSummary.transferHkd, { decimals: 0 })}</span>`);
  summaryParts.push(`<strong>淨額 ${formatHKD(filteredSummary.netHkd, { signed: true, decimals: 0 })}</strong>`);

  const summaryEl = root.querySelector('#ledger-filter-summary');
  if (summaryEl) summaryEl.innerHTML = `<div class="ledger-summary num">${summaryParts.join('')}</div>`;
  const activeEl = root.querySelector('#ledger-active-filters');
  if (activeEl) {
    activeEl.innerHTML = activeFilterDefs.length ? `<div class="active-filter-row">${activeFilterDefs.map(([key, label]) => `<button class="active-filter-chip" type="button" data-remove-filter="${key}" aria-label="移除篩選 ${escapeHtml(label)}">${escapeHtml(label)} ×</button>`).join('')}</div>` : '';
    activeEl.querySelectorAll('[data-remove-filter]').forEach((btn) => btn.addEventListener('click', () => {
      const key = btn.dataset.removeFilter;
      const defaults = defaultFilters();
      state.filters[key] = defaults[key];
      if (key === 'scope') { state.filters.startDate = ''; state.filters.endDate = ''; }
      syncFilterBarControls(root);
      renderLedgerListOnly(root);
    }));
  }

  const reviewRows = rows.filter((r) => r.status === 'needs_review');
  const approvableReviewRows = reviewRows.filter((r) => !isPendingOctopusAmount(r));

  // Group by date
  const groups = new Map();
  for (const t of rows) {
    const d = t.date || '未知日期';
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d).push(t);
  }
  const sortedDates = Array.from(groups.keys()).sort((a, b) => b.localeCompare(a));

  const batchBannerHtml = state.batchMode
    ? `
      <div class="batch-toolbar">
        <div class="batch-toolbar-left">
          <span>批量管理模式</span>
          <span class="tag aa num">已選 ${state.selectedTxIds.size} / ${rows.length} 筆</span>
        </div>
        <div class="batch-toolbar-actions">
          <button id="btn-batch-select-all" class="btn btn-sm" type="button">全選目前列表</button>
          ${approvableReviewRows.length > 0 ? `<button id="btn-batch-select-review" class="btn btn-sm" type="button">全選待核對 (${approvableReviewRows.length})</button>` : ''}
          <button id="btn-batch-clear" class="btn btn-sm" type="button">取消全選</button>
          <button id="btn-batch-exit" class="btn btn-sm" type="button">退出批量</button>
        </div>
      </div>
    `
    : (f.onlyReview && approvableReviewRows.length > 0
        ? `
          <div class="batch-toolbar">
            <div class="batch-toolbar-left">
              <span><strong>${approvableReviewRows.length} 筆</strong>待核對帳目</span>
            </div>
            <button id="btn-enter-batch-review" class="btn btn-sm btn-primary" type="button">全選批量核對</button>
          </div>
        `
        : '');

  const hasPendingAa = computeSplitSummary(state.transactions).totalPending > 0;
  const listHtml = sortedDates.length
    ? sortedDates
        .map((dateStr) => {
          const items = groups.get(dateStr);
          const dayExpense = Math.max(
            0,
            items.reduce((acc, i) => {
              if (i.type === 'expense') return acc + (i.my_share_hkd ?? i.amount_hkd ?? 0);
              if (i.type === 'refund') return acc - (i.my_share_hkd ?? i.amount_hkd ?? 0);
              return acc;
            }, 0)
          );

          return `
          <div class="tx-day-group">
            <div class="tx-day-header">
              <span>${escapeHtml(dateStr)}</span>
              <span class="num">${dayExpense > 0 ? `當日支出 ${formatHKD(dayExpense)}` : ''}</span>
            </div>
            <div class="tx-list">
              ${items
                .map((t) => {
                  const catMeta = getCategoryMeta(t.category);
                  const srcMeta = getSourceMeta(t.source);
                  const payInfo = resolvePaymentMethodDisplay(t, state.accounts || [], srcMeta.label);
                  const metaPayLabel = t.source === 'recurring' && !payInfo.accountId ? srcMeta.label : payInfo.label;
                  const net = t.my_share_hkd ?? calculateNetShare(t.amount_hkd, t.recovered_hkd);
                  const isSplit = Number(t.recovered_hkd) > 0;
                  const pendingAa = computePendingSplitHkd(t);
                  const rowTags = parseTagsList(t.tags);
                  const allocations = parseCategoryAllocations(t);
                  const refundInfo = t.type === 'expense' ? refundSummaryForTransaction(t, state.transactions) : null;
                  const isFx = t.currency && t.currency !== 'HKD';
                  const timeStr = formatHktTime(t.timestamp);
                  const isSelected = state.batchMode && state.selectedTxIds.has(t.id);
                  const pendingOctopus = isPendingOctopusAmount(t);
                  const canQuickSettle =
                    hasPendingAa &&
                    !state.batchMode &&
                    t.type === 'income' &&
                    (t.source === 'payme' || t.source === 'fps' || t.status === 'needs_review');

                  let amtStr = `-${formatHKD(net)}`;
                  let amtClass = '';
                  if (pendingOctopus) {
                    amtStr = '待補銀碼';
                    amtClass = 'pending-amount';
                  } else if (t.type === 'income') {
                    amtStr = `+${formatHKD(t.amount_hkd)}`;
                    amtClass = 'income';
                  } else if (t.type === 'transfer') {
                    amtStr = `${formatHKD(t.amount_hkd)}`;
                    amtClass = 'transfer';
                  } else if (t.type === 'investment') {
                    amtStr = `-${formatHKD(net)}`;
                    amtClass = 'investment';
                  } else if (t.type === 'refund') {
                    amtStr = `+${formatHKD(net)}`;
                    amtClass = 'income';
                  }

                  // Max 1 priority status pill on Line 1
                  let line1Tag = '';
                  if (pendingOctopus) line1Tag = '<span class="tag pending-amount">待補金額</span>';
                  else if (t.status === 'needs_review') line1Tag = '<span class="tag review">待核對</span>';
                  else if (pendingAa > 0) line1Tag = `<span class="tag review">待收 ${formatHKD(pendingAa, { decimals: 0 })}</span>`;
                  else if (t.type === 'investment') line1Tag = '<span class="tag investment">投資</span>';
                  else if (t.type === 'transfer') line1Tag = '<span class="tag transfer">轉帳</span>';

                  const loanSplit = parseLoanSplit(t);

                  // Max 1 concise secondary cue on Line 2
                  let line2Extra = '';
                  if (loanSplit) {
                    line2Extra = `<span class="tag loan-cue">本金 ${formatHKD(loanSplit.principal_hkd, { decimals: 0 })} · 利息 ${formatHKD(loanSplit.interest_hkd, { decimals: 0 })}</span>`;
                  } else if (isFx) {
                    line2Extra = `<span class="tag fx">${escapeHtml(t.currency)} ${Number(t.amount_orig).toLocaleString()}</span>`;
                  } else if (rowTags.length > 0) {
                    line2Extra = `<button class="tag trip-tag-btn" data-filter-tag="${escapeHtml(rowTags[0])}" type="button">#${escapeHtml(rowTags[0])}</button>${rowTags.length > 1 ? `<span class="tag">+${rowTags.length - 1}</span>` : ''}`;
                  } else if (allocations.length > 1) {
                    line2Extra = `<span class="tag fx">多分類 ${allocations.length}</span>`;
                  } else if (refundInfo && refundInfo.refundedHkd > 0) {
                    line2Extra = '<span class="tag aa">已退款</span>';
                  } else if (t.refund_of_tx_id) {
                    line2Extra = '<span class="tag aa">退款</span>';
                  } else if (isSplit && pendingAa <= 0) {
                    line2Extra = '<span class="tag aa">AA 已收</span>';
                  }

                  return `
                  <div class="tx-row ${t.status === 'needs_review' ? 'needs-review' : ''} ${isSelected ? 'selected' : ''}" data-tx-id="${escapeHtml(t.id)}" role="button" tabindex="0" aria-label="${escapeHtml(t.merchant || '交易')} ${escapeHtml(amtStr)}，按 Enter 開啟"><span class="swipe-label swipe-label-right" aria-hidden="true">✓ 核對</span><span class="swipe-label swipe-label-left" aria-hidden="true">編輯</span>
                    <div class="tx-left">
                      ${
                        state.batchMode
                          ? `<span class="tx-checkbox" aria-hidden="true">
                               <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
                             </span>`
                          : ''
                      }
                      <div class="tx-icon" style="background:${catMeta.bg};color:${catMeta.color};">
                        ${renderCategoryIcon(t.category, 18)}
                      </div>
                      <div class="tx-info">
                        <div class="tx-merchant">
                          <span class="tx-merchant-name">${escapeHtml(t.merchant)}</span>
                          ${line1Tag}
                        </div>
                        <div class="tx-meta">
                          <span class="tx-meta-core">${escapeHtml(t.category)} · ${escapeHtml(metaPayLabel)}${timeStr ? ` · ${timeStr}` : ''}</span>
                          ${line2Extra}
                        </div>
                      </div>
                    </div>
                    <div class="tx-right-wrap">
                      <div class="tx-right">
                        <div class="tx-amount num ${amtClass}">${loanSplit ? `−${formatHKD(loanSplit.total_payment_hkd)}` : amtStr}</div>
                        ${
                          loanSplit
                            ? `<div class="tx-sub-amount num">計入支出 ${formatHKD(loanSplit.interest_hkd, { decimals: 0 })}</div>`
                            : (isSplit
                              ? `<div class="tx-sub-amount num"><span class="strike">${formatHKD(t.amount_hkd, { decimals: 0 })}</span>實付</div>`
                              : '')
                        }
                      </div>
                      ${
                        canQuickSettle
                          ? `<button class="btn btn-sm" data-quick-settle="${escapeHtml(t.id)}" type="button" style="border-color:rgba(16,185,129,0.4);color:var(--text-emerald);padding:4px 8px;font-size:11px;">結算 AA</button>`
                          : ''
                      }
                      ${
                        !state.batchMode && t.status === 'needs_review' && !pendingOctopus
                          ? `<button class="tx-quick-approve" data-quick-approve="${escapeHtml(t.id)}" type="button" title="一鍵確認核對" aria-label="一鍵確認核對">
                               <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                             </button>`
                          : ''
                      }
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
          </div>
        `;
        })
        .join('')
    : `<div class="card empty-state">找不到符合篩選條件的帳目，試下清除搜尋或切換月份。</div>`;

  const selectedRows = rows.filter((r) => state.selectedTxIds.has(r.id));
  const selectedSum = selectedRows.reduce((acc, r) => acc + (Number(r.my_share_hkd ?? r.amount_hkd) || 0), 0);

  const batchActionBarHtml =
    state.batchMode && selectedRows.length > 0
      ? `
        <div class="batch-action-bar">
          <div class="batch-action-bar-inner">
            <div style="font-size:13px;font-weight:600;">
              已選 <strong class="num">${selectedRows.length}</strong> 筆
              <span class="num" style="color:var(--text-muted);margin-left:6px;">合計 ${formatHKD(selectedSum, { decimals: 0 })}</span>
            </div>
            <div class="batch-action-btns">
              <button id="btn-batch-approve" class="btn btn-sm btn-primary" type="button">✓ 批量確認</button>
              <button id="btn-batch-categorize" class="btn btn-sm" type="button">改分類 / 類型</button>
              <button id="btn-batch-account" class="btn btn-sm" type="button">改帳戶</button>
              ${selectedRows.length === 2 ? '<button id="btn-batch-merge" class="btn btn-sm" type="button">合併兩筆</button>' : ''}
              <button id="btn-batch-delete" class="btn btn-sm btn-danger" type="button">刪除</button>
            </div>
          </div>
        </div>
      `
      : '';

  const bannerEl = root.querySelector('#ledger-batch-banner');
  const listEl = root.querySelector('#ledger-list-container');
  const actionBarEl = root.querySelector('#ledger-batch-action-bar');
  if (bannerEl) bannerEl.innerHTML = batchBannerHtml;
  if (listEl) {
    listEl.style.paddingBottom = state.batchMode && selectedRows.length > 0 ? '84px' : '';
    listEl.innerHTML = listHtml;
  }
  if (actionBarEl) actionBarEl.innerHTML = batchActionBarHtml;

  const enterBatchReviewBtn = root.querySelector('#btn-enter-batch-review');
  if (enterBatchReviewBtn) {
    enterBatchReviewBtn.addEventListener('click', () => {
      state.batchMode = true;
      state.selectedTxIds = new Set(approvableReviewRows.map((r) => r.id));
      syncFilterBarControls(root);
      renderLedgerListOnly(root);
    });
  }

  const selectAllBtn = root.querySelector('#btn-batch-select-all');
  if (selectAllBtn) {
    selectAllBtn.addEventListener('click', () => {
      state.selectedTxIds = new Set(rows.map((r) => r.id));
      renderLedgerListOnly(root);
    });
  }
  const selectReviewBtn = root.querySelector('#btn-batch-select-review');
  if (selectReviewBtn) {
    selectReviewBtn.addEventListener('click', () => {
      state.selectedTxIds = new Set(approvableReviewRows.map((r) => r.id));
      renderLedgerListOnly(root);
    });
  }
  const clearSelBtn = root.querySelector('#btn-batch-clear');
  if (clearSelBtn) {
    clearSelBtn.addEventListener('click', () => {
      state.selectedTxIds.clear();
      renderLedgerListOnly(root);
    });
  }
  const exitBatchBtn = root.querySelector('#btn-batch-exit');
  if (exitBatchBtn) {
    exitBatchBtn.addEventListener('click', () => {
      exitBatchMode();
      syncFilterBarControls(root);
      renderLedgerListOnly(root);
    });
  }

  const approveBatchBtn = root.querySelector('#btn-batch-approve');
  if (approveBatchBtn) {
    approveBatchBtn.addEventListener('click', () => {
      openBatchApproveModal(Array.from(state.selectedTxIds));
    });
  }
  const catBatchBtn = root.querySelector('#btn-batch-categorize');
  if (catBatchBtn) {
    catBatchBtn.addEventListener('click', () => {
      openBatchCategorizeModal(Array.from(state.selectedTxIds));
    });
  }
  const accBatchBtn = root.querySelector('#btn-batch-account');
  if (accBatchBtn) {
    accBatchBtn.addEventListener('click', () => {
      openBatchAccountModal(Array.from(state.selectedTxIds));
    });
  }
  const mergeBatchBtn = root.querySelector('#btn-batch-merge');
  if (mergeBatchBtn) mergeBatchBtn.addEventListener('click', () => openMergeModal(selectedRows));
  const delBatchBtn = root.querySelector('#btn-batch-delete');
  if (delBatchBtn) {
    delBatchBtn.addEventListener('click', () => {
      confirmBatchDelete(Array.from(state.selectedTxIds));
    });
  }

  bindTxRowClicks(root);
}

function bindTxRowClicks(root = document.getElementById('view-root')) {
  if (!root) return;
  root.querySelectorAll('[data-filter-tag]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const clickedTag = btn.dataset.filterTag;
      state.filters.tag = state.filters.tag === clickedTag ? 'all' : clickedTag;
      syncFilterBarControls(root);
      renderLedgerListOnly(root);
    });
  });

  root.querySelectorAll('[data-quick-settle]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const tx = state.transactions.find((item) => item.id === btn.dataset.quickSettle);
      if (!tx) return;
      const { openSettleSplitModal } = await import('../components/m3-modals.js');
      openSettleSplitModal(tx);
    });
  });

  root.querySelectorAll('[data-quick-approve]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.quickApprove;
      btn.disabled = true;
      try {
        const res = await LedgerApi.updateTransaction(id, { status: 'verified' }, { learnRule: false, auditAction: 'verify_transaction', undoLabel: '復原核對' }, state.fxRates);
        const idx = state.transactions.findIndex((item) => item.id === id);
        if (idx !== -1 && res.transaction) state.transactions[idx] = res.transaction;
        updateTopbarChrome();
        renderCurrentView();
        showUndoToast('已確認核對該筆帳目', res.undo);
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || '確認失敗', 'error');
      }
    });
  });

  root.querySelectorAll('[data-tx-id]').forEach((row) => {
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let dy = 0;
    let tracking = false;
    let lockedHorizontal = false;

    row.addEventListener(
      'touchstart',
      (e) => {
        if (state.batchMode || e.touches.length !== 1) return;
        const t = e.touches[0];
        if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
        startX = t.clientX;
        startY = t.clientY;
        dx = 0;
        dy = 0;
        tracking = true;
        lockedHorizontal = false;
      },
      { passive: true }
    );

    row.addEventListener(
      'touchmove',
      (e) => {
        if (!tracking || state.batchMode || e.touches.length !== 1) return;
        const t = e.touches[0];
        dx = t.clientX - startX;
        dy = t.clientY - startY;
        if (!lockedHorizontal) {
          if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            lockedHorizontal = true;
            row.classList.add('swiping');
          } else if (Math.abs(dy) > 12) {
            tracking = false;
            return;
          } else {
            return;
          }
        }
        const clamped = Math.max(-96, Math.min(96, dx));
        row.style.transform = `translateX(${clamped}px)`;
        row.classList.toggle('swipe-right-hint', clamped > 64);
        row.classList.toggle('swipe-left-hint', clamped < -64);
      },
      { passive: true }
    );

    const resetSwipe = () => {
      tracking = false;
      lockedHorizontal = false;
      row.classList.remove('swiping', 'swipe-right-hint', 'swipe-left-hint');
      row.style.transform = '';
    };

    row.addEventListener('touchcancel', resetSwipe, { passive: true });
    row.addEventListener('touchend', async () => {
      if (!tracking || !lockedHorizontal) {
        resetSwipe();
        return;
      }
      const finalDx = dx;
      resetSwipe();
      const tx = state.transactions.find((item) => item.id === row.dataset.txId);
      if (!tx) return;

      if (finalDx > 64) {
        if (tx.status === 'needs_review' && !isPendingOctopusAmount(tx)) {
          try {
            const res = await LedgerApi.updateTransaction(tx.id, { status: 'verified' }, { learnRule: false, auditAction: 'verify_transaction', undoLabel: '復原核對' }, state.fxRates);
            const updated = res.transaction || res;
            const i = state.transactions.findIndex((x) => x.id === tx.id);
            if (i !== -1) state.transactions[i] = updated || { ...tx, status: 'verified' };
            updateTopbarChrome();
            renderCurrentView();
            showUndoToast('已快速確認', res.undo);
          } catch (err) {
            showToast(err.message || '確認失敗', 'error');
          }
        } else {
          openEditModal(tx);
        }
      } else if (finalDx < -64) {
        openEditModal(tx);
      }
    });

    row.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest('button')) return;
      e.preventDefault();
      row.click();
    });
    row.addEventListener('click', (e) => {
      if (e.target.closest('button') && !e.target.closest('[data-filter-tag]') && !e.target.closest('[data-quick-approve]') && !e.target.closest('[data-quick-settle]')) return;
      const id = row.dataset.txId;
      if (state.batchMode) {
        if (state.selectedTxIds.has(id)) state.selectedTxIds.delete(id);
        else state.selectedTxIds.add(id);
        renderLedgerListOnly(root);
        return;
      }
      const tx = state.transactions.find((t) => t.id === id);
      if (tx) openEditModal(tx);
    });
  });
}

function mergeBatchUpdatedTransactions(updatedList) {
  if (!Array.isArray(updatedList)) return;
  const byId = new Map(updatedList.map((t) => [t.id, t]));
  state.transactions = state.transactions.map((t) => byId.get(t.id) || t);
}

function openBatchApproveModal(ids) {
  if (!ids.length) return;
  const txById = new Map(state.transactions.map((t) => [t.id, t]));
  const approvableIds = ids.filter((id) => !isPendingOctopusAmount(txById.get(id)));
  const skippedPendingCount = ids.length - approvableIds.length;
  if (!approvableIds.length) {
    showToast('請先點擊待補金額帳目輸入銀碼，再核對', 'error');
    return;
  }

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">批量確認核對 (${approvableIds.length} 筆)</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>
    <p style="margin:0 0 14px;font-size:13px;line-height:1.55;color:var(--text-secondary);">
      將所選的 <strong>${approvableIds.length} 筆</strong> 帳目標記為「已核對」，保留各自現有的分類與類型。
    </p>
    ${
      skippedPendingCount > 0
        ? `<div class="pending-amount-banner" style="margin-bottom:14px;">已自動略過 ${skippedPendingCount} 筆待補金額八達通草稿（請先點擊補填實數）。</div>`
        : ''
    }
    <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);margin-bottom:18px;cursor:pointer;">
      <input id="batch-approve-learn" type="checkbox" />
      同時記住這些商戶的分類規則（僅套用於支出／投資／轉帳）
    </label>
    <div style="display:flex;gap:10px;">
      <button id="btn-batch-approve-cancel" class="btn" style="flex:1;" type="button">取消</button>
      <button id="btn-batch-approve-go" class="btn btn-primary" style="flex:1;" type="button">確認標記已核對</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-batch-approve-cancel').addEventListener('click', closeModal);
  document.getElementById('btn-batch-approve-go').addEventListener('click', async () => {
    const goBtn = document.getElementById('btn-batch-approve-go');
    goBtn.disabled = true;
    goBtn.textContent = '處理中...';
    try {
      const learnRule = document.getElementById('batch-approve-learn').checked;
      const res = await LedgerApi.batchUpdateTransactions(approvableIds, { status: 'verified' }, { learnRule, auditAction: 'batch_verify_transactions', undoLabel: '復原批量核對' });
      mergeBatchUpdatedTransactions(res.transactions);
      if (res.rules) state.rules = res.rules;
      exitBatchMode();
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showUndoToast(`已批量確認 ${res.updatedCount ?? approvableIds.length} 筆帳目`, res.undo);
    } catch (err) {
      goBtn.disabled = false;
      goBtn.textContent = '確認標記已核對';
      showToast(err.message || '批量確認失敗', 'error');
    }
  });
}

function openBatchCategorizeModal(ids) {
  if (!ids.length) return;
  const activeCats = getActiveCategories();
  let pickedType = 'keep';
  let pickedCat = (activeCats[0] && activeCats[0].id) || '餐飲';

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">批量修改分類 / 類型 / 標籤 (${ids.length} 筆)</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div style="margin-bottom:14px;">
      <div class="field-label" style="margin-bottom:8px;">帳目類型</div>
      <div class="chip-row">
        <button class="chip active" data-btype="keep" type="button">維持原本類型</button>
        <button class="chip" data-btype="expense" type="button">支出</button>
        <button class="chip" data-btype="investment" type="button">投資儲蓄</button>
        <button class="chip" data-btype="transfer" type="button">內部轉帳</button>
        <button class="chip" data-btype="income" type="button">收入</button>
        <button class="chip" data-btype="refund" type="button">退款</button>
      </div>
    </div>

    <div id="batch-cat-section" style="margin-bottom:14px;">
      <div class="field-label" style="margin-bottom:8px;">目標分類</div>
      <div class="chip-row">
        ${activeCats.map((c) => `<button class="chip ${pickedCat === c.id ? 'active' : ''}" data-bcat="${escapeHtml(c.id)}" type="button">${escapeHtml(c.label)}</button>`).join('')}
      </div>
    </div>

    <div class="form-field full" style="margin-bottom:14px;">
      <label class="field-label" for="batch-add-tag">附加行程／專案標籤（選填，保留原本標籤）</label>
      <input id="batch-add-tag" class="input" placeholder="例如：東京2026（留空不改動標籤）" />
    </div>

    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:18px;">
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
        <input id="batch-cat-verify" type="checkbox" checked />
        同時標記為已核對
      </label>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
        <input id="batch-cat-learn" type="checkbox" />
        記住這些商戶的新分類規則（下次自動套用）
      </label>
    </div>

    <div style="display:flex;gap:10px;">
      <button id="btn-batch-cat-cancel" class="btn" style="flex:1;" type="button">取消</button>
      <button id="btn-batch-cat-go" class="btn btn-primary" style="flex:1;" type="button">套用至 ${ids.length} 筆</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-batch-cat-cancel').addEventListener('click', closeModal);

  document.querySelectorAll('[data-btype]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickedType = btn.dataset.btype;
      document.querySelectorAll('[data-btype]').forEach((b) => b.classList.toggle('active', b === btn));
      const catSec = document.getElementById('batch-cat-section');
      catSec.style.display = (pickedType === 'transfer' || pickedType === 'income' || pickedType === 'investment') ? 'none' : 'block';
    });
  });

  document.querySelectorAll('[data-bcat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickedCat = btn.dataset.bcat;
      document.querySelectorAll('[data-bcat]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.getElementById('btn-batch-cat-go').addEventListener('click', async () => {
    const goBtn = document.getElementById('btn-batch-cat-go');
    goBtn.disabled = true;
    goBtn.textContent = '更新中...';
    try {
      const updates = {};
      if (pickedType !== 'keep') updates.type = pickedType;
      if (pickedType === 'transfer') updates.category = '內部轉帳';
      else if (pickedType === 'income') updates.category = '收入';
      else if (pickedType === 'investment') updates.category = '投資儲蓄';
      else updates.category = pickedCat;

      const addTagVal = normalizeTagsString(document.getElementById('batch-add-tag').value);
      if (addTagVal) updates.addTag = addTagVal;

      if (document.getElementById('batch-cat-verify').checked) {
        updates.status = 'verified';
      }
      const learnRule = document.getElementById('batch-cat-learn').checked;
      const res = await LedgerApi.batchUpdateTransactions(ids, updates, { learnRule, auditAction: 'batch_categorize_transactions', undoLabel: '復原批量改分類' });
      mergeBatchUpdatedTransactions(res.transactions);
      if (res.rules) state.rules = res.rules;
      exitBatchMode();
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showUndoToast(`已批量更新 ${res.updatedCount ?? ids.length} 筆帳目`, res.undo);
    } catch (err) {
      goBtn.disabled = false;
      goBtn.textContent = `套用至 ${ids.length} 筆`;
      showToast(err.message || '批量更新失敗', 'error');
    }
  });
}

function openBatchAccountModal(ids) {
  if (!ids.length) return;
  const activeAccounts = (state.accounts || []).filter(
    (a) => a && a.name && a.active !== false && String(a.active).toLowerCase() !== 'false'
  );
  const optionsHtml = activeAccounts.length
    ? activeAccounts
        .map((a) => `<option value="${escapeHtml(a.name)}">${escapeHtml(a.name)}${a.last4 ? ` (*${escapeHtml(String(a.last4).split(',')[0].trim())})` : ''}</option>`)
        .join('')
    : '<option value="現金">現金</option>';

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">批量改付款帳戶 / 信用卡 (${ids.length} 筆)</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div class="form-field full" style="margin-bottom:14px;">
      <label class="field-label" for="batch-acc-select">目標帳戶 / 信用卡（不會改動原有分類與類型）</label>
      <select id="batch-acc-select" class="input">
        ${optionsHtml}
      </select>
    </div>

    <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;margin-bottom:18px;">
      <input id="batch-acc-verify" type="checkbox" />
      同時標記為已核對
    </label>

    <div style="display:flex;gap:10px;">
      <button id="btn-batch-acc-cancel" class="btn" style="flex:1;" type="button">取消</button>
      <button id="btn-batch-acc-go" class="btn btn-primary" style="flex:1;" type="button">套用至 ${ids.length} 筆</button>
    </div>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-batch-acc-cancel').addEventListener('click', closeModal);
  document.getElementById('btn-batch-acc-go').addEventListener('click', async () => {
    const picked = document.getElementById('batch-acc-select').value.trim();
    if (!picked) {
      showToast('請選擇目標帳戶', 'error');
      return;
    }
    const goBtn = document.getElementById('btn-batch-acc-go');
    goBtn.disabled = true;
    goBtn.textContent = '更新中...';
    try {
      const updates = { payment_method: picked };
      if (document.getElementById('batch-acc-verify').checked) {
        updates.status = 'verified';
      }
      const res = await LedgerApi.batchUpdateTransactions(ids, updates, {
        auditAction: 'batch_set_account',
        undoLabel: '復原批量改帳戶'
      });
      mergeBatchUpdatedTransactions(res.transactions);
      exitBatchMode();
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showUndoToast(`已將 ${res.updatedCount ?? ids.length} 筆帳目歸入「${picked}」`, res.undo);
    } catch (err) {
      goBtn.disabled = false;
      goBtn.textContent = `套用至 ${ids.length} 筆`;
      showToast(err.message || '批量改帳戶失敗', 'error');
    }
  });
}

function confirmBatchDelete(ids) {
  if (!ids.length) return;
  const targets = state.transactions.filter((t) => ids.includes(t.id));
  const totalHkd = targets.reduce((acc, t) => acc + (Number(t.my_share_hkd ?? t.amount_hkd) || 0), 0);
  const sampleNames = targets
    .slice(0, 3)
    .map((t) => t.merchant || '未知商戶')
    .join('、') + (targets.length > 3 ? ` 等 ${targets.length} 筆` : '');

  openConfirmModal({
    title: `將 ${ids.length} 筆帳目移至回收桶？`,
    message: '帳目會即時從帳本與統計中移除，但會保留在回收桶至少 30 日，可一次全部還原；系統不會自動永久刪除。',
    detailsHtml: `
      <div class="confirm-summary-row"><span class="confirm-summary-label">筆數</span><span class="confirm-summary-val num">${ids.length} 筆</span></div>
      <div class="confirm-summary-row"><span class="confirm-summary-label">包含項目</span><span class="confirm-summary-val">${escapeHtml(sampleNames)}</span></div>
      <div class="confirm-summary-row"><span class="confirm-summary-label">合計金額</span><span class="confirm-summary-val num">${formatHKD(totalHkd)}</span></div>
    `,
    confirmLabel: `移至回收桶 (${ids.length} 筆)`,
    onConfirm: async () => {
      const res = await LedgerApi.batchDeleteTransactions(ids);
      const idSet = new Set(ids);
      state.transactions = state.transactions.filter((item) => !idSet.has(item.id));
      exitBatchMode();
      updateTopbarChrome();
      renderCurrentView();
      state.trashCount = (Number(state.trashCount) || 0) + (Number(res.deletedCount) || 0);
      showUndoToast(`已將 ${res.deletedCount ?? ids.length} 筆帳目移至回收桶`, res.undo);
    }
  });
}


function openMergeModal(selectedRows) {
  if (!selectedRows || selectedRows.length !== 2) return;
  const [a, b] = selectedRows;
  let primaryId = a.id;
  openModal(`
    <div class="modal-header"><h3 class="modal-title">手動合併兩筆交易</h3><button id="modal-close" class="icon-btn" type="button" aria-label="關閉">✕</button></div>
    <p class="modal-copy">保留一筆作主交易，另一筆會軟刪除並記錄 merged_into_id；可喺回收桶或 Undo 還原。主交易金額唔會自動改動。</p>
    ${Math.abs((Number(a.amount_hkd) || 0) - (Number(b.amount_hkd) || 0)) > 0.01 ? '<div class="pending-amount-banner">兩筆金額唔同，合併前請確認邊筆金額先係正確。</div>' : ''}
    <div class="merge-options">
      ${[a, b].map((t, idx) => `<label class="merge-option"><input type="radio" name="merge-primary" value="${escapeHtml(t.id)}" ${idx === 0 ? 'checked' : ''} /><span><strong>${escapeHtml(t.merchant || '交易')}</strong><small>${escapeHtml(t.date || '')} · ${escapeHtml(t.category || '')} · ${formatHKD(t.amount_hkd || 0)}</small></span></label>`).join('')}
    </div>
    <label class="merge-confirm"><input id="merge-confirm-diff" type="checkbox" /> 我確認保留所選主交易，另一筆係重複紀錄</label>
    <div class="modal-actions"><button id="btn-merge-cancel" class="btn" type="button">取消</button><button id="btn-merge-go" class="btn btn-primary" type="button">合併</button></div>
  `);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-merge-cancel').addEventListener('click', closeModal);
  document.querySelectorAll('[name="merge-primary"]').forEach((input) => input.addEventListener('change', () => { primaryId = input.value; }));
  document.getElementById('btn-merge-go').addEventListener('click', async () => {
    if (!document.getElementById('merge-confirm-diff').checked) { showToast('請先確認合併', 'error'); return; }
    const secondaryId = primaryId === a.id ? b.id : a.id;
    const btn = document.getElementById('btn-merge-go');
    btn.disabled = true;
    try {
      const res = await LedgerApi.mergeTransactions(primaryId, secondaryId, { confirmAmountMismatch: true });
      state.transactions = state.transactions.filter((t) => t.id !== secondaryId).map((t) => t.id === primaryId && res.transaction ? res.transaction : t);
      state.trashCount = (Number(state.trashCount) || 0) + 1;
      exitBatchMode(); closeModal(); updateTopbarChrome(); renderCurrentView();
      showUndoToast('已合併交易，另一筆已移至回收桶', res.undo);
    } catch (err) { btn.disabled = false; showToast(err.message || '合併失敗', 'error'); }
  });
}
