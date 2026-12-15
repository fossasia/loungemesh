export type Vector2 = { x: number; y: number };

export const DEFAULT_AUDIO_RADIUS = 500;
export const MIN_AUDIO_RADIUS = 300;
export const MAX_AUDIO_RADIUS = 1100;
export const AUDIO_RADIUS_STEP = 50;

/** Hearing range as a percent of the default radius (100% = default). */
export const MIN_AUDIO_RADIUS_PERCENT = Math.round((MIN_AUDIO_RADIUS / DEFAULT_AUDIO_RADIUS) * 100);
export const MAX_AUDIO_RADIUS_PERCENT = Math.round((MAX_AUDIO_RADIUS / DEFAULT_AUDIO_RADIUS) * 100);
export const AUDIO_RADIUS_PERCENT_STEP = Math.round((AUDIO_RADIUS_STEP / DEFAULT_AUDIO_RADIUS) * 100);

/** Default hearing range radius in world units (kept for existing imports). */
export const audioRadius = DEFAULT_AUDIO_RADIUS;

export function clampAudioRadius(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_AUDIO_RADIUS;
  return Math.max(MIN_AUDIO_RADIUS, Math.min(MAX_AUDIO_RADIUS, Math.round(value)));
}

/** Map a world-unit radius to a percent of the default hearing range. */
export function audioRadiusToPercent(radius: number): number {
  return Math.round((clampAudioRadius(radius) / DEFAULT_AUDIO_RADIUS) * 100);
}

/** Map a percent of the default hearing range back to a world-unit radius. */
export function percentToAudioRadius(percent: number): number {
  if (!Number.isFinite(percent)) return DEFAULT_AUDIO_RADIUS;
  return clampAudioRadius((percent / 100) * DEFAULT_AUDIO_RADIUS);
}

export function getVectorDistance(p1: Vector2, p2: Vector2): number {
  const a = p1.x - p2.x;
  const b = p1.y - p2.y;
  return Math.sqrt(a * a + b * b);
}

export function mapVolumeToDist(max: number, dist: number): number {
  const volume = 1 - dist / max;
  return volume > 0 ? volume : 0;
}

export function getVolumeByDistance(
  p1: Vector2,
  p2: Vector2,
  maxDistance: number = audioRadius,
): number {
  const d = getVectorDistance(p1, p2);
  return mapVolumeToDist(maxDistance, d);
}

export function isOnScreen(pos: Vector2, width: number, height: number): boolean {
  return pos.x > -width && pos.x < window.innerWidth && pos.y > -height && pos.y < window.innerHeight;
}

