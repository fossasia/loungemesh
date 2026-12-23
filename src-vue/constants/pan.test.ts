import { describe, expect, it } from 'vitest';
import {
  avatarScreenZoomCap,
  avatarSizeFromRadius,
  backgroundToRoomBounds,
  backgroundZoomLimits,
  clampPan,
  clampPositionToBounds,
  clampScale,
  computeBackgroundBounds,
  computeFitViewport,
  computeRoomBounds,
  defaultScale,
  maxScale,
  MAX_AVATAR_SIZE,
  MIN_AVATAR_SIZE,
  preferredRoomScale,
  initialPanCenterOnUser,
  isCompactViewport,
  minRoomSize,
  randomInitialUserPosition,
  roomSize,
  sphereCenter,
  spreadInitialUserPosition,
  spheresOverlap,
  worldToRoom,
} from './pan';

describe('pan constants', () => {
  it('caps empty-room zoom so the avatar does not exceed the screen budget', () => {
    expect(avatarScreenZoomCap(200, 1106, 2105)).toBeCloseTo(1.5484, 3);
    expect(avatarScreenZoomCap(280, 390, 844)).toBeCloseTo(0.39, 3);
    expect(avatarScreenZoomCap(200, 4000, 3000)).toBe(maxScale);
  });

  it('starts further out on a phone', () => {
    expect(preferredRoomScale(390, 844)).toBeCloseTo(54 / 200);
    expect(preferredRoomScale(700, 900)).toBeCloseTo(64 / 200);
    expect(preferredRoomScale(1400, 1000)).toBeCloseTo(74 / 200);
    expect(preferredRoomScale()).toBe(preferredRoomScale(window.innerWidth, window.innerHeight));
  });

  it('randomInitialUserPosition centers in room', () => {
    const pos = randomInitialUserPosition();
    expect(pos.x).toBe(roomSize.x / 2 - 100);
  });

  it('spreadInitialUserPosition avoids overlapping spheres', () => {
    const base = randomInitialUserPosition();
    const next = spreadInitialUserPosition([base]);
    expect(spheresOverlap(base, next)).toBe(false);
    expect(next.x !== base.x || next.y !== base.y).toBe(true);
  });

  it('sphereCenter returns the center of a 200x200 sphere', () => {
    expect(sphereCenter({ x: 0, y: 0 })).toEqual({ x: 100, y: 100 });
    expect(sphereCenter({ x: 50, y: 80 })).toEqual({ x: 150, y: 180 });
  });

  it('spheresOverlap detects box intersection', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 100, y: 0 };
    expect(spheresOverlap(a, b)).toBe(true);
    expect(spheresOverlap(a, { x: 200, y: 0 })).toBe(false);
    expect(spheresOverlap(a, { x: 150, y: 0 }, 160, 160)).toBe(true);
    expect(spheresOverlap(a, { x: 150, y: 0 }, 100)).toBe(false);
  });

  it('sizes the avatar smoothly from the hearing radius across 60%–220%', () => {
    expect(avatarSizeFromRadius(500)).toBe(200);
    expect(avatarSizeFromRadius(300)).toBe(MIN_AVATAR_SIZE);
    expect(avatarSizeFromRadius(1100)).toBe(MAX_AVATAR_SIZE);
    expect(avatarSizeFromRadius(Number.NaN)).toBe(200);

    const steps = [300, 350, 400, 450, 500, 600, 700, 900, 1100];
    const sizes = steps.map((r) => avatarSizeFromRadius(r));
    for (let i = 1; i < sizes.length; i++) {
      expect(sizes[i]).toBeGreaterThan(sizes[i - 1]);
    }
  });

  it('uses default bounds when no finite positions are provided', () => {
    const bounds = computeRoomBounds([{ x: Number.NaN, y: 0 }]);
    expect(bounds.size).toEqual(minRoomSize);
    expect(bounds.origin).toEqual({ x: 0, y: 0 });
  });

  it('computeRoomBounds grows with distant positions and only expands', () => {
    const first = computeRoomBounds([{ x: 2900, y: 2900 }]);
    expect(first.size.x).toBeGreaterThanOrEqual(minRoomSize.x);
    const far = computeRoomBounds([{ x: 12000, y: -500 }], first);
    expect(far.size.x).toBeGreaterThan(first.size.x);
    expect(far.origin.x).toBeLessThanOrEqual(first.origin.x);
  });

  it('worldToRoom converts world coordinates to room-local', () => {
    const bounds = { origin: { x: 100, y: 200 }, size: { x: 6000, y: 6000 } };
    expect(worldToRoom({ x: 350, y: 450 }, bounds)).toEqual({ x: 250, y: 250 });
  });

  it('clampScale respects bounds', () => {
    expect(clampScale(0.01)).toBe(0.08);
    expect(clampScale(10)).toBe(3.6);
    expect(clampScale(1)).toBe(1);
    expect(clampScale(2, 0.5, 1)).toBe(1);
    expect(clampScale(0.1, 0.5, 1)).toBe(0.5);
  });

  it('computeBackgroundBounds preserves natural aspect ratio and centers in room', () => {
    expect(computeBackgroundBounds(0, 100)).toBeNull();
    expect(computeBackgroundBounds(100, Number.NaN)).toBeNull();

    const landscape = computeBackgroundBounds(1600, 900)!;
    expect(landscape.width).toBe(9600);
    expect(landscape.height).toBe(5400);
    expect(landscape.x).toBe(3000 - 4800);
    expect(landscape.y).toBe(3000 - 2700);
    expect((landscape.width * (200 / 1920)) / 200).toBeGreaterThanOrEqual(5);

    const portrait = computeBackgroundBounds(900, 1600)!;
    expect(portrait.height).toBe(9600);
    expect(portrait.width).toBe(5400);

    const ultraWide = computeBackgroundBounds(4000, 200)!;
    expect(ultraWide.width).toBe(9600);
    expect(ultraWide.height).toBe(480);

    const ultraTall = computeBackgroundBounds(200, 4000)!;
    expect(ultraTall.height).toBe(9600);
    expect(ultraTall.width).toBe(480);

    const prevW = window.innerWidth;
    const prevH = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
    const phone = computeBackgroundBounds(1600, 900);
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    const desktop = computeBackgroundBounds(1600, 900);
    expect(desktop).toEqual(phone);
    expect(desktop!.width / desktop!.height).toBeCloseTo(1600 / 900, 2);
    Object.defineProperty(window, 'innerWidth', { value: prevW, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: prevH, configurable: true });

    const alreadyWide = computeBackgroundBounds(48000, 200)!;
    expect(alreadyWide.width).toBe(96000);
    expect(alreadyWide.height).toBe(400);
  });

  it('clampPositionToBounds keeps 200x200 spheres inside active diagram bounds', () => {
    const bounds = { x: 1400, y: 2100, width: 3200, height: 1800 };
    expect(clampPositionToBounds({ x: 0, y: 0 }, null)).toEqual({ x: 0, y: 0 });
    expect(clampPositionToBounds({ x: 500, y: 500 }, bounds)).toEqual({ x: 1400, y: 2100 });
    expect(clampPositionToBounds({ x: 9000, y: 9000 }, bounds)).toEqual({
      x: 1400 + 3200 - 200,
      y: 2100 + 1800 - 200,
    });
  });

  it('spreadInitialUserPosition clamps to background bounds when provided', () => {
    const bounds = { x: 2000, y: 2000, width: 800, height: 800 };
    const first = spreadInitialUserPosition([], bounds);
    expect(first.x).toBeGreaterThanOrEqual(bounds.x);
    expect(first.y).toBeGreaterThanOrEqual(bounds.y);
    const second = spreadInitialUserPosition([first], bounds);
    expect(second.x).toBeGreaterThanOrEqual(bounds.x);
    expect(second.x).toBeLessThanOrEqual(bounds.x + bounds.width - 200);
  });

  it('backgroundToRoomBounds and computeFitViewport frame diagrams symmetrically', () => {
    const bounds = { x: 1400, y: 2100, width: 3200, height: 1800 };
    expect(backgroundToRoomBounds(bounds)).toEqual({
      origin: { x: 1400, y: 2100 },
      size: { x: 3200, y: 1800 },
    });

    const mobileFit = computeFitViewport(bounds, 390, 844);
    expect(mobileFit.pan.x + (bounds.x + bounds.width / 2) * mobileFit.scale).toBeCloseTo(195, 1);
    expect(bounds.width * mobileFit.scale).toBeGreaterThanOrEqual(390);
    expect(bounds.height * mobileFit.scale).toBeGreaterThanOrEqual(844);

    const extremeBounds = computeBackgroundBounds(4000, 200)!;
    const extremeFit = computeFitViewport(extremeBounds, 390, 844);
    const extremeLimits = backgroundZoomLimits(extremeBounds, 200, 390, 844);
    expect(extremeFit.scale).toBe(extremeLimits.minZoom);
    expect(extremeBounds.width * extremeFit.scale).toBeGreaterThanOrEqual(390);
    expect(extremeBounds.height * extremeFit.scale).toBeGreaterThanOrEqual(844);

    const huge = { x: 0, y: 0, width: 20000, height: 20000 };
    const hugeLimits = backgroundZoomLimits(huge, 200, 390, 844);
    expect(hugeLimits.minZoom).toBeCloseTo(hugeLimits.cover, 5);
    expect(hugeLimits.maxZoom).toBeGreaterThanOrEqual(hugeLimits.minZoom);

    const desktopHugeLimits = backgroundZoomLimits(huge, 200, 1440, 900);
    expect(desktopHugeLimits.minZoom).toBeCloseTo(desktopHugeLimits.cover, 5);

    const desktopFit = computeFitViewport(bounds, 1440, 900);
    expect(typeof desktopFit.scale).toBe('number');
    const wideScreen = backgroundZoomLimits(bounds, 160, 4000, 3000);
    expect(wideScreen.maxZoom).toBe(maxScale);
    const leftEdge = desktopFit.pan.x + bounds.x * desktopFit.scale;
    const rightEdge = desktopFit.pan.x + (bounds.x + bounds.width) * desktopFit.scale;
    expect(leftEdge).toBeCloseTo(1440 - rightEdge, 1);

    // Compact mobile viewport helper and contain mode
    expect(isCompactViewport(390, 844)).toBe(true);
    expect(isCompactViewport(844, 390)).toBe(true);
    expect(isCompactViewport(1440, 900)).toBe(false);

    const containPortrait = computeFitViewport(bounds, 390, 844, 200, 'contain');
    const containLimits = backgroundZoomLimits(bounds, 200, 390, 844, 'contain');
    expect(containPortrait.scale).toBeCloseTo(390 / 3200, 5);
    expect(containLimits.minZoom).toBeCloseTo(390 / 3200, 5);
    expect(containLimits.maxZoom).toBeGreaterThan(containLimits.minZoom);
    expect(bounds.width * containPortrait.scale).toBeCloseTo(390, 1);
    expect(bounds.height * containPortrait.scale).toBeLessThanOrEqual(844);

    const containLandscape = computeFitViewport(bounds, 844, 390, 200, 'contain');
    expect(containLandscape.scale).toBeCloseTo(390 / 1800, 5);
    expect(bounds.width * containLandscape.scale).toBeLessThanOrEqual(844);
    expect(bounds.height * containLandscape.scale).toBeCloseTo(390, 1);
  });

  it('clampPan keeps pan inside allowed range', () => {
    const pan = clampPan({ x: 99999, y: -99999 }, defaultScale);
    expect(Number.isFinite(pan.x)).toBe(true);
    expect(Number.isFinite(pan.y)).toBe(true);
    const covered = clampPan({ x: 0, y: 0 }, 1, undefined, 0, 'window');
    expect(Number.isFinite(covered.x)).toBe(true);
    expect(Number.isFinite(covered.y)).toBe(true);

    // Center fitting axes in contain mode when image fits inside viewport
    const bgBounds = { origin: { x: 0, y: 0 }, size: { x: 3200, y: 1800 } };
    const centered = clampPan({ x: 500, y: 500 }, 0.1, bgBounds, 0, 'window', true);
    expect(centered.x).toBeCloseTo((window.innerWidth - 320) / 2, 1);
    expect(centered.y).toBeCloseTo((window.innerHeight - 180) / 2, 1);
    const overflowing = clampPan({ x: 500, y: 500 }, 2, bgBounds, 0, 'window', true);
    expect(overflowing.x).toBe(0);
    expect(overflowing.y).toBe(0);
  });

  it('clampPan supports expanded room bounds', () => {
    const bounds = computeRoomBounds([
      { x: 0, y: 0 },
      { x: 15000, y: 15000 },
    ]);
    const pan = clampPan({ x: 99999, y: 99999 }, defaultScale, bounds);
    expect(Number.isFinite(pan.x)).toBe(true);
    expect(Number.isFinite(pan.y)).toBe(true);
  });

  it('initialPanCenterOnUser centers avatar in visible viewport', () => {
    const userPos = { x: roomSize.x / 2 - 100, y: roomSize.y / 2 - 100 };
    const pan = initialPanCenterOnUser(userPos, defaultScale);
    const centerX =
      pan.x + (userPos.x + 100) * defaultScale;
    const centerY =
      pan.y + (userPos.y + 100) * defaultScale;
    expect(centerX).toBeCloseTo(window.innerWidth / 2, 0);
    expect(centerY).toBeGreaterThan(0);
    expect(centerY).toBeLessThan(window.innerHeight);
  });
});
