import { CURRENCIES, formatHktDate, getCurrentHktYearMonth, getSourceMeta, normalizePaymentMethod } from './config.js';
import {
  parseAmountValue,
  extractCurrencyAmount,
  isAmountOnlyText,
  isGenericOctopusMerchant,
  isGenericPlaceholderMerchant,
  isGenericDedupMerchant,
  merchantTokens,
  merchantsLikelySame,
  stripEmailBoilerplate,
  formatEmailMerchantRaw,
  matchMerchantRule,
  isPaymeThirdPartyExpense,
  resolvePaymeExpenseClassification,
  planPaymeChineseReprocess,
  findDuplicateTransaction,
  personalNetHkd,
  spendContributionHkd,
  summarizeNetSpend,
  parseLinkedAllocations,
  formatLinkedAllocations,
  parseTagsList,
  normalizeTagsString,
  getStatementCycleWindow,
  parseAccountLast4List,
  normalizeAccountLast4,
  extractCardLast4,
  isGenericCardPaymentMethod,
  matchAccountForTx,
  resolvePaymentMethodDisplay,
  computePendingSplitHkd,
  normalizeOcrDraft,
  normalizeTaxReserveConfig,
  evaluateSimpleMath,
  isDeletedTransaction,
  activeTransactions,
  isTrashPurgeEligible,
  formatClassificationMeta,
  buildAuditDiff,
  computeAutomationHealth,
  parseCategoryAllocations,
  normalizeCategoryAllocations,
  categoryContributionBreakdown,
  filterTransactions,
  summarizeFilteredTransactions,
  refundSummaryForTransaction,
  backupChecksum,
  sanitizeBackupValue,
  buildBackupPayload,
  validateBackupPayload,
  planRestore,
  parseCsvText,
  detectCsvMapping,
  planCsvImport,
  computeBudgetPace,
  computeCashFlowForecast,
  generateStatementCycles,
  computeStatementSummary,
  computeMonthCloseChecklist,
  normalizeRecurringYearMonth,
  maxRecurringYearMonth,
  recurringOccurrenceDate,
  recurringDefinitionSignature,
  recurringOccurrenceRef,
  findRecurringOccurrenceTransaction,
  isRecurringOccurrenceLogged,
  mergeRecurringDefinitions,
  planRecurringDailyRun,
  planDuplicateRecurringCleanup,
  isOctopusJourneyInProgressText,
  isOctopusAccessTapText,
  isOctopusNonTransactionStateText,
  planOctopusJourneyEntryCleanup,
  planOctopusAccessTapCleanup,
  planOctopusExitBalanceCorrection,
  detectRecurringCandidates,
  detectSubscriptionPriceChanges,
  findUnconfiguredCardPaymentMethods,
  BALANCE_SHEET_GROUPS,
  normalizeBalanceSheetKind,
  isLiabilityKind,
  normalizeBalanceSheetConfig,
  extractGoogleSheetId,
  parseIbkrSheetData,
  computeNetWorthSeries,
  computeBalanceSheet,
  parseLoanSplit,
  formatLoanSplitJson,
  normalizeLoanProfile,
  computeLoanInstallmentSplit,
  loanRepaymentRef,
  planLoanRepaymentDailyRun,
  computeSpendingCalendarMonth,
  computeFinancialWeather
} from './shared-core.js';

export {
  parseAmountValue,
  extractCurrencyAmount,
  isAmountOnlyText,
  isGenericOctopusMerchant,
  isGenericPlaceholderMerchant,
  isGenericDedupMerchant,
  merchantTokens,
  merchantsLikelySame,
  stripEmailBoilerplate,
  formatEmailMerchantRaw,
  matchMerchantRule,
  isPaymeThirdPartyExpense,
  resolvePaymeExpenseClassification,
  planPaymeChineseReprocess,
  findDuplicateTransaction,
  personalNetHkd,
  spendContributionHkd,
  summarizeNetSpend,
  parseLinkedAllocations,
  formatLinkedAllocations,
  parseTagsList,
  normalizeTagsString,
  getStatementCycleWindow,
  parseAccountLast4List,
  normalizeAccountLast4,
  extractCardLast4,
  isGenericCardPaymentMethod,
  matchAccountForTx,
  resolvePaymentMethodDisplay,
  computePendingSplitHkd,
  normalizeOcrDraft,
  normalizeTaxReserveConfig,
  evaluateSimpleMath,
  isDeletedTransaction,
  activeTransactions,
  isTrashPurgeEligible,
  formatClassificationMeta,
  buildAuditDiff,
  computeAutomationHealth,
  parseCategoryAllocations,
  normalizeCategoryAllocations,
  categoryContributionBreakdown,
  filterTransactions,
  summarizeFilteredTransactions,
  refundSummaryForTransaction,
  backupChecksum,
  sanitizeBackupValue,
  buildBackupPayload,
  validateBackupPayload,
  planRestore,
  parseCsvText,
  detectCsvMapping,
  planCsvImport,
  computeBudgetPace,
  computeCashFlowForecast,
  generateStatementCycles,
  computeStatementSummary,
  computeMonthCloseChecklist,
  normalizeRecurringYearMonth,
  maxRecurringYearMonth,
  recurringOccurrenceDate,
  recurringDefinitionSignature,
  recurringOccurrenceRef,
  findRecurringOccurrenceTransaction,
  isRecurringOccurrenceLogged,
  mergeRecurringDefinitions,
  planRecurringDailyRun,
  planDuplicateRecurringCleanup,
  isOctopusJourneyInProgressText,
  isOctopusAccessTapText,
  isOctopusNonTransactionStateText,
  planOctopusJourneyEntryCleanup,
  planOctopusAccessTapCleanup,
  planOctopusExitBalanceCorrection,
  detectRecurringCandidates,
  detectSubscriptionPriceChanges,
  findUnconfiguredCardPaymentMethods,
  BALANCE_SHEET_GROUPS,
  normalizeBalanceSheetKind,
  isLiabilityKind,
  normalizeBalanceSheetConfig,
  extractGoogleSheetId,
  parseIbkrSheetData,
  computeNetWorthSeries,
  computeBalanceSheet,
  parseLoanSplit,
  formatLoanSplitJson,
  normalizeLoanProfile,
  computeLoanInstallmentSplit,
  loanRepaymentRef,
  planLoanRepaymentDailyRun,
  computeSpendingCalendarMonth,
  computeFinancialWeather
};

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

  const failedRe = /unable\s+to\s+pay|reached\s+your\s+top[- ]?up\s+limit|payment\s+(?:failed|declined|unsuccessful)|transaction\s+(?:declined|failed|unsuccessful)|未能付款|交易失敗|付款失敗|已被拒絕|被拒收|拒收|拒絕交易|交易被拒/i;
  if (failedRe.test(combined)) return true;

  const nonCashRe = /converted\s+rewardcash|rewardcash\s+to\s+moneyback|獎賞錢.{0,12}易賞錢|system\s+maintenance|系統維護|complete\s+your\s+mobile\s+wallet\s+setup|one[- ]time\s+password|\botp\b|一次性密碼|驗證碼|estatement|電子結單|「個人預算」/i;
  if (nonCashRe.test(combined)) return true;

  const promoRe = /\bunsubscribe\b|promotional\s+emails|取消訂閱|推廣電郵|offer\s+extended|save\s+big|final\s+call!|don't\s+miss\s+out|promotion\s+period|earn\s+hsbc\s+redcoin|redcoin\s+(?:reward|mission)|mystery\s+voucher|\b\d+%\s*(?:rebate|off)\b|抽獎|優惠期/i;
  if (promoRe.test(combined)) return true;

  return false;
}


const PAYME_AMOUNT_TOKEN = '(?:HKD|HK\\$|港幣|港元|\\$)';
function paymeSignedAmount(body, sign) {
  const re = new RegExp((sign === '+' ? '\\+' : '-') + '\\s*' + PAYME_AMOUNT_TOKEN + '\\s*([\\d,]+(?:\\.\\d{1,2})?)', 'i');
  const m = String(body || '').match(re);
  return m ? parseFloat(m[1].replace(/,/g, '')) : 0;
}
function paymeNoteAfterSignedAmount(body, sign) {
  const re = new RegExp((sign === '+' ? '\\+' : '-') + '\\s*' + PAYME_AMOUNT_TOKEN + '\\s*[\\d,]+(?:\\.\\d{1,2})?\\s*\\n+([^\\n]+)', 'i');
  const m = String(body || '').match(re);
  if (!m) return '';
  const note = m[1].trim();
  if (/^\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(note)) return '';
  if (/^(?:交易|transaction|付款狀態|payment status|交易編號|transaction id)$/i.test(note)) return '';
  return note;
}
function cleanPaymePartyName(value) {
  return normalizeMerchant(String(value || '')
    .replace(/^商戶\s*/i, '')
    .replace(/[。.!！]+$/g, '')
    .trim());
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
  const isPaymeText = /\bpayme\b/i.test(full) || /\bpaid\s+you\b/i.test(cleanSubj) || /^you(?:'ve)?\s+paid\b/i.test(cleanSubj) || /^(?:你已向.+?(?:過數|付款|轉賬|轉帳)|你已付款(?:俾|給|予).+|你已收到.+?(?:過數|付款|轉賬|轉帳)|.+?(?:已)?向你(?:過數|付款|轉賬|轉帳)|你已增值|成功增值|銀行轉賬成功|你已轉賬至銀行)/.test(cleanSubj);

  if (!isCardNotice && (isPaymeSender || isPaymeText)) {
    // 1a. PayMe bank withdrawal -> internal transfer
    if (/your\s+bank\s+transfer\s+was\s+successful|from\s+your\s+payme\s+wallet\s+to\s+your\s+bank\s+account|銀行轉賬成功|你已轉賬至銀行(?:賬戶|帳戶)?|已轉賬至銀行(?:賬戶|帳戶)?|從\s*PayMe\s*錢包轉至銀行|PayMe\s*錢包.*轉至銀行/i.test(full)) {
      const amt = extractCurrencyAmount(cleanBody) || extractCurrencyAmount(full);
      if (!amt) return null;
      return {
        source: 'payme',
        type: 'transfer',
        merchant: 'PayMe 提現至銀行',
        merchant_raw: formatEmailMerchantRaw('PayMe 提現至銀行', cleanSubj, cleanBody),
        amount_orig: amt.amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        category_hint: '內部轉帳',
        status_hint: 'auto'
      };
    }

    // 1b. PayMe wallet top-up
    if (/you\s+topped\s+up\s+your\s+payme\s+wallet|top[- ]?up|added\s+.*to\s+your\s+payme|你已增值\s*PayMe|成功增值.*PayMe|已為\s*PayMe\s*增值|增值\s*PayMe\s*(?:賬戶|帳戶|錢包)|PayMe\s*(?:賬戶|帳戶|錢包).*增值成功/i.test(full)) {
      const amt = extractCurrencyAmount(cleanBody) || extractCurrencyAmount(full);
      // Real "You topped up your PayMe wallet" email has no amount; skip it because HSBC card alert records PAYME FROM HSBC
      if (!amt) return null;
      return {
        source: 'payme',
        type: 'transfer',
        merchant: 'PayMe 增值',
        merchant_raw: formatEmailMerchantRaw('PayMe 增值', cleanSubj, cleanBody),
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
    const legacyReceived = full.match(/(?:received|收到)\s*(?:HK\$|HKD|港幣|港元|\$)\s*[\d,.]+\s*(?:from|來自)\s*([^\n.,]+)/i);
    const subjPaidYouZh = cleanSubj.match(/^(.+?)(?:已)?向你(?:過數|付款|轉賬|轉帳)[。.]?$/);
    const bodyPaidYouZh = cleanBody.match(/(?:^|\n)([^\n]{1,60}?)(?:已)?向你(?:過數|付款|轉賬|轉帳)[。.]?(?:\n|$)/);
    const subjReceivedZh = cleanSubj.match(/^你已收到\s*(.+?)(?:嘅|的)?(?:過數|付款|轉賬|轉帳)[。.]?$/);
    const bodyReceivedZh = cleanBody.match(/(?:^|\n)你已收到\s*([^\n]+?)(?:嘅|的)?(?:過數|付款|轉賬|轉帳)[。.]?(?:\n|$)/);

    if (subjPaidYou || bodyPaidYou || legacyReceived || subjPaidYouZh || bodyPaidYouZh || subjReceivedZh || bodyReceivedZh) {
      const payer = cleanPaymePartyName((subjPaidYou && subjPaidYou[1]) || (bodyPaidYou && bodyPaidYou[1]) || (legacyReceived && legacyReceived[1]) || (subjPaidYouZh && subjPaidYouZh[1]) || (bodyPaidYouZh && bodyPaidYouZh[1]) || (subjReceivedZh && subjReceivedZh[1]) || (bodyReceivedZh && bodyReceivedZh[1]));
      const signedAmt = paymeSignedAmount(cleanBody, '+') || extractCurrencyAmount(full);
      const amount = signedAmt
        ? (typeof signedAmt === 'number' ? signedAmt : signedAmt.amount)
        : 0;
      if (!amount || amount <= 0) return null;

      const p2pNote = paymeNoteAfterSignedAmount(cleanBody, '+');

      const merchName = `PayMe 收款 - ${payer}`;
      return {
        source: 'payme',
        type: 'income',
        merchant: merchName,
        merchant_raw: formatEmailMerchantRaw(merchName, cleanSubj, cleanBody),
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
    const subjBizZh = cleanSubj.match(/^你已向商戶\s*(.+?)(?:付款|過數|轉賬|轉帳)[。.]?$/) || cleanSubj.match(/^你已付款(?:俾|給|予)商戶\s*(.+?)[。.]?$/);
    const bodyBizZh = cleanBody.match(/(?:^|\n)你已向商戶\s*([^\n]+?)(?:付款|過數|轉賬|轉帳)[。.]?(?:\n|$)/) || cleanBody.match(/(?:^|\n)你已付款(?:俾|給|予)商戶\s*([^\n]+?)[。.]?(?:\n|$)/);
    if (subjBiz || bodyBiz || subjBizZh || bodyBizZh) {
      if (/payment\s+status\s*\n?\s*(?:declined|failed|cancelled|rejected|unsuccessful)|付款狀態\s*\n?\s*(?:失敗|被拒|取消|拒絕)/i.test(cleanBody)) {
        return null;
      }
      const bizName = cleanPaymePartyName((subjBiz && subjBiz[1]) || (bodyBiz && bodyBiz[1]) || (subjBizZh && subjBizZh[1]) || (bodyBizZh && bodyBizZh[1]));
      const billedMatch = paymeSignedAmount(cleanBody, '-') || extractCurrencyAmount(cleanBody);
      const amount = billedMatch
        ? (typeof billedMatch === 'number' ? billedMatch : billedMatch.amount)
        : 0;
      if (!amount || amount <= 0) return null;

      const noteParts = [];
      const fxMatch = cleanBody.match(/\(-\s*(USD|JPY|GBP|EUR|TWD|CNY|RMB)\s*([\d,]+(?:\.\d{1,2})?)\)/i);
      if (fxMatch) noteParts.push(`原幣 ${fxMatch[1].toUpperCase()} ${fxMatch[2]}`);
      const feeMatch = cleanBody.match(/(?:transaction\s+fee|手續費)\s*\n?\s*(?:HKD|HK\$|港幣|港元|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
      if (feeMatch) noteParts.push(`手續費 HK$${feeMatch[1]}`);

      return {
        source: 'payme',
        type: 'expense',
        merchant: bizName,
        merchant_raw: formatEmailMerchantRaw(bizName, cleanSubj, cleanBody),
        amount_orig: amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        payme_third_party_expense: true,
        classification_reason: 'PayMe 俾第三者固定計支出',
        note: noteParts.join(' · ')
      };
    }

    // 1e. PayMe P2P outgoing ("You paid Lily Yiu" + "- HKD 66.00" + optional note)
    const subjP2pOut = cleanSubj.match(/^you(?:'ve)?\s+paid\s+(?!the\s+business\b)(.+)$/i);
    const bodyP2pOut = cleanBody.match(/(?:^|\n)you(?:'ve)?\s+paid\s*\n+\s*(?!the\s+business\b)([^\n]+)/i);
    const legacyPaid = full.match(/(?:paid|sent|付款|轉帳)\s*(?:HK\$|HKD|港幣|港元|\$)?\s*[\d,.]*\s*(?:to|給|予)\s*([^\n.,(]+)/i);
    const subjP2pOutZh = cleanSubj.match(/^你已向\s*(.+?)\s*(?:過數|付款|轉賬|轉帳)[。.]?$/) || cleanSubj.match(/^你已付款(?:俾|給|予)\s*(.+?)[。.]?$/) || cleanSubj.match(/^已向\s*(.+?)\s*(?:過數|付款|轉賬|轉帳)[。.]?$/);
    const bodyP2pOutZh = cleanBody.match(/(?:^|\n)你已向\s*([^\n]+?)\s*(?:過數|付款|轉賬|轉帳)[。.]?(?:\n|$)/) || cleanBody.match(/(?:^|\n)你已付款(?:俾|給|予)\s*([^\n]+?)[。.]?(?:\n|$)/) || cleanBody.match(/(?:^|\n)已向\s*([^\n]+?)\s*(?:過數|付款|轉賬|轉帳)[。.]?(?:\n|$)/);

    if (subjP2pOut || bodyP2pOut || legacyPaid || subjP2pOutZh || bodyP2pOutZh) {
      const recipient = cleanPaymePartyName((subjP2pOut && subjP2pOut[1]) || (bodyP2pOut && bodyP2pOut[1]) || (subjP2pOutZh && subjP2pOutZh[1]) || (bodyP2pOutZh && bodyP2pOutZh[1]) || (legacyPaid && legacyPaid[1]));
      const amtMatch = paymeSignedAmount(cleanBody, '-') || extractCurrencyAmount(full);
      const amount = amtMatch
        ? (typeof amtMatch === 'number' ? amtMatch : amtMatch.amount)
        : 0;
      if (!amount || amount <= 0) return null;

      const p2pNote = paymeNoteAfterSignedAmount(cleanBody, '-');

      return {
        source: 'payme',
        type: 'expense',
        merchant: recipient,
        merchant_raw: formatEmailMerchantRaw(`${recipient}${p2pNote ? ' - ' + p2pNote : ''}`, cleanSubj, cleanBody),
        amount_orig: amount,
        currency: 'HKD',
        payment_method: 'PayMe',
        payme_third_party_expense: true,
        classification_reason: 'PayMe 俾第三者固定計支出',
        note: p2pNote
      };
    }

    return null;
  }

  // 2. HSBC Credit Card Repayment ("您已繳付信用卡款項" / "繳付您的信用卡款項")
  if (/您已繳付信用卡款項|繳付您的信用卡款項|credit\s+card\s+payment\s+confirmation/i.test(full)) {
    const amt = extractCurrencyAmount(cleanBody) || extractCurrencyAmount(full);
    if (!amt) return null;
    const cardMatch = cleanBody.match(/(?:結尾號碼為|結尾數字|ending\s+(?:with|in))[:：\s]*(\d{4})/i);
    const cardLast4 = cardMatch ? cardMatch[1] : extractCardLast4(cleanBody);
    const repayMerch = cardLast4 ? `信用卡還款 (*${cardLast4})` : '信用卡還款';
    return {
      source: 'email',
      type: 'transfer',
      merchant: repayMerch,
      merchant_raw: formatEmailMerchantRaw(repayMerch, cleanSubj, cleanBody),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: 'HSBC 戶口',
      card_last4: cardLast4,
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
      merchant_raw: formatEmailMerchantRaw(payer, cleanSubj, cleanBody),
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

    const fpsMerch = partyMatch ? normalizeMerchant(partyMatch[1]) : (isIncoming ? 'FPS 轉數快入帳' : 'FPS 轉數快轉出');
    return {
      source: 'fps',
      type: isIncoming ? 'income' : 'expense',
      merchant: fpsMerch,
      merchant_raw: formatEmailMerchantRaw(fpsMerch, cleanSubj, cleanBody),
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
    const cardLast4 = extractCardLast4(cleanBody) || extractCardLast4(full);

    return {
      source: lower.includes('sms') || full.length < 220 ? 'sms' : 'email',
      type: transferCheck || 'expense',
      merchant,
      merchant_raw: formatEmailMerchantRaw(merchant, cleanSubj, cleanBody),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: cardLast4 ? `HSBC (*${cardLast4})` : 'HSBC 信用卡',
      card_last4: cardLast4,
      category_hint: transferCheck ? '內部轉帳' : undefined,
      status_hint: transferCheck ? 'auto' : undefined
    };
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
 * Normalize recurring last_run_ym values (including Google Sheets Date objects or ISO strings)
 * into Hong Kong 'YYYY-MM' strings.
 */
export function normalizeYearMonth(val) {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Hong_Kong',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(val);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    return y && m ? `${y}-${m}` : '';
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}$/.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(0, 7);
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
      const parsed = new Date(s);
      if (!Number.isNaN(parsed.getTime())) {
        return normalizeYearMonth(parsed);
      }
    }
    const m = s.match(/^(\d{4})[/-](\d{1,2})/);
    if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}`;
  }
  return '';
}

/**
 * Check whether a recurring rule has already been logged for yearMonth in existing transactions.
 */
export function isRecurringAlreadyLogged(rec, yearMonth, existingTxList = []) {
  return isRecurringOccurrenceLogged(rec, yearMonth, existingTxList);
}
export function stripBalanceSuffix(text) {
  return String(text || '')
    .replace(
      /(?:^|[\s，,。.;；])(?:(?:你的|您的|你嘅|您嘅)\s*)?(?:(?:新|剩餘|目前|現時|可用)\s*)?(?:餘額|餘值)\s*(?:為|是|係)?\s*[:：]?\s*(?:HK\$|HKD|\$)?\s*[\d,]+(?:\.\d{1,2})?\s*[。.]?/gi,
      ' '
    )
    .replace(
      /(?:^|[\s，,。.;；])(?:your\s+)?(?:(?:remaining|new|current|available)(?:\s+(?:balance|value))?|balance|value)(?:\s+is)?\s*[:：]?\s*(?:HK\$|HKD|\$)?\s*[\d,]+(?:\.\d{1,2})?\s*[。.]?/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanWalletMerchantLabel(text) {
  return normalizeMerchant(
    String(text || '')
      .replace(/(?:HK\$|HKD|\$)\s*[\d,]+(?:\.\d{1,2})?/gi, ' ')
      .replace(/\b(?:purchase|payment)\b/gi, ' ')
      .replace(/\s*[:：]\s*$/g, '')
      .replace(/^\s*[:：]\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Parse iOS 27 Apple Wallet Notification (title / subtitle / body) into structured transaction.
 */
export function parseWalletNotification(title = '', subtitle = '', body = '') {
  const t = String(title || '').trim();
  const sub = String(subtitle || '').trim();
  const b = String(body || '').trim();
  const combined = [t, sub, b].filter(Boolean).join('\n');
  if (!combined) return null;

  const isOctopus =
    /octopus|八達通/i.test(t) ||
    (!t || /^(?:wallet|銀包|apple\s*pay)$/i.test(t)
      ? /octopus|八達通/i.test(combined)
      : /paid\s+with\s+octopus|八達通付款|八達通自動增值/i.test(combined));

  if (isOctopus && isOctopusNonTransactionStateText(combined)) return null;
  if (/low\s+balance|balance\s+is\s+low|餘額不足|低餘額/i.test(combined)) return null;
  if (/declined|failed|unsuccessful|cancelled|rejected|未能付款|交易失敗|付款失敗|已被拒絕|被拒收|拒收|拒絕交易|交易被拒/i.test(combined)) return null;
  if (/ready\s+for\s+apple\s+pay|added\s+to\s+wallet|card\s+added|verification\s+code|驗證碼|已加入銀包|可以使用/i.test(combined)) return null;

  const cleanBody = stripBalanceSuffix(b);
  const cleanSub = stripBalanceSuffix(sub);
  const cleanCombined = stripBalanceSuffix(combined);

  const amt =
    extractCurrencyAmount(cleanSub) ||
    extractCurrencyAmount(cleanBody) ||
    extractCurrencyAmount(cleanCombined);
  if (!amt || !(amt.amount > 0)) return null;

  if (isOctopus) {
    if (/add\s*value|auto[- ]?reload|top[- ]?up|reload|aavs|自動增值|增值/i.test(combined)) {
      return {
        source: 'octopus',
        type: 'transfer',
        merchant: '八達通增值',
        merchant_raw: combined.slice(0, 160),
        amount_orig: amt.amount,
        currency: amt.currency,
        payment_method: 'Apple Wallet 八達通',
        category_hint: '內部轉帳',
        status_hint: 'auto',
        note: '由 Apple Wallet 通知自動記錄'
      };
    }

    if (/\b(?:mtr|kmb|citybus|nwfb|long\s*win|lrt|light\s*rail|railway|rail|tram|ferry|minibus|bus|transit)\b|港鐵|鐵路|九巴|城巴|新巴|龍運|輕鐵|電車|渡輪|小巴|巴士|交通/i.test(combined)) {
      let transitMerchant = '八達通交通';
      if (/mtr|港鐵|鐵路|railway|\brail\b/i.test(combined)) {
        transitMerchant = '港鐵 MTR';
      } else if (sub && !isGenericOctopusMerchant(cleanSub) && !isAmountOnlyText(cleanSub)) {
        transitMerchant = cleanWalletMerchantLabel(cleanSub);
      } else if (/mtr|港鐵/i.test(combined)) {
        transitMerchant = '港鐵 MTR';
      } else if (/kmb|九巴/i.test(combined)) {
        transitMerchant = '九巴 KMB';
      } else if (/citybus|城巴/i.test(combined)) {
        transitMerchant = '城巴 Citybus';
      }
      return {
        source: 'octopus',
        type: 'expense',
        merchant: transitMerchant,
        merchant_raw: combined.slice(0, 160),
        amount_orig: amt.amount,
        currency: amt.currency,
        payment_method: 'Apple Wallet 八達通',
        category_hint: '交通',
        status_hint: 'auto',
        note: '由 Apple Wallet 通知自動記錄'
      };
    }

    const hasSpecificSub = Boolean(cleanSub && !isGenericOctopusMerchant(cleanSub) && !isAmountOnlyText(cleanSub));
    const merchant = hasSpecificSub ? cleanWalletMerchantLabel(cleanSub) : '八達通消費';
    return {
      source: 'octopus',
      type: 'expense',
      merchant,
      merchant_raw: combined.slice(0, 160),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: 'Apple Wallet 八達通',
      category_hint: '',
      status_hint: hasSpecificSub ? '' : 'needs_review',
      note: '由 Apple Wallet 通知自動記錄'
    };
  }

  const cardName = t || 'Apple Pay';
  let merchantCandidate = '';
  if (cleanSub && !isAmountOnlyText(cleanSub)) {
    merchantCandidate = cleanSub;
  } else {
    const bodyLines = cleanBody.split('\n').map((l) => l.trim()).filter(Boolean);
    merchantCandidate = bodyLines.find((l) => !isAmountOnlyText(l)) || '';
  }
  const merchant = cleanWalletMerchantLabel(merchantCandidate || 'Apple Pay 消費');
  const transferType = detectTransferType(merchant, combined);

  return {
    source: 'apple_pay',
    type: transferType || 'expense',
    merchant,
    merchant_raw: combined.slice(0, 160),
    amount_orig: amt.amount,
    currency: amt.currency,
    payment_method: cardName,
    category_hint: transferType ? '內部轉帳' : '',
    status_hint: transferType ? 'auto' : '',
    note: '由 Apple Wallet 通知自動記錄'
  };
}

/**
 * Parse structured payload from iPhone Shortcuts Transaction automation (Apple Pay / Octopus).
 * Returns null if non-Octopus transaction has 0 amount; creates a $0 pending draft for Octopus.
 */
export function parseStructuredShortcutPayload(payload = {}) {
  const rawAmt = payload.amount !== undefined ? payload.amount : payload.amount_orig;
  const amt = parseAmountValue(rawAmt);
  const cardName = String(payload.card || payload.payment_method || '').trim();
  const isOctopus =
    cardName.toLowerCase().includes('octopus') ||
    cardName.includes('八達通') ||
    payload.source === 'octopus';
  const rawMerch = String(payload.merchant || payload.merchant_raw || '').trim();
  const transferType = detectTransferType(rawMerch, cardName);
  if (isOctopus && isOctopusNonTransactionStateText([
    payload.merchant,
    payload.merchant_raw,
    payload.note,
    payload.status,
    payload.title,
    payload.subtitle,
    payload.body
  ].filter(Boolean).join('\n'))) return null;

  if (isOctopus && amt <= 0) {
    return {
      source: 'octopus',
      type: 'expense',
      merchant: '八達通消費（待補金額）',
      merchant_raw: rawMerch || cardName || 'Octopus',
      amount_orig: 0,
      currency: String(payload.currency || 'HKD').toUpperCase(),
      payment_method: cardName || 'Apple Wallet 八達通',
      category_hint: '其他',
      status_hint: 'needs_review',
      allow_zero_amount: true,
      source_ref: payload.source_ref || '',
      timestamp: payload.timestamp || new Date().toISOString(),
      note: payload.note || '八達通拍卡（系統未回傳金額，請補填實付銀碼）'
    };
  }

  if (!amt || amt <= 0) return null;

  let finalMerchant = rawMerch || 'Apple Pay 消費';
  let statusHint = payload.status || '';
  if (isOctopus) {
    if (!rawMerch || isGenericOctopusMerchant(rawMerch)) {
      finalMerchant = '八達通消費';
      statusHint = transferType ? 'auto' : 'needs_review';
    } else {
      finalMerchant = normalizeMerchant(rawMerch);
    }
  } else {
    finalMerchant = normalizeMerchant(finalMerchant);
  }

  const finalType = payload.type || transferType || 'expense';
  const isPayme = payload.source === 'payme' || /\bpayme\b/i.test(cardName);
  const paymeThirdPartyExpense = isPayme && finalType === 'expense' && !transferType;
  return {
    source: payload.source || (isOctopus ? 'octopus' : (isPayme ? 'payme' : 'apple_pay')),
    type: finalType,
    merchant: finalMerchant,
    merchant_raw: rawMerch || finalMerchant,
    amount_orig: amt,
    currency: String(payload.currency || 'HKD').toUpperCase(),
    payment_method: cardName || (isOctopus ? 'Apple Wallet 八達通' : 'Apple Pay'),
    category_hint: transferType ? '內部轉帳' : payload.category,
    payme_third_party_expense: paymeThirdPartyExpense,
    classification_reason: paymeThirdPartyExpense ? 'PayMe 俾第三者固定計支出' : '',
    status_hint: statusHint,
    source_ref: payload.source_ref || '',
    timestamp: payload.timestamp || new Date().toISOString(),
    note: payload.note || ''
  };
}

/**
 * Find a recent $0 Octopus pending draft within 5 minutes to upgrade with real amount.
 */
export function findRecentOctopusPlaceholder(incoming, existingList = []) {
  if (!incoming || incoming.source !== 'octopus' || !(Number(incoming.amount_hkd) > 0)) return null;
  const incTime = new Date(incoming.timestamp).getTime();
  if (Number.isNaN(incTime)) return null;

  for (let i = existingList.length - 1; i >= 0; i--) {
    const item = existingList[i];
    if (!item || isDeletedTransaction(item) || item.source !== 'octopus') continue;
    if (Number(item.amount_hkd) !== 0 || item.status !== 'needs_review') continue;
    const itemTime = new Date(item.timestamp).getTime();
    if (Number.isNaN(itemTime)) continue;
    const diffMin = Math.abs(incTime - itemTime) / 60000;
    if (diffMin <= 5) return item;
  }
  return null;
}

/**
 * Prevent creating a $0 Octopus draft if an Octopus real tx (<=2m) or $0 draft (<=1m) was already logged.
 */
export function findRecentOctopusForZeroDraft(incoming, existingList = []) {
  if (!incoming || incoming.source !== 'octopus' || Number(incoming.amount_hkd) !== 0) return null;
  const incTime = new Date(incoming.timestamp).getTime();
  if (Number.isNaN(incTime)) return null;

  for (let i = existingList.length - 1; i >= 0; i--) {
    const item = existingList[i];
    if (!item || isDeletedTransaction(item) || item.source !== 'octopus') continue;
    const itemTime = new Date(item.timestamp).getTime();
    if (Number.isNaN(itemTime)) continue;
    const diffMin = Math.abs(incTime - itemTime) / 60000;
    const itemAmt = Number(item.amount_hkd) || 0;
    if (itemAmt > 0 && diffMin <= 2) return item;
    if (itemAmt === 0 && diffMin <= 1) return item;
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
    (!existing.merchant || existing.merchant.startsWith('HSBC') || isGenericOctopusMerchant(existing.merchant)) &&
    incoming.merchant &&
    !incoming.merchant.startsWith('HSBC') &&
    !isGenericOctopusMerchant(incoming.merchant)
  ) {
    merged.merchant = incoming.merchant;
  }
  if (!merged.merchant_raw && incoming.merchant_raw) {
    merged.merchant_raw = incoming.merchant_raw;
  }
  const existingLast4 = normalizeAccountLast4(existing.card_last4).split(',')[0].trim() || extractCardLast4(existing.payment_method);
  const incomingLast4 = normalizeAccountLast4(incoming.card_last4).split(',')[0].trim() || extractCardLast4(incoming.payment_method);
  if (incomingLast4 && !existingLast4 && (isGenericCardPaymentMethod(existing.payment_method) || existing.source === 'email' || existing.source === 'sms' || existing.source === incoming.source)) {
    merged.card_last4 = incomingLast4;
  }
  if (incoming.payment_method && isGenericCardPaymentMethod(existing.payment_method)) {
    if (!isGenericCardPaymentMethod(incoming.payment_method) || (incomingLast4 && !existingLast4)) {
      merged.payment_method = incoming.payment_method;
    }
  }
  const noteTag = `已合併 ${incoming.source || '通知'}`;
  if (!merged.note) {
    merged.note = noteTag;
  } else if (!merged.note.includes(noteTag)) {
    merged.note = `${merged.note} · ${noteTag}`;
  }
  return merged;
}

function computeStatsForRows(rows = [], budgets = [], opts = {}) {
  let totalExpense = 0;
  let totalGrossExpense = 0;
  let totalIncome = 0;
  let totalInvestment = 0;
  let transferTotal = 0;
  let needsReviewCount = 0;
  let totalRecovered = 0;

  const accounts = Array.isArray(opts.accounts) ? opts.accounts : [];
  const categoryMap = new Map();
  const methodMap = new Map();
  const sourceMap = new Map();
  const merchantMap = new Map();
  const dailyMap = new Map();

  const recordMethodDelta = (t, src, delta, isRefund) => {
    const resolved = resolvePaymentMethodDisplay(t, accounts, getSourceMeta(src).label);
    const key = resolved.accountId ? `acc:${resolved.accountId}` : `pm:${normalizePaymentMethod(resolved.label, src)}`;
    const prev = methodMap.get(key) || {
      method: resolved.accountId ? resolved.label : normalizePaymentMethod(resolved.label, src),
      label: resolved.accountId ? resolved.label : normalizePaymentMethod(resolved.label, src),
      accountId: resolved.accountId,
      accountColor: resolved.color || '',
      cardLast4: resolved.cardLast4 || '',
      amount: 0,
      txCount: 0
    };
    prev.amount += delta;
    if (!isRefund) prev.txCount += 1;
    if (!prev.cardLast4 && resolved.cardLast4) prev.cardLast4 = resolved.cardLast4;
    if (!prev.accountColor && resolved.color) prev.accountColor = resolved.color;
    methodMap.set(key, prev);
  };

  for (const t of rows) {
    if (t.status === 'needs_review') needsReviewCount += 1;

    const net = personalNetHkd(t);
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

    if (t.type === 'investment') {
      totalInvestment += net;
      continue;
    }

    if (t.type === 'refund') {
      totalExpense -= net;
      const cat = t.category || '其他';
      for (const alloc of categoryContributionBreakdown(t)) {
        categoryMap.set(alloc.category, (categoryMap.get(alloc.category) || 0) + alloc.amount_hkd);
      }

      const src = t.source || 'manual';
      sourceMap.set(src, (sourceMap.get(src) || 0) - net);

      recordMethodDelta(t, src, -net, true);

      const merch = t.merchant || '未知商戶';
      const prevM = merchantMap.get(merch) || { merchant: merch, total: 0, count: 0, category: cat };
      prevM.total -= net;
      merchantMap.set(merch, prevM);

      const dayKey = (t.date || '').slice(0, 10);
      if (dayKey) {
        dailyMap.set(dayKey, (dailyMap.get(dayKey) || 0) - net);
      }
      continue;
    }

    // Expense
    totalExpense += net;
    totalGrossExpense += gross;
    totalRecovered += recovered;

    const cat = t.category || '其他';
    for (const alloc of categoryContributionBreakdown(t)) {
      categoryMap.set(alloc.category, (categoryMap.get(alloc.category) || 0) + alloc.amount_hkd);
    }

    const src = t.source || 'manual';
    sourceMap.set(src, (sourceMap.get(src) || 0) + net);

    recordMethodDelta(t, src, net, false);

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
  totalInvestment = Math.round(Math.max(0, totalInvestment) * 100) / 100;

  const taxCategoryExpense = Math.round(Math.max(0, categoryMap.get('稅務') || 0) * 100) / 100;
  const taxCfg = normalizeTaxReserveConfig(opts.taxReserve);
  const activeMonths = Math.max(1, Number(opts.activeMonths) || 1);
  let estimatedTax = 0;
  if (totalIncome > 0 && taxCfg.mode === 'rate') {
    estimatedTax = Math.round(totalIncome * (taxCfg.value / 100) * 100) / 100;
  } else if (totalIncome > 0 && taxCfg.mode === 'fixed') {
    estimatedTax = Math.round(taxCfg.value * activeMonths * 100) / 100;
  }
  const afterTaxIncome = Math.max(0, Math.round((totalIncome - estimatedTax) * 100) / 100);
  const hasTaxReserve = estimatedTax > 0;
  const effectiveExpenseForSavings = hasTaxReserve
    ? Math.max(0, Math.round((totalExpense - taxCategoryExpense) * 100) / 100)
    : totalExpense;

  const netSavings = Math.round((afterTaxIncome - effectiveExpenseForSavings) * 100) / 100;
  const savingsRate = afterTaxIncome > 0 ? Math.round((netSavings / afterTaxIncome) * 1000) / 10 : 0;

  const categoryBreakdown = Array.from(categoryMap.entries())
    .map(([category, rawAmount]) => {
      const amount = Math.round(Math.max(0, rawAmount) * 100) / 100;
      const budgetObj = budgets.find((b) => b.category === category);
      const limit = budgetObj ? Number(budgetObj.monthly_limit_hkd) : 0;
      const alertThreshold = budgetObj ? (Number(budgetObj.alert_threshold_pct) || 80) : 80;
      const pctOfExpense = totalExpense > 0 ? Math.round((amount / totalExpense) * 1000) / 10 : 0;
      const budgetPct = limit > 0 ? Math.round((amount / limit) * 1000) / 10 : 0;
      return {
        category,
        amount,
        limit,
        alertThreshold,
        pctOfExpense,
        budgetPct
      };
    })
    .filter((c) => c.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const paymentMethodBreakdown = Array.from(methodMap.values())
    .map((entry) => {
      const amount = Math.round(Math.max(0, entry.amount) * 100) / 100;
      return {
        method: entry.method,
        label: entry.label,
        accountId: entry.accountId || '',
        accountColor: entry.accountColor || '',
        cardLast4: entry.cardLast4 || '',
        txCount: entry.txCount || 0,
        amount,
        pct: totalExpense > 0 ? Math.round((amount / totalExpense) * 1000) / 10 : 0
      };
    })
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const sourceBreakdown = Array.from(sourceMap.entries())
    .map(([source, rawAmount]) => {
      const amount = Math.round(Math.max(0, rawAmount) * 100) / 100;
      return {
        source,
        label: getSourceMeta(source).label,
        amount,
        pct: totalExpense > 0 ? Math.round((amount / totalExpense) * 1000) / 10 : 0
      };
    })
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const topMerchants = Array.from(merchantMap.values())
    .map((m) => ({ ...m, total: Math.round(Math.max(0, m.total) * 100) / 100 }))
    .filter((m) => m.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  const dailySeries = [];
  if (opts.yearMonth) {
    const [y, m] = String(opts.yearMonth).split('-').map(Number);
    const daysInMonth = y && m ? new Date(y, m, 0).getDate() : 30;
    for (let d = 1; d <= daysInMonth; d++) {
      const dd = String(d).padStart(2, '0');
      const dateKey = `${opts.yearMonth}-${dd}`;
      dailySeries.push({
        day: d,
        date: dateKey,
        amount: Math.round(Math.max(0, dailyMap.get(dateKey) || 0) * 100) / 100
      });
    }
  }

  return {
    yearMonth: opts.yearMonth || opts.rangeLabel || '全部篩選區間',
    ...(opts.rangeLabel ? { rangeLabel: opts.rangeLabel } : {}),
    count: rows.length,
    totalExpense,
    totalGrossExpense: Math.round(totalGrossExpense * 100) / 100,
    totalRecovered: Math.round(totalRecovered * 100) / 100,
    totalIncome,
    afterTaxIncome,
    estimatedTax,
    taxCategoryExpense,
    hasTaxReserve,
    totalInvestment,
    netSavings,
    savingsRate,
    transferTotal: Math.round(transferTotal * 100) / 100,
    needsReviewCount,
    categoryBreakdown,
    paymentMethodBreakdown,
    sourceBreakdown,
    topMerchants,
    dailySeries
  };
}

/**
 * Compute comprehensive monthly statistics for Overview & Analytics.
 */
export function computeMonthlyStats(transactions = [], budgets = [], yearMonth, taxReserve = null, accounts = []) {
  const ymRows = activeTransactions(transactions).filter((t) => (t.date || '').startsWith(yearMonth));
  return computeStatsForRows(ymRows, budgets, { yearMonth, taxReserve, activeMonths: 1, accounts });
}

/**
 * Compute range-consistent statistics across any filtered transaction list (for Excel export & custom periods).
 */
export function computeRangeStats(transactions = [], budgets = [], rangeLabel = '全部篩選區間', opts = {}) {
  return computeStatsForRows(activeTransactions(transactions), budgets, {
    rangeLabel,
    taxReserve: opts.taxReserve,
    activeMonths: opts.activeMonths,
    accounts: opts.accounts
  });
}

/**
 * Generate crisp Traditional Chinese financial insights from monthly stats.
 */
export function generateLocalInsights(currentStats, prevStats, transactions = [], budgets = []) {
  const insights = [];
  const {
    yearMonth,
    totalExpense,
    totalIncome,
    totalInvestment = 0,
    savingsRate,
    categoryBreakdown,
    totalRecovered
  } = currentStats;

  if (totalExpense === 0 && totalIncome === 0 && totalInvestment === 0) {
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

  // 3. Budget alerts (respecting custom per-category threshold)
  const overBudget = categoryBreakdown.filter((c) => c.limit > 0 && c.budgetPct >= 100);
  const nearBudget = categoryBreakdown.filter(
    (c) => c.limit > 0 && c.budgetPct >= (c.alertThreshold || 80) && c.budgetPct < 100
  );
  if (overBudget.length > 0) {
    insights.push(`預算警示：${overBudget.map((b) => `「${b.category}」(${b.budgetPct}%)`).join('、')} 已超出本月上限。`);
  } else if (nearBudget.length > 0) {
    insights.push(`接近預算上限：${nearBudget.map((b) => `「${b.category}」(${b.budgetPct}%)`).join('、')}，月底前可稍為留意。`);
  }

  // 4. Investment allocation callout
  if (totalInvestment > 0) {
    insights.push(`本月已撥備 HK$${Math.round(totalInvestment).toLocaleString()} 至投資儲蓄（已計入儲蓄結餘，不計入消費支出）。`);
  }

  // 5. AA split recovery callout
  if (totalRecovered > 0) {
    insights.push(`本月透過 AA 拆帳已扣減 HK$${totalRecovered.toLocaleString()} 代付／朋友夾錢金額，帳目只計個人實付。`);
  }

  // 6. Largest single expense
  const monthExpenses = activeTransactions(transactions).filter((t) => (t.date || '').startsWith(yearMonth) && t.type === 'expense');
  if (monthExpenses.length > 0) {
    const shareVal = (t) => (t.my_share_hkd !== undefined && t.my_share_hkd !== null && t.my_share_hkd !== '')
      ? Math.max(0, Number(t.my_share_hkd) || 0)
      : Math.max(0, Number(t.amount_hkd) || 0);
    const maxTx = monthExpenses.reduce((a, b) => (shareVal(b) > shareVal(a) ? b : a));
    const maxVal = shareVal(maxTx);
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
  const spent = summarizeNetSpend(transactions, yearMonth, category).total;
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

/**
 * Compute statement-cycle spend rollup per active account (credit cards & wallets).
 * Each transaction is assigned to at most one account via matchAccountForTx.
 */
export function computeAccountCycles(transactions = [], accounts = [], referenceDateStr = '') {
  const activeAccounts = (accounts || []).filter(
    (a) => a && a.name && a.active !== false && String(a.active).toLowerCase() !== 'false'
  );
  if (!activeAccounts.length) return [];

  const buckets = new Map();
  for (const acc of activeAccounts) {
    const cycle = getStatementCycleWindow(acc.statement_day, referenceDateStr);
    buckets.set(acc.id || acc.name, {
      account: acc,
      cycle,
      grossSpend: 0,
      netSpend: 0,
      txCount: 0
    });
  }

  for (const t of activeTransactions(transactions)) {
    if (!t || (t.type !== 'expense' && t.type !== 'refund')) continue;
    const matched = matchAccountForTx(t, activeAccounts);
    if (!matched) continue;
    const key = matched.id || matched.name;
    const entry = buckets.get(key);
    if (!entry) continue;
    const d = String(t.date || '').slice(0, 10);
    if (!d || d < entry.cycle.startDate || d > entry.cycle.endDate) continue;

    const sign = t.type === 'refund' ? -1 : 1;
    entry.grossSpend += sign * (Number(t.amount_hkd) || 0);
    entry.netSpend += sign * personalNetHkd(t);
    entry.txCount += 1;
  }

  return Array.from(buckets.values()).map((entry) => {
    const grossSpend = Math.round(Math.max(0, entry.grossSpend) * 100) / 100;
    const netSpend = Math.round(Math.max(0, entry.netSpend) * 100) / 100;
    const target = Math.max(0, Number(entry.account.monthly_target_hkd) || 0);
    const targetPct = target > 0 ? Math.round((netSpend / target) * 100) : 0;
    return {
      account: entry.account,
      cycle: entry.cycle,
      grossSpend,
      netSpend,
      txCount: entry.txCount,
      target,
      targetPct
    };
  });
}

/**
 * Summarize cash-basis AA split recovery and pending receivables per counterparty.
 */
export function computeSplitSummary(transactions = []) {
  const peopleMap = new Map();
  const pendingTransactions = [];
  let totalPending = 0;
  let totalRecovered = 0;

  for (const t of activeTransactions(transactions)) {
    if (!t || (t.type !== 'expense' && t.type !== 'refund')) continue;
    const recovered = Math.max(0, Number(t.recovered_hkd) || 0);
    const expected = Math.max(0, Number(t.split_expected_hkd) || 0);
    const personRaw = String(t.split_with || '').trim();
    if (!recovered && !expected && !personRaw) continue;

    const personName = personRaw || '未指定對象';
    const pending = computePendingSplitHkd(t);
    const gross = Number(t.amount_hkd) || 0;

    if (!peopleMap.has(personName)) {
      peopleMap.set(personName, {
        name: personName,
        paidGross: 0,
        expectedTotal: 0,
        recoveredTotal: 0,
        pendingTotal: 0,
        txCount: 0,
        pendingTransactions: []
      });
    }
    const bucket = peopleMap.get(personName);
    bucket.paidGross += gross;
    bucket.expectedTotal += expected;
    bucket.recoveredTotal += recovered;
    bucket.pendingTotal += pending;
    bucket.txCount += 1;

    totalRecovered += recovered;
    totalPending += pending;

    if (pending > 0) {
      bucket.pendingTransactions.push(t);
      pendingTransactions.push(t);
    }
  }

  const round2 = (n) => Math.round(n * 100) / 100;
  const people = Array.from(peopleMap.values())
    .map((p) => ({
      ...p,
      paidGross: round2(p.paidGross),
      expectedTotal: round2(p.expectedTotal),
      recoveredTotal: round2(p.recoveredTotal),
      pendingTotal: round2(p.pendingTotal),
      pendingTransactions: p.pendingTransactions.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
    }))
    .sort((a, b) => b.pendingTotal - a.pendingTotal || b.recoveredTotal - a.recoveredTotal);

  return {
    totalPending: round2(totalPending),
    totalRecovered: round2(totalRecovered),
    people,
    pendingTransactions: pendingTransactions.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
  };
}

/**
 * Aggregate trip / project expenses grouped by #tags.
 */
export function computeTripRollups(transactions = []) {
  const tagMap = new Map();

  for (const t of activeTransactions(transactions)) {
    if (!t) continue;
    const tags = parseTagsList(t.tags);
    if (!tags.length) continue;

    const d = String(t.date || '').slice(0, 10);
    const spendDelta = spendContributionHkd(t);
    const grossDelta = t.type === 'expense'
      ? (Number(t.amount_hkd) || 0)
      : (t.type === 'refund' ? -(Number(t.amount_hkd) || 0) : 0);
    const cat = t.category || '其他';
    const catEntries = categoryContributionBreakdown(t);
    const cur = String(t.currency || 'HKD').toUpperCase();
    const origDelta = (t.type === 'expense' || t.type === 'refund')
      ? ((t.type === 'refund' ? -1 : 1) * (Number(t.amount_orig ?? t.amount_hkd) || 0))
      : 0;

    for (const tag of tags) {
      if (!tagMap.has(tag)) {
        tagMap.set(tag, {
          tag,
          txCount: 0,
          startDate: d || '',
          endDate: d || '',
          totalExpenseHkd: 0,
          totalGrossHkd: 0,
          curMap: new Map(),
          catMap: new Map(),
          transactions: []
        });
      }
      const bucket = tagMap.get(tag);
      bucket.txCount += 1;
      bucket.transactions.push(t);
      if (d) {
        if (!bucket.startDate || d < bucket.startDate) bucket.startDate = d;
        if (!bucket.endDate || d > bucket.endDate) bucket.endDate = d;
      }
      bucket.totalExpenseHkd += spendDelta;
      bucket.totalGrossHkd += grossDelta;
      if (origDelta !== 0) {
        bucket.curMap.set(cur, (bucket.curMap.get(cur) || 0) + origDelta);
      }
      if (catEntries.length) {
        for (const alloc of catEntries) {
          if (alloc.amount_hkd !== 0) {
            bucket.catMap.set(alloc.category, (bucket.catMap.get(alloc.category) || 0) + alloc.amount_hkd);
          }
        }
      } else if (spendDelta !== 0) {
        bucket.catMap.set(cat, (bucket.catMap.get(cat) || 0) + spendDelta);
      }
    }
  }

  const round2 = (n) => Math.round(n * 100) / 100;
  return Array.from(tagMap.values())
    .map((b) => {
      const currencyTotals = Array.from(b.curMap.entries())
        .map(([currency, amount]) => ({ currency, amount: round2(Math.max(0, amount)) }))
        .filter((x) => x.amount > 0);
      const categoryBreakdown = Array.from(b.catMap.entries())
        .map(([category, amount]) => ({ category, amount: round2(Math.max(0, amount)) }))
        .filter((x) => x.amount > 0)
        .sort((a, c) => c.amount - a.amount);
      return {
        tag: b.tag,
        txCount: b.txCount,
        startDate: b.startDate,
        endDate: b.endDate,
        totalExpenseHkd: round2(Math.max(0, b.totalExpenseHkd)),
        totalGrossHkd: round2(Math.max(0, b.totalGrossHkd)),
        currencyTotals,
        categoryBreakdown,
        transactions: b.transactions
      };
    })
    .sort((a, b) => String(b.endDate || '').localeCompare(String(a.endDate || '')) || b.totalExpenseHkd - a.totalExpenseHkd);
}

function lastDayOfMonthStr(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return `${getCurrentHktYearMonth()}-28`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(days).padStart(2, '0')}`;
}

function shiftYmStr(ym, delta) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return getCurrentHktYearMonth();
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function listYmRange(startYm, endYm, maxMonths = 24) {
  if (!/^\d{4}-\d{2}$/.test(startYm) || !/^\d{4}-\d{2}$/.test(endYm) || startYm > endYm) {
    return [];
  }
  const list = [];
  let cur = startYm;
  while (cur <= endYm && list.length < maxMonths) {
    list.push(cur);
    cur = shiftYmStr(cur, 1);
  }
  return list;
}

/**
 * Resolve multi-period analytics window ('month' | '3m' | '6m' | 'ytd' | 'custom').
 */
export function resolveAnalyticsPeriod(preset = 'month', anchorYm = '', customRange = {}, todayStr = '') {
  const validPreset = ['month', '3m', '6m', 'ytd', 'custom'].includes(preset) ? preset : 'month';
  const ym = /^\d{4}-\d{2}$/.test(String(anchorYm || '').trim())
    ? String(anchorYm).trim()
    : (/^\d{4}-\d{2}/.test(String(todayStr || '').trim())
        ? String(todayStr).trim().slice(0, 7)
        : getCurrentHktYearMonth());

  if (validPreset === '3m') {
    const startYm = shiftYmStr(ym, -2);
    const months = listYmRange(startYm, ym);
    return {
      preset: '3m',
      startDate: `${startYm}-01`,
      endDate: lastDayOfMonthStr(ym),
      months,
      trendMonths: months,
      label: `近 3 個月 (${startYm} ~ ${ym})`
    };
  }

  if (validPreset === '6m') {
    const startYm = shiftYmStr(ym, -5);
    const months = listYmRange(startYm, ym);
    return {
      preset: '6m',
      startDate: `${startYm}-01`,
      endDate: lastDayOfMonthStr(ym),
      months,
      trendMonths: months,
      label: `近 6 個月 (${startYm} ~ ${ym})`
    };
  }

  if (validPreset === 'ytd') {
    const year = ym.slice(0, 4);
    const ytdStartYm = `${year}-01`;
    const months = listYmRange(ytdStartYm, ym);
    const trendMonths = listYmRange(shiftYmStr(ym, -11), ym);
    return {
      preset: 'ytd',
      startDate: `${year}-01-01`,
      endDate: lastDayOfMonthStr(ym),
      months,
      trendMonths,
      label: `${year} 本年 YTD (${ytdStartYm} ~ ${ym})`
    };
  }

  if (validPreset === 'custom') {
    const rawStart = String((customRange && customRange.startDate) || '').trim().slice(0, 10);
    const rawEnd = String((customRange && customRange.endDate) || '').trim().slice(0, 10);
    let startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : `${ym}-01`;
    let endDate = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? rawEnd : lastDayOfMonthStr(ym);
    if (startDate > endDate) {
      const tmp = startDate;
      startDate = endDate;
      endDate = tmp;
    }
    const startYm = startDate.slice(0, 7);
    const endYm = endDate.slice(0, 7);
    const months = listYmRange(startYm, endYm);
    const trendMonths = months.length >= 2 ? months : listYmRange(shiftYmStr(endYm, -5), endYm);
    return {
      preset: 'custom',
      startDate,
      endDate,
      months: months.length ? months : [endYm],
      trendMonths,
      label: `${startDate} ~ ${endDate}`
    };
  }

  return {
    preset: 'month',
    startDate: `${ym}-01`,
    endDate: lastDayOfMonthStr(ym),
    months: [ym],
    trendMonths: listYmRange(shiftYmStr(ym, -5), ym),
    label: ym
  };
}

/**
 * Compute KPIs, monthly income/expense/investment series, and Top 5 category trends for a period.
 */
export function computePeriodAnalytics(transactions = [], budgets = [], period = null, taxReserve = null, accounts = []) {
  const p = period || resolveAnalyticsPeriod('month');
  const round2 = (n) => Math.round(n * 100) / 100;

  const periodTxs = activeTransactions(transactions || []).filter((t) => {
    if (!t) return false;
    const d = String(t.date || '').slice(0, 10);
    return d && d >= p.startDate && d <= p.endDate;
  });

  const periodMonthSet = new Set(p.months || []);
  const activeMonthSet = new Set();
  for (const t of periodTxs) {
    if (t.type !== 'income' && t.type !== 'expense' && t.type !== 'refund' && t.type !== 'investment') continue;
    const ym = String(t.date || '').slice(0, 7);
    if (ym && (periodMonthSet.size === 0 || periodMonthSet.has(ym))) {
      activeMonthSet.add(ym);
    }
  }

  const monthsInPeriod = Math.max(1, (p.months || []).length);
  const activeMonths = activeMonthSet.size > 0 ? activeMonthSet.size : monthsInPeriod;
  const stats = computeRangeStats(periodTxs, budgets, p.label, { taxReserve, activeMonths, accounts });
  const monthlyAvgExpense = round2(stats.totalExpense / Math.max(1, activeMonths));
  const investRate = stats.afterTaxIncome > 0
    ? Math.round((stats.totalInvestment / stats.afterTaxIncome) * 1000) / 10
    : 0;
  const effectiveExpenseForSavings = stats.hasTaxReserve
    ? Math.max(0, round2(stats.totalExpense - (stats.taxCategoryExpense || 0)))
    : stats.totalExpense;
  const cashLeftAfterInvest = round2(stats.afterTaxIncome - effectiveExpenseForSavings - stats.totalInvestment);

  const trendMonths = Array.isArray(p.trendMonths) && p.trendMonths.length ? p.trendMonths : (p.months || []);
  const monthlySeries = trendMonths.map((ym) => {
    const mStats = computeMonthlyStats(transactions, budgets, ym, taxReserve, accounts);
    const byCategory = {};
    for (const c of mStats.categoryBreakdown) {
      byCategory[c.category] = c.amount;
    }
    return {
      yearMonth: ym,
      label: ym.slice(2),
      income: mStats.totalIncome,
      expense: mStats.totalExpense,
      investment: mStats.totalInvestment,
      netSavings: mStats.netSavings,
      byCategory
    };
  });

  const catSumMap = new Map();
  for (const m of monthlySeries) {
    for (const [cat, amt] of Object.entries(m.byCategory)) {
      catSumMap.set(cat, (catSumMap.get(cat) || 0) + (Number(amt) || 0));
    }
  }
  const topCats = Array.from(catSumMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([cat]) => cat);

  const series = topCats.map((category) => ({
    category,
    data: monthlySeries.map((m) => round2(m.byCategory[category] || 0))
  }));

  const deltas = [];
  if (monthlySeries.length >= 2) {
    const latestMonth = monthlySeries[monthlySeries.length - 1];
    const prevMonth = monthlySeries[monthlySeries.length - 2];
    for (const category of topCats) {
      const latest = round2(latestMonth.byCategory[category] || 0);
      const previous = round2(prevMonth.byCategory[category] || 0);
      const diff = round2(latest - previous);
      const pctChange = previous > 0
        ? Math.round((diff / previous) * 100)
        : (latest > 0 ? 100 : 0);
      deltas.push({ category, latest, previous, diff, pctChange });
    }
  }

  return {
    period: p,
    stats,
    monthsInPeriod,
    activeMonths,
    monthlyAvgExpense,
    investRate,
    cashLeftAfterInvest,
    monthlySeries,
    categoryTrend: {
      labels: monthlySeries.map((m) => m.label),
      series,
      deltas
    }
  };
}


/**
 * Merchant habit insights for a category/period.
 * Amounts are personal net HKD: AA recovered amounts are excluded via
 * categoryContributionBreakdown, refunds subtract from net but never count
 * as visits, and multi-category transactions only contribute the selected
 * category allocation when a specific category is chosen.
 */
export function computeMerchantInsights(transactions = [], period = null, options = {}) {
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
  const accounts = Array.isArray(options.accounts) ? options.accounts : [];
  const validYmd = (value) => {
    const s = String(value || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? s : '';
  };
  const ymdToMs = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const msToYmd = (ms) => {
    const dt = new Date(ms);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  };
  const addDays = (s, days) => msToYmd(ymdToMs(s) + days * 86400000);

  const fallbackPeriod = resolveAnalyticsPeriod('month');
  let startDate = validYmd(period && (period.startDate || period.start)) || fallbackPeriod.startDate;
  let endDate = validYmd(period && (period.endDate || period.end)) || fallbackPeriod.endDate;
  if (startDate > endDate) [startDate, endDate] = [endDate, startDate];
  const durationDays = Math.max(1, Math.round((ymdToMs(endDate) - ymdToMs(startDate)) / 86400000) + 1);
  const previousEndDate = addDays(startDate, -1);
  const previousStartDate = addDays(previousEndDate, -(durationDays - 1));

  let months = Array.isArray(period && period.months)
    ? period.months.filter((ym) => /^\d{4}-\d{2}$/.test(String(ym || '')))
    : [];
  if (!months.length || months[0] !== startDate.slice(0, 7) || months[months.length - 1] !== endDate.slice(0, 7)) {
    months = listYmRange(startDate.slice(0, 7), endDate.slice(0, 7), 60);
  }
  const startsOnFirst = startDate.slice(8, 10) === '01';
  const endsOnLast = endDate === lastDayOfMonthStr(endDate.slice(0, 7));
  const durationMonths = startsOnFirst && endsOnLast && months.length
    ? months.length
    : Math.max(durationDays / 30.4375, 1 / 30.4375);

  const category = String(options.category || 'all').trim() || 'all';
  const sortBy = ['count', 'total', 'average'].includes(options.sortBy) ? options.sortBy : 'count';
  const limit = Math.max(0, parseInt(options.limit, 10) || 0);
  const rows = activeTransactions(transactions || []);

  const merchantKey = (tx) => normalizeMerchant(String((tx && tx.merchant) || '未知商戶')).toLowerCase();
  const merchantLabel = (tx) => normalizeMerchant(String((tx && tx.merchant) || '未知商戶'));

  function selectedContribution(tx) {
    const breakdown = categoryContributionBreakdown(tx);
    const selected = category === 'all'
      ? breakdown
      : breakdown.filter((item) => item.category === category);
    if (!selected.length) return null;
    return {
      breakdown,
      selected,
      net: round2(selected.reduce((sum, item) => sum + (Number(item.amount_hkd) || 0), 0)),
      gross: round2(selected.reduce((sum, item) => sum + (Number(item.gross_hkd) || 0), 0))
    };
  }

  function aggregate(rangeStart, rangeEnd, detailed) {
    const merchants = new Map();
    const availableCategories = new Set();
    let totalNet = 0;
    let totalCount = 0;
    let grossTotal = 0;
    let recoveredTotal = 0;
    let refundTotal = 0;

    const ensureMerchant = (tx) => {
      const key = merchantKey(tx);
      if (!merchants.has(key)) {
        merchants.set(key, {
          key,
          merchant: merchantLabel(tx),
          labels: new Map(),
          count: 0,
          totalNet: 0,
          grossTotal: 0,
          recoveredTotal: 0,
          refundTotal: 0,
          refundGrossTotal: 0,
          firstDate: '',
          lastDate: '',
          activeDateSet: new Set(),
          categoryMap: new Map(),
          paymentMap: new Map(),
          monthlyMap: new Map(months.map((ym) => [ym, { yearMonth: ym, count: 0, totalNet: 0 }])),
          recentTransactions: []
        });
      }
      return merchants.get(key);
    };

    for (const tx of rows) {
      if (!tx || (tx.type !== 'expense' && tx.type !== 'refund')) continue;
      const date = validYmd(tx.date);
      if (!date || date < rangeStart || date > rangeEnd) continue;
      const contribution = selectedContribution(tx);
      if (detailed) {
        for (const item of categoryContributionBreakdown(tx)) {
          if (item.category) availableCategories.add(item.category);
        }
      }
      if (!contribution) continue;

      const isRefund = tx.type === 'refund';
      const net = contribution.net;
      const gross = contribution.gross;
      const item = ensureMerchant(tx);
      const label = merchantLabel(tx);
      const labelInfo = item.labels.get(label) || { label, count: 0, lastDate: '' };
      labelInfo.count += isRefund ? 0 : 1;
      if (date > labelInfo.lastDate) labelInfo.lastDate = date;
      item.labels.set(label, labelInfo);

      item.totalNet = round2(item.totalNet + net);
      totalNet = round2(totalNet + net);

      if (isRefund) {
        const refundNet = Math.abs(net);
        const refundGross = Math.abs(gross);
        item.refundTotal = round2(item.refundTotal + refundNet);
        item.refundGrossTotal = round2(item.refundGrossTotal + refundGross);
        refundTotal = round2(refundTotal + refundNet);
      } else {
        item.count += 1;
        totalCount += 1;
        item.grossTotal = round2(item.grossTotal + Math.abs(gross));
        const recovered = Math.max(0, round2(Math.abs(gross) - net));
        item.recoveredTotal = round2(item.recoveredTotal + recovered);
        grossTotal = round2(grossTotal + Math.abs(gross));
        recoveredTotal = round2(recoveredTotal + recovered);
        item.activeDateSet.add(date);
        if (!item.firstDate || date < item.firstDate) item.firstDate = date;
        if (!item.lastDate || date > item.lastDate) item.lastDate = date;
      }
      if (!item.firstDate) item.firstDate = date;
      if (!item.lastDate || date > item.lastDate) item.lastDate = date;

      if (detailed) {
        for (const alloc of contribution.selected) {
          const cat = alloc.category || '其他';
          const catInfo = item.categoryMap.get(cat) || { category: cat, count: 0, totalNet: 0, grossTotal: 0, refundTotal: 0 };
          catInfo.totalNet = round2(catInfo.totalNet + (Number(alloc.amount_hkd) || 0));
          if (isRefund) {
            catInfo.refundTotal = round2(catInfo.refundTotal + Math.abs(Number(alloc.amount_hkd) || 0));
          } else {
            catInfo.count += 1;
            catInfo.grossTotal = round2(catInfo.grossTotal + Math.abs(Number(alloc.gross_hkd) || 0));
          }
          item.categoryMap.set(cat, catInfo);
        }

        const resolvedMethod = resolvePaymentMethodDisplay(tx, accounts, getSourceMeta(tx.source || 'manual').label);
        const method = resolvedMethod.accountId ? resolvedMethod.label : normalizePaymentMethod(tx.payment_method, tx.source || 'manual');
        const payInfo = item.paymentMap.get(method) || { method, count: 0, totalNet: 0, refundTotal: 0 };
        payInfo.totalNet = round2(payInfo.totalNet + net);
        if (isRefund) payInfo.refundTotal = round2(payInfo.refundTotal + Math.abs(net));
        else payInfo.count += 1;
        item.paymentMap.set(method, payInfo);

        const ym = date.slice(0, 7);
        if (!item.monthlyMap.has(ym)) item.monthlyMap.set(ym, { yearMonth: ym, count: 0, totalNet: 0 });
        const monthInfo = item.monthlyMap.get(ym);
        monthInfo.totalNet = round2(monthInfo.totalNet + net);
        if (!isRefund) monthInfo.count += 1;

        item.recentTransactions.push({
          id: String(tx.id || ''),
          date,
          merchant: label,
          type: tx.type,
          category: category === 'all' ? (tx.category || '其他') : category,
          categories: contribution.selected.map((alloc) => alloc.category),
          amountNet: net,
          grossTotal: isRefund ? -Math.abs(gross) : Math.abs(gross),
          paymentMethod: method,
          status: tx.status || ''
        });
      }
    }

    return {
      merchants,
      availableCategories: Array.from(availableCategories).sort((a, b) => a.localeCompare(b, 'zh-Hant')),
      totalNet: round2(totalNet),
      totalCount,
      grossTotal: round2(grossTotal),
      recoveredTotal: round2(recoveredTotal),
      refundTotal: round2(refundTotal)
    };
  }

  const current = aggregate(startDate, endDate, true);
  const previous = aggregate(previousStartDate, previousEndDate, false);
  const filteredTotal = current.totalNet;

  const compareBy = (mode) => (a, b) => {
    const primary = mode === 'total'
      ? b.totalNet - a.totalNet
      : mode === 'average'
        ? b.averageNet - a.averageNet
        : b.count - a.count;
    if (primary) return primary;
    if (b.count !== a.count) return b.count - a.count;
    if (b.totalNet !== a.totalNet) return b.totalNet - a.totalNet;
    if (b.averageNet !== a.averageNet) return b.averageNet - a.averageNet;
    const dateCmp = String(b.lastDate || '').localeCompare(String(a.lastDate || ''));
    if (dateCmp) return dateCmp;
    return String(a.merchant).localeCompare(String(b.merchant), 'zh-Hant');
  };

  const rawMerchants = Array.from(current.merchants.values());
  const positiveFilteredTotal = rawMerchants.reduce((sum, item) => sum + Math.max(0, Number(item.totalNet) || 0), 0);

  const merchants = rawMerchants.map((item) => {
    const labelCaseScore = (label) => {
      const hasUpper = /[A-Z]/.test(label);
      const hasLower = /[a-z]/.test(label);
      return hasUpper && hasLower ? 2 : hasUpper ? 1 : 0;
    };
    const labels = Array.from(item.labels.values()).sort((a, b) =>
      b.count - a.count ||
      labelCaseScore(b.label) - labelCaseScore(a.label) ||
      String(b.lastDate).localeCompare(String(a.lastDate)) ||
      a.label.length - b.label.length ||
      a.label.localeCompare(b.label, 'zh-Hant')
    );
    const categoryBreakdown = Array.from(item.categoryMap.values())
      .map((cat) => ({
        ...cat,
        totalNet: round2(cat.totalNet),
        grossTotal: round2(cat.grossTotal),
        refundTotal: round2(cat.refundTotal),
        sharePct: item.totalNet > 0 && cat.totalNet > 0 ? Math.min(100, round1((cat.totalNet / item.totalNet) * 100)) : 0
      }))
      .sort((a, b) => b.totalNet - a.totalNet || b.count - a.count || a.category.localeCompare(b.category, 'zh-Hant'));
    const paymentBreakdown = Array.from(item.paymentMap.values())
      .map((pay) => ({
        ...pay,
        totalNet: round2(pay.totalNet),
        refundTotal: round2(pay.refundTotal),
        sharePct: item.totalNet > 0 && pay.totalNet > 0 ? Math.min(100, round1((pay.totalNet / item.totalNet) * 100)) : 0
      }))
      .sort((a, b) => b.count - a.count || b.totalNet - a.totalNet || a.method.localeCompare(b.method, 'zh-Hant'));
    const prev = previous.merchants.get(item.key);
    const previousCount = prev ? prev.count : 0;
    const previousTotal = prev ? round2(prev.totalNet) : 0;
    const averageNet = item.count > 0 ? round2(item.totalNet / item.count) : 0;
    return {
      key: item.key,
      merchant: labels.length ? labels[0].label : item.merchant,
      dominantCategory: categoryBreakdown.length ? categoryBreakdown[0].category : (category === 'all' ? '其他' : category),
      categoryBreakdown,
      count: item.count,
      totalNet: round2(item.totalNet),
      grossTotal: round2(item.grossTotal),
      recoveredTotal: round2(item.recoveredTotal),
      refundTotal: round2(item.refundTotal),
      refundGrossTotal: round2(item.refundGrossTotal),
      averageNet,
      sharePct: positiveFilteredTotal > 0 && item.totalNet > 0 ? Math.min(100, round1((item.totalNet / positiveFilteredTotal) * 100)) : 0,
      frequencyPerMonth: round2(item.count / durationMonths),
      firstDate: item.firstDate,
      lastDate: item.lastDate,
      activeDays: item.activeDateSet.size,
      paymentBreakdown,
      topPaymentMethod: paymentBreakdown.length ? paymentBreakdown[0].method : '',
      monthlySeries: months.map((ym) => {
        const monthInfo = item.monthlyMap.get(ym) || { yearMonth: ym, count: 0, totalNet: 0 };
        return { yearMonth: ym, count: monthInfo.count, totalNet: round2(monthInfo.totalNet) };
      }),
      recentTransactions: item.recentTransactions
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id)))
        .slice(0, 10),
      previousCount,
      previousTotal,
      deltaCount: item.count - previousCount,
      deltaTotal: round2(item.totalNet - previousTotal),
      deltaTotalPct: previousTotal > 0 ? round1(((item.totalNet - previousTotal) / previousTotal) * 100) : null
    };
  });

  const byCount = merchants.slice().sort(compareBy('count'));
  const byTotal = merchants.slice().sort(compareBy('total'));
  const ranked = merchants.slice().sort(compareBy(sortBy));
  const top3Total = byTotal.slice(0, 3).reduce((sum, item) => sum + Math.max(0, item.totalNet), 0);
  const repeatVisits = merchants.reduce((sum, item) => sum + (item.count >= 2 ? item.count : 0), 0);

  return {
    period: {
      ...(period || {}),
      startDate,
      endDate,
      months,
      durationDays,
      durationMonths: round2(durationMonths),
      previousStartDate,
      previousEndDate
    },
    category,
    sortBy,
    availableCategories: current.availableCategories,
    merchants: limit > 0 ? ranked.slice(0, limit) : ranked,
    summary: {
      totalNet: filteredTotal,
      count: current.totalCount,
      merchantCount: merchants.length,
      averageNet: current.totalCount > 0 ? round2(filteredTotal / current.totalCount) : 0,
      grossTotal: current.grossTotal,
      recoveredTotal: current.recoveredTotal,
      refundTotal: current.refundTotal,
      topByCount: byCount[0] || null,
      topByTotal: byTotal[0] || null,
      top3ConcentrationPct: filteredTotal > 0 ? Math.min(100, round1((top3Total / filteredTotal) * 100)) : 0,
      repeatVisitSharePct: current.totalCount > 0 ? round1((repeatVisits / current.totalCount) * 100) : 0,
      previousTotal: previous.totalNet,
      previousCount: previous.totalCount,
      deltaTotal: round2(filteredTotal - previous.totalNet),
      deltaCount: current.totalCount - previous.totalCount,
      deltaTotalPct: previous.totalNet > 0 ? round1(((filteredTotal - previous.totalNet) / previous.totalNet) * 100) : null
    }
  };
}

/**
 * Compute recurring annual burn rate and upcoming billing schedule within windowDays.
 */
export function computeRecurringSchedule(recurring = [], fxRates = null, referenceDateStr = '', windowDays = 14) {
  const refDate = /^\d{4}-\d{2}-\d{2}$/.test(String(referenceDateStr || '').trim())
    ? String(referenceDateStr).trim().slice(0, 10)
    : formatHktDate(new Date());
  const [refY, refM, refD] = refDate.split('-').map(Number);
  const refMs = Date.UTC(refY, refM - 1, refD);
  const round2 = (n) => Math.round(n * 100) / 100;
  const maxWin = Math.max(0, Number(windowDays) || 0);

  const activeItems = (recurring || []).filter(
    (r) => r && r.active !== false && String(r.active).toLowerCase() !== 'false'
  );

  let monthlyExpenseHkd = 0;
  let monthlyInvestmentHkd = 0;
  let monthlyIncomeHkd = 0;
  const upcoming = [];

  for (const r of activeItems) {
    const amountHkd = round2(convertToHkd(r.amount, r.currency || 'HKD', fxRates).amount_hkd);
    if (r.type === 'investment') {
      monthlyInvestmentHkd += amountHkd;
    } else if (r.type === 'income') {
      monthlyIncomeHkd += amountHkd;
    } else {
      monthlyExpenseHkd += amountHkd;
    }

    const desiredDay = Math.min(31, Math.max(1, parseInt(r.day_of_month, 10) || 1));
    const daysInCur = new Date(Date.UTC(refY, refM, 0)).getUTCDate();
    const curDay = Math.min(desiredDay, daysInCur);
    let candY = refY;
    let candM = refM;
    let candDay = curDay;
    let candMs = Date.UTC(candY, candM - 1, candDay);

    if (candMs < refMs) {
      candY = refM === 12 ? refY + 1 : refY;
      candM = refM === 12 ? 1 : refM + 1;
      const daysInNext = new Date(Date.UTC(candY, candM, 0)).getUTCDate();
      candDay = Math.min(desiredDay, daysInNext);
      candMs = Date.UTC(candY, candM - 1, candDay);
    }

    const daysUntil = Math.round((candMs - refMs) / 86400000);
    if (daysUntil >= 0 && daysUntil <= maxWin) {
      const nextDate = `${candY}-${String(candM).padStart(2, '0')}-${String(candDay).padStart(2, '0')}`;
      upcoming.push({
        ...r,
        amountHkd,
        nextDate,
        daysUntil
      });
    }
  }

  upcoming.sort((a, b) => a.daysUntil - b.daysUntil || b.amountHkd - a.amountHkd);

  monthlyExpenseHkd = round2(monthlyExpenseHkd);
  monthlyInvestmentHkd = round2(monthlyInvestmentHkd);
  monthlyIncomeHkd = round2(monthlyIncomeHkd);
  const annualExpenseHkd = round2(monthlyExpenseHkd * 12);
  const annualInvestmentHkd = round2(monthlyInvestmentHkd * 12);

  return {
    monthlyExpenseHkd,
    annualExpenseHkd,
    monthlyInvestmentHkd,
    annualInvestmentHkd,
    monthlyIncomeHkd,
    annualIncomeHkd: round2(monthlyIncomeHkd * 12),
    totalAnnualCommitHkd: round2(annualExpenseHkd + annualInvestmentHkd),
    upcoming
  };
}



