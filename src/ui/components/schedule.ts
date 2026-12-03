import type { NoteSchedule } from '../../shared/types';
import { DAY_MS, startOfDay } from './format';

function parseHm(time: string | undefined): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})$/u.exec(time ?? '');
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? [h, min] : null;
}

/** Client mirror of DSH `nextFireAt` (local timezone), used for calendar projection. */
export function nextFireAt(s: NoteSchedule, from: number): number | undefined {
  if (s.mode === 'once') return s.at && s.at > from ? s.at : undefined;
  if (s.mode === 'interval') {
    const step = Math.round(s.everyMin ?? 0) * 60_000;
    if (step <= 0) return undefined;
    const anchor = s.nextAt > 0 ? s.nextAt : from;
    if (anchor > from) return anchor;
    return anchor + (Math.floor((from - anchor) / step) + 1) * step;
  }
  const hm = parseHm(s.time);
  if (!hm) return undefined;
  const base = new Date(startOfDay(from));
  for (let i = 0; i < 400; i += 1) {
    const cursor = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    if (s.mode === 'weekly' && !(s.weekdays ?? []).includes(cursor.getDay())) continue;
    if (s.mode === 'monthly') {
      const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
      if (cursor.getDate() !== Math.min(Math.round(s.monthDay ?? 1), last)) continue;
    }
    const at = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), hm[0], hm[1]).getTime();
    if (at > from) return at;
  }
  return undefined;
}

const HORIZON_MS = 70 * DAY_MS;

/** `nextAt` plus up to 60 future occurrences within 70 days (interval schedules only show `nextAt`). */
export function projectSchedule(s: NoteSchedule, now: number): number[] {
  if (!s.enabled) return [];
  const out: number[] = [];
  const end = Math.min(now + HORIZON_MS, s.endAt && s.endAt > 0 ? s.endAt : Infinity);
  let at = s.nextAt > 0 ? s.nextAt : nextFireAt(s, now);
  if (!at) return out;
  out.push(at);
  if (s.mode === 'once' || s.mode === 'interval') return out;
  while (out.length < 61) {
    const next = nextFireAt(s, at);
    if (!next || next > end) break;
    out.push(next);
    at = next;
  }
  return out;
}
