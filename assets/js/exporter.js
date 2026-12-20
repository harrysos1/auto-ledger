import { formatHktDate, formatHktTime } from './config.js';
import { activeTransactions, computePendingSplitHkd, parseCategoryAllocations } from './shared-core.js';

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

const CSV_HEADERS = [
  '日期',
  '時間',
  '類型',
  '商戶',
  '分類',
  '個人實付(HKD)',
  '帳單總額(HKD)',
  '已收AA款項(HKD)',
  '原幣金額',
  '幣別',
  '匯率',
  '付款方式',
  '卡尾4位',
  '來源',
  '狀態',
  '備註',
  '拆帳對象',
  '待收AA(HKD)',
  '標籤',
  '關聯帳目',
  '分類來源',
  '分類信心度',
  '分類原因',
  '分類分配',
  '退款連結原交易',
  '合併至交易',
  '交易ID'
];

function mapTxToRow(t) {
  const typeLabel =
    t.type === 'income'
      ? '收入'
      : t.type === 'transfer'
        ? '內部轉帳'
        : t.type === 'investment'
          ? '投資儲蓄'
          : t.type === 'refund'
            ? '退款'
            : '支出';
  return [
    formatHktDate(t.date || t.timestamp) || '',
    formatHktTime(t.timestamp),
    typeLabel,
    t.merchant || '',
    t.category || '',
    t.my_share_hkd ?? t.amount_hkd ?? 0,
    t.amount_hkd ?? 0,
    t.recovered_hkd ?? 0,
    t.amount_orig ?? t.amount_hkd ?? 0,
    t.currency || 'HKD',
    t.fx_rate || 1,
    t.payment_method || '',
    t.card_last4 || '',
    t.source || '',
    t.status || '',
    t.note || '',
    t.split_with || '',
    computePendingSplitHkd(t),
    t.tags || '',
    t.linked_tx_id || '',
    t.classification_source || '',
    t.classification_confidence ?? '',
    t.classification_reason || '',
    parseCategoryAllocations(t).map((item) => `${item.category}:${item.amount_hkd.toFixed(2)}`).join(';'),
    t.refund_of_tx_id || '',
    t.merged_into_id || '',
    t.id || ''
  ];
}

/**
 * Build RFC-4180 CSV with UTF-8 BOM so Excel renders Traditional Chinese cleanly.
 */
export function buildCsvContent(transactions = []) {
  const lines = [CSV_HEADERS.map(csvEscape).join(',')];
  for (const t of activeTransactions(transactions)) {
    lines.push(mapTxToRow(t).map(csvEscape).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCsv(transactions, filename = 'auto-ledger.csv') {
  const content = buildCsvContent(transactions);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function exportJson(payload, filename = 'auto-ledger-backup.json') {
  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
  triggerDownload(blob, filename);
}

let sheetJsPromise = null;

export function loadSheetJs() {
  if (typeof window !== 'undefined' && window.XLSX) {
    return Promise.resolve(window.XLSX);
  }
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Excel 匯出套件僅限瀏覽器環境使用'));
  }
  if (sheetJsPromise) return sheetJsPromise;

  sheetJsPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = './assets/vendor/xlsx.full.min.js';
    script.async = true;
    script.onload = () => {
      if (window.XLSX) {
        resolve(window.XLSX);
      } else {
        sheetJsPromise = null;
        reject(new Error('Excel 匯出套件 (SheetJS) 載入失敗'));
      }
    };
    script.onerror = () => {
      sheetJsPromise = null;
      script.remove();
      reject(new Error('無法載入本機 Excel 匯出套件，請改用 CSV 匯出或檢查連線'));
    };
    document.head.appendChild(script);
  });

  return sheetJsPromise;
}

export async function exportExcel(transactions, stats, filename = 'auto-ledger.xlsx') {
  const XLSX = await loadSheetJs();
  if (!XLSX) {
    throw new Error('Excel 匯出套件 (SheetJS) 尚未載入，請改用 CSV 匯出或檢查網絡連線。');
  }

  const wb = XLSX.utils.book_new();

  // Sheet 1: Transactions
  const txSheetData = [CSV_HEADERS, ...activeTransactions(transactions).map(mapTxToRow)];
  const wsTx = XLSX.utils.aoa_to_sheet(txSheetData);
  XLSX.utils.book_append_sheet(wb, wsTx, '帳目明細');

  // Sheet 2: Period Summary
  const summaryRows = [
    ['項目', '數值'],
    ['統計區間', stats.rangeLabel || stats.yearMonth || '全部篩選區間'],
    ['總淨支出 (HKD)', stats.totalExpense],
    ['投資儲蓄撥備 (HKD)', stats.totalInvestment || 0],
    ['總收入 (HKD)', stats.totalIncome],
    ...(stats.hasTaxReserve
      ? [
          ['預估稅項 (HKD)', stats.estimatedTax || 0],
          ['稅後可支配收入 (HKD)', stats.afterTaxIncome || 0]
        ]
      : []),
    ['淨結餘 (HKD)', stats.netSavings],
    ['儲蓄率 (%)', `${stats.savingsRate}%`],
    ['已扣減 AA 代付 (HKD)', stats.totalRecovered],
    ['內部轉帳總額 (HKD)', stats.transferTotal]
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, '區間摘要');

  // Sheet 3: Category Breakdown
  const catRows = [
    ['分類', '個人淨支出 (HKD)', '佔比 (%)', '月度預算 (HKD)', '預算使用率 (%)'],
    ...(stats.categoryBreakdown || []).map((c) => [
      c.category,
      c.amount,
      `${c.pctOfExpense}%`,
      c.limit || '未設定',
      c.limit ? `${c.budgetPct}%` : '-'
    ])
  ];
  const wsCat = XLSX.utils.aoa_to_sheet(catRows);
  XLSX.utils.book_append_sheet(wb, wsCat, '分類統計');

  const allocationRows = [['交易ID', '日期', '商戶', '分類', '分配總額(HKD)', '交易總額(HKD)', '類型']];
  for (const t of activeTransactions(transactions)) {
    for (const alloc of parseCategoryAllocations(t)) {
      allocationRows.push([t.id || '', formatHktDate(t.date || t.timestamp), t.merchant || '', alloc.category, alloc.amount_hkd, t.amount_hkd ?? 0, t.type || '']);
    }
  }
  const wsAlloc = XLSX.utils.aoa_to_sheet(allocationRows);
  XLSX.utils.book_append_sheet(wb, wsAlloc, '分類分配');

  XLSX.writeFile(wb, filename);
}
