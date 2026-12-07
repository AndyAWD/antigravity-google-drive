import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { evaluateToolCall } from '../scripts/guard-credentials.mjs';
import { importCredentialsFile, normalizeUserPath } from '../scripts/import-credentials.mjs';
import { runPreflight } from '../scripts/preflight.mjs';

describe('import-credentials, preflight, and guard-credentials', () => {
  let tmpRoot;
  let privateKeyPem;

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gdrive-scripts-'));
    const pair = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    privateKeyPem = pair.privateKey;
  });

  after(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('normalizes quoted and escaped user paths', () => {
    assert.equal(
      normalizeUserPath("'/tmp/my\\ folder/credentials.json'", '/Users/tester'),
      path.resolve('/tmp/my folder/credentials.json')
    );
    assert.equal(
      normalizeUserPath('"~/Downloads/credentials.json"', '/Users/tester'),
      path.resolve('/Users/tester/Downloads/credentials.json')
    );
  });

  it('imports and moves valid service account credentials with 0600 permissions and zero secret leak', () => {
    const srcDir = path.join(tmpRoot, 'downloads with space');
    const targetConfigHome = path.join(tmpRoot, 'xdg-config');
    fs.mkdirSync(srcDir, { recursive: true });
    const srcFile = path.join(srcDir, 'my-key.json');

    fs.writeFileSync(
      srcFile,
      JSON.stringify({
        type: 'service_account',
        project_id: 'proj-abc',
        private_key_id: 'kid-1',
        private_key: privateKeyPem,
        client_email: 'agy-drive-reader@proj-abc.iam.gserviceaccount.com',
      }),
      'utf8'
    );

    const escapedInput = `"${srcDir.replace(/ /g, '\\ ')}/my-key.json"`;
    const result = importCredentialsFile(escapedInput, {
      platform: process.platform,
      env: { XDG_CONFIG_HOME: targetConfigHome },
      homedir: tmpRoot,
    });

    assert.equal(result.ok, true);
    assert.equal(result.action, 'moved');
    assert.equal(fs.existsSync(srcFile), false);
    assert.equal(fs.existsSync(result.targetPath), true);
    assert.equal(result.clientEmail, 'agy-drive-reader@proj-abc.iam.gserviceaccount.com');
    assert.equal(JSON.stringify(result).includes('PRIVATE KEY'), false);
    assert.equal(JSON.stringify(result).includes('private_key'), false);

    if (process.platform !== 'win32') {
      const mode = fs.statSync(result.targetPath).mode & 0o777;
      assert.equal(mode, 0o600);
    }
  });

  it('rejects malformed JSON and OAuth client credentials', () => {
    const badJson = path.join(tmpRoot, 'bad.json');
    const oauthJson = path.join(tmpRoot, 'oauth.json');
    fs.writeFileSync(badJson, '{not-json', 'utf8');
    fs.writeFileSync(oauthJson, JSON.stringify({ installed: { client_id: 'x' } }), 'utf8');

    assert.throws(() => importCredentialsFile(badJson, { targetPath: path.join(tmpRoot, 't1.json') }), /失敗/);
    assert.throws(
      () => importCredentialsFile(oauthJson, { targetPath: path.join(tmpRoot, 't2.json') }),
      /service_account/
    );
  });

  it('runs preflight safely without exposing private keys', () => {
    const preflightDir = path.join(tmpRoot, 'preflight-empty');
    fs.mkdirSync(preflightDir, { recursive: true });
    const report = runPreflight({
      pluginDir: preflightDir,
      homedir: preflightDir,
      env: { XDG_CONFIG_HOME: path.join(preflightDir, '.config') },
    });

    assert.equal(typeof report.platform, 'string');
    assert.equal(typeof report.nodeVersion, 'string');
    assert.equal(report.credentials.configured, false);
    assert.equal(JSON.stringify(report).includes('PRIVATE KEY'), false);
  });

  it('guards credentials.json against direct reads and shell dumps while allowing safe setup commands', () => {
    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'read_file',
          args: { Path: '/Users/tester/.config/antigravity-google-drive/credentials.json' },
        },
      }).decision,
      'deny'
    );

    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'view_file',
          args: { TargetFile: '/Users/tester/.gemini/gdrive-service-account.json' },
        },
      }).decision,
      'deny'
    );

    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'read_file',
          args: { Path: '/Users/tester/Project/README.md' },
        },
      }).decision,
      'allow'
    );

    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'cat ~/.config/antigravity-google-drive/credentials.json' },
        },
      }).decision,
      'deny'
    );

    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'jq .private_key credentials.json' },
        },
      }).decision,
      'deny'
    );

    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'chmod 600 ~/.config/antigravity-google-drive/credentials.json && cat ~/.config/antigravity-google-drive/credentials.json' },
        },
      }).decision,
      'deny'
    );

    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'run_command',
          args: {
            CommandLine:
              'gcloud iam service-accounts keys create ~/.config/antigravity-google-drive/credentials.json --iam-account=agy-drive-reader@p.iam.gserviceaccount.com --project=p --quiet',
          },
        },
      }).decision,
      'allow'
    );

    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'node ./scripts/import-credentials.mjs "/tmp/credentials.json"' },
        },
      }).decision,
      'allow'
    );

    assert.equal(
      evaluateToolCall({
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'chmod 600 ~/.config/antigravity-google-drive/credentials.json' },
        },
      }).decision,
      'allow'
    );
  });
});
