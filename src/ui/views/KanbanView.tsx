import type { NoteRecord, TaskStatus } from '../../shared/types';
import {
  AlarmClock,
  Archive,
  CalendarDays,
  Check,
  Folder,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Rows2,
  Rows3,
  Trash2,
  X,
} from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { NoteThumbnail, PinnedCornerMark } from '../components/NoteBits';
import {
  dueTone,
  fmtCountdown,
  fmtDueChip,
  fmtElapsed,
  fmtFull,
  fmtRelative,
  folderNameOf,
  fromDateInput,
  mdSnippet,
  mdToPlainText,
  toDateInput,
} from '../components/format';
import { useCountBump, useFlipBoard } from '../components/motion';
import { LANES, colorMeta, laneLabel, type LaneMeta } from '../components/tokens';
import { ConfirmDialog } from '../editor/ConfirmDialog';
import type { CardHandlers } from './PaperWallView';

export interface KanbanHandlers extends CardHandlers {
  move(note: NoteRecord, status: TaskStatus): void;
  dispatch(note: NoteRecord): Promise<void>;
  reset(note: NoteRecord): Promise<void>;
  setDue(note: NoteRecord, dueAt: number | null): void;
  toggleSchedule(note: NoteRecord): void;
  createInLane(status: TaskStatus): void;
}

const STALE_MS = 30 * 60_000;
const SOFT_GATED: TaskStatus[] = ['backlog', 'done', 'failed'];
const MOVABLE_LANES: readonly TaskStatus[] = ['backlog', 'todo', 'done', 'failed'];

function DueChip({ note, now, onSet }: { note: NoteRecord; now: number; onSet(v: number | null): void }) {
  const [editing, setEditing] = useState(false);
  const cancelledRef = useRef(false);
  if (editing) {
    return (
      <input
        type="date"
        className="dateInput"
        autoFocus
        defaultValue={toDateInput(note.dueAt)}
        aria-label="截止日期"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            cancelledRef.current = true;
            setEditing(false);
          } else if (e.key === 'Enter') {
            e.stopPropagation();
            (e.target as HTMLInputElement).blur();
          }
        }}
        onBlur={(e) => {
          const cancelled = cancelledRef.current;
          cancelledRef.current = false;
          if (!cancelled) {
            const v = fromDateInput(e.target.value);
            if ((v ?? null) !== (note.dueAt ?? null)) onSet(v);
          }
          setEditing(false);
        }}
      />
    );
  }
  const has = Boolean(note.dueAt);
  const label = has ? `修改截止日期：${toDateInput(note.dueAt)}` : '设置截止日期';
  return (
    <button
      type="button"
      className={has ? 'chip' : 'chip placeholder'}
      data-tone={has ? dueTone(note.dueAt!, now) : undefined}
      title={has ? `截止 ${toDateInput(note.dueAt)}` : '设置截止日期'}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        cancelledRef.current = false;
        setEditing(true);
      }}
    >
      <CalendarDays size={11} aria-hidden="true" />
      <span>{has ? fmtDueChip(note.dueAt!, now) : '截止'}</span>
    </button>
  );
}

const TaskLaneCard = memo(function TaskLaneCard({
  note,
  index,
  now,
  compact,
  h,
  dragging,
  resetting,
  onDragStart,
  onDragEnd,
  onKeyboardMove,
  onRequestReset,
}: {
  note: NoteRecord;
  index: number;
  now: number;
  compact: boolean;
  h: KanbanHandlers;
  dragging: boolean;
  resetting: boolean;
  onDragStart(id: string): void;
  onDragEnd(id: string): void;
  onKeyboardMove(note: NoteRecord, status: TaskStatus): void;
  onRequestReset(note: NoteRecord): void;
}) {
  const [busyAction, setBusyAction] = useState<'dispatch' | 'reset' | null>(null);

  // Cross-lane drops or background updates unmount the source card before HTML5 dragend fires.
  useEffect(() => {
    if (!dragging) return;
    return () => onDragEnd(note.id);
  }, [dragging, note.id, onDragEnd]);
  const meta = colorMeta(note.color);
  const status = note.lane!.status;
  const run = note.lane?.run;
  const running = status === 'running';
  const elapsed = running && run ? now - run.startedAt : 0;
  const settled = status === 'done' || status === 'failed';
  const schedule = note.schedule;
  const snippet = useMemo(() => (compact ? '' : mdSnippet(note.text, 100)), [compact, note.text]);
  const summaryPlain = useMemo(() => (!compact && run?.summary ? mdToPlainText(run.summary) : ''), [compact, run?.summary]);
  const streak = schedule?.failureStreak ?? 0;
  const isResetting = busyAction === 'reset' || resetting;
  const busy = busyAction !== null || resetting;

  const act = async (kind: 'dispatch' | 'reset', fn: () => Promise<void>) => {
    setBusyAction(kind);
    try {
      await fn();
    } catch {
      /* surfaced by board toast */
    } finally {
      setBusyAction(null);
    }
  };

  let scheduleText = '';
  let scheduleTone: string | undefined;
  if (schedule) {
    if (!schedule.enabled) {
      scheduleText = '已暂停';
      scheduleTone = 'muted';
    } else if (SOFT_GATED.includes(status)) {
      scheduleText = '定时待命';
      scheduleTone = 'muted';
    } else {
      scheduleText = schedule.nextAt ? fmtCountdown(schedule.nextAt, now) : '定时';
      scheduleTone = 'on';
    }
  }

  return (
    <div
      className="cardWrap laneCardWrap"
      data-note-id={note.id}
      data-lane={status}
      data-density={compact ? 'compact' : 'full'}
      data-pinned={note.pinned}
      data-dragging={dragging}
      data-busy={busy || undefined}
      style={{ ['--ring' as string]: meta.ring, ['--fold' as string]: '14px', ['--i' as string]: index }}
    >
      <article
        className={`card laneCard${running ? ' laneRunning' : ''}`}
        tabIndex={0}
        draggable={!busy && !note.archived}
        aria-label={note.title || '无标题'}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', note.id);
          e.dataTransfer.effectAllowed = 'move';
          onDragStart(note.id);
        }}
        onDragEnd={() => onDragEnd(note.id)}
        onClick={() => h.open(note)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            if (e.key === ' ') e.preventDefault();
            h.open(note);
            return;
          }
          if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            e.preventDefault();
            if (busy || running || note.archived) return;
            const curIdx = MOVABLE_LANES.indexOf(status);
            if (curIdx < 0) return;
            const targetStatus = MOVABLE_LANES[curIdx + (e.key === 'ArrowLeft' ? -1 : 1)];
            if (targetStatus) onKeyboardMove(note, targetStatus);
          }
        }}
      >
        <h3 className="cardTitle" title={note.title}>
          {note.title || '无标题'}
        </h3>
        {!compact ? <NoteThumbnail text={note.text} /> : null}
        {!compact && snippet ? <p className="snippet">{snippet}</p> : null}
        {running && run ? (
          <div className="runRow">
            <span className="ring" aria-hidden="true" />
            <span>
              {run.by === 'schedule' ? '定时触发 · ' : ''}已执行 {fmtElapsed(elapsed)}
            </span>
            {elapsed > STALE_MS ? (
              <>
                <span className="runSep" aria-hidden="true">
                  ·
                </span>
                <span className="stale">可能已中断</span>
              </>
            ) : null}
          </div>
        ) : !compact && settled && summaryPlain ? (
          <div className="summaryLine" data-ok={run?.ok !== false} title={run?.summary}>
            {run?.ok !== false ? (
              <Check size={11} strokeWidth={2.6} className="summaryIcon" aria-hidden="true" />
            ) : (
              <X size={11} strokeWidth={2.6} className="summaryIcon" aria-hidden="true" />
            )}
            <span>{summaryPlain}</span>
          </div>
        ) : null}
        {!compact ? (
          <div className="chips">
            <DueChip note={note} now={now} onSet={(v) => h.setDue(note, v)} />
            {schedule ? (
              <button
                type="button"
                className="chip"
                data-tone={scheduleTone}
                aria-pressed={schedule.enabled}
                aria-label={`${schedule.enabled ? '暂停定时' : '启用定时'}：${scheduleText}`}
                title={`${schedule.enabled ? '点击暂停定时' : '点击启用定时'}${schedule.nextAt ? ` · 下次 ${fmtFull(schedule.nextAt)}` : ''}${schedule.lastResult ? ` · ${schedule.lastResult}` : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  h.toggleSchedule(note);
                }}
              >
                <AlarmClock size={11} aria-hidden="true" />
                <span>{scheduleText}</span>
              </button>
            ) : null}
            {note.workspace ? (
              <span className="chip" title={note.workspace}>
                <Folder size={11} aria-hidden="true" />
                <span>{folderNameOf(note.workspace)}</span>
              </span>
            ) : !settled ? (
              <span className="chip" data-tone="danger">
                <Folder size={11} aria-hidden="true" />
                <span>未设工作区</span>
              </span>
            ) : null}
            {streak > 0 ? (
              <span className="chip" data-tone="danger" title={schedule?.lastResult}>
                失败 {streak}
              </span>
            ) : null}
          </div>
        ) : null}
        <footer className="laneFoot">
          <time title={fmtFull(note.updatedAt)}>{fmtRelative(note.updatedAt, now)}</time>
          <div className="laneFootEnd" onClick={(e) => e.stopPropagation()}>
            <div className="laneActions">
              <button type="button" className="iconBtn sm" title="编辑" aria-label="编辑" onClick={() => h.open(note)}>
                <Pencil size={12} aria-hidden="true" />
              </button>
              <button type="button" className="iconBtn sm" title="归档" aria-label="归档" onClick={() => h.toggleArchive(note)}>
                <Archive size={12} aria-hidden="true" />
              </button>
              <button type="button" className="iconBtn sm danger" title="删除" aria-label="删除" onClick={() => h.remove(note)}>
                <Trash2 size={12} aria-hidden="true" />
              </button>
            </div>
            {running ? (
              <button
                type="button"
                className="runBtn soft"
                disabled={busy}
                title="重置为待办"
                aria-label="重置为待办"
                onClick={() => {
                  if (elapsed > STALE_MS) {
                    void act('reset', () => h.reset(note));
                  } else {
                    onRequestReset(note);
                  }
                }}
              >
                {isResetting ? (
                  <Loader2 size={11} className="spin" aria-hidden="true" />
                ) : (
                  <RefreshCw size={11} strokeWidth={2.4} aria-hidden="true" />
                )}
                {isResetting ? '重置中…' : '重置'}
              </button>
            ) : settled ? (
              <button
                type="button"
                className="runBtn soft"
                disabled={busy || !note.workspace}
                title={note.workspace ? '重跑' : '先设置工作区'}
                onClick={() => act('dispatch', () => h.dispatch(note))}
              >
                <RefreshCw
                  size={11}
                  strokeWidth={2.4}
                  className={busyAction === 'dispatch' ? 'spin' : undefined}
                  aria-hidden="true"
                />
                {busyAction === 'dispatch' ? '派发中…' : '重跑'}
              </button>
            ) : (
              <button
                type="button"
                className="runBtn restSoft"
                disabled={busy || !note.workspace}
                title={note.workspace ? '执行' : '先设置工作区'}
                onClick={() => act('dispatch', () => h.dispatch(note))}
              >
                {busyAction === 'dispatch' ? (
                  <Loader2 size={10} className="spin" aria-hidden="true" />
                ) : (
                  <Play size={10} strokeWidth={2.6} fill="currentColor" aria-hidden="true" />
                )}
                {busyAction === 'dispatch' ? '派发中…' : '执行'}
              </button>
            )}
          </div>
        </footer>
      </article>
      <PinnedCornerMark size={14} color={meta.ring} pinned={note.pinned} onToggle={() => h.togglePin(note)} />
    </div>
  );
});

function LaneColumn({
  lane,
  index,
  items,
  over,
  compact,
  now,
  minuteNow,
  handlers,
  draggingId,
  resettingId,
  onDragStart,
  onDragEnd,
  onKeyboardMove,
  onRequestReset,
  onSetOver,
  onDrop,
  onToggleCompact,
}: {
  lane: LaneMeta;
  index: number;
  items: NoteRecord[];
  over: boolean;
  compact: boolean;
  now: number;
  minuteNow: number;
  handlers: KanbanHandlers;
  draggingId: string | null;
  resettingId: string | null;
  onDragStart(id: string): void;
  onDragEnd(id: string): void;
  onKeyboardMove(note: NoteRecord, status: TaskStatus): void;
  onRequestReset(note: NoteRecord): void;
  onSetOver(s: TaskStatus | null): void;
  onDrop(e: DragEvent, s: TaskStatus): void;
  onToggleCompact(): void;
}) {
  const countBump = useCountBump(items.length);
  const cardNow = lane.status === 'running' ? now : minuteNow;
  const densityLabel = compact ? '切换完整卡片' : '切换紧凑卡片';
  return (
    <section
      className="lane"
      aria-label={lane.label}
      data-over={over}
      data-density={compact ? 'compact' : 'full'}
      style={{ ['--i' as string]: index, ['--lane-density' as string]: compact ? 'compact' : 'full' }}
      onDragEnter={(e) => {
        if (!draggingId) return;
        e.preventDefault();
        onSetOver(lane.status);
      }}
      onDragOver={(e) => {
        if (!draggingId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!over) onSetOver(lane.status);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onSetOver(null);
      }}
      onDrop={(e) => onDrop(e, lane.status)}
    >
      <header className="laneHead">
        <span className="laneDot" style={{ background: lane.dot }} aria-hidden="true" />
        <h2>{lane.label}</h2>
        <span className={countBump ? 'laneCount is-bump' : 'laneCount'}>{items.length}</span>
        <div className="laneHeadActions">
          <button
            type="button"
            className="iconBtn sm"
            title={densityLabel}
            aria-label={densityLabel}
            aria-pressed={compact}
            onClick={onToggleCompact}
          >
            {compact ? <Rows2 size={14} aria-hidden="true" /> : <Rows3 size={14} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="iconBtn sm"
            title={`在「${lane.label}」列新建任务`}
            aria-label={`在「${lane.label}」列新建任务`}
            onClick={() => handlers.createInLane(lane.status)}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="laneBody">
        {items.length ? (
          items.map((n, i) => (
            <TaskLaneCard
              key={n.id}
              note={n}
              index={i}
              now={cardNow}
              compact={compact}
              h={handlers}
              dragging={draggingId === n.id}
              resetting={resettingId === n.id}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onKeyboardMove={onKeyboardMove}
              onRequestReset={onRequestReset}
            />
          ))
        ) : (
          <div className="laneEmpty">{over ? `松手移入「${lane.label}」` : '暂无事项'}</div>
        )}
      </div>
    </section>
  );
}

export interface KanbanProps {
  notes: NoteRecord[];
  totalTaskCount?: number;
  filtered?: boolean;
  archivedCount: number;
  now: number;
  minuteNow?: number;
  active?: boolean;
  handlers: KanbanHandlers;
  onGoWall(): void;
  onClearFilter?(): void;
}

export function KanbanView({
  notes,
  totalTaskCount = notes.length,
  filtered = false,
  archivedCount,
  now,
  minuteNow = now,
  active = true,
  handlers,
  onGoWall,
  onClearFilter,
}: KanbanProps) {
  const [drag, setDrag] = useState<{ id: string | null; over: TaskStatus | null }>({ id: null, over: null });
  const [compactLanes, setCompactLanes] = useState<Partial<Record<TaskStatus, boolean>>>({});
  const [announcement, setAnnouncement] = useState('');
  const [resetTarget, setResetTarget] = useState<NoteRecord | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const lastResetTargetRef = useRef<NoteRecord | null>(null);
  if (resetTarget) lastResetTargetRef.current = resetTarget;
  const displayResetTarget = resetTarget ?? lastResetTargetRef.current;
  const kanbanRef = useRef<HTMLDivElement | null>(null);
  const lastDroppedRef = useRef<Set<string>>(new Set());
  const pendingFocusRef = useRef<{ id: string; status: TaskStatus } | null>(null);

  useFlipBoard(kanbanRef, [notes, compactLanes], { skipIds: lastDroppedRef.current, crossContainer: true, active });
  useLayoutEffect(() => {
    lastDroppedRef.current.clear();
  });

  useEffect(() => {
    if (!active) {
      setDrag({ id: null, over: null });
      setResetTarget(null);
      pendingFocusRef.current = null;
    }
  }, [active]);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const wraps = kanbanRef.current?.querySelectorAll<HTMLElement>('.laneCardWrap[data-note-id]');
    if (!wraps) return;
    for (const wrap of wraps) {
      if (wrap.dataset.noteId === pending.id && wrap.dataset.lane === pending.status) {
        pendingFocusRef.current = null;
        const card = wrap.querySelector<HTMLElement>('.laneCard');
        card?.focus();
        card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        break;
      }
    }
  }, [notes]);

  const startDrag = useCallback((id: string) => {
    setDrag((cur) => ({ ...cur, id }));
  }, []);

  const endDrag = useCallback((expectedId?: string) => {
    setDrag((cur) => {
      if (expectedId && cur.id !== expectedId) return cur;
      return cur.id === null && cur.over === null ? cur : { id: null, over: null };
    });
  }, []);

  const toggleLaneCompact = useCallback((status: TaskStatus) => {
    setCompactLanes((prev) => ({ ...prev, [status]: !prev[status] }));
  }, []);

  const handleKeyboardMove = useCallback(
    (note: NoteRecord, targetStatus: TaskStatus) => {
      lastDroppedRef.current.add(note.id);
      pendingFocusRef.current = { id: note.id, status: targetStatus };
      setAnnouncement(`已将「${note.title || '无标题'}」移至「${laneLabel(targetStatus)}」`);
      handlers.move(note, targetStatus);
    },
    [handlers],
  );

  const handleRequestReset = useCallback((note: NoteRecord) => {
    setResetTarget(note);
  }, []);

  const handleConfirmReset = useCallback(async () => {
    const target = resetTarget;
    setResetTarget(null);
    if (!target) return;
    setResettingId(target.id);
    try {
      await handlers.reset(target);
    } catch {
      /* surfaced by board toast */
    } finally {
      setResettingId((cur) => (cur === target.id ? null : cur));
    }
  }, [resetTarget, handlers]);

  const onDrop = (e: DragEvent, status: TaskStatus) => {
    e.preventDefault();
    endDrag();
    const id = e.dataTransfer.getData('text/plain');
    const note = notes.find((n) => n.id === id);
    if (note && note.lane?.status !== status) {
      lastDroppedRef.current.add(id);
      handlers.move(note, status);
    }
  };

  return (
    <div className="kanbanWrap">
      {totalTaskCount === 0 && !filtered ? (
        <div className="kanbanEmpty">
          <p className="kanbanEmptyTitle">暂无看板任务</p>
          <div className="emptyActions">
            <button type="button" className="btn primary" onClick={() => handlers.createInLane('todo')}>
              <Plus size={14} aria-hidden="true" />
              新建任务
            </button>
            <button type="button" className="btn" onClick={onGoWall}>
              去纸卡墙转换便签
            </button>
          </div>
        </div>
      ) : (
        <div className="kanban" ref={kanbanRef} data-has-dragging={Boolean(drag.id)}>
          {LANES.map((lane, li) => {
            const items = notes.filter((n) => n.lane?.status === lane.status);
            const compact = Boolean(compactLanes[lane.status]);
            return (
              <LaneColumn
                key={lane.status}
                lane={lane}
                index={li}
                items={items}
                over={drag.over === lane.status}
                compact={compact}
                now={now}
                minuteNow={minuteNow}
                handlers={handlers}
                draggingId={drag.id}
                resettingId={resettingId}
                onDragStart={startDrag}
                onDragEnd={endDrag}
                onKeyboardMove={handleKeyboardMove}
                onRequestReset={handleRequestReset}
                onSetOver={(s) =>
                  setDrag((cur) => {
                    const nextOver = s === null ? (cur.over === lane.status ? null : cur.over) : s;
                    return cur.over === nextOver ? cur : { ...cur, over: nextOver };
                  })
                }
                onDrop={onDrop}
                onToggleCompact={() => toggleLaneCompact(lane.status)}
              />
            );
          })}
        </div>
      )}
      {filtered && notes.length === 0 && totalTaskCount > 0 && onClearFilter ? (
        <div className="archHint">
          当前筛选下暂无任务
          <button type="button" onClick={onClearFilter}>
            清除筛选
          </button>
        </div>
      ) : archivedCount > 0 ? (
        <div className="archHint">
          已归档 {archivedCount} 条
          <button type="button" onClick={onGoWall}>
            去纸卡墙管理
          </button>
        </div>
      ) : null}
      <div className="sr-only" aria-live="polite" role="status">
        {announcement}
      </div>
      {displayResetTarget ? (
        <ConfirmDialog
          open={Boolean(resetTarget)}
          title="重置进行中的任务？"
          description={`将释放看板执行租约并把「${displayResetTarget.title || '无标题'}」移回「待办」（不会中止宿主中已发起的后台会话）。`}
          accent={colorMeta(displayResetTarget.color).ring}
          confirmLabel="确认重置"
          cancelLabel="取消"
          danger
          onConfirm={() => void handleConfirmReset()}
          onCancel={() => setResetTarget(null)}
        />
      ) : null}
    </div>
  );
}
