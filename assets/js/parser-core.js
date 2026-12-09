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
    'payme from hsbc',
    'payme 提現',
    'bank transfer was successful',
    'from your payme wallet to your bank account',
    'card payment',
    'credit card payment',
    'autopay card',
    '信用卡還款',
    '繳付信用卡',
    '您已繳付信用卡款項',
    '繳付您的信用卡款項'
  ];
  return transferKeywords.some((kw) => combined.includes(kw)) ? 'transfer' : null;
}

/**
 * Normalize line endings, remove zero-width chars, and trim HSBC/PayMe email footers
 * so merchant regexes never accidentally match footer boilerplate.
 */
export function stripEmailBoilerplate(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\[image:[^\]]*\]/gi, ' ');

  const footerMarkers = [
    /\*?\s*card-not-present transactions refer to/i,
    /\n\s*you may check further details of the above transaction/i,
    /\n\s*if you have any questions,\s*please contact our customer service/i,
    /\n\s*if you didn't make this (?:payment|top up|bank transfer)/i,
    /\n\s*thank you for choosing hsbc/i,
    /\n\s*this is a servicing email from hsbc/i,
    /\n\s*這封是來自滙豐的服務電郵/,
    /\n\s*please do not reply to this email/i,
    /\n\s*請勿回覆此電郵/,
    /\n\s*please log on to hsbc online/i,
    /\n\s*©\s*copyright\.?\s*the hongkong/i,
    /\n\s*如需協助，請致電本行客戶服務熱線/,
    /\n\s*多謝使用本行服務/,
    /\n\s*創興銀行\s*謹啟/
  ];

  for (const marker of footerMarkers) {
    const idx = text.search(marker);
    if (idx !== -1) {
      text = text.slice(0, idx);
    }
  }

  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

/**
 * Identify marketing/promotional emails, failed/declined transactions,
 * RewardCash/Points conversions, OTPs, and maintenance notices.
 */
export function isNonTransactionEmail(text, subject = '', sender = '') {
  const s = String(sender || '').toLowerCase();
  if (
    s.includes('mail.payme.hsbc.com.hk') ||
    s.includes('secure-app.payme.hsbc.com.hk') ||
    s.includes('hsbc.communications') ||
    s.includes('hsbc.notification')
  ) {
    return true;
  }

  const combined = `${subject || ''}\n${text || ''}`;

  const failedRe = /unable\s+to\s+pay|reached\s+your\s+top[- ]?up\s+limit|payment\s+(?:failed|declined|unsuccessful)|transaction\s+(?:declined|failed|unsuccessful)|未能付款|交易失敗|付款失敗|已被拒絕/i;
  if (failedRe.test(combined)) return true;

  const nonCashRe = /converted\s+rewardcash|rewardcash\s+to\s+moneyback|獎賞錢.{0,12}易賞錢|system\s+maintenance|系統維護|complete\s+your\s+mobile\s+wallet\s+setup|one[- ]time\s+password|\botp\b|一次性密碼|驗證碼|estatement|電子結單|「個人預算」/i;
  if (nonCashRe.test(combined)) return true;

  const promoRe = /\bunsubscribe\b|promotional\s+emails|取消訂閱|推廣電郵|offer\s+extended|save\s+big|final\s+call!|don't\s+miss\s+out|promotion\s+period|earn\s+hsbc\s+redcoin|redcoin\s+(?:reward|mission)|mystery\s+voucher|\b\d+%\s*(?:rebate|off)\b|抽獎|優惠期/i;
  if (promoRe.test(combined)) return true;

  return false;
}

function extractCurrencyAmount(str) {
  if (!str) return null;
  const m =
    str.match(/(HKD|USD|JPY|GBP|EUR|TWD|CNY|RMB|KRW|THB|SGD|AUD)\s*([\d,]+(?:\.\d{1,2})?)/i) ||
    str.match(/(?:HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!m) return null;
  const currency = m[2] ? m[1].toUpperCase().replace('RMB', 'CNY') : 'HKD';
  const amount = parseFloat((m[2] || m[1]).replace(/,/g, ''));
  if (!amount || amount <= 0) return null;
  return { currency, amount };
}

/**
 * Parse HSBC HK Email / SMS or PayMe notification text into a structured transaction object.
 * Uses strict sender/template matching so promotional or non-transaction emails return null.
 */
export function parseHsbcOrPaymeText(text, subject = '', sender = '') {
  if (isNonTransactionEmail(text, subject, sender)) return null;

  const cleanSubj = String(subject || '').replace(/\s+/g, ' ').trim();
  const cleanBody = stripEmailBoilerplate(text || '');
  const full = `${cleanSubj ? cleanSubj + '\n' : ''}${cleanBody}`.trim();
  if (!full) return null;

  const lower = full.toLowerCase();
  const senderLower = String(sender || '').toLowerCase();

  // 1. PayMe official notifications (skip if this is an HSBC Credit Card notification, e.g. PAYME FROM HSBC)
  const isCardNotice =
    senderLower.includes('hsbc_cnp@notification.hsbc.com.hk') ||
    /credit\s+card\s+transaction\s+notification|滙豐信用卡交易通知|card-not-present/i.test(full);
  const isPaymeSender = senderLower.includes('no-reply-payme@notification.hsbc.com.hk');
  const isPaymeText = /\bpayme\b/i.test(full) || /\bpaid\s+you\b/i.test(cleanSubj) || /^you(?:'ve)?\s+paid\b/i.test(cleanSubj);

  if (!isCardNotice && (isPaymeSender || isPaymeText)) {
    // 1a. PayMe bank withdrawal -> internal transfer
    if (/your\s+bank\s+transfer\s+was\s+successful|from\s+your\s+payme\s+wallet\s+to\s+your\s+bank\s+account/i.test(full)) {
      const amt = extractCurrencyAmount(cleanBody) || extractCurrencyAmount(full);
      if (!amt) return null;
      return {
        source: 'payme',
        type: 'transfer',
        merchant: 'PayMe 提現至銀行',
        merchant_raw: full.slice(0, 160),
        amount_orig: amt.amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        category_hint: '內部轉帳',
        status_hint: 'auto'
      };
    }

    // 1b. PayMe wallet top-up
    if (/you\s+topped\s+up\s+your\s+payme\s+wallet|top[- ]?up|增值|added\s+.*to\s+your\s+payme/i.test(full)) {
      const amt = extractCurrencyAmount(cleanBody) || extractCurrencyAmount(full);
      // Real "You topped up your PayMe wallet" email has no amount; skip it because HSBC card alert records PAYME FROM HSBC
      if (!amt) return null;
      return {
        source: 'payme',
        type: 'transfer',
        merchant: 'PayMe 增值',
        merchant_raw: full.slice(0, 160),
        amount_orig: amt.amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        category_hint: '內部轉帳',
        status_hint: 'auto'
      };
    }

    // 1c. PayMe P2P incoming ("Jason Chan paid you" + "+ HKD 85.00" + optional note)
    const subjPaidYou = cleanSubj.match(/^(.+?)\s+paid\s+you\.?$/i);
    const bodyPaidYou = cleanBody.match(/(?:^|\n)([^\n]{1,60}?)\s*\n+\s*paid\s+you\.?/i);
    const legacyReceived = full.match(/(?:received|收到)\s*(?:HK\$|HKD|\$)\s*[\d,.]+\s*(?:from|來自)\s*([^\n.,]+)/i);

    if (subjPaidYou || bodyPaidYou || legacyReceived) {
      const payer = normalizeMerchant((subjPaidYou && subjPaidYou[1]) || (bodyPaidYou && bodyPaidYou[1]) || (legacyReceived && legacyReceived[1]));
      const signedAmt = cleanBody.match(/\+\s*(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i) || extractCurrencyAmount(full);
      const amount = signedAmt
        ? (typeof signedAmt.amount === 'number' ? signedAmt.amount : parseFloat(signedAmt[1].replace(/,/g, '')))
        : 0;
      if (!amount || amount <= 0) return null;

      let p2pNote = '';
      const noteAfterAmt = cleanBody.match(/\+\s*(?:HKD|HK\$|\$)\s*[\d,]+(?:\.\d{1,2})?\s*\n+([^\n]+)/i);
      if (noteAfterAmt && !/^\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(noteAfterAmt[1].trim())) {
        p2pNote = noteAfterAmt[1].trim();
      }

      return {
        source: 'payme',
        type: 'income',
        merchant: `PayMe 收款 - ${payer}`,
        merchant_raw: full.slice(0, 160),
        amount_orig: amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        category_hint: '收入',
        status_hint: 'needs_review',
        note: p2pNote
      };
    }

    // 1d. PayMe business payment ("You've paid the business Suica Charge" + "- HKD 372.28")
    const subjBiz = cleanSubj.match(/^you(?:'ve)?\s+paid\s+the\s+business\s+(.+)$/i);
    const bodyBiz = cleanBody.match(/you(?:'ve)?\s+paid\s+the\s+business\s*\n+\s*([^\n]+)/i);
    if (subjBiz || bodyBiz) {
      if (/payment\s+status\s*\n?\s*(?:declined|failed|cancelled|rejected|unsuccessful)/i.test(cleanBody)) {
        return null;
      }
      const bizName = normalizeMerchant((subjBiz && subjBiz[1]) || (bodyBiz && bodyBiz[1]));
      const billedMatch = cleanBody.match(/-\s*(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i) || extractCurrencyAmount(cleanBody);
      const amount = billedMatch
        ? (typeof billedMatch.amount === 'number' ? billedMatch.amount : parseFloat(billedMatch[1].replace(/,/g, '')))
        : 0;
      if (!amount || amount <= 0) return null;

      const noteParts = [];
      const fxMatch = cleanBody.match(/\(-\s*(USD|JPY|GBP|EUR|TWD|CNY|RMB)\s*([\d,]+(?:\.\d{1,2})?)\)/i);
      if (fxMatch) noteParts.push(`原幣 ${fxMatch[1].toUpperCase()} ${fxMatch[2]}`);
      const feeMatch = cleanBody.match(/transaction\s+fee\s*\n?\s*(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
      if (feeMatch) noteParts.push(`手續費 HK$${feeMatch[1]}`);

      return {
        source: 'payme',
        type: 'expense',
        merchant: bizName,
        merchant_raw: full.slice(0, 160),
        amount_orig: amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        note: noteParts.join(' · ')
      };
    }

    // 1e. PayMe P2P outgoing ("You paid Lily Yiu" + "- HKD 66.00" + optional note)
    const subjP2pOut = cleanSubj.match(/^you(?:'ve)?\s+paid\s+(?!the\s+business\b)(.+)$/i);
    const bodyP2pOut = cleanBody.match(/(?:^|\n)you(?:'ve)?\s+paid\s*\n+\s*(?!the\s+business\b)([^\n]+)/i);
    const legacyPaid = full.match(/(?:paid|sent|付款|轉帳)\s*(?:HK\$|HKD|\$)?\s*[\d,.]*\s*(?:to|給|予)\s*([^\n.,(]+)/i);

    if (subjP2pOut || bodyP2pOut || legacyPaid) {
      const recipient = normalizeMerchant((subjP2pOut && subjP2pOut[1]) || (bodyP2pOut && bodyP2pOut[1]) || (legacyPaid && legacyPaid[1]));
      const amtMatch = cleanBody.match(/-\s*(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i) || extractCurrencyAmount(full);
      const amount = amtMatch
        ? (typeof amtMatch.amount === 'number' ? amtMatch.amount : parseFloat(amtMatch[1].replace(/,/g, '')))
        : 0;
      if (!amount || amount <= 0) return null;

      let p2pNote = '';
      const noteAfterAmt = cleanBody.match(/-\s*(?:HKD|HK\$|\$)\s*[\d,]+(?:\.\d{1,2})?\s*\n+([^\n]+)/i);
      if (noteAfterAmt && !/^\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(noteAfterAmt[1].trim())) {
        p2pNote = noteAfterAmt[1].trim();
      }

      return {
        source: 'payme',
        type: 'expense',
        merchant: recipient,
        merchant_raw: `${recipient}${p2pNote ? ' - ' + p2pNote : ''} | ${full}`.slice(0, 160),
        amount_orig: amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        note: p2pNote
      };
    }

    return null;
  }

  // 2. HSBC Credit Card Repayment ("您已繳付信用卡款項" / "繳付您的信用卡款項")
  if (/您已繳付信用卡款項|繳付您的信用卡款項|credit\s+card\s+payment\s+confirmation/i.test(full)) {
    const amt = extractCurrencyAmount(cleanBody) || extractCurrencyAmount(full);
    if (!amt) return null;
    const cardMatch = cleanBody.match(/(?:結尾號碼為|ending\s+(?:with|in))[:：\s]*(\d{4})/i);
    return {
      source: 'email',
      type: 'transfer',
      merchant: cardMatch ? `信用卡還款 (*${cardMatch[1]})` : '信用卡還款',
      merchant_raw: full.slice(0, 160),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: 'HSBC 戶口',
      category_hint: '內部轉帳',
      status_hint: 'auto'
    };
  }

  // 3. HSBC Fund Transfer Credit Advice ("轉賬存款通知書")
  if (/fund\s+transfer\s+credit\s+advice|轉賬存款通知書|已將一筆轉賬存款存入您的戶口/i.test(full)) {
    const amtLine = cleanBody.match(/(?:payment\s+amount|付款金額)[:：\s]*\n?\s*(?:[A-Z]{3}\s*[\d,.]+|HK\$[\d,.]+)/i);
    const amt = (amtLine && extractCurrencyAmount(amtLine[0])) || extractCurrencyAmount(cleanBody);
    if (!amt) return null;

    const payerMatch = cleanBody.match(/(?:payer|付款人)[:：\s]*\n+(?:付款人[:：\s]*\n+)?([^\n]+)/i);
    const bankMatch = cleanBody.match(/(?:payer\s+bank[^\n]*|付款銀行[^\n]*)[:：\s]*\n+(?:付款銀行[^\n]*\n+)?([^\n]+)/i);
    const payer = payerMatch ? normalizeMerchant(payerMatch[1]) : 'FPS 轉數快入帳';
    const bankName = bankMatch ? bankMatch[1].trim() : '';

    return {
      source: 'fps',
      type: 'income',
      merchant: payer,
      merchant_raw: full.slice(0, 160),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: 'HSBC FPS',
      category_hint: '收入',
      status_hint: 'needs_review',
      note: bankName ? `來源銀行：${bankName}` : ''
    };
  }

  // 4. HSBC / Chong Hing Bank Outgoing Payment Transfer / FPS
  if (
    /successful\s+payment\s+transfer|付款轉賬成功/i.test(full) ||
    ((lower.includes('faster payment') || lower.includes('fps') || full.includes('轉數快')) &&
      /credited|received|存入|收到|debited|transferred|轉出|轉賬/i.test(full))
  ) {
    const amtLine = cleanBody.match(/(?:^|\n)(?:payment\s+amount|付款金額|金額)[:：\s]*\n?\s*(?:[A-Z]{3}\s*[\d,.]+|HK\$[\d,.]+)/i);
    const amt = (amtLine && extractCurrencyAmount(amtLine[0])) || extractCurrencyAmount(full);
    if (!amt) return null;

    const isChongHing = senderLower.includes('chbank') || /chong\s+hing\s+bank|創興銀行/i.test(`${full}\n${text || ''}`);
    const isIncoming = /credited|received|存入|收到/i.test(full) && !/debited|payee\s+name|收款人|轉賬至|支付/i.test(full);
    const partyMatch =
      cleanBody.match(/(?:payee\s+name|收款人姓名|收款人|付款人姓名|付款人)[:：\s]+([^\n\r]+)/i) ||
      full.match(/(?:to|from|收款人姓名|收款人|付款人姓名|付款人)[:：\s]+([^\n\r,]+)/i);

    const noteParts = [];
    const targetMatch = cleanBody.match(/(?:^|\n)轉賬至[:：\s]+([^\n\r]+)/i);
    if (targetMatch) noteParts.push(`轉賬至 ${targetMatch[1].trim()}`);
    const feeMatch = cleanBody.match(/(?:^|\n)手續費[:：\s]+(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (feeMatch && parseFloat(feeMatch[1].replace(/,/g, '')) > 0) {
      noteParts.push(`手續費 HK$${feeMatch[1]}`);
    }

    return {
      source: 'fps',
      type: isIncoming ? 'income' : 'expense',
      merchant: partyMatch ? normalizeMerchant(partyMatch[1]) : (isIncoming ? 'FPS 轉數快入帳' : 'FPS 轉數快轉出'),
      merchant_raw: full.slice(0, 160),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: isChongHing ? '創興銀行 FPS' : 'HSBC FPS',
      category_hint: isIncoming ? '收入' : undefined,
      status_hint: 'needs_review',
      note: noteParts.join(' · ')
    };
  }

  // 5. HSBC Credit Card Transaction Notification / SMS
  const isCardSignal =
    senderLower.includes('hsbc_cnp@notification.hsbc.com.hk') ||
    /credit\s+card\s+transaction\s+notification|滙豐信用卡交易通知|card-not-present|transaction\s+alert|was\s+used\s+for|has\s+been\s+approved|已批核|已授權|hsbc\s+sms|^hsbc:/i.test(full);

  if (isCardSignal) {
    const amtLine = cleanBody.match(/(?:^|\n)amount\s*[:：]?\s*\n?\s*([^\n]+)/i);
    const amt = (amtLine && extractCurrencyAmount(amtLine[1])) || extractCurrencyAmount(cleanBody) || extractCurrencyAmount(full);
    if (!amt) return null;

    const tableMerch = cleanBody.match(/(?:^|\n)merchant\s*[:：]?\s*\n+\s*([^\n\r]+)/i);
    const inlineMerch =
      cleanBody.match(/(?:\bat\b|於)\s*([A-Za-z0-9\u4e00-\u9fff'&.*\-/ ]{2,45}?)(?=\s*(?:on|on your|using|Card|於|\d{2}\/\d{2}|\d{4}-\d{2}|has been|已批核|已授權)|[.,\n]|$)/i) ||
      cleanBody.match(/Merchant[:\s]+([^\n\r]+)/i);

    const rawMerch = (tableMerch && tableMerch[1]) || (inlineMerch && inlineMerch[1]) || 'HSBC 信用卡消費';
    const merchant = normalizeMerchant(rawMerch);
    const transferCheck = detectTransferType(merchant, cleanBody);

    return {
      source: lower.includes('sms') || full.length < 220 ? 'sms' : 'email',
      type: transferCheck || 'expense',
      merchant,
      merchant_raw: full.slice(0, 160),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: 'HSBC 信用卡',
      category_hint: transferCheck ? '內部轉帳' : undefined,
      status_hint: transferCheck ? 'auto' : undefined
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

/**
 * Determine whether an automatically recorded transaction should trigger a push notification.
 */
export function shouldNotifyTransaction(tx, settings = {}) {
  if (!tx || !settings || !settings.enabled) return false;
  if (settings.skipTransfers !== false && tx.type === 'transfer') return false;
  if (settings.scope === 'review_only' && tx.status !== 'needs_review') return false;
  return true;
}

/**
 * Check if a category's monthly net spend crossed a new budget threshold (e.g. 80% or 100%)
 * that has not yet been alerted for this yearMonth.
 * Returns { category, yearMonth, spent, limit, pct, threshold } or null.
 */
export function computeBudgetAlertCrossing(transactions = [], budgets = [], yearMonth, category, sentMap = {}) {
  if (!yearMonth || !category) return null;
  const budgetObj = budgets.find((b) => b.category === category);
  const limit = budgetObj ? Number(budgetObj.monthly_limit_hkd) : 0;
  if (!limit || limit <= 0) return null;

  const warnThreshold = Number(budgetObj.alert_threshold_pct) || 80;
  let spent = 0;
  for (const t of transactions) {
    if (!(t.date || '').startsWith(yearMonth)) continue;
    if (t.category !== category) continue;
    if (t.type === 'expense') {
      spent += t.my_share_hkd !== undefined ? Number(t.my_share_hkd) : calculateNetShare(t.amount_hkd, t.recovered_hkd);
    } else if (t.type === 'refund') {
      spent -= Number(t.amount_hkd) || 0;
    }
  }
  spent = Math.round(Math.max(0, spent) * 100) / 100;
  const pct = Math.round((spent / limit) * 1000) / 10;

  let level = 0;
  if (pct >= 100) level = 100;
  else if (pct >= warnThreshold) level = warnThreshold;
  if (level === 0) return null;

  const key = `${yearMonth}_${category}`;
  const prevLevel = Number(sentMap[key]) || 0;
  if (level <= prevLevel) return null;

  return { category, yearMonth, spent, limit, pct, threshold: level, key };
}

