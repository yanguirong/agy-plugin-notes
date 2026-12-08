import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { APP_MIME_TYPE, APP_RESOURCE_URI, NO_WORKSPACE_VALUE, TASK_DISPATCH_MARK } from '../src/shared/constants.ts';
import { createAssetStore } from '../src/server/asset-store.ts';
import { detectDshNotes, importFromDsh } from '../src/server/dsh-importer.ts';
import {
  createLsClient,
  discoverLsEndpoint,
  parseLsCommandLine,
} from '../src/server/ls-client.ts';
import { createNotesMcpServer } from '../src/server/mcp-tools.ts';
import { createNoteStore } from '../src/server/note-store.ts';
import {
  createProjectResolver,
  decodeWorkspaceUriToPath,
  normalizeRawProject,
} from '../src/server/project-resolver.ts';
import {
  applyScheduleDispatch,
  isNoteScheduleDue,
  nextFireAt,
  scheduleBlockReason,
} from '../src/server/schedule.ts';
import { createBackgroundScheduler } from '../src/server/scheduler.ts';
import { buildTaskDispatchMessage, createTaskDispatcher, resolveAgyDispatchModel } from '../src/server/task-dispatch.ts';
import { createWebdavSync } from '../src/server/webdav-sync.ts';

function makeTempDir(prefix) {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('ls-client: parses command lines and discovers hub_*.json prioritizing ppid', async () => {
  const parsed = parseLsCommandLine(
    '"C:\\app\\language_server.exe" --http_port=58650 --csrf_token="tok-123"',
  );
  assert.equal(parsed.isCandidate, true);
  assert.equal(parsed.port, 58650);
  assert.equal(parsed.csrfToken, 'tok-123');

  const tmp = makeTempDir('agy-notes-ls-');
  try {
    const daemonDir = path.join(tmp, 'daemon');
    mkdirSync(daemonDir, { recursive: true });
    writeFileSync(
      path.join(daemonDir, 'hub_41001.json'),
      JSON.stringify({ pid: 1001, httpPort: 41001, csrfToken: 'tok-other' }),
    );
    writeFileSync(
      path.join(daemonDir, 'hub_41002.json'),
      JSON.stringify({ pid: 2002, httpPort: 41002, csrfToken: 'tok-ppid' }),
    );
    writeFileSync(
      path.join(daemonDir, 'hub_41003.json'),
      JSON.stringify({ pid: 9999, httpPort: 41003, csrfToken: 'tok-dead' }),
    );

    const probedUrls = [];
    const ep = await discoverLsEndpoint({
      env: {},
      ppid: 2002,
      daemonDirs: [daemonDir],
      isPidAliveFn: (pid) => pid === 1001 || pid === 2002,
      fetchFn: async (url) => {
        probedUrls.push(String(url));
        return new Response(JSON.stringify({ userStatus: { name: 'ok' } }), { status: 200 });
      },
    });

    assert.ok(ep);
    assert.equal(ep.addr, '127.0.0.1:41002');
    assert.equal(ep.csrfToken, 'tok-ppid');
    assert.equal(
      probedUrls[0],
      'http://127.0.0.1:41002/exa.language_server_pb.LanguageServerService/GetUserStatus',
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('ls-client: calls ReadProject with {id} and ConversationService with Connect headers', async () => {
  const calls = [];
  const client = createLsClient({
    env: {
      ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:58650',
      ANTIGRAVITY_CSRF_TOKEN: 'csrf-abc',
    },
    fetchFn: async (url, init) => {
      const headers = init?.headers ?? {};
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ url: String(url), headers, body });

      if (String(url).endsWith('/ListProjects')) {
        return new Response(JSON.stringify({ projectIds: ['proj-1'] }), { status: 200 });
      }
      if (String(url).endsWith('/ReadProject')) {
        assert.equal(body.id, 'proj-1');
        return new Response(
          JSON.stringify({ project: { id: 'proj-1', name: 'demo-web-app' } }),
          { status: 200 },
        );
      }
      if (String(url).endsWith('/CreateConversation')) {
        assert.equal(headers['Connect-Protocol-Version'], '1');
        assert.equal(headers['x-antigravity-csrf-token'], 'csrf-abc');
        return new Response(
          JSON.stringify({
            conversation: {
              id: 'conv-123',
              state: { runState: 'RUN_STATE_RUNNING' },
            },
          }),
          { status: 200 },
        );
      }
      if (String(url).endsWith('/GetConversation')) {
        return new Response(
          JSON.stringify({
            id: 'conv-123',
            state: { runState: 'RUN_STATE_IDLE', summary: 'Finished cleanly' },
          }),
          { status: 200 },
        );
      }
      if (String(url).endsWith('/GetUserStatus')) {
        return new Response(
          JSON.stringify({
            userStatus: {
              cascadeModelConfigData: {
                clientModelConfigs: [
                  {
                    label: 'Gemini 4 Hydrogen (High)',
                    modelOrAlias: { model: 'MODEL_PLACEHOLDER_M525' },
                    tagTitle: 'New',
                    quotaInfo: { remainingFraction: 0.85 },
                    isRecommended: true,
                    supportsImages: true,
                  },
                  {
                    label: 'GPT-OSS 120B (Medium)',
                    modelOrAlias: { model: 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM' },
                    tagTitle: 'Notice',
                    quotaInfo: { remainingFraction: 1 },
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    },
  });

  const ids = await client.listProjectIds();
  assert.deepEqual(ids, ['proj-1']);
  const proj = await client.readProject('proj-1');
  assert.equal(proj?.name, 'demo-web-app');

  const models = await client.listAvailableModels();
  assert.equal(models.length, 2);
  assert.deepEqual(models[0], {
    id: 'MODEL_PLACEHOLDER_M525',
    label: 'Gemini 4 Hydrogen (High)',
    tagTitle: 'New',
    remainingFraction: 0.85,
    isRecommended: true,
    supportsImages: true,
  });
  assert.equal(models[1].id, 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM');

  const offlineClient = createLsClient({
    env: { ANTIGRAVITY_LS_ADDRESS: 'test.invalid' },
  });
  const fallbackModels = await offlineClient.listAvailableModels();
  assert.deepEqual(
    fallbackModels.map((m) => m.id),
    ['flash_lite', 'flash', 'pro'],
  );

  const conv = await client.createConversation({
    projectId: 'proj-1',
    title: 'Test',
    prompt: [{ text: 'hello' }],
  });
  assert.equal(conv.id, 'conv-123');
  const got = await client.getConversation('conv-123');
  assert.equal(got?.state?.runState, 'RUN_STATE_IDLE');
  assert.equal(got?.state?.summary, 'Finished cleanly');
});

test('project-resolver: decodes Windows URIs, filters sidecars, and resolves workspace paths', async () => {
  assert.equal(
    decodeWorkspaceUriToPath('file:///d%3A/projects/demo-web-app', 'win32'),
    'D:\\projects\\demo-web-app',
  );
  assert.equal(
    decodeWorkspaceUriToPath('file:///d%3A/projects/workspace/%E6%8F%92%E4%BB%B6', 'win32'),
    'D:\\projects\\workspace\\插件',
  );

  assert.equal(
    normalizeRawProject(
      { id: 'sidecar-1', name: 'usage-monitor/panel', sidecar: { sidecarId: 'usage-monitor/panel' } },
      'win32',
    ),
    null,
  );

  const tmp = makeTempDir('agy-notes-proj-');
  try {
    const projectsDir = path.join(tmp, 'projects');
    mkdirSync(projectsDir, { recursive: true });
    writeFileSync(
      path.join(projectsDir, 'p1.json'),
      JSON.stringify({
        id: 'e2994f91-0f9c-4d3a-bf2c-062d6b69195b',
        name: 'demo-web-app',
        projectResources: {
          resources: [
            {
              gitFolder: { folderUri: 'file:///d%3A/projects/demo-web-app', defaultBranch: 'master' },
            },
          ],
        },
        environments: {
          environments: [
            {
              id: 'env-wt-1',
              name: 'wt',
              resources: { resources: [{ folderUri: 'file:///C:/worktrees/demo-web-app/wt' }] },
            },
          ],
        },
      }),
    );

    const resolver = createProjectResolver({ projectsDir, platform: 'win32' });
    const list = await resolver.listProjects();
    assert.equal(list.length, 1);
    assert.equal(list[0].workspacePath, 'D:\\projects\\demo-web-app');

    const exact = await resolver.resolveWorkspaceToProject('d:\\projects\\DEMO-WEB-APP');
    assert.equal(exact.projectId, 'e2994f91-0f9c-4d3a-bf2c-062d6b69195b');
    assert.equal(exact.workspacePath, 'D:\\projects\\demo-web-app');

    const bare = await resolver.resolveWorkspaceToProject('demo-web-app');
    assert.equal(bare.projectId, 'e2994f91-0f9c-4d3a-bf2c-062d6b69195b');
    assert.equal(bare.workspacePath, 'D:\\projects\\demo-web-app');

    const sub = await resolver.resolveWorkspaceToProject('D:\\projects\\demo-web-app\\src\\views');
    assert.equal(sub.projectId, 'e2994f91-0f9c-4d3a-bf2c-062d6b69195b');
    assert.equal(sub.workspacePath, 'D:\\projects\\demo-web-app\\src\\views');

    const envMatch = await resolver.resolveWorkspaceToProject('c:/worktrees/demo-web-app/wt/');
    assert.equal(envMatch.projectId, 'e2994f91-0f9c-4d3a-bf2c-062d6b69195b');
    assert.equal(envMatch.environmentId, 'env-wt-1');
    assert.equal(envMatch.workspacePath, 'C:\\worktrees\\demo-web-app\\wt');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('task-dispatch & scheduler: dispatches, rolls back on error, respects soft gates & settles idle runs', async () => {
  const tmp = makeTempDir('agy-notes-sched-');
  try {
    const dataDir = path.join(tmp, 'data');
    const projectsDir = path.join(tmp, 'projects');
    mkdirSync(projectsDir, { recursive: true });
    writeFileSync(
      path.join(projectsDir, 'p1.json'),
      JSON.stringify({
        id: 'proj-demo',
        name: 'demo-web-app',
        projectResources: {
          resources: [{ folderUri: 'file:///d%3A/projects/demo-web-app' }],
        },
      }),
    );

    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();

    const img = await assetStore.saveImage({
      dataBase64: Buffer.from('fake-png-bytes').toString('base64'),
      mimeType: 'image/png',
    });

    const msg = buildTaskDispatchMessage({
      noteId: 'n1',
      title: 'Fix button',
      workspace: 'D:\\projects\\demo-web-app',
      attachments: [{ kind: 'image', ref: img.ref, absPath: assetStore.resolveAssetPath(img.ref) }],
    });
    assert.ok(msg.startsWith(`${TASK_DISPATCH_MARK} Fix button`));
    assert.ok(msg.includes('notes_get'));
    assert.ok(msg.includes('notes_task_report'));
    assert.ok(msg.includes(img.ref));

    let shouldFailCreate = true;
    let convState = 'RUN_STATE_RUNNING';
    let createdCount = 0;

    const fakeLs = {
      async getEndpoint() {
        return {
          addr: '127.0.0.1:58650',
          baseUrl: 'http://127.0.0.1:58650',
          csrfToken: 'tok',
          isDynamic: false,
        };
      },
      async callLanguageServer() {
        return {};
      },
      async callConversationService() {
        return {};
      },
      async listProjectIds() {
        return ['proj-demo'];
      },
      async readProject() {
        return null;
      },
      async createConversation(req) {
        if (shouldFailCreate) throw new Error('LS unavailable');
        createdCount += 1;
        assert.equal(req.projectId, 'proj-demo');
        assert.ok(req.title?.startsWith(TASK_DISPATCH_MARK));
        return { id: `conv-${createdCount}`, state: { runState: 'RUN_STATE_RUNNING' } };
      },
      async getConversation(id) {
        return { id, state: { runState: convState, summary: 'Auto-settled summary' } };
      },
      async refreshMcpServer() {},
    };

    const projectResolver = createProjectResolver({ projectsDir, platform: 'win32' });
    const dispatcher = createTaskDispatcher({
      noteStore,
      assetStore,
      lsClient: fakeLs,
      projectResolver,
    });

    const noWs = await noteStore.create({ title: 'No WS', text: 'x', laneStatus: 'todo' });
    const noWsRes = await dispatcher.executeTask(noWs.id);
    assert.equal(noWsRes.ok, false);
    if (!noWsRes.ok) assert.equal(noWsRes.reason, 'missing-workspace');

    const now = 1_800_000_000_000;
    const task = await noteStore.create({
      title: 'Scheduled task',
      text: `Check screenshot ![img](${img.ref})`,
      laneStatus: 'todo',
      workspace: 'D:\\projects\\demo-web-app',
      schedule: {
        enabled: true,
        mode: 'once',
        at: now - 10_000,
        nextAt: now - 10_000,
      },
    });

    const failRes = await dispatcher.executeTask(task.id);
    assert.equal(failRes.ok, false);
    assert.equal(noteStore.getLease(task.id), undefined);
    assert.equal(noteStore.get(task.id)?.lane?.status, 'todo');

    shouldFailCreate = false;
    const scheduler = createBackgroundScheduler({
      dataDir,
      noteStore,
      taskDispatcher: dispatcher,
      scheduleMath: { nextFireAt, isNoteScheduleDue, scheduleBlockReason, applyScheduleDispatch },
      lsClient: fakeLs,
      nowFn: () => now,
      enableTimers: false,
    });

    scheduler.start();
    assert.equal(scheduler.getStatus().isLeader, true);
    assert.equal(existsSync(path.join(dataDir, 'scheduler.lock')), true);

    await scheduler.tickSchedules(now);
    const runningNote = noteStore.get(task.id);
    assert.equal(runningNote.lane?.status, 'running');
    assert.equal(noteStore.getLease(task.id)?.sessionId, 'conv-1');
    assert.equal(runningNote.schedule?.enabled, false);

    await scheduler.pollActiveRuns(now);
    assert.equal(noteStore.get(task.id)?.lane?.status, 'running');

    convState = 'RUN_STATE_IDLE';
    await scheduler.pollActiveRuns(now + 1_000);
    assert.equal(noteStore.get(task.id)?.lane?.status, 'running');
    await scheduler.pollActiveRuns(now + 3_500);

    const settled = noteStore.get(task.id);
    assert.equal(settled.lane?.status, 'done');
    assert.equal(settled.lane?.run?.summary, 'Auto-settled summary');
    assert.equal(noteStore.getLease(task.id), undefined);

    await scheduler.stop();
    assert.equal(existsSync(path.join(dataDir, 'scheduler.lock')), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('task-dispatch & scheduler: strictly blocks unregistered workspace and auto-refreshes once added to AGY', async () => {
  const tmp = makeTempDir('agy-notes-unreg-ws-');
  try {
    const dataDir = path.join(tmp, 'data');
    const projectsDir = path.join(tmp, 'projects');
    mkdirSync(projectsDir, { recursive: true });
    writeFileSync(
      path.join(projectsDir, 'p1.json'),
      JSON.stringify({
        id: 'proj-demo',
        name: 'demo-web-app',
        projectResources: {
          resources: [{ folderUri: 'file:///d%3A/projects/demo-web-app' }],
        },
      }),
    );

    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();

    const createdRequests = [];
    const fakeLs = {
      async getEndpoint() {
        return {
          addr: '127.0.0.1:58650',
          baseUrl: 'http://127.0.0.1:58650',
          csrfToken: 'tok',
          isDynamic: false,
        };
      },
      async callLanguageServer() {
        return {};
      },
      async callConversationService() {
        return {};
      },
      async listProjectIds() {
        return [];
      },
      async readProject() {
        return null;
      },
      async listAvailableModels() {
        return [];
      },
      async createConversation(req) {
        createdRequests.push(req);
        return { id: `conv-${createdRequests.length}`, state: { runState: 'RUN_STATE_RUNNING' } };
      },
      async getConversation(id) {
        return { id, state: { runState: 'RUN_STATE_RUNNING' } };
      },
      async refreshMcpServer() {},
    };

    const projectResolver = createProjectResolver({ projectsDir, platform: 'win32' });
    // Warm project cache before adding caseH5
    assert.equal((await projectResolver.listProjects()).length, 1);

    const dispatcher = createTaskDispatcher({
      noteStore,
      assetStore,
      lsClient: fakeLs,
      projectResolver,
    });

    const now = 1_800_000_000_000;
    const unregTask = await noteStore.create({
      title: 'test',
      text: 'test',
      laneStatus: 'todo',
      workspace: 'D:\\projects\\caseH5',
      schedule: {
        enabled: true,
        mode: 'once',
        at: now - 5_000,
        nextAt: now - 5_000,
      },
    });

    // 1. Direct manual dispatch MUST reject without creating an Outside-of-Project conversation
    const blocked = await dispatcher.executeTask(unregTask.id, 'user');
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.reason, 'unregistered-workspace');
      assert.match(blocked.error ?? '', /caseH5/);
      assert.match(blocked.error ?? '', /Antigravity Projects/);
    }
    assert.equal(createdRequests.length, 0);
    assert.equal(noteStore.getLease(unregTask.id), undefined);
    assert.equal(noteStore.get(unregTask.id)?.lane?.status, 'todo');

    // 2. Scheduled dispatch MUST also reject and disable once-schedule cleanly
    const scheduler = createBackgroundScheduler({
      dataDir,
      noteStore,
      taskDispatcher: dispatcher,
      scheduleMath: { nextFireAt, isNoteScheduleDue, scheduleBlockReason, applyScheduleDispatch },
      lsClient: fakeLs,
      nowFn: () => now,
      enableTimers: false,
    });
    await scheduler.tickSchedules(now);
    assert.equal(createdRequests.length, 0);
    const afterTick = noteStore.get(unregTask.id);
    assert.equal(afterTick?.schedule?.enabled, false);
    assert.match(afterTick?.schedule?.lastResult ?? '', /未添加到 Antigravity/);

    // 3. Once user adds caseH5 to Antigravity (within 10s cache TTL), executeTask auto-refreshes and succeeds
    writeFileSync(
      path.join(projectsDir, 'p2.json'),
      JSON.stringify({
        id: 'proj-case-h5',
        name: 'caseH5',
        projectResources: {
          resources: [{ folderUri: 'file:///d%3A/projects/caseH5' }],
        },
      }),
    );

    const dispatched = await dispatcher.executeTask(unregTask.id, 'user');
    assert.equal(dispatched.ok, true);
    if (dispatched.ok) {
      assert.equal(dispatched.projectId, 'proj-case-h5');
      assert.equal(dispatched.conversationId, 'conv-1');
    }
    assert.equal(createdRequests.length, 1);
    assert.equal(createdRequests[0].projectId, 'proj-case-h5');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('mcp-tools: verifies ui:// resource, open_notes_board (<4KB), 8 notes_* tools, and notes_app_rpc', async () => {
  const tmp = makeTempDir('agy-notes-mcp-');
  try {
    const pluginRoot = path.join(tmp, 'plugin');
    const dataDir = path.join(tmp, 'data');
    mkdirSync(path.join(pluginRoot, 'dist'), { recursive: true });
    writeFileSync(path.join(pluginRoot, 'dist', 'app.html'), '<!doctype html><html><body>OK</body></html>');

    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();

    const projectResolver = createProjectResolver({ projectsDir: path.join(tmp, 'no-proj') });
    const dispatcher = createTaskDispatcher({ noteStore, assetStore, lsClient: null, projectResolver });
    const webdavSync = createWebdavSync({ dataDir, noteStore });
    const dshImporter = {
      detect: () => detectDshNotes(noteStore, path.join(tmp, 'no-dsh')),
      importAll: () => importFromDsh({ noteStore, assetStore, dshHome: path.join(tmp, 'no-dsh') }),
    };

    const server = createNotesMcpServer({
      pluginRoot,
      noteStore,
      assetStore,
      projectResolver,
      taskDispatcher: dispatcher,
      webdavSync,
      dshImporter,
      getSchedulerStatus: () => ({ isLeader: true, activeRunCount: 0, lastTickAt: null }),
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const resList = await client.listResources();
    const uiRes = resList.resources.find((r) => r.uri === APP_RESOURCE_URI);
    assert.ok(uiRes);
    assert.equal(uiRes.mimeType, APP_MIME_TYPE);

    const readRes = await client.readResource({ uri: APP_RESOURCE_URI });
    assert.equal(readRes.contents[0].mimeType, APP_MIME_TYPE);
    assert.match(String(readRes.contents[0].text), /OK/);

    const tools = await client.listTools();
    const openTool = tools.tools.find((t) => t.name === 'open_notes_board');
    assert.ok(openTool);
    assert.equal(openTool._meta?.ui?.resourceUri, APP_RESOURCE_URI);
    assert.deepEqual(openTool._meta?.['com.google.antigravity/ui']?.entrypoints, [
      { type: 'global', title: '智能便签' },
      { type: 'aux_pane', title: '智能便签' },
    ]);

    const openResult = await client.callTool({ name: 'open_notes_board', arguments: {} });
    assert.ok(JSON.stringify(openResult).length < 4096);
    assert.equal(openResult.structuredContent?.ok, true);

    const openWithWs = await client.callTool({
      name: 'open_notes_board',
      arguments: { view: 'kanban', workspace: 'D:\\projects\\alpha' },
    });
    assert.ok(JSON.stringify(openWithWs).length < 4096);
    assert.equal(openWithWs.structuredContent?.launch?.workspace, 'D:\\projects\\alpha');

    const created = await client.callTool({
      name: 'notes_create',
      arguments: {
        title: 'Agent Note',
        text: 'Body',
        laneStatus: 'todo',
        color: 'blue',
        workspace: 'D:\\projects\\alpha',
      },
    });
    const noteId = created.structuredContent.id;
    assert.equal(created.structuredContent.origin, 'agent');

    const unboundCreated = await client.callTool({
      name: 'notes_create',
      arguments: { title: 'Unbound Note', text: 'Plain' },
    });
    const unboundId = unboundCreated.structuredContent.id;

    const listed = await client.callTool({ name: 'notes_list', arguments: {} });
    assert.equal(listed.structuredContent.notes.length, 2);

    const listedNotesOnly = await client.callTool({
      name: 'notes_list',
      arguments: { kind: 'note' },
    });
    assert.deepEqual(
      listedNotesOnly.structuredContent.notes.map((n) => n.id),
      [unboundId],
    );

    const listedTasksOnly = await client.callTool({
      name: 'notes_list',
      arguments: { kind: 'task' },
    });
    assert.deepEqual(
      listedTasksOnly.structuredContent.notes.map((n) => n.id),
      [noteId],
    );

    const openWithBoth = await client.callTool({ name: 'open_notes_board', arguments: {} });
    assert.equal(openWithBoth.structuredContent?.activeCount, 2);
    assert.equal(openWithBoth.structuredContent?.wallNoteCount, 1);
    assert.equal(openWithBoth.structuredContent?.taskCount, 1);
    assert.equal(openWithBoth.structuredContent?.openTaskCount, 1);

    const listedAlpha = await client.callTool({
      name: 'notes_list',
      arguments: { workspace: 'd:/projects/alpha/' },
    });
    assert.deepEqual(
      listedAlpha.structuredContent.notes.map((n) => n.id),
      [noteId],
    );

    const listedByName = await client.callTool({
      name: 'notes_list',
      arguments: { workspace: 'alpha' },
    });
    assert.deepEqual(
      listedByName.structuredContent.notes.map((n) => n.id),
      [noteId],
    );

    const listedUnbound = await client.callTool({
      name: 'notes_list',
      arguments: { workspace: '__none__' },
    });
    assert.deepEqual(
      listedUnbound.structuredContent.notes.map((n) => n.id),
      [unboundId],
    );

    await client.callTool({ name: 'notes_delete', arguments: { note_id: unboundId } });

    const got = await client.callTool({ name: 'notes_get', arguments: { note_id: noteId } });
    assert.equal(got.structuredContent.title, 'Agent Note');

    const pinned = await client.callTool({
      name: 'notes_set_pinned',
      arguments: { note_id: noteId, pinned: true },
    });
    assert.equal(pinned.structuredContent.pinned, true);

    const setStatusDenied = await client.callTool({
      name: 'notes_task_set_status',
      arguments: { note_id: noteId, status: 'running' },
    });
    assert.equal(setStatusDenied.isError, true);

    const reportDenied = await client.callTool({
      name: 'notes_task_report',
      arguments: { note_id: noteId, ok: true, summary: 'nope' },
    });
    assert.equal(reportDenied.isError, true);

    await noteStore.grantTaskLease(noteId, 'sess-1', 'user');
    const setStatusOk = await client.callTool({
      name: 'notes_task_set_status',
      arguments: { note_id: noteId, status: 'running' },
    });
    assert.notEqual(setStatusOk.isError, true);

    const reportOk = await client.callTool({
      name: 'notes_task_report',
      arguments: { note_id: noteId, ok: true, summary: 'Done in test' },
    });
    assert.equal(reportOk.structuredContent.lane.status, 'done');

    await client.callTool({
      name: 'notes_app_rpc',
      arguments: {
        action: 'update_settings',
        payload: {
          patch: {
            defaultModel: 'pro',
            webdav: { url: 'https://dav.example.com', username: 'u', password: 'secret-pw' },
          },
        },
      },
    });
    const boot = await client.callTool({
      name: 'notes_app_rpc',
      arguments: { action: 'bootstrap' },
    });
    assert.equal(boot.structuredContent.settings.defaultModel, 'pro');
    assert.equal(boot.structuredContent.settings.webdav.hasPassword, true);
    assert.equal('password' in boot.structuredContent.settings.webdav, false);
    assert.deepEqual(
      boot.structuredContent.models.map((m) => m.id),
      ['flash_lite', 'flash', 'pro'],
    );

    const listedModels = await client.callTool({
      name: 'notes_app_rpc',
      arguments: { action: 'list_models' },
    });
    assert.deepEqual(
      listedModels.structuredContent.models.map((m) => m.id),
      ['flash_lite', 'flash', 'pro'],
    );
    assert.equal(readFileSync(path.join(dataDir, 'settings.json'), 'utf8').includes('secret-pw'), true);

    const delRes = await client.callTool({
      name: 'notes_delete',
      arguments: { note_id: noteId },
    });
    assert.equal(delRes.structuredContent.deleted, true);

    await Promise.all([client.close(), server.close()]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('mcp-tools: notes_create canonicalizes agent workspace paths & resolves projectId, and dispatch model fallback order', async () => {
  assert.equal(resolveAgyDispatchModel('MODEL_NOTE', 'MODEL_DEFAULT'), 'MODEL_NOTE');
  assert.equal(resolveAgyDispatchModel(undefined, 'MODEL_DEFAULT'), 'MODEL_DEFAULT');
  assert.equal(resolveAgyDispatchModel('', 'MODEL_DEFAULT'), 'MODEL_DEFAULT');
  assert.equal(resolveAgyDispatchModel(undefined, ''), undefined);

  const tmp = makeTempDir('agy-notes-ws-canon-');
  try {
    const pluginRoot = path.join(tmp, 'plugin');
    const dataDir = path.join(tmp, 'data');
    const projectsDir = path.join(tmp, 'projects');
    mkdirSync(path.join(pluginRoot, 'dist'), { recursive: true });
    mkdirSync(projectsDir, { recursive: true });
    writeFileSync(path.join(pluginRoot, 'dist', 'app.html'), '<!doctype html><html><body>OK</body></html>');
    writeFileSync(
      path.join(projectsDir, 'p1.json'),
      JSON.stringify({
        id: 'proj-notes',
        name: 'agy-plugin-notes',
        projectResources: {
          resources: [
            { gitFolder: { folderUri: 'file:///d%3A/Development/Projects/agy-plugin-notes' } },
          ],
        },
        environments: {
          environments: [
            {
              id: 'env-wt-1',
              name: 'wt',
              resources: { resources: [{ folderUri: 'file:///c%3A/worktrees/notes-wt' }] },
            },
          ],
        },
      }),
    );

    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();

    const projectResolver = createProjectResolver({ projectsDir, platform: 'win32' });
    const dispatcher = createTaskDispatcher({ noteStore, assetStore, lsClient: null, projectResolver });
    const webdavSync = createWebdavSync({ dataDir, noteStore });
    const dshImporter = {
      detect: () => detectDshNotes(noteStore, path.join(tmp, 'no-dsh')),
      importAll: () => importFromDsh({ noteStore, assetStore, dshHome: path.join(tmp, 'no-dsh') }),
    };

    const server = createNotesMcpServer({
      pluginRoot,
      noteStore,
      assetStore,
      projectResolver,
      taskDispatcher: dispatcher,
      webdavSync,
      dshImporter,
      getSchedulerStatus: () => ({ isLeader: true, activeRunCount: 0, lastTickAt: null }),
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    // Lowercase drive letter (Windows Active Workspaces format) -> canonical project path & projectId
    const createdLower = await client.callTool({
      name: 'notes_create',
      arguments: {
        title: 'Lower drive task',
        text: 'Body',
        laneStatus: 'todo',
        workspace: 'd:\\Development\\Projects\\agy-plugin-notes',
      },
    });
    assert.equal(createdLower.structuredContent.workspace, 'D:\\Development\\Projects\\agy-plugin-notes');
    assert.equal(createdLower.structuredContent.projectId, 'proj-notes');

    // Forward slashes + trailing slash -> canonical project path & projectId
    const createdSlash = await client.callTool({
      name: 'notes_create',
      arguments: {
        title: 'Slash task',
        text: 'Body',
        laneStatus: 'todo',
        workspace: 'D:/Development/Projects/agy-plugin-notes/',
      },
    });
    assert.equal(createdSlash.structuredContent.workspace, 'D:\\Development\\Projects\\agy-plugin-notes');
    assert.equal(createdSlash.structuredContent.projectId, 'proj-notes');

    // Bare project name -> full canonical project path & projectId
    const createdBare = await client.callTool({
      name: 'notes_create',
      arguments: {
        title: 'Bare name task',
        text: 'Body',
        laneStatus: 'todo',
        workspace: 'agy-plugin-notes',
      },
    });
    assert.equal(createdBare.structuredContent.workspace, 'D:\\Development\\Projects\\agy-plugin-notes');
    assert.equal(createdBare.structuredContent.projectId, 'proj-notes');

    // Worktree environment -> canonical env path + projectId + lane.environmentId
    const createdWt = await client.callTool({
      name: 'notes_create',
      arguments: {
        title: 'Worktree task',
        text: 'Body',
        laneStatus: 'todo',
        workspace: 'c:/worktrees/notes-wt/',
      },
    });
    assert.equal(createdWt.structuredContent.workspace, 'C:\\worktrees\\notes-wt');
    assert.equal(createdWt.structuredContent.projectId, 'proj-notes');
    assert.equal(createdWt.structuredContent.lane.environmentId, 'env-wt-1');

    await Promise.all([client.close(), server.close()]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('scheduler: auto-renews lease for long-running scheduled tasks beyond 30m and reaps after 30m inactivity', async () => {
  const tmp = makeTempDir('agy-notes-lease-renew-');
  try {
    const dataDir = path.join(tmp, 'data');
    const projectsDir = path.join(tmp, 'projects');
    mkdirSync(projectsDir, { recursive: true });
    writeFileSync(
      path.join(projectsDir, 'p1.json'),
      JSON.stringify({
        id: 'proj-demo',
        name: 'demo-web-app',
        projectResources: {
          resources: [{ folderUri: 'file:///d%3A/projects/demo-web-app' }],
        },
      }),
    );

    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();

    let createdCount = 0;
    let convMode = 'running'; // 'running' | 'idle' | 'error'
    let probeCount = 0;

    const fakeLs = {
      async getEndpoint() {
        return {
          addr: '127.0.0.1:58650',
          baseUrl: 'http://127.0.0.1:58650',
          csrfToken: 'tok',
          isDynamic: false,
        };
      },
      async callLanguageServer() {
        return {};
      },
      async callConversationService() {
        return {};
      },
      async listProjectIds() {
        return ['proj-demo'];
      },
      async readProject() {
        return null;
      },
      async createConversation() {
        createdCount += 1;
        return { id: `conv-${createdCount}`, state: { runState: 'RUN_STATE_RUNNING' } };
      },
      async getConversation(id) {
        probeCount += 1;
        if (convMode === 'error') throw new Error('LS temporarily unreachable');
        if (convMode === 'idle') {
          return { id, state: { runState: 'RUN_STATE_IDLE', summary: 'Long task completed' } };
        }
        return { id, state: { runState: 'RUN_STATE_RUNNING' } };
      },
      async refreshMcpServer() {},
    };

    const projectResolver = createProjectResolver({ projectsDir, platform: 'win32' });
    const dispatcher = createTaskDispatcher({
      noteStore,
      assetStore,
      lsClient: fakeLs,
      projectResolver,
    });

    const MIN = 60_000;
    const t0 = Date.now();
    const task = await noteStore.create({
      title: 'Long refactor task',
      text: 'Refactor module safely',
      laneStatus: 'todo',
      workspace: 'D:\\projects\\demo-web-app',
      schedule: { enabled: true, mode: 'interval', everyMin: 20 },
    });
    await noteStore.setSchedule(task.id, {
      enabled: true,
      mode: 'interval',
      everyMin: 20,
      nextAt: t0 - 1_000,
    });

    const scheduler = createBackgroundScheduler({
      dataDir,
      noteStore,
      taskDispatcher: dispatcher,
      scheduleMath: { nextFireAt, isNoteScheduleDue, scheduleBlockReason, applyScheduleDispatch },
      lsClient: fakeLs,
      nowFn: () => t0,
      enableTimers: false,
    });

    // 1. Initial dispatch at t0
    await scheduler.tickSchedules(t0);
    const dispatched = noteStore.get(task.id);
    const startedAt = dispatched.lane.run.startedAt;
    assert.equal(dispatched.lane.status, 'running');
    assert.equal(noteStore.getLease(task.id)?.sessionId, 'conv-1');
    assert.equal(createdCount, 1);

    // 2. Heartbeat at +25m keeps lease fresh; at +40m (>30m since startedAt) it must NOT reap or re-dispatch
    await scheduler.pollActiveRuns(startedAt + 25 * MIN);
    await scheduler.tickSchedules(startedAt + 40 * MIN);
    const stillRunning = noteStore.get(task.id);
    assert.equal(stillRunning.lane.status, 'running');
    assert.equal(noteStore.getLease(task.id)?.sessionId, 'conv-1');
    assert.equal(createdCount, 1);
    assert.equal(stillRunning.schedule.lastResult, '上一轮未结束，本轮跳过');

    // 3. Simulated restart/failover: a fresh scheduler has empty memory, at +60m it probes LS before reaping
    const schedulerAfterRestart = createBackgroundScheduler({
      dataDir,
      noteStore,
      taskDispatcher: dispatcher,
      scheduleMath: { nextFireAt, isNoteScheduleDue, scheduleBlockReason, applyScheduleDispatch },
      lsClient: fakeLs,
      nowFn: () => startedAt + 60 * MIN,
      enableTimers: false,
    });
    const probesBefore = probeCount;
    await schedulerAfterRestart.tickSchedules(startedAt + 60 * MIN);
    assert.ok(probeCount > probesBefore, 'should probe live conversation before reaping');
    assert.equal(noteStore.get(task.id)?.lane?.status, 'running');
    assert.equal(noteStore.getLease(task.id)?.sessionId, 'conv-1');
    assert.equal(createdCount, 1);

    // 4. If LS becomes unreachable for >= 30m after last confirmed heartbeat (+60m -> +91m), reaper settles to avoid deadlock
    convMode = 'error';
    await schedulerAfterRestart.tickSchedules(startedAt + 91 * MIN);
    const reaped = noteStore.get(task.id);
    assert.equal(reaped.lane.status, 'todo');
    assert.equal(reaped.lane.run.ok, false);
    assert.equal(reaped.lane.run.summary, '超时未收尾');
    assert.equal(noteStore.getLease(task.id), undefined);

    // 5. After restart, if session already transitioned to RUN_STATE_IDLE past 30m, settle cleanly as success (not timeout failure)
    convMode = 'running';
    await noteStore.setSchedule(task.id, {
      enabled: true,
      mode: 'interval',
      everyMin: 20,
      nextAt: startedAt + 92 * MIN,
    });
    await schedulerAfterRestart.tickSchedules(startedAt + 92 * MIN);
    const secondRunStart = noteStore.get(task.id).lane.run.startedAt;
    assert.equal(createdCount, 2);

    const schedulerIdleCheck = createBackgroundScheduler({
      dataDir,
      noteStore,
      taskDispatcher: dispatcher,
      scheduleMath: { nextFireAt, isNoteScheduleDue, scheduleBlockReason, applyScheduleDispatch },
      lsClient: fakeLs,
      nowFn: () => secondRunStart + 35 * MIN,
      enableTimers: false,
    });
    convMode = 'idle';
    await schedulerIdleCheck.tickSchedules(secondRunStart + 35 * MIN);
    const settledOk = noteStore.get(task.id);
    assert.equal(settledOk.lane.status, 'todo');
    assert.equal(settledOk.lane.run.ok, true);
    assert.equal(settledOk.lane.run.summary, 'Long task completed');
    assert.equal(noteStore.getLease(task.id), undefined);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('no-workspace: dispatches, schedules, and exposes MCP tools for No Project tasks without projectId', async () => {
  const tmp = makeTempDir('agy-notes-no-ws-');
  try {
    const dataDir = path.join(tmp, 'data');
    const projectsDir = path.join(tmp, 'projects');
    mkdirSync(projectsDir, { recursive: true }); // Zero registered projects

    const assetStore = createAssetStore(path.join(dataDir, 'assets'));
    const noteStore = createNoteStore({ dataDir, assetStore });
    await noteStore.init();

    const createdPayloads = [];
    const fakeLs = {
      async getEndpoint() {
        return {
          addr: '127.0.0.1:58650',
          baseUrl: 'http://127.0.0.1:58650',
          csrfToken: 'tok',
          isDynamic: false,
        };
      },
      async callLanguageServer() {
        return {};
      },
      async callConversationService() {
        return {};
      },
      async listProjectIds() {
        return [];
      },
      async readProject() {
        return null;
      },
      async listAvailableModels() {
        return [{ id: 'flash', label: 'Flash' }];
      },
      async createConversation(req) {
        createdPayloads.push(req);
        return {
          id: `conv-noproject-${createdPayloads.length}`,
          state: { runState: 'RUN_STATE_RUNNING' },
        };
      },
      async getConversation(id) {
        return { id, state: { runState: 'RUN_STATE_RUNNING' } };
      },
      async refreshMcpServer() {},
    };

    const projectResolver = createProjectResolver({ projectsDir, platform: 'win32' });
    const dispatcher = createTaskDispatcher({
      noteStore,
      assetStore,
      lsClient: fakeLs,
      projectResolver,
    });

    // 1. Prompt builder adapts copy when no workspace is bound
    const noWsPrompt = buildTaskDispatchMessage({
      noteId: 'n-1',
      title: '每日资讯汇总',
      workspace: NO_WORKSPACE_VALUE,
    });
    assert.ok(noWsPrompt.includes('执行环境：无工作区（No Project'));
    assert.ok(!noWsPrompt.includes('目标工作区路径'));
    assert.ok(!noWsPrompt.includes('在目标工作区完成'));

    // 2. Empty workspace STILL fails with missing-workspace (explicit opt-in guard)
    const unsetTask = await noteStore.create({
      title: 'Unset workspace task',
      text: 'Should require explicit selection',
      laneStatus: 'todo',
    });
    const unsetRes = await dispatcher.executeTask(unsetTask.id, 'user');
    assert.equal(unsetRes.ok, false);
    if (!unsetRes.ok) assert.equal(unsetRes.reason, 'missing-workspace');

    // 3. Explicit NO_WORKSPACE_VALUE dispatches cleanly with projectId/environmentId omitted
    const noWsTask = await noteStore.create({
      title: 'General research',
      text: 'Summarize latest trends',
      laneStatus: 'todo',
      workspace: NO_WORKSPACE_VALUE,
    });
    const dispatchRes = await dispatcher.executeTask(noWsTask.id, 'user');
    assert.equal(dispatchRes.ok, true);
    if (dispatchRes.ok) {
      assert.equal(dispatchRes.conversationId, 'conv-noproject-1');
      assert.equal(dispatchRes.projectId, undefined);
      assert.equal(dispatchRes.environmentId, undefined);
    }
    assert.equal(createdPayloads.length, 1);
    assert.equal(createdPayloads[0].projectId, undefined);
    assert.equal(createdPayloads[0].environmentId, undefined);
    assert.ok(createdPayloads[0].prompt[0].text.includes('执行环境：无工作区'));

    // 4. Scheduled No Project task fires cleanly via BackgroundScheduler
    const t0 = Date.now();
    const schedTask = await noteStore.create({
      title: 'Scheduled digest',
      text: 'Compile daily summary',
      laneStatus: 'todo',
      workspace: NO_WORKSPACE_VALUE,
      schedule: { enabled: true, mode: 'daily', time: '09:00' },
    });
    await noteStore.setSchedule(schedTask.id, {
      enabled: true,
      mode: 'daily',
      time: '09:00',
      nextAt: t0 - 1_000,
    });
    const scheduler = createBackgroundScheduler({
      dataDir,
      noteStore,
      taskDispatcher: dispatcher,
      scheduleMath: { nextFireAt, isNoteScheduleDue, scheduleBlockReason, applyScheduleDispatch },
      lsClient: fakeLs,
      nowFn: () => t0,
      enableTimers: false,
    });
    await scheduler.tickSchedules(t0);
    assert.equal(createdPayloads.length, 2);
    assert.equal(createdPayloads[1].projectId, undefined);
    assert.equal(noteStore.get(schedTask.id)?.lane?.status, 'running');
    assert.equal(noteStore.get(schedTask.id)?.schedule?.lastResult, '已派发');

    // 5. MCP tools: notes_create + notes_list handle NO_WORKSPACE_VALUE cleanly
    const webdavSync = createWebdavSync({ noteStore, assetStore, dataDir });
    const server = createNotesMcpServer({
      pluginRoot: tmp,
      noteStore,
      assetStore,
      projectResolver,
      lsClient: fakeLs,
      taskDispatcher: dispatcher,
      webdavSync,
      dshImporter: {
        detect: () => detectDshNotes(noteStore, path.join(tmp, 'no-dsh')),
        importAll: () => importFromDsh({ noteStore, assetStore, dshHome: path.join(tmp, 'no-dsh') }),
      },
      getSchedulerStatus: () => scheduler.getStatus(),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-no-ws', version: '1.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const createdNoWsTask = await client.callTool({
      name: 'notes_create',
      arguments: {
        title: 'MCP No Project task',
        text: 'Draft release announcement',
        laneStatus: 'todo',
        workspace: NO_WORKSPACE_VALUE,
      },
    });
    assert.equal(createdNoWsTask.structuredContent.workspace, NO_WORKSPACE_VALUE);
    assert.equal(createdNoWsTask.structuredContent.projectId, undefined);

    const createdPlainWithSentinel = await client.callTool({
      name: 'notes_create',
      arguments: {
        title: 'Plain note',
        text: 'Quick thought',
        workspace: NO_WORKSPACE_VALUE,
      },
    });
    assert.equal(createdPlainWithSentinel.structuredContent.workspace, undefined);

    const listedTasks = await client.callTool({
      name: 'notes_list',
      arguments: { kind: 'task', workspace: NO_WORKSPACE_VALUE },
    });
    const listText = listedTasks.content[0].text;
    assert.ok(listText.includes('MCP No Project task'));
    assert.ok(listText.includes('ws:none'));
    assert.ok(!listText.includes('ws:__none__'));
    assert.equal(
      listedTasks.structuredContent.notes.some((n) => n.title === 'Plain note'),
      false,
      'kind="task" must never return plain notes',
    );

    await Promise.all([client.close(), server.close()]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
