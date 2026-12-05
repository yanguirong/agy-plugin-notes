export interface LightboxImageItem {
  /** Stable unique identifier per image node instance (e.g. `${pos}:${rawSrc}`). */
  key: string;
  /** Original image `src` attribute (`notes-asset:...`, `data:...`, `http(s)://...`, `blob:...`). */
  rawSrc: string;
  /** Already-resolved URL if available at open time (direct URL or NodeView-cached dataUrl). */
  resolvedUrl?: string;
  alt: string;
  title?: string;
}

export interface LightboxSession {
  images: LightboxImageItem[];
  initialIndex: number;
}

export interface DocNodeLike {
  type: { name: string };
  attrs: Record<string, unknown>;
}

export interface DocLike {
  descendants(callback: (node: DocNodeLike, pos: number) => boolean | void): void;
}

export const LIGHTBOX_MAX_SCALE = 8;
export const LIGHTBOX_MIN_SCALE_FLOOR = 0.02;
export const LIGHTBOX_MIN_SCALE_CAP = 0.1;

/**
 * Exponential wheel zoom constants (Weber-Fechner multiplicative scaling):
 * - Discrete mouse wheel (~100px per notch): exp(0.0014 * 100) ≈ 1.15 (+15% per notch).
 * - Trackpad pinch (`ctrlKey === true`, small continuous deltas ~1-12px): exp(0.008 * d).
 * Per-event impulse caps prevent OS scroll-acceleration spikes from teleporting to min/max.
 */
const WHEEL_LINE_PX = 33;
const WHEEL_PAGE_PX = 400;
const WHEEL_GAIN_MOUSE = 0.0014;
const WHEEL_GAIN_PINCH = 0.008;
const WHEEL_CLAMP_MOUSE_PX = 180;
const WHEEL_CLAMP_PINCH_PX = 60;

export function isDirectImageUrl(src: string): boolean {
  return src.startsWith('data:') || /^https?:\/\//iu.test(src) || src.startsWith('blob:');
}

/**
 * Collects all image nodes from a ProseMirror/Tiptap document in document order
 * and locates the exact clicked instance by `clickedPos`.
 */
export function collectEditorImages(
  doc: DocLike,
  clicked?: { pos?: number; rawSrc?: string; resolvedUrl?: string; alt?: string; title?: string },
): LightboxSession {
  const images: LightboxImageItem[] = [];
  let matchedIndex = -1;

  doc.descendants((node, pos) => {
    if (node.type.name !== 'image') return;
    const rawSrc = String(node.attrs.src ?? '').trim();
    if (!rawSrc) return;
    const alt = String(node.attrs.alt ?? '');
    const title = node.attrs.title ? String(node.attrs.title) : undefined;
    const isClicked = clicked?.pos !== undefined && pos === clicked.pos;
    if (isClicked) matchedIndex = images.length;
    images.push({
      key: `${pos}:${rawSrc}`,
      rawSrc,
      resolvedUrl: isClicked && clicked?.resolvedUrl
        ? clicked.resolvedUrl
        : isDirectImageUrl(rawSrc)
          ? rawSrc
          : undefined,
      alt,
      title,
    });
  });

  if (matchedIndex === -1 && clicked?.rawSrc) {
    const fallbackIdx = images.findIndex((item) => item.rawSrc === clicked.rawSrc);
    if (fallbackIdx >= 0) {
      matchedIndex = fallbackIdx;
      if (clicked.resolvedUrl && !images[fallbackIdx].resolvedUrl) {
        images[fallbackIdx] = { ...images[fallbackIdx], resolvedUrl: clicked.resolvedUrl };
      }
    }
  }

  if (images.length === 0 && (clicked?.resolvedUrl || clicked?.rawSrc)) {
    const rawSrc = clicked.rawSrc || clicked.resolvedUrl || '';
    images.push({
      key: `fallback:${rawSrc}`,
      rawSrc,
      resolvedUrl: clicked.resolvedUrl ?? (isDirectImageUrl(rawSrc) ? rawSrc : undefined),
      alt: clicked.alt ?? '',
      title: clicked.title,
    });
    matchedIndex = 0;
  }

  return {
    images,
    initialIndex: matchedIndex >= 0 ? matchedIndex : 0,
  };
}

/** Returns whether a rotation angle swaps width and height (90° / 270° modulo 360°). */
export function isQuarterTurnSwapped(rotationDeg: number): boolean {
  return Math.abs(Math.round(rotationDeg / 90)) % 2 === 1;
}

/**
 * Computes the unscaled visual bounding box (in native image pixels)
 * after rotating by a multiple of 90°.
 */
export function computeRotatedBox(
  naturalW: number,
  naturalH: number,
  rotationDeg: number,
): { width: number; height: number } {
  if (!Number.isFinite(naturalW) || !Number.isFinite(naturalH) || naturalW <= 0 || naturalH <= 0) {
    return { width: 0, height: 0 };
  }
  return isQuarterTurnSwapped(rotationDeg)
    ? { width: naturalH, height: naturalW }
    : { width: naturalW, height: naturalH };
}

/**
 * Computes the contain scale in native-pixel coordinates (`1` = 100% native 1:1).
 * Never upscales small images beyond `1` on initial fit.
 */
export function computeFitScale(
  boxW: number,
  boxH: number,
  stageW: number,
  stageH: number,
  paddingX = 48,
  paddingY = 128,
): number {
  if (
    !Number.isFinite(boxW) ||
    !Number.isFinite(boxH) ||
    !Number.isFinite(stageW) ||
    !Number.isFinite(stageH) ||
    boxW <= 0 ||
    boxH <= 0 ||
    stageW <= 0 ||
    stageH <= 0
  ) {
    return 1;
  }
  const availW = Math.max(80, stageW - paddingX);
  const availH = Math.max(80, stageH - paddingY);
  const contain = Math.min(availW / boxW, availH / boxH);
  return Math.min(1, Math.max(LIGHTBOX_MIN_SCALE_FLOOR, contain));
}

export function computeScaleBounds(fitScale: number): { minScale: number; maxScale: number } {
  const safeFit = Number.isFinite(fitScale) && fitScale > 0 ? fitScale : 1;
  const minScale = Math.max(LIGHTBOX_MIN_SCALE_FLOOR, Math.min(LIGHTBOX_MIN_SCALE_CAP, safeFit * 0.5));
  return {
    minScale,
    maxScale: LIGHTBOX_MAX_SCALE,
  };
}

/**
 * Computes the next stepped zoom scale for +/- buttons and keyboard shortcuts.
 * Snaps cleanly to `1` (100% native 1:1) when crossing it.
 */
export function stepZoomScale(
  currentScale: number,
  direction: 1 | -1,
  minScale: number,
  maxScale: number,
  factor = 1.25,
): number {
  const safeCur = Number.isFinite(currentScale) && currentScale > 0 ? currentScale : 1;
  const raw = direction > 0 ? safeCur * factor : safeCur / factor;
  const crossedOne =
    (direction > 0 && safeCur < 0.99 && raw > 1.01) ||
    (direction < 0 && safeCur > 1.01 && raw < 0.99);
  const snapped = crossedOne || Math.abs(raw - 1) < 0.04 ? 1 : raw;
  return Math.min(maxScale, Math.max(minScale, Number(snapped.toFixed(4))));
}

/**
 * Determines the double-click target scale:
 * - Near fitScale & fitScale < 95%: zoom to 100% (1:1 native)
 * - Near fitScale & fitScale >= 95%: zoom to 200%
 * - Already zoomed away from fitScale: reset back to fitScale
 */
export function resolveDoubleClickScale(
  currentScale: number,
  fitScale: number,
  maxScale = LIGHTBOX_MAX_SCALE,
): { target: number; isReset: boolean } {
  const tolerance = Math.max(0.03, fitScale * 0.08);
  const nearFit = Math.abs(currentScale - fitScale) <= tolerance;
  if (!nearFit) {
    return { target: fitScale, isReset: true };
  }
  const target = fitScale < 0.95 ? 1 : Math.min(maxScale, 2);
  return { target, isReset: false };
}

export function formatZoomPercent(scale: number): string {
  if (!Number.isFinite(scale) || scale <= 0) return '100%';
  return `${Math.max(1, Math.round(scale * 100))}%`;
}

/** Circular wrap-around navigation index (`0 .. total - 1`). */
export function stepGalleryIndex(current: number, delta: 1 | -1, total: number): number {
  if (total <= 1) return 0;
  return (((current + delta) % total) + total) % total;
}

/** Returns deduplicated neighbor indices (`prev`, `next`) for background asset preloading. */
export function getAdjacentIndices(current: number, total: number): number[] {
  if (total <= 1) return [];
  const prev = stepGalleryIndex(current, -1, total);
  const next = stepGalleryIndex(current, 1, total);
  return prev === next ? [prev] : [prev, next];
}

/** Normalizes `WheelEvent.deltaY` across pixel (0), line (1), and page (2) delta modes. */
export function normalizeWheelDeltaPx(deltaY: number, deltaMode: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
  if (deltaMode === 1) return deltaY * WHEEL_LINE_PX;
  if (deltaMode === 2) return deltaY * WHEEL_PAGE_PX;
  return deltaY;
}

/**
 * Computes the next zoom scale from a wheel/trackpad-pinch impulse using
 * multiplicative exponential scaling (`scale * exp(-k * clampedDeltaPx)`),
 * ensuring scale-invariant visual steps and exact up/down reversibility.
 */
export function computeWheelZoomScale(
  currentScale: number,
  deltaY: number,
  deltaMode: number,
  ctrlKey: boolean,
  minScale: number,
  maxScale: number,
): number {
  const safeCur = Number.isFinite(currentScale) && currentScale > 0 ? currentScale : 1;
  const deltaPx = normalizeWheelDeltaPx(deltaY, deltaMode);
  if (deltaPx === 0) return safeCur;
  const maxImpulse = ctrlKey ? WHEEL_CLAMP_PINCH_PX : WHEEL_CLAMP_MOUSE_PX;
  const gain = ctrlKey ? WHEEL_GAIN_PINCH : WHEEL_GAIN_MOUSE;
  const clampedDelta = Math.max(-maxImpulse, Math.min(maxImpulse, deltaPx));
  const next = safeCur * Math.exp(-gain * clampedDelta);
  return Math.min(maxScale, Math.max(minScale, next));
}

export interface AnchoredZoomParams {
  currentScale: number;
  currentX: number;
  currentY: number;
  targetScale: number;
  /** Pointer X in stage-local coordinates (`clientX - stageRect.left`). */
  anchorX: number;
  /** Pointer Y in stage-local coordinates (`clientY - stageRect.top`). */
  anchorY: number;
  stageW: number;
  stageH: number;
  contentW: number;
  contentH: number;
}

function clampOrCenterAxis(pos: number, scaledSize: number, viewportSize: number): number {
  if (scaledSize <= viewportSize) {
    return (viewportSize - scaledSize) / 2;
  }
  return Math.min(0, Math.max(viewportSize - scaledSize, pos));
}

/**
 * Keeps the content point directly under `(anchorX, anchorY)` stationary across
 * scale changes, then clamps overflowing axes to stage bounds or centers axes
 * smaller than the stage.
 */
export function computeAnchoredZoomTransform(
  p: AnchoredZoomParams,
): { scale: number; x: number; y: number } {
  const ratio = p.targetScale / p.currentScale;
  const rawX = p.anchorX - (p.anchorX - p.currentX) * ratio;
  const rawY = p.anchorY - (p.anchorY - p.currentY) * ratio;
  return {
    scale: p.targetScale,
    x: clampOrCenterAxis(rawX, p.contentW * p.targetScale, p.stageW),
    y: clampOrCenterAxis(rawY, p.contentH * p.targetScale, p.stageH),
  };
}

