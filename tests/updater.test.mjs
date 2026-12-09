import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { createAssetStore } from '../src/server/asset-store.ts';
import { createNotesAppRpcHandler } from '../src/server/mcp-tools.ts';
import { createNoteStore } from '../src/server/note-store.ts';
import { createPluginUpdater, parseAndValidateZip, sha256Hex } from '../src/server/updater.ts';
import {
  checkForUpdates,
  compareVersions,
  createUpdateCheckStore,
  isSameMajorVersion,
  parseGithubRepo,
} from '../src/server/updates.ts';
import { createWebdavSync } from '../src/server/webdav-sync.ts';
import { MCP_SERVER_NAME } from '../src/shared/constants.ts';
import { formatReloadSuccess, runServerReload } from '../src/ui/components/updateFormat.tsx';

function makeTempDir(prefix) {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildTestZip(entries, { externalAttr = 0 } = {}) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { zipPath, data, corruptCrc = false } of entries) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const nameBuf = Buffer.from(zipPath, 'utf8');
    const compressed = deflateRawSync(buf, { level: 6 });
    const payload = compressed.length < buf.length ? compressed : buf;
    const method = compressed.length < buf.length ? 8 : 0;
    const crc = corruptCrc ? (crc32(buf) ^ 0x12345678) >>> 0 : crc32(buf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(buf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(payload.length, 20);
    ch.writeUInt32LE(buf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(externalAttr >>> 0, 38);
    ch.writeUInt32LE(offset, 42);

    localParts.push(lh, nameBuf, payload);
    centralParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, end]);
}

function makePluginPackageZip(version, extraEntries = []) {
  const manifest = JSON.stringify({
    name: 'agy-plugin-notes',
    displayName: '智能便签',
    version,
  });
  const mcpConfig = JSON.stringify({ mcpServers: { notes: { command: 'node', args: ['${PLUGIN_ROOT}/dist/mcp-server.mjs'] } } });
  const baseEntries = [
    { zipPath: 'agy-plugin-notes/plugin.json', data: manifest },
    { zipPath: 'agy-plugin-notes/mcp_config.json', data: mcpConfig },
    { zipPath: 'agy-plugin-notes/dist/mcp-server.mjs', data: `// server v${version}\n` },
    { zipPath: 'agy-plugin-notes/dist/app.html', data: `<!doctype html><html><body>v${version}</body></html>` },
    { zipPath: 'agy-plugin-notes/README.md', data: `# v${version}\n` },
    ...extraEntries,
  ];
  return buildTestZip(baseEntries);
}

function seedInstalledPlugin(pluginRoot, version) {
  mkdirSync(path.join(pluginRoot, 'dist'), { recursive: true });
  mkdirSync(path.join(pluginRoot, 'assets'), { recursive: true });
  writeFileSync(
    path.join(pluginRoot, 'plugin.json'),
    JSON.stringify({ name: 'agy-plugin-notes', displayName: '智能便签', version }),
  );
  writeFileSync(
    path.join(pluginRoot, 'mcp_config.json'),
    JSON.stringify({ mcpServers: { notes: { command: 'node', args: ['${PLUGIN_ROOT}/dist/mcp-server.mjs'] } } }),
  );
  writeFileSync(path.join(pluginRoot, 'dist', 'mcp-server.mjs'), `// old v${version}\n`);
  writeFileSync(path.join(pluginRoot, 'dist', 'app.html'), `<!doctype html><html><body>old v${version}</body></html>`);
  writeFileSync(path.join(pluginRoot, 'dist', 'obsolete-chunk.js'), '// should be pruned');
}

test('updates: SemVer comparison, major check, and GitHub URL parsing', () => {
  assert.deepEqual(parseGithubRepo('https://github.com/yanguirong/agy-plugin-notes'), {
    owner: 'yanguirong',
    repo: 'agy-plugin-notes',
  });
  assert.deepEqual(parseGithubRepo('https://github.com/yanguirong/agy-plugin-notes.git'), {
    owner: 'yanguirong',
    repo: 'agy-plugin-notes',
  });
  assert.equal(parseGithubRepo('https://user:pass@github.com/a/b'), null);
  assert.equal(parseGithubRepo('https://example.com/a/b'), null);

  assert.equal(compareVersions('v0.1.3', '0.1.2'), 1);
  assert.equal(compareVersions('0.1.2', '0.1.2'), 0);
  assert.equal(compareVersions('0.1.2', '0.2.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('1.0.0-alpha.2', '1.0.0-alpha.1'), 1);
  assert.equal(compareVersions('invalid', '0.1.2'), null);

  assert.equal(isSameMajorVersion('0.1.2', '0.9.0'), true);
  assert.equal(isSameMajorVersion('0.1.2', '1.0.0'), false);
});

test('updates: checkForUpdates parses release assets, draft/prerelease, 404, and rate-limit', async () => {
  const available = await checkForUpdates({
    currentVersion: '0.1.2',
    githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
    fetcher: async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v0.1.3',
          draft: false,
          prerelease: false,
          body: '## 中文\n- 新增自动更新功能\n',
          assets: [
            { name: 'agy-plugin-notes.zip', state: 'uploaded' },
            { name: 'agy-plugin-notes.zip.sha256', state: 'uploaded' },
          ],
        }),
        { status: 200 },
      ),
  });
  assert.equal(available.status, 'available');
  assert.equal(available.version, '0.1.3');
  assert.equal(available.canInstall, true);
  assert.equal(available.asset?.name, 'agy-plugin-notes.zip');
  assert.ok(available.asset?.checksumUrl?.endsWith('/v0.1.3/agy-plugin-notes.zip.sha256'));

  const missingChecksum = await checkForUpdates({
    currentVersion: '0.1.2',
    fetcher: async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v0.1.3',
          assets: [{ name: 'agy-plugin-notes.zip', state: 'uploaded' }],
        }),
        { status: 200 },
      ),
  });
  assert.equal(missingChecksum.status, 'available');
  assert.equal(missingChecksum.canInstall, false);

  const prerelease = await checkForUpdates({
    currentVersion: '0.1.2',
    fetcher: async () =>
      new Response(JSON.stringify({ tag_name: 'v0.2.0-beta.1', prerelease: true }), { status: 200 }),
  });
  assert.equal(prerelease.status, 'unsupported-release');

  const notFound = await checkForUpdates({
    currentVersion: '0.1.2',
    fetcher: async () => new Response('Not Found', { status: 404 }),
  });
  assert.equal(notFound.status, 'no-release');

  const rateLimited = await checkForUpdates({
    currentVersion: '0.1.2',
    fetcher: async () => new Response('Rate limited', { status: 429 }),
  });
  assert.equal(rateLimited.status, 'rate-limited');
});

test('updates: createUpdateCheckStore enforces 12h TTL, rate-limit backoff, and dismiss persistence', async () => {
  const dataDir = makeTempDir('agy-notes-upd-store-');
  try {
    let clock = 1_700_000_000_000;
    let calls = 0;
    let nextResult = {
      status: 'available',
      currentVersion: '0.1.2',
      version: '0.1.3',
      releaseUrl: 'https://github.com/yanguirong/agy-plugin-notes/releases/tag/v0.1.3',
      notes: '- 优化更新流程',
      canInstall: true,
      githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
    };

    const store = createUpdateCheckStore(dataDir, {
      now: () => clock,
      ttlMs: 12 * 3600_000,
      check: async () => {
        calls += 1;
        return nextResult;
      },
    });

    const first = await store.autoCheck({ currentVersion: '0.1.2' });
    assert.equal(first.status, 'available');
    assert.equal(first.cached, false);
    assert.equal(calls, 1);

    // Within 12h TTL -> cached
    clock += 2 * 3600_000;
    const second = await store.autoCheck({ currentVersion: '0.1.2' });
    assert.equal(second.cached, true);
    assert.equal(calls, 1);

    // Rate-limited after TTL expires -> preserves known available version and backs off 1h
    clock += 11 * 3600_000;
    nextResult = {
      status: 'rate-limited',
      currentVersion: '0.1.2',
      githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
    };
    const backedOff = await store.autoCheck({ currentVersion: '0.1.2' });
    assert.equal(backedOff.status, 'available');
    assert.equal(backedOff.version, '0.1.3');
    assert.equal(backedOff.checkStatus, 'rate-limited');
    assert.equal(calls, 2);

    // 30 minutes later: still within 1h rate-limit backoff
    clock += 30 * 60_000;
    await store.autoCheck({ currentVersion: '0.1.2' });
    assert.equal(calls, 2);

    // Dismiss 0.1.3
    const dismissed = await store.dismiss('0.1.3', '0.1.2');
    assert.equal(dismissed.dismissedVersion, '0.1.3');

    // Upgrading to 0.1.3 clears available & dismissed state
    const upgraded = await store.snapshot('0.1.3');
    assert.equal(upgraded.status, 'current');
    assert.equal(upgraded.dismissedVersion, '');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('updater: parseAndValidateZip rejects traversal, symlinks, CRC corruption, and downgrades', () => {
  const valid = makePluginPackageZip('0.1.3');
  const parsed = parseAndValidateZip(valid, '0.1.3', '0.1.2');
  assert.equal(parsed.version, '0.1.3');
  assert.ok(parsed.entries.some((e) => e.relPath === 'dist/mcp-server.mjs'));

  const traversalZip = buildTestZip([
    { zipPath: '../evil.txt', data: 'bad' },
    { zipPath: 'plugin.json', data: '{"name":"agy-plugin-notes","version":"0.1.3"}' },
  ]);
  assert.throws(() => parseAndValidateZip(traversalZip), /非法路径/);

  const symlinkZip = buildTestZip(
    [{ zipPath: 'agy-plugin-notes/plugin.json', data: '{"name":"agy-plugin-notes","version":"0.1.3"}' }],
    { externalAttr: (0o120777 << 16) >>> 0 },
  );
  assert.throws(() => parseAndValidateZip(symlinkZip), /符号链接/);

  const badCrcZip = buildTestZip([
    { zipPath: 'plugin.json', data: '{"name":"agy-plugin-notes","version":"0.1.3"}', corruptCrc: true },
  ]);
  assert.throws(() => parseAndValidateZip(badCrcZip), /校验失败/);

  assert.throws(() => parseAndValidateZip(makePluginPackageZip('0.1.1'), '0.1.1', '0.1.2'), /拒绝降级/);
});

test('updater: startUpdate installs verified ZIP, prunes stale files, and rolls back on verification failure', async () => {
  const root = makeTempDir('agy-notes-updater-');
  const pluginRoot = path.join(root, 'plugin');
  const dataDir = path.join(root, 'data');

  try {
    seedInstalledPlugin(pluginRoot, '0.1.2');
    const zipBytes = makePluginPackageZip('0.1.3');
    const zipSha = createHash('sha256').update(zipBytes).digest('hex');

    const checkOutcome = {
      status: 'available',
      currentVersion: '0.1.2',
      version: '0.1.3',
      releaseUrl: 'https://github.com/yanguirong/agy-plugin-notes/releases/tag/v0.1.3',
      notes: '- 新版',
      canInstall: true,
      githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
      asset: {
        name: 'agy-plugin-notes.zip',
        url: 'https://github.com/yanguirong/agy-plugin-notes/releases/download/v0.1.3/agy-plugin-notes.zip',
        checksumUrl:
          'https://github.com/yanguirong/agy-plugin-notes/releases/download/v0.1.3/agy-plugin-notes.zip.sha256',
      },
    };

    const fetcher = async (url) => {
      if (url.endsWith('.sha256')) {
        return new Response(`${zipSha}  agy-plugin-notes.zip\n`, { status: 200 });
      }
      if (url.endsWith('.zip')) {
        return new Response(zipBytes, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    // 1. Failing post-install verification must roll back completely
    const updaterRollback = createPluginUpdater({
      pluginRoot,
      dataDir,
      bootVersion: '0.1.2',
      checkFn: async () => checkOutcome,
      fetcher,
    });

    await updaterRollback.startUpdate({
      expectedVersion: '0.1.3',
      verifyInstalled: async () => {
        throw new Error('simulated runtime health failure');
      },
    });
    await updaterRollback.waitForIdle();

    const rolledState = updaterRollback.getStatus();
    assert.equal(rolledState.status, 'rolled-back');
    assert.match(rolledState.error || '', /simulated runtime health failure/);
    assert.equal(JSON.parse(readFileSync(path.join(pluginRoot, 'plugin.json'), 'utf8')).version, '0.1.2');
    assert.equal(existsSync(path.join(pluginRoot, 'dist', 'obsolete-chunk.js')), true);

    // 2. Bad SHA-256 fails at verifying without touching pluginRoot
    const updaterBadSha = createPluginUpdater({
      pluginRoot,
      dataDir,
      bootVersion: '0.1.2',
      checkFn: async () => checkOutcome,
      fetcher: async (url) =>
        url.endsWith('.sha256')
          ? new Response(`${'0'.repeat(64)}  agy-plugin-notes.zip\n`, { status: 200 })
          : new Response(zipBytes, { status: 200 }),
    });
    await updaterBadSha.startUpdate({ expectedVersion: '0.1.3' });
    await updaterBadSha.waitForIdle();
    assert.equal(updaterBadSha.getStatus().status, 'failed');
    assert.match(updaterBadSha.getStatus().error || '', /SHA-256/);

    // 3. Clean install updates files, prunes obsolete files, and clears state once rebooted
    const updaterOk = createPluginUpdater({
      pluginRoot,
      dataDir,
      bootVersion: '0.1.2',
      checkFn: async () => checkOutcome,
      fetcher,
    });
    await updaterOk.startUpdate({ expectedVersion: '0.1.3' });
    await updaterOk.waitForIdle();
    const okState = updaterOk.getStatus();
    assert.equal(okState.status, 'completed');
    assert.equal(okState.version, '0.1.3');
    assert.equal(okState.restartRequired, true);
    assert.equal(JSON.parse(readFileSync(path.join(pluginRoot, 'plugin.json'), 'utf8')).version, '0.1.3');
    assert.equal(existsSync(path.join(pluginRoot, 'dist', 'obsolete-chunk.js')), false);
    assert.equal(sha256Hex(readFileSync(path.join(pluginRoot, 'dist', 'app.html'))).length, 64);

    // Next boot on 0.1.3 clears stale completed update-state.json
    const nextBootUpdater = createPluginUpdater({
      pluginRoot,
      dataDir,
      bootVersion: '0.1.3',
    });
    assert.equal(nextBootUpdater.getStatus().status, 'idle');

    // 4. Dev .git directory guard refuses overwrite
    mkdirSync(path.join(pluginRoot, '.git'), { recursive: true });
    await assert.rejects(
      () => nextBootUpdater.startUpdate({ expectedVersion: '0.1.4' }),
      /源码开发目录/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mcp-tools: update RPC actions, settings toggles, and idle/major gates', async () => {
  const root = makeTempDir('agy-notes-mcp-upd-');
  const pluginRoot = path.join(root, 'plugin');
  const dataDir = path.join(root, 'data');

  try {
    seedInstalledPlugin(pluginRoot, '0.1.2');
    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();
    const webdavSync = createWebdavSync({ dataDir, noteStore });

    let remoteVersion = '1.0.0'; // Cross-major initially
    const updateCheckStore = createUpdateCheckStore(dataDir, {
      check: async ({ currentVersion }) => ({
        status: 'available',
        currentVersion,
        version: remoteVersion,
        releaseUrl: `https://github.com/yanguirong/agy-plugin-notes/releases/tag/v${remoteVersion}`,
        notes: '## 中文\n- 测试更新\n',
        canInstall: true,
        githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
        asset: {
          name: 'agy-plugin-notes.zip',
          url: `https://github.com/yanguirong/agy-plugin-notes/releases/download/v${remoteVersion}/agy-plugin-notes.zip`,
          sha256: 'a'.repeat(64),
        },
      }),
    });

    const pluginUpdater = createPluginUpdater({
      pluginRoot,
      dataDir,
      bootVersion: '0.1.2',
      checkFn: async ({ currentVersion }) => ({
        status: 'available',
        currentVersion,
        version: remoteVersion,
        releaseUrl: `https://github.com/yanguirong/agy-plugin-notes/releases/tag/v${remoteVersion}`,
        notes: '## 中文\n- 测试更新\n',
        canInstall: true,
        githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
        asset: {
          name: 'agy-plugin-notes.zip',
          url: `https://github.com/yanguirong/agy-plugin-notes/releases/download/v${remoteVersion}/agy-plugin-notes.zip`,
          sha256: 'a'.repeat(64),
        },
      }),
    });

    const rpc = createNotesAppRpcHandler({
      pluginRoot,
      pluginVersion: '0.1.2',
      noteStore,
      assetStore,
      projectResolver: {
        listProjects: async () => [],
        resolveWorkspaceToProject: async () => ({ projectId: undefined, environmentId: undefined }),
      },
      taskDispatcher: { executeTask: async () => ({ ok: false, reason: 'disabled' }) },
      webdavSync,
      dshImporter: {
        detect: async () => ({ available: false, dshHome: '', noteCount: 0, assetCount: 0, alreadyImportedCount: 0 }),
        importAll: async () => ({ imported: 0, updated: 0, copiedAssets: 0, total: 0 }),
      },
      getSchedulerStatus: () => ({ isLeader: true, activeRunCount: 0 }),
      updateCheckStore,
      pluginUpdater,
    });

    const boot = await rpc('bootstrap');
    assert.equal(boot.settings.autoCheckUpdates, true);
    assert.equal(boot.settings.autoInstallUpdates, false);
    assert.equal(boot.updateNotice.currentVersion, '0.1.2');
    assert.equal(boot.updateInstall.status, 'idle');

    const checked = await rpc('update_check', { force: true });
    assert.equal(checked.notice.status, 'available');
    assert.equal(checked.notice.version, '1.0.0');

    // Enable autoInstallUpdates; cross-major (0.1.2 -> 1.0.0) must skip auto install
    await rpc('update_settings', { patch: { autoInstallUpdates: true } });
    const crossMajorAuto = await rpc('update_install', { version: '1.0.0', auto: true });
    assert.equal(crossMajorAuto.skipped, true);

    // Same-major (0.1.2 -> 0.1.3) while a task note is running must skip auto install
    remoteVersion = '0.1.3';
    const runningNote = await noteStore.create({ title: 'Busy task', text: 'working', laneStatus: 'running' });
    const busyAuto = await rpc('update_install', { version: '0.1.3', auto: true });
    assert.equal(busyAuto.skipped, true);
    await noteStore.delete(runningNote.id);

    // Dismiss & disabling autoCheckUpdates also turns off autoInstallUpdates
    const dismissed = await rpc('update_dismiss', { version: '0.1.3' });
    assert.equal(dismissed.notice.dismissedVersion, '0.1.3');
    const updatedSettings = await rpc('update_settings', { patch: { autoCheckUpdates: false } });
    assert.equal(updatedSettings.settings.autoCheckUpdates, false);
    assert.equal(updatedSettings.settings.autoInstallUpdates, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('updates: onBoot check uses 1h cooldown, respects rate-limit backoff, and poll syncs background update deltas', async () => {
  const root = makeTempDir('agy-notes-upd-poll-');
  const pluginRoot = path.join(root, 'plugin');
  const dataDir = path.join(root, 'data');
  try {
    mkdirSync(pluginRoot, { recursive: true });
    writeFileSync(
      path.join(pluginRoot, 'plugin.json'),
      JSON.stringify({ name: 'agy-plugin-notes', version: '0.2.3' }),
      'utf8',
    );

    let clock = 1_750_000_000_000;
    let calls = 0;
    let nextResult = {
      status: 'current',
      currentVersion: '0.2.3',
      version: '0.2.3',
      releaseUrl: 'https://github.com/yanguirong/agy-plugin-notes/releases/tag/v0.2.3',
      notes: '',
      canInstall: false,
      githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
    };

    const updateCheckStore = createUpdateCheckStore(dataDir, {
      now: () => clock,
      ttlMs: 12 * 3600_000,
      bootMinAgeMs: 60 * 60_000,
      check: async () => {
        calls += 1;
        return nextResult;
      },
    });

    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();
    const webdavSync = createWebdavSync({ dataDir, noteStore });
    const pluginUpdater = createPluginUpdater({
      pluginRoot,
      dataDir,
      bootVersion: '0.2.3',
    });

    const rpc = createNotesAppRpcHandler({
      pluginRoot,
      pluginVersion: '0.2.3',
      noteStore,
      assetStore,
      projectResolver: {
        listProjects: async () => [],
        resolveWorkspaceToProject: async () => ({ projectId: undefined, environmentId: undefined }),
      },
      taskDispatcher: { executeTask: async () => ({ ok: false, reason: 'disabled' }) },
      webdavSync,
      dshImporter: {
        detect: async () => ({ available: false, dshHome: '', noteCount: 0, assetCount: 0, alreadyImportedCount: 0 }),
        importAll: async () => ({ imported: 0, updated: 0, copiedAssets: 0, total: 0 }),
      },
      getSchedulerStatus: () => ({ isLeader: true, activeRunCount: 0 }),
      updateCheckStore,
      pluginUpdater,
    });

    // 1. Initial UI bootstrap before background scheduler finds an update
    const boot = await rpc('bootstrap');
    assert.equal(boot.updateNotice.status, 'idle');
    assert.equal(typeof boot.updateSignature, 'string');
    assert.ok(boot.updateSignature.length > 0);

    // 2. First boot check runs -> records 'current'
    const first = await updateCheckStore.autoCheck({ currentVersion: '0.2.3', onBoot: true });
    assert.equal(first.status, 'current');
    assert.equal(first.cached, false);
    assert.equal(calls, 1);

    // 3. Restart within 30m -> onBoot respects 1h cooldown (cache hit)
    clock += 30 * 60_000;
    const soonBoot = await updateCheckStore.autoCheck({ currentVersion: '0.2.3', onBoot: true });
    assert.equal(soonBoot.cached, true);
    assert.equal(calls, 1);

    // 4. Restart 90m later (still < 12h TTL) -> onBoot fetches new release!
    clock += 60 * 60_000;
    nextResult = {
      status: 'available',
      currentVersion: '0.2.3',
      version: '0.2.4',
      releaseUrl: 'https://github.com/yanguirong/agy-plugin-notes/releases/tag/v0.2.4',
      notes: '## 中文\n- 修复隐藏 iframe 提醒问题',
      canInstall: true,
      githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
    };
    const morningBoot = await updateCheckStore.autoCheck({ currentVersion: '0.2.3', onBoot: true });
    assert.equal(morningBoot.status, 'available');
    assert.equal(morningBoot.version, '0.2.4');
    assert.equal(morningBoot.cached, false);
    assert.equal(calls, 2);

    // 5. UI poll (even when notes revision did NOT change!) receives the update delta immediately
    const pollWithDelta = await rpc('poll', {
      sinceRevision: boot.revision,
      sinceUpdateSignature: boot.updateSignature,
    });
    assert.equal(pollWithDelta.changed, false);
    assert.equal(pollWithDelta.updateNotice?.status, 'available');
    assert.equal(pollWithDelta.updateNotice?.version, '0.2.4');
    assert.equal(pollWithDelta.updateInstall?.status, 'idle');
    assert.notEqual(pollWithDelta.updateSignature, boot.updateSignature);

    // 6. Steady-state poll with up-to-date signature omits updateNotice/updateInstall payload
    const pollSteady = await rpc('poll', {
      sinceRevision: boot.revision,
      sinceUpdateSignature: pollWithDelta.updateSignature,
    });
    assert.equal(pollSteady.changed, false);
    assert.equal('updateNotice' in pollSteady, false);
    assert.equal('updateInstall' in pollSteady, false);

    // 7. Cross-view dismiss propagates on next poll
    await rpc('update_dismiss', { version: '0.2.4' });
    const pollAfterDismiss = await rpc('poll', {
      sinceRevision: boot.revision,
      sinceUpdateSignature: pollWithDelta.updateSignature,
    });
    assert.equal(pollAfterDismiss.updateNotice?.dismissedVersion, '0.2.4');

    // 8. Rate-limit backoff blocks onBoot until 1h window passes
    clock += 13 * 3600_000;
    nextResult = {
      status: 'rate-limited',
      currentVersion: '0.2.3',
      githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
    };
    const rl = await updateCheckStore.autoCheck({ currentVersion: '0.2.3', onBoot: true });
    assert.equal(rl.checkStatus, 'rate-limited');
    assert.equal(calls, 3);

    clock += 30 * 60_000;
    const blockedBoot = await updateCheckStore.autoCheck({ currentVersion: '0.2.3', onBoot: true });
    assert.equal(blockedBoot.cached, true);
    assert.equal(calls, 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('updater: detects uiChanged and metadataChanged across releases', async () => {
  const root = makeTempDir('agy-notes-upd-diff-');
  const pluginRoot = path.join(root, 'plugin');
  const dataDir = path.join(root, 'data');
  try {
    seedInstalledPlugin(pluginRoot, '0.2.0');
    const oldHtml = readFileSync(path.join(pluginRoot, 'dist', 'app.html'), 'utf8');
    const mcpConfig = readFileSync(path.join(pluginRoot, 'mcp_config.json'), 'utf8');

    const install = async (from, to, html, extra = []) => {
      const zip = buildTestZip([
        { zipPath: 'agy-plugin-notes/plugin.json', data: JSON.stringify({ name: 'agy-plugin-notes', displayName: '智能便签', version: to }) },
        { zipPath: 'agy-plugin-notes/mcp_config.json', data: mcpConfig },
        { zipPath: 'agy-plugin-notes/dist/mcp-server.mjs', data: `// v${to}\n` },
        { zipPath: 'agy-plugin-notes/dist/app.html', data: html },
        ...extra,
      ]);
      const updater = createPluginUpdater({
        pluginRoot,
        dataDir,
        bootVersion: from,
        checkFn: async () => ({
          status: 'available',
          currentVersion: from,
          version: to,
          canInstall: true,
          githubUrl: 'https://github.com/yanguirong/agy-plugin-notes',
          asset: { name: 'agy-plugin-notes.zip', url: `https://github.com/yanguirong/agy-plugin-notes/releases/download/v${to}/agy-plugin-notes.zip`, sha256: createHash('sha256').update(zip).digest('hex') },
        }),
        fetcher: async () => new Response(zip, { status: 200 }),
      });
      await updater.startUpdate({ expectedVersion: to });
      await updater.waitForIdle();
      return updater.getStatus();
    };

    const s1 = await install('0.2.0', '0.2.1', oldHtml);
    assert.equal(s1.uiChanged, false);
    assert.equal(s1.metadataChanged, false);

    const s2 = await install('0.2.1', '0.2.2', '<!doctype html><html><body>new ui</body></html>');
    assert.equal(s2.uiChanged, true);
    assert.equal(s2.metadataChanged, false);

    const s3 = await install('0.2.2', '0.2.3', '<!doctype html><html><body>new ui</body></html>', [
      { zipPath: 'agy-plugin-notes/skills/notes/SKILL.md', data: '# updated\n' },
    ]);
    assert.equal(s3.uiChanged, false);
    assert.equal(s3.metadataChanged, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mcp-tools: reload_server guards, delays RefreshMcpServers, and surfaces failure fallbacks', async () => {
  const root = makeTempDir('agy-notes-reload-rpc-');
  const pluginRoot = path.join(root, 'plugin');
  const dataDir = path.join(root, 'data');
  try {
    seedInstalledPlugin(pluginRoot, '0.2.5');
    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();

    let installState = { status: 'installing', version: '0.2.6', previousVersion: '0.2.5' };
    let waitForIdleCalls = 0;
    let endpoint = { addr: '127.0.0.1:58650', baseUrl: 'http://127.0.0.1:58650', csrfToken: 'tok', isDynamic: false };
    let refreshError = null;
    const refreshCalls = [];

    const makeRpc = (lsClient) =>
      createNotesAppRpcHandler({
        pluginRoot,
        pluginVersion: '0.2.5',
        noteStore,
        assetStore,
        projectResolver: { listProjects: async () => [], resolveWorkspaceToProject: async () => ({}) },
        lsClient,
        taskDispatcher: { executeTask: async () => ({ ok: false, reason: 'disabled' }) },
        webdavSync: createWebdavSync({ dataDir, noteStore }),
        dshImporter: { detect: async () => ({ available: false, dshHome: '', noteCount: 0, assetCount: 0, alreadyImportedCount: 0 }), importAll: async () => ({ imported: 0, updated: 0, copiedAssets: 0, total: 0 }) },
        getSchedulerStatus: () => ({ isLeader: true, activeRunCount: 0 }),
        pluginUpdater: { getStatus: () => installState, startUpdate: async () => installState, waitForIdle: async () => { waitForIdleCalls += 1; } },
        reloadDelayMs: 30,
      });

    const rpc = makeRpc({
      getEndpoint: async () => endpoint,
      listAvailableModels: async () => [],
      refreshMcpServer: async (name) => {
        refreshCalls.push(name);
        if (refreshError) throw refreshError;
      },
    });

    // 1. Guards: in-flight update, running task, offline LS
    assert.equal((await rpc('reload_server')).ok, false);

    installState = { status: 'completed', version: '0.2.6', previousVersion: '0.2.5', uiChanged: true, metadataChanged: false };
    const busy = await noteStore.create({ title: 'Busy', text: 'x', laneStatus: 'running' });
    assert.equal((await rpc('reload_server')).ok, false);
    await noteStore.delete(busy.id);

    endpoint = null;
    const offline = await rpc('reload_server');
    assert.equal(offline.ok, false);
    assert.equal(offline.fallbackRequired, true);
    assert.match(offline.error, /重启客户端|插件管理页/);
    assert.equal((await makeRpc(null)('reload_server')).fallbackRequired, true);

    // 2. Returns confirmation BEFORE delayed RefreshMcpServers & dedupes concurrent calls
    endpoint = { addr: '127.0.0.1:58650', baseUrl: 'http://127.0.0.1:58650', csrfToken: 'tok', isDynamic: false };
    const ok = await rpc('reload_server');
    assert.equal(ok.ok, true);
    assert.equal(ok.scheduled, true);
    assert.equal(ok.uiChanged, true);
    assert.ok(waitForIdleCalls >= 1);
    assert.equal(refreshCalls.length, 0);

    await rpc('reload_server');
    await new Promise((r) => setTimeout(r, 70));
    assert.deepEqual(refreshCalls, [MCP_SERVER_NAME]);

    // 3. Async RefreshMcpServers error surfaces via bootstrap/update_status and clears on retry
    refreshError = new Error('HTTP 503');
    await rpc('reload_server');
    await new Promise((r) => setTimeout(r, 70));
    assert.match((await rpc('bootstrap')).lastReloadError || '', /503/);
    assert.match((await rpc('update_status')).lastReloadError || '', /503/);

    refreshError = null;
    await rpc('reload_server');
    assert.equal('lastReloadError' in (await rpc('update_status')), false);
    await new Promise((r) => setTimeout(r, 70));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('runServerReload: verifies version after backoff and handles UI/metadata/failure fallbacks', async () => {
  const noSleep = async () => {};
  assert.equal(formatReloadSuccess('0.2.6', true, false), '后端已重载至 v0.2.6，关闭并重开便签面板即可加载新版界面');
  assert.equal(formatReloadSuccess('0.2.6', false, false), '后端已重载至 v0.2.6');
  assert.match(formatReloadSuccess('0.2.6', true, true), /关闭并重开便签面板.*重启客户端或在插件管理页停用后重新启用/);

  // 1. Transient error -> old version -> new version
  let n = 0;
  const ok = await runServerReload(
    { targetVersion: '0.2.6', previousVersion: '0.2.5', uiChanged: true },
    {
      sleep: noSleep,
      backoffMs: [1, 1, 1],
      callReload: async () => ({ ok: true, scheduled: true, previousVersion: '0.2.5', targetVersion: '0.2.6', uiChanged: true }),
      bootstrap: async () => {
        n += 1;
        if (n === 1) throw new Error('restarting');
        return { updateNotice: { currentVersion: n === 2 ? '0.2.5' : '0.2.6' } };
      },
    },
  );
  assert.equal(ok.state.phase, 'reloaded');
  assert.equal(ok.state.message, '后端已重载至 v0.2.6，关闭并重开便签面板即可加载新版界面');

  // 2. Immediate LS offline fallback & async lastReloadError fast-fail & timeout fallback
  const offline = await runServerReload(
    { targetVersion: '0.2.6' },
    { sleep: noSleep, callReload: async () => ({ ok: false, scheduled: false, previousVersion: '0.2.5', error: 'LS offline' }), bootstrap: async () => ({}) },
  );
  assert.equal(offline.state.phase, 'failed');
  assert.match(offline.state.message || '', /重启客户端或在插件管理页停用后重新启用/);

  let polls = 0;
  const asyncErr = await runServerReload(
    { targetVersion: '0.2.6', previousVersion: '0.2.5' },
    {
      sleep: noSleep,
      backoffMs: [1, 1, 1],
      callReload: async () => ({ ok: true, scheduled: true, previousVersion: '0.2.5', targetVersion: '0.2.6' }),
      bootstrap: async () => {
        polls += 1;
        return { updateNotice: { currentVersion: '0.2.5' }, lastReloadError: 'HTTP 500' };
      },
    },
  );
  assert.equal(polls, 1);
  assert.equal(asyncErr.state.phase, 'failed');
  assert.match(asyncErr.state.message || '', /500.*重启客户端或在插件管理页停用后重新启用/);

  const timeout = await runServerReload(
    { targetVersion: '0.2.6', previousVersion: '0.2.5' },
    {
      sleep: noSleep,
      backoffMs: [1, 1],
      callReload: async () => ({ ok: true, scheduled: true, previousVersion: '0.2.5', targetVersion: '0.2.6' }),
      bootstrap: async () => ({ updateNotice: { currentVersion: '0.2.5' } }),
    },
  );
  assert.equal(timeout.state.phase, 'failed');
  assert.match(timeout.state.message || '', /0\.2\.5.*重启客户端或在插件管理页停用后重新启用/);
});
