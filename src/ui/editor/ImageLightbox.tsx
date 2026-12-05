import {
  ChevronLeft,
  ChevronRight,
  ImageOff,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchContentRef,
} from 'react-zoom-pan-pinch';
import 'react-zoom-pan-pinch/dist/styles.css';
import { prefersReducedMotion, useDialogFocus, usePresence } from '../components/motion';
import {
  computeAnchoredZoomTransform,
  computeFitScale,
  computeRotatedBox,
  computeScaleBounds,
  computeWheelZoomScale,
  formatZoomPercent,
  getAdjacentIndices,
  isDirectImageUrl,
  resolveDoubleClickScale,
  stepGalleryIndex,
  stepZoomScale,
  type LightboxSession,
} from './lightbox-utils';

export interface ImageLightboxProps {
  session: LightboxSession | null;
  getAsset: (ref: string) => Promise<{ dataUrl: string; mimeType: string; size: number } | null>;
  onClose: () => void;
}

const CLICK_DRAG_THRESHOLD_PX = 5;

export function ImageLightbox({ session, getAsset, onClose }: ImageLightboxProps) {
  const open = Boolean(session && session.images.length > 0);
  const lastSessionRef = useRef<LightboxSession | null>(null);
  if (session && session.images.length > 0) {
    lastSessionRef.current = session;
  }
  const activeSession = session ?? lastSessionRef.current;

  const presence = usePresence(open, 180);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const transformRef = useRef<ReactZoomPanPinchContentRef | null>(null);
  const getAssetRef = useRef(getAsset);
  getAssetRef.current = getAsset;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useDialogFocus(overlayRef, open);

  const [index, setIndex] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [scale, setScale] = useState(1);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 800,
    height: typeof window !== 'undefined' ? window.innerHeight : 600,
  }));
  const [resolvedMap, setResolvedMap] = useState<Record<string, string>>({});
  const [failedMap, setFailedMap] = useState<Record<string, boolean>>({});
  const [retryTick, setRetryTick] = useState(0);
  const [panning, setPanning] = useState(false);

  const hasManualTransformRef = useRef(false);
  const pointerDownRef = useRef<{ x: number; y: number; onBackdrop: boolean } | null>(null);
  const prevRotationRef = useRef(0);

  // Reset gallery index & view state whenever a new lightbox session opens.
  useEffect(() => {
    if (!session || session.images.length === 0) return;
    const clampedIdx = Math.min(session.images.length - 1, Math.max(0, session.initialIndex));
    setIndex(clampedIdx);
    setRotation(0);
    prevRotationRef.current = 0;
    setNaturalSize(null);
    setPanning(false);
    hasManualTransformRef.current = false;
    setFailedMap({});
    const seeded: Record<string, string> = {};
    for (const img of session.images) {
      if (img.resolvedUrl) seeded[img.rawSrc] = img.resolvedUrl;
    }
    setResolvedMap(seeded);
  }, [session]);

  const images = activeSession?.images ?? [];
  const safeIndex = images.length > 0 ? Math.min(images.length - 1, Math.max(0, index)) : 0;
  const currentItem = images[safeIndex] ?? null;
  const hasMultiple = images.length > 1;

  const effectiveUrl = useMemo(() => {
    if (!currentItem) return null;
    if (currentItem.resolvedUrl) return currentItem.resolvedUrl;
    if (resolvedMap[currentItem.rawSrc]) return resolvedMap[currentItem.rawSrc];
    if (isDirectImageUrl(currentItem.rawSrc)) return currentItem.rawSrc;
    return null;
  }, [currentItem, resolvedMap]);

  const isFailed = Boolean(currentItem && failedMap[currentItem.rawSrc]);

  // Measure viewport stage continuously (handles Antigravity side-pane resize).
  useLayoutEffect(() => {
    if (!presence.mounted) return;
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize((prev) =>
          Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [presence.mounted]);

  // Resolve current `notes-asset:` image on demand.
  useEffect(() => {
    if (!open || !currentItem || effectiveUrl) return;
    const rawSrc = currentItem.rawSrc;
    let alive = true;
    setFailedMap((prev) => (prev[rawSrc] ? { ...prev, [rawSrc]: false } : prev));
    void getAssetRef
      .current(rawSrc)
      .then((asset) => {
        if (!alive) return;
        if (asset?.dataUrl) {
          setResolvedMap((prev) => ({ ...prev, [rawSrc]: asset.dataUrl }));
        } else {
          setFailedMap((prev) => ({ ...prev, [rawSrc]: true }));
        }
      })
      .catch(() => {
        if (!alive) return;
        setFailedMap((prev) => ({ ...prev, [rawSrc]: true }));
      });
    return () => {
      alive = false;
    };
  }, [open, currentItem, effectiveUrl, retryTick]);

  // Background-preload immediate neighbors once the active image is ready.
  useEffect(() => {
    if (!open || !effectiveUrl || images.length <= 1) return;
    let alive = true;
    const neighborIndices = getAdjacentIndices(safeIndex, images.length);
    for (const ni of neighborIndices) {
      const item = images[ni];
      if (!item || item.resolvedUrl || resolvedMap[item.rawSrc] || isDirectImageUrl(item.rawSrc)) continue;
      const rawSrc = item.rawSrc;
      void getAssetRef
        .current(rawSrc)
        .then((asset) => {
          if (!alive || !asset?.dataUrl) return;
          setResolvedMap((prev) => (prev[rawSrc] ? prev : { ...prev, [rawSrc]: asset.dataUrl }));
        })
        .catch(() => {
          /* neighbor preload errors are retried when navigated to */
        });
    }
    return () => {
      alive = false;
    };
  }, [open, effectiveUrl, safeIndex, images, resolvedMap]);

  // Reset image measurement & rotation when switching slides.
  const goToIndex = useCallback(
    (nextIdx: number) => {
      if (images.length <= 1 || nextIdx === safeIndex) return;
      setIndex(nextIdx);
      setRotation(0);
      prevRotationRef.current = 0;
      setNaturalSize(null);
      setPanning(false);
      hasManualTransformRef.current = false;
    },
    [images.length, safeIndex],
  );

  const goPrev = useCallback(() => {
    goToIndex(stepGalleryIndex(safeIndex, -1, images.length));
  }, [goToIndex, safeIndex, images.length]);

  const goNext = useCallback(() => {
    goToIndex(stepGalleryIndex(safeIndex, 1, images.length));
  }, [goToIndex, safeIndex, images.length]);

  const compactViewport = stageSize.width < 520;
  const padX = compactViewport ? 24 : hasMultiple ? 124 : 56;
  const padY = compactViewport ? 124 : 136;

  const rotatedBox = useMemo(
    () =>
      naturalSize
        ? computeRotatedBox(naturalSize.width, naturalSize.height, rotation)
        : { width: 0, height: 0 },
    [naturalSize, rotation],
  );

  const fitScale = useMemo(
    () =>
      computeFitScale(
        rotatedBox.width,
        rotatedBox.height,
        stageSize.width,
        stageSize.height,
        padX,
        padY,
      ),
    [rotatedBox.width, rotatedBox.height, stageSize.width, stageSize.height, padX, padY],
  );

  const { minScale, maxScale } = useMemo(() => computeScaleBounds(fitScale), [fitScale]);

  const animDuration = () => (prefersReducedMotion() ? 0 : 180);

  // Keep fitted view synced on viewport resize when the user has not manually zoomed/panned.
  useEffect(() => {
    if (!naturalSize) return;
    if (prevRotationRef.current !== rotation) {
      prevRotationRef.current = rotation;
      hasManualTransformRef.current = false;
      setScale(fitScale);
      return;
    }
    if (!hasManualTransformRef.current) {
      setScale(fitScale);
      transformRef.current?.centerView(fitScale, 0);
    }
  }, [naturalSize, rotation, fitScale]);

  const applyAnchoredScale = useCallback(
    (targetScale: number, anchorX: number, anchorY: number, durationMs: number) => {
      const ref = transformRef.current;
      if (!ref || rotatedBox.width <= 0 || rotatedBox.height <= 0) return;
      const inst = ref.instance;
      if (durationMs === 0 && inst.animationFrame !== null) {
        cancelAnimationFrame(inst.animationFrame);
        inst.animationFrame = null;
        inst.animation = null;
        inst.isAnimating = false;
      }
      const { scale: curScale, positionX: curX, positionY: curY } = inst.state;
      const next = computeAnchoredZoomTransform({
        currentScale: curScale,
        currentX: curX,
        currentY: curY,
        targetScale,
        anchorX,
        anchorY,
        stageW: stageSize.width,
        stageH: stageSize.height,
        contentW: rotatedBox.width,
        contentH: rotatedBox.height,
      });
      hasManualTransformRef.current = true;
      void ref.setTransform(next.x, next.y, next.scale, durationMs, 'easeOut');
    },
    [rotatedBox.width, rotatedBox.height, stageSize.width, stageSize.height],
  );

  // Multiplicative (exponential) wheel & trackpad-pinch zoom anchored at the cursor.
  useEffect(() => {
    if (!open || !naturalSize) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const onWheel = (e: WheelEvent) => {
      const ref = transformRef.current;
      if (!ref) return;
      e.preventDefault();
      e.stopPropagation();
      const curScale = ref.instance.state.scale;
      const nextScale = computeWheelZoomScale(
        curScale,
        e.deltaY,
        e.deltaMode,
        e.ctrlKey,
        minScale,
        maxScale,
      );
      if (Math.abs(nextScale - curScale) < 1e-6) return;
      const rect = stageEl.getBoundingClientRect();
      applyAnchoredScale(nextScale, e.clientX - rect.left, e.clientY - rect.top, 0);
    };
    stageEl.addEventListener('wheel', onWheel, { passive: false });
    return () => stageEl.removeEventListener('wheel', onWheel);
  }, [open, naturalSize, minScale, maxScale, applyAnchoredScale]);

  const zoomAtStageCenter = useCallback(
    (targetScale: number) => {
      applyAnchoredScale(targetScale, stageSize.width / 2, stageSize.height / 2, animDuration());
    },
    [applyAnchoredScale, stageSize.width, stageSize.height],
  );

  const handleZoomStep = useCallback(
    (dir: 1 | -1) => {
      const next = stepZoomScale(scale, dir, minScale, maxScale);
      zoomAtStageCenter(next);
    },
    [scale, minScale, maxScale, zoomAtStageCenter],
  );

  const handleResetFit = useCallback(() => {
    const ref = transformRef.current;
    if (!ref) return;
    hasManualTransformRef.current = false;
    setScale(fitScale);
    void ref.centerView(fitScale, animDuration(), 'easeOut');
  }, [fitScale]);

  const handleToggleOneToOne = useCallback(() => {
    const ref = transformRef.current;
    if (!ref) return;
    const alreadyOneToOne = Math.abs(scale - 1) <= 0.02;
    if (alreadyOneToOne && Math.abs(fitScale - 1) > 0.02) {
      hasManualTransformRef.current = false;
      setScale(fitScale);
      void ref.centerView(fitScale, animDuration(), 'easeOut');
      return;
    }
    hasManualTransformRef.current = true;
    void ref.centerView(1, animDuration(), 'easeOut');
  }, [scale, fitScale]);

  const handleRotate = useCallback((delta: 1 | -1) => {
    setRotation((deg) => deg + delta * 90);
  }, []);

  const handleStageDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.neLightboxFrame')) return;
      const ref = transformRef.current;
      if (!ref || !naturalSize) return;
      const { target: nextScale, isReset } = resolveDoubleClickScale(scale, fitScale, maxScale);
      if (isReset) {
        hasManualTransformRef.current = false;
        setScale(fitScale);
        void ref.centerView(fitScale, animDuration(), 'easeOut');
      } else {
        const rect = stageRef.current?.getBoundingClientRect();
        const ax = rect ? e.clientX - rect.left : stageSize.width / 2;
        const ay = rect ? e.clientY - rect.top : stageSize.height / 2;
        applyAnchoredScale(nextScale, ax, ay, animDuration());
      }
    },
    [naturalSize, scale, fitScale, maxScale, stageSize.width, stageSize.height, applyAnchoredScale],
  );

  // Lightbox keyboard controls (capture phase while open).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft' && hasMultiple) {
        e.preventDefault();
        e.stopPropagation();
        goPrev();
      } else if (e.key === 'ArrowRight' && hasMultiple) {
        e.preventDefault();
        e.stopPropagation();
        goNext();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        handleZoomStep(1);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        e.stopPropagation();
        handleZoomStep(-1);
      } else if (e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        handleResetFit();
      } else if (e.key === '1') {
        e.preventDefault();
        e.stopPropagation();
        handleToggleOneToOne();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        e.stopPropagation();
        handleRotate(e.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, hasMultiple, goPrev, goNext, handleZoomStep, handleResetFit, handleToggleOneToOne, handleRotate]);

  if (!presence.mounted || !currentItem || typeof document === 'undefined') {
    return null;
  }

  const caption = currentItem.title || currentItem.alt || '';
  const isAtFit = Math.abs(scale - fitScale) <= Math.max(0.02, fitScale * 0.04);
  const isOneToOne = Math.abs(scale - 1) <= 0.02;
  const atMinZoom = scale <= minScale + 0.005;
  const atMaxZoom = scale >= maxScale - 0.005;

  return createPortal(
    <div
      ref={overlayRef}
      className="neLightboxOverlay"
      data-state={presence.state}
      role="dialog"
      aria-modal="true"
      aria-label={caption || '图片预览'}
    >
      {/* Top header: slide counter + caption on left, close button on right */}
      <div className="neLightboxTop">
        <div className="neLightboxMeta">
          {hasMultiple ? (
            <span className="neLightboxCounter" aria-live="polite">
              {safeIndex + 1} / {images.length}
            </span>
          ) : null}
          {caption ? (
            <span className="neLightboxCaption" title={caption}>
              {caption}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className="neLightboxBtn neLightboxCloseBtn"
          autoFocus
          title="关闭 (Esc)"
          aria-label="关闭图片预览"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>

      {/* Main interactive viewport */}
      <div
        ref={stageRef}
        className="neLightboxStage"
        data-panning={panning ? 'true' : undefined}
        onPointerDown={(e) => {
          if (e.button !== 0) {
            pointerDownRef.current = null;
            return;
          }
          const target = e.target as HTMLElement | null;
          const onBackdrop =
            !target?.closest('.neLightboxFrame') &&
            !target?.closest('.neLightboxNav') &&
            !target?.closest('.neLightboxDock') &&
            !target?.closest('.neLightboxTop') &&
            !target?.closest('.neLightboxFallback');
          pointerDownRef.current = { x: e.clientX, y: e.clientY, onBackdrop };
        }}
        onPointerUp={(e) => {
          const down = pointerDownRef.current;
          pointerDownRef.current = null;
          if (!down || !down.onBackdrop) return;
          const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
          if (dist < CLICK_DRAG_THRESHOLD_PX) {
            onClose();
          }
        }}
        onDoubleClick={handleStageDoubleClick}
      >
        {/* Probe image off-screen until natural dimensions are known, preventing any frame-0 scale flash */}
        {effectiveUrl && !naturalSize && !isFailed ? (
          <img
            key={`probe:${currentItem.key}`}
            className="neLightboxProbe"
            src={effectiveUrl}
            alt=""
            aria-hidden="true"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
              } else {
                setFailedMap((prev) => ({ ...prev, [currentItem.rawSrc]: true }));
              }
            }}
            onError={() => {
              setFailedMap((prev) => ({ ...prev, [currentItem.rawSrc]: true }));
            }}
          />
        ) : null}

        {isFailed ? (
          <div className="neLightboxFallback" role="status">
            <ImageOff size={22} />
            <span>图片加载失败或已丢失</span>
            <button
              type="button"
              className="neLightboxRetryBtn"
              onClick={() => {
                setFailedMap((prev) => ({ ...prev, [currentItem.rawSrc]: false }));
                setNaturalSize(null);
                setRetryTick((t) => t + 1);
              }}
            >
              <RotateCw size={13} />
              重试
            </button>
          </div>
        ) : !effectiveUrl || !naturalSize ? (
          <div className="neLightboxFallback" role="status" aria-label="图片加载中">
            <Loader2 size={22} className="spin" />
            <span>正在加载图片…</span>
          </div>
        ) : (
          <TransformWrapper
            key={`${currentItem.key}:${rotation}`}
            ref={transformRef}
            initialScale={fitScale}
            minScale={minScale}
            maxScale={maxScale}
            centerOnInit
            centerZoomedOut
            limitToBounds
            smooth
            wheel={{ disabled: true }}
            pinch={{ step: 5 }}
            panning={{ suppressClickAfterPan: true }}
            doubleClick={{ disabled: true }}
            keyboard={{ disabled: true }}
            onInit={(ref) => {
              setScale(ref.state.scale);
            }}
            onTransform={(_ref, state) => {
              setScale(state.scale);
            }}
            onPinchStart={() => {
              hasManualTransformRef.current = true;
            }}
            onPanningStart={() => {
              hasManualTransformRef.current = true;
              setPanning(true);
            }}
            onPanningStop={() => {
              setPanning(false);
            }}
          >
            <TransformComponent
              disableStyleInjection
              wrapperClass="neLightboxTransformWrap"
              contentClass="neLightboxTransformContent"
              wrapperStyle={{ width: '100%', height: '100%' }}
            >
              <div
                className="neLightboxFrame"
                style={{
                  width: rotatedBox.width,
                  height: rotatedBox.height,
                }}
              >
                <img
                  className="neLightboxImg"
                  src={effectiveUrl}
                  alt={currentItem.alt}
                  draggable={false}
                  style={{
                    width: naturalSize.width,
                    height: naturalSize.height,
                    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                  }}
                />
              </div>
            </TransformComponent>
          </TransformWrapper>
        )}

        {/* Left / Right wrap-around slide arrows */}
        {hasMultiple ? (
          <>
            <button
              type="button"
              className="neLightboxNav prev"
              title="上一张 (←)"
              aria-label="上一张图片"
              onClick={(e) => {
                e.stopPropagation();
                goPrev();
              }}
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              className="neLightboxNav next"
              title="下一张 (→)"
              aria-label="下一张图片"
              onClick={(e) => {
                e.stopPropagation();
                goNext();
              }}
            >
              <ChevronRight size={20} />
            </button>
          </>
        ) : null}
      </div>

      {/* Bottom floating control capsule */}
      <div
        className="neLightboxDock"
        role="toolbar"
        aria-label="图片缩放与旋转控制"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="neLightboxDockBtn"
          disabled={!naturalSize || atMinZoom}
          title="缩小 (-)"
          aria-label="缩小"
          onClick={() => handleZoomStep(-1)}
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          className="neLightboxScaleBtn"
          disabled={!naturalSize}
          data-active={isAtFit ? 'true' : undefined}
          title="点击复位适应窗口 (0)"
          aria-label={`当前缩放 ${formatZoomPercent(scale)}，点击复位适应窗口`}
          onClick={handleResetFit}
        >
          {naturalSize ? formatZoomPercent(scale) : '—'}
        </button>
        <button
          type="button"
          className="neLightboxDockBtn"
          disabled={!naturalSize || atMaxZoom}
          title="放大 (+)"
          aria-label="放大"
          onClick={() => handleZoomStep(1)}
        >
          <Plus size={15} />
        </button>

        <span className="neLightboxDockSep" aria-hidden="true" />

        <button
          type="button"
          className="neLightboxTextBtn"
          disabled={!naturalSize}
          data-active={isOneToOne ? 'true' : undefined}
          aria-pressed={isOneToOne}
          title={isOneToOne ? '当前原图 1:1，点击恢复适应窗口 (1)' : '原图大小 1:1 (1)'}
          aria-label="切换原图 1:1 比例"
          onClick={handleToggleOneToOne}
        >
          1:1
        </button>

        <span className="neLightboxDockSep" aria-hidden="true" />

        <button
          type="button"
          className="neLightboxDockBtn"
          disabled={!naturalSize}
          title="逆时针旋转 90° (Shift+R)"
          aria-label="逆时针旋转 90 度"
          onClick={() => handleRotate(-1)}
        >
          <RotateCcw size={15} />
        </button>
        <button
          type="button"
          className="neLightboxDockBtn"
          disabled={!naturalSize}
          title="顺时针旋转 90° (R)"
          aria-label="顺时针旋转 90 度"
          onClick={() => handleRotate(1)}
        >
          <RotateCw size={15} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
