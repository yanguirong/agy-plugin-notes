import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createAssetStore, extractAssetRefsFromText } from '../src/server/asset-store.ts';
import {
  migrateLegacyDataDirIfNeeded,
  readJsonSafe,
  resolveDataDir,
  resolveLegacyDataDirs,
  writeJsonAtomic,
} from '../src/server/data-dir.ts';
import { detectDshNotes, importFromDsh } from '../src/server/dsh-importer.ts';
import { createNoteStore } from '../src/server/note-store.ts';
import {
  applyRunResult,
  applyScheduleDispatch,
  applyScheduleOverdue,
  isNoteScheduleDue,
  isScheduleOverdue,
  nextFireAt,
  normalizeSchedule,
  projectScheduleDates,
  scheduleBlockReason,
} from '../src/server/schedule.ts';
import { createWebdavSync, maxUpdatedAt } from '../src/server/webdav-sync.ts';
import { NO_WORKSPACE_VALUE } from '../src/shared/constants.ts';
import {
  PROJECT_FILTER_ALL,
  PROJECT_FILTER_NONE,
  buildProjectFilterOptions,
  isWorkspaceRegistered,
  matchesProjectFilter,
  normalizeWorkspacePathKey,
  resolveDefaultTaskWorkspace,
  resolveProjectIdForWorkspace,
  resolveWorkspaceFilterInput,
  resolveWorkspaceSelectState,
} from '../src/shared/project-filter.ts';
import {
  HOST_DEFAULT_MODEL_LABEL,
  formatDefaultModelOptionLabel,
  resolveModelDisplayName,
} from '../src/ui/components/tokens.ts';

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agy-notes-test-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('resolveDataDir honors AGY_NOTES_DATA_DIR override and decouples default dir from plugin_data', async () => {
  await withTempDir(async (fakeHome) => {
    const custom = path.join(fakeHome, 'custom-agy-notes');
    assert.equal(resolveDataDir({ AGY_NOTES_DATA_DIR: custom }, fakeHome), path.resolve(custom));

    const legacyAgyDir = path.join(fakeHome, '.gemini', 'antigravity');
    await mkdir(path.join(legacyAgyDir, 'plugin_data', 'agy-plugin-notes'), { recursive: true });
    const resolved = resolveDataDir(
      { PLUGIN_DATA: path.join(legacyAgyDir, 'plugin_data', 'agy-plugin-notes') },
      fakeHome,
    );
    assert.equal(resolved, path.join(fakeHome, '.agy-plugin-notes'));
  });
});

test('migrateLegacyDataDirIfNeeded copies legacy user data once without scheduler.lock or overwriting', async () => {
  await withTempDir(async (fakeHome) => {
    const targetDir = resolveDataDir({}, fakeHome);
    const legacyDir = path.join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'agy-plugin-notes');
    const legacyAssets = path.join(legacyDir, 'assets');
    await mkdir(legacyAssets, { recursive: true });

    const assetName = '11111111-1111-4111-8111-111111111111.png';
    await writeJsonAtomic(path.join(legacyDir, 'notes.json'), {
      version: 1,
      revision: 3,
      notes: [{ id: 'n1', title: 'Legacy note' }],
      leases: [],
    });
    await writeJsonAtomic(path.join(legacyDir, 'settings.json'), {
      version: 1,
      settings: { defaultTitle: 'My Title' },
    });
    await writeJsonAtomic(path.join(legacyDir, 'webdav-meta.json'), { version: 1, lastBackupOk: true });
    await writeJsonAtomic(path.join(legacyDir, 'scheduler.lock'), { instanceId: 'old', pid: 999 });
    await writeFile(path.join(legacyAssets, assetName), Buffer.from('png-bytes'));

    const legacyDirs = resolveLegacyDataDirs({}, fakeHome);
    const first = await migrateLegacyDataDirIfNeeded({ targetDir, legacyDirs });
    assert.equal(first.migratedFrom, path.resolve(legacyDir));
    assert.equal(first.copiedFiles, 4);

    assert.equal(existsSync(path.join(targetDir, 'notes.json')), true);
    assert.equal(existsSync(path.join(targetDir, 'settings.json')), true);
    assert.equal(existsSync(path.join(targetDir, 'webdav-meta.json')), true);
    assert.equal(existsSync(path.join(targetDir, 'assets', assetName)), true);
    assert.equal(existsSync(path.join(targetDir, 'scheduler.lock')), false);
    // Legacy source remains intact (non-destructive copy)
    assert.equal(existsSync(path.join(legacyDir, 'notes.json')), true);

    // Mutate target and confirm second run does not overwrite
    await writeJsonAtomic(path.join(targetDir, 'notes.json'), {
      version: 1,
      revision: 4,
      notes: [{ id: 'n2', title: 'New note' }],
      leases: [],
    });
    const second = await migrateLegacyDataDirIfNeeded({ targetDir, legacyDirs });
    assert.equal(second.migratedFrom, null);
    assert.equal(second.copiedFiles, 0);
    const after = await readJsonSafe(path.join(targetDir, 'notes.json'), null);
    assert.equal(after.notes[0].id, 'n2');
  });
});

test('migrateLegacyDataDirIfNeeded ignores lock-only or empty legacy directories', async () => {
  await withTempDir(async (fakeHome) => {
    const targetDir = resolveDataDir({}, fakeHome);
    const legacyDir = path.join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'agy-plugin-notes');
    await mkdir(path.join(legacyDir, 'assets'), { recursive: true });
    await writeJsonAtomic(path.join(legacyDir, 'scheduler.lock'), { instanceId: 'old', pid: 999 });

    const res = await migrateLegacyDataDirIfNeeded({
      targetDir,
      legacyDirs: resolveLegacyDataDirs({}, fakeHome),
    });
    assert.equal(res.migratedFrom, null);
    assert.equal(res.copiedFiles, 0);
    assert.equal(existsSync(targetDir), false);
  });
});

test('writeJsonAtomic + readJsonSafe + mtime external reload coherence', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'sample.json');
    await writeJsonAtomic(file, { hello: 'world', count: 1 });
    await writeJsonAtomic(file, { hello: 'world', count: 2 });
    const data = await readJsonSafe(file, null);
    assert.deepEqual(data, { hello: 'world', count: 2 });

    const assetStore = createAssetStore(path.join(dir, 'assets'));
    const storeA = createNoteStore({ dataDir: dir, assetStore });
    const storeB = createNoteStore({ dataDir: dir, assetStore });
    await storeA.init();
    await storeB.init();

    const created = await storeA.create({ title: 'Cross-process', text: 'body' });
    // Wait >= 15ms so mtimeMs differs on Windows NTFS/FAT
    await new Promise((r) => setTimeout(r, 20));
    const listB = storeB.list();
    assert.equal(listB.length, 1);
    assert.equal(listB[0].id, created.id);
  });
});

test('assetStore offloads inline data:image URLs and reads assets as dataUrl', async () => {
  await withTempDir(async (dir) => {
    const assetsDir = path.join(dir, 'assets');
    const assetStore = createAssetStore(assetsDir);
    const store = createNoteStore({ dataDir: dir, assetStore });
    await store.init();

    // 1x1 transparent PNG
    const pngB64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const note = await store.create({
      title: 'Inline image',
      text: `Look at ![pixel](data:image/png;base64,${pngB64}) and <img src="data:image/png;base64,${pngB64}" width="50%" />`,
    });

    assert.ok(!note.text.includes('data:image/'), 'inline base64 should be offloaded');
    const refs = extractAssetRefsFromText(note.text);
    assert.equal(refs.length, 2);
    assert.ok(refs[0].startsWith('notes-asset:'));

    const loaded = await assetStore.readAssetAsDataUrl(refs[0]);
    assert.ok(loaded);
    assert.equal(loaded.mimeType, 'image/png');
    assert.ok(loaded.dataUrl.startsWith('data:image/png;base64,'));
    assert.ok(existsSync(assetStore.resolveAssetPath(refs[0])));

    const savedFile = await assetStore.saveFile({
      dataBase64: Buffer.from('hello attachment', 'utf8').toString('base64'),
      fileName: 'report.txt',
    });
    assert.ok(savedFile.ref.startsWith('notes-file:'));
    const readFileAsset = await assetStore.readAssetAsDataUrl(savedFile.ref);
    assert.ok(readFileAsset);
    assert.equal(readFileAsset.mimeType, 'text/plain');
  });
});

test('noteStore CRUD, task lease, manual takeover, and recurring settle-to-todo', async () => {
  await withTempDir(async (dir) => {
    const assetStore = createAssetStore(path.join(dir, 'assets'));
    const store = createNoteStore({ dataDir: dir, assetStore });
    await store.init();

    const now = Date.now();
    const task = await store.create({
      title: 'Daily Check',
      text: 'Check logs',
      laneStatus: 'todo',
      workspace: 'D:/projects/demo-web-app',
      projectId: 'proj-1',
      schedule: normalizeSchedule({ enabled: true, mode: 'daily', time: '09:30' }, now),
    });

    assert.equal(task.lane?.status, 'todo');
    assert.ok(task.schedule && task.schedule.nextAt > now);

    // Phase 1 pending lease -> Phase 2 real conversationId rebind
    const pendingNote = await store.grantTaskLease(task.id, 'pending:req-1', 'user', 'proj-1');
    assert.equal(pendingNote?.lane?.status, 'running');
    assert.equal(pendingNote?.lane?.run?.conversationId, 'pending:req-1');

    const boundNote = await store.grantTaskLease(task.id, 'conv-1', 'user', 'proj-1');
    assert.equal(boundNote?.lane?.run?.conversationId, 'conv-1');
    assert.equal(store.getLease(task.id)?.sessionId, 'conv-1');

    await assert.rejects(
      () => store.grantTaskLease(task.id, 'conv-2', 'user', 'proj-1'),
      /active lease/,
    );

    // Recurring task settles back to 'todo' instead of 'done'
    const settled = await store.settleTaskRun(task.id, true, 'All clear', 'conv-1');
    assert.equal(settled?.lane?.status, 'todo');
    assert.equal(settled?.lane?.run?.ok, true);
    assert.equal(settled?.lane?.runs?.length, 1);
    assert.equal(store.getLease(task.id), undefined);

    // Manual lane change while running settles with 用户手动接管 and revokes lease
    await store.grantTaskLease(task.id, 'conv-3', 'user', 'proj-1');
    const takenOver = await store.moveLane(task.id, 'backlog');
    assert.equal(takenOver?.lane?.status, 'backlog');
    assert.equal(takenOver?.lane?.run?.summary, '用户手动接管');
    assert.equal(takenOver?.lane?.run?.ok, false);
    assert.equal(store.getLease(task.id), undefined);

    // Canceling task clears lane AND schedule
    const cleared = await store.update(task.id, { lane: { clear: true } });
    assert.equal(cleared?.lane, undefined);
    assert.equal(cleared?.schedule, undefined);
  });
});

test('schedule math, monthly clamping, soft gates, overdue, and 3-failure auto-disable', () => {
  // Monthly day 31 clamps to Feb 28 (non-leap year 2025)
  const feb1 = new Date(2025, 1, 1, 8, 0, 0, 0).getTime();
  const monthly = normalizeSchedule({ enabled: true, mode: 'monthly', monthDay: 31, time: '10:00' }, feb1);
  const nextDate = new Date(monthly.nextAt);
  assert.equal(nextDate.getFullYear(), 2025);
  assert.equal(nextDate.getMonth(), 1);
  assert.equal(nextDate.getDate(), 28);

  // Interval closed-form advancement
  const t0 = 1_700_000_000_000;
  const intervalSched = { enabled: true, mode: 'interval', everyMin: 15, nextAt: t0 };
  const after40m = nextFireAt(intervalSched, t0 + 40 * 60_000);
  assert.equal(after40m, t0 + 45 * 60_000);

  // Soft gate blocks backlog/done/failed, allows todo
  const baseNote = {
    id: 'n1',
    title: 'T',
    text: 'B',
    pinned: false,
    archived: false,
    color: 'yellow',
    origin: 'user',
    lane: { status: 'backlog' },
    schedule: intervalSched,
    createdAt: t0,
    updatedAt: t0,
  };
  assert.equal(scheduleBlockReason(baseNote), '待规划中，未派发');
  assert.equal(scheduleBlockReason({ ...baseNote, lane: { status: 'todo' } }), undefined);
  assert.equal(isNoteScheduleDue({ ...baseNote, lane: { status: 'todo' } }, t0), true);

  // Overdue (> 2h) disables 'once', advances recurring
  assert.equal(isScheduleOverdue(intervalSched, t0 + 2 * 3_600_000 + 1), true);
  const onceOverdue = applyScheduleOverdue({ enabled: true, mode: 'once', at: t0, nextAt: t0 }, t0 + 8_000_000);
  assert.equal(onceOverdue.enabled, false);

  // 3 consecutive failures auto-disable
  let s = { ...intervalSched, failureStreak: 0 };
  s = applyScheduleDispatch(s, 'dispatch-failed', t0);
  assert.equal(s.failureStreak, 1);
  assert.equal(s.enabled, true);
  s = applyScheduleDispatch(s, 'dispatch-failed', t0 + 60_000);
  assert.equal(s.failureStreak, 2);
  assert.equal(s.enabled, true);
  s = applyScheduleDispatch(s, 'dispatch-failed', t0 + 120_000);
  assert.equal(s.failureStreak, 3);
  assert.equal(s.enabled, false);

  // Run result failure streak
  const s2 = applyRunResult({ ...intervalSched, failureStreak: 2 }, false);
  assert.equal(s2?.enabled, false);

  // Project schedule dates for calendar
  const projected = projectScheduleDates(
    normalizeSchedule({ enabled: true, mode: 'daily', time: '09:00' }, t0),
    t0,
    10,
  );
  assert.ok(projected.length >= 9 && projected.length <= 11);
});

test('webdavSync backup, list, prune, watermark skip, and safety-backup-first restore', async () => {
  await withTempDir(async (dir) => {
    // In-memory mock WebDAV HTTP server
    const remoteFiles = new Map();
    const mkcolDirs = new Set();
    const server = http.createServer(async (req, res) => {
      const auth = req.headers.authorization;
      if (auth !== `Basic ${Buffer.from('alice:app-pass').toString('base64')}`) {
        res.writeHead(401).end('Unauthorized');
        return;
      }
      const reqPath = new URL(req.url, 'http://127.0.0.1').pathname;
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks).toString('utf8');

      if (req.method === 'MKCOL') {
        mkcolDirs.add(reqPath);
        res.writeHead(201).end();
        return;
      }
      if (req.method === 'PROPFIND') {
        if (!mkcolDirs.has(reqPath)) {
          res.writeHead(404).end();
          return;
        }
        const hrefs = [...remoteFiles.keys()]
          .filter((k) => k.startsWith(reqPath))
          .map((k) => `<D:response><D:href>${k}</D:href></D:response>`)
          .join('');
        res.writeHead(207, { 'Content-Type': 'application/xml' }).end(
          `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${hrefs}</D:multistatus>`,
        );
        return;
      }
      if (req.method === 'PUT') {
        remoteFiles.set(reqPath, body);
        res.writeHead(201).end();
        return;
      }
      if (req.method === 'GET') {
        const val = remoteFiles.get(reqPath);
        if (val === undefined) res.writeHead(404).end();
        else res.writeHead(200, { 'Content-Type': 'application/json' }).end(val);
        return;
      }
      if (req.method === 'DELETE') {
        remoteFiles.delete(reqPath);
        res.writeHead(204).end();
        return;
      }
      res.writeHead(405).end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const assetStore = createAssetStore(path.join(dir, 'assets'));
      const store = createNoteStore({ dataDir: dir, assetStore });
      await store.init();
      const webdav = createWebdavSync({ dataDir: dir, noteStore: store });

      const n1 = await store.create({ title: 'First', text: 'Before restore' });
      await store.updateSettings({
        webdav: {
          enabled: true,
          url: `http://127.0.0.1:${port}/dav/`,
          username: 'alice',
          password: 'app-pass',
          path: 'agy/notes/',
          intervalMin: 30,
          keep: 2,
        },
      });

      const pub = await store.getPublicSettings();
      assert.equal(pub.webdav.hasPassword, true);
      assert.equal('password' in pub.webdav, false);

      const testRes = await webdav.testConnection();
      assert.equal(testRes.ok, true);
      assert.equal(testRes.snapshotCount, 0);

      const b1 = await webdav.backupNow();
      assert.equal(b1.ok, true);

      // Modify notes locally, then restore first snapshot (should safety-backup first!)
      await store.create({ title: 'Second', text: 'Will be overwritten' });
      const b2 = await webdav.backupNow();
      assert.equal(b2.ok, true);
      assert.notEqual(b1.snapshot, b2.snapshot);

      const listed = await webdav.listBackups();
      assert.equal(listed.ok, true);
      assert.equal(listed.files.length, 2);

      // Listing with an override path must NOT mutate persisted settings
      const listedDraft = await webdav.listBackups({ path: 'draft/dir/' });
      assert.equal(listedDraft.ok, true);
      assert.equal(listedDraft.files.length, 0);
      assert.equal((await store.getSettings()).webdav.path, 'agy/notes/');

      // Restore b1 (1 note)
      const resRestore = await webdav.restore(b1.snapshot);
      assert.equal(resRestore.ok, true);
      assert.equal(resRestore.restored, 1);

      const afterRestore = await store.list();
      assert.equal(afterRestore.length, 1);
      assert.equal(afterRestore[0].id, n1.id);

      // Watermark should match maxUpdatedAt
      const st = await webdav.getStatus();
      assert.equal(st.watermark, maxUpdatedAt(afterRestore));
    } finally {
      server.close();
    }
  });
});

test('dsh-importer reads per-record {version, record} notes and copies assets read-only', async () => {
  await withTempDir(async (dir) => {
    const agyData = path.join(dir, 'agy-data');
    const mockDsh = path.join(dir, 'mock-dsh');
    const dshNotesDir = path.join(mockDsh, 'storages', 'notes', 'notes');
    const dshAssetsDir = path.join(mockDsh, 'notes-assets');
    await mkdir(dshNotesDir, { recursive: true });
    await mkdir(dshAssetsDir, { recursive: true });

    const imgFile = '11111111-1111-4111-8111-111111111111.png';
    await writeFile(path.join(dshAssetsDir, imgFile), Buffer.from([137, 80, 78, 71]));

    const runningNoteId = '22222222-2222-4222-8222-222222222222';
    await writeFile(
      path.join(dshNotesDir, `${runningNoteId}.json`),
      JSON.stringify({
        version: 1,
        record: {
          id: runningNoteId,
          title: 'Imported Task',
          text: `![](notes-asset:${imgFile})\nFix bug`,
          pinned: true,
          archived: false,
          color: 'blue',
          origin: 'user',
          workspace: 'D:\\projects\\demo-web-app',
          lane: {
            status: 'running',
            run: { startedAt: 1700000000000, by: 'user' },
          },
          createdAt: 1700000000000,
          updatedAt: 1700000001000,
        },
      }),
    );

    const assetStore = createAssetStore(path.join(agyData, 'assets'));
    const store = createNoteStore({ dataDir: agyData, assetStore });
    await store.init();

    const detected = await detectDshNotes(store, mockDsh);
    assert.equal(detected.available, true);
    assert.equal(detected.noteCount, 1);
    assert.equal(detected.assetCount, 1);
    assert.equal(detected.alreadyImportedCount, 0);

    const imported = await importFromDsh({
      noteStore: store,
      assetStore,
      dshHome: mockDsh,
      resolveProjectId: async (ws) => (ws.includes('demo-web-app') ? 'proj-demo' : undefined),
    });
    assert.equal(imported.imported, 1);
    assert.equal(imported.copiedAssets, 1);
    assert.equal(imported.unmatchedWorkspaces, undefined);

    const notes = await store.list();
    assert.equal(notes.length, 1);
    assert.equal(notes[0].projectId, 'proj-demo');
    assert.equal(notes[0].color, 'blue');
    // Orphaned 'running' state must be safely reset to 'todo' on import
    assert.equal(notes[0].lane?.status, 'todo');
    assert.equal(notes[0].lane?.run?.ok, false);

    // Verify asset copied with identical filename
    const assetData = await assetStore.readAssetAsDataUrl(`notes-asset:${imgFile}`);
    assert.ok(assetData);

    // Re-running detect reports alreadyImportedCount === 1
    const detectedAfter = await detectDshNotes(store, mockDsh);
    assert.equal(detectedAfter.alreadyImportedCount, 1);

    // Unmatched DSH workspaces should be reported deduplicated without breaking import
    await writeFile(
      path.join(dshNotesDir, 'dsh-note-unmatched.json'),
      JSON.stringify({
        version: 1,
        record: {
          id: 'dsh-note-unmatched',
          title: 'caseH5 task',
          text: 'test',
          color: 'yellow',
          workspace: 'D:\\projects\\caseH5',
          lane: { status: 'todo' },
          createdAt: 1710000001000,
          updatedAt: 1710000001000,
        },
      }),
    );
    const secondImport = await importFromDsh({
      noteStore: store,
      assetStore,
      dshHome: mockDsh,
      resolveProjectId: async (ws) => (ws.includes('demo-web-app') ? 'proj-demo' : undefined),
    });
    assert.deepEqual(secondImport.unmatchedWorkspaces, ['D:\\projects\\caseH5']);
    const unmatchedNote = store.get('dsh-note-unmatched');
    assert.equal(unmatchedNote?.workspace, 'D:\\projects\\caseH5');
    assert.equal(unmatchedNote?.projectId, undefined);
  });
});

test('project-filter: normalizes paths, disambiguates duplicate names, and matches worktrees/subfolders/unbound', () => {
  assert.equal(
    normalizeWorkspacePathKey('file:///D%3A/Projects/Demo-App///'),
    'd:/projects/demo-app',
  );
  assert.equal(
    normalizeWorkspacePathKey('C:\\Work\\Demo-App\\'),
    'c:/work/demo-app',
  );

  const projects = [
    {
      id: 'proj-demo',
      projectId: 'proj-demo',
      name: 'demo-app',
      workspacePath: 'D:\\Projects\\demo-app',
      environments: [
        { id: 'env-wt', name: 'wt', workspacePath: 'C:\\worktrees\\demo-wt' },
      ],
    },
    {
      id: 'proj-work-api',
      projectId: 'proj-work-api',
      name: 'api',
      workspacePath: 'C:\\work\\api',
    },
    {
      id: 'proj-lab-api',
      projectId: 'proj-lab-api',
      name: 'api',
      workspacePath: 'D:\\lab\\api',
    },
  ];

  const baseNote = {
    title: 't',
    text: '',
    pinned: false,
    archived: false,
    color: 'yellow',
    origin: 'user',
    createdAt: 1,
    updatedAt: 1,
  };

  const notes = [
    { ...baseNote, id: 'n-exact', workspace: 'd:/projects/demo-app', lane: { status: 'todo' } },
    { ...baseNote, id: 'n-sub', workspace: 'D:\\Projects\\demo-app\\packages\\ui', lane: { status: 'running' } },
    { ...baseNote, id: 'n-wt', workspace: 'C:\\worktrees\\demo-wt', lane: { status: 'backlog' } },
    { ...baseNote, id: 'n-pid', projectId: 'proj-work-api' },
    { ...baseNote, id: 'n-legacy', workspace: 'E:\\legacy\\standalone' },
    { ...baseNote, id: 'n-unbound' },
    { ...baseNote, id: 'n-arch', workspace: 'D:\\lab\\api', archived: true, lane: { status: 'done' } },
  ];

  const wallScope = buildProjectFilterOptions(projects, notes);
  assert.equal(wallScope.totalCount, 6);
  assert.equal(wallScope.unboundCount, 1);

  const labels = wallScope.options.map((o) => o.label);
  assert.ok(labels.includes('work/api'));
  assert.ok(labels.includes('lab/api'));
  assert.ok(labels.includes('standalone'));

  const demoOpt = wallScope.options.find((o) => o.projectId === 'proj-demo');
  assert.ok(demoOpt);
  assert.equal(demoOpt.count, 3);

  // Kanban scope counts only active task notes while retaining all options
  const kanbanScope = buildProjectFilterOptions(
    projects,
    notes,
    (n) => !n.archived && Boolean(n.lane),
  );
  assert.equal(kanbanScope.totalCount, 3);
  assert.equal(kanbanScope.unboundCount, 0);
  assert.equal(kanbanScope.options.find((o) => o.projectId === 'proj-demo')?.count, 3);
  assert.equal(kanbanScope.options.find((o) => o.projectId === 'proj-work-api')?.count, 0);

  // Filter matching
  const demoFilter = resolveWorkspaceFilterInput('demo-app', wallScope.options);
  assert.equal(demoFilter, demoOpt.value);
  assert.deepEqual(
    notes.filter((n) => !n.archived && matchesProjectFilter(n, demoFilter, wallScope.options)).map((n) => n.id),
    ['n-exact', 'n-sub', 'n-wt'],
  );

  const workApiFilter = resolveWorkspaceFilterInput('C:\\work\\api', wallScope.options);
  assert.deepEqual(
    notes.filter((n) => !n.archived && matchesProjectFilter(n, workApiFilter, wallScope.options)).map((n) => n.id),
    ['n-pid'],
  );

  assert.deepEqual(
    notes.filter((n) => !n.archived && matchesProjectFilter(n, PROJECT_FILTER_NONE, wallScope.options)).map((n) => n.id),
    ['n-unbound'],
  );

  assert.equal(
    notes.filter((n) => !n.archived && matchesProjectFilter(n, PROJECT_FILTER_ALL, wallScope.options)).length,
    6,
  );
});

test('project-filter: resolveWorkspaceSelectState preserves exact select invariant across casing/slashes/URIs/names', () => {
  const projects = [
    {
      id: 'proj-notes',
      projectId: 'proj-notes',
      name: 'agy-plugin-notes',
      workspacePath: 'D:\\Development\\Projects\\agy-plugin-notes',
      environments: [
        { id: 'env-wt', name: 'wt', workspacePath: 'C:\\worktrees\\notes-wt' },
      ],
    },
    {
      id: 'proj-work-api',
      projectId: 'proj-work-api',
      name: 'api',
      workspacePath: 'C:\\work\\api',
    },
    {
      id: 'proj-lab-api',
      projectId: 'proj-lab-api',
      name: 'api',
      workspacePath: 'D:\\lab\\api',
    },
  ];

  // Lowercase drive letter (typical Windows agent workspace path) matches canonical project without duplicating
  const lowerDrive = resolveWorkspaceSelectState(projects, 'd:\\Development\\Projects\\agy-plugin-notes');
  assert.equal(lowerDrive.selectedValue, 'D:\\Development\\Projects\\agy-plugin-notes');
  assert.equal(lowerDrive.options.length, 3);
  assert.ok(lowerDrive.options.some((o) => o.path === lowerDrive.selectedValue));

  // Forward slashes + trailing slash + file:// URI all match canonical option
  for (const variant of [
    'D:/Development/Projects/agy-plugin-notes/',
    'file:///d%3A/Development/Projects/agy-plugin-notes',
    '  d:\\development\\projects\\agy-plugin-notes\\  ',
    'agy-plugin-notes',
  ]) {
    const res = resolveWorkspaceSelectState(projects, variant);
    assert.equal(res.selectedValue, 'D:\\Development\\Projects\\agy-plugin-notes', `variant=${variant}`);
    assert.equal(res.options.length, 3, `no duplicate for variant=${variant}`);
    assert.ok(res.options.some((o) => o.path === res.selectedValue));
  }

  // Ambiguous bare name falls back to its own selectable option and is flagged unregistered
  const ambiguous = resolveWorkspaceSelectState(projects, 'api');
  assert.equal(ambiguous.selectedValue, 'api');
  const ambiguousOpt = ambiguous.options.find((o) => o.path === 'api');
  assert.ok(ambiguousOpt);
  assert.equal(ambiguousOpt?.unregistered, true);

  // Unregistered directory path (e.g. DSH-imported caseH5) is explicitly marked unregistered
  const unreg = resolveWorkspaceSelectState(projects, 'D:\\projects\\caseH5');
  assert.equal(unreg.selectedValue, 'D:\\projects\\caseH5');
  const unregOpt = unreg.options.find((o) => o.path === 'D:\\projects\\caseH5');
  assert.ok(unregOpt);
  assert.equal(unregOpt?.unregistered, true);
  assert.equal(unregOpt?.projectId, undefined);
  assert.equal(isWorkspaceRegistered(projects, 'D:\\projects\\caseH5'), false);
  assert.equal(isWorkspaceRegistered(projects, 'D:\\projects\\caseH5', 'stale-project-id'), false);

  // Subfolder & worktree paths stay selectable, resolve parent projectId, and are NOT marked unregistered
  const sub = resolveWorkspaceSelectState(projects, 'D:\\Development\\Projects\\agy-plugin-notes\\src\\ui');
  assert.equal(sub.selectedValue, 'D:\\Development\\Projects\\agy-plugin-notes\\src\\ui');
  const subOpt = sub.options.find((o) => o.path === sub.selectedValue);
  assert.ok(subOpt);
  assert.equal(subOpt?.projectId, 'proj-notes');
  assert.equal(subOpt?.unregistered, undefined);
  assert.equal(resolveProjectIdForWorkspace(projects, sub.selectedValue), 'proj-notes');
  assert.equal(isWorkspaceRegistered(projects, sub.selectedValue), true);
  assert.equal(isWorkspaceRegistered(projects, 'c:/worktrees/notes-wt/'), true);

  // buildProjectFilterOptions distinguishes registered AGY projects from unregistered note-only workspaces
  const filterRes = buildProjectFilterOptions(projects, [
    {
      id: 'n-unreg',
      title: 'caseH5',
      text: '',
      pinned: false,
      archived: false,
      color: 'yellow',
      origin: 'user',
      workspace: 'D:\\projects\\caseH5',
      createdAt: 1,
      updatedAt: 1,
    },
  ]);
  assert.equal(filterRes.options.find((o) => o.projectId === 'proj-notes')?.registered, true);
  assert.equal(filterRes.options.find((o) => o.workspacePath === 'D:\\projects\\caseH5')?.registered, false);

  assert.equal(resolveProjectIdForWorkspace(projects, 'c:/worktrees/notes-wt/'), 'proj-notes');
  assert.equal(resolveProjectIdForWorkspace(projects, 'd:\\Development\\Projects\\agy-plugin-notes'), 'proj-notes');
  assert.equal(resolveProjectIdForWorkspace(projects, 'agy-plugin-notes'), 'proj-notes');

  // Empty workspace selects empty placeholder
  const empty = resolveWorkspaceSelectState(projects, '');
  assert.equal(empty.selectedValue, '');
});

test('tokens: formats Settings host default and Editor inherited default model labels', () => {
  const models = [
    { id: 'MODEL_NEON_HIGH', label: 'Gemini 4 Neon (High)', tagTitle: 'New' },
    { id: 'MODEL_CLAUDE_OPUS', label: 'Claude Opus 5.5 (High)' },
  ];

  assert.equal(HOST_DEFAULT_MODEL_LABEL, '跟随宿主默认');
  assert.equal(resolveModelDisplayName('MODEL_NEON_HIGH', models), 'Gemini 4 Neon (High)');
  assert.equal(formatDefaultModelOptionLabel('MODEL_NEON_HIGH', models), '默认（Gemini 4 Neon (High)）');
  assert.equal(formatDefaultModelOptionLabel('', models), '默认（跟随宿主）');
  assert.equal(formatDefaultModelOptionLabel(undefined, models), '默认（跟随宿主）');
  assert.equal(formatDefaultModelOptionLabel('pro', []), '默认（Pro）');
  assert.equal(formatDefaultModelOptionLabel('MODEL_LEGACY_X', models), '默认（MODEL_LEGACY_X）');
});

test('no-workspace: project-filter and note-store keep NO_WORKSPACE_VALUE clean and bucketed under unbound', async () => {
  const projects = [
    {
      id: 'proj-notes',
      projectId: 'proj-notes',
      name: 'agy-plugin-notes',
      workspacePath: 'D:\\Development\\Projects\\agy-plugin-notes',
    },
  ];

  // Select state preserves NO_WORKSPACE_VALUE without injecting an unregistered option
  const sel = resolveWorkspaceSelectState(projects, NO_WORKSPACE_VALUE);
  assert.equal(sel.selectedValue, NO_WORKSPACE_VALUE);
  assert.equal(sel.options.length, 1);
  assert.equal(sel.options.some((o) => o.path === NO_WORKSPACE_VALUE), false);
  assert.equal(resolveDefaultTaskWorkspace(projects, NO_WORKSPACE_VALUE), NO_WORKSPACE_VALUE);
  assert.equal(resolveProjectIdForWorkspace(projects, NO_WORKSPACE_VALUE), null);
  assert.equal(isWorkspaceRegistered(projects, NO_WORKSPACE_VALUE), false);

  // Filter options group no-workspace tasks under unboundCount rather than a bogus project entry
  const noWsTask = {
    id: 't-none',
    title: 'Daily digest',
    text: '',
    pinned: false,
    archived: false,
    color: 'blue',
    origin: 'user',
    lane: { status: 'todo' },
    workspace: NO_WORKSPACE_VALUE,
    createdAt: 1,
    updatedAt: 1,
  };
  const projectTask = {
    id: 't-proj',
    title: 'Fix bug',
    text: '',
    pinned: false,
    archived: false,
    color: 'yellow',
    origin: 'user',
    lane: { status: 'todo' },
    workspace: 'D:\\Development\\Projects\\agy-plugin-notes',
    projectId: 'proj-notes',
    createdAt: 2,
    updatedAt: 2,
  };
  const kanbanScope = buildProjectFilterOptions(projects, [noWsTask, projectTask], (n) => !n.archived && Boolean(n.lane));
  assert.equal(kanbanScope.options.length, 1);
  assert.equal(kanbanScope.unboundCount, 1);
  assert.equal(kanbanScope.totalCount, 2);
  assert.equal(matchesProjectFilter(noWsTask, PROJECT_FILTER_NONE, kanbanScope.options), true);
  assert.equal(matchesProjectFilter(noWsTask, kanbanScope.options[0].value, kanbanScope.options), false);
  assert.equal(matchesProjectFilter(projectTask, PROJECT_FILTER_NONE, kanbanScope.options), false);

  // NoteStore enforces clean invariants: tasks preserve '__none__' without stale projectId/environmentId;
  // plain notes strip '__none__' cleanly.
  await withTempDir(async (dir) => {
    const store = createNoteStore({ dataDir: dir });
    await store.init();

    const plain = await store.create({
      title: 'Plain memo',
      text: 'body',
      workspace: NO_WORKSPACE_VALUE,
    });
    assert.equal(plain.workspace, undefined);

    const task = await store.create({
      title: 'Research task',
      text: 'Summarize news',
      lane: { status: 'todo', environmentId: 'env-old' },
      workspace: 'D:\\Development\\Projects\\agy-plugin-notes',
      projectId: 'proj-notes',
    });
    assert.equal(task.projectId, 'proj-notes');
    assert.equal(task.lane?.environmentId, 'env-old');

    const switched = await store.update(task.id, { workspace: NO_WORKSPACE_VALUE });
    assert.equal(switched?.workspace, NO_WORKSPACE_VALUE);
    assert.equal(switched?.projectId, undefined);
    assert.equal(switched?.lane?.environmentId, undefined);

    // Turning a no-workspace task back into a plain note clears the sentinel
    const demoted = await store.update(task.id, { lane: { clear: true } });
    assert.equal(demoted?.lane, undefined);
    assert.equal(demoted?.workspace, undefined);
  });
});
