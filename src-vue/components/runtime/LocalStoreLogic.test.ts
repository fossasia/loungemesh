import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nextTick } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { connectAndJoinTestConference } from '@/test/jitsiTestContext';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useConnectionStore } from '@/stores/connectionStore';
import { useLocalStore } from '@/stores/localStore';
import { makeTrack } from '@/test/makeTrack';
import LocalStoreLogic from './LocalStoreLogic.vue';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import { watchTrackSpeaking } from '@/utils/speakingMeter';

vi.mock('@/utils/speakingMeter', () => ({
  watchTrackSpeaking: vi.fn(),
}));

describe('LocalStoreLogic', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useSessionFeaturesStore().lobbyEnabled = false;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses proximity worker when available', async () => {
    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      terminate() { }
      postMessage() {
        this.onmessage?.({
          data: { volumes: [{ id: 'u1', volume: 0.3 }] },
        } as MessageEvent);
      }
    }
    vi.stubGlobal('Worker', MockWorker);

    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.addUser('u1');
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    local.setMyID('me');

    const { wrapper } = await mountWithApp(LocalStoreLogic);
    local.pos = { x: 1, y: 2 };
    await nextTick();
    await flushPromises();
    expect(conference.users.u1.volume).toBe(0.3);
    wrapper.unmount();
  });

  it('falls back when worker init fails', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('no worker');
        }
      },
    );

    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.addUser('u1');
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    local.setMyID('me');
    local.audio = makeTrack('audio');

    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    local.pos = { x: 3, y: 4 };
    await nextTick();
    expect(getMediaEngineInstance().sendCommand).toBeDefined();
    wrapper.unmount();
  });

  it('ignores worker volumes for unknown users', async () => {
    const volSpy = vi.spyOn(getMediaEngineInstance(), 'setParticipantVolume');
    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      terminate() { }
      postMessage() {
        this.onmessage?.({
          data: { volumes: [{ id: 'unknown', volume: 0.4 }] },
        } as MessageEvent);
      }
    }
    vi.stubGlobal('Worker', MockWorker);

    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    local.setMyID('me');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    local.pos = { x: 1, y: 2 };
    await flushPromises();
    expect(volSpy).not.toHaveBeenCalled();
    volSpy.mockRestore();
    wrapper.unmount();
  });

  it('handles createLocalTracks failure when joined', async () => {
    const conference = useConferenceStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    const createSpy = vi.spyOn(getMediaEngineInstance(), 'createLocalTracks').mockRejectedValueOnce(new Error('denied'));
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    createSpy.mockRestore();
    wrapper.unmount();
  });

  it('skips createLocalTracks when already present', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    local.audio = makeTrack('audio');
    local.video = makeTrack('video');
    const createSpy = vi.spyOn(getMediaEngineInstance(), 'createLocalTracks');

    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    expect(createSpy).not.toHaveBeenCalled();
    createSpy.mockRestore();
    wrapper.unmount();
  });

  it('does not post position updates without local id', async () => {
    const conference = useConferenceStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    const engine = getMediaEngineInstance();
    const cmdSpy = vi.spyOn(engine, 'sendCommand');
    const local = useLocalStore();
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    local.id = '';
    local.pos = { x: 1, y: 2 };
    await nextTick();
    expect(cmdSpy).not.toHaveBeenCalled();
    cmdSpy.mockRestore();
    wrapper.unmount();
  });

  it('handles createLocalTracks rejection when joining', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = true;
    vi.spyOn(getMediaEngineInstance(), 'createLocalTracks').mockRejectedValue(new Error('denied'));
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    expect(local.audio).toBeUndefined();
    wrapper.unmount();
  });

  it('requests media on mount even when not joined', async () => {
    const createSpy = vi.spyOn(getMediaEngineInstance(), 'createLocalTracks');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    expect(createSpy).toHaveBeenCalled();
    createSpy.mockRestore();
    wrapper.unmount();
  });

  it('skips undefined tracks when adding to conference', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    vi.spyOn(engine, 'getConference').mockReturnValue({} as never);
    local.audio = makeTrack('audio');
    local.video = makeTrack('video');
    const addSpy = vi.spyOn(engine, 'addLocalTrack').mockResolvedValue(undefined);
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    addSpy.mockClear();
    local.video = undefined;
    await flushPromises();
    await nextTick();
    expect(addSpy.mock.calls.every(([track]) => track !== undefined)).toBe(true);
    addSpy.mockRestore();
    wrapper.unmount();
  });

  it('publishes speaking state via participant property', async () => {
    vi.mocked(watchTrackSpeaking).mockImplementation((_track, onChange) => {
      onChange(true);
      return () => { };
    });
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    local.audio = makeTrack('audio');
    const propSpy = vi.spyOn(getMediaEngineInstance(), 'setLocalParticipantProperty');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    expect(local.speaking).toBe(true);
    expect(propSpy).toHaveBeenCalledWith('speaking', true);
    propSpy.mockRestore();
    wrapper.unmount();
  });

  it('recenters viewport on window resize', async () => {
    const local = useLocalStore();
    local.setLocalPosition({ x: 2500, y: 2600 });
    Object.defineProperty(window, 'innerWidth', { value: 480, configurable: true });
    local.setPanZoom({ pan: { x: -5500, y: 0 }, scale: 1 });
    const panBefore = { ...local.pan };
    const resizeSpy = vi.spyOn(local, 'handleViewportResize');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(resizeSpy).toHaveBeenCalled();
    expect(local.pos).toEqual({ x: 2500, y: 2600 });
    expect(local.pan.x).toBeGreaterThan(panBefore.x);
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    resizeSpy.mockRestore();
    wrapper.unmount();
  });

  it('recomputes proximity volumes when local audioRadius changes', async () => {
    let workerInstance: { postMessage: ReturnType<typeof vi.fn> } | undefined;
    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      postMessage = vi.fn();
      terminate() {}
      constructor() {
        workerInstance = this;
      }
    }
    vi.stubGlobal('Worker', MockWorker);
    const local = useLocalStore();
    const conference = useConferenceStore();
    local.setMyID('me');
    conference.addUser('far');
    conference.users.far.avatarSize = undefined;
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    workerInstance?.postMessage.mockClear();
    local.setAudioRadius(900);
    await nextTick();
    expect(workerInstance?.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ audioRadius: 900 }),
    );
    wrapper.unmount();
  });

  it('recomputes proximity volumes without worker and ignores radius changes without local id', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('no worker');
        }
      },
    );
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.addUser('u1');
    conference.patchUser('u1', { pos: { x: 400, y: 0 }, avatarSize: undefined });
    local.pos = { x: 0, y: 0 };
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();

    local.id = '';
    local.setAudioRadius(1000);
    await nextTick();

    local.setMyID('me');
    local.setAudioRadius(800);
    await nextTick();
    expect(conference.users.u1.volume).toBeCloseTo(0.5, 2);
    wrapper.unmount();
  });

  it('4.x proximity applies full volume when sphere centers overlap (no worker)', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('no worker');
        }
      },
    );
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('me');
    local.pos = { x: 0, y: 0 };
    local.avatarSize = 200;
    conference.addUser('buddy');
    conference.patchUser('buddy', { pos: { x: 0, y: 0 }, avatarSize: 200 });
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    local.setLocalPosition({ x: 0, y: 0 });
    await nextTick();
    expect(conference.users.buddy.volume).toBeCloseTo(1, 2);
    wrapper.unmount();
  });

  it('does not request media when connection store disconnects', async () => {
    const connection = useConnectionStore();
    connection.connected = true;
    const createSpy = vi.spyOn(getMediaEngineInstance(), 'createLocalTracks');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    createSpy.mockClear();
    connection.connected = false;
    await flushPromises();
    expect(createSpy).not.toHaveBeenCalled();
    createSpy.mockRestore();
    wrapper.unmount();
  });

  it('requests media when connection store becomes connected', async () => {
    const connection = useConnectionStore();
    const local = useLocalStore();
    const createSpy = vi.spyOn(getMediaEngineInstance(), 'createLocalTracks');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    local.audio = undefined;
    local.video = undefined;
    createSpy.mockClear();
    connection.connected = true;
    await flushPromises();
    expect(createSpy).toHaveBeenCalled();
    createSpy.mockRestore();
    wrapper.unmount();
  });

  it('expands room bounds when remote users change', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const boundsSpy = vi.spyOn(local, 'ensureRoomBounds');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    boundsSpy.mockClear();
    conference.addUser('peer');
    await flushPromises();
    expect(boundsSpy).toHaveBeenCalled();
    boundsSpy.mockRestore();
    wrapper.unmount();
  });

  it('unpublishes local tracks while the person is waiting', async () => {
    const engine = getMediaEngineInstance();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const conference = useConferenceStore();
    local.setMyID('guest');
    features.setHost('host');
    features.lobbyEnabled = false;
    conference.isJoined = true;
    const published = makeTrack('audio');
    local.audio = published;
    vi.spyOn(engine, 'getConference').mockReturnValue({
      getLocalTracks: () => [published],
    } as never);
    const remove = vi.spyOn(engine, 'removeLocalTrack').mockResolvedValue(undefined);
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    remove.mockRejectedValueOnce(new Error('fail'));
    features.lobbyEnabled = true;
    await flushPromises();
    expect(remove).toHaveBeenCalledWith(published);
    remove.mockRestore();
    (engine as { removeLocalTrack?: (track: unknown) => Promise<void> }).removeLocalTrack = undefined;
    features.lobbyEnabled = false;
    await flushPromises();
    features.lobbyEnabled = true;
    await flushPromises();
    vi.spyOn(engine, 'getConference').mockReturnValue({} as never);
    features.lobbyEnabled = false;
    await flushPromises();
    features.lobbyEnabled = true;
    await flushPromises();
    vi.spyOn(engine, 'getConference').mockReturnValue(undefined as never);
    features.lobbyEnabled = false;
    await flushPromises();
    features.lobbyEnabled = true;
    await flushPromises();
    wrapper.unmount();
  });

  it('adds local tracks to conference when joined', async () => {
    const { conference } = await connectAndJoinTestConference();
    conference.isJoined = true;
    const local = useLocalStore();
    const addSpy = vi.spyOn(getMediaEngineInstance(), 'addLocalTrack').mockResolvedValue(undefined);
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    local.audio = makeTrack('audio');
    local.video = makeTrack('video');
    await flushPromises();
    await nextTick();
    expect(addSpy).toHaveBeenCalled();
    addSpy.mockRestore();
    wrapper.unmount();
  });

  it('sets full gain when remote user overlaps local position', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('no worker');
        }
      },
    );
    const volSpy = vi.spyOn(getMediaEngineInstance(), 'setParticipantVolume');
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    local.setMyID('me');
    local.pos = { x: 200, y: 300 };
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    conference.addUser('u1');
    conference.patchUser('u1', { pos: { x: 200, y: 300 } });
    await flushPromises();
    expect(volSpy).toHaveBeenCalledWith('u1', 1);
    volSpy.mockRestore();
    wrapper.unmount();
  });

  it('skips publishing a track already on the conference and adds the missing one', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    const published = makeTrack('audio');
    vi.spyOn(engine, 'getConference').mockReturnValue({
      getLocalTracks: () => [published],
    } as never);
    const addSpy = vi.spyOn(engine, 'addLocalTrack').mockResolvedValue(undefined);
    local.audio = makeTrack('audio');
    local.video = makeTrack('video');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    expect(addSpy).toHaveBeenCalledWith(local.video);
    expect(addSpy).not.toHaveBeenCalledWith(local.audio);
    addSpy.mockRestore();
    wrapper.unmount();
  });

  it('skips publishing a track that is referentially identical', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    const publishedAudio = makeTrack('audio');
    const publishedVideo = makeTrack('video');
    vi.spyOn(engine, 'getConference').mockReturnValue({
      getLocalTracks: () => [publishedAudio, publishedVideo],
    } as never);
    const addSpy = vi.spyOn(engine, 'addLocalTrack').mockResolvedValue(undefined);
    local.audio = publishedAudio;
    local.video = publishedVideo;
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    expect(addSpy).not.toHaveBeenCalled();
    addSpy.mockRestore();
    wrapper.unmount();
  });

  it('logs Error failures when publishing a local track', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    vi.spyOn(engine, 'getConference').mockReturnValue({ getLocalTracks: () => [] } as never);
    vi.spyOn(engine, 'addLocalTrack').mockRejectedValue(new Error('publish failed'));
    local.audio = makeTrack('audio');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    expect(local.audio).toBeTruthy();
    wrapper.unmount();
  });

  it('logs non-Error failures when publishing a local track', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    vi.spyOn(engine, 'getConference').mockReturnValue({ getLocalTracks: () => [] } as never);
    vi.spyOn(engine, 'addLocalTrack').mockRejectedValue('string failure');
    local.audio = makeTrack('audio');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    expect(local.audio).toBeTruthy();
    wrapper.unmount();
  });

  it('posts worker updates when the user roster changes', async () => {
    let workerInstance: { postMessage: ReturnType<typeof vi.fn> } | undefined;
    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      postMessage = vi.fn();
      terminate() { }
      constructor() {
        workerInstance = this;
      }
    }
    vi.stubGlobal('Worker', MockWorker);
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    local.setMyID('me');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    conference.addUser('peer');
    await nextTick();
    await flushPromises();
    expect(workerInstance?.postMessage).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('refreshes remote audio when local mute changes while joined', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    const refreshSpy = vi.spyOn(getMediaEngineInstance(), 'refreshRemoteAudio');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    refreshSpy.mockClear();
    local.mute = true;
    await flushPromises();
    expect(refreshSpy).toHaveBeenCalled();
    refreshSpy.mockRestore();
    wrapper.unmount();
  });

  it('skips remote audio refresh when mute changes before join', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = false;
    const refreshSpy = vi.spyOn(getMediaEngineInstance(), 'refreshRemoteAudio');
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();
    refreshSpy.mockClear();
    local.mute = true;
    await flushPromises();
    expect(refreshSpy).not.toHaveBeenCalled();
    refreshSpy.mockRestore();
    wrapper.unmount();
  });

  it('keeps muted remote users silent even when overlapping', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('no worker');
        }
      },
    );
    const volSpy = vi.spyOn(getMediaEngineInstance(), 'setParticipantVolume');
    const conference = useConferenceStore();
    const local = useLocalStore();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;
    local.setMyID('me');
    local.pos = { x: 0, y: 0 };
    const { wrapper } = await mountWithApp(LocalStoreLogic);
    conference.addUser('u1');
    conference.patchUser('u1', { pos: { x: 0, y: 0 }, mute: true });
    await flushPromises();
    expect(volSpy).toHaveBeenCalledWith('u1', 0);
    volSpy.mockRestore();
    wrapper.unmount();
  });

  it('handles video and screenshare deduplication based on videoType', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;

    const publishedCamera = makeTrack('video'); // videoType === 'camera'
    vi.spyOn(engine, 'getConference').mockReturnValue({
      getLocalTracks: () => [publishedCamera],
    } as never);

    const addSpy = vi.spyOn(engine, 'addLocalTrack').mockResolvedValue(undefined);

    local.video = makeTrack('video'); // videoType === 'camera', should be skipped (matches publishedCamera)
    local.screenshare = makeTrack('desktop'); // videoType === 'desktop', should be added (differs from publishedCamera)

    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();

    expect(addSpy).toHaveBeenCalledWith(local.screenshare);
    expect(addSpy).not.toHaveBeenCalledWith(local.video);

    addSpy.mockRestore();
    wrapper.unmount();
  });

  it('publishes microphone audio without removing or colliding with screenshareAudio', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    conference.isJoined = true;
    conference.conferenceObject = {} as never;

    const screenAudio = makeTrack('audio');
    const micAudio = makeTrack('audio');
    local.screenshareAudio = screenAudio;
    local.audio = micAudio;

    vi.spyOn(engine, 'getConference').mockReturnValue({
      getLocalTracks: () => [screenAudio],
    } as never);
    const removeSpy = vi.spyOn(engine, 'removeLocalTrack').mockResolvedValue(undefined);
    const addSpy = vi.spyOn(engine, 'addLocalTrack').mockResolvedValue(undefined);

    const { wrapper } = await mountWithApp(LocalStoreLogic);
    await flushPromises();

    expect(removeSpy).not.toHaveBeenCalledWith(screenAudio);
    expect(addSpy).toHaveBeenCalledWith(micAudio);

    removeSpy.mockRestore();
    addSpy.mockRestore();
    wrapper.unmount();
  });
});
