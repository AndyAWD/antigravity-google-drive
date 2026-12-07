#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function isDirectExecution(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl)) ||
      pathToFileURL(process.argv[1]).href === metaUrl;
  }
}

const CREDENTIAL_FILE_PATTERN =
  /(^|[\\/\s"'`=])(credentials\.json|gdrive-service-account\.json)(?=($|[\s"'`;&|]))/i;

const SAFE_MAINTENANCE_PATTERN =
  /^\s*(gcloud\s+iam\s+service-accounts\s+keys\s+create\b|node\s+[^;&|`$\n]*scripts[\\/](import-credentials|preflight)\.mjs\b|chmod\s+600\b|mkdir\b|(?:ls\s+-l|stat)\b)/i;

const DANGEROUS_READ_COMMAND_PATTERN =
  /\b(cat|head|tail|less|more|nl|bat|sed|awk|grep|rg|ag|jq|yq|type|get-content|gc|base64|xxd|hexdump|od|strings|pbcopy|xclip|xsel|curl|wget|scp|rsync)\b|\b(node|python|python3|ruby|perl|php)\b/i;

const DENY_REASON =
  '禁止直接讀取或輸出服務帳戶金鑰檔案以避免私密金鑰（private_key）外洩；請改用 gdrive_auth_status 工具或 node ./scripts/preflight.mjs 查詢狀態與服務帳戶電子郵件。';

/**
 * 評估 PreToolUse Hook 負載，阻擋任何直接讀取或輸出服務帳戶金鑰內容的工具呼叫。
 */
export function evaluateToolCall(payload) {
  const toolName = String(payload?.toolCall?.name || '').trim();
  const args = payload?.toolCall?.args || {};

  if (toolName === 'read_file' || toolName === 'view_file') {
    const targetPath = String(args.Path || args.path || args.TargetFile || args.file_path || '');
    if (CREDENTIAL_FILE_PATTERN.test(targetPath)) {
      return {
        decision: 'deny',
        reason: DENY_REASON,
      };
    }
    return { decision: 'allow' };
  }

  if (toolName === 'run_command') {
    const cmdLine = String(args.CommandLine || args.command || '');
    if (!CREDENTIAL_FILE_PATTERN.test(cmdLine)) {
      return { decision: 'allow' };
    }

    const hasShellChaining = /[|;&`\n]|\$\(/.test(cmdLine);
    if (!hasShellChaining && SAFE_MAINTENANCE_PATTERN.test(cmdLine)) {
      return { decision: 'allow' };
    }

    if (DANGEROUS_READ_COMMAND_PATTERN.test(cmdLine)) {
      return {
        decision: 'deny',
        reason: DENY_REASON,
      };
    }

    return {
      decision: 'deny',
      reason: DENY_REASON,
    };
  }

  return { decision: 'allow' };
}

if (isDirectExecution(import.meta.url)) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    raw += chunk;
  });
  process.stdin.on('end', () => {
    try {
      const payload = raw.trim() ? JSON.parse(raw) : {};
      const decision = evaluateToolCall(payload);
      process.stdout.write(`${JSON.stringify(decision)}\n`);
    } catch {
      process.stdout.write(`${JSON.stringify({ decision: 'allow' })}\n`);
    }
  });
}
