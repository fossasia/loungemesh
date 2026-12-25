import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { addRemoteAudio, setupE2EMocks, setE2EPeerId } from './mockJitsi';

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

async function dragLocalPeer(page: Page, deltaX: number, deltaY = 0) {
  const surface = page.locator('.local .dragSurface');
  await expect(surface).toBeVisible();
  const box = await surface.boundingBox();
  if (!box) throw new Error('missing drag surface box');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + deltaX, cy + deltaY, { steps: 12 });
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
      const aliceTile = '#peer-alice.userContainer';
      const remoteTile = bob.locator(aliceTile);
      await expect(remoteTile).toBeVisible({ timeout: 20000 });
      const playback = await addRemoteAudio(bob, 'peer-alice');
      const appliedGain = () => playback.evaluate((node) => node.gain.value);

      // DOMRects and mouse deltas are both in viewport pixels. One rendered
      // avatar width corresponds to one sphere diameter at the current zoom.
      async function placeBob(diameters: number) {
        // The tile is visible while its entrance animation still scales its bounds.
        await expect.poll(() => remoteTile.evaluate((tile) =>
          tile.getAnimations().every((animation) => animation.playState === 'finished'),
        )).toBe(true);
        const remote = await remoteTile.boundingBox();
        const local = await bob.locator('.local.userContainer').boundingBox();
        if (!remote || !local) throw new Error('missing participant positions');
        await dragLocalPeer(bob, remote.x - local.x + diameters * remote.width, remote.y - local.y);
      }
      await placeBob(3);
      await expect.poll(() => remoteProximityVolume(bob, 'peer-alice')).toBeLessThan(0.04);
      await expect.poll(appliedGain).toBeLessThan(0.04);
      await placeBob(1);
      await expect.poll(() => remoteProximityVolume(bob, 'peer-alice')).toBeGreaterThan(0.4);
      await expect.poll(appliedGain).toBeGreaterThan(0.4);

      // Move Alice away and wait for both the position and the audio worker.
      const before = await worldPosLeft(bob, aliceTile);
      const surface = await alice.locator('.local.userContainer').boundingBox();
      if (!surface) throw new Error('missing local avatar');
      await dragLocalPeer(alice, -2 * surface.width);
      await expect.poll(() => worldPosLeft(bob, aliceTile)).not.toBe(before);
      await expect.poll(() => remoteProximityVolume(bob, 'peer-alice'), { timeout: 10000 }).toBeLessThan(0.04);
      await expect.poll(appliedGain).toBeLessThan(0.04);
    } finally {
      await context.close();
    }
  });
});
