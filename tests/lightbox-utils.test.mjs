import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectEditorImages,
  computeAnchoredZoomTransform,
  computeFitScale,
  computeRotatedBox,
  computeScaleBounds,
  computeWheelZoomScale,
  formatZoomPercent,
  getAdjacentIndices,
  isDirectImageUrl,
  isQuarterTurnSwapped,
  normalizeWheelDeltaPx,
  resolveDoubleClickScale,
  stepGalleryIndex,
  stepZoomScale,
} from '../src/ui/editor/lightbox-utils.ts';

test('lightbox-utils: collectEditorImages preserves document order and distinguishes duplicate images by pos', () => {
  const nodes = [
    { pos: 1, node: { type: { name: 'paragraph' }, attrs: {} } },
    { pos: 5, node: { type: { name: 'image' }, attrs: { src: 'notes-asset:a.png', alt: 'first' } } },
    { pos: 12, node: { type: { name: 'image' }, attrs: { src: 'https://example.com/b.png', alt: 'second', title: 'B' } } },
    { pos: 24, node: { type: { name: 'image' }, attrs: { src: 'notes-asset:a.png', alt: 'dup' } } },
  ];
  const fakeDoc = {
    descendants(cb) {
      for (const item of nodes) cb(item.node, item.pos);
    },
  };

  const session = collectEditorImages(fakeDoc, {
    pos: 24,
    rawSrc: 'notes-asset:a.png',
    resolvedUrl: 'data:image/png;base64,AAA',
    alt: 'dup',
  });

  assert.equal(session.images.length, 3);
  assert.equal(session.initialIndex, 2);
  assert.equal(session.images[0].resolvedUrl, undefined);
  assert.equal(session.images[1].resolvedUrl, 'https://example.com/b.png');
  assert.equal(session.images[1].title, 'B');
  assert.equal(session.images[2].resolvedUrl, 'data:image/png;base64,AAA');
  assert.notEqual(session.images[0].key, session.images[2].key);
});

test('lightbox-utils: rotation swaps bounding box on 90/270 deg including negative angles', () => {
  assert.equal(isQuarterTurnSwapped(0), false);
  assert.equal(isQuarterTurnSwapped(90), true);
  assert.equal(isQuarterTurnSwapped(180), false);
  assert.equal(isQuarterTurnSwapped(270), true);
  assert.equal(isQuarterTurnSwapped(-90), true);
  assert.equal(isQuarterTurnSwapped(360), false);

  assert.deepEqual(computeRotatedBox(1600, 900, 0), { width: 1600, height: 900 });
  assert.deepEqual(computeRotatedBox(1600, 900, 90), { width: 900, height: 1600 });
  assert.deepEqual(computeRotatedBox(1600, 900, -90), { width: 900, height: 1600 });
  assert.deepEqual(computeRotatedBox(1600, 900, 180), { width: 1600, height: 900 });
  assert.deepEqual(computeRotatedBox(0, 900, 90), { width: 0, height: 0 });
});

test('lightbox-utils: computeFitScale uses native 1:1 ceiling and shrinks large images', () => {
  // Large 2000x1000 image in 1048x728 stage -> avail 1000x600 -> contain = min(0.5, 0.6) = 0.5
  assert.equal(computeFitScale(2000, 1000, 1048, 728, 48, 128), 0.5);
  // Rotated 90° -> 1000x2000 in 1048x728 stage -> avail 1000x600 -> contain = min(1, 0.3) = 0.3
  assert.equal(computeFitScale(1000, 2000, 1048, 728, 48, 128), 0.3);
  // Small 300x200 image never upscales beyond 100%
  assert.equal(computeFitScale(300, 200, 1048, 728, 48, 128), 1);

  const boundsHuge = computeScaleBounds(0.08);
  assert.equal(boundsHuge.minScale, 0.04);
  assert.equal(boundsHuge.maxScale, 8);

  const boundsNormal = computeScaleBounds(0.6);
  assert.equal(boundsNormal.minScale, 0.1);
});

test('lightbox-utils: stepZoomScale snaps cleanly to 100% and respects bounds', () => {
  assert.equal(stepZoomScale(0.85, 1, 0.1, 8), 1);
  assert.equal(stepZoomScale(1.15, -1, 0.1, 8), 1);
  assert.equal(stepZoomScale(1, 1, 0.1, 8), 1.25);
  assert.equal(stepZoomScale(7.5, 1, 0.1, 8), 8);
  assert.equal(stepZoomScale(0.11, -1, 0.1, 8), 0.1);
  assert.equal(formatZoomPercent(0.476), '48%');
  assert.equal(formatZoomPercent(1), '100%');
});

test('lightbox-utils: resolveDoubleClickScale toggles between fit, 1:1, and 200%', () => {
  assert.deepEqual(resolveDoubleClickScale(0.48, 0.48), { target: 1, isReset: false });
  assert.deepEqual(resolveDoubleClickScale(1, 0.48), { target: 0.48, isReset: true });
  assert.deepEqual(resolveDoubleClickScale(1, 1), { target: 2, isReset: false });
  assert.deepEqual(resolveDoubleClickScale(2, 1), { target: 1, isReset: true });
});

test('lightbox-utils: circular wrap-around gallery navigation and neighbor preload indices', () => {
  assert.equal(stepGalleryIndex(0, -1, 4), 3);
  assert.equal(stepGalleryIndex(3, 1, 4), 0);
  assert.equal(stepGalleryIndex(1, 1, 4), 2);
  assert.equal(stepGalleryIndex(0, 1, 1), 0);

  assert.deepEqual(getAdjacentIndices(0, 1), []);
  assert.deepEqual(getAdjacentIndices(0, 2), [1]);
  assert.deepEqual(getAdjacentIndices(0, 4), [3, 1]);
  assert.deepEqual(getAdjacentIndices(2, 4), [1, 3]);
  assert.equal(isDirectImageUrl('data:image/png;base64,xx'), true);
  assert.equal(isDirectImageUrl('notes-asset:abc.png'), false);
});

test('lightbox-utils: exponential wheel zoom is smooth, reversible, scale-invariant, and spike-clamped', () => {
  // Single standard mouse wheel notch (-100px) zooms ~15%, never jumping to 800%
  const fromFitUp = computeWheelZoomScale(0.69, -100, 0, false, 0.1, 8);
  assert.ok(fromFitUp > 0.78 && fromFitUp < 0.81, `expected ~0.794, got ${fromFitUp}`);

  // Exact multiplicative reversibility: one notch up + one notch down returns to original scale
  const backToFit = computeWheelZoomScale(fromFitUp, 100, 0, false, 0.1, 8);
  assert.ok(Math.abs(backToFit - 0.69) < 1e-9, `expected 0.69, got ${backToFit}`);

  // Weber-Fechner scale invariance: relative ratio is identical at 20% and 400%
  const ratioLow = computeWheelZoomScale(0.2, -100, 0, false, 0.1, 8) / 0.2;
  const ratioHigh = computeWheelZoomScale(4.0, -100, 0, false, 0.1, 8) / 4.0;
  assert.ok(Math.abs(ratioLow - ratioHigh) < 1e-9);

  // Line deltaMode (1) normalizes ~3 lines to ~100px
  assert.equal(normalizeWheelDeltaPx(-3, 1), -99);
  const fromLine = computeWheelZoomScale(1, -3, 1, false, 0.1, 8);
  assert.ok(fromLine > 1.14 && fromLine < 1.16);

  // Trackpad pinch (ctrlKey=true) handles tiny continuous deltas smoothly without stalling
  const pinchTiny = computeWheelZoomScale(0.25, -2, 0, true, 0.1, 8);
  assert.ok(pinchTiny > 0.253 && pinchTiny < 0.256);

  // Extreme OS acceleration spike is clamped per event (cannot teleport from 69% to 800%)
  const spikedUp = computeWheelZoomScale(0.69, -5000, 0, false, 0.1, 8);
  assert.ok(spikedUp < 1.0, `spike should stay bounded (<1.0), got ${spikedUp}`);
  const spikedDown = computeWheelZoomScale(0.69, 5000, 0, false, 0.1, 8);
  assert.ok(spikedDown > 0.5, `downward spike should stay bounded (>0.5), got ${spikedDown}`);
});

test('lightbox-utils: computeAnchoredZoomTransform preserves cursor point and centers when smaller than stage', () => {
  // Overflowing case: content 1600x900 at scale 1, positioned at (-200, -100) in 1000x700 stage.
  // Cursor at (600, 400) points to content coord u = (600 - (-200))/1 = 800, v = (400 - (-100))/1 = 500.
  const zoomed = computeAnchoredZoomTransform({
    currentScale: 1,
    currentX: -200,
    currentY: -100,
    targetScale: 2,
    anchorX: 600,
    anchorY: 400,
    stageW: 1000,
    stageH: 700,
    contentW: 1600,
    contentH: 900,
  });
  assert.equal(zoomed.scale, 2);
  // Content point (800, 500) must still map to stage (600, 400)
  assert.equal(zoomed.x + 800 * zoomed.scale, 600);
  assert.equal(zoomed.y + 500 * zoomed.scale, 400);

  // Shrunk-smaller-than-stage case: content 1600x900 at scale 0.5 -> 800x450 inside 1000x700 -> centered at (100, 125)
  const centered = computeAnchoredZoomTransform({
    currentScale: 1,
    currentX: -200,
    currentY: -100,
    targetScale: 0.5,
    anchorX: 600,
    anchorY: 400,
    stageW: 1000,
    stageH: 700,
    contentW: 1600,
    contentH: 900,
  });
  assert.equal(centered.x, 100);
  assert.equal(centered.y, 125);
});

