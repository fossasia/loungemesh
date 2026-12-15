import { GRID_BACKGROUND_REQUIREMENTS } from '@/constants/roomBackground';

export class GridBackgroundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GridBackgroundError';
  }
}

function formatKb(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new GridBackgroundError('Could not read the image file.'));
    };
    img.src = url;
  });
}

function fileHasAlphaChannel(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    file.type === 'image/png' ||
    file.type === 'image/webp' ||
    lower.endsWith('.png') ||
    lower.endsWith('.webp')
  );
}

function drawToCanvas(
  img: HTMLImageElement,
  maxDimension: number,
  preserveAlpha = false,
): HTMLCanvasElement {
  const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new GridBackgroundError('Could not process the image.');
  if (!preserveAlpha) {
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  quality: number,
  preserveAlpha = false,
): string | null {
  try {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp && webp.startsWith('data:image/webp')) return webp;
    if (preserveAlpha) {
      return canvas.toDataURL('image/png');
    }
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return null;
  }
}

function fitsSyncBudget(dataUrl: string | null, maxBytes: number): dataUrl is string {
  return !!dataUrl && dataUrl.length <= maxBytes;
}

export type GridBackgroundEncodeLimits = {
  maxDimension: number;
  minSyncDimension: number;
  maxSyncBytes: number;
  syncQualitySteps: readonly number[];
  syncDimensionScale: number;
};

/** Try progressively smaller sizes and lower quality until the payload fits the byte budget. */
export function encodeGridBackgroundForSync(
  img: HTMLImageElement,
  limits: GridBackgroundEncodeLimits = GRID_BACKGROUND_REQUIREMENTS,
  preserveAlpha = false,
): string | null {
  const { maxDimension, minSyncDimension, maxSyncBytes, syncQualitySteps, syncDimensionScale } =
    limits;

  for (
    let maxDim: number = maxDimension;
    maxDim >= minSyncDimension;
    maxDim = Math.max(minSyncDimension, Math.round(maxDim * syncDimensionScale))
  ) {
    const canvas = drawToCanvas(img, maxDim, preserveAlpha);
    for (const quality of syncQualitySteps) {
      const dataUrl = encodeCanvas(canvas, quality, preserveAlpha);
      if (fitsSyncBudget(dataUrl, maxSyncBytes)) return dataUrl;
    }
    if (maxDim === minSyncDimension) break;
  }

  return null;
}

export function floorplanDimensionError(width: number, height: number): string | null {
  const { minSourceShortEdge, maxAspectRatio } = GRID_BACKGROUND_REQUIREMENTS;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 'Could not read the image file.';
  }
  const shortEdge = Math.min(width, height);
  const longEdge = Math.max(width, height);
  if (shortEdge < minSourceShortEdge) {
    return `Image must be at least ${minSourceShortEdge}px on the shorter side.`;
  }
  if (longEdge / shortEdge > maxAspectRatio) {
    return `Image aspect ratio must be at most ${maxAspectRatio}:1.`;
  }
  return null;
}

/** Longest edge that still keeps the encoded short edge at the quality floor. */
export function minEncodedLongestEdge(width: number, height: number): number {
  const shortEdge = Math.min(width, height);
  const longEdge = Math.max(width, height);
  return Math.ceil(GRID_BACKGROUND_REQUIREMENTS.minEncodedShortEdge * (longEdge / shortEdge));
}

export function isAcceptedGridBackgroundFile(file: File): boolean {
  const { formats, extensions } = GRID_BACKGROUND_REQUIREMENTS;
  if (formats.includes(file.type as (typeof formats)[number])) return true;
  const lower = file.name.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

/** Resize and encode an uploaded room floorplan while preserving aspect ratio, alpha, and HiDPI sharpness. */
export async function processGridBackgroundFile(
  file: File,
  maxBytes: number = GRID_BACKGROUND_REQUIREMENTS.maxPersistBytes,
): Promise<string> {
  const {
    formatLabels,
    maxFileBytes,
    maxDimension,
    minSyncDimension,
    persistQualitySteps,
    syncQualitySteps,
    syncDimensionScale,
  } = GRID_BACKGROUND_REQUIREMENTS;

  if (!isAcceptedGridBackgroundFile(file)) {
    throw new GridBackgroundError(`Use ${formatLabels}.`);
  }
  if (file.size > maxFileBytes) {
    throw new GridBackgroundError(`Image must be under ${formatKb(maxFileBytes)}.`);
  }

  const preserveAlpha = fileHasAlphaChannel(file);
  const img = await loadImageFromFile(file);
  const dimensionError = floorplanDimensionError(img.naturalWidth, img.naturalHeight);
  if (dimensionError) throw new GridBackgroundError(dimensionError);
  const dataUrl = encodeGridBackgroundForSync(
    img,
    {
      maxDimension,
      minSyncDimension: Math.max(minSyncDimension, minEncodedLongestEdge(img.naturalWidth, img.naturalHeight)),
      maxSyncBytes: maxBytes,
      syncQualitySteps: [...persistQualitySteps, ...syncQualitySteps],
      syncDimensionScale,
    },
    preserveAlpha,
  );
  if (dataUrl) return dataUrl;

  throw new GridBackgroundError(
    'Image is too detailed after processing — try a simpler or smaller file.',
  );
}

export function gridBackgroundRequirementsHint(): string {
  const { formatLabels, maxFileBytes, minSourceShortEdge, maxAspectRatio } = GRID_BACKGROUND_REQUIREMENTS;
  return `Short side at least ${minSourceShortEdge}px, aspect ratio at most ${maxAspectRatio}:1. ${formatLabels} (max ${formatKb(maxFileBytes)}). The same shape is shared on every device.`;
}
