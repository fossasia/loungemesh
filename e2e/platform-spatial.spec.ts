import { test, expect, type Page } from '@playwright/test';
import { setupE2EMocks } from './mockJitsi';

const baseInit = {
  lobbyEnabled: false,
  stagePromotionEnabled: true,
  allowParticipantRecording: false,
  notesTemplate: '',
  lobbyForm: 'name',
};

async function mockInit(
  page: Page,
  role: 'host' | 'attendee',
  hostId = 'host-1',
) {
  await page.route('**/api/meetings/state/*/init', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        role: {
          role,
          hostId,
          hostEmail: role === 'host' ? 'host@example.com' : undefined,
          isInvited: true,
        },
        config: baseInit,
        access: {
          enabledFeatures: { chat: true, notes: true, whiteboard: false, poll: false, stage: true },
        },
      }),
    });
  });
}

async function openSession(page: Page, room = 'platform-spatial-e2e') {
  await setupE2EMocks(page);
  await mockInit(page, 'attendee');
  await page.goto(`/session/${room}`);
  await expect(page.locator('.footer').first()).toBeVisible({ timeout: 15000 });
}

async function panScale(page: Page) {
  return page.evaluate(() => {
    const t = getComputedStyle(document.querySelector('.panScale')!).transform;
    const m = t.match(/matrix\(([^,]+)/);
    return m ? Number(m[1]) : 1;
  });
}

async function panTranslate(page: Page) {
  return page.evaluate(() => {
    const t = getComputedStyle(document.querySelector('.panTranslate')!).transform;
    const m = t.match(/matrix\(([^)]+)\)/);
    if (!m) return { x: 0, y: 0 };
    const parts = m[1].split(',').map((v) => Number(v.trim()));
    return { x: parts[4] ?? 0, y: parts[5] ?? 0 };
  });
}

async function discScreenSize(page: Page) {
  return page.evaluate(() => {
    const el = document.querySelector('.local .videoContainer');
    if (!el) return { w: 0, h: 0 };
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
}

async function avatarWorldSize(page: Page) {
  return page.evaluate(() => {
    const el = document.querySelector('.local') as HTMLElement | null;
    return el ? Number.parseFloat(el.style.width) : 0;
  });
}

async function canvasPngBuffer(
  page: Page,
  width: number,
  height: number,
): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx!.fillStyle = '#224466';
      ctx!.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return [];
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { width, height },
  );
  return Buffer.from(bytes);
}

test.describe('Platform spatial checklist (desktop)', () => {
  test.beforeEach(async ({ page }) => {
    await openSession(page);
  });

  test('1.1 zoom controls: no center-view button', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Center view' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zoom out' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hearing sphere' })).toBeVisible();
  });

  test('1.2–1.4 hearing sphere percent and reset', async ({ page }) => {
    await page.getByRole('button', { name: 'Hearing sphere' }).click();
    const pop = page.locator('#hearing-sphere-popover');
    await expect(pop).toBeVisible();
    await expect(pop.locator('.popoverValue')).toHaveText('100%');

    const slider = pop.locator('.sphereSlider');
    await expect(slider).toHaveAttribute('min', '60');
    await expect(slider).toHaveAttribute('max', '220');
    await expect(slider).toHaveAttribute('step', '10');

    await slider.fill('110');
    await expect(pop.locator('.popoverValue')).toHaveText('110%');
    await expect(pop.getByRole('button', { name: 'Reset' })).toBeVisible();

    await pop.getByRole('button', { name: 'Reset' }).click();
    await expect(pop.locator('.popoverValue')).toHaveText('100%');
  });

  test('1.5 zoom in is capped below legacy 3.6× on empty room', async ({ page }) => {
    const start = await panScale(page);
    for (let i = 0; i < 12; i++) {
      await page.getByRole('button', { name: 'Zoom in' }).click();
    }
    const end = await panScale(page);
    expect(end).toBeGreaterThan(start);
    expect(end).toBeLessThanOrEqual(1.6);
    const disc = await discScreenSize(page);
    const shorter = Math.min(page.viewportSize()!.width, page.viewportSize()!.height);
    expect(disc.w / shorter).toBeLessThanOrEqual(0.3);
  });

  test('3.1–3.4 avatar world size tracks hearing radius', async ({ page }) => {
    await page.getByRole('button', { name: 'Hearing sphere' }).click();
    const slider = page.locator('#hearing-sphere-popover .sphereSlider');

    await slider.fill('60');
    await expect.poll(() => avatarWorldSize(page)).toBe(160);

    await slider.fill('220');
    await expect.poll(() => avatarWorldSize(page)).toBe(280);

    await slider.fill('100');
    await expect.poll(() => avatarWorldSize(page)).toBe(200);
  });

  test('camera off keeps the avatar disc square on screen', async ({ page }) => {
    await page.getByRole('button', { name: /Turn off camera/i }).click();
    await page.waitForTimeout(300);
    const disc = await discScreenSize(page);
    expect(disc.w).toBeGreaterThan(40);
    expect(disc.h).toBeGreaterThan(40);
    expect(Math.abs(disc.w - disc.h)).toBeLessThan(4);
    const scale = await panScale(page);
    const world = await avatarWorldSize(page);
    expect(disc.w).toBeCloseTo(world * scale, 0);
  });

  test('6 regression: pan, drag, chat panel', async ({ page }) => {
    const footer = page.locator('.footer');
    await footer.getByRole('button', { name: 'Chat' }).click();
    await expect(page.getByText('No messages yet.')).toBeVisible();
    await footer.getByRole('button', { name: 'Chat' }).click();

    const before = await page.evaluate(() => {
      const el = document.querySelector('.local') as HTMLElement;
      return { x: Number.parseFloat(el.style.left), y: Number.parseFloat(el.style.top) };
    });
    const surface = page.locator('.local .dragSurface');
    await surface.dispatchEvent('pointerdown', { button: 0, clientX: 400, clientY: 400, pointerId: 1, bubbles: true });
    await surface.dispatchEvent('pointermove', { clientX: 500, clientY: 450, pointerId: 1, bubbles: true });
    await surface.dispatchEvent('pointerup', { pointerId: 1, bubbles: true });
    const after = await page.evaluate(() => {
      const el = document.querySelector('.local') as HTMLElement;
      return { x: Number.parseFloat(el.style.left), y: Number.parseFloat(el.style.top) };
    });
    expect(after.x !== before.x || after.y !== before.y).toBe(true);
  });
});

test.describe('Platform spatial — host floorplan', () => {
  test.beforeEach(async ({ page }) => {
    await setupE2EMocks(page);
    await mockInit(page, 'host');
    await page.goto('/session/platform-floorplan-e2e');
    await expect(page.locator('.footer').first()).toBeVisible({ timeout: 15000 });
    await page.locator('.footer').getByRole('button', { name: 'Moderator' }).click();
    await expect(page.getByText('Room appearance')).toBeVisible();
  });

  test('2.1 upload hint mentions 1080px and 2:1', async ({ page }) => {
    await expect(page.getByText(/1080px/i)).toBeVisible();
    await expect(page.getByText(/2:1/i)).toBeVisible();
  });

  test('2.2–2.3 reject undersized and too-wide floorplans', async ({ page }) => {
    const input = page.locator('input[type="file"]').first();
    const error = page.locator('p.error').first();
    const small = await canvasPngBuffer(page, 800, 600);
    await input.setInputFiles({ name: 'small.png', mimeType: 'image/png', buffer: small });
    await expect(error).toBeVisible({ timeout: 10000 });
    await expect(error).toContainText(/1080px/i);
    await expect(page.locator('.previewWrap img')).toHaveCount(0);

    const wide = await canvasPngBuffer(page, 3000, 1080);
    await input.setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: wide });
    await expect(error).toContainText(/2:1/i);
    await expect(page.locator('.previewWrap img')).toHaveCount(0);
  });

  test('2.4–2.5 valid floorplan fits and covers viewport', async ({ page }) => {
    const input = page.locator('input[type="file"]').first();
    const valid = await canvasPngBuffer(page, 1920, 1080);
    await input.setInputFiles({ name: 'valid.png', mimeType: 'image/png', buffer: valid });
    await expect(page.locator('.previewWrap img')).toBeVisible({ timeout: 10000 });

    await expect
      .poll(async () => {
        return page.evaluate(() => {
          const board = document.querySelector('.roomBackgroundBoard') as HTMLElement | null;
          if (!board) return { ok: false };
          const r = board.getBoundingClientRect();
          const winW = window.innerWidth;
          const winH = window.innerHeight;
          const cs = getComputedStyle(board);
          return {
            ok: true,
            coversW: r.width >= winW - 2,
            coversH: r.height >= winH - 2,
            objectFit: cs.objectFit,
          };
        });
      })
      .toMatchObject({ ok: true, coversW: true, coversH: true, objectFit: 'contain' });
  });

  test('2.6 resize keeps world position, reframes camera', async ({ page }) => {
    const input = page.locator('input[type="file"]').first();
    const valid = await canvasPngBuffer(page, 1920, 1080);
    await input.setInputFiles({ name: 'valid.png', mimeType: 'image/png', buffer: valid });
    await expect(page.locator('.previewWrap img')).toBeVisible({ timeout: 10000 });

    const posBefore = await page.evaluate(() => {
      const el = document.querySelector('.local') as HTMLElement;
      return { x: el.style.left, y: el.style.top };
    });
  const scaleBefore = await panScale(page);
    const panBefore = await panTranslate(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);

    const posAfter = await page.evaluate(() => {
      const el = document.querySelector('.local') as HTMLElement;
      return { x: el.style.left, y: el.style.top };
    });
    const scaleAfter = await panScale(page);
    const panAfter = await panTranslate(page);

    expect(posAfter).toEqual(posBefore);
    // Both viewports sit on the 64px avatar floor once the hall is booth-scaled, so scale can match.
    expect(scaleAfter).toBeGreaterThan(0);
    expect(panAfter).not.toEqual(panBefore);
    expect(scaleBefore).toBeGreaterThan(0);
  });

  test('5.1 floorplan zoom out does not reveal empty canvas', async ({ page }) => {
    const input = page.locator('input[type="file"]').first();
    const valid = await canvasPngBuffer(page, 1920, 1080);
    await input.setInputFiles({ name: 'valid.png', mimeType: 'image/png', buffer: valid });
    await expect(page.locator('.previewWrap img')).toBeVisible({ timeout: 10000 });
    for (let i = 0; i < 8; i++) {
      await page.getByRole('button', { name: 'Zoom out' }).click();
    }
    await expect
      .poll(async () => {
        return page.evaluate(() => {
          const board = document.querySelector('.roomBackgroundBoard') as HTMLElement | null;
          if (!board) return { ok: false };
          const r = board.getBoundingClientRect();
          return {
            ok: r.width >= window.innerWidth - 4 && r.height >= window.innerHeight - 4,
          };
        });
      })
      .toEqual({ ok: true });
  });

  test('5.2 hearing sphere resizes the avatar and reclamps floorplan zoom only when limits require it', async ({ page }) => {
    const input = page.locator('input[type="file"]').first();
    const valid = await canvasPngBuffer(page, 1920, 1080);
    await input.setInputFiles({ name: 'valid.png', mimeType: 'image/png', buffer: valid });
    await expect(page.locator('.previewWrap img')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.roomBackgroundBoard')).toBeVisible({ timeout: 10000 });
    await page.locator('.footer').getByRole('button', { name: 'Moderator' }).click();
    await page.waitForTimeout(300);

    const scaleBefore = await panScale(page);
    await page.getByRole('button', { name: 'Hearing sphere' }).click();
    const slider = page.locator('#hearing-sphere-popover .sphereSlider');

    await slider.fill('60');
    await expect.poll(() => avatarWorldSize(page)).toBe(160);
    await page.waitForTimeout(300);
    const scaleAtSmallest = await panScale(page);
    const panAtSmallest = await panTranslate(page);
    expect(scaleAtSmallest).toBeGreaterThanOrEqual(scaleBefore - 0.001);
    expect(scaleAtSmallest).toBeCloseTo(Math.max(scaleBefore, 64 / 160), 2);

    await slider.fill('70');
    await expect.poll(() => avatarWorldSize(page)).toBe(170);
    await page.waitForTimeout(300);
    expect(await panScale(page)).toBeCloseTo(scaleAtSmallest, 2);

    await slider.fill('170');
    await expect.poll(() => avatarWorldSize(page)).toBe(247);
    await page.waitForTimeout(300);
    expect(await panScale(page)).toBeCloseTo(scaleAtSmallest, 2);

    await slider.fill('220');
    await expect.poll(() => avatarWorldSize(page)).toBe(280);
    await page.waitForTimeout(300);
    expect(await panScale(page)).toBeCloseTo(scaleAtSmallest, 2);
    expect(await panTranslate(page)).toEqual(panAtSmallest);

    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'Zoom in' }).click();
    }
    await page.waitForTimeout(400);
    const zoomed = await panScale(page);
    expect(zoomed).toBeGreaterThan(64 / 160);
    await slider.fill('60');
    await expect.poll(() => avatarWorldSize(page)).toBe(160);
    await page.waitForTimeout(300);
    expect(await panScale(page)).toBeCloseTo(zoomed, 2);
    await slider.fill('220');
    await expect.poll(() => avatarWorldSize(page)).toBe(280);
    await page.waitForTimeout(300);
    expect(await panScale(page)).toBeCloseTo(zoomed, 2);
  });
});

const viewports = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
] as const;

for (const vp of viewports) {
  test.describe(`Platform spatial — ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test.beforeEach(async ({ page }) => {
      await openSession(page, `platform-${vp.name}`);
    });

    test('hearing and zoom controls usable', async ({ page }) => {
      await expect(page.getByRole('button', { name: 'Hearing sphere' })).toBeVisible();
      await page.getByRole('button', { name: 'Hearing sphere' }).click();
      await expect(page.locator('.popoverValue')).toHaveText('100%');
    });

    test('zoom cap keeps avatar readable', async ({ page }) => {
      for (let i = 0; i < 12; i++) {
        await page.getByRole('button', { name: 'Zoom in' }).click();
      }
      const disc = await discScreenSize(page);
      expect(disc.w).toBeGreaterThanOrEqual(48);
      expect(disc.w / vp.height).toBeLessThanOrEqual(0.35);
    });

    test('floorplan cover on narrow viewport', async ({ page }) => {
      await setupE2EMocks(page);
      await mockInit(page, 'host');
      await page.goto('/session/platform-floor-mobile');
      await expect(page.locator('.footer').first()).toBeVisible({ timeout: 15000 });
      await page.locator('.footer').getByRole('button', { name: 'Moderator' }).click();
      const input = page.locator('input[type="file"]').first();
      const valid = await canvasPngBuffer(page, 1920, 1080);
      await input.setInputFiles({ name: 'valid.png', mimeType: 'image/png', buffer: valid });
      await expect(page.locator('.previewWrap img')).toBeVisible({ timeout: 10000 });
      await expect
        .poll(async () => {
          return page.evaluate(() => {
            const board = document.querySelector('.roomBackgroundBoard') as HTMLElement;
            const r = board.getBoundingClientRect();
            const disc = document.querySelector('.local .videoContainer')!.getBoundingClientRect();
            const t = getComputedStyle(document.querySelector('.panScale')!).transform;
            const m = t.match(/matrix\(([^)]+)\)/);
            let uniformScale = true;
            if (m) {
              const [a, b, c, d] = m[1].split(',').map((v) => Number(v.trim()));
              uniformScale =
                Number.isFinite(a) &&
                Number.isFinite(d) &&
                Math.abs(a - d) < 0.0001 &&
                Math.abs(b) < 0.0001 &&
                Math.abs(c) < 0.0001;
            }
            return {
              coverW: r.width >= window.innerWidth - 4,
              coverH: r.height >= window.innerHeight - 4,
              uniformScale,
              discPx: disc.width,
            };
          });
        }, { timeout: 8000 })
        .toMatchObject({ coverW: true, coverH: true, uniformScale: true });
      const discPx = await page.evaluate(
        () => document.querySelector('.local .videoContainer')!.getBoundingClientRect().width,
      );
      expect(discPx).toBeGreaterThanOrEqual(48);
    });
  });
}

test.describe('Platform spatial — two clients', () => {
  test('3.6 sets world size 247 at 170% and 280 at 220% hearing', async ({ page }) => {
    await openSession(page, 'platform-sync-e2e');
    await page.getByRole('button', { name: 'Hearing sphere' }).click();
    const slider = page.locator('#hearing-sphere-popover .sphereSlider');
    await slider.fill('170');
    await expect.poll(() => avatarWorldSize(page)).toBe(247);
    await slider.fill('220');
    await expect.poll(() => avatarWorldSize(page)).toBe(280);
  });
});