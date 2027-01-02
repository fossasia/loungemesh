import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import LobbyInviteShare from './LobbyInviteShare.vue';

// The test router starts at /, but these cases only exercise the lobby panel.
vi.mock('@/pages/HomePage.vue', () => ({ default: {} }));

describe('LobbyInviteShare', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('validates and sends invites before closing the Add pane', async () => {
    vi.useFakeTimers();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    vi.spyOn(engine, 'isJoined').mockReturnValue(true);
    const cmdSpy = vi.spyOn(engine, 'sendCommand');

    local.setMyID('mod-user');
    features.setHost('host-user');
    features.isVerifiedModerator = true;
    vi.spyOn(getMediaEngineInstance(), 'isJoined').mockReturnValue(true);

    let resolveFetch!: (value: unknown) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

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

    // Toggle Add closed
    await addBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="lobby-invite-form"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('handles clipboard retries and late results after reopening Share', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const { wrapper } = await mountWithApp(LobbyInviteShare, { props: { roomName: 'design-sync' } });
    const shareBtn = wrapper.get('[data-testid="lobby-share-btn"]');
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

    // A failed retry must clear the previous success before its timer expires.
    await copyBtn.trigger('click');
    await flushPromises();
    expect(copyBtn.text()).toContain('Copied!');
    writeText.mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: undefined,
    });
    await copyBtn.trigger('click');
    await flushPromises();
    expect(copyBtn.text()).toContain('Copy link');
    expect(wrapper.get('[role="alert"]').text()).toContain('manually');
    const input = shareInput.element as HTMLInputElement;
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);

    vi.advanceTimersByTime(1000);
    await copyBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    vi.advanceTimersByTime(1000);
    await flushPromises();
    expect(copyBtn.text()).toContain('Copied!');

    let finish!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    await copyBtn.trigger('click');
    await shareBtn.trigger('click');
    await shareBtn.trigger('click');
    finish();
    await flushPromises();
    expect(wrapper.get('[data-testid="lobby-copy-link-btn"]').text()).toContain('Copy link');

    wrapper.unmount();
  });

  it('handles native sharing and cancellation', async () => {
    const features = useSessionFeaturesStore();
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: shareMock,
    });

    const { wrapper } = await mountWithApp(LobbyInviteShare, { props: { roomName: 'design-sync' } });
    const shareBtn = wrapper.get('[data-testid="lobby-share-btn"]');
    await shareBtn.trigger('click');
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

  it('orders room copies and skips superseded links waiting for the clipboard', async () => {
    let finish!: () => void;
    const writeText = vi.fn().mockResolvedValue(undefined)
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { wrapper } = await mountWithApp(LobbyInviteShare, { props: { roomName: 'first' } });
    await wrapper.get('[data-testid="lobby-share-btn"]').trigger('click');
    const copy = wrapper.get('[data-testid="lobby-copy-link-btn"]');
    await copy.trigger('click');
    await wrapper.setProps({ roomName: 'second' });
    await copy.trigger('click');
    await wrapper.setProps({ roomName: 'third' });
    await copy.trigger('click');
    const callsBeforeCompletion = writeText.mock.calls.length;
    finish();
    await flushPromises();
    expect(callsBeforeCompletion).toBe(1);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('/session/third'));
    expect(copy.text()).toContain('Copied!');
    wrapper.unmount();
  });

  it('counts queue time toward the copy timeout and skips fallback after a late rejection', async () => {
    vi.useFakeTimers();
    let finishFirst!: () => void;
    let deny!: (reason: Error) => void;
    const writeText = vi.fn().mockResolvedValue(undefined)
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { deny = reject; }));
    const execCommand = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    const { wrapper } = await mountWithApp(LobbyInviteShare, { props: { roomName: 'room' } });
    await wrapper.get('[data-testid="lobby-share-btn"]').trigger('click');
    const copy = wrapper.get('[data-testid="lobby-copy-link-btn"]');
    await copy.trigger('click');
    await vi.advanceTimersByTimeAsync(1000);
    await copy.trigger('click');
    await vi.advanceTimersByTimeAsync(2000);
    expect(writeText).toHaveBeenCalledTimes(1);
    finishFirst();
    await flushPromises();
    expect(writeText).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2999);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const timedOut = wrapper.find('[role="alert"]').exists();
    await wrapper.setProps({ roomName: 'next-room' });
    await copy.trigger('click');
    await flushPromises();
    const immediateRetryHint = wrapper.find('[role="alert"]').exists();
    deny(new Error('denied'));
    await flushPromises();
    expect(timedOut).toBe(true);
    expect(immediateRetryHint).toBe(true);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(execCommand).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain('manually');
    const input = wrapper.get('#session-share-link').element as HTMLInputElement;
    expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe(input.value);
    expect(input.value).toContain('/session/next-room');
    await copy.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledTimes(3);
    expect(copy.text()).toContain('Copied!');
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

  it('guards unmounted form refs and preserves newer drafts on late responses', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('mod-user');
    features.setHost('host-user');
    features.isVerifiedModerator = true;
    vi.spyOn(getMediaEngineInstance(), 'isJoined').mockReturnValue(true);

    let resolveFetch!: (value: unknown) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    );

    const { wrapper } = await mountWithApp(LobbyInviteShare, {
      props: { roomName: 'design-sync' },
    });
    await flushPromises();

    // 1. Submit valid invite, then close Add pane before fetch resolves
    await wrapper.find('[data-testid="lobby-add-btn"]').trigger('click');
    await flushPromises();
    await wrapper.find('#session-invite-emails').setValue('alice@example.com');
    const submit1 = wrapper.find('[data-testid="lobby-invite-form"]').trigger('submit');
    await flushPromises();
    await wrapper.find('[data-testid="lobby-add-btn"]').trigger('click');
    await flushPromises();

    resolveFetch({
      ok: true,
      json: async () => ({ guestEmails: ['alice@example.com'], emailSent: true }),
    });
    await submit1;
    await flushPromises();
    expect(features.guestEmails).toContain('alice@example.com');

    // 2. Submit valid invite, then edit input to a new draft before fetch resolves
    await wrapper.find('[data-testid="lobby-add-btn"]').trigger('click');
    await flushPromises();
    const input = wrapper.find('#session-invite-emails');
    await input.setValue('first@example.com');
    const submit2 = wrapper.find('[data-testid="lobby-invite-form"]').trigger('submit');
    await flushPromises();
    await input.setValue('draft@example.com');

    resolveFetch({
      ok: true,
      json: async () => ({ guestEmails: ['alice@example.com', 'first@example.com'], emailSent: true }),
    });
    await submit2;
    await flushPromises();
    expect((input.element as HTMLInputElement).value).toBe('draft@example.com');

    // 3. Submit invalid email and close Add pane before microtask resumes (null ref in error branch)
    await input.setValue('invalid-email');
    const submit3 = wrapper.find('[data-testid="lobby-invite-form"]').trigger('submit');
    void wrapper.find('[data-testid="lobby-add-btn"]').trigger('click');
    await submit3;
    await flushPromises();
    expect(wrapper.find('[data-testid="lobby-invite-form"]').exists()).toBe(false);

    // 4. Submit invalid email and change input before microtask resumes (inputMatchesSubmission = false)
    await wrapper.find('[data-testid="lobby-add-btn"]').trigger('click');
    await flushPromises();
    const input2 = wrapper.find('#session-invite-emails');
    await input2.setValue('invalid-email');
    const submit4 = wrapper.find('[data-testid="lobby-invite-form"]').trigger('submit');
    await input2.setValue('newer@example.com');
    await submit4;
    await flushPromises();
    expect((input2.element as HTMLInputElement).value).toBe('newer@example.com');

    wrapper.unmount();
  });
});
