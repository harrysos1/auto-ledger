import { formatCurrencyAmount, formatHKD, formatHktDate, getActiveCategories, getCategoryMeta, getCurrentHktYearMonth, getPaymentMethodColor, getSourceMeta } from '../config.js';
import {
  computeAccountCycles,
  computeBalanceSheet,
  computeLoanInstallmentSplit,
  computeNetWorthSeries,
  computePeriodAnalytics,
  computeRangeStats,
  computeRecurringSchedule,
  computeSplitSummary,
  computeMerchantInsights,
  computeMonthCloseChecklist,
  computeTripRollups,
  convertToHkd,
  detectRecurringCandidates,
  detectSubscriptionPriceChanges,
  findUnconfiguredCardPaymentMethods,
  generateStatementCycles,
  resolveAnalyticsPeriod
} from '../parser-core.js';
import { exportCsv, exportExcel } from '../exporter.js';
import { LedgerApi } from '../api.js';
import { destroyAllCharts, renderAssetAllocationDonut, renderCategoryTrendChart, renderNetWorthChart, renderPaymentMethodChart, renderSixMonthChart } from '../charts.js';
import { ensureHistoryLoaded, escapeHtml, renderCurrentView, setView, showToast, state } from '../state.js';
import { openConfirmModal, openInputModal, openRecurringModal } from '../components/modals.js';
import { openAccountModal, openBalanceSheetSettingsModal, openLoanProfileModal, openNetWorthModal, openRecordLoanPaymentModal, openSettleSplitModal } from '../components/m3-modals.js';
import { bindCollapsibles, collapsibleBodyId, collapsibleSection, collapsibleToggleHtml, enhanceCollapsibleCards, isCollapsibleOpen, openCollapsible } from '../collapsible.js';

export function renderAnalytics(root) {
  const todayStr = formatHktDate();
  const anchorYm = state.yearMonth || getCurrentHktYearMonth();
  const activeTab = ['charts', 'wealth', 'bills', 'ledgers'].includes(state.analyticsSubTab) ? state.analyticsSubTab : 'charts';

  const accounts = state.accounts || [];
  const periodSpec = state.analyticsPeriod || { preset: 'month' };
  const period = resolveAnalyticsPeriod(periodSpec.preset || 'month', anchorYm, periodSpec, todayStr);
  const analytics = computePeriodAnalytics(state.transactions, state.budgets, period, state.taxReserve, accounts);
  const stats = analytics.stats;
  const periodMonthsSeries = analytics.monthlySeries;
  const categoryTrend = analytics.categoryTrend;
  const recSchedule = computeRecurringSchedule(state.recurring, state.fxRates, todayStr, 14);

  const merchantCategory = String(state.merchantInsightsCategory || 'all');
  const merchantSort = ['count', 'total', 'average'].includes(state.merchantInsightsSort)
    ? state.merchantInsightsSort
    : 'count';
  const merchantInsights = computeMerchantInsights(state.transactions, period, {
    category: merchantCategory,
    sortBy: merchantSort,
    accounts
  });
  const payMode = state.paymentChartMode === 'source' ? 'source' : 'method';
  const activePayBreakdown = payMode === 'source' ? stats.sourceBreakdown : stats.paymentMethodBreakdown;
  const renderPayChipsHtml = (items, mode) => {
    if (!items || !items.length) return '';
    return items.map((p, idx) => {
      const isSource = mode === 'source';
      const label = isSource ? (p.label || getSourceMeta(p.source).label) : (p.method || p.label || '其他');
      const color = isSource ? getSourceMeta(p.source).color : (p.accountColor || getPaymentMethodColor(label, idx));
      const cntText = p.txCount ? ` · ${p.txCount} 筆` : '';
      return `<button class="payment-breakdown-chip" type="button" data-pay-chip-idx="${idx}" title="跳至明細篩選「${escapeHtml(label)}」">
        <span class="payment-chip-dot" style="background:${escapeHtml(color)};"></span>
        <span class="payment-chip-label">${escapeHtml(label)}${p.cardLast4 && label.indexOf(p.cardLast4) === -1 ? ` <small class="num">*${escapeHtml(p.cardLast4)}</small>` : ''}</span>
        <strong class="num">${formatHKD(p.amount, { decimals: 0 })}</strong>
        <small class="num">${p.pct}%${cntText}</small>
      </button>`;
    }).join('');
  };
  const cycleRefDate =
    !state.yearMonth || state.yearMonth === getCurrentHktYearMonth()
      ? todayStr
      : `${state.yearMonth}-15`;
  const accountCycles = computeAccountCycles(state.transactions, accounts, cycleRefDate);
  const splitSummary = computeSplitSummary(state.transactions);
  const trips = computeTripRollups(state.transactions);
  const accTypeLabels = { credit_card: '信用卡', wallet: '電子錢包', cash: '現金 / 銀行' };
  const statementCycles = generateStatementCycles(accounts, state.statements || [], state.transactions, todayStr);
  const monthClose = computeMonthCloseChecklist({
    transactions: state.transactions,
    statements: state.statements || [],
    accounts,
    recurring: state.recurring,
    budgets: state.budgets,
    yearMonth: anchorYm,
    referenceDate: todayStr,
    lastBackupAt: state.lastBackupAt,
    manualChecks: state.monthCloseChecks || {}
  });
  const transferOptions = state.transactions.filter((t) => t.type === 'transfer' && !t.deleted_at).slice(0, 80);
  const statementStatusLabels = { open: '未截數', ready_to_reconcile: '待對帳', reconciled: '已對帳', paid: '已還款', overdue: '已逾期', ignored: '已忽略' };

  const trendTitle =
    period.preset === 'ytd'
      ? `近 ${periodMonthsSeries.length} 個月收支與投資趨勢`
      : period.preset === '3m'
        ? '近 3 個月收支趨勢'
        : period.preset === 'custom'
          ? '區間逐月收支趨勢'
          : '近 6 個月收支趨勢';

  const savingsColor =
    stats.savingsRate >= 25
      ? 'var(--text-emerald)'
      : stats.savingsRate >= 0
        ? 'var(--text-amber)'
        : 'var(--text-rose)';

  const statementIsUrgent = (st) => {
    if (!st || st.status === 'paid' || st.status === 'ignored') return false;
    if (st.status === 'overdue' || st.status === 'ready_to_reconcile') return true;
    if (!st.due_date) return false;
    const days = Math.ceil((new Date(`${st.due_date}T00:00:00+08:00`) - new Date(`${todayStr}T00:00:00+08:00`)) / 86400000);
    return days <= 3;
  };
  const urgentStatementCount = statementCycles.filter(statementIsUrgent).length;
  const statementRecordedTotal = statementCycles.reduce((sum, st) => sum + (Number(st.recorded_total_hkd) || 0), 0);
  const statementDifferenceCount = statementCycles.filter((st) => st.difference_hkd !== null && st.difference_hkd !== undefined && Math.abs(st.difference_hkd) > 0.01).length;
  const monthCloseRemaining = monthClose.items.filter((item) => !item.done);
  const balanceSheet = computeBalanceSheet({
    snapshots: state.netWorthSnapshots || [],
    config: state.balanceSheetConfig,
    ibkrPortfolio: state.ibkrPortfolio,
    transactions: state.transactions,
    statements: state.statements || [],
    accounts,
    fxRates: state.fxRates,
    referenceDate: todayStr
  });
  const nwMomBadge = balanceSheet.momDeltaHkd !== null
    ? `<span class="mom-badge ${balanceSheet.momDeltaHkd >= 0 ? 'down' : 'up'}">${balanceSheet.momDeltaHkd >= 0 ? '▲' : '▼'} 較上月 ${formatHKD(balanceSheet.momDeltaHkd, { signed: true, decimals: 0 })}${balanceSheet.momDeltaPct !== null ? ` (${balanceSheet.momDeltaPct >= 0 ? '+' : ''}${balanceSheet.momDeltaPct}%)` : ''}</span>`
    : '<span class="mom-badge neutral">暫無上月淨值對比</span>';
  const recurringCandidates = detectRecurringCandidates(state.transactions, state.recurring, { limit: 6 });
  const priceChanges = detectSubscriptionPriceChanges(state.transactions, state.recurring, { limit: 6 });
  const unconfiguredCards = findUnconfiguredCardPaymentMethods(state.transactions, accounts);

  const subnavHtml = `
    <nav class="view-subnav analytics-subnav" role="tablist" aria-label="分析與帳務分頁">
      <button type="button" role="tab" aria-selected="${activeTab === 'charts'}" class="view-subnav-btn ${activeTab === 'charts' ? 'active' : ''}" data-analytics-tab="charts">趨勢圖表</button>
      <button type="button" role="tab" aria-selected="${activeTab === 'wealth'}" class="view-subnav-btn ${activeTab === 'wealth' ? 'active' : ''}" data-analytics-tab="wealth">
        <span>資產負債</span>
        ${state.ibkrPortfolio ? '<span class="subnav-dot subnav-dot-emerald" aria-label="IBKR 已連動"></span>' : ''}
      </button>
      <button type="button" role="tab" aria-selected="${activeTab === 'bills'}" class="view-subnav-btn ${activeTab === 'bills' ? 'active' : ''}" data-analytics-tab="bills">
        <span>帳單與月結</span>
        ${urgentStatementCount > 0 || monthCloseRemaining.length > 0 ? '<span class="subnav-dot" aria-label="有待處理項目"></span>' : ''}
      </button>
      <button type="button" role="tab" aria-selected="${activeTab === 'ledgers'}" class="view-subnav-btn ${activeTab === 'ledgers' ? 'active' : ''}" data-analytics-tab="ledgers">
        <span>AA 與行程</span>
        ${splitSummary.totalPending > 0 ? '<span class="subnav-dot" aria-label="有待收 AA"></span>' : ''}
      </button>
    </nav>
  `;

  const merchantSummary = merchantInsights.summary;
  const merchantCategoryOptions = [];
  const seenMerchantCategories = new Set();
  [
    ...getActiveCategories().map((cat) => cat.label || cat.id),
    ...(merchantInsights.availableCategories || []),
    ...(merchantCategory !== 'all' ? [merchantCategory] : [])
  ].forEach((cat) => {
    const clean = String(cat || '').trim();
    if (!clean || seenMerchantCategories.has(clean)) return;
    seenMerchantCategories.add(clean);
    merchantCategoryOptions.push(clean);
  });
  const merchantPeriodTabs = [
    ['month', '本月'],
    ['3m', '近3個月'],
    ['6m', '近6個月'],
    ['ytd', '本年 YTD'],
    ['custom', '自訂']
  ];
  const merchantSortTabs = [
    ['count', '次數最高'],
    ['total', '金額最高'],
    ['average', '平均最高']
  ];
  const merchantMetric = (merchant) => merchantSort === 'total'
    ? merchant.totalNet
    : merchantSort === 'average'
      ? merchant.averageNet
      : merchant.count;
  const merchantMetricMax = Math.max(1, ...merchantInsights.merchants.map((merchant) => Math.abs(merchantMetric(merchant))));
  const visibleMerchants = state.merchantInsightsShowAll
    ? merchantInsights.merchants
    : merchantInsights.merchants.slice(0, 10);
  const formatSignedCount = (value) => `${value > 0 ? '+' : ''}${value} 次`;
  const formatDelta = (merchant) => {
    if (!merchant.previousCount && !merchant.previousTotal) return '上期未有紀錄';
    const pct = merchant.deltaTotalPct === null ? '' : `（${merchant.deltaTotalPct > 0 ? '+' : ''}${merchant.deltaTotalPct}%）`;
    return `vs 上期 ${formatSignedCount(merchant.deltaCount)} · ${formatHKD(merchant.deltaTotal, { signed: true, decimals: 0 })}${pct}`;
  };
  const compactHkd = (value) => {
    const amount = Number(value) || 0;
    const abs = Math.abs(amount);
    if (abs >= 10000) return `${amount < 0 ? '-' : ''}${(abs / 10000).toFixed(abs >= 100000 ? 0 : 1)}萬`;
    if (abs >= 1000) return `${amount < 0 ? '-' : ''}${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
    return `${Math.round(amount)}`;
  };
  const merchantInsightHtml = merchantSummary.topByCount
    ? `最常去係 <span class="merchant-private-name">${escapeHtml(merchantSummary.topByCount.merchant)}</span>：<span class="num">${merchantSummary.topByCount.count} 次</span>、個人淨支出 <span class="num">${formatHKD(merchantSummary.topByCount.totalNet, { decimals: 0 })}</span>（佔 <span class="num">${merchantSummary.topByCount.sharePct}%</span>），平均每次 <span class="num">${formatHKD(merchantSummary.topByCount.averageNet, { decimals: 0 })}</span>。Top 3 商戶佔 <span class="num">${merchantSummary.top3ConcentrationPct}%</span> 金額，重複光顧佔 <span class="num">${merchantSummary.repeatVisitSharePct}%</span> 次數。`
    : '所選類別同期間暫無商戶消費；可以轉類別或拉長期間再睇習慣。';
  const merchantDetailHtml = (merchant) => {
    const monthlyMax = Math.max(1, ...merchant.monthlySeries.map((month) => Math.abs(month.totalNet)));
    return `
      <div class="merchant-insight-detail" id="merchant-detail-${escapeHtml(merchant.key)}">
        <div class="merchant-detail-grid">
          <section class="merchant-detail-section">
            <h4>逐月走勢</h4>
            <div class="merchant-month-bars" aria-label="${escapeHtml(merchant.merchant)}逐月個人淨支出">
              ${merchant.monthlySeries.map((month) => {
                const height = Math.max(4, Math.round((Math.abs(month.totalNet) / monthlyMax) * 100));
                return `
                  <div class="merchant-month" title="${escapeHtml(month.yearMonth)}：${month.count} 次，${escapeHtml(formatHKD(month.totalNet))}">
                    <span class="merchant-month-value num">${escapeHtml(compactHkd(month.totalNet))}</span>
                    <span class="merchant-month-track"><span class="merchant-month-bar ${month.totalNet < 0 ? 'is-negative' : ''}" style="height:${height}%"></span></span>
                    <span class="merchant-month-label">${escapeHtml(month.yearMonth.slice(5))}月</span>
                    <span class="merchant-month-count num">${month.count}次</span>
                  </div>
                `;
              }).join('')}
            </div>
          </section>
          <section class="merchant-detail-section">
            <h4>金額組成</h4>
            <div class="merchant-breakdown-list num">
              <div><span>個人淨支出</span><strong>${formatHKD(merchant.totalNet)}</strong></div>
              <div><span>帳單總額</span><span>${formatHKD(merchant.grossTotal)}</span></div>
              ${merchant.recoveredTotal > 0 ? `<div><span>AA 已收回</span><span>−${formatHKD(merchant.recoveredTotal)}</span></div>` : ''}
              ${merchant.refundTotal > 0 ? `<div><span>退款扣減</span><span>−${formatHKD(merchant.refundTotal)}</span></div>` : ''}
              <div><span>首次／最近</span><span>${escapeHtml(merchant.firstDate || '—')}／${escapeHtml(merchant.lastDate || '—')}</span></div>
              <div><span>活躍日數</span><span>${merchant.activeDays} 日</span></div>
            </div>
          </section>
          <section class="merchant-detail-section">
            <h4>分類</h4>
            <div class="merchant-chip-list">
              ${merchant.categoryBreakdown.map((cat) => `<span class="merchant-breakdown-chip"><span>${escapeHtml(cat.category)}</span><strong class="num">${formatHKD(cat.totalNet, { decimals: 0 })} · ${cat.count}次</strong></span>`).join('') || '<span class="merchant-muted">暫無分類資料</span>'}
            </div>
          </section>
          <section class="merchant-detail-section">
            <h4>付款方式</h4>
            <div class="merchant-chip-list">
              ${merchant.paymentBreakdown.map((pay) => `<span class="merchant-breakdown-chip"><span>${escapeHtml(pay.method)}</span><strong class="num">${formatHKD(pay.totalNet, { decimals: 0 })} · ${pay.count}次</strong></span>`).join('') || '<span class="merchant-muted">暫無付款方式資料</span>'}
            </div>
          </section>
        </div>
        <section class="merchant-recent-section">
          <h4>最近交易</h4>
          <div class="merchant-recent-list">
            ${merchant.recentTransactions.slice(0, 5).map((tx) => `
              <div class="merchant-recent-row">
                <span class="merchant-recent-main">
                  <span class="merchant-private-name">${escapeHtml(tx.merchant)}</span>
                  <small>${escapeHtml(tx.date)} · ${escapeHtml(tx.category)} · ${escapeHtml(tx.paymentMethod)}${tx.type === 'refund' ? ' · 退款' : ''}</small>
                </span>
                <strong class="num">${formatHKD(tx.amountNet, { signed: tx.amountNet < 0 })}</strong>
              </div>
            `).join('') || '<div class="merchant-muted">暫無最近交易</div>'}
          </div>
        </section>
        <button class="btn btn-sm btn-primary merchant-ledger-btn" type="button" data-merchant-ledger="${escapeHtml(merchant.key)}">查看明細</button>
      </div>
    `;
  };
  const merchantInsightsHtml = `
    <div class="card merchant-insights-card" id="analytics-top-merchants-card">
      <div class="card-header merchant-insights-header">
        <div>
          <h3 class="card-title">商戶習慣分析</h3>
          <span class="card-subtitle">${escapeHtml(merchantCategory === 'all' ? '全部類別' : merchantCategory)} · ${escapeHtml(period.label)} · 個人淨支出</span>
        </div>
        <span class="tag fx num">${merchantSummary.merchantCount} 間商戶</span>
      </div>

      <div class="merchant-controls">
        <label class="merchant-control-field">
          <span>類別</span>
          <select id="merchant-insights-category" class="input" aria-label="商戶分析類別">
            <option value="all" ${merchantCategory === 'all' ? 'selected' : ''}>全部類別</option>
            ${merchantCategoryOptions.map((cat) => `<option value="${escapeHtml(cat)}" ${merchantCategory === cat ? 'selected' : ''}>${escapeHtml(cat)}</option>`).join('')}
          </select>
        </label>
        <div class="merchant-control-field">
          <span>期間</span>
          <div class="mini-seg-tabs merchant-period-tabs" role="tablist" aria-label="商戶分析期間">
            ${merchantPeriodTabs.map(([preset, label]) => `<button class="mini-seg-tab ${period.preset === preset ? 'active' : ''}" data-period-preset="${preset}" type="button">${label}</button>`).join('')}
          </div>
          ${period.preset === 'custom' ? '<small class="merchant-control-note">自訂日期喺頁面頂部調整</small>' : ''}
        </div>
        <div class="merchant-control-field">
          <span>排序</span>
          <div class="mini-seg-tabs merchant-sort-tabs" role="tablist" aria-label="商戶排行排序">
            ${merchantSortTabs.map(([sort, label]) => `<button class="mini-seg-tab ${merchantSort === sort ? 'active' : ''}" data-merchant-sort="${sort}" type="button">${label}</button>`).join('')}
          </div>
        </div>
      </div>

      <div class="merchant-kpi-strip">
        <div><span>篩選總額</span><strong class="num">${formatHKD(merchantSummary.totalNet, { decimals: 0 })}</strong></div>
        <div><span>光顧次數</span><strong class="num">${merchantSummary.count} 次</strong></div>
        <div><span>商戶數目</span><strong class="num">${merchantSummary.merchantCount} 間</strong></div>
        <div><span>平均每次</span><strong class="num">${formatHKD(merchantSummary.averageNet, { decimals: 0 })}</strong></div>
      </div>
      <p class="merchant-insight-sentence">${merchantInsightHtml}</p>
      <p class="merchant-method-note">金額以個人淨支出計：AA 已收回唔計入自己支出；退款會扣減金額但唔當一次光顧；多分類交易只計所選類別嗰部分。</p>

      <div class="merchant-rank-list">
        ${visibleMerchants.length ? visibleMerchants.map((merchant, idx) => {
          const meta = getCategoryMeta(merchant.dominantCategory);
          const pct = Math.min(100, Math.max(0, Math.round((Math.abs(merchantMetric(merchant)) / merchantMetricMax) * 100)));
          const expanded = state.merchantInsightsSelectedKey === merchant.key;
          return `
            <article class="merchant-rank-item ${expanded ? 'is-expanded' : ''}">
              <button class="merchant-rank-button" type="button" data-merchant-toggle="${escapeHtml(merchant.key)}" aria-expanded="${expanded}" aria-controls="merchant-detail-${escapeHtml(merchant.key)}">
                <span class="merchant-rank-number">#${idx + 1}</span>
                <span class="merchant-rank-main">
                  <span class="merchant-rank-title">
                    <strong class="merchant-private-name">${escapeHtml(merchant.merchant)}</strong>
                    <span class="tag" style="border-color:${escapeHtml(meta.color)};color:${escapeHtml(meta.color)};">${escapeHtml(merchant.dominantCategory)}</span>
                  </span>
                  <span class="merchant-rank-meta num">${merchant.count} 次 · 平均 ${formatHKD(merchant.averageNet, { decimals: 0 })} · 佔 ${merchant.sharePct}% · 每月 ${merchant.frequencyPerMonth} 次 · 最近 ${escapeHtml(merchant.lastDate || '—')}</span>
                  <span class="merchant-rank-delta num">${escapeHtml(formatDelta(merchant))}</span>
                  <span class="progress-track merchant-rank-progress"><span class="progress-fill" style="width:${pct}%;background:${escapeHtml(meta.color)};"></span></span>
                </span>
                <span class="merchant-rank-total">
                  <strong class="num">${formatHKD(merchant.totalNet, { decimals: 0 })}</strong>
                  <small>${expanded ? '收起' : '詳情'} ${expanded ? '⌃' : '⌄'}</small>
                </span>
              </button>
              ${expanded ? merchantDetailHtml(merchant) : ''}
            </article>
          `;
        }).join('') : '<div class="empty-state">所選類別同期間暫無商戶排行資料</div>'}
      </div>
      ${merchantInsights.merchants.length > 10 ? `
        <button class="btn btn-sm merchant-show-all" type="button" data-merchant-show-all>
          ${state.merchantInsightsShowAll ? '只顯示 Top 10' : `顯示全部 ${merchantInsights.merchants.length} 間商戶`}
        </button>
      ` : ''}
    </div>
  `;

  const chartsTabHtml = `
    <div class="card analytics-period-bar" id="analytics-period-bar">
      <div class="analytics-period-top">
        <div class="analytics-period-tabs" role="tablist" aria-label="分析時間範圍">
          <button class="mini-seg-tab ${period.preset === 'month' ? 'active' : ''}" data-period-preset="month" type="button">本月</button>
          <button class="mini-seg-tab ${period.preset === '3m' ? 'active' : ''}" data-period-preset="3m" type="button">近3個月</button>
          <button class="mini-seg-tab ${period.preset === '6m' ? 'active' : ''}" data-period-preset="6m" type="button">近6個月</button>
          <button class="mini-seg-tab ${period.preset === 'ytd' ? 'active' : ''}" data-period-preset="ytd" type="button">本年 YTD</button>
          <button class="mini-seg-tab ${period.preset === 'custom' ? 'active' : ''}" data-period-preset="custom" type="button">自訂</button>
        </div>
        <div class="analytics-period-meta">
          <span class="tag fx">${escapeHtml(period.label)}</span>
          <span class="pill num" style="font-size:11.5px;padding:4px 10px;">${stats.count} 筆 · ${analytics.activeMonths} 月</span>
        </div>
      </div>
      ${
        period.preset === 'custom'
          ? `
        <div class="analytics-custom-range" id="analytics-custom-range">
          <input id="analytics-start-date" class="input" type="date" value="${escapeHtml(period.startDate)}" aria-label="分析開始日期" />
          <span style="color:var(--text-muted);font-size:12px;">至</span>
          <input id="analytics-end-date" class="input" type="date" value="${escapeHtml(period.endDate)}" aria-label="分析結束日期" />
          <button id="btn-apply-analytics-range" class="btn btn-sm btn-primary" type="button">套用區間</button>
        </div>
      `
          : ''
      }
    </div>

    <div class="analytics-kpi-grid" id="analytics-period-kpis">
      <div class="card analytics-kpi">
        <div class="analytics-kpi-label">期間總收入</div>
        <div class="analytics-kpi-value num" style="color:var(--text-emerald);">${formatHKD(stats.totalIncome, { decimals: 0 })}</div>
        <div class="analytics-kpi-sub num">${
          stats.hasTaxReserve
            ? `稅後 ${formatHKD(stats.afterTaxIncome, { decimals: 0 })}`
            : (period.preset === 'month' ? escapeHtml(period.label) : `${analytics.activeMonths} 個月合計`)
        }</div>
      </div>
      <div class="card analytics-kpi">
        <div class="analytics-kpi-label">消費淨支出</div>
        <div class="analytics-kpi-value num">${formatHKD(stats.totalExpense, { decimals: 0 })}</div>
        <div class="analytics-kpi-sub num">月均 ${formatHKD(analytics.monthlyAvgExpense, { decimals: 0 })}</div>
      </div>
      <div class="card analytics-kpi">
        <div class="analytics-kpi-label">投資儲蓄撥備</div>
        <div class="analytics-kpi-value num" style="color:var(--text-sky);">${formatHKD(stats.totalInvestment, { decimals: 0 })}</div>
        <div class="analytics-kpi-sub num">佔${stats.hasTaxReserve ? '稅後' : ''}收入 ${analytics.investRate}%</div>
      </div>
      <div class="card analytics-kpi">
        <div class="analytics-kpi-label">真實儲蓄率</div>
        <div class="analytics-kpi-value num" style="color:${savingsColor};">${stats.savingsRate}%</div>
        <div class="analytics-kpi-sub num">${stats.hasTaxReserve ? '稅後' : ''}淨結餘 ${formatHKD(stats.netSavings, { decimals: 0 })}</div>
      </div>
      <div class="card analytics-kpi">
        <div class="analytics-kpi-label">年度固定承擔</div>
        <div class="analytics-kpi-value num">${formatHKD(recSchedule.totalAnnualCommitHkd, { decimals: 0 })}</div>
        <div class="analytics-kpi-sub num">支出 ${formatHKD(recSchedule.annualExpenseHkd, { decimals: 0 })}${recSchedule.annualInvestmentHkd > 0 ? ` · 投資 ${formatHKD(recSchedule.annualInvestmentHkd, { decimals: 0 })}` : ''}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card" id="analytics-trend-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">${escapeHtml(trendTitle)}</h3>
            <span class="card-subtitle">收入 vs 個人淨支出 vs 投資儲蓄</span>
          </div>
        </div>
        <div class="chart-box"><canvas id="chart-six-month"></canvas></div>
      </div>

      <div class="card" id="analytics-payment-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">付款方式佔比</h3>
            <span class="card-subtitle">${escapeHtml(period.label)}</span>
          </div>
          <div class="mini-seg-tabs" role="tablist" aria-label="切換顯示維度">
            <button class="mini-seg-tab ${payMode === 'method' ? 'active' : ''}" data-pay-mode="method" type="button">付款工具</button>
            <button class="mini-seg-tab ${payMode === 'source' ? 'active' : ''}" data-pay-mode="source" type="button">入帳渠道</button>
          </div>
        </div>
        <div class="chart-box"><canvas id="chart-payment-methods"></canvas></div>
        <div id="payment-breakdown-chips" class="payment-breakdown-chips" aria-label="點擊卡片篩選明細">${renderPayChipsHtml(activePayBreakdown, payMode)}</div>
      </div>
    </div>

    <div class="card analytics-category-card" id="analytics-category-trend">
        <div class="card-header">
          <div>
            <h3 class="card-title">分類趨勢對比 (Top 5)</h3>
            <span class="card-subtitle">主導分類走勢與最近兩月增減</span>
          </div>
        </div>
        <div class="chart-box"><canvas id="chart-category-trend"></canvas></div>
        ${
          categoryTrend.deltas && categoryTrend.deltas.length
            ? `
          <div class="cat-delta-row">
            ${categoryTrend.deltas
              .map((d) => {
                const meta = getCategoryMeta(d.category);
                const sign = d.diff > 0 ? '+' : d.diff < 0 ? '-' : '';
                const cls = d.diff > 0 ? 'up' : d.diff < 0 ? 'down' : 'flat';
                return `
                  <span class="cat-delta-pill ${cls}">
                    <span style="width:7px;height:7px;border-radius:50%;background:${escapeHtml(meta.color)};display:inline-block;"></span>
                    <span>${escapeHtml(d.category)}</span>
                    <strong class="num">${sign}${formatHKD(Math.abs(d.diff), { decimals: 0 })}</strong>
                  </span>
                `;
              })
              .join('')}
          </div>
        `
            : ''
        }
      </div>

    ${merchantInsightsHtml}

  `;

  const billsTabHtml = `
    <div class="analytics-stack">
      <div class="card" id="analytics-month-close">
        <div class="card-header">
          <div>
            <h3 class="card-title">${escapeHtml(anchorYm)} 月尾結帳清單</h3>
            <span class="card-subtitle">已完成 ${monthClose.completedCount}/${monthClose.totalCount}（${monthClose.completionPct}%）</span>
          </div>
          <span class="tag ${monthClose.completionPct === 100 ? 'aa' : 'fx'} num">${monthClose.completionPct}%</span>
        </div>
        <div class="month-close-list">
          ${monthClose.items.map((item) => `<div class="month-close-item ${item.done ? 'done' : ''}">
            <span class="month-close-check" aria-hidden="true">${item.done ? '✓' : '○'}</span>
            <div class="month-close-main"><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.detail || '')}</small></div>
            ${item.manual ? `<label class="month-close-manual"><input type="checkbox" data-month-close-check="${escapeHtml(item.id)}" ${item.done ? 'checked' : ''} /> 已確認</label>` : ''}
            ${item.action ? `<button class="btn btn-sm" type="button" data-month-close-action="${escapeHtml(item.action)}">${item.action === 'ledger_review' ? '去核對' : item.action === 'analytics_aa' ? '睇 AA' : item.action === 'settings_backup' ? '去備份' : '處理'}</button>` : ''}
          </div>`).join('')}
        </div>
      </div>

      <div class="card" id="analytics-statements">
        <div class="card-header">
          <div>
            <h3 class="card-title">信用卡月結單對帳</h3>
            <span class="card-subtitle">總消費 − 退款 + 調整對帳；還款只連結轉帳，唔重複計消費</span>
          </div>
          ${urgentStatementCount ? `<span class="tag review">${urgentStatementCount} 項需處理</span>` : ''}
        </div>
        ${unconfiguredCards.length ? `
          <div class="card-onboarding-box">
            <div class="card-onboarding-head">
              <strong>偵測到尚未設定月結日嘅信用卡／付款工具</strong>
              <span>設定截數日同還款日後即可自動產生月結單對帳</span>
            </div>
            <div class="copilot-list">
              ${unconfiguredCards.map((card, i) => `
                <div class="copilot-row">
                  <div class="copilot-main">
                    <strong class="copilot-private">${escapeHtml(card.paymentMethod)}</strong>
                    <small class="num">${card.count} 筆消費 · 累計 ${formatHKD(card.totalHkd, { decimals: 0 })}</small>
                  </div>
                  <button class="btn btn-sm btn-primary" type="button" data-setup-card-idx="${i}">設定月結日啟用對帳</button>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
        <div class="statement-grid">
          ${statementCycles.length ? statementCycles.map((st) => {
            const acc = accounts.find((a) => a.id === st.account_id) || {};
            const diff = st.difference_hkd;
            const itemId = `analytics.statement-item.${st.id}`;
            const itemOpen = isCollapsibleOpen(itemId, statementIsUrgent(st));
            return `<article class="statement-card collapsible-item status-${escapeHtml(st.status)} ${itemOpen ? 'is-open' : 'is-closed'}" data-statement-card="${escapeHtml(st.id)}" data-collapsible-id="${escapeHtml(itemId)}">
              <div class="statement-head">
                <div>
                  <strong>${escapeHtml(acc.name || st.account_id)}</strong>
                  <div class="statement-meta">${escapeHtml(st.cycle_start_date)} 至 ${escapeHtml(st.cycle_end_date)} · 到期 ${escapeHtml(st.due_date || '未設定')}</div>
                  <div class="statement-figures statement-summary-figures num">
                    <strong>已記錄 ${formatHKD(st.recorded_total_hkd || 0, { decimals: 0 })}</strong>
                    <span>淨額 ${formatHKD(st.personal_net_hkd || 0, { decimals: 0 })}</span>
                    ${diff !== null && diff !== undefined ? Math.abs(diff) > 0.01 ? `<span class="statement-diff-summary">差額 ${formatHKD(diff, { signed: true, decimals: 0 })}</span>` : '<span class="statement-ok">一致</span>' : '<span>未對帳</span>'}
                  </div>
                </div>
                <div class="collapsible-header-actions">
                  <span class="tag ${st.status === 'overdue' ? 'review' : st.status === 'paid' || st.status === 'reconciled' ? 'aa' : 'fx'}">${escapeHtml(statementStatusLabels[st.status] || st.status)}</span>
                  ${collapsibleToggleHtml(itemId, itemOpen, { title: `${acc.name || st.account_id}月結單` })}
                </div>
              </div>
              <div class="collapsible-body statement-item-body" id="${collapsibleBodyId(itemId)}" ${itemOpen ? '' : 'hidden'}>
                <div class="statement-figures num">
                  <span>總消費 ${formatHKD(st.gross_spend_hkd || 0, { decimals: 0 })}</span>
                  <span>退款 −${formatHKD(st.refund_hkd || 0, { decimals: 0 })}</span>
                  <span>調整 ${formatHKD(st.adjustment_hkd || 0, { signed: true, decimals: 0 })}</span>
                  <strong>已記錄 ${formatHKD(st.recorded_total_hkd || 0, { decimals: 0 })}</strong>
                  <span>個人淨額 ${formatHKD(st.personal_net_hkd || 0, { decimals: 0 })}</span>
                </div>
                <div class="form-grid statement-form">
                  <div class="form-field"><label class="field-label" for="stmt-total-${escapeHtml(st.id)}">月結單總額 (HKD)</label><input id="stmt-total-${escapeHtml(st.id)}" class="input num" type="number" step="0.01" value="${st.statement_total_hkd === '' || st.statement_total_hkd === null || st.statement_total_hkd === undefined ? '' : Number(st.statement_total_hkd)}" placeholder="輸入銀行月結單總額" /></div>
                  <div class="form-field"><label class="field-label" for="stmt-note-${escapeHtml(st.id)}">備註</label><input id="stmt-note-${escapeHtml(st.id)}" class="input" value="${escapeHtml(st.note || '')}" placeholder="例如年費、回贈" /></div>
                  <div class="form-field"><label class="field-label" for="stmt-paid-tx-${escapeHtml(st.id)}">已還款轉帳（選填）</label><select id="stmt-paid-tx-${escapeHtml(st.id)}" class="input"><option value="">未連結</option>${transferOptions.map((t) => `<option value="${escapeHtml(t.id)}" ${st.paid_tx_id === t.id ? 'selected' : ''}>${escapeHtml(t.date || '')} ${escapeHtml(t.merchant || '轉帳')} ${formatHKD(t.amount_hkd || 0, { decimals: 0 })}</option>`).join('')}</select></div>
                </div>
                ${diff !== null && diff !== undefined && Math.abs(diff) > 0.01 ? `<div class="statement-diff"><strong>差額 ${formatHKD(diff, { signed: true })}</strong><ul>${(st.difference_checklist || []).map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>` : diff !== null && diff !== undefined ? '<div class="statement-ok">已記錄總額同月結單一致。</div>' : ''}
                <div class="statement-actions">
                  <button class="btn btn-sm" type="button" data-save-statement="${escapeHtml(st.id)}">儲存／對帳</button>
                  ${diff !== null && diff !== undefined && Math.abs(diff) > 0.01 ? `<button class="btn btn-sm" type="button" data-adjust-statement="${escapeHtml(st.id)}">建立差額調整</button>` : ''}
                  <button class="btn btn-sm btn-primary" type="button" data-pay-statement="${escapeHtml(st.id)}">${st.status === 'paid' ? '已還款' : '標記已還款'}</button>
                  <button class="btn btn-sm" type="button" data-ignore-statement="${escapeHtml(st.id)}">${st.status === 'ignored' ? '取消忽略' : '忽略此期'}</button>
                </div>
              </div>
            </article>`;
          }).join('') : '<div class="empty-state">未有已設定截數日嘅信用卡帳戶；喺設定加入帳戶後會自動產生。</div>'}
        </div>
      </div>

      ${(recurringCandidates.length || priceChanges.length) ? `
        <div class="card" id="analytics-copilot-card">
          <div class="card-header">
            <div>
              <h3 class="card-title">財務 Copilot 偵測</h3>
              <span class="card-subtitle">自動識別重複開支候選及訂閱加價異常</span>
            </div>
            <span class="tag review num">${recurringCandidates.length + priceChanges.length} 項提醒</span>
          </div>
          <div class="copilot-list">
            ${priceChanges.map((item, i) => `
              <div class="copilot-row is-alert">
                <div class="copilot-main">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span class="tag review">加價 +${item.deltaPct}%</span>
                    <strong class="copilot-private">${escapeHtml(item.merchant)}</strong>
                  </div>
                  <small class="num">由 ${formatHKD(item.previousAmountHkd)} 升至 ${formatHKD(item.latestAmountHkd)}（+${formatHKD(item.deltaHkd)}）· ${escapeHtml(item.latestDate)}</small>
                </div>
                <button class="btn btn-sm" type="button" data-copilot-price-idx="${i}">${item.recurringId ? '更新固定金額' : '加入固定排程'}</button>
              </div>
            `).join('')}
            ${recurringCandidates.map((cand, i) => `
              <div class="copilot-row">
                <div class="copilot-main">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span class="tag fx">連續 ${cand.monthsCount} 個月</span>
                    <strong class="copilot-private">${escapeHtml(cand.merchant)}</strong>
                  </div>
                  <small class="num">每月約 ${cand.day_of_month} 號 · ${formatHKD(cand.amount_hkd)} · ${escapeHtml(cand.category)}</small>
                </div>
                <button class="btn btn-sm btn-primary" type="button" data-copilot-cand-idx="${i}">加入固定排程</button>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      ${collapsibleSection({
        id: 'analytics.recurring',
        title: '固定收入、支出與訂閱追蹤',
        subtitle: `固定收入每月 ${formatHKD(recSchedule.monthlyIncomeHkd || 0, { decimals: 0 })} · 支出 ${formatHKD(recSchedule.monthlyExpenseHkd, { decimals: 0 })}${recSchedule.monthlyInvestmentHkd > 0 ? ` · 投資 ${formatHKD(recSchedule.monthlyInvestmentHkd, { decimals: 0 })}` : ''}`,
        defaultOpen: false,
        className: 'analytics-recurring-card',
        headerActions: '<button id="btn-add-recurring" class="btn btn-sm btn-primary" type="button">+ 新增</button>',
        summary: `${state.recurring.length} 項固定項目 · 未來 14 日 ${recSchedule.upcoming.length} 項${recSchedule.upcoming.length ? ` · 下一項：${escapeHtml(recSchedule.upcoming[0].name)}（${recSchedule.upcoming[0].daysUntil === 0 ? '今天' : `${recSchedule.upcoming[0].daysUntil} 日後`}）` : ''}`,
        content: `
          <div class="upcoming-rec-box" id="analytics-upcoming-recurring">
            <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:8px;">未來 14 日即將收入／扣款（${recSchedule.upcoming.length} 項）</div>
            ${recSchedule.upcoming.length ? `<div class="upcoming-rec-list">${recSchedule.upcoming.map((u) => `
              <div class="upcoming-rec-item">
                <div style="display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;">
                  <span class="tag ${u.daysUntil <= 2 ? 'review' : 'fx'} num">${u.daysUntil === 0 ? '今天' : `${u.daysUntil} 日後 (${u.nextDate.slice(5)})`}</span>
                  <strong style="font-size:12.5px;">${escapeHtml(u.name)}</strong>
                  ${u.type === 'investment' ? '<span class="tag investment">投資</span>' : u.type === 'income' ? '<span class="tag aa">預計收入</span>' : ''}
                </div>
                <span class="num" style="font-weight:700;font-size:12.5px;">${formatHKD(u.amountHkd, { decimals: 0 })}</span>
              </div>`).join('')}</div>` : '<div style="font-size:12px;color:var(--text-muted);">未來 14 日內沒有排程項目</div>'}
          </div>
          <div class="recurring-list-compact">
            ${state.recurring.length ? state.recurring.map((r) => {
              const isPaused = r.active === false || String(r.active).toLowerCase() === 'false';
              const isInv = r.type === 'investment'; const isIncome = r.type === 'income';
              const cur = String(r.currency || 'HKD').toUpperCase(); const isFx = cur !== 'HKD';
              const hkdEst = convertToHkd(r.amount, cur, state.fxRates).amount_hkd;
              const itemId = `analytics.recurring-item.${r.id}`;
              const itemOpen = isCollapsibleOpen(itemId, false);
              return `<article class="recurring-item collapsible-item ${isPaused ? 'paused' : ''} ${itemOpen ? 'is-open' : 'is-closed'}" data-collapsible-id="${escapeHtml(itemId)}">
                <div class="recurring-summary-row">
                  <div class="recurring-summary-main">
                    <div class="recurring-summary-title"><span>${escapeHtml(r.name)}</span>${isInv ? '<span class="tag investment">投資</span>' : isIncome ? '<span class="tag aa">固定收入</span>' : ''}${isPaused ? '<span class="tag paused">已暫停</span>' : ''}${isFx ? `<span class="tag fx">${escapeHtml(cur)}</span>` : ''}</div>
                    <div class="recurring-summary-meta">每月 ${escapeHtml(r.day_of_month)} 號 · ${escapeHtml(r.category)} · ${escapeHtml(r.payment_method)}${isFx ? ` · ≈ ${formatHKD(hkdEst, { decimals: 0 })}` : ''}</div>
                  </div>
                  <span class="recurring-summary-amount num">${formatCurrencyAmount(r.amount, cur)}</span>
                  ${collapsibleToggleHtml(itemId, itemOpen, { title: r.name })}
                </div>
                <div class="collapsible-body recurring-item-body" id="${collapsibleBodyId(itemId)}" ${itemOpen ? '' : 'hidden'}>
                  <div class="recurring-item-actions">
                    <button class="btn btn-sm" data-toggle-rec="${escapeHtml(r.id)}" type="button">${isPaused ? '恢復' : '暫停'}</button>
                    <button class="btn btn-sm" data-edit-rec="${escapeHtml(r.id)}" type="button">編輯</button>
                    <button class="btn btn-sm btn-danger" data-del-rec="${escapeHtml(r.id)}" type="button">移除</button>
                  </div>
                </div>
              </article>`;
            }).join('') : '<div class="empty-state" style="padding:20px 0;">未有固定項目，點擊右上角「+ 新增」建立每月自動入帳。</div>'}
          </div>`
      })}

      <div class="card" id="analytics-account-cycles">
        <div class="card-header">
          <div>
            <h3 class="card-title">卡片與帳戶週期</h3>
            <span class="card-subtitle">依各卡截數日及付款別名歸集淨實付</span>
          </div>
          <button id="btn-analytics-add-acc" class="btn btn-sm" type="button">+ 新增帳戶</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${
            accountCycles.length
              ? accountCycles
                  .map((item) => {
                    const acc = item.account;
                    const cyc = item.cycle;
                    const typeText = accTypeLabels[acc.type] || '帳戶';
                    const fillColor =
                      item.targetPct >= 100
                        ? 'var(--accent-rose)'
                        : item.targetPct >= 80
                          ? 'var(--accent-amber)'
                          : acc.color || 'var(--accent-emerald)';
                    return `
                    <div class="account-cycle-row">
                      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                        <div style="min-width:0;">
                          <div style="font-weight:700;font-size:13.5px;display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                            <span style="width:9px;height:9px;border-radius:50%;background:${escapeHtml(acc.color || '#6366F1')};display:inline-block;flex-shrink:0;"></span>
                            <span>${escapeHtml(acc.name)}</span>
                            ${acc.last4 ? `<span class="tag num">*${escapeHtml(String(acc.last4).split(',')[0].trim())}</span>` : ''}
                            <span class="tag">${escapeHtml(typeText)}</span>
                          </div>
                          <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;">
                            ${escapeHtml(cyc.startDate)} ~ ${escapeHtml(cyc.endDate)} · ${cyc.statementDay > 0 ? `截數日 ${cyc.statementDay} 號 · 剩 ${cyc.daysRemaining} 日` : '按自然月'}${Number(acc.due_day) > 0 ? ` · 還款日 ${Number(acc.due_day)} 號` : ''} · ${item.txCount} 筆
                          </div>
                        </div>
                        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                          <div style="text-align:right;">
                            <div class="num" style="font-weight:700;font-size:14px;">${formatHKD(item.netSpend)}</div>
                            ${
                              item.grossSpend - item.netSpend > 0.01
                                ? `<div class="num" style="font-size:11px;color:var(--text-muted);">代付 ${formatHKD(item.grossSpend, { decimals: 0 })}</div>`
                                : ''
                            }
                          </div>
                          <button class="btn btn-sm" data-edit-acc="${escapeHtml(acc.id)}" type="button">編輯</button>
                        </div>
                      </div>
                      ${
                        item.target > 0
                          ? `
                        <div style="margin-top:8px;">
                          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted);margin-bottom:4px;">
                            <span>週期預算進度</span>
                            <span class="num">${item.targetPct}% · 上限 ${formatHKD(item.target, { decimals: 0 })}</span>
                          </div>
                          <div class="progress-track" style="height:6px;">
                            <div class="progress-fill" style="width:${Math.min(100, item.targetPct)}%;background:${escapeHtml(fillColor)};"></div>
                          </div>
                        </div>
                      `
                          : ''
                      }
                    </div>
                  `;
                  })
                  .join('')
              : '<div class="empty-state" style="padding:20px 0;">未有已啟用帳戶，點擊右上角「+ 新增帳戶」設定截數日。</div>'
          }
        </div>
      </div>
    </div>
  `;

  const ledgersTabHtml = `
    <div class="analytics-stack">
      <div class="card" id="analytics-split-summary">
        <div class="card-header">
          <div>
            <h3 class="card-title">AA 拆帳與待收結算</h3>
            <span class="card-subtitle">待收 <strong class="num" style="color:${splitSummary.totalPending > 0 ? 'var(--text-amber)' : 'var(--accent-emerald)'};">${formatHKD(splitSummary.totalPending)}</strong> · 累計已收回 <span class="num">${formatHKD(splitSummary.totalRecovered)}</span></span>
          </div>
          <button id="btn-open-settle-all" class="btn btn-sm ${splitSummary.totalPending > 0 ? 'btn-primary' : ''}" type="button">結算 AA 帳目</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${
            splitSummary.people.length
              ? splitSummary.people
                  .map((p) => {
                    const hasPending = p.pendingTotal > 0;
                    return `
                    <div class="split-person-row">
                      <div style="min-width:0;">
                        <div style="font-weight:700;font-size:13.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <span>${escapeHtml(p.name)}</span>
                          <span class="tag">${p.txCount} 筆</span>
                          ${hasPending ? `<span class="tag review num">待收 ${formatHKD(p.pendingTotal)}</span>` : '<span class="tag">已清帳</span>'}
                        </div>
                        <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;">
                          代付 ${formatHKD(p.paidGross)} · 對方應付 ${formatHKD(p.expectedTotal)} · 已收回 ${formatHKD(p.recoveredTotal)}
                        </div>
                      </div>
                      <div style="flex-shrink:0;">
                        ${
                          hasPending
                            ? `<button class="btn btn-sm btn-primary" data-settle-person="${escapeHtml(p.name)}" type="button">為 ${escapeHtml(p.name)} 結算</button>`
                            : `<span class="num" style="font-size:12px;color:var(--accent-emerald);font-weight:600;">${formatHKD(0)}</span>`
                        }
                      </div>
                    </div>
                  `;
                  })
                  .join('')
              : '<div class="empty-state" style="padding:20px 0;">暫無 AA 拆帳紀錄，於記帳或編輯填寫「拆帳對象」即可追蹤。</div>'
          }
        </div>
      </div>

      <div class="card" id="analytics-trips-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">行程／專案帳本 (#Tags)</h3>
            <span class="card-subtitle">跨月份整合多幣別淨實付總覽${state.defaultTripTag ? ` · 預設標籤 #${escapeHtml(state.defaultTripTag)}` : ''}</span>
          </div>
        </div>
        ${
          trips.length
            ? `
          <div class="grid-2">
            ${trips
              .map((trip) => `
                <div class="trip-card">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:8px;">
                    <div style="min-width:0;">
                      <button class="trip-tag-btn" data-jump-tag="${escapeHtml(trip.tag)}" type="button">#${escapeHtml(trip.tag)}</button>
                      <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">
                        ${escapeHtml(trip.startDate || '')} ~ ${escapeHtml(trip.endDate || '')} · ${trip.txCount} 筆交易
                      </div>
                    </div>
                    <div style="text-align:right;flex-shrink:0;">
                      <div class="num" style="font-size:17px;font-weight:800;color:var(--text-primary);">${formatHKD(trip.totalExpenseHkd)}</div>
                      <div style="font-size:11px;color:var(--text-muted);">個人淨實付</div>
                    </div>
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
                    ${(trip.currencyTotals || [])
                      .map((ct) => {
                        const cur = String(ct.currency || 'HKD').toUpperCase();
                        const formatted = formatCurrencyAmount(ct.amount, cur);
                        const label = cur === 'HKD' ? formatted : `${cur} ${formatted}`;
                        return `<span class="tag fx num">${escapeHtml(label)}</span>`;
                      })
                      .join('')}
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
                    ${(trip.categoryBreakdown || [])
                      .slice(0, 4)
                      .map((cb) => `<span class="pill" style="font-size:11px;padding:3px 9px;">${escapeHtml(cb.category)} ${formatHKD(cb.amount, { decimals: 0 })}</span>`)
                      .join('')}
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border-subtle);">
                    <button class="btn btn-sm" data-jump-tag="${escapeHtml(trip.tag)}" type="button">查看帳本</button>
                    <button class="btn btn-sm" data-export-trip-csv="${escapeHtml(trip.tag)}" type="button">匯出 CSV</button>
                    <button class="btn btn-sm" data-export-trip-xlsx="${escapeHtml(trip.tag)}" type="button">匯出 Excel</button>
                  </div>
                </div>
              `)
              .join('')}
          </div>
        `
            : '<div class="empty-state" style="padding:20px 0;">未有 #標籤或行程項目，於快速記帳加入 #標籤即可自動彙總。</div>'
        }
      </div>
    </div>
  `;

  const heroMode = ['net', 'assets', 'liabilities'].includes(state.netWorthHeroMode) ? state.netWorthHeroMode : 'net';
  const heroPrimary = heroMode === 'assets'
    ? { label: '總資產 (Assets)', value: balanceSheet.totalAssetsHkd, signed: false, color: 'var(--text-sky)' }
    : heroMode === 'liabilities'
      ? { label: '總負債 (Liabilities)', value: balanceSheet.totalLiabilitiesHkd, signed: false, color: 'var(--text-rose)' }
      : { label: '資產淨值 (Net Worth)', value: balanceSheet.netWorthHkd, signed: balanceSheet.netWorthHkd < 0, color: balanceSheet.netWorthHkd >= 0 ? 'var(--text-emerald)' : 'var(--text-rose)' };
  const debtColor = balanceSheet.debtToAssetRatioPct > 50
    ? 'var(--text-rose)'
    : balanceSheet.debtToAssetRatioPct > 30
      ? 'var(--text-amber)'
      : 'var(--text-emerald)';
  const allocMode = state.allocationChartMode === 'item' ? 'item' : 'group';
  const allocItems = allocMode === 'item' ? balanceSheet.allocationByItem : balanceSheet.allocationByGroup;
  const assetGroups = balanceSheet.groups.filter((g) => g.side === 'asset');
  const liabilityGroups = balanceSheet.groups.filter((g) => g.side === 'liability');
  const ibkr = state.ibkrPortfolio && typeof state.ibkrPortfolio === 'object' ? state.ibkrPortfolio : null;
  const sourceBadgeHtml = (src) => {
    if (src === 'ibkr') return '<span class="tag investment wealth-src-badge">IBKR</span>';
    if (src === 'auto_aa') return '<span class="tag aa wealth-src-badge">待收 AA</span>';
    if (src === 'auto_statement') return '<span class="tag review wealth-src-badge">月結單</span>';
    return '';
  };
  const renderBalanceGroupBlock = (group) => `
    <div class="wealth-group-card">
      <div class="wealth-group-head">
        <div class="wealth-group-title">
          <span class="legend-dot" style="background:${escapeHtml(group.color)};"></span>
          <span>${escapeHtml(group.label)}</span>
          ${group.totalHkd > 0 ? `<span class="wealth-group-pct num">${group.pctOfSide}%</span>` : ''}
        </div>
        <strong class="num">${group.side === 'liability' && group.totalHkd > 0 ? '−' : ''}${formatHKD(group.totalHkd, { decimals: 0 })}</strong>
      </div>
      ${group.items.length ? `
        <div class="wealth-items-list">
          ${group.items.map((item) => `
            <div class="wealth-item-row">
              <div class="wealth-item-main">
                <div class="wealth-item-name">
                  <span class="net-worth-private">${escapeHtml(item.account_name)}</span>
                  ${sourceBadgeHtml(item.source)}
                </div>
                ${(item.currency && item.currency !== 'HKD') || item.display_sub ? `
                  <div class="wealth-item-sub">
                    ${item.currency && item.currency !== 'HKD' ? `<span class="num">${formatCurrencyAmount(item.amount_orig, item.currency)}</span>` : ''}
                    ${item.currency && item.currency !== 'HKD' && item.display_sub ? ' · ' : ''}
                    ${item.display_sub ? escapeHtml(item.display_sub) : ''}
                  </div>
                ` : ''}
              </div>
              <div class="wealth-item-val num ${item.side === 'liability' ? 'negative' : ''}">${item.side === 'liability' && item.balance_hkd > 0 ? '−' : ''}${formatHKD(item.balance_hkd, { decimals: 0 })}</div>
            </div>
          `).join('')}
        </div>
      ` : '<div class="wealth-group-empty">未有項目</div>'}
    </div>
  `;

  const wealthSubtitleParts = [];
  if (balanceSheet.latestSnapshotYm) wealthSubtitleParts.push(`快照 ${balanceSheet.latestSnapshotYm}`);
  if (ibkr && ibkr.syncedAt) wealthSubtitleParts.push(`IBKR 同步於 ${formatHktDate(ibkr.syncedAt)}`);
  const wealthSubtitle = wealthSubtitleParts.length
    ? wealthSubtitleParts.join(' · ')
    : '結合現金存款、IBKR 投資組合與負債結餘';

  const wealthTabHtml = `
    <section class="card wealth-hero-card" id="wealth-hero-card">
      <div class="wealth-hero-top">
        <button id="btn-wealth-hero-cycle" class="wealth-hero-cycle-btn" type="button" aria-label="點擊切換淨資產、總資產或總負債">
          <div class="wealth-hero-label">${heroPrimary.label} <span class="overview-nw-hint">點擊切換</span></div>
          <div class="wealth-hero-val num" style="color:${heroPrimary.color};">${heroMode === 'liabilities' && heroPrimary.value > 0 ? '−' : ''}${formatHKD(heroPrimary.value, { signed: heroPrimary.signed, decimals: 0 })}</div>
        </button>
        <div class="wealth-hero-actions">
          <button id="btn-wealth-edit-balances" class="btn btn-sm btn-primary" type="button">更新結餘</button>
          <button id="btn-wealth-settings" class="btn btn-sm" type="button">目標與連動</button>
          <button id="btn-wealth-sync-ibkr" class="btn btn-sm" type="button">${ibkr ? '同步 IBKR' : '綁定 IBKR'}</button>
        </div>
      </div>
      <div class="wealth-hero-sub">
        ${nwMomBadge}
        <span style="font-size:12px;color:var(--text-muted);">${escapeHtml(wealthSubtitle)}</span>
      </div>
      ${balanceSheet.hasPotentialIbkrOverlap ? `
        <div class="wealth-overlap-warn">偵測到手動快照內含 IBKR 項目，同時已開啟 IBKR 自動同步，請檢查「更新結餘」避免重複計算。</div>
      ` : ''}
      <div class="wealth-kpi-grid">
        <div class="wealth-kpi-box">
          <span>總資產</span>
          <strong class="num" style="color:var(--text-sky);">${formatHKD(balanceSheet.totalAssetsHkd, { decimals: 0 })}</strong>
        </div>
        <div class="wealth-kpi-box">
          <span>總負債</span>
          <strong class="num" style="color:var(--text-rose);">${balanceSheet.totalLiabilitiesHkd > 0 ? '−' : ''}${formatHKD(balanceSheet.totalLiabilitiesHkd, { decimals: 0 })}</strong>
        </div>
        <div class="wealth-kpi-box">
          <span>負債比率</span>
          <strong class="num" style="color:${debtColor};">${balanceSheet.debtToAssetRatioPct}%</strong>
        </div>
        <div class="wealth-kpi-box">
          <span>流動資產佔比</span>
          <strong class="num">${balanceSheet.liquidRatioPct}%</strong>
        </div>
      </div>
    </section>

    <div class="card" id="wealth-allocation-card">
      <div class="card-header">
        <div>
          <h3 class="card-title">資產配置分析</h3>
          <span class="card-subtitle">${balanceSheet.hasTargetAllocation ? '已設定目標比例 · 自動計算配置偏離與調倉參考' : '按大類或個別持倉檢視資金分佈'}</span>
        </div>
        <div class="mini-seg-tabs" role="tablist" aria-label="資產配置視角">
          <button class="mini-seg-tab ${allocMode === 'group' ? 'active' : ''}" data-alloc-mode="group" type="button">按大類</button>
          <button class="mini-seg-tab ${allocMode === 'item' ? 'active' : ''}" data-alloc-mode="item" type="button">按細項</button>
        </div>
      </div>
      ${allocItems.length ? `
        <div class="wealth-allocation-layout">
          <div class="donut-canvas-wrap wealth-donut-wrap">
            <canvas id="chart-asset-allocation"></canvas>
            <div class="donut-center">
              <span style="font-size:11px;color:var(--text-muted);">總資產</span>
              <span class="num" style="font-size:14.5px;font-weight:700;">${formatHKD(balanceSheet.totalAssetsHkd, { decimals: 0 })}</span>
            </div>
          </div>
          <div class="wealth-alloc-legend">
            ${allocItems.map((item) => {
              const hasTarget = allocMode === 'group' && balanceSheet.hasTargetAllocation;
              const drift = item.driftPct;
              const delta = item.rebalanceDeltaHkd;
              const driftCls = drift === null ? '' : Math.abs(drift) <= 2 ? 'neutral' : drift > 0 ? 'over' : 'under';
              const driftText = drift === null
                ? ''
                : Math.abs(drift) <= 2
                  ? '接近目標'
                  : `${drift > 0 ? '+' : ''}${drift}%`;
              return `
                <div class="wealth-alloc-row">
                  <div class="wealth-alloc-top">
                    <div class="legend-left">
                      <span class="legend-dot" style="background:${escapeHtml(item.color)};"></span>
                      <span class="${allocMode === 'item' ? 'net-worth-private' : ''}">${escapeHtml(item.label)}</span>
                    </div>
                    <div class="num legend-right">
                      <strong>${formatHKD(item.amountHkd, { decimals: 0 })}</strong>
                      <span class="legend-pct">${item.pct}%</span>
                    </div>
                  </div>
                  <div class="progress-track wealth-alloc-track">
                    <div class="progress-fill" style="width:${Math.min(100, item.pct)}%;background:${escapeHtml(item.color)};"></div>
                  </div>
                  ${hasTarget ? `
                    <div class="wealth-alloc-target num">
                      <span>目標 ${item.targetPct}%</span>
                      <span class="wealth-drift-badge ${driftCls}">${escapeHtml(driftText)}</span>
                      ${delta !== null && Math.abs(delta) >= 100 ? `<span>${delta > 0 ? '建議增持' : '可減持'} ${formatHKD(Math.abs(delta), { decimals: 0 })}</span>` : ''}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      ` : '<div class="empty-state" style="padding:20px 0;">未有資產紀錄，點擊「更新結餘」或「綁定 IBKR」即可生成資產配置圖。</div>'}
    </div>

    <div class="card" id="wealth-statement-card">
      <div class="card-header">
        <div>
          <h3 class="card-title">資產負債表明細</h3>
          <span class="card-subtitle">共 ${balanceSheet.items.length} 個項目 · 支援多幣種折算與自動連動</span>
        </div>
        <button id="btn-wealth-statement-add" class="btn btn-sm" type="button">+ 更新項目</button>
      </div>
      <div class="wealth-linkage-bar">
        <label class="wealth-linkage-chip">
          <input id="toggle-wealth-aa" type="checkbox" ${balanceSheet.config.includePendingAA ? 'checked' : ''} />
          <span>計入待收 AA</span>
          <strong class="num">${formatHKD(balanceSheet.pendingAaPreviewHkd, { decimals: 0 })}</strong>
        </label>
        <label class="wealth-linkage-chip">
          <input id="toggle-wealth-statements" type="checkbox" ${balanceSheet.config.includeUnpaidStatements ? 'checked' : ''} />
          <span>計入未還信用卡月結單</span>
          <strong class="num">${formatHKD(balanceSheet.unpaidStatementsPreviewHkd, { decimals: 0 })}</strong>
        </label>
      </div>
      <div class="wealth-statement-grid">
        <div class="wealth-side-col">
          <div class="wealth-side-header">
            <span>資產 (Assets)</span>
            <strong class="num" style="color:var(--text-sky);">${formatHKD(balanceSheet.totalAssetsHkd, { decimals: 0 })}</strong>
          </div>
          ${assetGroups.map(renderBalanceGroupBlock).join('')}
        </div>
        <div class="wealth-side-col">
          <div class="wealth-side-header">
            <span>負債 (Liabilities)</span>
            <strong class="num" style="color:var(--text-rose);">${balanceSheet.totalLiabilitiesHkd > 0 ? '−' : ''}${formatHKD(balanceSheet.totalLiabilitiesHkd, { decimals: 0 })}</strong>
          </div>
          ${liabilityGroups.map(renderBalanceGroupBlock).join('')}
        </div>
      </div>
    </div>

    <div class="card" id="wealth-loans-card">
      <div class="card-header">
        <div>
          <h3 class="card-title">按揭與貸款本息分拆</h3>
          <span class="card-subtitle">只將利息計入支出，本金自動扣減資產負債表貸款餘額</span>
        </div>
        <button id="btn-add-loan-profile" class="btn btn-sm btn-primary" type="button">+ 新增貸款</button>
      </div>
      ${(balanceSheet.config.loans || []).length ? `
        <div class="loan-card-list">
          ${(balanceSheet.config.loans || []).map((loan) => {
            const nextSplit = computeLoanInstallmentSplit(loan.remainingPrincipalHkd, loan.annualRatePct, loan.monthlyPaymentHkd);
            return `
              <div class="loan-item-card">
                <div class="loan-item-main">
                  <div class="loan-item-title-row">
                    <strong>${escapeHtml(loan.name)}</strong>
                    ${loan.autoRun ? '<span class="tag aa">每月 ' + loan.repaymentDay + ' 日自動記帳</span>' : '<span class="tag">手動記帳</span>'}
                    ${loan.lastRunYm ? `<span class="loan-last-run">已記 ${escapeHtml(loan.lastRunYm)}</span>` : ''}
                  </div>
                  <div class="loan-item-metrics num">
                    <span>剩餘本金 <strong>${formatHKD(loan.remainingPrincipalHkd, { decimals: 0 })}</strong></span>
                    <span>·</span>
                    <span>年利率 ${loan.annualRatePct}%</span>
                    <span>·</span>
                    <span>月供 ${formatHKD(loan.monthlyPaymentHkd, { decimals: 0 })}</span>
                  </div>
                  <div class="loan-item-preview num">
                    下期預估：本金 ${formatHKD(nextSplit.principalHkd, { decimals: 0 })} ＋ 利息 ${formatHKD(nextSplit.interestHkd, { decimals: 0 })}
                  </div>
                </div>
                <div class="loan-item-actions">
                  <button class="btn btn-sm btn-primary" data-record-loan="${escapeHtml(loan.id)}" type="button" ${loan.remainingPrincipalHkd <= 0 ? 'disabled' : ''}>記錄今期供款</button>
                  <button class="btn btn-sm" data-edit-loan="${escapeHtml(loan.id)}" type="button">編輯</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : '<div class="empty-state" style="padding:18px 0;">未設定按揭或貸款檔案，點擊右上角「+ 新增貸款」即可開始自動分拆本息。</div>'}
    </div>

    <div class="card" id="wealth-ibkr-card">
      <div class="card-header">
        <div>
          <h3 class="card-title">IBKR 投資組合持倉</h3>
          <span class="card-subtitle">${ibkr ? `唯讀同步自《Interactive Brokers 月供及調倉紀錄》 · 匯率 1 USD = ${ibkr.usdToHkd} HKD` : '連接你 Google Drive 上嘅 IBKR 月供及調倉 Google Sheet'}</span>
        </div>
        ${ibkr ? '<button id="btn-ibkr-resync" class="btn btn-sm btn-primary" type="button">立即同步</button>' : '<button id="btn-ibkr-setup" class="btn btn-sm btn-primary" type="button">綁定 IBKR Sheet</button>'}
      </div>
      ${ibkr ? `
        <div class="wealth-kpi-grid ibkr-kpi-grid">
          <div class="wealth-kpi-box">
            <span>組合總淨值 (NAV)</span>
            <strong class="num">${formatHKD(ibkr.navHkd, { decimals: 0 })}</strong>
            <small class="num">${formatCurrencyAmount(ibkr.navUsd, 'USD')}</small>
          </div>
          <div class="wealth-kpi-box">
            <span>累計淨投入本金</span>
            <strong class="num">${formatHKD(ibkr.netContributionHkd, { decimals: 0 })}</strong>
            <small class="num">${formatCurrencyAmount(ibkr.netContributionUsd, 'USD')}</small>
          </div>
          <div class="wealth-kpi-box">
            <span>未實現盈虧</span>
            <strong class="num ${ibkr.unrealizedPnlHkd >= 0 ? 'positive' : 'negative'}">${formatHKD(ibkr.unrealizedPnlHkd, { signed: true, decimals: 0 })}</strong>
            <small class="num">${formatCurrencyAmount(ibkr.unrealizedPnlUsd, 'USD')} (${ibkr.unrealizedReturnPct >= 0 ? '+' : ''}${ibkr.unrealizedReturnPct}%)</small>
          </div>
          <div class="wealth-kpi-box">
            <span>未投資現金</span>
            <strong class="num">${formatHKD(ibkr.totalCashHkd, { decimals: 0 })}</strong>
            <small class="num">${formatCurrencyAmount(ibkr.cashUsd, 'USD')} + ${formatHKD(ibkr.cashHkd, { decimals: 0 })}</small>
          </div>
        </div>
        ${Array.isArray(ibkr.holdings) && ibkr.holdings.length ? `
          <div class="ibkr-holdings-list">
            ${ibkr.holdings.map((h) => `
              <div class="ibkr-holding-row">
                <div class="ibkr-holding-main">
                  <div class="ibkr-holding-title">
                    <strong class="ibkr-private">${escapeHtml(h.symbol)}</strong>
                    ${h.exchange ? `<span class="tag fx" style="font-size:10.5px;padding:1px 7px;">${escapeHtml(h.exchange)}</span>` : ''}
                  </div>
                  <div class="ibkr-holding-sub num">${h.shares} 股 × ${formatCurrencyAmount(h.priceUsd, 'USD')}</div>
                  <div class="progress-track wealth-alloc-track">
                    <div class="progress-fill" style="width:${Math.min(100, h.weightPct)}%;background:#8B5CF6;"></div>
                  </div>
                </div>
                <div class="ibkr-holding-right">
                  <strong class="num">${formatHKD(h.marketValueHkd, { decimals: 0 })}</strong>
                  <small class="num">${formatCurrencyAmount(h.marketValueUsd, 'USD')} · ${h.weightPct}%</small>
                </div>
              </div>
            `).join('')}
          </div>
        ` : '<div class="empty-state" style="padding:14px 0;">目前未有持倉股數大於 0 的 ETF</div>'}
        <div class="ibkr-card-foot">
          <span class="pill" style="font-size:11px;">計入總資產：${balanceSheet.config.includeIbkrPortfolio ? '開啟' : '已暫停'}</span>
          <button id="btn-ibkr-config" class="btn btn-sm" type="button">設定連結與顯示</button>
        </div>
      ` : `
        <div class="empty-state" style="padding:18px 0;">
          <p style="margin:0 0 12px;">貼上你 Google Drive 的《Interactive Brokers 月供及調倉紀錄》試算表連結，即可唯讀同步持倉 ETF、現金結餘與月度 NAV 走勢。</p>
          <button id="btn-ibkr-setup-inline" class="btn btn-sm btn-primary" type="button">設定 IBKR Google Sheet</button>
        </div>
      `}
    </div>

    <div class="card" id="wealth-trend-card">
      <div class="card-header">
        <div>
          <h3 class="card-title">資產淨值走勢</h3>
          <span class="card-subtitle">結合每月手動快照與 IBKR 月底 NAV 曲線</span>
        </div>
      </div>
      ${balanceSheet.combinedSeries.length ? '<div class="chart-box"><canvas id="chart-net-worth"></canvas></div>' : '<div class="empty-state" style="padding:20px 0;">記錄本月快照或同步 IBKR 後即可繪製淨值走勢圖。</div>'}
    </div>
  `;

  root.innerHTML = `
    ${subnavHtml}
    <div id="analytics-tabpanel" role="tabpanel">
      ${activeTab === 'charts' ? chartsTabHtml : activeTab === 'wealth' ? wealthTabHtml : activeTab === 'bills' ? billsTabHtml : ledgersTabHtml}
    </div>
  `;

  root.querySelectorAll('[data-analytics-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.analyticsTab;
      if (!['charts', 'wealth', 'bills', 'ledgers'].includes(nextTab) || nextTab === activeTab) return;
      destroyAllCharts();
      state.analyticsSubTab = nextTab;
      renderAnalytics(root);
    });
  });

  if (activeTab === 'wealth') {
    enhanceCollapsibleCards(root, [
      { selector: '#wealth-allocation-card', id: 'analytics.wealth-allocation', defaultOpen: true, summary: allocItems.length ? `最高：${escapeHtml(allocItems[0].label)} <span class="num">${allocItems[0].pct}% (${formatHKD(allocItems[0].amountHkd, { decimals: 0 })})</span>` : '未有資產配置資料' },
      { selector: '#wealth-statement-card', id: 'analytics.wealth-statement', defaultOpen: true, summary: `資產 <span class="num">${formatHKD(balanceSheet.totalAssetsHkd, { decimals: 0 })}</span> · 負債 <span class="num">${formatHKD(balanceSheet.totalLiabilitiesHkd, { decimals: 0 })}</span>` },
      { selector: '#wealth-ibkr-card', id: 'analytics.wealth-ibkr', defaultOpen: Boolean(ibkr), summary: ibkr ? `NAV <span class="num">${formatHKD(ibkr.navHkd, { decimals: 0 })}</span> · ${ibkr.holdings.length} 隻 ETF` : '未綁定 IBKR Google Sheet' },
      { selector: '#wealth-trend-card', id: 'analytics.wealth-trend', defaultOpen: true, summary: balanceSheet.combinedSeries.length ? `近 ${balanceSheet.combinedSeries.length} 個月 · 最新 <span class="num">${formatHKD(balanceSheet.combinedSeries[balanceSheet.combinedSeries.length - 1].netWorth, { decimals: 0 })}</span>` : '未有淨值走勢資料' }
    ]);
    bindCollapsibles(root, ({ id, open }) => {
      if (!open) return;
      if (id === 'analytics.wealth-allocation' && allocItems.length) {
        renderAssetAllocationDonut(document.getElementById('chart-asset-allocation'), allocItems);
      }
      if (id === 'analytics.wealth-trend' && balanceSheet.combinedSeries.length) {
        renderNetWorthChart(document.getElementById('chart-net-worth'), balanceSheet.combinedSeries);
      }
    });

    if (allocItems.length && isCollapsibleOpen('analytics.wealth-allocation', true)) {
      renderAssetAllocationDonut(document.getElementById('chart-asset-allocation'), allocItems);
    }
    if (balanceSheet.combinedSeries.length && isCollapsibleOpen('analytics.wealth-trend', true)) {
      renderNetWorthChart(document.getElementById('chart-net-worth'), balanceSheet.combinedSeries);
    }

    document.getElementById('btn-wealth-hero-cycle')?.addEventListener('click', () => {
      const order = ['net', 'assets', 'liabilities'];
      const idx = order.indexOf(state.netWorthHeroMode);
      state.netWorthHeroMode = order[(idx + 1) % order.length];
      renderAnalytics(root);
    });

    document.getElementById('btn-wealth-edit-balances')?.addEventListener('click', () => openNetWorthModal(anchorYm));
    document.getElementById('btn-add-loan-profile')?.addEventListener('click', () => openLoanProfileModal());
    root.querySelectorAll('[data-edit-loan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const loan = (balanceSheet.config.loans || []).find((l) => l.id === btn.dataset.editLoan);
        if (loan) openLoanProfileModal(loan);
      });
    });
    root.querySelectorAll('[data-record-loan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const loan = (balanceSheet.config.loans || []).find((l) => l.id === btn.dataset.recordLoan);
        if (loan) openRecordLoanPaymentModal(loan);
      });
    });
    document.getElementById('btn-wealth-statement-add')?.addEventListener('click', () => openNetWorthModal(anchorYm));
    document.getElementById('btn-wealth-settings')?.addEventListener('click', () => openBalanceSheetSettingsModal());
    document.getElementById('btn-ibkr-config')?.addEventListener('click', () => openBalanceSheetSettingsModal());
    document.getElementById('btn-ibkr-setup')?.addEventListener('click', () => openBalanceSheetSettingsModal());
    document.getElementById('btn-ibkr-setup-inline')?.addEventListener('click', () => openBalanceSheetSettingsModal());

    const runIbkrSync = async (btn) => {
      if (state.mode === 'live' && !state.ibkrSheetId) {
        showToast('請先填寫 IBKR Google Sheet 連結或 ID');
        openBalanceSheetSettingsModal();
        return;
      }
      const origText = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = '同步中...';
      }
      try {
        const res = await LedgerApi.syncIbkrPortfolio({});
        state.ibkrPortfolio = res.ibkrPortfolio || state.ibkrPortfolio;
        state.ibkrSheetId = String(res.ibkrSheetId || state.ibkrSheetId || '');
        showToast('已同步最新 IBKR 投資組合');
        renderAnalytics(root);
      } catch (err) {
        if (btn) {
          btn.disabled = false;
          btn.textContent = origText;
        }
        showToast(err.message || '同步 IBKR 失敗', 'error');
      }
    };
    document.getElementById('btn-wealth-sync-ibkr')?.addEventListener('click', (e) => runIbkrSync(e.currentTarget));
    document.getElementById('btn-ibkr-resync')?.addEventListener('click', (e) => runIbkrSync(e.currentTarget));

    root.querySelectorAll('[data-alloc-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.allocMode === 'item' ? 'item' : 'group';
        if (nextMode === allocMode) return;
        state.allocationChartMode = nextMode;
        renderAnalytics(root);
      });
    });

    const saveLinkageToggle = async (patch) => {
      const nextCfg = { ...balanceSheet.config, ...patch };
      state.balanceSheetConfig = nextCfg;
      renderAnalytics(root);
      try {
        const res = await LedgerApi.saveBalanceSheetConfig({ balanceSheetConfig: nextCfg });
        if (res && res.balanceSheetConfig) state.balanceSheetConfig = res.balanceSheetConfig;
        showToast('已更新資產負債連動設定');
      } catch (err) {
        showToast(err.message || '更新連動設定失敗', 'error');
      }
    };
    document.getElementById('toggle-wealth-aa')?.addEventListener('change', (e) => {
      saveLinkageToggle({ includePendingAA: Boolean(e.target.checked) });
    });
    document.getElementById('toggle-wealth-statements')?.addEventListener('change', (e) => {
      saveLinkageToggle({ includeUnpaidStatements: Boolean(e.target.checked) });
    });
    return;
  }

  if (activeTab === 'charts') {
    enhanceCollapsibleCards(root, [
      { selector: '#analytics-trend-card', id: 'analytics.trend', defaultOpen: true, summary: `${escapeHtml(period.label)} · 收入 <span class="num">${formatHKD(stats.totalIncome, { decimals: 0 })}</span> · 支出 <span class="num">${formatHKD(stats.totalExpense, { decimals: 0 })}</span>` },
      { selector: '#analytics-payment-card', id: 'analytics.payment-breakdown', defaultOpen: false, summary: activePayBreakdown.length ? `最高：${escapeHtml(activePayBreakdown[0].label || activePayBreakdown[0].name || activePayBreakdown[0].method || '付款方式')} <span class="num">${formatHKD(activePayBreakdown[0].amount || activePayBreakdown[0].total || 0, { decimals: 0 })}</span>` : '暫無付款方式資料' },
      { selector: '#analytics-category-trend', id: 'analytics.category-trend', defaultOpen: false, summary: categoryTrend.deltas?.length ? `變化最大：${escapeHtml(categoryTrend.deltas[0].category)} <span class="num">${formatHKD(categoryTrend.deltas[0].diff, { signed: true, decimals: 0 })}</span>` : '暫無分類趨勢變化' },
      { selector: '#analytics-top-merchants-card', id: 'analytics.top-merchants', defaultOpen: true, summary: merchantInsights.merchants.length ? `${escapeHtml(merchantCategory === 'all' ? '全部類別' : merchantCategory)} · ${escapeHtml(period.label)} · 第 1 位：<span class="merchant-private-name">${escapeHtml(merchantInsights.merchants[0].merchant)}</span> <span class="num">${merchantInsights.merchants[0].count} 次 · ${formatHKD(merchantInsights.merchants[0].totalNet, { decimals: 0 })}</span>` : `${escapeHtml(merchantCategory === 'all' ? '全部類別' : merchantCategory)} · ${escapeHtml(period.label)} · 暫無商戶排行資料` }
    ]);
    const jumpToPaymentLedger = (item, mode) => {
      if (!item) return;
      const isSource = mode === 'source';
      state.filters = {
        ...state.filters,
        scope: 'range',
        startDate: period.startDate,
        endDate: period.endDate,
        search: !isSource && !item.accountId ? String(item.method || item.label || '') : '',
        category: 'all',
        source: isSource ? String(item.source || 'all') : 'all',
        accountId: !isSource && item.accountId ? String(item.accountId) : 'all',
        type: 'all',
        status: 'all',
        tag: 'all',
        minAmountHkd: '',
        maxAmountHkd: '',
        onlyReview: false,
        onlySplit: false,
        aa: 'all',
        showTransfers: false,
        includeDeleted: false
      };
      setView('ledger');
    };
    const bindPayChips = (items, mode) => {
      const wrap = document.getElementById('payment-breakdown-chips');
      if (!wrap) return;
      wrap.innerHTML = renderPayChipsHtml(items, mode);
      wrap.querySelectorAll('[data-pay-chip-idx]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const item = items[Number(chip.dataset.payChipIdx)];
          if (item) jumpToPaymentLedger(item, mode);
        });
      });
    };
    bindPayChips(activePayBreakdown, payMode);

    bindCollapsibles(root, ({ id, open }) => {
      if (!open) return;
      if (id === 'analytics.trend') renderSixMonthChart(document.getElementById('chart-six-month'), periodMonthsSeries);
      if (id === 'analytics.payment-breakdown') renderPaymentMethodChart(document.getElementById('chart-payment-methods'), activePayBreakdown, payMode, jumpToPaymentLedger);
      if (id === 'analytics.category-trend') renderCategoryTrendChart(document.getElementById('chart-category-trend'), categoryTrend);
    });

    if (isCollapsibleOpen('analytics.trend', true)) {
      renderSixMonthChart(document.getElementById('chart-six-month'), periodMonthsSeries);
    }
    if (isCollapsibleOpen('analytics.payment-breakdown', false)) {
      renderPaymentMethodChart(document.getElementById('chart-payment-methods'), activePayBreakdown, payMode, jumpToPaymentLedger);
    }
    if (isCollapsibleOpen('analytics.category-trend', false)) {
      renderCategoryTrendChart(document.getElementById('chart-category-trend'), categoryTrend);
    }

    const applyPeriodSelection = async (nextSpec) => {
      state.analyticsPeriod = { ...(state.analyticsPeriod || {}), ...nextSpec };
      const resolved = resolveAnalyticsPeriod(
        state.analyticsPeriod.preset || 'month',
        anchorYm,
        state.analyticsPeriod,
        todayStr
      );
      const trendEarliest =
        resolved.trendMonths && resolved.trendMonths.length
          ? `${resolved.trendMonths[0]}-01`
          : resolved.startDate;
      const resolvedStartMs = new Date(`${resolved.startDate}T00:00:00Z`).getTime();
      const resolvedEndMs = new Date(`${resolved.endDate}T00:00:00Z`).getTime();
      const durationDays = Math.max(1, Math.round((resolvedEndMs - resolvedStartMs) / 86400000) + 1);
      const merchantPreviousStart = new Date(resolvedStartMs - durationDays * 86400000)
        .toISOString()
        .slice(0, 10);
      const earliestNeeded = [trendEarliest, merchantPreviousStart, resolved.startDate]
        .filter(Boolean)
        .sort()[0];
      const minNeeded = earliestNeeded && earliestNeeded < resolved.startDate ? earliestNeeded : resolved.startDate;
      if (
        state.mode === 'live' &&
        state.hasOlderTransactions &&
        state.loadedSince &&
        minNeeded < state.loadedSince
      ) {
        showToast('正在載入較早歷史帳目...');
        await ensureHistoryLoaded(minNeeded);
      }
      renderAnalytics(root);
    };

    root.querySelectorAll('[data-period-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextPreset = btn.dataset.periodPreset || 'month';
        const curSpec = state.analyticsPeriod || {};
        applyPeriodSelection({
          preset: nextPreset,
          startDate: curSpec.startDate || period.startDate,
          endDate: curSpec.endDate || period.endDate
        });
      });
    });

    document.getElementById('btn-apply-analytics-range')?.addEventListener('click', () => {
      const startVal = document.getElementById('analytics-start-date')?.value || period.startDate;
      const endVal = document.getElementById('analytics-end-date')?.value || period.endDate;
      applyPeriodSelection({
        preset: 'custom',
        startDate: startVal,
        endDate: endVal
      });
    });

    root.querySelectorAll('[data-pay-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.paymentChartMode = btn.dataset.payMode === 'source' ? 'source' : 'method';
        root.querySelectorAll('[data-pay-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        const nextData = state.paymentChartMode === 'source' ? stats.sourceBreakdown : stats.paymentMethodBreakdown;
        openCollapsible('analytics.payment-breakdown', root);
        renderPaymentMethodChart(document.getElementById('chart-payment-methods'), nextData, state.paymentChartMode, jumpToPaymentLedger);
        bindPayChips(nextData, state.paymentChartMode);
      });
    });

    const rerenderMerchantInsights = () => {
      const scrollY = window.scrollY;
      renderAnalytics(root);
      requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: 'instant' }));
    };
    document.getElementById('merchant-insights-category')?.addEventListener('change', (event) => {
      state.merchantInsightsCategory = event.target.value || 'all';
      state.merchantInsightsSelectedKey = '';
      state.merchantInsightsShowAll = false;
      rerenderMerchantInsights();
    });
    root.querySelectorAll('[data-merchant-sort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSort = btn.dataset.merchantSort;
        if (!['count', 'total', 'average'].includes(nextSort) || nextSort === merchantSort) return;
        state.merchantInsightsSort = nextSort;
        rerenderMerchantInsights();
      });
    });
    root.querySelectorAll('[data-merchant-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.merchantToggle || '';
        state.merchantInsightsSelectedKey = state.merchantInsightsSelectedKey === key ? '' : key;
        rerenderMerchantInsights();
      });
    });
    root.querySelector('[data-merchant-show-all]')?.addEventListener('click', () => {
      state.merchantInsightsShowAll = !state.merchantInsightsShowAll;
      if (!state.merchantInsightsShowAll) {
        const selectedIndex = merchantInsights.merchants.findIndex(
          (merchant) => merchant.key === state.merchantInsightsSelectedKey
        );
        if (selectedIndex >= 10) state.merchantInsightsSelectedKey = '';
      }
      rerenderMerchantInsights();
    });
    root.querySelectorAll('[data-merchant-ledger]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const merchant = merchantInsights.merchants.find((item) => item.key === btn.dataset.merchantLedger);
        if (!merchant) return;
        state.filters = {
          ...state.filters,
          scope: 'range',
          startDate: period.startDate,
          endDate: period.endDate,
          search: merchant.merchant,
          category: merchantCategory === 'all' ? 'all' : merchantCategory,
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
          showTransfers: false,
          includeDeleted: false
        };
        setView('ledger');
      });
    });
    return;
  }

  if (activeTab === 'bills') {
    enhanceCollapsibleCards(root, [
      { selector: '#analytics-month-close', id: 'analytics.month-close', defaultOpen: monthCloseRemaining.length > 0, summary: monthCloseRemaining.length ? `尚餘 ${monthCloseRemaining.length} 項：${escapeHtml(monthCloseRemaining.slice(0, 3).map((item) => item.label).join('、'))}` : '全部項目已完成' },
      { selector: '#analytics-statements', id: 'analytics.statements', defaultOpen: true, summary: `${statementCycles.length} 張月結單 · 已記錄 <span class="num">${formatHKD(statementRecordedTotal, { decimals: 0 })}</span>${urgentStatementCount ? ` · <strong>${urgentStatementCount} 項需處理</strong>` : ''}${statementDifferenceCount ? ` · ${statementDifferenceCount} 項有差額` : ''}` },
      { selector: '#analytics-copilot-card', id: 'analytics.copilot', defaultOpen: true, summary: `${recurringCandidates.length} 項固定候選 · ${priceChanges.length} 項加價提醒` },
      { selector: '#analytics-account-cycles', id: 'analytics.account-cycles', defaultOpen: false, summary: `${accountCycles.length} 個帳戶週期 · 本期淨實付 <span class="num">${formatHKD(accountCycles.reduce((sum, item) => sum + (Number(item.netSpend) || 0), 0), { decimals: 0 })}</span>` }
    ]);
    bindCollapsibles(root);

    root.querySelectorAll('[data-setup-card-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = unconfiguredCards[Number(btn.dataset.setupCardIdx)];
        if (!card) return;
        openAccountModal(null, {
          name: card.suggestedName,
          type: 'credit_card',
          aliases: card.suggestedAliases,
          statement_day: 15,
          due_day: 5
        });
      });
    });

    root.querySelectorAll('[data-copilot-cand-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cand = recurringCandidates[Number(btn.dataset.copilotCandIdx)];
        if (!cand) return;
        openRecurringModal(null, {
          name: cand.merchant,
          amount: cand.amount,
          currency: cand.currency,
          category: cand.category,
          type: 'expense',
          payment_method: cand.payment_method,
          day_of_month: cand.day_of_month
        });
      });
    });

    root.querySelectorAll('[data-copilot-price-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = priceChanges[Number(btn.dataset.copilotPriceIdx)];
        if (!item) return;
        const existingRec = item.recurringId ? state.recurring.find((r) => r.id === item.recurringId) : null;
        if (existingRec) {
          openRecurringModal({ ...existingRec, amount: item.latestAmountOrig, currency: item.currency });
        } else {
          openRecurringModal(null, {
            name: item.merchant,
            amount: item.latestAmountOrig,
            currency: item.currency,
            category: item.category,
            type: 'expense',
            payment_method: item.payment_method,
            day_of_month: item.day_of_month
          });
        }
      });
    });

    const refreshStatements = async () => {
      try { const res = await LedgerApi.listStatements(todayStr); state.statements = res.statements || state.statements; } catch (_) {}
      renderCurrentView();
    };
    const statementPayload = (id) => {
      const st = statementCycles.find((item) => item.id === id);
      const totalRaw = document.getElementById(`stmt-total-${id}`)?.value;
      return { ...st, statement_total_hkd: totalRaw === '' ? '' : Number(totalRaw), note: document.getElementById(`stmt-note-${id}`)?.value || '', paid_tx_id: document.getElementById(`stmt-paid-tx-${id}`)?.value || '' };
    };
    root.querySelectorAll('[data-save-statement]').forEach((btn) => btn.addEventListener('click', async () => {
      try { await LedgerApi.saveStatement(statementPayload(btn.dataset.saveStatement)); showToast('月結單已儲存'); await refreshStatements(); }
      catch (err) { showToast(err.message || '儲存月結單失敗', 'error'); }
    }));
    root.querySelectorAll('[data-pay-statement]').forEach((btn) => btn.addEventListener('click', async () => {
      try { await LedgerApi.saveStatement(statementPayload(btn.dataset.payStatement), { markPaid: true }); showToast('已標記還款，消費唔會重複計算'); await refreshStatements(); }
      catch (err) { showToast(err.message || '標記還款失敗', 'error'); }
    }));
    root.querySelectorAll('[data-ignore-statement]').forEach((btn) => btn.addEventListener('click', async () => {
      const st = statementCycles.find((item) => item.id === btn.dataset.ignoreStatement);
      try { await LedgerApi.saveStatement({ ...statementPayload(btn.dataset.ignoreStatement), status: st && st.status === 'ignored' ? 'open' : 'ignored' }); await refreshStatements(); }
      catch (err) { showToast(err.message || '更新月結單失敗', 'error'); }
    }));
    root.querySelectorAll('[data-adjust-statement]').forEach((btn) => btn.addEventListener('click', async () => {
      const reason = await openInputModal({
        title: '建立對帳調整交易',
        label: '調整原因（會寫入交易備註及 Audit Log）',
        placeholder: '例如：銀行年費回贈、外幣匯率差額',
        confirmText: '建立調整',
        validate: (val) => (!val ? '請輸入對帳調整原因' : '')
      });
      if (!reason) return;
      try {
        await LedgerApi.saveStatement(statementPayload(btn.dataset.adjustStatement));
        const res = await LedgerApi.createStatementAdjustment(btn.dataset.adjustStatement, reason);
        if (res.transaction) state.transactions.unshift(res.transaction);
        showToast('已建立明確對帳調整交易'); await refreshStatements();
      } catch (err) { showToast(err.message || '建立調整失敗', 'error'); }
    }));
    root.querySelectorAll('[data-month-close-check]').forEach((input) => input.addEventListener('change', async () => {
      try {
        const res = await LedgerApi.saveMonthCloseCheck(anchorYm, input.dataset.monthCloseCheck, input.checked);
        state.monthCloseChecks = res.monthCloseChecks || state.monthCloseChecks;
        renderCurrentView();
      } catch (err) { showToast(err.message || '儲存結帳確認失敗', 'error'); }
    }));
    root.querySelectorAll('[data-month-close-action]').forEach((btn) => btn.addEventListener('click', () => {
      const action = btn.dataset.monthCloseAction;
      if (action === 'ledger_review') { state.filters.onlyReview = true; state.filters.scope = 'month'; setView('ledger'); }
      else if (action === 'analytics_aa') { state.analyticsSubTab = 'ledgers'; renderAnalytics(root); }
      else if (action === 'settings_backup') { state.settingsGroup = 'data'; state.settingsFocusId = 'settings.data-safety'; setView('settings'); }
      else if (action === 'analytics_statements') openCollapsible('analytics.statements', root, { scroll: true });
    }));

    document.getElementById('btn-add-recurring')?.addEventListener('click', () => openRecurringModal(null));
    root.querySelectorAll('[data-edit-rec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetRec = state.recurring.find((r) => r.id === btn.dataset.editRec);
        if (targetRec) openRecurringModal(targetRec);
      });
    });
    root.querySelectorAll('[data-toggle-rec]').forEach((btn) => {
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
    root.querySelectorAll('[data-del-rec]').forEach((btn) => {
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

    document.getElementById('btn-analytics-add-acc')?.addEventListener('click', () => {
      openAccountModal(null);
    });
    root.querySelectorAll('[data-edit-acc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const acc = (state.accounts || []).find((a) => a.id === btn.dataset.editAcc);
        if (acc) openAccountModal(acc);
      });
    });
    return;
  }

  // activeTab === 'ledgers'
  enhanceCollapsibleCards(root, [
    { selector: '#analytics-split-summary', id: 'analytics.aa-summary', defaultOpen: true, summary: `待收 <span class="num">${formatHKD(splitSummary.totalPending, { decimals: 0 })}</span> · 累計已收回 <span class="num">${formatHKD(splitSummary.totalRecovered, { decimals: 0 })}</span>` },
    { selector: '#analytics-trips-card', id: 'analytics.trips', defaultOpen: true, summary: trips.length ? `${trips.length} 個行程／專案 · 個人淨實付 <span class="num">${formatHKD(trips.reduce((sum, trip) => sum + (Number(trip.totalExpenseHkd) || 0), 0), { decimals: 0 })}</span>` : '未有行程／專案標籤' }
  ]);
  bindCollapsibles(root);

  document.getElementById('btn-open-settle-all')?.addEventListener('click', () => {
    openSettleSplitModal(null, '');
  });
  root.querySelectorAll('[data-settle-person]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openSettleSplitModal(null, btn.dataset.settlePerson || '');
    });
  });

  root.querySelectorAll('[data-jump-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tag = btn.dataset.jumpTag || '';
      const trip = trips.find((t) => t.tag === tag);
      state.filters.search = '';
      state.filters.category = 'all';
      state.filters.source = 'all';
      state.filters.onlyReview = false;
      state.filters.onlySplit = false;
      state.filters.tag = tag || 'all';
      if (trip && trip.endDate && !trip.transactions.some((t) => String(t.year_month || (t.date || '').slice(0, 7)) === state.yearMonth)) {
        state.yearMonth = trip.endDate.slice(0, 7);
      }
      setView('ledger');
    });
  });
  root.querySelectorAll('[data-export-trip-csv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tag = btn.dataset.exportTripCsv || '';
      const trip = trips.find((t) => t.tag === tag);
      if (!trip || !trip.transactions.length) return;
      const slug = tag.replace(/[^\w\u4e00-\u9fff-]+/g, '_') || 'trip';
      exportCsv(trip.transactions, `trip-${slug}-${formatHktDate()}.csv`);
      showToast(`已匯出 #${tag} CSV（${trip.transactions.length} 筆）`);
    });
  });
  root.querySelectorAll('[data-export-trip-xlsx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tag = btn.dataset.exportTripXlsx || '';
      const trip = trips.find((t) => t.tag === tag);
      if (!trip || !trip.transactions.length) return;
      const slug = tag.replace(/[^\w\u4e00-\u9fff-]+/g, '_') || 'trip';
      const origText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '匯出中...';
      try {
        const rangeStats = computeRangeStats(trip.transactions, state.budgets, `#${tag}`);
        await exportExcel(trip.transactions, rangeStats, `trip-${slug}-${formatHktDate()}.xlsx`);
        showToast(`已匯出 #${tag} Excel（${trip.transactions.length} 筆）`);
      } catch (err) {
        showToast(err.message || 'Excel 匯出失敗', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = origText;
      }
    });
  });
}
