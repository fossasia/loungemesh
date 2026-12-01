import { describe, expect, it } from 'vitest';
import {
  clampAudioRadius,
  DEFAULT_AUDIO_RADIUS,
  getVectorDistance,
  getVolumeByDistance,
  isOnScreen,
  mapVolumeToDist,
  MAX_AUDIO_RADIUS,
  MIN_AUDIO_RADIUS,
} from './vector';

describe('vector', () => {
  it('computes distance', () => {
    expect(getVectorDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });

  it('maps volume by distance and custom radius', () => {
    const v = getVolumeByDistance({ x: 0, y: 0 }, { x: 0, y: 0 });
    expect(v).toBe(1);
    expect(getVolumeByDistance({ x: 0, y: 0 }, { x: 350, y: 0 }, 300)).toBe(0);
    expect(getVolumeByDistance({ x: 0, y: 0 }, { x: 400, y: 0 }, 800)).toBe(0.5);
  });

  it('clampAudioRadius enforces bounds and handles non-finite values', () => {
    expect(clampAudioRadius(Number.NaN)).toBe(DEFAULT_AUDIO_RADIUS);
    expect(clampAudioRadius(50)).toBe(MIN_AUDIO_RADIUS);
    expect(clampAudioRadius(5000)).toBe(MAX_AUDIO_RADIUS);
    expect(clampAudioRadius(725.4)).toBe(725);
  });

  it('mapVolumeToDist clamps negative volume to zero', () => {
    expect(mapVolumeToDist(100, 200)).toBe(0);
  });

  it('isOnScreen detects visible rectangles', () => {
    expect(isOnScreen({ x: 10, y: 10 }, 50, 50)).toBe(true);
    expect(isOnScreen({ x: -500, y: 10 }, 50, 50)).toBe(false);
  });
});
