import type { AgyModelOption } from '../../shared/types';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { FloatingPopover } from './FloatingPopover';
import {
  formatSelectedModelParts,
  groupModelOptions,
  type ModelBrand,
  type ModelGroup,
} from './model-groups';
import { usePresence } from './motion';

const GEMINI_SPARKLE_PATH =
  'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z';

const CLAUDE_SUNBURST_PATH =
  'M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z';

const OPENAI_BLOSSOM_PATH =
  'M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z';

export function ModelBrandIcon({ brand, size = 15 }: { brand: ModelBrand; size?: number }) {
  const gradBase = useId();
  const g0 = `${gradBase}-g0`;
  const g1 = `${gradBase}-g1`;
  const g2 = `${gradBase}-g2`;

  if (brand === 'gemini') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className="mpBrandSvg"
        aria-hidden="true"
      >
        <path d={GEMINI_SPARKLE_PATH} fill="#3186FF" />
        <path d={GEMINI_SPARKLE_PATH} fill={`url(#${g0})`} />
        <path d={GEMINI_SPARKLE_PATH} fill={`url(#${g1})`} />
        <path d={GEMINI_SPARKLE_PATH} fill={`url(#${g2})`} />
        <defs>
          <linearGradient id={g0} x1="7" y1="15.5" x2="11" y2="12" gradientUnits="userSpaceOnUse">
            <stop stopColor="#08B962" />
            <stop offset="1" stopColor="#08B962" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={g1} x1="8" y1="5.5" x2="11.5" y2="11" gradientUnits="userSpaceOnUse">
            <stop stopColor="#F94543" />
            <stop offset="1" stopColor="#F94543" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={g2} x1="3.5" y1="13.5" x2="17.5" y2="12" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FABC12" />
            <stop offset="0.46" stopColor="#FABC12" stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>
    );
  }

  if (brand === 'claude') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className="mpBrandSvg"
        aria-hidden="true"
      >
        <path d={CLAUDE_SUNBURST_PATH} fill="#D97757" fillRule="nonzero" />
      </svg>
    );
  }

  if (brand === 'openai') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        fillRule="evenodd"
        className="mpBrandSvg"
        aria-hidden="true"
      >
        <path d={OPENAI_BLOSSOM_PATH} />
      </svg>
    );
  }

  if (brand === 'orchestrator') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className="mpBrandSvg mpBrandMuted"
        aria-hidden="true"
      >
        <path
          d="M12 3.5L20 8L12 12.5L4 8L12 3.5Z"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M4 12.3L12 16.8L20 12.3"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M4 16.6L12 21L20 16.6"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return <Sparkles size={Math.max(12, size - 2)} className="mpBrandSvg mpBrandMuted" aria-hidden="true" />;
}

interface Pt {
  x: number;
  y: number;
}

function pointInTriangle(p: Pt, a: Pt, b: Pt, c: Pt): boolean {
  const sign = (p1: Pt, p2: Pt, p3: Pt) =>
    (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const d1 = sign(p, a, b);
  const d2 = sign(p, b, c);
  const d3 = sign(p, c, a);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

const SUBMENU_MIN_W = 164;
const SUBMENU_GAP = 6;
const VIEWPORT_MARGIN = 8;

export interface ModelPickerProps {
  id?: string;
  value: string;
  models: readonly AgyModelOption[];
  onChange: (modelId: string) => void;
  /** Label shown for the empty `""` default option (e.g. `默认（Gemini 4 Neon (High)）` or `跟随宿主默认`). */
  defaultOptionLabel: string;
  /** Optional resolved default model id (used to show a subtle brand icon when `value === ''`). */
  resolvedDefaultModelId?: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

export function ModelPicker({
  id,
  value,
  models,
  onChange,
  defaultOptionLabel,
  resolvedDefaultModelId,
  ariaLabel = '选择模型',
  title,
  disabled = false,
  size = 'sm',
  className = '',
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);
  const [inlineGroupKey, setInlineGroupKey] = useState<string | null>(null);
  const [subPos, setSubPos] = useState<{ top: number; left: number; side: 'right' | 'left' } | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const mainPanelRef = useRef<HTMLDivElement | null>(null);
  const subPanelRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const defaultBtnRef = useRef<HTMLButtonElement | null>(null);
  const unknownBtnRef = useRef<HTMLButtonElement | null>(null);
  const subOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const pointerHistoryRef = useRef<Pt[]>([]);
  const switchTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const menuId = useId();

  const groups = useMemo(() => groupModelOptions(models), [models]);
  const knownModel = useMemo(
    () => value === '' || groups.some((g) => g.options.some((o) => o.option.id === value)),
    [value, groups],
  );
  const legacyModelLabel = useMemo(() => {
    if (!value || knownModel) return '';
    const hit = models.find((m) => m.id === value);
    return hit ? `${hit.label}（当前不可选）` : `${value}（不在当前目录）`;
  }, [value, knownModel, models]);

  const selectedParts = useMemo(() => formatSelectedModelParts(value, models), [value, models]);
  const defaultParts = useMemo(
    () => formatSelectedModelParts(resolvedDefaultModelId, models),
    [resolvedDefaultModelId, models],
  );

  const activeGroup: ModelGroup | null = useMemo(() => {
    const k = inlineGroupKey ?? activeGroupKey;
    return k ? groups.find((g) => g.key === k && g.hasSubmenu) ?? null : null;
  }, [groups, activeGroupKey, inlineGroupKey]);

  const floatingSubOpen = open && Boolean(activeGroupKey) && !inlineGroupKey && Boolean(activeGroup);
  const subPresence = usePresence(floatingSubOpen, 120);
  const lastSubGroupRef = useRef<ModelGroup | null>(null);
  if (floatingSubOpen && activeGroup) lastSubGroupRef.current = activeGroup;
  const displaySubGroup = floatingSubOpen ? activeGroup : lastSubGroupRef.current;

  const clearTimers = useCallback(() => {
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  useEffect(() => {
    if (disabled && open) {
      clearTimers();
      setOpen(false);
      setActiveGroupKey(null);
      setInlineGroupKey(null);
    }
  }, [disabled, open, clearTimers]);

  const closeAll = useCallback(
    (restoreFocus = false) => {
      clearTimers();
      setOpen(false);
      setActiveGroupKey(null);
      setInlineGroupKey(null);
      if (restoreFocus) {
        requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
      }
    },
    [clearTimers],
  );

  const handleEscape = useCallback(() => {
    if (inlineGroupKey) {
      const k = inlineGroupKey;
      setInlineGroupKey(null);
      requestAnimationFrame(() => rowRefs.current.get(k)?.focus({ preventScroll: true }));
      return;
    }
    if (activeGroupKey) {
      const k = activeGroupKey;
      setActiveGroupKey(null);
      requestAnimationFrame(() => rowRefs.current.get(k)?.focus({ preventScroll: true }));
      return;
    }
    closeAll(true);
  }, [inlineGroupKey, activeGroupKey, closeAll]);

  const canShowFloatingSubmenu = useCallback((): boolean => {
    const panel = mainPanelRef.current;
    if (!panel) return window.innerWidth >= 520;
    const rect = panel.getBoundingClientRect();
    const spaceRight = window.innerWidth - rect.right - SUBMENU_GAP - VIEWPORT_MARGIN;
    const spaceLeft = rect.left - SUBMENU_GAP - VIEWPORT_MARGIN;
    return Math.max(spaceRight, spaceLeft) >= SUBMENU_MIN_W;
  }, []);

  const positionSubmenu = useCallback((groupKey: string) => {
    const panel = mainPanelRef.current;
    const row = rowRefs.current.get(groupKey);
    if (!panel || !row) return;
    const panelRect = panel.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const subEl = subPanelRef.current;
    const subW = Math.max(SUBMENU_MIN_W, subEl?.offsetWidth ?? 176);
    const subH = subEl?.offsetHeight ?? 180;

    const spaceRight = window.innerWidth - panelRect.right - SUBMENU_GAP - VIEWPORT_MARGIN;
    const spaceLeft = panelRect.left - SUBMENU_GAP - VIEWPORT_MARGIN;

    let side: 'right' | 'left' = 'right';
    if (spaceRight < subW && spaceLeft >= spaceRight) {
      side = 'left';
    }

    let left =
      side === 'right' ? panelRect.right + SUBMENU_GAP : panelRect.left - SUBMENU_GAP - subW;
    left = Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - VIEWPORT_MARGIN - subW, left));

    // Align submenu top slightly above the hovered row (matching AGY native layout)
    let top = rowRect.top - 34;
    top = Math.max(VIEWPORT_MARGIN, Math.min(window.innerHeight - VIEWPORT_MARGIN - subH, top));

    setSubPos({ top, left, side });
  }, []);

  useLayoutEffect(() => {
    if (!floatingSubOpen || !activeGroupKey) return;
    positionSubmenu(activeGroupKey);
    const raf = requestAnimationFrame(() => positionSubmenu(activeGroupKey));
    const onResize = () => positionSubmenu(activeGroupKey);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [floatingSubOpen, activeGroupKey, positionSubmenu]);

  const handleSelect = (modelId: string) => {
    if (modelId !== value) onChange(modelId);
    closeAll(true);
  };

  const openGroupSubmenu = (group: ModelGroup, focusFirst = false) => {
    clearTimers();
    if (!group.hasSubmenu) {
      setActiveGroupKey(null);
      return;
    }
    if (!canShowFloatingSubmenu()) {
      setActiveGroupKey(null);
      setInlineGroupKey(group.key);
      if (focusFirst) {
        requestAnimationFrame(() => subOptionRefs.current[0]?.focus({ preventScroll: true }));
      }
      return;
    }
    setInlineGroupKey(null);
    setActiveGroupKey(group.key);
    requestAnimationFrame(() => {
      positionSubmenu(group.key);
      if (focusFirst) {
        const selectedIdx = group.options.findIndex((o) => o.option.id === value);
        const targetIdx = selectedIdx >= 0 ? selectedIdx : 0;
        subOptionRefs.current[targetIdx]?.focus({ preventScroll: true });
      }
    });
  };

  const isAimingAtSubmenu = (nextPt: Pt): boolean => {
    if (!floatingSubOpen || !subPanelRef.current) return false;
    const prev = pointerHistoryRef.current[0];
    if (!prev) return false;
    const subRect = subPanelRef.current.getBoundingClientRect();
    const nearX = subPos?.side === 'left' ? subRect.right : subRect.left;
    const movingToward = subPos?.side === 'left' ? nextPt.x < prev.x : nextPt.x > prev.x;
    if (!movingToward) return false;
    const topCorner: Pt = { x: nearX, y: Math.max(0, subRect.top - 12) };
    const botCorner: Pt = { x: nearX, y: Math.min(window.innerHeight, subRect.bottom + 12) };
    return pointInTriangle(nextPt, prev, topCorner, botCorner);
  };

  const scheduleHoverSwitch = (targetKey: string | null, e: React.MouseEvent) => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (targetKey === activeGroupKey) {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
        switchTimerRef.current = null;
      }
      return;
    }

    const apply = () => {
      switchTimerRef.current = null;
      if (!targetKey) {
        setActiveGroupKey(null);
        return;
      }
      if (!canShowFloatingSubmenu()) return;
      setActiveGroupKey(targetKey);
      requestAnimationFrame(() => positionSubmenu(targetKey));
    };

    const currPt: Pt = { x: e.clientX, y: e.clientY };
    if (isAimingAtSubmenu(currPt)) {
      if (switchTimerRef.current !== null) window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = window.setTimeout(apply, 220);
    } else {
      if (switchTimerRef.current !== null) window.clearTimeout(switchTimerRef.current);
      apply();
    }
  };

  const getPrimaryFocusables = (): HTMLButtonElement[] => {
    const list: HTMLButtonElement[] = [];
    if (defaultBtnRef.current) list.push(defaultBtnRef.current);
    for (const g of groups) {
      const btn = rowRefs.current.get(g.key);
      if (btn) list.push(btn);
    }
    if (unknownBtnRef.current) list.push(unknownBtnRef.current);
    return list;
  };

  const handleMainKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (inlineGroupKey) {
      const items = subOptionRefs.current.filter((el): el is HTMLButtonElement => Boolean(el));
      const cur = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown' && items.length > 0) {
        e.preventDefault();
        items[(cur + 1 + items.length) % items.length]?.focus({ preventScroll: false });
      } else if (e.key === 'ArrowUp' && items.length > 0) {
        e.preventDefault();
        items[(cur - 1 + items.length) % items.length]?.focus({ preventScroll: false });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const k = inlineGroupKey;
        setInlineGroupKey(null);
        requestAnimationFrame(() => rowRefs.current.get(k)?.focus({ preventScroll: true }));
      } else if (e.key === 'Tab') {
        closeAll(false);
      }
      return;
    }

    const items = getPrimaryFocusables();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      items[(cur + 1 + items.length) % items.length]?.focus({ preventScroll: false });
    } else if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault();
      items[(cur - 1 + items.length) % items.length]?.focus({ preventScroll: false });
    } else if (e.key === 'Home' && items.length > 0) {
      e.preventDefault();
      items[0]?.focus({ preventScroll: false });
    } else if (e.key === 'End' && items.length > 0) {
      e.preventDefault();
      items[items.length - 1]?.focus({ preventScroll: false });
    } else if (e.key === 'ArrowRight') {
      const focusedGroup = groups.find((g) => rowRefs.current.get(g.key) === document.activeElement);
      if (focusedGroup?.hasSubmenu) {
        e.preventDefault();
        openGroupSubmenu(focusedGroup, true);
      }
    } else if (e.key === 'Tab') {
      closeAll(false);
    }
  };

  const handleSubKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = subOptionRefs.current.filter((el): el is HTMLButtonElement => Boolean(el));
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      items[(cur + 1 + items.length) % items.length]?.focus({ preventScroll: false });
    } else if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault();
      items[(cur - 1 + items.length) % items.length]?.focus({ preventScroll: false });
    } else if (e.key === 'Home' && items.length > 0) {
      e.preventDefault();
      items[0]?.focus({ preventScroll: false });
    } else if (e.key === 'End' && items.length > 0) {
      e.preventDefault();
      items[items.length - 1]?.focus({ preventScroll: false });
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const k = activeGroupKey;
      setActiveGroupKey(null);
      if (k) requestAnimationFrame(() => rowRefs.current.get(k)?.focus({ preventScroll: true }));
    } else if (e.key === 'Tab') {
      closeAll(false);
    }
  };

  const openPicker = (focusFirst = false) => {
    if (disabled) return;
    clearTimers();
    setInlineGroupKey(null);
    setActiveGroupKey(null);
    setOpen(true);
    if (focusFirst) {
      requestAnimationFrame(() => {
        const selectedGroup = groups.find((g) => g.options.some((o) => o.option.id === value));
        const target = selectedGroup ? rowRefs.current.get(selectedGroup.key) : defaultBtnRef.current;
        target?.focus({ preventScroll: false });
      });
    }
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (open) closeAll(true);
      else openPicker(true);
    }
  };

  const extraInsideRefs = useMemo(() => [subPanelRef], []);

  const subStyle: CSSProperties = subPos
    ? { top: subPos.top, left: subPos.left }
    : { top: -9999, left: -9999 };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`csTrigger mpTrigger ${className}`.trim()}
        data-size={size}
        data-open={open}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        onClick={() => (open ? closeAll(false) : openPicker(false))}
        onKeyDown={handleTriggerKeyDown}
      >
        {selectedParts ? (
          <>
            <span className="mpTriggerIcon" aria-hidden="true">
              <ModelBrandIcon brand={selectedParts.brand} size={14} />
            </span>
            <span className="csTriggerLabel mpTriggerText">
              <span className="mpTriggerFamily">{selectedParts.family}</span>
              {selectedParts.variant ? (
                <span className="mpTriggerVariant">{selectedParts.variant}</span>
              ) : null}
            </span>
          </>
        ) : (
          <>
            {defaultParts ? (
              <span className="mpTriggerIcon" aria-hidden="true">
                <ModelBrandIcon brand={defaultParts.brand} size={14} />
              </span>
            ) : null}
            <span className="csTriggerLabel">{defaultOptionLabel}</span>
          </>
        )}
        <ChevronDown size={13} className="csChevron" aria-hidden="true" />
      </button>

      <FloatingPopover
        open={open}
        anchorRef={triggerRef}
        panelRef={mainPanelRef}
        extraInsideRefs={extraInsideRefs}
        onClose={() => closeAll(false)}
        onEscape={handleEscape}
        minWidth={268}
        maxWidth={340}
        className="mpPopover"
        onKeyDown={handleMainKeyDown}
      >
        <div
          id={menuId}
          role="menu"
          aria-label={ariaLabel}
          className="mpMenuBody"
          onPointerMove={(e) => {
            const hist = pointerHistoryRef.current;
            hist.push({ x: e.clientX, y: e.clientY });
            if (hist.length > 4) hist.shift();
          }}
        >
          {inlineGroupKey && activeGroup ? (
            <div className="mpInlineSub">
              <button
                type="button"
                className="mpBackBtn"
                onClick={() => {
                  const k = inlineGroupKey;
                  setInlineGroupKey(null);
                  requestAnimationFrame(() => rowRefs.current.get(k)?.focus({ preventScroll: true }));
                }}
              >
                <ChevronLeft size={13} aria-hidden="true" />
                <span className="mpBrandSlot" aria-hidden="true">
                  <ModelBrandIcon brand={activeGroup.brand} size={14} />
                </span>
                <span className="mpBackLabel">{activeGroup.family}</span>
              </button>
              <div className="mpSectionHead">
                {activeGroup.variantKind === 'effort' ? '思考强度' : '子模型'}
              </div>
              <div className="mpSubList">
                {activeGroup.options.map((item, idx) => {
                  const selected = item.option.id === value;
                  return (
                    <button
                      key={item.option.id}
                      ref={(el) => {
                        subOptionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className="mpSubItem"
                      onClick={() => handleSelect(item.option.id)}
                    >
                      <span className="mpSubLabel">{item.variantLabel || item.option.label}</span>
                      <Check size={13} className="csOptCheck" data-visible={selected} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
              <div className="mpSectionHead">模型</div>
              <div className="mpList">
                <button
                  ref={defaultBtnRef}
                  type="button"
                  role="menuitemradio"
                  aria-checked={value === ''}
                  className="mpRow mpDefaultRow"
                  onMouseEnter={(e) => scheduleHoverSwitch(null, e)}
                  onClick={() => handleSelect('')}
                >
                  <span className="mpBrandSlot" aria-hidden="true">
                    {defaultParts ? (
                      <ModelBrandIcon brand={defaultParts.brand} size={14} />
                    ) : (
                      <Sparkles size={13} className="mpBrandSvg mpBrandMuted" />
                    )}
                  </span>
                  <span className="mpRowMain">
                    <span className="mpFamily">{defaultOptionLabel}</span>
                  </span>
                  <Check size={13} className="csOptCheck" data-visible={value === ''} aria-hidden="true" />
                </button>

                <div className="fpSep" role="separator" />

                {groups.map((group) => {
                  const selectedItem = group.options.find((it) => it.option.id === value) ?? null;
                  const isGroupSelected = Boolean(selectedItem);
                  const isSubOpen = floatingSubOpen && activeGroupKey === group.key;
                  const hintVariant = selectedItem
                    ? selectedItem.variantLabel
                    : group.hasSubmenu
                      ? group.defaultOption.variantLabel
                      : group.options[0]?.variantLabel ?? '';

                  return (
                    <button
                      key={group.key}
                      ref={(el) => {
                        rowRefs.current.set(group.key, el);
                      }}
                      type="button"
                      role={group.hasSubmenu ? 'menuitem' : 'menuitemradio'}
                      aria-haspopup={group.hasSubmenu ? 'menu' : undefined}
                      aria-expanded={group.hasSubmenu ? isSubOpen : undefined}
                      aria-checked={group.hasSubmenu ? undefined : isGroupSelected}
                      className="mpRow"
                      data-selected={isGroupSelected || undefined}
                      data-subopen={isSubOpen || undefined}
                      onMouseEnter={(e) => scheduleHoverSwitch(group.hasSubmenu ? group.key : null, e)}
                      onClick={() => {
                        if (group.hasSubmenu) {
                          openGroupSubmenu(group, true);
                        } else if (group.options[0]) {
                          handleSelect(group.options[0].option.id);
                        }
                      }}
                    >
                      <span className="mpBrandSlot" aria-hidden="true">
                        <ModelBrandIcon brand={group.brand} size={15} />
                      </span>
                      <span className="mpRowMain">
                        <span className="mpFamily">{group.family}</span>
                        {hintVariant ? (
                          <span className="mpVariantHint" data-active={isGroupSelected || undefined}>
                            {hintVariant}
                          </span>
                        ) : null}
                      </span>
                      {group.hasSubmenu ? (
                        <ChevronRight size={13} className="mpSubChevron" aria-hidden="true" />
                      ) : (
                        <Check
                          size={13}
                          className="csOptCheck"
                          data-visible={isGroupSelected}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}

                {value && !knownModel ? (
                  <>
                    <div className="fpSep" role="separator" />
                    <button
                      ref={unknownBtnRef}
                      type="button"
                      role="menuitemradio"
                      aria-checked={true}
                      className="mpRow"
                      data-selected="true"
                      onMouseEnter={(e) => scheduleHoverSwitch(null, e)}
                      onClick={() => handleSelect(value)}
                    >
                      <span className="mpBrandSlot" aria-hidden="true">
                        <ModelBrandIcon brand="generic" size={14} />
                      </span>
                      <span className="mpRowMain">
                        <span className="mpFamily">{legacyModelLabel}</span>
                      </span>
                      <Check size={13} className="csOptCheck" data-visible={true} aria-hidden="true" />
                    </button>
                  </>
                ) : null}
              </div>
            </>
          )}
        </div>
      </FloatingPopover>

      {subPresence.mounted && displaySubGroup && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={subPanelRef}
              className="fpMenu mpSubPopover"
              data-state={subPresence.state}
              data-side={subPos?.side ?? 'right'}
              role="menu"
              aria-label={`${displaySubGroup.family} ${displaySubGroup.variantKind === 'effort' ? '思考强度' : '子模型'}`}
              style={subStyle}
              onClick={(e) => e.stopPropagation()}
              onMouseEnter={() => clearTimers()}
              onKeyDown={handleSubKeyDown}
            >
              <div className="mpSectionHead">
                {displaySubGroup.variantKind === 'effort' ? '思考强度' : '子模型'}
              </div>
              <div className="mpSubList">
                {displaySubGroup.options.map((item, idx) => {
                  const selected = item.option.id === value;
                  return (
                    <button
                      key={item.option.id}
                      ref={(el) => {
                        subOptionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className="mpSubItem"
                      onClick={() => handleSelect(item.option.id)}
                    >
                      <span className="mpSubLabel">{item.variantLabel || item.option.label}</span>
                      <Check size={13} className="csOptCheck" data-visible={selected} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
