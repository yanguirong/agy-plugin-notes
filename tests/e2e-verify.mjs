import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PLUGIN_ROOT = path.resolve(import.meta.dirname, '..');
const SERVER_ENTRY = path.join(PLUGIN_ROOT, 'dist', 'mcp-server.mjs');
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function parseRpcResult(res) {
  assert.equal(Boolean(res.isError), false, `Unexpected tool error: ${JSON.stringify(res)}`);
  if (res.structuredContent && typeof res.structuredContent === 'object') {
    return res.structuredContent;
  }
  const text = res.content?.find((c) => c.type === 'text')?.text ?? '';
  return text ? JSON.parse(text) : null;
}

test('e2e stdio: dist/mcp-server.mjs protocol, tools, resources, and DSH import', async () => {
  const tempDataDir = mkdtempSync(path.join(os.tmpdir(), 'agy-notes-e2e-'));
  const tempDshHome = mkdtempSync(path.join(os.tmpdir(), 'agy-notes-dsh-fixture-'));
  const dshNotesDir = path.join(tempDshHome, 'storages', 'notes', 'notes');
  const dshAssetsDir = path.join(tempDshHome, 'notes-assets');
  mkdirSync(dshNotesDir, { recursive: true });
  mkdirSync(dshAssetsDir, { recursive: true });

  const fixtureAsset = '11111111-1111-4111-8111-111111111111.png';
  writeFileSync(path.join(dshAssetsDir, fixtureAsset), Buffer.from(TINY_PNG_BASE64, 'base64'));
  writeFileSync(
    path.join(dshNotesDir, '22222222-2222-4222-8222-222222222222.json'),
    JSON.stringify({
      version: 1,
      record: {
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Fixture Imported Note',
        text: `![img](notes-asset:${fixtureAsset})\nImported fixture body`,
        pinned: false,
        archived: false,
        color: 'yellow',
        origin: 'user',
        createdAt: 1700000000000,
        updatedAt: 1700000001000,
        lane: { status: 'todo' },
      },
    }),
  );

  const transport = new StdioClientTransport({
    command: 'node',
    args: [SERVER_ENTRY],
    cwd: PLUGIN_ROOT,
    env: {
      ...process.env,
      AGY_NOTES_DATA_DIR: tempDataDir,
      DSH_HOME: tempDshHome,
    },
    stderr: 'pipe',
  });

  const client = new Client({ name: 'e2e-verifier', version: '0.1.0' });
  try {
    await client.connect(transport);

    // 1. Verify ui:// resource
    const { resources } = await client.listResources();
    const uiResMeta = resources.find((r) => r.uri === 'ui://agy-plugin-notes/app.html');
    assert.ok(uiResMeta, 'ui://agy-plugin-notes/app.html should be registered');
    assert.equal(uiResMeta.mimeType, 'text/html;profile=mcp-app');

    const readRes = await client.readResource({ uri: 'ui://agy-plugin-notes/app.html' });
    const htmlItem = readRes.contents?.[0];
    assert.ok(htmlItem && 'text' in htmlItem);
    assert.equal(htmlItem.mimeType, 'text/html;profile=mcp-app');
    const htmlBytes = Buffer.byteLength(htmlItem.text, 'utf8');
    assert.ok(htmlBytes > 10_000 && htmlBytes < 10 * 1024 * 1024, `Unexpected app.html size: ${htmlBytes}`);
    assert.equal(/<script[^>]+src=["']https?:\/\//i.test(htmlItem.text), false, 'Must not contain external http(s) <script>');
    assert.equal(/<link[^>]+href=["']https?:\/\//i.test(htmlItem.text), false, 'Must not contain external http(s) <link>');
    assert.equal(/@import\s+(?:url\()?["']?https?:\/\//i.test(htmlItem.text), false, 'Must not contain external http(s) @import');
    const styleBlocks = htmlItem.text.match(/<style[^>]*>[\s\S]*?<\/style>/gi) ?? [];
    for (const styleBlock of styleBlocks) {
      assert.equal(/url\(["']?https?:\/\//i.test(styleBlock), false, 'Must not contain external http(s) CSS url()');
    }

    // 2. Verify tools & open_notes_board metadata/size
    const { tools } = await client.listTools();
    const expectedTools = [
      'open_notes_board',
      'notes_list',
      'notes_get',
      'notes_create',
      'notes_update',
      'notes_set_pinned',
      'notes_delete',
      'notes_task_set_status',
      'notes_task_report',
      'notes_task_dispatch',
      'notes_app_rpc',
    ];
    for (const name of expectedTools) {
      assert.ok(tools.some((t) => t.name === name), `Missing tool: ${name}`);
    }

    const openBoardTool = tools.find((t) => t.name === 'open_notes_board');
    const entrypoints = openBoardTool?._meta?.['com.google.antigravity/ui']?.entrypoints ?? [];
    assert.deepEqual(entrypoints, [
      { type: 'global', title: '智能便签' },
      { type: 'aux_pane', title: '智能便签' },
    ]);

    const openRes = await client.callTool({ name: 'open_notes_board', arguments: {} });
    const openBytes = Buffer.byteLength(JSON.stringify(openRes), 'utf8');
    assert.ok(openBytes < 4096, `open_notes_board result too large: ${openBytes} bytes`);
    assert.equal(openRes.structuredContent?.ok, true);

    // 3. Verify all 8 notes_* agent tools
    const created = parseRpcResult(
      await client.callTool({
        name: 'notes_create',
        arguments: {
          title: 'E2E Agent Task',
          text: '- [ ] Verify stdio tools',
          color: 'blue',
          laneStatus: 'todo',
        },
      }),
    );
    assert.ok(created.id);
    assert.equal(created.origin, 'agent');
    assert.equal(created.lane?.status, 'todo');

    const listed = parseRpcResult(await client.callTool({ name: 'notes_list', arguments: {} }));
    assert.ok(listed.notes.some((n) => n.id === created.id));

    const got = parseRpcResult(
      await client.callTool({ name: 'notes_get', arguments: { note_id: created.id } }),
    );
    assert.equal(got.title, 'E2E Agent Task');

    const updated = parseRpcResult(
      await client.callTool({
        name: 'notes_update',
        arguments: { note_id: created.id, title: 'E2E Agent Task Updated', color: 'green' },
      }),
    );
    assert.equal(updated.title, 'E2E Agent Task Updated');
    assert.equal(updated.color, 'green');

    const pinned = parseRpcResult(
      await client.callTool({
        name: 'notes_set_pinned',
        arguments: { note_id: created.id, pinned: true },
      }),
    );
    assert.equal(pinned.pinned, true);

    // Lease-guarded task tools reject when no active lease exists
    const setStatusNoLease = await client.callTool({
      name: 'notes_task_set_status',
      arguments: { note_id: created.id, status: 'running' },
    });
    assert.equal(setStatusNoLease.isError, true);

    const reportNoLease = await client.callTool({
      name: 'notes_task_report',
      arguments: { note_id: created.id, ok: true, summary: 'done' },
    });
    assert.equal(reportNoLease.isError, true);

    const deleted = parseRpcResult(
      await client.callTool({ name: 'notes_delete', arguments: { note_id: created.id } }),
    );
    assert.equal(deleted.deleted, true);

    // 4. Verify notes_app_rpc flows
    const boot0 = parseRpcResult(
      await client.callTool({ name: 'notes_app_rpc', arguments: { action: 'bootstrap', payload: {} } }),
    );
    assert.equal(boot0.notes.length, 0);
    assert.ok(Array.isArray(boot0.models) && boot0.models.length > 0, 'bootstrap.models should be non-empty');
    assert.ok(boot0.models.every((m) => typeof m.id === 'string' && typeof m.label === 'string'));
    assert.equal(boot0.settings.autoCheckUpdates, true);
    assert.equal(boot0.settings.autoInstallUpdates, false);
    assert.ok(boot0.updateNotice && typeof boot0.updateNotice.currentVersion === 'string');
    assert.equal(boot0.updateInstall?.status, 'idle');

    const updStatus = parseRpcResult(
      await client.callTool({ name: 'notes_app_rpc', arguments: { action: 'update_status', payload: {} } }),
    );
    assert.equal(updStatus.install?.status, 'idle');
    assert.equal(updStatus.notice?.currentVersion, boot0.updateNotice.currentVersion);

    const listedModels = parseRpcResult(
      await client.callTool({ name: 'notes_app_rpc', arguments: { action: 'list_models', payload: {} } }),
    );
    assert.ok(Array.isArray(listedModels.models) && listedModels.models.length > 0, 'list_models should return models');

    const rpcCreated = parseRpcResult(
      await client.callTool({
        name: 'notes_app_rpc',
        arguments: {
          action: 'create_note',
          payload: { title: 'RPC Note', text: 'Body', color: 'pink', laneStatus: 'backlog' },
        },
      }),
    );
    const rpcId = rpcCreated.note.id;

    const rpcUpdated = parseRpcResult(
      await client.callTool({
        name: 'notes_app_rpc',
        arguments: { action: 'update_note', payload: { id: rpcId, patch: { title: 'RPC Note 2' } } },
      }),
    );
    assert.equal(rpcUpdated.note.title, 'RPC Note 2');

    const rpcMoved = parseRpcResult(
      await client.callTool({
        name: 'notes_app_rpc',
        arguments: { action: 'move_lane', payload: { id: rpcId, status: 'todo' } },
      }),
    );
    assert.equal(rpcMoved.note.lane.status, 'todo');

    const savedImg = parseRpcResult(
      await client.callTool({
        name: 'notes_app_rpc',
        arguments: {
          action: 'save_image',
          payload: { dataBase64: TINY_PNG_BASE64, mimeType: 'image/png' },
        },
      }),
    );
    assert.ok(savedImg.ref.startsWith('notes-asset:'));
    assert.ok(savedImg.dataUrl.startsWith('data:image/png;base64,'));

    const gotAsset = parseRpcResult(
      await client.callTool({
        name: 'notes_app_rpc',
        arguments: { action: 'get_asset', payload: { ref: savedImg.ref } },
      }),
    );
    assert.ok(gotAsset.dataUrl.startsWith('data:image/png;base64,'));

    // Remove the synthetic RPC note before DSH import count check
    await client.callTool({
      name: 'notes_app_rpc',
      arguments: { action: 'delete_note', payload: { id: rpcId } },
    });

    // 5. Verify DSH detect & import from isolated fixture DSH_HOME into tempDataDir
    const dshDetect = parseRpcResult(
      await client.callTool({ name: 'notes_app_rpc', arguments: { action: 'dsh_detect', payload: {} } }),
    );
    assert.equal(dshDetect.available, true, 'Expected fixture DSH_HOME to be detected');
    assert.equal(dshDetect.noteCount, 1, `Expected 1 fixture DSH note, got ${dshDetect.noteCount}`);
    assert.equal(dshDetect.assetCount, 1, `Expected 1 fixture DSH asset, got ${dshDetect.assetCount}`);

    const dshImport = parseRpcResult(
      await client.callTool({ name: 'notes_app_rpc', arguments: { action: 'dsh_import', payload: {} } }),
    );
    assert.equal(dshImport.imported, 1, `Expected 1 imported note, got ${dshImport.imported}`);
    assert.equal(dshImport.copiedAssets, 1, `Expected 1 copied asset, got ${dshImport.copiedAssets}`);

    const bootAfter = parseRpcResult(
      await client.callTool({ name: 'notes_app_rpc', arguments: { action: 'bootstrap', payload: {} } }),
    );
    assert.equal(bootAfter.notes.length, 1);

    const assetsDir = path.join(tempDataDir, 'assets');
    assert.equal(existsSync(assetsDir), true);
    const pngFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.png'));
    assert.ok(pngFiles.length >= 1, `Expected >= 1 png in temp dataDir/assets, got ${pngFiles.length}`);
  } finally {
    await transport.close().catch(() => {});
    rmSync(tempDataDir, { recursive: true, force: true });
    rmSync(tempDshHome, { recursive: true, force: true });
  }
});
