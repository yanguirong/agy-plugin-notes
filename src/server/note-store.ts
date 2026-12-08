import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  DEFAULT_NOTE_COLOR,
  DEFAULT_NOTE_TITLE,
  DEFAULT_WEBDAV_INTERVAL_MIN,
  DEFAULT_WEBDAV_KEEP,
  DEFAULT_WEBDAV_PATH,
  isNoWorkspace,
  isTaskStatus,
  normalizeNoteColor,
} from '../shared/constants';
import { defaultDueReminderConfig, normalizeDueReminderConfig } from '../shared/due-reminder';
import type {
  NoteCreateInput,
  NoteLane,
  NoteOrigin,
  NoteRecord,
  NoteSchedule,
  NotesDueReminderConfig,
  NotesPublicSettings,
  NotesSettings,
  NotesWebdavConfig,
  NoteUpdateInput,
  TaskLease,
  TaskStatus,
} from '../shared/types';
import type { AssetStore } from './asset-store';
import {
  getFileMtimeMs,
  getFileMtimeMsSync,
  readJsonSafe,
  readJsonSyncSafe,
  writeJsonAtomic,
} from './data-dir';
import {
  applyRunResult,
  beginRun,
  normalizeSchedule,
  settleRun,
  withRunHistory,
} from './schedule';

interface PersistedNotesFile {
  version: 1;
  revision: number;
  notes: NoteRecord[];
  leases: TaskLease[];
}

interface PersistedSettingsFile {
  version: 1;
  settings: NotesSettings;
}

function defaultWebdavConfig(): NotesWebdavConfig {
  return {
    enabled: false,
    url: '',
    username: '',
    password: '',
    path: DEFAULT_WEBDAV_PATH,
    intervalMin: DEFAULT_WEBDAV_INTERVAL_MIN,
    keep: DEFAULT_WEBDAV_KEEP,
  };
}

function defaultSettings(): NotesSettings {
  return {
    defaultTitle: DEFAULT_NOTE_TITLE,
    defaultModel: '',
    webdav: defaultWebdavConfig(),
    dueReminder: defaultDueReminderConfig(),
    dshImportedAt: null,
    autoCheckUpdates: true,
    autoInstallUpdates: false,
  };
}

function sanitizeNote(raw: any): NoteRecord | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) return null;
  const now = Date.now();
  const origin: NoteOrigin = raw.origin === 'agent' ? 'agent' : 'user';
  const lane: NoteLane | undefined =
    raw.lane && typeof raw.lane === 'object' && isTaskStatus(raw.lane.status)
      ? {
          status: raw.lane.status,
          ...(raw.lane.run && typeof raw.lane.run === 'object' ? { run: raw.lane.run } : {}),
          ...(Array.isArray(raw.lane.runs) ? { runs: raw.lane.runs } : {}),
          ...(raw.lane.model !== undefined ? { model: raw.lane.model } : {}),
          ...(typeof raw.lane.agentPreset === 'string' && raw.lane.agentPreset.trim()
            ? { agentPreset: raw.lane.agentPreset.trim() }
            : {}),
          ...(typeof raw.lane.environmentId === 'string' && raw.lane.environmentId.trim()
            ? { environmentId: raw.lane.environmentId.trim() }
            : {}),
        }
      : undefined;

  const rawWorkspace = typeof raw.workspace === 'string' && raw.workspace.trim() ? raw.workspace.trim() : undefined;
  const workspace = rawWorkspace && (!lane && isNoWorkspace(rawWorkspace) ? undefined : rawWorkspace);
  const noWs = isNoWorkspace(workspace);
  if (lane && noWs && lane.environmentId) {
    delete lane.environmentId;
  }
  const projectId =
    !noWs && typeof raw.projectId === 'string' && raw.projectId.trim() ? raw.projectId.trim() : undefined;

  return {
    id: raw.id,
    title: typeof raw.title === 'string' ? raw.title : DEFAULT_NOTE_TITLE,
    text: typeof raw.text === 'string' ? raw.text : '',
    pinned: Boolean(raw.pinned),
    archived: Boolean(raw.archived),
    color: normalizeNoteColor(raw.color),
    origin,
    ...(lane ? { lane } : {}),
    ...(typeof raw.dueAt === 'number' && Number.isFinite(raw.dueAt) ? { dueAt: raw.dueAt } : {}),
    ...(typeof raw.dueAt === 'number' && Number.isFinite(raw.dueAt) && raw.dueHasTime === true
      ? { dueHasTime: true }
      : {}),
    ...(lane && raw.schedule && typeof raw.schedule === 'object' ? { schedule: raw.schedule } : {}),
    ...(workspace ? { workspace } : {}),
    ...(projectId ? { projectId } : {}),
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
  };
}

function sanitizeLease(raw: any): TaskLease | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.noteId !== 'string' || typeof raw.sessionId !== 'string') return null;
  return {
    noteId: raw.noteId,
    sessionId: raw.sessionId,
    grantedAt: typeof raw.grantedAt === 'number' && Number.isFinite(raw.grantedAt) ? raw.grantedAt : Date.now(),
    ...(raw.by === 'user' || raw.by === 'schedule' ? { by: raw.by } : {}),
    ...(typeof raw.projectId === 'string' && raw.projectId ? { projectId: raw.projectId } : {}),
  };
}

function sanitizeSettings(raw: any): NotesSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const w = raw.webdav && typeof raw.webdav === 'object' ? raw.webdav : {};
  return {
    defaultTitle: typeof raw.defaultTitle === 'string' && raw.defaultTitle.trim() ? raw.defaultTitle.trim() : base.defaultTitle,
    defaultModel: typeof raw.defaultModel === 'string' ? raw.defaultModel.trim() : '',
    dshImportedAt: typeof raw.dshImportedAt === 'number' ? raw.dshImportedAt : null,
    autoCheckUpdates: raw.autoCheckUpdates !== undefined ? Boolean(raw.autoCheckUpdates) : base.autoCheckUpdates,
    autoInstallUpdates: raw.autoInstallUpdates !== undefined ? Boolean(raw.autoInstallUpdates) : base.autoInstallUpdates,
    dueReminder: normalizeDueReminderConfig(raw.dueReminder),
    webdav: {
      enabled: Boolean(w.enabled),
      url: typeof w.url === 'string' ? w.url.trim() : '',
      username: typeof w.username === 'string' ? w.username.trim() : '',
      password: typeof w.password === 'string' ? w.password : '',
      path: typeof w.path === 'string' ? w.path : base.webdav.path,
      intervalMin:
        typeof w.intervalMin === 'number' && Number.isFinite(w.intervalMin)
          ? Math.max(1, Math.min(1440, Math.round(w.intervalMin)))
          : base.webdav.intervalMin,
      keep:
        typeof w.keep === 'number' && Number.isFinite(w.keep)
          ? Math.max(1, Math.min(99, Math.round(w.keep)))
          : base.webdav.keep,
    },
  };
}

export function toPublicSettings(settings: NotesSettings): NotesPublicSettings {
  return {
    defaultTitle: settings.defaultTitle,
    defaultModel: settings.defaultModel,
    dshImportedAt: settings.dshImportedAt ?? null,
    autoCheckUpdates: settings.autoCheckUpdates !== false,
    autoInstallUpdates: Boolean(settings.autoInstallUpdates),
    dueReminder: normalizeDueReminderConfig(settings.dueReminder),
    webdav: {
      enabled: settings.webdav.enabled,
      url: settings.webdav.url,
      username: settings.webdav.username,
      hasPassword: Boolean(settings.webdav.password && settings.webdav.password.length > 0),
      path: settings.webdav.path,
      intervalMin: settings.webdav.intervalMin,
      keep: settings.webdav.keep,
    },
  };
}

export interface NoteStoreSettingsPatch {
  defaultTitle?: string | null;
  defaultModel?: string | null;
  dshImportedAt?: number | null;
  autoCheckUpdates?: boolean;
  autoInstallUpdates?: boolean;
  webdav?: Partial<NotesWebdavConfig> & { clearPassword?: boolean };
  dueReminder?: Partial<NotesDueReminderConfig>;
}

export interface NoteStore {
  init(): Promise<void>;
  getRevision(): number;
  list(): NoteRecord[];
  get(id: string): NoteRecord | undefined;
  create(input: NoteCreateInput): Promise<NoteRecord>;
  update(id: string, patch: NoteUpdateInput): Promise<NoteRecord | undefined>;
  delete(id: string): Promise<boolean>;
  moveLane(id: string, status: TaskStatus): Promise<NoteRecord | undefined>;
  grantTaskLease(
    id: string,
    sessionId: string,
    by?: 'user' | 'schedule',
    projectId?: string,
  ): Promise<NoteRecord | undefined>;
  rollbackTaskExecute(id: string, snapshot: NoteRecord): Promise<void>;
  getLease(id: string): TaskLease | undefined;
  listActiveLeases(): TaskLease[];
  setSchedule(id: string, schedule: NoteSchedule | undefined): Promise<NoteRecord | undefined>;
  setTaskStatusRunning(id: string): Promise<NoteRecord | undefined>;
  settleTaskRun(id: string, ok: boolean, summary?: string, conversationId?: string): Promise<NoteRecord | undefined>;
  resetTaskToTodo(id: string): Promise<NoteRecord | undefined>;
  replaceAll(notes: readonly NoteRecord[]): Promise<void>;
  upsertImportedNotes(notes: readonly NoteRecord[]): Promise<{ imported: number; updated: number }>;
  getSettings(): Promise<NotesSettings>;
  getPublicSettings(): Promise<NotesPublicSettings>;
  updateSettings(patch: NoteStoreSettingsPatch): Promise<NotesSettings>;
}

export function createNoteStore(deps: { dataDir: string; assetStore?: AssetStore }): NoteStore {
  const dataDir = path.resolve(deps.dataDir);
  const notesPath = path.join(dataDir, 'notes.json');
  const settingsPath = path.join(dataDir, 'settings.json');
  const assetStore = deps.assetStore;

  let initialized = false;
  let revision = 0;
  let notesMap = new Map<string, NoteRecord>();
  let leasesMap = new Map<string, TaskLease>();
  let lastNotesMtime = 0;

  let settings: NotesSettings = defaultSettings();
  let lastSettingsMtime = 0;

  let writeChain: Promise<void> = Promise.resolve();

  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = writeChain.then(job, job);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function applyParsedNotesFile(raw: Partial<PersistedNotesFile>, mtime: number): void {
    revision = typeof raw.revision === 'number' && Number.isFinite(raw.revision) ? raw.revision : 0;
    const nextNotes = new Map<string, NoteRecord>();
    if (Array.isArray(raw.notes)) {
      for (const item of raw.notes) {
        const clean = sanitizeNote(item);
        if (clean) nextNotes.set(clean.id, clean);
      }
    }
    const nextLeases = new Map<string, TaskLease>();
    if (Array.isArray(raw.leases)) {
      for (const item of raw.leases) {
        const clean = sanitizeLease(item);
        if (clean && nextNotes.has(clean.noteId)) {
          nextLeases.set(clean.noteId, clean);
        }
      }
    }
    notesMap = nextNotes;
    leasesMap = nextLeases;
    lastNotesMtime = mtime;
  }

  async function loadNotesFromDisk(): Promise<void> {
    const raw = await readJsonSafe<Partial<PersistedNotesFile>>(notesPath, {});
    const mtime = await getFileMtimeMs(notesPath);
    applyParsedNotesFile(raw, mtime);
  }

  function loadNotesFromDiskSync(): void {
    const raw = readJsonSyncSafe<Partial<PersistedNotesFile>>(notesPath, {});
    const mtime = getFileMtimeMsSync(notesPath);
    applyParsedNotesFile(raw, mtime);
  }

  async function reloadNotesIfChanged(): Promise<void> {
    if (!initialized) {
      await loadNotesFromDisk();
      return;
    }
    const diskMtime = await getFileMtimeMs(notesPath);
    if (diskMtime > 0 && diskMtime !== lastNotesMtime) {
      await loadNotesFromDisk();
    }
  }

  function reloadNotesIfChangedSync(): void {
    if (!initialized) {
      loadNotesFromDiskSync();
      return;
    }
    const diskMtime = getFileMtimeMsSync(notesPath);
    if (diskMtime > 0 && diskMtime !== lastNotesMtime) {
      loadNotesFromDiskSync();
    }
  }

  async function persistNotes(): Promise<void> {
    revision += 1;
    const payload: PersistedNotesFile = {
      version: 1,
      revision,
      notes: [...notesMap.values()],
      leases: [...leasesMap.values()],
    };
    await writeJsonAtomic(notesPath, payload);
    lastNotesMtime = await getFileMtimeMs(notesPath);
  }

  async function loadSettingsFromDisk(): Promise<void> {
    const raw = await readJsonSafe<Partial<PersistedSettingsFile>>(settingsPath, {});
    const mtime = await getFileMtimeMs(settingsPath);
    settings = sanitizeSettings(raw.settings ?? raw);
    lastSettingsMtime = mtime;
  }

  async function reloadSettingsIfChanged(): Promise<void> {
    if (!initialized) {
      await loadSettingsFromDisk();
      return;
    }
    const diskMtime = await getFileMtimeMs(settingsPath);
    if (diskMtime > 0 && diskMtime !== lastSettingsMtime) {
      await loadSettingsFromDisk();
    }
  }

  async function persistSettings(): Promise<void> {
    const payload: PersistedSettingsFile = {
      version: 1,
      settings,
    };
    await writeJsonAtomic(settingsPath, payload);
    lastSettingsMtime = await getFileMtimeMs(settingsPath);
  }

  async function normalizeBodyText(text: string): Promise<string> {
    if (!assetStore || !text.includes('data:image/')) return text;
    try {
      return (await assetStore.offloadInlineImages(text)).text;
    } catch {
      return text;
    }
  }

  async function init(): Promise<void> {
    await enqueue(async () => {
      if (assetStore) await assetStore.prepare();
      await loadNotesFromDisk();
      await loadSettingsFromDisk();
      initialized = true;
    });
  }

  function getRevision(): number {
    reloadNotesIfChangedSync();
    return revision;
  }

  function list(): NoteRecord[] {
    reloadNotesIfChangedSync();
    return [...notesMap.values()];
  }

  function get(id: string): NoteRecord | undefined {
    reloadNotesIfChangedSync();
    return notesMap.get(id);
  }

  async function create(input: NoteCreateInput): Promise<NoteRecord> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      await reloadSettingsIfChanged();
      const now = Date.now();
      const text = await normalizeBodyText(input.text ?? '');
      const laneStatus = input.lane?.status ?? input.laneStatus;
      let lane: NoteLane | undefined = laneStatus
        ? {
            ...(input.lane ?? {}),
            status: laneStatus,
          }
        : undefined;
      if (lane) lane = withRunHistory(lane);

      const schedule =
        lane && input.schedule !== undefined ? normalizeSchedule(input.schedule, now) : undefined;

      const rawWorkspace = input.workspace?.trim();
      const workspace = rawWorkspace && (!lane && isNoWorkspace(rawWorkspace) ? undefined : rawWorkspace);
      const noWs = isNoWorkspace(workspace);
      if (lane && noWs && lane.environmentId) {
        delete lane.environmentId;
      }
      const projectId = noWs ? undefined : input.projectId?.trim();

      const note: NoteRecord = {
        id: input.id?.trim() || randomUUID(),
        title: input.title?.trim() || settings.defaultTitle || DEFAULT_NOTE_TITLE,
        text,
        pinned: Boolean(input.pinned),
        archived: Boolean(input.archived),
        color: input.color ? normalizeNoteColor(input.color) : DEFAULT_NOTE_COLOR,
        origin: input.origin === 'agent' ? 'agent' : 'user',
        ...(lane ? { lane } : {}),
        ...(typeof input.dueAt === 'number' && Number.isFinite(input.dueAt) ? { dueAt: input.dueAt } : {}),
        ...(typeof input.dueAt === 'number' && Number.isFinite(input.dueAt) && input.dueHasTime === true
          ? { dueHasTime: true }
          : {}),
        ...(schedule ? { schedule } : {}),
        ...(workspace ? { workspace } : {}),
        ...(projectId ? { projectId } : {}),
        createdAt: now,
        updatedAt: now,
      };

      notesMap.set(note.id, note);
      await persistNotes();
      return note;
    });
  }

  async function update(id: string, patch: NoteUpdateInput): Promise<NoteRecord | undefined> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      const current = notesMap.get(id);
      if (!current) return undefined;

      const now = Date.now();
      const nextText = patch.text !== undefined ? await normalizeBodyText(patch.text) : current.text;

      let nextLane: NoteLane | undefined = current.lane;
      let shouldRevokeLease = false;

      if (patch.lane === null || patch.lane?.clear === true) {
        nextLane = undefined;
        shouldRevokeLease = true;
      } else if (patch.lane !== undefined) {
        const nextStatus = patch.lane.status ?? current.lane?.status;
        if (!nextStatus || !isTaskStatus(nextStatus)) {
          throw new Error('lane patch 缺 status：便签无 lane 时须同时提供 status');
        }

        const nextAgentPreset =
          patch.lane.agentPreset === undefined
            ? current.lane?.agentPreset
            : patch.lane.agentPreset.trim() || undefined;
        const nextModel =
          patch.lane.model === undefined
            ? current.lane?.model
            : patch.lane.model === null || patch.lane.model === ''
              ? undefined
              : patch.lane.model;
        const nextEnvId =
          patch.lane.environmentId === undefined
            ? current.lane?.environmentId
            : patch.lane.environmentId.trim() || undefined;

        nextLane = {
          ...(current.lane ?? {}),
          status: nextStatus,
          ...(patch.lane.run !== undefined ? { run: patch.lane.run } : {}),
          ...(Array.isArray(patch.lane.runs) ? { runs: patch.lane.runs } : {}),
          ...(nextAgentPreset !== undefined ? { agentPreset: nextAgentPreset } : {}),
          ...(nextModel !== undefined ? { model: nextModel } : {}),
          ...(nextEnvId !== undefined ? { environmentId: nextEnvId } : {}),
        };
        if (patch.lane.agentPreset === '') delete nextLane.agentPreset;
        if (patch.lane.model === null || patch.lane.model === '') delete nextLane.model;
        if (patch.lane.environmentId === '') delete nextLane.environmentId;

        const statusChanged = patch.lane.status !== undefined && patch.lane.status !== current.lane?.status;
        const currentRunOpen = current.lane?.run !== undefined && current.lane.run.finishedAt === undefined;
        if (statusChanged) {
          shouldRevokeLease = true;
          if (currentRunOpen && current.lane) {
            const settled = settleRun(current.lane, false, '用户手动接管', now);
            nextLane = withRunHistory({
              ...nextLane,
              run: settled.run,
            });
          }
        }
        nextLane = withRunHistory(nextLane);
      }

      if (patch.archived === true) {
        shouldRevokeLease = true;
      }

      const rawWorkspace =
        patch.workspace === undefined
          ? current.workspace
          : patch.workspace === null || patch.workspace.trim() === ''
            ? undefined
            : patch.workspace.trim();
      const workspace = rawWorkspace && (!nextLane && isNoWorkspace(rawWorkspace) ? undefined : rawWorkspace);
      const noWs = isNoWorkspace(workspace);
      if (nextLane && noWs && nextLane.environmentId) {
        nextLane = { ...nextLane };
        delete nextLane.environmentId;
      }

      const projectId = noWs
        ? undefined
        : patch.projectId === undefined
          ? current.projectId
          : patch.projectId === null || patch.projectId.trim() === ''
            ? undefined
            : patch.projectId.trim();

      const dueAt =
        patch.dueAt === undefined
          ? current.dueAt
          : patch.dueAt === null || patch.dueAt <= 0
            ? undefined
            : patch.dueAt;

      const dueHasTime =
        dueAt === undefined
          ? undefined
          : patch.dueHasTime === undefined
            ? current.dueHasTime
            : patch.dueHasTime === true
              ? true
              : undefined;

      let schedule = current.schedule;
      if (patch.schedule === null) {
        schedule = undefined;
      } else if (patch.schedule !== undefined) {
        schedule = normalizeSchedule(
          {
            ...(current.schedule ?? {}),
            ...patch.schedule,
          },
          now,
        );
      }
      if (!nextLane) {
        schedule = undefined;
      }

      const nextNote: NoteRecord = {
        id: current.id,
        title: patch.title !== undefined ? patch.title : current.title,
        text: nextText,
        pinned: patch.pinned !== undefined ? patch.pinned : current.pinned,
        archived: patch.archived !== undefined ? patch.archived : current.archived,
        color: patch.color !== undefined ? normalizeNoteColor(patch.color) : current.color,
        origin: current.origin,
        ...(nextLane ? { lane: nextLane } : {}),
        ...(dueAt !== undefined ? { dueAt } : {}),
        ...(dueHasTime === true ? { dueHasTime: true } : {}),
        ...(schedule ? { schedule } : {}),
        ...(workspace !== undefined ? { workspace } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        createdAt: current.createdAt,
        updatedAt: now,
      };

      if (shouldRevokeLease) {
        leasesMap.delete(id);
      }
      notesMap.set(id, nextNote);
      await persistNotes();
      return nextNote;
    });
  }

  async function del(id: string): Promise<boolean> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      const existed = notesMap.delete(id);
      const leaseExisted = leasesMap.delete(id);
      if (existed || leaseExisted) {
        await persistNotes();
      }
      return existed;
    });
  }

  async function moveLane(id: string, status: TaskStatus): Promise<NoteRecord | undefined> {
    return update(id, { lane: { status } });
  }

  async function grantTaskLease(
    id: string,
    sessionId: string,
    by: 'user' | 'schedule' = 'user',
    projectId?: string,
  ): Promise<NoteRecord | undefined> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      const current = notesMap.get(id);
      if (!current) {
        throw new Error(`Note not found: ${id}`);
      }
      if (current.archived || !current.lane) {
        throw new Error(`Note ${id} is not an active task`);
      }

      const existingLease = leasesMap.get(id);
      const canRebindPending =
        existingLease !== undefined &&
        existingLease.sessionId.startsWith('pending:') &&
        !sessionId.startsWith('pending:');
      if (existingLease && !canRebindPending) {
        throw new Error(`Task ${id} already has an active lease`);
      }

      const now = Date.now();
      const lease: TaskLease = {
        noteId: id,
        sessionId,
        grantedAt: existingLease?.grantedAt ?? now,
        by: existingLease?.by ?? by,
        ...(projectId ? { projectId } : existingLease?.projectId ? { projectId: existingLease.projectId } : {}),
      };
      leasesMap.set(id, lease);

      const nextLane: NoteLane =
        canRebindPending && current.lane.run
          ? {
              ...current.lane,
              status: 'running',
              run: {
                ...current.lane.run,
                conversationId: sessionId,
              },
            }
          : beginRun(current.lane, now, by, sessionId);

      const nextNote: NoteRecord = {
        ...current,
        lane: nextLane,
        updatedAt: now,
      };
      notesMap.set(id, nextNote);
      await persistNotes();
      return nextNote;
    });
  }

  async function rollbackTaskExecute(id: string, snapshot: NoteRecord): Promise<void> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      leasesMap.delete(id);
      notesMap.set(id, snapshot);
      await persistNotes();
    });
  }

  function getLease(id: string): TaskLease | undefined {
    reloadNotesIfChangedSync();
    return leasesMap.get(id);
  }

  function listActiveLeases(): TaskLease[] {
    reloadNotesIfChangedSync();
    return [...leasesMap.values()];
  }

  async function setSchedule(id: string, schedule: NoteSchedule | undefined): Promise<NoteRecord | undefined> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      const current = notesMap.get(id);
      if (!current) return undefined;
      const { schedule: _old, ...rest } = current;
      const nextNote: NoteRecord = {
        ...rest,
        ...(schedule ? { schedule } : {}),
        updatedAt: Date.now(),
      };
      notesMap.set(id, nextNote);
      await persistNotes();
      return nextNote;
    });
  }

  async function setTaskStatusRunning(id: string): Promise<NoteRecord | undefined> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      const current = notesMap.get(id);
      if (!current?.lane) return undefined;
      const now = Date.now();
      const lane =
        current.lane.run === undefined
          ? beginRun(current.lane, now, 'user')
          : { ...current.lane, status: 'running' as const };
      const nextNote: NoteRecord = {
        ...current,
        lane,
        updatedAt: now,
      };
      notesMap.set(id, nextNote);
      await persistNotes();
      return nextNote;
    });
  }

  async function settleTaskRun(
    id: string,
    ok: boolean,
    summary = '',
    conversationId?: string,
  ): Promise<NoteRecord | undefined> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      const current = notesMap.get(id);
      if (!current?.lane) return undefined;
      const now = Date.now();

      const nextStatus: TaskStatus =
        current.schedule?.enabled === true && current.schedule.mode !== 'once'
          ? 'todo'
          : ok
            ? 'done'
            : 'failed';

      const baseLane: NoteLane =
        conversationId && !current.lane.run?.conversationId
          ? {
              ...current.lane,
              run: {
                ...(current.lane.run ?? { startedAt: now }),
                conversationId,
              },
            }
          : current.lane;

      const lane = withRunHistory({
        ...settleRun(baseLane, ok, summary, now),
        status: nextStatus,
      });

      leasesMap.delete(id);
      const nextSchedule = current.schedule ? applyRunResult(current.schedule, ok) : undefined;
      const nextNote: NoteRecord = {
        ...current,
        lane,
        ...(nextSchedule ? { schedule: nextSchedule } : {}),
        updatedAt: now,
      };
      notesMap.set(id, nextNote);
      await persistNotes();
      return nextNote;
    });
  }

  async function resetTaskToTodo(id: string): Promise<NoteRecord | undefined> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      const current = notesMap.get(id);
      if (!current?.lane) return undefined;
      const now = Date.now();
      leasesMap.delete(id);

      const wasOpen = current.lane.run !== undefined && current.lane.run.finishedAt === undefined;
      const nextLane: NoteLane = wasOpen
        ? withRunHistory({
            ...settleRun(current.lane, false, '用户手动接管', now),
            status: 'todo',
          })
        : {
            ...current.lane,
            status: 'todo',
          };

      const nextNote: NoteRecord = {
        ...current,
        lane: nextLane,
        updatedAt: now,
      };
      notesMap.set(id, nextNote);
      await persistNotes();
      return nextNote;
    });
  }

  async function replaceAll(notes: readonly NoteRecord[]): Promise<void> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      leasesMap.clear();
      notesMap.clear();
      for (const rawNote of notes) {
        const clean = sanitizeNote(rawNote);
        if (!clean) continue;
        const text = await normalizeBodyText(clean.text);
        notesMap.set(clean.id, { ...clean, text });
      }
      await persistNotes();
    });
  }

  async function upsertImportedNotes(notes: readonly NoteRecord[]): Promise<{ imported: number; updated: number }> {
    return enqueue(async () => {
      await reloadNotesIfChanged();
      let imported = 0;
      let updated = 0;
      for (const rawNote of notes) {
        const clean = sanitizeNote(rawNote);
        if (!clean) continue;
        const existing = notesMap.get(clean.id);
        if (!existing) {
          notesMap.set(clean.id, clean);
          imported += 1;
        } else if (clean.updatedAt > existing.updatedAt || (!existing.projectId && clean.projectId)) {
          notesMap.set(clean.id, {
            ...clean,
            projectId: clean.projectId ?? existing.projectId,
          });
          updated += 1;
        }
      }
      if (imported > 0 || updated > 0) {
        await persistNotes();
      }
      return { imported, updated };
    });
  }

  async function getSettings(): Promise<NotesSettings> {
    await reloadSettingsIfChanged();
    return settings;
  }

  async function getPublicSettings(): Promise<NotesPublicSettings> {
    return toPublicSettings(await getSettings());
  }

  async function updateSettings(patch: NoteStoreSettingsPatch): Promise<NotesSettings> {
    return enqueue(async () => {
      await reloadSettingsIfChanged();
      const nextDefaultTitle =
        patch.defaultTitle === undefined
          ? settings.defaultTitle
          : patch.defaultTitle === null || patch.defaultTitle.trim() === ''
            ? DEFAULT_NOTE_TITLE
            : patch.defaultTitle.trim();

      const nextDefaultModel =
        patch.defaultModel === undefined
          ? settings.defaultModel
          : patch.defaultModel === null
            ? ''
            : patch.defaultModel.trim();

      const nextDshImportedAt =
        patch.dshImportedAt === undefined ? settings.dshImportedAt : patch.dshImportedAt;

      const w = patch.webdav;
      const nextWebdav: NotesWebdavConfig = w
        ? {
            enabled: w.enabled !== undefined ? Boolean(w.enabled) : settings.webdav.enabled,
            url: w.url !== undefined ? w.url.trim() : settings.webdav.url,
            username: w.username !== undefined ? w.username.trim() : settings.webdav.username,
            password: w.clearPassword
              ? ''
              : w.password !== undefined
                ? w.password
                : settings.webdav.password,
            path: w.path !== undefined ? w.path : settings.webdav.path,
            intervalMin:
              w.intervalMin !== undefined && Number.isFinite(w.intervalMin)
                ? Math.max(1, Math.min(1440, Math.round(w.intervalMin)))
                : settings.webdav.intervalMin,
            keep:
              w.keep !== undefined && Number.isFinite(w.keep)
                ? Math.max(1, Math.min(99, Math.round(w.keep)))
                : settings.webdav.keep,
          }
        : settings.webdav;

      const nextAutoCheckUpdates =
        patch.autoCheckUpdates !== undefined
          ? Boolean(patch.autoCheckUpdates)
          : settings.autoCheckUpdates;

      const nextAutoInstallUpdates =
        patch.autoInstallUpdates !== undefined
          ? Boolean(patch.autoInstallUpdates)
          : settings.autoInstallUpdates;

      const nextDueReminder = patch.dueReminder
        ? normalizeDueReminderConfig({
            ...settings.dueReminder,
            ...patch.dueReminder,
          })
        : normalizeDueReminderConfig(settings.dueReminder);

      settings = {
        defaultTitle: nextDefaultTitle,
        defaultModel: nextDefaultModel,
        dshImportedAt: nextDshImportedAt ?? null,
        autoCheckUpdates: nextAutoCheckUpdates,
        autoInstallUpdates: nextAutoCheckUpdates ? nextAutoInstallUpdates : false,
        webdav: nextWebdav,
        dueReminder: nextDueReminder,
      };
      await persistSettings();
      return settings;
    });
  }

  return {
    init,
    getRevision,
    list,
    get,
    create,
    update,
    delete: del,
    moveLane,
    grantTaskLease,
    rollbackTaskExecute,
    getLease,
    listActiveLeases,
    setSchedule,
    setTaskStatusRunning,
    settleTaskRun,
    resetTaskToTodo,
    replaceAll,
    upsertImportedNotes,
    getSettings,
    getPublicSettings,
    updateSettings,
  };
}
