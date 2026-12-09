# antigravity-google-drive

English | [繁體中文](README.zh-TW.md)

Zero-dependency Google Drive read-only integration plugin (`v0.1.0`) for Google Antigravity, powered by pure Node.js (`>= 18.0.0`). Access only the folders and Shared Drives explicitly shared with a Google Cloud Service Account, isolating all unshared private files. Includes automated Google Cloud setup, single-email multi-computer key import, `PreToolUse` credential protection hooks, and format exports (Google Docs to Markdown/plain text, Google Sheets to CSV, Google Slides to plain text).

Supports the three core platforms of Google Antigravity: Antigravity Command-Line Interface (`agy`), Antigravity Integrated Development Environment, and Antigravity 2.0 Desktop Application, and can also be mounted as a standalone Model Context Protocol (MCP) server in Claude Desktop, Claude Code, Cursor, or Gemini CLI.

## Installation

Prerequisites: **Node.js `>= 18.0.0`** (zero runtime dependencies; no `npm install` or build step required).

Install the plugin globally using the Antigravity Command-Line Interface:

```bash
agy plugin install https://github.com/AndyAWD/antigravity-google-drive
```

### Local Development Installation (Optional)

Clone the repository and install the local directory with `agy`:

```bash
git clone https://github.com/AndyAWD/antigravity-google-drive.git
agy plugin install ./antigravity-google-drive
```

Or create a symbolic link during local development (macOS / Linux):

```bash
mkdir -p ~/.gemini/config/plugins
ln -sfn "$PWD" ~/.gemini/config/plugins/antigravity-google-drive
```

## Key Features

1. **Cross-Platform & Cross-AI Compatibility**: Works in Antigravity CLI terminal, IDE sidebar chat, and Antigravity 2.0 Chat Canvas. Because credentials live outside `${PLUGIN_ROOT}` in a standard user config directory, Claude Desktop, Claude Code, Cursor, and Gemini CLI can mount the same server entry and share the same permissions.
2. **Zero Runtime Dependencies**: Built with pure Node.js (`>= 18.0.0`) using `node:crypto` RS256 JWT signing, native `fetch`, and a dual-mode stdio JSON-RPC 2.0 server (`newline-delimited` and `Content-Length` framing) with no `node_modules`.
3. **Read-Only Scope & Folder Isolation**: Uses only the `https://www.googleapis.com/auth/drive.readonly` scope. Reads only folders and Shared Drives shared with your Service Account email and rejects upload, edit, move, sharing, or delete requests.
4. **Single Email Across Multiple Computers**: Supports two setup paths—creating a new `credentials.json` on the current computer while reusing the same `agy-drive-reader` Service Account in your GCP project, or importing an existing `credentials.json` into the standard persistent path (`0600` permissions on POSIX).
5. **Credential Leak Guard (`hooks.json` & `rules/AGENTS.md`)**: `PreToolUse` hook (`scripts/guard-credentials.mjs`) blocks direct `read_file`, `view_file`, or `run_command` inspection of `credentials.json`. `gdrive_auth_status` and `scripts/preflight.mjs` expose only safe metadata (`clientEmail`, `projectId`, path) without returning `private_key`.
6. **Smart Exports & Safety Limits**: Extracts IDs directly from Google Drive/Docs/Sheets/Slides URLs, supports `pageToken` pagination, Shared Drives, and 1-hop shortcuts, exports Google Docs to Markdown (`text/markdown` with `text/plain` fallback), Google Sheets to CSV (first sheet only), and Google Slides to plain text, caps single reads at 50,000 characters by default (configurable 100–200,000 with `offset`), and blocks binary files or raw downloads over 10 MB.

## Plugin Management

• List installed plugins:

  ```bash
  agy plugin list
  ```

• Enable this plugin:

  ```bash
  agy plugin enable antigravity-google-drive
  ```

• Disable this plugin:

  ```bash
  agy plugin disable antigravity-google-drive
  ```

• Uninstall this plugin:

  ```bash
  agy plugin uninstall antigravity-google-drive
  ```

## Directory Structure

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

## Commands and Skills

Once installed, trigger capabilities using natural language prompts or the slash command below:

### 1. Google Drive Integration Skill

```text
/agy-google-drive
```

- **When to Use**: When setting up Google Cloud Service Account read-only credentials, importing an existing `credentials.json`, retrieving your Service Account email or cross-AI MCP config snippet, or browsing, searching, and reading shared Google Drive folders and documents. Do not use for personal OAuth login or write/upload/modify operations.
- **How It Works**:
  1. **Intent & Safe Status Check (Stage 0)**: Calls `gdrive_auth_status` (or falls back to `node ./scripts/preflight.mjs`) without exposing `private_key`, detects legacy plugin-root credentials, and prompts for the next action via `ask_question`.
  2. **Single-Choice Credential Setup & Verification (Stage 1)**: Guides you to either create a new `credentials.json` (via cross-platform `gcloud` preflight with idempotent `agy-drive-reader` reuse or a 5-step manual GCP Console guide) or import an existing `credentials.json` via `scripts/import-credentials.mjs`, then verifies connectivity and shared folder visibility via `gdrive_auth_status` (`verifyConnection: true`) and `gdrive_list_folder`.
  3. **Read-Only Drive Operations (Stage 2)**: Executes folder listing, keyword/raw queries, metadata inspection, and text/Markdown/CSV exports across the 5 MCP tools, prompting with `ask_question` for file selection, pagination (`nextPageToken`), or truncated continuation (`nextOffset`).
- **Parameters / Examples** (optional):
```text
/agy-google-drive
/agy-google-drive check and set up read-only Google Drive access
/agy-google-drive search "quarterly report"
/agy-google-drive read https://docs.google.com/document/d/<FILE_ID>/edit
```
*(Also supports the namespaced form `/antigravity-google-drive:agy-google-drive`.)*

### Built-in MCP Tools (Server Key: `gd`)

1. `gdrive_auth_status`: Check local credential status, path, `clientEmail`, `projectId`, and optional live API connectivity (`verifyConnection`, default `false`).
2. `gdrive_list_folder`: List files, subfolders, and Shared Drives (`folderId` accepts ID or URL; `pageSize` 1–100, default 50; `pageToken`; `includeSharedDrives`, default `true`).
3. `gdrive_search`: Search shared files using escaped keyword mode or native Drive `q` syntax (`query` required; `rawDriveQuery`, default `false`; optional `folderId`, `mimeType`, `pageSize` 1–100 default 20, `pageToken`).
4. `gdrive_read_file`: Read text/code files (<= 10 MB) or export Google Docs (`markdown` default / `plain`), Sheets (CSV, first sheet only), and Slides (plain text) with `maxChars` (100–200,000, default 50,000), `offset` continuation, 1-hop shortcut resolution, and `webViewLink`.
5. `gdrive_get_file_info`: Retrieve file or folder metadata including MIME type, size, `parents`, `shortcutDetails`, timestamps, owners, and `webViewLink`.

### Credential Storage & Cross-AI Sharing

Service Account credentials are resolved in the following priority order (stored outside `${PLUGIN_ROOT}` so plugin updates do not overwrite your keys):

1. `GDRIVE_CREDENTIALS_PATH` environment variable (highest precedence)
2. Cross-platform standard user config path:
   - macOS / Linux: `$XDG_CONFIG_HOME/antigravity-google-drive/credentials.json` (defaults to `~/.config/antigravity-google-drive/credentials.json`, `chmod 600`)
   - Windows: `%APPDATA%\antigravity-google-drive\credentials.json`
3. `${PLUGIN_DATA}/credentials.json` (Antigravity persistent plugin data directory)
4. Legacy compatibility paths: `~/.gemini/gdrive-service-account.json` and `<plugin-root>/credentials.json`

To share the same read-only access with other local MCP-compatible AI tools (Claude Desktop, Claude Code, Cursor, Gemini CLI), add this entry using the `serverEntryPath` reported by `gdrive_auth_status`:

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

### Validation & Testing

Validate the plugin manifest and structure:

```bash
agy plugin validate --strict .
```

Run the built-in Node.js test suite (`node --test tests/*.test.mjs`):

```bash
npm test
```

## License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.
