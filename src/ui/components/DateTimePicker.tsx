import { CalendarDays, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FloatingPopover } from './FloatingPopover';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function buildMonthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7; // Monday-first
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - lead + i));
}

function parseTimeStr(raw: string | undefined): { h: number; m: number } {
  const match = /^(\d{1,2}):(\d{2})$/u.exec((raw ?? '').trim());
  if (!match) return { h: 9, m: 0 };
  const h = Math.min(23, Math.max(0, Number(match[1])));
  const m = Math.min(59, Math.max(0, Number(match[2])));
  return { h, m };
}

export interface DatePickerProps {
  /** Timestamp in ms, or null/undefined when unset. */
  value: number | null | undefined;
  /** Called with local midnight (or end-of-day/datetime depending on `valueMode`) or null when cleared. */
  onChange: (nextTs: number | null) => void;
  /**
   * - `start-of-day`: emits local 00:00:00.000 (used for due dates).
   * - `end-of-day`: emits local 23:59:59.999 (used for schedule endAt).
   * - `datetime`: includes integrated HH:MM selector and emits exact timestamp (used for one-shot schedules).
   */
  valueMode?: 'start-of-day' | 'end-of-day' | 'datetime';
  clearable?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  align?: 'start' | 'end';
  /** Optional custom trigger render (e.g. Kanban `DueChip`). */
  renderTrigger?: (args: {
    ref: React.RefObject<HTMLButtonElement>;
    open: boolean;
    toggle: () => void;
  }) => ReactNode;
}

export function DatePicker({
  value,
  onChange,
  valueMode = 'start-of-day',
  clearable = true,
  placeholder = '年 / 月 / 日',
  ariaLabel = '选择日期',
  disabled = false,
  align = 'start',
  renderTrigger,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const withTime = valueMode === 'datetime';

  const selectedDate = useMemo(() => (value ? new Date(value) : null), [value]);
  const [cursor, setCursor] = useState(() => {
    const d = value ? new Date(value) : new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return;
    const base = value ? new Date(value) : new Date();
    setCursor({ y: base.getFullYear(), m: base.getMonth() });
  }, [open, value]);

  const today = useMemo(() => new Date(), [open]);
  const cells = useMemo(() => buildMonthGrid(cursor.y, cursor.m), [cursor.y, cursor.m]);

  const curHour = selectedDate ? selectedDate.getHours() : 9;
  const curMin = selectedDate ? selectedDate.getMinutes() : 0;

  const emitDate = (year: number, month: number, day: number, hour = curHour, min = curMin) => {
    if (valueMode === 'end-of-day') {
      onChange(new Date(year, month, day, 23, 59, 59, 999).getTime());
    } else if (valueMode === 'datetime') {
      onChange(new Date(year, month, day, hour, min, 0, 0).getTime());
    } else {
      onChange(new Date(year, month, day, 0, 0, 0, 0).getTime());
    }
  };

  const formatted = useMemo(() => {
    if (!selectedDate) return '';
    const d = `${selectedDate.getFullYear()}-${pad2(selectedDate.getMonth() + 1)}-${pad2(selectedDate.getDate())}`;
    return withTime ? `${d} ${pad2(selectedDate.getHours())}:${pad2(selectedDate.getMinutes())}` : d;
  }, [selectedDate, withTime]);

  const stepMonth = (delta: number) => {
    const d = new Date(cursor.y, cursor.m + delta, 1);
    setCursor({ y: d.getFullYear(), m: d.getMonth() });
  };

  const toggle = () => {
    if (disabled) return;
    setOpen((o) => !o);
  };

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    }
  };

  return (
    <>
      {renderTrigger ? (
        renderTrigger({ ref: triggerRef, open, toggle })
      ) : (
        <div className="dpTriggerWrap" data-open={open} data-disabled={disabled || undefined}>
          <button
            ref={triggerRef}
            type="button"
            className="csTrigger dpTrigger"
            data-size="sm"
            data-open={open}
            data-placeholder={!formatted || undefined}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={ariaLabel}
            disabled={disabled}
            onClick={toggle}
          >
            <span className="csTriggerLabel dpValueText">{formatted || placeholder}</span>
            <CalendarDays size={13} className="dpIcon" aria-hidden="true" />
          </button>
          {clearable && formatted && !disabled ? (
            <button
              type="button"
              className="dpClearBtn"
              aria-label="清除日期"
              title="清除日期"
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
            >
              <X size={11} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}

      <FloatingPopover
        open={open}
        anchorRef={triggerRef}
        onClose={() => close(false)}
        onEscape={() => close(true)}
        align={align}
        minWidth={252}
        maxWidth={276}
        className="dpPopover"
        role="dialog"
        ariaLabel={ariaLabel}
      >
        <div className="dpHead">
          <button
            type="button"
            className="iconBtn sm"
            aria-label="上个月"
            title="上个月"
            onClick={() => stepMonth(-1)}
          >
            <ChevronLeft size={14} />
          </button>
          <span className="dpMonthLabel">
            {cursor.y} 年 {cursor.m + 1} 月
          </span>
          <button
            type="button"
            className="iconBtn sm"
            aria-label="下个月"
            title="下个月"
            onClick={() => stepMonth(1)}
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="dpWeekdays" aria-hidden="true">
          {WEEKDAYS.map((w) => (
            <span key={w} className="dpWeekday">
              {w}
            </span>
          ))}
        </div>

        <div className="dpGrid" role="grid" aria-label={`${cursor.y} 年 ${cursor.m + 1} 月`}>
          {cells.map((cell) => {
            const outside = cell.getMonth() !== cursor.m;
            const isToday = sameLocalDay(cell, today);
            const isSelected = Boolean(selectedDate && sameLocalDay(cell, selectedDate));
            return (
              <button
                key={cell.getTime()}
                type="button"
                className="dpCell"
                data-outside={outside || undefined}
                data-today={isToday || undefined}
                aria-selected={isSelected}
                aria-label={`${cell.getFullYear()}年${cell.getMonth() + 1}月${cell.getDate()}日`}
                onClick={() => {
                  emitDate(cell.getFullYear(), cell.getMonth(), cell.getDate());
                  if (!withTime) close(true);
                }}
              >
                {cell.getDate()}
              </button>
            );
          })}
        </div>

        {withTime ? (
          <div className="dpTimeRow">
            <span className="dpTimeLabel">
              <Clock size={12} aria-hidden="true" />
              时间
            </span>
            <div className="dpTimeControls">
              <TimeSpinner
                ariaLabel="小时"
                value={curHour}
                max={23}
                onChange={(h) => {
                  const base = selectedDate ?? new Date();
                  emitDate(base.getFullYear(), base.getMonth(), base.getDate(), h, curMin);
                }}
              />
              <span className="dpTimeColon" aria-hidden="true">
                :
              </span>
              <TimeSpinner
                ariaLabel="分钟"
                value={curMin}
                max={59}
                onChange={(m) => {
                  const base = selectedDate ?? new Date();
                  emitDate(base.getFullYear(), base.getMonth(), base.getDate(), curHour, m);
                }}
              />
            </div>
          </div>
        ) : null}

        <div className="dpFoot">
          {clearable ? (
            <button
              type="button"
              className="dpFootBtn"
              disabled={!selectedDate}
              onClick={() => {
                onChange(null);
                close(true);
              }}
            >
              清除
            </button>
          ) : (
            <span />
          )}
          <div className="dpFootRight">
            <button
              type="button"
              className="dpFootBtn is-accent"
              onClick={() => {
                const now = new Date();
                setCursor({ y: now.getFullYear(), m: now.getMonth() });
                emitDate(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
                if (!withTime) close(true);
              }}
            >
              今天
            </button>
            {withTime ? (
              <button type="button" className="dpFootBtn is-primary" onClick={() => close(true)}>
                确定
              </button>
            ) : null}
          </div>
        </div>
      </FloatingPopover>
    </>
  );
}

function TimeSpinner({
  value,
  max,
  ariaLabel,
  onChange,
}: {
  value: number;
  max: number;
  ariaLabel: string;
  onChange: (next: number) => void;
}) {
  return (
    <input
      type="number"
      className="dpTimeInput"
      aria-label={ariaLabel}
      min={0}
      max={max}
      value={pad2(value)}
      onChange={(e) => {
        const raw = Number.parseInt(e.target.value, 10);
        if (!Number.isNaN(raw)) {
          onChange(Math.min(max, Math.max(0, raw)));
        }
      }}
    />
  );
}

export interface TimePickerProps {
  value: string;
  onChange: (next: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
}

export function TimePicker({
  value,
  onChange,
  ariaLabel = '选择时间',
  disabled = false,
}: TimePickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const hourRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const minRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const { h, m } = useMemo(() => parseTimeStr(value), [value]);
  const display = `${pad2(h)}:${pad2(m)}`;

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      hourRefs.current[h]?.scrollIntoView({ block: 'center' });
      minRefs.current[m]?.scrollIntoView({ block: 'center' });
    });
  }, [open, h, m]);

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="csTrigger dpTrigger"
        data-size="sm"
        data-open={open}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)}
      >
        <span className="csTriggerLabel dpValueText">{display}</span>
        <Clock size={13} className="dpIcon" aria-hidden="true" />
      </button>

      <FloatingPopover
        open={open}
        anchorRef={triggerRef}
        onClose={() => close(false)}
        onEscape={() => close(true)}
        minWidth={176}
        maxWidth={210}
        className="tpPopover"
        role="dialog"
        ariaLabel={ariaLabel}
      >
        <div className="tpHead">
          <span>时</span>
          <span>分</span>
        </div>
        <div className="tpCols">
          <div className="tpCol" role="listbox" aria-label="小时">
            {HOURS.map((hour) => {
              const selected = hour === h;
              return (
                <button
                  key={hour}
                  ref={(el) => {
                    hourRefs.current[hour] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="tpCell"
                  onClick={() => onChange(`${pad2(hour)}:${pad2(m)}`)}
                >
                  {pad2(hour)}
                </button>
              );
            })}
          </div>
          <div className="tpCol" role="listbox" aria-label="分钟">
            {MINUTES.map((min) => {
              const selected = min === m;
              return (
                <button
                  key={min}
                  ref={(el) => {
                    minRefs.current[min] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="tpCell"
                  onClick={() => onChange(`${pad2(h)}:${pad2(min)}`)}
                >
                  {pad2(min)}
                </button>
              );
            })}
          </div>
        </div>
        <div className="dpFoot">
          <button
            type="button"
            className="dpFootBtn"
            onClick={() => {
              const now = new Date();
              onChange(`${pad2(now.getHours())}:${pad2(now.getMinutes())}`);
            }}
          >
            此刻
          </button>
          <button type="button" className="dpFootBtn is-primary" onClick={() => close(true)}>
            确定
          </button>
        </div>
      </FloatingPopover>
    </>
  );
}
