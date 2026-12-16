export const GRID_BACKGROUND_REQUIREMENTS = {
  /** Longest edge on first encode pass (busy images are downscaled further if needed). */
  maxDimension: 2048,
  /** Smallest longest edge tried before giving up on the XMPP fallback encoder. */
  minSyncDimension: 320,
  /** Source images must be at least this long on the shorter side. */
  minSourceShortEdge: 1080,
  /** Long edge divided by short edge. Square logos and 16:9 floors pass. */
  maxAspectRatio: 2,
  /** Do not encode a floorplan below this short edge. */
  minEncodedShortEdge: 720,
  /** Raw upload limit before resizing. */
  maxFileBytes: 2 * 1024 * 1024,
  /** High-DPI target max data-url length for API persistence (fits within Express 2mb limit). */
  maxPersistBytes: 1_200_000,
  /** Target max data-url length for XMPP chunk fallback (includes base64 overhead). */
  maxSyncBytes: 400_000,
  /** Quality steps for API persistence (high-DPI sharpness). */
  persistQualitySteps: [0.92, 0.86, 0.8, 0.72, 0.64] as const,
  /** JPEG/WebP quality steps for XMPP chunk fallback. */
  syncQualitySteps: [0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25] as const,
  /** Factor applied between size passes when the image is still too large. */
  syncDimensionScale: 0.75,
  formats: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'] as const,
  extensions: ['.png', '.jpg', '.jpeg', '.webp'] as const,
  formatLabels: 'PNG, JPEG, JPG, or WebP',
} as const;

/** Canonical longest edge (in world units) for a room floorplan background. */
export const BACKGROUND_WORLD_SPAN = 3200;

/** Minimum short edge (in world units) so extreme aspect-ratio diagrams still fit 200x200 avatars. */
export const BACKGROUND_MIN_SHORT_EDGE = 400;

/** Typical booth lane width on a 1920px-wide hall diagram. */
export const FLOORPLAN_BOOTH_IMAGE_WIDTH_PX = 200;
export const FLOORPLAN_REFERENCE_WIDTH_PX = 1920;
/** How many default (200px) discs fit across one booth at cover zoom. */
export const FLOORPLAN_BOOTH_CAPACITY = 5;

export const NOTES_TEMPLATE_REQUIREMENTS = {
  maxFileBytes: 256 * 1024,
  extensions: ['.md', '.markdown', '.txt'] as const,
} as const;
