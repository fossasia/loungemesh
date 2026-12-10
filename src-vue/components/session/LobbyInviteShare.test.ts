import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import LobbyInviteShare from './LobbyInviteShare.vue';

describe('LobbyInviteShare', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('toggles invite and share panes, validates and sends invites, and handles copy and native share', async () => {
    vi.useFakeTimers();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    const cmdSpy = vi.spyOn(engine, 'sendCommand');

    local.setMyID('mod-user');
    features.setHost('host-user');
    features.isVerifiedModerator = true;

    let resolveFetch!: (value: unknown) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: shareMock,
    });

    const { wrapper } = await mountWithApp(LobbyInviteShare, {
      props: { roomName: 'design-sync' },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="lobby-invite-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="lobby-share-card"]').exists()).toBe(false);

    // Open Add pane
    const addBtn = wrapper.find('[data-testid="lobby-add-btn"]');
    await addBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="lobby-invite-form"]').exists()).toBe(true);

    const emailInput = wrapper.find('#session-invite-emails');
    expect(emailInput.attributes('aria-describedby')).toBe('session-invite-hint');

    // Blur and submit invalid email
    await emailInput.trigger('blur');
    await emailInput.setValue('invalid-email');
    await wrapper.find('[data-testid="lobby-invite-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.find('#session-invite-error').text()).toContain('Invalid email address');
    expect(emailInput.attributes('aria-describedby')).toBe('session-invite-hint session-invite-error');

    // Submit valid email and observe loading state before fetch resolves
    await emailInput.setValue('alice@example.com');
    await emailInput.trigger('input');
    const formEl = wrapper.find('[data-testid="lobby-invite-form"]').element as HTMLFormElement;
    const resetSpy = vi.spyOn(formEl, 'reset');
    const submitPromise = wrapper.find('[data-testid="lobby-invite-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.find('.inviteSubmitBtn').text()).toBe('Sending…');
    expect((wrapper.find('.inviteSubmitBtn').element as HTMLButtonElement).disabled).toBe(true);

    resolveFetch({
      ok: true,
      json: async () => ({ guestEmails: ['alice@example.com'], emailSent: true }),
    });
    await submitPromise;
    await flushPromises();

    expect(resetSpy).toHaveBeenCalled();
    expect((emailInput.element as HTMLInputElement).value).toBe('');
    expect(emailInput.attributes('aria-invalid')).toBe('false');
    expect(emailInput.classes()).not.toContain('user-invalid-fallback');
    expect(wrapper.find('#session-invite-error').classes()).not.toContain('visible');
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"action":"invite"'));
    expect(wrapper.find('.inviteSuccessMsg').text()).toContain('alice@example.com');
    expect(wrapper.text()).toContain('Invited (1)');

    // Toggle Add closed, then open Share pane
    await addBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="lobby-invite-form"]').exists()).toBe(false);

    const shareBtn = wrapper.find('[data-testid="lobby-share-btn"]');
    await shareBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="lobby-share-card"]').exists()).toBe(true);

    const shareInput = wrapper.find('#session-share-link');
    expect((shareInput.element as HTMLInputElement).value).toContain('/session/design-sync');
    await shareInput.trigger('focus');

    const copyBtn = wrapper.find('[data-testid="lobby-copy-link-btn"]');
    await copyBtn.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/session/design-sync'));
    expect(copyBtn.text()).toContain('Copied!');
    vi.advanceTimersByTime(2000);
    await flushPromises();
    expect(copyBtn.text()).toContain('Copy link');

    // Copy failing branch
    writeText.mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: undefined,
    });
    await copyBtn.trigger('click');
    await flushPromises();
    expect(copyBtn.text()).toContain('Copy link');

    // Native share button (shared + cancelled)
    const nativeBtn = wrapper.find('[data-testid="lobby-native-share-btn"]');
    expect(nativeBtn.exists()).toBe(true);
    await nativeBtn.trigger('click');
    await flushPromises();
    expect(features.stageMessage).toBe('Meeting link shared.');

    const abortErr = new Error('cancelled');
    abortErr.name = 'AbortError';
    shareMock.mockRejectedValueOnce(abortErr);
    features.stageMessage = '';
    await nativeBtn.trigger('click');
    await flushPromises();
    expect(features.stageMessage).toBe('');

    // Toggle Share pane closed
    await shareBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="lobby-share-card"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('handles empty roomName fallback, hidden native share, and immediate unmount on add focus', async () => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: undefined,
    });

    const { wrapper } = await mountWithApp(LobbyInviteShare, {
      props: { roomName: '' },
    });
    await flushPromises();
    await wrapper.find('[data-testid="lobby-share-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="lobby-native-share-btn"]').exists()).toBe(false);
    expect((wrapper.find('#session-share-link').element as HTMLInputElement).value).toMatch(
      /\/session$/,
    );

    // Unmount before nextTick focus fires so optional-chaining null branch is exercised
    void wrapper.find('[data-testid="lobby-add-btn"]').trigger('click');
    wrapper.unmount();
  });
});
