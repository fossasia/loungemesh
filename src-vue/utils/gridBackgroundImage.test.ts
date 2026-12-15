import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GRID_BACKGROUND_REQUIREMENTS } from '@/constants/roomBackground';
import {
  encodeGridBackgroundForSync,
  floorplanDimensionError,
  gridBackgroundRequirementsHint,
  GridBackgroundError,
  isAcceptedGridBackgroundFile,
  minEncodedLongestEdge,
  processGridBackgroundFile,
} from './gridBackgroundImage';

const mockImageSize = { width: 1920, height: 1080 };

class MockImage {
  naturalWidth = mockImageSize.width;
  naturalHeight = mockImageSize.height;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _fail = false;

  constructor(fail = false) {
    this._fail = fail;
  }

  set src(_value: string) {
    queueMicrotask(() => {
      if (this._fail) this.onerror?.();
      else this.onload?.();
    });
  }
}

function installImageMock(fail = false) {
  vi.stubGlobal(
    'Image',
    class extends MockImage {
      constructor() {
        super(fail);
      }
    },
  );
}

describe('gridBackgroundImage', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:test'),
      revokeObjectURL: vi.fn(),
    });
    installImageMock();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation((type?: string) => {
      if (type === 'image/webp') return 'data:image/webp;base64,abc';
      if (type === 'image/png') return 'data:image/png;base64,png';
      return 'data:image/jpeg;base64,abc';
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('describes upload requirements', () => {
    expect(gridBackgroundRequirementsHint()).toContain('aspect ratio');
    expect(gridBackgroundRequirementsHint()).toContain('1080px');
    expect(gridBackgroundRequirementsHint()).toContain('every device');
    expect(floorplanDimensionError(1920, 1080)).toBeNull();
    expect(floorplanDimensionError(800, 600)).toContain('1080px');
    expect(floorplanDimensionError(3000, 1080)).toContain('2:1');
    expect(floorplanDimensionError(0, 1080)).toContain('Could not read');
    expect(minEncodedLongestEdge(1920, 1080)).toBe(1280);
  });

  it('accepts jpg, png, and webp files by mime type or extension', () => {
    expect(isAcceptedGridBackgroundFile(new File([], 'bg.jpg', { type: 'image/jpg' }))).toBe(true);
    expect(isAcceptedGridBackgroundFile(new File([], 'bg.jpg', { type: '' }))).toBe(true);
    expect(isAcceptedGridBackgroundFile(new File([], 'bg.jpeg', { type: 'image/jpeg' }))).toBe(true);
    expect(isAcceptedGridBackgroundFile(new File([], 'bg.png', { type: 'image/png' }))).toBe(true);
    expect(isAcceptedGridBackgroundFile(new File([], 'bg.webp', { type: 'image/webp' }))).toBe(true);
  });

  it('rejects images that are too small or too wide', async () => {
    mockImageSize.width = 800;
    mockImageSize.height = 600;
    const small = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    await expect(processGridBackgroundFile(small)).rejects.toThrow('1080px');

    mockImageSize.width = 3000;
    mockImageSize.height = 1080;
    const wide = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    await expect(processGridBackgroundFile(wide)).rejects.toThrow('2:1');
    mockImageSize.width = 1920;
    mockImageSize.height = 1080;
  });

  it('rejects unsupported file types and oversized uploads', async () => {
    const file = new File(['gif'], 'bg.gif', { type: 'image/gif' });
    await expect(processGridBackgroundFile(file)).rejects.toBeInstanceOf(GridBackgroundError);

    const huge = new File([new Uint8Array(GRID_BACKGROUND_REQUIREMENTS.maxFileBytes + 1)], 'big.jpg', {
      type: 'image/jpeg',
    });
    await expect(processGridBackgroundFile(huge)).rejects.toThrow('under');
  });

  it('processes valid images into WebP and preserves alpha for PNG/WebP', async () => {
    const ctx = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(ctx as never);

    const jpg = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    await expect(processGridBackgroundFile(jpg)).resolves.toBe('data:image/webp;base64,abc');
    expect(ctx.fillRect).toHaveBeenCalled();

    ctx.fillRect.mockClear();
    const png = new File(['img'], 'bg.png', { type: 'image/png' });
    await expect(processGridBackgroundFile(png)).resolves.toBe('data:image/webp;base64,abc');
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it('falls back to PNG for alpha images and JPEG for opaque images when WebP is unsupported', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation((type?: string) => {
      if (type === 'image/webp') return 'data:image/png;base64,fallback';
      if (type === 'image/png') return 'data:image/png;base64,alpha';
      return 'data:image/jpeg;base64,opaque';
    });

    const png = new File(['img'], 'logo.png', { type: 'image/png' });
    await expect(processGridBackgroundFile(png)).resolves.toBe('data:image/png;base64,alpha');

    const jpg = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
    await expect(processGridBackgroundFile(jpg)).resolves.toBe('data:image/jpeg;base64,opaque');
  });

  it('rejects unreadable images', async () => {
    installImageMock(true);
    const file = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    await expect(processGridBackgroundFile(file)).rejects.toThrow('Could not read');
  });

  it('rejects when canvas context is unavailable', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const file = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    await expect(processGridBackgroundFile(file)).rejects.toThrow('Could not process');
  });

  it('rejects when encoded output stays too large', async () => {
    const hugeData = `data:image/webp;base64,${'a'.repeat(GRID_BACKGROUND_REQUIREMENTS.maxPersistBytes + 1)}`;
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(hugeData);
    const file = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    await expect(processGridBackgroundFile(file)).rejects.toThrow('too detailed');
  });

  it('skips failed encodes and keeps trying lower quality', async () => {
    const toDataUrl = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockImplementationOnce(() => {
        throw new Error('encode failed');
      })
      .mockReturnValue('data:image/webp;base64,small');
    const file = new File(['img'], 'bg.jpg', { type: 'image/jpeg' });
    await expect(processGridBackgroundFile(file)).resolves.toBe('data:image/webp;base64,small');
    expect(toDataUrl).toHaveBeenCalledTimes(2);
  });

  it('downscales when early encodes exceed the sync budget', async () => {
    const huge = `data:image/webp;base64,${'a'.repeat(GRID_BACKGROUND_REQUIREMENTS.maxSyncBytes + 1)}`;
    const small = 'data:image/webp;base64,ok';
    let calls = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => {
      calls += 1;
      return calls <= GRID_BACKGROUND_REQUIREMENTS.syncQualitySteps.length ? huge : small;
    });
    const img = new MockImage() as unknown as HTMLImageElement;
    expect(encodeGridBackgroundForSync(img)).toBe(small);
    expect(calls).toBeGreaterThan(GRID_BACKGROUND_REQUIREMENTS.syncQualitySteps.length);
  });
});
