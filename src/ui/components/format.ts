export const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function diffDays(ts: number, now: number): number {
  return Math.round((startOfDay(ts) - startOfDay(now)) / DAY_MS);
}

export function fmtDueChip(dueAt: number, now: number, hasTime = false): string {
  const d = diffDays(dueAt, now);
  const timeSuffix = hasTime ? ` ${fmtTime(dueAt)}` : '';
  if (d < 0) return `逾期 ${-d} 天`;
  if (d === 0) return `今天${timeSuffix}`;
  if (d === 1) return `明天${timeSuffix}`;
  if (d <= 7) return `${d} 天后${timeSuffix}`;
  const date = new Date(dueAt);
  const md = `${date.getMonth() + 1}-${date.getDate()}`;
  const datePart = date.getFullYear() === new Date(now).getFullYear() ? md : `${date.getFullYear()}-${md}`;
  return `${datePart}${timeSuffix}`;
}

export type DueTone = 'overdue' | 'soon' | 'normal';

export function dueTone(dueAt: number, now: number, hasTime = false): DueTone {
  if (hasTime && now >= dueAt) return 'overdue';
  const d = diffDays(dueAt, now);
  if (d < 0) return 'overdue';
  if (d <= 1) return 'soon';
  return 'normal';
}

export function fmtDueTitle(dueAt: number, hasTime = false): string {
  return hasTime ? fmtFull(dueAt) : fmtDate(dueAt);
}

export function fmtSnoozeTime(snoozedUntil: number, now: number): string {
  const d = diffDays(snoozedUntil, now);
  if (d <= 0) return fmtTime(snoozedUntil);
  if (d === 1) return `明天 ${fmtTime(snoozedUntil)}`;
  const date = new Date(snoozedUntil);
  return `${date.getMonth() + 1}-${date.getDate()} ${fmtTime(snoozedUntil)}`;
}

export function fmtDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtFull(ts: number): string {
  return `${fmtDate(ts)} ${fmtTime(ts)}`;
}

export function fmtRelative(ts: number, now: number): string {
  const diff = now - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < DAY_MS) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const days = -diffDays(ts, now);
  if (days <= 1) return '昨天';
  if (days < 7) return `${days} 天前`;
  return fmtDate(ts);
}

export function fmtCountdown(ts: number, now: number): string {
  const diff = ts - now;
  if (diff <= 0) return '已过期';
  if (diff < 60_000) return '即将';
  if (diff < 3_600_000) return `${Math.ceil(diff / 60_000)} 分钟后`;
  if (diff < DAY_MS) return `${Math.floor(diff / 3_600_000)} 小时后`;
  return `${Math.floor(diff / DAY_MS)} 天后`;
}

export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} 小时 ${rest} 分钟` : `${h} 小时`;
}

/** `<input type="date">` value for a local-midnight timestamp. */
export function toDateInput(ts: number | undefined | null): string {
  return ts ? fmtDate(ts) : '';
}

/** Parses `YYYY-MM-DD` to local midnight epoch ms (DSH `dueAt` convention). */
export function fromDateInput(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}

export function folderNameOf(p: string | undefined | null): string {
  if (!p) return '';
  const parts = p.replace(/[\\/]+$/u, '').split(/[\\/]/u);
  return parts[parts.length - 1] || p;
}

const FENCE = /^\s*(```|~~~)/u;

export function mdToPlainText(md: string): string {
  if (!md) return '';
  return md
    .replace(/<img\b[^>]*>/giu, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, ' ')
    .replace(/\[📎\s*([^\]]*)\]\([^)]*\)/gu, '📎 $1')
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/^\s*(```|~~~).*$/gmu, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gmu, '')
    .replace(/^\s{0,3}>\s?/gmu, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gmu, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gmu, '')
    .replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/gmu, ' ')
    .replace(/\|/gu, ' ')
    .replace(/(\*\*|__|~~|\*|_|`)/gu, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/gu, '$1')
    .replace(/&nbsp;/gu, ' ')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&amp;/gu, '&')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function mdSnippet(md: string, max: number): string {
  const plain = mdToPlainText(md);
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}

export function countTodos(md: string): { done: number; total: number } {
  let inFence = false;
  let done = 0;
  let total = 0;
  for (const line of (md || '').split(/\r?\n/u)) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^\s*(?:\\?[-*+])\s+\\?\[([ xX])\\?\]/u.exec(line);
    if (!m) continue;
    total += 1;
    if (m[1] !== ' ') done += 1;
  }
  return { done, total };
}

export function firstImageSrc(md: string): string | null {
  if (!md) return null;
  const re = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/giu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) {
    const src = (m[1] || m[2] || '').replace(/\\([()])/gu, '$1');
    if (src.startsWith('notes-asset:') || src.startsWith('data:image/')) return src;
  }
  return null;
}

export function matchesQuery(title: string, text: string, q: string): boolean {
  const query = q.trim().toLowerCase();
  if (!query) return true;
  return title.toLowerCase().includes(query) || mdToPlainText(text).toLowerCase().includes(query);
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
export const weekdayLabel = (ts: number) => `周${WEEK[new Date(ts).getDay()]}`;
