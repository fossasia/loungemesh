import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { setupE2EMocks, setE2EPeerId } from './mockJitsi';

const baseInit = {
  lobbyEnabled: false,
  stagePromotionEnabled: true,
  allowParticipantRecording: false,
  notesTemplate: '',
  lobbyForm: 'name',
};

async function mockInit(page: Page) {
  await page.route('**/api/meetings/state/*/init', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        role: { role: 'attendee', hostId: 'host-1', isInvited: true },
        config: baseInit,
        access: {
          enabledFeatures: { chat: true, notes: true, whiteboard: false, poll: false, stage: true },
        },
      }),
    });
  });
}

/** One browser context so both tabs share localStorage for the mock command bus. */
async function openPeerPair(
  context: BrowserContext,
  room: string,
  peerId: string,
) {
  const page = await context.newPage();
  await setE2EPeerId(page, peerId);
  await setupE2EMocks(page);
  await mockInit(page);
  await page.goto(`/session/${room}`);
  await expect(page.locator('.footer').first()).toBeVisible({ timeout: 15000 });
  return page;
}

async function avatarWorldSize(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    return el ? Number.parseFloat(el.style.width) : 0;
  }, selector);
}

async function worldPosLeft(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    return el ? el.style.left : '';
  }, selector);
}

async function dragLocalPeer(page: Page, deltaX: number) {
  const surface = page.locator('.local .dragSurface');
  await expect(surface).toBeVisible();
  const box = await surface.boundingBox();
  if (!box) throw new Error('missing drag surface box');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + deltaX, cy, { steps: 12 });
  await page.mouse.up();
}

/** Read conferenceStore user.volume via Pinia (prod build). */
async function remoteProximityVolume(page: Page, remoteId: string): Promise<number | null> {
  return page.evaluate((id) => {
    const provides = (
      document.querySelector('#app') as HTMLElement & {
        __vue_app__?: { _context: { provides: Record<PropertyKey, unknown> } };
      }
    ).__vue_app__?._context.provides;
    if (!provides) return null;
    let store: { users?: Record<string, { volume?: number }> } | undefined;
    for (const key of Reflect.ownKeys(provides)) {
      const candidate = provides[key as keyof typeof provides];
      if (
        candidate &&
        typeof candidate === 'object' &&
        '_s' in candidate &&
        (candidate as { _s: unknown })._s instanceof Map
      ) {
        store = (candidate as { _s: Map<string, typeof store> })._s.get('conference');
        break;
      }
    }
    const vol = store?.users?.[id]?.volume;
    return typeof vol === 'number' ? vol : null;
  }, remoteId);
}

test.describe('Spatial multipeer (mock Jitsi bus)', () => {
  test('3.7 hearing change on peer A updates avatar world size on peer B', async ({ browser }) => {
    const room = `spatial-sync-${Date.now()}`;
    const context = await browser.newContext();
    const alice = await openPeerPair(context, room, 'peer-alice');
    const bob = await openPeerPair(context, room, 'peer-bob');

    try {
      await expect(bob.locator('#peer-alice.userContainer')).toBeVisible({ timeout: 20000 });

      await alice.getByRole('button', { name: 'Hearing sphere' }).click();
      await alice.locator('#hearing-sphere-popover .sphereSlider').fill('170');

      await expect.poll(
        () => avatarWorldSize(alice, '.local.userContainer'),
        { timeout: 10000 },
      ).toBe(247);
      await expect.poll(
        () => avatarWorldSize(bob, '#peer-alice.userContainer'),
        { timeout: 15000 },
      ).toBe(247);
    } finally {
      await context.close();
    }
  });

  test('live position sync: drag on peer A moves remote tile on peer B', async ({ browser }) => {
    const room = `spatial-pos-${Date.now()}`;
    const context = await browser.newContext();
    const alice = await openPeerPair(context, room, 'peer-alice');
    const bob = await openPeerPair(context, room, 'peer-bob');

    try {
      await expect(bob.locator('#peer-alice.userContainer')).toBeVisible({ timeout: 20000 });
      const before = await worldPosLeft(bob, '#peer-alice.userContainer');
      await dragLocalPeer(alice, 220);
      await expect
        .poll(() => worldPosLeft(bob, '#peer-alice.userContainer'), { timeout: 15000 })
        .not.toBe(before);
    } finally {
      await context.close();
    }
  });

  test('4.x proximity gain reacts when peer distance changes', async ({ browser }) => {
    const room = `spatial-proximity-${Date.now()}`;
    const context = await browser.newContext();
    const alice = await openPeerPair(context, room, 'peer-alice');
    const bob = await openPeerPair(context, room, 'peer-bob');

    try {
      await expect(bob.locator('#peer-alice.userContainer')).toBeVisible({ timeout: 20000 });

      await expect
        .poll(() => remoteProximityVolume(bob, 'peer-alice'), { timeout: 15000 })
        .not.toBeNull();
      const startVol = (await remoteProximityVolume(bob, 'peer-alice'))!;

      // Wait for the gain to actually move after each drag, not just for a value to exist.
      const volumeChange = async () => Math.abs(((await remoteProximityVolume(bob, 'peer-alice')) ?? startVol) - startVol);
      let sawChange = false;
      for (const delta of [350, -500, 750, -900, 1100, -1200]) {
        await dragLocalPeer(alice, delta);
        sawChange = await expect
          .poll(volumeChange, { timeout: 3000 })
          .toBeGreaterThanOrEqual(0.04)
          .then(() => true, () => false);
        if (sawChange) break;
      }
      expect(sawChange).toBe(true);
    } finally {
      await context.close();
    }
  });
});