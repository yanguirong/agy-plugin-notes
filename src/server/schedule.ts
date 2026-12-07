import {
  CALENDAR_SEARCH_DAYS,
  MAX_RUN_HISTORY,
  SCHEDULE_MAX_FAILURES,
  SCHEDULE_MODES,
  SCHEDULE_OVERDUE_MS,
  SCHEDULE_RETRY_MS,
  SCHEDULE_RUN_TIMEOUT_MS,
} from '../shared/constants';
import type { NoteLane, NoteRecord, NoteSchedule, TaskStatus } from '../shared/types';

export { SCHEDULE_MAX_FAILURES, SCHEDULE_OVERDUE_MS, SCHEDULE_RETRY_MS, SCHEDULE_RUN_TIMEOUT_MS };

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export type ScheduleDispatchOutcome =
  | 'dispatched'
  | 'busy'
  | 'missing-workspace'
  | 'unregistered-workspace'
  | 'no-dispatch'
  | 'dispatch-failed';

export function parseTimeOfDay(value: string): { hours: number; minutes: number } | undefined {
  const match = /^(\d{1,2}):(\d{2})$/u.exec(value.trim());
  if (!match) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return undefined;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return undefined;
  return { hours, minutes };
}

function startOfLocalDay(ts: number): Date {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d;
}

function atLocalTimeOfDay(day: Date, hours: number, minutes: number): number {
  const d = new Date(day);
  d.setHours(hours, minutes, 0, 0);
  return d.getTime();
}

/**
 * Compute the next trigger timestamp strictly after `from` in local timezone.
 * Interval mode uses closed-form advancement anchored on `schedule.nextAt`.
 */
export function nextFireAt(schedule: Pick<NoteSchedule, 'mode' | 'at' | 'everyMin' | 'time' | 'weekdays' | 'monthDay' | 'nextAt'>, from: number): number | undefined {
  switch (schedule.mode) {
    case 'once': {
      const at = schedule.at;
      return at !== undefined && Number.isFinite(at) && at > from ? at : undefined;
    }
    case 'interval': {
      const everyMin = schedule.everyMin;
      if (everyMin === undefined || !Number.isFinite(everyMin) || everyMin < 1) return undefined;
      const step = Math.round(everyMin) * MINUTE_MS;
      const anchor = Number.isFinite(schedule.nextAt) && schedule.nextAt > 0 ? schedule.nextAt : from;
      if (anchor > from) return anchor;
      return anchor + (Math.floor((from - anchor) / step) + 1) * step;
    }
    case 'daily':
    case 'weekly':
    case 'monthly': {
      const parsed = parseTimeOfDay(schedule.time ?? '');
      if (!parsed) return undefined;
      const weekdays = schedule.weekdays ?? [];
      const monthDay = schedule.monthDay;
      if (schedule.mode === 'weekly' && weekdays.length === 0) return undefined;
      if (schedule.mode === 'monthly' && (monthDay === undefined || !Number.isFinite(monthDay))) return undefined;

      const day = startOfLocalDay(from);
      for (let i = 0; i < CALENDAR_SEARCH_DAYS; i += 1) {
        const cursor = new Date(day);
        cursor.setDate(cursor.getDate() + i);
        if (schedule.mode === 'weekly' && !weekdays.includes(cursor.getDay())) continue;
        if (schedule.mode === 'monthly') {
          const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
          if (cursor.getDate() !== Math.min(Math.round(monthDay!), lastDay)) continue;
        }
        const candidate = atLocalTimeOfDay(cursor, parsed.hours, parsed.minutes);
        if (candidate > from) return candidate;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

export type NoteScheduleDraft = Omit<NoteSchedule, 'nextAt'> & { nextAt?: number };

export function sanitizeSchedule(input: NoteScheduleDraft): NoteSchedule | undefined {
  if (!(SCHEDULE_MODES as readonly string[]).includes(input.mode)) return undefined;
  const enabled = input.enabled === true;
  const nextAt = typeof input.nextAt === 'number' && Number.isFinite(input.nextAt) ? input.nextAt : 0;
  const lastFiredAt = typeof input.lastFiredAt === 'number' && Number.isFinite(input.lastFiredAt) ? input.lastFiredAt : undefined;
  const lastResult = typeof input.lastResult === 'string' ? input.lastResult : undefined;
  const failureStreak = typeof input.failureStreak === 'number' && Number.isFinite(input.failureStreak) ? input.failureStreak : undefined;
  const runCount = typeof input.runCount === 'number' && Number.isFinite(input.runCount) ? input.runCount : undefined;
  const endAt = typeof input.endAt === 'number' && Number.isFinite(input.endAt) ? input.endAt : undefined;

  const base: NoteSchedule = {
    enabled,
    mode: input.mode,
    nextAt,
    ...(lastFiredAt !== undefined ? { lastFiredAt } : {}),
    ...(lastResult !== undefined ? { lastResult } : {}),
    ...(failureStreak !== undefined ? { failureStreak } : {}),
    ...(runCount !== undefined ? { runCount } : {}),
    ...(endAt !== undefined ? { endAt } : {}),
  };

  switch (input.mode) {
    case 'once': {
      if (input.at === undefined || !Number.isFinite(input.at)) return undefined;
      return { ...base, at: input.at };
    }
    case 'interval': {
      if (input.everyMin === undefined || !Number.isFinite(input.everyMin) || input.everyMin < 1) return undefined;
      return { ...base, everyMin: Math.round(input.everyMin) };
    }
    case 'daily': {
      if (!parseTimeOfDay(input.time ?? '')) return undefined;
      return { ...base, time: input.time };
    }
    case 'weekly': {
      if (!parseTimeOfDay(input.time ?? '')) return undefined;
      const weekdays = (input.weekdays ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
      if (weekdays.length === 0) return undefined;
      return {
        ...base,
        time: input.time,
        weekdays: [...new Set(weekdays)].sort((a, b) => a - b),
      };
    }
    case 'monthly': {
      if (!parseTimeOfDay(input.time ?? '')) return undefined;
      const monthDay = input.monthDay;
      if (monthDay === undefined || !Number.isInteger(monthDay) || monthDay < 1 || monthDay > 31) return undefined;
      return { ...base, time: input.time, monthDay };
    }
    default:
      return undefined;
  }
}

/**
 * Validate and arm a schedule (`normalizeSchedule` / DSH `armSchedule`).
 * Computes `nextAt` relative to `now` when enabled; throws on invalid fields.
 */
export function normalizeSchedule(input: NoteScheduleDraft, now: number = Date.now()): NoteSchedule {
  const sanitized = sanitizeSchedule(input);
  if (!sanitized) {
    throw new Error(`schedule 参数非法：mode=${String(input.mode)} 缺少必填字段`);
  }
  if (!sanitized.enabled) return sanitized;
  if (sanitized.mode === 'once') {
    return { ...sanitized, nextAt: sanitized.at! };
  }
  const next = nextFireAt({ ...sanitized, nextAt: now }, now);
  if (next === undefined) {
    throw new Error(`schedule 无法计算下一次触发时刻：mode=${sanitized.mode}`);
  }
  return { ...sanitized, nextAt: next };
}

const STATUS_BLOCK_TEXT: Partial<Record<TaskStatus, string>> = {
  backlog: '待规划中，未派发',
  done: '已完成，未派发',
  failed: '已失败，未派发',
};

export function scheduleBlockReason(note: NoteRecord): string | undefined {
  const schedule = note.schedule;
  if (!schedule || !schedule.enabled) return undefined;
  const status = note.lane?.status;
  if (!status) return undefined;
  return STATUS_BLOCK_TEXT[status];
}

export function isNoteScheduleDue(note: NoteRecord, now: number = Date.now()): boolean {
  const schedule = note.schedule;
  if (!schedule || !schedule.enabled || note.archived || !note.lane) return false;
  return Number.isFinite(schedule.nextAt) && schedule.nextAt <= now;
}

export function isScheduleOverdue(schedule: NoteSchedule, now: number = Date.now()): boolean {
  const at = schedule.mode === 'once' ? schedule.at : schedule.nextAt;
  return at !== undefined && at > 0 && now - at > SCHEDULE_OVERDUE_MS;
}

export function isScheduleExpired(schedule: NoteSchedule, now: number = Date.now()): boolean {
  const endAt = schedule.endAt;
  return endAt !== undefined && Number.isFinite(endAt) && endAt > 0 && now >= endAt;
}

export function applyScheduleExpired(schedule: NoteSchedule): NoteSchedule {
  return {
    ...schedule,
    enabled: false,
    lastResult: '已到有效期，自动停用',
  };
}

export function applyScheduleSkip(schedule: NoteSchedule, reasonText: string, now: number): NoteSchedule | undefined {
  if (schedule.mode === 'once') return undefined;
  return {
    ...schedule,
    lastResult: reasonText,
    nextAt: nextFireAt(schedule, now) ?? schedule.nextAt,
  };
}

export function applyScheduleOverdue(schedule: NoteSchedule, now: number): NoteSchedule {
  if (schedule.mode === 'once') {
    return {
      ...schedule,
      enabled: false,
      lastResult: '已过期超过 2 小时，已停用',
    };
  }
  return {
    ...schedule,
    lastResult: '已过期超过 2 小时，未补跑',
    nextAt: nextFireAt(schedule, now) ?? schedule.nextAt,
  };
}

function bumpFailure(schedule: NoteSchedule): NoteSchedule {
  const failureStreak = (schedule.failureStreak ?? 0) + 1;
  if (failureStreak >= SCHEDULE_MAX_FAILURES) {
    return {
      ...schedule,
      failureStreak,
      enabled: false,
      lastResult: `连续 ${SCHEDULE_MAX_FAILURES} 次失败，已停用`,
    };
  }
  return {
    ...schedule,
    failureStreak,
  };
}

export function applyRunResult(schedule: NoteSchedule, ok: boolean): NoteSchedule | undefined {
  if (!schedule.enabled) return undefined;
  if (ok) {
    return schedule.failureStreak === undefined ? undefined : { ...schedule, failureStreak: 0 };
  }
  return bumpFailure(schedule);
}

const OUTCOME_TEXT: Record<ScheduleDispatchOutcome, string> = {
  dispatched: '已派发',
  busy: '上一轮未结束，本轮跳过',
  'missing-workspace': '未配置工作区，未派发',
  'unregistered-workspace': '工作区未添加到 Antigravity，未派发',
  'no-dispatch': '宿主未装配会话控制器，未派发',
  'dispatch-failed': '派发失败',
};

export function applyScheduleDispatch(
  schedule: NoteSchedule,
  outcome: ScheduleDispatchOutcome,
  now: number,
): NoteSchedule {
  const recurring = schedule.mode !== 'once';
  const text = OUTCOME_TEXT[outcome];

  if (outcome === 'dispatched') {
    return {
      ...schedule,
      enabled: recurring,
      lastFiredAt: now,
      lastResult: text,
      runCount: (schedule.runCount ?? 0) + 1,
      failureStreak: 0,
      nextAt: recurring ? nextFireAt(schedule, now) ?? schedule.nextAt : schedule.nextAt,
    };
  }

  if (outcome === 'busy') {
    if (recurring) {
      return {
        ...schedule,
        lastResult: text,
        nextAt: nextFireAt(schedule, now) ?? schedule.nextAt,
      };
    }
    if (schedule.at !== undefined && !isScheduleOverdue(schedule, now)) {
      return {
        ...schedule,
        nextAt: now + SCHEDULE_RETRY_MS,
        lastResult: `${text}，5 分钟后重试`,
      };
    }
    return {
      ...schedule,
      enabled: false,
      lastResult: `${text}，已停用`,
    };
  }

  if (recurring) {
    return bumpFailure({
      ...schedule,
      lastResult: text,
      nextAt: nextFireAt(schedule, now) ?? schedule.nextAt,
    });
  }

  return {
    ...schedule,
    enabled: false,
    lastResult: `${text}，已停用`,
  };
}

/**
 * Project upcoming schedule fire timestamps up to `horizonDays` (default 70 days, max 60 occurrences).
 */
export function projectScheduleDates(
  schedule: NoteSchedule,
  now: number = Date.now(),
  horizonDays: number = 70,
): number[] {
  if (!schedule.enabled) return [];
  const end = Math.min(now + horizonDays * DAY_MS, schedule.endAt && schedule.endAt > 0 ? schedule.endAt : Infinity);
  const out: number[] = [];
  let current = schedule.nextAt > 0 ? schedule.nextAt : nextFireAt(schedule, now);
  if (!current || current > end) return out;
  out.push(current);
  if (schedule.mode === 'once' || schedule.mode === 'interval') return out;
  while (out.length < 61) {
    const next = nextFireAt(schedule, current);
    if (!next || next > end) break;
    out.push(next);
    current = next;
  }
  return out;
}

export function beginRun(
  lane: NoteLane,
  startedAt: number,
  by: 'user' | 'schedule' = 'user',
  conversationId?: string,
): NoteLane {
  return {
    ...lane,
    status: 'running',
    run: {
      startedAt,
      by,
      ...(conversationId ? { conversationId } : {}),
    },
  };
}

export function settleRun(lane: NoteLane, ok: boolean, summary: string, finishedAt: number): NoteLane {
  return {
    ...lane,
    run: {
      ...(lane.run ?? { startedAt: finishedAt }),
      finishedAt,
      ok,
      summary,
    },
  };
}

export function withRunHistory(lane: NoteLane): NoteLane {
  const run = lane.run;
  if (!run || run.finishedAt === undefined) return lane;
  const runs = lane.runs ?? [];
  if (runs.some((item) => item.startedAt === run.startedAt && item.finishedAt === run.finishedAt)) {
    return lane;
  }
  return {
    ...lane,
    runs: [...runs, run].slice(-MAX_RUN_HISTORY),
  };
}
