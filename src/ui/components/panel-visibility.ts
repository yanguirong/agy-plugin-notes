export interface PanelVisibilitySignals {
  documentVisible: boolean;
  width: number;
  height: number;
  /** `null` when IntersectionObserver is unavailable; `false` until first callback when supported. */
  ioIntersecting: boolean | null;
  /** Whether Chromium's compositor recently delivered a `requestAnimationFrame` paint tick. */
  rafAlive: boolean;
}

export const MIN_VISIBLE_PANEL_PX = 40;
const RAF_WATCHDOG_MS = 1_200;

/**
 * Pure visibility check for an MCP App iframe inside Electron/Chromium.
 * `document.visibilityState` alone stays `'visible'` for kept-alive `display: none` /
 * off-screen / collapsed iframes. Combining viewport geometry, IntersectionObserver v1
 * (`isIntersecting`, intentionally avoiding IO v2 `trackVisibility` which conservatively
 * returns `false` under Electron host `transform`/`backdrop-filter` layers), and live rAF
 * painting distinguishes truly visible panels from hidden keep-alive iframes.
 */
export function evaluatePanelVisibility(s: PanelVisibilitySignals): boolean {
  if (!s.documentVisible) return false;
  if (!Number.isFinite(s.width) || !Number.isFinite(s.height)) return false;
  if (s.width < MIN_VISIBLE_PANEL_PX || s.height < MIN_VISIBLE_PANEL_PX) return false;
  if (s.ioIntersecting === false) return false;
  if (!s.rafAlive) return false;
  return true;
}

export interface PanelVisibilityMonitor {
  isVisible(): boolean;
  probePaintLiveness(): void;
  subscribe(listener: (visible: boolean) => void): () => void;
  destroy(): void;
}

export function createPanelVisibilityMonitor(): PanelVisibilityMonitor {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      isVisible: () => false,
      probePaintLiveness: () => {},
      subscribe: () => () => {},
      destroy: () => {},
    };
  }

  const hasIO = typeof IntersectionObserver === 'function';
  const listeners = new Set<(visible: boolean) => void>();

  let destroyed = false;
  let ioIntersecting: boolean | null = hasIO ? false : null;
  let rafAlive = typeof window.requestAnimationFrame !== 'function';
  let pendingRafId: number | null = null;
  let rafWatchdogId: number | null = null;

  function readSize(): { width: number; height: number } {
    const root = document.documentElement;
    const rect = root?.getBoundingClientRect?.();
    const w = Math.min(window.innerWidth || 0, rect ? rect.width : window.innerWidth || 0);
    const h = Math.min(window.innerHeight || 0, rect ? rect.height : window.innerHeight || 0);
    return { width: w, height: h };
  }

  function compute(): boolean {
    const { width, height } = readSize();
    return evaluatePanelVisibility({
      documentVisible: document.visibilityState === 'visible',
      width,
      height,
      ioIntersecting,
      rafAlive,
    });
  }

  let lastVisible = compute();

  function emitIfChanged() {
    if (destroyed) return;
    const next = compute();
    if (next === lastVisible) return;
    lastVisible = next;
    listeners.forEach((fn) => fn(next));
  }

  function clearWatchdog() {
    if (rafWatchdogId !== null) {
      window.clearTimeout(rafWatchdogId);
      rafWatchdogId = null;
    }
  }

  function scheduleRafProbe(withWatchdog: boolean) {
    if (destroyed || typeof window.requestAnimationFrame !== 'function') return;
    if (pendingRafId === null) {
      pendingRafId = window.requestAnimationFrame(() => {
        pendingRafId = null;
        clearWatchdog();
        if (destroyed) return;
        rafAlive = true;
        emitIfChanged();
      });
    }
    if (withWatchdog && rafWatchdogId === null) {
      rafWatchdogId = window.setTimeout(() => {
        rafWatchdogId = null;
        if (destroyed) return;
        if (pendingRafId !== null) {
          // Chromium paused rAF (hidden/occluded frame): mark not visible and keep the single
          // rAF armed (zero CPU while hidden) so the exact frame it paints again wakes us up.
          rafAlive = false;
          emitIfChanged();
        }
      }, RAF_WATCHDOG_MS);
    }
  }

  let io: IntersectionObserver | null = null;
  const attachIntersectionObserver = () => {
    if (destroyed || !hasIO || io) return;
    const target = document.body ?? document.documentElement;
    if (!target) return;
    const onEntry: IntersectionObserverCallback = (entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      ioIntersecting = entry.isIntersecting;
      if (ioIntersecting && !rafAlive) {
        scheduleRafProbe(false);
      }
      emitIfChanged();
    };
    io = new IntersectionObserver(onEntry, { root: null, threshold: 0.05 });
    io.observe(target);
  };

  if (document.body) {
    attachIntersectionObserver();
  } else {
    document.addEventListener('DOMContentLoaded', attachIntersectionObserver, { once: true });
  }

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function' && document.documentElement) {
    ro = new ResizeObserver(() => {
      if (!rafAlive && document.visibilityState === 'visible') {
        scheduleRafProbe(false);
      }
      emitIfChanged();
    });
    ro.observe(document.documentElement);
  }

  const onVisibilityOrResize = () => {
    if (document.visibilityState === 'visible') {
      scheduleRafProbe(true);
    } else {
      rafAlive = false;
      clearWatchdog();
    }
    emitIfChanged();
  };

  document.addEventListener('visibilitychange', onVisibilityOrResize);
  window.addEventListener('resize', onVisibilityOrResize);
  window.addEventListener('focus', onVisibilityOrResize);

  // Initial paint probe on mount
  if (document.visibilityState === 'visible') {
    scheduleRafProbe(true);
  }

  return {
    isVisible() {
      return compute();
    },

    probePaintLiveness() {
      if (destroyed) return;
      if (document.visibilityState !== 'visible') {
        rafAlive = false;
        emitIfChanged();
        return;
      }
      scheduleRafProbe(true);
      emitIfChanged();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      listeners.clear();
      clearWatchdog();
      if (pendingRafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
      }
      io?.disconnect();
      io = null;
      ro?.disconnect();
      ro = null;
      document.removeEventListener('DOMContentLoaded', attachIntersectionObserver);
      document.removeEventListener('visibilitychange', onVisibilityOrResize);
      window.removeEventListener('resize', onVisibilityOrResize);
      window.removeEventListener('focus', onVisibilityOrResize);
    },
  };
}
