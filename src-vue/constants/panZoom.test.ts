import { describe, expect, it } from 'vitest';
import { maxScale } from '@/constants/pan';
import { applyZoomFactor, applyZoomStep, panForZoomAtPoint, wheelScaleDelta } from './panZoom';

describe('panZoom', () => {
  it('zooms toward a screen anchor', () => {
    const { pan, scale } = panForZoomAtPoint({ x: 0, y: 0 }, 1, 1.1, 400, 300);
    expect(scale).toBe(1.1);
    expect(pan.x).toBeCloseTo(-40, 0);
    expect(pan.y).toBeCloseTo(-30, 0);
  });

  it('returns unchanged pan when scale is already at the limit', () => {
    const pan = { x: 5, y: 10 };
    const result = panForZoomAtPoint(pan, maxScale, maxScale + 1, 100, 100);
    expect(result).toEqual({ pan, scale: maxScale });
  });

  it('clamps to a caller maximum before moving the anchor', () => {
    const pan = { x: 0, y: 0 };
    const anchorX = 400;
    const anchorY = 300;
    const result = panForZoomAtPoint(pan, 1, 1.5, anchorX, anchorY, undefined, 1.2);
    expect(result.scale).toBeCloseTo(1.2, 5);
    const worldX = (anchorX - result.pan.x) / result.scale;
    const worldY = (anchorY - result.pan.y) / result.scale;
    expect(worldX).toBeCloseTo(anchorX, 5);
    expect(worldY).toBeCloseTo(anchorY, 5);
    const stepped = applyZoomStep(pan, 1, 0.5, anchorX, anchorY, undefined, 1.2);
    expect(stepped.scale).toBeCloseTo(1.2, 5);
    const factored = applyZoomFactor(pan, 1, 1.5, anchorX, anchorY, 0.5, 1.2);
    expect(factored.scale).toBeCloseTo(1.2, 5);
    const floored = applyZoomFactor(pan, 1, 0.4, anchorX, anchorY, 0.8, 1.2);
    expect(floored.scale).toBeCloseTo(0.8, 5);
    expect((anchorX - floored.pan.x) / floored.scale).toBeCloseTo(anchorX, 5);
    expect((anchorY - floored.pan.y) / floored.scale).toBeCloseTo(anchorY, 5);
  });

  it('applies zoom steps and multiplicative factors at anchor', () => {
    const result = applyZoomStep({ x: 10, y: 20 }, 0.65, 0.1, 500, 400);
    expect(result.scale).toBeCloseTo(0.75, 2);
    const factored = applyZoomFactor({ x: 0, y: 0 }, 1, 1.25, 200, 100);
    expect(factored.scale).toBeCloseTo(1.25, 2);
  });

  it('clamps wheel delta per gesture', () => {
    const zoomIn = { deltaY: -5000, deltaMode: 0, ctrlKey: false } as WheelEvent;
    expect(wheelScaleDelta(zoomIn)).toBe(0.05);
    const zoomOut = { deltaY: 5000, deltaMode: 0, ctrlKey: false } as WheelEvent;
    expect(wheelScaleDelta(zoomOut)).toBe(-0.05);
    const lineMode = { deltaY: -10000, deltaMode: 1, ctrlKey: false } as WheelEvent;
    expect(wheelScaleDelta(lineMode)).toBe(0.05);
    const pinch = { deltaY: -10000, deltaMode: 0, ctrlKey: true } as WheelEvent;
    expect(wheelScaleDelta(pinch)).toBe(0.05);
    const pageMode = { deltaY: 10000, deltaMode: 2, ctrlKey: false } as WheelEvent;
    expect(wheelScaleDelta(pageMode)).toBe(-0.05);
  });
});
