import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { FloatingPopover } from './FloatingPopover';

export interface CustomSelectOption {
  value: string;
  label: string;
  title?: string;
  hint?: string;
  dot?: string;
  icon?: ReactNode;
  tone?: 'warn';
  muted?: boolean;
  disabled?: boolean;
  /** Render a hairline divider immediately below this option. */
  dividerAfter?: boolean;
}

export interface CustomSelectProps {
  id?: string;
  value: string;
  options: readonly CustomSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  title?: string;
  placeholder?: string;
  disabled?: boolean;
  error?: boolean;
  tone?: 'warn';
  size?: 'sm' | 'md' | 'compact';
  align?: 'start' | 'end';
  minMenuWidth?: number;
  maxMenuWidth?: number;
  matchTriggerWidth?: boolean;
  leadingIcon?: ReactNode;
  className?: string;
  triggerProps?: Record<string, unknown>;
}

export function CustomSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  title,
  placeholder = '请选择…',
  disabled = false,
  error = false,
  tone,
  size = 'sm',
  align = 'start',
  minMenuWidth,
  maxMenuWidth = 300,
  matchTriggerWidth = true,
  leadingIcon,
  className = '',
  triggerProps,
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();

  const selectedIndex = useMemo(() => options.findIndex((o) => o.value === value), [options, value]);
  const selectedOpt = selectedIndex >= 0 ? options[selectedIndex] : null;
  const isPlaceholder = !selectedOpt || (selectedOpt.value === '' && Boolean(selectedOpt.muted));

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  const firstEnabledIndex = (from = 0, dir: 1 | -1 = 1) => {
    const len = options.length;
    if (len === 0) return -1;
    for (let step = 0; step < len; step += 1) {
      const idx = (from + step * dir + len) % len;
      if (!options[idx].disabled) return idx;
    }
    return -1;
  };

  const openMenu = (focusKeyboard = false) => {
    if (disabled) return;
    const initial =
      selectedIndex >= 0 && !options[selectedIndex]?.disabled ? selectedIndex : firstEnabledIndex(0, 1);
    setActiveIdx(initial);
    setOpen(true);
    if (focusKeyboard && initial >= 0) {
      requestAnimationFrame(() => {
        optionRefs.current[initial]?.focus({ preventScroll: false });
      });
    }
  };

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    }
  };

  useEffect(() => {
    if (!open) return;
    if (selectedIndex >= 0) {
      requestAnimationFrame(() => {
        optionRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
      });
    }
  }, [open, selectedIndex]);

  const moveFocus = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= options.length) return;
    setActiveIdx(nextIdx);
    const el = optionRefs.current[nextIdx];
    el?.focus({ preventScroll: false });
    el?.scrollIntoView({ block: 'nearest' });
  };

  const selectOption = (opt: CustomSelectOption) => {
    if (opt.disabled) return;
    if (opt.value !== value) onChange(opt.value);
    closeMenu(true);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        openMenu(true);
      } else {
        const start = activeIdx >= 0 ? activeIdx : Math.max(0, selectedIndex);
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        moveFocus(firstEnabledIndex((start + dir + options.length) % options.length, dir));
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (open) closeMenu(true);
      else openMenu(true);
    }
  };

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const base = activeIdx >= 0 ? activeIdx : Math.max(0, selectedIndex);
      moveFocus(firstEnabledIndex((base + 1) % options.length, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const base = activeIdx >= 0 ? activeIdx : Math.max(0, selectedIndex);
      moveFocus(firstEnabledIndex((base - 1 + options.length) % options.length, -1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      moveFocus(firstEnabledIndex(0, 1));
    } else if (e.key === 'End') {
      e.preventDefault();
      moveFocus(firstEnabledIndex(options.length - 1, -1));
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <>
      <button
        {...(triggerProps as any)}
        ref={triggerRef}
        id={id}
        type="button"
        className={`csTrigger ${className}`.trim()}
        data-size={size}
        data-open={open}
        data-error={error || undefined}
        data-tone={tone || selectedOpt?.tone || undefined}
        data-placeholder={isPlaceholder || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        title={title ?? selectedOpt?.title ?? selectedOpt?.label}
        disabled={disabled}
        onClick={() => (open ? closeMenu(false) : openMenu(false))}
        onKeyDown={handleTriggerKeyDown}
      >
        {selectedOpt?.dot ? (
          <span className="csDot" style={{ background: selectedOpt.dot }} aria-hidden="true" />
        ) : leadingIcon ? (
          <span className="csLeadIcon" aria-hidden="true">
            {leadingIcon}
          </span>
        ) : selectedOpt?.icon ? (
          <span className="csLeadIcon" aria-hidden="true">
            {selectedOpt.icon}
          </span>
        ) : null}
        <span className="csTriggerLabel">{selectedOpt ? selectedOpt.label : placeholder}</span>
        <ChevronDown size={size === 'compact' ? 11 : 13} className="csChevron" aria-hidden="true" />
      </button>

      <FloatingPopover
        open={open}
        anchorRef={triggerRef}
        onClose={() => closeMenu(false)}
        onEscape={() => closeMenu(true)}
        align={align}
        matchAnchorWidth={matchTriggerWidth}
        minWidth={minMenuWidth}
        maxWidth={maxMenuWidth}
        className="csPopover"
        onKeyDown={handleListKeyDown}
      >
        <div ref={listRef} id={listboxId} role="listbox" aria-label={ariaLabel} className="csList">
          {options.map((opt, idx) => {
            const selected = opt.value === value;
            return (
              <div key={opt.value || `__empty_${idx}`} className="csOptGroup">
                <button
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={opt.disabled}
                  className="csOption"
                  data-muted={opt.muted || undefined}
                  data-tone={opt.tone || undefined}
                  title={opt.title ?? opt.label}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => selectOption(opt)}
                >
                  {opt.dot ? (
                    <span className="csDot" style={{ background: opt.dot }} aria-hidden="true" />
                  ) : opt.icon ? (
                    <span className="csOptIcon" aria-hidden="true">
                      {opt.icon}
                    </span>
                  ) : null}
                  <span className="csOptLabel">{opt.label}</span>
                  {opt.hint ? <span className="csOptHint">{opt.hint}</span> : null}
                  <Check size={13} className="csOptCheck" data-visible={selected} aria-hidden="true" />
                </button>
                {opt.dividerAfter ? <div className="fpSep" role="separator" /> : null}
              </div>
            );
          })}
        </div>
      </FloatingPopover>
    </>
  );
}
