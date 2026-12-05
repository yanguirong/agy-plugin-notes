import type { NoteRecord } from '../../shared/types';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DAY_MS, fmtTime, startOfDay, weekdayLabel } from '../components/format';
import { projectSchedule } from '../components/schedule';

type EventKind = 'due' | 'schedule' | 'run' | 'run-fail';
type CalDir = 'forward' | 'backward' | 'none';

const KIND_ORDER: readonly EventKind[] = ['due', 'schedule', 'run', 'run-fail'];
const KIND_LABEL: Record<EventKind, string> = {
  due: '截止',
  schedule: '定时',
  run: '执行成功',
  'run-fail': '执行失败',
};

interface CalEvent {
  key: string;
  kind: EventKind;
  at: number;
  allDay: boolean;
  label: string;
  note: NoteRecord;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

function buildEvents(notes: NoteRecord[], now: number): Map<number, CalEvent[]> {
  const map = new Map<number, CalEvent[]>();
  const add = (e: CalEvent) => {
    const day = startOfDay(e.at);
    const list = map.get(day);
    if (list) list.push(e);
    else map.set(day, [e]);
  };
  for (const note of notes) {
    if (note.archived) continue;
    if (note.dueAt) {
      add({
        key: `${note.id}:due`,
        kind: 'due',
        at: note.dueAt,
        allDay: !note.dueHasTime,
        label: '截止',
        note,
      });
    }
    if (note.lane && note.schedule) {
      for (const at of projectSchedule(note.schedule, now)) {
        add({ key: `${note.id}:s:${at}`, kind: 'schedule', at, allDay: false, label: '定时', note });
      }
    }
    const seen = new Set<string>();
    const runs = [...(note.lane?.runs ?? []), ...(note.lane?.run ? [note.lane.run] : [])];
    for (const r of runs) {
      if (r.finishedAt === undefined) continue;
      const k = `${r.startedAt}:${r.finishedAt}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const kind: EventKind = r.ok === false ? 'run-fail' : 'run';
      add({ key: `${note.id}:r:${k}`, kind, at: r.startedAt, allDay: false, label: KIND_LABEL[kind], note });
    }
  }
  for (const list of map.values()) list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.at - b.at);
  return map;
}

function monthCells(year: number, month: number): number[] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7; // Monday-first
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - lead + i).getTime());
}

const ymIndex = (y: number, m: number) => y * 12 + m;

export function CalendarView({ notes, now, onOpen }: { notes: NoteRecord[]; now: number; onOpen(note: NoteRecord): void }) {
  const today = startOfDay(now);
  const [cursor, setCursor] = useState(() => {
    const d = new Date(now);
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [calDir, setCalDir] = useState<CalDir>('none');
  const [selected, setSelected] = useState(today);
  const events = useMemo(() => buildEvents(notes, now), [notes, now]);
  const cells = useMemo(() => monthCells(cursor.y, cursor.m), [cursor]);

  const monthStart = new Date(cursor.y, cursor.m, 1).getTime();
  const monthEnd = new Date(cursor.y, cursor.m + 1, 1).getTime();
  const busyDays = cells.filter((d) => d >= monthStart && d < monthEnd && events.has(d)).length;

  const setMonth = (y: number, m: number) => {
    const curYm = ymIndex(cursor.y, cursor.m);
    const nextYm = ymIndex(y, m);
    if (nextYm === curYm) return false;
    setCalDir(nextYm > curYm ? 'forward' : 'backward');
    setCursor({ y, m });
    return true;
  };

  const goMonth = (delta: number) => {
    const d = new Date(cursor.y, cursor.m + delta, 1);
    const y = d.getFullYear();
    const m = d.getMonth();
    setMonth(y, m);
    const start = d.getTime();
    const end = new Date(y, m + 1, 1).getTime();
    let pick = start;
    for (let t = start; t < end; t += DAY_MS) {
      const day = startOfDay(t);
      if (events.has(day)) {
        pick = day;
        break;
      }
    }
    setSelected(pick);
  };

  const goToday = () => {
    const d = new Date(now);
    const y = d.getFullYear();
    const m = d.getMonth();
    if (cursor.y !== y || cursor.m !== m) setMonth(y, m);
    setSelected(today);
  };

  const dayEvents = events.get(selected) ?? [];
  const sel = new Date(selected);

  return (
    <div className="calendar">
      <header className="calHead">
        <h2>
          {cursor.y} 年 {cursor.m + 1} 月
        </h2>
        <span className="sub">{busyDays ? `${busyDays} 天有事项` : ''}</span>
        <div className="calLegend" role="group" aria-label="日历图例">
          {KIND_ORDER.map((k) => (
            <span key={k}>
              <i className="evDot" data-kind={k} aria-hidden="true" />
              {KIND_LABEL[k]}
            </span>
          ))}
        </div>
        <div className="calNav">
          <button type="button" className="iconBtn" title="上个月" aria-label="上个月" onClick={() => goMonth(-1)}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" className="btn sm ghost" onClick={goToday}>
            今天
          </button>
          <button type="button" className="iconBtn" title="下个月" aria-label="下个月" onClick={() => goMonth(1)}>
            <ChevronRight size={16} />
          </button>
        </div>
      </header>
      <div className="calGrid" role="grid" key={`${cursor.y}-${cursor.m}`} data-dir={calDir}>
        {WEEKDAYS.map((w) => (
          <div key={w} className="calWeekday" role="columnheader">
            {w}
          </div>
        ))}
        {cells.map((day) => {
          const list = events.get(day);
          const kinds = list ? KIND_ORDER.filter((k) => list.some((e) => e.kind === k)) : [];
          const summaryParts = list
            ? KIND_ORDER.map((k) => {
                const count = list.filter((e) => e.kind === k).length;
                return count > 0 ? `${count} 项${KIND_LABEL[k]}` : '';
              }).filter(Boolean)
            : [];
          const d = new Date(day);
          return (
            <button
              key={day}
              type="button"
              role="gridcell"
              className="calCell"
              aria-selected={day === selected}
              aria-label={`${d.getMonth() + 1} 月 ${d.getDate()} 日${summaryParts.length ? `，${summaryParts.join('、')}` : ''}`}
              data-outside={d.getMonth() !== cursor.m}
              data-today={day === today}
              onClick={() => {
                setSelected(day);
                if (d.getMonth() !== cursor.m) setMonth(d.getFullYear(), d.getMonth());
              }}
            >
              <span className="calNum">{d.getDate()}</span>
              <span className="calDots">
                {kinds.map((k) => (
                  <i key={k} className="evDot" data-kind={k} aria-hidden="true" />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <section className="dayPanel" aria-label="当日事项">
        <header className="dayHead">
          <h3>
            {sel.getMonth() + 1}-{sel.getDate()} {weekdayLabel(selected)}
          </h3>
          <span>{dayEvents.length} 项</span>
        </header>
        <div className="dayList" key={selected}>
          {dayEvents.length === 0 ? (
            <div className="dayNone">这天没有事项</div>
          ) : (
            dayEvents.map((e, i) => (
              <button key={e.key} type="button" className="dayRow" style={{ ['--i' as string]: i }} onClick={() => onOpen(e.note)}>
                <i className="evDot" data-kind={e.kind} aria-hidden="true" />
                <span className="dayKind" data-kind={e.kind}>
                  {e.label}
                </span>
                <span className="dayTitle">{e.note.title || '无标题'}</span>
                <span className="dayTime">{e.allDay ? '全天' : fmtTime(e.at)}</span>
              </button>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
