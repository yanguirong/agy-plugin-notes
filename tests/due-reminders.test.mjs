import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  collectDueReminderItems,
  computeNextDueReminderWakeup,
  defaultDueReminderConfig,
  effectiveDueTriggerAt,
  formatDesktopReminderDigest,
  normalizeDueReminderTime,
} from '../src/shared/due-reminder.ts';
import { buildWindowsToastScript, escapeXml } from '../src/server/desktop-notify.ts';
import {
  createDueReminderStore,
  createUiPresenceTracker,
  runDueReminderTick,
} from '../src/server/due-reminder-store.ts';
import { createNotesAppRpcHandler } from '../src/server/mcp-tools.ts';
import { createNoteStore } from '../src/server/note-store.ts';
import { evaluatePanelVisibility } from '../src/ui/components/panel-visibility.ts';
import { fmtDueChip, dueTone, fmtSnoozeTime } from '../src/ui/components/format.ts';
import { buildSnoozeOptions } from '../src/ui/components/DueReminderBanner.tsx';
import { wrapCycle } from '../src/ui/components/DateTimePicker.tsx';

function localTs(y, m, d, hh = 0, mm = 0) {
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

function makeNote(overrides = {}) {
  return {
    id: 'n-1',
    title: 'Sample Note',
    text: 'Body',
    pinned: false,
    archived: false,
    color: 'yellow',
    origin: 'user',
    createdAt: localTs(2026, 5, 1, 8, 0),
    updatedAt: localTs(2026, 5, 1, 8, 0),
    ...overrides,
  };
}

test('due-reminder math: respects optional HH:MM, defaultTime, scope exclusions, and digest merge', () => {
  assert.equal(normalizeDueReminderTime('9:05'), '09:05');
  assert.equal(normalizeDueReminderTime('25:00'), '09:00');
  assert.equal(normalizeDueReminderTime('bad'), '09:00');

  const config = { ...defaultDueReminderConfig(), defaultTime: '09:00' };
  const notes = [
    makeNote({ id: 'timed', title: '下午评审', dueAt: localTs(2026, 5, 10, 14, 30), dueHasTime: true }),
    makeNote({ id: 'day-only', title: '提交周报', dueAt: localTs(2026, 5, 10, 0, 0) }),
    makeNote({ id: 'overdue', title: '逾期任务', dueAt: localTs(2026, 5, 8, 0, 0), lane: { status: 'todo' } }),
    makeNote({ id: 'done-task', title: '已完成任务', dueAt: localTs(2026, 5, 8, 0, 0), lane: { status: 'done' } }),
    makeNote({ id: 'archived', title: '已归档便签', dueAt: localTs(2026, 5, 8, 0, 0), archived: true }),
    makeNote({ id: 'future', title: '明天事项', dueAt: localTs(2026, 5, 11, 0, 0) }),
  ];

  // Before 09:00 on May 10: nothing fires yet
  assert.equal(
    collectDueReminderItems(notes, {}, config, localTs(2026, 5, 10, 8, 59), 'inApp').length,
    0,
  );

  // At 09:00 on May 10: overdue + day-only fire; timed (14:30), done-task, archived, future do NOT
  const atNine = collectDueReminderItems(notes, {}, config, localTs(2026, 5, 10, 9, 0), 'inApp');
  assert.deepEqual(
    atNine.map((it) => it.note.id),
    ['overdue', 'day-only'],
  );
  assert.equal(atNine[0].overdueDays, 2);
  assert.equal(atNine[1].overdueDays, 0);

  // At 14:30 on May 10: timed note now also fires
  const atAfternoon = collectDueReminderItems(notes, {}, config, localTs(2026, 5, 10, 14, 30), 'desktop');
  assert.deepEqual(
    atAfternoon.map((it) => it.note.id),
    ['overdue', 'day-only', 'timed'],
  );
  assert.equal(
    effectiveDueTriggerAt(notes[0], localTs(2026, 5, 10, 12, 0), '09:00'),
    localTs(2026, 5, 10, 14, 30),
  );

  // Digest merges multiple items into one summary notification
  const multiDigest = formatDesktopReminderDigest(atAfternoon);
  assert.match(multiDigest.title, /3 项已到期/);
  assert.match(multiDigest.body, /等 3 项待处理/);

  const singleDigest = formatDesktopReminderDigest([atAfternoon[2]]);
  assert.match(singleDigest.title, /14:30/);
  assert.match(singleDigest.body, /下午评审/);

  // UI format helpers reflect timed due dates
  assert.equal(fmtDueChip(localTs(2026, 5, 10, 14, 30), localTs(2026, 5, 10, 10, 0), true), '今天 14:30');
  assert.equal(dueTone(localTs(2026, 5, 10, 14, 30), localTs(2026, 5, 10, 14, 31), true), 'overdue');
  assert.equal(dueTone(localTs(2026, 5, 10, 14, 30), localTs(2026, 5, 10, 10, 0), true), 'soon');
});

test('due-reminder timing regression: exact next-wakeup fires on the dot instead of lagging behind desktop', () => {
  const config = { ...defaultDueReminderConfig(), defaultTime: '09:00' };
  const dueAt = localTs(2026, 5, 10, 0, 20);
  const note = makeNote({ id: 'exact-due', title: '准点提醒', dueAt, dueHasTime: true });

  // Reproduction of the old bug: UI mounted at 00:19:45 had floored minuteNow = 00:19:00 until 00:20:45,
  // so at 00:20:15 desktop fired while stale minuteNow returned 0 in-app items.
  const staleMinuteNow = Math.floor(localTs(2026, 5, 10, 0, 19) / 60_000) * 60_000;
  const realNow = localTs(2026, 5, 10, 0, 20) + 15_000;
  assert.equal(collectDueReminderItems([note], {}, config, realNow, 'desktop').length, 1);
  assert.equal(collectDueReminderItems([note], {}, config, staleMinuteNow, 'inApp').length, 0);

  // First-principles fix: computeNextDueReminderWakeup returns exact 00:20:00.000 at 00:19:45
  const mountNow = localTs(2026, 5, 10, 0, 19) + 45_000;
  const nextInApp = computeNextDueReminderWakeup([note], {}, config, mountNow, 'inApp');
  const nextDesktop = computeNextDueReminderWakeup([note], {}, config, mountNow, 'desktop');
  assert.equal(nextInApp, dueAt);
  assert.equal(nextDesktop, dueAt);

  // At exact wakeup (00:20:00.000), in-app triggers immediately with 0ms lag
  assert.equal(collectDueReminderItems([note], {}, config, nextInApp, 'inApp').length, 1);

  // Snooze and dismiss also yield exact future wakeup timestamps
  const snoozedUntil = dueAt + 3_600_000;
  const snoozedState = { 'exact-due': { dueKey: `${dueAt}:1`, snoozedUntil } };
  assert.equal(
    computeNextDueReminderWakeup([note], snoozedState, config, dueAt + 60_000, 'inApp'),
    snoozedUntil,
  );

  const dismissedState = { 'exact-due': { dueKey: `${dueAt}:1`, dismissedDay: '2026-05-10' } };
  assert.equal(
    computeNextDueReminderWakeup([note], dismissedState, config, dueAt + 60_000, 'inApp'),
    localTs(2026, 5, 11, 9, 0),
  );

  // Snooze presets include 5m..3h + tomorrow defaultTime (which can exceed 24h when called at 00:30)
  const earlyMorning = localTs(2026, 5, 10, 0, 30);
  const opts = buildSnoozeOptions(earlyMorning, '09:00');
  assert.equal(opts[0].id, '5m');
  assert.equal(opts.find((o) => o.isDefault)?.id, '1h');
  const tomorrowOpt = opts.find((o) => o.id === 'tomorrow');
  assert.ok(tomorrowOpt);
  assert.equal(earlyMorning + tomorrowOpt.durationMs, localTs(2026, 5, 11, 9, 0));
  assert.equal(fmtSnoozeTime(localTs(2026, 5, 10, 1, 30), earlyMorning), '01:30');
  assert.equal(fmtSnoozeTime(localTs(2026, 5, 11, 9, 0), earlyMorning), '明天 09:00');
});

test('due-reminder-store & tick: once-per-day desktop notify, next-day overdue repeat, snooze, dismiss, and reset on edit', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agy-notes-due-'));
  try {
    const store = createDueReminderStore({ dataDir: dir });
    await store.init();
    const config = { ...defaultDueReminderConfig(), defaultTime: '09:00' };
    const note = makeNote({ id: 'n-due', title: '处理线上问题', dueAt: localTs(2026, 5, 10, 0, 0), lane: { status: 'todo' } });

    const sent = [];
    const notify = async (payload) => {
      sent.push(payload);
      return { ok: true };
    };

    // First tick at 09:00 -> notifies once
    const r1 = await runDueReminderTick({ notes: [note], config, store, notify, now: localTs(2026, 5, 10, 9, 0) });
    assert.equal(r1.notified, 1);
    assert.equal(sent.length, 1);

    // Second tick same day -> suppressed
    const r2 = await runDueReminderTick({ notes: [note], config, store, notify, now: localTs(2026, 5, 10, 11, 0) });
    assert.equal(r2.notified, 0);
    assert.equal(sent.length, 1);

    // In-app snooze for 1h -> suppressed during snooze, re-fires both in-app & desktop after 1h
    await store.snoozeNotes([note], localTs(2026, 5, 10, 11, 0), 60 * 60 * 1000);
    assert.equal(
      collectDueReminderItems([note], store.snapshot(), config, localTs(2026, 5, 10, 11, 30), 'inApp').length,
      0,
    );
    const r3 = await runDueReminderTick({ notes: [note], config, store, notify, now: localTs(2026, 5, 10, 12, 0) });
    assert.equal(r3.notified, 1);
    assert.equal(sent.length, 2);

    // Dismiss for today -> hidden in-app today, resurfaces next day at 09:00 if still overdue
    await store.dismissNotes([note], localTs(2026, 5, 10, 12, 5));
    assert.equal(
      collectDueReminderItems([note], store.snapshot(), config, localTs(2026, 5, 10, 15, 0), 'inApp').length,
      0,
    );
    assert.equal(
      collectDueReminderItems([note], store.snapshot(), config, localTs(2026, 5, 11, 9, 0), 'inApp').length,
      1,
    );
    const rNextDay = await runDueReminderTick({ notes: [note], config, store, notify, now: localTs(2026, 5, 11, 9, 0) });
    assert.equal(rNextDay.notified, 1);

    // Editing dueAt automatically invalidates prior dismissal/notified record
    const edited = { ...note, dueAt: localTs(2026, 5, 10, 16, 0), dueHasTime: true };
    assert.equal(
      collectDueReminderItems([edited], store.snapshot(), config, localTs(2026, 5, 10, 16, 0), 'inApp').length,
      1,
    );

    // Prune removes completed/archived notes
    await store.prune([{ ...note, archived: true }]);
    assert.deepEqual(store.snapshot(), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('desktop-notify & rpc: escapes XML safely, defaults to Antigravity AUMID, wraps cycle math, and handles RPCs', async () => {
  assert.equal(wrapCycle(23, 1, 23), 0);
  assert.equal(wrapCycle(0, -1, 23), 23);
  assert.equal(wrapCycle(59, 1, 59), 0);
  assert.equal(wrapCycle(0, -1, 59), 59);

  assert.equal(escapeXml(`<a & "b" 'c'>`), '&lt;a &amp; &quot;b&quot; &apos;c&apos;&gt;');
  const script = buildWindowsToastScript('标题 $(whoami)', '内容 <script>&"\'');
  assert.ok(!script.includes('$(whoami)'));
  assert.ok(!script.includes('<script>'));
  assert.ok(script.includes("CreateToastNotifier('electron.app.Antigravity')"));

  const dir = mkdtempSync(path.join(os.tmpdir(), 'agy-notes-due-rpc-'));
  try {
    const noteStore = createNoteStore({ dataDir: dir });
    await noteStore.init();
    const dueReminderStore = createDueReminderStore({ dataDir: dir });
    await dueReminderStore.init();
    const note = await noteStore.create({
      title: '测试到期',
      text: '内容',
      dueAt: localTs(2026, 5, 10, 15, 0),
      dueHasTime: true,
    });
    assert.equal(note.dueHasTime, true);

    const calls = [];
    const uiPresence = createUiPresenceTracker();
    const rpc = createNotesAppRpcHandler({
      pluginRoot: process.cwd(),
      noteStore,
      assetStore: {
        saveImage: async () => ({ ref: '', fileName: '' }),
        saveFile: async () => ({ ref: '', fileName: '', displayName: '' }),
        readAssetAsDataUrl: async () => null,
        openFileInSystem: async () => {},
      },
      projectResolver: {
        listProjects: async () => [],
        resolveWorkspaceToProject: async (ws) => ({ workspacePath: ws }),
      },
      taskDispatcher: { executeTask: async () => ({ ok: false, reason: 'no-dispatch' }) },
      webdavSync: {
        getStatus: () => ({
          config: { enabled: false, url: '', username: '', hasPassword: false, path: '', intervalMin: 30, keep: 10 },
        }),
        testConnection: async () => ({ ok: true, snapshotCount: 0 }),
        backupNow: async () => ({ ok: false, reason: 'disabled' }),
        listBackups: async () => ({ ok: true, files: [], snapshots: [] }),
        restore: async () => ({ ok: false, reason: 'disabled' }),
      },
      dshImporter: {
        detect: async () => ({ available: false, dshHome: '', noteCount: 0, assetCount: 0, alreadyImportedCount: 0 }),
        importAll: async () => ({ imported: 0, updated: 0, copiedAssets: 0, total: 0 }),
      },
      getSchedulerStatus: () => ({ isLeader: true, activeRunCount: 0, lastTickAt: null }),
      dueReminderStore,
      uiPresence,
      desktopNotifier: async (payload) => {
        calls.push(payload);
        return { ok: true };
      },
    });

    // bootstrap without uiVisible fails open (never falsely suppresses desktop notifications)
    await rpc('bootstrap', { clientId: 'c-hidden' });
    assert.equal(uiPresence.isPanelVisible(), false);
    await rpc('bootstrap', { uiVisible: true, clientId: 'c-open' });
    assert.equal(uiPresence.isPanelVisible(), true);
    await rpc('poll', { sinceRevision: 0, uiVisible: false, clientId: 'c-open' });
    assert.equal(uiPresence.isPanelVisible(), false);

    const updatedSettings = await rpc('update_settings', {
      patch: { dueReminder: { inAppEnabled: true, desktopEnabled: false, defaultTime: '08:30' } },
    });
    assert.deepEqual(updatedSettings.settings.dueReminder, {
      inAppEnabled: true,
      desktopEnabled: false,
      defaultTime: '08:30',
    });

    const testRes = await rpc('due_reminder_test', {});
    assert.equal(testRes.ok, true);
    assert.equal(calls.length, 1);

    const snoozed = await rpc('due_reminder_snooze', { noteIds: [note.id] });
    assert.ok(snoozed.dueReminders[note.id].snoozedUntil > Date.now());

    const dismissed = await rpc('due_reminder_dismiss', { noteIds: [note.id] });
    assert.ok(dismissed.dueReminders[note.id].dismissedDay);

    const cleared = await rpc('update_note', { id: note.id, patch: { dueAt: null } });
    assert.equal(cleared.note.dueAt, undefined);
    assert.equal(cleared.note.dueHasTime, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ui-presence suppression: skips desktop toast whenever panel is visible (even if focus is in another Antigravity pane)', async () => {
  const tracker = createUiPresenceTracker();
  const t0 = localTs(2026, 5, 10, 9, 0);

  // Initially inactive -> do not suppress
  assert.equal(tracker.isPanelVisible(t0), false);

  // Panel visible on screen (e.g. open in right pane while user types in left Chat pane) -> suppress
  tracker.record({ visible: true, clientId: 'pane-a' }, t0);
  assert.equal(tracker.isPanelVisible(t0 + 2_000), true);
  assert.equal(tracker.isPanelVisible(t0 + 4_500), true);

  // Dual-entrypoint: closing pane-b must NOT blind open pane-a
  tracker.record({ visible: true, clientId: 'pane-b' }, t0 + 1_000);
  tracker.record({ visible: false, clientId: 'pane-b' }, t0 + 1_500);
  assert.equal(tracker.isPanelVisible(t0 + 2_000), true);

  // Heartbeat expired (> 4.5s) -> fail open (do not suppress)
  assert.equal(tracker.isPanelVisible(t0 + 4_501), false);

  // Explicit hidden transition (tab switched / minimized / occluded / closed) -> immediately stop suppressing
  tracker.record({ visible: true, clientId: 'pane-a' }, t0 + 10_000);
  assert.equal(tracker.isPanelVisible(t0 + 10_500), true);
  tracker.record({ visible: false, clientId: 'pane-a' }, t0 + 11_000);
  assert.equal(tracker.isPanelVisible(t0 + 11_100), false);

  // End-to-end runDueReminderTick behavior
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agy-notes-due-suppress-'));
  try {
    const store = createDueReminderStore({ dataDir: dir });
    await store.init();
    const note = makeNote({ id: 'n-focus', title: '聚焦测试', dueAt: t0, dueHasTime: true });
    const sent = [];
    const notify = async (p) => {
      sent.push(p);
      return { ok: true };
    };

    // inAppEnabled=true + suppressed -> skips desktop toast, marks notified for today
    const suppressedRes = await runDueReminderTick({
      notes: [note],
      config: { inAppEnabled: true, desktopEnabled: true, defaultTime: '09:00' },
      store,
      notify,
      shouldSuppressDesktop: () => true,
      now: t0,
    });
    assert.equal(suppressedRes.notified, 0);
    assert.equal(suppressedRes.suppressed, 1);
    assert.equal(sent.length, 0);

    // Switching away 10s later does NOT double-fire the same already-seen reminder
    const afterBlurRes = await runDueReminderTick({
      notes: [note],
      config: { inAppEnabled: true, desktopEnabled: true, defaultTime: '09:00' },
      store,
      notify,
      shouldSuppressDesktop: () => false,
      now: t0 + 10_000,
    });
    assert.equal(afterBlurRes.notified, 0);
    assert.equal(sent.length, 0);

    // Snoozing resets desktop suppression; after snooze expires while unfocused -> desktop fires!
    await store.snoozeNotes([note], t0 + 10_000, 300_000);
    const afterSnoozeRes = await runDueReminderTick({
      notes: [note],
      config: { inAppEnabled: true, desktopEnabled: true, defaultTime: '09:00' },
      store,
      notify,
      shouldSuppressDesktop: () => false,
      now: t0 + 310_000,
    });
    assert.equal(afterSnoozeRes.notified, 1);
    assert.equal(sent.length, 1);

    // If user disabled inAppEnabled, desktop MUST still fire even when focused
    const note2 = makeNote({ id: 'n-desk-only', title: '仅桌面提醒', dueAt: t0, dueHasTime: true });
    const deskOnlyRes = await runDueReminderTick({
      notes: [note2],
      config: { inAppEnabled: false, desktopEnabled: true, defaultTime: '09:00' },
      store,
      notify,
      shouldSuppressDesktop: () => true,
      now: t0,
    });
    assert.equal(deskOnlyRes.notified, 1);
    assert.equal(sent.length, 2);

    // Cross-midnight snooze regression (23:30 + 1h -> 00:30 next day fires BEFORE next day's 09:00 defaultTime)
    const lateNote = makeNote({
      id: 'n-late',
      title: '深夜发布检查',
      dueAt: localTs(2026, 5, 10, 23, 30),
      dueHasTime: true,
    });
    const snoozeAt = localTs(2026, 5, 10, 23, 30);
    await store.snoozeNotes([lateNote], snoozeAt, 60 * 60 * 1000);

    // At 00:10 next day, wakeup must target exact 00:30 (not 09:00!)
    const nextDayEarly = localTs(2026, 5, 11, 0, 10);
    assert.equal(
      computeNextDueReminderWakeup([lateNote], store.snapshot(), defaultDueReminderConfig(), nextDayEarly, 'inApp'),
      localTs(2026, 5, 11, 0, 30),
    );

    // At 00:30 next day, BOTH desktop and in-app fire immediately (not blocked by 09:00 defaultTime)
    const atHalfPastMidnight = localTs(2026, 5, 11, 0, 30);
    const midnightDesktop = await runDueReminderTick({
      notes: [lateNote],
      config: defaultDueReminderConfig(),
      store,
      notify,
      now: atHalfPastMidnight,
    });
    assert.equal(midnightDesktop.notified, 1);
    assert.equal(
      collectDueReminderItems([lateNote], store.snapshot(), defaultDueReminderConfig(), localTs(2026, 5, 11, 0, 32), 'inApp').length,
      1,
    );

    // On the FOLLOWING day (May 12 00:10), prior-day snooze no longer bypasses 09:00 defaultTime
    assert.equal(
      collectDueReminderItems([lateNote], store.snapshot(), defaultDueReminderConfig(), localTs(2026, 5, 12, 0, 10), 'inApp').length,
      0,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('panel-visibility: kept-alive hidden iframes never falsely report visible', () => {
  // Active visible panel (global page or open aux_pane)
  assert.equal(
    evaluatePanelVisibility({
      documentVisible: true,
      width: 420,
      height: 760,
      ioIntersecting: true,
      rafAlive: true,
    }),
    true,
  );

  // Kept-alive iframe hidden via display:none or collapsed aux_pane (0x0 viewport while documentVisible stays true)
  assert.equal(
    evaluatePanelVisibility({
      documentVisible: true,
      width: 0,
      height: 0,
      ioIntersecting: true,
      rafAlive: true,
    }),
    false,
  );

  // Kept-alive iframe moved offscreen / clipped by parent overflow (ioIntersecting === false)
  assert.equal(
    evaluatePanelVisibility({
      documentVisible: true,
      width: 900,
      height: 700,
      ioIntersecting: false,
      rafAlive: true,
    }),
    false,
  );

  // Chromium paused rAF on hidden/throttled OOPIF (rafAlive === false)
  assert.equal(
    evaluatePanelVisibility({
      documentVisible: true,
      width: 900,
      height: 700,
      ioIntersecting: true,
      rafAlive: false,
    }),
    false,
  );

  // Top-level Electron window minimized or occluded by maximized app
  assert.equal(
    evaluatePanelVisibility({
      documentVisible: false,
      width: 900,
      height: 700,
      ioIntersecting: true,
      rafAlive: true,
    }),
    false,
  );

  // Environment without IntersectionObserver still evaluates geometry + rAF cleanly
  assert.equal(
    evaluatePanelVisibility({
      documentVisible: true,
      width: 400,
      height: 600,
      ioIntersecting: null,
      rafAlive: true,
    }),
    true,
  );
});
