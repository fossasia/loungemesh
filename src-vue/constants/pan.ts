import {
  clampAudioRadius,
  DEFAULT_AUDIO_RADIUS,
  MAX_AUDIO_RADIUS,
  MIN_AUDIO_RADIUS,
} from '../utils/vector';
import {
  BACKGROUND_MIN_SHORT_EDGE,
  BACKGROUND_WORLD_SPAN,
  FLOORPLAN_BOOTH_CAPACITY,
  FLOORPLAN_BOOTH_IMAGE_WIDTH_PX,
  FLOORPLAN_REFERENCE_WIDTH_PX,
} from './roomBackground';

/** Pan/zoom position in screen pixels. */
export type PanVec = { x: number; y: number };

export type BackgroundBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Minimum canvas size (starting area before anyone moves). */
export const minRoomSize = { x: 6000, y: 6000 };

/** @deprecated Use minRoomSize — kept for existing imports/tests. */
export const roomSize = minRoomSize;

export const userSize = { x: 200, y: 200 };

/** Hearing-sphere avatar disc stays inside this band so a crowd still fits a logo. */
export const MIN_AVATAR_SIZE = 160;
export const MAX_AVATAR_SIZE = 280;
/** On-screen floor so someone you can hear is still readable. */
export const MIN_AVATAR_SCREEN_PX = 64;
/** Zoom-in cap as a fraction of the shorter viewport side. */
export const MAX_AVATAR_SCREEN_FRACTION = 0.28;

/** World size of an avatar from that person's hearing radius. 100% stays 200; scales smoothly across 60%–220%. */
export function avatarSizeFromRadius(radius: number): number {
  const safe = clampAudioRadius(radius);
  if (safe <= DEFAULT_AUDIO_RADIUS) {
    const t = (safe - MIN_AUDIO_RADIUS) / (DEFAULT_AUDIO_RADIUS - MIN_AUDIO_RADIUS);
    return Math.round(MIN_AVATAR_SIZE + t * (userSize.x - MIN_AVATAR_SIZE));
  }
  const t = (safe - DEFAULT_AUDIO_RADIUS) / (MAX_AUDIO_RADIUS - DEFAULT_AUDIO_RADIUS);
  return Math.round(userSize.x + t * (MAX_AVATAR_SIZE - userSize.x));
}

/** Padding around all spheres when computing the live canvas bounds. */
export const roomPadding = 1200;

/** Extra pan bleed past content edges so the viewport never feels locked. */
export const panBleed = 240;

/** Fixed chrome: header (top-right), footer bar — used to center the local avatar in the visible area. */
export const viewportChrome = { top: 56, bottom: 88, left: 32, right: 32 };

/** Extra horizontal inset for the full-screen whiteboard overlay. */
export const whiteboardChrome = {
  top: viewportChrome.top + 12,
  bottom: viewportChrome.bottom + 12,
  left: 80,
  right: 80,
};

/** Smallest whiteboard panel as a fraction of the available chrome bounds. */
export const whiteboardMinScale = 0.35;
export const whiteboardMaxScale = 1;

export type RoomBounds = {
  origin: PanVec;
  size: PanVec;
};

export const defaultRoomBounds = (): RoomBounds => ({
  origin: { x: 0, y: 0 },
  size: { ...minRoomSize },
});

/** Convert world position to coordinates inside the room element. */
export function worldToRoom(pos: PanVec, bounds: RoomBounds): PanVec {
  return {
    x: pos.x - bounds.origin.x,
    y: pos.y - bounds.origin.y,
  };
}

/**
 * Compute canvas bounds that contain every sphere, with padding.
 * When `previous` is passed, the result only grows (never shrinks mid-session).
 */
export function computeRoomBounds(positions: PanVec[], previous?: RoomBounds): RoomBounds {
  const pad = roomPadding;
  let next = defaultRoomBounds();

  const finite = positions.filter(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
  );

  if (finite.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of finite) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + userSize.x);
      maxY = Math.max(maxY, p.y + userSize.y);
    }
    const width = Math.max(maxX - minX + pad * 2, minRoomSize.x);
    const height = Math.max(maxY - minY + pad * 2, minRoomSize.y);
    const originX = minX - (width - (maxX - minX)) / 2;
    const originY = minY - (height - (maxY - minY)) / 2;
    next = {
      origin: { x: originX, y: originY },
      size: { x: width, y: height },
    };
  }

  if (!previous) return next;

  const prevMaxX = previous.origin.x + previous.size.x;
  const prevMaxY = previous.origin.y + previous.size.y;
  const nextMaxX = next.origin.x + next.size.x;
  const nextMaxY = next.origin.y + next.size.y;
  const originX = Math.min(previous.origin.x, next.origin.x);
  const originY = Math.min(previous.origin.y, next.origin.y);
  const maxX = Math.max(prevMaxX, nextMaxX);
  const maxY = Math.max(prevMaxY, nextMaxY);
  return {
    origin: { x: originX, y: originY },
    size: { x: maxX - originX, y: maxY - originY },
  };
}

/** Center of the default room in world coordinates. */
export function roomCenter(): PanVec {
  return {
    x: minRoomSize.x / 2 - userSize.x / 2,
    y: minRoomSize.y / 2 - userSize.y / 2,
  };
}

export function randomInitialUserPosition(): PanVec {
  return roomCenter();
}

/** Center of a sphere (world coordinates). Default size is the 200×200 avatar. */
export function sphereCenter(pos: PanVec, size = userSize.x): PanVec {
  return { x: pos.x + size / 2, y: pos.y + size / 2 };
}

function boxSize(size: number | { x: number; y: number }): { x: number; y: number } {
  return typeof size === 'number' ? { x: size, y: size } : size;
}

/** True when two avatar boxes overlap. Sizes default to the shared 200×200 disc. */
export function spheresOverlap(
  a: PanVec,
  b: PanVec,
  sizeA: number | { x: number; y: number } = userSize,
  sizeB?: number,
): boolean {
  const boxA = boxSize(sizeA);
  const boxB = sizeB == null ? boxA : { x: sizeB, y: sizeB };
  return !(
    a.x + boxA.x <= b.x ||
    b.x + boxB.x <= a.x ||
    a.y + boxA.y <= b.y ||
    b.y + boxB.y <= a.y
  );
}

function finitePositions<T extends PanVec>(positions: T[]): T[] {
  return positions.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

export type PlacedUser = PanVec & { size?: number };

/** Place a new sphere so its video circle does not overlap any existing sphere. */
export function spreadInitialUserPosition(
  existing: PlacedUser[],
  bounds: BackgroundBounds | null = null,
  selfSize = userSize.x,
): PanVec {
  const others = finitePositions(existing);
  const base = bounds
    ? {
      x: bounds.x + bounds.width / 2 - selfSize / 2,
      y: bounds.y + bounds.height / 2 - selfSize / 2,
    }
    : {
      x: minRoomSize.x / 2 - selfSize / 2,
      y: minRoomSize.y / 2 - selfSize / 2,
    };
  if (others.length === 0) return clampPositionToBounds(base, bounds, selfSize);

  const step = selfSize;
  for (let attempt = 0; attempt < 96; attempt++) {
    const angle = attempt * 2.399963;
    const radius = step * (1.05 + attempt * 0.5);
    const candidate = clampPositionToBounds(
      {
        x: base.x + Math.cos(angle) * radius,
        y: base.y + Math.sin(angle) * radius,
      },
      bounds,
      selfSize,
    );
    if (!others.some((p) => spheresOverlap(candidate, p, selfSize, p.size ?? userSize.x))) return candidate;
  }

  const n = others.length;
  const angle = n * 2.399963;
  const radius = step * (2 + Math.sqrt(n));
  return clampPositionToBounds(
    {
      x: base.x + Math.cos(angle) * radius,
      y: base.y + Math.sin(angle) * radius,
    },
    bounds,
    selfSize,
  );
}

/**
 * Compute an invariant canonical world rectangle for a background image centered at room center.
 * Preserves exact natural aspect ratio across every device and screen size.
 */
export function computeBackgroundBounds(
  naturalWidth: number,
  naturalHeight: number,
): BackgroundBounds | null {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return null;
  }
  const aspect = naturalWidth / naturalHeight;
  let width: number;
  let height: number;
  if (naturalWidth >= naturalHeight) {
    width = BACKGROUND_WORLD_SPAN;
    height = Math.round(BACKGROUND_WORLD_SPAN / aspect);
    if (height < BACKGROUND_MIN_SHORT_EDGE) {
      height = BACKGROUND_MIN_SHORT_EDGE;
      width = Math.round(BACKGROUND_MIN_SHORT_EDGE * aspect);
    }
  } else {
    height = BACKGROUND_WORLD_SPAN;
    width = Math.round(BACKGROUND_WORLD_SPAN * aspect);
    if (width < BACKGROUND_MIN_SHORT_EDGE) {
      width = BACKGROUND_MIN_SHORT_EDGE;
      height = Math.round(BACKGROUND_MIN_SHORT_EDGE / aspect);
    }
  }
  const boothFraction = FLOORPLAN_BOOTH_IMAGE_WIDTH_PX / FLOORPLAN_REFERENCE_WIDTH_PX;
  const minLongEdge = Math.ceil((FLOORPLAN_BOOTH_CAPACITY * userSize.x) / boothFraction);
  const longEdge = Math.max(width, height);
  if (longEdge < minLongEdge) {
    const grow = minLongEdge / longEdge;
    width = Math.round(width * grow);
    height = Math.round(height * grow);
  }
  return {
    x: Math.round(minRoomSize.x / 2 - width / 2),
    y: Math.round(minRoomSize.y / 2 - height / 2),
    width,
    height,
  };
}

/** Clamp an avatar top-left so the whole disc stays inside the active floorplan. */
export function clampPositionToBounds(
  pos: PanVec,
  bounds: BackgroundBounds | null,
  size = userSize.x,
): PanVec {
  if (!bounds) return pos;
  const minX = bounds.x;
  const maxX = Math.max(bounds.x, bounds.x + bounds.width - size);
  const minY = bounds.y;
  const maxY = Math.max(bounds.y, bounds.y + bounds.height - size);
  return {
    x: Math.max(minX, Math.min(maxX, pos.x)),
    y: Math.max(minY, Math.min(maxY, pos.y)),
  };
}

/** Convert a background rectangle to RoomBounds for pan clamping. */
export function backgroundToRoomBounds(bounds: BackgroundBounds): RoomBounds {
  return {
    origin: { x: bounds.x, y: bounds.y },
    size: { x: bounds.width, y: bounds.height },
  };
}

/** Keep zoom within a range where full diagrams fit on narrow phones and small logos zoom cleanly. */
export const minScale = 0.08;
export const maxScale = 3.6;
export const defaultScale = 0.36;

/** Starting zoom keeps a 200px sphere a comfortable part of the shorter screen side. */
export function preferredRoomScale(width = window.innerWidth, height = window.innerHeight): number {
  const shorter = Math.min(width, height);
  const target = shorter <= 480 ? 54 : shorter <= 900 ? 64 : 74;
  return Math.max(minScale, Math.min(maxScale, target / userSize.x));
}

export type BackgroundFitMode = 'cover' | 'contain';

/** True for phone-sized portrait or short-landscape viewports. */
export function isCompactViewport(
  winW = window.innerWidth,
  winH = window.innerHeight,
): boolean {
  return Math.min(winW, winH) <= 500 || winW <= 768;
}

/**
 * Frame a floorplan with one uniform scale.
 * Desktop uses `cover`; compact mobile viewports use `contain` so the whole floorplan fits.
 */
export function computeFitViewport(
  bounds: BackgroundBounds,
  winW = window.innerWidth,
  winH = window.innerHeight,
  avatarSize = userSize.x,
  mode: BackgroundFitMode = 'cover',
): { pan: PanVec; scale: number } {
  const { minZoom } = backgroundZoomLimits(bounds, avatarSize, winW, winH, mode);
  return {
    scale: minZoom,
    pan: {
      x: winW / 2 - (bounds.x + bounds.width / 2) * minZoom,
      y: winH / 2 - (bounds.y + bounds.height / 2) * minZoom,
    },
  };
}

/** Visible area inside the session UI (below header, above footer). */
export function visibleViewport(): { width: number; height: number } {
  return {
    width: Math.max(320, window.innerWidth - viewportChrome.left - viewportChrome.right),
    height: Math.max(320, window.innerHeight - viewportChrome.top - viewportChrome.bottom),
  };
}

export function clampScale(
  scale: number,
  minAllowed: number = minScale,
  maxAllowed: number = maxScale,
): number {
  return Math.max(minAllowed, Math.min(maxAllowed, scale));
}

/** Cover scale plus the avatar screen-size floor and ceiling for one floorplan. */
/** Largest uniform scale before an avatar would exceed the on-screen size budget. */
export function avatarScreenZoomCap(
  avatarSize = userSize.x,
  winW = window.innerWidth,
  winH = window.innerHeight,
): number {
  const shorter = Math.min(winW, winH);
  const maxFromAvatar = (MAX_AVATAR_SCREEN_FRACTION * shorter) / avatarSize;
  return Math.min(maxScale, maxFromAvatar);
}

export function backgroundZoomLimits(
  bounds: BackgroundBounds,
  avatarSize = userSize.x,
  winW = window.innerWidth,
  winH = window.innerHeight,
  mode: BackgroundFitMode = 'cover',
): { cover: number; minZoom: number; maxZoom: number } {
  const cover = Math.max(winW / bounds.width, winH / bounds.height);
  const maxFromAvatar = avatarScreenZoomCap(avatarSize, winW, winH);
  if (mode === 'contain') {
    const contain = Math.min(winW / bounds.width, winH / bounds.height);
    const minZoom = contain;
    const minMobileMaxZoom = (MIN_AVATAR_SCREEN_PX * 2.5) / avatarSize;
    const maxZoom = Math.max(minZoom, maxFromAvatar, minMobileMaxZoom);
    return { cover, minZoom, maxZoom };
  }
  const minZoom = cover;
  const maxZoom = Math.max(minZoom, maxFromAvatar);
  return { cover, minZoom, maxZoom };
}

/** Clamp viewport pan so the scaled room stays reachable (supports dynamic bounds). */
export function clampPan(
  pan: PanVec,
  scale: number,
  bounds: RoomBounds = defaultRoomBounds(),
  bleed = panBleed,
  frame: 'visible' | 'window' = 'visible',
  centerFittingAxes = false,
): PanVec {
  const { width, height } =
    frame === 'window'
      ? { width: Math.max(160, window.innerWidth), height: Math.max(160, window.innerHeight) }
      : visibleViewport();
  const contentX = bounds.origin.x * scale;
  const contentY = bounds.origin.y * scale;
  const contentW = bounds.size.x * scale;
  const contentH = bounds.size.y * scale;

  const minX = width - contentX - contentW - bleed;
  const maxX = -contentX + bleed;
  const minY = height - contentY - contentH - bleed;
  const maxY = -contentY + bleed;

  const x =
    centerFittingAxes && contentW <= width
      ? (width - contentW) / 2 - contentX
      : Math.max(Math.min(minX, maxX), Math.min(Math.max(minX, maxX), pan.x));
  const y =
    centerFittingAxes && contentH <= height
      ? (height - contentH) / 2 - contentY
      : Math.max(Math.min(minY, maxY), Math.min(Math.max(minY, maxY), pan.y));

  return { x, y };
}

/** Pan so the local avatar is centered in the visible viewport (not the raw window). */
export function initialPanCenterOnUser(userPos: PanVec, scale = defaultScale): PanVec {
  const { width, height } = visibleViewport();
  const centerX = viewportChrome.left + width / 2;
  const centerY = viewportChrome.top + height / 2;
  return {
    x: centerX - (userPos.x + userSize.x / 2) * scale,
    y: centerY - (userPos.y + userSize.y / 2) * scale,
  };
}
