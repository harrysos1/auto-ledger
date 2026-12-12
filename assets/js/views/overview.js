import { formatHKD, formatHktDate, getActiveCategories, getCategoryMeta, renderCategoryIcon } from '../config.js';
import { computeBudgetPace, computeCashFlowForecast, computeMonthlyStats, computeSplitSummary, generateLocalInsights } from '../parser-core.js';
import { LedgerApi } from '../api.js';
import { renderCategoryDonut, renderDailyTrendChart } from '../charts.js';
import { escapeHtml, renderCurrentView, setView, shiftMonth, showToast, state } from '../state.js';
import { formatRelativeTime, openAutomationHealthModal, openTriageModal } from '../components/modals.js';
import { bindCollapsibles, collapsibleSection } from '../collapsible.js';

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

export function renderOverview(root) {
  const prevYm = shiftMonth(state.yearMonth, -1);
  const stats = computeMonthlyStats(state.transactions, state.budgets, state.yearMonth, state.taxReserve);
  const prevStats = computeMonthlyStats(state.transactions, state.budgets, prevYm, state.taxReserve);
  const splitSummary = computeSplitSummary(state.transactions);
  const forecast = computeCashFlowForecast({
    transactions: state.transactions,
    budgets: state.budgets,
    recurring: state.recurring,
    accounts: state.accounts,
    statements: state.statements,
    taxReserve: state.taxReserve,
    referenceDate: formatHktDate(),
    yearMonth: state.yearMonth
  });
  const budgetPace = computeBudgetPace(state.transactions, state.budgets, formatHktDate());
  const paceByCategory = new Map(budgetPace.map((item) => [item.category, item]));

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

  const health = state.automationHealth;
  const gmailHealth = health && Array.isArray(health.sources)
    ? health.sources.find((source) => source.source === 'gmail')
    : null;
  const healthProblem = health && (health.overallStatus === 'error' || health.overallStatus === 'warning');
  const healthStrip = health ? `
    <button id="btn-automation-health" class="automation-health-strip health-${escapeHtml(health.overallStatus || 'unknown')}" type="button">
      <span class="health-dot" aria-hidden="true"></span>
      <span class="automation-health-text">
        ${healthProblem
          ? `<strong>${escapeHtml(gmailHealth && (gmailHealth.status === 'error' || gmailHealth.status === 'warning') ? gmailHealth.message : '自動入帳需要注意')}</strong> · 查看原因`
          : `<strong>${health.overallStatus === 'healthy' ? '自動入帳正常' : '自動入帳狀態未明'}</strong> · Gmail ${escapeHtml(formatRelativeTime(health.lastGmailSync))}同步 · 上一筆交易 ${escapeHtml(formatRelativeTime(health.lastTransactionAt))}${stats.needsReviewCount ? ` · ${stats.needsReviewCount} 筆待核對` : ''}`}
      </span>
      <span class="automation-health-chevron" aria-hidden="true">›</span>
    </button>
  ` : '';

  const reviewBanner =
    stats.needsReviewCount > 0
      ? `
      <div class="review-banner">
        <div class="review-banner-text">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>
          <span>有 <strong>${stats.needsReviewCount} 筆</strong> AI 自動分類信心度較低的帳目待你確認，確認後系統會自動記住商戶規則。</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-triage-inbox" class="btn btn-sm btn-primary" type="button">⚡ 快速核對</button>
          <button id="btn-goto-review" class="btn btn-sm" type="button" style="border-color:rgba(245,158,11,0.45);color:#FCD34D;">前往列表</button>
        </div>
      </div>
    `
      : '';

  const legendHtml = stats.categoryBreakdown.length
    ? stats.categoryBreakdown
        .map((c) => {
          const meta = getCategoryMeta(c.category);
          return `
          <button class="legend-row" data-cat-jump="${escapeHtml(c.category)}" type="button" aria-label="篩選 ${escapeHtml(c.category)} 明細">
            <div class="legend-left">
              <span class="legend-dot" style="background:${meta.color}"></span>
              <span>${escapeHtml(c.category)}</span>
            </div>
            <div class="num" style="color:var(--text-secondary);">
              <strong style="color:var(--text-primary);">${formatHKD(c.amount, { decimals: 0 })}</strong>
              <span style="margin-left:6px;font-size:11px;">${c.pctOfExpense}%</span>
            </div>
          </button>
        `;
        })
        .join('')
    : `<div class="empty-state" style="padding:18px 0;">本月暫無支出紀錄</div>`;

  // Budget items sorted by usage % desc
  const budgetRows = getActiveCategories().map((cat) => {
    const b = state.budgets.find((item) => item.category === cat.id);
    const limit = b ? Number(b.monthly_limit_hkd) : 0;
    const found = stats.categoryBreakdown.find((c) => c.category === cat.id);
    const spent = found ? found.amount : 0;
    const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
    const realPct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
    return { cat, limit, spent, pct, realPct, pace: paceByCategory.get(cat.id) };
  })
    .filter((r) => r.limit > 0 || r.spent > 0)
    .sort((a, b) => b.realPct - a.realPct);


  const renderBudgetRow = ({ cat, limit, spent, pct, realPct, pace }) => {
    const cls = realPct >= 100 ? 'over' : realPct >= (state.budgets.find((b) => b.category === cat.id)?.alert_threshold_pct || 80) ? 'warn' : 'safe';
    return `
      <div class="budget-item">
        <div class="budget-top">
          <span class="budget-cat"><span style="color:${cat.color};display:inline-flex;">${renderCategoryIcon(cat.id, 15)}</span>${cat.label}</span>
          <span class="num" style="font-weight:600;color:${cls === 'over' ? '#FDA4AF' : 'var(--text-primary)'};">${limit > 0 ? `${realPct}%` : '無上限'}</span>
        </div>
        <div class="progress-track"><div class="progress-fill ${cls}" style="width:${limit > 0 ? pct : 0}%"></div></div>
        <div class="budget-foot num"><span>已用 ${formatHKD(spent, { decimals: 0 })}</span><span>${limit > 0 ? `上限 ${formatHKD(limit, { decimals: 0 })}` : '點擊調整'}</span></div>
        ${pace && limit > 0 ? `<div class="budget-pace num ${pace.status}">${pace.status === 'over' ? '已超支' : pace.status === 'fast' ? '用得較快' : pace.status === 'on_track' ? '接近時間進度' : '進度健康'} · 按現速預計 ${formatHKD(pace.projectedSpendHkd, { decimals: 0 })} · 每日尚可 ${formatHKD(pace.dailyAllowanceHkd, { signed: true, decimals: 0 })}</div>` : ''}
      </div>`;
  };
  const renderTimelineEvent = (event) => `
    <button class="cashflow-event" type="button" data-cashflow-kind="${escapeHtml(event.kind)}">
      <span class="cashflow-event-date num">${escapeHtml(event.date.slice(5))}</span>
      <span class="cashflow-event-main"><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(event.note || '')}</small></span>
      <span class="cashflow-event-amount num ${event.direction === 'in' ? 'positive' : event.direction === 'out' ? 'negative' : ''}">${event.amountHkd ? formatHKD(event.direction === 'out' ? -event.amountHkd : event.amountHkd, { signed: true, decimals: 0 }) : '—'}</span>
    </button>`;

  const cashFlowHtml = `
    <section class="cashflow-grid" aria-label="現金流預測">
      ${collapsibleSection({
        id: 'overview.cashflow-summary',
        title: '現金流摘要（估算）',
        subtitle: `${forecast.safeToSpendBasis === 'budget' ? '以分類預算餘額為主' : '未有足夠預算，改以收入及目標儲蓄率估算'} · 信心 ${forecast.confidenceScore}%（${forecast.confidence === 'high' ? '高' : forecast.confidence === 'medium' ? '中' : '低'}）`,
        badge: `<span class="tag ${forecast.safeToSpendTotal < 0 ? 'review' : 'aa'}">估算</span>`,
        defaultOpen: false,
        className: 'cashflow-summary-card',
        summary: `
          <div class="cashflow-summary-grid">
            <div class="cashflow-metric">
              <div class="cashflow-metric-label">仲可以安全使幾多</div>
              <div class="cashflow-safe num">${formatHKD(forecast.safeToSpendTotal, { signed: true, decimals: 0 })}</div>
              <div class="cashflow-sub num">平均每日 ${formatHKD(forecast.safeToSpendPerDay, { signed: true, decimals: 0 })} · 尚餘 ${forecast.remainingDays} 日</div>
            </div>
            <div class="cashflow-metric">
              <div class="cashflow-metric-label">預計月尾淨結餘</div>
              <div class="cashflow-projection-value num">${formatHKD(forecast.projectedMonthEndNetHkd, { signed: true, decimals: 0 })}</div>
              <div class="cashflow-sub num">範圍 ${formatHKD(forecast.projectedRangeLowHkd, { signed: true, decimals: 0 })} 至 ${formatHKD(forecast.projectedRangeHighHkd, { signed: true, decimals: 0 })}</div>
            </div>
          </div>
          ${forecast.overdueIncomeHkd > 0 ? `<div class="cashflow-warning">固定收入有 ${formatHKD(forecast.overdueIncomeHkd, { decimals: 0 })} 已過預計日期但未入帳，未計入實際收入。</div>` : ''}`,
        content: `
          <ul class="cashflow-assumptions">
            <li>已入帳收入 ${formatHKD(forecast.incomeReceivedHkd, { decimals: 0 })}；尚待固定收入 ${formatHKD(forecast.expectedIncomeRemainingHkd, { decimals: 0 })}（只作預測）</li>
            <li>本月已支出／投資 ${formatHKD(forecast.expenseMtdHkd + forecast.investmentMtdHkd, { decimals: 0 })}；尚餘固定承擔 ${formatHKD(forecast.remainingRecurringExpenseHkd + forecast.remainingRecurringInvestmentHkd, { decimals: 0 })}</li>
            <li>預算總額 ${formatHKD(forecast.budgetTotalHkd, { decimals: 0 })}；預算餘額 ${formatHKD(forecast.budgetHeadroomHkd, { signed: true, decimals: 0 })}</li>
            <li>信用卡還款屬現金流安排，唔會同已入帳消費重複扣減。</li>
            ${forecast.assumptions.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
          </ul>`
      })}
      ${collapsibleSection({
        id: 'overview.cashflow-timeline-more',
        title: '未來 14 日現金流',
        subtitle: '固定收入／支出、月結單、AA 同稅務預留',
        defaultOpen: false,
        className: 'cashflow-timeline-card',
        summary: forecast.timeline.length
          ? `<div class="cashflow-timeline">${forecast.timeline.slice(0, 3).map(renderTimelineEvent).join('')}</div>${forecast.timeline.length > 3 ? `<div class="cashflow-sub">另有 ${forecast.timeline.length - 3} 項，按「打開」查看全部。</div>` : ''}`
          : '<div class="empty-state">未來 14 日未有已知現金流事件</div>',
        content: forecast.timeline.length > 3
          ? `<div class="cashflow-timeline">${forecast.timeline.slice(3).map(renderTimelineEvent).join('')}</div>`
          : '<div class="cashflow-sub">已顯示全部已知事件。</div>'
      })}
    </section>
  `;
  root.innerHTML = `
    ${healthStrip}
    ${reviewBanner}
    ${cashFlowHtml}
    <div class="bento-hero">
      <div class="card hero-card">
        <div class="hero-top">
          <div>
            <div class="hero-label">本月個人淨支出 (${state.yearMonth})</div>
            <div class="hero-amount num">${formatHKD(stats.totalExpense)}</div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              ${momHtml}
              ${
                stats.totalInvestment > 0
                  ? `<span class="tag investment">本月投資撥備 ${formatHKD(stats.totalInvestment, { decimals: 0 })}</span>`
                  : ''
              }
              ${
                splitSummary.totalPending > 0
                  ? `<button id="btn-hero-pending-aa" class="tag review" type="button" style="border:none;cursor:pointer;">待收 AA ${formatHKD(splitSummary.totalPending, { decimals: 0 })}</button>`
                  : ''
              }
              ${
                stats.hasTaxReserve
                  ? `<span class="tag aa">稅後儲蓄口徑（已預扣 ${formatHKD(stats.estimatedTax, { decimals: 0 })}）</span>`
                  : ''
              }
            </div>
          </div>
          ${renderSavingsRing(stats.savingsRate)}
        </div>

        <div class="hero-stats-row">
          <div>
            <div class="mini-stat-label">${stats.hasTaxReserve ? '本月收入 (稅後)' : '本月收入'}</div>
            <div class="mini-stat-val income num">${formatHKD(stats.hasTaxReserve ? stats.afterTaxIncome : stats.totalIncome, { decimals: 0 })}</div>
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

      ${collapsibleSection({
        id: 'overview.insights',
        title: 'AI 消費洞察',
        subtitle: insights.length ? `${insights.length} 項重點` : '暫無洞察',
        defaultOpen: false,
        className: 'insight-card',
        headerActions: `<button id="btn-refresh-insight" class="btn btn-sm" type="button">${state.mode === 'live' ? 'Gemini 深度分析' : '即時分析'}</button>`,
        summary: insights.length ? escapeHtml(insights[0]) : '暫無消費洞察',
        content: `<ul class="insight-list">${insights.map((line) => `<li class="insight-item"><span class="insight-bullet"></span><span>${escapeHtml(line)}</span></li>`).join('')}</ul>`
      })}
    </div>

    <div class="grid-2">
      ${collapsibleSection({
        id: 'overview.category-breakdown',
        title: '分類支出佔比',
        subtitle: '點擊圖例可篩選明細',
        defaultOpen: true,
        summary: stats.categoryBreakdown.length ? `最高分類：${escapeHtml(stats.categoryBreakdown[0].category)} <span class="num">${formatHKD(stats.categoryBreakdown[0].amount, { decimals: 0 })}</span>（${stats.categoryBreakdown[0].pctOfExpense}%）` : '本月暫無支出紀錄',
        content: `
          <div class="donut-wrap">
            <div class="donut-canvas-wrap">
              <canvas id="chart-donut"></canvas>
              <div class="donut-center"><span style="font-size:11px;color:var(--text-muted);">總計</span><span class="num" style="font-size:15px;font-weight:700;">${formatHKD(stats.totalExpense, { decimals: 0 })}</span></div>
            </div>
            <div class="donut-legend">${legendHtml}</div>
          </div>`
      })}
      ${collapsibleSection({
        id: 'overview.daily-trend',
        title: '每日消費趨勢',
        subtitle: `${stats.count} 筆紀錄`,
        defaultOpen: false,
        summary: `本月個人淨支出 <span class="num">${formatHKD(stats.totalExpense, { decimals: 0 })}</span>`,
        content: '<div class="chart-box"><canvas id="chart-daily"></canvas></div>'
      })}
    </div>
    ${collapsibleSection({
      id: 'overview.budget-pace-more',
      title: '分類預算進度',
      subtitle: budgetRows.length ? `先顯示最需要留意嘅 ${Math.min(3, budgetRows.length)} 個分類` : '未有預算或支出',
      defaultOpen: false,
      headerActions: '<button id="btn-edit-budgets" class="btn btn-sm" type="button">調整預算</button>',
      summary: budgetRows.length ? `<div class="budget-grid">${budgetRows.slice(0, 3).map(renderBudgetRow).join('')}</div>${budgetRows.length > 3 ? `<div class="cashflow-sub">另有 ${budgetRows.length - 3} 個分類，按「打開」查看全部。</div>` : ''}` : '<div class="empty-state">未有分類預算進度</div>',
      content: budgetRows.length > 3 ? `<div class="budget-grid overview-budget-more">${budgetRows.slice(3).map(renderBudgetRow).join('')}</div>` : '<div class="cashflow-sub">已顯示全部預算分類。</div>'
    })}
  `;

  root.querySelectorAll('[data-cashflow-kind]').forEach((btn) => btn.addEventListener('click', () => {
    const kind = btn.dataset.cashflowKind;
    if (kind === 'statement_due' || kind === 'statement_close' || kind.startsWith('recurring')) setView('analytics');
    else if (kind === 'aa_pending') { state.filters.aa = 'pending'; state.filters.scope = 'all'; setView('ledger'); }
    else { state.settingsGroup = 'finance'; state.settingsFocusId = 'settings.tax-reserve'; setView('settings'); }
  }));
  bindCollapsibles(root, ({ id, open }) => {
    if (!open) return;
    if (id === 'overview.category-breakdown') {
      renderCategoryDonut(document.getElementById('chart-donut'), stats.categoryBreakdown, (cat) => {
        state.filters.category = cat;
        setView('ledger');
      });
    }
    if (id === 'overview.daily-trend') {
      renderDailyTrendChart(document.getElementById('chart-daily'), stats.dailySeries);
    }
  });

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

  const pendingAaBtn = document.getElementById('btn-hero-pending-aa');
  if (pendingAaBtn) {
    pendingAaBtn.addEventListener('click', () => {
      setView('analytics');
    });
  }

  document.getElementById('btn-automation-health')?.addEventListener('click', () => {
    openAutomationHealthModal();
  });

  document.getElementById('btn-triage-inbox')?.addEventListener('click', () => {
    openTriageModal();
  });

  document.querySelectorAll('[data-cat-jump]').forEach((el) => {
    el.addEventListener('click', () => {
      state.filters.category = el.dataset.catJump;
      setView('ledger');
    });
  });

  document.getElementById('btn-edit-budgets').addEventListener('click', () => {
    state.settingsGroup = 'finance';
    state.settingsFocusId = 'settings.budgets';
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
