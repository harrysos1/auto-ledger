import {
  calculateNetShare,
  computeMonthlyStats,
  convertToHkd,
  detectTransferType,
  findDuplicateTransaction,
  generateLocalInsights,
  matchMerchantRule,
  mergeTransactions,
  normalizeMerchant,
  parseHsbcOrPaymeText
} from '../assets/js/parser-core.js';
import { buildCsvContent } from '../assets/js/exporter.js';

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

export function runAllTests() {
  return results;
}
