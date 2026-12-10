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
      ['PAYME FROM HSBC', 'contains', '內部轉帳', 'transfer', 'PayMe 增值'],
      ['CARD PAYMENT', 'contains', '內部轉帳', 'transfer', '信用卡還款'],
      ['FOOD PANDA', 'contains', '餐飲', 'expense', 'foodpanda'],
      ['SUICA', 'contains', '交通', 'expense', 'Suica Charge']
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
  const recSheet = ensureSheet_(ss, SHEETS.RECURRING, recHeaders, '#312E81');
  recSheet.getRange('J:J').setNumberFormat('@');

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
    const safePayload = (body.payload && typeof body.payload === 'object')
      ? Object.assign({}, body.payload, { botToken: body.payload.botToken ? '***' : '' })
      : body.payload;
    const safeLog = Object.assign({}, body, {
      token: body.token ? '***' : '',
      botToken: body.botToken ? '***' : '',
      payload: safePayload
    });
    console.log('doPost received:', JSON.stringify(safeLog));
    verifyToken_(body.token);
    const action = body.action || 'ingest';
    const payload = body.payload !== undefined ? body.payload : body;
    const result = routeAction_(action, payload);
    console.log('doPost result:', JSON.stringify({ ok: result.ok, action: result.action, skipped: result.skipped, reason: result.reason }));
    return jsonResponse_(result);
  } catch (err) {
    console.error('doPost error:', err.message);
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
        notifications: getNotificationSettingsSummary_(),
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
    case 'saveNotificationSettings':
      return saveNotificationSettings_(payload || {});
    case 'testTelegramNotification':
      return testTelegramNotification_(payload || {});
    case 'syncGmail':
      return syncHsbcPaymeEmails();
    case 'generateInsight':
      return generateMonthlyInsight_(payload.yearMonth);
    default:
      throw new Error('未知的操作類型: ' + action);
  }
}

/* ==================== Ingestion, Dedup & Classification ==================== */

function classifyIncomingTransaction_(incoming, statusHint) {
  if (incoming.source === 'octopus' && Number(incoming.amount_hkd) === 0) {
    incoming.status = statusHint || 'needs_review';
    return;
  }

  // Check MerchantRules first so user-defined transfer rules (e.g. own masked name) override income/expense
  const matchedRule = matchRuleOnly_(incoming.merchant, incoming.merchant_raw + ' ' + incoming.note);

  // Classification (MerchantRules -> Gemini -> Fallback)
  if (incoming.type === 'transfer' || (matchedRule && matchedRule.type === 'transfer')) {
    incoming.type = 'transfer';
    incoming.category = '內部轉帳';
    if (matchedRule && matchedRule.normalized_name) incoming.merchant = matchedRule.normalized_name;
    incoming.status = 'auto';
  } else if (incoming.type === 'income') {
    incoming.category = '收入';
    incoming.status = statusHint || 'auto';
  } else if (!incoming.category) {
    const cls = classifyTransaction_(incoming.merchant, incoming.merchant_raw + ' ' + incoming.note, incoming.amount_hkd);
    incoming.category = cls.category;
    if (cls.normalized_name) incoming.merchant = cls.normalized_name;
    if (cls.type) incoming.type = cls.type;
    if (statusHint === 'needs_review') {
      incoming.status = 'needs_review';
    } else {
      incoming.status = cls.confidence < 0.75 ? 'needs_review' : 'auto';
    }
  }
}

function processIncomingTransaction_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    let parsed = null;
    const isWalletNotif =
      payload.source === 'wallet_notification' ||
      payload.notification_body !== undefined ||
      (payload.body !== undefined && (payload.title !== undefined || payload.subtitle !== undefined));

    // 1. iOS 27 Apple Wallet Notification trigger (handles Octopus real amounts & in-app Apple Pay)
    if (isWalletNotif) {
      const notifBody = payload.body !== undefined ? payload.body : payload.notification_body;
      parsed = parseWalletNotification_(payload.title, payload.subtitle, notifBody);
      if (!parsed) {
        return { ok: true, skipped: true, reason: '非交易 Apple Wallet 通知（如低餘額或入閘提示），已略過' };
      }
      if (payload.source_ref) parsed.source_ref = payload.source_ref;
      if (payload.timestamp) parsed.timestamp = payload.timestamp;
    } else if (payload.raw_text || payload.sms || payload.text) {
      // 2. Raw SMS or Email body sent from iPhone Shortcut or Gmail
      const txt = payload.raw_text || payload.sms || payload.text;
      const subj = payload.subject || '';
      const sender = payload.sender || '';
      if (isNonTransactionEmail_(txt, subj, sender)) {
        return { ok: true, skipped: true, reason: '非交易通知或推廣電郵，已略過' };
      }
      parsed = parseHsbcOrPaymeText_(txt, subj, sender);
      if (!parsed && (!sender || String(sender).toLowerCase().indexOf('notification.hsbc.com.hk') !== -1)) {
        parsed = parseWithGeminiFallback_(txt, subj);
        if (parsed) parsed.status_hint = 'needs_review';
      }
      if (!parsed) {
        return { ok: true, skipped: true, reason: '未能識別為有效銀行交易通知' };
      }
      if (payload.source) parsed.source = payload.source;
      if (payload.source_ref) parsed.source_ref = payload.source_ref;
      if (payload.timestamp) parsed.timestamp = payload.timestamp;
    } else {
      // 3. Structured payload from iPhone Shortcuts Transaction automation (Apple Pay / Octopus)
      const amt = parseAmount_(payload.amount !== undefined ? payload.amount : payload.amount_orig);
      const cardName = String(payload.card || payload.payment_method || '').trim();
      const isOctopus = cardName.toLowerCase().indexOf('octopus') !== -1 || cardName.indexOf('八達通') !== -1 || payload.source === 'octopus';
      const rawMerch = String(payload.merchant || payload.merchant_raw || '').trim();
      const transferType = detectTransferType_(rawMerch, cardName);

      if (isOctopus && amt <= 0) {
        parsed = {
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
      } else {
        let finalMerchant = rawMerch || 'Apple Pay 消費';
        let statusHint = payload.status || '';
        if (isOctopus) {
          if (!rawMerch || isGenericOctopusMerchant_(rawMerch)) {
            finalMerchant = '八達通消費';
            statusHint = transferType ? 'auto' : 'needs_review';
          } else {
            finalMerchant = normalizeMerchant_(rawMerch);
          }
        } else {
          finalMerchant = normalizeMerchant_(finalMerchant);
        }

        parsed = {
          source: payload.source || (isOctopus ? 'octopus' : 'apple_pay'),
          type: payload.type || transferType || 'expense',
          merchant: finalMerchant,
          merchant_raw: rawMerch || finalMerchant,
          amount_orig: amt,
          currency: String(payload.currency || 'HKD').toUpperCase(),
          payment_method: cardName || (isOctopus ? 'Apple Wallet 八達通' : 'Apple Pay'),
          category_hint: transferType ? '內部轉帳' : payload.category,
          status_hint: statusHint,
          source_ref: payload.source_ref || '',
          timestamp: payload.timestamp || new Date().toISOString(),
          note: payload.note || ''
        };
      }
    }

    if ((!parsed.amount_orig || parsed.amount_orig <= 0) && !parsed.allow_zero_amount) {
      return { ok: true, skipped: true, reason: '金額為 0，已略過' };
    }

    const fx = convertToHkd_(parsed.amount_orig, parsed.currency || 'HKD');
    const tsDate = parsed.timestamp ? new Date(parsed.timestamp) : new Date();
    const ts = formatTimestampHkt_(tsDate);
    const dateStr = formatDateHkt_(tsDate);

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
      status: parsed.status_hint || 'auto',
      note: parsed.note || '',
      dedup_key: dateStr + '_' + fx.amount_hkd.toFixed(2),
      source_ref: parsed.source_ref || ''
    };

    const recentRows = readObjects_(SHEETS.TX).slice(-120);

    // 1. Incoming $0 Octopus draft: skip if an Octopus transaction or $0 draft was already recorded just now
    if (incoming.source === 'octopus' && incoming.amount_hkd === 0) {
      const zeroDup = findRecentOctopusForZeroDraft_(incoming, recentRows);
      if (zeroDup) {
        return { ok: true, action: 'merged', skipped: true, id: zeroDup.id, reason: '近期已有八達通紀錄，略過重複草稿' };
      }
    }

    // 2. Real-amount Octopus transaction: upgrade recent $0 Octopus draft in place if present
    if (incoming.source === 'octopus' && incoming.amount_hkd > 0) {
      const placeholder = findRecentOctopusPlaceholder_(incoming, recentRows);
      if (placeholder) {
        classifyIncomingTransaction_(incoming, parsed.status_hint);
        const upgraded = updateTransactionById_(placeholder.id, {
          merchant: incoming.merchant,
          merchant_raw: incoming.merchant_raw,
          type: incoming.type,
          category: incoming.category,
          amount_orig: incoming.amount_orig,
          currency: incoming.currency,
          fx_rate: incoming.fx_rate,
          amount_hkd: incoming.amount_hkd,
          my_share_hkd: incoming.amount_hkd,
          recovered_hkd: 0,
          payment_method: incoming.payment_method,
          status: incoming.status,
          dedup_key: incoming.dedup_key,
          note: '已由 Apple Wallet 通知自動補填實數'
        }, false);
        try {
          if (upgraded && upgraded.transaction) {
            notifyNewTransactionIfEnabled_(upgraded.transaction);
            checkAndNotifyBudgetAlert_(upgraded.transaction);
          }
        } catch (notifyErr) {
          console.error('Telegram upgrade notification error:', notifyErr.message);
        }
        return { ok: true, action: 'upgraded', id: placeholder.id, transaction: upgraded.transaction };
      }
    }

    // 3. Standard deduplication check against recent rows
    const dup = findDuplicate_(incoming, recentRows);
    if (dup) {
      const mergedNote = appendNote_(dup.note, '已合併 ' + incoming.source);
      const updates = { note: mergedNote, status: dup.status };
      if ((!dup.merchant || dup.merchant.indexOf('HSBC') === 0 || isGenericOctopusMerchant_(dup.merchant)) && incoming.merchant && incoming.merchant.indexOf('HSBC') !== 0 && !isGenericOctopusMerchant_(incoming.merchant)) {
        updates.merchant = incoming.merchant;
      }
      updateTransactionById_(dup.id, updates, false);
      return { ok: true, action: 'merged', id: dup.id };
    }

    classifyIncomingTransaction_(incoming, parsed.status_hint);

    appendObject_(SHEETS.TX, incoming);
    try {
      notifyNewTransactionIfEnabled_(incoming);
      checkAndNotifyBudgetAlert_(incoming);
    } catch (notifyErr) {
      console.error('Telegram notification error:', notifyErr.message);
    }
    return { ok: true, action: 'created', transaction: incoming };
  } finally {
    lock.releaseLock();
  }
}

function addManualTransaction_(payload) {
  const fx = convertToHkd_(payload.amount_orig || 0, payload.currency || 'HKD');
  const rec = Math.min(fx.amount_hkd, Math.max(0, Number(payload.recovered_hkd) || 0));
  const tsDate = payload.timestamp ? new Date(payload.timestamp) : new Date();
  const ts = formatTimestampHkt_(tsDate);
  const dateStr = payload.date ? String(payload.date).slice(0, 10) : formatDateHkt_(tsDate);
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
    source_ref: payload.source_ref || ''
  };
  appendObject_(SHEETS.TX, tx);
  try {
    checkAndNotifyBudgetAlert_(tx);
  } catch (notifyErr) {
    console.error('Telegram budget alert error:', notifyErr.message);
  }
  return { ok: true, transaction: tx };
}

function matchRuleOnly_(merchant, rawText) {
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
  return null;
}

function classifyTransaction_(merchant, rawText, amountHkd) {
  const ruleHit = matchRuleOnly_(merchant, rawText);
  if (ruleHit) return ruleHit;

  const aiRes = classifyWithGemini_(merchant, rawText, amountHkd);
  if (aiRes) return aiRes;

  return { category: '其他', normalized_name: '', type: 'expense', confidence: 0.4 };
}

/* ==================== HSBC / PayMe & Gmail Sync ==================== */

function extractCleanEmailText_(msg) {
  let plain = '';
  try { plain = msg.getPlainBody() || ''; } catch (e) { plain = ''; }
  if (plain && !/<html|<table|<body|<div/i.test(plain)) {
    return plain;
  }
  let htmlBody = '';
  try { htmlBody = msg.getBody() || ''; } catch (e) { htmlBody = ''; }
  if (!htmlBody) return plain;
  return htmlBody
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|td|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"');
}

const GMAIL_SENDER_QUERY =
  'from:(no-reply-payme@notification.hsbc.com.hk OR HSBC_CNP@notification.hsbc.com.hk OR HSBC@notification.hsbc.com.hk OR @chbank.com OR @chbank.com.hk)';

function syncHsbcPaymeEmails() {
  const labelName = 'AutoLedger/Processed';
  let label = GmailApp.getUserLabelByName(labelName);
  if (!label) label = GmailApp.createLabel(labelName);

  const query = GMAIL_SENDER_QUERY + ' -label:' + labelName + ' newer_than:7d';
  const threads = GmailApp.search(query, 0, 25);

  let added = 0;
  let merged = 0;
  let skipped = 0;

  for (let i = 0; i < threads.length; i++) {
    const msgs = threads[i].getMessages();
    for (let j = 0; j < msgs.length; j++) {
      const m = msgs[j];
      const msgId = m.getId();
      const subject = m.getSubject() || '';
      const sender = m.getFrom() || '';
      const body = extractCleanEmailText_(m);
      const dateIso = formatTimestampHkt_(m.getDate());

      const res = processIncomingTransaction_({
        raw_text: body,
        subject: subject,
        sender: sender,
        timestamp: dateIso,
        source_ref: 'gmail_' + msgId
      });
      if (res && res.action === 'created') added++;
      else if (res && res.action === 'merged') merged++;
      else skipped++;
    }
    threads[i].addLabel(label);
  }

  setSetting_('last_gmail_sync', formatTimestampHkt_(new Date()));
  return { ok: true, added: added, merged: merged, skipped: skipped };
}

/**
 * One-time helper to re-scan recent emails after updating parsing rules.
 * Run manually from Apps Script editor after deleting misclassified rows in Sheets.
 */
function reprocessRecentEmails(days) {
  const lookback = Number(days) || 7;
  const labelName = 'AutoLedger/Processed';
  const label = GmailApp.getUserLabelByName(labelName);
  if (label) {
    const query = GMAIL_SENDER_QUERY + ' label:' + labelName + ' newer_than:' + lookback + 'd';
    const threads = GmailApp.search(query, 0, 50);
    for (let i = 0; i < threads.length; i++) {
      threads[i].removeLabel(label);
    }
  }
  return syncHsbcPaymeEmails();
}

function stripEmailBoilerplate_(raw) {
  if (!raw) return '';
  let text = String(raw)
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

  for (let i = 0; i < footerMarkers.length; i++) {
    const idx = text.search(footerMarkers[i]);
    if (idx !== -1) text = text.slice(0, idx);
  }

  return text
    .split('\n')
    .map(function (line) { return line.replace(/[ \t]+/g, ' ').trim(); })
    .filter(function (line) { return line.length > 0; })
    .join('\n')
    .trim();
}

function isNonTransactionEmail_(text, subject, sender) {
  const s = String(sender || '').toLowerCase();
  if (
    s.indexOf('mail.payme.hsbc.com.hk') !== -1 ||
    s.indexOf('secure-app.payme.hsbc.com.hk') !== -1 ||
    s.indexOf('hsbc.communications') !== -1 ||
    s.indexOf('hsbc.notification') !== -1
  ) {
    return true;
  }

  const combined = String(subject || '') + '\n' + String(text || '');
  if (/unable\s+to\s+pay|reached\s+your\s+top[- ]?up\s+limit|payment\s+(?:failed|declined|unsuccessful)|transaction\s+(?:declined|failed|unsuccessful)|未能付款|交易失敗|付款失敗|已被拒絕/i.test(combined)) {
    return true;
  }
  if (/converted\s+rewardcash|rewardcash\s+to\s+moneyback|獎賞錢.{0,12}易賞錢|system\s+maintenance|系統維護|complete\s+your\s+mobile\s+wallet\s+setup|one[- ]time\s+password|\botp\b|一次性密碼|驗證碼|estatement|電子結單|「個人預算」/i.test(combined)) {
    return true;
  }
  if (/\bunsubscribe\b|promotional\s+emails|取消訂閱|推廣電郵|offer\s+extended|save\s+big|final\s+call!|don't\s+miss\s+out|promotion\s+period|earn\s+hsbc\s+redcoin|redcoin\s+(?:reward|mission)|mystery\s+voucher|\b\d+%\s*(?:rebate|off)\b|抽獎|優惠期/i.test(combined)) {
    return true;
  }
  return false;
}

function extractCurrencyAmount_(str) {
  if (!str) return null;
  const m = str.match(/(HKD|USD|JPY|GBP|EUR|TWD|CNY|RMB)\s*([\d,]+(?:\.\d{1,2})?)/i)
    || str.match(/(?:HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!m) return null;
  const currency = m[2] ? m[1].toUpperCase().replace('RMB', 'CNY') : 'HKD';
  const amount = parseAmount_(m[2] || m[1]);
  if (!amount || amount <= 0) return null;
  return { currency: currency, amount: amount };
}

function parseHsbcOrPaymeText_(text, subject, sender) {
  if (isNonTransactionEmail_(text, subject, sender)) return null;

  const cleanSubj = String(subject || '').replace(/\s+/g, ' ').trim();
  const cleanBody = stripEmailBoilerplate_(text || '');
  const full = ((cleanSubj ? cleanSubj + '\n' : '') + cleanBody).trim();
  if (!full) return null;
  const lower = full.toLowerCase();
  const senderLower = String(sender || '').toLowerCase();

  const isCardNotice =
    senderLower.indexOf('hsbc_cnp@notification.hsbc.com.hk') !== -1 ||
    /credit\s+card\s+transaction\s+notification|滙豐信用卡交易通知|card-not-present/i.test(full);
  const isPaymeSender = senderLower.indexOf('no-reply-payme@notification.hsbc.com.hk') !== -1;
  const isPaymeText = /\bpayme\b/i.test(full) || /\bpaid\s+you\b/i.test(cleanSubj) || /^you(?:'ve)?\s+paid\b/i.test(cleanSubj);

  if (!isCardNotice && (isPaymeSender || isPaymeText)) {
    if (/your\s+bank\s+transfer\s+was\s+successful|from\s+your\s+payme\s+wallet\s+to\s+your\s+bank\s+account/i.test(full)) {
      const amt = extractCurrencyAmount_(cleanBody) || extractCurrencyAmount_(full);
      if (!amt) return null;
      return {
        source: 'payme', type: 'transfer', merchant: 'PayMe 提現至銀行',
        merchant_raw: full.slice(0, 160), amount_orig: amt.amount, currency: 'HKD',
        payment_method: 'PayMe', category_hint: '內部轉帳', status_hint: 'auto'
      };
    }

    if (/you\s+topped\s+up\s+your\s+payme\s+wallet|top[- ]?up|增值|added\s+.*to\s+your\s+payme/i.test(full)) {
      const amt = extractCurrencyAmount_(cleanBody) || extractCurrencyAmount_(full);
      if (!amt) return null;
      return {
        source: 'payme', type: 'transfer', merchant: 'PayMe 增值',
        merchant_raw: full.slice(0, 160), amount_orig: amt.amount, currency: 'HKD',
        payment_method: 'PayMe', category_hint: '內部轉帳', status_hint: 'auto'
      };
    }

    const subjPaidYou = cleanSubj.match(/^(.+?)\s+paid\s+you\.?$/i);
    const bodyPaidYou = cleanBody.match(/(?:^|\n)([^\n]{1,60}?)\s*\n+\s*paid\s+you\.?/i);
    const legacyRec = full.match(/(?:received|收到)\s*(?:HK\$|HKD|\$)\s*[\d,.]+\s*(?:from|來自)\s*([^\n.,]+)/i);
    if (subjPaidYou || bodyPaidYou || legacyRec) {
      const payer = normalizeMerchant_((subjPaidYou && subjPaidYou[1]) || (bodyPaidYou && bodyPaidYou[1]) || (legacyRec && legacyRec[1]));
      const signedAmt = cleanBody.match(/\+\s*(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i) || extractCurrencyAmount_(full);
      const amount = signedAmt ? (typeof signedAmt.amount === 'number' ? signedAmt.amount : parseAmount_(signedAmt[1])) : 0;
      if (!amount || amount <= 0) return null;

      let p2pNote = '';
      const noteAfterAmt = cleanBody.match(/\+\s*(?:HKD|HK\$|\$)\s*[\d,]+(?:\.\d{1,2})?\s*\n+([^\n]+)/i);
      if (noteAfterAmt && !/^\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(noteAfterAmt[1].trim())) {
        p2pNote = noteAfterAmt[1].trim();
      }
      return {
        source: 'payme', type: 'income', merchant: 'PayMe 收款 - ' + payer,
        merchant_raw: full.slice(0, 160), amount_orig: amount, currency: 'HKD',
        payment_method: 'PayMe', category_hint: '收入', status_hint: 'needs_review', note: p2pNote
      };
    }

    const subjBiz = cleanSubj.match(/^you(?:'ve)?\s+paid\s+the\s+business\s+(.+)$/i);
    const bodyBiz = cleanBody.match(/you(?:'ve)?\s+paid\s+the\s+business\s*\n+\s*([^\n]+)/i);
    if (subjBiz || bodyBiz) {
      if (/payment\s+status\s*\n?\s*(?:declined|failed|cancelled|rejected|unsuccessful)/i.test(cleanBody)) return null;
      const bizName = normalizeMerchant_((subjBiz && subjBiz[1]) || (bodyBiz && bodyBiz[1]));
      const billedMatch = cleanBody.match(/-\s*(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i) || extractCurrencyAmount_(cleanBody);
      const amount = billedMatch ? (typeof billedMatch.amount === 'number' ? billedMatch.amount : parseAmount_(billedMatch[1])) : 0;
      if (!amount || amount <= 0) return null;

      const noteParts = [];
      const fxMatch = cleanBody.match(/\(-\s*(USD|JPY|GBP|EUR|TWD|CNY|RMB)\s*([\d,]+(?:\.\d{1,2})?)\)/i);
      if (fxMatch) noteParts.push('原幣 ' + fxMatch[1].toUpperCase() + ' ' + fxMatch[2]);
      const feeMatch = cleanBody.match(/transaction\s+fee\s*\n?\s*(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
      if (feeMatch) noteParts.push('手續費 HK$' + feeMatch[1]);

      return {
        source: 'payme', type: 'expense', merchant: bizName,
        merchant_raw: full.slice(0, 160), amount_orig: amount, currency: 'HKD',
        payment_method: 'PayMe', note: noteParts.join(' · ')
      };
    }

    const subjP2pOut = cleanSubj.match(/^you(?:'ve)?\s+paid\s+(?!the\s+business\b)(.+)$/i);
    const bodyP2pOut = cleanBody.match(/(?:^|\n)you(?:'ve)?\s+paid\s*\n+\s*(?!the\s+business\b)([^\n]+)/i);
    const legacyPaid = full.match(/(?:paid|sent|付款|轉帳)\s*(?:HK\$|HKD|\$)?\s*[\d,.]*\s*(?:to|給|予)\s*([^\n.,(]+)/i);
    if (subjP2pOut || bodyP2pOut || legacyPaid) {
      const recipient = normalizeMerchant_((subjP2pOut && subjP2pOut[1]) || (bodyP2pOut && bodyP2pOut[1]) || (legacyPaid && legacyPaid[1]));
      const amtMatch = cleanBody.match(/-\s*(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i) || extractCurrencyAmount_(full);
      const amount = amtMatch ? (typeof amtMatch.amount === 'number' ? amtMatch.amount : parseAmount_(amtMatch[1])) : 0;
      if (!amount || amount <= 0) return null;

      let p2pNote = '';
      const noteAfterAmt = cleanBody.match(/-\s*(?:HKD|HK\$|\$)\s*[\d,]+(?:\.\d{1,2})?\s*\n+([^\n]+)/i);
      if (noteAfterAmt && !/^\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(noteAfterAmt[1].trim())) {
        p2pNote = noteAfterAmt[1].trim();
      }
      return {
        source: 'payme', type: 'expense', merchant: recipient,
        merchant_raw: (recipient + (p2pNote ? ' - ' + p2pNote : '') + ' | ' + full).slice(0, 160),
        amount_orig: amount, currency: 'HKD', payment_method: 'PayMe', note: p2pNote
      };
    }

    return null;
  }

  if (/您已繳付信用卡款項|繳付您的信用卡款項|credit\s+card\s+payment\s+confirmation/i.test(full)) {
    const amt = extractCurrencyAmount_(cleanBody) || extractCurrencyAmount_(full);
    if (!amt) return null;
    const cardMatch = cleanBody.match(/(?:結尾號碼為|ending\s+(?:with|in))[:：\s]*(\d{4})/i);
    return {
      source: 'email', type: 'transfer',
      merchant: cardMatch ? '信用卡還款 (*' + cardMatch[1] + ')' : '信用卡還款',
      merchant_raw: full.slice(0, 160), amount_orig: amt.amount, currency: amt.currency,
      payment_method: 'HSBC 戶口', category_hint: '內部轉帳', status_hint: 'auto'
    };
  }

  if (/fund\s+transfer\s+credit\s+advice|轉賬存款通知書|已將一筆轉賬存款存入您的戶口/i.test(full)) {
    const amtLine = cleanBody.match(/(?:payment\s+amount|付款金額)[:：\s]*\n?\s*(?:[A-Z]{3}\s*[\d,.]+|HK\$[\d,.]+)/i);
    const amt = (amtLine && extractCurrencyAmount_(amtLine[0])) || extractCurrencyAmount_(cleanBody);
    if (!amt) return null;

    const payerMatch = cleanBody.match(/(?:payer|付款人)[:：\s]*\n+(?:付款人[:：\s]*\n+)?([^\n]+)/i);
    const bankMatch = cleanBody.match(/(?:payer\s+bank[^\n]*|付款銀行[^\n]*)[:：\s]*\n+(?:付款銀行[^\n]*\n+)?([^\n]+)/i);
    const payer = payerMatch ? normalizeMerchant_(payerMatch[1]) : 'FPS 轉數快入帳';
    const bankName = bankMatch ? bankMatch[1].trim() : '';

    return {
      source: 'fps', type: 'income', merchant: payer,
      merchant_raw: full.slice(0, 160), amount_orig: amt.amount, currency: amt.currency,
      payment_method: 'HSBC FPS', category_hint: '收入', status_hint: 'needs_review',
      note: bankName ? '來源銀行：' + bankName : ''
    };
  }

  if (
    /successful\s+payment\s+transfer|付款轉賬成功/i.test(full) ||
    ((lower.indexOf('faster payment') !== -1 || lower.indexOf('fps') !== -1 || full.indexOf('轉數快') !== -1) &&
      /credited|received|存入|收到|debited|transferred|轉出|轉賬/i.test(full))
  ) {
    const amtLine = cleanBody.match(/(?:^|\n)(?:payment\s+amount|付款金額|金額)[:：\s]*\n?\s*(?:[A-Z]{3}\s*[\d,.]+|HK\$[\d,.]+)/i);
    const amt = (amtLine && extractCurrencyAmount_(amtLine[0])) || extractCurrencyAmount_(full);
    if (!amt) return null;

    const isChongHing = senderLower.indexOf('chbank') !== -1 || /chong\s+hing\s+bank|創興銀行/i.test(full + '\n' + String(text || ''));
    const isIncoming = /credited|received|存入|收到/i.test(full) && !/debited|payee\s+name|收款人|轉賬至|支付/i.test(full);
    const partyMatch = cleanBody.match(/(?:payee\s+name|收款人姓名|收款人|付款人姓名|付款人)[:：\s]+([^\n\r]+)/i)
      || full.match(/(?:to|from|收款人姓名|收款人|付款人姓名|付款人)[:：\s]+([^\n\r,]+)/i);

    const noteParts = [];
    const targetMatch = cleanBody.match(/(?:^|\n)轉賬至[:：\s]+([^\n\r]+)/i);
    if (targetMatch) noteParts.push('轉賬至 ' + targetMatch[1].trim());
    const feeMatch = cleanBody.match(/(?:^|\n)手續費[:：\s]+(?:HKD|HK\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (feeMatch && parseAmount_(feeMatch[1]) > 0) noteParts.push('手續費 HK$' + feeMatch[1]);

    return {
      source: 'fps', type: isIncoming ? 'income' : 'expense',
      merchant: partyMatch ? normalizeMerchant_(partyMatch[1]) : (isIncoming ? 'FPS 轉數快入帳' : 'FPS 轉數快轉出'),
      merchant_raw: full.slice(0, 160), amount_orig: amt.amount, currency: amt.currency,
      payment_method: isChongHing ? '創興銀行 FPS' : 'HSBC FPS',
      category_hint: isIncoming ? '收入' : '', status_hint: 'needs_review',
      note: noteParts.join(' · ')
    };
  }

  const isCardSignal =
    senderLower.indexOf('hsbc_cnp@notification.hsbc.com.hk') !== -1 ||
    /credit\s+card\s+transaction\s+notification|滙豐信用卡交易通知|card-not-present|transaction\s+alert|was\s+used\s+for|has\s+been\s+approved|已批核|已授權|hsbc\s+sms|^hsbc:/i.test(full);

  if (isCardSignal) {
    const amtLine = cleanBody.match(/(?:^|\n)amount\s*[:：]?\s*\n?\s*([^\n]+)/i);
    const amt = (amtLine && extractCurrencyAmount_(amtLine[1])) || extractCurrencyAmount_(cleanBody) || extractCurrencyAmount_(full);
    if (!amt) return null;

    const tableMerch = cleanBody.match(/(?:^|\n)merchant\s*[:：]?\s*\n+\s*([^\n\r]+)/i);
    const inlineMerch = cleanBody.match(/(?:\bat\b|於)\s*([A-Za-z0-9\u4e00-\u9fff'&.*\-/ ]{2,45}?)(?=\s*(?:on|on your|using|Card|於|\d{2}\/\d{2}|\d{4}-\d{2}|has been|已批核|已授權)|[.,\n]|$)/i)
      || cleanBody.match(/Merchant[:\s]+([^\n\r]+)/i);
    const rawMerch = (tableMerch && tableMerch[1]) || (inlineMerch && inlineMerch[1]) || 'HSBC 信用卡消費';
    const merchant = normalizeMerchant_(rawMerch);
    const transferType = detectTransferType_(merchant, cleanBody);

    return {
      source: lower.indexOf('sms') !== -1 || full.length < 220 ? 'sms' : 'email',
      type: transferType || 'expense',
      merchant: merchant,
      merchant_raw: full.slice(0, 160),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: 'HSBC 信用卡',
      category_hint: transferType ? '內部轉帳' : '',
      status_hint: transferType ? 'auto' : ''
    };
  }
  return null;
}

/* ==================== Recurring Check ==================== */

function isRecurringAlreadyLogged_(rec, ym, existingTx) {
  if (!rec || !ym || !Array.isArray(existingTx)) return false;
  const recRef = rec.id ? ('recurring_' + rec.id + '_' + ym) : '';
  const recName = String(rec.name || '').trim();
  const recAmount = Number(rec.amount) || 0;

  for (let i = 0; i < existingTx.length; i++) {
    const tx = existingTx[i];
    if (recRef && tx.source_ref && String(tx.source_ref) === recRef) return true;
    if (
      tx.source === 'recurring' &&
      String(tx.date || '').indexOf(ym) === 0 &&
      String(tx.merchant || '').trim() === recName &&
      Math.abs((Number(tx.amount_orig) || 0) - recAmount) < 0.01
    ) {
      return true;
    }
  }
  return false;
}

function runDailyRecurringCheck() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const now = new Date();
    const hktStr = Utilities.formatDate(now, 'Asia/Hong_Kong', 'yyyy-MM-dd');
    const ym = hktStr.slice(0, 7);
    const todayDay = Number(hktStr.slice(8, 10));
    const y = Number(ym.slice(0, 4));
    const m = Number(ym.slice(5, 7));
    const lastDayOfMonth = new Date(y, m, 0).getDate();

    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.RECURRING);
    if (!sheet || sheet.getLastRow() <= 1) return;
    const rows = readObjects_(SHEETS.RECURRING);
    const existingTx = readObjects_(SHEETS.TX);
    const rawLastRuns = sheet.getRange(2, 10, sheet.getLastRow() - 1, 1).getValues();

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.active === false || String(r.active).toLowerCase() === 'false') continue;

      const normalizedLastRun = normalizeYearMonth_(r.last_run_ym);
      if (normalizedLastRun === ym) {
        const rawCell = rawLastRuns[i] ? rawLastRuns[i][0] : '';
        if (rawCell instanceof Date || String(rawCell) !== ym) {
          sheet.getRange(i + 2, 10).setNumberFormat('@').setValue(ym);
        }
        continue;
      }

      const targetDay = Math.min(Number(r.day_of_month) || 1, lastDayOfMonth);
      if (todayDay < targetDay) continue;

      const recRef = 'recurring_' + (r.id || i) + '_' + ym;
      if (isRecurringAlreadyLogged_(r, ym, existingTx)) {
        sheet.getRange(i + 2, 10).setNumberFormat('@').setValue(ym);
        continue;
      }

      const created = addManualTransaction_({
        date: hktStr,
        timestamp: hktStr + 'T08:00:00+08:00',
        source: 'recurring',
        type: r.type || 'expense',
        merchant: r.name,
        category: r.category || '訂閱服務',
        amount_orig: r.amount,
        currency: r.currency || 'HKD',
        payment_method: r.payment_method || 'HSBC 信用卡',
        note: '每月固定自動入帳',
        source_ref: recRef
      });
      if (created && created.transaction) {
        existingTx.push(created.transaction);
      }
      sheet.getRange(i + 2, 10).setNumberFormat('@').setValue(ym);
      try {
        if (created && created.transaction) {
          notifyNewTransactionIfEnabled_(created.transaction);
        }
      } catch (notifyErr) {
        console.error('Telegram recurring notification error:', notifyErr.message);
      }
    }
  } finally {
    lock.releaseLock();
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

  const cleanText = stripEmailBoilerplate_(rawText).slice(0, 800);
  const prompt = '你是香港個人記帳解析助手。請判斷以下銀行電郵是否為「已完成且涉及實際金錢流動」的交易。\n' +
    '凡屬以下情況一律回覆 {"is_transaction":false}：\n' +
    '- 推廣優惠、回贈宣傳、優惠券、RedCoin 活動\n' +
    '- 扣款失敗、達交易/增值上限 (Unable to pay / top up limit)\n' +
    '- 獎賞錢/積分轉換 (RewardCash to MoneyBack)\n' +
    '- 一次性密碼 OTP、系統維護、電子結單或錢包設定提示\n' +
    '主旨：' + subject + '\n內容：' + cleanText +
    '\n只回覆純 JSON：{"is_transaction":true,"merchant":"商戶或對方姓名","amount_orig":0,"currency":"HKD","type":"expense或income或transfer或refund","payment_method":"HSBC或PayMe"}';

  const text = callGeminiText_(apiKey, prompt);
  if (!text) return null;
  try {
    const obj = JSON.parse(text.replace(/```json|```/g, '').trim());
    if (!obj.is_transaction) return null;
    obj.source = 'email';
    obj.merchant_raw = cleanText.slice(0, 160);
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
    if (!(Number(item.amount_hkd) > 0)) continue;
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

function isGenericOctopusMerchant_(merchant) {
  const s = String(merchant || '').trim();
  if (!s) return true;
  return /^(purchase|payment|消費|付款|octopus|八達通|paid\s+with\s+octopus|apple\s+wallet\s*八達通|八達通消費(?:（待補金額）|\(待補金額\))?)$/i.test(s);
}

function isGenericPlaceholderMerchant_(merchant) {
  const s = String(merchant || '').trim();
  if (!s) return true;
  if (isGenericOctopusMerchant_(s)) return true;
  return /^(apple\s+pay\s*消費|未知商戶|手動記帳|hsbc\s*信用卡消費)$/i.test(s);
}

function stripBalanceSuffix_(text) {
  return String(text || '').replace(
    /(?:remaining(?:\s+balance)?|new\s+balance|current\s+balance|balance|剩餘餘額|餘額)\s*[:：]?\s*(?:HK\$|HKD|\$)?\s*[\d,.]+[\s\S]*/i,
    ''
  ).trim();
}

function isAmountOnlyText_(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  return /^[+\-]?\s*(?:HK\$|HKD|USD|JPY|GBP|EUR|TWD|CNY|RMB|\$)?\s*[\d,]+(?:\.\d{1,2})?(?:\s*(?:HKD|USD|JPY|GBP|EUR|TWD|CNY|RMB))?$/i.test(s);
}

function parseWalletNotification_(title, subtitle, body) {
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

  // Filter non-transaction notifications (low balance, card setup/verification, declined, entry tap without fare)
  if (/low\s+balance|balance\s+is\s+low|餘額不足|低餘額/i.test(combined)) return null;
  if (/declined|failed|unsuccessful|cancelled|rejected|未能付款|交易失敗|付款失敗|已被拒絕/i.test(combined)) return null;
  if (/ready\s+for\s+apple\s+pay|added\s+to\s+wallet|card\s+added|verification\s+code|驗證碼|已加入銀包|可以使用/i.test(combined)) return null;

  const cleanBody = stripBalanceSuffix_(b);
  const cleanSub = stripBalanceSuffix_(sub);
  const cleanCombined = stripBalanceSuffix_(combined);

  const amt =
    extractCurrencyAmount_(cleanBody) ||
    extractCurrencyAmount_(cleanSub) ||
    extractCurrencyAmount_(cleanCombined);
  if (!amt || !(amt.amount > 0)) return null;

  if (isOctopus) {
    // 1. Top-up / Auto-reload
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

    // 2. Transit (MTR / KMB / Citybus / Minibus / Ferry / Tram)
    if (/\b(?:mtr|kmb|citybus|nwfb|long\s*win|lrt|light\s*rail|tram|ferry|minibus|bus|transit)\b|港鐵|九巴|城巴|新巴|龍運|輕鐵|電車|渡輪|小巴|巴士|交通/i.test(combined)) {
      let transitMerchant = '八達通交通';
      if (sub && !isGenericOctopusMerchant_(sub) && !isAmountOnlyText_(sub)) {
        transitMerchant = normalizeMerchant_(sub);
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

    // 3. General Octopus purchase
    const hasSpecificSub = Boolean(sub && !isGenericOctopusMerchant_(sub) && !isAmountOnlyText_(sub));
    const merchant = hasSpecificSub ? normalizeMerchant_(sub) : '八達通消費';
    return {
      source: 'octopus',
      type: 'expense',
      merchant: merchant,
      merchant_raw: combined.slice(0, 160),
      amount_orig: amt.amount,
      currency: amt.currency,
      payment_method: 'Apple Wallet 八達通',
      category_hint: '',
      status_hint: hasSpecificSub ? '' : 'needs_review',
      note: '由 Apple Wallet 通知自動記錄'
    };
  }

  // Non-Octopus Apple Pay card notification (including in-app / online Apple Pay)
  const cardName = t || 'Apple Pay';
  let merchantCandidate = '';
  if (sub && !isAmountOnlyText_(sub)) {
    merchantCandidate = sub;
  } else {
    const bodyLines = cleanBody.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    for (let i = 0; i < bodyLines.length; i++) {
      if (!isAmountOnlyText_(bodyLines[i])) {
        merchantCandidate = bodyLines[i];
        break;
      }
    }
  }
  const merchant = normalizeMerchant_(merchantCandidate || 'Apple Pay 消費');
  const transferType = detectTransferType_(merchant, combined);

  return {
    source: 'apple_pay',
    type: transferType || 'expense',
    merchant: merchant,
    merchant_raw: combined.slice(0, 160),
    amount_orig: amt.amount,
    currency: amt.currency,
    payment_method: cardName,
    category_hint: transferType ? '內部轉帳' : '',
    status_hint: transferType ? 'auto' : '',
    note: '由 Apple Wallet 通知自動記錄'
  };
}

function findRecentOctopusPlaceholder_(incoming, existingList) {
  if (!incoming || incoming.source !== 'octopus' || !(Number(incoming.amount_hkd) > 0)) return null;
  const incTime = new Date(incoming.timestamp).getTime();
  if (isNaN(incTime)) return null;

  for (let i = existingList.length - 1; i >= 0; i--) {
    const item = existingList[i];
    if (item.source !== 'octopus') continue;
    if (Number(item.amount_hkd) !== 0 || item.status !== 'needs_review') continue;
    const itemTime = new Date(item.timestamp).getTime();
    if (isNaN(itemTime)) continue;
    const diffMin = Math.abs(incTime - itemTime) / 60000;
    if (diffMin <= 5) return item;
  }
  return null;
}

function findRecentOctopusForZeroDraft_(incoming, existingList) {
  if (!incoming || incoming.source !== 'octopus' || Number(incoming.amount_hkd) !== 0) return null;
  const incTime = new Date(incoming.timestamp).getTime();
  if (isNaN(incTime)) return null;

  for (let i = existingList.length - 1; i >= 0; i--) {
    const item = existingList[i];
    if (item.source !== 'octopus') continue;
    const itemTime = new Date(item.timestamp).getTime();
    if (isNaN(itemTime)) continue;
    const diffMin = Math.abs(incTime - itemTime) / 60000;
    const itemAmt = Number(item.amount_hkd) || 0;
    if (itemAmt > 0 && diffMin <= 2) return item;
    if (itemAmt === 0 && diffMin <= 1) return item;
  }
  return null;
}

function normalizeMerchant_(raw) {
  return String(raw || '未知商戶').replace(/\s+/g, ' ').trim().replace(/\s+(HK|HONG KONG|KOWLOON|NT)$/i, '').trim();
}

function detectTransferType_(merchant, rawText) {
  const s = (String(merchant || '') + ' ' + String(rawText || '')).toLowerCase();
  const kws = [
    'octopus add value', 'octopus top', 'aavs', '八達通增值',
    'payme top', 'payme 增值', 'payme from hsbc', 'payme 提現',
    'bank transfer was successful', 'from your payme wallet to your bank account',
    'card payment', '信用卡還款', '您已繳付信用卡款項', '繳付您的信用卡款項'
  ];
  for (let i = 0; i < kws.length; i++) {
    if (s.indexOf(kws[i]) !== -1) return 'transfer';
  }
  return null;
}

function parseAmount_(val) {
  if (typeof val === 'number') return Math.abs(val);
  const cleaned = String(val || '').replace(/[^0-9.-]/g, '');
  return Math.abs(parseFloat(cleaned) || 0);
}

function formatDateHkt_(dateObj) {
  const d = (dateObj instanceof Date && !isNaN(dateObj.getTime())) ? dateObj : new Date();
  return Utilities.formatDate(d, 'Asia/Hong_Kong', 'yyyy-MM-dd');
}

function formatTimestampHkt_(dateObj) {
  const d = (dateObj instanceof Date && !isNaN(dateObj.getTime())) ? dateObj : new Date();
  return Utilities.formatDate(d, 'Asia/Hong_Kong', "yyyy-MM-dd'T'HH:mm:ss'+08:00'");
}

function normalizeYearMonth_(val, tz) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz || 'Asia/Hong_Kong', 'yyyy-MM');
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}$/.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(0, 7);
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
      const parsed = new Date(s);
      if (!isNaN(parsed.getTime())) {
        return Utilities.formatDate(parsed, 'Asia/Hong_Kong', 'yyyy-MM');
      }
    }
    const m = s.match(/^(\d{4})[\/\-](\d{1,2})/);
    if (m) return m[1] + '-' + ('0' + m[2]).slice(-2);
  }
  return '';
}

function normalizeSheetCell_(header, val, ssTz) {
  if (header === 'last_run_ym') {
    if (val instanceof Date) {
      return Utilities.formatDate(val, ssTz || 'Asia/Hong_Kong', 'yyyy-MM');
    }
    if (typeof val === 'string') {
      return normalizeYearMonth_(val, ssTz);
    }
    return val === '' || val === null || val === undefined ? '' : String(val);
  }
  if (val instanceof Date) {
    if (header === 'date') {
      return Utilities.formatDate(val, ssTz || 'Asia/Hong_Kong', 'yyyy-MM-dd');
    }
    return formatTimestampHkt_(val);
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (header === 'date' && /^\d{4}-\d{2}-\d{2}T/.test(s)) {
      return formatDateHkt_(new Date(s));
    }
    if ((header === 'timestamp' || header === 'updated_at') && /^\d{4}-\d{2}-\d{2}T/.test(s)) {
      const parsed = new Date(s);
      if (!isNaN(parsed.getTime())) {
        return formatTimestampHkt_(parsed);
      }
    }
  }
  return val;
}

function appendNote_(oldNote, tag) {
  if (!oldNote) return tag;
  return oldNote.indexOf(tag) !== -1 ? oldNote : oldNote + ' · ' + tag;
}

function readObjects_(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const out = [];
  for (let r = 1; r < data.length; r++) {
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = normalizeSheetCell_(headers[c], data[r][c], ssTz);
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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEETS.TX);
  const ssTz = ss.getSpreadsheetTimeZone() || 'Asia/Hong_Kong';
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idCol = headers.indexOf('id');

  for (let r = 1; r < data.length; r++) {
    if (data[r][idCol] === id) {
      const current = {};
      headers.forEach(function (h, idx) {
        current[h] = normalizeSheetCell_(h, data[r][idx], ssTz);
      });
      const nextStatus = (updates && updates.status !== undefined && updates.status !== '')
        ? updates.status
        : 'verified';
      const merged = Object.assign({}, current, updates, { status: nextStatus });
      if (merged.date) merged.date = String(merged.date).slice(0, 10);
      if (typeof merged.timestamp === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(merged.timestamp.trim())) {
        const tsParsed = new Date(merged.timestamp.trim());
        if (!isNaN(tsParsed.getTime())) merged.timestamp = formatTimestampHkt_(tsParsed);
      }
      const gross = Number(merged.amount_hkd) || 0;
      const rec = Math.min(gross, Math.max(0, Number(merged.recovered_hkd) || 0));
      merged.recovered_hkd = rec;
      merged.my_share_hkd = Math.round((gross - rec) * 100) / 100;
      merged.dedup_key = (merged.date || formatDateHkt_(new Date())) + '_' + gross.toFixed(2);

      const rowVals = headers.map(function (h) { return merged[h]; });
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([rowVals]);

      if (learnRule && merged.merchant && merged.type !== 'income' && !isGenericPlaceholderMerchant_(merged.merchant)) {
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
      return [
        r.id || 'rec_' + Utilities.getUuid().slice(0, 6),
        r.name,
        r.day_of_month,
        r.amount,
        r.currency || 'HKD',
        r.category,
        r.type || 'expense',
        r.payment_method || '',
        r.active !== false,
        normalizeYearMonth_(r.last_run_ym)
      ];
    });
    sheet.getRange(2, 10, rows.length, 1).setNumberFormat('@');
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

/* ==================== Telegram Push Notifications ==================== */

const TG_PROPS = {
  BOT_TOKEN: 'TG_BOT_TOKEN',
  CHAT_ID: 'TG_CHAT_ID',
  ENABLED: 'TG_NOTIFY_ENABLED',
  SCOPE: 'TG_NOTIFY_SCOPE',
  SKIP_TRANSFERS: 'TG_SKIP_TRANSFERS',
  BUDGET_ALERT_ENABLED: 'TG_BUDGET_ALERT_ENABLED',
  BUDGET_ALERTS_SENT: 'TG_BUDGET_ALERTS_SENT'
};

function maskChatId_(chatId) {
  const s = String(chatId || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return s.slice(0, 2) + '***' + s.slice(-3);
}

function escapeTelegramHtml_(val) {
  return String(val === undefined || val === null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getNotificationSettingsSummary_() {
  const props = PropertiesService.getScriptProperties();
  const botToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();
  const configured = Boolean(botToken && chatId);
  return {
    enabled: configured && props.getProperty(TG_PROPS.ENABLED) === 'true',
    scope: props.getProperty(TG_PROPS.SCOPE) === 'review_only' ? 'review_only' : 'all',
    skipTransfers: props.getProperty(TG_PROPS.SKIP_TRANSFERS) !== 'false',
    budgetAlertEnabled: configured && props.getProperty(TG_PROPS.BUDGET_ALERT_ENABLED) === 'true',
    configured: configured,
    chatIdMasked: maskChatId_(chatId)
  };
}

function saveNotificationSettings_(payload) {
  const props = PropertiesService.getScriptProperties();

  if (payload && payload.clearCredentials) {
    props.deleteProperty(TG_PROPS.BOT_TOKEN);
    props.deleteProperty(TG_PROPS.CHAT_ID);
    props.setProperties({
      [TG_PROPS.ENABLED]: 'false',
      [TG_PROPS.BUDGET_ALERT_ENABLED]: 'false'
    });
    return { ok: true, notifications: getNotificationSettingsSummary_() };
  }

  const incomingToken = String((payload && payload.botToken) || '').trim();
  const incomingChatId = String((payload && payload.chatId) || '').trim();
  const existingToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const existingChatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();

  if (incomingToken && !/^\d+:[A-Za-z0-9_-]+$/.test(incomingToken)) {
    throw new Error('Telegram Bot Token 格式不正確（應類似 123456789:AAH...）');
  }
  if (incomingChatId && !/^-?\d+$/.test(incomingChatId)) {
    throw new Error('Telegram Chat ID 必須為數字');
  }

  const finalToken = incomingToken || existingToken;
  const finalChatId = incomingChatId || existingChatId;

  const nextEnabled = (payload && payload.enabled !== undefined)
    ? Boolean(payload.enabled)
    : props.getProperty(TG_PROPS.ENABLED) === 'true';
  const nextBudgetAlert = (payload && payload.budgetAlertEnabled !== undefined)
    ? Boolean(payload.budgetAlertEnabled)
    : props.getProperty(TG_PROPS.BUDGET_ALERT_ENABLED) === 'true';

  if ((nextEnabled || nextBudgetAlert) && (!finalToken || !finalChatId)) {
    throw new Error('請先填入 Telegram Bot Token 同 Chat ID');
  }

  const updates = {};
  if (incomingToken) updates[TG_PROPS.BOT_TOKEN] = incomingToken;
  if (incomingChatId) updates[TG_PROPS.CHAT_ID] = incomingChatId;
  if (payload && payload.enabled !== undefined) {
    updates[TG_PROPS.ENABLED] = nextEnabled ? 'true' : 'false';
  }
  if (payload && payload.scope !== undefined) {
    updates[TG_PROPS.SCOPE] = payload.scope === 'review_only' ? 'review_only' : 'all';
  }
  if (payload && payload.skipTransfers !== undefined) {
    updates[TG_PROPS.SKIP_TRANSFERS] = payload.skipTransfers ? 'true' : 'false';
  }
  if (payload && payload.budgetAlertEnabled !== undefined) {
    updates[TG_PROPS.BUDGET_ALERT_ENABLED] = nextBudgetAlert ? 'true' : 'false';
  }

  if (Object.keys(updates).length > 0) {
    props.setProperties(updates);
  }

  return { ok: true, notifications: getNotificationSettingsSummary_() };
}

function testTelegramNotification_(payload) {
  const props = PropertiesService.getScriptProperties();
  const botToken = String((payload && payload.botToken) || props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String((payload && payload.chatId) || props.getProperty(TG_PROPS.CHAT_ID) || '').trim();

  if (!botToken || !chatId) {
    throw new Error('尚未設定 Telegram Bot Token 或 Chat ID');
  }

  const nowStr = Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM-dd HH:mm');
  const msg = [
    '✅ <b>Auto Ledger 測試通知成功</b>',
    '',
    '你的 iPhone Telegram 自動入帳通知已成功連線！',
    '時間：' + escapeTelegramHtml_(nowStr) + ' (HKT)'
  ].join('\n');

  sendTelegramMessage_(botToken, chatId, msg);
  return { ok: true, message: '測試通知已發送至 Telegram！請檢查 iPhone 通知。' };
}

function sendTelegramMessage_(botToken, chatId, htmlText) {
  const cleanToken = String(botToken || '').trim();
  const cleanChatId = String(chatId || '').trim();
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(cleanToken)) {
    throw new Error('Telegram Bot Token 格式不正確（應類似 123456789:AAH...）');
  }
  if (!/^-?\d+$/.test(cleanChatId)) {
    throw new Error('Telegram Chat ID 必須為數字');
  }

  const url = 'https://api.telegram.org/bot' + cleanToken + '/sendMessage';
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({
      chat_id: cleanChatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    })
  });

  const code = res.getResponseCode();
  let data = null;
  try {
    data = JSON.parse(res.getContentText() || '{}');
  } catch (e) {
    data = {};
  }

  if (code !== 200 || !data.ok) {
    const desc = String(data.description || ('HTTP ' + code));
    if (code === 401 || /unauthorized/i.test(desc)) {
      throw new Error('Telegram Bot Token 無效，請檢查從 @BotFather 複製的 Token');
    }
    if (/chat not found/i.test(desc)) {
      throw new Error('找不到 Telegram Chat ID，請先點入你的 Bot 對話按 Start 再重試');
    }
    if (/bot was blocked/i.test(desc)) {
      throw new Error('Bot 已被封鎖，請先在 Telegram 解除封鎖後再重試');
    }
    throw new Error('Telegram 發送失敗：' + desc);
  }
  return data;
}

function formatSourceLabel_(source) {
  const map = {
    apple_pay: 'Apple Pay',
    octopus: '八達通',
    email: '銀行電郵',
    sms: '銀行短訊',
    fps: '轉數快 FPS',
    recurring: '每月固定支出',
    manual: '手動記帳'
  };
  return map[source] || source || '自動入帳';
}

function notifyNewTransactionIfEnabled_(tx) {
  if (!tx) return;
  const props = PropertiesService.getScriptProperties();
  const botToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();
  if (!botToken || !chatId) return;
  if (props.getProperty(TG_PROPS.ENABLED) !== 'true') return;

  const skipTransfers = props.getProperty(TG_PROPS.SKIP_TRANSFERS) !== 'false';
  if (skipTransfers && tx.type === 'transfer') return;

  const scope = props.getProperty(TG_PROPS.SCOPE) === 'review_only' ? 'review_only' : 'all';
  if (scope === 'review_only' && tx.status !== 'needs_review') return;

  const currency = String(tx.currency || 'HKD').toUpperCase();
  const amtOrig = Number(tx.amount_orig) || 0;
  const amtHkd = Number(tx.amount_hkd) || 0;
  const isPendingOctopus = tx.source === 'octopus' && amtHkd === 0;

  let header = '💳 <b>自動入帳</b>';
  if (isPendingOctopus) {
    header = '🚇 <b>八達通拍卡（待補金額）</b>';
  } else if (tx.status === 'needs_review') {
    header = '⚠️ <b>待核對自動入帳</b>';
  } else if (tx.type === 'income') {
    header = '💰 <b>自動入帳（收入）</b>';
  } else if (tx.type === 'transfer') {
    header = '🔄 <b>自動入帳（內部轉帳）</b>';
  }

  const amountLine = isPendingOctopus
    ? '待補填（HK$0.00）'
    : (currency !== 'HKD'
      ? (currency + ' ' + amtOrig.toFixed(2) + ' (≈ HK$' + amtHkd.toFixed(2) + ')')
      : ('HK$' + amtHkd.toFixed(2)));

  const timePart = String(tx.timestamp || '').length >= 16
    ? String(tx.timestamp).slice(0, 16).replace('T', ' ')
    : String(tx.date || '');

  const lines = [
    header,
    '商戶：<b>' + escapeTelegramHtml_(tx.merchant || '未知商戶') + '</b>',
    '金額：<b>' + escapeTelegramHtml_(amountLine) + '</b>',
    '分類：' + escapeTelegramHtml_(tx.category || '其他'),
    '來源：' + escapeTelegramHtml_(tx.payment_method || formatSourceLabel_(tx.source)),
    '時間：' + escapeTelegramHtml_(timePart)
  ];
  if (isPendingOctopus) {
    lines.push('提示：系統未回傳銀碼，請打開 Auto Ledger 點擊此筆補填金額');
  } else if (tx.note) {
    lines.push('備註：' + escapeTelegramHtml_(tx.note));
  }

  sendTelegramMessage_(botToken, chatId, lines.join('\n'));
}

function checkAndNotifyBudgetAlert_(tx) {
  if (!tx || tx.type !== 'expense' || !tx.category || !(Number(tx.amount_hkd) > 0)) return;
  const props = PropertiesService.getScriptProperties();
  const botToken = String(props.getProperty(TG_PROPS.BOT_TOKEN) || '').trim();
  const chatId = String(props.getProperty(TG_PROPS.CHAT_ID) || '').trim();
  if (!botToken || !chatId) return;
  if (props.getProperty(TG_PROPS.BUDGET_ALERT_ENABLED) !== 'true') return;

  const budgets = readObjects_(SHEETS.BUDGETS);
  let limit = 0;
  for (let i = 0; i < budgets.length; i++) {
    if (budgets[i].category === tx.category) {
      limit = Number(budgets[i].monthly_limit_hkd) || 0;
      break;
    }
  }
  if (limit <= 0) return;

  const ym = String(tx.date || formatDateHkt_(new Date())).slice(0, 7);
  const allTx = readObjects_(SHEETS.TX);
  let spent = 0;
  for (let i = 0; i < allTx.length; i++) {
    const row = allTx[i];
    if (row.type !== 'expense') continue;
    if (row.category !== tx.category) continue;
    if (String(row.date || '').indexOf(ym) !== 0) continue;
    spent += Number(row.my_share_hkd !== '' && row.my_share_hkd !== undefined ? row.my_share_hkd : row.amount_hkd) || 0;
  }

  const pct = (spent / limit) * 100;
  if (pct < 80) return;

  const level = pct >= 100 ? 100 : 80;
  let sentMap = {};
  try {
    sentMap = JSON.parse(props.getProperty(TG_PROPS.BUDGET_ALERTS_SENT) || '{}') || {};
  } catch (e) {
    sentMap = {};
  }

  // Keep only current month to avoid property bloat
  const monthSent = (sentMap[ym] && typeof sentMap[ym] === 'object') ? sentMap[ym] : {};
  const key = tx.category + ':' + level;
  if (monthSent[key]) return;

  const title = level >= 100
    ? '🚨 <b>分類預算已超支（' + pct.toFixed(0) + '%）</b>'
    : '⚠️ <b>分類預算提醒（已達 ' + pct.toFixed(0) + '%）</b>';

  const msg = [
    title,
    '分類：<b>' + escapeTelegramHtml_(tx.category) + '</b>（' + escapeTelegramHtml_(ym) + '）',
    '本月累計：<b>HK$' + spent.toFixed(2) + '</b> / HK$' + limit.toFixed(0),
    '最新入帳：' + escapeTelegramHtml_(tx.merchant || '') + ' HK$' + (Number(tx.my_share_hkd || tx.amount_hkd) || 0).toFixed(2)
  ].join('\n');

  sendTelegramMessage_(botToken, chatId, msg);

  monthSent[key] = true;
  if (level >= 100) {
    monthSent[tx.category + ':80'] = true;
  }
  const nextSentMap = {};
  nextSentMap[ym] = monthSent;
  props.setProperty(TG_PROPS.BUDGET_ALERTS_SENT, JSON.stringify(nextSentMap));
}

