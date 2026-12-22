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
});
