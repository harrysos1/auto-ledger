import { formatCurrencyAmount, formatHKD, getCategoryMeta } from '../config.js';
import { computeMonthlyStats, convertToHkd } from '../parser-core.js';
import { LedgerApi } from '../api.js';
import { renderPaymentMethodChart, renderSixMonthChart } from '../charts.js';
import { escapeHtml, shiftMonth, showToast, state } from '../state.js';
import { openConfirmModal, openRecurringModal } from '../components/modals.js';

export function renderAnalytics(root) {
  const stats = computeMonthlyStats(state.transactions, state.budgets, state.yearMonth);

  // Build 6-month series ending at state.yearMonth
  const sixMonths = [];
  for (let i = -5; i <= 0; i++) {
    const ym = shiftMonth(state.yearMonth, i);
    const s = computeMonthlyStats(state.transactions, state.budgets, ym);
    sixMonths.push({ label: ym.slice(2), income: s.totalIncome, expense: s.totalExpense });
  }

  const topMax = stats.topMerchants.length ? stats.topMerchants[0].total : 1;
  const activeRecurring = state.recurring.filter(
    (r) => r.active !== false && String(r.active).toLowerCase() !== 'false'
  );
  const activeExpenseTotal = activeRecurring
    .filter((r) => r.type !== 'investment')
    .reduce((acc, r) => acc + convertToHkd(r.amount, r.currency || 'HKD', state.fxRates).amount_hkd, 0);
  const activeInvestTotal = activeRecurring
    .filter((r) => r.type === 'investment')
    .reduce((acc, r) => acc + convertToHkd(r.amount, r.currency || 'HKD', state.fxRates).amount_hkd, 0);
  const payMode = state.paymentChartMode === 'source' ? 'source' : 'method';
  const activePayBreakdown = payMode === 'source' ? stats.sourceBreakdown : stats.paymentMethodBreakdown;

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
          <div>
            <h3 class="card-title">付款方式佔比</h3>
            <span class="card-subtitle">${state.yearMonth}</span>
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
            <span class="card-subtitle">每月固定支出約 ${formatHKD(activeExpenseTotal, { decimals: 0 })} · 每年約 ${formatHKD(activeExpenseTotal * 12, { decimals: 0 })}${activeInvestTotal > 0 ? ` · 月供投資 ${formatHKD(activeInvestTotal, { decimals: 0 })}` : ''}</span>
          </div>
          <button id="btn-add-recurring" class="btn btn-sm btn-primary" type="button">+ 新增訂閱</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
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
    </div>
  `;

  renderSixMonthChart(document.getElementById('chart-six-month'), sixMonths);
  renderPaymentMethodChart(document.getElementById('chart-payment-methods'), activePayBreakdown, payMode);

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
}
