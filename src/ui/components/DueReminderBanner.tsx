import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DUE_REMINDER_SNOOZE_MS } from '../../shared/constants';
import {
  formatDueReminderItemStatus,
  nextLocalDayAt,
  type DueReminderItem,
} from '../../shared/due-reminder';
import type { NoteRecord } from '../../shared/types';
import { fmtTime } from './format';
import { usePresence } from './motion';

const MAX_VISIBLE_ITEMS = 3;

export interface SnoozePresetOption {
  id: string;
  label: string;
  subLabel: string;
  durationMs: number;
  isDefault?: boolean;
}

export function buildSnoozeOptions(now: number, defaultTime: string): SnoozePresetOption[] {
  const rel: Array<{ id: string; label: string; min: number; isDefault?: boolean }> = [
    { id: '5m', label: '5 分钟后', min: 5 },
    { id: '15m', label: '15 分钟后', min: 15 },
    { id: '30m', label: '30 分钟后', min: 30 },
    { id: '1h', label: '1 小时后', min: 60, isDefault: true },
    { id: '2h', label: '2 小时后', min: 120 },
    { id: '3h', label: '3 小时后', min: 180 },
  ];

  const options: SnoozePresetOption[] = rel.map((r) => {
    const durationMs = r.min * 60_000;
    return {
      id: r.id,
      label: r.label,
      subLabel: fmtTime(now + durationMs),
      durationMs,
      ...(r.isDefault ? { isDefault: true } : {}),
    };
  });

  const tomorrowMs = Math.max(60_000, nextLocalDayAt(now, defaultTime) - now);
  options.push({
    id: 'tomorrow',
    label: '明天',
    subLabel: defaultTime,
    durationMs: tomorrowMs,
  });

  return options;
}

export interface DueReminderBannerProps {
  items: DueReminderItem[];
  defaultReminderTime: string;
  settingsOpen: boolean;
  onOpenNote(note: NoteRecord): void;
  onOpenCalendar(): void;
  onSnooze(noteIds: string[], durationMs: number): void;
  onDismiss(noteIds: string[]): void;
}

export function DueReminderBanner({
  items,
  defaultReminderTime,
  settingsOpen,
  onOpenNote,
  onOpenCalendar,
  onSnooze,
  onDismiss,
}: DueReminderBannerProps) {
  const visible = !settingsOpen && items.length > 0;
  const { mounted, state } = usePresence(visible, 200);
  const lastItemsRef = useRef<DueReminderItem[]>(items);
  if (visible) lastItemsRef.current = items;
  const displayItems = visible ? items : lastItemsRef.current;

  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [menuOpenedAt, setMenuOpenedAt] = useState(() => Date.now());
  const snoozePresence = usePresence(snoozeOpen && visible, 160);
  const closeTimerRef = useRef<number | null>(null);
  const snoozeWrapRef = useRef<HTMLDivElement | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!visible) {
      clearCloseTimer();
      setSnoozeOpen(false);
    }
  }, [visible]);

  useEffect(() => () => clearCloseTimer(), []);

  useEffect(() => {
    if (!snoozeOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSnoozeOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [snoozeOpen]);

  const snoozeOptions = useMemo(
    () => buildSnoozeOptions(menuOpenedAt, defaultReminderTime),
    [menuOpenedAt, defaultReminderTime],
  );

  if (!mounted || displayItems.length === 0) return null;

  const ids = displayItems.map((it) => it.note.id);
  const visibleRows = displayItems.slice(0, MAX_VISIBLE_ITEMS);
  const extraCount = Math.max(0, displayItems.length - visibleRows.length);
  const kicker =
    displayItems.length === 1 ? '到期提醒' : `到期提醒 · ${displayItems.length} 项`;

  const openSnoozeMenu = () => {
    clearCloseTimer();
    if (!snoozeOpen) setMenuOpenedAt(Date.now());
    setSnoozeOpen(true);
  };

  const scheduleCloseSnoozeMenu = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setSnoozeOpen(false);
    }, 160);
  };

  const triggerSnooze = (durationMs: number) => {
    clearCloseTimer();
    setSnoozeOpen(false);
    onSnooze(ids, durationMs);
  };

  return (
    <aside
      className="updateBanner dueReminderBanner"
      data-state={state}
      role="status"
      aria-live="polite"
      aria-label="便签到期提醒"
    >
      <header className="noticeHead">
        <span className="noticeKicker">{kicker}</span>
        <button
          type="button"
          className="noticeCloseBtn"
          aria-label="今日忽略提醒"
          title="今日忽略"
          onClick={() => onDismiss(ids)}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </header>

      <div className="dueNoticeList">
        {visibleRows.map((item) => {
          const name = item.note.title.trim() || '无标题';
          return (
            <button
              key={item.note.id}
              type="button"
              className="dueNoticeRow"
              onClick={() => onOpenNote(item.note)}
            >
              <span className="dueNoticeMain">
                <span className="dueNoticeTitle" title={name}>
                  {name}
                </span>
                <span className="dueNoticeSub">
                  <span
                    className="dueNoticeStatus"
                    data-tone={item.isOverdue ? 'overdue' : 'soon'}
                  >
                    {formatDueReminderItemStatus(item)}
                  </span>
                  <span className="dueNoticeSep" aria-hidden="true">
                    ·
                  </span>
                  <span className="dueNoticeDomain">{item.note.lane ? '看板任务' : '纸卡便签'}</span>
                </span>
              </span>
              <ChevronRight size={14} className="dueNoticeChevron" aria-hidden="true" />
            </button>
          );
        })}
        {extraCount > 0 ? (
          <button type="button" className="dueNoticeMore" onClick={onOpenCalendar}>
            <span>还有 {extraCount} 项，前往日历查看</span>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <footer className="noticeFoot">
        <button
          type="button"
          className="noticeQuietBtn"
          onClick={() => onDismiss(ids)}
        >
          今日忽略
        </button>

        <div
          ref={snoozeWrapRef}
          className="dueSnoozeWrap"
          onMouseEnter={openSnoozeMenu}
          onMouseLeave={scheduleCloseSnoozeMenu}
          onFocus={openSnoozeMenu}
          onBlur={(e) => {
            if (!snoozeWrapRef.current?.contains(e.relatedTarget as Node | null)) {
              scheduleCloseSnoozeMenu();
            }
          }}
        >
          <button
            type="button"
            className="noticeSnoozeBtn"
            aria-haspopup="menu"
            aria-expanded={snoozeOpen}
            title="点击立即推迟 1 小时；悬停选择其他时长"
            onClick={() => triggerSnooze(DUE_REMINDER_SNOOZE_MS)}
          >
            <span>稍后提醒</span>
            <ChevronDown size={12} className="noticeSnoozeCaret" data-open={snoozeOpen || undefined} aria-hidden="true" />
          </button>

          {snoozePresence.mounted ? (
            <div
              className="dueSnoozeMenu"
              data-state={snoozePresence.state}
              role="menu"
              aria-label="选择推迟提醒时间"
              onMouseEnter={openSnoozeMenu}
              onMouseLeave={scheduleCloseSnoozeMenu}
            >
              <div className="dueSnoozeList">
                {snoozeOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    className="dueSnoozeOption"
                    data-default={opt.isDefault || undefined}
                    onClick={() => triggerSnooze(opt.durationMs)}
                  >
                    <span className="dueSnoozeLabel">{opt.label}</span>
                    <span className="dueSnoozeTime">{opt.subLabel}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </footer>
    </aside>
  );
}
