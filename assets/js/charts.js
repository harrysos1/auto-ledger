import { getCategoryMeta, getPaymentMethodColor, getSourceMeta, formatHKD } from './config.js';

const chartRegistry = new Map();

function getChartThemeColors() {
  const isLight = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light';
  return {
    gridColor: isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.05)',
    tickColor: isLight ? '#475569' : '#94A3B8',
    labelColor: isLight ? '#0F172A' : '#E2E8F0',
    legendColor: isLight ? '#334155' : '#CBD5E1',
    donutBorder: isLight ? '#FFFFFF' : '#0B101C',
    pointBorder: isLight ? '#FFFFFF' : '#06080E'
  };
}

function destroyExisting(canvas) {
  if (!canvas) return;
  const prev = chartRegistry.get(canvas.id);
  if (prev) {
    prev.destroy();
    chartRegistry.delete(canvas.id);
  }
}

export function destroyAllCharts() {
  for (const chart of chartRegistry.values()) {
    if (chart && typeof chart.destroy === 'function') chart.destroy();
  }
  chartRegistry.clear();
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

  const themeColors = getChartThemeColors();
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
          borderColor: themeColors.donutBorder,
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

  const themeColors = getChartThemeColors();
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
          pointBorderColor: themeColors.pointBorder,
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
            color: themeColors.tickColor,
            maxTicksLimit: 8,
            font: { size: 11 }
          }
        },
        y: {
          beginAtZero: true,
          grid: { color: themeColors.gridColor, tickBorderDash: [4, 4] },
          border: { display: false },
          ticks: {
            color: themeColors.tickColor,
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

  const themeColors = getChartThemeColors();
  const hasInvestment = monthlySeries.some((m) => (Number(m && m.investment) || 0) > 0);
  const datasets = [
    {
      label: '收入',
      data: monthlySeries.map((m) => m.income),
      backgroundColor: 'rgba(16, 185, 129, 0.72)',
      borderRadius: 6,
      barPercentage: 0.65
    },
    {
      label: '淨支出',
      data: monthlySeries.map((m) => m.expense),
      backgroundColor: 'rgba(99, 102, 241, 0.78)',
      borderRadius: 6,
      barPercentage: 0.65
    }
  ];
  if (hasInvestment) {
    datasets.push({
      label: '投資儲蓄',
      data: monthlySeries.map((m) => m.investment || 0),
      backgroundColor: 'rgba(56, 189, 248, 0.78)',
      borderRadius: 6,
      barPercentage: 0.65
    });
  }

  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: monthlySeries.map((m) => m.label),
      datasets
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: themeColors.tickColor, font: { size: 11 } }
        },
        y: {
          beginAtZero: true,
          grid: { color: themeColors.gridColor },
          border: { display: false },
          ticks: {
            color: themeColors.tickColor,
            font: { size: 11 },
            callback: (v) => (v >= 1000 ? `$${(v / 1000).toFixed(0)}k` : `$${v}`)
          }
        }
      },
      plugins: {
        legend: {
          labels: { color: themeColors.legendColor, boxWidth: 10, boxHeight: 10, usePointStyle: true }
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

export function renderCategoryTrendChart(canvas, categoryTrend = { labels: [], series: [] }) {
  const Chart = getChartLib();
  if (!Chart || !canvas) return;
  destroyExisting(canvas);

  const themeColors = getChartThemeColors();
  const labels = Array.isArray(categoryTrend && categoryTrend.labels) ? categoryTrend.labels : [];
  const series = Array.isArray(categoryTrend && categoryTrend.series) ? categoryTrend.series : [];
  const datasets = series.length
    ? series.map((s) => {
        const meta = getCategoryMeta(s.category);
        return {
          label: s.category,
          data: s.data || [],
          borderColor: meta.color,
          backgroundColor: meta.color,
          tension: 0.32,
          borderWidth: 2.2,
          pointRadius: 2.5,
          pointHoverRadius: 5,
          fill: false
        };
      })
    : [
        {
          label: '暫無分類趨勢',
          data: labels.map(() => 0),
          borderColor: 'rgba(148, 163, 184, 0.4)',
          borderWidth: 1.5,
          pointRadius: 0
        }
      ];

  const chart = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: themeColors.tickColor, font: { size: 11 } }
        },
        y: {
          beginAtZero: true,
          grid: { color: themeColors.gridColor },
          border: { display: false },
          ticks: {
            color: themeColors.tickColor,
            font: { size: 11 },
            callback: (v) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`)
          }
        }
      },
      plugins: {
        legend: {
          display: true,
          labels: { color: themeColors.legendColor, boxWidth: 10, boxHeight: 10, usePointStyle: true }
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

export function renderPaymentMethodChart(canvas, paymentBreakdown = [], mode = 'method', onSelectItem = null) {
  const Chart = getChartLib();
  if (!Chart || !canvas) return;
  destroyExisting(canvas);

  const themeColors = getChartThemeColors();
  const items = paymentBreakdown.length
    ? paymentBreakdown
    : [{ method: '暫無支出', label: '暫無支出', source: 'manual', amount: 0, pct: 0 }];

  const isSource = mode === 'source';
  const labels = items.map((p) => (isSource ? (p.label || getSourceMeta(p.source).label) : (p.method || p.label || getSourceMeta(p.source).label)));
  const colors = items.map((p, idx) => (isSource ? getSourceMeta(p.source).color : (p.accountColor || getPaymentMethodColor(labels[idx], idx))));
  const canClick = typeof onSelectItem === 'function' && paymentBreakdown.length > 0;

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
      onClick: canClick
        ? (_evt, elements) => {
            if (!elements || !elements.length) return;
            const item = items[elements[0].index];
            if (item) onSelectItem(item, mode);
          }
        : undefined,
      onHover: canClick
        ? (evt, elements) => {
            if (evt && evt.native && evt.native.target) {
              evt.native.target.style.cursor = elements && elements.length ? 'pointer' : 'default';
            }
          }
        : undefined,
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: themeColors.gridColor },
          border: { display: false },
          ticks: {
            color: themeColors.tickColor,
            font: { size: 11 },
            callback: (v) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`)
          }
        },
        y: {
          grid: { display: false },
          ticks: { color: themeColors.labelColor, font: { size: 12 } }
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...TOOLTIP_STYLE,
          callbacks: {
            label: (c) => {
              const p = items[c.dataIndex];
              const cntText = p && p.txCount ? ` · ${p.txCount} 筆` : '';
              return ` ${formatHKD(c.raw)} (${p ? p.pct : 0}%${cntText})`;
            }
          }
        }
      }
    }
  });

  chartRegistry.set(canvas.id, chart);
}

export function renderAssetAllocationDonut(canvas, items = [], onSelectItem) {
  const Chart = getChartLib();
  if (!Chart || !canvas) return;
  destroyExisting(canvas);

  const themeColors = getChartThemeColors();
  const nonZero = (Array.isArray(items) ? items : []).filter((item) => Number(item?.amountHkd) > 0);
  const labels = nonZero.length ? nonZero.map((item) => item.label) : ['暫無資產'];
  const values = nonZero.length ? nonZero.map((item) => Number(item.amountHkd) || 0) : [1];
  const colors = nonZero.length
    ? nonZero.map((item) => item.color || '#8B5CF6')
    : ['rgba(148, 163, 184, 0.18)'];

  const chart = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [
        {
          data: values,
          backgroundColor: colors,
          borderColor: themeColors.donutBorder,
          borderWidth: 3,
          hoverOffset: 8,
          borderRadius: 4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '70%',
      onClick: (_, elements) => {
        if (elements && elements.length > 0 && nonZero.length > 0 && onSelectItem) {
          const item = nonZero[elements[0].index];
          if (item) onSelectItem(item);
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...TOOLTIP_STYLE,
          callbacks: {
            label: (ctx) => {
              if (!nonZero.length) return ' 暫無資產紀錄';
              const item = nonZero[ctx.dataIndex];
              return ` ${item.label}: ${formatHKD(item.amountHkd, { decimals: 0 })} (${item.pct}%)`;
            }
          }
        }
      }
    }
  });

  chartRegistry.set(canvas.id, chart);
}

export function renderNetWorthChart(canvas, months = []) {
  const Chart = getChartLib();
  if (!Chart || !canvas) return;
  destroyExisting(canvas);

  const themeColors = getChartThemeColors();
  const hasData = Array.isArray(months) && months.length > 0;
  const labels = hasData ? months.map((m) => m.ym) : ['暫無快照'];
  const netValues = hasData ? months.map((m) => m.netWorth) : [0];
  const cashValues = hasData ? months.map((m) => m.cash || 0) : [0];
  const invValues = hasData ? months.map((m) => m.investment || 0) : [0];
  const fixedOtherValues = hasData ? months.map((m) => Math.round(((m.fixed || 0) + (m.receivable || 0)) * 100) / 100) : [0];
  const hasFixedOther = fixedOtherValues.some((v) => v > 0);
  const debtValues = hasData ? months.map((m) => -Math.abs(m.totalDebt || m.debt || 0)) : [0];

  const datasets = [
    {
      type: 'line',
      label: '資產淨值',
      data: netValues,
      borderColor: '#10B981',
      backgroundColor: 'rgba(16, 185, 129, 0.14)',
      borderWidth: 2.5,
      tension: 0.32,
      fill: true,
      pointRadius: 3.5,
      pointHoverRadius: 5.5,
      pointBackgroundColor: '#34D399',
      pointBorderColor: themeColors.pointBorder,
      pointBorderWidth: 1.5,
      order: 0
    },
    {
      label: '現金',
      data: cashValues,
      backgroundColor: 'rgba(56, 189, 248, 0.58)',
      borderRadius: 5,
      barPercentage: 0.6,
      order: 1
    },
    {
      label: '投資',
      data: invValues,
      backgroundColor: 'rgba(139, 92, 246, 0.58)',
      borderRadius: 5,
      barPercentage: 0.6,
      order: 2
    }
  ];

  if (hasFixedOther) {
    datasets.push({
      label: '固定／應收',
      data: fixedOtherValues,
      backgroundColor: 'rgba(20, 184, 166, 0.55)',
      borderRadius: 5,
      barPercentage: 0.6,
      order: 3
    });
  }

  datasets.push({
    label: '負債',
    data: debtValues,
    backgroundColor: 'rgba(244, 63, 94, 0.55)',
    borderRadius: 5,
    barPercentage: 0.6,
    order: 4
  });

  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: themeColors.tickColor, font: { size: 11 } }
        },
        y: {
          grid: { color: themeColors.gridColor },
          border: { display: false },
          ticks: {
            color: themeColors.tickColor,
            font: { size: 11 },
            callback: (v) => {
              const abs = Math.abs(v);
              const sign = v < 0 ? '-' : '';
              if (abs >= 10000) return `${sign}$${(abs / 10000).toFixed(abs >= 100000 ? 0 : 1)}萬`;
              if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(0)}k`;
              return `${sign}$${abs}`;
            }
          }
        }
      },
      plugins: {
        legend: {
          labels: { color: themeColors.legendColor, boxWidth: 10, boxHeight: 10, usePointStyle: true }
        },
        tooltip: {
          ...TOOLTIP_STYLE,
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${formatHKD(c.raw, { signed: c.raw < 0, decimals: 0 })}`
          }
        }
      }
    }
  });

  chartRegistry.set(canvas.id, chart);
}
