import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/**
 * Keeps a layer mounted while it plays its exit animation.
 * Reduced-motion-aware and interruptible across rapid open/close toggles.
 */
export function usePresence(open: boolean, exitMs = 180): { mounted: boolean; state: 'open' | 'closed' } {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<'open' | 'closed'>(open ? 'open' : 'closed');
  const timerRef = useRef(0);
  const rafRef = useRef(0);

  useEffect(() => {
    window.clearTimeout(timerRef.current);
    cancelAnimationFrame(rafRef.current);

    if (open) {
      setMounted(true);
      rafRef.current = requestAnimationFrame(() => setState('open'));
      return () => cancelAnimationFrame(rafRef.current);
    }

    setState('closed');
    const delay = prefersReducedMotion() ? 0 : exitMs;
    timerRef.current = window.setTimeout(() => setMounted(false), delay);
    return () => window.clearTimeout(timerRef.current);
  }, [open, exitMs]);

  return { mounted, state };
}

/** Pulses `true` for 240ms whenever `value` changes after initial mount. */
export function useCountBump(value: number): boolean {
  const [bump, setBump] = useState(false);
  const prevRef = useRef(value);
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      prevRef.current = value;
      return;
    }
    if (prevRef.current === value) return;
    prevRef.current = value;
    if (prefersReducedMotion()) return;
    setBump(true);
    const t = window.setTimeout(() => setBump(false), 240);
    return () => window.clearTimeout(t);
  }, [value]);

  return bump;
}

/** Ticking clock; pauses entirely when `active` is false. */
export function useNow(intervalMs: number, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs, active]);
  return now;
}

/** Closes a popover on outside pointerdown / Escape. */
export function useDismiss<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return ref;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable]:not([contenteditable="false"])',
].join(', ');

const activeDialogStack: Array<RefObject<HTMLElement | null>> = [];

function isVisibleFocusable(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.closest('[hidden], [inert]')) return false;
  if (el.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisibleFocusable);
}

function isFocusVisible(el: HTMLElement): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
}

/**
 * Traps Tab/Shift+Tab focus within a modal container while open, moves initial
 * focus to `[autofocus]` or the first focusable descendant (preserving focus
 * already placed inside by React `autoFocus`), and restores focus on close/unmount
 * only when the trigger element had keyboard-visible focus (`:focus-visible`).
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, open: boolean): void {
  const savedFocusRef = useRef<HTMLElement | null>(null);
  const savedFocusVisibleRef = useRef(false);
  const capturedRef = useRef(false);
  const focusMovedRef = useRef(false);

  const captureTriggerFocus = () => {
    capturedRef.current = true;
    const active = document.activeElement as HTMLElement | null;
    if (active && (!ref.current || !ref.current.contains(active))) {
      savedFocusRef.current = active;
      savedFocusVisibleRef.current = isFocusVisible(active);
    }
  };

  // Capture trigger element before React commit applies `autoFocus` inside the modal.
  if (open && !capturedRef.current && typeof document !== 'undefined') {
    captureTriggerFocus();
  }

  useEffect(() => {
    if (!open) return;

    if (!capturedRef.current && typeof document !== 'undefined') {
      captureTriggerFocus();
    }

    activeDialogStack.push(ref);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      if (activeDialogStack[activeDialogStack.length - 1] !== ref) return;
      const container = ref.current;
      if (!container) return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        e.preventDefault();
        if (!container.hasAttribute('tabindex')) container.tabIndex = -1;
        container.focus({ preventScroll: true });
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey) {
        if (!active || active === first || active === container || !container.contains(active)) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!active || active === last || active === container || !container.contains(active)) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const idx = activeDialogStack.lastIndexOf(ref);
      if (idx >= 0) activeDialogStack.splice(idx, 1);
      capturedRef.current = false;
      focusMovedRef.current = false;
      const prev = savedFocusRef.current;
      const restoreFocus = savedFocusVisibleRef.current;
      savedFocusRef.current = null;
      savedFocusVisibleRef.current = false;
      if (restoreFocus && prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus({ preventScroll: true });
      } else if (typeof document !== 'undefined') {
        const active = document.activeElement as HTMLElement | null;
        if (active && ref.current?.contains(active) && typeof active.blur === 'function') {
          active.blur();
        }
      }
    };
  }, [open, ref]);

  // Runs after commit so dialogs delayed by `usePresence` receive initial focus once mounted.
  useEffect(() => {
    if (!open || focusMovedRef.current) return;
    const container = ref.current;
    if (!container) return;

    focusMovedRef.current = true;
    const autoEl = container.querySelector<HTMLElement>('[autofocus]');
    if (autoEl && isVisibleFocusable(autoEl)) {
      autoEl.focus({ preventScroll: true });
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    if (active && active !== container && container.contains(active)) {
      return;
    }

    const first = getFocusableElements(container)[0];
    if (first) {
      first.focus({ preventScroll: true });
    } else {
      if (!container.hasAttribute('tabindex')) container.tabIndex = -1;
      container.focus({ preventScroll: true });
    }
  });
}

export interface FlipBoardOptions {
  skipIds?: ReadonlySet<string>;
  durationMs?: number;
  crossContainer?: boolean;
  active?: boolean;
}

interface CardSnapshot {
  rect: DOMRect;
  scrollTop: number;
  scrollLeft: number;
  scrollEl: Element | null;
  lane: string | null;
}

interface GhostEntry {
  anim: Animation;
  ghost: HTMLElement;
  target: HTMLElement;
}

function resolveScrollEl(card: HTMLElement, boundary: HTMLElement): Element {
  return card.closest('.laneBody, .scrollArea') ?? boundary;
}

/**
 * Measures a card's resting viewport rect from layout geometry (`offset*` + scroll offsets)
 * so ancestor/card CSS transforms (e.g. `.viewLayer` tab slide, `cardIn`, `:hover`) never poison FLIP baselines.
 */
function measureLayoutRect(el: HTMLElement): DOMRect {
  let left = 0;
  let top = 0;
  let cur: HTMLElement | null = el;
  while (cur) {
    left += cur.offsetLeft;
    top += cur.offsetTop;
    const parent = cur.offsetParent as HTMLElement | null;
    if (parent) {
      left += parent.clientLeft;
      top += parent.clientTop;
    }
    cur = parent;
  }
  let p = el.parentElement;
  while (p) {
    left -= p.scrollLeft;
    top -= p.scrollTop;
    p = p.parentElement;
  }
  return new DOMRect(left, top, el.offsetWidth, el.offsetHeight);
}

function captureCards(container: HTMLElement): {
  nextMap: Map<string, CardSnapshot>;
  cardEls: Map<string, HTMLElement>;
} {
  const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-note-id]'));
  const nextMap = new Map<string, CardSnapshot>();
  const cardEls = new Map<string, HTMLElement>();
  for (const card of cards) {
    const id = card.dataset.noteId;
    if (!id) continue;
    const scrollEl = resolveScrollEl(card, container);
    nextMap.set(id, {
      rect: measureLayoutRect(card),
      scrollTop: scrollEl.scrollTop,
      scrollLeft: scrollEl.scrollLeft,
      scrollEl,
      lane: card.dataset.lane ?? null,
    });
    cardEls.set(id, card);
  }
  return { nextMap, cardEls };
}

const MAX_CROSS_GHOSTS = 4;

/**
 * Scroll-delta-aware, interruptible WAAPI FLIP animator for `[data-note-id]` cards.
 * Supports same-container reorders and fixed-layer cross-lane ghosts (capped at 4).
 */
export function useFlipBoard(
  containerRef: RefObject<HTMLElement | null>,
  deps: readonly unknown[],
  opts?: FlipBoardOptions,
): void {
  const prevRectsRef = useRef<Map<string, CardSnapshot>>(new Map());
  const activeAnimsRef = useRef<Map<string, Animation>>(new Map());
  const ghostAnimsRef = useRef<Map<string, GhostEntry>>(new Map());
  const initializedRef = useRef(false);
  const rebaselineRef = useRef(false);
  const initRafRef = useRef(0);

  const durationMs = opts?.durationMs ?? 260;
  const crossContainer = Boolean(opts?.crossContainer);
  const active = opts?.active ?? true;
  const skipIds = opts?.skipIds;

  useLayoutEffect(() => {
    cancelAnimationFrame(initRafRef.current);
    const container = containerRef.current;
    if (!container) return;

    if (!active) {
      rebaselineRef.current = true;
      return;
    }

    if (prefersReducedMotion()) {
      initializedRef.current = true;
      rebaselineRef.current = false;
      return;
    }

    // Defer baseline snapshot on initial mount or tab re-entry to avoid forced synchronous reflow.
    if (!initializedRef.current || rebaselineRef.current) {
      initRafRef.current = requestAnimationFrame(() => {
        const cur = containerRef.current;
        if (!cur || !active) return;
        const { nextMap } = captureCards(cur);
        if (nextMap.size > 0) initializedRef.current = true;
        rebaselineRef.current = false;
        prevRectsRef.current = nextMap;
      });
      return () => cancelAnimationFrame(initRafRef.current);
    }

    const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-note-id]'));

    // 1. Capture live visual rects of any mid-flight animations before cancelling them.
    const liveVisualRects = new Map<string, DOMRect>();
    for (const card of cards) {
      const id = card.dataset.noteId;
      if (!id) continue;
      const activeAnim = activeAnimsRef.current.get(id);
      if (activeAnim) {
        liveVisualRects.set(id, card.getBoundingClientRect());
        activeAnim.cancel();
        activeAnimsRef.current.delete(id);
        card.style.willChange = '';
      }
      const ghostEntry = ghostAnimsRef.current.get(id);
      if (ghostEntry) {
        liveVisualRects.set(id, ghostEntry.ghost.getBoundingClientRect());
        ghostEntry.anim.cancel();
        ghostEntry.ghost.remove();
        ghostEntry.target.style.visibility = '';
        ghostAnimsRef.current.delete(id);
      }
    }
    for (const [id, entry] of ghostAnimsRef.current.entries()) {
      if (!cards.some((c) => c.dataset.noteId === id)) {
        entry.anim.cancel();
        entry.ghost.remove();
        entry.target.style.visibility = '';
        ghostAnimsRef.current.delete(id);
      }
    }

    // 2. Measure clean post-layout target rects in one batch (zero getComputedStyle calls).
    const { nextMap, cardEls } = captureCards(container);

    // 3. Compute deltas and launch WAAPI animations.
    const prevMap = prevRectsRef.current;
    const portalRoot = document.getElementById('root') ?? document.body;
    let ghostCount = ghostAnimsRef.current.size;

    for (const [id, next] of nextMap.entries()) {
      if (skipIds?.has(id)) continue;
      const prev = prevMap.get(id);
      if (!prev) continue;
      const card = cardEls.get(id);
      if (!card) continue;

      const liveRect = liveVisualRects.get(id);
      const fromRect = liveRect ?? prev.rect;
      const sameLane = prev.lane === next.lane && prev.scrollEl === next.scrollEl;

      if (sameLane) {
        const scrollDx = liveRect ? 0 : next.scrollLeft - prev.scrollLeft;
        const scrollDy = liveRect ? 0 : next.scrollTop - prev.scrollTop;
        const dx = fromRect.left - next.rect.left - scrollDx;
        const dy = fromRect.top - next.rect.top - scrollDy;
        if (Math.hypot(dx, dy) < 1.5) continue;

        card.style.willChange = 'transform';
        const anim = card.animate(
          [{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
          { duration: durationMs, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', composite: 'replace' },
        );
        activeAnimsRef.current.set(id, anim);
        const cleanup = () => {
          if (activeAnimsRef.current.get(id) === anim) activeAnimsRef.current.delete(id);
          card.style.willChange = '';
        };
        anim.onfinish = cleanup;
        anim.oncancel = cleanup;
      } else if (crossContainer && ghostCount < MAX_CROSS_GHOSTS) {
        const dx = fromRect.left - next.rect.left;
        const dy = fromRect.top - next.rect.top;
        if (Math.hypot(dx, dy) < 1.5 || next.rect.width <= 0 || next.rect.height <= 0) continue;

        const ghost = card.cloneNode(true) as HTMLElement;
        ghost.removeAttribute('data-note-id');
        ghost.removeAttribute('data-enter');
        ghost.style.position = 'fixed';
        ghost.style.left = `${fromRect.left}px`;
        ghost.style.top = `${fromRect.top}px`;
        ghost.style.width = `${fromRect.width}px`;
        ghost.style.height = `${fromRect.height}px`;
        ghost.style.margin = '0';
        ghost.style.zIndex = '45';
        ghost.style.pointerEvents = 'none';
        ghost.style.animation = 'none';
        ghost.style.willChange = 'transform';

        portalRoot.appendChild(ghost);
        card.style.visibility = 'hidden';

        const anim = ghost.animate(
          [{ transform: 'translate3d(0, 0, 0)' }, { transform: `translate3d(${-dx}px, ${-dy}px, 0)` }],
          { duration: durationMs, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
        const entry: GhostEntry = { anim, ghost, target: card };
        ghostAnimsRef.current.set(id, entry);
        ghostCount += 1;

        const cleanup = () => {
          if (ghostAnimsRef.current.get(id) === entry) ghostAnimsRef.current.delete(id);
          ghost.remove();
          card.style.visibility = '';
        };
        anim.onfinish = cleanup;
        anim.oncancel = cleanup;
      }
    }

    prevRectsRef.current = nextMap;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, active]);

  useEffect(() => {
    const active = activeAnimsRef.current;
    const ghosts = ghostAnimsRef.current;
    return () => {
      cancelAnimationFrame(initRafRef.current);
      for (const anim of active.values()) anim.cancel();
      active.clear();
      for (const entry of ghosts.values()) {
        entry.anim.cancel();
        entry.ghost.remove();
        entry.target.style.visibility = '';
      }
      ghosts.clear();
    };
  }, []);
}
