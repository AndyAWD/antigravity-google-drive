# antigravity-google-drive

[English](README.md) | 繁體中文

純 Node.js（`>= 18.0.0`）零執行期相依的 Google 雲端硬碟（Google Drive）唯讀整合外掛程式（`v0.1.0`）。透過 Google Cloud 服務帳戶（Service Account），助理僅能唯讀存取明確共用的資料夾與共用雲端硬碟（Shared Drive），無法讀取未共用的個人檔案。內建跨平台自動權限建置、多台電腦共用單一電子郵件的既有金鑰匯入、`PreToolUse` 金鑰防護掛鉤（Hook），以及格式匯出（Google Docs 轉 Markdown／純文字、Google Sheets 轉 CSV、Google Slides 轉純文字）。

支援 Google Antigravity 的三大核心平台：Antigravity 命令列介面（Command-Line Interface）（`agy`）、Antigravity 整合開發環境（Integrated Development Environment）以及 Antigravity 2.0 桌面應用程式；同時可作為獨立的模型情境擴充協定（Model Context Protocol）伺服器，掛載至 Claude Desktop、Claude Code、Cursor 或 Gemini CLI 共用同一組存取權限。

## 如何安裝

前置需求：**Node.js `>= 18.0.0`**（零執行期相依，無須執行 `npm install` 或建置步驟）。

透過 Antigravity 命令列介面進行全域安裝：

```bash
agy plugin install https://github.com/AndyAWD/antigravity-google-drive
```

### 本機開發安裝（選用）

複製儲存庫後使用 `agy` 安裝本機目錄：

```bash
git clone https://github.com/AndyAWD/antigravity-google-drive.git
agy plugin install ./antigravity-google-drive
```

或於本機開發時建立符號連結（Symbolic Link）（macOS / Linux）：

```bash
mkdir -p ~/.gemini/config/plugins
ln -sfn "$PWD" ~/.gemini/config/plugins/antigravity-google-drive
```

## 特色亮點

1. **跨平台與跨人工智慧（Artificial Intelligence）工具共用**：適用於命令列介面終端機、整合開發環境側邊欄對話方塊以及 Antigravity 2.0 桌面應用程式的對話畫布（Chat Canvas）；金鑰預設存放於 `${PLUGIN_ROOT}` 之外的跨平台標準設定路徑，Claude Desktop、Claude Code、Cursor 與 Gemini CLI 皆可指向同一個伺服器入口共用權限。
2. **純 Node.js 零相依**：以 Node.js（`>= 18.0.0`）內建 `node:crypto` 簽署 RS256 JWT，搭配原生 `fetch` 與雙模 stdio JSON-RPC 2.0 伺服器（支援換行分隔與 `Content-Length` 封裝），安裝後無須 `node_modules` 即可啟動。
3. **唯讀權限與資料夾隔離**：僅申請 `https://www.googleapis.com/auth/drive.readonly` 權限範圍，只能讀取已共用給服務帳戶電子郵件的資料夾或共用雲端硬碟，並拒絕上傳、編輯、移動、修改共用設定與刪除等寫入操作。
4. **多台電腦共用單一電子郵件**：換用新電腦時可單選「在這台電腦建立新的 `credentials.json`（重用同一 Google Cloud 專案的 `agy-drive-reader`，不產生新電子郵件）」或「匯入既有的 `credentials.json` 並移至標準持久化路徑（於 POSIX 自動設為 `0600` 權限）」。
5. **金鑰防外洩護欄（`hooks.json` 與 `rules/AGENTS.md`）**：`PreToolUse` 掛鉤（`scripts/guard-credentials.mjs`）阻擋透過 `read_file`、`view_file` 或 `run_command` 直接讀取金鑰檔；`gdrive_auth_status` 與 `scripts/preflight.mjs` 僅回傳 `clientEmail`、`projectId` 與路徑等欄位，不回傳 `private_key`。
6. **格式匯出與安全上限防護**：可直接貼上 Google Drive / Docs / Sheets / Slides 網址擷取識別碼，支援 `pageToken` 分頁、共用雲端硬碟與 1 層捷徑（Shortcut）解析；將 Google Docs 匯出為 Markdown（`text/markdown`，無法匯出時降級為 `text/plain`）、Google Sheets 匯出為 CSV（僅第一個工作表）、Google Slides 匯出為純文字；單次讀取預設上限 50,000 字元（可調範圍 100 至 200,000，支援 `offset` 續讀），並阻擋二進位檔與超過 10 MB 的原始檔案下載。

## 如何管理與切換外掛程式

• 列出已安裝外掛：

  ```bash
  agy plugin list
  ```

• 啟用外掛：

  ```bash
  agy plugin enable antigravity-google-drive
  ```

• 停用外掛：

  ```bash
  agy plugin disable antigravity-google-drive
  ```

• 移除外掛：

  ```bash
  agy plugin uninstall antigravity-google-drive
  ```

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

## 指令功能說明

安裝完成後，可在任何 Google Antigravity 介面透過自然語言對話或輸入對應的斜線指令（Slash Command）觸發：

### 1. Google 雲端硬碟唯讀整合技能

```text
/agy-google-drive
```

- **使用情境**：需要建置 Google Cloud 服務帳戶唯讀存取權限、匯入既有的 `credentials.json`、查詢服務帳戶電子郵件或跨人工智慧工具設定片段，或是唯讀瀏覽、搜尋與檢視已共用的 Google 雲端硬碟資料夾與文件。若需要個人帳號 OAuth 登入或寫入、上傳、修改權限，請勿使用本技能。
- **運作流程**：
  1. **意圖判斷與安全狀態檢查（階段 0）**：優先呼叫 `gdrive_auth_status`（不可用時降級執行 `node ./scripts/preflight.mjs`），在不回傳 `private_key` 的前提下確認金鑰狀態與舊版外掛目錄警示，並透過 `ask_question` 引導後續操作。
  2. **單選金鑰建置／匯入與閉環驗證（階段 1）**：引導單選「建立新的 `credentials.json`（透過跨平台 `gcloud` 預檢並冪等重用 `agy-drive-reader`，或改用 Google Cloud Console 手動 5 步驟）」或「透過 `scripts/import-credentials.mjs` 匯入既有金鑰」，完成資料夾共用後再呼叫 `gdrive_auth_status`（`verifyConnection: true`）與 `gdrive_list_folder` 驗證連線與可見項目。
  3. **雲端硬碟唯讀操作（階段 2）**：透過內建的 5 個模型情境擴充協定工具執行目錄瀏覽、關鍵字或原生語法搜尋、後設資料（Metadata）查詢與內容匯出，並於檔案選擇、翻頁（`nextPageToken`）或截斷續讀（`nextOffset`）時透過 `ask_question` 確認。
- **參數與範例**（選用）：
```text
/agy-google-drive
/agy-google-drive 幫我檢查並設定 Google 雲端硬碟唯讀存取權限
/agy-google-drive 搜尋「季度報告」
/agy-google-drive 讀取 https://docs.google.com/document/d/<FILE_ID>/edit
```
*（亦支援完整命名空間形式 `/antigravity-google-drive:agy-google-drive`。）*

### 內建模型情境擴充協定工具（伺服器鍵名：`gd`）

1. `gdrive_auth_status`：檢查本機金鑰狀態、路徑、`clientEmail`、`projectId` 及可選的 Google Drive 應用程式介面（Application Programming Interface）連線驗證（`verifyConnection`，預設 `false`）。
2. `gdrive_list_folder`：列出資料夾內容、子資料夾與共用雲端硬碟（`folderId` 支援識別碼或網址；`pageSize` 1 至 100，預設 50；`pageToken`；`includeSharedDrives`，預設 `true`）。
3. `gdrive_search`：以安全關鍵字模式（自動跳脫特殊字元）或原生 Drive `q` 查詢語法搜尋共用檔案（`query` 必填；`rawDriveQuery`，預設 `false`；可選 `folderId`、`mimeType`、`pageSize` 1 至 100 預設 20、`pageToken`）。
4. `gdrive_read_file`：讀取文字與程式碼檔案（10 MB 以內），或匯出 Google Docs（預設 `markdown`，可選 `plain`）、Google Sheets（CSV，僅第一個工作表）與 Google Slides（純文字），支援 `maxChars`（100 至 200,000，預設 50,000）、`offset` 續讀、1 層捷徑解析與 `webViewLink`。
5. `gdrive_get_file_info`：取得檔案或資料夾詳細後設資料，包含 MIME 類型、大小、`parents`、`shortcutDetails`、建立／修改時間、擁有者與 `webViewLink`。

### 金鑰存放位置與跨人工智慧工具共用設定

服務帳戶金鑰依以下優先順序載入，預設存放於 `${PLUGIN_ROOT}` 之外，確保外掛更新或重裝時不遺失金鑰：

1. `GDRIVE_CREDENTIALS_PATH` 環境變數（Environment Variable）（最高優先權）
2. 跨平台標準使用者設定路徑：
   - macOS / Linux：`$XDG_CONFIG_HOME/antigravity-google-drive/credentials.json`（預設 `~/.config/antigravity-google-drive/credentials.json`，自動設為 `chmod 600`）
   - Windows：`%APPDATA%\antigravity-google-drive\credentials.json`
3. `${PLUGIN_DATA}/credentials.json`（Antigravity 外掛持久化資料目錄）
4. 舊版相容路徑：`~/.gemini/gdrive-service-account.json` 與 `<外掛目錄>/credentials.json`

若要讓本機其他支援模型情境擴充協定的人工智慧工具（Claude Desktop、Claude Code、Cursor、Gemini CLI）共用同一組存取權限，請於其設定檔加入以下區段（將 `<SERVER_ENTRY_PATH>` 替換為 `gdrive_auth_status` 回報的 `serverEntryPath`）：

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

### 規格驗證與自動化測試

驗證外掛規格與目錄結構：

```bash
agy plugin validate --strict .
```

執行內建 Node.js 自動化測試（`node --test tests/*.test.mjs`）：

```bash
npm test
```

## 授權條款

本專案採用 MIT 授權條款釋出，詳情請參閱 [LICENSE](LICENSE) 檔案。
