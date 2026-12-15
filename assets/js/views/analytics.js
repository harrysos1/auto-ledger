import { formatCurrencyAmount, formatHKD, formatHktDate, getCategoryMeta, getCurrentHktYearMonth } from '../config.js';
import {
  computeAccountCycles,
  computePeriodAnalytics,
  computeRangeStats,
  computeRecurringSchedule,
  computeSplitSummary,
  computeMonthCloseChecklist,
  computeTripRollups,
  convertToHkd,
  generateStatementCycles,
  resolveAnalyticsPeriod
} from '../parser-core.js';
import { exportCsv, exportExcel } from '../exporter.js';
import { LedgerApi } from '../api.js';
import { renderCategoryTrendChart, renderPaymentMethodChart, renderSixMonthChart } from '../charts.js';
import { ensureHistoryLoaded, escapeHtml, renderCurrentView, setView, showToast, state } from '../state.js';
import { openConfirmModal, openRecurringModal } from '../components/modals.js';
import { openAccountModal, openSettleSplitModal } from '../components/m3-modals.js';
import { bindCollapsibles, collapsibleBodyId, collapsibleSection, collapsibleToggleHtml, enhanceCollapsibleCards, isCollapsibleOpen, openCollapsible } from '../collapsible.js';

export function renderAnalytics(root) {
  const todayStr = formatHktDate();
  const anchorYm = state.yearMonth || getCurrentHktYearMonth();
  const activeTab = ['charts', 'bills', 'ledgers'].includes(state.analyticsSubTab) ? state.analyticsSubTab : 'charts';

  const periodSpec = state.analyticsPeriod || { preset: 'month' };
  const period = resolveAnalyticsPeriod(periodSpec.preset || 'month', anchorYm, periodSpec, todayStr);
  const analytics = computePeriodAnalytics(state.transactions, state.budgets, period, state.taxReserve);
  const stats = analytics.stats;
  const periodMonthsSeries = analytics.monthlySeries;
  const categoryTrend = analytics.categoryTrend;
  const recSchedule = computeRecurringSchedule(state.recurring, state.fxRates, todayStr, 14);

  const topMax = stats.topMerchants.length ? stats.topMerchants[0].total : 1;
  const payMode = state.paymentChartMode === 'source' ? 'source' : 'method';
  const activePayBreakdown = payMode === 'source' ? stats.sourceBreakdown : stats.paymentMethodBreakdown;
  const accounts = state.accounts || [];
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
      ? '#34D399'
      : stats.savingsRate >= 0
        ? '#FBBF24'
        : '#FB7185';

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

  const subnavHtml = `
    <nav class="view-subnav analytics-subnav" role="tablist" aria-label="分析與帳務分頁">
      <button type="button" role="tab" aria-selected="${activeTab === 'charts'}" class="view-subnav-btn ${activeTab === 'charts' ? 'active' : ''}" data-analytics-tab="charts">趨勢圖表</button>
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
        <div class="analytics-kpi-value num" style="color:#34D399;">${formatHKD(stats.totalIncome, { decimals: 0 })}</div>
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
        <div class="analytics-kpi-value num" style="color:#38BDF8;">${formatHKD(stats.totalInvestment, { decimals: 0 })}</div>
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
      </div>
    </div>

    <div class="grid-2">
      <div class="card" id="analytics-category-trend">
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

      <div class="card" id="analytics-top-merchants-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">高頻商戶消費 Top 10</h3>
            <span class="card-subtitle">${escapeHtml(period.label)} · 按個人淨支出排序</span>
          </div>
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
              : '<div class="empty-state">所選區間暫無商戶排行資料</div>'
          }
        </div>
      </div>
    </div>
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
            <span class="card-subtitle">待收 <strong class="num" style="color:${splitSummary.totalPending > 0 ? '#FBBF24' : 'var(--accent-emerald)'};">${formatHKD(splitSummary.totalPending)}</strong> · 累計已收回 <span class="num">${formatHKD(splitSummary.totalRecovered)}</span></span>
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

  root.innerHTML = `
    ${subnavHtml}
    <div id="analytics-tabpanel" role="tabpanel">
      ${activeTab === 'charts' ? chartsTabHtml : activeTab === 'bills' ? billsTabHtml : ledgersTabHtml}
    </div>
  `;

  root.querySelectorAll('[data-analytics-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.analyticsTab;
      if (!['charts', 'bills', 'ledgers'].includes(nextTab) || nextTab === activeTab) return;
      state.analyticsSubTab = nextTab;
      renderAnalytics(root);
    });
  });

  if (activeTab === 'charts') {
    enhanceCollapsibleCards(root, [
      { selector: '#analytics-trend-card', id: 'analytics.trend', defaultOpen: true, summary: `${escapeHtml(period.label)} · 收入 <span class="num">${formatHKD(stats.totalIncome, { decimals: 0 })}</span> · 支出 <span class="num">${formatHKD(stats.totalExpense, { decimals: 0 })}</span>` },
      { selector: '#analytics-payment-card', id: 'analytics.payment-breakdown', defaultOpen: false, summary: activePayBreakdown.length ? `最高：${escapeHtml(activePayBreakdown[0].label || activePayBreakdown[0].name || activePayBreakdown[0].method || '付款方式')} <span class="num">${formatHKD(activePayBreakdown[0].amount || activePayBreakdown[0].total || 0, { decimals: 0 })}</span>` : '暫無付款方式資料' },
      { selector: '#analytics-category-trend', id: 'analytics.category-trend', defaultOpen: false, summary: categoryTrend.deltas?.length ? `變化最大：${escapeHtml(categoryTrend.deltas[0].category)} <span class="num">${formatHKD(categoryTrend.deltas[0].diff, { signed: true, decimals: 0 })}</span>` : '暫無分類趨勢變化' },
      { selector: '#analytics-top-merchants-card', id: 'analytics.top-merchants', defaultOpen: false, summary: stats.topMerchants.length ? `第 1 位：${escapeHtml(stats.topMerchants[0].merchant)} <span class="num">${formatHKD(stats.topMerchants[0].total, { decimals: 0 })}</span>` : '暫無商戶排行資料' }
    ]);
    bindCollapsibles(root, ({ id, open }) => {
      if (!open) return;
      if (id === 'analytics.trend') renderSixMonthChart(document.getElementById('chart-six-month'), periodMonthsSeries);
      if (id === 'analytics.payment-breakdown') renderPaymentMethodChart(document.getElementById('chart-payment-methods'), activePayBreakdown, payMode);
      if (id === 'analytics.category-trend') renderCategoryTrendChart(document.getElementById('chart-category-trend'), categoryTrend);
    });

    if (isCollapsibleOpen('analytics.trend', true)) {
      renderSixMonthChart(document.getElementById('chart-six-month'), periodMonthsSeries);
    }
    if (isCollapsibleOpen('analytics.payment-breakdown', false)) {
      renderPaymentMethodChart(document.getElementById('chart-payment-methods'), activePayBreakdown, payMode);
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
      const earliestNeeded =
        resolved.trendMonths && resolved.trendMonths.length
          ? `${resolved.trendMonths[0]}-01`
          : resolved.startDate;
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
        renderPaymentMethodChart(document.getElementById('chart-payment-methods'), nextData, state.paymentChartMode);
      });
    });
    return;
  }

  if (activeTab === 'bills') {
    enhanceCollapsibleCards(root, [
      { selector: '#analytics-month-close', id: 'analytics.month-close', defaultOpen: monthCloseRemaining.length > 0, summary: monthCloseRemaining.length ? `尚餘 ${monthCloseRemaining.length} 項：${escapeHtml(monthCloseRemaining.slice(0, 3).map((item) => item.label).join('、'))}` : '全部項目已完成' },
      { selector: '#analytics-statements', id: 'analytics.statements', defaultOpen: true, summary: `${statementCycles.length} 張月結單 · 已記錄 <span class="num">${formatHKD(statementRecordedTotal, { decimals: 0 })}</span>${urgentStatementCount ? ` · <strong>${urgentStatementCount} 項需處理</strong>` : ''}${statementDifferenceCount ? ` · ${statementDifferenceCount} 項有差額` : ''}` },
      { selector: '#analytics-account-cycles', id: 'analytics.account-cycles', defaultOpen: false, summary: `${accountCycles.length} 個帳戶週期 · 本期淨實付 <span class="num">${formatHKD(accountCycles.reduce((sum, item) => sum + (Number(item.netSpend) || 0), 0), { decimals: 0 })}</span>` }
    ]);
    bindCollapsibles(root);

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
      const reason = window.prompt('請輸入對帳調整原因（會寫入交易備註及 Audit Log）');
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
