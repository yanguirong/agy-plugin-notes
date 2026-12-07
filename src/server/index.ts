import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeNextDueReminderWakeup } from '../shared/due-reminder';
import { createAssetStore } from './asset-store';
import {
  migrateLegacyDataDirIfNeeded,
  resolveDataDir,
  resolveLegacyDataDirs,
} from './data-dir';
import { sendDesktopNotification } from './desktop-notify';
import { detectDshNotes, importFromDsh } from './dsh-importer';
import {
  createDueReminderStore,
  createUiPresenceTracker,
  runDueReminderTick,
} from './due-reminder-store';
import { createLsClient } from './ls-client';
import { createNotesMcpServer } from './mcp-tools';
import { createNoteStore } from './note-store';
import { createProjectResolver } from './project-resolver';
import {
  applyScheduleDispatch,
  isNoteScheduleDue,
  nextFireAt,
  scheduleBlockReason,
} from './schedule';
import { createBackgroundScheduler } from './scheduler';
import { createTaskDispatcher } from './task-dispatch';
import { createPluginUpdater } from './updater';
import {
  createUpdateCheckStore,
  isSameMajorVersion,
  readPluginManifestInfo,
} from './updates';
import { createWebdavSync } from './webdav-sync';

function resolvePluginRoot(): string {
  const fromEnv = process.env.PLUGIN_ROOT?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  const here = path.dirname(fileURLToPath(import.meta.url));
  if (path.basename(here) === 'dist') return path.dirname(here);
  if (path.basename(here) === 'server') return path.dirname(path.dirname(here));
  return path.resolve(here, '..');
}

async function main() {
  const pluginRoot = resolvePluginRoot();
  const dataDir = resolveDataDir();
  if (!process.env.AGY_NOTES_DATA_DIR?.trim()) {
    const migration = await migrateLegacyDataDirIfNeeded({
      targetDir: dataDir,
      legacyDirs: resolveLegacyDataDirs(),
    });
    if (migration.migratedFrom) {
      console.error(
        `[agy-plugin-notes] migrated ${migration.copiedFiles} file(s) from ${migration.migratedFrom} to ${dataDir}`,
      );
    }
  }
  const assetsDir = path.join(dataDir, 'assets');

  const assetStore = createAssetStore(assetsDir);
  const noteStore = createNoteStore({ dataDir, assetStore });
  await noteStore.init();
  const dueReminderStore = createDueReminderStore({ dataDir });
  await dueReminderStore.init();
  const uiPresence = createUiPresenceTracker();

  const lsClient = createLsClient();
  const projectResolver = createProjectResolver({ lsClient });
  const taskDispatcher = createTaskDispatcher({
    noteStore,
    assetStore,
    lsClient,
    projectResolver,
  });
  const webdavSync = createWebdavSync({ dataDir, noteStore });
  const dshImporter = {
    detect: () => detectDshNotes(noteStore),
    importAll: async () => {
      await projectResolver.listProjects({ forceRefresh: true }).catch(() => []);
      return importFromDsh({
        noteStore,
        assetStore,
        resolveProjectId: async (ws) => {
          const binding = await projectResolver.resolveWorkspaceToProject(ws);
          return binding.projectId;
        },
      });
    },
  };

  const manifestInfo = readPluginManifestInfo(pluginRoot);
  const updateCheckStore = createUpdateCheckStore(dataDir, {
    githubUrl: manifestInfo.githubUrl,
  });
  const pluginUpdater = createPluginUpdater({
    pluginRoot,
    dataDir,
    bootVersion: manifestInfo.version,
    githubUrl: manifestInfo.githubUrl,
  });

  let lastAutoAttemptVersion = '';
  const updateTickFn = async (opts?: { onBoot?: boolean }): Promise<boolean> => {
    const settings = await noteStore.getSettings();
    if (settings.autoCheckUpdates === false) return true;
    const notice = await updateCheckStore.autoCheck({
      currentVersion: manifestInfo.version,
      force: false,
      autoEnabled: true,
      onBoot: opts?.onBoot === true,
    });
    if (
      settings.autoInstallUpdates &&
      notice.status === 'available' &&
      notice.canInstall &&
      notice.version &&
      isSameMajorVersion(manifestInfo.version, notice.version) &&
      lastAutoAttemptVersion !== notice.version &&
      !existsSync(path.join(pluginRoot, '.git'))
    ) {
      const busy =
        noteStore.listActiveLeases().length > 0 ||
        noteStore.list().some((n) => !n.archived && n.lane?.status === 'running');
      if (busy) return true;
      lastAutoAttemptVersion = notice.version;
      await pluginUpdater.startUpdate({ expectedVersion: notice.version }).catch(() => undefined);
    }
    return notice.checkStatus !== 'error';
  };

  const dueReminderTickFn = async (now: number) => {
    const settings = await noteStore.getSettings();
    await runDueReminderTick({
      notes: noteStore.list(),
      config: settings.dueReminder,
      store: dueReminderStore,
      notify: sendDesktopNotification,
      shouldSuppressDesktop: (ts) => uiPresence.isPanelVisible(ts),
      now,
    });
  };

  const getNextDueReminderAt = async (now: number) => {
    const settings = await noteStore.getSettings();
    return computeNextDueReminderWakeup(
      noteStore.list(),
      dueReminderStore.snapshot(),
      settings.dueReminder,
      now,
      'desktop',
    );
  };

  const scheduler = createBackgroundScheduler({
    dataDir,
    noteStore,
    taskDispatcher,
    scheduleMath: {
      nextFireAt,
      isNoteScheduleDue,
      scheduleBlockReason,
      applyScheduleDispatch,
    },
    lsClient,
    webdavSync,
    updateTickFn,
    dueReminderTickFn,
    getNextDueReminderAt,
    enableTimers: true,
  });

  const server = createNotesMcpServer({
    pluginRoot,
    pluginVersion: manifestInfo.version,
    noteStore,
    assetStore,
    projectResolver,
    lsClient,
    taskDispatcher,
    webdavSync,
    dshImporter,
    getSchedulerStatus: () => scheduler.getStatus(),
    updateCheckStore,
    pluginUpdater,
    dueReminderStore,
    desktopNotifier: sendDesktopNotification,
    uiPresence,
    onDueReminderChanged: () => scheduler.nudgeDueReminders(),
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  scheduler.start();

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const hardExit = setTimeout(() => process.exit(0), 1_200);
    hardExit.unref?.();
    try {
      await Promise.race([
        pluginUpdater.waitForIdle(),
        new Promise((resolve) => setTimeout(resolve, 800)),
      ]);
      await scheduler.stop();
      await server.close();
    } catch {
      // Ignore shutdown errors
    } finally {
      clearTimeout(hardExit);
      process.exit(0);
    }
  };

  process.stdin.on('end', () => void shutdown());
  process.stdin.on('close', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}

main().catch((err) => {
  console.error('[agy-plugin-notes] fatal startup error:', err);
  process.exit(1);
});
