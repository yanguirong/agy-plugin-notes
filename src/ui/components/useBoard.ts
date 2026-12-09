import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgyModelOption,
  AgyProjectOption,
  BootstrapPayload,
  DshDetectResult,
  DshImportResult,
  DueReminderStateMap,
  NoteRecord,
  NotesPublicSettings,
  ReloadServerResult,
  TaskStatus,
  UpdateInstallState,
  UpdateNotice,
  WebdavStatus,
} from '../../shared/types';
import {
  DEFAULT_NOTE_TITLE,
  DEFAULT_WEBDAV_INTERVAL_MIN,
  DEFAULT_WEBDAV_KEEP,
  DUE_REMINDER_SNOOZE_MS,
} from '../../shared/constants';
import { defaultDueReminderConfig, normalizeDueReminderConfig } from '../../shared/due-reminder';
import { bridge } from '../mcp-bridge';
import { MODEL_FALLBACK } from './tokens';
import {
  hasPendingUpdateNotice,
  isInstallInFlight,
  isSameMajor,
  runServerReload,
  type ServerReloadState,
} from './updateFormat';

export type { DshDetectResult as DshStatus, NotesPublicSettings as BoardSettings, WebdavStatus };

export interface BoardState {
  loading: boolean;
  revision: number;
  notes: NoteRecord[];
  settings: NotesPublicSettings;
  webdavStatus: WebdavStatus | null;
  projects: AgyProjectOption[];
  models: AgyModelOption[];
  dsh: DshDetectResult | null;
  updateNotice: UpdateNotice | null;
  updateInstall: UpdateInstallState;
  serverReload: ServerReloadState;
  dueReminders: DueReminderStateMap;
  error: string | null;
}

const DEFAULT_SETTINGS: NotesPublicSettings = {
  defaultTitle: DEFAULT_NOTE_TITLE,
  defaultModel: '',
  webdav: {
    enabled: false,
    url: '',
    path: 'agy/notes/',
    username: '',
    hasPassword: false,
    intervalMin: DEFAULT_WEBDAV_INTERVAL_MIN,
    keep: DEFAULT_WEBDAV_KEEP,
  },
  dueReminder: defaultDueReminderConfig(),
  dshImportedAt: null,
  autoCheckUpdates: true,
  autoInstallUpdates: false,
};

function normalizeSettings(raw: any): NotesPublicSettings {
  const w = raw?.webdav ?? {};
  return {
    defaultTitle: raw?.defaultTitle || DEFAULT_SETTINGS.defaultTitle,
    defaultModel: raw?.defaultModel ?? '',
    webdav: {
      enabled: Boolean(w.enabled),
      url: w.url ?? '',
      path: w.path ?? DEFAULT_SETTINGS.webdav.path,
      username: w.username ?? '',
      hasPassword: Boolean(w.hasPassword ?? w.password),
      intervalMin: Number(w.intervalMin ?? DEFAULT_WEBDAV_INTERVAL_MIN),
      keep: Number(w.keep ?? DEFAULT_WEBDAV_KEEP),
    },
    dueReminder: normalizeDueReminderConfig(raw?.dueReminder),
    dshImportedAt: raw?.dshImportedAt ?? null,
    autoCheckUpdates: raw?.autoCheckUpdates !== false,
    autoInstallUpdates: Boolean(raw?.autoInstallUpdates),
  };
}

function normalizeDsh(raw: any): DshDetectResult | null {
  if (!raw || typeof raw !== 'object') return null;
  return {
    available: Boolean(raw.available),
    dshHome: String(raw.dshHome ?? ''),
    noteCount: Number(raw.noteCount ?? 0),
    assetCount: Number(raw.assetCount ?? 0),
    alreadyImportedCount: Number(raw.alreadyImportedCount ?? 0),
  };
}

const noteOf = (r: any): NoteRecord | null => (r?.note && typeof r.note === 'object' ? r.note : r?.id ? r : null);

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e ?? '操作失败');
}

export function useBoard() {
  const [state, setState] = useState<BoardState>({
    loading: true,
    revision: 0,
    notes: [],
    settings: DEFAULT_SETTINGS,
    webdavStatus: null,
    projects: [],
    models: MODEL_FALLBACK,
    dsh: null,
    updateNotice: null,
    updateInstall: { status: 'idle' },
    serverReload: { phase: 'idle' },
    dueReminders: {},
    error: null,
  });
  const revRef = useRef(0);
  const dueRevRef = useRef(0);
  const updateSigRef = useRef('');
  const lastAutoCheckAttemptRef = useRef(0);
  const notesRef = useRef<NoteRecord[]>([]);
  notesRef.current = state.notes;
  const updateRef = useRef({ notice: state.updateNotice, install: state.updateInstall });
  updateRef.current = { notice: state.updateNotice, install: state.updateInstall };
  const reloadingServerRef = useRef(false);
  const autoAttemptedVersionRef = useRef('');

  const applyUpdateDelta = useCallback((r: any) => {
    if (!r || typeof r !== 'object') return;
    if (typeof r.updateSignature === 'string') updateSigRef.current = r.updateSignature;
    const hasNotice = 'updateNotice' in r && Boolean(r.updateNotice);
    const hasInstall = 'updateInstall' in r && Boolean(r.updateInstall);
    if (!hasNotice && !hasInstall) return;
    setState((s) => ({
      ...s,
      ...(hasNotice ? { updateNotice: r.updateNotice as UpdateNotice } : {}),
      ...(hasInstall ? { updateInstall: r.updateInstall as UpdateInstallState } : {}),
    }));
  }, []);

  const applyDueReminders = useCallback((dueReminders: unknown, dueReminderRevision: unknown) => {
    if (!dueReminders || typeof dueReminders !== 'object') return;
    if (typeof dueReminderRevision === 'number') {
      if (dueReminderRevision < dueRevRef.current) return;
      dueRevRef.current = dueReminderRevision;
    }
    setState((s) =>
      JSON.stringify(s.dueReminders) === JSON.stringify(dueReminders)
        ? s
        : { ...s, dueReminders: dueReminders as DueReminderStateMap },
    );
  }, []);

  const applySnapshot = useCallback((snap: any) => {
    if (!snap || typeof snap !== 'object') return;
    if (typeof snap.revision === 'number') revRef.current = snap.revision;
    if (typeof snap.updateSignature === 'string') updateSigRef.current = snap.updateSignature;
    let nextDueReminders: DueReminderStateMap | undefined;
    if (snap.dueReminders && typeof snap.dueReminders === 'object') {
      const incomingDueRev = typeof snap.dueReminderRevision === 'number' ? snap.dueReminderRevision : undefined;
      if (incomingDueRev === undefined || incomingDueRev >= dueRevRef.current) {
        if (incomingDueRev !== undefined) dueRevRef.current = incomingDueRev;
        nextDueReminders = snap.dueReminders as DueReminderStateMap;
      }
    }
    setState((s) => ({
      ...s,
      loading: false,
      revision: revRef.current,
      notes: Array.isArray(snap.notes) ? snap.notes : s.notes,
      settings: snap.settings ? normalizeSettings(snap.settings) : s.settings,
      webdavStatus: 'webdavStatus' in snap ? (snap.webdavStatus ?? null) : s.webdavStatus,
      projects: Array.isArray(snap.projects) ? snap.projects : s.projects,
      models: Array.isArray(snap.models) && snap.models.length > 0 ? snap.models : s.models,
      dsh: 'dshStatus' in snap || 'dshImportStatus' in snap ? normalizeDsh(snap.dshStatus ?? snap.dshImportStatus) : s.dsh,
      updateNotice: 'updateNotice' in snap && snap.updateNotice ? (snap.updateNotice as UpdateNotice) : s.updateNotice,
      updateInstall:
        'updateInstall' in snap && snap.updateInstall
          ? (snap.updateInstall as UpdateInstallState)
          : s.updateInstall,
      dueReminders: nextDueReminders ?? s.dueReminders,
    }));
  }, []);

  const setError = useCallback((e: unknown) => {
    setState((s) => ({ ...s, loading: false, error: e == null ? null : errorText(e) }));
  }, []);

  const reload = useCallback(async (opts?: { forceProjects?: boolean }) => {
    try {
      const uiVisible = bridge.isPanelVisible();
      applySnapshot(
        await bridge.rpc('bootstrap', {
          uiVisible,
          clientId: bridge.clientId,
          ...(opts?.forceProjects ? { forceProjects: true } : {}),
        }),
      );
    } catch (e) {
      setError(e);
    }
  }, [applySnapshot, setError]);

  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    void (async () => {
      try {
        await bridge.connect();
        if (cancelled) return;
        await reload();
        stop = bridge.startPolling(
          () => revRef.current,
          (r) => {
            if (!r) return;
            if (r.changed === false) {
              applyDueReminders(r.dueReminders, r.dueReminderRevision);
              applyUpdateDelta(r);
              return;
            }
            if (typeof r.revision === 'number' && r.revision <= revRef.current) {
              applyUpdateDelta(r);
              return;
            }
            if (Array.isArray(r.notes)) applySnapshot(r);
            else void reload();
          },
          () => updateSigRef.current,
        );
      } catch (e) {
        setError(e);
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, [reload, applySnapshot, applyDueReminders, applyUpdateDelta, setError]);

  const upsert = useCallback((note: NoteRecord | null, revision?: number) => {
    if (typeof revision === 'number') revRef.current = Math.max(revRef.current, revision);
    if (!note) return;
    setState((s) => {
      const idx = s.notes.findIndex((n) => n.id === note.id);
      const notes = idx >= 0 ? s.notes.map((n) => (n.id === note.id ? note : n)) : [note, ...s.notes];
      return { ...s, notes, revision: revRef.current };
    });
  }, []);

  /** Optimistic local patch → server → reconcile (rollback on failure). */
  const mutate = useCallback(
    async (id: string, optimistic: (n: NoteRecord) => NoteRecord, call: () => Promise<any>) => {
      const before = notesRef.current.find((n) => n.id === id);
      if (before) {
        setState((s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? optimistic(n) : n)) }));
      }
      try {
        const r = await call();
        upsert(noteOf(r), r?.revision);
        return noteOf(r);
      } catch (e) {
        if (before) upsert(before);
        setError(e);
        throw e;
      }
    },
    [upsert, setError],
  );

  const api = useMemo(
    () => ({
      reload,
      clearError: () => setError(null),
      setError,

      async createNote(data: Record<string, unknown>): Promise<NoteRecord> {
        const r = await bridge.rpc('create_note', { data, ...data });
        const note = noteOf(r);
        upsert(note, r?.revision);
        if (!note) throw new Error('创建失败');
        return note;
      },

      async saveNote(id: string, patch: Record<string, unknown>): Promise<NoteRecord> {
        const r = await bridge.rpc('update_note', { id, patch });
        const note = noteOf(r);
        upsert(note, r?.revision);
        if (!note) throw new Error('保存失败');
        return note;
      },

      updateNote(id: string, patch: Record<string, unknown>) {
        return mutate(
          id,
          (n) => {
            const next: any = { ...n, ...patch, updatedAt: Date.now() };
            if (patch.dueAt === null) {
              delete next.dueAt;
              delete next.dueHasTime;
            }
            if (patch.dueHasTime === false || patch.dueHasTime === null) delete next.dueHasTime;
            if (patch.schedule === null) delete next.schedule;
            if (patch.lane && typeof patch.lane === 'object') next.lane = { ...n.lane, ...(patch.lane as object) };
            return next;
          },
          () => bridge.rpc('update_note', { id, patch }),
        );
      },

      moveLane(id: string, status: TaskStatus) {
        return mutate(
          id,
          (n) => ({ ...n, lane: { ...(n.lane ?? {}), status } as any, updatedAt: Date.now() }),
          () => bridge.rpc('move_lane', { id, status }),
        );
      },

      async deleteNote(id: string) {
        const before = notesRef.current.find((n) => n.id === id);
        setState((s) => ({ ...s, notes: s.notes.filter((n) => n.id !== id) }));
        try {
          const r = await bridge.rpc('delete_note', { id });
          if (typeof r?.revision === 'number') revRef.current = Math.max(revRef.current, r.revision);
        } catch (e) {
          if (before) upsert(before);
          setError(e);
        }
      },

      async dispatch(id: string, opts?: { silent?: boolean }) {
        try {
          const r = await bridge.rpc('dispatch_note', { id });
          upsert(noteOf(r), r?.revision);
          if (!noteOf(r)) {
            void reload({ forceProjects: true });
          } else if (typeof r?.projectId === 'string' && r.projectId) {
            const pid = r.projectId;
            setState((s) => {
              if (!s.projects.some((p) => (p.projectId || p.id) === pid)) {
                void bridge
                  .rpc<{ projects?: AgyProjectOption[] }>('list_projects', { force: true })
                  .then((res) => {
                    if (Array.isArray(res?.projects)) {
                      setState((cur) => ({ ...cur, projects: res.projects! }));
                    }
                  })
                  .catch(() => {});
              }
              return s;
            });
          }
        } catch (e) {
          if (!opts?.silent) setError(e);
          throw e;
        }
      },

      async resetTask(id: string, opts?: { silent?: boolean }) {
        try {
          const r = await bridge.rpc('reset_task', { id });
          upsert(noteOf(r), r?.revision);
          if (!noteOf(r)) void reload();
        } catch (e) {
          if (!opts?.silent) setError(e);
          throw e;
        }
      },

      async updateSettings(patch: Record<string, unknown>) {
        const r = await bridge.rpc('update_settings', { patch });
        const raw = r?.settings ?? r;
        setState((s) => ({
          ...s,
          settings: raw && typeof raw === 'object' ? normalizeSettings(raw) : s.settings,
          webdavStatus: r?.webdavStatus ?? s.webdavStatus,
        }));
        return r;
      },

      async detectDsh() {
        const r = await bridge.rpc('dsh_detect');
        const dsh = normalizeDsh(r);
        setState((s) => ({ ...s, dsh }));
        return dsh;
      },

      async importDsh(): Promise<DshImportResult> {
        const r = await bridge.rpc<DshImportResult>('dsh_import');
        await reload();
        return r;
      },

      async refreshProjects() {
        try {
          const r = await bridge.rpc('list_projects');
          const projects = Array.isArray(r) ? r : r?.projects;
          if (Array.isArray(projects)) setState((s) => ({ ...s, projects }));
        } catch {
          /* keep cached list */
        }
      },

      async refreshModels() {
        try {
          const r = await bridge.rpc('list_models');
          const models = Array.isArray(r) ? r : r?.models;
          if (Array.isArray(models) && models.length > 0) setState((s) => ({ ...s, models }));
        } catch {
          /* keep cached list */
        }
      },

      async checkUpdates({ force = true, auto = false }: { force?: boolean; auto?: boolean } = {}) {
        const r = await bridge.rpc<any>('update_check', { force, auto });
        if (typeof r?.updateSignature === 'string') updateSigRef.current = r.updateSignature;
        setState((s) => ({
          ...s,
          updateNotice: r?.notice ? (r.notice as UpdateNotice) : s.updateNotice,
          updateInstall: r?.install ? (r.install as UpdateInstallState) : s.updateInstall,
        }));
        return (r?.notice ?? null) as UpdateNotice | null;
      },

      async dismissUpdate(version: string) {
        setState((s) => ({
          ...s,
          updateNotice: s.updateNotice ? { ...s.updateNotice, dismissedVersion: version } : s.updateNotice,
        }));
        try {
          const r = await bridge.rpc<any>('update_dismiss', { version });
          if (typeof r?.updateSignature === 'string') updateSigRef.current = r.updateSignature;
          if (r?.notice) {
            setState((s) => ({ ...s, updateNotice: r.notice as UpdateNotice }));
          }
        } catch {
          /* keep optimistic dismissal */
        }
      },

      async installUpdate(version: string, { auto = false }: { auto?: boolean } = {}) {
        if (!auto) {
          setState((s) => ({ ...s, updateInstall: { status: 'preparing', version } }));
        }
        try {
          const r = await bridge.rpc<any>('update_install', { version, auto });
          if (typeof r?.updateSignature === 'string') updateSigRef.current = r.updateSignature;
          if (r?.install) {
            setState((s) => ({ ...s, updateInstall: r.install as UpdateInstallState }));
          }
          return r;
        } catch (e) {
          const errState: UpdateInstallState = { status: 'failed', version, error: errorText(e) };
          setState((s) => ({ ...s, updateInstall: errState }));
          throw e;
        }
      },

      async refreshUpdateStatus() {
        try {
          const r = await bridge.rpc<any>('update_status');
          if (typeof r?.updateSignature === 'string') updateSigRef.current = r.updateSignature;
          setState((s) => ({
            ...s,
            updateInstall: r?.install ? (r.install as UpdateInstallState) : s.updateInstall,
            updateNotice: r?.notice ? (r.notice as UpdateNotice) : s.updateNotice,
          }));
          return (r?.install ?? null) as UpdateInstallState | null;
        } catch {
          return null;
        }
      },

      clearServerReload() {
        setState((s) => (s.serverReload.phase === 'reloading' || s.serverReload.phase === 'idle' ? s : { ...s, serverReload: { phase: 'idle' } }));
      },

      async reloadServer(): Promise<ServerReloadState | null> {
        if (reloadingServerRef.current) return null;
        reloadingServerRef.current = true;
        const { install, notice } = updateRef.current;
        const targetVersion = install.version || notice?.version || undefined;
        setState((s) => ({ ...s, serverReload: { phase: 'reloading', version: targetVersion } }));
        try {
          const outcome = await runServerReload(
            {
              targetVersion,
              previousVersion: notice?.currentVersion || install.previousVersion,
              uiChanged: install.uiChanged,
              metadataChanged: install.metadataChanged,
            },
            {
              callReload: (payload) => bridge.rpc<ReloadServerResult>('reload_server', payload),
              bootstrap: () => bridge.rpc<BootstrapPayload>('bootstrap', { uiVisible: bridge.isPanelVisible(), clientId: bridge.clientId }),
            },
          );
          if (outcome.snapshot) applySnapshot(outcome.snapshot);
          setState((s) => ({ ...s, serverReload: outcome.state }));
          return outcome.state;
        } finally {
          reloadingServerRef.current = false;
        }
      },

      async dismissDueReminders(noteIds: string[]) {
        if (!noteIds.length) return;
        const r = await bridge.rpc<any>('due_reminder_dismiss', { noteIds });
        applyDueReminders(r?.dueReminders, r?.dueReminderRevision);
      },

      async snoozeDueReminders(noteIds: string[], durationMs = DUE_REMINDER_SNOOZE_MS) {
        if (!noteIds.length) return;
        const r = await bridge.rpc<any>('due_reminder_snooze', { noteIds, durationMs });
        applyDueReminders(r?.dueReminders, r?.dueReminderRevision);
      },

      async testDesktopNotification() {
        await bridge.rpc<any>('due_reminder_test');
      },
    }),
    [reload, applySnapshot, setError, upsert, mutate, applyDueReminders],
  );

  // Automatic GitHub update check: 3s after load, on keep-alive panel re-entry (60s throttle),
  // one 45s retry on transient cold-start error, and every 6h; server enforces TTL & boot cooldown.
  useEffect(() => {
    if (state.loading || !state.settings.autoCheckUpdates) return;
    let disposed = false;
    let retryTimer = 0;

    const runAutoCheck = (canRetry: boolean, bypassThrottle = false) => {
      if (disposed || !bridge.isPanelVisible()) return;
      const nowMs = Date.now();
      if (!bypassThrottle && nowMs - lastAutoCheckAttemptRef.current < 60_000) return;
      lastAutoCheckAttemptRef.current = nowMs;
      void api
        .checkUpdates({ force: false, auto: true })
        .then((notice) => {
          if (disposed || !canRetry || notice?.checkStatus !== 'error') return;
          window.clearTimeout(retryTimer);
          retryTimer = window.setTimeout(() => {
            retryTimer = 0;
            runAutoCheck(false, true);
          }, 45_000);
        })
        .catch(() => undefined);
    };

    const startupTimer = window.setTimeout(() => runAutoCheck(true), 3_000);
    const periodicTimer = window.setInterval(() => runAutoCheck(false, true), 6 * 3600_000);
    const unsubVisibility = bridge.onPanelVisibilityChange((visible) => {
      if (visible) runAutoCheck(true);
    });
    return () => {
      disposed = true;
      window.clearTimeout(startupTimer);
      window.clearTimeout(retryTimer);
      window.clearInterval(periodicTimer);
      unsubVisibility();
    };
  }, [state.loading, state.settings.autoCheckUpdates, api]);

  // Poll install state every 900ms while an update job is active.
  const installing = isInstallInFlight(state.updateInstall);
  useEffect(() => {
    if (!installing) return;
    const poll = () => {
      if (document.visibilityState !== 'hidden') {
        void api.refreshUpdateStatus();
      }
    };
    const timer = window.setInterval(poll, 900);
    document.addEventListener('visibilitychange', poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [installing, api]);

  // Idle auto-install for same-major updates when enabled and no tasks are running.
  const hasRunningTask = useMemo(
    () => state.notes.some((n) => !n.archived && n.lane?.status === 'running'),
    [state.notes],
  );
  useEffect(() => {
    if (state.loading) return;
    if (!state.settings.autoCheckUpdates || !state.settings.autoInstallUpdates) return;
    if (hasRunningTask) return;
    if (isInstallInFlight(state.updateInstall) || state.updateInstall.status === 'completed') return;
    const notice = state.updateNotice;
    if (!hasPendingUpdateNotice(notice) || !notice?.canInstall || !notice.version) return;
    if (!isSameMajor(notice.currentVersion, notice.version)) return;
    if (autoAttemptedVersionRef.current === notice.version) return;

    autoAttemptedVersionRef.current = notice.version;
    void api.installUpdate(notice.version, { auto: true }).catch(() => undefined);
  }, [
    state.loading,
    state.settings.autoCheckUpdates,
    state.settings.autoInstallUpdates,
    hasRunningTask,
    state.updateInstall,
    state.updateNotice,
    api,
  ]);

  return { state, api };
}

export type BoardApi = ReturnType<typeof useBoard>['api'];
