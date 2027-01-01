import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { wireStoreSync } from '@/composables/mediaEngineWiring';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useAuthStore } from '@/stores/authStore';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import { getJitsiTestContext } from '@/test/jitsiTestContext';
import { buildHelloCommand, handleSessionCommand } from '@/utils/sessionCommands';

describe('permissions after rejoining', () => {
  const fetchMock = vi.fn();
  const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

  beforeEach(() => {
    setActivePinia(createPinia());
    fetchMock.mockReset().mockResolvedValue(reply({ participantKey: 'key-1', grants: { notes: false } }));
    vi.stubGlobal('fetch', fetchMock);
    const auth = useAuthStore();
    auth.isAuthenticated = true;
    auth.user = { id: 'account-1', email: 'alice@example.com', displayName: 'Alice' } as never;
    useLocalStore().id = 'aaaa1111';
    useSessionFeaturesStore().currentRoomName = 'demo room';
  });

  afterEach(() => vi.unstubAllGlobals());

  it('restores a saved restriction until the host changes it in this call', async () => {
    const features = useSessionFeaturesStore();
    expect(features.canUseNotes).toBe(true);
    expect(await features.registerParticipant('aaaa1111')).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/meetings/state/demo%20room/participants');
    expect(features.canUseNotes).toBe(false);
    features.applyAccessUpdate({ userId: 'aaaa1111', grants: { notes: true } });
    expect(features.canUseNotes).toBe(true);
    features.resetForLeave();
    expect([features.savedGrants, features.participantKey]).toEqual([{}, '']);
  });

  it('skips registration for guests, Eventyay rooms, and pages without a room', async () => {
    const features = useSessionFeaturesStore();
    features.eventyayMeet = true;
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    features.eventyayMeet = false;
    useAuthStore().isAuthenticated = false;
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    features.currentRoomName = '';
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks again after a failure, but not once the server has answered', async () => {
    const features = useSessionFeaturesStore();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(reply({}, 503)).mockRejectedValueOnce(new Error('offline'));
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
    const first = features.registerParticipant('aaaa1111');
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    expect(await first).toBe(true);
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    fetchMock.mockResolvedValueOnce(reply({}, 404));
    expect(await features.registerParticipant('bbbb2222')).toBe(false);
    expect([features.registeredCallId, features.participantKey, features.savedGrants]).toEqual(['bbbb2222', '', {}]);
    logged.mockRestore();
  });

  it('ignores a late answer for an earlier call ID or room', async () => {
    const features = useSessionFeaturesStore();
    let answer = (_reply: unknown) => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const earlier = features.registerParticipant('aaaa1111');
    expect(await features.registerParticipant('bbbb2222')).toBe(true);
    answer(reply({ participantKey: 'old', grants: {} }));
    expect(await earlier).toBe(false);
    expect([features.registeredCallId, features.participantKey]).toEqual(['bbbb2222', 'key-1']);
    const pending = features.registerParticipant('cccc3333');
    features.currentRoomName = 'other';
    expect(await pending).toBe(false);
    expect(features.registeredCallId).toBe('bbbb2222');
  });

  it('does not announce the previous key after a reconnect', async () => {
    const features = useSessionFeaturesStore();
    await features.registerParticipant('aaaa1111');
    expect(JSON.parse(buildHelloCommand('aaaa1111')).participantKey).toBe('key-1');
    expect(JSON.parse(buildHelloCommand('bbbb2222')).participantKey).toBeUndefined();
  });

  it('drops moderator controls when the host demotes someone who was not invited as a moderator', () => {
    const features = useSessionFeaturesStore();
    features.isVerifiedModerator = true;
    features.applyAccessUpdate({ userId: 'someone-else', grants: { moderator: false } });
    expect(features.isModerator).toBe(true);
    features.moderatorEmails = ['Alice@example.com'];
    features.applyAccessUpdate({ userId: 'aaaa1111', grants: { moderator: false } });
    expect(features.isModerator).toBe(true);
    features.moderatorEmails = [];
    useAuthStore().user = null;
    features.applyAccessUpdate({ userId: 'aaaa1111', grants: { moderator: false } });
    expect(features.isModerator).toBe(false);
  });

  it('accepts a participant key only from its sender', () => {
    const conference = useConferenceStore();
    const value = JSON.stringify({ id: 'bbbb2222', participantKey: 'key-2' });
    handleSessionCommand('hello', { value });
    handleSessionCommand('hello', { value }, 'cccc3333');
    expect(conference.users.bbbb2222.participantKey).toBeUndefined();
    handleSessionCommand('hello', { value }, 'bbbb2222');
    expect(conference.users.bbbb2222.participantKey).toBe('key-2');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a change again with each new key until it reaches the account', async () => {
    window.history.pushState({}, '', '/session/demo');
    const features = useSessionFeaturesStore();
    const hello = (key: string) => handleSessionCommand('hello', { value: JSON.stringify({ id: 'bbbb2222', participantKey: key }) }, 'bbbb2222');
    const sentKeys = () => fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body).participantKey);
    fetchMock.mockResolvedValue(reply({ savedToAccount: false }));
    features.setUserGrant('bbbb2222', 'notes', false);
    hello('old-key');
    hello('old-key');
    await flushPromises();
    expect(sentKeys()).toEqual([undefined, 'old-key']);
    fetchMock.mockResolvedValue(reply({ savedToAccount: true }));
    hello('new-key');
    await flushPromises();
    hello('newer-key');
    expect(sentKeys()).toEqual([undefined, 'old-key', 'new-key']);
  });

  it('keeps a newer change pending when an older one is confirmed', () => {
    const features = useSessionFeaturesStore();
    features.setUserGrant('bbbb2222', 'notes', false);
    features.setUserGrant('bbbb2222', 'poll', false);
    features.confirmGrant('bbbb2222', 1, true);
    expect(features.unsavedGrants).toEqual({ bbbb2222: 2 });
    features.confirmGrant('bbbb2222', 2, true);
    expect(features.unsavedGrants).toEqual({});
  });

  it('registers on the heartbeat when sign-in finishes after joining', async () => {
    vi.useFakeTimers();
    try {
      const engine = getMediaEngineInstance();
      const jitsi = getJitsiTestContext();
      const events = jitsi.jsMeet.events;
      const features = useSessionFeaturesStore();
      const auth = useAuthStore();
      features.lobbyEnabled = false;
      auth.isAuthenticated = false;
      wireStoreSync(engine);
      await engine.connect();
      jitsi.connection._fire(events.connection.CONNECTION_ESTABLISHED);
      await engine.joinRoom('room', 'Alice', {});
      const sendCommand = vi.spyOn(engine, 'sendCommand');
      const announced = () => sendCommand.mock.calls.filter(([name, value]) => name === 'hello' && value.includes('key-1'));
      const registrations = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/participants'));
      jitsi.conference._fire(events.conference.CONFERENCE_JOINED);
      await vi.advanceTimersByTimeAsync(5000);
      expect(registrations()).toHaveLength(0);
      auth.isAuthenticated = true;
      await vi.advanceTimersByTimeAsync(5000);
      expect(announced().length).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(10000);
      expect(registrations()).toHaveLength(1);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
