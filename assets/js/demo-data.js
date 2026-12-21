import { DEFAULT_CATEGORIES } from './config.js';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function shiftYearMonth(baseDate, offsetMonths) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth() + offsetMonths, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function clampDay(yearMonth, desiredDay) {
  const [y, m] = yearMonth.split('-').map(Number);
  const maxDay = new Date(y, m, 0).getDate();
  return `${yearMonth}-${pad2(Math.min(desiredDay, maxDay))}`;
}

export const DEFAULT_ACCOUNTS = [
  { id: 'acc_hsbc_red', name: 'HSBC Red', type: 'credit_card', aliases: 'HSBC Red,HSBC Red Card,Apple Pay (HSBC Red)', last4: '1111', statement_day: 15, due_day: 5, monthly_target_hkd: 5000, color: '#EF4444', active: true },
  { id: 'acc_hsbc_everymile', name: 'HSBC EveryMile', type: 'credit_card', aliases: 'HSBC EveryMile,HSBC EveryMile Card,HSBC Visa,Apple Pay (HSBC EveryMile),Apple Pay (HSBC Visa)', last4: '2222', statement_day: 22, due_day: 12, monthly_target_hkd: 5000, color: '#0EA5E9', active: true },
  { id: 'acc_aeon', name: 'AEON Visa Credit Card', type: 'credit_card', aliases: 'AEON,AEON Visa,AEON Visa Credit Card', last4: '', statement_day: 20, due_day: 10, monthly_target_hkd: 3000, color: '#A855F7', active: true },
  { id: 'acc_dbs', name: 'DBS 信用卡', type: 'credit_card', aliases: 'DBS,DBS 信用卡,DBS信用卡,DBS Live Fresh,Apple Pay (DBS)', last4: '', statement_day: 25, due_day: 15, monthly_target_hkd: 3000, color: '#F59E0B', active: true },
  { id: 'acc_octopus', name: '八達通', type: 'wallet', aliases: '八達通,Octopus,Apple Wallet 八達通,Mobile Octopus', last4: '', statement_day: 0, due_day: 0, monthly_target_hkd: 1500, color: '#F97316', active: true },
  { id: 'acc_payme', name: 'PayMe', type: 'wallet', aliases: 'PayMe,payme', last4: '', statement_day: 0, due_day: 0, monthly_target_hkd: 2000, color: '#E11D48', active: true },
  { id: 'acc_cash', name: '現金', type: 'cash', aliases: '現金,Cash', last4: '', statement_day: 0, due_day: 0, monthly_target_hkd: 1000, color: '#10B981', active: true }
];

export const DEFAULT_MERCHANT_RULES = [
  { id: 'rule_1', pattern: 'MTR', match_type: 'contains', category: '交通', type: 'expense', normalized_name: '港鐵 MTR', hit_count: 28 },
  { id: 'rule_2', pattern: 'KMB', match_type: 'contains', category: '交通', type: 'expense', normalized_name: '九巴 KMB', hit_count: 14 },
  { id: 'rule_3', pattern: 'CITYBUS', match_type: 'contains', category: '交通', type: 'expense', normalized_name: '城巴 Citybus', hit_count: 9 },
  { id: 'rule_4', pattern: 'UBER', match_type: 'contains', category: '交通', type: 'expense', normalized_name: 'Uber', hit_count: 6 },
  { id: 'rule_5', pattern: '7-ELEVEN', match_type: 'contains', category: '日用品', type: 'expense', normalized_name: '7-Eleven', hit_count: 19 },
  { id: 'rule_6', pattern: 'CIRCLE K', match_type: 'contains', category: '日用品', type: 'expense', normalized_name: 'Circle K', hit_count: 8 },
  { id: 'rule_7', pattern: 'WELLCOME', match_type: 'contains', category: '日用品', type: 'expense', normalized_name: '惠康 Wellcome', hit_count: 12 },
  { id: 'rule_8', pattern: 'PARKNSHOP', match_type: 'contains', category: '日用品', type: 'expense', normalized_name: '百佳 PARKnSHOP', hit_count: 10 },
  { id: 'rule_9', pattern: 'HKTVMALL', match_type: 'contains', category: '購物', type: 'expense', normalized_name: 'HKTVmall', hit_count: 7 },
  { id: 'rule_10', pattern: 'DON DON DONKI', match_type: 'contains', category: '日用品', type: 'expense', normalized_name: 'DON DON DONKI', hit_count: 5 },
  { id: 'rule_11', pattern: 'PACIFIC COFFEE', match_type: 'contains', category: '餐飲', type: 'expense', normalized_name: 'Pacific Coffee', hit_count: 11 },
  { id: 'rule_12', pattern: 'STARBUCKS', match_type: 'contains', category: '餐飲', type: 'expense', normalized_name: 'Starbucks', hit_count: 15 },
  { id: 'rule_13', pattern: 'CAFE DE CORAL', match_type: 'contains', category: '餐飲', type: 'expense', normalized_name: '大家樂', hit_count: 13 },
  { id: 'rule_14', pattern: 'FAIRWOOD', match_type: 'contains', category: '餐飲', type: 'expense', normalized_name: '大快活', hit_count: 9 },
  { id: 'rule_15', pattern: 'SUSHIRO', match_type: 'contains', category: '餐飲', type: 'expense', normalized_name: '壽司郎 Sushiro', hit_count: 4 },
  { id: 'rule_16', pattern: 'TAMJAI', match_type: 'contains', category: '餐飲', type: 'expense', normalized_name: '譚仔三哥', hit_count: 10 },
  { id: 'rule_17', pattern: 'NETFLIX', match_type: 'contains', category: '訂閱服務', type: 'expense', normalized_name: 'Netflix', hit_count: 6 },
  { id: 'rule_18', pattern: 'ICLOUD', match_type: 'contains', category: '訂閱服務', type: 'expense', normalized_name: 'Apple iCloud+', hit_count: 6 },
  { id: 'rule_19', pattern: 'OPENAI', match_type: 'contains', category: '訂閱服務', type: 'expense', normalized_name: 'OpenAI ChatGPT', hit_count: 4 },
  { id: 'rule_20', pattern: 'OCTOPUS ADD VALUE', match_type: 'contains', category: '內部轉帳', type: 'transfer', normalized_name: '八達通增值', hit_count: 12 },
  { id: 'rule_21', pattern: 'PAYME TOP', match_type: 'contains', category: '內部轉帳', type: 'transfer', normalized_name: 'PayMe 增值', hit_count: 7 }
];

export const DEFAULT_BUDGETS = [
  { category: '餐飲', monthly_limit_hkd: 4500, alert_threshold_pct: 80 },
  { category: '交通', monthly_limit_hkd: 1200, alert_threshold_pct: 80 },
  { category: '購物', monthly_limit_hkd: 2500, alert_threshold_pct: 80 },
  { category: '日用品', monthly_limit_hkd: 1800, alert_threshold_pct: 80 },
  { category: '娛樂社交', monthly_limit_hkd: 1500, alert_threshold_pct: 80 },
  { category: '訂閱服務', monthly_limit_hkd: 800, alert_threshold_pct: 80 },
  { category: '居住水電', monthly_limit_hkd: 9500, alert_threshold_pct: 90 },
  { category: '醫療健康', monthly_limit_hkd: 1000, alert_threshold_pct: 80 },
  { category: '旅行', monthly_limit_hkd: 3000, alert_threshold_pct: 80 },
  { category: '其他', monthly_limit_hkd: 1000, alert_threshold_pct: 80 }
];

export const DEFAULT_RECURRING = [
  { id: 'rec_1', name: '住宅月租', day_of_month: 1, amount: 8800, currency: 'HKD', category: '居住水電', type: 'expense', payment_method: 'HSBC FPS', active: true },
  { id: 'rec_2', name: '網上行光纖寬頻', day_of_month: 5, amount: 198, currency: 'HKD', category: '居住水電', type: 'expense', payment_method: 'HSBC 信用卡', active: true },
  { id: 'rec_3', name: 'Netflix 標準方案', day_of_month: 12, amount: 88, currency: 'HKD', category: '訂閱服務', type: 'expense', payment_method: 'HSBC 信用卡', active: true },
  { id: 'rec_4', name: 'Apple iCloud+ 200GB', day_of_month: 15, amount: 23, currency: 'HKD', category: '訂閱服務', type: 'expense', payment_method: 'Apple Pay', active: true },
  { id: 'rec_5', name: '24/7 Fitness 會籍', day_of_month: 20, amount: 520, currency: 'HKD', category: '醫療健康', type: 'expense', payment_method: 'HSBC 信用卡', active: true },
  { id: 'rec_salary', name: '公司出糧', day_of_month: 6, amount: 36500, currency: 'HKD', category: '收入', type: 'income', payment_method: 'HSBC FPS', active: true },
  { id: 'rec_6', name: '月供投資 ETF', day_of_month: 5, amount: 3000, currency: 'HKD', category: '投資儲蓄', type: 'investment', payment_method: 'HSBC FPS', active: true }
];

export function buildDemoLedger(referenceDate = new Date()) {
  const ym0 = shiftYearMonth(referenceDate, 0);  // Current month
  const ym1 = shiftYearMonth(referenceDate, -1); // Last month
  const ym2 = shiftYearMonth(referenceDate, -2); // 2 months ago
  const ym3 = shiftYearMonth(referenceDate, -3);
  const ym4 = shiftYearMonth(referenceDate, -4);
  const ym5 = shiftYearMonth(referenceDate, -5);
  const ym6 = shiftYearMonth(referenceDate, -6);
  const ym7 = shiftYearMonth(referenceDate, -7);
  const ym8 = shiftYearMonth(referenceDate, -8);
  const ym9 = shiftYearMonth(referenceDate, -9);
  const ym10 = shiftYearMonth(referenceDate, -10);
  const ym11 = shiftYearMonth(referenceDate, -11);

  const curDay = Math.min(referenceDate.getDate(), 28);
  const tx = [];
  let seq = 1;

  const pushTx = (ym, day, time, partial) => {
    const d = clampDay(ym, day);
    const amountHkd = partial.amount_hkd ?? partial.amount_orig;
    const recovered = partial.recovered_hkd || 0;
    const demoSource = partial.source || 'apple_pay';
    const demoClassification = partial.classification_source
      ? {
          classification_source: partial.classification_source,
          classification_confidence: partial.classification_confidence ?? '',
          classification_reason: partial.classification_reason || ''
        }
      : demoSource === 'recurring'
        ? { classification_source: 'recurring', classification_confidence: 1, classification_reason: '每月固定排程自動入帳' }
        : demoSource === 'manual'
          ? { classification_source: 'manual', classification_confidence: 1, classification_reason: '用戶手動分類' }
          : partial.status === 'needs_review'
            ? { classification_source: 'gemini', classification_confidence: 0.68, classification_reason: 'Gemini 信心度 68%' }
            : { classification_source: 'merchant_rule', classification_confidence: 1, classification_reason: `商戶規則：${partial.merchant || '商戶'} → ${partial.category || '其他'}` };
    tx.push({
      id: `demo_${seq++}`,
      date: d,
      timestamp: `${d}T${time}:00+08:00`,
      source: 'apple_pay',
      type: 'expense',
      merchant: '商戶',
      merchant_raw: partial.merchant_raw || partial.merchant || '',
      category: '其他',
      amount_orig: partial.amount_orig ?? amountHkd,
      currency: partial.currency || 'HKD',
      fx_rate: partial.fx_rate || 1,
      amount_hkd: amountHkd,
      recovered_hkd: recovered,
      my_share_hkd: Math.round((amountHkd - recovered) * 100) / 100,
      payment_method: partial.payment_method || 'Apple Pay',
      status: partial.status || 'auto',
      note: partial.note || '',
      split_with: partial.split_with || '',
      linked_tx_id: partial.linked_tx_id || '',
      tags: partial.tags || '',
      split_expected_hkd: partial.split_expected_hkd || 0,
      deleted_at: '',
      deleted_by: '',
      ...demoClassification,
      created_at: `${d}T${time}:00+08:00`,
      updated_at: `${d}T${time}:00+08:00`,
      row_version: 1,
      merged_into_id: '',
      refund_of_tx_id: '',
      category_allocations_json: '',
      attachment_refs_json: '',
      client_mutation_id: '',
      ...partial
    });
  };

  // --- Current Month (ym0) rich HK transactions ---
  pushTx(ym0, 1, '08:30', { source: 'recurring', merchant: '住宅月租', category: '居住水電', amount_orig: 8800, payment_method: 'HSBC FPS', status: 'verified', note: '每月固定自動入帳' });
  pushTx(ym0, 1, '09:15', { source: 'octopus', merchant: '港鐵 MTR', merchant_raw: 'MTR CORPORATION', category: '交通', amount_orig: 14.8, payment_method: 'Apple Wallet 八達通' });
  pushTx(ym0, 1, '13:05', { source: 'apple_pay', merchant: '大家樂', merchant_raw: 'CAFE DE CORAL', category: '餐飲', amount_orig: 58, payment_method: 'Apple Pay (HSBC Red)' });
  pushTx(ym0, 2, '08:42', { source: 'apple_pay', merchant: 'Pacific Coffee', merchant_raw: 'PACIFIC COFFEE CENTRAL', category: '餐飲', amount_orig: 42, payment_method: 'Apple Pay (HSBC Red)' });
  pushTx(ym0, 2, '19:45', { source: 'apple_pay', merchant: '壽司郎 Sushiro', merchant_raw: 'SUSHIRO HK', category: '餐飲', amount_orig: 960, recovered_hkd: 640, split_with: 'Abbie', split_expected_hkd: 640, payment_method: 'Apple Pay (HSBC Visa)', note: '3人晚餐 AA，PayMe 已收返 2 位朋友' });
  pushTx(ym0, 3, '10:10', { source: 'octopus', merchant: '八達通增值', merchant_raw: 'OCTOPUS ADD VALUE', type: 'transfer', category: '內部轉帳', amount_orig: 500, payment_method: 'Apple Pay (HSBC Red)', note: '自動識別為內部轉帳，不計入消費' });
  pushTx(ym0, 3, '18:20', { source: 'octopus', merchant: '7-Eleven', merchant_raw: '7-ELEVEN #0412', category: '日用品', amount_orig: 34.5, payment_method: 'Apple Wallet 八達通' });
  pushTx(ym0, 4, '11:30', { source: 'email', merchant: 'OpenAI ChatGPT Plus', merchant_raw: 'OPENAI *CHATGPT SUBSCR', category: '訂閱服務', amount_orig: 20, currency: 'USD', fx_rate: 7.78, amount_hkd: 155.6, payment_method: 'HSBC EveryMile', card_last4: '2222', note: '已合併銀行 Email 帳單' });
  pushTx(ym1, 4, '11:30', { source: 'email', merchant: 'OpenAI ChatGPT Plus', merchant_raw: 'OPENAI *CHATGPT SUBSCR', category: '訂閱服務', amount_orig: 20, currency: 'USD', fx_rate: 7.78, amount_hkd: 155.6, payment_method: 'HSBC EveryMile', card_last4: '2222' });
  pushTx(ym2, 4, '11:30', { source: 'email', merchant: 'OpenAI ChatGPT Plus', merchant_raw: 'OPENAI *CHATGPT SUBSCR', category: '訂閱服務', amount_orig: 20, currency: 'USD', fx_rate: 7.78, amount_hkd: 155.6, payment_method: 'HSBC EveryMile', card_last4: '2222' });
  pushTx(ym0, Math.min(curDay, 6), '09:30', { source: 'email', merchant: 'Spotify Premium', merchant_raw: 'SPOTIFY HK', category: '訂閱服務', amount_orig: 78, payment_method: 'HSBC Red', card_last4: '1111', note: '本月訂閱加價' });
  pushTx(ym1, 6, '09:30', { source: 'email', merchant: 'Spotify Premium', merchant_raw: 'SPOTIFY HK', category: '訂閱服務', amount_orig: 68, payment_method: 'HSBC Red', card_last4: '1111' });
  pushTx(ym0, Math.min(curDay, 5), '14:15', { source: 'apple_pay', merchant: 'Log-On', merchant_raw: 'LOG-ON FESTIVAL WALK', category: '購物', amount_orig: 218, payment_method: 'Citi Cash Back Visa' });
  pushTx(ym1, 12, '18:20', { source: 'apple_pay', merchant: 'Outback Steakhouse', merchant_raw: 'OUTBACK STEAKHOUSE', category: '餐飲', amount_orig: 420, payment_method: 'Citi Cash Back Visa' });
  pushTx(ym0, Math.min(curDay, 4), '20:10', { source: 'apple_pay', merchant: '一蘭拉麵', merchant_raw: 'ICHIRAN RAMEN HK', category: '餐飲', amount_orig: 320, split_with: 'Abbie', split_expected_hkd: 160, recovered_hkd: 0, payment_method: 'Apple Pay (HSBC Red)', note: '2人晚餐（待 Abbie AA）' });
  pushTx(ym0, 5, '08:00', { source: 'recurring', merchant: '網上行光纖寬頻', category: '居住水電', amount_orig: 198, payment_method: 'HSBC 信用卡', status: 'verified' });
  pushTx(ym0, 5, '08:00', { source: 'recurring', type: 'investment', merchant: '月供投資 ETF', category: '投資儲蓄', amount_orig: 3000, payment_method: 'HSBC FPS', status: 'verified', note: '每月固定投資撥備（不計入消費支出）' });
  pushTx(ym0, 5, '12:40', { source: 'octopus', merchant: '譚仔三哥', merchant_raw: 'TAMJAI SAMGOR', category: '餐飲', amount_orig: 54, payment_method: 'Apple Wallet 八達通' });
  pushTx(ym0, Math.min(curDay, 5), '19:15', { source: 'apple_pay', merchant: '一蘭拉麵 澀谷店', merchant_raw: 'ICHIRAN SHIBUYA', category: '餐飲', amount_orig: 3200, currency: 'JPY', fx_rate: 0.052, amount_hkd: 166.4, tags: '東京2026', payment_method: 'AEON Visa Credit Card' });
  pushTx(ym0, 5, '20:15', { source: 'email', merchant: 'HKTVmall', merchant_raw: 'HKTVMALL ONLINE', category: '購物', amount_orig: 648, payment_method: 'HSBC Red', card_last4: '1111', note: '已合併 HSBC 網購通知' });
  pushTx(ym0, Math.min(curDay, 6), '09:00', { source: 'fps', type: 'income', merchant: '公司出糧', merchant_raw: 'SALARY AUTOPAY', category: '收入', amount_orig: 36500, payment_method: 'HSBC FPS', status: 'verified', note: '月薪入帳' });
  pushTx(ym0, Math.min(curDay, 6), '10:30', { source: 'apple_pay', merchant: '成田機場 Express', merchant_raw: 'JR EAST NARITA EXPRESS', category: '交通', amount_orig: 4070, currency: 'JPY', fx_rate: 0.052, amount_hkd: 211.64, tags: '東京2026', payment_method: 'Apple Wallet 八達通' });
  pushTx(ym0, Math.min(curDay, 6), '15:20', { source: 'apple_pay', merchant: 'DON DON DONKI', merchant_raw: 'DONKI CAUSEWAY BAY', category: '日用品', amount_orig: 312.5, payment_method: 'Apple Pay (HSBC Red)' });
  pushTx(ym0, Math.min(curDay, 6), '16:40', { source: 'apple_pay', merchant: '惠康超級市場', merchant_raw: 'WELLCOME HOUSEHOLD', category: '日用品', amount_orig: 240, split_with: 'Abbie', split_expected_hkd: 120, recovered_hkd: 0, tags: '家居日用', payment_method: 'Apple Pay (HSBC Red)', note: '家用補給平分（待收 HK$120）' });
  pushTx(ym0, Math.min(curDay, 7), '13:15', { source: 'payme', merchant: 'PM*KFC KOWLOON', merchant_raw: 'PM*KFC KOWLOON BAY', category: '餐飲', amount_orig: 76, payment_method: 'PayMe', status: 'needs_review', note: 'AI 建議：餐飲 (信心度 68%)' });
  pushTx(ym0, Math.min(curDay, 7), '17:50', { source: 'sms', merchant: 'UNIQ*CENTRAL STORE', merchant_raw: 'HSBC SMS: HKD 598.00 at UNIQ*CENTRAL', category: '購物', amount_orig: 598, payment_method: 'HSBC 信用卡', status: 'needs_review', note: '待確認商戶分類' });
  pushTx(ym0, Math.min(curDay, 7), '19:20', { source: 'payme', type: 'income', merchant: 'PayMe 收款 - Abbie', merchant_raw: 'PayMe from Abbie Chan HKD 280.00', category: '收入', amount_orig: 280, payment_method: 'PayMe', status: 'needs_review', note: '待確認是否 AA 找數' });

  // Additional mid-month realistic items if curDay >= 10
  if (curDay >= 10) {
    pushTx(ym0, 9, '19:30', { source: 'apple_pay', merchant: '惠康 Wellcome', merchant_raw: 'WELLCOME SUPERMARKET', category: '日用品', amount_orig: 245.8, payment_method: 'Apple Pay (HSBC Red)' });
    pushTx(ym0, 10, '21:10', { source: 'apple_pay', merchant: 'MCL Cinema 戲院', merchant_raw: 'MCL CINEMA K11', category: '娛樂社交', amount_orig: 260, payment_method: 'Apple Pay (HSBC Visa)' });
  }
  if (curDay >= 15) {
    pushTx(ym0, 12, '08:00', { source: 'recurring', merchant: 'Netflix 標準方案', category: '訂閱服務', amount_orig: 88, payment_method: 'HSBC 信用卡', status: 'verified' });
    pushTx(ym0, 15, '08:00', { source: 'recurring', merchant: 'Apple iCloud+ 200GB', category: '訂閱服務', amount_orig: 23, payment_method: 'Apple Pay', status: 'verified' });
  }
  if (curDay >= 20) {
    pushTx(ym0, 18, '14:20', { source: 'email', merchant: 'Amazon Japan', merchant_raw: 'AMAZON.CO.JP', category: '購物', amount_orig: 12800, currency: 'JPY', fx_rate: 0.052, amount_hkd: 665.6, payment_method: 'HSBC EveryMile', card_last4: '2222' });
    pushTx(ym0, 20, '08:00', { source: 'recurring', merchant: '24/7 Fitness 會籍', category: '醫療健康', amount_orig: 520, payment_method: 'HSBC Red', card_last4: '1111', status: 'verified' });
  }

  // --- Previous Month (ym1) ---
  pushTx(ym1, 1, '08:30', { source: 'recurring', merchant: '住宅月租', category: '居住水電', amount_orig: 8800, payment_method: 'HSBC FPS' });
  pushTx(ym1, 3, '09:00', { source: 'fps', type: 'income', merchant: '公司出糧', category: '收入', amount_orig: 36500, payment_method: 'HSBC FPS' });
  pushTx(ym1, 4, '13:10', { source: 'apple_pay', merchant: '大家樂', category: '餐飲', amount_orig: 62, payment_method: 'Apple Pay' });
  pushTx(ym1, 5, '08:00', { source: 'recurring', type: 'investment', merchant: '月供投資 ETF', category: '投資儲蓄', amount_orig: 3000, payment_method: 'HSBC FPS', status: 'verified' });
  pushTx(ym1, 7, '19:40', { source: 'apple_pay', merchant: '海底撈火鍋', category: '餐飲', amount_orig: 1480, recovered_hkd: 1110, payment_method: 'Apple Pay', note: '4人聚餐 AA' });
  pushTx(ym1, 9, '18:10', { source: 'octopus', merchant: '港鐵 MTR', category: '交通', amount_orig: 420, payment_method: 'Apple Wallet 八達通' });
  pushTx(ym1, 11, '16:00', { source: 'apple_pay', merchant: 'Uniqlo', category: '購物', amount_orig: 890, payment_method: 'Apple Pay' });
  pushTx(ym1, 14, '12:30', { source: 'apple_pay', merchant: 'Starbucks', category: '餐飲', amount_orig: 185, payment_method: 'Apple Pay' });
  pushTx(ym1, 16, '20:00', { source: 'email', merchant: 'HKTVmall', category: '日用品', amount_orig: 720, payment_method: 'HSBC 信用卡' });
  pushTx(ym1, 21, '15:00', { source: 'apple_pay', merchant: '百老匯戲院 & 晚餐', category: '娛樂社交', amount_orig: 680, payment_method: 'Apple Pay' });
  pushTx(ym1, 22, '15:00', { source: 'email', merchant: '東京新宿酒店', merchant_raw: 'HOTEL GRACERY SHINJUKU', category: '旅行', amount_orig: 1800, tags: '東京2026', payment_method: 'HSBC 信用卡' });
  pushTx(ym1, 24, '11:00', { source: 'recurring', merchant: '訂閱組合 (Netflix/iCloud/寬頻/Gym)', category: '訂閱服務', amount_orig: 829, payment_method: 'HSBC 信用卡' });
  pushTx(ym1, 27, '18:30', { source: 'octopus', merchant: '惠康 Wellcome', category: '日用品', amount_orig: 460, payment_method: 'Apple Wallet 八達通' });

  // --- Earlier Months (ym2..ym11) for 6-month / 12-month YTD analytics ---
  const historyProfiles = [
    { ym: ym2, income: 36500, rent: 8800, food: 3420, shop: 1950, trans: 680, life: 1320, sub: 810, invest: 3000 },
    { ym: ym3, income: 35000, rent: 8800, food: 3890, shop: 1120, trans: 710, life: 1190, sub: 810, invest: 3000 },
    { ym: ym4, income: 35000, rent: 8800, food: 3150, shop: 2640, trans: 650, life: 1410, sub: 790, invest: 3000 },
    { ym: ym5, income: 35000, rent: 8800, food: 3620, shop: 980, trans: 720, life: 1250, sub: 790, invest: 3000 },
    { ym: ym6, income: 35000, rent: 8800, food: 3380, shop: 1420, trans: 690, life: 1180, sub: 790, invest: 3000 },
    { ym: ym7, income: 35000, rent: 8800, food: 3540, shop: 1750, trans: 640, life: 1290, sub: 790, invest: 3000 },
    { ym: ym8, income: 35000, rent: 8800, food: 3290, shop: 1080, trans: 610, life: 1150, sub: 770, invest: 3000 },
    { ym: ym9, income: 35000, rent: 8800, food: 3710, shop: 2180, trans: 700, life: 1340, sub: 770, invest: 3000 },
    { ym: ym10, income: 35000, rent: 8800, food: 3480, shop: 1310, trans: 660, life: 1220, sub: 770, invest: 3000 },
    { ym: ym11, income: 35000, rent: 8800, food: 3920, shop: 2450, trans: 740, life: 1480, sub: 770, invest: 3000 }
  ];

  for (const h of historyProfiles) {
    pushTx(h.ym, 1, '09:00', { source: 'fps', type: 'income', merchant: '公司出糧', category: '收入', amount_orig: h.income, payment_method: 'HSBC FPS' });
    pushTx(h.ym, 2, '08:30', { source: 'recurring', merchant: '住宅月租', category: '居住水電', amount_orig: h.rent, payment_method: 'HSBC FPS' });
    pushTx(h.ym, 5, '08:00', { source: 'recurring', type: 'investment', merchant: '月供投資 ETF', category: '投資儲蓄', amount_orig: h.invest, payment_method: 'HSBC FPS', status: 'verified' });
    pushTx(h.ym, 8, '19:00', { source: 'apple_pay', merchant: '日常餐飲匯總', category: '餐飲', amount_orig: h.food, payment_method: 'Apple Pay' });
    pushTx(h.ym, 14, '15:30', { source: 'email', merchant: '網購與服飾', category: '購物', amount_orig: h.shop, payment_method: 'HSBC 信用卡' });
    pushTx(h.ym, 18, '09:10', { source: 'octopus', merchant: '港鐵及巴士交通', category: '交通', amount_orig: h.trans, payment_method: 'Apple Wallet 八達通' });
    pushTx(h.ym, 22, '18:20', { source: 'apple_pay', merchant: '超市及日用品', category: '日用品', amount_orig: h.life, payment_method: 'Apple Pay' });
    pushTx(h.ym, 25, '08:00', { source: 'recurring', merchant: '固定訂閱與會籍', category: '訂閱服務', amount_orig: h.sub, payment_method: 'HSBC 信用卡' });
  }

  pushTx(ym0, Math.min(curDay, 8), '18:40', {
    source: 'apple_pay', merchant: '超市及晚餐混合消費', merchant_raw: 'WELLCOME + CAFE', category: '餐飲',
    amount_orig: 600, recovered_hkd: 200, split_with: 'Abbie', split_expected_hkd: 200,
    payment_method: 'Apple Pay (HSBC Red)', status: 'verified',
    note: 'Demo 一筆多分類：餐飲 HK$420、日用品 HK$180',
    category_allocations_json: JSON.stringify([
      { category: '餐飲', amount_hkd: 420 },
      { category: '日用品', amount_hkd: 180 }
    ]),
    classification_source: 'manual', classification_confidence: 1, classification_reason: '用戶手動拆分分類'
  });
  const refundOriginal = tx[tx.length - 1];
  pushTx(ym0, Math.min(curDay, 9), '10:15', {
    source: 'email', type: 'refund', merchant: '超市及晚餐混合消費退款', merchant_raw: 'WELLCOME REFUND', category: '餐飲',
    amount_orig: 60, payment_method: 'Apple Pay (HSBC Red)', status: 'verified',
    note: 'Demo 退款已連結原消費', refund_of_tx_id: refundOriginal.id,
    category_allocations_json: JSON.stringify([
      { category: '餐飲', amount_hkd: 42 },
      { category: '日用品', amount_hkd: 18 }
    ]),
    classification_source: 'manual', classification_confidence: 1, classification_reason: '用戶連結退款'
  });

  const nowMs = referenceDate.getTime();
  const isoMinutesAgo = (minutes) => new Date(nowMs - minutes * 60000).toISOString();
  pushTx(ym0, Math.min(curDay, 8), '12:20', {
    source: 'apple_pay',
    merchant: '已刪除示範帳目',
    category: '餐飲',
    amount_orig: 88,
    payment_method: 'Apple Pay (HSBC Red)',
    status: 'verified',
    note: 'Demo 回收桶示範，可還原或明確確認永久清除',
    deleted_at: isoMinutesAgo(60 * 26),
    deleted_by: 'user'
  });

  const automationEvents = [
    { id: 'demo_evt_gmail_sync', occurred_at: isoMinutesAgo(8), source: 'gmail', event_type: 'sync_completed', status: 'success', tx_id: '', source_ref_hash: '', added_count: 1, merged_count: 1, skipped_count: 2, duration_ms: 1840, error_code: '', details_json: JSON.stringify({ stage: 'gmail_sync_completed' }) },
    { id: 'demo_evt_gmail_created', occurred_at: isoMinutesAgo(9), source: 'gmail', event_type: 'created', status: 'success', tx_id: '', source_ref_hash: 'demo', added_count: 1, merged_count: 0, skipped_count: 0, duration_ms: 320, error_code: '', details_json: '{}' },
    { id: 'demo_evt_wallet_created', occurred_at: isoMinutesAgo(42), source: 'apple_wallet', event_type: 'created', status: 'success', tx_id: '', source_ref_hash: 'demo', added_count: 1, merged_count: 0, skipped_count: 0, duration_ms: 210, error_code: '', details_json: '{}' },
    { id: 'demo_evt_sms_skipped', occurred_at: isoMinutesAgo(180), source: 'sms', event_type: 'skipped', status: 'success', tx_id: '', source_ref_hash: 'demo', added_count: 0, merged_count: 0, skipped_count: 1, duration_ms: 90, error_code: '', details_json: JSON.stringify({ reason: '非交易通知' }) },
    { id: 'demo_evt_recurring', occurred_at: isoMinutesAgo(125), source: 'recurring', event_type: 'sync_completed', status: 'success', tx_id: '', source_ref_hash: '', added_count: 0, merged_count: 0, skipped_count: 3, duration_ms: 640, error_code: '', details_json: JSON.stringify({ stage: 'recurring_check_completed' }) },
    { id: 'demo_evt_telegram_ok', occurred_at: isoMinutesAgo(50), source: 'telegram', event_type: 'created', status: 'success', tx_id: '', source_ref_hash: '', added_count: 0, merged_count: 0, skipped_count: 0, duration_ms: 280, error_code: '', details_json: JSON.stringify({ kind: 'new_transaction' }) },
    { id: 'demo_evt_telegram_failed', occurred_at: isoMinutesAgo(35), source: 'telegram', event_type: 'failed', status: 'failed', tx_id: '', source_ref_hash: '', added_count: 0, merged_count: 0, skipped_count: 0, duration_ms: 900, error_code: 'Demo：Telegram 最近一次通知失敗', details_json: JSON.stringify({ kind: 'budget_alert' }) },
    { id: 'demo_evt_ocr', occurred_at: isoMinutesAgo(1440), source: 'receipt_ocr', event_type: 'created', status: 'success', tx_id: '', source_ref_hash: '', added_count: 0, merged_count: 0, skipped_count: 0, duration_ms: 2400, error_code: '', details_json: JSON.stringify({ category: '餐飲', confidence: 0.92 }) }
  ];
  const auditLog = [
    {
      id: 'demo_aud_delete',
      occurred_at: isoMinutesAgo(60 * 26),
      actor: 'user',
      action: 'delete_transaction',
      entity_type: 'transaction',
      entity_id: tx[tx.length - 1].id,
      action_group_id: 'demo_act_delete',
      before_json: JSON.stringify({ deleted_at: '', deleted_by: '' }),
      after_json: JSON.stringify({ deleted_at: isoMinutesAgo(60 * 26), deleted_by: 'user' }),
      undo_expires_at: new Date(nowMs + 29 * 86400000).toISOString(),
      reverted_at: '',
      details_json: JSON.stringify({ message: 'Demo 軟刪除示範' })
    }
  ];

  const nwMonths = [
    { ym: ym5, cash: 112000, usdCash: 10000, mpf: 84000, cardDebt: 8400, loanDebt: 32000, ibkrNavUsd: 29800 },
    { ym: ym4, cash: 118500, usdCash: 10500, mpf: 86500, cardDebt: 9200, loanDebt: 29000, ibkrNavUsd: 31200 },
    { ym: ym3, cash: 121200, usdCash: 11000, mpf: 88800, cardDebt: 7800, loanDebt: 26000, ibkrNavUsd: 33400 },
    { ym: ym2, cash: 129000, usdCash: 11500, mpf: 91200, cardDebt: 8900, loanDebt: 23000, ibkrNavUsd: 35800 },
    { ym: ym1, cash: 134600, usdCash: 12000, mpf: 93800, cardDebt: 7600, loanDebt: 20000, ibkrNavUsd: 37400 },
    { ym: ym0, cash: 142400, usdCash: 12000, mpf: 96500, cardDebt: 6950, loanDebt: 17000, ibkrNavUsd: 39200 }
  ];
  const demoUsdRate = 7.78;
  const netWorthSnapshots = [];
  nwMonths.forEach((m) => {
    const snapDate = clampDay(m.ym, Math.min(curDay, 28));
    const ts = `${snapDate}T21:00:00+08:00`;
    netWorthSnapshots.push(
      { id: `nw_${m.ym}_cash`, ym: m.ym, date: snapDate, account_name: 'HSBC 儲蓄戶口', kind: 'cash', currency: 'HKD', amount_orig: m.cash, fx_rate: 1, balance_hkd: m.cash, source: 'manual', note: '', updated_at: ts },
      { id: `nw_${m.ym}_usd`, ym: m.ym, date: snapDate, account_name: '美元定期存款', kind: 'cash', currency: 'USD', amount_orig: m.usdCash, fx_rate: demoUsdRate, balance_hkd: Math.round(m.usdCash * demoUsdRate * 100) / 100, source: 'manual', note: '3 個月高息定存', updated_at: ts },
      { id: `nw_${m.ym}_mpf`, ym: m.ym, date: snapDate, account_name: '強積金 MPF', kind: 'fixed', currency: 'HKD', amount_orig: m.mpf, fx_rate: 1, balance_hkd: m.mpf, source: 'manual', note: '', updated_at: ts },
      { id: `nw_${m.ym}_card`, ym: m.ym, date: snapDate, account_name: '信用卡未找數結欠', kind: 'credit_card', currency: 'HKD', amount_orig: m.cardDebt, fx_rate: 1, balance_hkd: m.cardDebt, source: 'manual', note: '', updated_at: ts },
      { id: `nw_${m.ym}_loan`, ym: m.ym, date: snapDate, account_name: '低息私人分期', kind: 'loan', currency: 'HKD', amount_orig: m.loanDebt, fx_rate: 1, balance_hkd: m.loanDebt, source: 'manual', note: '', updated_at: ts }
    );
  });

  const demoIbkrHoldings = [
    { symbol: 'SGOV', exchange: 'US ETF', shares: 220, priceUsd: 100.55, marketValueUsd: 22121.0, marketValueHkd: Math.round(22121.0 * demoUsdRate * 100) / 100, weightPct: 57.5 },
    { symbol: 'VGSH', exchange: 'US ETF', shares: 185, priceUsd: 57.48, marketValueUsd: 10633.8, marketValueHkd: Math.round(10633.8 * demoUsdRate * 100) / 100, weightPct: 27.7 },
    { symbol: 'SPYL', exchange: 'LSEETF', shares: 310, priceUsd: 18.35, marketValueUsd: 5688.5, marketValueHkd: Math.round(5688.5 * demoUsdRate * 100) / 100, weightPct: 14.8 }
  ];
  const demoHoldingsUsd = 38443.3;
  const demoCashUsd = 510.2;
  const demoCashHkd = 1860;
  const demoNavUsd = Math.round((demoHoldingsUsd + demoCashUsd + demoCashHkd / demoUsdRate) * 100) / 100;
  const demoNavHkd = Math.round(demoNavUsd * demoUsdRate * 100) / 100;
  const demoContribUsd = 37200;
  const demoPnlUsd = Math.round((demoNavUsd - demoContribUsd) * 100) / 100;

  const ibkrPortfolio = {
    source: 'ibkr_sheet',
    syncedAt: isoMinutesAgo(18),
    usdToHkd: demoUsdRate,
    navUsd: demoNavUsd,
    navHkd: demoNavHkd,
    holdingsValueUsd: demoHoldingsUsd,
    holdingsValueHkd: Math.round(demoHoldingsUsd * demoUsdRate * 100) / 100,
    cashUsd: demoCashUsd,
    cashUsdHkd: Math.round(demoCashUsd * demoUsdRate * 100) / 100,
    cashHkd: demoCashHkd,
    totalCashHkd: Math.round((demoCashUsd * demoUsdRate + demoCashHkd) * 100) / 100,
    netContributionUsd: demoContribUsd,
    netContributionHkd: Math.round(demoContribUsd * demoUsdRate * 100) / 100,
    unrealizedPnlUsd: demoPnlUsd,
    unrealizedPnlHkd: Math.round(demoPnlUsd * demoUsdRate * 100) / 100,
    unrealizedReturnPct: Math.round((demoPnlUsd / demoContribUsd) * 10000) / 100,
    holdings: demoIbkrHoldings,
    monthlyNav: nwMonths.slice(0, 5).map((m, idx) => ({
      ym: m.ym,
      netContributionUsd: 28500 + idx * 2100,
      navUsd: m.ibkrNavUsd,
      navHkd: Math.round(m.ibkrNavUsd * demoUsdRate * 100) / 100
    }))
  };

  const balanceSheetConfig = {
    includePendingAA: false,
    includeUnpaidStatements: false,
    includeIbkrPortfolio: true,
    targetAllocation: {
      cash: 35,
      investment: 50,
      fixed: 15,
      receivable: 0
    },
    loans: [
      {
        id: 'loan_demo_personal',
        name: '低息私人分期',
        accountName: '低息私人分期',
        remainingPrincipalHkd: 17000,
        annualRatePct: 2.8,
        monthlyPaymentHkd: 3040,
        repaymentDay: 15,
        paymentAccount: 'HSBC 儲蓄戶口',
        category: '其他',
        autoRun: false,
        lastRunYm: ym1,
        updatedAt: `${ym0}-01T09:00:00+08:00`
      }
    ]
  };

  return {
    transactions: tx.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)),
    automationEvents,
    auditLog,
    lastGmailSync: isoMinutesAgo(8),
    rules: structuredClone(DEFAULT_MERCHANT_RULES),
    budgets: structuredClone(DEFAULT_BUDGETS),
    recurring: structuredClone(DEFAULT_RECURRING),
    accounts: structuredClone(DEFAULT_ACCOUNTS),
    categories: structuredClone(DEFAULT_CATEGORIES),
    statements: [],
    netWorthSnapshots,
    balanceSheetConfig,
    ibkrPortfolio,
    ibkrSheetId: 'demo-ibkr-sheet',
    savedViews: [
      { id: 'demo_view_review', name: '待核對', filters: { scope: 'all', onlyReview: true, showTransfers: true } },
      { id: 'demo_view_large', name: '大額消費', filters: { scope: 'all', type: 'expense', minAmountHkd: 1000, showTransfers: false } }
    ],
    lastBackupAt: new Date(nowMs - 6 * 86400000).toISOString(),
    monthCloseChecks: {},
    defaultTripTag: ''
  };
}

export { DEFAULT_CATEGORIES };
