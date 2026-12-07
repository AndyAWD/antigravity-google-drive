#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_PLUGIN_DIR, getSafeCredentialStatus } from '../server/credentials.mjs';

function isDirectExecution(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl)) ||
      pathToFileURL(process.argv[1]).href === metaUrl;
  }
}

function tryExec(bin, args, timeout = 5000) {
  try {
    const stdout = execFileSync(bin, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    });
    return { ok: true, stdout: stdout.trim(), stderr: '' };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout || '').trim(),
      stderr: String(err?.stderr || err?.message || '').trim(),
      code: err?.code,
    };
  }
}

function detectGcloudBinary(platform, homedir) {
  const direct = tryExec('gcloud', ['--version']);
  if (direct.ok) {
    const firstLine = direct.stdout.split(/\r?\n/)[0] || '';
    return { installed: true, bin: 'gcloud', versionLine: firstLine };
  }

  const fallbackPaths = [];
  if (platform === 'darwin') {
    fallbackPaths.push(
      '/opt/homebrew/bin/gcloud',
      '/usr/local/bin/gcloud',
      '/opt/homebrew/share/google-cloud-sdk/bin/gcloud',
      path.join(homedir, 'google-cloud-sdk', 'bin', 'gcloud')
    );
  } else if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Local');
    fallbackPaths.push(
      path.join(localAppData, 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin', 'gcloud.cmd'),
      'C:\\Program Files (x86)\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd',
      'C:\\Program Files\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.cmd'
    );
  } else {
    fallbackPaths.push(
      '/usr/bin/gcloud',
      '/usr/local/bin/gcloud',
      '/snap/bin/gcloud',
      path.join(homedir, 'google-cloud-sdk', 'bin', 'gcloud')
    );
  }

  for (const candidate of fallbackPaths) {
    if (!fs.existsSync(candidate)) continue;
    const probe = tryExec(candidate, ['--version']);
    if (probe.ok) {
      return {
        installed: true,
        bin: candidate,
        versionLine: probe.stdout.split(/\r?\n/)[0] || '',
      };
    }
  }

  return { installed: false, bin: null, versionLine: null };
}

export function runPreflight({
  pluginDir = DEFAULT_PLUGIN_DIR,
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
} = {}) {
  const credentials = getSafeCredentialStatus({ pluginDir, platform, env, homedir });
  const gcloudProbe = detectGcloudBinary(platform, homedir);

  let gcloudActiveAccount = null;
  let gcloudConfigBlocked = false;
  let gcloudAuthError = null;

  if (gcloudProbe.installed && gcloudProbe.bin) {
    const authRes = tryExec(gcloudProbe.bin, [
      'auth',
      'list',
      '--filter=status:ACTIVE',
      '--format=value(account)',
      '--quiet',
    ]);

    if (authRes.ok) {
      gcloudActiveAccount = authRes.stdout.split(/\r?\n/).find(Boolean) || null;
    } else {
      const combined = `${authRes.stderr}\n${authRes.stdout}`;
      if (/operation not permitted|permissionerror|permission denied|sandbox/i.test(combined)) {
        gcloudConfigBlocked = true;
      }
      gcloudAuthError = combined.trim() || '無法查詢 gcloud 登入狀態。';
    }
  }

  const packageManagers = {};
  if (platform === 'darwin') {
    packageManagers.brew = tryExec('brew', ['--version']).ok;
  } else if (platform === 'win32') {
    packageManagers.winget = tryExec('winget', ['--version']).ok;
  }

  return {
    platform,
    nodeVersion: process.version,
    pluginDir,
    serverEntryPath: credentials.serverEntryPath,
    recommendedCredentialsPath: credentials.recommendedPath,
    credentials,
    gcloud: {
      installed: gcloudProbe.installed,
      bin: gcloudProbe.bin,
      versionLine: gcloudProbe.versionLine,
      activeAccount: gcloudActiveAccount,
      configAccessBlocked: gcloudConfigBlocked,
      authError: gcloudAuthError,
    },
    packageManagers,
  };
}

if (isDirectExecution(import.meta.url)) {
  const result = runPreflight();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
