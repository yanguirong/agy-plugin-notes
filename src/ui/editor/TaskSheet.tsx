import type { AgyModelOption, AgyProjectOption, NoteRun, NoteSchedule, ScheduleMode, TaskStatus } from '../../shared/types';
import { AlarmClock, CalendarDays, ChevronDown, ChevronRight, ChevronRightCircle, Folder, Loader2, Play, RefreshCw, RotateCcw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { fmtCountdown, fmtDate, fmtFull, folderNameOf, fromDateInput, toDateInput } from '../components/format';
import { useNow, usePresence } from '../components/motion';
import { nextFireAt } from '../components/schedule';
import { LANES, MODEL_OPTIONS, formatModelLabel, laneLabel } from '../components/tokens';
import { LaneRunBlock } from './LaneRunBlock';
import type { MediaAssetBridge } from './NoteMediaViews';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;
const SOFT_GATED: TaskStatus[] = ['backlog', 'done', 'failed'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toDatetimeLocal(ts: number | undefined): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fromDatetimeLocal(value: string): number | undefined {
  if (!value) return undefined;
  const ts = new Date(value).getTime();
  return Number.isFinite(ts) ? ts : undefined;
}

function endOfLocalDay(dateStr: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateStr);
  if (!m) return undefined;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999).getTime();
}

export function defaultScheduleEndAt(now = Date.now()): number {
  const d = new Date(now + 30 * 86_400_000);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

export function makeScheduleDraft(mode: ScheduleMode, prev?: NoteSchedule, now = Date.now()): NoteSchedule {
  const base: NoteSchedule = {
    enabled: true,
    mode,
    time: prev?.time || '09:00',
    endAt: prev?.endAt,
    nextAt: 0,
    ...(prev?.lastFiredAt !== undefined ? { lastFiredAt: prev.lastFiredAt } : {}),
    ...(prev?.lastResult !== undefined ? { lastResult: prev.lastResult } : {}),
    ...(prev?.failureStreak !== undefined ? { failureStreak: prev.failureStreak } : {}),
    ...(prev?.runCount !== undefined ? { runCount: prev.runCount } : {}),
  };
  if (mode === 'once') {
    base.at = prev?.at && prev.at > now ? prev.at : now + 60 * 60_000;
  } else if (mode === 'interval') {
    base.everyMin = prev?.everyMin && prev.everyMin >= 1 ? prev.everyMin : 30;
  } else if (mode === 'weekly') {
    base.weekdays = prev?.weekdays && prev.weekdays.length > 0 ? [...prev.weekdays] : [1];
  } else if (mode === 'monthly') {
    base.monthDay = prev?.monthDay && prev.monthDay >= 1 ? prev.monthDay : 1;
  }
  base.nextAt = nextFireAt(base, now) ?? 0;
  return base;
}

export function describeSchedule(s: NoteSchedule): string {
  if (s.mode === 'once') return `单次 · ${s.at ? fmtFull(s.at) : '未设时间'}`;
  if (s.mode === 'interval') {
    const mins = s.everyMin ?? 30;
    return mins >= 60 && mins % 60 === 0 ? `每 ${mins / 60} 小时` : `每 ${mins} 分钟`;
  }
  if (s.mode === 'daily') return `每天 ${s.time ?? '09:00'}`;
  if (s.mode === 'weekly') {
    const days = (s.weekdays ?? [1]).map((d) => `周${WEEKDAYS[d] ?? d}`).join('、');
    return `每${days} ${s.time ?? '09:00'}`;
  }
  return `每月 ${s.monthDay ?? 1} 日 ${s.time ?? '09:00'}`;
}

export function buildWorkspaceOptions(projects: AgyProjectOption[], currentWorkspace: string) {
  const items: Array<{ path: string; name: string }> = [];
  const seen = new Set<string>();
  for (const p of projects) {
    const wp = (p.workspacePath || '').trim();
    if (!wp || seen.has(wp.toLowerCase())) continue;
    seen.add(wp.toLowerCase());
    items.push({ path: wp, name: folderNameOf(wp) || p.name || wp });
  }
  const cur = currentWorkspace.trim();
  if (cur && !seen.has(cur.toLowerCase())) {
    items.push({ path: cur, name: folderNameOf(cur) || cur });
  }
  const counts = new Map<string, number>();
  for (const it of items) {
    counts.set(it.name, (counts.get(it.name) ?? 0) + 1);
  }
  return items.map((it) => {
    if ((counts.get(it.name) ?? 0) <= 1) return { path: it.path, label: it.name };
    const parts = it.path.replace(/[\\/]+$/u, '').split(/[\\/]/u);
    const parent = parts.length >= 2 ? parts[parts.length - 2] : '';
    return { path: it.path, label: parent ? `${parent}/${it.name}` : it.path };
  });
}

export interface TaskSheetProps {
  open: boolean;
  disabled?: boolean;
  actionBusy?: 'dispatch' | 'reset' | null;
  runningLocked: boolean;
  taskStatus: TaskStatus;
  workspace: string;
  workspaceError: boolean;
  dueAt: number | null;
  modelValue: string;
  schedule: NoteSchedule | undefined;
  run: NoteRun | undefined;
  projects: AgyProjectOption[];
  models?: AgyModelOption[];
  bridge?: MediaAssetBridge;
  savedNoteId?: string;
  onStatusChange: (status: TaskStatus) => void;
  onWorkspaceChange: (workspace: string) => void;
  onDueAtChange: (dueAt: number | null) => void;
  onModelChange: (model: string) => void;
  onRequestEnableSchedule: (draft: NoteSchedule) => void;
  onScheduleChange: (schedule: NoteSchedule) => void;
  onCollapse: () => void;
  onDispatch?: () => void;
  onResetTask?: () => void;
}

export function TaskSheet({
  open,
  disabled = false,
  actionBusy = null,
  runningLocked,
  taskStatus,
  workspace,
  workspaceError,
  dueAt,
  modelValue,
  schedule,
  run,
  projects,
  models,
  bridge,
  savedNoteId,
  onStatusChange,
  onWorkspaceChange,
  onDueAtChange,
  onModelChange,
  onRequestEnableSchedule,
  onScheduleChange,
  onCollapse,
  onDispatch,
  onResetTask,
}: TaskSheetProps) {
  const now = useNow(30_000, open && Boolean(schedule?.enabled));
  const [schedDetailsOpen, setSchedDetailsOpen] = useState(false);
  const [runExpanded, setRunExpanded] = useState(() => taskStatus === 'done' || taskStatus === 'failed');

  const workspaceOpts = useMemo(() => buildWorkspaceOptions(projects, workspace), [projects, workspace]);
  const modelOptions = useMemo(() => {
    if (models && models.length > 0) {
      return models.map((m) => ({
        value: m.id,
        label: formatModelLabel(m),
      }));
    }
    return MODEL_OPTIONS.filter((m) => m.value !== '').map((m) => ({
      value: m.value,
      label: m.label,
    }));
  }, [models]);
  const knownModel = modelValue === '' || modelOptions.some((m) => m.value === modelValue);

  const intervalMins = schedule?.everyMin ?? 30;
  const intervalIsHours = intervalMins >= 60 && intervalMins % 60 === 0;
  const [intervalUnit, setIntervalUnit] = useState<'min' | 'hour'>(intervalIsHours ? 'hour' : 'min');
  const intervalDisplay = intervalUnit === 'hour' ? Math.max(1, Math.round(intervalMins / 60)) : Math.max(1, intervalMins);

  const updateSchedule = (next: NoteSchedule) => {
    const computed = nextFireAt(next, Date.now());
    onScheduleChange({ ...next, nextAt: computed ?? next.nextAt ?? 0 });
  };

  const softGated = Boolean(schedule?.enabled && SOFT_GATED.includes(taskStatus));
  const nextCountdown = schedule?.enabled && schedule.nextAt > 0 ? fmtCountdown(schedule.nextAt, now) : '';

  const schedPresence = usePresence(Boolean(schedule), 240);
  const lastScheduleRef = useRef<NoteSchedule | undefined>(schedule);
  if (schedule) lastScheduleRef.current = schedule;
  const sched = schedule ?? lastScheduleRef.current;

  const softGatedPresence = usePresence(softGated, 180);
  const endAtPresence = usePresence(Boolean(sched?.endAt), 180);
  const lastEndAtRef = useRef<number | undefined>(sched?.endAt);
  if (sched?.endAt) lastEndAtRef.current = sched.endAt;
  const displayEndAt = sched?.endAt ?? lastEndAtRef.current;

  const detailsPresence = usePresence(schedDetailsOpen, 240);
  const isRerun = taskStatus === 'done' || taskStatus === 'failed';

  return (
    <aside className="neTaskSheet" aria-label="任务配置" aria-hidden={!open}>
      <div className="neSheetHead">
        <span className="neSheetTitle">任务配置</span>
        {savedNoteId && runningLocked && onResetTask ? (
          <button
            type="button"
            className="btn sm"
            disabled={disabled || Boolean(actionBusy)}
            title="中断租约并重置为待办"
            onClick={onResetTask}
          >
            {actionBusy === 'reset' ? <Loader2 size={12} className="spin" /> : <RotateCcw size={12} />}
            {actionBusy === 'reset' ? '重置中…' : '重置'}
          </button>
        ) : savedNoteId && !runningLocked && onDispatch ? (
          <button
            type="button"
            className="btn sm"
            disabled={disabled || Boolean(actionBusy) || !workspace.trim()}
            title={!workspace.trim() ? '请先选择工作区' : isRerun ? '重新执行' : '立即派发执行'}
            onClick={onDispatch}
          >
            {actionBusy === 'dispatch' ? (
              <Loader2 size={12} className="spin" />
            ) : isRerun ? (
              <RefreshCw size={12} />
            ) : (
              <Play size={12} />
            )}
            {actionBusy === 'dispatch' ? '派发中…' : isRerun ? '重跑' : '执行'}
          </button>
        ) : null}
        <button type="button" className="neSheetToggle" title="收起任务配置" onClick={onCollapse}>
          收起
          <ChevronRightCircle size={13} />
        </button>
      </div>

      <div className="neSheetForm">
        {/* 状态 */}
        <div className="neSheetField">
          <span className="neSheetFieldLabel">状态</span>
          {runningLocked ? (
            <span className="neStatusPill" title="执行中不可直接修改状态">
              {laneLabel(taskStatus) || '进行中'}
            </span>
          ) : (
            <span className="neSelectWrap">
              <select
                className="neInlineSelect"
                aria-label="任务状态"
                value={taskStatus}
                disabled={disabled}
                onChange={(e) => onStatusChange(e.target.value as TaskStatus)}
              >
                {LANES.map((l) => (
                  <option key={l.status} value={l.status}>
                    {l.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={12} className="neSelectChevron" aria-hidden="true" />
            </span>
          )}
        </div>

        {/* 工作区 */}
        <div className={`neSheetField ${workspaceError ? 'neSheetErrorBox' : ''}`}>
          <span className="neSheetFieldLabel">
            <Folder size={12} aria-hidden="true" />
            工作区
          </span>
          <span className="neSelectWrap">
            <select
              className="neInlineSelect"
              aria-label="任务执行工作区"
              title={workspace || '选择任务执行工作区'}
              value={workspace}
              disabled={disabled}
              onChange={(e) => onWorkspaceChange(e.target.value)}
            >
              <option value="">请选择工作区…</option>
              {workspaceOpts.map((opt) => (
                <option key={opt.path} value={opt.path} title={opt.path}>
                  {opt.label}
                </option>
              ))}
            </select>
            <ChevronDown size={12} className="neSelectChevron" aria-hidden="true" />
          </span>
          {workspaceError ? <span className="neFieldErr">任务必须选一个工作区才能执行</span> : null}
        </div>

        {/* 截止日期 */}
        <div className="neSheetField">
          <span className="neSheetFieldLabel">
            <CalendarDays size={12} aria-hidden="true" />
            截止日期
          </span>
          <input
            type="date"
            className="neSheetInput"
            aria-label="截止日期"
            value={toDateInput(dueAt)}
            disabled={disabled}
            onChange={(e) => onDueAtChange(fromDateInput(e.target.value))}
          />
        </div>

        {/* 模型 */}
        <div className="neSheetField">
          <span className="neSheetFieldLabel">模型</span>
          <span className="neSelectWrap">
            <select
              className="neInlineSelect"
              aria-label="任务执行模型"
              title="选择执行模型（留空使用全局默认）"
              value={modelValue}
              disabled={disabled}
              onChange={(e) => onModelChange(e.target.value)}
            >
              <option value="">默认</option>
              {modelOptions.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
              {modelValue && !knownModel ? (
                <option value={modelValue}>{`${modelValue}（不在当前目录）`}</option>
              ) : null}
            </select>
            <ChevronDown size={12} className="neSelectChevron" aria-hidden="true" />
          </span>
        </div>

        <div className="neSheetDivider" />

        {/* 定时执行 */}
        <div className="neSheetField">
          <div className="neSchedRow">
            <label className="neTaskSwitchLabel">
              <input
                type="checkbox"
                role="switch"
                className="neSwitchInput"
                checked={schedule?.enabled === true}
                disabled={disabled}
                onChange={(e) => {
                  if (e.target.checked) {
                    onRequestEnableSchedule(makeScheduleDraft(schedule?.mode ?? 'once', schedule));
                  } else if (schedule) {
                    onScheduleChange({ ...schedule, enabled: false });
                  }
                }}
              />
              <span className="neSwitchTrack" aria-hidden="true" />
              自动执行
            </label>
            {schedule?.enabled && nextCountdown ? (
              <span className="neSchedMeta" title={schedule.nextAt ? fmtFull(schedule.nextAt) : undefined}>
                <AlarmClock size={12} />
                {nextCountdown}
              </span>
            ) : null}
          </div>

          {softGatedPresence.mounted ? (
            <div className="neCollapse" data-open={softGatedPresence.state === 'open' ? 'true' : 'false'}>
              <div>
                <span
                  className="neSchedWarn"
                  title="卡片处于待规划/已完成/已失败时不会自动触发，移回「待办」即恢复"
                >
                  {laneLabel(taskStatus)} · 暂不触发
                </span>
              </div>
            </div>
          ) : null}

          {schedPresence.mounted && sched ? (
            <div className="neCollapse" data-open={schedPresence.state === 'open' ? 'true' : 'false'}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 2 }}>
                <span className="neSelectWrap">
                  <select
                    className="neInlineSelect"
                    aria-label="定时周期"
                    value={sched.mode}
                    disabled={disabled}
                    onChange={(e) => updateSchedule(makeScheduleDraft(e.target.value as ScheduleMode, sched))}
                  >
                    <option value="once">一次性</option>
                    <option value="interval">固定间隔</option>
                    <option value="daily">每天</option>
                    <option value="weekly">每周</option>
                    <option value="monthly">每月</option>
                  </select>
                  <ChevronDown size={12} className="neSelectChevron" aria-hidden="true" />
                </span>

                {sched.mode === 'once' ? (
                  <input
                    type="datetime-local"
                    className="neSheetInput"
                    aria-label="单次执行时间"
                    value={toDatetimeLocal(sched.at)}
                    disabled={disabled}
                    onChange={(e) => {
                      const at = fromDatetimeLocal(e.target.value);
                      if (at) updateSchedule({ ...sched, at });
                    }}
                  />
                ) : null}

                {sched.mode === 'interval' ? (
                  <div className="neIntervalRow">
                    <input
                      type="number"
                      min={1}
                      max={intervalUnit === 'hour' ? 168 : 10080}
                      className="neSheetInput"
                      aria-label="间隔数值"
                      value={intervalDisplay}
                      disabled={disabled}
                      onChange={(e) => {
                        const val = Math.max(1, Math.round(Number(e.target.value) || 1));
                        const everyMin = intervalUnit === 'hour' ? val * 60 : val;
                        updateSchedule({ ...sched, everyMin });
                      }}
                    />
                    <span className="neSelectWrap">
                      <select
                        className="neInlineSelect"
                        aria-label="间隔单位"
                        value={intervalUnit}
                        disabled={disabled}
                        onChange={(e) => {
                          const unit = e.target.value as 'min' | 'hour';
                          setIntervalUnit(unit);
                          const everyMin = unit === 'hour' ? intervalDisplay * 60 : intervalDisplay;
                          updateSchedule({ ...sched, everyMin });
                        }}
                      >
                        <option value="min">分钟</option>
                        <option value="hour">小时</option>
                      </select>
                      <ChevronDown size={12} className="neSelectChevron" aria-hidden="true" />
                    </span>
                  </div>
                ) : null}

                {(sched.mode === 'daily' || sched.mode === 'weekly' || sched.mode === 'monthly') ? (
                  <input
                    type="time"
                    className="neSheetInput"
                    aria-label="触发时间"
                    value={sched.time ?? '09:00'}
                    disabled={disabled}
                    onChange={(e) => updateSchedule({ ...sched, time: e.target.value || '09:00' })}
                  />
                ) : null}

                {sched.mode === 'weekly' ? (
                  <div className="neWeekdays" role="group" aria-label="每周重复日">
                    {WEEKDAYS.map((label, day) => {
                      const selectedDays = sched.weekdays ?? [1];
                      const active = selectedDays.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          className="neWeekdayBtn"
                          aria-pressed={active}
                          disabled={disabled}
                          onClick={() => {
                            const nextDays = active
                              ? selectedDays.length > 1
                                ? selectedDays.filter((d) => d !== day)
                                : selectedDays
                              : [...selectedDays, day].sort((a, b) => a - b);
                            updateSchedule({ ...sched, weekdays: nextDays });
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {sched.mode === 'monthly' ? (
                  <input
                    type="number"
                    min={1}
                    max={31}
                    className="neSheetInput"
                    aria-label="每月执行日"
                    value={sched.monthDay ?? 1}
                    disabled={disabled}
                    onChange={(e) => {
                      const monthDay = Math.min(31, Math.max(1, Math.round(Number(e.target.value) || 1)));
                      updateSchedule({ ...sched, monthDay });
                    }}
                  />
                ) : null}

                {/* 有效期 */}
                <span className="neSelectWrap">
                  <select
                    className="neInlineSelect"
                    aria-label="定时有效期"
                    value={sched.endAt ? 'until' : 'forever'}
                    disabled={disabled}
                    onChange={(e) => {
                      const endAt = e.target.value === 'until' ? defaultScheduleEndAt() : undefined;
                      onScheduleChange({ ...sched, endAt });
                    }}
                  >
                    <option value="forever">长期有效</option>
                    <option value="until">到期停用</option>
                  </select>
                  <ChevronDown size={12} className="neSelectChevron" aria-hidden="true" />
                </span>
                {endAtPresence.mounted && displayEndAt ? (
                  <div className="neCollapse" data-open={endAtPresence.state === 'open' ? 'true' : 'false'}>
                    <div>
                      <input
                        type="date"
                        className="neSheetInput"
                        aria-label="停用日期"
                        value={fmtDate(displayEndAt)}
                        disabled={disabled}
                        onChange={(e) => {
                          const endAt = endOfLocalDay(e.target.value);
                          if (endAt) onScheduleChange({ ...sched, endAt });
                        }}
                      />
                    </div>
                  </div>
                ) : null}

                {(sched.lastResult || sched.runCount || run) ? (
                  <div>
                    <button
                      type="button"
                      className="neRunToggle"
                      aria-expanded={schedDetailsOpen}
                      onClick={() => setSchedDetailsOpen((v) => !v)}
                    >
                      <ChevronRight size={13} />
                      <span>
                        详情
                        {sched.runCount ? ` · 已跑 ${sched.runCount} 次` : ''}
                      </span>
                    </button>
                    {detailsPresence.mounted ? (
                      <div className="neCollapse" data-open={detailsPresence.state === 'open' ? 'true' : 'false'}>
                        <div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                            {sched.lastResult ? (
                              <div className="neSchedMeta">
                                <span>{sched.lastResult}</span>
                                {sched.failureStreak ? <span>· 连续失败 {sched.failureStreak}</span> : null}
                              </div>
                            ) : null}
                            {run ? (
                              <LaneRunBlock
                                run={run}
                                expanded={runExpanded}
                                onToggle={() => setRunExpanded((v) => !v)}
                                bridge={bridge}
                              />
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : run ? (
            <LaneRunBlock
              run={run}
              expanded={runExpanded}
              onToggle={() => setRunExpanded((v) => !v)}
              bridge={bridge}
            />
          ) : null}
        </div>
      </div>
    </aside>
  );
}
