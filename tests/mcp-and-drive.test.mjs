import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  getCandidateCredentialPaths,
  getSafeCredentialStatus,
  getStandardCredentialsPath,
  resolveCredentials,
  validateServiceAccountObject,
} from '../server/credentials.mjs';
import {
  createServiceAccountJwt,
  DriveClient,
  escapeDriveQueryLiteral,
  extractDriveId,
  formatDriveApiError,
  isTextReadableFile,
  MAX_RAW_DOWNLOAD_BYTES,
} from '../server/drive-client.mjs';
import { GoogleDriveMcpHandler, TOOL_DEFINITIONS } from '../server/index.mjs';

function makeMockServiceAccount(privateKeyPem, overrides = {}) {
  return {
    type: 'service_account',
    project_id: 'mock-project-123',
    private_key_id: 'key-id-001',
    private_key: privateKeyPem,
    client_email: 'agy-drive-reader@mock-project-123.iam.gserviceaccount.com',
    client_id: '1234567890',
    token_uri: 'https://oauth2.googleapis.com/token',
    ...overrides,
  };
}

function makeResponse(status, body) {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return textBody;
    },
  };
}

describe('credentials resolution and safety', () => {
  let tmpRoot;
  let privateKeyPem;
  let publicKeyPem;

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gdrive-test-'));
    const pair = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    privateKeyPem = pair.privateKey;
    publicKeyPem = pair.publicKey;
  });

  after(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('computes cross-platform standard credentials path', () => {
    assert.equal(
      getStandardCredentialsPath({
        platform: 'darwin',
        env: {},
        homedir: '/Users/tester',
      }),
      path.join('/Users/tester', '.config', 'antigravity-google-drive', 'credentials.json')
    );

    assert.equal(
      getStandardCredentialsPath({
        platform: 'linux',
        env: { XDG_CONFIG_HOME: '/custom/xdg' },
        homedir: '/home/tester',
      }),
      path.join('/custom/xdg', 'antigravity-google-drive', 'credentials.json')
    );

    assert.equal(
      getStandardCredentialsPath({
        platform: 'win32',
        env: { APPDATA: 'C:\\Users\\tester\\AppData\\Roaming' },
        homedir: 'C:\\Users\\tester',
      }),
      path.join('C:\\Users\\tester\\AppData\\Roaming', 'antigravity-google-drive', 'credentials.json')
    );
  });

  it('resolves credentials strictly in precedence order and warns on legacy plugin root', () => {
    const base = path.join(tmpRoot, 'precedence');
    const pluginDir = path.join(base, 'plugin');
    const homeDir = path.join(base, 'home');
    const pluginDataDir = path.join(base, 'plugin-data');
    const xdgDir = path.join(homeDir, '.config');

    const envCred = path.join(base, 'env-cred.json');
    const stdCred = path.join(xdgDir, 'antigravity-google-drive', 'credentials.json');
    const dataCred = path.join(pluginDataDir, 'credentials.json');
    const geminiCred = path.join(homeDir, '.gemini', 'gdrive-service-account.json');
    const legacyPluginCred = path.join(pluginDir, 'credentials.json');

    for (const file of [envCred, stdCred, dataCred, geminiCred, legacyPluginCred]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(makeMockServiceAccount(privateKeyPem)), 'utf8');
    }

    const candidates = getCandidateCredentialPaths({
      pluginDir,
      homedir: homeDir,
      platform: 'darwin',
      env: { GDRIVE_CREDENTIALS_PATH: envCred, PLUGIN_DATA: pluginDataDir },
    });
    assert.deepEqual(
      candidates.map((c) => c.source),
      ['env', 'standard_config', 'plugin_data', 'legacy_gemini', 'legacy_plugin_root']
    );

    assert.equal(
      resolveCredentials({
        pluginDir,
        homedir: homeDir,
        platform: 'darwin',
        env: { GDRIVE_CREDENTIALS_PATH: envCred, PLUGIN_DATA: pluginDataDir },
      }).source,
      'env'
    );

    assert.equal(
      resolveCredentials({
        pluginDir,
        homedir: homeDir,
        platform: 'darwin',
        env: { PLUGIN_DATA: pluginDataDir },
      }).source,
      'standard_config'
    );

    fs.rmSync(stdCred);
    assert.equal(
      resolveCredentials({
        pluginDir,
        homedir: homeDir,
        platform: 'darwin',
        env: { PLUGIN_DATA: pluginDataDir },
      }).source,
      'plugin_data'
    );

    fs.rmSync(dataCred);
    assert.equal(
      resolveCredentials({
        pluginDir,
        homedir: homeDir,
        platform: 'darwin',
        env: {},
      }).source,
      'legacy_gemini'
    );

    fs.rmSync(geminiCred);
    const legacyRes = resolveCredentials({
      pluginDir,
      homedir: homeDir,
      platform: 'darwin',
      env: {},
    });
    assert.equal(legacyRes.source, 'legacy_plugin_root');
    assert.equal(legacyRes.warnings.length, 1);
  });

  it('never leaks private_key in getSafeCredentialStatus or validation', () => {
    const safeDir = path.join(tmpRoot, 'safe-status');
    fs.mkdirSync(safeDir, { recursive: true });
    const credPath = path.join(safeDir, 'sa.json');
    fs.writeFileSync(credPath, JSON.stringify(makeMockServiceAccount(privateKeyPem)), 'utf8');

    const status = getSafeCredentialStatus({
      pluginDir: safeDir,
      homedir: safeDir,
      platform: 'darwin',
      env: { GDRIVE_CREDENTIALS_PATH: credPath },
    });

    assert.equal(status.configured, true);
    assert.equal(status.validFormat, true);
    assert.equal(status.clientEmail, 'agy-drive-reader@mock-project-123.iam.gserviceaccount.com');
    assert.equal(status.projectId, 'mock-project-123');
    assert.equal(JSON.stringify(status).includes('PRIVATE KEY'), false);
    assert.equal(JSON.stringify(status).includes('private_key'), false);

    const invalidCheck = validateServiceAccountObject({ installed: { client_id: 'oauth' } });
    assert.equal(invalidCheck.valid, false);
  });

  it('generates verifiable RS256 JWT', () => {
    const jwt = createServiceAccountJwt(makeMockServiceAccount(privateKeyPem), { nowSec: 1700000000 });
    const parts = jwt.split('.');
    assert.equal(parts.length, 3);
    const [hdr, pay, sig] = parts;
    const decodedPayload = JSON.parse(Buffer.from(pay, 'base64url').toString('utf8'));
    assert.equal(decodedPayload.iss, 'agy-drive-reader@mock-project-123.iam.gserviceaccount.com');
    assert.equal(decodedPayload.exp, 1700003600);

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${hdr}.${pay}`);
    verifier.end();
    assert.equal(verifier.verify(publicKeyPem, Buffer.from(sig, 'base64url')), true);
  });
});

describe('Drive helpers, client operations, and MCP handler', () => {
  let tmpRoot;
  let credPath;
  let privateKeyPem;

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gdrive-client-'));
    const pair = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    privateKeyPem = pair.privateKey;
    credPath = path.join(tmpRoot, 'sa.json');
    fs.writeFileSync(credPath, JSON.stringify(makeMockServiceAccount(privateKeyPem)), 'utf8');
  });

  after(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('extracts IDs from Drive/Docs/Sheets/Slides URLs and escapes query literals', () => {
    assert.equal(extractDriveId('  folder123  '), 'folder123');
    assert.equal(
      extractDriveId('https://drive.google.com/drive/folders/1AbC_dEf-99?usp=sharing'),
      '1AbC_dEf-99'
    );
    assert.equal(
      extractDriveId('https://drive.google.com/drive/u/0/folders/2XyZ_01'),
      '2XyZ_01'
    );
    assert.equal(
      extractDriveId('https://drive.google.com/file/d/file999/view?usp=drive_link'),
      'file999'
    );
    assert.equal(
      extractDriveId('https://docs.google.com/document/d/doc777/edit'),
      'doc777'
    );
    assert.equal(
      extractDriveId('https://docs.google.com/spreadsheets/d/sheet888/edit#gid=0'),
      'sheet888'
    );
    assert.equal(
      extractDriveId('https://drive.google.com/open?id=open555'),
      'open555'
    );

    assert.equal(escapeDriveQueryLiteral("O'Reilly\\2026"), "O\\'Reilly\\\\2026");
  });

  it('filters binary files from text-readable allowlist', () => {
    assert.equal(isTextReadableFile('text/plain', 'notes.txt'), true);
    assert.equal(isTextReadableFile('application/json', 'data.json'), true);
    assert.equal(isTextReadableFile('application/octet-stream', 'README.md'), true);
    assert.equal(isTextReadableFile('application/pdf', 'spec.pdf'), false);
    assert.equal(isTextReadableFile('image/png', 'photo.png'), false);
    assert.equal(
      isTextReadableFile('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'doc.docx'),
      false
    );
  });

  it('caches and refreshes token on expiry and handles Drive operations', async () => {
    let tokenFetches = 0;
    let currentTimeMs = 1700000000 * 1000;
    const calls = [];

    const mockFetch = async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', body: init.body });

      if (url === 'https://oauth2.googleapis.com/token') {
        tokenFetches += 1;
        return makeResponse(200, {
          access_token: `mock-token-${tokenFetches}`,
          expires_in: 3600,
        });
      }

      const parsedUrl = new URL(url);
      if (parsedUrl.pathname === '/drive/v3/files') {
        const q = parsedUrl.searchParams.get('q') || '';
        const pageToken = parsedUrl.searchParams.get('pageToken');
        if (q.includes('name contains')) {
          return makeResponse(200, {
            nextPageToken: 'search-page-2',
            files: [
              {
                id: 'f-oreilly',
                name: "O'Reilly v=2",
                mimeType: 'text/plain',
                size: '42',
                webViewLink: 'https://drive.google.com/file/d/f-oreilly/view',
              },
            ],
          });
        }
        return makeResponse(200, {
          nextPageToken: pageToken ? null : 'folder-page-2',
          files: [
            {
              id: 'sub1',
              name: 'Specs',
              mimeType: 'application/vnd.google-apps.folder',
              webViewLink: 'https://drive.google.com/drive/folders/sub1',
            },
          ],
        });
      }

      if (parsedUrl.pathname === '/drive/v3/drives') {
        return makeResponse(200, {
          drives: [{ id: 'drv-1', name: 'Team Shared Drive' }],
        });
      }

      if (parsedUrl.pathname === '/drive/v3/files/shortcut-1') {
        return makeResponse(200, {
          id: 'shortcut-1',
          name: 'Link to Doc',
          mimeType: 'application/vnd.google-apps.shortcut',
          shortcutDetails: { targetId: 'doc-1' },
        });
      }

      if (parsedUrl.pathname === '/drive/v3/files/doc-1') {
        return makeResponse(200, {
          id: 'doc-1',
          name: 'Architecture Doc',
          mimeType: 'application/vnd.google-apps.document',
          webViewLink: 'https://docs.google.com/document/d/doc-1/edit',
        });
      }

      if (parsedUrl.pathname === '/drive/v3/files/doc-1/export') {
        const mt = parsedUrl.searchParams.get('mimeType');
        if (mt === 'text/markdown') {
          return makeResponse(400, { error: { message: 'Markdown export unavailable' } });
        }
        return makeResponse(200, '0123456789ABCDEF');
      }

      if (parsedUrl.pathname === '/drive/v3/files/sheet-1') {
        return makeResponse(200, {
          id: 'sheet-1',
          name: 'Budget',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-1/edit',
        });
      }

      if (parsedUrl.pathname === '/drive/v3/files/sheet-1/export') {
        return makeResponse(200, 'col1,col2\n1,2');
      }

      if (parsedUrl.pathname === '/drive/v3/files/pdf-1') {
        return makeResponse(200, {
          id: 'pdf-1',
          name: 'Manual.pdf',
          mimeType: 'application/pdf',
          size: '5000',
          webViewLink: 'https://drive.google.com/file/d/pdf-1/view',
        });
      }

      if (parsedUrl.pathname === '/drive/v3/files/huge-txt') {
        return makeResponse(200, {
          id: 'huge-txt',
          name: 'huge.log',
          mimeType: 'text/plain',
          size: String(MAX_RAW_DOWNLOAD_BYTES + 10),
          webViewLink: 'https://drive.google.com/file/d/huge-txt/view',
        });
      }

      if (parsedUrl.pathname === '/drive/v3/files/folder-1') {
        return makeResponse(200, {
          id: 'folder-1',
          name: 'My Folder',
          mimeType: 'application/vnd.google-apps.folder',
          webViewLink: 'https://drive.google.com/drive/folders/folder-1',
          parents: ['root'],
        });
      }

      return makeResponse(404, { error: { message: 'File not found' } });
    };

    const client = new DriveClient({
      credentialResolver: () => ({
        found: true,
        source: 'env',
        path: credPath,
        recommendedPath: credPath,
        accessBlockedPaths: [],
        warnings: [],
      }),
      fetchImpl: mockFetch,
      now: () => currentTimeMs,
    });

    const rootList = await client.listFolder({ pageSize: 200 });
    assert.equal(rootList.nextPageToken, 'folder-page-2');
    assert.equal(rootList.sharedDrives.length, 1);
    assert.equal(tokenFetches, 1);

    // Cached token still used within validity window
    await client.listFolder({
      folderId: 'https://drive.google.com/drive/folders/sub1',
      pageToken: 'folder-page-2',
    });
    assert.equal(tokenFetches, 1);
    const secondFilesCall = calls.filter((c) => c.url.includes('/drive/v3/files?')).at(-1);
    assert.equal(new URL(secondFilesCall.url).searchParams.get('pageToken'), 'folder-page-2');
    assert.match(new URL(secondFilesCall.url).searchParams.get('q'), /'sub1' in parents/);

    // Advance clock near expiry -> refreshes token
    currentTimeMs += 3550 * 1000;
    const searchRes = await client.search({ query: "O'Reilly v=2 contains" });
    assert.equal(tokenFetches, 2);
    assert.equal(searchRes.nextPageToken, 'search-page-2');
    const searchUrl = new URL(calls.at(-1).url);
    assert.match(searchUrl.searchParams.get('q'), /O\\'Reilly v=2 contains/);

    await assert.rejects(() => client.search({ query: '   ' }), /不可為空白/);

    // Read shortcut -> Google Doc -> markdown fallback to plain + pagination offset
    const docChunk1 = await client.readFile({
      fileId: 'https://drive.google.com/file/d/shortcut-1/view',
      maxChars: 100,
    });
    assert.equal(docChunk1.fileId, 'doc-1');
    assert.equal(docChunk1.exportedAs, 'text/plain');
    assert.equal(docChunk1.content, '0123456789ABCDEF');

    // Sheet CSV first-tab warning
    const sheetRes = await client.readFile({ fileId: 'sheet-1' });
    assert.equal(sheetRes.exportedAs, 'text/csv');
    assert.match(sheetRes.notes[0], /第一個工作表/);

    // Binary PDF blocked without alt=media fetch
    await assert.rejects(() => client.readFile({ fileId: 'pdf-1' }), /二進位/);
    assert.equal(calls.some((c) => c.url.includes('pdf-1?alt=media')), false);

    // >10MB file blocked without download
    await assert.rejects(() => client.readFile({ fileId: 'huge-txt' }), /超過單次直接讀取上限/);

    // Folder rejected in readFile
    await assert.rejects(() => client.readFile({ fileId: 'folder-1' }), /是資料夾而非檔案/);

    // getFileInfo accepts URL and includes parents
    const info = await client.getFileInfo({ fileId: 'https://drive.google.com/drive/folders/folder-1' });
    assert.deepEqual(info.parents, ['root']);
  });

  it('formats actionable Drive API errors', () => {
    assert.match(
      formatDriveApiError(403, JSON.stringify({ error: { errors: [{ reason: 'accessNotConfigured' }], message: 'disabled' } }), {
        projectId: 'p-1',
      }),
      /gcloud services enable drive\.googleapis\.com --project=p-1/
    );
    assert.match(
      formatDriveApiError(404, JSON.stringify({ error: { message: 'not found' } }), {
        clientEmail: 'sa@p-1.iam.gserviceaccount.com',
      }),
      /sa@p-1\.iam\.gserviceaccount\.com/
    );
  });

  it('handles MCP JSON-RPC protocol and keeps all tool names within 64-char limit', async () => {
    const serverPrefix = 'mcp_antigravity-google-drive_gd_';
    assert.equal(serverPrefix.length, 32);
    for (const tool of TOOL_DEFINITIONS) {
      assert.ok(
        serverPrefix.length + tool.name.length <= 64,
        `Tool ${tool.name} exceeds 64 chars with prefix`
      );
    }

    const handler = new GoogleDriveMcpHandler({
      statusGetter: () => ({
        configured: true,
        validFormat: true,
        source: 'standard_config',
        credentialPath: credPath,
        recommendedPath: credPath,
        serverEntryPath: '/tmp/server/index.mjs',
        clientEmail: 'agy-drive-reader@mock-project-123.iam.gserviceaccount.com',
        projectId: 'mock-project-123',
        errors: [],
        warnings: [],
        accessBlockedPaths: [],
      }),
      driveClient: {
        verifyConnection: async () => ({ ok: true }),
        listFolder: async () => ({ currentFolderId: 'shared-root', itemCount: 0, items: [] }),
        search: async () => ({ matchCount: 0, files: [] }),
        readFile: async () => ({
          name: 'long.txt',
          mimeType: 'text/plain',
          exportedAs: 'text/plain',
          webViewLink: 'https://drive.google.com/file/d/long/view',
          totalChars: 20,
          offset: 0,
          returnedChars: 10,
          isTruncated: true,
          nextOffset: 10,
          notes: [],
          content: '0123456789',
        }),
        getFileInfo: async () => ({ id: 'x' }),
      },
    });

    const initRes = await handler.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });
    assert.equal(initRes.result.protocolVersion, '2025-03-26');

    assert.equal(
      await handler.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      null
    );

    const pingRes = await handler.handleMessage({ jsonrpc: '2.0', id: 2, method: 'ping' });
    assert.deepEqual(pingRes.result, {});

    const listRes = await handler.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    assert.equal(listRes.result.tools.length, 5);

    const authRes = await handler.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'gdrive_auth_status', arguments: { verifyConnection: true } },
    });
    const authPayload = JSON.parse(authRes.result.content[0].text);
    assert.equal(authPayload.connection.ok, true);
    assert.equal(authRes.result.content[0].text.includes('PRIVATE KEY'), false);

    const readRes = await handler.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'gdrive_read_file', arguments: { fileId: 'long' } },
    });
    assert.match(readRes.result.content[0].text, /offset: 10/);
    assert.match(readRes.result.content[0].text, /https:\/\/drive\.google\.com\/file\/d\/long\/view/);

    const unknownMethod = await handler.handleMessage({ jsonrpc: '2.0', id: 6, method: 'foo/bar' });
    assert.equal(unknownMethod.error.code, -32601);
  });
});
