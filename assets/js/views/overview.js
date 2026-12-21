import { formatHKD, formatHktDate, getActiveCategories, getCategoryMeta, renderCategoryIcon } from '../config.js';
import { computeBalanceSheet, computeBudgetPace, computeCashFlowForecast, computeFinancialWeather, computeMonthlyStats, computeSplitSummary, detectRecurringCandidates, detectSubscriptionPriceChanges, generateLocalInsights } from '../parser-core.js';
import { LedgerApi } from '../api.js';
import { renderCategoryDonut, renderDailyTrendChart } from '../charts.js';
import { escapeHtml, renderCurrentView, setView, shiftMonth, showToast, state } from '../state.js';
import { openAutomationHealthModal, openRecurringModal, openTriageModal } from '../components/modals.js';
import { bindCollapsibles, collapsibleBodyId, collapsibleSection, collapsibleToggleHtml, isCollapsibleOpen, setCollapsibleOpen } from '../collapsible.js';

function renderSavingsRing(savingsRate) {
  const clamped = Math.max(0, Math.min(100, savingsRate));
  const r = 38;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  const color = savingsRate >= 20 ? '#10B981' : savingsRate > 0 ? '#F59E0B' : '#F43F5E';

  return `
    <div class="savings-ring-wrap">
      <svg width="94" height="94" viewBox="0 0 94 94">
        <circle cx="47" cy="47" r="${r}" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="8" />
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
  const todayStr = formatHktDate();
  const prevYm = shiftMonth(state.yearMonth, -1);
  const stats = computeMonthlyStats(state.transactions, state.budgets, state.yearMonth, state.taxReserve);
  const prevStats = computeMonthlyStats(state.transactions, state.budgets, prevYm, state.taxReserve);
  const splitSummary = computeSplitSummary(state.transactions);
  const balanceSheet = computeBalanceSheet({
    snapshots: state.netWorthSnapshots || [],
    config: state.balanceSheetConfig,
    ibkrPortfolio: state.ibkrPortfolio,
    transactions: state.transactions,
    statements: state.statements || [],
    accounts: state.accounts || [],
    fxRates: state.fxRates,
    referenceDate: todayStr
  });
  const forecast = computeCashFlowForecast({
    transactions: state.transactions,
    budgets: state.budgets,
    recurring: state.recurring,
    accounts: state.accounts,
    statements: state.statements,
    taxReserve: state.taxReserve,
    referenceDate: todayStr,
    yearMonth: state.yearMonth
  });
  const budgetPace = computeBudgetPace(state.transactions, state.budgets, todayStr);
  const paceByCategory = new Map(budgetPace.map((item) => [item.category, item]));
  const weather = computeFinancialWeather({
    stats,
    forecast,
    statements: state.statements || [],
    budgets: state.budgets || [],
    todayHkt: todayStr,
    savingsTargetPct: 20
  });
  const weatherOpen = isCollapsibleOpen('overview.health-weather', false);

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
  const copilotCandidates = detectRecurringCandidates(state.transactions, state.recurring, { limit: 3 });
  const copilotPriceChanges = detectSubscriptionPriceChanges(state.transactions, state.recurring, { limit: 3 });

  const health = state.automationHealth;
  const gmailHealth = health && Array.isArray(health.sources)
    ? health.sources.find((source) => source.source === 'gmail')
    : null;
  const healthProblem = Boolean(health && (health.overallStatus === 'error' || health.overallStatus === 'warning'));
  const healthStrip = healthProblem ? `
    <button id="btn-automation-health" class="automation-health-strip health-${escapeHtml(health.overallStatus || 'warning')}" type="button">
      <span class="health-dot" aria-hidden="true"></span>
      <span class="automation-health-text">
        <strong>${escapeHtml(gmailHealth && (gmailHealth.status === 'error' || gmailHealth.status === 'warning') ? gmailHealth.message : '自動入帳需要注意')}</strong> · 查看詳情
      </span>
      <span class="automation-health-chevron" aria-hidden="true">›</span>
    </button>
  ` : '';

  const reviewBanner =
    stats.needsReviewCount > 0
      ? `
      <div class="review-banner">
        <div class="review-banner-text">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>
          <span>有 <strong>${stats.needsReviewCount} 筆</strong>待核對帳目</span>
        </div>
        <div class="review-banner-actions">
          <button id="btn-triage-inbox" class="btn btn-sm btn-primary" type="button">⚡ 快速核對</button>
          <button id="btn-goto-review" class="btn btn-sm review-banner-list-btn" type="button">列表</button>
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
            <div class="num legend-right">
              <strong>${formatHKD(c.amount, { decimals: 0 })}</strong>
              <span class="legend-pct">${c.pctOfExpense}%</span>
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
    const paceLabel = pace
      ? (pace.status === 'over'
          ? `已超支 · 預計 ${formatHKD(pace.projectedSpendHkd, { decimals: 0 })}`
          : pace.status === 'fast'
            ? '用得較快'
            : pace.status === 'on_track'
              ? '接近進度'
              : '進度健康')
      : '';
    return `
      <div class="budget-item">
        <div class="budget-top">
          <span class="budget-cat"><span style="color:${cat.color};display:inline-flex;">${renderCategoryIcon(cat.id, 15)}</span>${escapeHtml(cat.label)}</span>
          <span class="num" style="font-weight:600;color:${cls === 'over' ? 'var(--text-rose)' : 'var(--text-primary)'};">${limit > 0 ? `${realPct}%` : '無上限'}</span>
        </div>
        <div class="progress-track"><div class="progress-fill ${cls}" style="width:${limit > 0 ? pct : 0}%"></div></div>
        <div class="budget-foot num"><span>已用 ${formatHKD(spent, { decimals: 0 })}</span><span>${limit > 0 ? `上限 ${formatHKD(limit, { decimals: 0 })}` : '點擊調整'}</span></div>
        ${pace && limit > 0 ? `<div class="budget-pace num ${pace.status}"><span>${paceLabel}</span><span>日均尚可 ${formatHKD(pace.dailyAllowanceHkd, { signed: true, decimals: 0 })}</span></div>` : ''}
      </div>`;
  };

  const renderTimelineEvent = (event) => `
    <button class="cashflow-event" type="button" data-cashflow-kind="${escapeHtml(event.kind)}">
      <span class="cashflow-event-date num">${escapeHtml(event.date.slice(5))}</span>
      <span class="cashflow-event-main"><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(event.note || '')}</small></span>
      <span class="cashflow-event-amount num ${event.direction === 'in' ? 'positive' : event.direction === 'out' ? 'negative' : ''}">${event.amountHkd ? formatHKD(event.direction === 'out' ? -event.amountHkd : event.amountHkd, { signed: true, decimals: 0 }) : '—'}</span>
    </button>`;

  const safeOpen = isCollapsibleOpen('overview.cashflow-summary', false);
  const budgetMoreOpen = isCollapsibleOpen('overview.budget-pace-more', false);
  const hasMoreBudgets = budgetRows.length > 3;
  const nextTimelineEvent = forecast.timeline[0] || null;
  const timelineSummaryText = nextTimelineEvent
    ? `${forecast.timeline.length} 項事件 · 下一項 ${escapeHtml(nextTimelineEvent.date.slice(5))} ${escapeHtml(nextTimelineEvent.title)}${nextTimelineEvent.amountHkd ? ` <span class="num">${formatHKD(nextTimelineEvent.direction === 'out' ? -nextTimelineEvent.amountHkd : nextTimelineEvent.amountHkd, { signed: true, decimals: 0 })}</span>` : ''}`
    : '未來 14 日未有已知現金流事件';

  const nwMode = ['net', 'assets', 'liabilities'].includes(state.netWorthHeroMode) ? state.netWorthHeroMode : 'net';
  const nwMeta = nwMode === 'assets'
    ? { label: '總資產', value: balanceSheet.totalAssetsHkd, signed: false, color: 'var(--text-sky)' }
    : nwMode === 'liabilities'
      ? { label: '總負債', value: balanceSheet.totalLiabilitiesHkd, signed: false, color: 'var(--text-rose)' }
      : { label: '資產淨值', value: balanceSheet.netWorthHkd, signed: balanceSheet.netWorthHkd < 0, color: balanceSheet.netWorthHkd >= 0 ? 'var(--text-emerald)' : 'var(--text-rose)' };
  const nwMomBadge = balanceSheet.momDeltaHkd !== null
    ? `<span class="mom-badge ${balanceSheet.momDeltaHkd >= 0 ? 'down' : 'up'}">${balanceSheet.momDeltaHkd >= 0 ? '▲' : '▼'} 較上月 ${formatHKD(balanceSheet.momDeltaHkd, { signed: true, decimals: 0 })}</span>`
    : '';
  const overviewNetWorthCard = balanceSheet.hasData
    ? `
      <section class="card overview-nw-card" id="overview-net-worth-card">
        <div class="overview-nw-left">
          <button id="btn-ov-nw-cycle" class="overview-nw-cycle-btn" type="button" aria-label="切換顯示資產淨值、總資產或總負債">
            <span class="overview-nw-kicker">
              <span>${nwMeta.label}</span>
              <span class="overview-nw-hint">點擊切換</span>
            </span>
            <strong class="overview-nw-amount num" style="color:${nwMeta.color};">${nwMode === 'liabilities' && nwMeta.value > 0 ? '−' : ''}${formatHKD(nwMeta.value, { signed: nwMeta.signed, decimals: 0 })}</strong>
          </button>
          <div class="overview-nw-meta">
            ${nwMomBadge}
            <span class="pill num" style="font-size:11px;padding:2px 8px;">負債比 ${balanceSheet.debtToAssetRatioPct}%</span>
            ${state.ibkrPortfolio && balanceSheet.config.includeIbkrPortfolio ? `<span class="tag investment" style="font-size:11px;padding:2px 8px;">IBKR 已連動</span>` : ''}
          </div>
        </div>
        <button id="btn-ov-goto-wealth" class="btn btn-sm" type="button">資產負債表 ›</button>
      </section>
    `
    : `
      <section class="card overview-nw-card overview-nw-empty" id="overview-net-worth-card">
        <div class="overview-nw-left">
          <div class="overview-nw-kicker"><span>個人資產負債表</span></div>
          <div style="font-size:13px;color:var(--text-secondary);">一次掌握存款、IBKR ETF 持倉與負債總覽</div>
        </div>
        <button id="btn-ov-goto-wealth" class="btn btn-sm btn-primary" type="button">開始建立 ›</button>
      </section>
    `;

  root.innerHTML = `
    ${healthStrip}

    <section class="card hero-card hero-weather-${escapeHtml(weather.level)}">
      <div class="hero-top">
        <div>
          <div class="hero-label">本月個人淨支出 (${escapeHtml(state.yearMonth)})</div>
          <div class="hero-amount num">${formatHKD(stats.totalExpense)}</div>
          <div class="hero-badges">
            <button id="btn-hero-weather" class="weather-pill weather-${escapeHtml(weather.level)}" type="button" aria-expanded="${weatherOpen ? 'true' : 'false'}" aria-controls="overview-weather-panel" title="${escapeHtml(weather.summary)}">
              <span aria-hidden="true">${weather.icon}</span>
              <span>${escapeHtml(weather.label)}</span>
              <svg class="weather-pill-chevron ${weatherOpen ? 'is-open' : ''}" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
            </button>
            ${momHtml}
            ${
              stats.totalInvestment > 0
                ? `<span class="tag investment">投資撥備 ${formatHKD(stats.totalInvestment, { decimals: 0 })}</span>`
                : ''
            }
            ${
              splitSummary.totalPending > 0
                ? `<button id="btn-hero-pending-aa" class="tag review" type="button" style="border:none;cursor:pointer;">待收 AA ${formatHKD(splitSummary.totalPending, { decimals: 0 })}</button>`
                : ''
            }
            ${
              stats.hasTaxReserve
                ? `<span class="tag aa">稅後口徑 · 已預扣 ${formatHKD(stats.estimatedTax, { decimals: 0 })}</span>`
                : ''
            }
          </div>
        </div>
        ${renderSavingsRing(stats.savingsRate)}
      </div>

      <div id="overview-weather-panel" class="hero-weather-panel" ${weatherOpen ? '' : 'hidden'}>
        <div class="hero-weather-summary">${escapeHtml(weather.summary)}</div>
        <div class="hero-weather-reasons">
          ${weather.reasons.map((r) => `
            <div class="weather-reason-row">
              <span class="weather-dot weather-dot-${escapeHtml(r.status)}" aria-hidden="true"></span>
              <div class="weather-reason-text">
                <strong>${escapeHtml(r.title)}</strong>
                <span>${escapeHtml(r.detail)}</span>
              </div>
            </div>
          `).join('')}
        </div>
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
          <div class="mini-stat-label">內部轉帳</div>
          <div class="mini-stat-val num" style="color:var(--text-secondary);">${formatHKD(stats.transferTotal, { decimals: 0 })}</div>
        </div>
      </div>

      <div class="hero-safe-strip collapsible-item ${safeOpen ? 'is-open' : 'is-closed'}" data-collapsible-id="overview.cashflow-summary">
        <div class="collapsible-inline-toggle-row hero-safe-row">
          <div class="hero-safe-metrics">
            <span class="hero-safe-item">
              <span class="hero-safe-label">安全可使</span>
              <strong class="num ${forecast.safeToSpendTotal >= 0 ? 'positive' : 'negative'}">${formatHKD(forecast.safeToSpendTotal, { signed: true, decimals: 0 })}</strong>
            </span>
            <span class="hero-safe-sep" aria-hidden="true">·</span>
            <span class="hero-safe-item">
              <span class="hero-safe-label">日均</span>
              <span class="num">${formatHKD(forecast.safeToSpendPerDay, { signed: true, decimals: 0 })}</span>
            </span>
            <span class="hero-safe-sep" aria-hidden="true">·</span>
            <span class="hero-safe-item">
              <span class="hero-safe-label">月尾預計</span>
              <span class="num">${formatHKD(forecast.projectedMonthEndNetHkd, { signed: true, decimals: 0 })}</span>
            </span>
          </div>
          ${collapsibleToggleHtml('overview.cashflow-summary', safeOpen, { title: '現金流預測明細' })}
        </div>
        ${forecast.overdueIncomeHkd > 0 ? `<div class="cashflow-warning hero-safe-warning">固定收入有 ${formatHKD(forecast.overdueIncomeHkd, { decimals: 0 })} 已過預計日期但未入帳，未計入實際收入。</div>` : ''}
        <div class="collapsible-body hero-safe-details" id="${collapsibleBodyId('overview.cashflow-summary')}" ${safeOpen ? '' : 'hidden'}>
          <div class="hero-safe-meta">
            ${forecast.safeToSpendBasis === 'budget' ? '以分類預算餘額為主' : '以收入及目標儲蓄率估算'} · 尚餘 ${forecast.remainingDays} 日 · 預計範圍 ${formatHKD(forecast.projectedRangeLowHkd, { signed: true, decimals: 0 })} 至 ${formatHKD(forecast.projectedRangeHighHkd, { signed: true, decimals: 0 })} · 信心 ${forecast.confidenceScore}%
          </div>
          <ul class="cashflow-assumptions">
            <li>已入帳收入 ${formatHKD(forecast.incomeReceivedHkd, { decimals: 0 })}；尚待固定收入 ${formatHKD(forecast.expectedIncomeRemainingHkd, { decimals: 0 })}（只作預測）</li>
            <li>本月已支出／投資 ${formatHKD(forecast.expenseMtdHkd + forecast.investmentMtdHkd, { decimals: 0 })}；尚餘固定承擔 ${formatHKD(forecast.remainingRecurringExpenseHkd + forecast.remainingRecurringInvestmentHkd, { decimals: 0 })}</li>
            <li>預算總額 ${formatHKD(forecast.budgetTotalHkd, { decimals: 0 })}；預算餘額 ${formatHKD(forecast.budgetHeadroomHkd, { signed: true, decimals: 0 })}</li>
            <li>信用卡還款屬現金流安排，唔會同已入帳消費重複扣減。</li>
            ${forecast.assumptions.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
          </ul>
        </div>
      </div>
    </section>

    ${reviewBanner}
    ${overviewNetWorthCard}

    <div class="grid-2 overview-primary-grid">
      ${collapsibleSection({
        id: 'overview.category-breakdown',
        title: '分類支出佔比',
        subtitle: '點擊圖例篩選明細',
        defaultOpen: true,
        summary: stats.categoryBreakdown.length ? `最高：${escapeHtml(stats.categoryBreakdown[0].category)} <span class="num">${formatHKD(stats.categoryBreakdown[0].amount, { decimals: 0 })}</span>（${stats.categoryBreakdown[0].pctOfExpense}%）` : '本月暫無支出紀錄',
        content: `
          <div class="donut-wrap">
            <div class="donut-canvas-wrap">
              <canvas id="chart-donut"></canvas>
              <div class="donut-center"><span style="font-size:11px;color:var(--text-muted);">總計</span><span class="num" style="font-size:15px;font-weight:700;">${formatHKD(stats.totalExpense, { decimals: 0 })}</span></div>
            </div>
            <div class="donut-legend">${legendHtml}</div>
          </div>`
      })}

      <section class="card ${hasMoreBudgets ? `collapsible-section ${budgetMoreOpen ? 'is-open' : 'is-closed'}` : ''}" ${hasMoreBudgets ? 'data-collapsible-id="overview.budget-pace-more"' : ''}>
        <div class="card-header ${hasMoreBudgets ? 'collapsible-header' : ''}">
          <div class="${hasMoreBudgets ? 'collapsible-heading' : ''}">
            <h3 class="card-title">分類預算進度</h3>
            <span class="card-subtitle">${budgetRows.length ? `最需留意 Top ${Math.min(3, budgetRows.length)}${hasMoreBudgets ? `（共 ${budgetRows.length} 項）` : ''}` : '未有預算或支出'}</span>
          </div>
          <div class="${hasMoreBudgets ? 'collapsible-header-actions' : ''}">
            <button id="btn-edit-budgets" class="btn btn-sm" type="button">調整預算</button>
            ${hasMoreBudgets ? collapsibleToggleHtml('overview.budget-pace-more', budgetMoreOpen, { title: `其餘 ${budgetRows.length - 3} 個預算分類` }) : ''}
          </div>
        </div>
        ${budgetRows.length ? `<div class="budget-grid overview-budget-top3">${budgetRows.slice(0, 3).map(renderBudgetRow).join('')}</div>` : '<div class="empty-state" style="padding:20px 0;">未有分類預算進度</div>'}
        ${hasMoreBudgets ? `
          <div class="collapsible-body" id="${collapsibleBodyId('overview.budget-pace-more')}" ${budgetMoreOpen ? '' : 'hidden'}>
            <div class="budget-grid overview-budget-more">${budgetRows.slice(3).map(renderBudgetRow).join('')}</div>
          </div>
        ` : ''}
      </section>
    </div>

    <div class="overview-secondary-stack">
      ${collapsibleSection({
        id: 'overview.cashflow-timeline-more',
        title: '未來 14 日現金流',
        defaultOpen: false,
        className: 'cashflow-timeline-card compact-secondary-card',
        summary: timelineSummaryText,
        content: forecast.timeline.length
          ? `<div class="cashflow-timeline">${forecast.timeline.map(renderTimelineEvent).join('')}</div>`
          : '<div class="empty-state" style="padding:16px 0;">未來 14 日未有已知現金流事件</div>'
      })}

      ${collapsibleSection({
        id: 'overview.daily-trend',
        title: '每日消費趨勢',
        defaultOpen: false,
        className: 'compact-secondary-card',
        summary: `${stats.count} 筆紀錄 · 淨支出 <span class="num">${formatHKD(stats.totalExpense, { decimals: 0 })}</span>`,
        content: '<div class="chart-box"><canvas id="chart-daily"></canvas></div>'
      })}

      ${collapsibleSection({
        id: 'overview.insights',
        title: 'AI 消費洞察',
        defaultOpen: false,
        className: 'insight-card compact-secondary-card',
        headerActions: `<button id="btn-refresh-insight" class="btn btn-sm" type="button">${state.mode === 'live' ? 'Gemini 分析' : '更新分析'}</button>`,
        summary: insights.length ? escapeHtml(insights[0]) : '暫無消費洞察',
        content: `
          <ul class="insight-list">${insights.map((line) => `<li class="insight-item"><span class="insight-bullet"></span><span>${escapeHtml(line)}</span></li>`).join('')}</ul>
          ${(copilotCandidates.length || copilotPriceChanges.length) ? `
            <div class="copilot-list overview-copilot-list">
              ${copilotPriceChanges.map((item, i) => `
                <div class="copilot-row is-alert">
                  <div class="copilot-main">
                    <span class="tag review">訂閱加價 +${item.deltaPct}%</span>
                    <strong class="copilot-private">${escapeHtml(item.merchant)}</strong>
                    <small class="num">${formatHKD(item.previousAmountHkd)} → ${formatHKD(item.latestAmountHkd)}</small>
                  </div>
                  <button class="btn btn-sm" type="button" data-ov-copilot-price="${i}">${item.recurringId ? '更新金額' : '加入固定排程'}</button>
                </div>
              `).join('')}
              ${copilotCandidates.map((cand, i) => `
                <div class="copilot-row">
                  <div class="copilot-main">
                    <span class="tag fx">重複開支 · ${cand.monthsCount} 月</span>
                    <strong class="copilot-private">${escapeHtml(cand.merchant)}</strong>
                    <small class="num">每月約 ${cand.day_of_month} 號 · ${formatHKD(cand.amount_hkd)}</small>
                  </div>
                  <button class="btn btn-sm btn-primary" type="button" data-ov-copilot-cand="${i}">加入固定排程</button>
                </div>
              `).join('')}
            </div>
          ` : ''}
        `
      })}
    </div>
  `;

  root.querySelectorAll('[data-cashflow-kind]').forEach((btn) => btn.addEventListener('click', () => {
    const kind = btn.dataset.cashflowKind;
    if (kind === 'statement_due' || kind === 'statement_close' || kind.startsWith('recurring')) {
      state.analyticsSubTab = 'bills';
      setView('analytics');
    } else if (kind === 'aa_pending') {
      state.filters.aa = 'pending';
      state.filters.scope = 'all';
      setView('ledger');
    } else {
      state.settingsGroup = 'finance';
      state.settingsFocusId = 'settings.tax-reserve';
      setView('settings');
    }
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

  if (isCollapsibleOpen('overview.category-breakdown', true)) {
    renderCategoryDonut(document.getElementById('chart-donut'), stats.categoryBreakdown, (cat) => {
      state.filters.category = cat;
      setView('ledger');
    });
  }
  if (isCollapsibleOpen('overview.daily-trend', false)) {
    renderDailyTrendChart(document.getElementById('chart-daily'), stats.dailySeries);
  }

  document.getElementById('btn-goto-review')?.addEventListener('click', () => {
    state.filters.onlyReview = true;
    setView('ledger');
  });

  document.getElementById('btn-hero-weather')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    const panel = document.getElementById('overview-weather-panel');
    if (!panel) return;
    const nextOpen = panel.hidden;
    panel.hidden = !nextOpen;
    btn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    btn.querySelector('.weather-pill-chevron')?.classList.toggle('is-open', nextOpen);
    setCollapsibleOpen('overview.health-weather', nextOpen);
  });

  document.getElementById('btn-hero-pending-aa')?.addEventListener('click', () => {
    state.analyticsSubTab = 'ledgers';
    setView('analytics');
  });

  document.getElementById('btn-ov-nw-cycle')?.addEventListener('click', () => {
    const order = ['net', 'assets', 'liabilities'];
    const idx = order.indexOf(state.netWorthHeroMode);
    state.netWorthHeroMode = order[(idx + 1) % order.length];
    renderCurrentView();
  });

  document.getElementById('btn-ov-goto-wealth')?.addEventListener('click', () => {
    state.analyticsSubTab = 'wealth';
    setView('analytics');
  });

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

  document.getElementById('btn-edit-budgets')?.addEventListener('click', () => {
    state.settingsGroup = 'finance';
    state.settingsFocusId = 'settings.budgets';
    setView('settings');
  });

  root.querySelectorAll('[data-ov-copilot-cand]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cand = copilotCandidates[Number(btn.dataset.ovCopilotCand)];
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

  root.querySelectorAll('[data-ov-copilot-price]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = copilotPriceChanges[Number(btn.dataset.ovCopilotPrice)];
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

  document.getElementById('btn-refresh-insight')?.addEventListener('click', async () => {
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
