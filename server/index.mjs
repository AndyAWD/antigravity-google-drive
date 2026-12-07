#!/usr/bin/env node

/**
 * Antigravity Google Drive MCP Server (Zero-Dependency Pure Node.js)
 * Provides read-only access to Google Drive folders shared with a Service Account.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getSafeCredentialStatus } from './credentials.mjs';
import { DriveClient } from './drive-client.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pluginDir = path.resolve(__dirname, '..');

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'));
    return pkg.version || '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export function isDirectExecution(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    const entryPath = fs.realpathSync(process.argv[1]);
    const selfPath = fs.realpathSync(fileURLToPath(metaUrl));
    return entryPath === selfPath || pathToFileURL(entryPath).href === metaUrl;
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
  }
}

export const TOOL_DEFINITIONS = [
  {
    name: 'gdrive_auth_status',
    description:
      '安全檢查本機服務帳戶金鑰狀態、檔案路徑與服務帳戶電子郵件（絕不回傳 private_key），並可選驗證 Google Drive API 連線是否正常。',
    inputSchema: {
      type: 'object',
      properties: {
        verifyConnection: {
          type: 'boolean',
          description: '是否實際向 Google Drive API 發送最小驗證請求以確認金鑰有效（預設 false）。',
          default: false,
        },
      },
    },
  },
  {
    name: 'gdrive_list_folder',
    description:
      '列出 Google 雲端硬碟指定資料夾內的檔案與子資料夾清單（支援網址自動擷取 ID、分頁與共用雲端硬碟）。若不傳入 folderId，則列出已共用給服務帳戶的根項目與共用雲端硬碟。',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: {
          type: 'string',
          description: 'Google 雲端硬碟資料夾 ID 或資料夾網址；留空則列出根項目與共用雲端硬碟。',
        },
        pageSize: {
          type: 'number',
          description: '單次取得的項目數量上限（1 至 100，預設 50）。',
          default: 50,
        },
        pageToken: {
          type: 'string',
          description: '分頁權杖，用於接續讀取下一頁結果。',
        },
        includeSharedDrives: {
          type: 'boolean',
          description: '查詢根目錄時是否一併列出已加入的共用雲端硬碟（預設 true）。',
          default: true,
        },
      },
    },
  },
  {
    name: 'gdrive_search',
    description:
      '在 Google 雲端硬碟共用範圍內搜尋檔案（預設為安全關鍵字搜尋，支援特殊字元跳脫與分頁；亦可指定 rawDriveQuery 使用原生查詢語法）。',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '搜尋關鍵字（例如 "v=2" 或 "O\'Reilly"）；若 rawDriveQuery 為 true 則為 Drive q 查詢語法。',
        },
        rawDriveQuery: {
          type: 'boolean',
          description: '是否將 query 視為 Google Drive 原生 q 查詢語法（預設 false，使用安全關鍵字模式）。',
          default: false,
        },
        folderId: {
          type: 'string',
          description: '可選：僅搜尋特定資料夾 ID 或網址下的直接子項目。',
        },
        mimeType: {
          type: 'string',
          description: '可選：限定搜尋特定 MIME 類型（例如 application/vnd.google-apps.document）。',
        },
        pageSize: {
          type: 'number',
          description: '單次傳回的最大檔案數量（1 至 100，預設 20）。',
          default: 20,
        },
        pageToken: {
          type: 'string',
          description: '分頁權杖，用於接續讀取下一頁搜尋結果。',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'gdrive_read_file',
    description:
      '讀取 Google 雲端硬碟檔案內容（支援網址、捷徑解析、分段續讀）。自動將 Google Docs 匯出為 Markdown（或純文字）、Sheets 匯出為 CSV（僅第一個工作表）、Slides 匯出為純文字，並阻擋二進位與超大型檔案。',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: {
          type: 'string',
          description: '要讀取的 Google 雲端硬碟檔案 ID 或網址。',
        },
        maxChars: {
          type: 'number',
          description: '單次返回內容的字元上限（100 至 200000，預設 50000）。',
          default: 50000,
        },
        offset: {
          type: 'number',
          description: '字元起始位移量，用於內容截斷後接續讀取（預設 0）。',
          default: 0,
        },
        docsFormat: {
          type: 'string',
          enum: ['markdown', 'plain'],
          description: 'Google Docs 匯出格式：markdown（預設）或 plain。',
          default: 'markdown',
        },
      },
      required: ['fileId'],
    },
  },
  {
    name: 'gdrive_get_file_info',
    description:
      '取得 Google 雲端硬碟特定檔案或資料夾的詳細後設資料（名稱、大小、類型、上層目錄、捷徑目標、建立/修改時間、網頁檢視連結等）。',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: {
          type: 'string',
          description: '檔案或資料夾 ID 或網址。',
        },
      },
      required: ['fileId'],
    },
  },
];

function formatReadFileOutput(result) {
  const headerLines = [
    `[Google Drive 檔案: ${result.name} (${result.mimeType})]`,
    `匯出格式: ${result.exportedAs} | 總字元數: ${result.totalChars} | 本次區間: ${result.offset}..${result.offset + result.returnedChars}`,
  ];
  if (result.webViewLink) {
    headerLines.push(`網頁連結: ${result.webViewLink}`);
  }
  if (result.notes?.length) {
    headerLines.push(`附註: ${result.notes.join(' ')}`);
  }

  let body = result.content;
  if (result.isTruncated) {
    const linkInfo = result.webViewLink ? ` 完整檢視：${result.webViewLink}` : '';
    body += `\n\n... [內容已截斷，共 ${result.totalChars} 字元；可使用 offset: ${result.nextOffset} 接續讀取。${linkInfo}]`;
  }

  return `${headerLines.join('\n')}\n\n${body}`;
}

export class GoogleDriveMcpHandler {
  constructor({
    driveClient = new DriveClient(),
    statusGetter = () => getSafeCredentialStatus({ pluginDir }),
    version = readPackageVersion(),
  } = {}) {
    this.driveClient = driveClient;
    this.statusGetter = statusGetter;
    this.version = version;
  }

  async callTool(name, args = {}) {
    if (name === 'gdrive_auth_status') {
      const status = this.statusGetter();
      if (args?.verifyConnection === true && status.configured && status.validFormat) {
        try {
          const connection = await this.driveClient.verifyConnection();
          return { ...status, connection };
        } catch (err) {
          return {
            ...status,
            connection: {
              ok: false,
              error: err?.message || String(err),
            },
          };
        }
      }
      return status;
    }

    if (name === 'gdrive_list_folder') {
      return this.driveClient.listFolder(args);
    }

    if (name === 'gdrive_search') {
      return this.driveClient.search(args);
    }

    if (name === 'gdrive_read_file') {
      return this.driveClient.readFile(args);
    }

    if (name === 'gdrive_get_file_info') {
      return this.driveClient.getFileInfo(args);
    }

    throw new Error(`未知的工具名稱: ${name}`);
  }

  async handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }

    const { id, method, params } = msg;
    const hasId = id !== undefined && id !== null;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    try {
      if (method === 'initialize') {
        return hasId
          ? {
              jsonrpc: '2.0',
              id,
              result: {
                protocolVersion: params?.protocolVersion || '2025-03-26',
                capabilities: { tools: {} },
                serverInfo: {
                  name: 'antigravity-google-drive',
                  version: this.version,
                },
              },
            }
          : null;
      }

      if (method === 'ping') {
        return hasId ? { jsonrpc: '2.0', id, result: {} } : null;
      }

      if (method === 'tools/list') {
        return hasId ? { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS } } : null;
      }

      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const known = TOOL_DEFINITIONS.some((t) => t.name === toolName);
        if (!known) {
          return hasId
            ? {
                jsonrpc: '2.0',
                id,
                error: { code: -32602, message: `Unknown tool: ${String(toolName || '')}` },
              }
            : null;
        }

        try {
          const data = await this.callTool(toolName, toolArgs);
          const text =
            toolName === 'gdrive_read_file' ? formatReadFileOutput(data) : JSON.stringify(data, null, 2);
          return hasId
            ? {
                jsonrpc: '2.0',
                id,
                result: {
                  content: [{ type: 'text', text }],
                },
              }
            : null;
        } catch (toolErr) {
          return hasId
            ? {
                jsonrpc: '2.0',
                id,
                result: {
                  isError: true,
                  content: [
                    {
                      type: 'text',
                      text: `[Google Drive 操作失敗] ${toolErr?.message || String(toolErr)}`,
                    },
                  ],
                },
              }
            : null;
        }
      }

      return hasId
        ? { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${String(method || '')}` } }
        : null;
    } catch (err) {
      return hasId
        ? { jsonrpc: '2.0', id, error: { code: -32603, message: err?.message || 'Internal error' } }
        : null;
    }
  }
}

/**
 * 啟動雙模 stdio JSON-RPC 2.0 伺服器（同時相容換行分隔與 Content-Length 封裝）。
 */
export function startMcpStdioServer(handler = new GoogleDriveMcpHandler()) {
  let buffer = Buffer.alloc(0);

  const writeResponse = (res, useContentLength) => {
    const json = JSON.stringify(res);
    if (useContentLength) {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  const dispatchParsed = (rawJson, useContentLength) => {
    const trimmed = rawJson.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, useContentLength);
      return;
    }
    void handler.handleMessage(parsed).then((res) => {
      if (res) writeResponse(res, useContentLength);
    });
  };

  const drainBuffer = () => {
    while (buffer.length > 0) {
      const preview = buffer.subarray(0, Math.min(buffer.length, 32)).toString('utf8');
      if (/^Content-Length:/i.test(preview)) {
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const headerStr = buffer.subarray(0, headerEnd).toString('utf8');
        const match = /Content-Length:\s*(\d+)/i.exec(headerStr);
        const contentLen = match ? Number(match[1]) : 0;
        const totalLen = headerEnd + 4 + contentLen;
        if (buffer.length < totalLen) return;
        const bodyStr = buffer.subarray(headerEnd + 4, totalLen).toString('utf8');
        buffer = buffer.subarray(totalLen);
        dispatchParsed(bodyStr, true);
      } else {
        const nlIdx = buffer.indexOf(0x0a);
        if (nlIdx === -1) return;
        const lineStr = buffer.subarray(0, nlIdx).toString('utf8');
        buffer = buffer.subarray(nlIdx + 1);
        dispatchParsed(lineStr, false);
      }
    }
  };

  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    drainBuffer();
  });
  process.stdin.on('end', () => process.exit(0));
}

if (isDirectExecution(import.meta.url)) {
  startMcpStdioServer();
}
