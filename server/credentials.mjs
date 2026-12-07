import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_PLUGIN_DIR = path.resolve(__dirname, '..');

/**
 * 取得跨平台標準使用者設定目錄下的服務帳戶金鑰路徑（獨立於外掛套件目錄）。
 */
export function getStandardCredentialsPath({
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
} = {}) {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homedir, 'AppData', 'Roaming');
    return path.join(appData, 'antigravity-google-drive', 'credentials.json');
  }
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(homedir, '.config');
  return path.join(xdgConfig, 'antigravity-google-drive', 'credentials.json');
}

/**
 * 依優先順序列出所有支援的服務帳戶金鑰候選路徑。
 */
export function getCandidateCredentialPaths({
  pluginDir = DEFAULT_PLUGIN_DIR,
  env = process.env,
  homedir = os.homedir(),
  platform = process.platform,
} = {}) {
  const candidates = [];

  if (env.GDRIVE_CREDENTIALS_PATH && String(env.GDRIVE_CREDENTIALS_PATH).trim()) {
    candidates.push({
      source: 'env',
      path: path.resolve(String(env.GDRIVE_CREDENTIALS_PATH).trim()),
    });
  }

  candidates.push({
    source: 'standard_config',
    path: getStandardCredentialsPath({ platform, env, homedir }),
  });

  if (env.PLUGIN_DATA && String(env.PLUGIN_DATA).trim()) {
    candidates.push({
      source: 'plugin_data',
      path: path.join(String(env.PLUGIN_DATA).trim(), 'credentials.json'),
    });
  }

  candidates.push({
    source: 'legacy_gemini',
    path: path.join(homedir, '.gemini', 'gdrive-service-account.json'),
  });

  candidates.push({
    source: 'legacy_plugin_root',
    path: path.join(pluginDir, 'credentials.json'),
  });

  return candidates;
}

/**
 * 逐一檢查候選金鑰路徑是否存在且可讀取，並區分檔案不存在與權限／沙盒阻擋。
 */
export function resolveCredentials(options = {}) {
  const candidates = getCandidateCredentialPaths(options);
  const recommendedPath = getStandardCredentialsPath(options);
  const accessBlockedPaths = [];
  const warnings = [];

  for (const item of candidates) {
    try {
      const stat = fs.statSync(item.path);
      if (!stat.isFile()) {
        continue;
      }
      fs.accessSync(item.path, fs.constants.R_OK);
      if (item.source === 'legacy_plugin_root') {
        warnings.push(
          `目前金鑰位於外掛目錄 (${item.path})，外掛更新或重裝時可能會被覆蓋；建議使用 scripts/import-credentials.mjs 移至標準持久化路徑 (${recommendedPath})。`
        );
      }
      return {
        found: true,
        source: item.source,
        path: item.path,
        recommendedPath,
        accessBlockedPaths,
        warnings,
      };
    } catch (err) {
      const code = err?.code;
      if (code === 'EACCES' || code === 'EPERM') {
        accessBlockedPaths.push({
          source: item.source,
          path: item.path,
          code,
          message: err.message,
        });
      }
    }
  }

  return {
    found: false,
    source: null,
    path: null,
    recommendedPath,
    accessBlockedPaths,
    warnings,
  };
}

/**
 * 驗證服務帳戶 JSON 物件格式，並回傳不含任何私密金鑰的安全摘要。
 */
export function validateServiceAccountObject(obj) {
  const errors = [];

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return {
      valid: false,
      errors: ['金鑰內容必須為 JSON 物件格式。'],
      safeSummary: null,
    };
  }

  if (obj.type !== 'service_account') {
    errors.push(
      `金鑰類型錯誤：預期 type 為 "service_account"，實際為 ${JSON.stringify(obj.type ?? null)}（請確認下載的是服務帳戶金鑰而非 OAuth 用戶端憑證）。`
    );
  }

  if (typeof obj.client_email !== 'string' || !obj.client_email.includes('@')) {
    errors.push('缺少有效的 client_email 欄位。');
  }

  if (typeof obj.project_id !== 'string' || !obj.project_id.trim()) {
    errors.push('缺少有效的 project_id 欄位。');
  }

  if (typeof obj.private_key !== 'string' || !obj.private_key.includes('PRIVATE KEY')) {
    errors.push('缺少有效的 private_key 欄位。');
  }

  const safeSummary = {
    clientEmail: typeof obj.client_email === 'string' ? obj.client_email.trim() : null,
    projectId: typeof obj.project_id === 'string' ? obj.project_id.trim() : null,
    tokenUri:
      typeof obj.token_uri === 'string' && obj.token_uri.trim()
        ? obj.token_uri.trim()
        : 'https://oauth2.googleapis.com/token',
  };

  return {
    valid: errors.length === 0,
    errors,
    safeSummary,
  };
}

/**
 * 讀取並驗證指定路徑的金鑰檔案；呼叫端須確保絕不將 raw 內容輸出給模型或終端機。
 */
export function readAndValidateCredentials(filePath) {
  try {
    const stat = fs.statSync(filePath);
    const rawText = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(rawText);
    const checked = validateServiceAccountObject(parsed);
    return {
      valid: checked.valid,
      errors: checked.errors,
      safeSummary: checked.safeSummary,
      raw: checked.valid ? parsed : null,
      mtimeMs: stat.mtimeMs,
    };
  } catch (err) {
    return {
      valid: false,
      errors: [`讀取或解析金鑰 JSON 失敗：${err?.message || String(err)}`],
      safeSummary: null,
      raw: null,
      mtimeMs: null,
    };
  }
}

/**
 * 取得可安全回傳給代理與使用者的金鑰狀態資訊（絕不包含 private_key 或 private_key_id）。
 */
export function getSafeCredentialStatus(options = {}) {
  const pluginDir = options.pluginDir || DEFAULT_PLUGIN_DIR;
  const serverEntryPath = path.join(pluginDir, 'server', 'index.mjs');
  const resolved = resolveCredentials({ ...options, pluginDir });

  if (!resolved.found || !resolved.path) {
    return {
      configured: false,
      validFormat: false,
      source: null,
      credentialPath: null,
      recommendedPath: resolved.recommendedPath,
      serverEntryPath,
      clientEmail: null,
      projectId: null,
      errors:
        resolved.accessBlockedPaths.length > 0
          ? ['部分候選金鑰路徑因系統權限或沙盒限制無法讀取。']
          : ['尚未找到服務帳戶金鑰檔案（credentials.json）。'],
      warnings: resolved.warnings,
      accessBlockedPaths: resolved.accessBlockedPaths,
    };
  }

  const check = readAndValidateCredentials(resolved.path);
  return {
    configured: true,
    validFormat: check.valid,
    source: resolved.source,
    credentialPath: resolved.path,
    recommendedPath: resolved.recommendedPath,
    serverEntryPath,
    clientEmail: check.safeSummary?.clientEmail || null,
    projectId: check.safeSummary?.projectId || null,
    errors: check.errors,
    warnings: resolved.warnings,
    accessBlockedPaths: resolved.accessBlockedPaths,
  };
}
