import { nextTick } from 'vue';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '@/stores/authStore';
import UserProfilePopover from './UserProfilePopover.vue';

describe('UserProfilePopover', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
  });

  it('fetches and copies the tokenized calendar feed URL', async () => {
    const auth = useAuthStore();
    auth.user = {
      id: 'user-1',
      email: 'alice@example.com',
      displayName: 'Alice',
      avatarUrl: null,
      googleLinked: false,
    };

    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          feedUrl: 'https://meet.example.com/api/calendar/feed/user-1.ics?token=tok-123',
        }),
      }),
    );

    const wrapper = mount(UserProfilePopover);
    await flushPromises();

    const urlInput = wrapper.find('.urlInput').element as HTMLInputElement;
    expect(urlInput.value).toBe('https://meet.example.com/api/calendar/feed/user-1.ics?token=tok-123');

    await wrapper.find('.copyBtn').trigger('click');
    expect(writeText).toHaveBeenCalledWith('https://meet.example.com/api/calendar/feed/user-1.ics?token=tok-123');
    expect(wrapper.find('.copyBtn').text()).toBe('Copied');

    wrapper.unmount();
  });

  it('handles unauthenticated state, failed feed fetch, and profile actions', async () => {
    const auth = useAuthStore();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));

    const unauthWrapper = mount(UserProfilePopover);
    await flushPromises();
    await unauthWrapper.find('.copyBtn').trigger('click');
    expect((unauthWrapper.find('.urlInput').element as HTMLInputElement).value).toBe('');
    unauthWrapper.unmount();

    auth.user = {
      id: 'user-2',
      email: 'bob@example.com',
      displayName: 'Bob',
      avatarUrl: 'https://example.com/a.png',
      googleLinked: true,
    };
    auth.updateProfile = vi.fn().mockResolvedValue(undefined);
    auth.logout = vi.fn().mockResolvedValue(undefined);

    const wrapper = mount(UserProfilePopover);
    await flushPromises();

    await wrapper.find('#profName').setValue('   ');
    await wrapper.find('form').trigger('submit.prevent');
    expect(wrapper.find('.error').text()).toBe('Display Name cannot be empty.');

    await wrapper.find('#profName').setValue('Bobby');
    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();
    expect(wrapper.find('.success').text()).toBe('Profile updated successfully!');

    auth.updateProfile = vi.fn().mockRejectedValue(new Error('Save failed'));
    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();
    expect(wrapper.find('.error').text()).toBe('Save failed');

    await wrapper.find('.logoutBtn').trigger('click');
    await nextTick();
    expect(wrapper.emitted('close')).toBeTruthy();
    wrapper.unmount();
  });

  it('handles Google Calendar linking and non-ok feed responses', async () => {
    const auth = useAuthStore();
    auth.user = {
      id: 'user-3',
      email: 'cara@example.com',
      displayName: 'Cara',
      avatarUrl: null,
      googleLinked: false,
    };
    auth.linkGoogleCalendar = vi.fn().mockRejectedValue(new Error('OAuth error'));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({}),
      }),
    );

    const wrapper = mount(UserProfilePopover);
    await flushPromises();
    expect((wrapper.find('.urlInput').element as HTMLInputElement).value).toBe('');

    await wrapper.find('.linkBtn').trigger('click');
    await flushPromises();
    expect(wrapper.find('.error').text()).toBe('Failed to initiate Google link.');

    await wrapper.find('.closeBtn').trigger('click');
    expect(wrapper.emitted('close')).toBeTruthy();
    wrapper.unmount();
  });
});