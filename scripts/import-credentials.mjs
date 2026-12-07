#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  getStandardCredentialsPath,
  readAndValidateCredentials,
} from '../server/credentials.mjs';

function isDirectExecution(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl)) ||
      pathToFileURL(process.argv[1]).href === metaUrl;
  }
}

/**
 * 正規化使用者輸入或拖曳至終端機的檔案路徑（移除外圍引號、還原跳脫空白、展開 ~）。
 */
export function normalizeUserPath(input, homedir = os.homedir()) {
  let cleaned = String(input ?? '').trim();
  if (!cleaned) return '';

  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  // Unescape POSIX drag-and-drop escaped spaces/parens
  cleaned = cleaned.replace(/\\([ ()'"])/g, '$1');

  if (cleaned === '~') {
    cleaned = homedir;
  } else if (cleaned.startsWith('~/') || cleaned.startsWith('~\\')) {
    cleaned = path.join(homedir, cleaned.slice(2));
  }

  return path.resolve(cleaned);
}

/**
 * 驗證來源服務帳戶金鑰檔案並安全移至（或複製至）標準持久化位置，僅回傳不含機密的中繼資料。
 */
export function importCredentialsFile(
  sourceInput,
  {
    copy = false,
    targetPath,
    platform = process.platform,
    env = process.env,
    homedir = os.homedir(),
  } = {}
) {
  const sourcePath = normalizeUserPath(sourceInput, homedir);
  if (!sourcePath) {
    throw new Error('請提供有效的 credentials.json 檔案路徑。');
  }

  let sourceStat;
  try {
    sourceStat = fs.statSync(sourcePath);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw new Error(`找不到指定的金鑰檔案：${sourcePath}`);
    }
    throw new Error(`無法存取指定的金鑰檔案 (${sourcePath})：${err?.message || String(err)}`);
  }

  if (!sourceStat.isFile()) {
    throw new Error(`指定路徑不是一般檔案：${sourcePath}`);
  }

  const check = readAndValidateCredentials(sourcePath);
  if (!check.valid || !check.safeSummary) {
    throw new Error(`金鑰格式驗證失敗：${check.errors.join('；')}`);
  }

  const resolvedTarget = targetPath
    ? normalizeUserPath(targetPath, homedir)
    : getStandardCredentialsPath({ platform, env, homedir });

  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true, mode: 0o700 });

  let sameFile = false;
  if (fs.existsSync(resolvedTarget)) {
    try {
      sameFile = fs.realpathSync(sourcePath) === fs.realpathSync(resolvedTarget);
    } catch {
      sameFile = path.resolve(sourcePath) === path.resolve(resolvedTarget);
    }
  }

  let action = 'unchanged';
  if (!sameFile) {
    const tmpTarget = `${resolvedTarget}.tmp-${process.pid}-${Date.now()}`;
    if (copy) {
      fs.copyFileSync(sourcePath, tmpTarget);
      if (platform !== 'win32') {
        fs.chmodSync(tmpTarget, 0o600);
      }
      fs.renameSync(tmpTarget, resolvedTarget);
      action = 'copied';
    } else {
      try {
        fs.renameSync(sourcePath, resolvedTarget);
      } catch (err) {
        if (err?.code === 'EXDEV') {
          fs.copyFileSync(sourcePath, tmpTarget);
          if (platform !== 'win32') {
            fs.chmodSync(tmpTarget, 0o600);
          }
          fs.renameSync(tmpTarget, resolvedTarget);
          fs.unlinkSync(sourcePath);
        } else {
          throw err;
        }
      }
      action = 'moved';
    }
  }

  if (platform !== 'win32') {
    fs.chmodSync(resolvedTarget, 0o600);
  }

  return {
    ok: true,
    action,
    sourcePath,
    targetPath: resolvedTarget,
    clientEmail: check.safeSummary.clientEmail,
    projectId: check.safeSummary.projectId,
  };
}

function parseCliArgs(argv) {
  let source = null;
  let copy = false;
  let targetPath = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--copy') {
      copy = true;
    } else if (arg === '--target' && i + 1 < argv.length) {
      targetPath = argv[i + 1];
      i += 1;
    } else if (!source && !arg.startsWith('--')) {
      source = arg;
    }
  }

  return { source, copy, targetPath };
}

if (isDirectExecution(import.meta.url)) {
  const { source, copy, targetPath } = parseCliArgs(process.argv.slice(2));
  try {
    const result = importCredentialsFile(source, { copy, targetPath });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: err?.message || String(err) })}\n`);
    process.exit(1);
  }
}
