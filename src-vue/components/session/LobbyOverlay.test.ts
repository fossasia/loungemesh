import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import { useLocalStore } from '@/stores/localStore';
import { useAuthStore } from '@/stores/authStore';
import { useReconnectStore } from '@/stores/reconnectStore';
import LobbyOverlay from './LobbyOverlay.vue';

const mockSendCommand = vi.fn();
const mockLeaveRoom = vi.fn();
const mockDisconnect = vi.fn();

vi.mock('@/composables/useMediaEngine', () => ({
  useMediaEngine: () => ({
    engine: {
      sendCommand: mockSendCommand,
    },
    leaveRoom: mockLeaveRoom,
    disconnect: mockDisconnect,
  }),
}));

describe('LobbyOverlay', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockSendCommand.mockClear();
    mockLeaveRoom.mockClear();
    mockDisconnect.mockClear();

    // Configure the local user as a guest (non-host) so lobby is blocked correctly
    const local = useLocalStore();
    local.setMyID('local-id');
    const features = useSessionFeaturesStore();
    features.setHost('some-other-host-id');
    features.configLoaded = true;
  });

  it('hides when not blocked', async () => {
    useSessionFeaturesStore().lobbyEnabled = false;
    const { wrapper } = await mountWithApp(LobbyOverlay);
    expect(wrapper.find('.lobby').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows waiting message when lobby blocks guest', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.setDisplayName('Guest');
    features.lobbyEnabled = true;
    features.localLobbyPending = true;
    const { wrapper } = await mountWithApp(LobbyOverlay);
    expect(wrapper.text()).toContain('Asking to join...');

    // Test device preview buttons
    const deviceBtns = wrapper.findAll('.deviceBtn');
    expect(deviceBtns.length).toBe(2);
    expect(deviceBtns[0].text()).toContain('Mic On');
    expect(deviceBtns[1].text()).toContain('Camera On');

    await deviceBtns[0].trigger('click');
    expect(local.mute).toBe(true);

    await deviceBtns[1].trigger('click');
    expect(local.cameraOff).toBe(true);

    wrapper.unmount();
  });

  it('shows entry declined message when rejected', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.lobbyRejected = true;
    const { wrapper } = await mountWithApp(LobbyOverlay);
    expect(wrapper.text()).toContain('Entry Declined');
    wrapper.unmount();
  });

  it('switches tabs between guest join, sign in, and register', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = false;
    const { wrapper } = await mountWithApp(LobbyOverlay);

    // Tab buttons
    expect(wrapper.findAll('.authSwitch')).toHaveLength(1);
    expect(wrapper.find('form').text()).toContain('Request Entry');

    await wrapper.find('.authSwitch').trigger('click');
    expect(wrapper.find('form').text()).toContain('Sign In to Account');

    await wrapper.findAll('.authSwitch')[1].trigger('click');
    expect(wrapper.find('form').text()).toContain('Create an Account');

    await wrapper.findAll('.authSwitch')[1].trigger('click');
    expect(wrapper.find('form').text()).toContain('Sign In to Account');

    await wrapper.findAll('.authSwitch')[0].trigger('click');
    expect(wrapper.find('form').text()).toContain('Request Entry');

    wrapper.unmount();
  });

  it('handles guest join validations and submission', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.lobbyForm = 'details';
    features.localLobbyPending = false;

    const { wrapper } = await mountWithApp(LobbyOverlay);

    // Clear name to test validation failure
    await wrapper.find('#lobbyGuestName').setValue('');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.find('.errorAlert').exists()).toBe(true);
    expect(wrapper.find('.errorAlert').text()).toBe('Please enter your name.');

    await wrapper.find('#lobbyGuestName').setValue('Test Guest');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.find('.errorAlert').text()).toBe('Please enter your email.');

    // Fill valid name, email, and reason
    await wrapper.find('#lobbyGuestName').setValue('Test Guest');
    await wrapper.find('#lobbyGuestEmail').setValue('test@example.com');
    await wrapper.find('#lobbyGuestReason').setValue('Testing reasons');

    await wrapper.find('form').trigger('submit');
    expect(features.localLobbyPending).toBe(true);
    expect(mockSendCommand).toHaveBeenCalledWith(
      'lobby',
      JSON.stringify({
        action: 'wait',
        id: 'local-id',
        name: 'Test Guest',
        email: 'test@example.com',
        reason: 'Testing reasons',
      })
    );

    wrapper.unmount();
  });

  it('handles guest join validations and submission with empty optional fields', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = false;
    const conference = useConferenceStore();
    conference.setDisplayName(''); // force empty fallback on line 18

    const { wrapper } = await mountWithApp(LobbyOverlay);

    // Verify guestName is empty
    expect(wrapper.find('#lobbyGuestName').element.value).toBe('');

    // Fill only name (email/reason left empty)
    await wrapper.find('#lobbyGuestName').setValue('Test Guest No Extras');
    await wrapper.find('form').trigger('submit');

    expect(features.localLobbyPending).toBe(true);
    expect(mockSendCommand).toHaveBeenCalledWith(
      'lobby',
      JSON.stringify({
        action: 'wait',
        id: 'local-id',
        name: 'Test Guest No Extras',
        email: undefined,
        reason: undefined,
      })
    );

    // Since guestName is set, detailsPreview should be rendered in pending state
    expect(wrapper.find('.detailsPreview').exists()).toBe(true);

    wrapper.unmount();
  });

  it('does not render detailsPreview in pending state when guestName is empty', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    conference.setDisplayName(''); // force empty
    features.lobbyEnabled = true;
    features.localLobbyPending = true;

    const { wrapper } = await mountWithApp(LobbyOverlay);
    // Since guestName is empty, .detailsPreview should not be rendered
    expect(wrapper.find('.detailsPreview').exists()).toBe(false);
    wrapper.unmount();
  });

  it('validates authentication form fields', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = false;
    const { wrapper } = await mountWithApp(LobbyOverlay);

    // Switch to Sign In tab
    await wrapper.find('.authSwitch').trigger('click');

    // Submit empty fields
    await wrapper.find('form').trigger('submit');
    expect(wrapper.find('.errorAlert').exists()).toBe(true);
    expect(wrapper.find('.errorAlert').text()).toBe('Please fill out all fields.');

    wrapper.unmount();
  });

  it('handles successful and failed sign in submission', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = false;
    const auth = useAuthStore();
    
    // Stub login to fail first, then succeed
    const loginMock = vi.spyOn(auth, 'login');
    loginMock.mockRejectedValueOnce(new Error('Invalid credentials'));

    const { wrapper } = await mountWithApp(LobbyOverlay);
    await wrapper.find('.authSwitch').trigger('click');

    await wrapper.find('#lobbyAuthEmail').setValue('user@example.com');
    await wrapper.find('#lobbyAuthPassword').setValue('password123');

    // First attempt fails
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('.errorAlert').text()).toBe('Invalid credentials');

    // Second attempt succeeds
    loginMock.mockResolvedValueOnce();
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('.errorAlert').exists()).toBe(false);

    wrapper.unmount();
  });

  it('uses default auth error message when err.message is empty', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = false;
    const auth = useAuthStore();
    
    // Stub login to reject with empty message / generic object
    const loginMock = vi.spyOn(auth, 'login');
    loginMock.mockRejectedValueOnce({});

    const { wrapper } = await mountWithApp(LobbyOverlay);
    await wrapper.find('.authSwitch').trigger('click');

    await wrapper.find('#lobbyAuthEmail').setValue('user@example.com');
    await wrapper.find('#lobbyAuthPassword').setValue('password123');

    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('.errorAlert').text()).toBe('Authentication failed. Please try again.');

    wrapper.unmount();
  });

  it('handles successful and failed registration submission', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = false;
    const auth = useAuthStore();
    
    // Stub signup to fail first, then succeed
    const signupMock = vi.spyOn(auth, 'signup');
    signupMock.mockRejectedValueOnce(new Error('Email already in use'));

    const { wrapper } = await mountWithApp(LobbyOverlay);
    await wrapper.find('.authSwitch').trigger('click');
    await wrapper.findAll('.authSwitch')[1].trigger('click');

    await wrapper.find('#lobbyAuthName').setValue('New User');
    await wrapper.find('#lobbyAuthEmail').setValue('new@example.com');
    await wrapper.find('#lobbyAuthPassword').setValue('password123');

    // First attempt fails
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('.errorAlert').text()).toBe('Email already in use');

    // Second attempt succeeds
    signupMock.mockResolvedValueOnce();
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('.errorAlert').exists()).toBe(false);

    wrapper.unmount();
  });

  it('exits lobby overlay and leaves conference when cancelling/exiting', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = true;

    const local = useLocalStore();
    const stopSpy = vi.spyOn(local, 'stopAllLocalMedia').mockResolvedValue();
    const conference = useConferenceStore();
    const leaveConfSpy = vi.spyOn(conference, 'leaveConference');

    const { useReconnectStore } = await import('@/stores/reconnectStore');
    const reconnect = useReconnectStore();
    const { wrapper, router } = await mountWithApp(LobbyOverlay);
    const routerSpy = vi.spyOn(router, 'push');

    // Cancel Request button in Pending view
    await wrapper.find('.btnCancel').trigger('click');
    await flushPromises();

    expect(reconnect.isIntentionalLeave).toBe(true);

    expect(stopSpy).toHaveBeenCalled();
    expect(mockLeaveRoom).toHaveBeenCalled();
    expect(leaveConfSpy).toHaveBeenCalled();
    expect(mockDisconnect).toHaveBeenCalled();
    expect(mockSendCommand).toHaveBeenCalledWith(
      'lobby',
      JSON.stringify({ action: 'cancel', id: 'local-id' }),
    );
    expect(routerSpy).toHaveBeenCalledWith('/');

    wrapper.unmount();
  });

  it('posts message to parent window on exit when inside an iframe', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = true;

    const postMessageSpy = vi.fn();
    const parentMock = { postMessage: postMessageSpy };
    const originalParent = window.parent;
    Object.defineProperty(window, 'parent', { value: parentMock, writable: true, configurable: true });

    try {
      const { wrapper } = await mountWithApp(LobbyOverlay);
      await wrapper.find('.btnCancel').trigger('click');
      await flushPromises();
      expect(postMessageSpy).toHaveBeenCalledWith(
        { source: 'loungemesh', action: 'leave', event: 'hangup', type: 'hangup' },
        '*'
      );
      wrapper.unmount();
    } finally {
      Object.defineProperty(window, 'parent', { value: originalParent, writable: true, configurable: true });
    }
  });

  it('leaves the lobby without a cancel command before a conference id exists', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = true;
    useLocalStore().setMyID('');

    const { wrapper } = await mountWithApp(LobbyOverlay);
    await wrapper.find('.btnCancel').trigger('click');
    await flushPromises();
    expect(mockSendCommand).not.toHaveBeenCalled();
    expect(mockLeaveRoom).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('completes lobby exit cleanup and navigation even when stopAllLocalMedia rejects', async () => {
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = true;
    features.localLobbyPending = true;

    const local = useLocalStore();
    vi.spyOn(local, 'stopAllLocalMedia').mockRejectedValueOnce(new Error('media release failed'));
    const conference = useConferenceStore();
    const leaveConfSpy = vi.spyOn(conference, 'leaveConference');

    const { wrapper, router } = await mountWithApp(LobbyOverlay);
    const routerSpy = vi.spyOn(router, 'push');

    await wrapper.find('.btnCancel').trigger('click');
    await flushPromises();

    expect(mockLeaveRoom).toHaveBeenCalled();
    expect(leaveConfSpy).toHaveBeenCalled();
    expect(mockDisconnect).toHaveBeenCalled();
    expect(routerSpy).toHaveBeenCalledWith('/');
    wrapper.unmount();
  });

  it('re-checks room access after in-lobby sign in and admits invited users with hello identity', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const auth = useAuthStore();
    features.lobbyEnabled = true;
    features.currentRoomName = 'room-lobby';
    conference.isJoined = true;

    vi.spyOn(auth, 'login').mockImplementationOnce(async () => {
      auth.user = {
        id: 'u-invited',
        email: 'invited@example.com',
        displayName: 'Invited Guest',
        avatarUrl: null,
      };
      auth.isAuthenticated = true;
    });
    const fetchSpy = vi.spyOn(features, 'fetchRoomConfigAndRole').mockImplementationOnce(async () => {
      features.isInvited = true;
      return true;
    });

    const { wrapper } = await mountWithApp(LobbyOverlay, { route: '/session/room-lobby' });
    await wrapper.find('.authSwitch').trigger('click');
    await wrapper.find('#lobbyAuthEmail').setValue('invited@example.com');
    await wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(fetchSpy).toHaveBeenCalledWith('room-lobby', expect.anything(), { timeoutMs: 10_000 });
    expect(wrapper.find('.lobby').exists()).toBe(false);
    expect(mockSendCommand).toHaveBeenCalledWith('hello', expect.stringContaining('"email":"invited@example.com"'));
    wrapper.unmount();
  });

  it('falls back to route room id after sign in and skips hello when not yet joined', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const auth = useAuthStore();
    features.lobbyEnabled = true;
    features.currentRoomName = '';
    conference.isJoined = false;

    vi.spyOn(auth, 'login').mockImplementationOnce(async () => {
      auth.user = {
        id: 'u-host',
        email: 'host@example.com',
        displayName: 'Host User',
        avatarUrl: null,
      };
      auth.isAuthenticated = true;
    });
    const fetchSpy = vi.spyOn(features, 'fetchRoomConfigAndRole').mockImplementationOnce(async () => {
      features.isVerifiedHost = true;
      return true;
    });

    const { wrapper } = await mountWithApp(LobbyOverlay, { route: '/session/room-from-route' });
    await wrapper.find('.authSwitch').trigger('click');
    await wrapper.find('#lobbyAuthEmail').setValue('host@example.com');
    await wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(fetchSpy).toHaveBeenCalledWith('room-from-route', expect.anything(), { timeoutMs: 10_000 });
    expect(wrapper.find('.lobby').exists()).toBe(false);
    expect(mockSendCommand).not.toHaveBeenCalledWith('hello', expect.anything());
    wrapper.unmount();
  });

  it('switches non-invited users back to request entry with name and email prefilled', async () => {
    const features = useSessionFeaturesStore();
    const auth = useAuthStore();
    features.lobbyEnabled = true;
    features.lobbyForm = 'details';
    features.currentRoomName = 'room-locked';

    vi.spyOn(auth, 'login').mockImplementationOnce(async () => {
      auth.user = {
        id: 'u-other',
        email: 'other@example.com',
        displayName: 'Other User',
        avatarUrl: null,
      };
      auth.isAuthenticated = true;
    });
    const fetchSpy = vi.spyOn(features, 'fetchRoomConfigAndRole').mockResolvedValueOnce(true);

    const { wrapper } = await mountWithApp(LobbyOverlay, { route: '/session/room-locked' });
    await wrapper.find('.authSwitch').trigger('click');
    await wrapper.find('#lobbyAuthEmail').setValue('other@example.com');
    await wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(fetchSpy).toHaveBeenCalledWith('room-locked', expect.anything(), { timeoutMs: 10_000 });
    expect(wrapper.find('form').text()).toContain('Request Entry');
    expect((wrapper.find('#lobbyGuestName').element as HTMLInputElement).value).toBe('Other User');
    expect((wrapper.find('#lobbyGuestEmail').element as HTMLInputElement).value).toBe('other@example.com');
    expect(mockSendCommand).not.toHaveBeenCalledWith('hello', expect.anything());
    wrapper.unmount();
  });

  it('shows an error and keeps sign-in form open when room access refresh fails', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const auth = useAuthStore();
    features.lobbyEnabled = true;
    features.currentRoomName = 'room-error';
    conference.isJoined = true;

    vi.spyOn(auth, 'login').mockImplementationOnce(async () => {
      auth.user = {
        id: 'u-invited',
        email: 'invited@example.com',
        displayName: 'Invited Guest',
        avatarUrl: null,
      };
      auth.isAuthenticated = true;
    });
    vi.spyOn(features, 'fetchRoomConfigAndRole').mockResolvedValueOnce(false);

    const { wrapper } = await mountWithApp(LobbyOverlay, { route: '/session/room-error' });
    await wrapper.find('.authSwitch').trigger('click');
    await wrapper.find('#lobbyAuthEmail').setValue('invited@example.com');
    await wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(wrapper.find('.errorAlert').text()).toBe('Could not verify room access. Please try again.');
    expect(wrapper.find('form').text()).toContain('Sign In to Account');
    expect(mockSendCommand).not.toHaveBeenCalledWith('hello', expect.anything());
    wrapper.unmount();
  });

  it('stops safely if unmounted, leaving, or changing rooms during sign in or room config refresh', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const auth = useAuthStore();
    const reconnectStore = useReconnectStore();
    features.lobbyEnabled = true;
    features.currentRoomName = 'room-unmount';
    conference.isJoined = true;

    let resolveLogin!: () => void;
    vi.spyOn(auth, 'login').mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveLogin = resolve; }),
    );
    const fetchSpy1 = vi.spyOn(features, 'fetchRoomConfigAndRole');

    // Case 1: unmounted mid-login
    const first = await mountWithApp(LobbyOverlay, { route: '/session/room-unmount' });
    await first.wrapper.find('.authSwitch').trigger('click');
    await first.wrapper.find('#lobbyAuthEmail').setValue('u@example.com');
    await first.wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await first.wrapper.find('form').trigger('submit');
    first.wrapper.unmount();
    resolveLogin();
    await flushPromises();
    expect(fetchSpy1).not.toHaveBeenCalled();

    // Case 2: intentional leave mid-login
    let resolveLoginLeave!: () => void;
    vi.spyOn(auth, 'login').mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveLoginLeave = resolve; }),
    );
    const second = await mountWithApp(LobbyOverlay, { route: '/session/room-unmount' });
    await second.wrapper.find('.authSwitch').trigger('click');
    await second.wrapper.find('#lobbyAuthEmail').setValue('u@example.com');
    await second.wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await second.wrapper.find('form').trigger('submit');
    reconnectStore.setIntentionalLeave(true);
    resolveLoginLeave();
    await flushPromises();
    expect(fetchSpy1).not.toHaveBeenCalled();
    second.wrapper.unmount();
    reconnectStore.setIntentionalLeave(false);

    // Case 3: unmounted mid-config-refresh
    let resolveFetch!: (ok: boolean) => void;
    vi.spyOn(auth, 'login').mockResolvedValueOnce();
    fetchSpy1.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => { resolveFetch = resolve; }),
    );
    const third = await mountWithApp(LobbyOverlay, { route: '/session/room-unmount' });
    await third.wrapper.find('.authSwitch').trigger('click');
    await third.wrapper.find('#lobbyAuthEmail').setValue('u@example.com');
    await third.wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await third.wrapper.find('form').trigger('submit');
    await flushPromises();
    third.wrapper.unmount();
    features.isInvited = true;
    resolveFetch(true);
    await flushPromises();
    expect(mockSendCommand).not.toHaveBeenCalledWith('hello', expect.anything());

    // Case 4: intentional leave mid-config-refresh
    features.isInvited = false;
    let resolveFetchLeave!: (ok: boolean) => void;
    vi.spyOn(auth, 'login').mockResolvedValueOnce();
    fetchSpy1.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => { resolveFetchLeave = resolve; }),
    );
    const fourth = await mountWithApp(LobbyOverlay, { route: '/session/room-unmount' });
    await fourth.wrapper.find('.authSwitch').trigger('click');
    await fourth.wrapper.find('#lobbyAuthEmail').setValue('u@example.com');
    await fourth.wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await fourth.wrapper.find('form').trigger('submit');
    await flushPromises();
    reconnectStore.setIntentionalLeave(true);
    features.isInvited = true;
    resolveFetchLeave(true);
    await flushPromises();
    expect(mockSendCommand).not.toHaveBeenCalledWith('hello', expect.anything());
    fourth.wrapper.unmount();
    reconnectStore.setIntentionalLeave(false);

    // Case 5: route changes to another room mid-refresh
    features.isInvited = false;
    let resolveFetchRoute!: (ok: boolean) => void;
    vi.spyOn(auth, 'login').mockResolvedValueOnce();
    fetchSpy1.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => { resolveFetchRoute = resolve; }),
    );
    const fifth = await mountWithApp(LobbyOverlay, { route: '/session/room-unmount' });
    await fifth.wrapper.find('.authSwitch').trigger('click');
    await fifth.wrapper.find('#lobbyAuthEmail').setValue('u@example.com');
    await fifth.wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await fifth.wrapper.find('form').trigger('submit');
    await flushPromises();
    await fifth.router.push('/session/room-other');
    features.isInvited = true;
    resolveFetchRoute(true);
    await flushPromises();
    expect(mockSendCommand).not.toHaveBeenCalledWith('hello', expect.anything());
    fifth.wrapper.unmount();

    // Case 6: store currentRoomName changes mid-refresh (with empty route param)
    features.isInvited = false;
    features.currentRoomName = 'room-store-a';
    let resolveFetchStore!: (ok: boolean) => void;
    vi.spyOn(auth, 'login').mockResolvedValueOnce();
    fetchSpy1.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => { resolveFetchStore = resolve; }),
    );
    const sixth = await mountWithApp(LobbyOverlay, { route: '/' });
    await sixth.wrapper.find('.authSwitch').trigger('click');
    await sixth.wrapper.find('#lobbyAuthEmail').setValue('u@example.com');
    await sixth.wrapper.find('#lobbyAuthPassword').setValue('secret123');
    await sixth.wrapper.find('form').trigger('submit');
    await flushPromises();
    features.currentRoomName = 'room-store-b';
    features.isInvited = true;
    resolveFetchStore(true);
    await flushPromises();
    expect(mockSendCommand).not.toHaveBeenCalledWith('hello', expect.anything());
    sixth.wrapper.unmount();
  });
});
