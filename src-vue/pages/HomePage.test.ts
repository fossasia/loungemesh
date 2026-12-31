import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { useAuthStore } from '@/stores/authStore';
import { flushPromises } from '@vue/test-utils';
import HomePage from './HomePage.vue';

const { getFullEmojiIndexSpy } = vi.hoisted(() => ({
  getFullEmojiIndexSpy: vi.fn(),
}));

vi.mock('@/utils/emojiMart', () => ({
  getFullEmojiIndex: getFullEmojiIndexSpy,
}));

describe('HomePage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    getFullEmojiIndexSpy.mockClear();
    vi.restoreAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('releases local media on mount', async () => {
    const local = useLocalStore();
    const stopSpy = vi.spyOn(local, 'stopAllLocalMedia');
    const { wrapper } = await mountWithApp(HomePage, { route: '/' });
    expect(stopSpy).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('prompts sign-in when an unsigned user tries to join a room that does not exist yet', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ role: 'attendee', hostId: null, isInvited: false }),
    } as Response);

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('new-room');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(auth.showAuthPrompt).toBe(true);
    expect(push).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('mounts and submits username and session for an existing room', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ role: 'attendee', hostId: 'host-1', isInvited: false }),
    } as Response);

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    expect(wrapper.text()).toContain('LoungeMesh');
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('my-room');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(useConferenceStore().displayName).toBe("Alex's Sphere");
    expect(push).toHaveBeenCalledWith('/session/my-room');
    wrapper.unmount();
  });

  it('ignores stale guest lookup responses after a newer submission', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;

    let resolveFirst!: (val: Response) => void;
    let resolveSecond!: (val: Response) => void;
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r; }));

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('alpha');
    await wrapper.find('form').trigger('submit');

    await inputs[1].setValue('beta');
    await wrapper.find('form').trigger('submit');

    resolveSecond({
      ok: true,
      json: async () => ({ role: 'attendee', hostId: 'host-2', isInvited: false }),
    } as Response);
    await flushPromises();
    expect(push).toHaveBeenCalledWith('/session/beta');

    resolveFirst({
      ok: true,
      json: async () => ({ role: 'attendee', hostId: null, isInvited: false }),
    } as Response);
    await flushPromises();
    expect(auth.showAuthPrompt).toBe(false);
    expect(push).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('invalidates guest lookup on auth change (during json parse) and on unmount (error path)', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;

    let resolveJson!: (val: unknown) => void;
    let rejectErr!: (err: Error) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.includes('/api/meetings/upcoming')) {
        return Promise.resolve({ ok: false, json: async () => [] } as Response);
      }
      if (url.includes('slow-json')) {
        return Promise.resolve({
          ok: true,
          json: () => new Promise((r) => { resolveJson = r; }),
        } as unknown as Response);
      }
      return new Promise((_r, rej) => { rejectErr = rej; });
    });

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('slow-json');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    // Signing in invalidates the in-flight lookup
    auth.isAuthenticated = true;
    await flushPromises();
    resolveJson({ role: 'attendee', hostId: null, isInvited: false });
    await flushPromises();
    expect(auth.showAuthPrompt).toBe(false);
    expect(push).not.toHaveBeenCalled();

    // Error after unmount must be ignored
    auth.isAuthenticated = false;
    await flushPromises();
    const inputs2 = wrapper.findAll('input[type="text"]');
    await inputs2[0].setValue('Alex');
    await inputs2[1].setValue('err-room');
    await wrapper.find('form').trigger('submit');
    wrapper.unmount();
    rejectErr(new Error('network'));
    await flushPromises();
    expect(push).not.toHaveBeenCalled();
  });

  it('falls back to navigating when the room lookup times out', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('timeout-room');
    await wrapper.find('form').trigger('submit');

    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(push).toHaveBeenCalledWith('/session/timeout-room');
    wrapper.unmount();
  });

  describe('signed-in Join Meeting card', () => {
    async function mountSignedIn() {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => [] }));
      const auth = useAuthStore();
      auth.loading = false;
      auth.isAuthenticated = true;
      auth.user = { displayName: 'Alex', email: 'alex@example.com' } as any;
      const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
      const push = vi.spyOn(router, 'push');
      const input = wrapper.find('.cardJoinInput');
      const button = wrapper.find('.cardJoinBtn');
      return { wrapper, push, input, button };
    }

    afterEach(() => vi.unstubAllGlobals());

    it('rejects a slash on click and on Enter, then clears the error on input', async () => {
      const { wrapper, push, input, button } = await mountSignedIn();
      await input.setValue('team/sync');

      await button.trigger('click');
      expect(push).not.toHaveBeenCalled();
      expect(wrapper.find('.cardJoinError').text()).toBe("Session name can't contain /");

      await input.trigger('keyup.enter');
      expect(push).not.toHaveBeenCalled();

      await input.setValue('team-sync');
      expect(wrapper.find('.cardJoinError').exists()).toBe(false);
      wrapper.unmount();
    });

    it('navigates for a valid name on click and on Enter', async () => {
      const { wrapper, push, input, button } = await mountSignedIn();
      await input.setValue('team-sync');

      await button.trigger('click');
      expect(push).toHaveBeenCalledWith('/session/team-sync');

      push.mockClear();
      await input.trigger('keyup.enter');
      expect(push).toHaveBeenCalledWith('/session/team-sync');
      wrapper.unmount();
    });
  });

  it('does not navigate when the guest session name contains a slash', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('team/sync');
    await wrapper.find('form').trigger('submit');
    expect(push).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("Session name can't contain /");
    wrapper.unmount();
  });

  it('preloads the chat-only full emoji index after 2000 ms', async () => {
    const { wrapper } = await mountWithApp(HomePage, { route: '/' });
    expect(getFullEmojiIndexSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(getFullEmojiIndexSpy).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('cancels the emoji preloader timer when unmounted', async () => {
    const { wrapper } = await mountWithApp(HomePage, { route: '/' });
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(2000);
    expect(getFullEmojiIndexSpy).not.toHaveBeenCalled();
  });

  it('ignores stale upcoming meetings responses after a newer refresh', async () => {
    let resolveFirst!: (val: Response) => void;
    let resolveSecond!: (val: Response) => void;
    let upcomingCall = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      if (String(input).includes('/api/meetings/upcoming')) {
        upcomingCall += 1;
        if (upcomingCall === 1) {
          return new Promise((r) => { resolveFirst = r; });
        }
        return new Promise((r) => { resolveSecond = r; });
      }
      return Promise.resolve({ ok: false, json: async () => ({}) } as Response);
    });

    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = true;
    auth.user = { id: 'host-1', displayName: 'Alex', email: 'alex@example.com' } as any;

    const { wrapper } = await mountWithApp(HomePage, { route: '/' });
    await flushPromises();
    expect(upcomingCall).toBe(1);

    // Trigger a newer refresh (simulating post-save refresh or next poll tick)
    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(upcomingCall).toBe(2);

    // Newer response resolves first
    resolveSecond({
      ok: true,
      json: async () => [
        {
          id: 'm-1',
          title: 'Updated Meeting',
          roomName: 'room-1',
          hostId: 'host-1',
          startTime: '2027-01-10T10:00:00.000Z',
          endTime: '2027-01-10T10:30:00.000Z',
          enforceLimit: true,
          recurrence: 'NONE',
          configs: null,
        },
      ],
    } as Response);
    await flushPromises();
    expect(wrapper.text()).toContain('Updated Meeting');

    // Older response resolves late and must not overwrite the newer list
    resolveFirst({
      ok: true,
      json: async () => [
        {
          id: 'm-1',
          title: 'Stale Meeting',
          roomName: 'room-1',
          hostId: 'host-1',
          startTime: '2027-01-10T10:00:00.000Z',
          endTime: '2027-01-10T10:30:00.000Z',
          enforceLimit: false,
          recurrence: 'NONE',
          configs: null,
        },
      ],
    } as Response);
    await flushPromises();
    expect(wrapper.text()).toContain('Updated Meeting');
    expect(wrapper.text()).not.toContain('Stale Meeting');
    wrapper.unmount();
  });

  it('still applies an older successful upcoming response when a newer poll is pending or fails', async () => {
    let resolveFirst!: (val: Response) => void;
    let resolveSecond!: (val: Response) => void;
    let upcomingCall = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      if (String(input).includes('/api/meetings/upcoming')) {
        upcomingCall += 1;
        if (upcomingCall === 1) {
          return new Promise((r) => { resolveFirst = r; });
        }
        return new Promise((r) => { resolveSecond = r; });
      }
      return Promise.resolve({ ok: false, json: async () => ({}) } as Response);
    });

    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = true;
    auth.user = { id: 'host-1', displayName: 'Alex', email: 'alex@example.com' } as any;

    const { wrapper } = await mountWithApp(HomePage, { route: '/' });
    await flushPromises();
    expect(upcomingCall).toBe(1);

    // Newer poll starts while request 1 is still pending, then fails (non-OK)
    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(upcomingCall).toBe(2);

    resolveSecond({ ok: false, json: async () => ({}) } as Response);
    await flushPromises();

    // Request 1 succeeds afterward and must still populate the list
    resolveFirst({
      ok: true,
      json: async () => [
        {
          id: 'm-slow',
          title: 'Slow Network Meeting',
          roomName: 'room-slow',
          hostId: 'host-1',
          startTime: '2027-01-10T10:00:00.000Z',
          endTime: '2027-01-10T10:30:00.000Z',
          enforceLimit: true,
          recurrence: 'NONE',
          configs: null,
        },
      ],
    } as Response);
    await flushPromises();
    expect(wrapper.text()).toContain('Slow Network Meeting');
    wrapper.unmount();
  });
});
