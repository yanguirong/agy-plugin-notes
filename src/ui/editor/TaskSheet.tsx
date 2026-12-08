import type { AgyModelOption, AgyProjectOption, NoteRun, NoteSchedule, ScheduleMode, TaskStatus } from '../../shared/types';
import { NO_WORKSPACE_LABEL, NO_WORKSPACE_VALUE, isNoWorkspace } from '../../shared/constants';
import { resolveWorkspaceSelectState } from '../../shared/project-filter';
import {
  AlarmClock,
  AlertTriangle,
  CalendarDays,
  ChevronRight,
  ChevronRightCircle,
  Folder,
  FolderX,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { CustomSelect, type CustomSelectOption } from '../components/CustomSelect';
import { DatePicker, TimePicker } from '../components/DateTimePicker';
import { fmtCountdown, fmtFull } from '../components/format';
import { ModelPicker } from '../components/ModelPicker';
import { useNow, usePresence } from '../components/motion';
import { nextFireAt } from '../components/schedule';
import {
  LANES,
  MODEL_FALLBACK,
  formatDefaultModelOptionLabel,
  laneLabel,
  resolveModelDisplayName,
} from '../components/tokens';
import { LaneRunBlock } from './LaneRunBlock';
import type { MediaAssetBridge } from './NoteMediaViews';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;
const SOFT_GATED: TaskStatus[] = ['backlog', 'done', 'failed'];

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
  return resolveWorkspaceSelectState(projects, currentWorkspace).options;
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
  dueHasTime: boolean;
  defaultReminderTime?: string;
  modelValue: string;
  defaultModel?: string;
  schedule: NoteSchedule | undefined;
  run: NoteRun | undefined;
  projects: AgyProjectOption[];
  models?: AgyModelOption[];
  bridge?: MediaAssetBridge;
  savedNoteId?: string;
  onStatusChange: (status: TaskStatus) => void;
  onWorkspaceChange: (workspace: string) => void;
  onDueAtChange: (dueAt: number | null, dueHasTime?: boolean) => void;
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
  dueHasTime,
  defaultReminderTime = '09:00',
  modelValue,
  defaultModel,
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

  const { options: workspaceOpts, selectedValue: selectedWorkspace } = useMemo(
    () => resolveWorkspaceSelectState(projects, workspace),
    [projects, workspace],
  );
  const selectedWorkspaceOpt = useMemo(
    () => workspaceOpts.find((opt) => opt.path === selectedWorkspace) ?? null,
    [workspaceOpts, selectedWorkspace],
  );
  const workspaceIsNone = isNoWorkspace(selectedWorkspace);
  const workspaceUnregistered = Boolean(selectedWorkspaceOpt?.unregistered);
  const statusSelectOptions = useMemo<CustomSelectOption[]>(
    () => LANES.map((l) => ({ value: l.status, label: l.label, dot: l.dot })),
    [],
  );
  const workspaceSelectOptions = useMemo<CustomSelectOption[]>(() => {
    const firstUnregisteredIdx = workspaceOpts.findIndex((opt) => opt.unregistered);
    return [
      {
        value: '',
        label: '请选择工作区…',
        muted: true,
        dividerAfter: true,
      },
      {
        value: NO_WORKSPACE_VALUE,
        label: NO_WORKSPACE_LABEL,
        title: '无工作区（No Project）· 在全局对话中执行，不绑定具体项目目录',
        icon: <FolderX size={13} />,
        dividerAfter: workspaceOpts.length > 0,
      },
      ...workspaceOpts.map((opt, idx) => ({
        value: opt.path,
        label: opt.label,
        title: opt.unregistered ? `${opt.path}（尚未添加到 Antigravity Projects）` : opt.path,
        icon: opt.unregistered ? <AlertTriangle size={13} /> : <Folder size={13} />,
        ...(opt.unregistered ? { hint: '未添加', tone: 'warn' as const } : {}),
        ...(firstUnregisteredIdx > 0 && idx === firstUnregisteredIdx - 1 ? { dividerAfter: true } : {}),
      })),
    ];
  }, [workspaceOpts]);
  const schedModeOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: 'once', label: '一次性' },
      { value: 'interval', label: '固定间隔' },
      { value: 'daily', label: '每天' },
      { value: 'weekly', label: '每周' },
      { value: 'monthly', label: '每月' },
    ],
    [],
  );
  const intervalUnitOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: 'min', label: '分钟' },
      { value: 'hour', label: '小时' },
    ],
    [],
  );
  const expiryOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: 'forever', label: '长期有效' },
      { value: 'until', label: '到期停用' },
    ],
    [],
  );
  const effectiveModels = useMemo(
    () => (models && models.length > 0 ? models : MODEL_FALLBACK),
    [models],
  );
  const defaultModelName = useMemo(
    () => resolveModelDisplayName(defaultModel, effectiveModels),
    [defaultModel, effectiveModels],
  );
  const defaultModelOptionLabel = useMemo(
    () => formatDefaultModelOptionLabel(defaultModel, effectiveModels),
    [defaultModel, effectiveModels],
  );
  const modelSelectTitle = modelValue
    ? `当前任务已单独指定模型：${resolveModelDisplayName(modelValue, effectiveModels)}`
    : defaultModelName
      ? `当前跟随设置默认派发模型：${defaultModelName}（修改全局设置后会同步生效）`
      : '当前跟随 Antigravity 宿主默认模型';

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
            title={
              !workspace.trim()
                ? '请先选择工作区或设为「无工作区」'
                : workspaceIsNone
                  ? isRerun
                    ? '在无工作区（No Project）会话中重新执行'
                    : '在无工作区（No Project）会话中立即执行'
                  : workspaceUnregistered
                    ? '工作区尚未在 Antigravity 添加（点击将先刷新项目列表再校验）'
                    : isRerun
                      ? '重新执行'
                      : '立即派发执行'
            }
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
            <CustomSelect
              ariaLabel="任务状态"
              value={taskStatus}
              options={statusSelectOptions}
              disabled={disabled}
              onChange={(v) => onStatusChange(v as TaskStatus)}
            />
          )}
        </div>

        {/* 工作区 */}
        <div className={`neSheetField ${workspaceError ? 'neSheetErrorBox' : ''}`}>
          <span className="neSheetFieldLabel">
            <Folder size={12} aria-hidden="true" />
            工作区
          </span>
          <CustomSelect
            ariaLabel="任务执行工作区"
            title={
              workspaceIsNone
                ? '无工作区（No Project）· 在全局对话中执行，不绑定具体项目目录'
                : workspaceUnregistered
                  ? `${selectedWorkspace}（尚未添加到 Antigravity Projects）`
                  : selectedWorkspace || workspace || '选择任务执行工作区'
            }
            value={selectedWorkspace}
            options={workspaceSelectOptions}
            placeholder="请选择工作区…"
            disabled={disabled}
            error={workspaceError}
            tone={workspaceUnregistered ? 'warn' : undefined}
            onChange={(v) => onWorkspaceChange(v)}
          />
          {workspaceError ? (
            <span className="neFieldErr">请选择工作区或设为「无工作区」</span>
          ) : workspaceUnregistered ? (
            <span
              className="neFieldWarn"
              title={`当前路径：${selectedWorkspace}。请先在 Antigravity 中打开该目录作为项目，或改选已有工作区`}
            >
              未在 Antigravity 添加，需先添加项目或重选
            </span>
          ) : null}
        </div>

        {/* 截止日期 */}
        <div className="neSheetField">
          <span className="neSheetFieldLabel">
            <CalendarDays size={12} aria-hidden="true" />
            截止日期
          </span>
          <DatePicker
            ariaLabel="截止日期"
            value={dueAt}
            valueMode="start-of-day"
            optionalTime
            hasTime={dueHasTime}
            defaultTime={defaultReminderTime}
            clearable
            disabled={disabled}
            onChange={(next, ht) => onDueAtChange(next, Boolean(next && ht))}
          />
        </div>

        {/* 模型 */}
        <div className="neSheetField">
          <span className="neSheetFieldLabel">模型</span>
          <ModelPicker
            ariaLabel="任务执行模型"
            title={modelSelectTitle}
            value={modelValue}
            models={effectiveModels}
            defaultOptionLabel={defaultModelOptionLabel}
            resolvedDefaultModelId={defaultModel}
            disabled={disabled}
            onChange={(next) => onModelChange(next)}
          />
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
                <CustomSelect
                  ariaLabel="定时周期"
                  value={sched.mode}
                  options={schedModeOptions}
                  disabled={disabled}
                  onChange={(v) => updateSchedule(makeScheduleDraft(v as ScheduleMode, sched))}
                />

                {sched.mode === 'once' ? (
                  <DatePicker
                    ariaLabel="单次执行时间"
                    value={sched.at ?? null}
                    valueMode="datetime"
                    clearable={false}
                    placeholder="选择执行时间"
                    disabled={disabled}
                    onChange={(at) => {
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
                    <CustomSelect
                      ariaLabel="间隔单位"
                      value={intervalUnit}
                      options={intervalUnitOptions}
                      disabled={disabled}
                      onChange={(v) => {
                        const unit = v as 'min' | 'hour';
                        setIntervalUnit(unit);
                        const everyMin = unit === 'hour' ? intervalDisplay * 60 : intervalDisplay;
                        updateSchedule({ ...sched, everyMin });
                      }}
                    />
                  </div>
                ) : null}

                {(sched.mode === 'daily' || sched.mode === 'weekly' || sched.mode === 'monthly') ? (
                  <TimePicker
                    ariaLabel="触发时间"
                    value={sched.time ?? '09:00'}
                    disabled={disabled}
                    onChange={(time) => updateSchedule({ ...sched, time: time || '09:00' })}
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
                <CustomSelect
                  ariaLabel="定时有效期"
                  value={sched.endAt ? 'until' : 'forever'}
                  options={expiryOptions}
                  disabled={disabled}
                  onChange={(v) => {
                    const endAt = v === 'until' ? defaultScheduleEndAt() : undefined;
                    onScheduleChange({ ...sched, endAt });
                  }}
                />
                {endAtPresence.mounted && displayEndAt ? (
                  <div className="neCollapse" data-open={endAtPresence.state === 'open' ? 'true' : 'false'}>
                    <div>
                      <DatePicker
                        ariaLabel="停用日期"
                        value={displayEndAt}
                        valueMode="end-of-day"
                        clearable={false}
                        disabled={disabled}
                        onChange={(endAt) => {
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
