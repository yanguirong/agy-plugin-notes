import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  APP_MIME_TYPE,
  APP_RESOURCE_URI,
  DUE_REMINDER_SNOOZE_MS,
  MCP_SERVER_NAME,
  MODEL_FALLBACK_OPTIONS,
  NO_WORKSPACE_VALUE,
  NOTE_COLORS,
  PLUGIN_DISPLAY_NAME,
  PLUGIN_VERSION,
  SERVER_RELOAD_DELAY_MS,
  TASK_STATUSES,
  isNoWorkspace,
  isTaskStatus,
} from '../shared/constants';
import { normalizeDueReminderConfig } from '../shared/due-reminder';
import {
  buildProjectFilterOptions,
  matchesProjectFilter,
  resolveWorkspaceFilterInput,
} from '../shared/project-filter';
import type {
  AgyModelOption,
  BootstrapPayload,
  DshDetectResult,
  DshImportResult,
  DueReminderStateMap,
  NoteCreateInput,
  NoteLane,
  NoteRecord,
  NotesDueReminderConfig,
  NotesPublicSettings,
  NotesSettings,
  NoteUpdateInput,
  PollPayload,
  ReloadServerResult,
  SchedulerRuntimeStatus,
  TaskLease,
  TaskStatus,
  UpdateInstallState,
  UpdateNotice,
  WebdavSnapshotItem,
  WebdavStatus,
} from '../shared/types';
import { sendDesktopNotification, type DesktopNotifier } from './desktop-notify';
import type { DueReminderStore, UiPresenceTracker } from './due-reminder-store';
import type { LsClient } from './ls-client';
import type { ProjectResolver } from './project-resolver';
import type { TaskDispatcher } from './task-dispatch';
import type { PluginUpdater } from './updater';
import {
  computeUpdateSignature,
  DEFAULT_GITHUB_URL,
  isSameMajorVersion,
  readPluginManifestInfo,
  type UpdateCheckStore,
} from './updates';

export interface AssetStoreLike {
  saveImage(input: { dataBase64: string; mimeType: string }): Promise<{
    ref: string;
    fileName: string;
    dataUrl?: string;
    mimeType?: string;
    size?: number;
  }>;
  saveFile(input: { dataBase64: string; fileName: string; mimeType?: string }): Promise<{
    ref: string;
    fileName: string;
    displayName: string;
    size?: number;
  }>;
  readAssetAsDataUrl(refOrFileName: string): Promise<{
    dataUrl: string;
    mimeType: string;
    size: number;
  } | null>;
  openFileInSystem(refOrFileName: string, displayName?: string): Promise<void>;
}

export interface NoteStoreLike {
  getRevision(): number;
  list(): NoteRecord[];
  get(id: string): NoteRecord | undefined;
  create(input: NoteCreateInput): Promise<NoteRecord>;
  update(id: string, patch: NoteUpdateInput): Promise<NoteRecord | undefined>;
  delete(id: string): Promise<boolean>;
  moveLane(id: string, status: TaskStatus): Promise<NoteRecord | undefined>;
  getLease(noteId: string): TaskLease | undefined;
  listActiveLeases(): TaskLease[];
  settleTaskRun(noteId: string, ok: boolean, summary?: string): Promise<NoteRecord | undefined>;
  resetTaskToTodo(id: string): Promise<NoteRecord | undefined>;
  getSettings(): Promise<NotesSettings> | NotesSettings;
  updateSettings(
    patch: Partial<NotesSettings> & {
      webdav?: Partial<NotesSettings['webdav']>;
      dueReminder?: Partial<NotesDueReminderConfig>;
    },
  ): Promise<NotesSettings>;
}

export interface WebdavSyncLike {
  getStatus(): Promise<WebdavStatus> | WebdavStatus;
  testConnection(
    override?: Partial<NotesSettings['webdav']>,
  ): Promise<{ ok: true; snapshotCount: number } | { ok: boolean; count?: number; error?: string; reason?: string }>;
  backupNow(): Promise<
    | { ok: true; snapshot: string; fileName: string; name: string }
    | { ok: false; reason: string; error?: string }
  >;
  listBackups(
    override?: Partial<NotesSettings['webdav']>,
  ): Promise<
    | { ok: true; files: string[]; snapshots: WebdavSnapshotItem[] }
    | { ok: false; reason: string; error?: string }
  >;
  restore(
    target: string,
    override?: Partial<NotesSettings['webdav']>,
  ): Promise<
    | { ok: true; restored: number; from: string }
    | { ok: false; reason: string; error?: string }
  >;
}

export interface DshImporterLike {
  detect(): Promise<DshDetectResult>;
  importAll(): Promise<DshImportResult>;
}

export interface McpToolsDeps {
  pluginRoot: string;
  pluginVersion?: string;
  appHtmlPath?: string;
  noteStore: NoteStoreLike;
  assetStore: AssetStoreLike;
  projectResolver: ProjectResolver;
  lsClient?: LsClient | null;
  taskDispatcher: TaskDispatcher;
  webdavSync: WebdavSyncLike;
  dshImporter: DshImporterLike;
  getSchedulerStatus: () => SchedulerRuntimeStatus;
  updateCheckStore?: UpdateCheckStore;
  pluginUpdater?: PluginUpdater;
  dueReminderStore?: DueReminderStore;
  desktopNotifier?: DesktopNotifier;
  uiPresence?: UiPresenceTracker;
  onDueReminderChanged?: () => void;
  reloadDelayMs?: number;
}

export function sanitizePublicSettings(settings: NotesSettings): NotesPublicSettings {
  const w = settings.webdav ?? ({} as NotesSettings['webdav']);
  return {
    defaultTitle: settings.defaultTitle || '新便签',
    defaultModel: settings.defaultModel || '',
    webdav: {
      enabled: Boolean(w.enabled),
      url: w.url || '',
      username: w.username || '',
      hasPassword: Boolean(w.password),
      path: w.path || 'dsh/notes/',
      intervalMin: Number(w.intervalMin ?? 30),
      keep: Number(w.keep ?? 10),
    },
    dueReminder: normalizeDueReminderConfig(settings.dueReminder),
    dshImportedAt: settings.dshImportedAt ?? null,
    autoCheckUpdates: settings.autoCheckUpdates !== false,
    autoInstallUpdates: Boolean(settings.autoInstallUpdates),
  };
}

export function renderNoteText(note: NoteRecord): string {
  const flags = [
    note.pinned ? 'pinned' : '',
    note.archived ? 'archived' : '',
    note.origin === 'agent' ? 'agent-created' : 'user-created',
  ]
    .filter(Boolean)
    .join(', ');
  const meta = flags ? `\n(${flags})` : '';
  const lane = note.lane;
  const laneLine = lane
    ? `\n(task: ${lane.status}` +
      (lane.run ? ` · run@${lane.run.startedAt}` : '') +
      (lane.run?.summary ? ` · ${lane.run.summary}` : '') +
      ')'
    : '';
  return `${note.title || '(untitled)'}\n${note.text || ''}${meta}${laneLine}`;
}

function jsonToolSuccess(text: string, structuredContent?: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text }],
    ...(structuredContent !== undefined ? { structuredContent } : {}),
  };
}

function jsonToolError(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
    structuredContent: { ok: false, error: message },
  };
}

function resolveAppHtmlFile(pluginRoot: string, explicitPath?: string): string {
  const envOverride = process.env.AGY_NOTES_APP_HTML?.trim();
  const candidates = [
    envOverride,
    explicitPath,
    path.join(pluginRoot, 'dist', 'app.html'),
  ].filter((p): p is string => Boolean(p));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[candidates.length - 1];
}

export function createNotesAppRpcHandler(deps: McpToolsDeps) {
  const {
    pluginRoot,
    pluginVersion,
    noteStore,
    assetStore,
    projectResolver,
    lsClient = null,
    taskDispatcher,
    webdavSync,
    dshImporter,
    getSchedulerStatus,
    updateCheckStore,
    pluginUpdater,
    dueReminderStore,
    desktopNotifier = sendDesktopNotification,
    uiPresence,
    onDueReminderChanged,
    reloadDelayMs,
  } = deps;

  const manifest = readPluginManifestInfo(pluginRoot);
  const currentVersion = pluginVersion || manifest.version;
  const githubUrl = manifest.githubUrl || DEFAULT_GITHUB_URL;

  const fallbackNotice = (): UpdateNotice => ({
    status: 'idle',
    currentVersion,
    version: '',
    releaseUrl: '',
    notes: '',
    canInstall: false,
    dismissedVersion: '',
    checkedAtMs: 0,
    cached: true,
    githubUrl,
  });

  const getNoticeSnapshot = async (): Promise<UpdateNotice> =>
    updateCheckStore ? updateCheckStore.snapshot(currentVersion) : fallbackNotice();

  const getInstallStatus = (): UpdateInstallState =>
    pluginUpdater ? pluginUpdater.getStatus() : { status: 'idle' };

  const hasRunningTasks = (): boolean =>
    noteStore.listActiveLeases().length > 0 ||
    noteStore.list().some((n) => !n.archived && n.lane?.status === 'running');

  // Process-local reload state (cleared on process restart; bounded by RefreshMcpServers 8s timeout):
  let reloadInFlight = false;
  let lastReloadError: string | null = null;
  const effectiveReloadDelayMs =
    typeof reloadDelayMs === 'number' && Number.isFinite(reloadDelayMs)
      ? Math.max(0, Math.round(reloadDelayMs))
      : SERVER_RELOAD_DELAY_MS;

  const listModelsSafe = async (): Promise<AgyModelOption[]> => {
    if (!lsClient) return MODEL_FALLBACK_OPTIONS.map((m) => ({ ...m }));
    return lsClient.listAvailableModels().catch(() => MODEL_FALLBACK_OPTIONS.map((m) => ({ ...m })));
  };

  return async function handleAppRpc(
    action: string,
    payload: Record<string, any> = {},
  ): Promise<Record<string, unknown>> {
    switch (action) {
      case 'bootstrap': {
        uiPresence?.record({
          visible: typeof payload.uiVisible === 'boolean' ? payload.uiVisible : false,
          clientId: typeof payload.clientId === 'string' ? payload.clientId : undefined,
        });
        const [projects, models, dshStatus, settings, webdavStatus, updateNotice] = await Promise.all([
          projectResolver.listProjects({ forceRefresh: Boolean(payload.forceProjects) }).catch(() => []),
          listModelsSafe(),
          dshImporter.detect().catch(
            (): DshDetectResult => ({
              available: false,
              dshHome: '',
              noteCount: 0,
              assetCount: 0,
              alreadyImportedCount: 0,
            }),
          ),
          Promise.resolve(noteStore.getSettings()),
          Promise.resolve(webdavSync.getStatus()),
          getNoticeSnapshot(),
        ]);
        const updateInstall = getInstallStatus();
        const body: BootstrapPayload = {
          revision: noteStore.getRevision(),
          notes: noteStore.list(),
          settings: sanitizePublicSettings(settings),
          webdavStatus,
          projects,
          models,
          dshStatus,
          schedulerStatus: getSchedulerStatus(),
          updateNotice,
          updateInstall,
          updateSignature: computeUpdateSignature(updateNotice, updateInstall),
          ...(lastReloadError ? { lastReloadError } : {}),
          dueReminders: dueReminderStore ? dueReminderStore.snapshot() : {},
          dueReminderRevision: dueReminderStore ? dueReminderStore.getRevision() : 0,
        };
        return body as unknown as Record<string, unknown>;
      }

      case 'poll': {
        if (typeof payload.uiVisible === 'boolean') {
          uiPresence?.record({
            visible: payload.uiVisible,
            clientId: typeof payload.clientId === 'string' ? payload.clientId : undefined,
          });
        }
        const since = Number(payload.sinceRevision ?? 0);
        const current = noteStore.getRevision();
        const dueReminders: DueReminderStateMap = dueReminderStore ? dueReminderStore.snapshot() : {};
        const dueReminderRevision = dueReminderStore ? dueReminderStore.getRevision() : 0;
        const updateNotice = await getNoticeSnapshot();
        const updateInstall = getInstallStatus();
        const updateSignature = computeUpdateSignature(updateNotice, updateInstall);
        const updateDelta =
          typeof payload.sinceUpdateSignature === 'string' &&
          payload.sinceUpdateSignature !== updateSignature
            ? { updateNotice, updateInstall }
            : {};
        if (since === current) {
          const out: PollPayload = {
            changed: false,
            revision: current,
            schedulerStatus: getSchedulerStatus(),
            updateSignature,
            ...updateDelta,
            dueReminders,
            dueReminderRevision,
          };
          return out as unknown as Record<string, unknown>;
        }
        const [settings, webdavStatus] = await Promise.all([
          Promise.resolve(noteStore.getSettings()),
          Promise.resolve(webdavSync.getStatus()),
        ]);
        const out: PollPayload = {
          changed: true,
          revision: current,
          notes: noteStore.list(),
          settings: sanitizePublicSettings(settings),
          webdavStatus,
          schedulerStatus: getSchedulerStatus(),
          updateSignature,
          ...updateDelta,
          dueReminders,
          dueReminderRevision,
        };
        return out as unknown as Record<string, unknown>;
      }

      case 'create_note': {
        const raw = (
          payload.data && typeof payload.data === 'object' ? payload.data : payload
        ) as NoteCreateInput;
        const note = await noteStore.create({
          ...raw,
          origin: raw.origin ?? 'user',
        });
        if (note.dueAt !== undefined) onDueReminderChanged?.();
        return { note, revision: noteStore.getRevision() };
      }

      case 'update_note': {
        const id = String(payload.id || payload.note_id || '').trim();
        if (!id) throw new Error('缺少便签 ID');
        const patch = (
          payload.patch && typeof payload.patch === 'object' ? payload.patch : payload
        ) as NoteUpdateInput;
        const note = await noteStore.update(id, patch);
        if (!note) throw new Error(`便签 ${id} 不存在`);
        if (patch.dueAt !== undefined || patch.dueHasTime !== undefined || patch.archived !== undefined || patch.lane !== undefined) {
          onDueReminderChanged?.();
        }
        return { note, revision: noteStore.getRevision() };
      }

      case 'delete_note': {
        const id = String(payload.id || payload.note_id || '').trim();
        if (!id) throw new Error('缺少便签 ID');
        const deleted = await noteStore.delete(id);
        return { deleted, id, revision: noteStore.getRevision() };
      }

      case 'move_lane': {
        const id = String(payload.id || payload.note_id || '').trim();
        const status = payload.status;
        if (!id || !isTaskStatus(status)) throw new Error('无效的泳道移动参数');
        const note = await noteStore.moveLane(id, status);
        if (!note) throw new Error(`便签 ${id} 不存在`);
        if (note.dueAt !== undefined) onDueReminderChanged?.();
        return { note, revision: noteStore.getRevision() };
      }

      case 'dispatch_note': {
        const id = String(payload.id || payload.noteId || payload.note_id || '').trim();
        if (!id) throw new Error('缺少便签 ID');
        const res = await taskDispatcher.executeTask(id, 'user');
        if (!res.ok) {
          throw new Error(res.error || `派发失败 (${res.reason})`);
        }
        return {
          ok: true,
          conversationId: res.conversationId,
          projectId: res.projectId,
          environmentId: res.environmentId,
          note: res.note,
          revision: noteStore.getRevision(),
        };
      }

      case 'reset_task': {
        const id = String(payload.id || payload.noteId || payload.note_id || '').trim();
        if (!id) throw new Error('缺少便签 ID');
        const note = await noteStore.resetTaskToTodo(id);
        if (!note) throw new Error(`便签 ${id} 不存在`);
        return { note, revision: noteStore.getRevision() };
      }

      case 'save_image': {
        const dataBase64 = String(payload.dataBase64 || '');
        const mimeType = String(payload.mimeType || 'image/png');
        const saved = await assetStore.saveImage({ dataBase64, mimeType });
        const loaded = saved.dataUrl ? null : await assetStore.readAssetAsDataUrl(saved.ref);
        return {
          ref: saved.ref,
          fileName: saved.fileName,
          dataUrl: saved.dataUrl || loaded?.dataUrl || '',
        };
      }

      case 'save_file': {
        const dataBase64 = String(payload.dataBase64 || '');
        const fileName = String(payload.fileName || 'attachment.bin');
        const mimeType = typeof payload.mimeType === 'string' ? payload.mimeType : undefined;
        return await assetStore.saveFile({ dataBase64, fileName, mimeType });
      }

      case 'get_asset': {
        const ref = String(payload.ref || '').trim();
        if (!ref) return { dataUrl: '', mimeType: '', size: 0 };
        const asset = await assetStore.readAssetAsDataUrl(ref);
        if (!asset) return { missing: true, dataUrl: '', mimeType: '', size: 0 };
        return asset as unknown as Record<string, unknown>;
      }

      case 'open_file': {
        const ref = String(payload.ref || '').trim();
        const displayName = typeof payload.displayName === 'string' ? payload.displayName : undefined;
        if (!ref) throw new Error('缺少文件引用');
        await assetStore.openFileInSystem(ref, displayName);
        return { ok: true };
      }

      case 'list_projects': {
        const projects = await projectResolver.listProjects({ forceRefresh: Boolean(payload.force) });
        return { projects };
      }

      case 'list_models': {
        const models = await listModelsSafe();
        return { models };
      }

      case 'update_settings': {
        const patch = (
          payload.patch && typeof payload.patch === 'object' ? payload.patch : payload
        ) as Record<string, any>;
        const prev = await Promise.resolve(noteStore.getSettings());
        const webdavPatch =
          patch.webdav && typeof patch.webdav === 'object' ? { ...patch.webdav } : undefined;
        if (
          webdavPatch &&
          webdavPatch.password === '' &&
          prev.webdav?.password &&
          !webdavPatch.clearPassword
        ) {
          delete webdavPatch.password;
        }
        if (webdavPatch && 'clearPassword' in webdavPatch) {
          if (webdavPatch.clearPassword) webdavPatch.password = '';
          delete webdavPatch.clearPassword;
        }
        const updated = await noteStore.updateSettings({
          ...(typeof patch.defaultTitle === 'string' ? { defaultTitle: patch.defaultTitle } : {}),
          ...(typeof patch.defaultModel === 'string' ? { defaultModel: patch.defaultModel } : {}),
          ...(typeof patch.autoCheckUpdates === 'boolean'
            ? { autoCheckUpdates: patch.autoCheckUpdates }
            : {}),
          ...(typeof patch.autoInstallUpdates === 'boolean'
            ? { autoInstallUpdates: patch.autoInstallUpdates }
            : {}),
          ...(patch.dueReminder && typeof patch.dueReminder === 'object'
            ? { dueReminder: patch.dueReminder }
            : {}),
          ...(webdavPatch ? { webdav: webdavPatch } : {}),
        });
        if (patch.dueReminder && typeof patch.dueReminder === 'object') {
          onDueReminderChanged?.();
        }
        return {
          settings: sanitizePublicSettings(updated),
          webdavStatus: await Promise.resolve(webdavSync.getStatus()),
          revision: noteStore.getRevision(),
        };
      }

      case 'webdav_test': {
        const cfg = (payload.webdav || payload.config) as Partial<NotesSettings['webdav']> | undefined;
        const res = await webdavSync.testConnection(cfg);
        if (res && 'ok' in res && res.ok === false) {
          throw new Error((res as any).reason || (res as any).error || '连接失败');
        }
        return res as unknown as Record<string, unknown>;
      }

      case 'webdav_backup': {
        const res = await webdavSync.backupNow();
        if (!res.ok) {
          throw new Error(res.reason || res.error || '备份失败');
        }
        return {
          ...res,
          webdavStatus: await Promise.resolve(webdavSync.getStatus()),
        } as unknown as Record<string, unknown>;
      }

      case 'webdav_list': {
        const cfg = (payload.webdav || payload.config) as Partial<NotesSettings['webdav']> | undefined;
        const res = await webdavSync.listBackups(cfg);
        if (!res.ok) {
          throw new Error(res.reason || res.error || '列取快照失败');
        }
        return {
          ...res,
          webdavStatus: await Promise.resolve(webdavSync.getStatus()),
        } as unknown as Record<string, unknown>;
      }

      case 'webdav_restore': {
        const target = String(payload.target || payload.name || 'latest');
        const cfg = (payload.webdav || payload.config) as Partial<NotesSettings['webdav']> | undefined;
        const res = await webdavSync.restore(target, cfg);
        if (!res.ok) {
          throw new Error(res.reason || res.error || '恢复失败');
        }
        onDueReminderChanged?.();
        return {
          ...res,
          revision: noteStore.getRevision(),
          webdavStatus: await Promise.resolve(webdavSync.getStatus()),
        };
      }

      case 'dsh_detect': {
        return (await dshImporter.detect()) as unknown as Record<string, unknown>;
      }

      case 'dsh_import': {
        const res = await dshImporter.importAll();
        onDueReminderChanged?.();
        return {
          ...res,
          revision: noteStore.getRevision(),
        };
      }

      case 'update_check': {
        const settings = await Promise.resolve(noteStore.getSettings());
        const isAuto = payload.auto === true;
        const notice = updateCheckStore
          ? await updateCheckStore.autoCheck({
              currentVersion,
              force: isAuto ? payload.force === true : true,
              autoEnabled: isAuto ? settings.autoCheckUpdates !== false : true,
            })
          : fallbackNotice();
        const install = getInstallStatus();
        return {
          notice,
          install,
          updateSignature: computeUpdateSignature(notice, install),
        };
      }

      case 'update_dismiss': {
        const version = typeof payload.version === 'string' ? payload.version : '';
        const notice = updateCheckStore
          ? await updateCheckStore.dismiss(version, currentVersion)
          : fallbackNotice();
        return {
          notice,
          updateSignature: computeUpdateSignature(notice, getInstallStatus()),
        };
      }

      case 'update_install': {
        const expectedVersion = String(payload.version || '').trim().replace(/^v/i, '');
        if (!expectedVersion) throw new Error('缺少目标版本号');
        if (!pluginUpdater) throw new Error('当前环境不支持自动安装更新');

        if (payload.auto === true) {
          const settings = await Promise.resolve(noteStore.getSettings());
          if (
            settings.autoCheckUpdates === false ||
            !settings.autoInstallUpdates ||
            hasRunningTasks() ||
            !isSameMajorVersion(currentVersion, expectedVersion)
          ) {
            return { skipped: true, install: getInstallStatus() };
          }
        }

        const install = await pluginUpdater.startUpdate({ expectedVersion });
        const notice = await getNoticeSnapshot();
        return {
          install,
          updateSignature: computeUpdateSignature(notice, install),
        };
      }

      case 'update_status': {
        const install = getInstallStatus();
        const notice = await getNoticeSnapshot();
        return {
          install,
          notice,
          updateSignature: computeUpdateSignature(notice, install),
          ...(lastReloadError ? { lastReloadError } : {}),
        };
      }

      case 'reload_server': {
        const install = getInstallStatus();
        const targetVersion =
          install.version ||
          (typeof payload.targetVersion === 'string' ? payload.targetVersion.trim().replace(/^v/i, '') : '') ||
          undefined;
        const base = {
          previousVersion: currentVersion,
          targetVersion,
          uiChanged: install.uiChanged,
          metadataChanged: install.metadataChanged,
        };
        if (['preparing', 'downloading', 'verifying', 'installing'].includes(install.status)) {
          return { ok: false, scheduled: false, ...base, fallbackRequired: false, error: '更新正在安装中，请等待完成后再重载服务' };
        }
        if (install.status === 'completed' && pluginUpdater) {
          await pluginUpdater.waitForIdle();
        }
        if (hasRunningTasks() && payload.force !== true) {
          return { ok: false, scheduled: false, ...base, fallbackRequired: false, error: '当前有进行中的任务，请等待任务完成后再重载服务' };
        }
        const endpoint = lsClient
          ? (await lsClient.getEndpoint({ force: false }).catch(() => null)) ??
            (await lsClient.getEndpoint({ force: true }).catch(() => null))
          : null;
        if (!lsClient || !endpoint) {
          return {
            ok: false,
            scheduled: false,
            ...base,
            fallbackRequired: true,
            error: '未能连接 Antigravity 宿主服务，请重启客户端或在插件管理页停用后重新启用',
          };
        }
        if (!reloadInFlight) {
          reloadInFlight = true;
          lastReloadError = null;
          setTimeout(() => {
            void lsClient
              .refreshMcpServer(MCP_SERVER_NAME)
              .catch((err) => {
                lastReloadError = err instanceof Error ? err.message : String(err ?? 'RefreshMcpServers 失败');
              })
              .finally(() => {
                reloadInFlight = false;
              });
          }, effectiveReloadDelayMs).unref?.();
        }
        const out: ReloadServerResult = { ok: true, scheduled: true, delayMs: effectiveReloadDelayMs, ...base };
        return out as unknown as Record<string, unknown>;
      }

      case 'due_reminder_dismiss': {
        const ids = Array.isArray(payload.noteIds)
          ? payload.noteIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
          : [];
        const targetNotes = ids
          .map((id: string) => noteStore.get(id))
          .filter((n: NoteRecord | undefined): n is NoteRecord => Boolean(n));
        const dueReminders = dueReminderStore
          ? await dueReminderStore.dismissNotes(targetNotes)
          : {};
        return {
          ok: true,
          dueReminders,
          dueReminderRevision: dueReminderStore ? dueReminderStore.getRevision() : 0,
        };
      }

      case 'due_reminder_snooze': {
        const ids = Array.isArray(payload.noteIds)
          ? payload.noteIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
          : [];
        const durationMs =
          typeof payload.durationMs === 'number' && Number.isFinite(payload.durationMs)
            ? payload.durationMs
            : DUE_REMINDER_SNOOZE_MS;
        const targetNotes = ids
          .map((id: string) => noteStore.get(id))
          .filter((n: NoteRecord | undefined): n is NoteRecord => Boolean(n));
        const dueReminders = dueReminderStore
          ? await dueReminderStore.snoozeNotes(targetNotes, Date.now(), durationMs)
          : {};
        onDueReminderChanged?.();
        return {
          ok: true,
          dueReminders,
          dueReminderRevision: dueReminderStore ? dueReminderStore.getRevision() : 0,
        };
      }

      case 'due_reminder_test': {
        const res = await desktopNotifier({
          title: `${PLUGIN_DISPLAY_NAME} · 测试通知`,
          body: '系统原生桌面到期提醒已就绪。',
        });
        if (!res.ok) {
          throw new Error(res.error || '发送系统桌面通知失败');
        }
        return { ok: true };
      }

      default:
        throw new Error(`未知操作: ${action}`);
    }
  };
}

export function createNotesMcpServer(deps: McpToolsDeps): McpServer {
  const { pluginRoot, pluginVersion, appHtmlPath, noteStore, projectResolver, taskDispatcher } = deps;
  const handleAppRpc = createNotesAppRpcHandler(deps);
  const serverVersion = pluginVersion || readPluginManifestInfo(pluginRoot).version || PLUGIN_VERSION;

  const server = new McpServer(
    {
      name: MCP_SERVER_NAME,
      version: serverVersion,
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
      instructions:
        'Use open_notes_board to open the interactive Sticky Notes / Kanban / Calendar UI. Use notes_list, notes_get, notes_create, notes_update, notes_set_pinned, notes_delete, notes_task_set_status, and notes_task_report to read and manage notes.',
    },
  );

  // 1. Register ui:// MCP App resource
  server.registerResource(
    'notes-app',
    APP_RESOURCE_URI,
    {
      title: PLUGIN_DISPLAY_NAME,
      description: '智能便签交互界面（纸卡墙 / 看板 / 日历 / 富文本编辑器）',
      mimeType: APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async (uri) => {
      const targetHtml = resolveAppHtmlFile(pluginRoot, appHtmlPath);
      if (!existsSync(targetHtml)) {
        throw new Error(`UI bundle missing at ${targetHtml}`);
      }
      const html = readFileSync(targetHtml, 'utf8');
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: APP_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    },
  );

  // 2. Register dual-entrypoint launcher tool: open_notes_board (< 4 KB output!)
  server.registerTool(
    'open_notes_board',
    {
      title: PLUGIN_DISPLAY_NAME,
      description:
        '打开智能便签面板（支持纸卡墙、看板泳道、日历视图），可按视图模式、看板泳道、项目工作区、便签 ID 或关键词定位。所有参数均可选。',
      inputSchema: {
        view: z
          .enum(['wall', 'kanban', 'calendar'])
          .optional()
          .describe('初始视图模式：wall=纸卡墙，kanban=看板，calendar=日历'),
        noteId: z.string().optional().describe('打开后直接聚焦编辑的便签 ID'),
        lane: z.enum(TASK_STATUSES).optional().describe('看板泳道筛选'),
        search: z.string().optional().describe('初始搜索关键词'),
        workspace: z.string().optional().describe('初始按项目（工作区路径或名称）筛选'),
      },
      _meta: {
        ui: {
          resourceUri: APP_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'global', title: PLUGIN_DISPLAY_NAME },
            { type: 'aux_pane', title: PLUGIN_DISPLAY_NAME },
          ],
        },
      },
    },
    async (args) => {
      const notes = noteStore.list();
      const active = notes.filter((n) => !n.archived);
      const wallNoteCount = active.filter((n) => !n.lane).length;
      const taskCount = active.filter((n) => Boolean(n.lane)).length;
      const openTasks = active.filter(
        (n) => n.lane?.status === 'todo' || n.lane?.status === 'running',
      ).length;
      const launch = {
        ...(args?.view ? { view: args.view } : {}),
        ...(args?.noteId ? { noteId: args.noteId } : {}),
        ...(args?.lane ? { lane: args.lane } : {}),
        ...(args?.search ? { search: args.search } : {}),
        ...(args?.workspace ? { workspace: args.workspace } : {}),
      };
      const summaryText = `已打开「${PLUGIN_DISPLAY_NAME}」面板：纸卡墙 ${wallNoteCount} 条便签，看板 ${taskCount} 条任务（其中 ${openTasks} 条待办/进行中）。`;
      return jsonToolSuccess(summaryText, {
        ok: true,
        revision: noteStore.getRevision(),
        activeCount: active.length,
        wallNoteCount,
        taskCount,
        openTaskCount: openTasks,
        launch,
      });
    },
  );

  // 3. Register all 8 DSH-parity agent tools
  server.registerTool(
    'notes_list',
    {
      title: '列出全部便签',
      description:
        'List sticky notes (id, title, color, workspace, pinned/archived flags), optionally filtered by workspace/project and kind ("note" = Paper Wall plain notes, "task" = Kanban tasks, "all" = both). Use notes_get to read the full text of one note.',
      inputSchema: {
        workspace: z
          .string()
          .optional()
          .describe('Optional workspace path or project name to filter notes (pass "__none__" for notes without a workspace)'),
        kind: z
          .enum(['all', 'note', 'task'])
          .optional()
          .describe('Optional domain filter: "note" = Paper Wall notes only, "task" = Kanban tasks only, "all" = both (default)'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      let notes = noteStore.list();
      if (args?.kind === 'note') {
        notes = notes.filter((n) => !n.lane);
      } else if (args?.kind === 'task') {
        notes = notes.filter((n) => Boolean(n.lane));
      }
      if (args?.workspace?.trim()) {
        const projects = await projectResolver.listProjects().catch(() => []);
        const { options } = buildProjectFilterOptions(projects, notes);
        const filterKey = resolveWorkspaceFilterInput(args.workspace, options);
        notes = notes.filter((n) => matchesProjectFilter(n, filterKey, options));
      }
      const text =
        notes.length === 0
          ? '(no notes)'
          : notes
              .map(
                (n) =>
                  `- ${n.id} · ${n.title || '(untitled)'}${n.archived ? ' · archived' : ''}${n.pinned ? ' · pinned' : ''}${n.lane ? ` · task:${n.lane.status}` : ''}${n.workspace ? ` · ws:${isNoWorkspace(n.workspace) ? 'none' : path.basename(n.workspace.replace(/[\\/]+$/u, '')) || n.workspace}` : ''} · ${n.color}`,
              )
              .join('\n');
      return jsonToolSuccess(text, { notes });
    },
  );

  server.registerTool(
    'notes_get',
    {
      title: '读取单条便签',
      description:
        'Read one sticky note by id: full title and text plus its flags. The id comes from notes_list.',
      inputSchema: {
        note_id: z.string().min(1).describe('The note ID returned by notes_list'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ note_id }) => {
      const note = noteStore.get(note_id);
      if (!note) return jsonToolError(`note ${note_id} not found`);
      return jsonToolSuccess(renderNoteText(note), { ...note });
    },
  );

  server.registerTool(
    'notes_create',
    {
      title: '创建便签',
      description:
        "Create a sticky note. Notes created through this tool are marked origin=agent (the user's own notes are origin=user). Pass laneStatus to create it as a task note sitting in that lane (task notes are the ones that can be dispatched to an agent); omit it for a plain note.",
      inputSchema: {
        title: z.string().optional().describe('Optional note title'),
        text: z.string().describe('Note Markdown body text'),
        color: z.enum(NOTE_COLORS).optional().describe('Note card color'),
        laneStatus: z
          .enum(TASK_STATUSES)
          .optional()
          .describe('Optional Kanban status to create this note as a task note'),
        dueAt: z.number().optional().describe('Optional due date/time (epoch ms)'),
        dueHasTime: z.boolean().optional().describe('Whether dueAt includes an explicit HH:MM time'),
        workspace: z
          .string()
          .optional()
          .describe('Optional workspace path for task notes (pass "__none__" for a no-workspace / No Project task)'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      let workspace = args.workspace?.trim() || undefined;
      let projectId: string | undefined;
      let lane: NoteLane | undefined;
      if (isNoWorkspace(workspace)) {
        workspace = args.laneStatus ? NO_WORKSPACE_VALUE : undefined;
      } else if (workspace) {
        const resolved = await projectResolver.resolveWorkspaceToProject(workspace).catch(() => null);
        if (resolved?.matchedProject) {
          workspace = resolved.workspacePath || resolved.matchedProject.workspacePath;
          if (resolved.projectId) projectId = resolved.projectId;
          if (args.laneStatus && resolved.environmentId) {
            lane = { status: args.laneStatus, environmentId: resolved.environmentId };
          }
        } else if (
          resolved?.workspacePath &&
          (/^file:\/\//iu.test(workspace) ||
            (process.platform === 'win32' ? /^[A-Za-z]:/u.test(workspace) : workspace.startsWith('/')))
        ) {
          workspace = resolved.workspacePath;
        }
      }
      const note = await noteStore.create({
        title: args.title,
        text: args.text,
        color: args.color,
        ...(lane ? { lane } : { laneStatus: args.laneStatus }),
        dueAt: args.dueAt,
        dueHasTime: args.dueHasTime,
        workspace,
        projectId,
        origin: 'agent',
      });
      if (note.dueAt !== undefined) deps.onDueReminderChanged?.();
      return jsonToolSuccess(renderNoteText(note), { ...note });
    },
  );

  server.registerTool(
    'notes_update',
    {
      title: '更新便签',
      description:
        'Update an existing sticky note (title / text / color / pinned / archived). Only fields provided are changed; origin can never be changed.',
      inputSchema: {
        note_id: z.string().min(1).describe('Note ID to update'),
        title: z.string().optional(),
        text: z.string().optional(),
        color: z.enum(NOTE_COLORS).optional(),
        pinned: z.boolean().optional(),
        archived: z.boolean().optional(),
        dueAt: z.number().optional().describe('Due date/time epoch ms; pass 0 to clear'),
        dueHasTime: z.boolean().optional().describe('Whether dueAt includes an explicit HH:MM time'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ note_id, title, text, color, pinned, archived, dueAt, dueHasTime }) => {
      const existing = noteStore.get(note_id);
      if (!existing) return jsonToolError(`note ${note_id} not found`);
      const patch: NoteUpdateInput = {};
      if (title !== undefined) patch.title = title;
      if (text !== undefined) patch.text = text;
      if (color !== undefined) patch.color = color;
      if (pinned !== undefined) patch.pinned = pinned;
      if (archived !== undefined) patch.archived = archived;
      if (dueAt !== undefined) patch.dueAt = dueAt === 0 ? null : dueAt;
      if (dueHasTime !== undefined) patch.dueHasTime = dueHasTime;

      const updated = await noteStore.update(note_id, patch);
      if (!updated) return jsonToolError(`note ${note_id} not found`);
      if (dueAt !== undefined || dueHasTime !== undefined || archived !== undefined) {
        deps.onDueReminderChanged?.();
      }
      return jsonToolSuccess(renderNoteText(updated), { ...updated });
    },
  );

  server.registerTool(
    'notes_set_pinned',
    {
      title: '置顶或取消置顶便签',
      description:
        'Pin or unpin one sticky note (equivalent to notes_update with only the pinned field).',
      inputSchema: {
        note_id: z.string().min(1).describe('Note ID'),
        pinned: z.boolean().describe('Whether the note should be pinned'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ note_id, pinned }) => {
      const updated = await noteStore.update(note_id, { pinned });
      if (!updated) return jsonToolError(`note ${note_id} not found`);
      return jsonToolSuccess(renderNoteText(updated), { ...updated });
    },
  );

  server.registerTool(
    'notes_delete',
    {
      title: '删除便签',
      description:
        'Delete one sticky note by id. Note: deleting a user-created note should only be done when explicitly requested by the user.',
      inputSchema: {
        note_id: z.string().min(1).describe('Note ID to delete'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ note_id }) => {
      const deleted = await noteStore.delete(note_id);
      const text = deleted ? `note ${note_id} deleted` : `note ${note_id} not found`;
      return jsonToolSuccess(text, { deleted, id: note_id });
    },
  );

  server.registerTool(
    'notes_task_set_status',
    {
      title: '确认任务运行状态',
      description:
        'Set a task note\'s lane status to "running" (the ONLY value this tool accepts). Protocol: at the start of a run, assert "running" before doing the work — this is optional since the host already grants "running" at dispatch and re-asserting it is a harmless no-op. To end the run, do NOT use this tool: call notes_task_report instead.',
      inputSchema: {
        note_id: z.string().min(1).describe('Dispatched task note ID'),
        status: z.enum(TASK_STATUSES).describe('Must be "running"'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ note_id, status }) => {
      if (status !== 'running') {
        return jsonToolError('notes_task_set_status only accepts status="running"; use notes_task_report to finish');
      }
      const lease = noteStore.getLease(note_id);
      if (!lease) {
        return jsonToolError(`no active execution lease for note ${note_id}`);
      }
      const note = noteStore.get(note_id);
      if (!note) return jsonToolError(`note ${note_id} not found`);
      return jsonToolSuccess(renderNoteText(note), { ...note });
    },
  );

  server.registerTool(
    'notes_task_report',
    {
      title: '汇报任务执行结果',
      description:
        'End a task run and record its result. Writes the run summary, sets status to "done" (ok=true) or "failed" (ok=false), and releases the execution lease (after which another notes_task_* call is rejected until the task is executed again). Protocol: read the task note in full with notes_get first, work on it, then report ok=true + summary on success or ok=false + reason on failure. Only the lane status/result may be touched — never rewrite the note body, title, or color.',
      inputSchema: {
        note_id: z.string().min(1).describe('Dispatched task note ID'),
        ok: z.boolean().describe('true when succeeded, false when failed'),
        summary: z.string().describe('Concise Markdown summary of the outcome or failure reason'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ note_id, ok, summary }) => {
      const lease = noteStore.getLease(note_id);
      if (!lease) {
        return jsonToolError(
          `no active execution lease for note ${note_id} (already settled or manually taken over)`,
        );
      }
      const settled = await noteStore.settleTaskRun(note_id, ok, summary);
      if (!settled) return jsonToolError(`note ${note_id} not found`);
      return jsonToolSuccess(renderNoteText(settled), { ...settled });
    },
  );

  server.registerTool(
    'notes_task_dispatch',
    {
      title: '派发便签任务到后台会话',
      description:
        'Dispatch a task note to execute in a background Antigravity conversation (in its bound project workspace, or No Project when workspace is "__none__").',
      inputSchema: {
        note_id: z.string().min(1).describe('Task note ID to dispatch'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ note_id }) => {
      const res = await taskDispatcher.executeTask(note_id, 'user');
      if (!res.ok) {
        return jsonToolError(res.error || `dispatch failed: ${res.reason}`);
      }
      return jsonToolSuccess(
        `已派发便签任务「${res.note.title}」到后台会话：[查看执行会话](conversation://${res.conversationId})`,
        {
          ok: true,
          conversationId: res.conversationId,
          projectId: res.projectId,
          note: res.note,
        },
      );
    },
  );

  // 4. Register single app-only UI gateway (hidden from model in AGY App!)
  server.registerTool(
    'notes_app_rpc',
    {
      title: 'Notes UI Gateway',
      description: 'Internal app-only RPC multiplexer for agy-plugin-notes UI.',
      inputSchema: {
        action: z.string().min(1),
        payload: z.record(z.string(), z.any()).optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ action, payload }) => {
      try {
        const result = await handleAppRpc(action, payload ?? {});
        return jsonToolSuccess(JSON.stringify(result), result);
      } catch (err: any) {
        return jsonToolError(err?.message || String(err));
      }
    },
  );

  return server;
}
