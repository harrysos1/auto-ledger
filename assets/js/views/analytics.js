import { formatCurrencyAmount, formatHKD, formatHktDate, getCategoryMeta, getCurrentHktYearMonth } from '../config.js';
import {
  computeAccountCycles,
  computePeriodAnalytics,
  computeRangeStats,
  computeRecurringSchedule,
  computeSplitSummary,
  computeTripRollups,
  convertToHkd,
  resolveAnalyticsPeriod
} from '../parser-core.js';
import { exportCsv, exportExcel } from '../exporter.js';
import { LedgerApi } from '../api.js';
import { renderCategoryTrendChart, renderPaymentMethodChart, renderSixMonthChart } from '../charts.js';
import { ensureHistoryLoaded, escapeHtml, setView, showToast, state } from '../state.js';
import { openConfirmModal, openRecurringModal } from '../components/modals.js';
import { openAccountModal, openSettleSplitModal } from '../components/m3-modals.js';

export function renderAnalytics(root) {
  const todayStr = formatHktDate();
  const anchorYm = state.yearMonth || getCurrentHktYearMonth();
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

  root.innerHTML = `
    <div class="card analytics-period-bar" id="analytics-period-bar">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div class="analytics-period-tabs" role="tablist" aria-label="分析時間範圍">
          <button class="mini-seg-tab ${period.preset === 'month' ? 'active' : ''}" data-period-preset="month" type="button">本月</button>
          <button class="mini-seg-tab ${period.preset === '3m' ? 'active' : ''}" data-period-preset="3m" type="button">近3個月</button>
          <button class="mini-seg-tab ${period.preset === '6m' ? 'active' : ''}" data-period-preset="6m" type="button">近6個月</button>
          <button class="mini-seg-tab ${period.preset === 'ytd' ? 'active' : ''}" data-period-preset="ytd" type="button">本年 YTD</button>
          <button class="mini-seg-tab ${period.preset === 'custom' ? 'active' : ''}" data-period-preset="custom" type="button">自訂區間</button>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="tag fx">${escapeHtml(period.label)}</span>
          <span class="pill num" style="font-size:11.5px;padding:4px 10px;">${stats.count} 筆 · ${analytics.activeMonths} 個活躍月</span>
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
            ? `稅後 ${formatHKD(stats.afterTaxIncome, { decimals: 0 })}（預扣 ${formatHKD(stats.estimatedTax, { decimals: 0 })}）`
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
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">${escapeHtml(trendTitle)}</h3>
            <span class="card-subtitle">收入 vs 個人淨支出 vs 投資儲蓄</span>
          </div>
        </div>
        <div class="chart-box"><canvas id="chart-six-month"></canvas></div>
      </div>

      <div class="card">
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

    <div class="grid-2" style="margin-top:16px;">
      <div class="card" id="analytics-category-trend">
        <div class="card-header">
          <div>
            <h3 class="card-title">分類趨勢對比 (Top 5)</h3>
            <span class="card-subtitle">主導分類走勢與最近兩月增減比較</span>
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

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">高頻商戶消費 Top 10</h3>
          <span class="card-subtitle">${escapeHtml(period.label)} · 按個人淨支出排序</span>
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

    <div class="card" style="margin-top:16px;">
      <div class="card-header">
        <div>
          <h3 class="card-title">固定支出與訂閱追蹤</h3>
          <span class="card-subtitle">每月支出約 ${formatHKD(recSchedule.monthlyExpenseHkd, { decimals: 0 })} · 年度約 ${formatHKD(recSchedule.annualExpenseHkd, { decimals: 0 })}${recSchedule.monthlyInvestmentHkd > 0 ? ` · 月供投資 ${formatHKD(recSchedule.monthlyInvestmentHkd, { decimals: 0 })} (年 ${formatHKD(recSchedule.annualInvestmentHkd, { decimals: 0 })})` : ''}</span>
        </div>
        <button id="btn-add-recurring" class="btn btn-sm btn-primary" type="button">+ 新增訂閱</button>
      </div>

      <div class="upcoming-rec-box" id="analytics-upcoming-recurring">
        <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:8px;">未來 14 日即將扣款（${recSchedule.upcoming.length} 項）</div>
        ${
          recSchedule.upcoming.length
            ? `
          <div class="upcoming-rec-list">
            ${recSchedule.upcoming
              .map((u) => `
                <div class="upcoming-rec-item">
                  <div style="display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;">
                    <span class="tag ${u.daysUntil <= 2 ? 'review' : 'fx'} num">${u.daysUntil === 0 ? '今天' : `${u.daysUntil} 日後 (${u.nextDate.slice(5)})`}</span>
                    <strong style="font-size:12.5px;">${escapeHtml(u.name)}</strong>
                    ${u.type === 'investment' ? '<span class="tag investment">投資</span>' : ''}
                  </div>
                  <span class="num" style="font-weight:700;font-size:12.5px;">${formatHKD(u.amountHkd, { decimals: 0 })}</span>
                </div>
              `)
              .join('')}
          </div>
        `
            : '<div style="font-size:12px;color:var(--text-muted);">未來 14 日內沒有排程自動扣款項目</div>'
        }
      </div>

      <div style="display:flex;flex-direction:column;gap:10px;margin-top:12px;">
        ${
          state.recurring.length
            ? state.recurring
                .map((r) => {
                  const isPaused = r.active === false || String(r.active).toLowerCase() === 'false';
                  const isInv = r.type === 'investment';
                  const cur = String(r.currency || 'HKD').toUpperCase();
                  const isFx = cur !== 'HKD';
                  const hkdEst = convertToHkd(r.amount, cur, state.fxRates).amount_hkd;
                  return `
                  <div class="recurring-row ${isPaused ? 'paused' : ''}">
                    <div style="min-width:0;">
                      <div style="font-weight:600;font-size:13.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span>${escapeHtml(r.name)}</span>
                        ${isInv ? '<span class="tag investment">投資儲蓄</span>' : ''}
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

    <div class="grid-2" style="margin-top:16px;">
      <div class="card" id="analytics-account-cycles">
        <div class="card-header">
          <div>
            <h3 class="card-title">卡片與帳戶週期</h3>
            <span class="card-subtitle">依各卡截數日及付款別名自動歸集淨實付</span>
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
              : '<div class="empty-state" style="padding:20px 0;">未有已啟用帳戶，點擊右上角「+ 新增帳戶」設定月結單截數日。</div>'
          }
        </div>
      </div>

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
              : '<div class="empty-state" style="padding:20px 0;">暫無 AA 拆帳紀錄，於記帳或編輯交易填寫「拆帳對象」與「對方應付 AA 金額」即可追蹤。</div>'
          }
        </div>
      </div>
    </div>

    <div class="card" id="analytics-trips-card" style="margin-top:16px;">
      <div class="card-header">
        <div>
          <h3 class="card-title">行程／專案帳本 (#Tags)</h3>
          <span class="card-subtitle">跨月份整合多幣別淨實付總覽${state.defaultTripTag ? ` · 預設記帳標籤 #${escapeHtml(state.defaultTripTag)}` : ''}</span>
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
          : '<div class="empty-state" style="padding:20px 0;">未有 #標籤或行程項目，於快速記帳或批量編輯加入 #標籤即可自動彙總。</div>'
      }
    </div>
  `;

  renderSixMonthChart(document.getElementById('chart-six-month'), periodMonthsSeries);
  renderCategoryTrendChart(document.getElementById('chart-category-trend'), categoryTrend);
  renderPaymentMethodChart(document.getElementById('chart-payment-methods'), activePayBreakdown, payMode);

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

  document.querySelectorAll('[data-period-preset]').forEach((btn) => {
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

  document.querySelectorAll('[data-pay-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.paymentChartMode = btn.dataset.payMode === 'source' ? 'source' : 'method';
      document.querySelectorAll('[data-pay-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      const nextData = state.paymentChartMode === 'source' ? stats.sourceBreakdown : stats.paymentMethodBreakdown;
      renderPaymentMethodChart(document.getElementById('chart-payment-methods'), nextData, state.paymentChartMode);
    });
  });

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

  document.getElementById('btn-analytics-add-acc')?.addEventListener('click', () => {
    openAccountModal(null);
  });

  document.querySelectorAll('[data-edit-acc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const acc = (state.accounts || []).find((a) => a.id === btn.dataset.editAcc);
      if (acc) openAccountModal(acc);
    });
  });

  document.getElementById('btn-open-settle-all')?.addEventListener('click', () => {
    openSettleSplitModal(null, '');
  });

  document.querySelectorAll('[data-settle-person]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openSettleSplitModal(null, btn.dataset.settlePerson || '');
    });
  });

  document.querySelectorAll('[data-jump-tag]').forEach((btn) => {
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

  document.querySelectorAll('[data-export-trip-csv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tag = btn.dataset.exportTripCsv || '';
      const trip = trips.find((t) => t.tag === tag);
      if (!trip || !trip.transactions.length) return;
      const slug = tag.replace(/[^\w\u4e00-\u9fff-]+/g, '_') || 'trip';
      exportCsv(trip.transactions, `trip-${slug}-${formatHktDate()}.csv`);
      showToast(`已匯出 #${tag} CSV（${trip.transactions.length} 筆）`);
    });
  });

  document.querySelectorAll('[data-export-trip-xlsx]').forEach((btn) => {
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
