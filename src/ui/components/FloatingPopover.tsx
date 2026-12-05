import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { usePresence } from './motion';

interface FloatingEntry {
  id: number;
  handleEscape: () => void;
  close: () => void;
}

let nextFloatingId = 1;
const floatingStack: FloatingEntry[] = [];
const handledEscapeEvents = new WeakSet<KeyboardEvent>();

/**
 * Invokes the topmost open floating picker's Escape handler.
 * Returns `true` if a floating picker consumed the Escape event.
 */
export function closeTopFloatingPicker(event?: KeyboardEvent): boolean {
  if (event && handledEscapeEvents.has(event)) return true;
  const top = floatingStack[floatingStack.length - 1];
  if (!top) return false;
  if (event) handledEscapeEvents.add(event);
  top.handleEscape();
  return true;
}

export function hasOpenFloatingPicker(): boolean {
  return floatingStack.length > 0;
}

/**
 * Registers an open floating surface in the LIFO Escape stack.
 * Handles Escape cleanly whether inside a modal dialog or on the main board.
 */
export function useFloatingEscape(open: boolean, onEscape: () => void, onForceClose?: () => void): void {
  const fnRef = useRef(onEscape);
  fnRef.current = onEscape;
  const closeRef = useRef(onForceClose ?? onEscape);
  closeRef.current = onForceClose ?? onEscape;

  useEffect(() => {
    if (!open) return;
    // Ensure only one floating picker is open at a time (e.g. keyboard or programmatic opens)
    for (const existing of [...floatingStack]) {
      existing.close();
    }

    const entry: FloatingEntry = {
      id: nextFloatingId++,
      handleEscape: () => fnRef.current(),
      close: () => closeRef.current(),
    };
    floatingStack.push(entry);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (handledEscapeEvents.has(e)) return;
      if (floatingStack[floatingStack.length - 1]?.id !== entry.id) return;
      e.preventDefault();
      e.stopPropagation();
      handledEscapeEvents.add(e);
      fnRef.current();
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      const idx = floatingStack.findIndex((it) => it.id === entry.id);
      if (idx >= 0) floatingStack.splice(idx, 1);
    };
  }, [open]);
}

export interface PopoverLayout {
  top: number;
  left: number;
  width?: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

export function computePopoverLayout(
  anchorRect: DOMRect,
  menuWidth: number,
  menuHeight: number,
  opts: {
    align?: 'start' | 'end';
    gap?: number;
    margin?: number;
    matchAnchorWidth?: boolean;
    minWidth?: number;
    maxWidth?: number;
    preferPlacement?: 'bottom' | 'top';
  } = {},
): PopoverLayout {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = opts.gap ?? 5;
  const margin = opts.margin ?? 8;
  const maxW = Math.min(opts.maxWidth ?? vw - margin * 2, vw - margin * 2);

  let width: number | undefined;
  if (opts.matchAnchorWidth) {
    width = Math.min(maxW, Math.max(anchorRect.width, opts.minWidth ?? 0));
  }
  const effectiveW = Math.min(maxW, Math.max(width ?? menuWidth, opts.minWidth ?? 0));

  const spaceBelow = Math.max(0, vh - anchorRect.bottom - gap - margin);
  const spaceAbove = Math.max(0, anchorRect.top - gap - margin);

  const preferTop = opts.preferPlacement === 'top';
  let placement: 'bottom' | 'top' = preferTop ? 'top' : 'bottom';
  if (placement === 'bottom' && menuHeight > spaceBelow && spaceAbove > spaceBelow) {
    placement = 'top';
  } else if (placement === 'top' && menuHeight > spaceAbove && spaceBelow > spaceAbove) {
    placement = 'bottom';
  }

  const availH = placement === 'bottom' ? spaceBelow : spaceAbove;
  const maxHeight = Math.max(120, Math.min(vh - margin * 2, availH));
  const clampedH = Math.min(menuHeight, maxHeight);

  let top = placement === 'bottom' ? anchorRect.bottom + gap : anchorRect.top - gap - clampedH;
  top = Math.max(margin, Math.min(vh - margin - clampedH, top));

  let left = opts.align === 'end' ? anchorRect.right - effectiveW : anchorRect.left;
  if (left + effectiveW > vw - margin) {
    left = vw - margin - effectiveW;
  }
  left = Math.max(margin, left);

  return { top, left, width, maxHeight, placement };
}

export interface FloatingPopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Optional custom Escape handler (e.g. close nested submenu first). Defaults to `onClose`. */
  onEscape?: () => void;
  /** Additional DOM containers considered "inside" (e.g. a portaled submenu). */
  extraInsideRefs?: ReadonlyArray<RefObject<HTMLElement | null>>;
  className?: string;
  align?: 'start' | 'end';
  gap?: number;
  matchAnchorWidth?: boolean;
  minWidth?: number;
  maxWidth?: number;
  preferPlacement?: 'bottom' | 'top';
  role?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  panelRef?: RefObject<HTMLDivElement | null>;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}

export function FloatingPopover({
  open,
  anchorRef,
  onClose,
  onEscape,
  extraInsideRefs,
  className = '',
  align = 'start',
  gap = 5,
  matchAnchorWidth = false,
  minWidth,
  maxWidth,
  preferPlacement = 'bottom',
  role,
  ariaLabel,
  ariaLabelledBy,
  panelRef,
  onKeyDown,
  children,
}: FloatingPopoverProps) {
  const { mounted, state } = usePresence(open, 140);
  const localRef = useRef<HTMLDivElement | null>(null);
  const setRef = (node: HTMLDivElement | null) => {
    localRef.current = node;
    if (panelRef && 'current' in panelRef) {
      (panelRef as { current: HTMLDivElement | null }).current = node;
    }
  };

  const [layout, setLayout] = useState<PopoverLayout>({
    top: -9999,
    left: -9999,
    maxHeight: 320,
    placement: preferPlacement,
  });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const extraRefsRef = useRef(extraInsideRefs);
  extraRefsRef.current = extraInsideRefs;

  useFloatingEscape(open, onEscape ?? onClose, onClose);

  // Outside click / pointerdown dismiss
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (anchorRef.current?.contains(target)) return;
      if (localRef.current?.contains(target)) return;
      if (extraRefsRef.current?.some((r) => r.current?.contains(target))) return;
      onCloseRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open, anchorRef]);

  // Viewport-aware positioning & scroll/resize tracking
  useLayoutEffect(() => {
    if (!mounted) return;
    const update = () => {
      const anchor = anchorRef.current;
      const panel = localRef.current;
      if (!anchor || !panel) return;
      const anchorRect = anchor.getBoundingClientRect();
      if (anchorRect.width === 0 && anchorRect.height === 0) return;
      const next = computePopoverLayout(anchorRect, panel.offsetWidth, panel.offsetHeight, {
        align,
        gap,
        matchAnchorWidth,
        minWidth,
        maxWidth,
        preferPlacement,
      });
      setLayout(next);
    };

    update();
    const raf = requestAnimationFrame(update);
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && localRef.current?.contains(target)) return;
      if (target && extraRefsRef.current?.some((r) => r.current?.contains(target))) return;
      update();
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', onScroll, true);

    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && localRef.current) {
      ro = new ResizeObserver(update);
      ro.observe(localRef.current);
    }

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', onScroll, true);
      ro?.disconnect();
    };
  }, [mounted, open, anchorRef, align, gap, matchAnchorWidth, minWidth, maxWidth, preferPlacement]);

  if (!mounted || typeof document === 'undefined') return null;

  const style: CSSProperties = {
    top: layout.top,
    left: layout.left,
    ...(layout.width !== undefined ? { width: layout.width } : {}),
    ...(minWidth !== undefined ? { minWidth } : {}),
    ...(maxWidth !== undefined ? { maxWidth } : {}),
    ['--fp-max-h' as string]: `${Math.round(layout.maxHeight)}px`,
  };

  return createPortal(
    <div
      ref={setRef}
      className={`fpMenu ${className}`.trim()}
      data-state={state}
      data-placement={layout.placement}
      role={role}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      style={style}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>,
    document.body,
  );
}
