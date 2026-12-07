/**
 * Auto Ledger — Google Apps Script Backend
 *
 * 1. Open your Google Sheet -> Extensions -> Apps Script
 * 2. Paste this entire file into Code.gs and save.
 * 3. Run `setupSpreadsheet()` once to initialize all 5 sheets & HK starter rules.
 * 4. Go to Project Settings -> Script Properties and add:
 *      - API_TOKEN: your secret password/token (e.g. my-secret-token-2026)
 *      - GEMINI_API_KEY: (optional) your Gemini API key from aistudio.google.com
 * 5. Deploy -> New deployment -> Web app -> Execute as: Me, Who has access: Anyone.
 * 6. Run `installTriggers()` once to enable 10-min Gmail sync & daily recurring billing.
 */

const SHEETS = {
  TX: 'Transactions',
  RULES: 'MerchantRules',
  BUDGETS: 'Budgets',
  RECURRING: 'Recurring',
  SETTINGS: 'Settings'
};

const CATEGORIES = [
  '餐飲', '交通', '購物', '日用品', '娛樂社交',
  '訂閱服務', '居住水電', '醫療健康', '旅行', '其他'
];

const FALLBACK_FX = {
  HKD: 1, USD: 7.78, JPY: 0.052, GBP: 9.88, EUR: 8.45, TWD: 0.242, CNY: 1.07
};

/* ==================== Setup & Triggers ==================== */

function setupSpreadsheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const txHeaders = [
    'id', 'timestamp', 'date', 'source', 'type', 'merchant', 'merchant_raw',
    'category', 'amount_orig', 'currency', 'fx_rate', 'amount_hkd',
    'my_share_hkd', 'recovered_hkd', 'payment_method', 'status', 'note',
    'dedup_key', 'source_ref'
  ];
  ensureSheet_(ss, SHEETS.TX, txHeaders, '#0F172A');

  const ruleHeaders = [
    'id', 'pattern', 'match_type', 'category', 'type', 'normalized_name', 'hit_count', 'updated_at'
  ];
  const ruleSheet = ensureSheet_(ss, SHEETS.RULES, ruleHeaders, '#1E1B4B');
  if (ruleSheet.getLastRow() <= 1) {
    const now = new Date().toISOString();
    const starterRules = [
      ['MTR', 'contains', '交通', 'expense', '港鐵 MTR'],
      ['KMB', 'contains', '交通', 'expense', '九巴 KMB'],
      ['CITYBUS', 'contains', '交通', 'expense', '城巴 Citybus'],
      ['LONG WIN', 'contains', '交通', 'expense', '龍運巴士'],
      ['UBER', 'contains', '交通', 'expense', 'Uber'],
      ['TAXI', 'contains', '交通', 'expense', '的士'],
      ['7-ELEVEN', 'contains', '日用品', 'expense', '7-Eleven'],
      ['CIRCLE K', 'contains', '日用品', 'expense', 'Circle K'],
      ['WELLCOME', 'contains', '日用品', 'expense', '惠康 Wellcome'],
      ['PARKNSHOP', 'contains', '日用品', 'expense', '百佳 PARKnSHOP'],
      ['MARKET PLACE', 'contains', '日用品', 'expense', 'Market Place'],
      ['DON DON DONKI', 'contains', '日用品', 'expense', 'DON DON DONKI'],
      ['HKTVMALL', 'contains', '購物', 'expense', 'HKTVmall'],
      ['UNIQLO', 'contains', '購物', 'expense', 'Uniqlo'],
      ['APPLE STORE', 'contains', '購物', 'expense', 'Apple Store'],
      ['AMAZON', 'contains', '購物', 'expense', 'Amazon'],
      ['TAOBAO', 'contains', '購物', 'expense', '淘寶 Taobao'],
      ['STARBUCKS', 'contains', '餐飲', 'expense', 'Starbucks'],
      ['PACIFIC COFFEE', 'contains', '餐飲', 'expense', 'Pacific Coffee'],
      ['CAFE DE CORAL', 'contains', '餐飲', 'expense', '大家樂'],
      ['FAIRWOOD', 'contains', '餐飲', 'expense', '大快活'],
      ['MAXIM', 'contains', '餐飲', 'expense', '美心'],
      ['TAMJAI', 'contains', '餐飲', 'expense', '譚仔三哥'],
      ['SAMGOR', 'contains', '餐飲', 'expense', '譚仔三哥'],
      ['SUSHIRO', 'contains', '餐飲', 'expense', '壽司郎 Sushiro'],
      ['MCDONALD', 'contains', '餐飲', 'expense', '麥當勞'],
      ['GENKI', 'contains', '餐飲', 'expense', '元気壽司'],
      ['DELIVEROO', 'contains', '餐飲', 'expense', 'Deliveroo'],
      ['FOODPANDA', 'contains', '餐飲', 'expense', 'foodpanda'],
      ['KEETA', 'contains', '餐飲', 'expense', 'Keeta'],
      ['NETFLIX', 'contains', '訂閱服務', 'expense', 'Netflix'],
      ['SPOTIFY', 'contains', '訂閱服務', 'expense', 'Spotify'],
      ['ICLOUD', 'contains', '訂閱服務', 'expense', 'Apple iCloud+'],
      ['APPLE.COM/BILL', 'contains', '訂閱服務', 'expense', 'Apple 訂閱'],
      ['OPENAI', 'contains', '訂閱服務', 'expense', 'OpenAI ChatGPT'],
      ['YOUTUBE', 'contains', '訂閱服務', 'expense', 'YouTube Premium'],
      ['MCL', 'contains', '娛樂社交', 'expense', 'MCL Cinema'],
      ['BROADWAY', 'contains', '娛樂社交', 'expense', '百老匯戲院'],
      ['OCTOPUS ADD VALUE', 'contains', '內部轉帳', 'transfer', '八達通增值'],
      ['八達通增值', 'contains', '內部轉帳', 'transfer', '八達通增值'],
      ['PAYME TOP', 'contains', '內部轉帳', 'transfer', 'PayMe 增值'],
      ['CARD PAYMENT', 'contains', '內部轉帳', 'transfer', '信用卡還款']
    ];
    const rows = starterRules.map((r, idx) => [
      'rule_' + (idx + 1), r[0], r[1], r[2], r[3], r[4], 0, now
    ]);
    ruleSheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  }

  const budgetHeaders = ['category', 'monthly_limit_hkd', 'alert_threshold_pct'];
  const budgetSheet = ensureSheet_(ss, SHEETS.BUDGETS, budgetHeaders, '#064E3B');
  if (budgetSheet.getLastRow() <= 1) {
    const defaults = [
      ['餐飲', 4500, 80],
      ['交通', 1200, 80],
      ['購物', 2500, 80],
      ['日用品', 1800, 80],
      ['娛樂社交', 1500, 80],
      ['訂閱服務', 800, 80],
      ['居住水電', 9500, 90],
      ['醫療健康', 1000, 80],
      ['旅行', 3000, 80],
      ['其他', 1000, 80]
    ];
    budgetSheet.getRange(2, 1, defaults.length, 3).setValues(defaults);
  }

  const recHeaders = [
    'id', 'name', 'day_of_month', 'amount', 'currency',
    'category', 'type', 'payment_method', 'active', 'last_run_ym'
  ];
  ensureSheet_(ss, SHEETS.RECURRING, recHeaders, '#312E81');

  const setHeaders = ['key', 'value'];
  const setSheet = ensureSheet_(ss, SHEETS.SETTINGS, setHeaders, '#1E293B');
  if (setSheet.getLastRow() <= 1) {
    setSheet.getRange(2, 1, 2, 2).setValues([
      ['last_gmail_sync', ''],
      ['currency_base', 'HKD']
    ]);
  }
}

function ensureSheet_(ss, name, headers, headerBg) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    const hdrRange = sheet.getRange(1, 1, 1, headers.length);
    hdrRange.setBackground(headerBg).setFontColor('#F8FAFC').setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function installTriggers() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    const fn = existing[i].getHandlerFunction();
    if (fn === 'syncHsbcPaymeEmails' || fn === 'runDailyRecurringCheck') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }
  ScriptApp.newTrigger('syncHsbcPaymeEmails').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('runDailyRecurringCheck').timeBased().everyDays(1).atHour(8).create();
}

/* ==================== Web App Endpoints ==================== */

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    verifyToken_(params.token);
    const action = params.action || 'ping';
    return jsonResponse_(routeAction_(action, params));
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    verifyToken_(body.token);
    const action = body.action || 'ingest';
    const payload = body.payload !== undefined ? body.payload : body;
    return jsonResponse_(routeAction_(action, payload));
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  }
}

function verifyToken_(provided) {
  const expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!expected) {
    throw new Error('尚未於 Script Properties 設定 API_TOKEN');
  }
  if (!provided || String(provided).trim() !== String(expected).trim()) {
    throw new Error('API Token 驗證失敗');
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function routeAction_(action, payload) {
  switch (action) {
    case 'ping':
      return { ok: true, status: 'connected', serverTime: new Date().toISOString() };
    case 'bootstrap':
      return {
        ok: true,
        transactions: readObjects_(SHEETS.TX).reverse(),
        rules: readObjects_(SHEETS.RULES),
        budgets: readObjects_(SHEETS.BUDGETS),
        recurring: readObjects_(SHEETS.RECURRING),
        lastSync: getSetting_('last_gmail_sync')
      };
    case 'ingest':
      return processIncomingTransaction_(payload);
    case 'addTransaction':
      return addManualTransaction_(payload);
    case 'updateTransaction':
      return updateTransactionById_(payload.id, payload.updates || {}, !!payload.learnRule);
    case 'deleteTransaction':
      deleteById_(SHEETS.TX, payload.id);
      return { ok: true };
    case 'saveBudgets':
      return { ok: true, budgets: replaceBudgets_(payload.budgets || []) };
    case 'saveRecurring':
      return { ok: true, recurring: replaceRecurring_(payload.recurring || []) };
    case 'saveRule':
      return { ok: true, rules: upsertRule_(payload) };
    case 'deleteRule':
      deleteRule_(payload.id, payload.pattern);
      return { ok: true, rules: readObjects_(SHEETS.RULES) };
    case 'syncGmail':
      return syncHsbcPaymeEmails();
    case 'generateInsight':
      return generateMonthlyInsight_(payload.yearMonth);
    default:
      throw new Error('未知的操作類型: ' + action);
  }
}

/* ==================== Ingestion, Dedup & Classification ==================== */

function processIncomingTransaction_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    let parsed = null;

    // Raw SMS or Email body sent from iPhone Shortcut or Gmail
    if (payload.raw_text || payload.sms || payload.text) {
      const txt = payload.raw_text || payload.sms || payload.text;
      parsed = parseHsbcOrPaymeText_(txt, payload.subject || '');
      if (!parsed) {
        parsed = parseWithGeminiFallback_(txt, payload.subject || '');
      }
      if (!parsed) {
        return { ok: true, skipped: true, reason: '未能識別為有效銀行交易通知' };
      }
      if (payload.source) parsed.source = payload.source;
      if (payload.source_ref) parsed.source_ref = payload.source_ref;
      if (payload.timestamp) parsed.timestamp = payload.timestamp;
    } else {
      // Structured payload from iPhone Shortcuts (Apple Pay / Octopus)
      const amt = parseAmount_(payload.amount !== undefined ? payload.amount : payload.amount_orig);
      const cardName = String(payload.card || payload.payment_method || '');
      const isOctopus = cardName.toLowerCase().includes('octopus') || cardName.includes('八達通') || payload.source === 'octopus';
      const merchantRaw = String(payload.merchant || payload.merchant_raw || 'Apple Pay 消費').trim();
      const transferType = detectTransferType_(merchantRaw, cardName);

      parsed = {
        source: payload.source || (isOctopus ? 'octopus' : 'apple_pay'),
        type: payload.type || transferType || 'expense',
        merchant: normalizeMerchant_(merchantRaw),
        merchant_raw: merchantRaw,
        amount_orig: amt,
        currency: String(payload.currency || 'HKD').toUpperCase(),
        payment_method: cardName || (isOctopus ? 'Apple Wallet 八達通' : 'Apple Pay'),
        category_hint: transferType ? '內部轉帳' : payload.category,
        source_ref: payload.source_ref || '',
        timestamp: payload.timestamp || new Date().toISOString(),
        note: payload.note || ''
      };
    }

    if (!parsed.amount_orig || parsed.amount_orig <= 0) {
      return { ok: true, skipped: true, reason: '金額為 0，已略過' };
    }

    const fx = convertToHkd_(parsed.amount_orig, parsed.currency || 'HKD');
    const ts = parsed.timestamp || new Date().toISOString();
    const dateStr = formatDateHkt_(new Date(ts));

    const incoming = {
      id: 'tx_' + Utilities.getUuid().slice(0, 8),
      timestamp: ts,
      date: dateStr,
      source: parsed.source || 'manual',
      type: parsed.type || 'expense',
      merchant: parsed.merchant || '未知商戶',
      merchant_raw: parsed.merchant_raw || parsed.merchant || '',
      category: parsed.category_hint || '',
      amount_orig: parsed.amount_orig,
      currency: parsed.currency || 'HKD',
      fx_rate: fx.fx_rate,
      amount_hkd: fx.amount_hkd,
      my_share_hkd: fx.amount_hkd,
      recovered_hkd: 0,
      payment_method: parsed.payment_method || '',
      status: 'auto',
      note: parsed.note || '',
      dedup_key: dateStr + '_' + fx.amount_hkd.toFixed(2),
      source_ref: parsed.source_ref || ''
    };

    // Deduplication check against recent rows
    const recentRows = readObjects_(SHEETS.TX).slice(-120);
    const dup = findDuplicate_(incoming, recentRows);
    if (dup) {
      const mergedNote = appendNote_(dup.note, '已合併 ' + incoming.source);
      const updates = { note: mergedNote };
      if ((!dup.merchant || dup.merchant.indexOf('HSBC') === 0) && incoming.merchant && incoming.merchant.indexOf('HSBC') !== 0) {
        updates.merchant = incoming.merchant;
      }
      updateTransactionById_(dup.id, updates, false);
      return { ok: true, action: 'merged', id: dup.id };
    }

    // Classification (MerchantRules -> Gemini -> Fallback)
    if (incoming.type === 'transfer') {
      incoming.category = '內部轉帳';
      incoming.status = 'auto';
    } else if (incoming.type === 'income') {
      incoming.category = '收入';
      incoming.status = 'auto';
    } else if (!incoming.category) {
      const cls = classifyTransaction_(incoming.merchant, incoming.merchant_raw, incoming.amount_hkd);
      incoming.category = cls.category;
      if (cls.normalized_name) incoming.merchant = cls.normalized_name;
      if (cls.type) incoming.type = cls.type;
      incoming.status = cls.confidence < 0.75 ? 'needs_review' : 'auto';
    }

    appendObject_(SHEETS.TX, incoming);
    return { ok: true, action: 'created', transaction: incoming };
  } finally {
    lock.releaseLock();
  }
}

function addManualTransaction_(payload) {
  const fx = convertToHkd_(payload.amount_orig || 0, payload.currency || 'HKD');
  const rec = Math.min(fx.amount_hkd, Math.max(0, Number(payload.recovered_hkd) || 0));
  const ts = payload.timestamp || new Date().toISOString();
  const dateStr = payload.date || formatDateHkt_(new Date(ts));
  const tx = {
    id: 'tx_' + Utilities.getUuid().slice(0, 8),
    timestamp: ts,
    date: dateStr,
    source: payload.source || 'manual',
    type: payload.type || 'expense',
    merchant: payload.merchant || '手動記帳',
    merchant_raw: payload.merchant || '',
    category: payload.type === 'income' ? '收入' : (payload.type === 'transfer' ? '內部轉帳' : (payload.category || '其他')),
    amount_orig: Number(payload.amount_orig) || 0,
    currency: payload.currency || 'HKD',
    fx_rate: fx.fx_rate,
    amount_hkd: fx.amount_hkd,
    my_share_hkd: Math.round((fx.amount_hkd - rec) * 100) / 100,
    recovered_hkd: rec,
    payment_method: payload.payment_method || '手動補記',
    status: 'verified',
    note: payload.note || '',
    dedup_key: dateStr + '_' + fx.amount_hkd.toFixed(2),
    source_ref: ''
  };
  appendObject_(SHEETS.TX, tx);
  return { ok: true, transaction: tx };
}

function classifyTransaction_(merchant, rawText, amountHkd) {
  const rules = readObjects_(SHEETS.RULES);
  const target = String(merchant || '').toLowerCase();
  const combined = (target + ' ' + String(rawText || '').toLowerCase());

  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (!r.pattern) continue;
    const pat = String(r.pattern).trim();
    const mt = r.match_type || 'contains';
    let matched = false;
    if (mt === 'exact') matched = target === pat.toLowerCase();
    else if (mt === 'regex') {
      try { matched = new RegExp(pat, 'i').test(combined); } catch (e) { matched = false; }
    } else {
      matched = combined.indexOf(pat.toLowerCase()) !== -1;
    }
    if (matched) {
      incrementRuleHit_(r.id);
      return {
        category: r.category || '其他',
        normalized_name: r.normalized_name || '',
        type: r.type || 'expense',
        confidence: 1.0
      };
    }
  }

  const aiRes = classifyWithGemini_(merchant, rawText, amountHkd);
  if (aiRes) return aiRes;

  return { category: '其他', normalized_name: '', type: 'expense', confidence: 0.4 };
}

/* ==================== HSBC / PayMe & Gmail Sync ==================== */

function syncHsbcPaymeEmails() {
  const labelName = 'AutoLedger/Processed';
  let label = GmailApp.getUserLabelByName(labelName);
  if (!label) label = GmailApp.createLabel(labelName);

  const query = 'from:(hsbc.com.hk OR payme.hsbc.com.hk) -label:' + labelName + ' newer_than:7d';
  const threads = GmailApp.search(query, 0, 25);

  let added = 0;
  let merged = 0;

  for (let i = 0; i < threads.length; i++) {
    const msgs = threads[i].getMessages();
    for (let j = 0; j < msgs.length; j++) {
      const m = msgs[j];
      const msgId = m.getId();
      const subject = m.getSubject() || '';
      const body = m.getPlainBody() || '';
      const dateIso = m.getDate().toISOString();

      const res = processIncomingTransaction_({
        raw_text: body,
        subject: subject,
        timestamp: dateIso,
        source_ref: 'gmail_' + msgId
      });
      if (res && res.action === 'created') added++;
      if (res && res.action === 'merged') merged++;
    }
    threads[i].addLabel(label);
  }

  setSetting_('last_gmail_sync', new Date().toISOString());
  return { ok: true, added: added, merged: merged };
}

function parseHsbcOrPaymeText_(text, subject) {
  const full = ((subject ? subject + '\n' : '') + (text || '')).trim();
  if (!full) return null;
  const lower = full.toLowerCase();

  if (/\bpayme\b/i.test(full)) {
    const amtMatch = full.match(/(?:HK\$|HKD|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
    const amount = amtMatch ? parseAmount_(amtMatch[1]) : 0;
    if (/top[- ]?up|增值|added\s+.*to\s+your\s+payme/i.test(full)) {
      return {
        source: 'payme', type: 'transfer', merchant: 'PayMe 增值',
        merchant_raw: full.slice(0, 120), amount_orig: amount, currency: 'HKD',
        payment_method: 'PayMe', category_hint: '內部轉帳'
      };
    }
    const recMatch = full.match(/(?:received|收到)\s*(?:HK\$|HKD|\$)\s*[\d,.]+\s*(?:from|來自)\s*([^\n.,]+)/i);
    if (recMatch) {
      return {
        source: 'payme', type: 'income', merchant: 'PayMe 收款 - ' + normalizeMerchant_(recMatch[1]),
        merchant_raw: full.slice(0, 120), amount_orig: amount, currency: 'HKD',
        payment_method: 'PayMe', category_hint: '收入'
      };
    }
    const paidMatch = full.match(/(?:paid|sent|付款|轉帳)\s*(?:HK\$|HKD|\$)?\s*[\d,.]*\s*(?:to|給|予)\s*([^\n.,(]+)/i);
    return {
      source: 'payme', type: 'expense',
      merchant: paidMatch ? normalizeMerchant_(paidMatch[1]) : 'PayMe 付款',
      merchant_raw: full.slice(0, 120), amount_orig: amount, currency: 'HKD',
      payment_method: 'PayMe'
    };
  }

  if (lower.indexOf('faster payment') !== -1 || lower.indexOf('fps') !== -1 || full.indexOf('轉數快') !== -1) {
    const amtMatch = full.match(/(HKD|USD|CNY|RMB|GBP|EUR|JPY|TWD)\s*([\d,]+(?:\.\d{1,2})?)/i)
      || full.match(/(?:HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
    const currency = (amtMatch && amtMatch[2]) ? amtMatch[1].toUpperCase().replace('RMB', 'CNY') : 'HKD';
    const amount = amtMatch ? parseAmount_(amtMatch[2] || amtMatch[1]) : 0;
    const isIncoming = /credited|received|存入|收到/i.test(full);
    const partyMatch = full.match(/(?:to|from|收款人|付款人)[:\s]+([^\n\r,]+)/i);
    return {
      source: 'fps', type: isIncoming ? 'income' : 'expense',
      merchant: partyMatch ? normalizeMerchant_(partyMatch[1]) : (isIncoming ? 'FPS 轉數快入帳' : 'FPS 轉數快轉出'),
      merchant_raw: full.slice(0, 120), amount_orig: amount, currency: currency,
      payment_method: 'HSBC FPS', category_hint: isIncoming ? '收入' : ''
    };
  }

  const cardAmt = full.match(/(HKD|USD|JPY|GBP|EUR|TWD|CNY|RMB)\s*([\d,]+(?:\.\d{1,2})?)/i)
    || full.match(/(?:HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (cardAmt) {
    const currency = cardAmt[2] ? cardAmt[1].toUpperCase().replace('RMB', 'CNY') : 'HKD';
    const amount = parseAmount_(cardAmt[2] || cardAmt[1]);
    const merchMatch = full.match(/(?:\bat\b|於)\s+([A-Za-z0-9\u4e00-\u9fff'&.*\-/ ]{2,45}?)(?:\s+(?:on|on your|using|Card|於|\d{2}\/\d{2}|\d{4}-\d{2}|has been)|[.,\n]|$)/i)
      || full.match(/Merchant[:\s]+([^\n\r]+)/i);
    const merchant = merchMatch ? normalizeMerchant_(merchMatch[1]) : 'HSBC 信用卡消費';
    const transferType = detectTransferType_(merchant, full);
    return {
      source: full.length < 220 ? 'sms' : 'email',
      type: transferType || 'expense',
      merchant: merchant,
      merchant_raw: full.slice(0, 160),
      amount_orig: amount,
      currency: currency,
      payment_method: 'HSBC 信用卡',
      category_hint: transferType ? '內部轉帳' : ''
    };
  }
  return null;
}

/* ==================== Recurring Check ==================== */

function runDailyRecurringCheck() {
  const now = new Date();
  const hktStr = Utilities.formatDate(now, 'Asia/Hong_Kong', 'yyyy-MM-dd');
  const ym = hktStr.slice(0, 7);
  const todayDay = Number(hktStr.slice(8, 10));
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  const lastDayOfMonth = new Date(y, m, 0).getDate();

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RECURRING);
  const rows = readObjects_(SHEETS.RECURRING);

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.active === false || String(r.active).toLowerCase() === 'false') continue;
    if (r.last_run_ym === ym) continue;
    const targetDay = Math.min(Number(r.day_of_month) || 1, lastDayOfMonth);
    if (todayDay >= targetDay) {
      addManualTransaction_({
        date: hktStr,
        timestamp: hktStr + 'T08:00:00+08:00',
        source: 'recurring',
        type: r.type || 'expense',
        merchant: r.name,
        category: r.category || '訂閱服務',
        amount_orig: r.amount,
        currency: r.currency || 'HKD',
        payment_method: r.payment_method || 'HSBC 信用卡',
        note: '每月固定自動入帳'
      });
      sheet.getRange(i + 2, 10).setValue(ym);
    }
  }
}

/* ==================== Gemini AI Integration ==================== */

function classifyWithGemini_(merchant, rawText, amountHkd) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) return null;

  const prompt = '你是香港個人記帳助手。請將以下交易分類至以下其中一個分類：' +
    CATEGORIES.join('、') +
    '。\n商戶：' + merchant + '\n原始文字：' + rawText + '\n港幣金額：' + amountHkd +
    '\n只回覆純 JSON：{"category":"分類名稱","normalized_name":"簡潔商戶名","type":"expense或transfer","confidence":0.0到1.0}';

  const text = callGeminiText_(apiKey, prompt);
  if (!text) return null;
  try {
    const clean = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(clean);
    if (CATEGORIES.indexOf(parsed.category) === -1 && parsed.category !== '內部轉帳') {
      parsed.category = '其他';
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

function parseWithGeminiFallback_(rawText, subject) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) return null;

  const prompt = '從以下銀行通知抽取消費資料。如果不是實際金錢交易（例如純推廣或驗證碼OTP），回覆 {"is_transaction":false}。\n主旨：' +
    subject + '\n內容：' + String(rawText).slice(0, 600) +
    '\n只回覆純 JSON：{"is_transaction":true,"merchant":"商戶","amount_orig":0,"currency":"HKD","type":"expense或income或transfer","payment_method":"HSBC"}';

  const text = callGeminiText_(apiKey, prompt);
  if (!text) return null;
  try {
    const obj = JSON.parse(text.replace(/```json|```/g, '').trim());
    if (!obj.is_transaction) return null;
    obj.source = 'email';
    obj.merchant_raw = String(rawText).slice(0, 120);
    return obj;
  } catch (e) {
    return null;
  }
}

function generateMonthlyInsight_(yearMonth) {
  const ym = yearMonth || Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM');
  const all = readObjects_(SHEETS.TX).filter(function (t) { return String(t.date).indexOf(ym) === 0; });
  let totalExp = 0;
  const catTotals = {};
  for (let i = 0; i < all.length; i++) {
    if (all[i].type !== 'expense') continue;
    const val = Number(all[i].my_share_hkd || all[i].amount_hkd) || 0;
    totalExp += val;
    catTotals[all[i].category] = (catTotals[all[i].category] || 0) + val;
  }

  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    return {
      ok: true,
      insights: ['本月累計淨支出 HK$' + totalExp.toFixed(0) + '（尚未設定 GEMINI_API_KEY，顯示統計摘要）。']
    };
  }

  const prompt = '以下是香港用戶 ' + ym + ' 的消費分類統計（不含個人隱私資料）：\n總淨支出：HK$' +
    totalExp.toFixed(2) + '\n各分類：' + JSON.stringify(catTotals) +
    '\n請用親切簡潔的香港繁體中文寫 3 點重點消費洞察與實用建議。只回覆 JSON 陣列：["點1","點2","點3"]';

  const text = callGeminiText_(apiKey, prompt);
  try {
    const arr = JSON.parse(text.replace(/```json|```/g, '').trim());
    if (Array.isArray(arr)) return { ok: true, insights: arr };
  } catch (e) {}
  return { ok: true, insights: ['本月累計淨支出 HK$' + totalExp.toFixed(0) + '。'] };
}

function callGeminiText_(apiKey, prompt) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' + encodeURIComponent(apiKey);
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2 }
    })
  });
  if (res.getResponseCode() !== 200) return null;
  const json = JSON.parse(res.getContentText());
  return json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts[0].text;
}

/* ==================== FX, Dedup & Sheet Helpers ==================== */

function convertToHkd_(amountOrig, currency) {
  const amt = Number(amountOrig) || 0;
  const code = String(currency || 'HKD').toUpperCase();
  if (code === 'HKD') return { amount_hkd: Math.round(amt * 100) / 100, fx_rate: 1 };

  const cache = CacheService.getScriptCache();
  let ratesJson = cache.get('fx_hkd_rates');
  if (!ratesJson) {
    try {
      const res = UrlFetchApp.fetch('https://open.er-api.com/v6/latest/HKD', { muteHttpExceptions: true });
      if (res.getResponseCode() === 200) {
        const data = JSON.parse(res.getContentText());
        if (data && data.rates) {
          ratesJson = JSON.stringify(data.rates);
          cache.put('fx_hkd_rates', ratesJson, 43200);
        }
      }
    } catch (e) {}
  }

  let rate = FALLBACK_FX[code] || 1;
  if (ratesJson) {
    const r = JSON.parse(ratesJson);
    if (r[code] && r[code] > 0) {
      rate = Math.round((1 / r[code]) * 10000) / 10000;
    }
  }
  return { amount_hkd: Math.round(amt * rate * 100) / 100, fx_rate: rate };
}

function findDuplicate_(incoming, existingList) {
  const incTime = new Date(incoming.timestamp).getTime();
  const incAmt = Number(incoming.amount_hkd);
  for (let i = existingList.length - 1; i >= 0; i--) {
    const item = existingList[i];
    if (incoming.source_ref && item.source_ref && incoming.source_ref === item.source_ref) return item;
    const itemTime = new Date(item.timestamp).getTime();
    if (isNaN(incTime) || isNaN(itemTime)) continue;
    const diffMin = Math.abs(incTime - itemTime) / 60000;
    const limit = (incoming.source === 'email' || item.source === 'email') ? 120 : 15;
    if (diffMin > limit) continue;
    if (Math.abs(incAmt - Number(item.amount_hkd)) > 0.5) continue;
    if (incoming.source === item.source && diffMin > 2) continue;
    return item;
  }
  return null;
}

function normalizeMerchant_(raw) {
  return String(raw || '未知商戶').replace(/\s+/g, ' ').trim().replace(/\s+(HK|HONG KONG|KOWLOON|NT)$/i, '').trim();
}

function detectTransferType_(merchant, rawText) {
  const s = (String(merchant || '') + ' ' + String(rawText || '')).toLowerCase();
  const kws = ['octopus add value', 'octopus top', 'aavs', '八達通增值', 'payme top', 'payme 增值', 'card payment', '信用卡還款'];
  for (let i = 0; i < kws.length; i++) {
    if (s.indexOf(kws[i]) !== -1) return 'transfer';
  }
  return null;
}

function parseAmount_(val) {
  if (typeof val === 'number') return val;
  const cleaned = String(val || '').replace(/[^0-9.-]/g, '');
  return parseFloat(cleaned) || 0;
}

function formatDateHkt_(dateObj) {
  return Utilities.formatDate(dateObj, 'Asia/Hong_Kong', 'yyyy-MM-dd');
}

function appendNote_(oldNote, tag) {
  if (!oldNote) return tag;
  return oldNote.indexOf(tag) !== -1 ? oldNote : oldNote + ' · ' + tag;
}

function readObjects_(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const out = [];
  for (let r = 1; r < data.length; r++) {
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = data[r][c];
    }
    out.push(obj);
  }
  return out;
}

function appendObject_(sheetName, obj) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const row = headers.map(function (h) { return obj[h] !== undefined ? obj[h] : ''; });
  sheet.appendRow(row);
}

function updateTransactionById_(id, updates, learnRule) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.TX);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idCol = headers.indexOf('id');

  for (let r = 1; r < data.length; r++) {
    if (data[r][idCol] === id) {
      const current = {};
      headers.forEach(function (h, idx) { current[h] = data[r][idx]; });
      const merged = Object.assign({}, current, updates, { status: 'verified' });
      const gross = Number(merged.amount_hkd) || 0;
      const rec = Math.min(gross, Math.max(0, Number(merged.recovered_hkd) || 0));
      merged.recovered_hkd = rec;
      merged.my_share_hkd = Math.round((gross - rec) * 100) / 100;

      const rowVals = headers.map(function (h) { return merged[h]; });
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([rowVals]);

      if (learnRule && merged.merchant && merged.type !== 'income') {
        upsertRule_({
          pattern: merged.merchant,
          match_type: 'contains',
          category: merged.category,
          type: merged.type,
          normalized_name: merged.merchant
        });
      }
      return { ok: true, transaction: merged, rules: readObjects_(SHEETS.RULES) };
    }
  }
  throw new Error('找不到帳目 ID: ' + id);
}

function deleteById_(sheetName, id) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  const idCol = data[0].indexOf('id');
  for (let r = data.length - 1; r >= 1; r--) {
    if (data[r][idCol] === id) {
      sheet.deleteRow(r + 1);
      return;
    }
  }
}

function replaceBudgets_(budgets) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.BUDGETS);
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).clearContent();
  if (budgets.length) {
    const rows = budgets.map(function (b) { return [b.category, Number(b.monthly_limit_hkd) || 0, Number(b.alert_threshold_pct) || 80]; });
    sheet.getRange(2, 1, rows.length, 3).setValues(rows);
  }
  return readObjects_(SHEETS.BUDGETS);
}

function replaceRecurring_(list) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RECURRING);
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, 10).clearContent();
  if (list.length) {
    const rows = list.map(function (r) {
      return [r.id || 'rec_' + Utilities.getUuid().slice(0, 6), r.name, r.day_of_month, r.amount, r.currency || 'HKD', r.category, r.type || 'expense', r.payment_method || '', r.active !== false, r.last_run_ym || ''];
    });
    sheet.getRange(2, 1, rows.length, 10).setValues(rows);
  }
  return readObjects_(SHEETS.RECURRING);
}

function upsertRule_(rule) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RULES);
  const rows = readObjects_(SHEETS.RULES);
  const patLower = String(rule.pattern || '').trim().toLowerCase();
  const now = new Date().toISOString();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i].pattern).toLowerCase() === patLower) {
      sheet.getRange(i + 2, 4, 1, 5).setValues([[rule.category, rule.type || 'expense', rule.normalized_name || rule.pattern, (Number(rows[i].hit_count) || 0) + 1, now]]);
      return readObjects_(SHEETS.RULES);
    }
  }
  appendObject_(SHEETS.RULES, {
    id: 'rule_' + Utilities.getUuid().slice(0, 6),
    pattern: rule.pattern,
    match_type: rule.match_type || 'contains',
    category: rule.category,
    type: rule.type || 'expense',
    normalized_name: rule.normalized_name || rule.pattern,
    hit_count: 1,
    updated_at: now
  });
  return readObjects_(SHEETS.RULES);
}

function deleteRule_(id, pattern) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RULES);
  const data = sheet.getDataRange().getValues();
  for (let r = data.length - 1; r >= 1; r--) {
    if ((id && data[r][0] === id) || (pattern && data[r][1] === pattern)) {
      sheet.deleteRow(r + 1);
    }
  }
}

function incrementRuleHit_(id) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RULES);
  const data = sheet.getDataRange().getValues();
  for (let r = 1; r < data.length; r++) {
    if (data[r][0] === id) {
      sheet.getRange(r + 1, 7).setValue((Number(data[r][6]) || 0) + 1);
      break;
    }
  }
}

function getSetting_(key) {
  const rows = readObjects_(SHEETS.SETTINGS);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].key === key) return rows[i].value;
  }
  return '';
}

function setSetting_(key, value) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.SETTINGS);
  const rows = readObjects_(SHEETS.SETTINGS);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].key === key) {
      sheet.getRange(i + 2, 2).setValue(value);
      return;
    }
  }
  sheet.appendRow([key, value]);
}
