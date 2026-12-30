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
  const reply = (body: unknown, ok = true) => ({ ok, json: async () => body });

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

  it('keeps working when registration fails or the room changes meanwhile', async () => {
    const features = useSessionFeaturesStore();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(reply({}, false));
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await features.registerParticipant('aaaa1111')).toBe(false);
    expect(logged).toHaveBeenCalled();
    const pending = features.registerParticipant('aaaa1111');
    features.currentRoomName = 'other';
    expect(await pending).toBe(false);
    expect(features.participantKey).toBe('');
    logged.mockRestore();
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

  it('accepts a participant key only from its sender and passes it on with a grant', () => {
    const conference = useConferenceStore();
    const value = JSON.stringify({ id: 'bbbb2222', participantKey: 'key-2' });
    handleSessionCommand('hello', { value });
    expect(conference.users.bbbb2222.participantKey).toBeUndefined();
    handleSessionCommand('hello', { value }, 'cccc3333');
    expect(conference.users.bbbb2222.participantKey).toBeUndefined();
    handleSessionCommand('hello', { value }, 'bbbb2222');
    expect(conference.users.bbbb2222.participantKey).toBe('key-2');
    window.history.pushState({}, '', '/session/demo');
    useSessionFeaturesStore().setUserGrant('bbbb2222', 'notes', false);
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toEqual({ userId: 'bbbb2222', grants: { notes: false }, participantKey: 'key-2' });
  });

  it('announces the key after joining, unless the call ID has changed', async () => {
    const engine = getMediaEngineInstance();
    const jitsi = getJitsiTestContext();
    const events = jitsi.jsMeet.events;
    const features = useSessionFeaturesStore();
    features.lobbyEnabled = false;
    wireStoreSync(engine);
    await engine.connect();
    jitsi.connection._fire(events.connection.CONNECTION_ESTABLISHED);
    await engine.joinRoom('room', 'Alice', {});
    await flushPromises();
    const sendCommand = vi.spyOn(engine, 'sendCommand');
    const announced = () => sendCommand.mock.calls.filter(([name, value]) => name === 'hello' && value.includes('key-1'));

    let finish = (_linked: boolean) => {};
    const register = vi.spyOn(features, 'registerParticipant').mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    jitsi.conference._fire(events.conference.CONFERENCE_JOINED);
    useLocalStore().id = 'changed';
    features.participantKey = 'key-1';
    sendCommand.mockClear();
    finish(true);
    await flushPromises();
    expect(announced()).toHaveLength(0);

    features.participantKey = '';
    register.mockImplementationOnce(async () => {
      features.participantKey = 'key-1';
      return true;
    });
    jitsi.conference._fire(events.conference.CONFERENCE_JOINED);
    await flushPromises();
    expect(announced()).toHaveLength(1);
    expect(JSON.parse(buildHelloCommand('aaaa1111')).participantKey).toBe('key-1');
  });
});
