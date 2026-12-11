import { CATEGORIES } from '../config.js';
import { computeMonthlyStats } from '../parser-core.js';
import {
  LedgerApi,
  getDefaultNotificationSettings,
  getStoredConfig,
  hashPin,
  resetDemoState,
  saveStoredConfig
} from '../api.js';
import { exportCsv, exportExcel, exportJson } from '../exporter.js';
import { escapeHtml, loadInitialData, showToast, state, updateTopbarChrome } from '../state.js';
import { openConfirmModal } from '../components/modals.js';

function getExportFilteredRows() {
  const { start, end, category, includeTransfers } = state.exportRange;
  return state.transactions.filter((t) => {
    const d = t.date || '';
    if (start && d < start) return false;
    if (end && d > end) return false;
    if (!includeTransfers && t.type === 'transfer') return false;
    if (category !== 'all' && t.category !== category) return false;
    return true;
  });
}

export function renderSettings(root) {
  const cfg = getStoredConfig();
  const exportRows = getExportFilteredRows();
  const notif = state.notifications || getDefaultNotificationSettings();
  let tgScope = notif.scope === 'review_only' ? 'review_only' : 'all';

  root.innerHTML = `
    <div class="grid-2">
      <!-- Export Center -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">一鍵匯出中心</h3>
          <span class="tag aa num" id="export-count-badge">共 ${exportRows.length} 筆符合</span>
        </div>
        <div class="form-grid" style="margin-bottom:16px;">
          <div class="form-field">
            <label class="field-label" for="exp-start">開始日期</label>
            <input id="exp-start" class="input" type="date" value="${state.exportRange.start}" />
          </div>
          <div class="form-field">
            <label class="field-label" for="exp-end">結束日期</label>
            <input id="exp-end" class="input" type="date" value="${state.exportRange.end}" />
          </div>
          <div class="form-field">
            <label class="field-label" for="exp-cat">分類篩選</label>
            <select id="exp-cat" class="input">
              <option value="all">全部分類</option>
              ${CATEGORIES.map((c) => `<option value="${c.id}" ${state.exportRange.category === c.id ? 'selected' : ''}>${c.label}</option>`).join('')}
            </select>
          </div>
          <div class="form-field" style="justify-content:flex-end;">
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;padding:10px 0;">
              <input id="exp-transfers" type="checkbox" ${state.exportRange.includeTransfers ? 'checked' : ''} />
              包含內部轉帳（八達通增值等）
            </label>
          </div>
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button id="btn-export-xlsx" class="btn btn-primary" type="button">匯出 Excel (.xlsx)</button>
          <button id="btn-export-csv" class="btn" type="button">匯出 CSV (UTF-8)</button>
          <button id="btn-export-json" class="btn" type="button">匯出 JSON 備份</button>
        </div>
      </div>

      <!-- Connection & Security -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Google Sheets 連線與安全鎖</h3>
          <span class="tag">${state.mode === 'live' ? 'Live 模式' : 'Demo 模式'}</span>
        </div>
        <div class="form-grid" style="margin-bottom:14px;">
          <div class="form-field full">
            <label class="field-label" for="cfg-gas-url">Google Apps Script Web App URL</label>
            <input id="cfg-gas-url" class="input" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${escapeHtml(cfg.gasUrl)}" />
          </div>
          <div class="form-field">
            <label class="field-label" for="cfg-api-token">API Token（與後端 Properties 一致）</label>
            <input id="cfg-api-token" class="input" type="password" placeholder="輸入自訂存取 Token" value="${escapeHtml(cfg.apiToken)}" />
          </div>
          <div class="form-field">
            <label class="field-label" for="cfg-pin">App 解鎖 PIN 碼（選填，留空不鎖定）</label>
            <input id="cfg-pin" class="input" type="password" inputmode="numeric" placeholder="${cfg.pinHash ? '已設定 PIN（輸入新碼覆蓋）' : '例如 6 位數字'}" />
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-save-live" class="btn btn-primary btn-sm" type="button">儲存並測試 Live 連線</button>
          <button id="btn-switch-demo" class="btn btn-sm" type="button">切換 Demo 模式</button>
          <button id="btn-reset-demo" class="btn btn-sm" type="button">重設 Demo 資料</button>
          ${cfg.pinHash ? '<button id="btn-clear-pin" class="btn btn-sm btn-danger" type="button">清除 PIN 鎖</button>' : ''}
        </div>
      </div>
    </div>

    <!-- iPhone Telegram Push Notifications -->
    <div class="card" style="margin-top:18px;">
      <div class="card-header">
        <div>
          <h3 class="card-title">iPhone 自動入帳通知（Telegram Bot）</h3>
          <span class="card-subtitle">Apple Pay / 八達通 / HSBC Email / PayMe / 固定支出寫入後即時推送至 iPhone 鎖屏</span>
        </div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <span class="tag ${notif.configured ? 'aa' : ''}">${notif.configured ? `已綁定 ${escapeHtml(notif.chatIdMasked || 'Chat ID')}` : '未設定憑證'}</span>
          <span class="tag ${notif.enabled ? 'fx' : ''}">${notif.enabled ? '通知已開啟' : '通知已關閉'}</span>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:0;">
        <div>
          <div class="toggle-row">
            <div>
              <div class="toggle-title">啟用新帳目自動通知</div>
              <div class="toggle-desc">隨時一鍵開／關全部自動入帳推送，無需修改 iPhone 捷徑</div>
            </div>
            <label class="switch" aria-label="啟用新帳目自動通知">
              <input id="tg-enabled" type="checkbox" ${notif.enabled ? 'checked' : ''} />
              <span class="switch-slider"></span>
            </label>
          </div>

          <div class="form-field" style="margin-bottom:12px;">
            <label class="field-label">自動入帳通知範圍</label>
            <div class="seg-tabs" style="grid-template-columns: repeat(2, 1fr);">
              <button class="seg-tab ${tgScope === 'all' ? 'active' : ''}" data-tg-scope="all" type="button">全部自動入帳</button>
              <button class="seg-tab ${tgScope === 'review_only' ? 'active' : ''}" data-tg-scope="review_only" type="button">只通知待核對</button>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:8px;">
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
              <input id="tg-skip-transfers" type="checkbox" ${notif.skipTransfers !== false ? 'checked' : ''} />
              略過內部轉帳（八達通增值、PayMe 增值、信用卡還款）
            </label>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
              <input id="tg-budget-alert" type="checkbox" ${notif.budgetAlertEnabled ? 'checked' : ''} />
              啟用分類預算達 80% / 100% 時發送超支提醒（每月每級只提一次）
            </label>
          </div>
        </div>

        <div>
          <div class="form-grid" style="margin-bottom:12px;">
            <div class="form-field full">
              <label class="field-label" for="tg-bot-token">Telegram Bot Token（安全存於 Apps Script Properties）</label>
              <input id="tg-bot-token" class="input" type="password" autocomplete="off" placeholder="${notif.configured ? '已安全儲存（留空保持不變，輸入新碼可更新）' : '例如：123456789:AAH...'}" />
            </div>
            <div class="form-field full">
              <label class="field-label" for="tg-chat-id">Telegram Chat ID</label>
              <input id="tg-chat-id" class="input num" type="text" inputmode="numeric" autocomplete="off" placeholder="${notif.chatIdMasked ? `目前：${notif.chatIdMasked}（留空保持不變）` : '例如：987654321'}" />
            </div>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="btn-save-tg" class="btn btn-primary btn-sm" type="button">儲存通知設定</button>
            <button id="btn-test-tg" class="btn btn-sm" type="button">發送測試通知</button>
            ${notif.configured ? '<button id="btn-clear-tg" class="btn btn-sm btn-danger" type="button">清除憑證</button>' : ''}
          </div>

          <details class="setup-details">
            <summary>3 步取得 Telegram Bot Token 同 Chat ID</summary>
            <ol class="setup-steps">
              <li>喺 Telegram 搵 <code>@BotFather</code>，傳送 <code>/newbot</code> 改個名建立你嘅私人記帳 Bot，複製佢俾你嘅 <strong>Bot Token</strong>。</li>
              <li>點入你啱啱開好嘅 Bot 對話，按底部 <strong>Start</strong>（必須先按 Start，Bot 先有權限傳訊息俾你）。</li>
              <li>喺 Telegram 搵 <code>@userinfobot</code> 按 Start，複製佢回覆嘅數字 <strong>Id</strong> 貼入上方 Chat ID，再按「儲存通知設定」同「發送測試通知」即成！</li>
            </ol>
          </details>
        </div>
      </div>
    </div>

    <div class="grid-2" style="margin-top:18px;">
      <!-- Budgets Editor -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">各分類月度預算上限 (HKD)</h3>
          <button id="btn-save-budgets" class="btn btn-sm btn-primary" type="button">儲存預算</button>
        </div>
        <div class="form-grid">
          ${CATEGORIES.map((cat) => {
            const b = state.budgets.find((x) => x.category === cat.id);
            const val = b ? b.monthly_limit_hkd : 0;
            return `
              <div class="form-field">
                <label class="field-label">${cat.label}</label>
                <input class="input num budget-input" data-budget-cat="${cat.id}" type="number" min="0" step="100" value="${val}" />
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Learned Merchant Rules -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">商戶自動分類規則庫 (${state.rules.length})</h3>
          <span class="card-subtitle">優先於 AI 秒速分類</span>
        </div>
        <div style="max-height:360px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">
          ${state.rules
            .map(
              (r) => `
            <div class="recurring-row">
              <div>
                <div style="font-weight:600;font-size:13px;">${escapeHtml(r.pattern)} <span class="tag">${escapeHtml(r.category)}</span></div>
                <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">比對: ${r.match_type || 'contains'} · 命中 ${r.hit_count || 0} 次</div>
              </div>
              <button class="btn btn-sm btn-danger" data-del-rule="${escapeHtml(r.id || r.pattern)}" type="button">刪除</button>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  // Export range listeners
  const syncExportCount = () => {
    const count = getExportFilteredRows().length;
    document.getElementById('export-count-badge').textContent = `共 ${count} 筆符合`;
  };
  document.getElementById('exp-start').addEventListener('change', (e) => { state.exportRange.start = e.target.value; syncExportCount(); });
  document.getElementById('exp-end').addEventListener('change', (e) => { state.exportRange.end = e.target.value; syncExportCount(); });
  document.getElementById('exp-cat').addEventListener('change', (e) => { state.exportRange.category = e.target.value; syncExportCount(); });
  document.getElementById('exp-transfers').addEventListener('change', (e) => { state.exportRange.includeTransfers = e.target.checked; syncExportCount(); });

  document.getElementById('btn-export-csv').addEventListener('click', () => {
    const rows = getExportFilteredRows();
    exportCsv(rows, `auto-ledger-${state.exportRange.start || 'all'}.csv`);
    showToast(`已匯出 ${rows.length} 筆 CSV 帳目`);
  });

  document.getElementById('btn-export-xlsx').addEventListener('click', () => {
    try {
      const rows = getExportFilteredRows();
      const stats = computeMonthlyStats(rows, state.budgets, state.yearMonth);
      exportExcel(rows, stats, `auto-ledger-${state.yearMonth}.xlsx`);
      showToast(`已匯出 Excel 多分頁報表 (${rows.length} 筆)`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-export-json').addEventListener('click', () => {
    const rows = getExportFilteredRows();
    exportJson({ exportedAt: new Date().toISOString(), transactions: rows, rules: state.rules, budgets: state.budgets }, `auto-ledger-backup.json`);
    showToast('已匯出 JSON 完整備份');
  });

  // Connection & PIN
  document.getElementById('btn-save-live').addEventListener('click', async () => {
    const gasUrl = document.getElementById('cfg-gas-url').value.trim();
    const apiToken = document.getElementById('cfg-api-token').value.trim();
    const rawPin = document.getElementById('cfg-pin').value.trim();
    const updates = { gasUrl, apiToken };
    if (rawPin) updates.pinHash = await hashPin(rawPin);
    saveStoredConfig(updates);

    if (!gasUrl || !apiToken) {
      showToast('已儲存設定，請填入 URL 同 Token 先可測試 Live 連線', 'error');
      return;
    }
    try {
      showToast('正在測試 Apps Script 連線...');
      await LedgerApi.testConnection(gasUrl, apiToken);
      saveStoredConfig({ mode: 'live' });
      await loadInitialData();
      showToast('Live 連線成功！已載入 Google Sheets 帳本');
    } catch (err) {
      showToast(`連線失敗：${err.message}`, 'error');
    }
  });

  document.getElementById('btn-switch-demo').addEventListener('click', async () => {
    const rawPin = document.getElementById('cfg-pin').value.trim();
    const updates = { mode: 'demo' };
    if (rawPin) updates.pinHash = await hashPin(rawPin);
    saveStoredConfig(updates);
    await loadInitialData();
    showToast('已切換至 Demo 預覽模式');
  });

  document.getElementById('btn-reset-demo').addEventListener('click', () => {
    openConfirmModal({
      title: '重設 Demo 示範資料',
      message: '這會清除你目前在 Demo 模式新增、修改或刪除的所有本機資料，並還原為預設示範帳本。',
      confirmLabel: '確認重設',
      onConfirm: async () => {
        const fresh = resetDemoState();
        state.transactions = fresh.transactions;
        state.rules = fresh.rules;
        state.budgets = fresh.budgets;
        state.recurring = fresh.recurring;
        state.notifications = fresh.notifications || getDefaultNotificationSettings();
        updateTopbarChrome();
        renderSettings(root);
        showToast('Demo 示範資料已重設');
      }
    });
  });

  const clearPinBtn = document.getElementById('btn-clear-pin');
  if (clearPinBtn) {
    clearPinBtn.addEventListener('click', () => {
      openConfirmModal({
        title: '清除 PIN 碼鎖定',
        message: '清除後開啟 Auto Ledger 將不再需要輸入解鎖 PIN 碼。',
        confirmLabel: '確認清除',
        onConfirm: async () => {
          saveStoredConfig({ pinHash: '' });
          renderSettings(root);
          showToast('已清除 PIN 碼鎖定');
        }
      });
    });
  }

  // Telegram Notification Settings
  document.querySelectorAll('[data-tg-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tgScope = btn.dataset.tgScope;
      document.querySelectorAll('[data-tg-scope]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.getElementById('btn-save-tg').addEventListener('click', async () => {
    const saveBtn = document.getElementById('btn-save-tg');
    const payload = {
      enabled: document.getElementById('tg-enabled').checked,
      scope: tgScope,
      skipTransfers: document.getElementById('tg-skip-transfers').checked,
      budgetAlertEnabled: document.getElementById('tg-budget-alert').checked,
      botToken: document.getElementById('tg-bot-token').value.trim(),
      chatId: document.getElementById('tg-chat-id').value.trim()
    };

    if ((payload.enabled || payload.budgetAlertEnabled) && !notif.configured && (!payload.botToken || !payload.chatId)) {
      showToast('請先填入 Telegram Bot Token 同 Chat ID', 'error');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';
    try {
      const res = await LedgerApi.saveNotificationSettings(payload);
      if (res && res.notifications) state.notifications = res.notifications;
      renderSettings(root);
      showToast('已儲存 iPhone Telegram 通知設定');
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = '儲存通知設定';
      showToast(err.message || '儲存通知設定失敗', 'error');
    }
  });

  document.getElementById('btn-test-tg').addEventListener('click', async () => {
    const testBtn = document.getElementById('btn-test-tg');
    const botToken = document.getElementById('tg-bot-token').value.trim();
    const chatId = document.getElementById('tg-chat-id').value.trim();
    if (state.mode === 'live' && !notif.configured && (!botToken || !chatId)) {
      showToast('請先輸入 Bot Token 同 Chat ID 再測試', 'error');
      return;
    }
    testBtn.disabled = true;
    testBtn.textContent = '發送中...';
    try {
      const res = await LedgerApi.testTelegramNotification({ botToken, chatId });
      showToast((res && res.message) || '測試通知已發送至 Telegram！');
    } catch (err) {
      showToast(err.message || '發送測試通知失敗', 'error');
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = '發送測試通知';
    }
  });

  const clearTgBtn = document.getElementById('btn-clear-tg');
  if (clearTgBtn) {
    clearTgBtn.addEventListener('click', () => {
      openConfirmModal({
        title: '清除 Telegram 通知憑證',
        message: '清除後會從後端移除已儲存的 Bot Token 同 Chat ID，並自動關閉通知開關。',
        confirmLabel: '確認清除',
        onConfirm: async () => {
          const res = await LedgerApi.saveNotificationSettings({ clearCredentials: true });
          if (res && res.notifications) state.notifications = res.notifications;
          renderSettings(root);
          showToast('已清除 Telegram 通知憑證');
        }
      });
    });
  }

  // Save budgets
  document.getElementById('btn-save-budgets').addEventListener('click', async () => {
    const inputs = document.querySelectorAll('.budget-input');
    const nextBudgets = Array.from(inputs).map((inp) => ({
      category: inp.dataset.budgetCat,
      monthly_limit_hkd: Math.max(0, Number(inp.value) || 0),
      alert_threshold_pct: 80
    }));
    state.budgets = await LedgerApi.saveBudgets(nextBudgets);
    showToast('已儲存月度預算設定');
  });

  // Delete rule
  document.querySelectorAll('[data-del-rule]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.delRule;
      const rule = state.rules.find((r) => (r.id || r.pattern) === key);
      openConfirmModal({
        title: '刪除商戶自動分類規則',
        message: '刪除後系統將不再自動套用此關鍵字規則，需由 AI 重新判斷。',
        detailsHtml: rule
          ? `
            <div class="confirm-summary-row"><span class="confirm-summary-label">關鍵字</span><span class="confirm-summary-val">${escapeHtml(rule.pattern)}</span></div>
            <div class="confirm-summary-row"><span class="confirm-summary-label">類型 / 分類</span><span class="confirm-summary-val">${escapeHtml(rule.type || 'expense')} · ${escapeHtml(rule.category || '其他')}</span></div>
          `
          : '',
        confirmLabel: '確認刪除',
        onConfirm: async () => {
          state.rules = await LedgerApi.deleteRule(key);
          showToast('已刪除商戶規則');
          renderSettings(root);
        }
      });
    });
  });
}
