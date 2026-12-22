<script setup lang="ts">
import { onMounted, onUnmounted, toRaw, watch } from 'vue';
import { useMediaEngine } from '@/composables/useMediaEngine';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useConnectionStore } from '@/stores/connectionStore';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import { ensureLocalTracks } from '@/composables/ensureLocalTracks';
import { throttle } from '@/utils/throttle';
import { sphereCenter, userSize } from '@/constants/pan';
import { getVolumeByDistance } from '@/utils/vector';
import { playbackGainForUser } from '@/utils/participantPlaybackGain';
import { applyWorkerVolume } from '@/components/runtime/applyWorkerVolume';
import { watchTrackSpeaking } from '@/utils/speakingMeter';
import { scheduleReceiverRefresh } from '@/utils/scheduleReceiverRefresh';
import { mediaDebug } from '@/utils/mediaDebug';
import { emitMediaStateSnapshot } from '@/utils/mediaStateSnapshot';
import { isDesktopShareTrack } from '@/utils/screenshareCapture';

const { engine, createLocalTracks, setParticipantVolume } = useMediaEngine();
const conferenceStore = useConferenceStore();
const connectionStore = useConnectionStore();
const localStore = useLocalStore();
const features = useSessionFeaturesStore();

const throttledSendPos = throttle((pos: string) => {
  engine.sendCommand('pos', pos);
}, 200);

let worker: Worker | undefined;
let workerReady = false;
let stopSpeakingWatch: (() => void) | undefined;

function bindSpeakingMonitor() {
  stopSpeakingWatch?.();
  stopSpeakingWatch = undefined;
  if (!localStore.audio) {
    localStore.speaking = false;
    return;
  }
  stopSpeakingWatch = watchTrackSpeaking(localStore.audio, (speaking) => {
    localStore.speaking = speaking;
    if (conferenceStore.isJoined) {
      engine.setLocalParticipantProperty('speaking', speaking);
    }
  });
}

function applyVolumes(myPos: { x: number; y: number }) {
  const myCenter = sphereCenter(myPos, localStore.avatarSize);
  for (const key of Object.keys(conferenceStore.users)) {
    const u = conferenceStore.users[key];
    const proximity = getVolumeByDistance(
      myCenter,
      sphereCenter(u.pos, u.avatarSize ?? userSize.x),
      localStore.audioRadius,
    );
    const gain = playbackGainForUser(u, proximity, key === features.stageOccupantId);
    if (u.volume !== proximity) {
      conferenceStore.patchUser(key, { volume: proximity }, false);
    }
    setParticipantVolume(key, gain);
  }
}

// Callers gate this on `worker && workerReady`, so the worker is always present here.
function postWorkerUpdate(myPos: { x: number; y: number }) {
  const mine = sphereCenter(myPos, localStore.avatarSize);
  const users = Object.values(conferenceStore.users).map((u) => {
    const center = sphereCenter(u.pos, u.avatarSize ?? userSize.x);
    return {
      id: u.id,
      pos: { x: center.x, y: center.y },
    };
  });
  worker!.postMessage({
    myPos: { x: mine.x, y: mine.y },
    users,
    audioRadius: localStore.audioRadius,
  });
}

function syncProximityVolumes(pos: { x: number; y: number }) {
  if (worker && workerReady) {
    postWorkerUpdate(pos);
  } else {
    applyVolumes(pos);
    localStore.calculateUsersOnScreen();
  }
}

function initProximityWorker() {
  if (typeof Worker === 'undefined') return;
  try {
    worker = new Worker(new URL('@/workers/proximityAudio.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (e: MessageEvent<{ volumes: Array<{ id: string; volume: number }> }>) => {
      for (const { id, volume } of e.data.volumes) {
        applyWorkerVolume(
          id,
          volume,
          conferenceStore.users,
          (userId, patch) => conferenceStore.patchUser(userId, patch, false),
          setParticipantVolume,
          id === features.stageOccupantId
        );
      }
      localStore.calculateUsersOnScreen();
    };
    workerReady = true;
  } catch {
    worker = undefined;
  }
}

async function requestMedia() {
  try {
    await ensureLocalTracks(localStore, engine);
  } catch {
    /* user denied or device unavailable */
  }
}

let publishingLocalTracks = false;

async function unpublishLocalTracks() {
  const conf = engine.getConference();
  const published = conf?.getLocalTracks?.() ?? [];
  for (const publishedTrack of published) {
    if (!engine.removeLocalTrack) continue;
    try {
      await engine.removeLocalTrack(publishedTrack);
    } catch (err) {
      mediaDebug('LocalStoreLogic', 'removeLocalTrack:failed', { error: err });
    }
  }
}

async function addLocalTracksToConference() {
  if (features.isLobbyBlocked) {
    await unpublishLocalTracks();
    return;
  }
  const conf = engine.getConference();
  if (!conferenceStore.isJoined || !conf || publishingLocalTracks) return;
  publishingLocalTracks = true;
  try {
    const alreadyPublished = conf.getLocalTracks?.() ?? [];
    const currentTracks = [
      localStore.audio,
      localStore.video,
      localStore.screenshare,
      localStore.screenshareAudio,
    ].filter(Boolean) as any[];

    // Remove any published tracks that are no longer in our store
    for (const published of alreadyPublished) {
      const stillActive = currentTracks.some((t) => toRaw(t) === toRaw(published));
      if (!stillActive) {
        try {
          /* v8 ignore start */
          if (engine.removeLocalTrack) {
            await engine.removeLocalTrack(published);
          }
          /* v8 ignore stop */
        /* v8 ignore start */
        } catch (err) {
          mediaDebug('LocalStoreLogic', 'removeLocalTrack:failed', { error: err });
        }
        /* v8 ignore stop */
      }
    }

    for (const track of [localStore.audio, localStore.video, localStore.screenshare]) {
      if (!track) continue;
      if (
        alreadyPublished.some((existing) => {
          if (toRaw(existing) === toRaw(track)) return true;
          if (existing.getType() === track.getType()) {
            if (track.getType() === 'video') {
              return isDesktopShareTrack(existing) === isDesktopShareTrack(track);
            }
            if (localStore.screenshareAudio && toRaw(existing) === toRaw(localStore.screenshareAudio)) {
              return false;
            }
            return true;
          }
          return false;
        })
      ) {
        continue;
      }
      try {
        await engine.addLocalTrack(track);
        mediaDebug('LocalStoreLogic', 'publishLocalTrack', {
          type: track.getType?.(),
          result: 'added',
        });
      } catch (err) {
        mediaDebug('LocalStoreLogic', 'publishLocalTrack:failed', {
          type: track.getType?.(),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    scheduleReceiverRefresh();
    emitMediaStateSnapshot('addLocalTracksToConference');
  } finally {
    publishingLocalTracks = false;
  }
}

function onResize() {
  localStore.handleViewportResize();
}

onMounted(() => {
  initProximityWorker();
  void requestMedia();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
});

onUnmounted(() => {
  window.removeEventListener('resize', onResize);
  window.removeEventListener('orientationchange', onResize);
  worker?.terminate();
  stopSpeakingWatch?.();
});

watch(
  () => connectionStore.connected,
  (connected) => {
    if (connected) void requestMedia();
  },
);

watch(
  () => conferenceStore.conferenceObject,
  () => {
    const id = engine.getLocalUserId();
    if (id) localStore.setMyID(id);
  },
  { immediate: true },
);

watch(
  () => features.isLobbyBlocked,
  () => {
    void addLocalTracksToConference();
  },
);

watch(
  () => conferenceStore.isJoined,
  async (joined) => {
    if (!joined) return;
    await requestMedia();
    await addLocalTracksToConference();
    localStore.publishLocalPosition();
  },
  { immediate: true },
);

watch(
  () => [conferenceStore.isJoined, localStore.audio, localStore.video, localStore.screenshare] as const,
  () => {
    void addLocalTracksToConference();
  },
);

watch(() => localStore.audio, bindSpeakingMonitor, { immediate: true });

watch(
  () => localStore.mute,
  () => {
    if (conferenceStore.isJoined) engine.refreshRemoteAudio?.();
  },
);

watch(
  () => conferenceStore.usersEpoch,
  () => {
    localStore.ensureRoomBounds();
    if (!localStore.id) return;
    syncProximityVolumes(localStore.pos);
  },
);

watch(
  () => ({ pos: localStore.pos, id: localStore.id }),
  ({ pos, id }) => {
    if (!id) return;
    throttledSendPos(JSON.stringify({ ...pos, id }));
    syncProximityVolumes(pos);
  },
  { deep: true },
);

watch(
  () => localStore.audioRadius,
  () => {
    if (!localStore.id) return;
    syncProximityVolumes(localStore.pos);
  },
);
</script>

<template>
  <span style="display: none" />
</template>
