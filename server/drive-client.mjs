import crypto from 'node:crypto';
import { readAndValidateCredentials, resolveCredentials } from './credentials.mjs';

export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
export const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
export const MAX_RAW_DOWNLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';

const TEXT_MIME_EXACT = new Set([
  'application/json',
  'application/ld+json',
  'application/xml',
  'application/xhtml+xml',
  'application/javascript',
  'application/ecmascript',
  'application/typescript',
  'application/x-javascript',
  'application/x-yaml',
  'application/yaml',
  'application/toml',
  'application/sql',
  'application/csv',
  'application/x-sh',
  'application/x-shellscript',
  'application/markdown',
  'image/svg+xml',
]);

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.jsonl',
  '.yaml',
  '.yml',
  '.csv',
  '.tsv',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.kts',
  '.swift',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.rb',
  '.php',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.sql',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.log',
  '.svg',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.env.example',
]);

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

/**
 * 從 Google Drive / Docs / Sheets / Slides 網址或純 ID 字串中擷取檔案／資料夾 ID。
 */
export function extractDriveId(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return '';

  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const idParam = url.searchParams.get('id');
      if (idParam) return idParam.trim();

      const folderMatch = /\/folders\/([a-zA-Z0-9_-]+)/.exec(url.pathname);
      if (folderMatch) return folderMatch[1];

      const fileMatch = /\/d\/([a-zA-Z0-9_-]+)/.exec(url.pathname);
      if (fileMatch) return fileMatch[1];
    } catch {
      // Fallback to raw trimmed string below
    }
  }

  return raw;
}

/**
 * 跳脫 Google Drive q 查詢字串中的反斜線與單引號。
 */
export function escapeDriveQueryLiteral(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

/**
 * 依 MIME 類型與副檔名判斷是否為可安全讀取為純文字的檔案（拒絕 PDF、圖片、影片、Office 二進位檔等）。
 */
export function isTextReadableFile(mimeType, fileName = '') {
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
  if (mime.startsWith('text/')) return true;
  if (TEXT_MIME_EXACT.has(mime)) return true;
  if (mime.endsWith('+json') || mime.endsWith('+xml')) return true;

  const lowerName = String(fileName || '').toLowerCase();
  const baseName = lowerName.split('/').pop() || '';
  if (baseName === 'readme' || baseName === 'license' || baseName === 'makefile' || baseName === 'dockerfile') {
    return true;
  }

  for (const ext of TEXT_EXTENSIONS) {
    if (lowerName.endsWith(ext)) {
      return true;
    }
  }

  return false;
}

function parseGoogleErrorPayload(bodyText) {
  try {
    const parsed = JSON.parse(bodyText);
    const err = parsed?.error;
    if (typeof err === 'string') {
      return {
        reason: err,
        message: parsed.error_description || err,
      };
    }
    const firstDetail = Array.isArray(err?.errors) ? err.errors[0] : null;
    return {
      reason: firstDetail?.reason || err?.status || '',
      message: err?.message || bodyText,
    };
  } catch {
    return { reason: '', message: bodyText };
  }
}

/**
 * 將 Google Drive / OAuth HTTP 錯誤轉換為具備排查指引的繁體中文訊息。
 */
export function formatDriveApiError(status, bodyText, context = {}) {
  const { reason, message } = parseGoogleErrorPayload(String(bodyText || ''));
  const clientEmail = context.clientEmail || '<服務帳戶電子郵件>';
  const projectId = context.projectId || '<PROJECT_ID>';
  const webViewLink = context.webViewLink;

  if (status === 401 || reason === 'invalid_grant' || /invalid_grant/i.test(message)) {
    return `服務帳戶金鑰驗證失效或已被撤銷（HTTP ${status || 401}）：請確認系統時間正確，或重新為 ${clientEmail} 產生／匯入金鑰。原始訊息：${message}`;
  }

  if (reason === 'accessNotConfigured' || /has not been used in project|is disabled/i.test(message)) {
    return `專案尚未啟用 Google Drive API（HTTP 403）：請執行 \`gcloud services enable drive.googleapis.com --project=${projectId} --quiet\` 後再試。原始訊息：${message}`;
  }

  if (reason === 'exportSizeLimitExceeded' || /export.*size.*limit/i.test(message)) {
    const linkSuffix = webViewLink ? ` 請改由瀏覽器開啟：${webViewLink}` : '';
    return `Google 原生文件匯出大小超過 10 MB 限制（HTTP 403）。${linkSuffix}`;
  }

  if (status === 403) {
    return `存取權限不足（HTTP 403）：請確認目標資料夾或共用雲端硬碟已共用給 ${clientEmail}（至少為「檢視者」權限）。原始訊息：${message}`;
  }

  if (status === 404) {
    return `找不到指定的檔案或資料夾（HTTP 404）：可能是 ID 有誤，或該項目尚未共用給服務帳戶 ${clientEmail}。原始訊息：${message}`;
  }

  return `Google Drive API 請求失敗（HTTP ${status}）：${message || '未知錯誤'}`;
}

/**
 * 使用 Node.js 內建 node:crypto 簽署服務帳戶 RS256 JWT。
 */
export function createServiceAccountJwt(
  cred,
  { scope = DRIVE_READONLY_SCOPE, nowSec = Math.floor(Date.now() / 1000) } = {}
) {
  const tokenUri = cred.token_uri || DEFAULT_TOKEN_URI;
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: cred.client_email,
    scope,
    aud: tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(cred.private_key);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

function clampInt(value, defaultValue, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return defaultValue;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export class DriveClient {
  constructor({
    credentialResolver = () => resolveCredentials(),
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
  } = {}) {
    this.credentialResolver = credentialResolver;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this._cachedToken = null;
  }

  _loadActiveCredentials() {
    const resolved = this.credentialResolver();
    if (!resolved.found || !resolved.path) {
      const blockedNote =
        resolved.accessBlockedPaths?.length > 0
          ? `（偵測到系統或沙盒阻擋存取：${resolved.accessBlockedPaths.map((p) => p.path).join(', ')}）`
          : '';
      throw new Error(
        `找不到服務帳戶金鑰檔案${blockedNote}。請先透過 /antigravity-google-drive:agy-google-drive 完成設定，或將金鑰放置於 ${resolved.recommendedPath} 或設定 GDRIVE_CREDENTIALS_PATH 環境變數。`
      );
    }

    const loaded = readAndValidateCredentials(resolved.path);
    if (!loaded.valid || !loaded.raw) {
      throw new Error(`服務帳戶金鑰格式無效 (${resolved.path})：${loaded.errors.join('；')}`);
    }

    return {
      path: resolved.path,
      source: resolved.source,
      mtimeMs: loaded.mtimeMs,
      raw: loaded.raw,
      safeSummary: loaded.safeSummary,
    };
  }

  async getAccessToken() {
    const credInfo = this._loadActiveCredentials();
    const nowSec = Math.floor(this.now() / 1000);

    if (
      this._cachedToken &&
      this._cachedToken.credPath === credInfo.path &&
      this._cachedToken.mtimeMs === credInfo.mtimeMs &&
      this._cachedToken.expiresAtSec - nowSec > 60
    ) {
      return {
        accessToken: this._cachedToken.accessToken,
        clientEmail: credInfo.safeSummary.clientEmail,
        projectId: credInfo.safeSummary.projectId,
      };
    }

    const assertion = createServiceAccountJwt(credInfo.raw, { nowSec });
    const tokenUri = credInfo.safeSummary.tokenUri || DEFAULT_TOKEN_URI;
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });

    const response = await this.fetchImpl(tokenUri, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const responseText = await response.text();
    if (!response.ok) {
      throw new Error(
        formatDriveApiError(response.status, responseText, {
          clientEmail: credInfo.safeSummary.clientEmail,
          projectId: credInfo.safeSummary.projectId,
        })
      );
    }

    let tokenData;
    try {
      tokenData = JSON.parse(responseText);
    } catch {
      throw new Error('Google OAuth 權杖回應不是有效的 JSON 格式。');
    }

    if (!tokenData?.access_token) {
      throw new Error('Google OAuth 回應缺少 access_token。');
    }

    const expiresIn = Number(tokenData.expires_in) || 3600;
    this._cachedToken = {
      credPath: credInfo.path,
      mtimeMs: credInfo.mtimeMs,
      accessToken: tokenData.access_token,
      expiresAtSec: nowSec + expiresIn,
    };

    return {
      accessToken: tokenData.access_token,
      clientEmail: credInfo.safeSummary.clientEmail,
      projectId: credInfo.safeSummary.projectId,
    };
  }

  async _driveFetch(apiPath, { queryParams = {}, responseType = 'json', context = {} } = {}) {
    const auth = await this.getAccessToken();
    const url = new URL(`${DRIVE_API_BASE}${apiPath}`);
    for (const [key, val] of Object.entries(queryParams)) {
      if (val !== undefined && val !== null && val !== '') {
        url.searchParams.set(key, String(val));
      }
    }

    const response = await this.fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
      },
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        formatDriveApiError(response.status, text, {
          clientEmail: auth.clientEmail,
          projectId: auth.projectId,
          ...context,
        })
      );
    }

    if (responseType === 'text') {
      return text;
    }

    try {
      return JSON.parse(text);
    } catch {
      throw new Error('Google Drive API 回傳非預期格式（無法解析 JSON）。');
    }
  }

  async verifyConnection() {
    const auth = await this.getAccessToken();
    const data = await this._driveFetch('/files', {
      queryParams: {
        q: 'trashed = false',
        pageSize: 1,
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        fields: 'files(id,name)',
      },
    });
    return {
      ok: true,
      clientEmail: auth.clientEmail,
      projectId: auth.projectId,
      visibleSampleCount: Array.isArray(data?.files) ? data.files.length : 0,
    };
  }

  async listFolder({
    folderId,
    pageSize = 50,
    pageToken,
    includeSharedDrives = true,
  } = {}) {
    const normalizedFolderId = extractDriveId(folderId);
    const clampedPageSize = clampInt(pageSize, 50, 1, 100);

    let q = 'trashed = false';
    if (normalizedFolderId) {
      const escId = escapeDriveQueryLiteral(normalizedFolderId);
      q += ` and '${escId}' in parents`;
    } else {
      q += ` and ('root' in parents or sharedWithMe = true)`;
    }

    const data = await this._driveFetch('/files', {
      queryParams: {
        q,
        pageSize: clampedPageSize,
        pageToken: pageToken ? String(pageToken).trim() : undefined,
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        orderBy: 'folder,name',
        fields:
          'nextPageToken, files(id, name, mimeType, size, modifiedTime, webViewLink, parents, shortcutDetails)',
      },
    });

    const files = Array.isArray(data?.files) ? data.files : [];
    const items = files.map((f) => ({
      id: f.id,
      name: f.name,
      type: f.mimeType === 'application/vnd.google-apps.folder' ? '資料夾 (Folder)' : f.mimeType,
      mimeType: f.mimeType,
      sizeBytes: f.size || 'N/A',
      modifiedTime: f.modifiedTime || null,
      link: f.webViewLink || null,
      shortcutDetails: f.shortcutDetails || null,
    }));

    let sharedDrives = [];
    if (!normalizedFolderId && !pageToken && includeSharedDrives !== false) {
      try {
        const drivesRes = await this._driveFetch('/drives', {
          queryParams: {
            pageSize: 50,
            fields: 'drives(id, name)',
          },
        });
        sharedDrives = Array.isArray(drivesRes?.drives) ? drivesRes.drives : [];
      } catch {
        sharedDrives = [];
      }
    }

    return {
      currentFolderId: normalizedFolderId || 'shared-root',
      itemCount: items.length,
      nextPageToken: data?.nextPageToken || null,
      items,
      sharedDrives,
    };
  }

  async search({
    query,
    rawDriveQuery = false,
    folderId,
    mimeType,
    pageSize = 20,
    pageToken,
  } = {}) {
    const rawQuery = String(query ?? '').trim();
    if (!rawQuery) {
      throw new Error('搜尋參數 query 不可為空白。');
    }

    const clampedPageSize = clampInt(pageSize, 20, 1, 100);
    let q = 'trashed = false';

    if (rawDriveQuery === true) {
      q += ` and (${rawQuery})`;
    } else {
      const escaped = escapeDriveQueryLiteral(rawQuery);
      q += ` and (name contains '${escaped}' or fullText contains '${escaped}')`;
    }

    const normalizedFolderId = extractDriveId(folderId);
    if (normalizedFolderId) {
      q += ` and '${escapeDriveQueryLiteral(normalizedFolderId)}' in parents`;
    }

    if (mimeType && String(mimeType).trim()) {
      q += ` and mimeType = '${escapeDriveQueryLiteral(String(mimeType).trim())}'`;
    }

    const data = await this._driveFetch('/files', {
      queryParams: {
        q,
        pageSize: clampedPageSize,
        pageToken: pageToken ? String(pageToken).trim() : undefined,
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        fields:
          'nextPageToken, files(id, name, mimeType, size, modifiedTime, webViewLink, parents, shortcutDetails)',
      },
    });

    const files = Array.isArray(data?.files) ? data.files : [];
    return {
      query: rawQuery,
      rawDriveQuery: Boolean(rawDriveQuery),
      matchCount: files.length,
      nextPageToken: data?.nextPageToken || null,
      files: files.map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        sizeBytes: f.size || 'N/A',
        modifiedTime: f.modifiedTime || null,
        link: f.webViewLink || null,
        shortcutDetails: f.shortcutDetails || null,
      })),
    };
  }

  async readFile({
    fileId,
    maxChars = 50000,
    offset = 0,
    docsFormat = 'markdown',
  } = {}) {
    const initialId = extractDriveId(fileId);
    if (!initialId) {
      throw new Error('檔案參數 fileId 不可為空白。');
    }

    const clampedMaxChars = clampInt(maxChars, 50000, 100, 200000);
    const safeOffset = Math.max(0, Math.trunc(Number(offset) || 0));
    const requestedDocsFormat = docsFormat === 'plain' ? 'plain' : 'markdown';

    let meta = await this._driveFetch(`/files/${encodeURIComponent(initialId)}`, {
      queryParams: {
        supportsAllDrives: 'true',
        fields: 'id, name, mimeType, size, modifiedTime, webViewLink, shortcutDetails',
      },
    });

    if (meta.mimeType === 'application/vnd.google-apps.shortcut' && meta.shortcutDetails?.targetId) {
      meta = await this._driveFetch(`/files/${encodeURIComponent(meta.shortcutDetails.targetId)}`, {
        queryParams: {
          supportsAllDrives: 'true',
          fields: 'id, name, mimeType, size, modifiedTime, webViewLink, shortcutDetails',
        },
      });
    }

    const targetId = meta.id;
    const fileName = meta.name || targetId;
    const mimeType = meta.mimeType || 'application/octet-stream';
    const webViewLink = meta.webViewLink || null;

    if (mimeType === 'application/vnd.google-apps.folder') {
      throw new Error(
        `目標「${fileName}」是資料夾而非檔案；請改用 gdrive_list_folder (folderId: "${targetId}") 瀏覽內容。${webViewLink ? ` 網頁連結：${webViewLink}` : ''}`
      );
    }

    let textContent = '';
    const notes = [];
    let actualExportMime = mimeType;

    if (mimeType === 'application/vnd.google-apps.document') {
      if (requestedDocsFormat === 'plain') {
        actualExportMime = 'text/plain';
        textContent = await this._driveFetch(`/files/${encodeURIComponent(targetId)}/export`, {
          queryParams: { mimeType: 'text/plain' },
          responseType: 'text',
          context: { webViewLink },
        });
      } else {
        try {
          actualExportMime = 'text/markdown';
          textContent = await this._driveFetch(`/files/${encodeURIComponent(targetId)}/export`, {
            queryParams: { mimeType: 'text/markdown' },
            responseType: 'text',
            context: { webViewLink },
          });
        } catch (err) {
          if (/HTTP 400/i.test(err.message)) {
            actualExportMime = 'text/plain';
            notes.push('無法以 text/markdown 匯出，已自動改用 text/plain 匯出。');
            textContent = await this._driveFetch(`/files/${encodeURIComponent(targetId)}/export`, {
              queryParams: { mimeType: 'text/plain' },
              responseType: 'text',
              context: { webViewLink },
            });
          } else {
            throw err;
          }
        }
      }
    } else if (mimeType === 'application/vnd.google-apps.spreadsheet') {
      actualExportMime = 'text/csv';
      notes.push('注意：Google 試算表 CSV 匯出僅包含第一個工作表。');
      textContent = await this._driveFetch(`/files/${encodeURIComponent(targetId)}/export`, {
        queryParams: { mimeType: 'text/csv' },
        responseType: 'text',
        context: { webViewLink },
      });
    } else if (mimeType === 'application/vnd.google-apps.presentation') {
      actualExportMime = 'text/plain';
      textContent = await this._driveFetch(`/files/${encodeURIComponent(targetId)}/export`, {
        queryParams: { mimeType: 'text/plain' },
        responseType: 'text',
        context: { webViewLink },
      });
    } else if (mimeType.startsWith('application/vnd.google-apps.')) {
      throw new Error(
        `不支援直接讀取此 Google 原生檔案類型（${fileName}，類型：${mimeType}）。${webViewLink ? `請使用網頁連結檢視：${webViewLink}` : ''}`
      );
    } else {
      if (!isTextReadableFile(mimeType, fileName)) {
        throw new Error(
          `檔案「${fileName}」為二進位或非純文字格式（${mimeType}，大小：${meta.size || '未知'} bytes），為避免亂碼與記憶體浪費已略過下載。${webViewLink ? `請使用網頁連結檢視：${webViewLink}` : ''}`
        );
      }

      const sizeNum = Number(meta.size);
      if (Number.isFinite(sizeNum) && sizeNum > MAX_RAW_DOWNLOAD_BYTES) {
        throw new Error(
          `檔案「${fileName}」大小為 ${sizeNum} bytes，超過單次直接讀取上限（${MAX_RAW_DOWNLOAD_BYTES} bytes）。${webViewLink ? `請使用網頁連結檢視：${webViewLink}` : ''}`
        );
      }

      textContent = await this._driveFetch(`/files/${encodeURIComponent(targetId)}`, {
        queryParams: {
          alt: 'media',
          supportsAllDrives: 'true',
        },
        responseType: 'text',
        context: { webViewLink },
      });
    }

    const totalChars = textContent.length;
    const sliced = textContent.slice(safeOffset, safeOffset + clampedMaxChars);
    const endOffset = safeOffset + sliced.length;
    const isTruncated = endOffset < totalChars;

    return {
      fileId: targetId,
      name: fileName,
      mimeType,
      exportedAs: actualExportMime,
      webViewLink,
      totalChars,
      offset: safeOffset,
      returnedChars: sliced.length,
      isTruncated,
      nextOffset: isTruncated ? endOffset : null,
      notes,
      content: sliced,
    };
  }

  async getFileInfo({ fileId } = {}) {
    const normalizedId = extractDriveId(fileId);
    if (!normalizedId) {
      throw new Error('檔案參數 fileId 不可為空白。');
    }

    return this._driveFetch(`/files/${encodeURIComponent(normalizedId)}`, {
      queryParams: {
        supportsAllDrives: 'true',
        fields:
          'id, name, mimeType, size, createdTime, modifiedTime, webViewLink, webContentLink, description, owners, parents, shortcutDetails',
      },
    });
  }
}
