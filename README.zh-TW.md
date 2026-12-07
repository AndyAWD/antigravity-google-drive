# antigravity-google-drive

[English](README.md) | 繁體中文

純 Node.js（`>= 18.0.0`）**零執行期相依**的 Google 雲端硬碟（Google Drive）唯讀整合外掛程式。透過 Google Cloud 服務帳戶（Service Account），助理僅能唯讀存取被明確共用的資料夾與共用雲端硬碟，完全隔離個人未授權檔案。內建跨平台自動權限建置、多台電腦共用單一 Email 的既有金鑰匯入、`PreToolUse` 金鑰防護掛鉤，以及智慧格式匯出（Google 文件轉 Markdown/純文字、試算表轉 CSV、簡報轉純文字）。

全面支援 Google Antigravity（AGY）三大平台（`agy` CLI、IDE、Antigravity 2.0 桌面版），且因伺服器無外部相依性，亦可直接掛載至 Claude Desktop、Claude Code、Cursor 或 Gemini CLI 共用同一組雲端硬碟權限。

## 如何安裝

前置需求：**Node.js `>= 18.0.0`**（免 `npm install`、免建置步驟）。

複製儲存庫後使用 `agy` 安裝本機目錄：

```bash
git clone https://github.com/AndyAWD/antigravity-google-drive.git
agy plugin install ./antigravity-google-drive
```

或於本機開發時建立符號連結（macOS / Linux）：

```bash
mkdir -p ~/.gemini/config/plugins
ln -sfn "$PWD" ~/.gemini/config/plugins/antigravity-google-drive
```

## 特色亮點

1. **純 Node.js 零相依**：使用內建 `node:crypto` 簽署 RS256 JWT 搭配原生 `fetch` 與 stdio JSON-RPC 2.0 伺服器，安裝後無須 `node_modules` 即可啟動。
2. **嚴格唯讀與資料夾隔離**：僅使用 `drive.readonly` 權限範圍，只能讀取已明確共用給服務帳戶 Email 的資料夾或共用雲端硬碟。
3. **多台電腦共用同一個 Email**：換新電腦時支援單選「在這台電腦建立新的 `credentials.json`（重用同一專案的 `agy-drive-reader`，不產生新 Email）」或「直接匯入既有的 `credentials.json` 並移至標準安全路徑」。
4. **跨 AI 工具共用**：金鑰預設存放於外掛目錄外的跨平台標準設定路徑，同台電腦上的 Claude、Cursor、Gemini CLI 等 AI 工具皆可直接指向同一個伺服器入口共用權限。
5. **金鑰防外洩護欄（`hooks.json`）**：透過 `PreToolUse` Hook 阻擋直接讀取或輸出 `credentials.json`，並提供 `gdrive_auth_status` 工具安全查詢 `clientEmail`、`projectId` 與路徑狀態。
6. **智慧匯出與防護機制**：支援直接貼入 Google Drive / Docs / Sheets / Slides 網址自動擷取 ID、分頁續讀（`pageToken` / `offset`）、共用雲端硬碟、捷徑解析、Google Docs 轉 Markdown（自動降級純文字）、Sheets 轉 CSV（僅第一個工作表）、Slides 轉純文字，並自動阻擋二進位與超過 10 MB 檔案避免亂碼。

## 金鑰存放位置與跨 AI 共用設定

服務帳戶金鑰預設存放於 `${PLUGIN_ROOT}` 之外，確保外掛更新或重裝時不會遺失金鑰：

1. `GDRIVE_CREDENTIALS_PATH` 環境變數（最高優先權）
2. 跨平台標準使用者設定路徑：
   - macOS / Linux：`~/.config/antigravity-google-drive/credentials.json`（自動設為 `chmod 600`）
   - Windows：`%APPDATA%\antigravity-google-drive\credentials.json`
3. `${PLUGIN_DATA}/credentials.json`（Antigravity 官方外掛持久化目錄）
4. 舊版相容路徑：`~/.gemini/gdrive-service-account.json` 與 `<外掛目錄>/credentials.json`

若要讓本機其他支援 MCP 的 AI 工具（如 Claude Desktop、Claude Code、Cursor、Gemini CLI）共用同一組 Google Drive 讀取權限，只要在其 MCP 設定加入以下區段（`<SERVER_ENTRY_PATH>` 可由 `gdrive_auth_status` 取得）：

```json
{
  "mcpServers": {
    "google-drive": {
      "command": "node",
      "args": ["<SERVER_ENTRY_PATH>"]
    }
  }
}
```

## 如何管理與驗證外掛程式

- 嚴格驗證外掛規格：`agy plugin validate --strict .`
- 列出已安裝外掛：`agy plugin list`
- 啟用外掛：`agy plugin enable antigravity-google-drive`
- 停用外掛：`agy plugin disable antigravity-google-drive`
- 移除外掛：`agy plugin uninstall antigravity-google-drive`

## 專案資料夾目錄

```text
antigravity-google-drive/
├── .gitignore
├── LICENSE
├── README.md
├── README.zh-TW.md
├── package.json
├── plugin.json
├── mcp_config.json
├── hooks.json
├── assets/
│   └── logo.svg
├── server/
│   ├── index.mjs
│   ├── credentials.mjs
│   └── drive-client.mjs
├── scripts/
│   ├── preflight.mjs
│   ├── import-credentials.mjs
│   └── guard-credentials.mjs
├── skills/
│   └── agy-google-drive/
│       └── SKILL.md
├── rules/
│   └── AGENTS.md
└── tests/
    ├── mcp-and-drive.test.mjs
    └── scripts-and-hooks.test.mjs
```

## 指令功能與工具說明

安裝完成後，可透過自然語言或斜線指令觸發技能：

```text
/antigravity-google-drive:agy-google-drive
```

### 自動權限設定流程
1. **安全狀態檢查（`gdrive_auth_status` / `scripts/preflight.mjs`）**：檢查金鑰與環境且絕不暴露 `private_key`。
2. **單選金鑰來源**：
   - **選項 1**：在這台電腦建立新的 `credentials.json`（透過跨平台 `gcloud` 預檢並冪等重用既有服務帳戶，確保多台電腦仍只有 1 個 Email，或提供手動 5 步驟指引）。
   - **選項 2**：已有 `credentials.json` — 直接輸入檔案路徑，由 `scripts/import-credentials.mjs` 驗證後安全移至標準設定目錄並設為 `0600`。
3. **共用與閉環驗證**：將欲開放的資料夾或共用雲端硬碟共用給該服務帳戶 Email（檢視者），再由助理呼叫 `gdrive_auth_status`（`verifyConnection: true`）與 `gdrive_list_folder` 確認連通。

### 提供的 MCP 工具（伺服器鍵名：`gd`）
1. `gdrive_auth_status`：檢查本機金鑰狀態、路徑、`clientEmail` 及可選 API 連線驗證。
2. `gdrive_list_folder`：列出資料夾內容與共用雲端硬碟（支援網址自動擷取 ID 與 `pageToken` 分頁）。
3. `gdrive_search`：安全關鍵字搜尋（支援特殊字元跳脫）或原生 `rawDriveQuery` 語法搜尋，支援 `folderId`、`mimeType` 與 `pageToken`。
4. `gdrive_read_file`：讀取文字／程式碼檔案（<=10 MB），自動匯出 Docs（Markdown／純文字）、Sheets（CSV，僅第一個工作表）與 Slides（純文字），支援 `offset` 續讀與 `webViewLink`。
5. `gdrive_get_file_info`：取得檔案／資料夾詳細後設資料（含 `parents`、`shortcutDetails` 與 `webViewLink`）。

## 自動化測試

```bash
npm test
```

## 授權條款

本專案採用 MIT 授權條款釋出，詳情請參閱 [LICENSE](LICENSE) 檔案。
