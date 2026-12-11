import { FALLBACK_FX_RATES } from './shared-core.js';

export const CATEGORIES = [
  {
    id: '餐飲',
    label: '餐飲',
    color: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.14)',
    icon: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>'
  },
  {
    id: '交通',
    label: '交通',
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.14)',
    icon: '<rect width="16" height="16" x="4" y="3" rx="2"/><path d="M4 11h16"/><path d="M12 3v8"/><path d="m8 19-2 3"/><path d="m18 22-2-3"/><path d="M8 15h.01"/><path d="M16 15h.01"/>'
  },
  {
    id: '購物',
    label: '購物',
    color: '#EC4899',
    bg: 'rgba(236, 72, 153, 0.14)',
    icon: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>'
  },
  {
    id: '日用品',
    label: '日用品',
    color: '#14B8A6',
    bg: 'rgba(20, 184, 166, 0.14)',
    icon: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>'
  },
  {
    id: '娛樂社交',
    label: '娛樂社交',
    color: '#A855F7',
    bg: 'rgba(168, 85, 247, 0.14)',
    icon: '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>'
  },
  {
    id: '訂閱服務',
    label: '訂閱服務',
    color: '#6366F1',
    bg: 'rgba(99, 102, 241, 0.14)',
    icon: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>'
  },
  {
    id: '居住水電',
    label: '居住水電',
    color: '#F97316',
    bg: 'rgba(249, 115, 22, 0.14)',
    icon: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>'
  },
  {
    id: '醫療健康',
    label: '醫療健康',
    color: '#EF4444',
    bg: 'rgba(239, 68, 68, 0.14)',
    icon: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>'
  },
  {
    id: '旅行',
    label: '旅行',
    color: '#06B6D4',
    bg: 'rgba(6, 182, 212, 0.14)',
    icon: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>'
  },
  {
    id: '其他',
    label: '其他',
    color: '#94A3B8',
    bg: 'rgba(148, 163, 184, 0.14)',
    icon: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>'
  }
];

export const SPECIAL_CATEGORIES = {
  收入: {
    id: '收入',
    label: '收入',
    color: '#10B981',
    bg: 'rgba(16, 185, 129, 0.16)',
    icon: '<path d="M12 2v20"/><path d="m17 5-5-3-5 3"/><path d="M17 17H7a2 2 0 0 1-2-2v-3"/>'
  },
  投資儲蓄: {
    id: '投資儲蓄',
    label: '投資儲蓄',
    color: '#0EA5E9',
    bg: 'rgba(14, 165, 233, 0.16)',
    icon: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>'
  },
  內部轉帳: {
    id: '內部轉帳',
    label: '內部轉帳',
    color: '#64748B',
    bg: 'rgba(100, 116, 139, 0.16)',
    icon: '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>'
  }
};

export function getCategoryMeta(categoryId) {
  return (
    CATEGORIES.find((c) => c.id === categoryId) ||
    SPECIAL_CATEGORIES[categoryId] ||
    CATEGORIES[CATEGORIES.length - 1]
  );
}

export const PAYMENT_SOURCES = {
  apple_pay: { id: 'apple_pay', label: 'Apple Pay', color: '#E2E8F0' },
  octopus: { id: 'octopus', label: '八達通', color: '#F97316' },
  email: { id: 'email', label: 'HSBC Email', color: '#EF4444' },
  sms: { id: 'sms', label: 'HSBC SMS', color: '#F43F5E' },
  payme: { id: 'payme', label: 'PayMe', color: '#E11D48' },
  fps: { id: 'fps', label: '轉數快 FPS', color: '#38BDF8' },
  recurring: { id: 'recurring', label: '固定支出', color: '#6366F1' },
  manual: { id: 'manual', label: '手動補記', color: '#10B981' }
};

export function getSourceMeta(source) {
  return PAYMENT_SOURCES[source] || { id: source || 'manual', label: source || '其他', color: '#94A3B8' };
}

export function normalizePaymentMethod(paymentMethod, source = 'manual') {
  const raw = String(paymentMethod || '').replace(/\s+/g, ' ').trim();
  if (!raw) return getSourceMeta(source).label;
  if (/^cash$/i.test(raw)) return '現金';
  if (/^(?:octopus|apple\s*wallet\s*八達通)$/i.test(raw)) return '八達通';
  if (/^payme$/i.test(raw)) return 'PayMe';
  if (/^(?:fps|轉數快(?:\s*fps)?|hsbc\s*fps)$/i.test(raw)) return 'HSBC FPS';
  if (/^hsbc\s*信用卡$/i.test(raw)) return 'HSBC 信用卡';
  if (/^dbs\s*信用卡$/i.test(raw)) return 'DBS 信用卡';
  return raw;
}

const PAYMENT_METHOD_COLORS = {
  'HSBC 信用卡': '#EF4444',
  'Apple Pay (HSBC Red)': '#F43F5E',
  'Apple Pay (HSBC Visa)': '#EC4899',
  'Apple Pay': '#E2E8F0',
  八達通: '#F97316',
  PayMe: '#E11D48',
  'HSBC FPS': '#38BDF8',
  創興銀行FPS: '#06B6D4',
  '創興銀行 FPS': '#06B6D4',
  現金: '#10B981',
  'AEON Visa Credit Card': '#A855F7',
  'DBS 信用卡': '#F59E0B',
  手動補記: '#64748B'
};

const METHOD_FALLBACK_PALETTE = ['#818CF8', '#14B8A6', '#F59E0B', '#EC4899', '#38BDF8', '#A855F7', '#10B981'];

export function getPaymentMethodColor(methodLabel, index = 0) {
  const key = String(methodLabel || '').trim();
  if (PAYMENT_METHOD_COLORS[key]) return PAYMENT_METHOD_COLORS[key];
  return METHOD_FALLBACK_PALETTE[Math.abs(index) % METHOD_FALLBACK_PALETTE.length];
}

export const QUICK_CURRENCIES = ['HKD', 'JPY', 'USD', 'EUR'];

export const CURRENCIES = {
  HKD: { code: 'HKD', symbol: 'HK$', label: 'HKD 港幣', rateToHkd: FALLBACK_FX_RATES.HKD, decimals: 2 },
  JPY: { code: 'JPY', symbol: '¥', label: 'JPY 日圓', rateToHkd: FALLBACK_FX_RATES.JPY, decimals: 0 },
  USD: { code: 'USD', symbol: 'US$', label: 'USD 美元', rateToHkd: FALLBACK_FX_RATES.USD, decimals: 2 },
  EUR: { code: 'EUR', symbol: '€', label: 'EUR 歐羅', rateToHkd: FALLBACK_FX_RATES.EUR, decimals: 2 },
  GBP: { code: 'GBP', symbol: '£', label: 'GBP 英鎊', rateToHkd: FALLBACK_FX_RATES.GBP, decimals: 2 },
  TWD: { code: 'TWD', symbol: 'NT$', label: 'TWD 台幣', rateToHkd: FALLBACK_FX_RATES.TWD, decimals: 0 },
  CNY: { code: 'CNY', symbol: 'RMB', label: 'CNY 人民幣', rateToHkd: FALLBACK_FX_RATES.CNY, decimals: 2 },
  KRW: { code: 'KRW', symbol: '₩', label: 'KRW 韓圜', rateToHkd: FALLBACK_FX_RATES.KRW, decimals: 0 },
  THB: { code: 'THB', symbol: '฿', label: 'THB 泰銖', rateToHkd: FALLBACK_FX_RATES.THB, decimals: 2 },
  SGD: { code: 'SGD', symbol: 'S$', label: 'SGD 新加坡元', rateToHkd: FALLBACK_FX_RATES.SGD, decimals: 2 },
  AUD: { code: 'AUD', symbol: 'A$', label: 'AUD 澳元', rateToHkd: FALLBACK_FX_RATES.AUD, decimals: 2 }
};

export function formatCurrencyAmount(value, currency = 'HKD', opts = {}) {
  const num = Number(value) || 0;
  const code = String(currency || 'HKD').toUpperCase();
  const meta = CURRENCIES[code] || { code, symbol: `${code} `, decimals: 2 };
  const decimals = opts.decimals !== undefined ? opts.decimals : meta.decimals;
  const absFormatted = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  return `${num < 0 ? '-' : ''}${meta.symbol}${absFormatted}`;
}

export function formatHKD(value, opts = {}) {
  const num = Number(value) || 0;
  const { signed = false, decimals = 2 } = opts;
  const absFormatted = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  if (signed) {
    return `${num >= 0 ? '+' : '-'}HK$${absFormatted}`;
  }
  return `${num < 0 ? '-' : ''}HK$${absFormatted}`;
}

export const HK_TIMEZONE = 'Asia/Hong_Kong';

function getHktParts(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: HK_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(d);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return map;
}

/**
 * Format any Date or ISO timestamp into Hong Kong YYYY-MM-DD.
 * Plain YYYY-MM-DD strings are returned as-is.
 */
export function formatHktDate(input = new Date()) {
  if (!input) return '';
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  }
  const p = getHktParts(input);
  return p ? `${p.year}-${p.month}-${p.day}` : '';
}

/**
 * Format any Date or ISO timestamp into Hong Kong HH:mm (24h).
 */
export function formatHktTime(input) {
  if (!input) return '';
  const p = getHktParts(input);
  if (p) {
    const hh = p.hour === '24' ? '00' : p.hour;
    return `${hh}:${p.minute}`;
  }
  if (typeof input === 'string') {
    const m = input.match(/T(\d{2}:\d{2})/);
    if (m) return m[1];
  }
  return '';
}

/**
 * Format any Date or ISO timestamp into Hong Kong HH:mm:ss (24h).
 */
export function formatHktTimeWithSeconds(input = new Date()) {
  const p = getHktParts(input);
  if (!p) return '00:00:00';
  const hh = p.hour === '24' ? '00' : p.hour;
  return `${hh}:${p.minute}:${p.second}`;
}

export function formatHktTimestamp(input) {
  if (!input) return '';
  const p = getHktParts(input);
  if (!p) return typeof input === 'string' ? input : '';
  const hh = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day}T${hh}:${p.minute}:${p.second}+08:00`;
}

export function getCurrentHktYearMonth(input = new Date()) {
  const dateStr = formatHktDate(input);
  return dateStr ? dateStr.slice(0, 7) : '';
}

/**
 * Normalize a transaction's `date` and `timestamp` into HKT so Google Sheets
 * Date serialization or UTC ISO strings never shift days or hours.
 */
export function normalizeTransactionDateTime(tx) {
  if (!tx || typeof tx !== 'object') return tx;
  const normalizedDate = formatHktDate(tx.date) || formatHktDate(tx.timestamp) || '';
  const normalizedTs = tx.timestamp ? formatHktTimestamp(tx.timestamp) : tx.timestamp;
  if (normalizedDate === tx.date && normalizedTs === tx.timestamp) return tx;
  return { ...tx, date: normalizedDate, timestamp: normalizedTs };
}

export function renderCategoryIcon(categoryId, size = 18) {
  const meta = getCategoryMeta(categoryId);
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${meta.icon}</svg>`;
}
