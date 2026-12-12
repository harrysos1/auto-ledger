# Auto Ledger 安裝與自動化設定指南

只需約 **5 分鐘** 完成以下 3 個步驟，即可實現 **iPhone 八達通 + Apple Pay + HSBC Email/SMS 全自動記帳**。

---

## 第一步：建立 Google Sheets 與 Apps Script 後端（零月費）

1. 開啟 [Google Sheets](https://sheets.new) 建立一個新試算表，命名為 `Auto Ledger`。
2. 選單列按 **擴充功能 (Extensions) → Apps Script**。
3. 刪除預設程式碼，將本專案 [gas/Code.gs](../gas/Code.gs) 的全部內容貼上並按 **儲存 (⌘S)**。
4. 於上方函式下拉選單選擇 `setupSpreadsheet`，按 **執行 (Run)**（首次會要求授權存取你的 Google Sheets 與 Gmail，按進階 → 前往專案 → 允許）。
   - 執行後，試算表會自動建立 `Transactions`、`MerchantRules`、`Budgets`、`Recurring`、`Settings`、`Accounts`、`Categories`、`AutomationEvents`、`AuditLog`、`Statements` 等工作表，並預置 40+ 香港常見商戶規則。
5. 設定安全金鑰：
   - 左側選單按 **專案設定 (Project Settings)** → 捲到底部 **指令碼屬性 (Script Properties)** → 新增：
     - `API_TOKEN`：自訂一組完整權限密碼（例如 `al_2026_mysecret`），供 Web Dashboard 讀寫設定使用。
     - `INGEST_TOKEN`：（選填，建議進階安全設定）自訂一組僅限入帳密碼（例如 `al_ingest_only_...`）。設定後，下方的 iPhone 捷徑可只填入 `INGEST_TOKEN`（僅允許 `ingest` / `ping`），即使手機端捷徑洩漏亦無法讀取或修改你的帳目與設定；Web Dashboard 仍不可使用 `INGEST_TOKEN` 連線。
     - `GEMINI_API_KEY`：（選填，建議填入）前往 [Google AI Studio](https://aistudio.google.com/apikey) 免費取得，用於新商戶 AI 分類與月度消費洞察。
6. 部署 Web App：
   - 右上角按 **部署 (Deploy) → 新增部署作業 (New deployment)**。
   - 類型選 **網頁應用程式 (Web app)**。
   - **執行身分**：`我 (Me)`；**誰可以存取**：`所有人 (Anyone)`（實際請求會透過你的 `API_TOKEN` 嚴格驗證）。
   - 按部署後，複製 **網頁應用程式網址 (Web app URL)**（結尾為 `/exec`）。
7. 啟用背景自動排程：
   - 回到編輯器，上方函式選單選擇 `installTriggers` 並按 **執行 (Run)**。
   - 系統會自動建立每 10 分鐘掃描 HSBC/PayMe Gmail，以及每日 08:00 檢查固定支出的排程。

---

## 第二步：設定 iPhone 捷徑 (Shortcuts) 全自動記帳

### 自動化 A1（基本必備）：Apple Pay & 八達通交易觸發
1. 打開 iPhone 內建 **「捷徑 (Shortcuts)」App** → 底部切到 **「自動化 (Automation)」** → 右上角 **「+」**。
2. 搜尋並選擇 **「交易 (Transaction)」**。
3. **卡片 (Cards)**：全選你常用的 Apple Pay 信用卡及 Apple Wallet 八達通。
4. 選擇 **「立即執行 (Run Immediately)」**（關閉「執行前詢問」），按下一步 → **「新增空白自動化操作」**。
5. 加入動作 **「辭典 (Dictionary)」**，填入以下欄位：
   - `token` (文字)：你的 `API_TOKEN`
   - `action` (文字)：`ingest`
   - `merchant` (文字)：點選捷徑輸入變數 **「交易」→「商戶 (Merchant)」**
   - `amount` (文字)：點選捷徑輸入變數 **「交易」→「金額 (Amount)」**
   - `card` (文字)：點選捷徑輸入變數 **「交易」→「卡片或證件 (Card or Pass)」**
6. 加入動作 **「取得 URL 內容 (Get Contents of URL)」**：
   - URL：貼上第一步複製的 Apps Script Web App URL
   - 展開「顯示更多」→ 方法 (Method) 選 **POST**
   - 要求內文 (Request Body) 選 **JSON** → 整個欄位設為上一步的 **「辭典 (Dictionary)」**（或改用 File/Text 傳送 JSON 字串）。

> 註：由於 iOS FeliCa 交通卡限制，八達通透過「交易」觸發時系統只會回傳卡片名稱、金額與商戶為空白。新版後端會先建立一筆 `$0` **「八達通消費（待補金額）」** 草稿並發 Telegram 提醒你，不會再靜默略過。若你已升級 **iOS 27**，強烈建議同時設定下方 **自動化 A2** 捉取實數！

### 自動化 A2（iOS 27 強烈推薦）：Apple Wallet 通知全自動入帳（捉實八達通銀碼 + App 內 Apple Pay）
> iOS 27 新增的「通知」自動化可攔截銀包 (Wallet) 交易通知（包含八達通實際金額如 `HK$17.00`，以及 Uber / foodpanda 等 App 內 Apple Pay），並會自動將數秒前 A1 建立的 `$0` 八達通草稿原地升級成實數（不會重複記帳）。

1. 先確認 iPhone 已開啟通知：**設定 → 銀包與 Apple Pay → 八達通 → 開啟「交易通知」**（亦可在 **設定 → 通知 → 銀包** 確認允許通知）。
2. 打開 **「捷徑 (Shortcuts)」→「自動化 (Automation)」→「+」**，搜尋並選擇 **「通知 (Notification)」**。
3. **App** 選擇 **「銀包 (Wallet)」**（其餘條件可留空），選擇 **「立即執行 (Run Immediately)」** → **「新增空白自動化操作」**。
4. 加入動作 **「辭典 (Dictionary)」**，填入以下欄位：
   - `token` (文字)：你的 `API_TOKEN`
   - `action` (文字)：`ingest`
   - `source` (文字)：`wallet_notification`
   - `title` (文字)：點選 **「捷徑輸入 (Shortcut Input)」** → 再點一下變數選取 **「標題 (Title)」**
   - `subtitle` (文字)：點選 **「捷徑輸入 (Shortcut Input)」** → 選取 **「副標題 (Subtitle)」**
   - `body` (文字)：點選 **「捷徑輸入 (Shortcut Input)」** → 選取 **「內文 (Body)」**
5. 加入動作 **「取得 URL 內容 (Get Contents of URL)」**：
   - URL：貼上第一步的 Apps Script Web App URL
   - 方法 (Method) 選 **POST** → 要求內文選 **JSON** → 設為上一步的 **「辭典」**。

> 完成！下次用 iPhone 拍八達通或 Apple Pay（實體拍卡及 App 內付款）均會自動寫入實數；若偶爾無彈通知，A1 仍會保留待補草稿確保零遺漏。

### 自動化 B：HSBC 銀行 SMS 即時解析（選填）
1. **捷徑 → 自動化 → + →「訊息 (Message)」**。
2. **寄件人 (Sender)** 填 `HSBC`（或 **訊息包含** `HKD`），設為 **「立即執行」**。
3. 加入動作 **「取得 URL 內容 (Get Contents of URL)」** → **POST** → JSON 傳送：
   - `token`：你的 `API_TOKEN`
   - `action`：`ingest`
   - `source`：`sms`
   - `raw_text`：捷徑輸入變數 **「捷徑輸入 (Shortcut Input)」**

---

## 第三步：連接 Dashboard 與加入 iPhone 主畫面

1. 打開你的 Dashboard（GitHub Pages HTTPS 網址或本機預覽）。
2. 前往 **「匯出與設定」** → 貼上 Apps Script **Web App URL** 與 **API Token** → 按 **「儲存並測試 Live 連線」**。
3. （選填）設定 4–6 位數 **App 解鎖 PIN 碼**。
4. 在 iPhone Safari 打開 Dashboard 網址 → 點擊底部 **分享按鈕** → **「加入主畫面 (Add to Home Screen)」**，即成為獨立深色金融風 App！

---

## 第四步：啟用 iPhone 新帳目推送通知（Telegram Bot，選填）

每當 Apple Pay / 八達通捷徑、Gmail 定期掃描或每日固定支出自動寫入新帳目時，Google Apps Script 可即時推送到你的 iPhone Telegram（亦支援分類預算達 `80%` / `100%` 超支提醒）：

1. 在 Telegram 搜尋 `@BotFather`，傳送 `/newbot` 建立一個私人記帳 Bot，複製產生的 **Bot Token**。
2. 點入剛剛建立的 Bot 對話並按底部 **Start**（必須先按 Start，Bot 才能傳訊息給你）。
3. 搜尋 `@userinfobot` 按 **Start**，複製回覆中的數字 **Id**（即你的 **Chat ID**）。
4. 打開 Auto Ledger → **「匯出與設定」** → **「iPhone 自動入帳通知（Telegram Bot）」**：
   - 貼上 **Bot Token** 與 **Chat ID**（後端會安全儲存在 Apps Script `Script Properties`，不會寫入 Google Sheet）。
   - 開啟「啟用新帳目自動通知」，按個人需要選擇「全部自動入帳」或「只通知待核對」，並可一併開啟「預算 80% / 100% 超支提醒」。
   - 按 **「儲存通知設定」** → **「發送測試通知」**，確認 iPhone 即時彈出通知即完成！

---

## 更新既有 Google Apps Script 後端

日後更新 `gas/Code.gs` 時：
1. 在 Apps Script 編輯器貼上最新 `gas/Code.gs` 並按 **儲存 (⌘S)**。
2. 按右上角 **部署 (Deploy) → 管理部署作業 (Manage deployments)** → 點選鉛筆圖示編輯 → 版本選 **新版本 (New version)** → 按 **部署**（原本的 Web App URL 與 iPhone 捷徑均無需改動）。
3. （進階本機自動化）如需在桌面版用單一指令更新 Apps Script，可於本機安裝一次 Google 官方工具 `npm i -g @google/clasp` 並執行 `clasp login`，之後只需 `clasp push && clasp deploy -i <DEPLOYMENT_ID>` 即可一鍵部署。



---

## Milestone 6.2–6.5 使用說明

- **完整備份／還原／CSV 匯入**：前往「匯出與設定 → 資料與備份 → 資料安全中心」。完整備份包含全部交易（含回收桶）、規則、預算、固定項目、帳戶、分類、月結單、已儲存檢視及非秘密設定，不包含 Token、PIN hash 或 Telegram 憑證。還原預設為合併；取代還原必須先下載現況備份並輸入「取代還原」。CSV 匯入會先預覽欄位對應、重複及無效行，預設全部待核對，可整批 Undo。
- **現金流**：總覽顯示 safe-to-spend（估算）、預計月尾淨結餘及未來 14 日事件。固定收入可在「分析洞察 → 固定收入、支出與訂閱追蹤」新增，但只作預測，實際入帳後才計入收入。
- **月結單對帳**：先在設定為信用卡填截數日及還款日，再到「分析洞察 → 信用卡月結單對帳」輸入銀行月結單總額；差額可建立明確調整交易，還款只連結轉帳，不重複計消費。Telegram 到期提醒預設關閉，可在自動化設定開啟。
- **搜尋與修正**：帳目明細支援全部歷史／日期範圍、帳戶、類型、狀態、AA、金額及儲存檢視；編輯交易可做多分類分配及退款連結；批量選取兩筆可手動合併，回收桶可取消合併。
- **私隱與離線**：頂欄眼睛按鈕可隱藏金額；設定可選自動鎖定時間。離線新增／編輯／刪除會進入 Outbox，回復網絡後自動重試，衝突可在資料安全中心處理。
- **收據附件**：Google Drive 原圖保留尚未啟用，需先確認資料夾、權限及保留期；目前不會上載原圖或把 base64 存入 Sheets。
