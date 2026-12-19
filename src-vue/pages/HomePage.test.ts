import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { useAuthStore } from '@/stores/authStore';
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

  it('mounts and submits username and session', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    expect(wrapper.text()).toContain('LoungeMesh');
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('my-room');
    await wrapper.find('form').trigger('submit');
    expect(useConferenceStore().displayName).toBe("Alex's Sphere");
    expect(push).toHaveBeenCalledWith('/session/my-room');
    wrapper.unmount();
  });

  it('encodes the session name so # and ? stay part of the room', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('team#design?v2');
    await wrapper.find('form').trigger('submit');
    expect(push).toHaveBeenCalledWith('/session/team%23design%3Fv2');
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
