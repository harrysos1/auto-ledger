# Auto Ledger 自動記帳

專為香港日常無現金消費（**iPhone Apple Wallet 八達通 + Apple Pay + HSBC 滙豐 / PayMe Email & SMS**）設計的零月費自動化記帳系統與深色金融風 PWA 儀表板。

## 核心特色

- **全自動記帳**：支援 iPhone 捷徑 `交易 (Transaction)` 自動化、HSBC / PayMe Gmail 定期解析、HSBC SMS 轉發與每月固定支出排程。
- **五大香港痛點處理**：
  1. **防重複合併**：Apple Pay 與延遲到達的銀行 Email/SMS 自動比對合併。
  2. **內部轉帳識別**：八達通增值、PayMe 增值、信用卡還款自動標記為 `內部轉帳`，不重複計算支出。
  3. **AA 夾錢／代付拆帳**：單筆帳目支援輸入朋友已退回款項或人數平分，只計個人實付。
  4. **外幣自動換算**：支援 USD / JPY / GBP / EUR / TWD / CNY 即時換算港幣並保留原幣紀錄。
  5. **混合智能分類**：商戶記憶庫優先（毫秒級），新商戶交由 Gemini 2.5 Flash 分類並可一鍵記住規則。
- **精緻深色金融風 PWA**：支援 GitHub Pages 部署與 iPhone「加入主畫面」，內建完整 Demo 模式可即時體驗。
- **多格式匯出**：一鍵匯出 Excel (`.xlsx` 多工作表報表)、CSV（UTF-8 BOM 不亂碼）及篩選 JSON。
- **資料安全中心**：完整備份 schema v2、合併／受保護取代還原預覽、CSV 匯入欄位對應及重複預覽、整批 Undo；備份不包含 Token、PIN 或 Telegram 憑證。
- **現金流預測**：預算優先 safe-to-spend、預計月尾淨結餘範圍、未來 14 日固定收入／支出／月結單／AA 時間線；固定收入只作預測。
- **月結單對帳與月尾結帳**：按卡面總額對帳、差額調整、還款連結及月尾清單。
- **找數與修正工具**：全域搜尋／篩選／儲存檢視、多分類分配、手動合併／取消合併、退款連結、私隱模式及離線待同步隊列。

## 本機預覽與測試

```zsh
python3 -m http.server 8765 --directory "/Users/gomamame/Documents/Auto-ledger"
```

- Dashboard：`http://127.0.0.1:8765/`
- 單元測試：`http://127.0.0.1:8765/tests/test-runner.html`
- 完整設定教學：[docs/SETUP_GUIDE.md](./docs/SETUP_GUIDE.md)
