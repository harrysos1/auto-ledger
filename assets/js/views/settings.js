import { getActiveCategories, getAllCategories, renderIconByKey, setRuntimeCategories } from '../config.js';
import { computeRangeStats, detectCsvMapping, findUnconfiguredCardPaymentMethods, isDeletedTransaction, normalizeBalanceSheetConfig, normalizeTagsString, normalizeTaxReserveConfig, parseCsvText } from '../parser-core.js';
import {
  LedgerApi,
  getDefaultNotificationSettings,
  getStoredConfig,
  hashPin,
  resetDemoState,
  saveStoredConfig
} from '../api.js';
import { exportCsv, exportExcel, exportJson } from '../exporter.js';
import {
  applyPrivacyMode,
  applyThemePreference,
  ensureHistoryLoaded,
  escapeHtml,
  getThemePreference,
  loadInitialData,
  renderCurrentView,
  savePrivacyPreferences,
  setView,
  showToast,
  state,
  updateTopbarChrome
} from '../state.js';
import {
  applyReturnedTransactions,
  formatRelativeTime,
  openAuditLogModal,
  openAutomationHealthModal,
  openConfirmModal,
  openRuleModal,
  openTrashModal,
  showUndoToast
} from '../components/modals.js';
import { openAccountModal, openBalanceSheetSettingsModal, openCategoryModal } from '../components/m3-modals.js';
import { bindCollapsibles, enhanceCollapsibleCards, openCollapsible } from '../collapsible.js';

function getExportFilteredRows() {
  const { start, end, category, includeTransfers } = state.exportRange;
  return state.transactions.filter((t) => {
    if (isDeletedTransaction(t)) return false;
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
  const themePref = getThemePreference();
  let tgScope = notif.scope === 'review_only' ? 'review_only' : 'all';
  const activeCats = getActiveCategories();
  const allCats = getAllCategories();
  const accounts = state.accounts || [];
  const hasTaxCat = allCats.some((c) => c.label === '稅務');
  const accTypeLabels = { credit_card: '信用卡', wallet: '電子錢包', cash: '現金 / 銀行' };
  const lastBackupMs = state.lastBackupAt ? new Date(state.lastBackupAt).getTime() : 0;
  const backupAgeDays = lastBackupMs ? Math.floor((Date.now() - lastBackupMs) / 86400000) : null;
  const backupStale = !lastBackupMs || backupAgeDays > 30;
  const outbox = state.outbox || [];

  root.innerHTML = `
    <nav class="view-subnav settings-subnav" aria-label="設定分組">
      ${[['finance','財務設定'],['automation','自動化'],['data','資料與備份'],['appearance','外觀與私隱']].map(([id,label]) => `<button type="button" class="view-subnav-btn settings-subnav-btn ${(state.settingsGroup || 'finance') === id ? 'active' : ''}" data-settings-group="${id}" aria-pressed="${(state.settingsGroup || 'finance') === id}">${label}</button>`).join('')}
    </nav>
    <div class="grid-2">
      <!-- Export Center -->
      <div class="card" id="settings-export-card">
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
              ${activeCats.map((c) => `<option value="${escapeHtml(c.id)}" ${state.exportRange.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
              <option value="投資儲蓄" ${state.exportRange.category === '投資儲蓄' ? 'selected' : ''}>投資儲蓄</option>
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
          <button id="btn-export-json" class="btn" type="button">匯出篩選 JSON</button>
        </div>
      </div>

      <!-- Connection & Security -->
      <div class="card" id="settings-connection-card">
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
            <input id="cfg-api-token" class="input" type="password" placeholder="輸入完整存取 API_TOKEN" value="${escapeHtml(cfg.apiToken)}" />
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


    <!-- Milestone 6.1 Trust Foundation -->
    <div class="card" id="settings-health-card" style="margin-top:18px;">
      <div class="card-header">
        <div>
          <h3 class="card-title">自動入帳健康、回收桶與操作紀錄</h3>
          <span class="card-subtitle">
            ${state.automationHealth
              ? `狀態：${state.automationHealth.overallStatus === 'healthy' ? '正常' : state.automationHealth.overallStatus === 'error' ? '異常' : state.automationHealth.overallStatus === 'warning' ? '需要注意' : '未明'} · Gmail ${escapeHtml(formatRelativeTime(state.automationHealth.lastGmailSync))}同步`
              : '查看 Gmail、Apple Wallet、SMS、固定排程、OCR 同 Telegram 狀態'}
          </span>
        </div>
        <span class="tag aa num">回收桶 ${Number(state.trashCount) || 0} 筆</span>
      </div>
      <p style="margin:0 0 14px;font-size:13px;line-height:1.55;color:var(--text-secondary);">
        刪除只會移至回收桶保留至少 30 日（不會自動永久刪除）；重要修改可用 Audit Log Undo 復原。
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button id="btn-open-health" class="btn btn-primary" type="button">自動入帳健康中心</button>
        <button id="btn-open-trash" class="btn" type="button">回收桶 (${Number(state.trashCount) || 0})</button>
        <button id="btn-open-audit" class="btn" type="button">操作紀錄／Audit Log</button>
      </div>
    </div>


    <div class="card data-safety-card" style="margin-top:18px;" id="settings-data-safety">
      <div class="card-header"><div><h3 class="card-title">資料安全中心：完整備份、還原與匯入</h3><span class="card-subtitle">包含全部交易（含回收桶）、規則、預算、帳戶、月結單及非秘密設定；唔包含 Token 或 PIN。</span></div><span class="tag ${backupStale ? 'review' : 'aa'}">${state.lastBackupAt ? `上次備份 ${escapeHtml(formatRelativeTime(state.lastBackupAt))}` : '未有備份紀錄'}</span></div>
      ${backupStale ? '<div class="backup-warning">備份已超過 30 日或未曾備份，建議即刻下載一份完整備份。</div>' : ''}
      <div class="data-safety-grid">
        <section>
          <h4>完整備份</h4>
          <label class="check-row"><input id="backup-include-trash" type="checkbox" checked /> 包含回收桶</label>
          <label class="check-row"><input id="backup-include-audit" type="checkbox" /> 包含 Audit Log（檔案會較大）</label>
          <button id="btn-full-backup" class="btn btn-primary" type="button">下載完整備份 JSON</button>
        </section>
        <section>
          <h4>還原備份</h4>
          <input id="restore-file" class="input" type="file" accept="application/json,.json" aria-label="選擇備份 JSON" />
          <div class="seg-tabs restore-mode-tabs"><button class="seg-tab active" data-restore-mode="merge" type="button">合併還原（預設）</button><button class="seg-tab" data-restore-mode="replace" type="button">取代還原（進階）</button></div>
          <div id="restore-preview" class="data-preview">選擇備份後會先預覽，唔會即刻改資料。</div>
          <div id="restore-replace-guards" hidden>
            <label class="check-row"><input id="restore-current-downloaded" type="checkbox" /> 我已下載目前資料嘅完整備份</label>
            <input id="restore-confirm-text" class="input" placeholder="輸入「取代還原」確認" aria-label="取代還原確認文字" />
          </div>
          <button id="btn-apply-restore" class="btn" type="button" disabled>套用還原</button>
        </section>
        <section>
          <h4>CSV 匯入</h4>
          <input id="import-file" class="input" type="file" accept="text/csv,.csv" aria-label="選擇 CSV" />
          <div id="import-mapping" class="import-mapping"></div>
          <label class="check-row"><input id="import-trust-status" type="checkbox" /> 信任 Auto Ledger CSV 狀態（否則全部待核對）</label>
          <div id="import-preview" class="data-preview">支援 Auto Ledger CSV 及一般銀行／信用卡 CSV；匯入前會預覽重複同無效行，唔會自動建立商戶規則。</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;"><button id="btn-preview-import" class="btn" type="button" disabled>預覽匯入</button><button id="btn-apply-import" class="btn btn-primary" type="button" disabled>確認匯入</button></div>
        </section>
        <section>
          <h4>離線待同步 Outbox（${outbox.length}）</h4>
          <div id="outbox-list" class="outbox-list">${outbox.length ? outbox.map((item) => `<div class="outbox-row"><span><strong>${escapeHtml(item.operation || '操作')}</strong><small>${escapeHtml(item.status || 'pending')} · ${escapeHtml(formatRelativeTime(item.created_at))}${item.error ? ` · ${escapeHtml(item.error)}` : ''}</small></span>${item.status === 'conflict' ? `<span class="outbox-actions"><button class="btn btn-sm" data-outbox-keep="${escapeHtml(item.mutationId)}" type="button">保留本機</button><button class="btn btn-sm" data-outbox-discard="${escapeHtml(item.mutationId)}" type="button">放棄本機</button></span>` : ''}</div>`).join('') : '<div class="empty-state">無待同步操作</div>'}</div>
          <button id="btn-flush-outbox" class="btn" type="button" ${outbox.length ? '' : 'disabled'}>立即重試同步</button>
        </section>
      </div>
    </div>

    <!-- Theme Switcher -->
    <div class="card" id="settings-appearance-card" style="margin-top:18px;">
      <div class="card-header">
        <div>
          <h3 class="card-title">外觀主題</h3>
          <span class="card-subtitle">即時切換深色、淺色或跟隨系統外觀</span>
        </div>
        <div class="period-pills" id="theme-switcher" role="group" aria-label="外觀主題">
          <button type="button" class="period-pill ${themePref === 'dark' ? 'active' : ''}" data-theme-pref="dark">深色</button>
          <button type="button" class="period-pill ${themePref === 'light' ? 'active' : ''}" data-theme-pref="light">淺色</button>
          <button type="button" class="period-pill ${themePref === 'system' ? 'active' : ''}" data-theme-pref="system">跟隨系統</button>
        </div>
      </div>
      <div class="privacy-controls">
        <label class="check-row"><input id="privacy-hide-amounts" type="checkbox" ${state.privacyMode ? 'checked' : ''} /> 隱藏金額與商戶（私隱模式）</label>
        <label>自動鎖定 <select id="privacy-auto-lock" class="input"><option value="0" ${Number(state.autoLockMinutes) === 0 ? 'selected' : ''}>關閉</option><option value="1" ${Number(state.autoLockMinutes) === 1 ? 'selected' : ''}>1 分鐘</option><option value="5" ${Number(state.autoLockMinutes) === 5 ? 'selected' : ''}>5 分鐘</option><option value="15" ${Number(state.autoLockMinutes) === 15 ? 'selected' : ''}>15 分鐘</option></select></label>
        <p>切去背景時會模糊畫面；如已設定 PIN，返嚟時可按自動鎖定時間重新上鎖。網頁無法保證阻止截圖。</p>
      </div>
    </div>

    <!-- iPhone Telegram Push Notifications -->
    <div class="card" id="settings-telegram-card" style="margin-top:18px;">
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
              啟用分類預算達自訂預警線（預設 80%）/ 100% 時發送超支提醒（每月每級只提一次）
            </label>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
              <input id="tg-statement-reminder" type="checkbox" ${notif.statementReminderEnabled ? 'checked' : ''} />
              信用卡月結單到期 Telegram 提醒（預設關閉；到期前 3 日及到期日）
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
              <input id="tg-chat-id" class="input num" type="text" inputmode="numeric" autocomplete="off" placeholder="${notif.chatIdMasked ? `目前：${escapeHtml(notif.chatIdMasked)}（留空保持不變）` : '例如：987654321'}" />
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
      <div class="card" id="settings-budgets-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">各分類月度預算上限與預警線</h3>
            <span class="card-subtitle">金額上限 (HKD) · 自訂警告門檻 (%)</span>
          </div>
          <button id="btn-save-budgets" class="btn btn-sm btn-primary" type="button">儲存預算</button>
        </div>
        <div class="form-grid">
          ${activeCats.map((cat) => {
            const b = state.budgets.find((x) => x.category === cat.id);
            const val = Number(b && b.monthly_limit_hkd) || 0;
            const thresh = Math.min(100, Math.max(10, Number(b && b.alert_threshold_pct) || 80));
            return `
              <div class="form-field">
                <label class="field-label">${escapeHtml(cat.label)}</label>
                <div class="budget-edit-pair">
                  <input class="input num budget-input" data-budget-cat="${escapeHtml(cat.id)}" type="number" min="0" step="100" value="${val}" aria-label="${escapeHtml(cat.label)} 月度上限" />
                  <div class="budget-thresh-wrap" title="預警線百分比 (10-100%)">
                    <input class="input num budget-thresh-input" data-budget-thresh="${escapeHtml(cat.id)}" type="number" min="10" max="100" step="5" value="${thresh}" aria-label="${escapeHtml(cat.label)} 預警線百分比" />
                    <span>%</span>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Learned Merchant Rules -->
      <div class="card" id="settings-rules-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">商戶自動分類規則庫 (${state.rules.length})</h3>
            <span class="card-subtitle">優先權：完全相符 &gt; 較長關鍵字 &gt; 最新更新</span>
          </div>
          <button id="btn-add-rule" class="btn btn-sm btn-primary" type="button">+ 新增規則</button>
        </div>
        <div style="max-height:360px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">
          ${
            state.rules.length
              ? state.rules
                  .map(
                    (r) => `
                  <div class="recurring-row">
                    <div style="min-width:0;">
                      <div style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span>${escapeHtml(r.pattern)}</span>
                        <span class="tag ${r.type === 'investment' ? 'investment' : ''}">${escapeHtml(r.category)}</span>
                      </div>
                      <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">比對: ${escapeHtml(r.match_type || 'contains')} · 命中 ${r.hit_count || 0} 次</div>
                    </div>
                    <div style="display:flex;gap:6px;flex-shrink:0;">
                      <button class="btn btn-sm" data-edit-rule="${escapeHtml(r.id || r.pattern)}" type="button">編輯</button>
                      <button class="btn btn-sm btn-danger" data-del-rule="${escapeHtml(r.id || r.pattern)}" type="button">刪除</button>
                    </div>
                  </div>
                `
                  )
                  .join('')
              : '<div class="empty-state" style="padding:20px 0;">暫未有商戶規則，點擊右上角「+ 新增規則」或喺核對帳目時勾選記住分類。</div>'
          }
        </div>
      </div>
    </div>

    <!-- Tax Reserve Setting (After-tax Analytics) -->
    <div class="card" style="margin-top:18px;" id="settings-tax-reserve-card">
      <div class="card-header">
        <div>
          <h3 class="card-title">預估稅項設定（稅後分析口徑）</h3>
          <span class="card-subtitle">設定後，分析頁的「投資儲蓄佔收入比率」與「真實儲蓄率」將以稅後收入為分母，並自動剔除「稅務」分類實際支出以免重複扣減</span>
        </div>
        <span class="tag ${normalizeTaxReserveConfig(state.taxReserve).mode !== 'none' ? 'aa' : ''}">${
          (() => {
            const tr = normalizeTaxReserveConfig(state.taxReserve);
            if (tr.mode === 'rate') return `預估稅率：${tr.value}%`;
            if (tr.mode === 'fixed') return `每月預扣：HK$${tr.value.toLocaleString()}`;
            return '未扣減（稅前）';
          })()
        }</span>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <select id="cfg-tax-mode" class="input" style="min-width:190px;max-width:240px;">
          <option value="none" ${normalizeTaxReserveConfig(state.taxReserve).mode === 'none' ? 'selected' : ''}>不扣減（維持稅前收入）</option>
          <option value="rate" ${normalizeTaxReserveConfig(state.taxReserve).mode === 'rate' ? 'selected' : ''}>預估實際稅率 (%)</option>
          <option value="fixed" ${normalizeTaxReserveConfig(state.taxReserve).mode === 'fixed' ? 'selected' : ''}>固定每月預扣 (HK$)</option>
        </select>
        <input id="cfg-tax-value" class="input num" type="number" min="0" step="0.1" style="flex:1;min-width:140px;max-width:220px;" placeholder="輸入稅率 % 或每月 HK$" value="${normalizeTaxReserveConfig(state.taxReserve).value || ''}" ${normalizeTaxReserveConfig(state.taxReserve).mode === 'none' ? 'disabled' : ''} />
        <button id="btn-save-tax-reserve" class="btn btn-primary" type="button">儲存稅項設定</button>
      </div>
    </div>

    <!-- Default Trip / Project Tag Bar -->
    <div class="card" style="margin-top:18px;" id="settings-default-trip-card">
      <div class="card-header">
        <div>
          <h3 class="card-title">預設行程／專案標籤 (#Tag)</h3>
          <span class="card-subtitle">設定後，Quick Add 及 iPhone Shortcuts 自動記帳之消費／投資會自動附帶此標籤（內部轉帳除外）</span>
        </div>
        <span class="tag ${state.defaultTripTag ? 'aa' : ''}">${state.defaultTripTag ? `啟用中：#${escapeHtml(state.defaultTripTag)}` : '未設定'}</span>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <input id="cfg-default-trip-tag" class="input" style="flex:1;min-width:200px;" placeholder="例如：大阪2026、東京2026（留空即停用）" value="${escapeHtml(state.defaultTripTag || '')}" />
        <button id="btn-save-default-trip-tag" class="btn btn-primary" type="button">套用</button>
        <button id="btn-clear-default-trip-tag" class="btn" type="button" ${!state.defaultTripTag ? 'disabled' : ''}>清除</button>
      </div>
    </div>

    <!-- Balance Sheet & IBKR Sync -->
    ${(() => {
      const bsCfg = normalizeBalanceSheetConfig(state.balanceSheetConfig);
      const ibkr = state.ibkrPortfolio;
      const linked = Boolean(state.ibkrSheetId);
      return `
        <div class="card" style="margin-top:18px;" id="settings-wealth-card">
          <div class="card-header">
            <div>
              <h3 class="card-title">資產負債與 IBKR 同步</h3>
              <span class="card-subtitle">設定目標資產配置、待收 AA／未還月結單自動連動，以及唯讀同步 IBKR Google Sheet</span>
            </div>
            <span class="tag ${linked || ibkr ? 'investment' : ''}">${linked || ibkr ? '已綁定 IBKR' : '未綁定 IBKR'}</span>
          </div>
          <div class="settings-wealth-summary">
            <span class="pill" style="font-size:12px;">IBKR 計入：${bsCfg.includeIbkrPortfolio ? '開啟' : '停用'}</span>
            <span class="pill" style="font-size:12px;">待收 AA：${bsCfg.includePendingAA ? '自動計入' : '手動'}</span>
            <span class="pill" style="font-size:12px;">未還月結單：${bsCfg.includeUnpaidStatements ? '自動計入' : '手動'}</span>
            ${ibkr && ibkr.syncedAt ? `<span class="pill" style="font-size:12px;">上次同步：${escapeHtml(formatRelativeTime(ibkr.syncedAt))}</span>` : ''}
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px;">
            <button id="btn-settings-wealth-config" class="btn btn-primary" type="button">目標配置與 IBKR 連結</button>
            <button id="btn-settings-wealth-sync" class="btn" type="button">立即同步 IBKR</button>
            <button id="btn-settings-wealth-view" class="btn" type="button">打開資產負債表 ›</button>
          </div>
        </div>
      `;
    })()}

    <div class="grid-2" style="margin-top:18px;">
      <!-- Accounts & Statement Cycles -->
      <div class="card" id="settings-accounts-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">卡片與帳戶設定 (${accounts.length})</h3>
            <span class="card-subtitle">管理月結單截數日、還款日及付款別名匹配</span>
          </div>
          <button id="btn-add-account" class="btn btn-sm btn-primary" type="button">+ 新增帳戶</button>
        </div>
        ${(() => {
          const unconfigured = findUnconfiguredCardPaymentMethods(state.transactions, accounts);
          if (!unconfigured.length) return '';
          return `
            <div class="card-onboarding-box" style="margin-bottom:10px;">
              <div class="card-onboarding-head">
                <strong>偵測到未設定月結日嘅信用卡</strong>
                <span>一鍵設定截數日以啟用月結單對帳</span>
              </div>
              <div class="copilot-list">
                ${unconfigured.map((card, i) => `
                  <div class="copilot-row">
                    <div class="copilot-main">
                      <strong class="copilot-private">${escapeHtml(card.paymentMethod)}</strong>
                      <small class="num">${card.count} 筆交易</small>
                    </div>
                    <button class="btn btn-sm btn-primary" type="button" data-settings-setup-card="${i}">設定月結日啟用對帳</button>
                  </div>
                `).join('')}
              </div>
            </div>
          `;
        })()}
        <div style="max-height:360px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">
          ${
            accounts.length
              ? accounts
                  .map((acc) => {
                    const isInactive = acc.active === false || String(acc.active).toLowerCase() === 'false';
                    const typeText = accTypeLabels[acc.type] || '帳戶';
                    const stmtText = Number(acc.statement_day) > 0 ? `截數日每月 ${Number(acc.statement_day)} 號` : '按自然月';
                    const dueText = Number(acc.due_day) > 0 ? ` · 還款 ${Number(acc.due_day)} 號` : '';
                    const targetText = Number(acc.monthly_target_hkd) > 0 ? ` · 上限 HK$${Number(acc.monthly_target_hkd).toLocaleString()}` : '';
                    return `
                    <div class="recurring-row ${isInactive ? 'paused' : ''}">
                      <div style="min-width:0;">
                        <div style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <span style="width:9px;height:9px;border-radius:50%;background:${escapeHtml(acc.color || '#6366F1')};display:inline-block;flex-shrink:0;"></span>
                          <span>${escapeHtml(acc.name)}</span>
                          ${acc.last4 ? `<span class="tag num">*${escapeHtml(String(acc.last4).split(',')[0].trim())}</span>` : ''}
                          <span class="tag">${escapeHtml(typeText)}</span>
                          ${isInactive ? '<span class="tag paused">已停用</span>' : ''}
                        </div>
                        <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">${stmtText}${dueText}${targetText}</div>
                        ${
                          acc.aliases
                            ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">別名：${escapeHtml(acc.aliases)}</div>`
                            : ''
                        }
                      </div>
                      <div style="display:flex;gap:6px;flex-shrink:0;">
                        <button class="btn btn-sm" data-edit-account="${escapeHtml(acc.id)}" type="button">編輯</button>
                        <button class="btn btn-sm btn-danger" data-del-account="${escapeHtml(acc.id)}" type="button">刪除</button>
                      </div>
                    </div>
                  `;
                  })
                  .join('')
              : '<div class="empty-state" style="padding:20px 0;">尚未設定帳戶，點擊右上角「+ 新增帳戶」追蹤信用卡月結單週期。</div>'
          }
        </div>
      </div>

      <!-- Custom Categories & Icons -->
      <div class="card" id="settings-categories-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">自訂分類與圖示 (${allCats.length})</h3>
            <span class="card-subtitle">即時同步至快速記帳、預算及 AI 分類引擎</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${!hasTaxCat ? '<button id="btn-quick-add-tax" class="btn btn-sm" type="button">+ 稅務</button>' : ''}
            <button id="btn-add-category" class="btn btn-sm btn-primary" type="button">+ 新增分類</button>
          </div>
        </div>
        <div style="max-height:360px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">
          ${
            allCats
              .map((cat) => {
                const isInactive = cat.active === false || String(cat.active).toLowerCase() === 'false';
                const isProtected = cat.label === '其他';
                const color = cat.color || '#64748B';
                return `
                <div class="recurring-row ${isInactive ? 'paused' : ''}">
                  <div style="min-width:0;display:flex;align-items:center;gap:10px;">
                    <span class="cat-badge-icon" style="background:rgba(255,255,255,0.05);color:${escapeHtml(color)};border:1px solid ${escapeHtml(color)};">
                      ${renderIconByKey(cat.icon_key, 15)}
                    </span>
                    <div style="min-width:0;">
                      <div style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span>${escapeHtml(cat.label)}</span>
                        ${isProtected ? '<span class="tag">預設兜底</span>' : ''}
                        ${isInactive ? '<span class="tag paused">已停用</span>' : ''}
                      </div>
                      <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">圖示：${escapeHtml(cat.icon_key || 'other')} · 排序 #${Number(cat.sort_order) || 1}</div>
                    </div>
                  </div>
                  <div style="display:flex;gap:6px;flex-shrink:0;">
                    <button class="btn btn-sm" data-edit-cat="${escapeHtml(cat.id)}" type="button">編輯</button>
                    ${
                      isProtected
                        ? ''
                        : `<button class="btn btn-sm btn-danger" data-del-cat="${escapeHtml(cat.id)}" type="button">刪除</button>`
                    }
                  </div>
                </div>
              `;
              })
              .join('')
          }
        </div>
      </div>
    </div>
  `;

  const taxSummary = (() => {
    const tr = normalizeTaxReserveConfig(state.taxReserve);
    return tr.mode === 'rate' ? `預估稅率 ${tr.value}%` : tr.mode === 'fixed' ? `每月預扣 HK$${tr.value.toLocaleString()}` : '未扣減（稅前）';
  })();
  enhanceCollapsibleCards(root, [
    { selector: '#settings-export-card', id: 'settings.export', defaultOpen: false, summary: `目前篩選共 ${exportRows.length} 筆 · ${escapeHtml(state.exportRange.start || '起點')} 至 ${escapeHtml(state.exportRange.end || '最新')}` },
    { selector: '#settings-connection-card', id: 'settings.connection', defaultOpen: false, summary: `${state.mode === 'live' ? 'Live Google Sheets' : 'Demo 模式'} · PIN ${cfg.pinHash ? '已設定' : '未設定'}` },
    { selector: '#settings-health-card', id: 'settings.health-trash-audit', defaultOpen: false, summary: `${state.automationHealth ? `自動入帳${state.automationHealth.overallStatus === 'healthy' ? '正常' : state.automationHealth.overallStatus === 'error' ? '異常' : state.automationHealth.overallStatus === 'warning' ? '需要注意' : '狀態未明'}` : '查看自動化狀態'} · 回收桶 ${Number(state.trashCount) || 0} 筆` },
    { selector: '#settings-data-safety', id: 'settings.data-safety', defaultOpen: false, summary: `${state.lastBackupAt ? `上次備份 ${escapeHtml(formatRelativeTime(state.lastBackupAt))}` : '<strong>未有備份紀錄</strong>'}${backupStale ? ' · <strong>建議即刻備份</strong>' : ''} · Outbox ${outbox.length} 項` },
    { selector: '#settings-appearance-card', id: 'settings.appearance-privacy', defaultOpen: false, summary: `主題：${themePref === 'light' ? '淺色' : themePref === 'system' ? '跟隨系統' : '深色'} · 私隱模式${state.privacyMode ? '已開啟' : '已關閉'} · 自動鎖定 ${Number(state.autoLockMinutes) ? `${Number(state.autoLockMinutes)} 分鐘` : '關閉'}` },
    { selector: '#settings-telegram-card', id: 'settings.telegram', defaultOpen: false, summary: `${notif.configured ? '已綁定' : '未設定憑證'} · 通知${notif.enabled ? '已開啟' : '已關閉'} · ${notif.scope === 'review_only' ? '只通知待核對' : '全部自動入帳'}` },
    { selector: '#settings-budgets-card', id: 'settings.budgets', defaultOpen: false, summary: `${activeCats.length} 個分類 · 月度上限合計 <span class="num">HK$${state.budgets.reduce((sum, b) => sum + (Number(b.monthly_limit_hkd) || 0), 0).toLocaleString()}</span>` },
    { selector: '#settings-rules-card', id: 'settings.rules', defaultOpen: false, summary: `${state.rules.length} 條商戶自動分類規則` },
    { selector: '#settings-tax-reserve-card', id: 'settings.tax-reserve', defaultOpen: false, summary: escapeHtml(taxSummary) },
    { selector: '#settings-default-trip-card', id: 'settings.default-trip-tag', defaultOpen: false, summary: state.defaultTripTag ? `啟用中：#${escapeHtml(state.defaultTripTag)}` : '未設定預設標籤' },
    { selector: '#settings-wealth-card', id: 'settings.wealth', defaultOpen: false, summary: state.ibkrPortfolio ? `已綁定 IBKR · ${state.ibkrPortfolio.holdings ? state.ibkrPortfolio.holdings.length : 0} 隻 ETF` : (state.ibkrSheetId ? '已設定 IBKR Sheet ID（待同步）' : '未綁定 IBKR Google Sheet') },
    { selector: '#settings-accounts-card', id: 'settings.accounts', defaultOpen: false, summary: `${accounts.length} 個帳戶 · ${accounts.filter((a) => a.active !== false && String(a.active).toLowerCase() !== 'false').length} 個啟用中` },
    { selector: '#settings-categories-card', id: 'settings.categories', defaultOpen: false, summary: `${allCats.length} 個分類 · ${allCats.filter((c) => c.active !== false && String(c.active).toLowerCase() !== 'false').length} 個啟用中` }
  ]);
  root.querySelectorAll('.card.collapsible-section').forEach((card) => card.classList.add('settings-collapsible'));
  bindCollapsibles(root);

  document.getElementById('btn-open-health').addEventListener('click', () => openAutomationHealthModal());
  document.getElementById('btn-open-trash').addEventListener('click', () => openTrashModal());
  document.getElementById('btn-open-audit').addEventListener('click', () => openAuditLogModal());


  const applySettingsGroup = () => {
    const group = state.settingsGroup || 'finance';
    root.querySelectorAll('[data-settings-group]').forEach((btn) => {
      const active = btn.dataset.settingsGroup === group;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    const titleGroup = (title) => {
      if (/預算|稅項|行程|資產負債|帳戶|分類與圖示/.test(title)) return 'finance';
      if (/自動入帳健康|Telegram|商戶自動分類/.test(title)) return 'automation';
      if (/匯出|資料安全/.test(title)) return 'data';
      if (/外觀|連線與安全/.test(title)) return 'appearance';
      return 'finance';
    };
    root.querySelectorAll('.card').forEach((card) => {
      const title = card.querySelector('.card-title')?.textContent || '';
      const cardGroup = card.id === 'settings-data-safety' ? 'data' : titleGroup(title);
      card.dataset.settingsGroupCard = cardGroup;
      card.style.display = cardGroup === group ? '' : 'none';
    });
    root.querySelectorAll('.grid-2').forEach((grid) => {
      const anyVisible = Array.from(grid.querySelectorAll(':scope > .card')).some((card) => card.style.display !== 'none');
      grid.style.display = anyVisible ? '' : 'none';
    });
  };
  const firstCardByGroup = {
    finance: 'settings.budgets',
    automation: 'settings.health-trash-audit',
    data: 'settings.data-safety',
    appearance: 'settings.appearance-privacy'
  };
  root.querySelectorAll('[data-settings-group]').forEach((btn) => btn.addEventListener('click', () => {
    state.settingsGroup = btn.dataset.settingsGroup;
    applySettingsGroup();
    const firstId = firstCardByGroup[state.settingsGroup];
    if (firstId) openCollapsible(firstId, root);
  }));
  applySettingsGroup();
  if (state.settingsFocusId) {
    const focusId = state.settingsFocusId;
    state.settingsFocusId = '';
    requestAnimationFrame(() => openCollapsible(focusId, root, { scroll: true }));
  }

  const downloadJson = (payload, filename) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  let restoreBackup = null;
  let restoreMode = 'merge';
  let importPayload = null;
  const renderRestorePreview = async () => {
    const box = document.getElementById('restore-preview');
    const applyBtn = document.getElementById('btn-apply-restore');
    document.getElementById('restore-replace-guards').hidden = restoreMode !== 'replace';
    if (!restoreBackup) { applyBtn.disabled = true; return; }
    box.textContent = '正在預覽還原...';
    try {
      const res = await LedgerApi.previewRestore(restoreBackup, restoreMode);
      const p = res.preview || {};
      const counts = p.counts || {};
      box.innerHTML = `<strong>${restoreMode === 'replace' ? '取代' : '合併'}預覽</strong><br>新增 ${counts.add || 0} · 相同 ${counts.same || 0} · 衝突 ${counts.conflict || 0} · 無效 ${counts.invalid || 0} · 取代會移除 ${counts.remove || 0}<br>未知分類：${escapeHtml((p.unknownCategories || []).join('、') || '無')}；未知帳戶：${escapeHtml((p.unknownAccounts || []).join('、') || '無')}<br>設定覆寫：${escapeHtml((p.settingsToOverwrite || []).join('、') || '無')}`;
      applyBtn.disabled = false;
    } catch (err) { box.textContent = err.message || '預覽還原失敗'; applyBtn.disabled = true; }
  };
  document.getElementById('btn-full-backup')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget; btn.disabled = true;
    try {
      const res = await LedgerApi.exportBackup({ includeTrash: document.getElementById('backup-include-trash').checked, includeAuditLog: document.getElementById('backup-include-audit').checked, savedViews: state.savedViews || [] });
      downloadJson(res.backup, `auto-ledger-full-backup-${new Date().toISOString().slice(0, 10)}.json`);
      state.lastBackupAt = res.lastBackupAt || new Date().toISOString();
      showToast('完整備份已下載');
      renderSettings(root);
    } catch (err) { btn.disabled = false; showToast(err.message || '完整備份失敗', 'error'); }
  });
  document.getElementById('restore-file')?.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try { restoreBackup = JSON.parse(await file.text()); await renderRestorePreview(); }
    catch (err) { restoreBackup = null; document.getElementById('restore-preview').textContent = `備份檔無效：${err.message}`; }
  });
  root.querySelectorAll('[data-restore-mode]').forEach((btn) => btn.addEventListener('click', async () => {
    restoreMode = btn.dataset.restoreMode;
    root.querySelectorAll('[data-restore-mode]').forEach((b) => b.classList.toggle('active', b === btn));
    await renderRestorePreview();
  }));
  document.getElementById('btn-apply-restore')?.addEventListener('click', async (event) => {
    if (!restoreBackup) return;
    const btn = event.currentTarget; btn.disabled = true; btn.textContent = '還原中...';
    try {
      const res = await LedgerApi.applyRestore(restoreBackup, {
        mode: restoreMode,
        currentBackupDownloaded: document.getElementById('restore-current-downloaded')?.checked,
        confirmText: document.getElementById('restore-confirm-text')?.value || ''
      });
      const result = res.result || res || {};
      showToast(result.partial ? `還原部分完成，失敗：${(result.failedCollections || (result.failed || []).map((item) => item.collection || item)).join('、')}` : '還原完成', result.partial ? 'error' : 'success');
      await loadInitialData();
    } catch (err) { btn.disabled = false; btn.textContent = '套用還原'; showToast(err.message || '還原失敗', 'error'); }
  });

  const mappingFields = [['date','日期'],['merchant','商戶'],['amount','金額'],['currency','幣別'],['category','分類'],['type','類型'],['status','狀態'],['payment_method','付款方式'],['note','備註'],['tags','標籤'],['source_ref','來源編號'],['id','交易ID'],['category_allocations','分類分配']];
  const currentImportPayload = () => {
    if (!importPayload) return null;
    const mapping = {};
    root.querySelectorAll('[data-import-map]').forEach((sel) => { if (sel.value) mapping[sel.dataset.importMap] = sel.value; });
    return { ...importPayload, mapping, trustStatus: document.getElementById('import-trust-status').checked, dateFormat: document.getElementById('import-date-format')?.value || '' };
  };
  document.getElementById('import-file')?.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const parsed = parseCsvText(await file.text());
    importPayload = { headers: parsed.headers, records: parsed.records };
    const detected = detectCsvMapping(parsed.headers);
    document.getElementById('import-mapping').innerHTML = mappingFields.map(([field, label]) => `<label>${label}<select class="input" data-import-map="${field}"><option value="">未對應</option>${parsed.headers.map((h) => `<option value="${escapeHtml(h)}" ${detected[field] === h ? 'selected' : ''}>${escapeHtml(h)}</option>`).join('')}</select></label>`).join('') + '<label>日期格式<select id="import-date-format" class="input"><option value="">自動（年/月/日優先）</option><option value="ymd">年/月/日</option><option value="dmy">日/月/年</option><option value="mdy">月/日/年</option></select></label>';
    document.getElementById('btn-preview-import').disabled = false;
    document.getElementById('btn-apply-import').disabled = true;
    document.getElementById('import-preview').textContent = `已讀取 ${parsed.records.length} 行，請確認欄位對應後預覽。`;
  });
  document.getElementById('btn-preview-import')?.addEventListener('click', async () => {
    try {
      const res = await LedgerApi.previewImport(currentImportPayload());
      const p = res.preview || {};
      document.getElementById('import-preview').innerHTML = `<strong>匯入預覽</strong><br>建立 ${p.createCount || 0} · 略過重複 ${p.duplicateCount || 0} · 無效 ${p.invalidCount || 0}<br>${(p.rows || []).slice(0, 12).map((row) => `第 ${row.rowNumber} 行：${escapeHtml(row.action)}${row.reason ? `（${escapeHtml(row.reason)}）` : ''}`).join('<br>')}`;
      document.getElementById('btn-apply-import').disabled = !(p.createCount > 0);
    } catch (err) { showToast(err.message || '匯入預覽失敗', 'error'); }
  });
  document.getElementById('btn-apply-import')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget; btn.disabled = true;
    try {
      const res = await LedgerApi.applyImport(currentImportPayload());
      applyReturnedTransactions(res.transactions || []);
      updateTopbarChrome(); renderCurrentView();
      showUndoToast(`已匯入 ${res.createdCount || 0} 筆，略過 ${res.duplicateCount ?? res.skippedCount ?? 0} 筆重複`, res.undo);
    } catch (err) { btn.disabled = false; showToast(err.message || 'CSV 匯入失敗', 'error'); }
  });
  document.getElementById('btn-flush-outbox')?.addEventListener('click', async () => {
    try { const res = await LedgerApi.flushOutbox(); state.outbox = res.outbox || []; showToast(`Outbox 同步完成：成功 ${res.synced || 0}，待處理 ${state.outbox.length}`); await loadInitialData(); }
    catch (err) { showToast(err.message || 'Outbox 同步失敗', 'error'); }
  });
  root.querySelectorAll('[data-outbox-keep],[data-outbox-discard]').forEach((btn) => btn.addEventListener('click', async () => {
    const keep = btn.hasAttribute('data-outbox-keep');
    const id = keep ? btn.dataset.outboxKeep : btn.dataset.outboxDiscard;
    try { const res = await LedgerApi.resolveOutboxConflict(id, keep); state.outbox = res.outbox || []; showToast(keep ? '已保留本機修改並重試' : '已放棄本機修改'); await loadInitialData(); }
    catch (err) { showToast(err.message || '處理衝突失敗', 'error'); }
  }));
  document.getElementById('privacy-hide-amounts')?.addEventListener('change', (event) => {
    state.privacyMode = event.target.checked;
    savePrivacyPreferences(); applyPrivacyMode();
  });
  document.getElementById('privacy-auto-lock')?.addEventListener('change', (event) => {
    state.autoLockMinutes = Number(event.target.value) || 0;
    savePrivacyPreferences();
    showToast(state.autoLockMinutes ? `已設定 ${state.autoLockMinutes} 分鐘自動鎖定` : '已關閉自動鎖定');
  });

  // Export range listeners
  const syncExportCount = () => {
    const count = getExportFilteredRows().length;
    const badge = document.getElementById('export-count-badge');
    if (badge) badge.textContent = `共 ${count} 筆符合`;
  };
  const prepareExportRows = async () => {
    await ensureHistoryLoaded(state.exportRange.start || 'all');
    syncExportCount();
    return getExportFilteredRows();
  };

  document.getElementById('exp-start').addEventListener('change', (e) => { state.exportRange.start = e.target.value; syncExportCount(); });
  document.getElementById('exp-end').addEventListener('change', (e) => { state.exportRange.end = e.target.value; syncExportCount(); });
  document.getElementById('exp-cat').addEventListener('change', (e) => { state.exportRange.category = e.target.value; syncExportCount(); });
  document.getElementById('exp-transfers').addEventListener('change', (e) => { state.exportRange.includeTransfers = e.target.checked; syncExportCount(); });

  document.getElementById('btn-export-csv').addEventListener('click', async () => {
    try {
      const rows = await prepareExportRows();
      exportCsv(rows, `auto-ledger-${state.exportRange.start || 'all'}.csv`);
      showToast(`已匯出 ${rows.length} 筆 CSV 帳目`);
    } catch (err) {
      showToast(err.message || 'CSV 匯出失敗', 'error');
    }
  });

  document.getElementById('btn-export-xlsx').addEventListener('click', async () => {
    const xlsxBtn = document.getElementById('btn-export-xlsx');
    const origLabel = xlsxBtn.textContent;
    xlsxBtn.disabled = true;
    xlsxBtn.textContent = '載入中...';
    try {
      const rows = await prepareExportRows();
      const rangeLabel = (state.exportRange.start || state.exportRange.end)
        ? `${state.exportRange.start || '起點'} 至 ${state.exportRange.end || '最新'}`
        : '全部篩選區間';
      const activeMonths = new Set(rows.map((r) => String(r.date || '').slice(0, 7)).filter(Boolean)).size || 1;
      const stats = computeRangeStats(rows, state.budgets, rangeLabel, { taxReserve: state.taxReserve, activeMonths });
      await exportExcel(rows, stats, `auto-ledger-${state.exportRange.start || state.yearMonth}.xlsx`);
      showToast(`已匯出 Excel 多分頁報表 (${rows.length} 筆)`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      xlsxBtn.disabled = false;
      xlsxBtn.textContent = origLabel;
    }
  });

  document.getElementById('btn-export-json').addEventListener('click', async () => {
    try {
      const rows = await prepareExportRows();
      exportJson({ exportedAt: new Date().toISOString(), transactions: rows, rules: state.rules, budgets: state.budgets }, `auto-ledger-backup.json`);
      showToast('已匯出篩選 JSON（完整備份請用資料安全中心）');
    } catch (err) {
      showToast(err.message || 'JSON 備份失敗', 'error');
    }
  });

  // Connection & PIN
  root.querySelectorAll('[data-theme-pref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pref = btn.dataset.themePref;
      applyThemePreference(pref);
      renderCurrentView();
      showToast(pref === 'light' ? '已切換至淺色主題' : pref === 'system' ? '已設定為跟隨系統主題' : '已切換至深色主題');
    });
  });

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
        resetDemoState();
        await loadInitialData();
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
      statementReminderEnabled: document.getElementById('tg-statement-reminder').checked,
      botToken: document.getElementById('tg-bot-token').value.trim(),
      chatId: document.getElementById('tg-chat-id').value.trim()
    };

    if ((payload.enabled || payload.budgetAlertEnabled || payload.statementReminderEnabled) && !notif.configured && (!payload.botToken || !payload.chatId)) {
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

  // Save budgets (with custom alert_threshold_pct)
  const saveBudgetsBtn = document.getElementById('btn-save-budgets');
  saveBudgetsBtn.addEventListener('click', async () => {
    if (saveBudgetsBtn.disabled) return;
    const origText = saveBudgetsBtn.textContent;
    saveBudgetsBtn.disabled = true;
    saveBudgetsBtn.textContent = '儲存中...';
    const escAttr = (val) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(String(val)) : String(val).replace(/["\\]/g, '\\$&'));
    try {
      const inputs = document.querySelectorAll('.budget-input');
      const nextBudgets = Array.from(inputs).map((inp) => {
        const cat = inp.dataset.budgetCat;
        const threshEl = document.querySelector(`.budget-thresh-input[data-budget-thresh="${escAttr(cat)}"]`);
        const alert_threshold_pct = Math.min(100, Math.max(10, Number(threshEl ? threshEl.value : 80) || 80));
        return {
          category: cat,
          monthly_limit_hkd: Math.max(0, Number(inp.value) || 0),
          alert_threshold_pct
        };
      });
      state.budgets = await LedgerApi.saveBudgets(nextBudgets);
      renderSettings(root);
      showToast('已儲存月度預算與預警線設定');
    } catch (err) {
      showToast(err.message || '儲存預算失敗', 'error');
    } finally {
      if (document.body.contains(saveBudgetsBtn)) {
        saveBudgetsBtn.disabled = false;
        saveBudgetsBtn.textContent = origText;
      }
    }
  });

  // Add / Edit / Delete merchant rules
  document.getElementById('btn-add-rule').addEventListener('click', () => openRuleModal(null));

  document.querySelectorAll('[data-edit-rule]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.editRule;
      const rule = state.rules.find((r) => (r.id || r.pattern) === key);
      if (rule) openRuleModal(rule);
    });
  });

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

  // M3: Default trip tag bar
  const taxModeSel = document.getElementById('cfg-tax-mode');
  const taxValInput = document.getElementById('cfg-tax-value');
  taxModeSel.addEventListener('change', () => {
    const isNone = taxModeSel.value === 'none';
    taxValInput.disabled = isNone;
    if (isNone) taxValInput.value = '';
    else if (!taxValInput.value) taxValInput.focus();
  });

  document.getElementById('btn-save-tax-reserve').addEventListener('click', async () => {
    const saveBtn = document.getElementById('btn-save-tax-reserve');
    const mode = taxModeSel.value;
    const rawVal = Number(taxValInput.value) || 0;
    if (mode !== 'none' && rawVal <= 0) {
      showToast('請輸入大於 0 的稅率或每月預扣金額', 'error');
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';
    try {
      state.taxReserve = await LedgerApi.saveTaxReserve({ mode, value: rawVal });
      renderSettings(root);
      showToast(
        state.taxReserve.mode === 'none'
          ? '已切換回稅前收入口徑'
          : state.taxReserve.mode === 'rate'
            ? `已設定預估稅率 ${state.taxReserve.value}%（稅後分析口徑）`
            : `已設定每月預扣稅項 HK$${state.taxReserve.value.toLocaleString()}`
      );
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = '儲存稅項設定';
      showToast(err.message || '儲存稅項設定失敗', 'error');
    }
  });

  document.getElementById('btn-save-default-trip-tag').addEventListener('click', async () => {
    const saveBtn = document.getElementById('btn-save-default-trip-tag');
    const raw = document.getElementById('cfg-default-trip-tag').value;
    const cleaned = normalizeTagsString(raw).split(',').filter(Boolean)[0] || '';
    saveBtn.disabled = true;
    saveBtn.textContent = '儲存中...';
    try {
      state.defaultTripTag = await LedgerApi.saveDefaultTripTag(cleaned);
      updateTopbarChrome();
      renderSettings(root);
      showToast(state.defaultTripTag ? `已設定預設行程標籤 #${state.defaultTripTag}` : '已清空預設行程標籤');
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = '套用';
      showToast(err.message || '儲存預設標籤失敗', 'error');
    }
  });

  document.getElementById('btn-clear-default-trip-tag').addEventListener('click', async () => {
    const clearBtn = document.getElementById('btn-clear-default-trip-tag');
    clearBtn.disabled = true;
    try {
      state.defaultTripTag = await LedgerApi.saveDefaultTripTag('');
      updateTopbarChrome();
      renderSettings(root);
      showToast('已清除預設行程標籤');
    } catch (err) {
      clearBtn.disabled = false;
      showToast(err.message || '清除預設標籤失敗', 'error');
    }
  });

  // M3: Accounts CRUD
  document.getElementById('btn-add-account').addEventListener('click', () => openAccountModal(null));
  const settingsUnconfiguredCards = findUnconfiguredCardPaymentMethods(state.transactions, accounts);
  root.querySelectorAll('[data-settings-setup-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = settingsUnconfiguredCards[Number(btn.dataset.settingsSetupCard)];
      if (!card) return;
      openAccountModal(null, {
        name: card.suggestedName,
        type: 'credit_card',
        aliases: card.suggestedAliases,
        last4: card.last4 || '',
        statement_day: 15,
        due_day: 5
      });
    });
  });

  document.querySelectorAll('[data-edit-account]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const acc = (state.accounts || []).find((a) => a.id === btn.dataset.editAccount);
      if (acc) openAccountModal(acc);
    });
  });

  document.querySelectorAll('[data-del-account]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delAccount;
      const acc = (state.accounts || []).find((a) => a.id === id);
      openConfirmModal({
        title: '刪除帳戶／信用卡',
        message: '刪除後歷史交易仍會保留原本的付款方式文字，但不會再按此帳戶截數日歸集週期。',
        detailsHtml: acc
          ? `<div class="confirm-summary-row"><span class="confirm-summary-label">帳戶名稱</span><span class="confirm-summary-val">${escapeHtml(acc.name)}</span></div>`
          : '',
        confirmLabel: '確認刪除',
        onConfirm: async () => {
          const nextList = (state.accounts || []).filter((a) => a.id !== id);
          state.accounts = await LedgerApi.saveAccounts(nextList);
          showToast('已刪除帳戶設定');
          renderSettings(root);
        }
      });
    });
  });

  // M3: Custom Categories CRUD & 1-click 稅務
  const quickTaxBtn = document.getElementById('btn-quick-add-tax');
  if (quickTaxBtn) {
    quickTaxBtn.addEventListener('click', async () => {
      const current = getAllCategories();
      if (current.some((c) => c.label === '稅務')) return;
      quickTaxBtn.disabled = true;
      quickTaxBtn.textContent = '新增中...';
      try {
        const nextList = [
          ...current,
          {
            id: '稅務',
            label: '稅務',
            color: '#64748B',
            icon_key: 'receipt',
            sort_order: current.length + 1,
            active: true
          }
        ];
        const saved = await LedgerApi.saveCategories(nextList);
        state.categories = saved;
        setRuntimeCategories(saved);
        renderSettings(root);
        showToast('已一鍵新增「稅務」分類');
      } catch (err) {
        quickTaxBtn.disabled = false;
        quickTaxBtn.textContent = '+ 稅務';
        showToast(err.message || '新增「稅務」分類失敗', 'error');
      }
    });
  }

  document.getElementById('btn-add-category').addEventListener('click', () => openCategoryModal(null));

  document.querySelectorAll('[data-edit-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cat = getAllCategories().find((c) => c.id === btn.dataset.editCat);
      if (cat) openCategoryModal(cat);
    });
  });

  document.querySelectorAll('[data-del-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delCat;
      const current = getAllCategories();
      const cat = current.find((c) => c.id === id);
      if (!cat || cat.label === '其他') {
        showToast('「其他」為預設兜底分類，不可刪除', 'error');
        return;
      }
      openConfirmModal({
        title: '刪除自訂分類',
        message: '刪除後舊交易的分類文字不會消失，但新記帳與預算將不再顯示此分類。',
        detailsHtml: `<div class="confirm-summary-row"><span class="confirm-summary-label">分類名稱</span><span class="confirm-summary-val">${escapeHtml(cat.label)}</span></div>`,
        confirmLabel: '確認刪除',
        onConfirm: async () => {
          const nextList = current.filter((c) => c.id !== id);
          const saved = await LedgerApi.saveCategories(nextList);
          state.categories = saved;
          setRuntimeCategories(saved);
          showToast(`已刪除分類「${cat.label}」`);
          renderSettings(root);
        }
      });
    });
  });

  document.getElementById('btn-settings-wealth-config')?.addEventListener('click', () => {
    openBalanceSheetSettingsModal();
  });
  document.getElementById('btn-settings-wealth-view')?.addEventListener('click', () => {
    state.analyticsSubTab = 'wealth';
    setView('analytics');
  });
  document.getElementById('btn-settings-wealth-sync')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (state.mode === 'live' && !state.ibkrSheetId) {
      showToast('請先設定 IBKR Google Sheet 連結');
      openBalanceSheetSettingsModal();
      return;
    }
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '同步中...';
    try {
      const res = await LedgerApi.syncIbkrPortfolio({});
      state.ibkrPortfolio = res.ibkrPortfolio || state.ibkrPortfolio;
      state.ibkrSheetId = String(res.ibkrSheetId || state.ibkrSheetId || '');
      showToast('已同步最新 IBKR 投資組合');
      renderSettings(root);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = orig;
      showToast(err.message || '同步 IBKR 失敗', 'error');
    }
  });
}
