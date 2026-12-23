import {
  activeTransactions,
  buildAuditDiff,
  computeAutomationHealth,
  formatClassificationMeta,
  isDeletedTransaction,
  isTrashPurgeEligible,
  parseWalletNotification,
  parseStructuredShortcutPayload,
  isOctopusJourneyInProgressText,
  isOctopusAccessTapText,
  isOctopusNonTransactionStateText,
  planOctopusJourneyEntryCleanup,
  planOctopusAccessTapCleanup,
  planOctopusExitBalanceCorrection,
  stripBalanceSuffix,
  calculateNetShare,
  computeAccountCycles,
  computeBudgetAlertCrossing,
  computeMonthlyStats,
  computePendingSplitHkd,
  computePeriodAnalytics,
  computeRangeStats,
  computeRecurringSchedule,
  computeSplitSummary,
  computeTripRollups,
  convertToHkd,
  detectTransferType,
  extractCardLast4,
  extractCurrencyAmount,
  findDuplicateTransaction,
  formatEmailMerchantRaw,
  formatLinkedAllocations,
  generateLocalInsights,
  getStatementCycleWindow,
  isAmountOnlyText,
  isGenericCardPaymentMethod,
  matchAccountForTx,
  matchMerchantRule,
  mergeTransactions,
  normalizeAccountLast4,
  normalizeMerchant,
  normalizeOcrDraft,
  normalizeTagsString,
  normalizeTaxReserveConfig,
  parseHsbcOrPaymeText,
  parseLinkedAllocations,
  parseTagsList,
  resolveAnalyticsPeriod,
  resolvePaymentMethodDisplay,
  stripEmailBoilerplate,
  buildBackupPayload,
  categoryContributionBreakdown,
  computeBudgetPace,
  computeCashFlowForecast,
  computeMerchantInsights,
  computeMonthCloseChecklist,
  computeStatementSummary,
  detectCsvMapping,
  filterTransactions,
  generateStatementCycles,
  normalizeCategoryAllocations,
  parseCsvText,
  planCsvImport,
  planRestore,
  refundSummaryForTransaction,
  summarizeFilteredTransactions,
  summarizeNetSpend,
  validateBackupPayload,
  findRecurringOccurrenceTransaction,
  isRecurringOccurrenceLogged,
  mergeRecurringDefinitions,
  planRecurringDailyRun,
  recurringOccurrenceDate,
  recurringOccurrenceRef,
  planDuplicateRecurringCleanup,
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
  isPaymeThirdPartyExpense,
  resolvePaymeExpenseClassification,
  planPaymeChineseReprocess,
  parseLoanSplit,
  formatLoanSplitJson,
  computeLoanInstallmentSplit,
  loanRepaymentRef,
  planLoanRepaymentDailyRun,
  computeSpendingCalendarMonth,
  computeFinancialWeather,
  personalNetHkd
} from '../assets/js/parser-core.js';
import {
  DEFAULT_CATEGORIES,
  formatHktDate,
  formatHktTime,
  getCategoryMeta,
  normalizePaymentMethod,
  normalizeTransactionDateTime,
  setRuntimeCategories
} from '../assets/js/config.js';
import { computeResizeDimensions } from '../assets/js/ocr.js';
import { LedgerApi, getCachedLiveBootstrap, normalizeCachedLiveBootstrapData, resetDemoState } from '../assets/js/api.js';
import { buildCsvContent } from '../assets/js/exporter.js';
import { buildDemoLedger } from '../assets/js/demo-data.js';

const results = [];

function test(name, fn) {
  try {
    fn();
    results.push({ name, passed: true });
  } catch (err) {
    results.push({ name, passed: false, error: err.message });
  }
}

function assertEqual(actual, expected, msg = '') {
  if (actual !== expected) {
    throw new Error(`${msg} Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertTrue(cond, msg = '') {
  if (!cond) {
    throw new Error(msg || 'Expected condition to be true');
  }
}

// 1. Merchant normalization
test('normalizeMerchant strips trailing HK/region & extra spaces', () => {
  assertEqual(normalizeMerchant('  PACIFIC   COFFEE   HK '), 'PACIFIC COFFEE');
  assertEqual(normalizeMerchant('SUSHIRO KOWLOON'), 'SUSHIRO');
});

// 2. Transfer detection
test('detectTransferType identifies Octopus Add Value & Card Payment', () => {
  assertEqual(detectTransferType('OCTOPUS ADD VALUE', ''), 'transfer');
  assertEqual(detectTransferType('八達通增值', 'Apple Pay'), 'transfer');
  assertEqual(detectTransferType('HSBC Card Payment', ''), 'transfer');
  assertEqual(detectTransferType('Pacific Coffee', ''), null);
});

// 3. HSBC Credit Card HKD Email
test('parseHsbcOrPaymeText parses HSBC HKD credit card alert', () => {
  const txt = 'Your HSBC Visa Signature Card ending 1234 was used for HKD 128.50 at CAFE DE CORAL on 07/12/2026.';
  const res = parseHsbcOrPaymeText(txt, 'HSBC Transaction Alert');
  assertTrue(res !== null, 'Should parse HSBC HKD');
  assertEqual(res.currency, 'HKD');
  assertEqual(res.amount_orig, 128.5);
  assertEqual(res.merchant, 'CAFE DE CORAL');
  assertEqual(res.type, 'expense');
});

// 4. HSBC Credit Card Foreign Currency (USD / JPY)
test('parseHsbcOrPaymeText parses HSBC USD & JPY alerts', () => {
  const usd = parseHsbcOrPaymeText('A transaction of USD 20.00 at OPENAI *CHATGPT on your HSBC Red Card has been approved.');
  assertEqual(usd.currency, 'USD');
  assertEqual(usd.amount_orig, 20);
  assertEqual(usd.merchant, 'OPENAI *CHATGPT');

  const jpy = parseHsbcOrPaymeText('HSBC SMS: JPY 12,800 at AMAZON.CO.JP on 07/12');
  assertEqual(jpy.currency, 'JPY');
  assertEqual(jpy.amount_orig, 12800);
});

// 5. HSBC FPS Incoming & Outgoing
test('parseHsbcOrPaymeText parses HSBC FPS incoming & outgoing', () => {
  const inc = parseHsbcOrPaymeText('Faster Payment System: HKD 36,500.00 has been credited to your account. Payer: ACME LTD');
  assertEqual(inc.source, 'fps');
  assertEqual(inc.type, 'income');
  assertEqual(inc.amount_orig, 36500);

  const out = parseHsbcOrPaymeText('FPS 轉數快轉出 HKD 500.00 收款人: CHAN TAI MAN');
  assertEqual(out.source, 'fps');
  assertEqual(out.type, 'expense');
  assertEqual(out.amount_orig, 500);
});

// 6. PayMe Merchant Payment & Top-up
test('parseHsbcOrPaymeText parses PayMe payment & top-up', () => {
  const paid = parseHsbcOrPaymeText('PayMe: You paid HK$76.00 to KFC KOWLOON BAY.');
  assertEqual(paid.source, 'payme');
  assertEqual(paid.type, 'expense');
  assertEqual(paid.amount_orig, 76);
  assertEqual(paid.merchant, 'KFC KOWLOON BAY');

  const topup = parseHsbcOrPaymeText('PayMe: You added HK$1,000.00 to your PayMe wallet (top-up).');
  assertEqual(topup.source, 'payme');
  assertEqual(topup.type, 'transfer');
  assertEqual(topup.amount_orig, 1000);
});

// 7. HSBC SMS Alert
test('parseHsbcOrPaymeText parses short HSBC SMS alert', () => {
  const sms = 'HSBC: HKD 598.00於UNIQLO CENTRAL已批核。';
  const res = parseHsbcOrPaymeText(sms);
  assertTrue(res !== null);
  assertEqual(res.source, 'sms');
  assertEqual(res.amount_orig, 598);
});

// 8. Dedup: Apple Pay + HSBC Email within window merges
test('findDuplicateTransaction detects Apple Pay + delayed Email within window', () => {
  const existing = [{
    id: 'tx_1',
    timestamp: '2026-12-07T13:05:00+08:00',
    source: 'apple_pay',
    merchant: 'Pacific Coffee',
    amount_hkd: 42.0,
    note: ''
  }];
  const incomingEmail = {
    timestamp: '2026-12-07T13:45:00+08:00',
    source: 'email',
    merchant: 'PACIFIC COFFEE CENTRAL',
    amount_hkd: 42.0
  };
  const dup = findDuplicateTransaction(incomingEmail, existing);
  assertTrue(dup !== null, 'Should detect delayed email duplicate');
  const merged = mergeTransactions(dup, incomingEmail);
  assertTrue(merged.note.includes('已合併 email'));
});

// 9. Dedup: Distinct transactions do NOT falsely merge
test('findDuplicateTransaction does NOT merge different amounts or outside window', () => {
  const existing = [{
    id: 'tx_1',
    timestamp: '2026-12-07T09:00:00+08:00',
    source: 'apple_pay',
    merchant: '7-Eleven',
    amount_hkd: 34.5
  }];
  const diffAmount = {
    timestamp: '2026-12-07T09:05:00+08:00',
    source: 'email',
    merchant: '7-Eleven',
    amount_hkd: 50.0
  };
  const outsideWindow = {
    timestamp: '2026-12-07T14:00:00+08:00',
    source: 'email',
    merchant: '7-Eleven',
    amount_hkd: 34.5
  };
  assertEqual(findDuplicateTransaction(diffAmount, existing), null);
  assertEqual(findDuplicateTransaction(outsideWindow, existing), null);
});

// 10. Dedup: Idempotent source_ref
test('findDuplicateTransaction catches exact source_ref idempotency', () => {
  const existing = [{ id: 'tx_1', timestamp: '2026-12-01T10:00:00Z', source: 'email', amount_hkd: 100, source_ref: 'gmail_abc' }];
  const incoming = { timestamp: '2026-12-01T10:00:00Z', source: 'email', amount_hkd: 100, source_ref: 'gmail_abc' };
  assertTrue(findDuplicateTransaction(incoming, existing) !== null);
});

// 11. AA Split math
test('calculateNetShare handles normal & edge cases safely', () => {
  assertEqual(calculateNetShare(960, 640), 320);
  assertEqual(calculateNetShare(100, 150), 0);
  assertEqual(calculateNetShare(100, -20), 100);
});

// 12. FX Conversion
test('convertToHkd converts HKD and foreign currencies accurately', () => {
  const hkd = convertToHkd(100, 'HKD');
  assertEqual(hkd.amount_hkd, 100);
  assertEqual(hkd.fx_rate, 1);

  const usd = convertToHkd(20, 'USD', { USD: 7.8 });
  assertEqual(usd.amount_hkd, 156);
  assertEqual(usd.fx_rate, 7.8);
});

// 13. Merchant Rule Matching
test('matchMerchantRule matches exact, contains, and regex rules', () => {
  const rules = [
    { pattern: 'MTR', match_type: 'exact', category: '交通' },
    { pattern: 'SUSHIRO', match_type: 'contains', category: '餐飲' },
    { pattern: 'APPLE\\.COM/BILL', match_type: 'regex', category: '訂閱服務' }
  ];
  assertEqual(matchMerchantRule('MTR', '', rules).category, '交通');
  assertEqual(matchMerchantRule('SUSHIRO HK', '', rules).category, '餐飲');
  assertEqual(matchMerchantRule('APPLE.COM/BILL', '', rules).category, '訂閱服務');
  assertEqual(matchMerchantRule('UNKNOWN SHOP', '', rules), null);
});

// 14. Monthly Stats excludes transfer and uses my_share_hkd
test('computeMonthlyStats excludes transfer and computes net share & savings rate', () => {
  const txs = [
    { date: '2026-12-01', type: 'income', category: '收入', amount_hkd: 10000, my_share_hkd: 10000, source: 'fps' },
    { date: '2026-12-02', type: 'expense', category: '餐飲', amount_hkd: 1000, recovered_hkd: 500, my_share_hkd: 500, source: 'apple_pay' },
    { date: '2026-12-03', type: 'transfer', category: '內部轉帳', amount_hkd: 500, my_share_hkd: 500, source: 'octopus' }
  ];
  const stats = computeMonthlyStats(txs, [{ category: '餐飲', monthly_limit_hkd: 1000 }], '2026-12');
  assertEqual(stats.totalIncome, 10000);
  assertEqual(stats.totalExpense, 500);
  assertEqual(stats.transferTotal, 500);
  assertEqual(stats.netSavings, 9500);
  assertEqual(stats.savingsRate, 95);
});

// 15. Local Insights generation
test('generateLocalInsights produces Traditional Chinese summary lines', () => {
  const cur = computeMonthlyStats(
    [{ date: '2026-12-02', type: 'expense', category: '餐飲', amount_hkd: 1200, recovered_hkd: 200, my_share_hkd: 1000, merchant: '壽司郎' }],
    [{ category: '餐飲', monthly_limit_hkd: 900 }],
    '2026-12'
  );
  const lines = generateLocalInsights(cur, null, [{ date: '2026-12-02', type: 'expense', my_share_hkd: 1000, merchant: '壽司郎' }]);
  assertTrue(lines.length >= 3);
  assertTrue(lines.some((l) => l.includes('預算警示')));
});

// 16. CSV UTF-8 BOM & RFC-4180 escaping
test('buildCsvContent includes UTF-8 BOM and escapes commas/quotes', () => {
  const csv = buildCsvContent([
    {
      date: '2026-12-07',
      timestamp: '2026-12-07T12:30:00+08:00',
      type: 'expense',
      merchant: 'Cafe, "Central"',
      category: '餐飲',
      amount_hkd: 50,
      my_share_hkd: 50,
      recovered_hkd: 0,
      amount_orig: 50,
      currency: 'HKD',
      fx_rate: 1,
      payment_method: 'Apple Pay',
      source: 'apple_pay',
      status: 'auto',
      note: '備註'
    }
  ]);
  assertTrue(csv.startsWith('\uFEFF'), 'Must start with UTF-8 BOM');
  assertTrue(csv.includes('"Cafe, ""Central"""'), 'Must escape commas and quotes');
});

// 17. PayMe P2P incoming ("Alex Chan paid you" + "+ HKD 85.00" + note)
test('parseHsbcOrPaymeText parses PayMe incoming as income with needs_review & note', () => {
  const body = `Transaction\nAlex Chan\npaid you.\n+ HKD 85.00\nDinner split\n14:20 03/12/2026\nIf you have any questions, please contact our Customer Service team.`;
  const res = parseHsbcOrPaymeText(body, 'Alex Chan paid you', 'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.source, 'payme');
  assertEqual(res.type, 'income');
  assertEqual(res.merchant, 'PayMe 收款 - Alex Chan');
  assertEqual(res.amount_orig, 85);
  assertEqual(res.category_hint, '收入');
  assertEqual(res.status_hint, 'needs_review');
  assertEqual(res.note, 'Dinner split');
});

// 18. PayMe P2P outgoing ("You paid Emily Wong" + "- HKD 66.00" + "Lunch")
test('parseHsbcOrPaymeText parses PayMe P2P outgoing with note', () => {
  const body = `Transaction\nYou paid\nEmily Wong\n- HKD 66.00\nLunch\n13:52 30/11/2026`;
  const res = parseHsbcOrPaymeText(body, 'You paid Emily Wong', 'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.type, 'expense');
  assertEqual(res.merchant, 'Emily Wong');
  assertEqual(res.amount_orig, 66);
  assertEqual(res.note, 'Lunch');
  assertEqual(res.payment_method, 'PayMe');
  assertEqual(res.payme_third_party_expense, true);
  assertTrue(isPaymeThirdPartyExpense(res));
});

// 19. PayMe business payment with FX & transaction fee
test('parseHsbcOrPaymeText parses PayMe business FX payment and preserves HKD billed total', () => {
  const body = `Transaction\nYou paid the business\nSuica Charge\nvia PayMe\n- HKD 372.28\n(- JPY 7516)\nTransaction ID\nU195003442026\nTransaction fee\nHKD 3.69\nPayment status\nAPPROVED`;
  const res = parseHsbcOrPaymeText(body, "You've paid the business Suica Charge", 'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.type, 'expense');
  assertEqual(res.merchant, 'Suica Charge');
  assertEqual(res.amount_orig, 372.28);
  assertEqual(res.currency, 'HKD');
  assertTrue(res.note.includes('JPY 7516'));
  assertTrue(res.note.includes('HK$3.69'));
  assertEqual(res.payme_third_party_expense, true);
});

// 20. PayMe withdrawal to bank -> transfer
test('parseHsbcOrPaymeText parses PayMe bank withdrawal as internal transfer', () => {
  const body = `Transaction\nHi User,\nYou've successfully transferred HKD 5000.0 from your PayMe wallet to your bank account.`;
  const res = parseHsbcOrPaymeText(body, 'Your bank transfer was successful', 'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.type, 'transfer');
  assertEqual(res.amount_orig, 5000);
  assertEqual(res.category_hint, '內部轉帳');
});

// 21. PayMe zero-amount top-up email skipped (HSBC card alert records PAYME FROM HSBC)
test('parseHsbcOrPaymeText skips PayMe wallet top-up notice without amount', () => {
  const body = `Transaction\nHi User,\nYou've successfully topped up your PayMe account from your credit card!`;
  const res = parseHsbcOrPaymeText(body, 'You topped up your PayMe wallet', 'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>');
  assertEqual(res, null);
});

// 22. PayMe marketing/rebate promo email rejected
test('parseHsbcOrPaymeText rejects PayMe promotional emails with HKD amounts', () => {
  const body = `Offer 1: Get a 3% rebate.\nOffer 2: Enjoy 50% off, up to HKD 2, on a single transaction of HKD 3 or above.\nShould you prefer not to receive promotional emails from PayMe, click unsubscribe.`;
  const res = parseHsbcOrPaymeText(body, 'Get a 3% rebate plus HKD 2 off on the MTR at weekends!', 'PayMe by HSBC <no-reply@mail.payme.hsbc.com.hk>');
  assertEqual(res, null);
});

// 23. PayMe failed transaction rejected
test('parseHsbcOrPaymeText rejects PayMe failed payment limit notice', () => {
  const body = `Unable to pay Suica Charge as you've reached your top up limit\nHKD 989.82\nPlease wait until the next month.`;
  const res = parseHsbcOrPaymeText(body, "Unable to pay Suica Charge as you've reached your top up limit", 'PayMe by HSBC <no-reply@secure-app.payme.hsbc.com.hk>');
  assertEqual(res, null);
});

// 24. HSBC CNP multiline table format + footer boilerplate
test('parseHsbcOrPaymeText extracts merchant from HSBC CNP multiline table and ignores footer', () => {
  const body = `HSBC Credit Card Transaction Notification\nDear Customer\nWe have recorded the following card-not-present* transaction:\nCredit card number\nEnding with 0905\nMerchant\nfp Food Panda\nDate\n5 Dec\nAmount\nHKD147.50\n* Card-not-present transactions refer to credit card payments.\nFor questions about this transaction, chat with us instantly in the HSBC HK App at any time.`;
  const res = parseHsbcOrPaymeText(body, 'HSBC Credit Card Transaction Notification / 滙豐信用卡交易通知', 'HSBC <HSBC_CNP@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.type, 'expense');
  assertEqual(res.merchant, 'fp Food Panda');
  assertEqual(res.amount_orig, 147.5);
});

// 25. HSBC CNP PAYME FROM HSBC -> internal transfer
test('parseHsbcOrPaymeText classifies PAYME FROM HSBC card charge as internal transfer', () => {
  const body = `HSBC Credit Card Transaction Notification\nCredit card number\nEnding with 3985\nMerchant\nPAYME FROM HSBC\nDate\n22 Oct\nAmount\nHKD67.00`;
  const res = parseHsbcOrPaymeText(body, 'HSBC Credit Card Transaction Notification', 'HSBC <HSBC_CNP@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.type, 'transfer');
  assertEqual(res.category_hint, '內部轉帳');
  assertEqual(res.amount_orig, 67);
});

// 26. HSBC credit card repayment -> transfer
test('parseHsbcOrPaymeText classifies HSBC credit card repayment email as internal transfer', () => {
  const body = `親愛的客戶：\n按照您的付款指示，您已繳付您的信用卡款項。詳情如下：\n付款日期：2026-12-03 13:52\n信用卡結尾號碼為: 3985\n付款金額：HKD15,281.89`;
  const res = parseHsbcOrPaymeText(body, '您已繳付信用卡款項 Ref:[ZC330155426]', 'HSBC <HSBC@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.type, 'transfer');
  assertEqual(res.category_hint, '內部轉帳');
  assertEqual(res.amount_orig, 15281.89);
  assertTrue(res.merchant.includes('3985'));
});

// 27. HSBC RewardCash conversion rejected
test('parseHsbcOrPaymeText rejects RewardCash to MoneyBack Points notice', () => {
  const body = `You've converted 600 RewardCash to 30,000 MoneyBack Points via HSBC Reward+ on 2026-12-02.`;
  const res = parseHsbcOrPaymeText(body, 'You’ve converted RewardCash to MoneyBack Points', 'HSBC <HSBC@notification.hsbc.com.hk>');
  assertEqual(res, null);
});

// 28. HSBC Fund transfer credit advice (bilingual multiline) + rule override to transfer
test('parseHsbcOrPaymeText parses bilingual Fund transfer credit advice and supports own-name transfer rule', () => {
  const body = `Fund transfer credit advice 轉賬存款通知書\nPayment date:\n付款日期：\n2026-12-03\nPayer:\n付款人：\nCHAN T** M**\nPayer bank/payment service provider:\n付款銀行／付款服務供應商：\nChong Hing Bank Limited\nPayment amount:\n付款金額：\nHKD49,000.00`;
  const res = parseHsbcOrPaymeText(body, 'Fund transfer credit advice 轉賬存款通知書 Ref: [DC300053777]', 'HSBC <HSBC@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.source, 'fps');
  assertEqual(res.type, 'income');
  assertEqual(res.merchant, 'CHAN T** M**');
  assertEqual(res.amount_orig, 49000);
  assertEqual(res.status_hint, 'needs_review');
  assertTrue(res.note.includes('Chong Hing Bank Limited'));

  const ruleHit = matchMerchantRule(res.merchant, res.merchant_raw, [
    { pattern: 'CHAN T** M**', match_type: 'contains', category: '內部轉帳', type: 'transfer' }
  ]);
  assertTrue(ruleHit !== null);
  assertEqual(ruleHit.type, 'transfer');
});

// 30. Gmail getPlainBody() [image: ...] placeholders & inline card-not-present footnote
test('parseHsbcOrPaymeText strips [image: ...] placeholders and inline CNP footnote', () => {
  const paymeBody = `Transaction\n[image: PayMe from HSBC Logo]\nTransaction\n[image: sender avator image]\nJason Chan\npaid you.\n+ HKD 85.00\n[image: icon]\nLunch\n14:20 03/12/2026`;
  const p = parseHsbcOrPaymeText(paymeBody, 'Jason Chan paid you', 'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>');
  assertTrue(p !== null);
  assertEqual(p.type, 'income');
  assertEqual(p.note, 'Lunch');
  assertTrue(!p.merchant_raw.includes('[image:'));

  const cnpBody = `HSBC Credit Card Transaction Notification\nMerchant\nfp Food Panda\nDate\n5 Dec\nAmount\nHKD147.50 * Card-not-present transactions refer to credit card payments without presenting physical card.`;
  const c = parseHsbcOrPaymeText(cnpBody, 'HSBC Credit Card Transaction Notification', 'HSBC <HSBC_CNP@notification.hsbc.com.hk>');
  assertTrue(c !== null);
  assertEqual(c.type, 'expense');
  assertEqual(c.merchant, 'fp Food Panda');
});

// 29. HSBC Successful payment transfer
test('parseHsbcOrPaymeText parses HSBC Successful payment transfer email', () => {
  const body = `Successful payment transfer\nPayment date: 2026-12-04\nPayee account / FPS proxy: +852-5117****\nPayee name: CHU T** Y**\nPayment amount: HKD45.00`;
  const res = parseHsbcOrPaymeText(body, 'Successful payment transfer/付款轉賬成功 Ref:[DC401460486]', 'HSBC <HSBC@notification.hsbc.com.hk>');
  assertTrue(res !== null);
  assertEqual(res.source, 'fps');
  assertEqual(res.type, 'expense');
  assertEqual(res.merchant, 'CHU T** Y**');
  assertEqual(res.amount_orig, 45);
  assertEqual(res.status_hint, 'needs_review');
});

// 31. Hong Kong timezone date/time normalization & CSV export
test('HKT date/time helpers normalize UTC ISO strings and Sheets Date serialization', () => {
  // Sheets midnight HKT serialized to UTC ISO -> next calendar day in HKT
  assertEqual(formatHktDate('2026-12-08T16:00:00.000Z'), '2026-12-09');
  // Plain YYYY-MM-DD stays unchanged
  assertEqual(formatHktDate('2026-12-09'), '2026-12-09');
  // UTC timestamps convert to HKT HH:mm
  assertEqual(formatHktTime('2026-12-08T23:53:04.000Z'), '07:53');
  assertEqual(formatHktTime('2026-12-09T06:23:06.404Z'), '14:23');
  assertEqual(formatHktTime('2026-12-03T06:20:32.000Z'), '14:20');
  assertEqual(formatHktTime('2026-12-08T16:05:00.000Z'), '00:05');
  assertEqual(formatHktTime('2026-12-09T13:20:36+08:00'), '13:20');

  const normalized = normalizeTransactionDateTime({
    id: 'tx_tz',
    date: '2026-12-08T16:00:00.000Z',
    timestamp: '2026-12-08T23:53:04.000Z'
  });
  assertEqual(normalized.date, '2026-12-09');
  assertEqual(normalized.timestamp, '2026-12-09T07:53:04+08:00');

  const csv = buildCsvContent([
    {
      date: '2026-12-08T16:00:00.000Z',
      timestamp: '2026-12-08T23:53:04.000Z',
      type: 'expense',
      merchant: '港鐵 MTR',
      category: '交通',
      amount_hkd: 14.8,
      my_share_hkd: 14.8
    }
  ]);
  assertTrue(csv.includes('2026-12-09,07:53,支出,港鐵 MTR'), 'CSV should export HKT date & time');
});

// 32. Dedup merchant-similarity guard (SharedCore parity)
test('findDuplicateTransaction enforces merchant-similarity guard cleanly', () => {
  const existing = [{
    id: 'tx_coffee',
    timestamp: '2026-12-09T10:00:00+08:00',
    source: 'apple_pay',
    merchant: 'ZERO ONE COFFEE',
    amount_hkd: 42.0
  }];

  // Same source & exact amount, distinct merchant -> must NOT merge
  const sameSrcDistinct = {
    timestamp: '2026-12-09T10:01:00+08:00',
    source: 'apple_pay',
    merchant: '7-Eleven',
    amount_hkd: 42.0
  };
  assertEqual(findDuplicateTransaction(sameSrcDistinct, existing), null);

  // Cross-source with differing amount (within $0.50) & distinct merchant -> must NOT merge
  const crossDiffAmt = {
    timestamp: '2026-12-09T10:10:00+08:00',
    source: 'email',
    merchant: '7-Eleven',
    amount_hkd: 42.3
  };
  assertEqual(findDuplicateTransaction(crossDiffAmt, existing), null);

  // Cross-source with exact amount even if bank merchant differs -> merges
  const crossExactAmt = {
    timestamp: '2026-12-09T10:15:00+08:00',
    source: 'email',
    merchant: 'COFFEE LAB LTD',
    amount_hkd: 42.0
  };
  assertTrue(findDuplicateTransaction(crossExactAmt, existing) !== null);

  // Token overlap ("7-Eleven" vs "SEVEN-ELEVEN") merges even within $0.50 tolerance
  const sevenExisting = [{
    id: 'tx_711',
    timestamp: '2026-12-09T12:00:00+08:00',
    source: 'apple_pay',
    merchant: '7-Eleven',
    amount_hkd: 35.0
  }];
  const sevenEmail = {
    timestamp: '2026-12-09T12:20:00+08:00',
    source: 'email',
    merchant: 'SEVEN-ELEVEN CENTRAL',
    amount_hkd: 35.2
  };
  assertTrue(findDuplicateTransaction(sevenEmail, sevenExisting) !== null);
});

// 33. All 11 currencies supported in parsing, amount-only guard, and FX conversion
test('supports all 11 currencies (including KRW, THB, SGD, AUD) consistently', () => {
  for (const [code, raw, expected] of [
    ['KRW', 'KRW 15,000', 15000],
    ['THB', 'THB 420.50', 420.5],
    ['SGD', 'SGD 18.80', 18.8],
    ['AUD', 'AUD 25.00', 25]
  ]) {
    const parsed = extractCurrencyAmount(`Merchant ${raw}`);
    assertTrue(parsed !== null, `Should parse ${code}`);
    assertEqual(parsed.currency, code);
    assertEqual(parsed.amount, expected);
    assertTrue(isAmountOnlyText(raw), `${raw} should be detected as amount-only`);

    const fallback = convertToHkd(100, code);
    assertTrue(fallback.fx_rate !== 1 && fallback.amount_hkd > 0, `${code} fallback rate should not be 1`);

    const custom = convertToHkd(100, code, { [code]: 2.5 });
    assertEqual(custom.fx_rate, 2.5);
    assertEqual(custom.amount_hkd, 250);
  }
});

// 34. Refund deductions across monthly stats, net spend, and budget alerts
test('refunds deduct cleanly across totals, breakdowns, daily series, and budget alerts', () => {
  const txs = [
    { date: '2026-12-02', type: 'expense', category: '購物', merchant: 'Uniqlo', source: 'apple_pay', amount_hkd: 500, my_share_hkd: 500 },
    { date: '2026-12-02', type: 'refund', category: '購物', merchant: 'Uniqlo', source: 'apple_pay', amount_hkd: 200, my_share_hkd: 200 },
    { date: '2026-12-05', type: 'expense', category: '餐飲', merchant: 'Cafe', source: 'email', amount_hkd: 100, my_share_hkd: 100 },
    { date: '2026-12-06', type: 'refund', category: '旅行', merchant: 'Hotel', source: 'email', amount_hkd: 150, my_share_hkd: 150 }
  ];
  const stats = computeMonthlyStats(txs, [{ category: '購物', monthly_limit_hkd: 400 }], '2026-12');
  // Net total = 500 - 200 + 100 - 150 = 250
  assertEqual(stats.totalExpense, 250);

  const shopping = stats.categoryBreakdown.find((c) => c.category === '購物');
  assertEqual(shopping.amount, 300);
  assertEqual(shopping.budgetPct, 75);
  // Refund-only category clamped to 0 and omitted from breakdown
  assertEqual(stats.categoryBreakdown.find((c) => c.category === '旅行'), undefined);

  // Channel & payment breakdowns: email/HSBC Email had 100 - 150 -> clamped & omitted; apple_pay / Apple Pay = 300
  assertEqual(stats.sourceBreakdown.find((p) => p.source === 'email'), undefined);
  assertEqual(stats.sourceBreakdown.find((p) => p.source === 'apple_pay').amount, 300);
  assertEqual(stats.paymentMethodBreakdown.find((p) => p.method === 'HSBC Email'), undefined);
  assertEqual(stats.paymentMethodBreakdown.find((p) => p.method === 'Apple Pay').amount, 300);

  // Top merchants: Uniqlo = 300; Hotel omitted
  assertEqual(stats.topMerchants.find((m) => m.merchant === 'Uniqlo').total, 300);
  assertEqual(stats.topMerchants.find((m) => m.merchant === 'Hotel'), undefined);

  // Daily series: Dec 2 = 300, Dec 6 clamped at 0
  assertEqual(stats.dailySeries.find((d) => d.date === '2026-12-02').amount, 300);
  assertEqual(stats.dailySeries.find((d) => d.date === '2026-12-06').amount, 0);

  // SharedCore summarizeNetSpend & computeBudgetAlertCrossing stay aligned (300 / 400 = 75% < 80%)
  assertEqual(summarizeNetSpend(txs, '2026-12', '購物').total, 300);
  assertEqual(computeBudgetAlertCrossing(txs, [{ category: '購物', monthly_limit_hkd: 400, alert_threshold_pct: 80 }], '2026-12', '購物', {}), null);
});

test('parseWalletNotification Octopus purchase uses purchase amount, not "new balance"', () => {
  const cases = [
    ['Octopus', 'HK$25.00 Purchase', 'Your new balance is HK$154.30.'],
    ['', '', 'Octopus\nHK$25.00 Purchase\nYour new balance is HK$154.30.'],
    ['Octopus', '', 'HK$25.00 Purchase\nYour new balance is HK$154.30.']
  ];
  for (const [t, s, b] of cases) {
    const res = parseWalletNotification(t, s, b);
    assertEqual(res.amount_orig, 25);
    assertEqual(res.merchant, '八達通消費');
    assertEqual(res.status_hint, 'needs_review');
  }
});

// 36. P1.1: investment type excluded from totalExpense and counted as saved
test('investment type is excluded from expenses and preserved in netSavings and savingsRate', () => {
  const txs = [
    { date: '2026-12-01', type: 'income', category: '薪金收入', merchant: 'Employer', source: 'manual', amount_hkd: 20000, my_share_hkd: 20000 },
    { date: '2026-12-05', type: 'expense', category: '餐飲', merchant: 'Cafe', source: 'apple_pay', amount_hkd: 2000, my_share_hkd: 2000 },
    { date: '2026-12-10', type: 'investment', category: '投資儲蓄', merchant: '月供投資 ETF', source: 'recurring', amount_hkd: 5000, my_share_hkd: 5000 }
  ];
  const stats = computeMonthlyStats(txs, [], '2026-12');
  assertEqual(stats.totalIncome, 20000);
  assertEqual(stats.totalExpense, 2000);
  assertEqual(stats.totalInvestment, 5000);
  assertEqual(stats.netSavings, 18000);
  assertEqual(stats.savingsRate, 90);
  assertEqual(stats.categoryBreakdown.find((c) => c.category === '投資儲蓄'), undefined);
  assertEqual(stats.topMerchants.find((m) => m.merchant === '月供投資 ETF'), undefined);
});

// 37. P1.2: normalizePaymentMethod canonicalizes tools and keeps sourceBreakdown separate
test('normalizePaymentMethod canonicalizes card/wallet labels cleanly', () => {
  assertEqual(normalizePaymentMethod('Cash', 'manual'), '現金');
  assertEqual(normalizePaymentMethod('Apple Wallet 八達通', 'apple_pay'), '八達通');
  assertEqual(normalizePaymentMethod('octopus', 'wallet_notification'), '八達通');
  assertEqual(normalizePaymentMethod('payme', 'email'), 'PayMe');
  assertEqual(normalizePaymentMethod('轉數快', 'email'), 'HSBC FPS');
  assertEqual(normalizePaymentMethod('hsbc 信用卡', 'apple_pay'), 'HSBC 信用卡');
  assertEqual(normalizePaymentMethod('', 'apple_pay'), 'Apple Pay');

  const txs = [
    { date: '2026-12-03', type: 'expense', category: '交通', merchant: 'MTR', source: 'wallet_notification', payment_method: 'Apple Wallet 八達通', amount_hkd: 18, my_share_hkd: 18 },
    { date: '2026-12-04', type: 'expense', category: '購物', merchant: '7-11', source: 'apple_pay', payment_method: 'Octopus', amount_hkd: 32, my_share_hkd: 32 }
  ];
  const stats = computeMonthlyStats(txs, [], '2026-12');
  assertEqual(stats.paymentMethodBreakdown.length, 1);
  assertEqual(stats.paymentMethodBreakdown[0].method, '八達通');
  assertEqual(stats.paymentMethodBreakdown[0].amount, 50);
  assertEqual(stats.sourceBreakdown.length, 2);
});

// 38. P1.3: matchMerchantRule determinism (exact > longest trimmed pattern > newest updated_at > earlier index)
test('matchMerchantRule prioritizes exact, then longest pattern, then newest updated_at, then index', () => {
  const rules = [
    { id: 'r1', pattern: 'STARBUCKS', match_type: 'contains', category: '餐飲', updated_at: '2026-12-01T00:00:00Z' },
    { id: 'r2', pattern: '  STARBUCKS COFFEE  ', match_type: 'contains', category: '其他', updated_at: '2026-01-01T00:00:00Z' },
    { id: 'r3', pattern: 'STARBUCKS', match_type: 'exact', category: '購物', updated_at: '2025-01-01T00:00:00Z' },
    { id: 'r4', pattern: 'PRET', match_type: 'contains', category: '餐飲', updated_at: '2026-02-01T00:00:00Z' },
    { id: 'r5', pattern: 'PRET', match_type: 'contains', category: '家居', updated_at: '2026-05-01T00:00:00Z' },
    { id: 'r6', pattern: 'KEETA', match_type: 'contains', category: '餐飲', updated_at: '2026-03-01T00:00:00Z' },
    { id: 'r7', pattern: 'KEETA', match_type: 'contains', category: '娛樂', updated_at: '2026-03-01T00:00:00Z' }
  ];
  // Exact beats older/longer contains when merchant matches exact pattern
  assertEqual(matchMerchantRule('STARBUCKS', 'STARBUCKS HK', rules).id, 'r3');
  // Longer trimmed contains beats newer shorter contains
  assertEqual(matchMerchantRule('STARBUCKS COFFEE HK', '', rules).id, 'r2');
  // Equal length picks newer updated_at
  assertEqual(matchMerchantRule('PRET A MANGER', '', rules).id, 'r5');
  // Identical rank, length, and updated_at preserves earlier index
  assertEqual(matchMerchantRule('KEETA DELIVERY', '', rules).id, 'r6');
});

// 39. P1.4: Custom alert_threshold_pct in stats and computeBudgetAlertCrossing
test('custom alert_threshold_pct drives budget warning thresholds', () => {
  const budgets = [
    { category: '餐飲', monthly_limit_hkd: 1000, alert_threshold_pct: 60 },
    { category: '購物', monthly_limit_hkd: 1000, alert_threshold_pct: 90 }
  ];
  const txs = [
    { date: '2026-12-01', type: 'expense', category: '餐飲', merchant: 'Cafe', source: 'manual', amount_hkd: 620, my_share_hkd: 620 },
    { date: '2026-12-02', type: 'expense', category: '購物', merchant: 'Mall', source: 'manual', amount_hkd: 850, my_share_hkd: 850 }
  ];
  const stats = computeMonthlyStats(txs, budgets, '2026-12');
  assertEqual(stats.categoryBreakdown.find((c) => c.category === '餐飲').alertThreshold, 60);
  assertEqual(stats.categoryBreakdown.find((c) => c.category === '購物').alertThreshold, 90);

  const diningAlert = computeBudgetAlertCrossing(txs, budgets, '2026-12', '餐飲', {});
  assertEqual(diningAlert.threshold, 60);
  assertEqual(diningAlert.pct, 62);
  assertEqual(computeBudgetAlertCrossing(txs, budgets, '2026-12', '購物', {}), null);
});

// 40. P1.5: Email boilerplate stripping and compact merchant_raw formatting
test('stripEmailBoilerplate removes bank banners/footers and formatEmailMerchantRaw keeps concise summary', () => {
  const rawEmail = [
    'The Hongkong and Shanghai Banking Corporation Limited',
    'Dear Valued Customer,',
    'HSBC Credit Card Transaction Notification',
    'You spent HKD 68.00 at PACIFIC COFFEE.',
    'Card ending 1234',
    'Please do not reply to this email.',
    '* Card-not-present transactions refer to online purchases.'
  ].join('\n');
  const clean = stripEmailBoilerplate(rawEmail);
  assertTrue(!clean.includes('Dear Valued Customer'));
  assertTrue(!clean.includes('Please do not reply'));
  assertTrue(!clean.includes('Card-not-present'));
  assertTrue(clean.includes('PACIFIC COFFEE'));

  const compact = formatEmailMerchantRaw('PACIFIC COFFEE', 'HSBC Credit Card Transaction Notification', clean);
  assertTrue(compact.includes('PACIFIC COFFEE'));
  assertTrue(compact.includes('Card ending 1234'));
  assertTrue(compact.length <= 160);
  assertTrue(!compact.includes('HSBC Credit Card Transaction Notification'));

  const prefixed = formatEmailMerchantRaw('PACIFIC COFFEE', 'Alert', 'Approved card payment HKD 68.00 · Card ending 1234');
  assertTrue(prefixed.startsWith('PACIFIC COFFEE | Approved card payment'));
});

// 41. P1.6: computeRangeStats aggregates multi-month slices
test('computeRangeStats aggregates multi-month expenses, investments, and breakdowns', () => {
  const txs = [
    { date: '2026-11-15', type: 'expense', category: '餐飲', merchant: 'Sushi', source: 'apple_pay', payment_method: 'HSBC 信用卡', amount_hkd: 400, my_share_hkd: 400 },
    { date: '2026-12-03', type: 'expense', category: '購物', merchant: 'MUJI', source: 'manual', payment_method: 'cash', amount_hkd: 250, my_share_hkd: 250 },
    { date: '2026-12-10', type: 'investment', category: '投資儲蓄', merchant: 'ETF', source: 'recurring', payment_method: '銀行自動轉帳', amount_hkd: 3000, my_share_hkd: 3000 }
  ];
  const stats = computeRangeStats(txs, [], '近兩個月');
  assertEqual(stats.rangeLabel, '近兩個月');
  assertEqual(stats.totalExpense, 650);
  assertEqual(stats.totalInvestment, 3000);
  assertEqual(stats.count, 3);
  assertEqual(stats.dailySeries.length, 0);
  assertEqual(stats.paymentMethodBreakdown.find((p) => p.method === '現金').amount, 250);
});

// 42. P1.8: Recurring ±3-day / ≤HK$1 dedup merge and negative guards
test('findDuplicateTransaction merges recurring + bank/wallet pair within ±3 days and HK$1', () => {
  const recurringExisting = {
    id: 'tx_rec',
    date: '2026-12-01',
    timestamp: '2026-12-01T08:00:00+08:00',
    type: 'expense',
    category: '訂閱服務',
    merchant: 'Netflix',
    source: 'recurring',
    amount_hkd: 93
  };
  const emailWithinWindow = {
    date: '2026-12-03',
    timestamp: '2026-12-03T10:15:00+08:00',
    type: 'expense',
    merchant: 'NETFLIX.COM',
    source: 'email',
    amount_hkd: 93.8
  };
  assertEqual(findDuplicateTransaction(emailWithinWindow, [recurringExisting]).id, 'tx_rec');

  // >3 days apart should NOT dedup
  assertEqual(findDuplicateTransaction({ ...emailWithinWindow, date: '2026-12-05', timestamp: '2026-12-05T10:15:00+08:00' }, [recurringExisting]), null);
  // >HK$1 diff should NOT dedup
  assertEqual(findDuplicateTransaction({ ...emailWithinWindow, amount_hkd: 95 }, [recurringExisting]), null);
  // Different type should NOT dedup
  assertEqual(findDuplicateTransaction({ ...emailWithinWindow, type: 'refund' }, [recurringExisting]), null);
  // Cross-month within ±3 days should NOT dedup
  assertEqual(findDuplicateTransaction({ ...emailWithinWindow, date: '2026-11-30', timestamp: '2026-11-30T10:15:00+08:00' }, [recurringExisting]), null);
  // Generic merchant should NOT dedup against recurring
  assertEqual(findDuplicateTransaction({ ...emailWithinWindow, merchant: '八達通消費' }, [recurringExisting]), null);
});

async function asyncTest(name, fn) {
  try {
    await fn();
    results.push({ name, passed: true });
  } catch (err) {
    results.push({ name, passed: false, error: err.message });
  }
}

// 43. M3: getStatementCycleWindow leap-year, 30/31-day clamp, mid-month & calendar-month cases
test('getStatementCycleWindow handles Feb leap/non-leap, 30-day months, cutoff boundaries, and statement_day=0', () => {
  const febNonLeap = getStatementCycleWindow(31, '2025-02-15');
  assertEqual(febNonLeap.startDate, '2025-02-01');
  assertEqual(febNonLeap.endDate, '2025-02-28');
  assertEqual(febNonLeap.daysRemaining, 13);

  const febLeap = getStatementCycleWindow(31, '2024-02-15');
  assertEqual(febLeap.startDate, '2024-02-01');
  assertEqual(febLeap.endDate, '2024-02-29');
  assertEqual(febLeap.daysRemaining, 14);

  const apr = getStatementCycleWindow(31, '2026-04-10');
  assertEqual(apr.startDate, '2026-04-01');
  assertEqual(apr.endDate, '2026-04-30');
  assertEqual(apr.daysRemaining, 20);

  const beforeCut = getStatementCycleWindow(15, '2026-12-10');
  assertEqual(beforeCut.startDate, '2026-11-16');
  assertEqual(beforeCut.endDate, '2026-12-15');
  assertEqual(beforeCut.daysRemaining, 5);

  const afterCut = getStatementCycleWindow(15, '2026-12-16');
  assertEqual(afterCut.startDate, '2026-12-16');
  assertEqual(afterCut.endDate, '2027-01-15');
  assertEqual(afterCut.daysRemaining, 30);

  const calMonth = getStatementCycleWindow(0, '2026-02-10');
  assertEqual(calMonth.startDate, '2026-02-01');
  assertEqual(calMonth.endDate, '2026-02-28');
  assertEqual(calMonth.statementDay, 0);
});

// 44. M3: matchAccountForTx & computeAccountCycles longest-alias matching and refund/AA net math
test('matchAccountForTx and computeAccountCycles compute cycle net spend without acc_cash over-matching', () => {
  const accounts = [
    { id: 'acc_hsbc', name: 'HSBC 信用卡', aliases: 'HSBC 信用卡,Apple Pay (HSBC Red)', statement_day: 15, monthly_target_hkd: 1000, active: true },
    { id: 'acc_cash', name: '現金', aliases: '現金,Cash', statement_day: 0, monthly_target_hkd: 0, active: true }
  ];
  assertEqual(matchAccountForTx({ payment_method: 'Bank Transfer' }, accounts), null);
  assertEqual(matchAccountForTx({ payment_method: 'Apple Pay (HSBC Red)' }, accounts).id, 'acc_hsbc');

  const txs = [
    { date: '2026-11-20', type: 'expense', payment_method: 'Apple Pay (HSBC Red)', amount_hkd: 600, recovered_hkd: 100, my_share_hkd: 500 },
    { date: '2026-12-05', type: 'refund', payment_method: 'HSBC 信用卡', amount_hkd: 100, my_share_hkd: 100 },
    { date: '2026-12-06', type: 'expense', payment_method: 'Bank Transfer', amount_hkd: 999, my_share_hkd: 999 },
    { date: '2026-12-07', type: 'expense', payment_method: 'Cash', amount_hkd: 50, my_share_hkd: 50 }
  ];
  const cycles = computeAccountCycles(txs, accounts, '2026-12-10');
  const hsbc = cycles.find((c) => c.account.id === 'acc_hsbc');
  const cash = cycles.find((c) => c.account.id === 'acc_cash');
  assertEqual(hsbc.grossSpend, 500);
  assertEqual(hsbc.netSpend, 400);
  assertEqual(hsbc.targetPct, 40);
  assertEqual(hsbc.txCount, 2);
  assertEqual(cash.netSpend, 50);
  assertEqual(cash.txCount, 1);
});

// 45. M3: linked_tx_id round-trip and computePendingSplitHkd cash-basis invariant
test('parseLinkedAllocations/formatLinkedAllocations and computePendingSplitHkd work for partial, full, and zero expected', () => {
  const encoded = formatLinkedAllocations([
    { txId: 'tx_a', amount: 160 },
    { txId: 'tx_b', amount: 120 }
  ]);
  assertEqual(encoded, 'tx_a:160.00,tx_b:120.00');
  const decoded = parseLinkedAllocations(encoded);
  assertEqual(decoded.length, 2);
  assertEqual(decoded[0].txId, 'tx_a');
  assertEqual(decoded[0].amount, 160);
  assertEqual(decoded[1].txId, 'tx_b');
  assertEqual(decoded[1].amount, 120);

  assertEqual(computePendingSplitHkd({ type: 'expense', amount_hkd: 320, recovered_hkd: 60, split_expected_hkd: 160 }), 100);
  assertEqual(computePendingSplitHkd({ type: 'expense', amount_hkd: 320, recovered_hkd: 200, split_expected_hkd: 160 }), 0);
  assertEqual(computePendingSplitHkd({ type: 'expense', amount_hkd: 320, recovered_hkd: 0, split_expected_hkd: 0 }), 0);
});

// 46. M3: computeSplitSummary per-person receivables aggregation
test('computeSplitSummary aggregates per-person paidGross, expectedTotal, recoveredTotal, and pendingTotal', () => {
  const txs = [
    { id: 't1', type: 'expense', split_with: 'Abbie', amount_hkd: 320, recovered_hkd: 0, split_expected_hkd: 160 },
    { id: 't2', type: 'expense', split_with: 'Abbie', amount_hkd: 240, recovered_hkd: 60, split_expected_hkd: 120 },
    { id: 't3', type: 'expense', split_with: 'Ben', amount_hkd: 200, recovered_hkd: 100, split_expected_hkd: 100 }
  ];
  const summary = computeSplitSummary(txs);
  assertEqual(summary.totalPending, 220);
  assertEqual(summary.totalRecovered, 160);
  assertEqual(summary.pendingTransactions.length, 2);
  const abbie = summary.people.find((p) => p.name === 'Abbie');
  assertEqual(abbie.paidGross, 560);
  assertEqual(abbie.expectedTotal, 280);
  assertEqual(abbie.recoveredTotal, 60);
  assertEqual(abbie.pendingTotal, 220);
});

// 47. M3: normalizeTagsString/parseTagsList and computeTripRollups cross-month multi-currency
test('normalizeTagsString, parseTagsList, and computeTripRollups roll up cross-month multi-currency trips', () => {
  assertEqual(normalizeTagsString('#東京2026, 美食, #東京2026 ,  大阪 '), '東京2026,美食,大阪');
  const parsed = parseTagsList('#東京2026,美食');
  assertEqual(parsed.length, 2);
  assertEqual(parsed[0], '東京2026');

  const txs = [
    { id: 'x1', date: '2026-11-28', type: 'expense', category: '交通', currency: 'JPY', amount_orig: 5000, amount_hkd: 260, my_share_hkd: 260, tags: '東京2026' },
    { id: 'x2', date: '2026-12-02', type: 'expense', category: '住宿', currency: 'HKD', amount_orig: 1000, amount_hkd: 1000, my_share_hkd: 700, tags: '東京2026,住宿' }
  ];
  const trips = computeTripRollups(txs);
  const tokyo = trips.find((tr) => tr.tag === '東京2026');
  assertEqual(tokyo.txCount, 2);
  assertEqual(tokyo.startDate, '2026-11-28');
  assertEqual(tokyo.endDate, '2026-12-02');
  assertEqual(tokyo.totalExpenseHkd, 960);
  assertEqual(tokyo.totalGrossHkd, 1260);
  assertEqual(tokyo.currencyTotals.find((c) => c.currency === 'JPY').amount, 5000);
  assertEqual(tokyo.currencyTotals.find((c) => c.currency === 'HKD').amount, 1000);
});

// 48. M3: Dynamic setRuntimeCategories & getCategoryMeta with SVG icon fallback reset
test('setRuntimeCategories dynamically registers custom category metadata and SVG icon without breaking defaults', () => {
  try {
    setRuntimeCategories([
      ...DEFAULT_CATEGORIES,
      { id: '稅務', label: '稅務', color: '#64748B', icon_key: 'receipt', sort_order: 11, active: true }
    ]);
    const meta = getCategoryMeta('稅務');
    assertEqual(meta.label, '稅務');
    assertEqual(meta.color, '#64748B');
    assertEqual(meta.bg, 'rgba(100, 116, 139, 0.14)');
    assertTrue(meta.icon.includes('<path'));
  } finally {
    setRuntimeCategories(DEFAULT_CATEGORIES);
  }
});

// 49. M3: Demo LedgerApi.settleSplit 1-to-many atomically settles pending AA and creates 0 MerchantRules
await asyncTest('Demo LedgerApi.settleSplit settles Abbie 1-to-many without creating MerchantRules', async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  try {
    resetDemoState();
    const initial = await LedgerApi.bootstrap();
    const initialRuleCount = initial.rules.length;
    const summaryBefore = computeSplitSummary(initial.transactions);
    const abbieBefore = summaryBefore.people.find((p) => p.name === 'Abbie');
    assertEqual(abbieBefore.pendingTotal, 280);
    assertEqual(abbieBefore.pendingTransactions.length, 2);

    const incoming = initial.transactions.find(
      (t) => t.type === 'income' && String(t.merchant || '').includes('Abbie') && Number(t.amount_hkd) === 280
    );
    assertTrue(Boolean(incoming));

    const allocations = abbieBefore.pendingTransactions.map((tx) => ({
      txId: tx.id,
      amount: computePendingSplitHkd(tx)
    }));
    await LedgerApi.settleSplit({ incomingTxId: incoming.id, allocations });

    const after = await LedgerApi.bootstrap();
    assertEqual(after.rules.length, initialRuleCount);
    const summaryAfter = computeSplitSummary(after.transactions);
    assertEqual(summaryAfter.totalPending, 0);

    const settledIncoming = after.transactions.find((t) => t.id === incoming.id);
    assertEqual(settledIncoming.type, 'transfer');
    assertEqual(settledIncoming.category, '內部轉帳');
    assertEqual(settledIncoming.status, 'verified');
    assertTrue(String(settledIncoming.linked_tx_id || '').includes(allocations[0].txId));
    assertTrue(String(settledIncoming.linked_tx_id || '').includes(allocations[1].txId));

    for (const alloc of allocations) {
      const exp = after.transactions.find((t) => t.id === alloc.txId);
      assertEqual(computePendingSplitHkd(exp), 0);
      assertTrue(String(exp.linked_tx_id || '').includes(incoming.id));
    }
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete globalThis.localStorage;
    }
  }
});

// 50. M4: resolveAnalyticsPeriod supports month, 3m, 6m, ytd, and custom (leap clamp + swapped bounds)
test('resolveAnalyticsPeriod computes accurate month, 3m, 6m, ytd, and custom windows', () => {
  const m = resolveAnalyticsPeriod('month', '2024-02');
  assertEqual(m.startDate, '2024-02-01');
  assertEqual(m.endDate, '2024-02-29');
  assertEqual(m.months.length, 1);
  assertEqual(m.trendMonths.length, 6);

  const p3 = resolveAnalyticsPeriod('3m', '2026-12');
  assertEqual(p3.startDate, '2026-10-01');
  assertEqual(p3.endDate, '2026-12-31');
  assertEqual(p3.months.length, 3);

  const p6 = resolveAnalyticsPeriod('6m', '2026-12');
  assertEqual(p6.startDate, '2026-07-01');
  assertEqual(p6.months.length, 6);

  const ytd = resolveAnalyticsPeriod('ytd', '2026-12');
  assertEqual(ytd.startDate, '2026-01-01');
  assertEqual(ytd.endDate, '2026-12-31');
  assertEqual(ytd.months.length, 12);
  assertEqual(ytd.trendMonths.length, 12);

  const swapped = resolveAnalyticsPeriod('custom', '2026-12', { startDate: '2026-11-30', endDate: '2026-09-01' });
  assertEqual(swapped.startDate, '2026-09-01');
  assertEqual(swapped.endDate, '2026-11-30');
  assertEqual(swapped.months.length, 3);
});

// 51. M4: computePeriodAnalytics YTD KPIs, investment separation, activeMonths avg, 12m series & category trend
test('computePeriodAnalytics aggregates multi-month YTD KPIs, investment separation, and category trend deltas', () => {
  const txs = [
    { date: '2026-01-05', type: 'income', category: '收入', amount_hkd: 30000, my_share_hkd: 30000 },
    { date: '2026-01-10', type: 'expense', category: '餐飲', amount_hkd: 1000, my_share_hkd: 1000 },
    { date: '2026-01-12', type: 'investment', category: '投資儲蓄', amount_hkd: 2000, my_share_hkd: 2000 },
    { date: '2026-02-05', type: 'income', category: '收入', amount_hkd: 30000, my_share_hkd: 30000 },
    { date: '2026-02-10', type: 'expense', category: '餐飲', amount_hkd: 1600, my_share_hkd: 1600 },
    { date: '2026-02-11', type: 'expense', category: '交通', amount_hkd: 400, my_share_hkd: 400 },
    { date: '2026-02-12', type: 'investment', category: '投資儲蓄', amount_hkd: 3000, my_share_hkd: 3000 }
  ];
  const ytd = resolveAnalyticsPeriod('ytd', '2026-12');
  const res = computePeriodAnalytics(txs, [], ytd);
  assertEqual(res.stats.totalIncome, 60000);
  assertEqual(res.stats.totalExpense, 3000);
  assertEqual(res.stats.totalInvestment, 5000);
  assertEqual(res.stats.savingsRate, 95);
  assertEqual(res.activeMonths, 2);
  assertEqual(res.monthlyAvgExpense, 1500);
  assertEqual(res.monthlySeries.length, 12);

  const custom2m = resolveAnalyticsPeriod('custom', '2026-02', { startDate: '2026-01-01', endDate: '2026-02-28' });
  const trendRes = computePeriodAnalytics(txs, [], custom2m);
  const diningDelta = trendRes.categoryTrend.deltas.find((d) => d.category === '餐飲');
  assertEqual(diningDelta.previous, 1000);
  assertEqual(diningDelta.latest, 1600);
  assertEqual(diningDelta.diff, 600);
  assertEqual(diningDelta.pctChange, 60);
});

// 52. M4: computeRecurringSchedule annual burn rate and 14-day upcoming rollover + day-31 Feb clamp
test('computeRecurringSchedule calculates annual burn rate and 14-day upcoming renewals across year & Feb boundaries', () => {
  const recs = [
    { id: 'r1', name: 'Netflix', day_of_month: 5, amount: 100, currency: 'HKD', type: 'expense', active: true },
    { id: 'r2', name: 'ETF', day_of_month: 28, amount: 3000, currency: 'HKD', type: 'investment', active: true },
    { id: 'r3', name: 'MonthEnd', day_of_month: 31, amount: 500, currency: 'HKD', type: 'expense', active: true },
    { id: 'r4', name: 'Paused', day_of_month: 3, amount: 999, currency: 'HKD', type: 'expense', active: false }
  ];

  const decRollover = computeRecurringSchedule(recs, null, '2026-12-26', 14);
  assertEqual(decRollover.monthlyExpenseHkd, 600);
  assertEqual(decRollover.annualExpenseHkd, 7200);
  assertEqual(decRollover.monthlyInvestmentHkd, 3000);
  assertEqual(decRollover.annualInvestmentHkd, 36000);
  assertEqual(decRollover.totalAnnualCommitHkd, 43200);
  const netflixDec = decRollover.upcoming.find((u) => u.id === 'r1');
  assertEqual(netflixDec.nextDate, '2027-01-05');
  assertEqual(netflixDec.daysUntil, 10);
  assertEqual(decRollover.upcoming.some((u) => u.id === 'r4'), false);

  const febClamp = computeRecurringSchedule([recs[2]], null, '2025-02-20', 14);
  assertEqual(febClamp.upcoming.length, 1);
  assertEqual(febClamp.upcoming[0].nextDate, '2025-02-28');
  assertEqual(febClamp.upcoming[0].daysUntil, 8);
});

// 53. M4: normalizeOcrDraft validates currency, calendar date, category whitelist, and confidence clamp
test('normalizeOcrDraft validates JPY receipts and rejects invalid currency, impossible dates, and unknown categories', () => {
  const active = ['餐飲', '交通', '稅務', '其他'];
  const valid = normalizeOcrDraft({
    merchant: '  Sushiro   Shibuya  ',
    date: '2026-12-09',
    amount_orig: '4,280.50',
    currency: 'jpy',
    category: '稅務',
    payment_method: 'AEON Visa',
    note: 'Dinner',
    confidence: 1.4
  }, active);
  assertEqual(valid.merchant, 'Sushiro Shibuya');
  assertEqual(valid.date, '2026-12-09');
  assertEqual(valid.amount_orig, 4280.5);
  assertEqual(valid.currency, 'JPY');
  assertEqual(valid.category, '稅務');
  assertEqual(valid.confidence, 1);

  const invalid = normalizeOcrDraft({
    merchant: 'Test',
    date: '2026-02-30',
    amount_orig: '-12',
    currency: 'XYZ',
    category: '不存在分類',
    confidence: -0.5
  }, active);
  assertEqual(invalid.date, '');
  assertEqual(invalid.amount_orig, 0);
  assertEqual(invalid.currency, 'HKD');
  assertEqual(invalid.category, '其他');
  assertEqual(invalid.confidence, 0);
});

// 54. M4: computeResizeDimensions scales proportionally without upscaling small images
test('computeResizeDimensions preserves aspect ratio and avoids upscaling', () => {
  const land = computeResizeDimensions(2048, 1024, 1024);
  assertEqual(land.width, 1024);
  assertEqual(land.height, 512);

  const port = computeResizeDimensions(1200, 2400, 1024);
  assertEqual(port.width, 512);
  assertEqual(port.height, 1024);

  const small = computeResizeDimensions(640, 480, 1024);
  assertEqual(small.width, 640);
  assertEqual(small.height, 480);

  const zero = computeResizeDimensions(0, 100, 1024);
  assertEqual(zero.width, 0);
  assertEqual(zero.height, 0);
});

// 55. M4: LedgerApi.parseReceiptImage blocks Demo mode cleanly
await asyncTest('LedgerApi.parseReceiptImage rejects cleanly when app is in Demo mode', async () => {
  let caught = null;
  try {
    await LedgerApi.parseReceiptImage({ imageBase64: 'ZmFrZQ==', mimeType: 'image/jpeg' });
  } catch (err) {
    caught = err;
  }
  assertTrue(Boolean(caught));
  assertTrue(String(caught.message || '').includes('Live'));
});

// 56. After-tax denominator: rate mode, fixed multi-month mode, 稅務 double-count guard, zero-income edge case
test('computePeriodAnalytics & computeMonthlyStats support after-tax denominator without double-counting 稅務 expenses', () => {
  const normNull = normalizeTaxReserveConfig(null);
  assertEqual(normNull.mode, 'none');
  assertEqual(normNull.value, 0);
  const normCap = normalizeTaxReserveConfig({ mode: 'rate', value: 150 });
  assertEqual(normCap.mode, 'rate');
  assertEqual(normCap.value, 100);
  const normNeg = normalizeTaxReserveConfig({ mode: 'fixed', value: -50 });
  assertEqual(normNeg.mode, 'none');
  assertEqual(normNeg.value, 0);

  const txs = [
    { date: '2026-10-01', type: 'income', category: '收入', merchant: 'Salary', amount_hkd: 40000 },
    { date: '2026-10-05', type: 'investment', category: '投資儲蓄', merchant: 'ETF', amount_hkd: 9000, my_share_hkd: 9000 },
    { date: '2026-10-10', type: 'expense', category: '餐飲', merchant: 'Lunch', amount_hkd: 18000, my_share_hkd: 18000 },
    { date: '2026-11-01', type: 'income', category: '收入', merchant: 'Salary', amount_hkd: 40000 },
    { date: '2026-11-05', type: 'investment', category: '投資儲蓄', merchant: 'ETF', amount_hkd: 9000, my_share_hkd: 9000 },
    { date: '2026-11-12', type: 'expense', category: '稅務', merchant: 'IRD', amount_hkd: 10000, my_share_hkd: 10000 },
    { date: '2026-11-15', type: 'expense', category: '餐飲', merchant: 'Dinner', amount_hkd: 18000, my_share_hkd: 18000 }
  ];

  // Default (none): pre-tax denominator, 稅務 stays in netSavings expense
  const preTax = computeMonthlyStats(txs, [], '2026-11', { mode: 'none', value: 0 });
  assertEqual(preTax.hasTaxReserve, false);
  assertEqual(preTax.afterTaxIncome, 40000);
  assertEqual(preTax.netSavings, 12000);
  assertEqual(preTax.savingsRate, 30);

  // Rate mode (10%): afterTaxIncome = 36000, 稅務 (10000) excluded from savings deduction
  const ratePeriod = computePeriodAnalytics(
    txs,
    [],
    { preset: 'month', startDate: '2026-11-01', endDate: '2026-11-30', months: ['2026-11'], trendMonths: ['2026-11'], label: '2026-11' },
    { mode: 'rate', value: 10 }
  );
  assertEqual(ratePeriod.stats.hasTaxReserve, true);
  assertEqual(ratePeriod.stats.estimatedTax, 4000);
  assertEqual(ratePeriod.stats.afterTaxIncome, 36000);
  assertEqual(ratePeriod.stats.totalExpense, 28000);
  assertEqual(ratePeriod.stats.netSavings, 18000); // 36000 - (28000 - 10000)
  assertEqual(ratePeriod.stats.savingsRate, 50); // 18000 / 36000
  assertEqual(ratePeriod.investRate, 25); // 9000 / 36000

  // Fixed mode (HK$4000/month across 2 active months = HK$8000): afterTaxIncome = 80000 - 8000 = 72000
  const fixed2m = computePeriodAnalytics(
    txs,
    [],
    { preset: 'custom', startDate: '2026-10-01', endDate: '2026-11-30', months: ['2026-10', '2026-11'], trendMonths: ['2026-10', '2026-11'], label: '2026-10 ~ 2026-11' },
    { mode: 'fixed', value: 4000 }
  );
  assertEqual(fixed2m.activeMonths, 2);
  assertEqual(fixed2m.stats.estimatedTax, 8000);
  assertEqual(fixed2m.stats.afterTaxIncome, 72000);
  assertEqual(fixed2m.investRate, 25); // 18000 / 72000

  // Zero-income edge case: no negative afterTaxIncome or NaN
  const zeroInc = computeMonthlyStats(
    [{ date: '2026-12-01', type: 'expense', category: '餐飲', merchant: 'Cafe', amount_hkd: 100, my_share_hkd: 100 }],
    [],
    '2026-12',
    { mode: 'fixed', value: 3000 }
  );
  assertEqual(zeroInc.estimatedTax, 0);
  assertEqual(zeroInc.afterTaxIncome, 0);
  assertEqual(zeroInc.savingsRate, 0);
});

// 57. P4.3: evaluateSimpleMath safe arithmetic parser
test('evaluateSimpleMath evaluates valid expressions, precedence, and rejects invalid/injection inputs', () => {
  assertEqual(evaluateSimpleMath('253/2'), 126.5);
  assertEqual(evaluateSimpleMath('48+17'), 65);
  assertEqual(evaluateSimpleMath('10 + 2 * 5'), 20);
  assertEqual(evaluateSimpleMath('(10 + 2) * 5'), 60);
  assertEqual(evaluateSimpleMath('100÷3'), 33.33);
  assertEqual(evaluateSimpleMath('25×4−10'), 90);
  assertEqual(evaluateSimpleMath('-12.5 + 20'), 7.5);
  assertEqual(evaluateSimpleMath('10/0'), null);
  assertEqual(evaluateSimpleMath(''), null);
  assertEqual(evaluateSimpleMath('alert(1)'), null);
  assertEqual(evaluateSimpleMath('1+2;process.exit()'), null);
  assertEqual(evaluateSimpleMath('1..2+3'), null);
});


// 58. M6.1: automation health stale Gmail, recurring warning, idle Apple Wallet
test('computeAutomationHealth flags stale Gmail/recurring without treating idle Apple Wallet as failure', () => {
  const now = new Date('2026-12-13T12:00:00+08:00');
  const health = computeAutomationHealth({
    now,
    mode: 'live',
    lastGmailSync: '2026-12-13T09:30:00+08:00',
    events: [
      { source: 'recurring', event_type: 'sync_completed', status: 'success', occurred_at: '2026-12-11T20:00:00+08:00' },
      { source: 'apple_wallet', event_type: 'created', status: 'success', occurred_at: '2026-12-01T12:00:00+08:00', tx_id: 'tx_old' },
      { source: 'telegram', event_type: 'failed', status: 'failed', occurred_at: '2026-12-13T11:00:00+08:00', error_code: 'chat not found' },
      { source: 'telegram', event_type: 'created', status: 'success', occurred_at: '2026-12-13T11:30:00+08:00' }
    ],
    transactions: [
      { id: 'tx_review', source: 'payme', status: 'needs_review', timestamp: '2026-12-13T11:00:00+08:00', amount_hkd: 10 },
      { id: 'tx_oct', source: 'octopus', status: 'needs_review', timestamp: '2026-12-01T11:05:00+08:00', amount_hkd: 0 },
      { id: 'tx_deleted', source: 'apple_pay', status: 'needs_review', timestamp: '2026-12-13T11:10:00+08:00', amount_hkd: 99, deleted_at: '2026-12-13T11:20:00+08:00' }
    ]
  });
  const bySource = Object.fromEntries(health.sources.map((source) => [source.source, source]));
  assertEqual(bySource.gmail.status, 'error');
  assertEqual(bySource.recurring.status, 'warning');
  assertEqual(bySource.apple_wallet.status, 'idle');
  assertEqual(bySource.telegram.status, 'healthy');
  assertEqual(bySource.telegram.failed24h, 1);
  assertEqual(health.needsReviewCount, 2);
  assertEqual(health.pendingOctopusCount, 1);
  assertEqual(health.overallStatus, 'error');
});

// 59. M6.1: soft-deleted rows excluded from stats/search helpers/export but exact source_ref still idempotent
test('soft-deleted transactions are excluded from stats/export and fuzzy dedup, while exact source_ref is retained', () => {
  const deleted = {
    id: 'tx_deleted',
    date: '2026-12-10',
    timestamp: '2026-12-10T12:00:00+08:00',
    source: 'email',
    type: 'expense',
    merchant: 'Deleted Cafe',
    category: '餐飲',
    amount_hkd: 100,
    my_share_hkd: 100,
    status: 'needs_review',
    source_ref: 'gmail_deleted_1',
    deleted_at: '2026-12-11T12:00:00+08:00'
  };
  const active = {
    id: 'tx_active',
    date: '2026-12-10',
    timestamp: '2026-12-10T13:00:00+08:00',
    source: 'apple_pay',
    type: 'expense',
    merchant: 'Active Cafe',
    category: '餐飲',
    amount_hkd: 50,
    my_share_hkd: 50,
    status: 'verified'
  };
  assertTrue(isDeletedTransaction(deleted));
  assertEqual(activeTransactions([deleted, active]).length, 1);
  const stats = computeMonthlyStats([deleted, active], [], '2026-12');
  assertEqual(stats.totalExpense, 50);
  assertEqual(stats.needsReviewCount, 0);
  assertEqual(summarizeNetSpend([deleted, active], '2026-12').total, 50);
  const csv = buildCsvContent([deleted, active]);
  assertTrue(csv.includes('Active Cafe'));
  assertTrue(!csv.includes('Deleted Cafe'));

  const exact = findDuplicateTransaction(
    { source: 'email', merchant: 'Deleted Cafe', amount_hkd: 100, timestamp: deleted.timestamp, source_ref: 'gmail_deleted_1' },
    [deleted]
  );
  assertEqual(exact.id, 'tx_deleted');
  const fuzzy = findDuplicateTransaction(
    { source: 'apple_pay', merchant: 'Deleted Cafe', amount_hkd: 100, timestamp: '2026-12-10T12:05:00+08:00' },
    [deleted]
  );
  assertEqual(fuzzy, null);
  assertTrue(isTrashPurgeEligible(deleted, new Date('2027-01-15T12:00:00+08:00'), 30));
  assertTrue(!isTrashPurgeEligible(deleted, new Date('2026-12-20T12:00:00+08:00'), 30));
});

// 60. M6.1: classification metadata defaults and audit diff sanitization
test('formatClassificationMeta and buildAuditDiff preserve unknown legacy data without leaking secrets', () => {
  assertEqual(formatClassificationMeta({}).display, '舊紀錄／未記錄');
  const meta = formatClassificationMeta({
    classification_source: 'gemini',
    classification_confidence: 0.68,
    classification_reason: 'Gemini 信心度 68%'
  });
  assertEqual(meta.label, 'Gemini AI');
  assertEqual(meta.confidence, 0.68);
  assertTrue(meta.display.includes('68%'));

  const diff = buildAuditDiff(
    { category: '其他', status: 'needs_review', api_token: 'secret-old', row_version: 1 },
    { category: '餐飲', status: 'verified', api_token: 'secret-new', row_version: 2 }
  );
  assertEqual(diff.changedFields.join(','), 'category,status');
  assertTrue(!JSON.stringify(diff).includes('secret'));
});

// 61. M6.1: Demo seed contains health warning, needs-action, classification and trash sample
test('buildDemoLedger seeds automation health, classification metadata and one trash item', () => {
  const demo = buildDemoLedger(new Date('2026-12-13T12:00:00+08:00'));
  assertTrue(demo.automationEvents.length >= 7);
  assertEqual(demo.transactions.filter((tx) => tx.deleted_at).length, 1);
  assertTrue(demo.transactions.some((tx) => tx.classification_source === 'gemini'));
  assertTrue(demo.transactions.some((tx) => tx.classification_source === 'merchant_rule'));
  const health = computeAutomationHealth({
    events: demo.automationEvents,
    transactions: demo.transactions,
    lastGmailSync: demo.lastGmailSync,
    now: new Date('2026-12-13T12:00:00+08:00'),
    mode: 'demo'
  });
  const telegram = health.sources.find((source) => source.source === 'telegram');
  assertEqual(telegram.status, 'warning');
  assertTrue(health.needsReviewCount > 0);
});

// 62. M6.1: Demo soft delete, batch delete, Undo, trash restore and audit log
await asyncTest('Demo LedgerApi soft delete and batch delete can be undone and restored from trash', async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  try {
    resetDemoState();
    const initial = await LedgerApi.bootstrap();
    assertTrue(initial.automationHealth);
    assertEqual(initial.trashCount, 1);
    assertTrue(initial.transactions.every((tx) => !tx.deleted_at));

    const target = initial.transactions.find((tx) => tx.type === 'expense' && Number(tx.amount_hkd) > 0);
    const deleted = await LedgerApi.deleteTransaction(target.id);
    assertEqual(deleted.deletedCount, 1);
    assertTrue(Boolean(deleted.undo && deleted.undo.actionGroupId));
    let afterDelete = await LedgerApi.bootstrap();
    assertTrue(!afterDelete.transactions.some((tx) => tx.id === target.id));
    assertEqual(afterDelete.trashCount, 2);

    const reverted = await LedgerApi.revertActionGroup(deleted.undo.actionGroupId);
    assertEqual(reverted.revertedCount, 1);
    afterDelete = await LedgerApi.bootstrap();
    assertTrue(afterDelete.transactions.some((tx) => tx.id === target.id));
    assertEqual(afterDelete.trashCount, 1);

    const batchTargets = afterDelete.transactions
      .filter((tx) => tx.type === 'expense')
      .slice(0, 2)
      .map((tx) => tx.id);
    const batchDeleted = await LedgerApi.batchDeleteTransactions(batchTargets);
    assertEqual(batchDeleted.deletedCount, 2);
    let trash = await LedgerApi.listTrash();
    assertTrue(batchTargets.every((id) => trash.transactions.some((tx) => tx.id === id)));

    const restored = await LedgerApi.restoreTransactions(batchTargets);
    assertEqual(restored.restoredCount, 2);
    trash = await LedgerApi.listTrash();
    assertTrue(batchTargets.every((id) => !trash.transactions.some((tx) => tx.id === id)));

    const audit = await LedgerApi.listAuditLog(20);
    assertTrue(audit.entries.some((entry) => entry.action === 'batch_delete_transactions'));
    assertTrue(audit.entries.some((entry) => entry.action === 'batch_restore_transactions'));
    assertTrue(!JSON.stringify(audit.entries).includes('API_TOKEN'));
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete globalThis.localStorage;
    }
  }
});

// 63. M6.1: Demo verify/category/AA settlement return Undo and revert from audit snapshots
await asyncTest('Demo verify, category change and AA settlement expose audit-backed Undo', async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  try {
    resetDemoState();
    const initial = await LedgerApi.bootstrap();
    const review = initial.transactions.find((tx) => tx.type === 'expense' && tx.status === 'needs_review' && Number(tx.amount_hkd) > 0);
    const verified = await LedgerApi.updateTransaction(review.id, { status: 'verified' }, {
      learnRule: false,
      auditAction: 'verify_transaction'
    });
    assertTrue(Boolean(verified.undo));
    await LedgerApi.revertActionGroup(verified.undo.actionGroupId);
    let current = (await LedgerApi.bootstrap()).transactions.find((tx) => tx.id === review.id);
    assertEqual(current.status, 'needs_review');

    const categorized = await LedgerApi.updateTransaction(review.id, { category: '交通', status: 'verified' }, {
      learnRule: false,
      auditAction: 'categorize_transaction'
    });
    assertEqual(categorized.transaction.classification_source, 'manual');
    await LedgerApi.revertActionGroup(categorized.undo.actionGroupId);
    current = (await LedgerApi.bootstrap()).transactions.find((tx) => tx.id === review.id);
    assertEqual(current.category, review.category);
    assertEqual(current.classification_source, review.classification_source);

    const beforeSettle = await LedgerApi.bootstrap();
    const summary = computeSplitSummary(beforeSettle.transactions);
    const allocations = summary.pendingTransactions.map((tx) => ({
      txId: tx.id,
      amount: computePendingSplitHkd(tx)
    }));
    const incoming = beforeSettle.transactions.find(
      (tx) => tx.type === 'income' && String(tx.merchant || '').includes('Abbie')
    );
    const settled = await LedgerApi.settleSplit({ incomingTxId: incoming.id, allocations });
    assertTrue(Boolean(settled.undo));
    assertEqual(computeSplitSummary((await LedgerApi.bootstrap()).transactions).totalPending, 0);
    await LedgerApi.revertActionGroup(settled.undo.actionGroupId);
    const afterUndo = await LedgerApi.bootstrap();
    assertEqual(computeSplitSummary(afterUndo.transactions).totalPending, summary.totalPending);
    assertEqual(afterUndo.transactions.find((tx) => tx.id === incoming.id).type, 'income');
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete globalThis.localStorage;
    }
  }
});


// 64. M6.5 allocations, AA/refund proportional stats and refund summary
test('category allocations validate and split AA/refund proportionally', () => {
  const tx = { id:'alloc1', type:'expense', date:'2026-12-01', category:'餐飲', amount_hkd:600, recovered_hkd:200, category_allocations_json:JSON.stringify([{category:'餐飲',amount_hkd:420},{category:'日用品',amount_hkd:180}]) };
  assertTrue(normalizeCategoryAllocations(tx.category_allocations_json, 600, '餐飲').valid);
  assertEqual(normalizeCategoryAllocations([{category:'餐飲',amount_hkd:100}], 600, '餐飲').valid, false);
  const parts = categoryContributionBreakdown(tx);
  assertEqual(parts.find((x)=>x.category==='餐飲').amount_hkd, 280);
  assertEqual(parts.find((x)=>x.category==='日用品').amount_hkd, 120);
  const refund = { id:'ref1', type:'refund', date:'2026-12-02', category:'餐飲', amount_hkd:60, refund_of_tx_id:'alloc1', category_allocations_json:JSON.stringify([{category:'餐飲',amount_hkd:42},{category:'日用品',amount_hkd:18}]) };
  const summary = summarizeNetSpend([tx, refund], '2026-12');
  assertEqual(summary.byCategory['餐飲'], 238);
  assertEqual(summary.byCategory['日用品'], 102);
  const refundInfo = refundSummaryForTransaction(tx, [tx, refund]);
  assertEqual(refundInfo.refundedHkd, 60);
  assertEqual(refundInfo.remainingHkd, 540);
});

// 65. M6.5 global filters and totals
test('global filters cover scope account type status amount allocation and AA', () => {
  const accounts=[{id:'card1',name:'HSBC 信用卡',type:'credit_card',aliases:'HSBC'}];
  const rows=[
    {id:'a',type:'expense',date:'2026-11-01',merchant:'Old',category:'餐飲',amount_hkd:500,payment_method:'HSBC 信用卡',status:'verified',split_expected_hkd:100,recovered_hkd:0,category_allocations_json:'[{"category":"餐飲","amount_hkd":300},{"category":"日用品","amount_hkd":200}]'},
    {id:'b',type:'income',date:'2026-12-01',merchant:'Salary',category:'收入',amount_hkd:1000,status:'verified'},
    {id:'c',type:'expense',date:'2026-12-02',merchant:'Deleted',category:'餐飲',amount_hkd:999,deleted_at:'2026-12-03'}
  ];
  assertEqual(filterTransactions(rows,{scope:'all',category:'日用品',accountId:'card1',type:'expense',status:'verified',minAmountHkd:400,aa:'pending'},{yearMonth:'2026-12',accounts}).length,1);
  assertEqual(filterTransactions(rows,{scope:'range',startDate:'2026-12-01',endDate:'2026-12-31'},{yearMonth:'2026-12',accounts}).length,1);
  const totals=summarizeFilteredTransactions(rows);
  assertEqual(totals.count,2); assertEqual(totals.incomeHkd,1000); assertEqual(totals.expenseHkd,500);
});

// 66. M6.2 backup schema, secret exclusion, validation and restore planning
test('backup v2 excludes secrets and restore preview reports conflicts', () => {
  const data={transactions:[{id:'t1',type:'expense',date:'2026-12-01',category:'未知分類',amount_hkd:10,api_token:'secret'}],merchantRules:[],budgets:[],recurring:[],accounts:[],categories:[{id:'餐飲'}],statements:[],savedViews:[{id:'v1',name:'View'}],settings:{notifications:{enabled:true,botToken:'secret',chatId:'123'},pinHash:'secret',defaultTripTag:'東京'}};
  const backup=buildBackupPayload(data,{exportedAt:'2026-12-13T00:00:00+08:00'});
  assertEqual(backup.schemaVersion,2);
  assertTrue(!JSON.stringify(backup).includes('secret'));
  assertTrue(validateBackupPayload(backup).valid);
  const tampered=JSON.parse(JSON.stringify(backup)); tampered.data.transactions[0].amount_hkd=11;
  assertEqual(validateBackupPayload(tampered).valid,false);
  const plan=planRestore({transactions:[{id:'t1',type:'expense',date:'2026-12-01',category:'餐飲',amount_hkd:9}],categories:[{id:'餐飲'}],accounts:[]},backup,'merge');
  assertTrue(plan.counts.conflict>=1);
  assertTrue(plan.unknownCategories.includes('未知分類'));
});

// 67. M6.2 CSV parsing/mapping/import duplicates
test('CSV import parses quotes, detects Auto Ledger headers and dedupes', () => {
  const csv='日期,商戶,帳單總額(HKD),分類,交易ID,分類分配\n2026-12-01,"Shop, A",600,餐飲,csv1,"餐飲:420;日用品:180"\n2026-12-01,"Shop, A",600,餐飲,csv1,"餐飲:420;日用品:180"\nbad,Bad,10,餐飲,csv2,';
  const parsed=parseCsvText(csv);
  const mapping=detectCsvMapping(parsed.headers);
  assertEqual(mapping.date,'日期'); assertEqual(mapping.amount,'帳單總額(HKD)');
  const plan=planCsvImport(parsed.records,mapping,[],{});
  assertEqual(plan.createCount,1); assertEqual(plan.duplicateCount,1); assertEqual(plan.invalidCount,1);
  assertEqual(plan.rows.find((r)=>r.action==='create').transaction.status,'needs_review');
  assertTrue(plan.rows.find((r)=>r.action==='create').transaction.category_allocations_json.includes('日用品'));
  const existingPlan=planCsvImport(parsed.records,mapping,[{id:'csv1',type:'expense',date:'2026-12-01',merchant:'Shop, A',amount_hkd:600}],{});
  assertEqual(existingPlan.createCount,0);
});

// 68. M6.3 cash flow, recurring income, no double count, leap/day31/no budget/no history
test('cash flow forecast is budget-first and avoids recurring/card double counting', () => {
  const forecast=computeCashFlowForecast({
    referenceDate:'2026-12-13', yearMonth:'2026-12',
    transactions:[
      {id:'salary',type:'income',date:'2026-12-06',merchant:'公司出糧',category:'收入',amount_hkd:36500,status:'verified'},
      {id:'rent',type:'expense',date:'2026-12-01',merchant:'租金',category:'居住',amount_hkd:10000,status:'verified'},
      {id:'cardpay',type:'transfer',date:'2026-12-10',merchant:'信用卡還款',category:'內部轉帳',amount_hkd:8000,status:'verified'}
    ],
    budgets:[{category:'餐飲',monthly_limit_hkd:6000},{category:'居住',monthly_limit_hkd:10000}],
    recurring:[
      {id:'inc',name:'公司出糧',type:'income',category:'收入',day_of_month:6,amount:36500,currency:'HKD',active:true},
      {id:'rent',name:'租金',type:'expense',category:'居住',day_of_month:1,amount:10000,currency:'HKD',active:true},
      {id:'sub',name:'訂閱',type:'expense',category:'訂閱服務',day_of_month:20,amount:100,currency:'HKD',active:true}
    ],
    accounts:[], statements:[], taxReserve:{mode:'none',value:0}
  });
  assertEqual(forecast.expectedIncomeRemainingHkd,0);
  assertEqual(forecast.remainingRecurringExpenseHkd,100);
  assertEqual(forecast.safeToSpendBasis,'budget');
  assertTrue(forecast.timeline.some((e)=>e.kind==='recurring_expense'));
  const leap=computeCashFlowForecast({referenceDate:'2028-02-28',yearMonth:'2028-02',transactions:[],budgets:[],recurring:[{id:'d31',name:'月尾',type:'expense',category:'其他',day_of_month:31,amount:100,currency:'HKD',active:true}],accounts:[],statements:[]});
  assertTrue(leap.timeline.some((e)=>e.date==='2028-02-29'));
  assertEqual(leap.safeToSpendBasis,'income_target');
  assertTrue(leap.confidenceScore<70);
  const pace=computeBudgetPace([{id:'x',type:'expense',date:'2026-12-01',category:'餐飲',amount_hkd:3000}], [{category:'餐飲',monthly_limit_hkd:6000}], '2026-12-13');
  assertEqual(pace[0].spentHkd,3000);
});

// 69. M6.4 statements and month close
test('statement reconciliation uses gross/refund/adjustment not AA net', () => {
  const accounts=[{id:'card1',name:'HSBC 信用卡',type:'credit_card',statement_day:15,due_day:5,aliases:'HSBC',active:true}];
  const txs=[
    {id:'s1',type:'expense',date:'2026-11-20',merchant:'Shop',category:'購物',amount_hkd:1000,recovered_hkd:400,payment_method:'HSBC 信用卡',status:'verified'},
    {id:'s2',type:'refund',date:'2026-11-21',merchant:'Shop',category:'購物',amount_hkd:100,payment_method:'HSBC 信用卡',status:'verified'},
    {id:'s3',type:'expense',date:'2026-11-22',merchant:'對帳調整',category:'其他',amount_hkd:20,note:'[對帳調整] 年費',payment_method:'HSBC 信用卡',status:'verified'}
  ];
  const cycles=generateStatementCycles(accounts,[{id:'stmt1',account_id:'card1',cycle_start_date:'2026-11-16',cycle_end_date:'2026-12-15',statement_date:'2026-12-15',due_date:'2027-01-05',statement_total_hkd:920,status:'open'}],txs,'2026-12-16');
  const stmt=cycles.find((x)=>x.id==='stmt1');
  assertEqual(stmt.recorded_total_hkd,920);
  assertEqual(stmt.personal_net_hkd,520);
  assertEqual(stmt.status,'reconciled');
  const summary=computeStatementSummary({...stmt,statement_total_hkd:1000},txs,accounts,'2026-12-16');
  assertEqual(summary.difference_hkd,80);
  assertTrue(summary.difference_checklist.length>0);
  const close=computeMonthCloseChecklist({transactions:txs,accounts,statements:[{id:'stmt1',account_id:'card1',cycle_start_date:'2026-11-16',cycle_end_date:'2026-12-15',statement_date:'2026-12-15',due_date:'2027-01-05',statement_total_hkd:920,status:'open'}],recurring:[],budgets:[],yearMonth:'2026-11',referenceDate:'2026-12-16',lastBackupAt:'2026-12-15T00:00:00+08:00',manualChecks:{pending_aa:true,budget_reviewed:true}});
  assertTrue(close.items.find((x)=>x.id==='backup_recent').done);
  assertTrue(close.items.find((x)=>x.id==='pending_aa').done);
});

// 70. M6.2-6.5 Demo backup/import/merge/refund/statement parity
await asyncTest('Demo backup restore import merge refund and statements work end to end', async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:{ getItem:(k)=>mem.has(k)?mem.get(k):null, setItem:(k,v)=>mem.set(k,String(v)), removeItem:(k)=>mem.delete(k) } });
  try {
    resetDemoState();
    const boot=await LedgerApi.bootstrap();
    assertTrue(boot.statements.length>0);
    assertTrue(boot.savedViews.length>0);
    const backupRes=await LedgerApi.exportBackup({includeTrash:true});
    assertEqual(backupRes.backup.schemaVersion,2);
    assertTrue(backupRes.backup.data.transactions.some((tx)=>tx.deleted_at));
    const preview=await LedgerApi.previewRestore(backupRes.backup,'merge');
    assertTrue(preview.preview.counts.same>0);
    const csv='日期,商戶,帳單總額(HKD),分類\n2026-12-12,Import Shop,123,餐飲';
    const parsed=parseCsvText(csv);
    const payload={headers:parsed.headers,records:parsed.records,mapping:detectCsvMapping(parsed.headers)};
    const importPreview=await LedgerApi.previewImport(payload);
    assertEqual(importPreview.preview.createCount,1);
    const imported=await LedgerApi.applyImport(payload);
    assertEqual(imported.createdCount,1);
    await LedgerApi.revertActionGroup(imported.undo.actionGroupId);
    assertTrue(!(await LedgerApi.bootstrap()).transactions.some((tx)=>tx.merchant==='Import Shop'));
    const expenses=(await LedgerApi.bootstrap()).transactions.filter((tx)=>tx.type==='expense'&&Number(tx.amount_hkd)>0).slice(0,2);
    const merged=await LedgerApi.mergeTransactions(expenses[0].id,expenses[1].id,{confirmAmountMismatch:true});
    assertTrue(!(await LedgerApi.bootstrap()).transactions.some((tx)=>tx.id===expenses[1].id));
    const unmerged=await LedgerApi.unmergeTransaction(expenses[1].id);
    assertTrue((await LedgerApi.bootstrap()).transactions.some((tx)=>tx.id===expenses[1].id));
    const refund=(await LedgerApi.bootstrap()).transactions.find((tx)=>tx.type==='refund');
    const original=(await LedgerApi.bootstrap()).transactions.find((tx)=>tx.type==='expense'&&Number(tx.amount_hkd)>=Number(refund.amount_hkd));
    await LedgerApi.linkRefund(refund.id,original.id);
    assertEqual((await LedgerApi.bootstrap()).transactions.find((tx)=>tx.id===refund.id).refund_of_tx_id,original.id);
    await LedgerApi.linkRefund(refund.id,'');
    const statements=await LedgerApi.listStatements('2026-12-13');
    assertTrue(statements.statements.length>0);
    const saved=await LedgerApi.saveStatement({...statements.statements[0],statement_total_hkd:statements.statements[0].recorded_total_hkd});
    assertTrue(Boolean(saved.statement.id));
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis,'localStorage',prevDescriptor); else delete globalThis.localStorage;
  }
});


// 71. Recurring duplicate prevention: last_run reset, changed ID/name, manual equivalent, deleted exact ref
test('recurring occurrence detection survives last_run reset and definition changes', () => {
  const rec = { id:'rec_netflix_new', name:'Netflix 標準方案', day_of_month:1, amount:108, currency:'HKD', category:'訂閱服務', type:'expense', payment_method:'HSBC 信用卡', active:true, last_run_ym:'' };
  const existingRecurring = [{ id:'tx_old', date:'2026-12-01', timestamp:'2026-12-01T08:00:00+08:00', source:'recurring', type:'expense', merchant:'Netflix', category:'訂閱服務', amount_orig:108, currency:'HKD', amount_hkd:108, payment_method:'HSBC 信用卡', source_ref:'recurring_rec_netflix_old_2026-12' }];
  assertTrue(isRecurringOccurrenceLogged(rec,'2026-12',existingRecurring));
  assertEqual(planRecurringDailyRun([rec],existingRecurring,'2026-12-13').actions[0].action,'skip_existing');
  assertEqual(planRecurringDailyRun([rec],existingRecurring,'2026-12-13').actions[0].repairLastRunYm,'2026-12');

  const manual = [{ id:'tx_manual', date:'2026-12-02', source:'manual', type:'expense', merchant:'NETFLIX.COM', merchant_raw:'Netflix', category:'訂閱服務', amount_orig:108, currency:'HKD', amount_hkd:108, payment_method:'HSBC 信用卡' }];
  assertEqual(findRecurringOccurrenceTransaction(rec,'2026-12',manual).reason,'manual_or_bank_equivalent');

  const deletedExact = [{ ...existingRecurring[0], source_ref:recurringOccurrenceRef(rec,'2026-12'), deleted_at:'2026-12-13T09:00:00+08:00' }];
  const deletedFound = findRecurringOccurrenceTransaction(rec,'2026-12',deletedExact);
  assertTrue(deletedFound.exact && deletedFound.deleted);
  assertEqual(planRecurringDailyRun([rec],deletedExact,'2026-12-13').createCount,0);
});

// 72. Recurring duplicate prevention: distinct same-amount subscriptions are not suppressed
test('recurring occurrence detection does not suppress distinct same-amount subscriptions', () => {
  const rec = { id:'rec_spotify', name:'Spotify', day_of_month:1, amount:108, currency:'HKD', category:'訂閱服務', type:'expense', payment_method:'HSBC 信用卡', active:true, last_run_ym:'' };
  const other = [{ id:'tx_netflix', date:'2026-12-01', source:'email', type:'expense', merchant:'Netflix', category:'訂閱服務', amount_orig:108, currency:'HKD', amount_hkd:108, payment_method:'HSBC 信用卡' }];
  assertEqual(findRecurringOccurrenceTransaction(rec,'2026-12',other),null);
  assertEqual(planRecurringDailyRun([rec],other,'2026-12-13').createCount,1);
});

// 73. Recurring save merge preserves stable ID and never regresses last_run_ym
test('mergeRecurringDefinitions preserves stable ID and latest last_run_ym', () => {
  const current = [{ id:'rec_stable', name:'Netflix', day_of_month:1, amount:108, currency:'HKD', category:'訂閱服務', type:'expense', payment_method:'HSBC 信用卡', active:true, last_run_ym:'2026-12' }];
  const staleChangedId = [{ id:'rec_changed', name:'Netflix 標準方案', day_of_month:1, amount:108, currency:'HKD', category:'訂閱服務', type:'expense', payment_method:'HSBC 信用卡', active:true, last_run_ym:'' }];
  const merged = mergeRecurringDefinitions(current,staleChangedId);
  assertEqual(merged[0].id,'rec_stable');
  assertEqual(merged[0].last_run_ym,'2026-12');
  const older = mergeRecurringDefinitions(current,[{ ...current[0], last_run_ym:'2026-11' }]);
  assertEqual(older[0].last_run_ym,'2026-12');
});

// 74. Recurring catch-up uses scheduled date, clamps day 31, duplicate definitions and income forecast-only
test('planRecurringDailyRun uses scheduled occurrence date and prevents duplicate definitions', () => {
  const rec = { id:'rec_rent', name:'家用', day_of_month:1, amount:4500, currency:'HKD', category:'居住水電', type:'expense', payment_method:'Cash', active:true, last_run_ym:'2026-11' };
  const duplicate = { ...rec, id:'rec_rent_copy', last_run_ym:'' };
  const income = { id:'rec_salary', name:'薪金', day_of_month:1, amount:30000, currency:'HKD', category:'收入', type:'income', payment_method:'HSBC FPS', active:true, last_run_ym:'' };
  const plan = planRecurringDailyRun([rec,duplicate,income],[],'2026-12-13');
  assertEqual(plan.createCount,1);
  assertEqual(plan.actions[0].occurrenceDate,'2026-12-01');
  assertEqual(plan.actions[0].timestamp,'2026-12-01T08:00:00+08:00');
  assertEqual(plan.actions[1].action,'skip_duplicate_definition');
  assertEqual(plan.actions[2].action,'skip_income_forecast_only');
  assertEqual(recurringOccurrenceDate({day_of_month:31},'2026-02'),'2026-02-28');
  assertEqual(recurringOccurrenceDate({day_of_month:31},'2028-02'),'2028-02-29');
  const repeated = planRecurringDailyRun([{ ...rec, last_run_ym:'' }],[{ id:'tx_created', date:'2026-12-01', source:'recurring', type:'expense', merchant:'家用', category:'居住水電', amount_orig:4500, currency:'HKD', amount_hkd:4500, payment_method:'Cash', source_ref:recurringOccurrenceRef(rec,'2026-12'), client_mutation_id:recurringOccurrenceRef(rec,'2026-12') }],'2026-12-13');
  assertEqual(repeated.createCount,0);
});


// 75. One-time 2026-12-13 duplicate recurring cleanup keeps originals only
test('planDuplicateRecurringCleanup keeps Dec 1 original and deletes Dec 13 recurring duplicate', () => {
  const rec = { id:'rec_netflix', name:'Netflix 標準方案', day_of_month:1, amount:108, currency:'HKD', category:'訂閱服務', type:'expense', payment_method:'HSBC 信用卡', active:true, last_run_ym:'2026-11' };
  const original = { id:'tx_original', date:'2026-12-01', timestamp:'2026-12-01T08:00:00+08:00', created_at:'2026-12-01T08:00:00+08:00', source:'recurring', type:'expense', merchant:'Netflix', category:'訂閱服務', amount_orig:108, currency:'HKD', amount_hkd:108, payment_method:'HSBC 信用卡', source_ref:'recurring_rec_old_2026-12' };
  const duplicate = { ...original, id:'tx_duplicate', date:'2026-12-13', timestamp:'2026-12-13T08:00:00+08:00', created_at:'2026-12-13T08:00:00+08:00', merchant:'Netflix 標準方案', source_ref:recurringOccurrenceRef(rec,'2026-12'), client_mutation_id:recurringOccurrenceRef(rec,'2026-12') };
  const plan = planDuplicateRecurringCleanup([rec],[original,duplicate]);
  assertEqual(plan.count,1);
  assertEqual(plan.deleteIds[0],'tx_duplicate');
  assertEqual(plan.kept[0].id,'tx_original');
  assertEqual(plan.repairRecurringIds[0],'rec_netflix');
  const afterSoftDelete = [original,{ ...duplicate, deleted_at:'2026-12-13T12:30:00+08:00', deleted_by:'system' }];
  assertEqual(planDuplicateRecurringCleanup([rec],afterSoftDelete).count,0);
});

test('planDuplicateRecurringCleanup handles same-day duplicates and manual/bank originals', () => {
  const rec = { id:'rec_rent', name:'家用', day_of_month:13, amount:4500, currency:'HKD', category:'居住水電', type:'expense', payment_method:'Cash', active:true };
  const first = { id:'tx_first', date:'2026-12-13', timestamp:'2026-12-13T08:00:00+08:00', created_at:'2026-12-13T08:00:00+08:00', source:'recurring', type:'expense', merchant:'家用', category:'居住水電', amount_orig:4500, currency:'HKD', amount_hkd:4500, payment_method:'Cash', source_ref:recurringOccurrenceRef(rec,'2026-12') };
  const second = { ...first, id:'tx_second', timestamp:'2026-12-13T08:05:00+08:00', created_at:'2026-12-13T08:05:00+08:00' };
  const sameDay = planDuplicateRecurringCleanup([rec],[second,first]);
  assertEqual(sameDay.count,1);
  assertEqual(sameDay.kept[0].id,'tx_first');
  assertEqual(sameDay.deleteIds[0],'tx_second');

  const manualRec = { ...rec, id:'rec_house', day_of_month:1 };
  const manualOriginal = { ...first, id:'tx_manual', date:'2026-12-01', timestamp:'2026-12-01T09:00:00+08:00', created_at:'2026-12-01T09:00:00+08:00', source:'manual', source_ref:'' };
  const recurringDuplicate = { ...first, id:'tx_rec_dup', source_ref:recurringOccurrenceRef(manualRec,'2026-12') };
  const manualPlan = planDuplicateRecurringCleanup([manualRec],[manualOriginal,recurringDuplicate]);
  assertEqual(manualPlan.count,1);
  assertEqual(manualPlan.kept[0].id,'tx_manual');
  assertEqual(manualPlan.deleteIds[0],'tx_rec_dup');
});

test('planDuplicateRecurringCleanup leaves distinct, ambiguous, income and no-original rows untouched', () => {
  const netflix = { id:'rec_netflix', name:'Netflix', day_of_month:1, amount:108, currency:'HKD', category:'訂閱服務', type:'expense', payment_method:'HSBC 信用卡', active:true };
  const spotify = { id:'rec_spotify', name:'Spotify', day_of_month:1, amount:108, currency:'HKD', category:'訂閱服務', type:'expense', payment_method:'HSBC 信用卡', active:true };
  const netflixOriginal = { id:'tx_netflix', date:'2026-12-01', timestamp:'2026-12-01T08:00:00+08:00', created_at:'2026-12-01T08:00:00+08:00', source:'recurring', type:'expense', merchant:'Netflix', category:'訂閱服務', amount_orig:108, currency:'HKD', amount_hkd:108, payment_method:'HSBC 信用卡' };
  const spotifyDec13 = { ...netflixOriginal, id:'tx_spotify', date:'2026-12-13', timestamp:'2026-12-13T08:00:00+08:00', created_at:'2026-12-13T08:00:00+08:00', merchant:'Spotify' };
  assertEqual(planDuplicateRecurringCleanup([netflix,spotify],[netflixOriginal,spotifyDec13]).count,0);

  const onlyDuplicate = { ...netflixOriginal, id:'tx_only', date:'2026-12-13', timestamp:'2026-12-13T08:00:00+08:00', created_at:'2026-12-13T08:00:00+08:00' };
  assertEqual(planDuplicateRecurringCleanup([netflix],[onlyDuplicate]).count,0);
  const deletedOriginal = { ...netflixOriginal, deleted_at:'2026-12-13T07:00:00+08:00' };
  assertEqual(planDuplicateRecurringCleanup([netflix],[deletedOriginal,onlyDuplicate]).count,0);

  const income = { id:'rec_salary', name:'薪金', day_of_month:1, amount:30000, currency:'HKD', category:'收入', type:'income', payment_method:'HSBC FPS', active:true };
  const incomeRows = [
    { id:'tx_income_1', date:'2026-12-01', source:'recurring', type:'income', merchant:'薪金', category:'收入', amount_orig:30000, currency:'HKD', amount_hkd:30000, payment_method:'HSBC FPS' },
    { id:'tx_income_2', date:'2026-12-13', timestamp:'2026-12-13T08:00:00+08:00', created_at:'2026-12-13T08:00:00+08:00', source:'recurring', type:'income', merchant:'薪金', category:'收入', amount_orig:30000, currency:'HKD', amount_hkd:30000, payment_method:'HSBC FPS' }
  ];
  assertEqual(planDuplicateRecurringCleanup([income],incomeRows).count,0);
});



// 78. Merchant habit insights: category allocation, AA net, refund and exclusions
test('computeMerchantInsights filters category allocations and uses personal net', () => {
  const period = { startDate:'2026-12-01', endDate:'2026-12-31', months:['2026-12'], label:'2026-12' };
  const txs = [
    { id:'a1', date:'2026-12-02', type:'expense', merchant:'Sushi House', category:'餐飲', amount_hkd:600, recovered_hkd:200, payment_method:'HSBC 信用卡', category_allocations_json:JSON.stringify([{category:'餐飲',amount_hkd:420},{category:'日用品',amount_hkd:180}]) },
    { id:'a2', date:'2026-12-09', type:'expense', merchant:'sushi house', category:'餐飲', amount_hkd:100, payment_method:'PayMe' },
    { id:'a3', date:'2026-12-10', type:'refund', merchant:'SUSHI HOUSE', category:'餐飲', amount_hkd:30, payment_method:'HSBC 信用卡' },
    { id:'a4', date:'2026-12-11', type:'expense', merchant:'Deleted Cafe', category:'餐飲', amount_hkd:999, deleted_at:'2026-12-12T00:00:00+08:00' },
    { id:'a5', date:'2026-12-11', type:'transfer', merchant:'Sushi House', category:'內部轉帳', amount_hkd:500 },
    { id:'a6', date:'2026-12-11', type:'income', merchant:'Sushi House', category:'收入', amount_hkd:500 },
    { id:'a7', date:'2026-12-11', type:'investment', merchant:'Sushi House', category:'投資儲蓄', amount_hkd:500 }
  ];
  const result = computeMerchantInsights(txs, period, { category:'餐飲', sortBy:'count' });
  assertEqual(result.summary.count,2);
  assertEqual(result.summary.merchantCount,1);
  assertEqual(result.summary.totalNet,350);
  assertEqual(result.summary.grossTotal,520);
  assertEqual(result.summary.recoveredTotal,140);
  assertEqual(result.summary.refundTotal,30);
  const merchant = result.merchants[0];
  assertEqual(merchant.merchant,'Sushi House');
  assertEqual(merchant.count,2);
  assertEqual(merchant.totalNet,350);
  assertEqual(merchant.averageNet,175);
  assertEqual(merchant.sharePct,100);
  assertEqual(merchant.frequencyPerMonth,2);
  assertEqual(merchant.activeDays,2);
  assertEqual(merchant.categoryBreakdown[0].category,'餐飲');
  assertEqual(merchant.recentTransactions[0].type,'refund');
});

// 79. Merchant habit insights: deterministic sorting and habit summary
test('computeMerchantInsights sorts by count, total and average with tie-breakers', () => {
  const period = { startDate:'2026-10-01', endDate:'2026-12-31', months:['2026-10','2026-11','2026-12'] };
  const txs = [
    { id:'b1', date:'2026-10-01', type:'expense', merchant:'Beta', category:'餐飲', amount_hkd:100 },
    { id:'b2', date:'2026-11-01', type:'expense', merchant:'Beta', category:'餐飲', amount_hkd:100 },
    { id:'b3', date:'2026-12-01', type:'expense', merchant:'Beta', category:'餐飲', amount_hkd:100 },
    { id:'a1', date:'2026-12-02', type:'expense', merchant:'Alpha', category:'餐飲', amount_hkd:500 },
    { id:'g1', date:'2026-12-03', type:'expense', merchant:'Gamma', category:'餐飲', amount_hkd:150 },
    { id:'g2', date:'2026-12-04', type:'expense', merchant:'Gamma', category:'餐飲', amount_hkd:150 }
  ];
  const byCount = computeMerchantInsights(txs, period, { category:'餐飲', sortBy:'count' });
  assertEqual(byCount.merchants.map((m)=>m.merchant).join(','),'Beta,Gamma,Alpha');
  assertEqual(byCount.summary.topByCount.merchant,'Beta');
  assertEqual(byCount.summary.topByTotal.merchant,'Alpha');
  assertEqual(byCount.summary.repeatVisitSharePct,83.3);
  assertEqual(byCount.merchants[0].frequencyPerMonth,1);
  assertEqual(byCount.merchants[0].monthlySeries.length,3);
  const byTotal = computeMerchantInsights(txs, period, { category:'餐飲', sortBy:'total' });
  assertEqual(byTotal.merchants.map((m)=>m.merchant).join(','),'Alpha,Beta,Gamma');
  const byAverage = computeMerchantInsights(txs, period, { category:'餐飲', sortBy:'average' });
  assertEqual(byAverage.merchants.map((m)=>m.merchant).join(','),'Alpha,Gamma,Beta');
});

// 80. Merchant habit insights: previous equivalent period, custom dates and zero amount
test('computeMerchantInsights compares previous equivalent period and handles pending zero amount', () => {
  const period = { startDate:'2024-02-01', endDate:'2024-02-29', months:['2024-02'] };
  const txs = [
    { id:'p1', date:'2024-01-15', type:'expense', merchant:'Cafe', category:'餐飲', amount_hkd:100 },
    { id:'c1', date:'2024-02-03', type:'expense', merchant:'Cafe', category:'餐飲', amount_hkd:120 },
    { id:'c2', date:'2024-02-04', type:'expense', merchant:'Cafe', category:'餐飲', amount_hkd:80 },
    { id:'z1', date:'2024-02-05', type:'expense', merchant:'港鐵 MTR', category:'交通', amount_hkd:0, source:'octopus', status:'needs_review' }
  ];
  const result = computeMerchantInsights(txs, period, { category:'all', sortBy:'count' });
  assertEqual(result.period.durationDays,29);
  assertEqual(result.period.previousStartDate,'2024-01-03');
  assertEqual(result.period.previousEndDate,'2024-01-31');
  assertEqual(result.summary.previousTotal,100);
  assertEqual(result.summary.deltaTotal,100);
  assertEqual(result.summary.deltaCount,2);
  const cafe = result.merchants.find((m)=>m.merchant==='Cafe');
  assertEqual(cafe.previousCount,1);
  assertEqual(cafe.deltaCount,1);
  assertEqual(cafe.deltaTotal,100);
  assertEqual(cafe.deltaTotalPct,100);
  const mtr = result.merchants.find((m)=>m.merchant==='港鐵 MTR');
  assertEqual(mtr.count,1);
  assertEqual(mtr.averageNet,0);
  assertTrue(Number.isFinite(mtr.sharePct));
});

// 81. Merchant habit insights: empty result is safe
test('computeMerchantInsights returns safe empty summary', () => {
  const result = computeMerchantInsights([], { startDate:'2026-12-01', endDate:'2026-12-31', months:['2026-12'] }, { category:'餐飲' });
  assertEqual(result.merchants.length,0);
  assertEqual(result.summary.totalNet,0);
  assertEqual(result.summary.count,0);
  assertEqual(result.summary.averageNet,0);
  assertEqual(result.summary.topByCount,null);
  assertEqual(result.summary.top3ConcentrationPct,0);
  assertEqual(result.summary.repeatVisitSharePct,0);
});



// 82. Octopus MTR entry tap: journey-in-progress balance is not a fare
test('Octopus journey-in-progress wallet notifications are skipped', () => {
  assertEqual(parseWalletNotification('八達通', '旅程中', 'HK$92.4'), null);
  assertEqual(parseWalletNotification('Octopus', '旅程中', '餘額 HK$92.4'), null);
  assertEqual(parseWalletNotification('Octopus', 'Journey in progress', 'Balance HK$92.40'), null);
  assertEqual(parseWalletNotification('Apple Wallet 八達通', '已入閘', 'HK$92.40'), null);
  assertTrue(isOctopusJourneyInProgressText('旅程進行中'));
  assertTrue(isOctopusJourneyInProgressText('Tap in at Central'));
  assertEqual(isOctopusJourneyInProgressText('Journey Cafe'), false);
  assertEqual(isOctopusJourneyInProgressText('旅程咖啡'), false);
});

test('structured Octopus journey-in-progress payload is skipped, exit fare still parses', () => {
  assertEqual(parseStructuredShortcutPayload({
    merchant: '旅程中', amount: 92.4, card: 'Apple Wallet 八達通', source: 'octopus'
  }), null);
  assertEqual(parseStructuredShortcutPayload({
    merchant: '港鐵 MTR', amount: 0, card: 'Apple Wallet 八達通', note: 'Journey in progress'
  }), null);

  const exitFare = parseWalletNotification('八達通', '港鐵 MTR', 'HK$14.8\n餘額 HK$77.6');
  assertEqual(exitFare.amount_orig, 14.8);
  assertEqual(exitFare.merchant, '港鐵 MTR');
  assertEqual(exitFare.category_hint, '交通');

  const structuredFare = parseStructuredShortcutPayload({
    merchant: '港鐵 MTR', amount: 14.8, card: 'Apple Wallet 八達通', source: 'octopus'
  });
  assertEqual(structuredFare.amount_orig, 14.8);
  assertEqual(structuredFare.merchant, '港鐵 MTR');
});

test('normal Octopus purchase and top-up still parse after journey guard', () => {
  const purchase = parseWalletNotification('Octopus', '7-Eleven', 'HK$25.00 Purchase\nYour new balance is HK$67.40.');
  assertEqual(purchase.amount_orig, 25);
  assertEqual(purchase.merchant, '7-Eleven');
  assertEqual(purchase.type, 'expense');

  const topUp = parseWalletNotification('八達通', '自動增值', 'HK$250.00\n餘額 HK$342.40');
  assertEqual(topUp.amount_orig, 250);
  assertEqual(topUp.merchant, '八達通增值');
  assertEqual(topUp.type, 'transfer');
});

test('planOctopusJourneyEntryCleanup selects only the exact 2026-12-16 incident row', () => {
  const incident = {
    id:'tx_incident', date:'2026-12-16', type:'expense', source:'octopus',
    merchant:'旅程中', merchant_raw:'八達通\n旅程中\nHK$92.4',
    amount_orig:92.4, currency:'HKD', amount_hkd:92.4,
    payment_method:'Apple Wallet 八達通'
  };
  const rows = [
    incident,
    { ...incident, id:'tx_exit', merchant:'港鐵 MTR', merchant_raw:'港鐵 MTR', amount_orig:14.8, amount_hkd:14.8 },
    { ...incident, id:'tx_diff_amount', amount_orig:90, amount_hkd:90 },
    { ...incident, id:'tx_diff_date', date:'2026-12-15' },
    { ...incident, id:'tx_manual_cash', source:'manual', payment_method:'Cash' },
    { ...incident, id:'tx_deleted', deleted_at:'2026-12-16T12:00:00+08:00', deleted_by:'user' },
    { ...incident, id:'tx_transfer', type:'transfer' }
  ];
  const plan = planOctopusJourneyEntryCleanup(rows);
  assertEqual(plan.count,1);
  assertEqual(plan.deleteIds[0],'tx_incident');
  assertEqual(planOctopusJourneyEntryCleanup([
    { ...incident, deleted_at:'2026-12-16T18:00:00+08:00', deleted_by:'system' }
  ]).count,0);
});


test('Octopus exit railway fare uses HK$5.90, not Chinese new balance HK$86.50', () => {
  const exact = parseWalletNotification('Octopus', '鐵路：HK$5.90', '你的新餘額為 HK$86.50。');
  assertEqual(exact.source, 'octopus');
  assertEqual(exact.type, 'expense');
  assertEqual(exact.amount_orig, 5.9);
  assertEqual(exact.currency, 'HKD');
  assertEqual(exact.merchant, '港鐵 MTR');
  assertEqual(exact.category_hint, '交通');
  assertEqual(exact.payment_method, 'Apple Wallet 八達通');

  assertEqual(parseWalletNotification('Octopus', '旅程中', '你的新餘額為 HK$92.40。'), null);
  assertEqual(stripBalanceSuffix('你的新餘額為 HK$86.50。'), '');
  assertEqual(stripBalanceSuffix('鐵路：HK$5.90'), '鐵路：HK$5.90');
  assertEqual(stripBalanceSuffix('剩餘餘額係 HK$86.50'), '');
  assertEqual(stripBalanceSuffix('目前餘額：HK$86.50'), '');
  assertEqual(stripBalanceSuffix('餘額為 HK$86.50。'), '');
  assertEqual(stripBalanceSuffix('餘值是 HK$86.50'), '');
  assertEqual(stripBalanceSuffix('Your new balance is HK$86.50.'), '');
  assertEqual(stripBalanceSuffix('Remaining balance: HK$86.50'), '');

  const balanceFirst = parseWalletNotification('Octopus', '鐵路：HK$5.90', '你的新餘額為 HK$86.50。');
  assertEqual(balanceFirst.amount_orig, 5.9);
});

test('Octopus purchase and top-up ignore Chinese new balance amount', () => {
  const purchase = parseWalletNotification('Octopus', '7-Eleven HK$34.50', '你的新餘額為 HK$120.00。');
  assertEqual(purchase.amount_orig, 34.5);
  assertEqual(purchase.merchant, '7-Eleven');
  assertEqual(purchase.type, 'expense');

  const topUp = parseWalletNotification('Octopus', '自動增值 HK$250.00', '你的新餘額為 HK$336.50。');
  assertEqual(topUp.amount_orig, 250);
  assertEqual(topUp.merchant, '八達通增值');
  assertEqual(topUp.type, 'transfer');
});

test('planOctopusExitBalanceCorrection selects only exact HK$86.50 railway incident', () => {
  const incident = {
    id:'tx_exit_balance', date:'2026-12-16', type:'expense', source:'octopus',
    merchant:'鐵路：HK$5.90',
    merchant_raw:'Octopus\n鐵路：HK$5.90\n你的新餘額為 HK$86.50。',
    amount_orig:86.5, currency:'HKD', amount_hkd:86.5, recovered_hkd:0, my_share_hkd:86.5,
    payment_method:'Apple Wallet 八達通', category:'其他', status:'auto'
  };
  const rows = [
    incident,
    { ...incident, id:'tx_correct', amount_orig:5.9, amount_hkd:5.9, my_share_hkd:5.9, merchant:'港鐵 MTR' },
    { ...incident, id:'tx_other_amount', amount_orig:80, amount_hkd:80 },
    { ...incident, id:'tx_other_date', date:'2026-12-15' },
    { ...incident, id:'tx_other_merchant', merchant:'7-Eleven', merchant_raw:'7-Eleven' },
    { ...incident, id:'tx_manual_cash', source:'manual', payment_method:'Cash' },
    { ...incident, id:'tx_deleted', deleted_at:'2026-12-16T19:30:00+08:00', deleted_by:'user' },
    { ...incident, id:'tx_transfer', type:'transfer' }
  ];
  const plan = planOctopusExitBalanceCorrection(rows);
  assertEqual(plan.count,1);
  assertEqual(plan.updateIds[0],'tx_exit_balance');
  assertEqual(plan.corrections[0].updates.amount_orig,5.9);
  assertEqual(plan.corrections[0].updates.amount_hkd,5.9);
  assertEqual(plan.corrections[0].updates.my_share_hkd,5.9);
  assertEqual(plan.corrections[0].updates.merchant,'港鐵 MTR');
  assertEqual(plan.corrections[0].updates.category,'交通');
  assertEqual(planOctopusExitBalanceCorrection([
    { ...incident, amount_orig:5.9, amount_hkd:5.9, merchant:'港鐵 MTR', category:'交通' }
  ]).count,0);
});


test('Octopus access-control wallet notifications are skipped regardless of amount', () => {
  assertEqual(parseWalletNotification('Octopus', '已讀取卡', 'HK$3.50'), null);
  assertEqual(parseWalletNotification('Octopus', '已讀取卡', '你的新餘額為 HK$3.50。'), null);
  assertEqual(parseWalletNotification('八達通', '屋苑門禁：已讀取卡', 'HK$80.00'), null);
  assertEqual(parseWalletNotification('Octopus', 'Access granted', 'HK$3.50'), null);
  assertEqual(parseWalletNotification('Octopus', 'Card read', 'Balance HK$80.00'), null);
  assertTrue(isOctopusAccessTapText('拍卡成功'));
  assertTrue(isOctopusAccessTapText('門禁記錄'));
  assertTrue(isOctopusAccessTapText('Tap successful'));
  assertTrue(isOctopusNonTransactionStateText('旅程中'));
  assertTrue(isOctopusNonTransactionStateText('已讀取卡'));
});

test('structured Octopus access tap is skipped, real merchants and normal charges still parse', () => {
  assertEqual(parseStructuredShortcutPayload({
    merchant: '已讀取卡', amount: 3.5, card: 'Apple Wallet 八達通'
  }), null);
  assertEqual(parseStructuredShortcutPayload({
    merchant: 'Octopus', amount: 0, card: 'Apple Wallet 八達通', note: 'Access granted'
  }), null);
  assertEqual(isOctopusAccessTapText('Cardio Cafe'), false);
  assertEqual(isOctopusAccessTapText('Accessorize'), false);
  assertEqual(isOctopusAccessTapText('門禁用品店'), false);

  const cafe = parseWalletNotification('Octopus', 'Cardio Cafe HK$48.00', '你的新餘額為 HK$32.00。');
  assertEqual(cafe.amount_orig, 48);
  assertEqual(cafe.merchant, 'Cardio Cafe');

  const fare = parseWalletNotification('Octopus', '鐵路：HK$5.90', '你的新餘額為 HK$86.50。');
  assertEqual(fare.amount_orig, 5.9);
  assertEqual(fare.merchant, '港鐵 MTR');
  assertEqual(fare.category_hint, '交通');

  const purchase = parseWalletNotification('Octopus', '7-Eleven HK$34.50', '你的新餘額為 HK$120.00。');
  assertEqual(purchase.amount_orig, 34.5);
  assertEqual(purchase.merchant, '7-Eleven');

  const topUp = parseWalletNotification('Octopus', '自動增值 HK$250.00', '你的新餘額為 HK$336.50。');
  assertEqual(topUp.amount_orig, 250);
  assertEqual(topUp.type, 'transfer');
  assertEqual(parseWalletNotification('Octopus', '旅程中', '你的新餘額為 HK$92.40。'), null);
});

test('planOctopusAccessTapCleanup selects only exact 2026-12-17 HK$3.50 access row', () => {
  const incident = {
    id:'tx_access', date:'2026-12-17', type:'expense', source:'octopus',
    merchant:'已讀取卡', merchant_raw:'Octopus\n已讀取卡\nHK$3.50',
    amount_orig:3.5, currency:'HKD', amount_hkd:3.5,
    payment_method:'Apple Wallet 八達通'
  };
  const rows = [
    incident,
    { ...incident, id:'tx_purchase', merchant:'7-Eleven', merchant_raw:'7-Eleven' },
    { ...incident, id:'tx_fare', merchant:'港鐵 MTR', merchant_raw:'鐵路：HK$5.90', amount_orig:5.9, amount_hkd:5.9 },
    { ...incident, id:'tx_diff_amount', amount_orig:80, amount_hkd:80 },
    { ...incident, id:'tx_diff_date', date:'2026-12-16' },
    { ...incident, id:'tx_manual_octopus', source:'manual' },
    { ...incident, id:'tx_manual_cash', source:'manual', payment_method:'Cash' },
    { ...incident, id:'tx_deleted', deleted_at:'2026-12-17T19:00:00+08:00', deleted_by:'user' },
    { ...incident, id:'tx_transfer', type:'transfer' }
  ];
  const plan = planOctopusAccessTapCleanup(rows);
  assertEqual(plan.count,1);
  assertEqual(plan.deleteIds[0],'tx_access');
  assertEqual(planOctopusAccessTapCleanup([
    { ...incident, deleted_at:'2026-12-17T19:30:00+08:00', deleted_by:'system' }
  ]).count,0);
});

test('cached Live bootstrap normalizes defaults, zeroes cleanup counts and rejects corrupt/non-Live cache', () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  try {
    const normalized = normalizeCachedLiveBootstrapData({
      transactions: [{ id:'tx_cached', date:'2026-12-17', timestamp:'2026-12-17T12:00:00.000Z', merchant:'Cached Shop', amount_hkd:12 }],
      recurringDuplicateCleanup: { count: 9 },
      octopusAccessTapCleanup: { count: 9 }
    });
    assertEqual(normalized.mode, 'live');
    assertEqual(normalized.cachedStartup, true);
    assertEqual(normalized.offlineFallback, false);
    assertEqual(normalized.transactions[0].merchant, 'Cached Shop');
    assertTrue(normalized.accounts.length > 0);
    assertTrue(normalized.categories.length > 0);
    assertEqual(normalized.recurringDuplicateCleanup.count, 0);
    assertEqual(normalized.octopusAccessTapCleanup.count, 0);
  assertEqual(normalized.paymeChineseReprocess.count, 0);
    assertEqual(normalizeCachedLiveBootstrapData(null), null);
    assertEqual(normalizeCachedLiveBootstrapData([]), null);
    assertEqual(normalizeCachedLiveBootstrapData({ transactions: 'bad' }), null);

    mem.set('auto_ledger_live_cache_v1', JSON.stringify({ transactions: [] }));
    mem.set('auto_ledger_config_v1', JSON.stringify({ mode:'demo', gasUrl:'https://example.invalid' }));
    assertEqual(getCachedLiveBootstrap(), null);

    mem.set('auto_ledger_config_v1', JSON.stringify({ mode:'live', gasUrl:'https://example.invalid' }));
    mem.set('auto_ledger_live_cache_v1', '{corrupt');
    assertEqual(getCachedLiveBootstrap(), null);

    mem.set('auto_ledger_live_cache_v1', JSON.stringify({ transactions: [] }));
    assertEqual(getCachedLiveBootstrap().mode, 'live');
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    else delete globalThis.localStorage;
  }
});

import { evaluateSimpleMath } from '../assets/js/shared-core.js';

test('computeStatementSummary avoids cross-card double-counting and puts negative adjustment into adjustmentHkd', () => {
  const accounts = [
    { id: 'card_vs', name: 'HSBC Visa Signature', type: 'credit_card', aliases: 'visa signature', statement_day: 15, due_day: 5, active: true },
    { id: 'card_red', name: 'HSBC Red', type: 'credit_card', aliases: 'hsbc red', statement_day: 15, due_day: 5, active: true }
  ];
  const redStmt = { id: 's_red', account_id: 'card_red', cycle_start_date: '2026-11-16', cycle_end_date: '2026-12-15', statement_total_hkd: 260 };
  const txs = [
    { id: 't_vs', type: 'expense', source: 'email', date: '2026-11-20', payment_method: 'Visa Signature', amount_hkd: 500, status: 'verified' },
    { id: 't_red', type: 'expense', source: 'email', date: '2026-11-21', payment_method: 'HSBC Red', amount_hkd: 300, status: 'verified' },
    { id: 't_adj', type: 'refund', source: 'statement_adjustment', date: '2026-11-22', payment_method: 'HSBC Red', amount_hkd: 40, note: '[對帳調整] 減免年費', status: 'verified' }
  ];
  const summary = computeStatementSummary(redStmt, txs, accounts, '2026-12-16');
  assertEqual(summary.grossExpenseHkd, 300);
  assertEqual(summary.refundHkd, 0);
  assertEqual(summary.adjustmentHkd, -40);
  assertEqual(summary.recordedTotalHkd, 260);
  assertEqual(summary.status, 'reconciled');
});

test('computeCashFlowForecast excludes unbudgeted recurring from budgetHeadroom and counts future same-month logged expense & recurring_ ref', () => {
  const budgets = [{ category: '餐飲', monthly_limit_hkd: 2000, alert_threshold_pct: 80 }];
  const recurring = [
    { id: 'r_food', name: 'Meal Plan', day_of_month: 20, amount: 200, currency: 'HKD', category: '餐飲', type: 'expense', active: true },
    { id: 'r_rent', name: 'Rent', day_of_month: 25, amount: 5000, currency: 'HKD', category: '居住水電', type: 'expense', active: true }
  ];
  const txs = [
    { id: 't1', type: 'expense', source: 'manual', source_ref: 'recurring_r_pre_2026-12', date: '2026-12-05', category: '餐飲', amount_hkd: 300, status: 'verified' },
    { id: 't2', type: 'expense', source: 'manual', date: '2026-12-22', category: '購物', amount_hkd: 100, status: 'verified' }
  ];
  const forecast = computeCashFlowForecast({
    transactions: txs,
    budgets,
    recurring,
    referenceDate: '2026-12-10'
  });
  assertEqual(forecast.budgetHeadroomHkd, 1500);
  assertEqual(forecast.safeToSpendTotalHkd, 1500);
  assertTrue(forecast.projectedMonthEndExpenseHkd >= 5600, 'projected expense includes future logged 100 and all remaining recurring');
});

test('computeMonthCloseChecklist evaluates past yearMonth budgets at month end rather than referenceDate month', () => {
  const txs = [
    { id: 'nov_1', type: 'expense', date: '2026-11-20', category: '餐飲', amount_hkd: 1200, status: 'verified' },
    { id: 'dec_1', type: 'expense', date: '2026-12-02', category: '餐飲', amount_hkd: 50, status: 'verified' }
  ];
  const budgets = [{ category: '餐飲', monthly_limit_hkd: 1000, alert_threshold_pct: 80 }];
  const close = computeMonthCloseChecklist({
    yearMonth: '2026-11',
    referenceDate: '2026-12-16',
    transactions: txs,
    budgets,
    accounts: [],
    statements: [],
    recurring: []
  });
  const budgetItem = close.items.find((it) => it.id === 'budget_reviewed');
  assertEqual(budgetItem.count, 1);
  assertEqual(budgetItem.done, false);
});

test('computeTripRollups uses multi-category allocations, generateLocalInsights ignores deleted & 100% AA, computeMerchantInsights caps sharePct', () => {
  const tripTxs = [
    {
      id: 'tr_1',
      type: 'expense',
      date: '2026-12-05',
      merchant: 'Hotel Dinner',
      category: '旅行',
      amount_hkd: 500,
      tags: 'Tokyo2026',
      category_allocations_json: JSON.stringify([
        { category: '餐飲', amount_hkd: 300 },
        { category: '交通', amount_hkd: 200 }
      ]),
      status: 'verified'
    }
  ];
  const trips = computeTripRollups(tripTxs);
  assertEqual(trips[0].categoryBreakdown.find((c) => c.category === '餐飲').amount, 300);
  assertEqual(trips[0].categoryBreakdown.find((c) => c.category === '交通').amount, 200);

  const insightTxs = [
    { id: 'i_del', type: 'expense', date: '2026-12-10', merchant: 'Deleted Watch', category: '購物', amount_hkd: 99999, deleted_at: '2026-12-11T00:00:00+08:00' },
    { id: 'i_aa', type: 'expense', date: '2026-12-11', merchant: 'Group Ticket', category: '娛樂社交', amount_hkd: 8000, recovered_hkd: 8000, my_share_hkd: 0 },
    { id: 'i_own', type: 'expense', date: '2026-12-12', merchant: 'Own Meal', category: '餐飲', amount_hkd: 1200, my_share_hkd: 1200 }
  ];
  const stats = computeMonthlyStats(insightTxs, [], '2026-12');
  const insights = generateLocalInsights(stats, null, insightTxs, []);
  assertTrue(insights.some((line) => line.includes('Own Meal') && line.includes('1,200')));
  assertTrue(!insights.some((line) => line.includes('Group Ticket') || line.includes('Deleted Watch')));

  const merchantInsights = computeMerchantInsights([
    { id: 'm1', type: 'expense', date: '2026-12-01', merchant: 'Store A', category: '餐飲', amount_hkd: 100, status: 'verified' },
    { id: 'm2', type: 'refund', date: '2026-12-02', merchant: 'Store B', category: '購物', amount_hkd: 40, status: 'verified' }
  ], { preset: 'month', startDate: '2026-12-01', endDate: '2026-12-31' }, { referenceDate: '2026-12-17' });
  const storeA = merchantInsights.merchants.find((m) => m.merchant === 'Store A');
  const storeB = merchantInsights.merchants.find((m) => m.merchant === 'Store B');
  assertEqual(storeA.sharePct, 100);
  assertEqual(storeB.sharePct, 0);
});

await asyncTest('Demo LedgerApi.saveRecurring and applyRestore run cleanly without ReferenceError', async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  try {
    resetDemoState();
    const savedRec = await LedgerApi.saveRecurring([
      { id: 'rec_phase1', name: 'Phase 1 Gym', day_of_month: 5, amount: 299, currency: 'HKD', category: '其他', type: 'expense', payment_method: 'HSBC Red', active: true }
    ]);
    assertTrue(savedRec.some((r) => r.id === 'rec_phase1'));
    const exported = await LedgerApi.exportBackup({ includeTrash: true });
    const restored = await LedgerApi.applyRestore(exported.backup, { mode: 'merge' });
    assertEqual(restored.ok, true);
    assertTrue(restored.completed.some((entry) => entry.startsWith('recurring:')));
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    else delete globalThis.localStorage;
  }
});

await asyncTest('Demo LedgerApi.settleSplit enforces remaining incoming balance and records clamped appliedAmount', async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  try {
    resetDemoState();
    const e1 = await LedgerApi.addTransaction({ type: 'expense', date: '2026-12-10', merchant: 'Split Dinner 1', category: '餐飲', amount_orig: 100, currency: 'HKD', split_expected_hkd: 100, recovered_hkd: 0 });
    const e2 = await LedgerApi.addTransaction({ type: 'expense', date: '2026-12-11', merchant: 'Split Dinner 2', category: '餐飲', amount_orig: 100, currency: 'HKD', split_expected_hkd: 100, recovered_hkd: 90 });
    const inc = await LedgerApi.addTransaction({ type: 'income', date: '2026-12-12', merchant: 'Friend PayMe', amount_orig: 100, currency: 'HKD', source: 'payme' });

    await LedgerApi.settleSplit({ incomingTxId: inc.id, allocations: [{ txId: e1.id, amount: 60 }] });
    let overErr = null;
    try {
      await LedgerApi.settleSplit({ incomingTxId: inc.id, allocations: [{ txId: e1.id, amount: 50 }] });
    } catch (err) {
      overErr = err;
    }
    assertTrue(Boolean(overErr && String(overErr.message).includes('剩餘可用金額')));

    const second = await LedgerApi.settleSplit({ incomingTxId: inc.id, allocations: [{ txId: e2.id, amount: 30 }] });
    assertEqual(second.updatedTransactions.find((tx) => tx.id === e2.id).recovered_hkd, 100);
    const incLinks = parseLinkedAllocations(second.incomingTransaction.linked_tx_id);
    assertEqual(incLinks.find((link) => link.txId === e2.id).amount, 10);
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    else delete globalThis.localStorage;
  }
});

test('setRuntimeCategories sanitizes invalid color and ignores arbitrary SVG icon strings', () => {
  try {
    setRuntimeCategories([
      {
        id: '餐飲',
        label: '餐飲',
        color: 'javascript:alert(1)',
        icon_key: '<script>bad</script>',
        icon: '<img src=x onerror=alert(1)>'
      }
    ]);
    const meta = getCategoryMeta('餐飲');
    assertEqual(meta.color, '#94A3B8');
    assertEqual(meta.icon_key, 'dots');
    assertTrue(!String(meta.icon).includes('<img') && !String(meta.icon).includes('onerror'));
  } finally {
    setRuntimeCategories(DEFAULT_CATEGORIES);
  }
});

await asyncTest('LedgerApi.flushOutbox returns synced matching flushed in Demo and Live fetch modes', async () => {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: true }
  });
  try {
    resetDemoState();
    const demoFlush = await LedgerApi.flushOutbox();
    assertEqual(demoFlush.synced, 0);
    assertEqual(demoFlush.flushed, 0);

    mem.set('auto_ledger_config_v1', JSON.stringify({ mode: 'live', gasUrl: 'https://script.google.com/macros/s/test/exec', apiToken: 'tok' }));
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      value: async () => { throw new TypeError('Failed to fetch'); }
    });
    const offlineCreated = await LedgerApi.addTransaction({ type: 'expense', date: '2026-12-17', merchant: 'Offline Cafe', category: '餐飲', amount_orig: 45, currency: 'HKD' });
    assertTrue(String(offlineCreated.id).startsWith('offline_'));
    await LedgerApi.updateTransaction(offlineCreated.id, { merchant: 'Offline Cafe Edited' });

    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      value: async () => ({
        ok: true,
        json: async () => ({
          ok: true,
          transaction: { id: 'tx_srv_1', date: '2026-12-17', timestamp: '2026-12-17T12:00:00+08:00', merchant: 'Offline Cafe Edited', amount_hkd: 45 }
        })
      })
    });
    const liveFlush = await LedgerApi.flushOutbox();
    assertEqual(liveFlush.synced, 1);
    assertEqual(liveFlush.flushed, 1);
    assertEqual(liveFlush.outbox.length, 0);
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
    if (prevFetch) Object.defineProperty(globalThis, 'fetch', prevFetch);
    else delete globalThis.fetch;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
  }
});

test('Phase 2: detectRecurringCandidates finds repeating monthly charges and skips daily or already-configured items', () => {
  const txs = [
    { id: 'c1', type: 'expense', source: 'email', date: '2026-10-04', merchant: 'OpenAI ChatGPT Plus', category: '訂閱服務', amount_orig: 20, currency: 'USD', amount_hkd: 155.6, payment_method: 'HSBC 信用卡' },
    { id: 'c2', type: 'expense', source: 'email', date: '2026-11-05', merchant: 'OpenAI ChatGPT Plus', category: '訂閱服務', amount_orig: 20, currency: 'USD', amount_hkd: 155.6, payment_method: 'HSBC 信用卡' },
    { id: 'c3', type: 'expense', source: 'email', date: '2026-12-03', merchant: 'OpenAI ChatGPT Plus', category: '訂閱服務', amount_orig: 20, currency: 'USD', amount_hkd: 155.6, payment_method: 'HSBC 信用卡' },
    // Already covered by recurring
    { id: 'n1', type: 'expense', source: 'email', date: '2026-11-12', merchant: 'Netflix', category: '訂閱服務', amount_orig: 88, currency: 'HKD', amount_hkd: 88, payment_method: 'HSBC 信用卡' },
    { id: 'n2', type: 'expense', source: 'email', date: '2026-12-12', merchant: 'Netflix', category: '訂閱服務', amount_orig: 88, currency: 'HKD', amount_hkd: 88, payment_method: 'HSBC 信用卡' },
    // Frequent daily merchant (>2/month)
    { id: 'd1', type: 'expense', source: 'octopus', date: '2026-11-01', merchant: '港鐵 MTR', category: '交通', amount_orig: 14, currency: 'HKD', amount_hkd: 14 },
    { id: 'd2', type: 'expense', source: 'octopus', date: '2026-11-02', merchant: '港鐵 MTR', category: '交通', amount_orig: 14, currency: 'HKD', amount_hkd: 14 },
    { id: 'd3', type: 'expense', source: 'octopus', date: '2026-11-03', merchant: '港鐵 MTR', category: '交通', amount_orig: 14, currency: 'HKD', amount_hkd: 14 },
    { id: 'd4', type: 'expense', source: 'octopus', date: '2026-12-01', merchant: '港鐵 MTR', category: '交通', amount_orig: 14, currency: 'HKD', amount_hkd: 14 },
    { id: 'd5', type: 'expense', source: 'octopus', date: '2026-12-02', merchant: '港鐵 MTR', category: '交通', amount_orig: 14, currency: 'HKD', amount_hkd: 14 },
    { id: 'd6', type: 'expense', source: 'octopus', date: '2026-12-03', merchant: '港鐵 MTR', category: '交通', amount_orig: 14, currency: 'HKD', amount_hkd: 14 }
  ];
  const recurring = [{ id: 'rec_netflix', name: 'Netflix 標準方案', day_of_month: 12, amount: 88, currency: 'HKD', type: 'expense' }];
  const found = detectRecurringCandidates(txs, recurring);
  assertEqual(found.length, 1);
  assertEqual(found[0].merchant, 'OpenAI ChatGPT Plus');
  assertEqual(found[0].monthsCount, 3);
  assertEqual(found[0].day_of_month, 4);
});

test('Phase 2: detectSubscriptionPriceChanges flags >= 5% and >= HK$5 increases and ignores small noise', () => {
  const txs = [
    { id: 's1', type: 'expense', source: 'email', date: '2026-11-06', merchant: 'Spotify Premium', category: '訂閱服務', amount_orig: 68, currency: 'HKD', amount_hkd: 68 },
    { id: 's2', type: 'expense', source: 'email', date: '2026-12-06', merchant: 'Spotify Premium', category: '訂閱服務', amount_orig: 78, currency: 'HKD', amount_hkd: 78 },
    // Small HK$2 noise should be ignored
    { id: 'i1', type: 'expense', source: 'email', date: '2026-11-15', merchant: 'iCloud+', category: '訂閱服務', amount_orig: 23, currency: 'HKD', amount_hkd: 23 },
    { id: 'i2', type: 'expense', source: 'email', date: '2026-12-15', merchant: 'iCloud+', category: '訂閱服務', amount_orig: 25, currency: 'HKD', amount_hkd: 25 }
  ];
  const alerts = detectSubscriptionPriceChanges(txs, []);
  assertEqual(alerts.length, 1);
  assertEqual(alerts[0].merchant, 'Spotify Premium');
  assertEqual(alerts[0].deltaHkd, 10);
});

test('Phase 2: findUnconfiguredCardPaymentMethods detects unmatched cards even with email source', () => {
  const accounts = [
    { id: 'acc_hsbc', name: 'HSBC 信用卡', aliases: 'HSBC 信用卡,HSBC Red', active: true },
    { id: 'acc_cash', name: '現金', type: 'cash', aliases: '現金,Cash', active: true }
  ];
  const txs = [
    { id: 'p1', type: 'expense', source: 'email', payment_method: 'Apple Pay (Citi Cash Back)', amount_hkd: 250, date: '2026-12-05' },
    { id: 'p2', type: 'expense', source: 'apple_pay', payment_method: 'Apple Pay (Citi Cash Back)', amount_hkd: 180, date: '2026-12-10' },
    { id: 'p3', type: 'expense', source: 'email', payment_method: 'HSBC 信用卡', amount_hkd: 500, date: '2026-12-11' },
    { id: 'p4', type: 'expense', source: 'manual', payment_method: '現金', amount_hkd: 40, date: '2026-12-12' },
    { id: 'p5', type: 'expense', source: 'octopus', payment_method: 'Apple Wallet 八達通', amount_hkd: 20, date: '2026-12-12' }
  ];
  const unconfigured = findUnconfiguredCardPaymentMethods(txs, accounts);
  assertEqual(unconfigured.length, 1);
  assertEqual(unconfigured[0].paymentMethod, 'Apple Pay (Citi Cash Back)');
  assertEqual(unconfigured[0].suggestedName, 'Citi Cash Back');
  assertTrue(unconfigured[0].suggestedAliases.includes('Apple Pay (Citi Cash Back)'));
});

test('Phase 2: computeNetWorthSeries and Backup v2 handle NetWorthSnapshots and backward compatibility', () => {
  const series = computeNetWorthSeries([
    { id: '1', ym: '2026-11', date: '2026-11-28', account_name: 'Cash', kind: 'cash', balance_hkd: 100000 },
    { id: '2', ym: '2026-11', date: '2026-11-28', account_name: 'Card', kind: 'debt', balance_hkd: 5000 },
    { id: '3', ym: '2026-12', date: '2026-12-17', account_name: 'Cash', kind: 'cash', balance_hkd: 110000 },
    { id: '4', ym: '2026-12', date: '2026-12-17', account_name: 'ETF', kind: 'investment', balance_hkd: 50000 },
    { id: '5', ym: '2026-12', date: '2026-12-17', account_name: 'Card', kind: 'debt', balance_hkd: 4000 }
  ]);
  assertEqual(series.months.length, 2);
  assertEqual(series.latest.netWorth, 156000);
  assertEqual(series.momDeltaHkd, 61000);

  // Older v2 backup without netWorthSnapshots must remain valid
  const legacyV2 = buildBackupPayload({ transactions: [], accounts: [], categories: [] }, { exportedAt: '2026-12-01T00:00:00+08:00' });
  delete legacyV2.data.netWorthSnapshots;
  legacyV2.checksum = '';
  const v = validateBackupPayload(legacyV2);
  assertTrue(v.valid);
  assertEqual(v.counts.netWorthSnapshots, 0);
});

await asyncTest('Phase 2: Demo LedgerApi.saveNetWorthSnapshot replaces target month and preserves other months', async () => {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  try {
    resetDemoState();
    const initial = await LedgerApi.bootstrap();
    assertTrue(Array.isArray(initial.netWorthSnapshots) && initial.netWorthSnapshots.length >= 4);
    const res = await LedgerApi.saveNetWorthSnapshot({
      ym: '2026-12',
      date: '2026-12-17',
      entries: [
        { account_name: 'HSBC 儲蓄', kind: 'cash', balance_hkd: 200000 },
        { account_name: '信用卡', kind: 'debt', balance_hkd: 10000 }
      ]
    });
    assertTrue(res.ok);
    const decRows = res.netWorthSnapshots.filter((x) => x.ym === '2026-12');
    assertEqual(decRows.length, 2);
    const series = computeNetWorthSeries(res.netWorthSnapshots);
    const decMonth = series.months.find((m) => m.ym === '2026-12');
    assertEqual(decMonth.netWorth, 190000);
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
  }
});

test('Balance Sheet: 6 kinds, legacy debt mapping, multi-currency conversion, and Sheet ID extraction', () => {
  assertEqual(BALANCE_SHEET_GROUPS.length, 6);
  assertEqual(normalizeBalanceSheetKind('debt'), 'loan');
  assertEqual(normalizeBalanceSheetKind('credit_card'), 'credit_card');
  assertEqual(normalizeBalanceSheetKind('fixed'), 'fixed');
  assertEqual(normalizeBalanceSheetKind('receivable'), 'receivable');
  assertEqual(normalizeBalanceSheetKind('unknown_x'), 'cash');
  assertTrue(isLiabilityKind('debt'));
  assertTrue(isLiabilityKind('credit_card'));
  assertTrue(isLiabilityKind('loan'));
  assertEqual(isLiabilityKind('fixed'), false);

  assertEqual(
    extractGoogleSheetId('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'
  );
  assertEqual(extractGoogleSheetId('1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'), '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');
  assertEqual(extractGoogleSheetId('https://example.com/not-a-sheet'), '');

  const series = computeNetWorthSeries([
    { id: '1', ym: '2026-12', date: '2026-12-17', account_name: 'USD 定存', kind: 'cash', currency: 'USD', amount_orig: 1000, fx_rate: 7.8 },
    { id: '2', ym: '2026-12', date: '2026-12-17', account_name: 'MPF', kind: 'fixed', currency: 'HKD', balance_hkd: 50000 },
    { id: '3', ym: '2026-12', date: '2026-12-17', account_name: 'Card', kind: 'credit_card', currency: 'HKD', balance_hkd: 4000 },
    { id: '4', ym: '2026-12', date: '2026-12-17', account_name: 'Loan', kind: 'debt', currency: 'HKD', balance_hkd: 10000 }
  ]);
  assertEqual(series.latest.cash, 7800);
  assertEqual(series.latest.fixed, 50000);
  assertEqual(series.latest.credit_card, 4000);
  assertEqual(series.latest.loan, 10000);
  assertEqual(series.latest.totalAssets, 57800);
  assertEqual(series.latest.totalDebt, 14000);
  assertEqual(series.latest.netWorth, 43800);
});

test('IBKR Sheet Parser: extracts active ETFs, excludes 0-share rows, parses cash, FX, and monthly NAV', () => {
  const baselineRows = [
    ['項目名稱', '基準數值', '幣別'],
    ['參考匯率 (USD/HKD)', 7.8, '匯率']
  ];
  const dashboardRows = [
    ['總資產淨值 NAV (USD)', '', '', '總資產淨值 NAV (HKD)', '', '', '持倉總市值 (USD)', '', '', '累計淨投入本金 (USD)'],
    [25500, '', '', 198900, '', '', 25000, '', '', 24000],
    ['推算 USD 現金結餘', '', '', '推算 HKD 現金結餘', '', '', '總未實現盈虧 (USD)', '', '', '總未實現回報率 (%)'],
    [400, '', '', 780, '', '', 1500, '', '', 0.0625],
    ['代碼', '交易所/類型', '期初股數', '累計買入股數', '累計賣出股數', '當前持有股數', '手動現價 (USD)', '參考現價 (USD)', '當前市值 (USD)', '實際佔比 (%)'],
    ['SGOV', 'US ETF', 0, 150, 0, 150, 100, 100, 15000, 0.6],
    ['SPYL', 'LSEETF', 0, 500, 0, 500, 20, 20, 10000, 0.4],
    ['MCHI', 'US ETF', 0, 100, 100, 0, 50, 50, 0, 0],
    ['合計 / 總體狀態', '3 檔標的', 0, 750, 100, 650, '-', '-', 25000, 1]
  ];
  const monthlyRows = [
    ['月份', '累計淨投入本金 (USD)', '月底資產淨值 NAV (USD)'],
    ['2026-10', 20000, 20400],
    ['2026-11', 24000, 25100]
  ];
  const parsed = parseIbkrSheetData(dashboardRows, monthlyRows, baselineRows, '2026-12-17T10:00:00+08:00');
  assertEqual(parsed.usdToHkd, 7.8);
  assertEqual(parsed.navUsd, 25500);
  assertEqual(parsed.navHkd, 198900);
  assertEqual(parsed.holdingsValueHkd, 195000);
  assertEqual(parsed.cashUsd, 400);
  assertEqual(parsed.cashHkd, 780);
  assertEqual(parsed.unrealizedPnlUsd, 1500);
  assertEqual(parsed.unrealizedReturnPct, 6.25);
  assertEqual(parsed.holdings.length, 2);
  assertEqual(parsed.holdings[0].symbol, 'SGOV');
  assertEqual(parsed.holdings[0].weightPct, 60);
  assertEqual(parsed.holdings[1].symbol, 'SPYL');
  assertEqual(parsed.monthlyNav.length, 2);
  assertEqual(parsed.monthlyNav[1].ym, '2026-11');
  assertEqual(parsed.monthlyNav[1].navHkd, 195780);
});

test('computeBalanceSheet: merges IBKR, target allocation drift, AA/statement toggles, and >8 items collapse', () => {
  const snapshots = [
    { id: 's1', ym: '2026-12', date: '2026-12-17', account_name: '現金A', kind: 'cash', balance_hkd: 40000 },
    { id: 's2', ym: '2026-12', date: '2026-12-17', account_name: '現金B', kind: 'cash', balance_hkd: 10000 },
    { id: 's3', ym: '2026-12', date: '2026-12-17', account_name: '現金C', kind: 'cash', balance_hkd: 5000 },
    { id: 's4', ym: '2026-12', date: '2026-12-17', account_name: '現金D', kind: 'cash', balance_hkd: 4000 },
    { id: 's5', ym: '2026-12', date: '2026-12-17', account_name: '現金E', kind: 'cash', balance_hkd: 3000 },
    { id: 's6', ym: '2026-12', date: '2026-12-17', account_name: '現金F', kind: 'cash', balance_hkd: 2000 },
    { id: 's7', ym: '2026-12', date: '2026-12-17', account_name: 'MPF', kind: 'fixed', balance_hkd: 36000 },
    { id: 's8', ym: '2026-12', date: '2026-12-17', account_name: 'IBKR 舊紀錄', kind: 'investment', balance_hkd: 1000 },
    { id: 's9', ym: '2026-12', date: '2026-12-17', account_name: '分期', kind: 'loan', balance_hkd: 20000 }
  ];
  const ibkrPortfolio = {
    usdToHkd: 7.8,
    navUsd: 13000,
    navHkd: 101400,
    holdingsValueUsd: 12000,
    holdingsValueHkd: 93600,
    cashUsd: 1000,
    cashUsdHkd: 7800,
    cashHkd: 0,
    totalCashHkd: 7800,
    holdings: [
      { symbol: 'SGOV', exchange: 'US ETF', shares: 100, priceUsd: 100, marketValueUsd: 10000, marketValueHkd: 78000, weightPct: 83.3 },
      { symbol: 'VGSH', exchange: 'US ETF', shares: 35, priceUsd: 57.14, marketValueUsd: 2000, marketValueHkd: 15600, weightPct: 16.7 }
    ],
    monthlyNav: [{ ym: '2026-11', netContributionUsd: 12000, navUsd: 12500, navHkd: 97500 }]
  };
  const transactions = [
    { id: 'tx_aa', date: '2026-12-10', type: 'expense', amount_hkd: 1000, recovered_hkd: 200, split_expected_hkd: 700, split_with: 'Alex', payment_method: 'HSBC 信用卡' }
  ];
  const accounts = [
    { id: 'acc_hsbc', name: 'HSBC 信用卡', type: 'credit_card', aliases: 'HSBC 信用卡', statement_day: 15, due_day: 5, active: true }
  ];

  const bsOff = computeBalanceSheet({
    snapshots,
    ibkrPortfolio,
    transactions,
    accounts,
    statements: [],
    referenceDate: '2026-12-17',
    config: { includeIbkrPortfolio: true, includePendingAA: false, includeUnpaidStatements: false, targetAllocation: { cash: 40, investment: 45, fixed: 15, receivable: 0 } }
  });
  assertTrue(bsOff.hasPotentialIbkrOverlap);
  assertEqual(bsOff.pendingAaPreviewHkd, 500);
  assertEqual(bsOff.unpaidStatementsPreviewHkd, 1000);
  assertEqual(bsOff.totalAssetsHkd, 202400);
  assertEqual(bsOff.totalLiabilitiesHkd, 20000);
  assertEqual(bsOff.netWorthHkd, 182400);
  assertEqual(bsOff.allocationByItem.length, 8);
  assertTrue(bsOff.allocationByItem[7].label.indexOf('其他資產') === 0);

  const bsOn = computeBalanceSheet({
    snapshots,
    ibkrPortfolio,
    transactions,
    accounts,
    statements: [],
    referenceDate: '2026-12-17',
    config: { includeIbkrPortfolio: true, includePendingAA: true, includeUnpaidStatements: true, targetAllocation: { cash: 40, investment: 45, fixed: 15, receivable: 0 } }
  });
  assertEqual(bsOn.totalAssetsHkd, 202900);
  assertEqual(bsOn.totalLiabilitiesHkd, 21000);
  assertEqual(bsOn.netWorthHkd, 181900);
  assertTrue(bsOn.hasTargetAllocation);
});

await asyncTest('Demo LedgerApi: saveBalanceSheetConfig, syncIbkrPortfolio, and multi-currency saveNetWorthSnapshot', async () => {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    }
  });
  try {
    resetDemoState();
    const cfgRes = await LedgerApi.saveBalanceSheetConfig({
      balanceSheetConfig: {
        includePendingAA: true,
        includeUnpaidStatements: true,
        includeIbkrPortfolio: true,
        targetAllocation: { cash: 30, investment: 50, fixed: 15, receivable: 5 }
      }
    });
    assertTrue(cfgRes.ok);
    assertTrue(cfgRes.balanceSheetConfig.includePendingAA);
    assertEqual(cfgRes.balanceSheetConfig.targetAllocation.investment, 50);

    const syncRes = await LedgerApi.syncIbkrPortfolio({});
    assertTrue(syncRes.ok);
    assertTrue(Boolean(syncRes.ibkrPortfolio && syncRes.ibkrPortfolio.holdings.length >= 1));

    const snapRes = await LedgerApi.saveNetWorthSnapshot({
      ym: '2026-12',
      date: '2026-12-17',
      entries: [
        { account_name: 'USD Cash', kind: 'cash', currency: 'USD', amount_orig: 1000, fx_rate: 7.8 },
        { account_name: 'Visa Card', kind: 'credit_card', currency: 'HKD', amount_orig: 2000 }
      ]
    });
    const dec = computeNetWorthSeries(snapRes.netWorthSnapshots).months.find((m) => m.ym === '2026-12');
    assertEqual(dec.cash, 7800);
    assertEqual(dec.credit_card, 2000);
    assertEqual(dec.netWorth, 5800);
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
  }
});

test('IBKR Sheet Parser: parses accounting parentheses negative numbers like ($4,388.83) and -3.5%', () => {
  const dashRows = [
    ['總資產淨值 NAV (USD)', '', '總資產淨值 NAV (HKD)', '', '持倉總市值 (USD)', '', '累計淨投入本金 (USD)'],
    ['$25,000.00', '', 'HK$195,000.00', '', '$24,000.00', '', '$29,388.83'],
    ['推算 USD 現金結餘', '', '推算 HKD 現金結餘', '', '總未實現盈虧 (USD)', '', '總未實現回報率 (%)'],
    ['$500.00', '', 'HK$3,900.00', '', '($4,388.83)', '', '-3.5%']
  ];
  const parsed = parseIbkrSheetData(dashRows, [], [], '2026-12-18T10:40:00+08:00');
  assertEqual(parsed.unrealizedPnlUsd, -4388.83);
  assertEqual(parsed.unrealizedReturnPct, -3.5);
  assertEqual(parsed.navUsd, 25000);
  assertEqual(parsed.navHkd, 195000);
});

test('Card Tracking: extractCardLast4 and normalizeAccountLast4 handle EN/ZH labels safely', () => {
  assertEqual(normalizeAccountLast4('*1111, 2222 / *1111'), '1111, 2222');
  assertEqual(normalizeAccountLast4('123'), '');
  assertEqual(extractCardLast4('Credit card number\nEnding with 1111\nAmount\nHKD129.50'), '1111');
  assertEqual(extractCardLast4('信用卡號碼\n結尾數字 2222\n商戶\nTest Shop'), '2222');
  assertEqual(extractCardLast4('信用卡還款 (*1111)'), '1111');
  assertEqual(extractCardLast4('HSBC (*2222)'), '2222');
  assertEqual(extractCardLast4('2026-12-20 Order #123456 Amount HKD 1500.00'), '');
});

test('Card Tracking: parseHsbcOrPaymeText extracts card_last4 for card alerts and repayments', () => {
  const alert = parseHsbcOrPaymeText(
    'Credit card number\nEnding with 1111\nMerchant\nfp Food Panda\nDate\n20 Dec\nAmount\nHKD129.50',
    'HSBC Credit Card Transaction Notification / 滙豐信用卡交易通知',
    'HSBC_CNP@notification.hsbc.com.hk'
  );
  assertEqual(alert.card_last4, '1111');
  assertEqual(alert.payment_method, 'HSBC (*1111)');
  assertTrue(alert.merchant_raw.includes('*1111'));

  const repay = parseHsbcOrPaymeText(
    '您已繳付信用卡款項\n信用卡號碼結尾號碼為 2222\n金額：HKD 1,234.56',
    '您已繳付信用卡款項',
    'HSBC@notification.hsbc.com.hk'
  );
  assertEqual(repay.type, 'transfer');
  assertEqual(repay.card_last4, '2222');
  assertEqual(repay.payment_method, 'HSBC 戶口');
  assertEqual(repay.merchant, '信用卡還款 (*2222)');
});

test('Card Tracking: matchAccountForTx prefers last4, blocks generic reverse-match, and prevents cross-card misattribution', () => {
  const accounts = [
    { id: 'acc_red', name: 'HSBC Red', type: 'credit_card', aliases: 'HSBC Red,Apple Pay (HSBC Red)', last4: '1111', color: '#EF4444', active: true },
    { id: 'acc_em', name: 'HSBC EveryMile', type: 'credit_card', aliases: 'HSBC EveryMile,Apple Pay (HSBC EveryMile)', last4: '2222', color: '#0EA5E9', active: true },
    { id: 'acc_cash', name: '現金', type: 'cash', aliases: '現金,Cash', last4: '', color: '#10B981', active: true }
  ];
  assertEqual(matchAccountForTx({ payment_method: 'HSBC (*1111)', card_last4: '1111', source: 'email' }, accounts).id, 'acc_red');
  assertEqual(matchAccountForTx({ payment_method: 'HSBC 信用卡', card_last4: '2222', source: 'email' }, accounts).id, 'acc_em');
  assertEqual(matchAccountForTx({ payment_method: 'HSBC (*9999)', card_last4: '9999', source: 'email' }, accounts), null);
  assertEqual(matchAccountForTx({ payment_method: 'HSBC', source: 'apple_pay' }, accounts), null);
  assertEqual(matchAccountForTx({ payment_method: 'HSBC 滙豐', source: 'apple_pay' }, accounts), null);
  assertEqual(matchAccountForTx({ payment_method: 'HSBC 信用卡', source: 'email' }, accounts), null);
  assertTrue(isGenericCardPaymentMethod('HSBC 滙豐'));
  assertTrue(isGenericCardPaymentMethod('HSBC (*1111)'));
  assertEqual(isGenericCardPaymentMethod('HSBC EveryMile'), false);
});

test('Card Tracking: findDuplicateTransaction separates different last4 and mergeTransactions upgrades generic Wallet label', () => {
  const existingEm = {
    id: 'tx_em',
    source: 'email',
    timestamp: '2026-12-20T12:00:00+08:00',
    date: '2026-12-20',
    merchant: 'Coffee Shop',
    amount_hkd: 45,
    payment_method: 'HSBC EveryMile',
    card_last4: '2222'
  };
  const incomingRed = {
    id: 'tx_red',
    source: 'email',
    timestamp: '2026-12-20T12:01:00+08:00',
    date: '2026-12-20',
    merchant: 'Coffee Shop',
    amount_hkd: 45,
    payment_method: 'HSBC Red',
    card_last4: '1111'
  };
  assertEqual(findDuplicateTransaction(incomingRed, [existingEm]), null);

  const walletRow = {
    id: 'tx_w',
    source: 'apple_pay',
    merchant: 'foodpanda',
    payment_method: 'HSBC 滙豐',
    card_last4: '',
    note: '由 Apple Wallet 通知自動記錄'
  };
  const merged = mergeTransactions(walletRow, {
    source: 'email',
    merchant: 'fp Food Panda',
    payment_method: 'HSBC Red',
    card_last4: '1111'
  });
  assertEqual(merged.payment_method, 'HSBC Red');
  assertEqual(merged.card_last4, '1111');
});

test('parseWalletNotification filters Chinese declined notifications including 被拒收', () => {
  assertEqual(parseWalletNotification('Crypto.com Singapore', 'foodpanda', '被拒收 • HK$125.10'), null);
  assertEqual(parseWalletNotification('HSBC 滙豐', 'HK$88.00', '交易被拒'), null);
  assertEqual(parseWalletNotification('HSBC 滙豐', 'foodpanda', '拒收 • HK$50.00'), null);
  assertEqual(parseWalletNotification('HSBC 滙豐', 'foodpanda', '拒絕交易'), null);
  const ok = parseWalletNotification('HSBC 滙豐', 'foodpanda', 'HK$129.50');
  assertEqual(ok.amount_orig, 129.5);
  assertEqual(ok.payment_method, 'HSBC 滙豐');
});

test('Card Tracking: computePeriodAnalytics resolves paymentMethodBreakdown by account and filterTransactions searches last4', () => {
  const accounts = [
    { id: 'acc_red', name: 'HSBC Red', type: 'credit_card', aliases: 'HSBC Red,Apple Pay (HSBC Red)', last4: '1111', color: '#EF4444', active: true },
    { id: 'acc_em', name: 'HSBC EveryMile', type: 'credit_card', aliases: 'HSBC EveryMile', last4: '2222', color: '#0EA5E9', active: true }
  ];
  const txs = [
    { id: 'c1', type: 'expense', source: 'email', date: '2026-12-10', merchant: 'Food', category: '餐飲', amount_hkd: 100, payment_method: 'HSBC (*1111)', card_last4: '1111' },
    { id: 'c2', type: 'expense', source: 'apple_pay', date: '2026-12-11', merchant: 'Cafe', category: '餐飲', amount_hkd: 50, payment_method: 'Apple Pay (HSBC Red)' },
    { id: 'c3', type: 'refund', source: 'email', date: '2026-12-12', merchant: 'Food', category: '餐飲', amount_hkd: 20, payment_method: 'HSBC Red', card_last4: '1111' },
    { id: 'c4', type: 'expense', source: 'email', date: '2026-12-12', merchant: 'Hotel', category: '旅行', amount_hkd: 400, payment_method: 'HSBC EveryMile', card_last4: '2222' }
  ];
  const period = resolveAnalyticsPeriod('month', '2026-12', {}, '2026-12-20');
  const analytics = computePeriodAnalytics(txs, [], period, null, accounts);
  const red = analytics.stats.paymentMethodBreakdown.find((p) => p.accountId === 'acc_red');
  const em = analytics.stats.paymentMethodBreakdown.find((p) => p.accountId === 'acc_em');
  assertEqual(red.method, 'HSBC Red');
  assertEqual(red.amount, 130);
  assertEqual(red.txCount, 2);
  assertEqual(red.accountColor, '#EF4444');
  assertEqual(em.method, 'HSBC EveryMile');
  assertEqual(em.amount, 400);
  assertEqual(em.txCount, 1);

  assertEqual(resolvePaymentMethodDisplay(txs[0], accounts, 'Email').accountId, 'acc_red');
  assertEqual(filterTransactions(txs, { scope: 'month', search: '2222' }, { yearMonth: '2026-12', accounts }).length, 1);
  assertEqual(filterTransactions(txs, { scope: 'month', accountId: 'acc_red' }, { yearMonth: '2026-12', accounts }).length, 3);
});

test('PayMe third-party expense cannot be reclassified as transfer/investment/income', () => {
  const incoming = { source: 'payme', type: 'expense', merchant: 'Emily Wong', category: '', payme_third_party_expense: true };
  const transfer = resolvePaymeExpenseClassification(incoming, {
    type: 'transfer', category: '內部轉帳', confidence: 1,
    classification_source: 'merchant_rule', classification_reason: '商戶規則：Emily → 內部轉帳'
  });
  assertEqual(transfer.type, 'expense');
  assertEqual(transfer.category, '其他');
  assertEqual(transfer.status, 'needs_review');
  assertTrue(transfer.classification_reason.includes('PayMe 俾第三者固定計支出'));

  const diningRule = resolvePaymeExpenseClassification(incoming, {
    type: 'transfer', category: '餐飲', normalized_name: 'Emily Wong (Lunch)', confidence: 1,
    classification_source: 'merchant_rule', classification_reason: '商戶規則：Emily → 餐飲'
  });
  assertEqual(diningRule.type, 'expense');
  assertEqual(diningRule.category, '餐飲');
  assertEqual(diningRule.normalized_name, 'Emily Wong (Lunch)');
  assertEqual(diningRule.status, 'auto');

  const investment = resolvePaymeExpenseClassification(incoming, {
    type: 'investment', category: '投資儲蓄', confidence: 0.95,
    classification_source: 'gemini', classification_reason: 'Gemini 信心度 95%'
  });
  assertEqual(investment.type, 'expense');
  assertEqual(investment.category, '其他');
  assertEqual(investment.status, 'needs_review');

  const manualTransfer = { source: 'manual', type: 'transfer', payment_method: 'PayMe', category: '內部轉帳' };
  assertEqual(isPaymeThirdPartyExpense(manualTransfer), false);
  assertEqual(resolvePaymeExpenseClassification(manualTransfer, { type: 'transfer', category: '內部轉帳' }).type, 'transfer');

  const structured = parseStructuredShortcutPayload({ source: 'payme', type: 'expense', merchant: 'Emily Wong', amount: 66, card: 'PayMe', category: '內部轉帳' });
  assertEqual(structured.payme_third_party_expense, true);
  assertEqual(resolvePaymeExpenseClassification(structured, { type: 'transfer', category: structured.category_hint, confidence: 0.9 }).category, '其他');
});

test('PayMe top-up remains transfer while third-party payment remains expense', () => {
  const topup = parseHsbcOrPaymeText('PayMe: You added HK$66.00 to your PayMe wallet (top-up).');
  assertEqual(topup.type, 'transfer');
  assertEqual(topup.category_hint, '內部轉帳');
  assertEqual(isPaymeThirdPartyExpense(topup), false);
});


test('Chinese PayMe outgoing to Angus Li parses as third-party expense', () => {
  const sender = 'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>';
  const res = parseHsbcOrPaymeText(
    '交易\n你已向Angus Li過數\n- 港幣 74.00\nLunch\n13:32 23/12/2026',
    '你已向Angus Li過數',
    sender
  );
  assertTrue(res !== null);
  assertEqual(res.source, 'payme');
  assertEqual(res.type, 'expense');
  assertEqual(res.merchant, 'Angus Li');
  assertEqual(res.amount_orig, 74);
  assertEqual(res.currency, 'HKD');
  assertEqual(res.payment_method, 'PayMe');
  assertEqual(res.note, 'Lunch');
  assertEqual(res.payme_third_party_expense, true);
  assertEqual(res.classification_reason, 'PayMe 俾第三者固定計支出');

  const spaced = parseHsbcOrPaymeText('交易\n你已向 Angus Li 過數\n- HK$74\nLunch', '你已向 Angus Li 過數', sender);
  assertEqual(spaced.merchant, 'Angus Li');
  assertEqual(spaced.amount_orig, 74);
  const paidTo = parseHsbcOrPaymeText('交易\n你已付款俾 Angus Li\n- HKD 74.00\nLunch', '你已付款俾Angus Li', sender);
  assertEqual(paidTo.type, 'expense');
  assertEqual(paidTo.merchant, 'Angus Li');
});

test('Chinese PayMe incoming, business, top-up, withdrawal and failed variants', () => {
  const sender = 'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>';
  const incoming = parseHsbcOrPaymeText('交易\nAngus Li已向你過數\n+ 港幣 85.00\nDinner split\n14:20 23/12/2026', 'Angus Li已向你過數', sender);
  assertEqual(incoming.type, 'income');
  assertEqual(incoming.merchant, 'PayMe 收款 - Angus Li');
  assertEqual(incoming.amount_orig, 85);
  assertEqual(incoming.status_hint, 'needs_review');
  assertEqual(incoming.note, 'Dinner split');

  const received = parseHsbcOrPaymeText('交易\n你已收到Angus Li過數\n+ 港元 85.00\nDinner', '你已收到Angus Li過數', sender);
  assertEqual(received.type, 'income');
  assertEqual(received.merchant, 'PayMe 收款 - Angus Li');

  const business = parseHsbcOrPaymeText('交易\n你已向商戶Suica Charge付款\n- 港幣 372.28\n(- JPY 7516)\n手續費\n港幣 3.69', '你已向商戶Suica Charge付款', sender);
  assertEqual(business.type, 'expense');
  assertEqual(business.merchant, 'Suica Charge');
  assertEqual(business.amount_orig, 372.28);
  assertTrue(business.note.includes('JPY 7516'));
  assertTrue(business.note.includes('HK$3.69'));
  assertEqual(business.payme_third_party_expense, true);

  const topup = parseHsbcOrPaymeText('交易\n你已增值PayMe賬戶\n+ 港幣 500.00', '你已增值PayMe賬戶', sender);
  assertEqual(topup.type, 'transfer');
  assertEqual(topup.merchant, 'PayMe 增值');
  assertEqual(topup.amount_orig, 500);
  assertEqual(parseHsbcOrPaymeText('交易\n你已增值PayMe賬戶', '你已增值PayMe賬戶', sender), null);

  const withdrawal = parseHsbcOrPaymeText('交易\n你已轉賬至銀行賬戶\n- 港幣 5000.00', '銀行轉賬成功', sender);
  assertEqual(withdrawal.type, 'transfer');
  assertEqual(withdrawal.merchant, 'PayMe 提現至銀行');
  assertEqual(withdrawal.amount_orig, 5000);

  assertEqual(parseHsbcOrPaymeText('交易\n你已向Angus Li過數\n- 港幣 74.00\n未能付款', '你已向Angus Li過數', sender), null);
  assertEqual(parseHsbcOrPaymeText('交易\nAngus Li已向你過數\n+ 港幣 85.00\n被拒收', 'Angus Li已向你過數', sender), null);
});

test('planPaymeChineseReprocess creates, skips existing expense, corrects wrong type, and is idempotent', () => {
  const parsed = parseHsbcOrPaymeText(
    '交易\n你已向Angus Li過數\n- 港幣 74.00\nLunch\n13:32 23/12/2026',
    '你已向Angus Li過數',
    'PayMe by HSBC <no-reply-payme@notification.hsbc.com.hk>'
  );
  const candidate = {
    sourceRef: 'gmail_angus_20261223',
    timestamp: '2026-12-23T13:32:00+08:00',
    date: '2026-12-23',
    parsed
  };

  const missing = planPaymeChineseReprocess([], [candidate, candidate]);
  assertEqual(missing.createCount, 1);
  assertEqual(missing.skipCount, 1);

  const existingExpense = [{
    id: 'manual_angus', source: 'manual', type: 'expense', merchant: 'Angus Li',
    amount_hkd: 74, date: '2026-12-23', timestamp: '2026-12-23T13:35:00+08:00',
    payment_method: 'PayMe', source_ref: ''
  }];
  const skip = planPaymeChineseReprocess(existingExpense, [candidate]);
  assertEqual(skip.createCount, 0);
  assertEqual(skip.correctCount, 0);
  assertEqual(skip.decisions[0].action, 'skip');
  assertEqual(skip.decisions[0].id, 'manual_angus');

  const wrongType = [{ ...existingExpense[0], id: 'wrong_angus', type: 'transfer', category: '內部轉帳' }];
  const correct = planPaymeChineseReprocess(wrongType, [candidate]);
  assertEqual(correct.correctCount, 1);
  assertEqual(correct.decisions[0].id, 'wrong_angus');

  const exactWrongType = [{ ...wrongType[0], source_ref: 'gmail_angus_20261223' }];
  assertEqual(planPaymeChineseReprocess(exactWrongType, [candidate]).decisions[0].action, 'correct');

  const afterCreate = [{
    id: 'created_angus', source: 'payme', type: 'expense', merchant: 'Angus Li',
    amount_hkd: 74, date: '2026-12-23', timestamp: candidate.timestamp,
    payment_method: 'PayMe', source_ref: candidate.sourceRef
  }];
  const secondRun = planPaymeChineseReprocess(afterCreate, [candidate]);
  assertEqual(secondRun.createCount, 0);
  assertEqual(secondRun.correctCount, 0);
  assertEqual(secondRun.skipCount, 1);
});

test('findDuplicateTransaction never fuzzy-merges different transaction types', () => {
  const ts = '2026-12-21T12:00:00+08:00';
  const paymeExpense = { id: 'payme_out', source: 'payme', type: 'expense', merchant: 'Emily Wong', amount_hkd: 66, timestamp: ts, date: '2026-12-21', payment_method: 'PayMe' };
  const topupTransfer = { id: 'payme_topup', source: 'email', type: 'transfer', merchant: 'PAYME FROM HSBC', amount_hkd: 66, timestamp: ts, date: '2026-12-21', payment_method: 'HSBC (*3985)' };
  assertEqual(findDuplicateTransaction(paymeExpense, [topupTransfer]), null);
  assertEqual(findDuplicateTransaction(topupTransfer, [paymeExpense]), null);

  const refund = { ...paymeExpense, id: 'refund', source: 'email', type: 'refund', merchant: 'Emily Wong' };
  const income = { ...paymeExpense, id: 'income', source: 'payme', type: 'income', merchant: 'PayMe 收款 - Emily Wong' };
  assertEqual(findDuplicateTransaction(refund, [paymeExpense]), null);
  assertEqual(findDuplicateTransaction(income, [paymeExpense]), null);

  const applePayExpense = { id: 'apple', source: 'apple_pay', type: 'expense', merchant: "McDonald's", amount_hkd: 42, timestamp: ts, date: '2026-12-21', payment_method: 'Apple Pay' };
  const emailExpense = { id: 'email', source: 'email', type: 'expense', merchant: 'MCD RESTAURANTS', amount_hkd: 42, timestamp: ts, date: '2026-12-21', payment_method: 'HSBC 信用卡' };
  assertEqual(findDuplicateTransaction(emailExpense, [applePayExpense]).id, 'apple');

  const exactRefTransfer = { ...topupTransfer, source_ref: 'same-notification' };
  const exactRefExpense = { ...paymeExpense, source_ref: 'same-notification' };
  assertEqual(findDuplicateTransaction(exactRefExpense, [exactRefTransfer]).id, 'payme_topup');
});

test('computeFinancialWeather evaluates sunny, cloudy, and stormy states accurately', () => {
  const sunny = computeFinancialWeather({
    stats: {
      totalIncome: 50000,
      afterTaxIncome: 50000,
      netSavings: 20000,
      savingsRate: 40,
      categoryBreakdown: [{ category: '餐飲', limit: 6000, budgetPct: 60, alertThreshold: 80 }]
    },
    forecast: { safeToSpendTotal: 8000, overdueIncomeHkd: 0 },
    statements: [{ status: 'paid', due_date: '2026-12-10' }],
    todayHkt: '2026-12-21',
    savingsTargetPct: 20
  });
  assertEqual(sunny.level, 'sunny');
  assertEqual(sunny.reasons.length, 3);

  const cloudy = computeFinancialWeather({
    stats: {
      totalIncome: 50000,
      afterTaxIncome: 50000,
      netSavings: 6000,
      savingsRate: 12,
      categoryBreakdown: [{ category: '餐飲', limit: 6000, budgetPct: 85, alertThreshold: 80 }]
    },
    forecast: { safeToSpendTotal: 2000, overdueIncomeHkd: 0 },
    statements: [{ status: 'unpaid', due_date: '2026-12-24' }],
    todayHkt: '2026-12-21',
    savingsTargetPct: 20
  });
  assertEqual(cloudy.level, 'cloudy');

  const stormy = computeFinancialWeather({
    stats: {
      totalIncome: 30000,
      afterTaxIncome: 30000,
      netSavings: -2000,
      savingsRate: -6.7,
      categoryBreakdown: [{ category: '餐飲', limit: 4000, budgetPct: 120, alertThreshold: 80 }]
    },
    forecast: { safeToSpendTotal: -1500, overdueIncomeHkd: 0 },
    statements: [{ status: 'unpaid', due_date: '2026-12-18' }],
    todayHkt: '2026-12-21',
    savingsTargetPct: 20
  });
  assertEqual(stormy.level, 'stormy');
});

test('computeSpendingCalendarMonth aggregates daily net spend, excludes transfers, and assigns heat levels', () => {
  const txs = [
    { id: 'c1', date: '2026-12-01', type: 'expense', amount_hkd: 100, my_share_hkd: 100, deleted_at: '' },
    { id: 'c2', date: '2026-12-05', type: 'expense', amount_hkd: 500, my_share_hkd: 300, deleted_at: '' },
    { id: 'c3', date: '2026-12-05', type: 'refund', amount_hkd: 100, my_share_hkd: 100, deleted_at: '' },
    { id: 'c4', date: '2026-12-10', type: 'expense', amount_hkd: 1200, my_share_hkd: 1200, deleted_at: '' },
    { id: 'c5', date: '2026-12-15', type: 'expense', amount_hkd: 3000, my_share_hkd: 3000, deleted_at: '' },
    { id: 'c6', date: '2026-12-15', type: 'transfer', amount_hkd: 5000, deleted_at: '' },
    { id: 'c7', date: '2026-12-20', type: 'income', amount_hkd: 40000, deleted_at: '' },
    { id: 'c8', date: '2026-12-21', type: 'expense', amount_hkd: 999, deleted_at: '2026-12-21T10:00:00+08:00' }
  ];
  const cal = computeSpendingCalendarMonth(txs, '2026-12');
  assertEqual(cal.daysInMonth, 31);
  assertEqual(cal.firstWeekdayMon0, 1); // 2026-12-01 is Tuesday (Mon=0, Tue=1)
  assertEqual(cal.activeDays, 4);
  assertEqual(cal.totalExpenseHkd, 4500);
  assertEqual(cal.totalIncomeHkd, 40000);
  assertEqual(cal.maxDayExpenseHkd, 3000);
  assertEqual(cal.days[4].netExpenseHkd, 200); // Dec 5: 300 - 100 refund
  assertEqual(cal.days[14].netExpenseHkd, 3000); // Dec 15 transfer excluded
  assertEqual(cal.days[14].intensity, 4);
  assertEqual(cal.days[19].incomeHkd, 40000);
  assertEqual(cal.days[20].netExpenseHkd, 0); // soft-deleted excluded
});

test('computeLoanInstallmentSplit, planLoanRepaymentDailyRun, and stats count only interest as expense', () => {
  const split = computeLoanInstallmentSplit(2400000, 3.5, 15000);
  assertEqual(split.interestHkd, 7000);
  assertEqual(split.principalHkd, 8000);
  assertEqual(split.remainingAfterHkd, 2392000);
  assertEqual(split.negativeAmortization, false);
  assertEqual(split.isFinalPayment, false);

  const finalSplit = computeLoanInstallmentSplit(5000, 2.4, 15000);
  assertEqual(finalSplit.interestHkd, 10);
  assertEqual(finalSplit.principalHkd, 5000);
  assertEqual(finalSplit.totalPaymentHkd, 5010);
  assertEqual(finalSplit.remainingAfterHkd, 0);
  assertEqual(finalSplit.isFinalPayment, true);

  const negSplit = computeLoanInstallmentSplit(2400000, 6.0, 5000);
  assertEqual(negSplit.negativeAmortization, true);
  assertEqual(negSplit.principalHkd, 0);
  assertEqual(negSplit.interestHkd, 5000);

  const loanTx = {
    id: 'tx_loan_1',
    date: '2026-12-15',
    type: 'expense',
    category: '居住水電',
    amount_hkd: 15000,
    my_share_hkd: 7000,
    recovered_hkd: 0,
    split_expected_hkd: 0,
    loan_split_json: formatLoanSplitJson({
      loan_id: 'loan_1',
      loan_name: '住宅按揭',
      principal_hkd: 8000,
      interest_hkd: 7000,
      rate_pct: 3.5,
      remaining_after_hkd: 2392000,
      total_payment_hkd: 15000
    }),
    deleted_at: ''
  };
  assertEqual(personalNetHkd(loanTx), 7000);
  assertEqual(computePendingSplitHkd(loanTx), 0);
  const stats = computeMonthlyStats([loanTx], [], '2026-12');
  assertEqual(stats.totalExpense, 7000);
  assertEqual(stats.totalGrossExpense, 15000);

  const loans = [
    {
      id: 'loan_1',
      name: '住宅按揭',
      accountName: '住宅按揭',
      remainingPrincipalHkd: 2400000,
      annualRatePct: 3.5,
      monthlyPaymentHkd: 15000,
      repaymentDay: 15,
      autoRun: true,
      lastRunYm: '2026-11'
    }
  ];
  const duePlan = planLoanRepaymentDailyRun(loans, [], '2026-12-21');
  assertEqual(duePlan.actions[0].action, 'create');
  assertEqual(duePlan.actions[0].split.interestHkd, 7000);

  // Soft-deleted occurrence for 2026-12 must prevent resurrection
  const deletedLoanTx = {
    ...loanTx,
    source_ref: loanRepaymentRef('loan_1', '2026-12'),
    deleted_at: '2026-12-16T09:00:00+08:00'
  };
  const skipDeletedPlan = planLoanRepaymentDailyRun(loans, [deletedLoanTx], '2026-12-21');
  assertEqual(skipDeletedPlan.actions[0].action, 'skip_existing');
});

export function runAllTests() {
  return results;
}
