import { DEFAULT_DUE_REMINDER_TIME, PLUGIN_DISPLAY_NAME } from './constants';
import type {
  DueReminderStateMap,
  NoteDueReminderRecord,
  NoteRecord,
  NotesDueReminderConfig,
} from './types';

const DAY_MS = 86_400_000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function formatLocalDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Returns the timestamp for the next calendar day at `defaultTime` (HH:MM),
 * safely handling 23h/25h DST transition days without fixed `+86_400_000` drift.
 */
export function nextLocalDayAt(now: number, defaultTime: string): number {
  const { hour, minute } = parseDueReminderTime(defaultTime);
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

export function normalizeDueReminderTime(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_DUE_REMINDER_TIME;
  const match = /^(\d{1,2}):(\d{2})$/u.exec(raw.trim());
  if (!match) return DEFAULT_DUE_REMINDER_TIME;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return DEFAULT_DUE_REMINDER_TIME;
  }
  return `${pad2(h)}:${pad2(m)}`;
}

export function parseDueReminderTime(raw: unknown): { hour: number; minute: number } {
  const clean = normalizeDueReminderTime(raw);
  const [h, m] = clean.split(':').map(Number);
  return { hour: h, minute: m };
}

export function defaultDueReminderConfig(): NotesDueReminderConfig {
  return {
    inAppEnabled: true,
    desktopEnabled: true,
    defaultTime: DEFAULT_DUE_REMINDER_TIME,
  };
}

export function normalizeDueReminderConfig(raw: unknown): NotesDueReminderConfig {
  const base = defaultDueReminderConfig();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  return {
    inAppEnabled: obj.inAppEnabled !== undefined ? Boolean(obj.inAppEnabled) : base.inAppEnabled,
    desktopEnabled: obj.desktopEnabled !== undefined ? Boolean(obj.desktopEnabled) : base.desktopEnabled,
    defaultTime: normalizeDueReminderTime(obj.defaultTime),
  };
}

export function dueKeyOf(note: Pick<NoteRecord, 'dueAt' | 'dueHasTime'>): string {
  if (typeof note.dueAt !== 'number' || !Number.isFinite(note.dueAt)) return '';
  return `${note.dueAt}:${note.dueHasTime ? 1 : 0}`;
}

/** Plain notes and non-done Kanban tasks with a due date are eligible; archived and done tasks never fire. */
export function isNoteReminderEligible(note: NoteRecord): boolean {
  if (note.archived) return false;
  if (typeof note.dueAt !== 'number' || !Number.isFinite(note.dueAt)) return false;
  if (note.lane?.status === 'done') return false;
  return true;
}

export function isReminderStateValidForNote(
  rec: NoteDueReminderRecord | undefined,
  note: Pick<NoteRecord, 'dueAt' | 'dueHasTime'>,
): boolean {
  const key = dueKeyOf(note);
  return Boolean(rec && key && rec.dueKey === key);
}

/**
 * Computes the effective reminder trigger timestamp for `note` relative to the local day of `now`:
 * - Future due day: returns the scheduled time on that future day (exact `dueAt` if timed, else `defaultTime`).
 * - Same local day with explicit time (`dueHasTime === true`): triggers at exact `dueAt`.
 * - Same local day without explicit time, or overdue on any subsequent day: triggers at today's `defaultTime`.
 */
export function effectiveDueTriggerAt(
  note: Pick<NoteRecord, 'dueAt' | 'dueHasTime'>,
  now: number,
  defaultTime: string,
): number | null {
  if (typeof note.dueAt !== 'number' || !Number.isFinite(note.dueAt)) return null;
  const { hour, minute } = parseDueReminderTime(defaultTime);
  const dueDay = startOfLocalDay(note.dueAt);
  const today = startOfLocalDay(now);

  if (dueDay > today) {
    if (note.dueHasTime) return note.dueAt;
    const d = new Date(dueDay);
    d.setHours(hour, minute, 0, 0);
    return d.getTime();
  }

  if (dueDay === today && note.dueHasTime) {
    return note.dueAt;
  }

  const d = new Date(today);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

export interface DueReminderItem {
  note: NoteRecord;
  dueAt: number;
  dueHasTime: boolean;
  triggerAt: number;
  /** Whole local calendar days past due (`0` = today, `> 0` = overdue days). */
  overdueDays: number;
  /** True when strictly past due (`overdueDays > 0` or timed due timestamp has passed on the due day). */
  isOverdue: boolean;
}

export function collectDueReminderItems(
  notes: readonly NoteRecord[],
  stateMap: DueReminderStateMap | undefined,
  config: NotesDueReminderConfig,
  now: number,
  channel: 'inApp' | 'desktop',
): DueReminderItem[] {
  if (channel === 'inApp' && !config.inAppEnabled) return [];
  if (channel === 'desktop' && !config.desktopEnabled) return [];

  const todayKey = formatLocalDayKey(now);
  const todayStart = startOfLocalDay(now);
  const items: DueReminderItem[] = [];

  for (const note of notes) {
    if (!isNoteReminderEligible(note)) continue;
    const triggerAt = effectiveDueTriggerAt(note, now, config.defaultTime);
    if (triggerAt === null) continue;

    const rec = stateMap?.[note.id];
    const activeRec = isReminderStateValidForNote(rec, note) ? rec : undefined;

    if (activeRec?.dismissedDay === todayKey) continue;
    if (typeof activeRec?.snoozedUntil === 'number' && now < activeRec.snoozedUntil) continue;
    if (channel === 'desktop' && activeRec?.lastDesktopDay === todayKey) continue;

    const snoozeReadyToday =
      typeof activeRec?.snoozedUntil === 'number' &&
      formatLocalDayKey(activeRec.snoozedUntil) === todayKey &&
      now >= activeRec.snoozedUntil;
    if (now < triggerAt && !snoozeReadyToday) continue;

    const dueAt = note.dueAt!;
    const dueHasTime = Boolean(note.dueHasTime);
    const dueDay = startOfLocalDay(dueAt);
    const overdueDays = Math.max(0, Math.round((todayStart - dueDay) / DAY_MS));
    const isOverdue = overdueDays > 0 || (dueHasTime && now >= dueAt);

    items.push({
      note,
      dueAt,
      dueHasTime,
      triggerAt: snoozeReadyToday ? activeRec!.snoozedUntil! : triggerAt,
      overdueDays,
      isOverdue,
    });
  }

  items.sort(
    (a, b) =>
      b.overdueDays - a.overdueDays ||
      a.dueAt - b.dueAt ||
      Number(b.note.pinned) - Number(a.note.pinned) ||
      b.note.updatedAt - a.note.updatedAt,
  );
  return items;
}

/**
 * Computes the earliest future timestamp (`> now`) when any eligible note will become due
 * on the given channel, enabling exact one-shot `setTimeout` wakeups with zero idle polling.
 * Returns `null` when the channel is disabled or no future trigger exists.
 */
export function computeNextDueReminderWakeup(
  notes: readonly NoteRecord[],
  stateMap: DueReminderStateMap | undefined,
  config: NotesDueReminderConfig,
  now: number,
  channel: 'inApp' | 'desktop',
): number | null {
  if (channel === 'inApp' && !config.inAppEnabled) return null;
  if (channel === 'desktop' && !config.desktopEnabled) return null;

  const todayKey = formatLocalDayKey(now);
  const tomorrowDefaultAt = nextLocalDayAt(now, config.defaultTime);

  let earliest: number | null = null;
  const consider = (ts: number | null) => {
    if (ts === null || !Number.isFinite(ts) || ts <= now) return;
    if (earliest === null || ts < earliest) earliest = ts;
  };

  for (const note of notes) {
    if (!isNoteReminderEligible(note)) continue;
    const baseTrigger = effectiveDueTriggerAt(note, now, config.defaultTime);
    if (baseTrigger === null) continue;

    const rec = stateMap?.[note.id];
    const activeRec = isReminderStateValidForNote(rec, note) ? rec : undefined;

    if (activeRec?.dismissedDay === todayKey) {
      consider(Math.max(baseTrigger, tomorrowDefaultAt));
      continue;
    }

    if (channel === 'desktop' && activeRec?.lastDesktopDay === todayKey) {
      consider(Math.max(baseTrigger, tomorrowDefaultAt));
      continue;
    }

    if (typeof activeRec?.snoozedUntil === 'number' && activeRec.snoozedUntil > now) {
      // Honor cross-midnight snooze timestamps directly (e.g. 23:30 + 1h -> 00:30 next day).
      consider(activeRec.snoozedUntil);
      continue;
    }

    if (baseTrigger > now) {
      consider(baseTrigger);
    }
  }

  return earliest;
}

export function formatDueReminderItemStatus(item: DueReminderItem): string {
  if (item.overdueDays > 0) return `已逾期 ${item.overdueDays} 天`;
  if (item.dueHasTime) {
    const d = new Date(item.dueAt);
    return `今日 ${pad2(d.getHours())}:${pad2(d.getMinutes())} 到期`;
  }
  return '今日到期';
}

export function formatDesktopReminderDigest(items: readonly DueReminderItem[]): {
  title: string;
  body: string;
} {
  if (items.length === 0) {
    return {
      title: `${PLUGIN_DISPLAY_NAME} · 到期提醒`,
      body: '当前暂无到期条目。',
    };
  }
  if (items.length === 1) {
    const first = items[0];
    const name = first.note.title.trim() || '无标题';
    const tag = first.note.lane ? '看板任务' : '便签';
    return {
      title: `${PLUGIN_DISPLAY_NAME} · ${formatDueReminderItemStatus(first)}`,
      body: `[${tag}] ${name}`,
    };
  }
  const previewNames = items
    .slice(0, 2)
    .map((it) => `「${it.note.title.trim() || '无标题'}」`)
    .join('、');
  const suffix = items.length > 2 ? ` 等 ${items.length} 项待处理` : ' 待处理';
  return {
    title: `${PLUGIN_DISPLAY_NAME} · ${items.length} 项已到期`,
    body: `${previewNames}${suffix}`,
  };
}
