# antigravity-google-drive

English | [繁體中文](README.zh-TW.md)

Zero-dependency Google Drive read-only integration plugin for Google Antigravity, powered by pure Node.js (`>= 18.0.0`). Access only the folders and Shared Drives explicitly shared with a Google Cloud Service Account, keeping all unshared private files strictly isolated. Includes automated GCP setup, single-email multi-computer key import, `PreToolUse` credential protection hooks, and smart exports (Google Docs to Markdown/plain text, Google Sheets to CSV, Google Slides to plain text).

Works across all three Google Antigravity (AGY) platforms—Antigravity CLI (`agy`), Antigravity IDE, and Antigravity 2.0 Desktop—and can also be mounted as a standalone Model Context Protocol (MCP) server in Claude Desktop, Claude Code, Cursor, or Gemini CLI.

## Installation

Prerequisites: **Node.js `>= 18.0.0`** (no `npm install` or build step required).

Clone the repository and install the local directory with `agy`:

```bash
git clone https://github.com/AndyAWD/antigravity-google-drive.git
agy plugin install ./antigravity-google-drive
```

Or symlink locally during development (macOS / Linux):

```bash
mkdir -p ~/.gemini/config/plugins
ln -sfn "$PWD" ~/.gemini/config/plugins/antigravity-google-drive
```

## Key Features

1. **Zero Runtime Dependencies**: Pure Node.js (`node:crypto` RS256 JWT + `fetch` + stdio JSON-RPC 2.0). Installs cleanly without `node_modules`.
2. **Strict Read-Only & Folder Isolation**: Scoped exclusively to `drive.readonly` on folders or Shared Drives shared with your Service Account email.
3. **One Email Across Multiple Computers**: Choose between creating a new `credentials.json` on the current machine (reusing the same `agy-drive-reader` Service Account) or importing an existing `credentials.json` into the standard persistent location.
4. **Cross-AI Reusable**: Because credentials live outside the plugin root in a standard config directory, other local MCP-compatible AI tools (Claude, Cursor, Gemini CLI) can mount the exact same server entry and share the same Service Account permissions.
5. **Credential Leak Guard (`hooks.json`)**: Blocks direct reads or terminal dumps of `credentials.json` and exposes `gdrive_auth_status` to inspect safe metadata (`clientEmail`, `projectId`, path) without ever touching `private_key`.
6. **Smart Format Handling & Safety**: Supports Drive/Docs/Sheets/Slides URLs, pagination (`pageToken`), Shared Drives, 1-hop shortcuts, Google Docs to Markdown (`text/markdown` with `text/plain` fallback), Google Sheets to CSV (first sheet only), Google Slides to plain text, and blocks binary or >10 MB downloads.

## Credential Storage & Multi-Device Sharing

Service Account credentials are stored **outside** `${PLUGIN_ROOT}` so plugin updates never overwrite your keys:

1. `GDRIVE_CREDENTIALS_PATH` environment variable (highest precedence)
2. Standard cross-platform user config path:
   - macOS / Linux: `~/.config/antigravity-google-drive/credentials.json` (`chmod 600`)
   - Windows: `%APPDATA%\antigravity-google-drive\credentials.json`
3. `${PLUGIN_DATA}/credentials.json` (Antigravity persistent plugin data directory)
4. Legacy backwards-compatible paths: `~/.gemini/gdrive-service-account.json` and `<plugin-root>/credentials.json`

To share with other local AI tools, add this MCP entry (replace `<SERVER_ENTRY_PATH>` with the `serverEntryPath` reported by `gdrive_auth_status`):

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

## Plugin Management

- Validate plugin structure: `agy plugin validate --strict .`
- List installed plugins: `agy plugin list`
- Enable plugin: `agy plugin enable antigravity-google-drive`
- Disable plugin: `agy plugin disable antigravity-google-drive`
- Uninstall plugin: `agy plugin uninstall antigravity-google-drive`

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

## MCP Tools & Skill Workflow

Trigger the skill via natural language or:

```text
/antigravity-google-drive:agy-google-drive
```

### Setup Workflow
1. **Status Check (`gdrive_auth_status` / `scripts/preflight.mjs`)**: Safely detects existing credentials without exposing `private_key`.
2. **Single-Choice Setup**:
   - **Option 1**: Create a new `credentials.json` on this computer via cross-platform `gcloud` preflight and idempotent Service Account reuse (keeps a single Service Account email across devices), or follow manual GCP Console steps.
   - **Option 2**: Already have `credentials.json` — provide its path to validate and move it via `scripts/import-credentials.mjs` into the standard config directory (`0600`).
3. **Share & Verify**: Share target Drive folders (or Shared Drives) with the Service Account email as Viewer, then verify live access via `gdrive_auth_status` (`verifyConnection: true`) and `gdrive_list_folder`.

### Available MCP Tools (Server Key: `gd`)
1. `gdrive_auth_status`: Check credential status, path, `clientEmail`, and optional live API connectivity.
2. `gdrive_list_folder`: List files/subfolders (supports URLs, `pageToken`, and Shared Drives).
3. `gdrive_search`: Safe keyword search (properly escaped) or `rawDriveQuery` with optional `folderId`, `mimeType`, and `pageToken`.
4. `gdrive_read_file`: Read text/code files (<=10 MB) or export Docs (Markdown/plain), Sheets (CSV, first tab only), and Slides (plain text) with `offset` pagination and `webViewLink`.
5. `gdrive_get_file_info`: Retrieve file/folder metadata including `parents`, `shortcutDetails`, and `webViewLink`.

## Testing

```bash
npm test
```

## License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.
