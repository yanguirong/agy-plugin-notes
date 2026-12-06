import path from 'node:path';
import { DUE_REMINDER_SNOOZE_MS } from '../shared/constants';
import {
  collectDueReminderItems,
  dueKeyOf,
  formatDesktopReminderDigest,
  formatLocalDayKey,
} from '../shared/due-reminder';
import type {
  DueReminderStateMap,
  NoteDueReminderRecord,
  NoteRecord,
  NotesDueReminderConfig,
} from '../shared/types';
import type { DesktopNotifier } from './desktop-notify';
import {
  getFileMtimeMs,
  getFileMtimeMsSync,
  readJsonSafe,
  readJsonSyncSafe,
  writeJsonAtomic,
} from './data-dir';

interface PersistedDueRemindersFile {
  version: 1;
  revision: number;
  items: DueReminderStateMap;
}

function sanitizeRecord(raw: unknown): NoteDueReminderRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.dueKey !== 'string' || !obj.dueKey.trim()) return null;
  return {
    dueKey: obj.dueKey,
    ...(typeof obj.lastDesktopDay === 'string' && obj.lastDesktopDay ? { lastDesktopDay: obj.lastDesktopDay } : {}),
    ...(typeof obj.lastDesktopAt === 'number' && Number.isFinite(obj.lastDesktopAt)
      ? { lastDesktopAt: obj.lastDesktopAt }
      : {}),
    ...(typeof obj.dismissedDay === 'string' && obj.dismissedDay ? { dismissedDay: obj.dismissedDay } : {}),
    ...(typeof obj.snoozedUntil === 'number' && Number.isFinite(obj.snoozedUntil)
      ? { snoozedUntil: obj.snoozedUntil }
      : {}),
  };
}

export interface DueReminderStore {
  init(): Promise<void>;
  getRevision(): number;
  snapshot(): DueReminderStateMap;
  dismissNotes(notes: readonly NoteRecord[], now?: number): Promise<DueReminderStateMap>;
  snoozeNotes(notes: readonly NoteRecord[], now?: number, durationMs?: number): Promise<DueReminderStateMap>;
  markDesktopNotified(notes: readonly NoteRecord[], now?: number): Promise<DueReminderStateMap>;
  prune(existingNotes: readonly NoteRecord[]): Promise<void>;
}

export function createDueReminderStore(deps: { dataDir: string }): DueReminderStore {
  const filePath = path.join(path.resolve(deps.dataDir), 'due-reminders.json');
  let revision = 0;
  let items: DueReminderStateMap = {};
  let lastMtime = 0;
  let writeChain: Promise<void> = Promise.resolve();

  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = writeChain.then(job, job);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function applyParsed(raw: Partial<PersistedDueRemindersFile> | null, mtime: number): void {
    if (!raw || typeof raw !== 'object') {
      items = {};
      lastMtime = mtime;
      return;
    }
    if (typeof raw.revision === 'number' && Number.isFinite(raw.revision)) {
      revision = raw.revision;
    }
    const next: DueReminderStateMap = {};
    if (raw.items && typeof raw.items === 'object') {
      for (const [id, val] of Object.entries(raw.items)) {
        const clean = sanitizeRecord(val);
        if (clean) next[id] = clean;
      }
    }
    items = next;
    lastMtime = mtime;
  }

  function reloadSyncIfChanged(): void {
    const mtime = getFileMtimeMsSync(filePath);
    if (mtime > 0 && mtime !== lastMtime) {
      applyParsed(readJsonSyncSafe<Partial<PersistedDueRemindersFile> | null>(filePath, null), mtime);
    }
  }

  async function reloadAsyncIfChanged(): Promise<void> {
    const mtime = await getFileMtimeMs(filePath);
    if (mtime > 0 && mtime !== lastMtime) {
      applyParsed(await readJsonSafe<Partial<PersistedDueRemindersFile> | null>(filePath, null), mtime);
    }
  }

  async function persist(): Promise<void> {
    revision += 1;
    const payload: PersistedDueRemindersFile = {
      version: 1,
      revision,
      items,
    };
    await writeJsonAtomic(filePath, payload);
    lastMtime = await getFileMtimeMs(filePath);
  }

  function cloneSnapshot(): DueReminderStateMap {
    const copy: DueReminderStateMap = {};
    for (const [id, rec] of Object.entries(items)) {
      copy[id] = { ...rec };
    }
    return copy;
  }

  return {
    async init() {
      const mtime = await getFileMtimeMs(filePath);
      if (mtime > 0) {
        applyParsed(await readJsonSafe<Partial<PersistedDueRemindersFile> | null>(filePath, null), mtime);
      }
    },

    getRevision() {
      reloadSyncIfChanged();
      return revision;
    },

    snapshot() {
      reloadSyncIfChanged();
      return cloneSnapshot();
    },

    async dismissNotes(notes, now = Date.now()) {
      return enqueue(async () => {
        await reloadAsyncIfChanged();
        const todayKey = formatLocalDayKey(now);
        let dirty = false;
        for (const note of notes) {
          const key = dueKeyOf(note);
          if (!key) continue;
          const prev = items[note.id]?.dueKey === key ? items[note.id] : undefined;
          const next: NoteDueReminderRecord = {
            ...(prev ?? {}),
            dueKey: key,
            dismissedDay: todayKey,
          };
          delete next.snoozedUntil;
          items[note.id] = next;
          dirty = true;
        }
        if (dirty) await persist();
        return cloneSnapshot();
      });
    },

    async snoozeNotes(notes, now = Date.now(), durationMs = DUE_REMINDER_SNOOZE_MS) {
      return enqueue(async () => {
        await reloadAsyncIfChanged();
        const safeMs = Math.max(60_000, Math.min(72 * 60 * 60 * 1000, Math.round(durationMs) || DUE_REMINDER_SNOOZE_MS));
        const snoozedUntil = now + safeMs;
        let dirty = false;
        for (const note of notes) {
          const key = dueKeyOf(note);
          if (!key) continue;
          const prev = items[note.id]?.dueKey === key ? items[note.id] : undefined;
          const next: NoteDueReminderRecord = {
            ...(prev ?? {}),
            dueKey: key,
            snoozedUntil,
          };
          delete next.dismissedDay;
          // Clear same-day desktop suppression so desktop notification fires again after snooze expires.
          delete next.lastDesktopDay;
          items[note.id] = next;
          dirty = true;
        }
        if (dirty) await persist();
        return cloneSnapshot();
      });
    },

    async markDesktopNotified(notes, now = Date.now()) {
      return enqueue(async () => {
        await reloadAsyncIfChanged();
        const todayKey = formatLocalDayKey(now);
        let dirty = false;
        for (const note of notes) {
          const key = dueKeyOf(note);
          if (!key) continue;
          const prev = items[note.id]?.dueKey === key ? items[note.id] : undefined;
          const next: NoteDueReminderRecord = {
            ...(prev ?? {}),
            dueKey: key,
            lastDesktopDay: todayKey,
            lastDesktopAt: now,
          };
          // Keep same-day snoozedUntil intact so cross-midnight snooze remains visible in-app
          // until dismissed or the next local day; clear stale prior-day snoozes.
          if (
            typeof next.snoozedUntil === 'number' &&
            formatLocalDayKey(next.snoozedUntil) !== todayKey &&
            now >= next.snoozedUntil
          ) {
            delete next.snoozedUntil;
          }
          items[note.id] = next;
          dirty = true;
        }
        if (dirty) await persist();
        return cloneSnapshot();
      });
    },

    async prune(existingNotes) {
      return enqueue(async () => {
        await reloadAsyncIfChanged();
        const validKeys = new Map<string, string>();
        for (const note of existingNotes) {
          const key = dueKeyOf(note);
          if (key && !note.archived && note.lane?.status !== 'done') {
            validKeys.set(note.id, key);
          }
        }
        let dirty = false;
        for (const [id, rec] of Object.entries(items)) {
          if (validKeys.get(id) !== rec.dueKey) {
            delete items[id];
            dirty = true;
          }
        }
        if (dirty) await persist();
      });
    },
  };
}

export interface UiPresenceTracker {
  record(input: { visible?: boolean; clientId?: string }, now?: number): void;
  isPanelVisible(now?: number): boolean;
}

const UI_PRESENCE_TTL_MS = 4_500;
const DEFAULT_CLIENT_ID = '__default__';

/**
 * In-memory tracker of whether any Notes UI panel (`global` or `aux_pane`) is currently painted and visible.
 * Tracks per-view `clientId` heartbeats so closing one entrypoint never blinds an open sibling pane.
 * Never persisted; entries expire automatically after 4.5s so a closed or crashed panel never mutes reminders.
 */
export function createUiPresenceTracker(): UiPresenceTracker {
  const visibleClients = new Map<string, number>();

  return {
    record(input, now = Date.now()) {
      if (typeof input.visible !== 'boolean') return;
      const cid = input.clientId?.trim() || DEFAULT_CLIENT_ID;
      if (input.visible) {
        visibleClients.set(cid, now);
      } else {
        visibleClients.delete(cid);
      }
    },

    isPanelVisible(now = Date.now()) {
      let anyActive = false;
      for (const [cid, ts] of visibleClients.entries()) {
        if (now - ts <= UI_PRESENCE_TTL_MS) {
          anyActive = true;
        } else {
          visibleClients.delete(cid);
        }
      }
      return anyActive;
    },
  };
}

export async function runDueReminderTick(deps: {
  notes: readonly NoteRecord[];
  config: NotesDueReminderConfig;
  store: DueReminderStore;
  notify: DesktopNotifier;
  shouldSuppressDesktop?: (now: number) => Promise<boolean> | boolean;
  now?: number;
}): Promise<{ notified: number; suppressed?: number; ok: boolean; error?: string }> {
  const now = deps.now ?? Date.now();
  await deps.store.prune(deps.notes);
  if (!deps.config.desktopEnabled) {
    return { notified: 0, ok: true };
  }
  const items = collectDueReminderItems(
    deps.notes,
    deps.store.snapshot(),
    deps.config,
    now,
    'desktop',
  );
  if (items.length === 0) {
    return { notified: 0, ok: true };
  }
  if (deps.config.inAppEnabled && deps.shouldSuppressDesktop) {
    const suppress = await Promise.resolve(deps.shouldSuppressDesktop(now)).catch(() => false);
    if (suppress) {
      await deps.store.markDesktopNotified(
        items.map((it) => it.note),
        now,
      );
      return { notified: 0, suppressed: items.length, ok: true };
    }
  }
  const digest = formatDesktopReminderDigest(items);
  const res = await deps.notify(digest);
  if (res.ok) {
    await deps.store.markDesktopNotified(
      items.map((it) => it.note),
      now,
    );
    return { notified: items.length, ok: true };
  }
  return { notified: 0, ok: false, error: res.error };
}
