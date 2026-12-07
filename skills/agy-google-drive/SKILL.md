---
name: agy-google-drive
description: >-
  透過 Google Cloud 服務帳戶（Service Account）唯讀隔離存取已共用的 Google 雲端硬碟（Google Drive）資料夾。
  支援跨平台自動建置權限、第二台電腦單選匯入或建立金鑰（共用同一個服務帳戶 Email）、跨 AI 工具（Claude、Cursor、Gemini CLI）共用設定，以及目錄瀏覽、關鍵字搜尋與 Google 文件轉 Markdown/純文字匯出。
  當使用者輸入 /antigravity-google-drive:agy-google-drive 或明確要求設定服務帳戶權限、唯讀共享資料夾或跨 AI 共用 Google Drive 時觸發；若使用者需個人帳號 OAuth 或寫入／上傳／修改權限，請勿使用本技能。
---

# Google 雲端硬碟唯讀助理技能（Google Drive Integration Skill）

本技能規範 Antigravity 助理如何為使用者**自動完成 Google Cloud 服務帳戶權限建置或既有金鑰匯入**，並唯讀瀏覽、搜尋與讀取已共用的 Google 雲端硬碟（Google Drive）資料夾。

> [!IMPORTANT]
> **多台電腦與跨 AI 共用核心機制**
> - **Email 是雲端身分**：`agy-drive-reader@<PROJECT_ID>.iam.gserviceaccount.com` 存在 Google Cloud，全部電腦共用這 **1 個** Email，不會因為換電腦就產生多個 Email。
> - **`credentials.json` 是本機鑰匙**：每台電腦只需透過「匯入同一份金鑰」或「選擇同一個 GCP 專案再配發一把新鑰匙」，即可存取同一批已共用資料夾，且同台電腦的 Claude / Cursor / Gemini CLI 皆可透過標準路徑共用。
> - **絕對禁止讀取或印出 `private_key`**：所有檢查均透過 `gdrive_auth_status` 工具或 `scripts/preflight.mjs`、`scripts/import-credentials.mjs` 完成。
> - **所有問答強制使用 `ask_question`**：本技能流程中所有向使用者提問、確認或選擇的步驟，一律呼叫 `ask_question` 工具（`is_multi_select: false` 單選或 `true` 多選），嚴禁僅以純文字提問（僅於無 `ask_question` 工具之非互動環境時才降級為純文字編號）。

---

## 階段 0：意圖判斷與金鑰狀態檢查

每次觸發本技能時，依序執行以下檢查：

### 步驟 0.1：先確認使用者意圖
若使用者明確提出以下管理需求，於檢查現況後直接進入對應分支（不得因已存在金鑰而略過）：
* **查詢目前服務帳戶 Email 以便補共用新資料夾**：執行步驟 0.2 取得 `clientEmail` 並引導共用步驟 1.3。
* **取得給其他 AI（Claude / Cursor / Gemini CLI）使用的設定片段**：執行步驟 0.2 取得 `serverEntryPath` 與 `credentialPath`，提供「階段 2：跨 AI 工具共用設定」。
* **重新設定、切換 GCP 專案、或匯入新的 `credentials.json`**：直接進入「階段 1」。

### 步驟 0.2：安全檢查金鑰狀態（優先使用 MCP 工具）
1. 優先呼叫 **`gdrive_auth_status`**（參數 `verifyConnection: false`）。
   * 若 MCP 工具尚未載入或不可用，改於外掛目錄執行：
     ```bash
     node ./scripts/preflight.mjs
     ```
2. 判讀結果：
   * **`configured: true` 且 `validFormat: true`**：
     * 若 `warnings` 提示目前金鑰位於舊版外掛目錄（`legacy_plugin_root`），簡短提醒外掛更新時可能被覆蓋，並呼叫單選 `ask_question`（`is_multi_select: false`）詢問是否立即以 `node ./scripts/import-credentials.mjs "<舊路徑>"` 移至 `recommendedPath`（選項：`"(Recommended) 立即將金鑰移至標準持久化路徑"`, `"暫不移動，先維持目前路徑繼續使用"`）。
     * 若無管理／重設需求且使用者**已明確指定**查詢／搜尋／讀取任務，直接跳至「[階段 2：雲端硬碟唯讀操作流程](#階段-2雲端硬碟唯讀操作流程)」執行。
     * 若無管理／重設需求且使用者**尚未指定具體操作**（例如僅觸發技能本身），於簡短顯示安全中繼資料後，**必須呼叫單選 `ask_question`（`is_multi_select: false`）** 詢問下一步操作：
       * **問題**：`Google Drive 服務帳戶金鑰已就緒，請問您接下來要執行哪一項操作？`
       * **選項**：
         * `(Recommended) 瀏覽已共用的資料夾與共用雲端硬碟`
         * `搜尋檔案（請於下方自訂輸入欄填入關鍵字）`
         * `讀取特定檔案內容（請於下方自訂輸入欄貼上 Google Drive / Docs / Sheets / Slides 網址或 ID）`
         * `查詢服務帳戶 Email 以便補共用新資料夾`
         * `取得跨 AI 工具（Claude / Cursor / Gemini CLI）共用設定片段`
         * `重新設定、切換 GCP 專案或匯入新的 credentials.json`
   * **`configured: false`（尚未設定金鑰）**或 **`validFormat: false`（金鑰損毀／格式錯誤）**：
     * 進入「[階段 1：取得或建置 credentials.json](#階段-1取得或建置-credentialsjson)」。

---

## 階段 1：取得或建置 `credentials.json`

### 步驟 1.1：單選詢問金鑰來源（支援多台電腦不重複產生 Email）
必須以單選方式（`ask_question` 且 `is_multi_select: false`；若在無 `ask_question` 工具的子代理或非互動模式執行，改以純文字編號列表詢問）向使用者確認：

* **問題**：`偵測到本機尚未設定 Google Drive 服務帳戶金鑰（credentials.json），請問您希望如何取得？（多台電腦可共用同一個服務帳戶 Email，不會重複產生多個 Email）`
* **選項 1 (Recommended)**：`(Recommended) 在這台電腦建立一個新的 credentials.json`
* **選項 2**：`已經有 credentials.json，在下方自訂輸入（Other / Write）填入檔案路徑，由我移至可讀取的標準位置`

---

### 分流 2：使用者已經有 `credentials.json`（匯入至標準位置）

1. 若使用者已於自訂輸入欄（Other / Write）填入檔案路徑，直接採用；若僅選擇選項 2 而尚未填入路徑，**呼叫單選 `ask_question`（`is_multi_select: false`）** 引導使用者於自訂輸入欄填入本機檔案路徑（可直接將檔案拖曳至終端機產生路徑）：
   * **問題**：`請於下方自訂輸入欄填入既有的 credentials.json 本機檔案路徑：`
   * **選項**：
     * `(Recommended) 我已將 credentials.json 檔案路徑填入下方自訂輸入欄`
     * `改為在這台電腦建立一個新的 credentials.json`
2. 執行匯入腳本（預設將檔案安全移至跨平台標準持久化路徑，並自動設定權限 `0600`）：
   ```bash
   node ./scripts/import-credentials.mjs "<USER_PROVIDED_PATH>"
   ```
   * **沙盒提醒**：若因終端機沙盒阻擋存取工作區外的路徑而失敗，向使用者說明實際原因後請求以非沙盒模式執行該指令，或請使用者手動將檔案移至 `recommendedPath`。
3. 確認輸出結果為 `ok: true` 後，僅回報安全中繼資料（`clientEmail`、`projectId`、`targetPath`），**跳至「步驟 1.4：閉環驗證」**。

---

### 分流 1：在這台電腦建立一個新的 `credentials.json`

#### 步驟 1.2：跨平台環境預檢
執行預檢腳本確認作業系統、`gcloud` 命令列工具與登入狀態：
```bash
node ./scripts/preflight.mjs
```
* **區分環境受限與工具缺失**：若回報 `gcloud.installed: true` 且 `gcloud.configAccessBlocked: true`（終端機沙盒阻擋存取 `~/.config/gcloud`），**不得**誤判為未安裝或未登入，應向使用者說明已偵測到 `gcloud` 路徑及沙盒阻擋原因，改以非沙盒模式重新驗證或執行建置指令。

---

#### 狀況 A：系統未安裝 `gcloud`（`gcloud.installed: false`）
呼叫單選 `ask_question`（無工具時改以純文字編號提問）：
* **問題**：`偵測到您的系統尚未安裝 Google Cloud CLI (gcloud)，請問您希望取得安裝指引還是採用 Google Cloud 網頁控制台手動設定？`
* **選項 1 (Recommended)**：`(Recommended) 幫我安裝並設定 gcloud CLI（依作業系統提供指令）`
* **選項 2**：`我不要安裝 gcloud，請提供 Google Cloud 網頁控制台手動設定步驟`

##### 分支 A-1：安裝 `gcloud` CLI
依 `preflight` 偵測到的 `platform` 執行或引導：
* **macOS (`darwin`)**：
  1. 若 `packageManagers.brew` 為 `true`，執行：
     ```bash
     brew install --cask google-cloud-sdk
     ```
     否則引導安裝 Homebrew 或官方安裝套件。
* **Windows (`win32`)**：
  1. 若 `packageManagers.winget` 為 `true`，執行：
     ```powershell
     winget install Google.CloudSDK
     ```
     否則引導下載官方 Windows 安裝程式。
* **Linux (`linux`)**：
  1. 執行官方非互動安裝並載入新 `PATH`（安裝完成後須於目前 Shell 重新載入設定或使用完整路徑 `~/google-cloud-sdk/bin/gcloud`）：
     ```bash
     curl -sSL https://sdk.cloud.google.com | bash -s -- --disable-prompts
     ```
2. 安裝完成後，引導使用者於本機完成登入驗證：
   ```bash
   gcloud auth login
   ```
   接著呼叫單選 `ask_question`（`is_multi_select: false`）確認登入狀態：
   * **問題**：`請問您是否已完成 gcloud auth login 登入驗證？`
   * **選項**：
     * `(Recommended) 我已完成登入，請檢查帳號並繼續`
     * `改用 Google Cloud 網頁控制台手動設定`
3. 確認 `gcloud auth list --filter=status:ACTIVE --format="value(account)" --quiet` 有回傳帳號後，進入「狀況 B」。

##### 分支 A-2：Google Cloud 網頁控制台手動 5 步驟
向使用者列出以下步驟：
1. **建立或選擇專案**：登入 [Google Cloud Console](https://console.cloud.google.com/)，選擇既有專案（若已有其他電腦共用過，請選**同一個專案**以共用同一 Email）或建立新專案。
2. **啟用 API**：進入「API 和服務」>「+ 啟用 API 和服務」，搜尋並啟用 `Google Drive API`。
3. **建立或重用服務帳戶**：進入「IAM 與管理」>「服務帳戶」，檢查是否已有 `agy-drive-reader`；若無則建立（名稱可為 `agy-drive-reader`），**不要授予任何 GCP 專案 IAM 角色**（維持最小權限）。
4. **下載金鑰**：進入該服務帳戶 >「金鑰」>「新增金鑰」>「建立新的金鑰」選擇 JSON 下載。
5. **安全匯入本機**：呼叫單選 `ask_question`（`is_multi_select: false`）引導使用者於自訂輸入欄提供下載的 JSON 檔案路徑，由助理執行 `node ./scripts/import-credentials.mjs "<下載路徑>"`（自動移至標準目錄並設權限 `0600`），同時提醒刪除「下載」資料夾中的殘留副本，接著進入「步驟 1.3」：
   * **問題**：`請於下方自訂輸入欄填入已下載的 JSON 金鑰檔案路徑（或選擇其他方式）：`
   * **選項**：
     * `(Recommended) 我已下載 JSON 金鑰，並將路徑填入下方自訂輸入欄`
     * `改為協助安裝 gcloud CLI 自動設定`

---

#### 狀況 B：系統已安裝 `gcloud`（`gcloud.installed: true`）

1. **檢查登入狀態**：
   * 若 `gcloud.activeAccount` 為空，先引導使用者執行 `gcloud auth login`，並呼叫單選 `ask_question`（`is_multi_select: false`）確認已完成登入（選項：`"(Recommended) 我已完成 gcloud auth login，請重新檢查帳號"`, `"改用 Google Cloud 網頁控制台手動設定"`）。
   * 取得作用中帳號後，呼叫單選 `ask_question`（`is_multi_select: false`）向使用者確認：
     * **問題**：`偵測到目前作用中的 Google Cloud 帳號為 <ACTIVE_ACCOUNT>，是否使用此帳號繼續設定？`
     * **選項**：
       * `(Recommended) 使用目前帳號 <ACTIVE_ACCOUNT>`
       * `我要切換其他 Google Cloud 帳號（請先執行 gcloud auth login 後再通知我）`
2. **查詢並選擇或建立專案**：
   ```bash
   gcloud projects list --format="json(projectId,name)" --quiet
   ```
   呼叫單選 `ask_question`（`is_multi_select: false`；無工具時改以純文字提問）：
   * **問題**：`請選擇要使用的 Google Cloud 專案（若您曾在其他電腦設定過，選擇同一個專案即可共用同一個服務帳戶 Email）：`
   * **選項**：列出查詢到的現有專案（建議第一項標記 `(Recommended)`），並加上「`建立新的 Google Cloud 專案`」。
   * **若選擇建立新專案**：
     * 呼叫單選 `ask_question`（`is_multi_select: false`）請使用者於自訂輸入欄填入全域唯一的專案 ID（6–30 個小寫英數字與連字號，例如 `my-agy-gdrive-2026`）：
       * **問題**：`請於下方自訂輸入欄填入全域唯一的 Google Cloud 專案 ID（6–30 個小寫英數字與連字號，例如 my-agy-gdrive-2026）：`
       * **選項**：
         * `(Recommended) 我已將新專案 ID 填入下方自訂輸入欄`
         * `改回選擇現有 Google Cloud 專案`
     * 取得專案 ID 後執行：
       ```bash
       gcloud projects create <PROJECT_ID> --name="Antigravity Google Drive" --quiet
       ```
     * 若回報專案 ID 已被占用，再次呼叫上述 `ask_question` 請使用者更換另一個專案 ID 重試。
3. **依序執行冪等建置命令（全程加上 `--quiet`）**：
   * **啟用必要 API（同時啟用 Drive 與 IAM）**：
     ```bash
     gcloud services enable drive.googleapis.com iam.googleapis.com --project=<PROJECT_ID> --quiet
     ```
   * **冪等檢查並重用或建立服務帳戶**（保證同專案只有 1 個 Email）：
     ```bash
     gcloud iam service-accounts describe agy-drive-reader@<PROJECT_ID>.iam.gserviceaccount.com --project=<PROJECT_ID> --quiet
     ```
     * 若指令成功（已存在）：**直接重用** `agy-drive-reader@<PROJECT_ID>.iam.gserviceaccount.com`，不重新建立。
     * 若不存在：執行建立：
       ```bash
       gcloud iam service-accounts create agy-drive-reader \
         --display-name="Antigravity Google Drive Reader" \
         --project=<PROJECT_ID> --quiet
       ```
   * **建立並安全儲存金鑰至標準持久化路徑**：
     * 目標路徑為預檢輸出的 `recommendedCredentialsPath`：
       * macOS / Linux：`~/.config/antigravity-google-drive/credentials.json`
       * Windows：`%APPDATA%\antigravity-google-drive\credentials.json`
     * 先確保目錄存在（POSIX：`mkdir -p ~/.config/antigravity-google-drive`；Windows PowerShell：`New-Item -ItemType Directory -Force -Path "$env:APPDATA\antigravity-google-drive"`），再配發金鑰：
       ```bash
       gcloud iam service-accounts keys create <STANDARD_CRED_PATH> \
         --iam-account=agy-drive-reader@<PROJECT_ID>.iam.gserviceaccount.com \
         --project=<PROJECT_ID> --quiet
       ```
       （若剛建完服務帳戶遇短暫 `NOT_FOUND` 傳播延遲，等待數秒後重試一次；於 POSIX 執行 `chmod 600 <STANDARD_CRED_PATH>`。）
     * **常見建置阻擋排查**：
       * 若遇 `constraints/iam.disableServiceAccountKeyCreation`：代表所屬 Google Workspace 組織政策禁止建立服務帳戶金鑰，須請管理員放行或改用個人非組織專案。
       * 若遇 10 把金鑰上限（`FAILED_PRECONDITION`）：先執行 `gcloud iam service-accounts keys list` 列出舊金鑰並刪除已淘汰裝置的金鑰後再重試。

---

### 步驟 1.3：共用 Google 雲端硬碟資料夾指引
金鑰就緒後，明確向使用者輸出服務帳戶電子郵件與共用方式：
> 服務帳戶金鑰已就緒！您的專屬共用 Email 為：
> `agy-drive-reader@<PROJECT_ID>.iam.gserviceaccount.com`
> * **一般 Google 雲端硬碟資料夾**：在資料夾按右鍵 >「共用」，加入此 Email 並設為「**檢視者**」。
> * **共用雲端硬碟（Shared Drive）**：進入「管理成員」，加入此 Email 並設為「**檢視者**」。
> * 若這是您的第二台電腦且沿用同一 Email，先前已共用過的資料夾**不需重複共用**。

接著**呼叫單選 `ask_question`（`is_multi_select: false`）** 等待使用者確認後再進入步驟 1.4：
* **問題**：`請將目標資料夾或共用雲端硬碟的「檢視者」權限共用給 agy-drive-reader@<PROJECT_ID>.iam.gserviceaccount.com，完成後請確認：`
* **選項**：
  * `(Recommended) 我已共用完成，開始驗證連線與資料夾列表`
  * `暫時先不共用，僅驗證金鑰連線狀態`

### 步驟 1.4：閉環驗證
1. 呼叫 `gdrive_auth_status`（`verifyConnection: true`）確認金鑰簽章與 Google Drive API 連線正常。
2. 呼叫 `gdrive_list_folder` 確認是否已能看到共用的資料夾或檔案：
   * **若成功列出項目**：向使用者回報已可開始唯讀查詢。
   * **若回傳 0 筆項目**：再次顯示 `clientEmail`，提示確認是否已共用給正確 Email、權限是否至少為「檢視者」，以及（若使用共用雲端硬碟）檢查回應中的 `sharedDrives` 清單，並呼叫單選 `ask_question`（`is_multi_select: false`）：
     * **問題**：`目前尚未偵測到已共用的資料夾或檔案，請問您要如何處理？`
     * **選項**：
       * `(Recommended) 我已補共用完成，請重新驗證資料夾列表`
       * `先查看服務帳戶資訊與跨 AI 工具設定片段`

---

## 階段 2：雲端硬碟唯讀操作流程

金鑰與權限驗證通過後，使用以下 5 個模型情境擴充協定（Model Context Protocol）工具進行操作；所有支援 ID 的工具皆可**直接貼上 Google Drive / Docs / Sheets / Slides 網址**。

> [!NOTE]
> **階段 2 互動原則**：操作過程中若需要使用者選擇目標檔案／子資料夾、決定是否繼續翻頁（`nextPageToken`）、或決定是否接續讀取截斷內容（`nextOffset`），**一律呼叫 `ask_question` 工具**供使用者選擇或輸入，不得僅以純文字清單要求回覆。

### 1. 檢查授權與服務帳戶資訊 (`gdrive_auth_status`)
* **參數**：`verifyConnection`（布林，可選，預設 `false`）。
* **用途**：安全回傳目前金鑰來源、路徑、服務帳戶 Email 與專案 ID（絕不暴露 `private_key`）。

### 2. 瀏覽資料夾與共用雲端硬碟 (`gdrive_list_folder`)
* **參數**：
  * `folderId`（字串，可選）：資料夾 ID 或網址；留空則列出根項目與已加入的 `sharedDrives`。
  * `pageSize`（數值，可選，1–100，預設 50）。
  * `pageToken`（字串，可選）：填入上次回應的 `nextPageToken` 繼續翻頁。
  * `includeSharedDrives`（布林，可選，預設 `true`）。

### 3. 搜尋檔案 (`gdrive_search`)
* **參數**：
  * `query`（字串，必填）：關鍵字（預設安全模式，支援含 `=`、單引號等特殊字元）或原生查詢語法。
  * `rawDriveQuery`（布林，可選，預設 `false`）：為 `true` 時將 `query` 視為 Google Drive 原生 `q` 語法。
  * `folderId`（字串，可選）：限定搜尋特定資料夾下的直接子項目。
  * `mimeType`（字串，可選）：限定特定 MIME 類型。
  * `pageSize`（數值，可選，1–100，預設 20）。
  * `pageToken`（字串，可選）：填入 `nextPageToken` 翻頁。

### 4. 讀取與匯出檔案內容 (`gdrive_read_file`)
* **支援格式**：
  * 純文字／Markdown／程式碼／JSON／YAML／CSV／SVG 等文字檔（限制 10 MB 以內，自動阻擋 PDF、圖片、Office 二進位檔等避免亂碼）。
  * Google Docs：預設匯出 `text/markdown`（若無法匯出則自動降級 `text/plain`）。
  * Google Sheets：匯出 `text/csv`（**僅包含第一個工作表**）。
  * Google Slides：匯出 `text/plain`。
  * 支援自動解析一層 Google Drive 捷徑（Shortcut）。
* **參數**：
  * `fileId`（字串，必填）：檔案 ID 或網址。
  * `maxChars`（數值，可選，100–200000，預設 50,000）。
  * `offset`（數值，可選，預設 0）：內容遭截斷時，使用回傳的 `nextOffset` 接續讀取。
  * `docsFormat`（字串，可選）：`markdown`（預設）或 `plain`。
* 若內容遭截斷，回答時必須主動說明並附上 `webViewLink`。

### 5. 取得詳細後設資料 (`gdrive_get_file_info`)
* **參數**：`fileId`（字串，必填，支援網址）。
* **用途**：取得名稱、類型、大小、上層目錄（`parents`）、捷徑目標（`shortcutDetails`）、建立／修改時間、擁有者與網頁檢視連結。

---

### 唯讀拒絕與錯誤排查對應

* **寫入／修改／刪除請求**：明確拒絕並重申本外掛僅具備 `drive.readonly` 唯讀權限，無法上傳、編輯、移動、修改共用設定或刪除檔案。
* **常見錯誤排查**：
  * `HTTP 401 / invalid_grant`：確認本機系統時間正確，或重新配發／匯入服務帳戶金鑰。
  * `HTTP 403 accessNotConfigured`：執行 `gcloud services enable drive.googleapis.com --project=<PROJECT_ID> --quiet`。
  * `HTTP 403 exportSizeLimitExceeded`：Google 原生文件匯出超過 10 MB 上限，請改用 `webViewLink` 於瀏覽器開啟。
  * `HTTP 404`：檔案 ID 有誤，或該檔案／所在資料夾尚未共用給 `clientEmail`。

---

### 跨 AI 工具共用設定（Claude Desktop / Claude Code / Cursor / Gemini CLI）

因本外掛伺服器為**純 Node.js 零相依單一入口**且金鑰預設存於標準共用目錄，在同一台電腦的其他 AI 工具只要於各自 MCP 設定檔加入以下區段，即可直接唯讀同一批已共用的 Google Drive 資料夾（將 `<SERVER_ENTRY_PATH>` 替換為 `gdrive_auth_status` 回報的 `serverEntryPath`）：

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
（若將金鑰存於自訂路徑，可加上 `"env": { "GDRIVE_CREDENTIALS_PATH": "<你的金鑰路徑>" }`。）
