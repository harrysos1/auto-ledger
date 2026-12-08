import {
  CATEGORIES,
  CURRENCIES,
  PAYMENT_SOURCES,
  formatHKD,
  getCategoryMeta,
  getSourceMeta,
  renderCategoryIcon
} from './config.js';
import {
  calculateNetShare,
  computeMonthlyStats,
  convertToHkd,
  generateLocalInsights
} from './parser-core.js';
import {
  LedgerApi,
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

function currentYearMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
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
  liveInsights: null,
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
    end: new Date().toISOString().slice(0, 10),
    category: 'all',
    includeTransfers: false
  }
};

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
                  const timeStr = t.timestamp && t.timestamp.length >= 16 ? t.timestamp.slice(11, 16) : '';

                  let amtStr = `-${formatHKD(net)}`;
                  let amtClass = '';
                  if (t.type === 'income') {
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
                  <div class="tx-row ${t.status === 'needs_review' ? 'needs-review' : ''}" data-tx-id="${escapeHtml(t.id)}">
                    <div class="tx-left">
                      <div class="tx-icon" style="background:${catMeta.bg};color:${catMeta.color};">
                        ${renderCategoryIcon(t.category, 18)}
                      </div>
                      <div class="tx-info">
                        <div class="tx-merchant">
                          <span>${escapeHtml(t.merchant)}</span>
                          ${t.status === 'needs_review' ? '<span class="tag review">待核對</span>' : ''}
                          ${isSplit ? '<span class="tag aa">AA 拆帳</span>' : ''}
                          ${t.type === 'transfer' ? '<span class="tag transfer">內部轉帳</span>' : ''}
                        </div>
                        <div class="tx-meta">
                          <span>${escapeHtml(t.category)}</span>
                          <span>·</span>
                          <span>${escapeHtml(srcMeta.label)}</span>
                          ${timeStr ? `<span>· ${timeStr}</span>` : ''}
                          ${isFx ? `<span class="tag fx">${t.currency} ${Number(t.amount_orig).toLocaleString()}</span>` : ''}
                        </div>
                      </div>
                    </div>
                    <div class="tx-right">
                      <div class="tx-amount num ${amtClass}">${amtStr}</div>
                      ${
                        isSplit
                          ? `<div class="tx-sub-amount num"><span class="strike">${formatHKD(t.amount_hkd, { decimals: 0 })}</span>實付</div>`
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
        <button class="chip" id="chip-reset-filters" type="button">重設篩選</button>
      </div>
    </div>
    ${listHtml}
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
  document.getElementById('chip-reset-filters').addEventListener('click', () => {
    state.filters = { search: '', category: 'all', source: 'all', onlyReview: false, onlySplit: false, showTransfers: true };
    renderLedger(root);
  });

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
  document.querySelectorAll('[data-tx-id]').forEach((row) => {
    row.addEventListener('click', () => {
      const tx = state.transactions.find((t) => t.id === row.dataset.txId);
      if (tx) openEditModal(tx);
    });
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
    .filter((r) => r.active !== false)
    .reduce((acc, r) => acc + (Number(r.amount) || 0), 0);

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
            <span class="card-subtitle">每月固定 ${formatHKD(activeRecurringTotal, { decimals: 0 })} · 每年約 ${formatHKD(activeRecurringTotal * 12, { decimals: 0 })}</span>
          </div>
          <button id="btn-add-recurring" class="btn btn-sm btn-primary" type="button">+ 新增訂閱</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${state.recurring
            .map(
              (r) => `
            <div class="recurring-row">
              <div>
                <div style="font-weight:600;font-size:13.5px;">${escapeHtml(r.name)}</div>
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;">每月 ${r.day_of_month} 號 · ${escapeHtml(r.category)} · ${escapeHtml(r.payment_method)}</div>
              </div>
              <div style="display:flex;align-items:center;gap:10px;">
                <span class="num" style="font-weight:700;">${formatHKD(r.amount)}</span>
                <button class="btn btn-sm btn-danger" data-del-rec="${escapeHtml(r.id)}" type="button">移除</button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  renderSixMonthChart(document.getElementById('chart-six-month'), sixMonths);
  renderPaymentMethodChart(document.getElementById('chart-payment-methods'), stats.paymentMethodBreakdown);

  document.getElementById('btn-add-recurring').addEventListener('click', openAddRecurringModal);
  document.querySelectorAll('[data-del-rec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetRec = state.recurring.find((r) => r.id === btn.dataset.delRec);
      if (!targetRec) return;
      openConfirmModal({
        title: '移除固定支出項目',
        message: '移除後每月將不再自動入帳此項目，已入帳的歷史紀錄不會受影響。',
        detailsHtml: `
          <div class="confirm-summary-row"><span class="confirm-summary-label">項目</span><span class="confirm-summary-val">${escapeHtml(targetRec.name)}</span></div>
          <div class="confirm-summary-row"><span class="confirm-summary-label">扣款日</span><span class="confirm-summary-val">每月 ${escapeHtml(targetRec.day_of_month)} 號</span></div>
          <div class="confirm-summary-row"><span class="confirm-summary-label">金額</span><span class="confirm-summary-val num">${formatHKD(targetRec.amount)}</span></div>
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
  const gross = Number(tx.amount_hkd) || 0;
  let recovered = Number(tx.recovered_hkd) || 0;

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">編輯帳目 · AA 拆帳</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>

    <div class="seg-tabs" style="grid-template-columns: repeat(4, 1fr); margin-bottom:14px;">
      <button class="seg-tab ${selectedType === 'expense' ? 'active' : ''}" data-edit-type="expense" type="button">支出</button>
      <button class="seg-tab ${selectedType === 'transfer' ? 'active' : ''}" data-edit-type="transfer" type="button">轉帳</button>
      <button class="seg-tab ${selectedType === 'income' ? 'active' : ''}" data-edit-type="income" type="button">收入</button>
      <button class="seg-tab ${selectedType === 'refund' ? 'active' : ''}" data-edit-type="refund" type="button">退款</button>
    </div>

    <div class="form-grid" style="margin-bottom:14px;">
      <div class="form-field">
        <label class="field-label">商戶名稱</label>
        <input id="edit-merchant" class="input" value="${escapeHtml(tx.merchant)}" />
      </div>
      <div class="form-field">
        <label class="field-label">帳單總額 (HKD)</label>
        <input id="edit-amount" class="input num" type="number" step="0.01" value="${gross}" />
      </div>
    </div>

    <div style="margin-bottom:14px;">
      <div class="field-label" style="margin-bottom:8px;">快速選擇分類</div>
      <div class="chip-row" id="edit-cat-chips">
        ${CATEGORIES.map((c) => `<button class="chip ${selectedCat === c.id ? 'active' : ''}" data-pick-cat="${c.id}" type="button">${c.label}</button>`).join('')}
      </div>
      <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text-secondary);margin-top:10px;cursor:pointer;">
        <input id="edit-learn-rule" type="checkbox" checked />
        記住此商戶分類規則（下次自動套用）
      </label>
    </div>

    <div class="aa-box" style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <span style="font-size:12.5px;font-weight:700;color:#C7D2FE;">AA 夾錢 / 代付拆帳</span>
        <span id="aa-net-preview" class="num" style="font-size:13px;font-weight:700;color:#34D399;">個人實付：${formatHKD(calculateNetShare(gross, recovered))}</span>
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
          ${tx.date ? `<span>· ${escapeHtml(tx.date)}${tx.timestamp && tx.timestamp.length >= 16 ? ` ${escapeHtml(tx.timestamp.slice(11, 16))}` : ''}</span>` : ''}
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

  const updatePreview = () => {
    const g = Number(document.getElementById('edit-amount').value) || 0;
    const r = Number(document.getElementById('edit-recovered').value) || 0;
    document.getElementById('aa-net-preview').textContent = `個人實付：${formatHKD(calculateNetShare(g, r))}`;
  };

  document.getElementById('edit-amount').addEventListener('input', updatePreview);
  document.getElementById('edit-recovered').addEventListener('input', updatePreview);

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
      const g = Number(document.getElementById('edit-amount').value) || 0;
      const myPart = Math.round((g / div) * 100) / 100;
      const rec = Math.round((g - myPart) * 100) / 100;
      document.getElementById('edit-recovered').value = rec;
      updatePreview();
    });
  });

  document.getElementById('btn-save-tx').addEventListener('click', async () => {
    try {
      const updates = {
        type: selectedType,
        merchant: document.getElementById('edit-merchant').value.trim() || tx.merchant,
        amount_hkd: Number(document.getElementById('edit-amount').value) || 0,
        recovered_hkd: Number(document.getElementById('edit-recovered').value) || 0,
        category: selectedType === 'transfer' ? '內部轉帳' : selectedType === 'income' ? '收入' : selectedCat,
        note: document.getElementById('edit-note').value.trim()
      };
      const learnRule = document.getElementById('edit-learn-rule').checked;
      const res = await LedgerApi.updateTransaction(tx.id, updates, learnRule);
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
  const today = new Date().toISOString().slice(0, 10);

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

    <div class="form-grid" style="margin-bottom:14px;">
      <div class="form-field">
        <label class="field-label">金額</label>
        <input id="add-amount" class="input num" type="number" step="0.01" placeholder="0.00" autofocus style="font-size:20px;font-weight:700;" />
      </div>
      <div class="form-field">
        <label class="field-label">幣別</label>
        <select id="add-currency" class="input">
          ${Object.keys(CURRENCIES).map((c) => `<option value="${c}" ${c === 'HKD' ? 'selected' : ''}>${c}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label class="field-label">商戶 / 項目</label>
        <input id="add-merchant" class="input" placeholder="例如：現金茶餐廳、公司出糧" />
      </div>
      <div class="form-field">
        <label class="field-label">付款方式</label>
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
        <label class="field-label">日期</label>
        <input id="add-date" class="input" type="date" value="${today}" />
      </div>
      <div class="form-field">
        <label class="field-label">已收 AA 款項 (HKD，選填)</label>
        <input id="add-recovered" class="input num" type="number" min="0" step="0.01" value="0" />
      </div>
    </div>

    <div id="add-cat-section" style="margin-bottom:14px;">
      <div class="field-label" style="margin-bottom:8px;">分類</div>
      <div class="chip-row">
        ${CATEGORIES.map((c) => `<button class="chip ${selectedCat === c.id ? 'active' : ''}" data-add-cat="${c.id}" type="button">${c.label}</button>`).join('')}
      </div>
    </div>

    <div class="form-field full" style="margin-bottom:16px;">
      <label class="field-label">備註（選填）</label>
      <input id="add-note" class="input" placeholder="備註..." />
    </div>

    <div id="add-fx-preview" style="font-size:12px;color:var(--text-muted);margin-bottom:12px;"></div>

    <button id="btn-submit-add" class="btn btn-primary" style="width:100%;" type="button">寫入帳本</button>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);

  const updateFxHint = () => {
    const amt = Number(document.getElementById('add-amount').value) || 0;
    const cur = document.getElementById('add-currency').value;
    const hint = document.getElementById('add-fx-preview');
    if (cur !== 'HKD' && amt > 0) {
      const { amount_hkd, fx_rate } = convertToHkd(amt, cur);
      hint.textContent = `約折合 ${formatHKD(amount_hkd)}（參考匯率 ${fx_rate}）`;
    } else {
      hint.textContent = '';
    }
  };

  document.getElementById('add-amount').addEventListener('input', updateFxHint);
  document.getElementById('add-currency').addEventListener('change', updateFxHint);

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
    const nowTime = new Date().toTimeString().slice(0, 8);
    try {
      const created = await LedgerApi.addTransaction({
        type: txType,
        amount_orig: amountOrig,
        currency: document.getElementById('add-currency').value,
        merchant: document.getElementById('add-merchant').value.trim() || (txType === 'income' ? '收入入帳' : '手動記帳'),
        category: txType === 'income' ? '收入' : txType === 'transfer' ? '內部轉帳' : selectedCat,
        payment_method: document.getElementById('add-method').value,
        recovered_hkd: Number(document.getElementById('add-recovered').value) || 0,
        date: dateVal,
        timestamp: `${dateVal}T${nowTime}+08:00`,
        source: 'manual',
        note: document.getElementById('add-note').value.trim()
      });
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

function openAddRecurringModal() {
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">新增每月固定支出</h3>
      <button id="modal-close" class="icon-btn" type="button">✕</button>
    </div>
    <div class="form-grid" style="margin-bottom:16px;">
      <div class="form-field full">
        <label class="field-label">項目名稱</label>
        <input id="rec-name" class="input" placeholder="例如：Spotify、電話費" />
      </div>
      <div class="form-field">
        <label class="field-label">每月扣款日 (1-31)</label>
        <input id="rec-day" class="input num" type="number" min="1" max="31" value="1" />
      </div>
      <div class="form-field">
        <label class="field-label">金額 (HKD)</label>
        <input id="rec-amt" class="input num" type="number" step="0.01" placeholder="88" />
      </div>
      <div class="form-field">
        <label class="field-label">分類</label>
        <select id="rec-cat" class="input">
          ${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === '訂閱服務' ? 'selected' : ''}>${c.label}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label class="field-label">付款方式</label>
        <input id="rec-method" class="input" value="HSBC 信用卡" />
      </div>
    </div>
    <button id="btn-save-rec" class="btn btn-primary" style="width:100%;" type="button">加入固定排程</button>
  `);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('btn-save-rec').addEventListener('click', async () => {
    const name = document.getElementById('rec-name').value.trim();
    const amount = Number(document.getElementById('rec-amt').value);
    if (!name || !amount) {
      showToast('請填寫項目名稱與金額', 'error');
      return;
    }
    const next = [
      ...state.recurring,
      {
        id: `rec_${Date.now()}`,
        name,
        day_of_month: Math.min(31, Math.max(1, Number(document.getElementById('rec-day').value) || 1)),
        amount,
        currency: 'HKD',
        category: document.getElementById('rec-cat').value,
        type: 'expense',
        payment_method: document.getElementById('rec-method').value.trim() || 'HSBC 信用卡',
        active: true
      }
    ];
    state.recurring = await LedgerApi.saveRecurring(next);
    closeModal();
    renderCurrentView();
    showToast('已新增固定支出項目');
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
    updateTopbarChrome();
    renderCurrentView();
    if (data.offlineFallback) {
      showToast(`離線中，顯示本機快取資料 (${data.error})`, 'error');
    }
  } catch (err) {
    showToast(`載入失敗：${err.message}`, 'error');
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
    updateTopbarChrome();
    renderCurrentView();
  });

  document.getElementById('btn-next-month').addEventListener('click', () => {
    state.yearMonth = shiftMonth(state.yearMonth, 1);
    updateTopbarChrome();
    renderCurrentView();
  });

  document.getElementById('btn-mode-pill').addEventListener('click', () => setView('settings'));
  document.getElementById('btn-quick-add-top').addEventListener('click', openQuickAddModal);
  document.getElementById('fab-add').addEventListener('click', openQuickAddModal);

  document.getElementById('btn-sync-sidebar').addEventListener('click', async () => {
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
    }
  });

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
