import { CalendarDays, ChevronLeft, ChevronRight, Clock, ListFilter, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FloatingPopover } from './FloatingPopover';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const QUICK_TIME_PRESETS: ReadonlyArray<{ label: string; h: number; m: number }> = [
  { label: '09:00', h: 9, m: 0 },
  { label: '14:00', h: 14, m: 0 },
  { label: '18:00', h: 18, m: 0 },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Wraps an integer cyclically inside `[0, max]` (e.g. `23 + 1 -> 0`, `0 - 1 -> 23`). */
export function wrapCycle(value: number, delta: number, max: number): number {
  const mod = max + 1;
  return (((value + delta) % mod) + mod) % mod;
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
  /** Called with local midnight (or end-of-day/datetime depending on `valueMode`/`hasTime`) or null when cleared. */
  onChange: (nextTs: number | null, hasTime?: boolean) => void;
  /**
   * - `start-of-day`: emits local 00:00:00.000 (used for due dates).
   * - `end-of-day`: emits local 23:59:59.999 (used for schedule endAt).
   * - `datetime`: includes integrated HH:MM selector and emits exact timestamp (used for one-shot schedules).
   */
  valueMode?: 'start-of-day' | 'end-of-day' | 'datetime';
  /** Enables an optional HH:MM toggle inside a date picker (used for due dates with optional time). */
  optionalTime?: boolean;
  /** Controlled flag indicating whether `value` currently includes an explicit HH:MM time. */
  hasTime?: boolean;
  /** Default HH:MM used when enabling `optionalTime` on a date-only value. */
  defaultTime?: string;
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
  optionalTime = false,
  hasTime = false,
  defaultTime = '09:00',
  clearable = true,
  placeholder = '年 / 月 / 日',
  ariaLabel = '选择日期',
  disabled = false,
  align = 'start',
  renderTrigger,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const [panelMode, setPanelMode] = useState<'date' | 'time'>('date');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const hourSegRef = useRef<HTMLButtonElement | null>(null);
  const minSegRef = useRef<HTMLButtonElement | null>(null);
  const hourCellRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const minCellRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const withTime = valueMode === 'datetime';
  const showTimeInputs = withTime || (optionalTime && hasTime);

  const selectedDate = useMemo(() => (value ? new Date(value) : null), [value]);
  const [cursor, setCursor] = useState(() => {
    const d = value ? new Date(value) : new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useEffect(() => {
    if (!open) {
      setPanelMode('date');
      return;
    }
    const base = value ? new Date(value) : new Date();
    setCursor({ y: base.getFullYear(), m: base.getMonth() });
  }, [open, value]);

  useEffect(() => {
    if (!showTimeInputs && panelMode === 'time') {
      setPanelMode('date');
    }
  }, [showTimeInputs, panelMode]);

  const today = useMemo(() => new Date(), [open]);
  const cells = useMemo(() => buildMonthGrid(cursor.y, cursor.m), [cursor.y, cursor.m]);

  const fallbackHM = useMemo(() => parseTimeStr(defaultTime), [defaultTime]);
  const curHour = selectedDate && showTimeInputs ? selectedDate.getHours() : fallbackHM.h;
  const curMin = selectedDate && showTimeInputs ? selectedDate.getMinutes() : fallbackHM.m;

  useEffect(() => {
    if (!open || panelMode !== 'time') return;
    requestAnimationFrame(() => {
      hourCellRefs.current[curHour]?.scrollIntoView({ block: 'center' });
      minCellRefs.current[curMin]?.scrollIntoView({ block: 'center' });
    });
  }, [open, panelMode, curHour, curMin]);

  const emitDate = (
    year: number,
    month: number,
    day: number,
    hour = curHour,
    min = curMin,
    explicitTime = showTimeInputs,
  ) => {
    if (valueMode === 'end-of-day') {
      onChange(new Date(year, month, day, 23, 59, 59, 999).getTime(), false);
    } else if (withTime || (optionalTime && explicitTime)) {
      onChange(new Date(year, month, day, hour, min, 0, 0).getTime(), true);
    } else {
      onChange(new Date(year, month, day, 0, 0, 0, 0).getTime(), false);
    }
  };

  const emitTimeOnly = (h: number, m: number) => {
    const base = selectedDate ?? new Date();
    emitDate(base.getFullYear(), base.getMonth(), base.getDate(), h, m, true);
  };

  const formatted = useMemo(() => {
    if (!selectedDate) return '';
    const d = `${selectedDate.getFullYear()}-${pad2(selectedDate.getMonth() + 1)}-${pad2(selectedDate.getDate())}`;
    return showTimeInputs ? `${d} ${pad2(selectedDate.getHours())}:${pad2(selectedDate.getMinutes())}` : d;
  }, [selectedDate, showTimeInputs]);

  const activeDateShort = useMemo(() => {
    const d = selectedDate ?? today;
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  }, [selectedDate, today]);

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
                onChange(null, false);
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
        onEscape={() => {
          if (panelMode === 'time') setPanelMode('date');
          else close(true);
        }}
        align={align}
        minWidth={256}
        maxWidth={276}
        className="dpPopover"
        role="dialog"
        ariaLabel={ariaLabel}
      >
        <div className="dpHead">
          {panelMode === 'time' ? (
            <>
              <button
                type="button"
                className="dpBackDateBtn"
                onClick={() => setPanelMode('date')}
              >
                <ChevronLeft size={14} aria-hidden="true" />
                <span>返回日历</span>
              </button>
              <span className="dpMonthLabel dpHeadSubDate">{activeDateShort}</span>
            </>
          ) : (
            <>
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
            </>
          )}
        </div>

        <div className="dpStage" data-mode={panelMode}>
          {panelMode === 'date' ? (
            <div className="dpDatePane">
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
                        if (!showTimeInputs) close(true);
                      }}
                    >
                      {cell.getDate()}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="dpTimePane">
              <div className="dpQuickRow" role="group" aria-label="快捷时刻">
                {QUICK_TIME_PRESETS.map((preset) => {
                  const active = curHour === preset.h && curMin === preset.m;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className="dpQuickChip"
                      aria-pressed={active}
                      onClick={() => emitTimeOnly(preset.h, preset.m)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="dpQuickChip is-now"
                  onClick={() => {
                    const now = new Date();
                    emitTimeOnly(now.getHours(), now.getMinutes());
                  }}
                >
                  此刻
                </button>
              </div>
              <div className="tpHead">
                <span>时</span>
                <span>分</span>
              </div>
              <div className="tpCols dpInlineTpCols">
                <div className="tpCol" role="listbox" aria-label="小时">
                  {HOURS.map((hour) => (
                    <button
                      key={hour}
                      ref={(el) => {
                        hourCellRefs.current[hour] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={hour === curHour}
                      className="tpCell"
                      onClick={() => emitTimeOnly(hour, curMin)}
                    >
                      {pad2(hour)}
                    </button>
                  ))}
                </div>
                <div className="tpCol" role="listbox" aria-label="分钟">
                  {MINUTES.map((min) => (
                    <button
                      key={min}
                      ref={(el) => {
                        minCellRefs.current[min] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={min === curMin}
                      className="tpCell"
                      onClick={() => emitTimeOnly(curHour, min)}
                    >
                      {pad2(min)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {withTime || optionalTime ? (
          <div className="dpTimeRow">
            {optionalTime ? (
              <label className="dpSwitchLabel">
                <input
                  type="checkbox"
                  role="switch"
                  className="dpMiniSwitchInput"
                  checked={hasTime}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    const base = selectedDate ?? new Date();
                    emitDate(
                      base.getFullYear(),
                      base.getMonth(),
                      base.getDate(),
                      checked ? fallbackHM.h : 0,
                      checked ? fallbackHM.m : 0,
                      checked,
                    );
                    if (!checked) setPanelMode('date');
                  }}
                />
                <span className="dpMiniSwitchTrack" aria-hidden="true" />
                <span>具体时间</span>
              </label>
            ) : (
              <span className="dpTimeLabel">
                <Clock size={12} aria-hidden="true" />
                时间
              </span>
            )}
            <div className="dpTimeRightSlot">
              {showTimeInputs ? (
                <div className="dpTimeCapsule" data-expanded={panelMode === 'time' || undefined}>
                  <CyclicTimeSegment
                    buttonRef={hourSegRef}
                    ariaLabel="小时（支持滚轮、上下键循环和键入数字）"
                    value={curHour}
                    max={23}
                    onChange={(h) => emitTimeOnly(h, curMin)}
                    onAdvance={() => minSegRef.current?.focus()}
                  />
                  <span className="dpTimeColon" aria-hidden="true">
                    :
                  </span>
                  <CyclicTimeSegment
                    buttonRef={minSegRef}
                    ariaLabel="分钟（支持滚轮、上下键循环和键入数字）"
                    value={curMin}
                    max={59}
                    onChange={(m) => emitTimeOnly(curHour, m)}
                    onRetreat={() => hourSegRef.current?.focus()}
                  />
                  <span className="dpCapsuleSep" aria-hidden="true" />
                  <button
                    type="button"
                    className="dpCapsuleListBtn"
                    aria-pressed={panelMode === 'time'}
                    aria-label={panelMode === 'time' ? '返回日历' : '展开时分列表'}
                    title={panelMode === 'time' ? '返回日历' : '切换时分列表与快捷时刻'}
                    onClick={() => setPanelMode((m) => (m === 'time' ? 'date' : 'time'))}
                  >
                    {panelMode === 'time' ? (
                      <CalendarDays size={12} aria-hidden="true" />
                    ) : (
                      <ListFilter size={12} aria-hidden="true" />
                    )}
                  </button>
                </div>
              ) : (
                <span className="dpTimeDefaultHint">默认 {defaultTime} 提醒</span>
              )}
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
                onChange(null, false);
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
                emitDate(
                  now.getFullYear(),
                  now.getMonth(),
                  now.getDate(),
                  showTimeInputs ? now.getHours() : fallbackHM.h,
                  showTimeInputs ? now.getMinutes() : fallbackHM.m,
                  showTimeInputs,
                );
                if (!showTimeInputs) close(true);
              }}
            >
              今天
            </button>
            {showTimeInputs ? (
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

function CyclicTimeSegment({
  buttonRef,
  value,
  max,
  ariaLabel,
  onChange,
  onAdvance,
  onRetreat,
}: {
  buttonRef: React.RefObject<HTMLButtonElement>;
  value: number;
  max: number;
  ariaLabel: string;
  onChange: (next: number) => void;
  onAdvance?: () => void;
  onRetreat?: () => void;
}) {
  const pendingDigitRef = useRef<number | null>(null);
  const clearDigitTimerRef = useRef<number | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const clearPendingDigit = () => {
    pendingDigitRef.current = null;
    if (clearDigitTimerRef.current !== null) {
      window.clearTimeout(clearDigitTimerRef.current);
      clearDigitTimerRef.current = null;
    }
  };

  useEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();
      clearPendingDigit();
      const delta = e.deltaY < 0 ? 1 : -1;
      onChangeRef.current(wrapCycle(valueRef.current, delta, max));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      clearPendingDigit();
    };
  }, [buttonRef, max]);

  return (
    <button
      ref={buttonRef}
      type="button"
      role="spinbutton"
      className="dpTimeSeg"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={pad2(value)}
      title="滚轮 / ↑↓ 循环调节，或直接键入数字"
      onBlur={clearPendingDigit}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          clearPendingDigit();
          onChange(wrapCycle(value, 1, max));
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          clearPendingDigit();
          onChange(wrapCycle(value, -1, max));
          return;
        }
        if (e.key === 'ArrowRight' || e.key === ':') {
          if (onAdvance) {
            e.preventDefault();
            clearPendingDigit();
            onAdvance();
          }
          return;
        }
        if (e.key === 'ArrowLeft') {
          if (onRetreat) {
            e.preventDefault();
            clearPendingDigit();
            onRetreat();
          }
          return;
        }
        if (e.key === 'Backspace') {
          e.preventDefault();
          clearPendingDigit();
          onChange(0);
          return;
        }
        if (/^[0-9]$/u.test(e.key)) {
          e.preventDefault();
          const digit = Number(e.key);
          const first = pendingDigitRef.current;
          if (first !== null) {
            clearPendingDigit();
            const combined = first * 10 + digit;
            onChange(combined <= max ? combined : digit);
            onAdvance?.();
            return;
          }
          onChange(digit);
          if (digit * 10 > max) {
            clearPendingDigit();
            onAdvance?.();
          } else {
            pendingDigitRef.current = digit;
            if (clearDigitTimerRef.current !== null) window.clearTimeout(clearDigitTimerRef.current);
            clearDigitTimerRef.current = window.setTimeout(() => {
              pendingDigitRef.current = null;
              clearDigitTimerRef.current = null;
            }, 900);
          }
        }
      }}
    >
      {pad2(value)}
    </button>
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
