import {
  CATEGORIES,
  CURRENCIES,
  PAYMENT_SOURCES,
  QUICK_CURRENCIES,
  formatCurrencyAmount,
  formatHKD,
  formatHktDate,
  formatHktTime,
  formatHktTimeWithSeconds,
  getCategoryMeta,
  getCurrentHktYearMonth,
  getSourceMeta,
  renderCategoryIcon
} from './config.js';
import {
  calculateNetShare,
  computeMonthlyStats,
  convertToHkd,
  generateLocalInsights,
  isGenericPlaceholderMerchant
} from './parser-core.js';
import {
  LedgerApi,
  getDefaultFxRates,
  getDefaultNotificationSettings,
  getStoredConfig,
  hashPin,
  resetDemoState,
  saveStoredConfig
} from './api.js';
import {
  renderCategoryDonut,
  renderDailyTrendChart,
  renderPaymentMethodChart,
  renderSixMonthChart
} from './charts.js';
import { exportCsv, exportExcel, exportJson } from './exporter.js';

function isPendingOctopusAmount(tx) {
  return Boolean(tx && tx.source === 'octopus' && Number(tx.amount_hkd) === 0 && tx.status === 'needs_review');
}

function currentYearMonth() {
  return getCurrentHktYearMonth();
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const state = {
  view: 'overview',
  yearMonth: currentYearMonth(),
  mode: 'demo',
  transactions: [],
  rules: [],
  budgets: [],
  recurring: [],
  fxRates: getDefaultFxRates(),
  notifications: getDefaultNotificationSettings(),
  liveInsights: null,
  batchMode: false,
  selectedTxIds: new Set(),
  isSyncing: false,
  filters: {
    search: '',
    category: 'all',
    source: 'all',
    onlyReview: false,
    onlySplit: false,
    showTransfers: true
  },
  exportRange: {
    start: `${currentYearMonth()}-01`,
    end: formatHktDate(new Date()),
    category: 'all',
    includeTransfers: false
  }
};

function renderCurrencyPicker(prefix, currentCode = 'HKD') {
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

function bindCurrencyPicker(prefix, initialCode, onChange) {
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

function exitBatchMode() {
  state.batchMode = false;
  state.selectedTxIds.clear();
  document.body.classList.remove('batch-mode-active');
}

function showToast(msg, type = 'success') {
  const box = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 3000);
}

function updateTopbarChrome() {
  document.getElementById('current-month-label').textContent = state.yearMonth;
  const dot = document.getElementById('mode-dot');
  const txt = document.getElementById('mode-text');
  dot.className = `mode-dot ${state.mode === 'live' ? 'live' : 'demo'}`;
  txt.textContent = state.mode === 'live' ? 'Live Google Sheets' : 'Demo 預覽';

  const reviewCount = state.transactions.filter(
    (t) => (t.date || '').startsWith(state.yearMonth) && t.status === 'needs_review'
  ).length;
  const badge = document.getElementById('sidebar-review-badge');
  if (reviewCount > 0) {
    badge.style.display = 'inline-block';
    badge.textContent = reviewCount;
  } else {
    badge.style.display = 'none';
  }
}

function setView(viewName) {
  if (state.view === 'ledger' && viewName !== 'ledger') {
    exitBatchMode();
  }
  state.view = viewName;
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  renderCurrentView();
}

function getFilteredTransactions() {
  const f = state.filters;
  const q = f.search.trim().toLowerCase();

  return state.transactions.filter((t) => {
    if (!(t.date || '').startsWith(state.yearMonth)) return false;
    if (!f.showTransfers && t.type === 'transfer') return false;
    if (f.onlyReview && t.status !== 'needs_review') return false;
    if (f.onlySplit && !(Number(t.recovered_hkd) > 0)) return false;
    if (f.category !== 'all' && t.category !== f.category) return false;
    if (f.source !== 'all' && t.source !== f.source) return false;
    if (q) {
      const hay = `${t.merchant || ''} ${t.merchant_raw || ''} ${t.note || ''} ${t.category || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderSavingsRing(savingsRate) {
  const clamped = Math.max(0, Math.min(100, savingsRate));
  const r = 38;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  const color = savingsRate >= 20 ? '#10B981' : savingsRate > 0 ? '#F59E0B' : '#F43F5E';

  return `
    <div class="savings-ring-wrap">
      <svg width="94" height="94" viewBox="0 0 94 94">
        <circle cx="47" cy="47" r="${r}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="8" />
        <circle cx="47" cy="47" r="${r}" fill="none" stroke="${color}" stroke-width="8"
          stroke-linecap="round" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
          transform="rotate(-90 47 47)" />
      </svg>
      <div class="savings-ring-label">
        <span class="savings-ring-pct num">${Math.round(savingsRate)}%</span>
        <span class="savings-ring-sub">儲蓄率</span>
      </div>
    </div>
  `;
}

function renderOverview(root) {
  const prevYm = shiftMonth(state.yearMonth, -1);
  const stats = computeMonthlyStats(state.transactions, state.budgets, state.yearMonth);
  const prevStats = computeMonthlyStats(state.transactions, state.budgets, prevYm);

  let momHtml = `<span class="mom-badge neutral">暫無上月對比</span>`;
  if (prevStats.totalExpense > 0) {
    const deltaPct = Math.round(((stats.totalExpense - prevStats.totalExpense) / prevStats.totalExpense) * 100);
    if (deltaPct > 0) {
      momHtml = `<span class="mom-badge up">▲ 較上月 +${deltaPct}%</span>`;
    } else if (deltaPct < 0) {
      momHtml = `<span class="mom-badge down">▼ 較上月 ${deltaPct}%</span>`;
    } else {
      momHtml = `<span class="mom-badge neutral">與上月持平</span>`;
    }
  }

  const insights =
    state.liveInsights && state.liveInsights.yearMonth === state.yearMonth
      ? state.liveInsights.items
      : generateLocalInsights(stats, prevStats, state.transactions, state.budgets);

  const reviewBanner =
    stats.needsReviewCount > 0
      ? `
      <div class="review-banner">
        <div class="review-banner-text">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>
          <span>有 <strong>${stats.needsReviewCount} 筆</strong> AI 自動分類信心度較低的帳目待你確認，確認後系統會自動記住商戶規則。</span>
        </div>
        <button id="btn-goto-review" class="btn btn-sm" type="button" style="border-color:rgba(245,158,11,0.45);color:#FCD34D;">立即核對</button>
      </div>
    `
      : '';

  const legendHtml = stats.categoryBreakdown.length
    ? stats.categoryBreakdown
        .map((c) => {
          const meta = getCategoryMeta(c.category);
          return `
          <div class="legend-row" data-cat-jump="${escapeHtml(c.category)}">
            <div class="legend-left">
              <span class="legend-dot" style="background:${meta.color}"></span>
              <span>${escapeHtml(c.category)}</span>
            </div>
            <div class="num" style="color:var(--text-secondary);">
              <strong style="color:var(--text-primary);">${formatHKD(c.amount, { decimals: 0 })}</strong>
              <span style="margin-left:6px;font-size:11px;">${c.pctOfExpense}%</span>
            </div>
          </div>
        `;
        })
        .join('')
    : `<div class="empty-state" style="padding:18px 0;">本月暫無支出紀錄</div>`;

  // Budget items sorted by usage % desc
  const budgetRows = CATEGORIES.map((cat) => {
    const b = state.budgets.find((item) => item.category === cat.id);
    const limit = b ? Number(b.monthly_limit_hkd) : 0;
    const found = stats.categoryBreakdown.find((c) => c.category === cat.id);
    const spent = found ? found.amount : 0;
    const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
    const realPct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
    return { cat, limit, spent, pct, realPct };
  })
    .filter((r) => r.limit > 0 || r.spent > 0)
    .sort((a, b) => b.realPct - a.realPct);

  root.innerHTML = `
    ${reviewBanner}
    <div class="bento-hero">
      <div class="card hero-card">
        <div class="hero-top">
          <div>
            <div class="hero-label">本月個人淨支出 (${state.yearMonth})</div>
            <div class="hero-amount num">${formatHKD(stats.totalExpense)}</div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              ${momHtml}
              ${
                stats.totalRecovered > 0
                  ? `<span class="tag aa">已扣減 AA 代付 ${formatHKD(stats.totalRecovered, { decimals: 0 })}</span>`
                  : ''
              }
            </div>
          </div>
          ${renderSavingsRing(stats.savingsRate)}
        </div>

        <div class="hero-stats-row">
          <div>
            <div class="mini-stat-label">本月收入</div>
            <div class="mini-stat-val income num">${formatHKD(stats.totalIncome, { decimals: 0 })}</div>
          </div>
          <div>
            <div class="mini-stat-label">本月淨結餘</div>
            <div class="mini-stat-val num ${stats.netSavings >= 0 ? 'positive' : 'negative'}">${formatHKD(stats.netSavings, { signed: true, decimals: 0 })}</div>
          </div>
          <div>
            <div class="mini-stat-label">內部轉帳 (不計支出)</div>
            <div class="mini-stat-val num" style="color:var(--text-secondary);">${formatHKD(stats.transferTotal, { decimals: 0 })}</div>
          </div>
        </div>
      </div>

      <div class="card insight-card">
        <div class="card-header">
          <h3 class="card-title">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#818CF8" stroke-width="2"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>
            AI 消費洞察
          </h3>
          <button id="btn-refresh-insight" class="btn btn-sm" type="button">
            ${state.mode === 'live' ? 'Gemini 深度分析' : '即時分析'}
          </button>
        </div>
        <ul class="insight-list">
          ${insights.map((line) => `<li class="insight-item"><span class="insight-bullet"></span><span>${escapeHtml(line)}</span></li>`).join('')}
        </ul>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">分類支出佔比</h3>
          <span class="card-subtitle">點擊圖例可篩選明細</span>
        </div>
        <div class="donut-wrap">
          <div class="donut-canvas-wrap">
            <canvas id="chart-donut"></canvas>
            <div class="donut-center">
              <span style="font-size:11px;color:var(--text-muted);">總計</span>
              <span class="num" style="font-size:15px;font-weight:700;">${formatHKD(stats.totalExpense, { decimals: 0 })}</span>
            </div>
          </div>
          <div class="donut-legend">${legendHtml}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">每日消費趨勢</h3>
          <span class="card-subtitle">${stats.count} 筆紀錄</span>
        </div>
        <div class="chart-box">
          <canvas id="chart-daily"></canvas>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">分類預算進度</h3>
        <button id="btn-edit-budgets" class="btn btn-sm" type="button">調整預算</button>
      </div>
      <div class="budget-grid">
        ${budgetRows
          .map(({ cat, limit, spent, pct, realPct }) => {
            const cls = realPct >= 100 ? 'over' : realPct >= (state.budgets.find((b) => b.category === cat.id)?.alert_threshold_pct || 80) ? 'warn' : 'safe';
            return `
            <div class="budget-item">
              <div class="budget-top">
                <span class="budget-cat">
                  <span style="color:${cat.color};display:inline-flex;">${renderCategoryIcon(cat.id, 15)}</span>
                  ${cat.label}
                </span>
                <span class="num" style="font-weight:600;color:${cls === 'over' ? '#FDA4AF' : 'var(--text-primary)'};">${limit > 0 ? `${realPct}%` : '無上限'}</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${cls}" style="width:${limit > 0 ? pct : 0}%"></div>
              </div>
              <div class="budget-foot num">
                <span>已用 ${formatHKD(spent, { decimals: 0 })}</span>
                <span>${limit > 0 ? `上限 ${formatHKD(limit, { decimals: 0 })}` : '點擊調整'}</span>
              </div>
            </div>
          `;
          })
          .join('')}
      </div>
    </div>
  `;

  renderCategoryDonut(document.getElementById('chart-donut'), stats.categoryBreakdown, (cat) => {
    state.filters.category = cat;
    setView('ledger');
  });
  renderDailyTrendChart(document.getElementById('chart-daily'), stats.dailySeries);

  const reviewBtn = document.getElementById('btn-goto-review');
  if (reviewBtn) {
    reviewBtn.addEventListener('click', () => {
      state.filters.onlyReview = true;
      setView('ledger');
    });
  }

  document.querySelectorAll('[data-cat-jump]').forEach((el) => {
    el.addEventListener('click', () => {
      state.filters.category = el.dataset.catJump;
      setView('ledger');
    });
  });

  document.getElementById('btn-edit-budgets').addEventListener('click', () => {
    setView('settings');
  });

  document.getElementById('btn-refresh-insight').addEventListener('click', async () => {
    if (state.mode === 'live') {
      try {
        showToast('正在請 Gemini 分析本月消費習慣...');
        const res = await LedgerApi.generateInsight(state.yearMonth);
        if (res && Array.isArray(res.insights)) {
          state.liveInsights = { yearMonth: state.yearMonth, items: res.insights };
          renderCurrentView();
          showToast('已更新 Gemini AI 洞察');
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    } else {
      showToast('已重新計算本月即時消費洞察');
      renderCurrentView();
    }
  });
}

function renderLedger(root) {
  const rows = getFilteredTransactions();
  const f = state.filters;
  const visibleIds = new Set(rows.map((r) => r.id));

  // Keep selected set pruned to currently visible filtered transactions
  for (const id of Array.from(state.selectedTxIds)) {
    if (!visibleIds.has(id)) state.selectedTxIds.delete(id);
  }
  document.body.classList.toggle('batch-mode-active', state.batchMode);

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

  const catOptions = ['<option value="all">全部分類</option>']
    .concat(CATEGORIES.map((c) => `<option value="${c.id}" ${f.category === c.id ? 'selected' : ''}>${c.label}</option>`))
    .concat([`<option value="收入" ${f.category === '收入' ? 'selected' : ''}>收入</option>`])
    .concat([`<option value="內部轉帳" ${f.category === '內部轉帳' ? 'selected' : ''}>內部轉帳</option>`])
    .join('');

  const srcOptions = ['<option value="all">全部來源</option>']
    .concat(Object.values(PAYMENT_SOURCES).map((s) => `<option value="${s.id}" ${f.source === s.id ? 'selected' : ''}>${s.label}</option>`))
    .join('');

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
              <span>目前有 <strong>${approvableReviewRows.length} 筆</strong> 待核對帳目，可單行按 ✓ 快速確認，或進入批量核對。</span>
            </div>
            <button id="btn-enter-batch-review" class="btn btn-sm btn-primary" type="button">一鍵全選批量核對</button>
          </div>
        `
        : '');

  const listHtml = sortedDates.length
    ? sortedDates
        .map((dateStr) => {
          const items = groups.get(dateStr);
          const dayExpense = items
            .filter((i) => i.type === 'expense')
            .reduce((acc, i) => acc + (i.my_share_hkd ?? i.amount_hkd ?? 0), 0);

          return `
          <div class="tx-day-group">
            <div class="tx-day-header">
              <span>${dateStr}</span>
              <span class="num">${dayExpense > 0 ? `當日支出 ${formatHKD(dayExpense)}` : ''}</span>
            </div>
            <div class="tx-list">
              ${items
                .map((t) => {
                  const catMeta = getCategoryMeta(t.category);
                  const srcMeta = getSourceMeta(t.source);
                  const net = t.my_share_hkd ?? calculateNetShare(t.amount_hkd, t.recovered_hkd);
                  const isSplit = Number(t.recovered_hkd) > 0;
                  const isFx = t.currency && t.currency !== 'HKD';
                  const timeStr = formatHktTime(t.timestamp);
                  const isSelected = state.batchMode && state.selectedTxIds.has(t.id);
                  const pendingOctopus = isPendingOctopusAmount(t);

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
                  } else if (t.type === 'refund') {
                    amtStr = `+${formatHKD(net)}`;
                    amtClass = 'income';
                  }

                  return `
                  <div class="tx-row ${t.status === 'needs_review' ? 'needs-review' : ''} ${isSelected ? 'selected' : ''}" data-tx-id="${escapeHtml(t.id)}">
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
                          <span>${escapeHtml(t.merchant)}</span>
                          ${pendingOctopus ? '<span class="tag pending-amount">待補金額</span>' : (t.status === 'needs_review' ? '<span class="tag review">待核對</span>' : '')}
                          ${isSplit ? '<span class="tag aa">AA 拆帳</span>' : ''}
                          ${t.type === 'transfer' ? '<span class="tag transfer">內部轉帳</span>' : ''}
                        </div>
                        <div class="tx-meta">
                          <span>${escapeHtml(t.category)}</span>
                          <span>·</span>
                          <span>${escapeHtml(srcMeta.label)}</span>
                          ${timeStr ? `<span>· ${timeStr}</span>` : ''}
                          ${isFx ? `<span class="tag fx">${escapeHtml(t.currency)} ${Number(t.amount_orig).toLocaleString()}</span>` : ''}
                        </div>
                      </div>
                    </div>
                    <div class="tx-right-wrap">
                      <div class="tx-right">
                        <div class="tx-amount num ${amtClass}">${amtStr}</div>
                        ${
                          isSplit
                            ? `<div class="tx-sub-amount num"><span class="strike">${formatHKD(t.amount_hkd, { decimals: 0 })}</span>實付</div>`
                            : ''
                        }
                      </div>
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
              <button id="btn-batch-delete" class="btn btn-sm btn-danger" type="button">刪除</button>
            </div>
          </div>
        </div>
      `
      : '';

  root.innerHTML = `
    <div class="card filter-bar">
      <div class="search-row">
        <input id="ledger-search" class="input search-input" type="search" placeholder="搜尋商戶、分類或備註..." value="${escapeHtml(f.search)}" />
        <select id="ledger-cat-filter" class="input">${catOptions}</select>
        <select id="ledger-src-filter" class="input">${srcOptions}</select>
      </div>
      <div class="chip-row">
        <button class="chip ${f.onlyReview ? 'active' : ''}" id="chip-review" type="button">只看待核對</button>
        <button class="chip ${f.onlySplit ? 'active' : ''}" id="chip-split" type="button">只看 AA 拆帳</button>
        <button class="chip ${f.showTransfers ? 'active' : ''}" id="chip-transfers" type="button">顯示八達通增值/轉帳</button>
        <button class="chip ${state.batchMode ? 'active' : ''}" id="chip-batch-mode" type="button">批量管理</button>
        <button class="chip" id="chip-reset-filters" type="button">重設篩選</button>
      </div>
    </div>
    ${batchBannerHtml}
    <div style="${state.batchMode && selectedRows.length > 0 ? 'padding-bottom:84px;' : ''}">
      ${listHtml}
    </div>
    ${batchActionBarHtml}
  `;

  document.getElementById('ledger-search').addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    renderLedgerListOnly();
  });
  document.getElementById('ledger-cat-filter').addEventListener('change', (e) => {
    state.filters.category = e.target.value;
    renderLedger(root);
  });
  document.getElementById('ledger-src-filter').addEventListener('change', (e) => {
    state.filters.source = e.target.value;
    renderLedger(root);
  });
  document.getElementById('chip-review').addEventListener('click', () => {
    state.filters.onlyReview = !state.filters.onlyReview;
    renderLedger(root);
  });
  document.getElementById('chip-split').addEventListener('click', () => {
    state.filters.onlySplit = !state.filters.onlySplit;
    renderLedger(root);
  });
  document.getElementById('chip-transfers').addEventListener('click', () => {
    state.filters.showTransfers = !state.filters.showTransfers;
    renderLedger(root);
  });
  document.getElementById('chip-batch-mode').addEventListener('click', () => {
    if (state.batchMode) {
      exitBatchMode();
    } else {
      state.batchMode = true;
      state.selectedTxIds.clear();
    }
    renderLedger(root);
  });
  document.getElementById('chip-reset-filters').addEventListener('click', () => {
    state.filters = { search: '', category: 'all', source: 'all', onlyReview: false, onlySplit: false, showTransfers: true };
    exitBatchMode();
    renderLedger(root);
  });

  const enterBatchReviewBtn = document.getElementById('btn-enter-batch-review');
  if (enterBatchReviewBtn) {
    enterBatchReviewBtn.addEventListener('click', () => {
      state.batchMode = true;
      state.selectedTxIds = new Set(approvableReviewRows.map((r) => r.id));
      renderLedger(root);
    });
  }

  const selectAllBtn = document.getElementById('btn-batch-select-all');
  if (selectAllBtn) {
    selectAllBtn.addEventListener('click', () => {
      state.selectedTxIds = new Set(rows.map((r) => r.id));
      renderLedger(root);
    });
  }
  const selectReviewBtn = document.getElementById('btn-batch-select-review');
  if (selectReviewBtn) {
    selectReviewBtn.addEventListener('click', () => {
      state.selectedTxIds = new Set(approvableReviewRows.map((r) => r.id));
      renderLedger(root);
    });
  }
  const clearSelBtn = document.getElementById('btn-batch-clear');
  if (clearSelBtn) {
    clearSelBtn.addEventListener('click', () => {
      state.selectedTxIds.clear();
      renderLedger(root);
    });
  }
  const exitBatchBtn = document.getElementById('btn-batch-exit');
  if (exitBatchBtn) {
    exitBatchBtn.addEventListener('click', () => {
      exitBatchMode();
      renderLedger(root);
    });
  }

  const approveBatchBtn = document.getElementById('btn-batch-approve');
  if (approveBatchBtn) {
    approveBatchBtn.addEventListener('click', () => {
      openBatchApproveModal(Array.from(state.selectedTxIds));
    });
  }
  const catBatchBtn = document.getElementById('btn-batch-categorize');
  if (catBatchBtn) {
    catBatchBtn.addEventListener('click', () => {
      openBatchCategorizeModal(Array.from(state.selectedTxIds));
    });
  }
  const delBatchBtn = document.getElementById('btn-batch-delete');
  if (delBatchBtn) {
    delBatchBtn.addEventListener('click', () => {
      confirmBatchDelete(Array.from(state.selectedTxIds));
    });
  }

  bindTxRowClicks();
}

function renderLedgerListOnly() {
  const root = document.getElementById('view-root');
  const activeId = document.activeElement?.id;
  const selStart = document.activeElement?.selectionStart;
  renderLedger(root);
  if (activeId === 'ledger-search') {
    const el = document.getElementById('ledger-search');
    if (el) {
      el.focus();
      if (selStart !== undefined) el.setSelectionRange(selStart, selStart);
    }
  }
}

function bindTxRowClicks() {
  document.querySelectorAll('[data-quick-approve]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.quickApprove;
      btn.disabled = true;
      try {
        const res = await LedgerApi.updateTransaction(id, { status: 'verified' }, false, state.fxRates);
        const idx = state.transactions.findIndex((item) => item.id === id);
        if (idx !== -1 && res.transaction) state.transactions[idx] = res.transaction;
        updateTopbarChrome();
        renderCurrentView();
        showToast('已確認核對該筆帳目');
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || '確認失敗', 'error');
      }
    });
  });

  document.querySelectorAll('[data-tx-id]').forEach((row) => {
    row.addEventListener('click', () => {
      const id = row.dataset.txId;
      if (state.batchMode) {
        if (state.selectedTxIds.has(id)) state.selectedTxIds.delete(id);
        else state.selectedTxIds.add(id);
        renderLedger(document.getElementById('view-root'));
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
      同時記住這些商戶的分類規則（僅套用於支出／轉帳）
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
      const res = await LedgerApi.batchUpdateTransactions(approvableIds, { status: 'verified' }, learnRule);
      mergeBatchUpdatedTransactions(res.transactions);
      if (res.rules) state.rules = res.rules;
      exitBatchMode();
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showToast(`已批量確認 ${res.updatedCount ?? approvableIds.length} 筆帳目`);
    } catch (err) {
      goBtn.disabled = false;
      goBtn.textContent = '確認標記已核對';
      showToast(err.message || '批量確認失敗', 'error');
    }
  });
}

function openBatchCategorizeModal(ids) {
  if (!ids.length) return;
  let pickedType = 'keep';
  let pickedCat = '餐飲';

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">批量修改分類 / 類型 (${ids.length} 筆)</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div style="margin-bottom:14px;">
      <div class="field-label" style="margin-bottom:8px;">帳目類型</div>
      <div class="chip-row">
        <button class="chip active" data-btype="keep" type="button">維持原本類型</button>
        <button class="chip" data-btype="expense" type="button">支出</button>
        <button class="chip" data-btype="transfer" type="button">內部轉帳</button>
        <button class="chip" data-btype="income" type="button">收入</button>
        <button class="chip" data-btype="refund" type="button">退款</button>
      </div>
    </div>

    <div id="batch-cat-section" style="margin-bottom:14px;">
      <div class="field-label" style="margin-bottom:8px;">目標分類</div>
      <div class="chip-row">
        ${CATEGORIES.map((c) => `<button class="chip ${pickedCat === c.id ? 'active' : ''}" data-bcat="${c.id}" type="button">${c.label}</button>`).join('')}
      </div>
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
      catSec.style.display = pickedType === 'transfer' || pickedType === 'income' ? 'none' : 'block';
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
      else updates.category = pickedCat;

      if (document.getElementById('batch-cat-verify').checked) {
        updates.status = 'verified';
      }
      const learnRule = document.getElementById('batch-cat-learn').checked;
      const res = await LedgerApi.batchUpdateTransactions(ids, updates, learnRule);
      mergeBatchUpdatedTransactions(res.transactions);
      if (res.rules) state.rules = res.rules;
      exitBatchMode();
      closeModal();
      updateTopbarChrome();
      renderCurrentView();
      showToast(`已批量更新 ${res.updatedCount ?? ids.length} 筆帳目`);
    } catch (err) {
      goBtn.disabled = false;
      goBtn.textContent = `套用至 ${ids.length} 筆`;
      showToast(err.message || '批量更新失敗', 'error');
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
    title: `確認批量刪除 ${ids.length} 筆帳目？`,
    message: '刪除後將會從帳本與統計報表中永久移除，無法復原。',
    detailsHtml: `
      <div class="confirm-summary-row"><span class="confirm-summary-label">筆數</span><span class="confirm-summary-val num">${ids.length} 筆</span></div>
      <div class="confirm-summary-row"><span class="confirm-summary-label">包含項目</span><span class="confirm-summary-val">${escapeHtml(sampleNames)}</span></div>
      <div class="confirm-summary-row"><span class="confirm-summary-label">合計金額</span><span class="confirm-summary-val num">${formatHKD(totalHkd)}</span></div>
    `,
    confirmLabel: `確認刪除 (${ids.length} 筆)`,
    onConfirm: async () => {
      const res = await LedgerApi.batchDeleteTransactions(ids);
      const idSet = new Set(ids);
      state.transactions = state.transactions.filter((item) => !idSet.has(item.id));
      exitBatchMode();
      updateTopbarChrome();
      renderCurrentView();
      showToast(`已批量刪除 ${res.deletedCount ?? ids.length} 筆帳目`);
    }
  });
}

function renderAnalytics(root) {
  const stats = computeMonthlyStats(state.transactions, state.budgets, state.yearMonth);

  // Build 6-month series ending at state.yearMonth
  const sixMonths = [];
  for (let i = -5; i <= 0; i++) {
    const ym = shiftMonth(state.yearMonth, i);
    const s = computeMonthlyStats(state.transactions, state.budgets, ym);
    sixMonths.push({ label: ym.slice(2), income: s.totalIncome, expense: s.totalExpense });
  }

  const topMax = stats.topMerchants.length ? stats.topMerchants[0].total : 1;
  const activeRecurringTotal = state.recurring
    .filter((r) => r.active !== false && String(r.active).toLowerCase() !== 'false')
    .reduce((acc, r) => acc + convertToHkd(r.amount, r.currency || 'HKD', state.fxRates).amount_hkd, 0);

  root.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">近 6 個月收支趨勢</h3>
          <span class="card-subtitle">收入 vs 個人淨支出</span>
        </div>
        <div class="chart-box"><canvas id="chart-six-month"></canvas></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">付款方式佔比</h3>
          <span class="card-subtitle">${state.yearMonth}</span>
        </div>
        <div class="chart-box"><canvas id="chart-payment-methods"></canvas></div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">高頻商戶消費 Top 10</h3>
          <span class="card-subtitle">按個人淨支出排序</span>
        </div>
        <div class="rank-list">
          ${
            stats.topMerchants.length
              ? stats.topMerchants
                  .map((m, idx) => {
                    const pct = Math.round((m.total / topMax) * 100);
                    const meta = getCategoryMeta(m.category);
                    return `
                    <div class="rank-item">
                      <div class="rank-head">
                        <span><strong>#${idx + 1}</strong> ${escapeHtml(m.merchant)} <span class="tag">${m.count} 次</span></span>
                        <span class="num" style="font-weight:700;">${formatHKD(m.total)}</span>
                      </div>
                      <div class="progress-track" style="height:6px;">
                        <div class="progress-fill" style="width:${pct}%;background:${meta.color};"></div>
                      </div>
                    </div>
                  `;
                  })
                  .join('')
              : '<div class="empty-state">本月暫無商戶排行資料</div>'
          }
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">固定支出與訂閱追蹤</h3>
            <span class="card-subtitle">每月固定約 ${formatHKD(activeRecurringTotal, { decimals: 0 })} · 每年約 ${formatHKD(activeRecurringTotal * 12, { decimals: 0 })}</span>
          </div>
          <button id="btn-add-recurring" class="btn btn-sm btn-primary" type="button">+ 新增訂閱</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${
            state.recurring.length
              ? state.recurring
                  .map((r) => {
                    const isPaused = r.active === false || String(r.active).toLowerCase() === 'false';
                    const cur = String(r.currency || 'HKD').toUpperCase();
                    const isFx = cur !== 'HKD';
                    const hkdEst = convertToHkd(r.amount, cur, state.fxRates).amount_hkd;
                    return `
                    <div class="recurring-row ${isPaused ? 'paused' : ''}">
                      <div style="min-width:0;">
                        <div style="font-weight:600;font-size:13.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <span>${escapeHtml(r.name)}</span>
                          ${isPaused ? '<span class="tag paused">已暫停</span>' : ''}
                          ${isFx ? `<span class="tag fx">${escapeHtml(cur)}</span>` : ''}
                        </div>
                        <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;">
                          每月 ${escapeHtml(r.day_of_month)} 號 · ${escapeHtml(r.category)} · ${escapeHtml(r.payment_method)}
                          ${isFx ? ` · ≈ ${formatHKD(hkdEst, { decimals: 0 })}` : ''}
                        </div>
                      </div>
                      <div class="recurring-actions">
                        <span class="num" style="font-weight:700;margin-right:4px;">${formatCurrencyAmount(r.amount, cur)}</span>
                        <button class="btn btn-sm" data-toggle-rec="${escapeHtml(r.id)}" type="button">${isPaused ? '恢復' : '暫停'}</button>
                        <button class="btn btn-sm" data-edit-rec="${escapeHtml(r.id)}" type="button">編輯</button>
                        <button class="btn btn-sm btn-danger" data-del-rec="${escapeHtml(r.id)}" type="button">移除</button>
                      </div>
                    </div>
                  `;
                  })
                  .join('')
              : '<div class="empty-state" style="padding:20px 0;">未有固定支出項目，點擊右上角「+ 新增訂閱」建立每月自動入帳。</div>'
          }
        </div>
      </div>
    </div>
  `;

  renderSixMonthChart(document.getElementById('chart-six-month'), sixMonths);
  renderPaymentMethodChart(document.getElementById('chart-payment-methods'), stats.paymentMethodBreakdown);

  document.getElementById('btn-add-recurring').addEventListener('click', () => openRecurringModal(null));

  document.querySelectorAll('[data-edit-rec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetRec = state.recurring.find((r) => r.id === btn.dataset.editRec);
      if (targetRec) openRecurringModal(targetRec);
    });
  });

  document.querySelectorAll('[data-toggle-rec]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetId = btn.dataset.toggleRec;
      const targetRec = state.recurring.find((r) => r.id === targetId);
      if (!targetRec) return;
      const isPaused = targetRec.active === false || String(targetRec.active).toLowerCase() === 'false';
      const next = state.recurring.map((r) =>
        r.id === targetId ? { ...r, active: isPaused } : r
      );
      try {
        state.recurring = await LedgerApi.saveRecurring(next);
        showToast(isPaused ? `已恢復「${targetRec.name}」每月自動入帳` : `已暫停「${targetRec.name}」`);
        renderAnalytics(root);
      } catch (err) {
        showToast(err.message || '更新失敗', 'error');
      }
    });
  });

  document.querySelectorAll('[data-del-rec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetRec = state.recurring.find((r) => r.id === btn.dataset.delRec);
      if (!targetRec) return;
      const cur = String(targetRec.currency || 'HKD').toUpperCase();
      openConfirmModal({
        title: '移除固定支出項目',
        message: '移除後每月將不再自動入帳此項目，已入帳的歷史紀錄不會受影響。',
        detailsHtml: `
          <div class="confirm-summary-row"><span class="confirm-summary-label">項目</span><span class="confirm-summary-val">${escapeHtml(targetRec.name)}</span></div>
          <div class="confirm-summary-row"><span class="confirm-summary-label">扣款日</span><span class="confirm-summary-val">每月 ${escapeHtml(targetRec.day_of_month)} 號</span></div>
          <div class="confirm-summary-row"><span class="confirm-summary-label">金額</span><span class="confirm-summary-val num">${formatCurrencyAmount(targetRec.amount, cur)}</span></div>
        `,
        confirmLabel: '確認移除',
        onConfirm: async () => {
          const next = state.recurring.filter((r) => r.id !== targetRec.id);
          state.recurring = await LedgerApi.saveRecurring(next);
          showToast('已移除固定支出項目');
          renderAnalytics(root);
        }
      });
    });
  });
}

function getExportFilteredRows() {
  const { start, end, category, includeTransfers } = state.exportRange;
  return state.transactions.filter((t) => {
    const d = t.date || '';
    if (start && d < start) return false;
    if (end && d > end) return false;
    if (!includeTransfers && t.type === 'transfer') return false;
    if (category !== 'all' && t.category !== category) return false;
    return true;
  });
}

function renderSettings(root) {
  const cfg = getStoredConfig();
  const exportRows = getExportFilteredRows();
  const notif = state.notifications || getDefaultNotificationSettings();
  let tgScope = notif.scope === 'review_only' ? 'review_only' : 'all';

  root.innerHTML = `
    <div class="grid-2">
      <!-- Export Center -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">一鍵匯出中心</h3>
          <span class="tag aa num" id="export-count-badge">共 ${exportRows.length} 筆符合</span>
        </div>
        <div class="form-grid" style="margin-bottom:16px;">
          <div class="form-field">
            <label class="field-label" for="exp-start">開始日期</label>
            <input id="exp-start" class="input" type="date" value="${state.exportRange.start}" />
          </div>
          <div class="form-field">
            <label class="field-label" for="exp-end">結束日期</label>
            <input id="exp-end" class="input" type="date" value="${state.exportRange.end}" />
          </div>
          <div class="form-field">
            <label class="field-label" for="exp-cat">分類篩選</label>
            <select id="exp-cat" class="input">
              <option value="all">全部分類</option>
              ${CATEGORIES.map((c) => `<option value="${c.id}" ${state.exportRange.category === c.id ? 'selected' : ''}>${c.label}</option>`).join('')}
            </select>
          </div>
          <div class="form-field" style="justify-content:flex-end;">
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;padding:10px 0;">
              <input id="exp-transfers" type="checkbox" ${state.exportRange.includeTransfers ? 'checked' : ''} />
              包含內部轉帳（八達通增值等）
            </label>
          </div>
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button id="btn-export-xlsx" class="btn btn-primary" type="button">匯出 Excel (.xlsx)</button>
          <button id="btn-export-csv" class="btn" type="button">匯出 CSV (UTF-8)</button>
          <button id="btn-export-json" class="btn" type="button">匯出 JSON 備份</button>
        </div>
      </div>

      <!-- Connection & Security -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Google Sheets 連線與安全鎖</h3>
          <span class="tag">${state.mode === 'live' ? 'Live 模式' : 'Demo 模式'}</span>
        </div>
        <div class="form-grid" style="margin-bottom:14px;">
          <div class="form-field full">
            <label class="field-label" for="cfg-gas-url">Google Apps Script Web App URL</label>
            <input id="cfg-gas-url" class="input" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${escapeHtml(cfg.gasUrl)}" />
          </div>
          <div class="form-field">
            <label class="field-label" for="cfg-api-token">API Token（與後端 Properties 一致）</label>
            <input id="cfg-api-token" class="input" type="password" placeholder="輸入自訂存取 Token" value="${escapeHtml(cfg.apiToken)}" />
          </div>
          <div class="form-field">
            <label class="field-label" for="cfg-pin">App 解鎖 PIN 碼（選填，留空不鎖定）</label>
            <input id="cfg-pin" class="input" type="password" inputmode="numeric" placeholder="${cfg.pinHash ? '已設定 PIN（輸入新碼覆蓋）' : '例如 6 位數字'}" />
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-save-live" class="btn btn-primary btn-sm" type="button">儲存並測試 Live 連線</button>
          <button id="btn-switch-demo" class="btn btn-sm" type="button">切換 Demo 模式</button>
          <button id="btn-reset-demo" class="btn btn-sm" type="button">重設 Demo 資料</button>
          ${cfg.pinHash ? '<button id="btn-clear-pin" class="btn btn-sm btn-danger" type="button">清除 PIN 鎖</button>' : ''}
        </div>
      </div>
    </div>

    <!-- iPhone Telegram Push Notifications -->
    <div class="card" style="margin-top:18px;">
      <div class="card-header">
        <div>
          <h3 class="card-title">iPhone 自動入帳通知（Telegram Bot）</h3>
          <span class="card-subtitle">Apple Pay / 八達通 / HSBC Email / PayMe / 固定支出寫入後即時推送至 iPhone 鎖屏</span>
        </div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <span class="tag ${notif.configured ? 'aa' : ''}">${notif.configured ? `已綁定 ${escapeHtml(notif.chatIdMasked || 'Chat ID')}` : '未設定憑證'}</span>
          <span class="tag ${notif.enabled ? 'fx' : ''}">${notif.enabled ? '通知已開啟' : '通知已關閉'}</span>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:0;">
        <div>
          <div class="toggle-row">
            <div>
              <div class="toggle-title">啟用新帳目自動通知</div>
              <div class="toggle-desc">隨時一鍵開／關全部自動入帳推送，無需修改 iPhone 捷徑</div>
            </div>
            <label class="switch" aria-label="啟用新帳目自動通知">
              <input id="tg-enabled" type="checkbox" ${notif.enabled ? 'checked' : ''} />
              <span class="switch-slider"></span>
            </label>
          </div>

          <div class="form-field" style="margin-bottom:12px;">
            <label class="field-label">自動入帳通知範圍</label>
            <div class="seg-tabs" style="grid-template-columns: repeat(2, 1fr);">
              <button class="seg-tab ${tgScope === 'all' ? 'active' : ''}" data-tg-scope="all" type="button">全部自動入帳</button>
              <button class="seg-tab ${tgScope === 'review_only' ? 'active' : ''}" data-tg-scope="review_only" type="button">只通知待核對</button>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:8px;">
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
              <input id="tg-skip-transfers" type="checkbox" ${notif.skipTransfers !== false ? 'checked' : ''} />
              略過內部轉帳（八達通增值、PayMe 增值、信用卡還款）
            </label>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
              <input id="tg-budget-alert" type="checkbox" ${notif.budgetAlertEnabled ? 'checked' : ''} />
              啟用分類預算達 80% / 100% 時發送超支提醒（每月每級只提一次）
            </label>
          </div>
        </div>

        <div>
          <div class="form-grid" style="margin-bottom:12px;">
            <div class="form-field full">
              <label class="field-label" for="tg-bot-token">Telegram Bot Token（安全存於 Apps Script Properties）</label>
              <input id="tg-bot-token" class="input" type="password" autocomplete="off" placeholder="${notif.configured ? '已安全儲存（留空保持不變，輸入新碼可更新）' : '例如：123456789:AAH...'}" />
            </div>
            <div class="form-field full">
              <label class="field-label" for="tg-chat-id">Telegram Chat ID</label>
              <input id="tg-chat-id" class="input num" type="text" inputmode="numeric" autocomplete="off" placeholder="${notif.chatIdMasked ? `目前：${notif.chatIdMasked}（留空保持不變）` : '例如：987654321'}" />
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="btn-save-tg" class="btn btn-primary btn-sm" type="button">儲存通知設定</button>
            <button id="btn-test-tg" class="btn btn-sm" type="button">發送測試通知</button>
            ${notif.configured ? '<button id="btn-clear-tg" class="btn btn-sm btn-danger" type="button">清除憑證</button>' : ''}
          </div>

          <details class="setup-details">
            <summary>3 步取得 Telegram Bot Token 同 Chat ID</summary>
            <ol class="setup-steps">
              <li>喺 Telegram 搵 <code>@BotFather</code>，傳送 <code>/newbot</code> 改個名建立你嘅私人記帳 Bot，複製佢俾你嘅 <strong>Bot Token</strong>。</li>
              <li>點入你啱啱開好嘅 Bot 對話，按底部 <strong>Start</strong>（必須先按 Start，Bot 先有權限傳訊息俾你）。</li>
              <li>喺 Telegram 搵 <code>@userinfobot</code> 按 Start，複製佢回覆嘅數字 <strong>Id</strong> 貼入上方 Chat ID，再按「儲存通知設定」同「發送測試通知」即成！</li>
            </ol>
          </details>
        </div>
      </div>
    </div>

    <div class="grid-2" style="margin-top:18px;">
      <!-- Budgets Editor -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">各分類月度預算上限 (HKD)</h3>
          <button id="btn-save-budgets" class="btn btn-sm btn-primary" type="button">儲存預算</button>
        </div>
        <div class="form-grid">
          ${CATEGORIES.map((cat) => {
            const b = state.budgets.find((x) => x.category === cat.id);
            const val = b ? b.monthly_limit_hkd : 0;
            return `
              <div class="form-field">
                <label class="field-label">${cat.label}</label>
                <input class="input num budget-input" data-budget-cat="${cat.id}" type="number" min="0" step="100" value="${val}" />
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Learned Merchant Rules -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">商戶自動分類規則庫 (${state.rules.length})</h3>
          <span class="card-subtitle">優先於 AI 秒速分類</span>
        </div>
        <div style="max-height:360px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">
          ${state.rules
            .map(
              (r) => `
            <div class="recurring-row">
              <div>
                <div style="font-weight:600;font-size:13px;">${escapeHtml(r.pattern)} <span class="tag">${escapeHtml(r.category)}</span></div>
                <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">比對: ${r.match_type || 'contains'} · 命中 ${r.hit_count || 0} 次</div>
              </div>
              <button class="btn btn-sm btn-danger" data-del-rule="${escapeHtml(r.id || r.pattern)}" type="button">刪除</button>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  // Export range listeners
  const syncExportCount = () => {
    const count = getExportFilteredRows().length;
    document.getElementById('export-count-badge').textContent = `共 ${count} 筆符合`;
  };
  document.getElementById('exp-start').addEventListener('change', (e) => { state.exportRange.start = e.target.value; syncExportCount(); });
  document.getElementById('exp-end').addEventListener('change', (e) => { state.exportRange.end = e.target.value; syncExportCount(); });
  document.getElementById('exp-cat').addEventListener('change', (e) => { state.exportRange.category = e.target.value; syncExportCount(); });
  document.getElementById('exp-transfers').addEventListener('change', (e) => { state.exportRange.includeTransfers = e.target.checked; syncExportCount(); });

  document.getElementById('btn-export-csv').addEventListener('click', () => {
    const rows = getExportFilteredRows();
    exportCsv(rows, `auto-ledger-${state.exportRange.start || 'all'}.csv`);
    showToast(`已匯出 ${rows.length} 筆 CSV 帳目`);
  });

  document.getElementById('btn-export-xlsx').addEventListener('click', () => {
    try {
      const rows = getExportFilteredRows();
      const stats = computeMonthlyStats(rows, state.budgets, state.yearMonth);
      exportExcel(rows, stats, `auto-ledger-${state.yearMonth}.xlsx`);
      showToast(`已匯出 Excel 多分頁報表 (${rows.length} 筆)`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-export-json').addEventListener('click', () => {
    const rows = getExportFilteredRows();
    exportJson({ exportedAt: new Date().toISOString(), transactions: rows, rules: state.rules, budgets: state.budgets }, `auto-ledger-backup.json`);
    showToast('已匯出 JSON 完整備份');
  });

  // Connection & PIN
  document.getElementById('btn-save-live').addEventListener('click', async () => {
    const gasUrl = document.getElementById('cfg-gas-url').value.trim();
    const apiToken = document.getElementById('cfg-api-token').value.trim();
    const rawPin = document.getElementById('cfg-pin').value.trim();
    const updates = { gasUrl, apiToken };
    if (rawPin) updates.pinHash = await hashPin(rawPin);
    saveStoredConfig(updates);

    if (!gasUrl || !apiToken) {
      showToast('已儲存設定，請填入 URL 同 Token 先可測試 Live 連線', 'error');
      return;
    }
    try {
      showToast('正在測試 Apps Script 連線...');
      await LedgerApi.testConnection(gasUrl, apiToken);
      saveStoredConfig({ mode: 'live' });
      await loadInitialData();
      showToast('Live 連線成功！已載入 Google Sheets 帳本');
    } catch (err) {
      showToast(`連線失敗：${err.message}`, 'error');
    }
  });

  document.getElementById('btn-switch-demo').addEventListener('click', async () => {
    const rawPin = document.getElementById('cfg-pin').value.trim();
    const updates = { mode: 'demo' };
    if (rawPin) updates.pinHash = await hashPin(rawPin);
    saveStoredConfig(updates);
    await loadInitialData();
    showToast('已切換至 Demo 預覽模式');
  });

  document.getElementById('btn-reset-demo').addEventListener('click', () => {
    openConfirmModal({
      title: '重設 Demo 示範資料',
      message: '這會清除你目前在 Demo 模式新增、修改或刪除的所有本機資料，並還原為預設示範帳本。',
      confirmLabel: '確認重設',
      onConfirm: async () => {
        const fresh = resetDemoState();
        state.transactions = fresh.transactions;
        state.rules = fresh.rules;
        state.budgets = fresh.budgets;
        state.recurring = fresh.recurring;
        state.notifications = fresh.notifications || getDefaultNotificationSettings();
        updateTopbarChrome();
        renderSettings(root);
        showToast('Demo 示範資料已重設');
      }
    });
  });

  const clearPinBtn = document.getElementById('btn-clear-pin');
  if (clearPinBtn) {
    clearPinBtn.addEventListener('click', () => {
      openConfirmModal({
        title: '清除 PIN 碼鎖定',
        message: '清除後開啟 Auto Ledger 將不再需要輸入解鎖 PIN 碼。',
        confirmLabel: '確認清除',
        onConfirm: async () => {
          saveStoredConfig({ pinHash: '' });
          renderSettings(root);
          showToast('已清除 PIN 碼鎖定');
        }
      });
    });
  }

  // Telegram Notification Settings
  document.querySelectorAll('[data-tg-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tgScope = btn.dataset.tgScope;
      document.querySelectorAll('[data-tg-scope]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.getElementById('btn-save-tg').addEventListener('click', async () => {
    const saveBtn = document.getElementById('btn-save-tg');
    const payload = {
      enabled: document.getElementById('tg-enabled').checked,
      scope: tgScope,
      skipTransfers: document.getElementById('tg-skip-transfers').checked,
      budgetAlertEnabled: document.getElementById('tg-budget-alert').checked,
      botToken: document.getElementById('tg-bot-token').value.trim(),
      chatId: document.getElementById('tg-chat-id').value.trim()
    };

    if ((payload.enabled || payload.budgetAlertEnabled) && !notif.configured && (!payload.botToken || !payload.chatId)) {
      showToast('請先填入 Telegram Bot Token 同 Chat ID', 'error');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';
    try {
      const res = await LedgerApi.saveNotificationSettings(payload);
      if (res && res.notifications) state.notifications = res.notifications;
      renderSettings(root);
      showToast('已儲存 iPhone Telegram 通知設定');
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = '儲存通知設定';
      showToast(err.message || '儲存通知設定失敗', 'error');
    }
  });

  document.getElementById('btn-test-tg').addEventListener('click', async () => {
    const testBtn = document.getElementById('btn-test-tg');
    const botToken = document.getElementById('tg-bot-token').value.trim();
    const chatId = document.getElementById('tg-chat-id').value.trim();
    if (state.mode === 'live' && !notif.configured && (!botToken || !chatId)) {
      showToast('請先輸入 Bot Token 同 Chat ID 再測試', 'error');
      return;
    }
    testBtn.disabled = true;
    testBtn.textContent = '發送中...';
    try {
      const res = await LedgerApi.testTelegramNotification({ botToken, chatId });
      showToast((res && res.message) || '測試通知已發送至 Telegram！');
    } catch (err) {
      showToast(err.message || '發送測試通知失敗', 'error');
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = '發送測試通知';
    }
  });

  const clearTgBtn = document.getElementById('btn-clear-tg');
  if (clearTgBtn) {
    clearTgBtn.addEventListener('click', () => {
      openConfirmModal({
        title: '清除 Telegram 通知憑證',
        message: '清除後會從後端移除已儲存的 Bot Token 同 Chat ID，並自動關閉通知開關。',
        confirmLabel: '確認清除',
        onConfirm: async () => {
          const res = await LedgerApi.saveNotificationSettings({ clearCredentials: true });
          if (res && res.notifications) state.notifications = res.notifications;
          renderSettings(root);
          showToast('已清除 Telegram 通知憑證');
        }
      });
    });
  }

  // Save budgets
  document.getElementById('btn-save-budgets').addEventListener('click', async () => {
    const inputs = document.querySelectorAll('.budget-input');
    const nextBudgets = Array.from(inputs).map((inp) => ({
      category: inp.dataset.budgetCat,
      monthly_limit_hkd: Math.max(0, Number(inp.value) || 0),
      alert_threshold_pct: 80
    }));
    state.budgets = await LedgerApi.saveBudgets(nextBudgets);
    showToast('已儲存月度預算設定');
  });

  // Delete rule
  document.querySelectorAll('[data-del-rule]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.delRule;
      const rule = state.rules.find((r) => (r.id || r.pattern) === key);
      openConfirmModal({
        title: '刪除商戶自動分類規則',
        message: '刪除後系統將不再自動套用此關鍵字規則，需由 AI 重新判斷。',
        detailsHtml: rule
          ? `
            <div class="confirm-summary-row"><span class="confirm-summary-label">關鍵字</span><span class="confirm-summary-val">${escapeHtml(rule.pattern)}</span></div>
            <div class="confirm-summary-row"><span class="confirm-summary-label">類型 / 分類</span><span class="confirm-summary-val">${escapeHtml(rule.type || 'expense')} · ${escapeHtml(rule.category || '其他')}</span></div>
          `
          : '',
        confirmLabel: '確認刪除',
        onConfirm: async () => {
          state.rules = await LedgerApi.deleteRule(key);
          showToast('已刪除商戶規則');
          renderSettings(root);
        }
      });
    });
  });
}

/* ==================== Modals ==================== */
let isConfirmBusy = false;

function openModal(html) {
  const backdrop = document.getElementById('modal-backdrop');
  const panel = document.getElementById('modal-panel');
  panel.innerHTML = html;
  backdrop.classList.add('open');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.remove('open');
}

function closeConfirmModal() {
  if (isConfirmBusy) return;
  document.getElementById('confirm-backdrop').classList.remove('open');
}

function openConfirmModal({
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

function openEditModal(tx) {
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

    <div class="seg-tabs" style="grid-template-columns: repeat(4, 1fr); margin-bottom:14px;">
      <button class="seg-tab ${selectedType === 'expense' ? 'active' : ''}" data-edit-type="expense" type="button">支出</button>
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
      <div class="field-label" style="margin-bottom:8px;">快速選擇分類</div>
      <div class="chip-row" id="edit-cat-chips">
        ${CATEGORIES.map((c) => `<button class="chip ${selectedCat === c.id ? 'active' : ''}" data-pick-cat="${c.id}" type="button">${c.label}</button>`).join('')}
      </div>
      <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text-secondary);margin-top:10px;cursor:pointer;">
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
      if (selectedType === 'income') selectedCat = '收入';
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
        category: selectedType === 'transfer' ? '內部轉帳' : selectedType === 'income' ? '收入' : selectedCat,
        note: cleanedNote
      };
      const learnRule = document.getElementById('edit-learn-rule').checked;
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

function openQuickAddModal() {
  let txType = 'expense';
  let selectedCat = '餐飲';
  let selectedCurrency = 'HKD';
  const today = formatHktDate(new Date());

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">3 秒快速補記</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div class="seg-tabs" style="margin-bottom:14px;">
      <button class="seg-tab active" data-add-type="expense" type="button">支出</button>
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
        <input id="add-merchant" class="input" placeholder="例如：現金茶餐廳、日本藥妝" />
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
    try {
      const created = await LedgerApi.addTransaction({
        type: txType,
        amount_orig: amountOrig,
        currency: selectedCurrency,
        merchant: document.getElementById('add-merchant').value.trim() || (txType === 'income' ? '收入入帳' : '手動記帳'),
        category: txType === 'income' ? '收入' : txType === 'transfer' ? '內部轉帳' : selectedCat,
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

function openRecurringModal(existingRec = null) {
  const isEdit = Boolean(existingRec);
  let selectedCurrency = String((existingRec && existingRec.currency) || 'HKD').toUpperCase();
  const initialActive = existingRec
    ? (existingRec.active !== false && String(existingRec.active).toLowerCase() !== 'false')
    : true;
  const initialCat = (existingRec && existingRec.category) || '訂閱服務';

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${isEdit ? '編輯每月固定支出' : '新增每月固定支出'}</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>
    <div class="form-grid" style="margin-bottom:12px;">
      <div class="form-field full">
        <label class="field-label" for="rec-name">項目名稱</label>
        <input id="rec-name" class="input" placeholder="例如：Spotify、ChatGPT Plus、電話費" value="${escapeHtml(existingRec ? existingRec.name : '')}" />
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
      <div class="form-field">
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
      category: document.getElementById('rec-cat').value,
      type: (existingRec && existingRec.type) || 'expense',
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
      showToast(isEdit ? '已更新固定支出項目' : '已新增固定支出項目');
    } catch (err) {
      showToast(err.message || '儲存失敗', 'error');
    }
  });
}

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
    updateTopbarChrome();
    renderCurrentView();
    if (data.offlineFallback) {
      showToast(`離線中，顯示本機快取資料 (${data.error})`, 'error');
    }
  } catch (err) {
    showToast(`載入失敗：${err.message}`, 'error');
  }
}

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
