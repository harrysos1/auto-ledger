import { CURRENCIES } from './config.js';

/**
 * Normalize merchant string by stripping extra spaces, trailing HK/branch codes, etc.
 */
export function normalizeMerchant(raw) {
  if (!raw || typeof raw !== 'string') return '未知商戶';
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+(HK|HONG KONG|KOWLOON|NT)$/i, '')
    .trim();
}

/**
 * Detect internal transfer keywords (Octopus Top-up, PayMe Top-up, Card Repayment).
 */
export function detectTransferType(merchant, rawText = '') {
  const combined = `${merchant || ''} ${rawText || ''}`.toLowerCase();
  const transferKeywords = [
    'octopus add value',
    'octopus top-up',
    'octopus top up',
    'aavs',
    '八達通增值',
    '八達通自動增值',
    'payme top up',
    'payme top-up',
    'payme 增值',
    '增值 payme',
    'card payment',
    'credit card payment',
    'autopay card',
    '信用卡還款',
    '繳付信用卡'
  ];
  return transferKeywords.some((kw) => combined.includes(kw)) ? 'transfer' : null;
}

/**
 * Parse HSBC HK Email / SMS or PayMe notification text into a structured transaction object.
 */
export function parseHsbcOrPaymeText(text, subject = '') {
  const full = `${subject ? subject + '\n' : ''}${text || ''}`.trim();
  if (!full) return null;

  const lower = full.toLowerCase();

  // 1. PayMe patterns (use word boundary so "Payment" does not match "payme")
  if (/\bpayme\b/i.test(full)) {
    const amtMatch = full.match(/(?:HK\$|HKD|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
    const amount = amtMatch ? parseFloat(amtMatch[1].replace(/,/g, '')) : 0;

    if (/top[- ]?up|增值|added\s+.*to\s+your\s+payme/i.test(full)) {
      return {
        source: 'payme',
        type: 'transfer',
        merchant: 'PayMe 增值',
        merchant_raw: full.slice(0, 120),
        amount_orig: amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        category_hint: '內部轉帳'
      };
    }

    const receivedMatch = full.match(/(?:received|收到)\s*(?:HK\$|HKD|\$)\s*[\d,.]+\s*(?:from|來自)\s*([^\n.,]+)/i);
    if (receivedMatch) {
      return {
        source: 'payme',
        type: 'income',
        merchant: `PayMe 收款 - ${normalizeMerchant(receivedMatch[1])}`,
        merchant_raw: full.slice(0, 120),
        amount_orig: amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        category_hint: '收入'
      };
    }

    const paidMatch = full.match(/(?:paid|sent|付款|轉帳)\s*(?:HK\$|HKD|\$)?\s*[\d,.]*\s*(?:to|給|予)\s*([^\n.,(]+)/i);
    return {
      source: 'payme',
      type: 'expense',
      merchant: paidMatch ? normalizeMerchant(paidMatch[1]) : 'PayMe 付款',
      merchant_raw: full.slice(0, 120),
      amount_orig: amount,
      currency: 'HKD',
      payment_method: 'PayMe'
    };
  }

  // 2. HSBC FPS (轉數快)
  if (lower.includes('faster payment') || lower.includes('fps') || full.includes('轉數快')) {
    const amtMatch = full.match(/(HKD|USD|CNY|RMB|GBP|EUR|JPY|TWD)\s*([\d,]+(?:\.\d{1,2})?)/i)
      || full.match(/(?:HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
    const currency = amtMatch && amtMatch[2] ? amtMatch[1].toUpperCase().replace('RMB', 'CNY') : 'HKD';
    const amount = amtMatch ? parseFloat((amtMatch[2] || amtMatch[1]).replace(/,/g, '')) : 0;

    const isIncoming = /credited|received|存入|收到/i.test(full);
    const partyMatch = full.match(/(?:to|from|收款人|付款人)[:\s]+([^\n\r,]+)/i);
    return {
      source: 'fps',
      type: isIncoming ? 'income' : 'expense',
      merchant: partyMatch ? normalizeMerchant(partyMatch[1]) : (isIncoming ? 'FPS 轉數快入帳' : 'FPS 轉數快轉出'),
      merchant_raw: full.slice(0, 120),
      amount_orig: amount,
      currency,
      payment_method: 'HSBC FPS',
      category_hint: isIncoming ? '收入' : undefined
    };
  }

  // 3. HSBC Credit Card Email / SMS (supports HKD & foreign currency)
  const cardAmtMatch = full.match(/(HKD|USD|JPY|GBP|EUR|TWD|CNY|RMB)\s*([\d,]+(?:\.\d{1,2})?)/i)
    || full.match(/(?:HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);

  if (cardAmtMatch) {
    const currency = cardAmtMatch[2] ? cardAmtMatch[1].toUpperCase().replace('RMB', 'CNY') : 'HKD';
    const amount = parseFloat((cardAmtMatch[2] || cardAmtMatch[1]).replace(/,/g, ''));

    // Try extracting merchant after "at " or "於"
    const merchMatch =
      full.match(/(?:\bat\b|於)\s+([A-Za-z0-9\u4e00-\u9fff'&.*\-/ ]{2,45}?)(?:\s+(?:on|on your|using|Card|於|\d{2}\/\d{2}|\d{4}-\d{2}|has been)|[.,\n]|$)/i)
      || full.match(/Merchant[:\s]+([^\n\r]+)/i);

    const merchant = merchMatch ? normalizeMerchant(merchMatch[1]) : 'HSBC 信用卡消費';
    const transferCheck = detectTransferType(merchant, full);

    return {
      source: lower.includes('sms') || full.length < 220 ? 'sms' : 'email',
      type: transferCheck || 'expense',
      merchant,
      merchant_raw: full.slice(0, 160),
      amount_orig: amount,
      currency,
      payment_method: 'HSBC 信用卡',
      category_hint: transferCheck ? '內部轉帳' : undefined
    };
  }

  return null;
}

/**
 * Match a transaction against saved MerchantRules (exact -> contains -> regex).
 */
export function matchMerchantRule(merchant, rawText = '', rules = []) {
  const target = `${merchant || ''}`.toLowerCase();
  const rawLower = `${rawText || ''}`.toLowerCase();
  const combined = `${target} ${rawLower}`;

  for (const rule of rules) {
    if (!rule || !rule.pattern) continue;
    const pat = String(rule.pattern).trim();
    const patLower = pat.toLowerCase();
    const matchType = rule.match_type || 'contains';

    let matched = false;
    if (matchType === 'exact') {
      matched = target === patLower;
    } else if (matchType === 'regex') {
      try {
        matched = new RegExp(pat, 'i').test(combined);
      } catch (_) {
        matched = false;
      }
    } else {
      matched = combined.includes(patLower);
    }

    if (matched) return rule;
  }
  return null;
}

/**
 * Safe AA split net share calculation.
 */
export function calculateNetShare(amountHkd, recoveredHkd = 0) {
  const total = Math.max(0, Number(amountHkd) || 0);
  const rec = Math.min(total, Math.max(0, Number(recoveredHkd) || 0));
  return Math.round((total - rec) * 100) / 100;
}

/**
 * Convert foreign currency to HKD using provided rates map (fallback to CURRENCIES).
 */
export function convertToHkd(amountOrig, currency = 'HKD', customRates = null) {
  const amt = Number(amountOrig) || 0;
  const code = String(currency || 'HKD').toUpperCase();
  if (code === 'HKD') {
    return { amount_hkd: Math.round(amt * 100) / 100, fx_rate: 1 };
  }
  const rate =
    (customRates && customRates[code]) ||
    (CURRENCIES[code] && CURRENCIES[code].rateToHkd) ||
    1;
  return {
    amount_hkd: Math.round(amt * rate * 100) / 100,
    fx_rate: rate
  };
}

/**
 * Find potential duplicate transaction from another source (e.g. Apple Pay + HSBC Email/SMS)
 * or identical source retry within time window and HK$0.50 tolerance.
 */
export function findDuplicateTransaction(incoming, existingList = [], options = {}) {
  const {
    defaultWindowMinutes = 15,
    emailWindowMinutes = 120,
    amountToleranceHkd = 0.5
  } = options;

  const incTime = new Date(incoming.timestamp).getTime();
  const incAmt = Number(incoming.amount_hkd);
  if (Number.isNaN(incTime) || Number.isNaN(incAmt)) return null;

  const isEmailCross = incoming.source === 'email';

  for (const item of existingList) {
    const itemTime = new Date(item.timestamp).getTime();
    if (Number.isNaN(itemTime)) continue;

    // Exact source_ref idempotency
    if (incoming.source_ref && item.source_ref && incoming.source_ref === item.source_ref) {
      return item;
    }

    const diffMinutes = Math.abs(incTime - itemTime) / 60000;
    const windowLimit = (isEmailCross || item.source === 'email') ? emailWindowMinutes : defaultWindowMinutes;
    if (diffMinutes > windowLimit) continue;

    const itemAmt = Number(item.amount_hkd);
    if (Math.abs(incAmt - itemAmt) > amountToleranceHkd) continue;

    // Same source within 2 min is likely double-trigger; cross-source (apple_pay/octopus vs email/sms) is expected dedup
    const sameSource = incoming.source === item.source;
    if (sameSource && diffMinutes > 2) continue;

    // Ensure they aren't obviously different merchants when both have distinct non-generic names
    const m1 = (incoming.merchant || '').toLowerCase();
    const m2 = (item.merchant || '').toLowerCase();
    const generic = (m) => !m || m.includes('hsbc') || m.includes('payme') || m.includes('未知');
    if (!generic(m1) && !generic(m2)) {
      const tokenOverlap = m1.includes(m2.slice(0, 4)) || m2.includes(m1.slice(0, 4));
      if (!tokenOverlap && Math.abs(incAmt - itemAmt) > 0.01) continue;
    }

    return item;
  }

  return null;
}

/**
 * Merge a complementary incoming notification into an existing transaction without duplicating.
 */
export function mergeTransactions(existing, incoming) {
  const merged = { ...existing };
  // Prefer more descriptive merchant name if existing was generic
  if (
    (!existing.merchant || existing.merchant.startsWith('HSBC')) &&
    incoming.merchant &&
    !incoming.merchant.startsWith('HSBC')
  ) {
    merged.merchant = incoming.merchant;
  }
  if (!merged.merchant_raw && incoming.merchant_raw) {
    merged.merchant_raw = incoming.merchant_raw;
  }
  const noteTag = `已合併 ${incoming.source || '通知'}`;
  if (!merged.note) {
    merged.note = noteTag;
  } else if (!merged.note.includes(noteTag)) {
    merged.note = `${merged.note} · ${noteTag}`;
  }
  return merged;
}

/**
 * Compute comprehensive monthly statistics for Overview & Analytics.
 */
export function computeMonthlyStats(transactions = [], budgets = [], yearMonth) {
  const ymRows = transactions.filter((t) => (t.date || '').startsWith(yearMonth));

  let totalExpense = 0;
  let totalGrossExpense = 0;
  let totalIncome = 0;
  let transferTotal = 0;
  let needsReviewCount = 0;
  let totalRecovered = 0;

  const categoryMap = new Map();
  const paymentMap = new Map();
  const merchantMap = new Map();
  const dailyMap = new Map();

  for (const t of ymRows) {
    if (t.status === 'needs_review') needsReviewCount += 1;

    const net = t.my_share_hkd !== undefined ? Number(t.my_share_hkd) : calculateNetShare(t.amount_hkd, t.recovered_hkd);
    const gross = Number(t.amount_hkd) || 0;
    const recovered = Number(t.recovered_hkd) || 0;

    if (t.type === 'transfer') {
      transferTotal += gross;
      continue;
    }

    if (t.type === 'income') {
      totalIncome += gross;
      continue;
    }

    if (t.type === 'refund') {
      totalExpense -= net;
      continue;
    }

    // Expense
    totalExpense += net;
    totalGrossExpense += gross;
    totalRecovered += recovered;

    const cat = t.category || '其他';
    categoryMap.set(cat, (categoryMap.get(cat) || 0) + net);

    const src = t.source || 'manual';
    paymentMap.set(src, (paymentMap.get(src) || 0) + net);

    const merch = t.merchant || '未知商戶';
    const prevM = merchantMap.get(merch) || { merchant: merch, total: 0, count: 0, category: cat };
    prevM.total += net;
    prevM.count += 1;
    merchantMap.set(merch, prevM);

    const dayKey = (t.date || '').slice(0, 10);
    if (dayKey) {
      dailyMap.set(dayKey, (dailyMap.get(dayKey) || 0) + net);
    }
  }

  totalExpense = Math.round(Math.max(0, totalExpense) * 100) / 100;
  totalIncome = Math.round(totalIncome * 100) / 100;
  const netSavings = Math.round((totalIncome - totalExpense) * 100) / 100;
  const savingsRate = totalIncome > 0 ? Math.round((netSavings / totalIncome) * 1000) / 10 : 0;

  const categoryBreakdown = Array.from(categoryMap.entries())
    .map(([category, amount]) => {
      const budgetObj = budgets.find((b) => b.category === category);
      const limit = budgetObj ? Number(budgetObj.monthly_limit_hkd) : 0;
      const pctOfExpense = totalExpense > 0 ? Math.round((amount / totalExpense) * 1000) / 10 : 0;
      const budgetPct = limit > 0 ? Math.round((amount / limit) * 1000) / 10 : 0;
      return {
        category,
        amount: Math.round(amount * 100) / 100,
        limit,
        pctOfExpense,
        budgetPct
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const paymentMethodBreakdown = Array.from(paymentMap.entries())
    .map(([source, amount]) => ({
      source,
      amount: Math.round(amount * 100) / 100,
      pct: totalExpense > 0 ? Math.round((amount / totalExpense) * 1000) / 10 : 0
    }))
    .sort((a, b) => b.amount - a.amount);

  const topMerchants = Array.from(merchantMap.values())
    .map((m) => ({ ...m, total: Math.round(m.total * 100) / 100 }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  // Build full daily series for the selected month
  const [y, m] = yearMonth.split('-').map(Number);
  const daysInMonth = y && m ? new Date(y, m, 0).getDate() : 30;
  const dailySeries = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dd = String(d).padStart(2, '0');
    const dateKey = `${yearMonth}-${dd}`;
    dailySeries.push({
      day: d,
      date: dateKey,
      amount: Math.round((dailyMap.get(dateKey) || 0) * 100) / 100
    });
  }

  return {
    yearMonth,
    count: ymRows.length,
    totalExpense,
    totalGrossExpense: Math.round(totalGrossExpense * 100) / 100,
    totalRecovered: Math.round(totalRecovered * 100) / 100,
    totalIncome,
    netSavings,
    savingsRate,
    transferTotal: Math.round(transferTotal * 100) / 100,
    needsReviewCount,
    categoryBreakdown,
    paymentMethodBreakdown,
    topMerchants,
    dailySeries
  };
}

/**
 * Generate crisp Traditional Chinese financial insights from monthly stats.
 */
export function generateLocalInsights(currentStats, prevStats, transactions = [], budgets = []) {
  const insights = [];
  const { yearMonth, totalExpense, totalIncome, savingsRate, categoryBreakdown, totalRecovered } = currentStats;

  if (totalExpense === 0 && totalIncome === 0) {
    return [`${yearMonth} 暫時未有記帳紀錄，你可以用右下角「+」手動補記，或等候 Apple Pay / 八達通自動寫入。`];
  }

  // 1. Month-over-month comparison
  if (prevStats && prevStats.totalExpense > 0) {
    const diff = totalExpense - prevStats.totalExpense;
    const pct = Math.abs(Math.round((diff / prevStats.totalExpense) * 100));
    if (diff > 0) {
      insights.push(`本月淨支出 HK$${totalExpense.toLocaleString()}，較上月上升 ${pct}%（多出 HK$${Math.round(diff).toLocaleString()}）。`);
    } else if (diff < 0) {
      insights.push(`控制得唔錯！本月淨支出較上月減少 ${pct}%，慳咗 HK$${Math.round(Math.abs(diff)).toLocaleString()}。`);
    } else {
      insights.push(`本月消費節奏與上月幾乎完全一致（HK$${totalExpense.toLocaleString()}）。`);
    }
  } else {
    insights.push(`本月累計淨支出 HK$${totalExpense.toLocaleString()}${totalIncome > 0 ? `，儲蓄率為 ${savingsRate}%` : ''}。`);
  }

  // 2. Top category
  if (categoryBreakdown.length > 0) {
    const top = categoryBreakdown[0];
    insights.push(`最大開支類別為「${top.category}」，佔總支出 ${top.pctOfExpense}%（HK$${top.amount.toLocaleString()}）。`);
  }

  // 3. Budget alerts
  const overBudget = categoryBreakdown.filter((c) => c.limit > 0 && c.budgetPct >= 100);
  const nearBudget = categoryBreakdown.filter((c) => c.limit > 0 && c.budgetPct >= 80 && c.budgetPct < 100);
  if (overBudget.length > 0) {
    insights.push(`預算警示：${overBudget.map((b) => `「${b.category}」(${b.budgetPct}%)`).join('、')} 已超出本月上限。`);
  } else if (nearBudget.length > 0) {
    insights.push(`接近預算上限：${nearBudget.map((b) => `「${b.category}」(${b.budgetPct}%)`).join('、')}，月底前可稍為留意。`);
  }

  // 4. AA split recovery callout
  if (totalRecovered > 0) {
    insights.push(`本月透過 AA 拆帳已扣減 HK$${totalRecovered.toLocaleString()} 代付／朋友夾錢金額，帳目只計個人實付。`);
  }

  // 5. Largest single expense
  const monthExpenses = transactions.filter((t) => (t.date || '').startsWith(yearMonth) && t.type === 'expense');
  if (monthExpenses.length > 0) {
    const maxTx = monthExpenses.reduce((a, b) => ((b.my_share_hkd || b.amount_hkd) > (a.my_share_hkd || a.amount_hkd) ? b : a));
    const maxVal = maxTx.my_share_hkd ?? maxTx.amount_hkd;
    if (maxVal >= 800) {
      insights.push(`本月最大單筆個人支出為「${maxTx.merchant}」（HK$${Number(maxVal).toLocaleString()}）。`);
    }
  }

  return insights;
}
