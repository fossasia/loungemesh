import { BACKGROUND_MIN_SHORT_EDGE, BACKGROUND_WORLD_SPAN } from './roomBackground';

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

/** Center of a 200×200 sphere (world coordinates). */
export function sphereCenter(pos: PanVec): PanVec {
  return { x: pos.x + userSize.x / 2, y: pos.y + userSize.y / 2 };
}

/** True when two sphere bounding boxes overlap (same size as local/remote video circles). */
export function spheresOverlap(a: PanVec, b: PanVec, size = userSize): boolean {
  return !(
    a.x + size.x <= b.x ||
    b.x + size.x <= a.x ||
    a.y + size.y <= b.y ||
    b.y + size.y <= a.y
  );
}

function finitePositions(positions: PanVec[]): PanVec[] {
  return positions.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

/** Place a new sphere so its video circle does not overlap any existing sphere. */
export function spreadInitialUserPosition(
  existing: PanVec[],
  bounds: BackgroundBounds | null = null,
): PanVec {
  const others = finitePositions(existing);
  const base = bounds
    ? {
      x: bounds.x + bounds.width / 2 - userSize.x / 2,
      y: bounds.y + bounds.height / 2 - userSize.y / 2,
    }
    : roomCenter();
  if (others.length === 0) return clampPositionToBounds(base, bounds);

  const step = userSize.x;
  for (let attempt = 0; attempt < 96; attempt++) {
    const angle = attempt * 2.399963;
    const radius = step * (1.05 + attempt * 0.5);
    const candidate = clampPositionToBounds(
      {
        x: base.x + Math.cos(angle) * radius,
        y: base.y + Math.sin(angle) * radius,
      },
      bounds,
    );
    if (!others.some((p) => spheresOverlap(candidate, p))) return candidate;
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
  return {
    x: Math.round(minRoomSize.x / 2 - width / 2),
    y: Math.round(minRoomSize.y / 2 - height / 2),
    width,
    height,
  };
}

/** Clamp an avatar top-left world position so the 200×200 sphere stays inside active background bounds. */
export function clampPositionToBounds(pos: PanVec, bounds: BackgroundBounds | null): PanVec {
  if (!bounds) return pos;
  const minX = bounds.x;
  const maxX = Math.max(bounds.x, bounds.x + bounds.width - userSize.x);
  const minY = bounds.y;
  const maxY = Math.max(bounds.y, bounds.y + bounds.height - userSize.y);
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

/** Compute pan and scale to fit and center a background diagram inside the visible viewport. */
export function computeFitViewport(
  bounds: BackgroundBounds,
  winW = window.innerWidth,
  winH = window.innerHeight,
): { pan: PanVec; scale: number } {
  const pad = winW <= 480 ? 12 : 24;
  const horizInset = winW <= 480 ? pad : viewportChrome.left + pad;
  const availW = Math.max(160, winW - horizInset * 2);
  const availH = Math.max(160, winH - viewportChrome.top - viewportChrome.bottom - pad * 2);
  const rawScale = Math.min(availW / bounds.width, availH / bounds.height);
  const scale = Math.max(0.01, Math.min(maxScale, rawScale));
  const centerX = winW / 2;
  const centerY = viewportChrome.top + (winH - viewportChrome.top - viewportChrome.bottom) / 2;
  return {
    scale,
    pan: {
      x: centerX - (bounds.x + bounds.width / 2) * scale,
      y: centerY - (bounds.y + bounds.height / 2) * scale,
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

export function clampScale(scale: number, minAllowed: number = minScale): number {
  return Math.max(minAllowed, Math.min(maxScale, scale));
}

/** Clamp viewport pan so the scaled room stays reachable (supports dynamic bounds). */
export function clampPan(pan: PanVec, scale: number, bounds: RoomBounds = defaultRoomBounds()): PanVec {
  const { width, height } = visibleViewport();
  const contentX = bounds.origin.x * scale;
  const contentY = bounds.origin.y * scale;
  const contentW = bounds.size.x * scale;
  const contentH = bounds.size.y * scale;
  const bleed = panBleed;

  const minX = width - contentX - contentW - bleed;
  const maxX = -contentX + bleed;
  const minY = height - contentY - contentH - bleed;
  const maxY = -contentY + bleed;

  const xLo = Math.min(minX, maxX);
  const xHi = Math.max(minX, maxX);
  const yLo = Math.min(minY, maxY);
  const yHi = Math.max(minY, maxY);

  return {
    x: Math.max(xLo, Math.min(xHi, pan.x)),
    y: Math.max(yLo, Math.min(yHi, pan.y)),
  };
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
