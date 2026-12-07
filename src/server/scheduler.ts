import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  SCHEDULE_OVERDUE_MS,
  SCHEDULE_RETRY_MS,
  SCHEDULE_RUN_TIMEOUT_MS,
  SCHEDULE_TICK_MS,
} from '../shared/constants';
import type { NoteRecord, NoteSchedule, SchedulerRuntimeStatus, TaskLease } from '../shared/types';
import { defaultIsPidAlive, type LsClient } from './ls-client';
import type { TaskDispatcher, TaskDispatchResult } from './task-dispatch';

const LOCK_HEARTBEAT_MS = 15_000;
const LOCK_STALE_MS = 45_000;
const STANDBY_CHECK_MS = 30_000;
const RUN_POLL_MS = 3_000;
const WEBDAV_CHECK_MS = 60_000;
const UPDATE_CHECK_MS = 60 * 60 * 1000;
const UPDATE_BOOT_RETRY_MS = 60_000;
const IDLE_SETTLE_GRACE_MS = 2_000;

export interface SchedulerLockRecord {
  instanceId: string;
  pid: number;
  acquiredAt: number;
  heartbeatAt: number;
}

export interface NoteStoreForSchedulerLike {
  list(): NoteRecord[];
  get(id: string): NoteRecord | undefined;
  update(id: string, patch: any): Promise<NoteRecord | undefined>;
  getLease(noteId: string): TaskLease | undefined;
  listActiveLeases(): TaskLease[];
  settleTaskRun(noteId: string, ok: boolean, summary?: string): Promise<NoteRecord | undefined>;
}

export interface WebdavForSchedulerLike {
  checkAutomatic(): Promise<unknown>;
}

export interface ScheduleMathLike {
  nextFireAt(schedule: NoteSchedule, from: number): number | undefined;
  isNoteScheduleDue(note: NoteRecord, now: number): boolean;
  scheduleBlockReason(note: NoteRecord): string | undefined;
  applyScheduleDispatch(
    schedule: NoteSchedule,
    outcome:
      | 'dispatched'
      | 'busy'
      | 'missing-workspace'
      | 'unregistered-workspace'
      | 'no-dispatch'
      | 'dispatch-failed',
    now: number,
  ): NoteSchedule;
}

export interface BackgroundScheduler {
  start(): void;
  stop(): Promise<void>;
  tickSchedules(now?: number): Promise<void>;
  pollActiveRuns(now?: number): Promise<void>;
  nudgeDueReminders(): void;
  getStatus(): SchedulerRuntimeStatus;
}

export interface BackgroundSchedulerDeps {
  dataDir: string;
  noteStore: NoteStoreForSchedulerLike;
  taskDispatcher: TaskDispatcher;
  scheduleMath: ScheduleMathLike;
  lsClient?: LsClient | null;
  webdavSync?: WebdavForSchedulerLike | null;
  updateTickFn?: ((opts?: { onBoot?: boolean }) => Promise<boolean | void>) | null;
  dueReminderTickFn?: ((now: number) => Promise<void>) | null;
  getNextDueReminderAt?: ((now: number) => Promise<number | null>) | null;
  isPidAliveFn?: (pid: number) => boolean;
  nowFn?: () => number;
  enableTimers?: boolean;
}

export function createBackgroundScheduler(deps: BackgroundSchedulerDeps): BackgroundScheduler {
  const {
    dataDir,
    noteStore,
    taskDispatcher,
    scheduleMath,
    lsClient = null,
    webdavSync = null,
    updateTickFn = null,
    dueReminderTickFn = null,
    getNextDueReminderAt = null,
    isPidAliveFn = defaultIsPidAlive,
    nowFn = () => Date.now(),
    enableTimers = true,
  } = deps;

  const instanceId = randomUUID();
  const lockPath = path.join(dataDir, 'scheduler.lock');

  let started = false;
  let stopped = false;
  let isLeader = false;
  let lastTickAt: number | null = null;
  let tickRunning = false;
  let dueTickRunning = false;
  let dueNudgePending = false;
  let dueArmSeq = 0;
  let pollRunning = false;

  const idleSeenAt = new Map<string, number>();
  // Tracks the latest timestamp a running conversation was observed active (RUN_STATE_RUNNING / CANCELLING),
  // keyed by noteId and scoped to sessionId so renewed runs never inherit stale heartbeats.
  // Set by pollActiveRuns / timeout pre-check; cleared on settle, stopLeaderTimers, or when no leases remain.
  const runAliveSeenAt = new Map<string, { sessionId: string; at: number }>();

  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let scheduleTimer: ReturnType<typeof setInterval> | null = null;
  let dueExactTimer: ReturnType<typeof setTimeout> | null = null;
  let runPollTimer: ReturnType<typeof setInterval> | null = null;
  let webdavTimer: ReturnType<typeof setInterval> | null = null;
  let updateTimer: ReturnType<typeof setInterval> | null = null;
  let updateBootTimer: ReturnType<typeof setTimeout> | null = null;
  let standbyTimer: ReturnType<typeof setInterval> | null = null;

  function readLock(): SchedulerLockRecord | null {
    if (!existsSync(lockPath)) return null;
    try {
      const raw = JSON.parse(readFileSync(lockPath, 'utf8'));
      if (raw && typeof raw.instanceId === 'string' && typeof raw.pid === 'number') {
        return raw as SchedulerLockRecord;
      }
      return null;
    } catch {
      return null;
    }
  }

  function writeLock(now: number): boolean {
    try {
      mkdirSync(dataDir, { recursive: true });
      const payload: SchedulerLockRecord = {
        instanceId,
        pid: process.pid,
        acquiredAt: now,
        heartbeatAt: now,
      };
      writeFileSync(lockPath, JSON.stringify(payload, null, 2), 'utf8');
      const verify = readLock();
      return verify?.instanceId === instanceId;
    } catch {
      return false;
    }
  }

  function tryAcquireLeader(): boolean {
    const now = nowFn();
    const existing = readLock();
    if (existing && existing.instanceId !== instanceId) {
      const alive = isPidAliveFn(existing.pid);
      const fresh = now - Number(existing.heartbeatAt || 0) <= LOCK_STALE_MS;
      if (alive && fresh) {
        return false;
      }
    }
    const won = writeLock(now);
    isLeader = won;
    return won;
  }

  function releaseLeaderLock(): void {
    const existing = readLock();
    if (existing?.instanceId === instanceId) {
      try {
        rmSync(lockPath, { force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
    isLeader = false;
  }

  async function armNextDueReminderTimer(): Promise<void> {
    const seq = ++dueArmSeq;
    if (dueExactTimer) {
      clearTimeout(dueExactTimer);
      dueExactTimer = null;
    }
    if (!enableTimers || stopped || !isLeader || !dueReminderTickFn || !getNextDueReminderAt) return;
    const now = nowFn();
    const nextAt = await getNextDueReminderAt(now).catch(() => null);
    if (seq !== dueArmSeq || stopped || !isLeader || nextAt === null || !Number.isFinite(nextAt)) return;
    if (dueExactTimer) {
      clearTimeout(dueExactTimer);
      dueExactTimer = null;
    }
    const delay = Math.min(Math.max(0, nextAt - nowFn()) + 20, 3_600_000);
    dueExactTimer = setTimeout(() => {
      dueExactTimer = null;
      void runDueReminderSafe();
    }, delay);
    dueExactTimer.unref?.();
  }

  async function runDueReminderSafe(now = nowFn()): Promise<void> {
    if (stopped || !dueReminderTickFn) return;
    if (dueTickRunning) {
      dueNudgePending = true;
      return;
    }
    dueTickRunning = true;
    try {
      await dueReminderTickFn(now).catch(() => {});
    } finally {
      dueTickRunning = false;
      if (dueNudgePending && !stopped && isLeader) {
        dueNudgePending = false;
        void runDueReminderSafe();
      } else {
        void armNextDueReminderTimer();
      }
    }
  }

  function nudgeDueReminders(): void {
    if (stopped || !isLeader) return;
    void runDueReminderSafe();
  }

  async function tickSchedules(now = nowFn()): Promise<void> {
    if (stopped || tickRunning) return;
    tickRunning = true;
    lastTickAt = now;
    try {
      const notes = noteStore.list();
      for (const note of notes) {
        if (stopped) break;

        // 1. Timeout reaper (30m inactivity) for schedule-triggered running tasks.
        // Auto-renews while the remote conversation stays RUN_STATE_RUNNING / CANCELLING,
        // and reaps once 30m pass without an active heartbeat (or if lease/session is gone).
        if (
          note.lane?.status === 'running' &&
          note.lane.run &&
          note.lane.run.finishedAt === undefined &&
          note.lane.run.by === 'schedule'
        ) {
          const lease = noteStore.getLease(note.id);
          const activeSessionId = lease?.sessionId;
          const alive = runAliveSeenAt.get(note.id);
          const lastAliveAt =
            alive && activeSessionId && alive.sessionId === activeSessionId
              ? Math.max(note.lane.run.startedAt, alive.at)
              : note.lane.run.startedAt;

          if (now - lastAliveAt >= SCHEDULE_RUN_TIMEOUT_MS) {
            let reaped = false;
            if (lsClient && activeSessionId && !activeSessionId.startsWith('pending:')) {
              const conv = await lsClient.getConversation(activeSessionId).catch(() => undefined);
              const runState = conv?.state?.runState;
              if (runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING') {
                runAliveSeenAt.set(note.id, { sessionId: activeSessionId, at: now });
              } else {
                idleSeenAt.delete(note.id);
                runAliveSeenAt.delete(note.id);
                if (noteStore.getLease(note.id)?.sessionId === activeSessionId) {
                  if (conv === null) {
                    await noteStore.settleTaskRun(note.id, false, '后台会话已被删除').catch(() => {});
                  } else if (runState === 'RUN_STATE_IDLE') {
                    const summary = conv?.state?.summary?.trim() || '已在后台会话执行完成';
                    await noteStore.settleTaskRun(note.id, true, summary).catch(() => {});
                  } else {
                    await noteStore.settleTaskRun(note.id, false, '超时未收尾').catch(() => {});
                  }
                }
                reaped = true;
              }
            } else {
              idleSeenAt.delete(note.id);
              runAliveSeenAt.delete(note.id);
              await noteStore.settleTaskRun(note.id, false, '超时未收尾').catch(() => {});
              reaped = true;
            }
            if (reaped) continue;
          }
        }

        const schedule = note.schedule;
        if (!schedule || !schedule.enabled) continue;

        // 2. Expiration check
        if (schedule.endAt && schedule.endAt > 0 && now >= schedule.endAt) {
          await noteStore
            .update(note.id, {
              schedule: {
                ...schedule,
                enabled: false,
                lastResult: '已到有效期，自动停用',
              },
            })
            .catch(() => {});
          continue;
        }

        // 3. Due check
        if (!scheduleMath.isNoteScheduleDue(note, now)) continue;

        // 4. Overdue (> 2h) cutoff
        if (now - schedule.nextAt > SCHEDULE_OVERDUE_MS) {
          if (schedule.mode === 'once') {
            await noteStore
              .update(note.id, {
                schedule: {
                  ...schedule,
                  enabled: false,
                  lastResult: '已过期超过 2 小时，已停用',
                },
              })
              .catch(() => {});
          } else {
            const nextAt = scheduleMath.nextFireAt(schedule, now) ?? 0;
            await noteStore
              .update(note.id, {
                schedule: {
                  ...schedule,
                  nextAt,
                  lastResult: '已过期超过 2 小时，未补跑',
                },
              })
              .catch(() => {});
          }
          continue;
        }

        // 5. Soft status gate (only 'todo' or 'running'->'busy' fires; backlog/done/failed skip cleanly)
        const blockReason = scheduleMath.scheduleBlockReason(note);
        if (blockReason) {
          if (schedule.mode !== 'once') {
            const nextAt = scheduleMath.nextFireAt(schedule, now) ?? 0;
            await noteStore
              .update(note.id, {
                schedule: {
                  ...schedule,
                  nextAt,
                  lastResult: blockReason,
                },
              })
              .catch(() => {});
          }
          continue;
        }

        // 6. Execute scheduled dispatch
        const res: TaskDispatchResult = await taskDispatcher.executeTask(note.id, 'schedule');
        const latest = noteStore.get(note.id);
        const latestSchedule = latest?.schedule ?? schedule;

        let nextSchedule: NoteSchedule;
        if (res.ok) {
          nextSchedule = scheduleMath.applyScheduleDispatch(latestSchedule, 'dispatched', now);
        } else if (res.reason === 'busy') {
          if (latestSchedule.mode === 'once') {
            nextSchedule = {
              ...latestSchedule,
              nextAt: now + SCHEDULE_RETRY_MS,
              lastResult: '上一轮未结束，本轮跳过，5 分钟后重试',
            };
          } else {
            nextSchedule = scheduleMath.applyScheduleDispatch(latestSchedule, 'busy', now);
          }
        } else if (
          res.reason === 'missing-workspace' ||
          res.reason === 'unregistered-workspace' ||
          res.reason === 'no-dispatch' ||
          res.reason === 'dispatch-failed'
        ) {
          nextSchedule = scheduleMath.applyScheduleDispatch(latestSchedule, res.reason, now);
        } else {
          continue;
        }

        await noteStore.update(note.id, { schedule: nextSchedule }).catch(() => {});
      }
      if (!stopped && dueReminderTickFn) {
        await runDueReminderSafe(now);
      }
    } finally {
      tickRunning = false;
    }
  }

  async function pollActiveRuns(now = nowFn()): Promise<void> {
    if (stopped || pollRunning || !lsClient) return;
    const leases = noteStore.listActiveLeases();
    if (leases.length === 0) {
      idleSeenAt.clear();
      runAliveSeenAt.clear();
      return;
    }
    pollRunning = true;
    try {
      for (const lease of leases) {
        if (stopped) break;
        const conversationId = lease.sessionId;
        if (!conversationId || conversationId.startsWith('pending:')) continue;

        const conv = await lsClient.getConversation(conversationId).catch(() => undefined);
        // undefined means transient RPC error — leave lease intact
        if (conv === undefined) continue;

        if (conv === null) {
          idleSeenAt.delete(lease.noteId);
          runAliveSeenAt.delete(lease.noteId);
          await noteStore
            .settleTaskRun(lease.noteId, false, '后台会话已被删除')
            .catch(() => {});
          continue;
        }

        const runState = conv.state?.runState;
        if (runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING') {
          idleSeenAt.delete(lease.noteId);
          runAliveSeenAt.set(lease.noteId, { sessionId: conversationId, at: now });
          continue;
        }

        if (runState === 'RUN_STATE_IDLE') {
          const firstIdle = idleSeenAt.get(lease.noteId);
          if (firstIdle === undefined) {
            idleSeenAt.set(lease.noteId, now);
            continue;
          }
          // Wait 2s grace after RUN_STATE_IDLE so an in-flight notes_task_report call settles first
          if (now - firstIdle < IDLE_SETTLE_GRACE_MS) {
            continue;
          }
          idleSeenAt.delete(lease.noteId);
          runAliveSeenAt.delete(lease.noteId);
          // Re-check lease existence before fallback settle
          if (noteStore.getLease(lease.noteId)?.sessionId === conversationId) {
            const summary = conv.state?.summary?.trim() || '已在后台会话执行完成';
            await noteStore.settleTaskRun(lease.noteId, true, summary).catch(() => {});
          }
        }
      }
    } finally {
      pollRunning = false;
    }
  }

  function startLeaderTimers(): void {
    if (!enableTimers || stopped) return;
    if (standbyTimer) {
      clearInterval(standbyTimer);
      standbyTimer = null;
    }
    heartbeatTimer = setInterval(() => {
      if (stopped) return;
      const lock = readLock();
      if (lock && lock.instanceId !== instanceId && isPidAliveFn(lock.pid)) {
        // Another instance legitimately took over
        stopLeaderTimers();
        isLeader = false;
        startStandbyTimer();
        return;
      }
      writeLock(nowFn());
    }, LOCK_HEARTBEAT_MS);
    heartbeatTimer.unref?.();

    scheduleTimer = setInterval(() => {
      void tickSchedules();
    }, SCHEDULE_TICK_MS);
    scheduleTimer.unref?.();

    runPollTimer = setInterval(() => {
      if (noteStore.listActiveLeases().length > 0) {
        void pollActiveRuns();
      }
    }, RUN_POLL_MS);
    runPollTimer.unref?.();

    webdavTimer = setInterval(() => {
      void webdavSync?.checkAutomatic().catch(() => {});
    }, WEBDAV_CHECK_MS);
    webdavTimer.unref?.();

    if (updateTickFn) {
      updateTimer = setInterval(() => {
        if (!stopped && isLeader) {
          void updateTickFn({ onBoot: false }).catch(() => {});
        }
      }, UPDATE_CHECK_MS);
      updateTimer.unref?.();

      const runBootUpdate = (canRetry: boolean) => {
        if (stopped || !isLeader) return;
        void updateTickFn({ onBoot: true })
          .then((ok) => {
            if (ok === false && canRetry && !stopped && isLeader) {
              updateBootTimer = setTimeout(() => {
                updateBootTimer = null;
                runBootUpdate(false);
              }, UPDATE_BOOT_RETRY_MS);
              updateBootTimer.unref?.();
            }
          })
          .catch(() => {});
      };

      updateBootTimer = setTimeout(() => {
        updateBootTimer = null;
        runBootUpdate(true);
      }, 15_000);
      updateBootTimer.unref?.();
    }

    // Run an initial check shortly after boot without blocking MCP initialize
    const bootTimer = setTimeout(() => {
      if (!stopped && isLeader) {
        void tickSchedules();
      }
    }, 1_500);
    bootTimer.unref?.();
  }

  function stopLeaderTimers(): void {
    dueArmSeq += 1;
    dueNudgePending = false;
    idleSeenAt.clear();
    runAliveSeenAt.clear();
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (scheduleTimer) clearInterval(scheduleTimer);
    if (dueExactTimer) clearTimeout(dueExactTimer);
    if (runPollTimer) clearInterval(runPollTimer);
    if (webdavTimer) clearInterval(webdavTimer);
    if (updateTimer) clearInterval(updateTimer);
    if (updateBootTimer) clearTimeout(updateBootTimer);
    heartbeatTimer = null;
    scheduleTimer = null;
    dueExactTimer = null;
    runPollTimer = null;
    webdavTimer = null;
    updateTimer = null;
    updateBootTimer = null;
  }

  function startStandbyTimer(): void {
    if (!enableTimers || stopped || standbyTimer) return;
    standbyTimer = setInterval(() => {
      if (stopped) return;
      if (tryAcquireLeader()) {
        startLeaderTimers();
      }
    }, STANDBY_CHECK_MS);
    standbyTimer.unref?.();
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      if (tryAcquireLeader()) {
        startLeaderTimers();
      } else {
        startStandbyTimer();
      }
    },

    async stop() {
      if (stopped) return;
      stopped = true;
      stopLeaderTimers();
      if (standbyTimer) {
        clearInterval(standbyTimer);
        standbyTimer = null;
      }
      releaseLeaderLock();
    },

    tickSchedules,
    pollActiveRuns,
    nudgeDueReminders,

    getStatus(): SchedulerRuntimeStatus {
      return {
        isLeader,
        activeRunCount: noteStore.listActiveLeases().length,
        lastTickAt,
      };
    },
  };
}
