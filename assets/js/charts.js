import { getCategoryMeta, getPaymentMethodColor, getSourceMeta, formatHKD } from './config.js';

const chartRegistry = new Map();

function destroyExisting(canvas) {
  if (!canvas) return;
  const prev = chartRegistry.get(canvas.id);
  if (prev) {
    prev.destroy();
    chartRegistry.delete(canvas.id);
  }
}

function getChartLib() {
  return typeof window !== 'undefined' ? window.Chart : null;
}

const TOOLTIP_STYLE = {
  backgroundColor: 'rgba(13, 18, 29, 0.94)',
  titleColor: '#F8FAFC',
  bodyColor: '#CBD5E1',
  borderColor: 'rgba(255, 255, 255, 0.12)',
  borderWidth: 1,
  padding: 12,
  cornerRadius: 12,
  displayColors: true,
  boxPadding: 5
};

export function renderCategoryDonut(canvas, breakdown = [], onSelectCategory) {
  const Chart = getChartLib();
  if (!Chart || !canvas) return;
  destroyExisting(canvas);

  const nonZero = breakdown.filter((b) => b.amount > 0);
  const labels = nonZero.length ? nonZero.map((b) => b.category) : ['暫無支出'];
  const values = nonZero.length ? nonZero.map((b) => b.amount) : [1];
  const colors = nonZero.length
    ? nonZero.map((b) => getCategoryMeta(b.category).color)
    : ['rgba(148, 163, 184, 0.18)'];

  const chart = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [
        {
          data: values,
          backgroundColor: colors,
          borderColor: '#0B101C',
          borderWidth: 3,
          hoverOffset: 8,
          borderRadius: 4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '72%',
      onClick: (_, elements) => {
        if (elements && elements.length > 0 && nonZero.length > 0 && onSelectCategory) {
          const item = nonZero[elements[0].index];
          if (item) onSelectCategory(item.category);
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...TOOLTIP_STYLE,
          callbacks: {
            label: (ctx) => {
              if (!nonZero.length) return ' 暫無消費紀錄';
              const item = nonZero[ctx.dataIndex];
              return ` ${item.category}: ${formatHKD(item.amount)} (${item.pctOfExpense}%)`;
            }
          }
        }
      }
    }
  });

  chartRegistry.set(canvas.id, chart);
}

export function renderDailyTrendChart(canvas, dailySeries = []) {
  const Chart = getChartLib();
  if (!Chart || !canvas) return;
  destroyExisting(canvas);

  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height || 220);
  gradient.addColorStop(0, 'rgba(16, 185, 129, 0.42)');
  gradient.addColorStop(1, 'rgba(16, 185, 129, 0.02)');

  const chart = new Chart(canvas, {
    type: 'line',
    data: {
      labels: dailySeries.map((d) => `${d.day}日`),
      datasets: [
        {
          label: '每日淨支出',
          data: dailySeries.map((d) => d.amount),
          borderColor: '#10B981',
          borderWidth: 2.2,
          backgroundColor: gradient,
          fill: true,
          tension: 0.35,
          pointRadius: (ctx2) => (ctx2.raw > 0 ? 3 : 0),
          pointHoverRadius: 5,
          pointBackgroundColor: '#34D399',
          pointBorderColor: '#06080E',
          pointBorderWidth: 1.5
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: '#64748B',
            maxTicksLimit: 8,
            font: { size: 11 }
          }
        },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(255, 255, 255, 0.05)', tickBorderDash: [4, 4] },
          border: { display: false },
          ticks: {
            color: '#64748B',
            font: { size: 11 },
            callback: (v) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`)
          }
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...TOOLTIP_STYLE,
          callbacks: {
            label: (c) => ` 支出: ${formatHKD(c.raw)}`
          }
        }
      }
    }
  });

  chartRegistry.set(canvas.id, chart);
}

export function renderSixMonthChart(canvas, monthlySeries = []) {
  const Chart = getChartLib();
  if (!Chart || !canvas) return;
  destroyExisting(canvas);

  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: monthlySeries.map((m) => m.label),
      datasets: [
        {
          label: '收入',
          data: monthlySeries.map((m) => m.income),
          backgroundColor: 'rgba(16, 185, 129, 0.72)',
          borderRadius: 6,
          barPercentage: 0.6
        },
        {
          label: '淨支出',
          data: monthlySeries.map((m) => m.expense),
          backgroundColor: 'rgba(99, 102, 241, 0.78)',
          borderRadius: 6,
          barPercentage: 0.6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#94A3B8', font: { size: 11 } }
        },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          border: { display: false },
          ticks: {
            color: '#64748B',
            font: { size: 11 },
            callback: (v) => (v >= 1000 ? `$${(v / 1000).toFixed(0)}k` : `$${v}`)
          }
        }
      },
      plugins: {
        legend: {
          labels: { color: '#CBD5E1', boxWidth: 10, boxHeight: 10, usePointStyle: true }
        },
        tooltip: {
          ...TOOLTIP_STYLE,
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${formatHKD(c.raw)}`
          }
        }
      }
    }
  });

  chartRegistry.set(canvas.id, chart);
}

export function renderPaymentMethodChart(canvas, paymentBreakdown = [], mode = 'method') {
  const Chart = getChartLib();
  if (!Chart || !canvas) return;
  destroyExisting(canvas);

  const items = paymentBreakdown.length
    ? paymentBreakdown
    : [{ method: '暫無支出', label: '暫無支出', source: 'manual', amount: 0, pct: 0 }];

  const isSource = mode === 'source';
  const labels = items.map((p) => (isSource ? (p.label || getSourceMeta(p.source).label) : (p.method || p.label || getSourceMeta(p.source).label)));
  const colors = items.map((p, idx) => (isSource ? getSourceMeta(p.source).color : getPaymentMethodColor(labels[idx], idx)));

  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: '消費金額 (HKD)',
          data: items.map((p) => p.amount),
          backgroundColor: colors,
          borderRadius: 8,
          barThickness: 18
        }
      ]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          border: { display: false },
          ticks: {
            color: '#64748B',
            font: { size: 11 },
            callback: (v) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`)
          }
        },
        y: {
          grid: { display: false },
          ticks: { color: '#E2E8F0', font: { size: 12 } }
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...TOOLTIP_STYLE,
          callbacks: {
            label: (c) => {
              const p = items[c.dataIndex];
              return ` ${formatHKD(c.raw)} (${p ? p.pct : 0}%)`;
            }
          }
        }
      }
    }
  });

  chartRegistry.set(canvas.id, chart);
}
