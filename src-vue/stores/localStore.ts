import { defineStore } from 'pinia';
import { markRaw, nextTick, toRaw } from 'vue';
import type { JitsiTrack } from '@/types/jitsi';
import { isDesktopShareTrack } from '@/utils/screenshareCapture';
import { isAdmittedParticipant } from '@/utils/lobbyAdmission';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import {
  avatarScreenZoomCap,
  avatarSizeFromRadius,
  backgroundToRoomBounds,
  backgroundZoomLimits,
  clampPan,
  clampPositionToBounds,
  clampScale,
  computeFitViewport,
  computeRoomBounds,
  defaultScale,
  initialPanCenterOnUser,
  minScale,
  maxScale,
  preferredRoomScale,
  spreadInitialUserPosition,
  userSize,
  type BackgroundBounds,
  type BackgroundFitMode,
  type PanVec,
  type RoomBounds,
} from '@/constants/pan';

function initialLocalViewport(): { pos: PanVec; pan: PanVec; scale: number; roomBounds: RoomBounds } {
  const pos = spreadInitialUserPosition([]);
  const roomBounds = computeRoomBounds([pos]);
  return {
    pos,
    pan: initialPanCenterOnUser(pos, defaultScale),
    scale: defaultScale,
    roomBounds,
  };
}
import { clampAudioRadius, DEFAULT_AUDIO_RADIUS, isOnScreen } from '@/utils/vector';
import { conferenceOptions } from '@/config/jitsiOptions';
import { buildReceiverConstraints } from '@/utils/receiverConstraints';
import { disposeJitsiTrack, stopMediaStreamTracks } from '@/utils/disposeJitsiTrack';
import {
  collectTracksForRelease,
  releaseLocalMediaTracks,
} from '@/utils/releaseLocalMedia';
import { waitForMediaElementDetach } from '@/utils/clearMediaElement';
import { mediaDebug } from '@/utils/mediaDebug';
import { unlockMediaPlaybackNow } from '@/utils/resumeMediaPlayback';
import { getOrCreateSessionUserKey } from '@/utils/userKey';
import { useConferenceStore } from './conferenceStore';
import { useSessionFeaturesStore } from './sessionFeaturesStore';

function uniqueTracks(tracks: Array<JitsiTrack | undefined>): JitsiTrack[] {
  return [...new Set(tracks.filter(Boolean) as JitsiTrack[])];
}

function getConferenceLocalTracksOfKind(
  conference: { getLocalTracks?: () => JitsiTrack[] } | undefined,
  kind: 'audio' | 'video',
) {
  return conference?.getLocalTracks?.().filter((track) => track.getType() === kind) ?? [];
}

function getConferenceLocalVideoTracks(conference: { getLocalTracks?: () => JitsiTrack[] } | undefined) {
  return getConferenceLocalTracksOfKind(conference, 'video').filter(
    (track) => !isDesktopShareTrack(track),
  );
}

function getConferenceLocalAudioTracks(
  conference: { getLocalTracks?: () => JitsiTrack[] } | undefined,
  screenshareAudio?: JitsiTrack,
) {
  const screenRaw = screenshareAudio ? toRaw(screenshareAudio) : undefined;
  return getConferenceLocalTracksOfKind(conference, 'audio').filter(
    (track) => !screenRaw || toRaw(track) !== screenRaw,
  );
}

export type Vector2 = { x: number; y: number };

export type LocalState = {
  id: string;
  mute: boolean;
  cameraOff: boolean;
  speaking: boolean;
  pos: Vector2;
  pan: Vector2;
  scale: number;
  roomBounds: RoomBounds;
  audioRadius: number;
  avatarSize: number;
  backgroundBounds: BackgroundBounds | null;
  isFittedToBackground: boolean;
  audio?: JitsiTrack;
  video?: JitsiTrack;
  screenshare?: JitsiTrack;
  screenshareAudio?: JitsiTrack;
  screenshareAudioMuted: boolean;
  mutedRemoteScreenshareAudios: Record<string, boolean>;
  videoType?: 'camera' | 'desktop';
  onStage: boolean;
  stageVisible: boolean;
  stageMute: boolean;
  visibleUsers: string[];
  usersOnStage: string[];
  selectedUsersOnStage: string[];
  audioError: boolean;
  videoError: boolean;
  privateNotes: string;
  userKey: string;
};

export const useLocalStore = defineStore('local', {
  state: (): LocalState => {
    const { pos, pan, scale, roomBounds } = initialLocalViewport();
    return {
      id: '',
      userKey: getOrCreateSessionUserKey(),
      mute: false,
      cameraOff: false,
      speaking: false,
      pos,
      pan,
      scale,
      roomBounds,
      audioRadius: DEFAULT_AUDIO_RADIUS,
      avatarSize: userSize.x,
      backgroundBounds: null,
      isFittedToBackground: false,
      audio: undefined,
      video: undefined,
      screenshare: undefined,
      screenshareAudio: undefined,
      screenshareAudioMuted: false,
      mutedRemoteScreenshareAudios: {},
      videoType: 'camera',
      onStage: false,
      stageVisible: true,
      stageMute: false,
      visibleUsers: [],
      usersOnStage: [],
      selectedUsersOnStage: [],
      audioError: false,
      videoError: false,
      privateNotes: '',
    };
  },
  actions: {
    setMyID(id: string) {
      this.id = id;
    },
    setAudioRadius(radius: number) {
      const nextRadius = clampAudioRadius(radius);
      const nextSize = avatarSizeFromRadius(nextRadius);
      const prevSize = this.avatarSize;
      this.audioRadius = nextRadius;
      if (nextSize === prevSize) return;
      const shift = (prevSize - nextSize) / 2;
      this.avatarSize = nextSize;
      this.pos = clampPositionToBounds(
        { x: this.pos.x + shift, y: this.pos.y + shift },
        this.backgroundBounds,
        nextSize,
      );
      this.ensureRoomBounds();
      const preserveFitted = this.isFittedToBackground;
      const pan = { ...this.pan };
      const scale = clampScale(
        this.scale,
        this.minAllowedScale(),
        this.maxAllowedScale(),
      );
      this.setPanZoom({ pan, scale }, preserveFitted ? { fitted: true } : undefined);
      if (this.id) this.publishLocalPosition();
    },
    resetAudioRadius() {
      this.setAudioRadius(DEFAULT_AUDIO_RADIUS);
    },
    setLocalPosition(pos: Vector2) {
      this.pos = clampPositionToBounds(pos, this.backgroundBounds, this.avatarSize);
      this.ensureRoomBounds();
    },
    activePanBounds(): RoomBounds {
      return this.backgroundBounds ? backgroundToRoomBounds(this.backgroundBounds) : this.roomBounds;
    },
    backgroundFitMode(): BackgroundFitMode {
      return 'cover';
    },
    minAllowedScale(): number {
      if (!this.backgroundBounds) return minScale;
      return backgroundZoomLimits(
        this.backgroundBounds,
        this.avatarSize,
        window.innerWidth,
        window.innerHeight,
        this.backgroundFitMode(),
      ).minZoom;
    },
    maxAllowedScale(): number {
      if (!this.backgroundBounds) {
        return Math.max(minScale, avatarScreenZoomCap(this.avatarSize));
      }
      return backgroundZoomLimits(
        this.backgroundBounds,
        this.avatarSize,
        window.innerWidth,
        window.innerHeight,
        this.backgroundFitMode(),
      ).maxZoom;
    },
    ensureRoomBounds() {
      const conference = useConferenceStore();
      const positions = [
        this.pos,
        ...Object.values(conference.users).map((u) => u.pos),
      ];
      if (this.backgroundBounds) {
        positions.push(
          { x: this.backgroundBounds.x, y: this.backgroundBounds.y },
          {
            x: this.backgroundBounds.x + this.backgroundBounds.width - this.avatarSize,
            y: this.backgroundBounds.y + this.backgroundBounds.height - this.avatarSize,
          },
        );
      }
      this.roomBounds = computeRoomBounds(positions, this.roomBounds);
    },
    setPanZoom(payload: { pan: Vector2; scale: number }, options?: { fitted?: boolean }) {
      this.ensureRoomBounds();
      this.isFittedToBackground = !!options?.fitted;
      const scale = clampScale(payload.scale, this.minAllowedScale(), this.maxAllowedScale());
      this.scale = scale;
      const isContainBg = Boolean(this.backgroundBounds) && this.backgroundFitMode() === 'contain';
      this.pan = clampPan(
        payload.pan,
        scale,
        this.activePanBounds(),
        this.backgroundBounds ? 0 : undefined,
        this.backgroundBounds ? 'window' : 'visible',
        isContainBg,
      );
    },
    fitViewportToBackground() {
      if (!this.backgroundBounds) return;
      const next = computeFitViewport(
        this.backgroundBounds,
        window.innerWidth,
        window.innerHeight,
        this.avatarSize,
        this.backgroundFitMode(),
      );
      this.setPanZoom(next, { fitted: true });
      void nextTick(() => this.calculateUsersOnScreen());
    },
    setBackgroundBounds(bounds: BackgroundBounds | null, options?: { autoFit?: boolean }) {
      this.backgroundBounds = bounds;
      if (bounds) {
        const clamped = clampPositionToBounds(this.pos, bounds, this.avatarSize);
        const changed = clamped.x !== this.pos.x || clamped.y !== this.pos.y;
        this.pos = clamped;
        this.ensureRoomBounds();
        if (changed && this.id) {
          this.publishLocalPosition();
        }
        if (options?.autoFit !== false) {
          this.fitViewportToBackground();
        } else {
          this.setPanZoom({ pan: this.pan, scale: this.scale }, { fitted: this.isFittedToBackground });
        }
      } else {
        this.isFittedToBackground = false;
        this.ensureRoomBounds();
        this.setPanZoom({ pan: this.pan, scale: this.scale });
      }
      void nextTick(() => this.calculateUsersOnScreen());
    },
    fitOrCenterViewport() {
      if (this.backgroundBounds) {
        this.fitViewportToBackground();
        return;
      }
      const scale = preferredRoomScale();
      this.setPanZoom({ pan: initialPanCenterOnUser(this.pos, scale), scale });
      void nextTick(() => this.calculateUsersOnScreen());
      window.setTimeout(() => this.calculateUsersOnScreen(), 240);
    },
    handleViewportResize() {
      if (typeof window === 'undefined' || window.innerWidth < 200 || window.innerHeight < 200) return;
      if (this.backgroundBounds && this.isFittedToBackground) {
        this.fitViewportToBackground();
        return;
      }
      this.setPanZoom({ pan: this.pan, scale: this.scale });
      void nextTick(() => this.calculateUsersOnScreen());
      window.setTimeout(() => this.calculateUsersOnScreen(), 240);
    },
    resetViewportForRoom(targetScale?: number) {
      const conference = useConferenceStore();
      const existing = Object.values(conference.users).map((u) => ({
        ...u.pos,
        size: u.avatarSize,
      }));
      this.setLocalPosition(
        spreadInitialUserPosition(existing, this.backgroundBounds, this.avatarSize),
      );
      const scaleToUse = targetScale !== undefined ? clampScale(targetScale) : defaultScale;
      const centerNow = () => {
        if (typeof window === 'undefined' || window.innerWidth < 200 || window.innerHeight < 200) return;
        if (this.backgroundBounds) {
          this.fitViewportToBackground();
        } else {
          const pan = initialPanCenterOnUser(this.pos, scaleToUse);
          this.setPanZoom({ pan, scale: scaleToUse });
        }
        void nextTick(() => this.calculateUsersOnScreen());
      };
      centerNow();
      requestAnimationFrame(centerNow);
      window.setTimeout(centerNow, 150);
      window.setTimeout(centerNow, 400);
    },
    publishLocalPosition() {
      const id = this.id;
      if (!id) return;
      getMediaEngineInstance().sendCommand(
        'pos',
        JSON.stringify({ ...this.pos, id, s: this.avatarSize }),
      );
    },
    setLocalTracks(tracks: JitsiTrack[]) {
      const audioTrack = tracks.find((t) => t.getType?.() === 'audio');
      const videoTrack = tracks.find((t) => t.getType?.() === 'video' && !isDesktopShareTrack(t));
      const desktopTrack = tracks.find((t) => t.getType?.() === 'video' && isDesktopShareTrack(t));
      if (audioTrack) this.audio = markRaw(audioTrack);
      if (videoTrack) {
        if (this.cameraOff) {
          disposeJitsiTrack(videoTrack);
        } else {
          this.video = markRaw(videoTrack);
          this.videoType = 'camera';
        }
      }
      if (desktopTrack) {
        this.screenshare = markRaw(desktopTrack);
      }
    },
    setOnStage(v: boolean) {
      this.onStage = v;
    },
    toggleStage() {
      this.stageVisible = !this.stageVisible;
    },
    toggleStageMute() {
      this.stageMute = !this.stageMute;
    },
    setSelectedUserOnStage(id: string) {
      if (this.selectedUsersOnStage[0] === id) this.selectedUsersOnStage = [];
      else this.selectedUsersOnStage = [id];
    },
    calculateUsersOnScreen() {
      const engine = getMediaEngineInstance();
      const conference = engine.getConference();
      const users = useConferenceStore().users;
      const visibleUserIds: string[] = [];
      const features = useSessionFeaturesStore();
      if (features.isLobbyBlocked) {
        this.visibleUsers = [];
        this.usersOnStage = [];
        if (conferenceOptions.openBridgeChannel) {
          const constraints = buildReceiverConstraints({
            localId: this.id,
            remoteUserIds: Object.keys(users).filter((id) => id && id !== this.id),
            visibleUserIds: [],
            stageIds: [],
          });
          if (constraints) engine.setReceiverConstraints(constraints);
        }
        return;
      }
      const stageOccupantId = features.stageOccupantId;

      document.querySelectorAll('.userContainer').forEach((el) => {
        const htmlEl = el as HTMLElement;
        const uid = htmlEl.id;
        if (!uid) return;
        const rect = htmlEl.getBoundingClientRect();
        if (isOnScreen({ x: rect.x, y: rect.y }, rect.width, rect.height)) {
          visibleUserIds.push(uid);
        }
      });

      const activeSharers = Object.entries(users)
        .filter(([uid, u]) => Boolean(u.screenshare) && isAdmittedParticipant(features, uid))
        .map(([uid]) => uid);
      this.visibleUsers = [...new Set(visibleUserIds)];
      this.usersOnStage = [
        ...new Set([...(stageOccupantId ? [stageOccupantId] : []), ...activeSharers]),
      ];

      mediaDebug('localStore', 'calculateUsersOnScreen', {
        visibleUserIds: this.visibleUsers,
        usersOnStage: this.usersOnStage,
        domUserContainers: document.querySelectorAll('.userContainer').length,
        openBridgeChannel: conferenceOptions.openBridgeChannel,
      });

      if (conferenceOptions.openBridgeChannel) {
        const constraints = buildReceiverConstraints({
          localId: this.id,
          remoteUserIds: Object.keys(users),
          visibleUserIds: this.visibleUsers,
          stageIds: this.usersOnStage,
        });
        if (constraints) {
          mediaDebug('localStore', 'setReceiverConstraints', {
            selectedSources: constraints.selectedSources,
            lastN: constraints.lastN,
            onStageSources: constraints.onStageSources,
          });
          engine.setReceiverConstraints(constraints);
        }
      }
      void conference;
    },
    async toggleMute() {
      if (this.mute) {
        await this.enableMic();
        return;
      }
      await this.disableMic();
    },
    async enableMic() {
      const features = useSessionFeaturesStore();
      if (features.isLocalMicLocked) {
        features.setStageMessage('Your microphone is locked by a moderator.');
        return;
      }
      const engine = getMediaEngineInstance();
      // A live track already exists (e.g. created at join) — just unmute it.
      if (this.audio) {
        if (this.audio.isMuted()) await this.audio.unmute();
        this.mute = false;
        this.audioError = false;
        engine.refreshRemoteAudio?.();
        return;
      }
      try {
        const tracks = await engine.createLocalTracks(['audio']);
        const created = tracks.find((t) => t.getType() === 'audio');
        if (!created) return;
        const conf = engine.getConference();
        if (engine.isJoined()) {
          try {
            // Drop any stale local audio senders before publishing the fresh one.
            await releaseLocalMediaTracks(
              getConferenceLocalAudioTracks(conf, this.screenshareAudio),
              conf,
            );
            await engine.addLocalTrack(created);
          } catch {
            disposeJitsiTrack(created);
            return;
          }
        }
        if (created.isMuted()) await created.unmute();
        this.audio = markRaw(created);
        this.mute = false;
        this.audioError = false;
      } catch {
        this.audioError = true;
        /* user denied or device unavailable */
      }
      engine.refreshRemoteAudio?.();
    },
    async disableMic() {
      const engine = getMediaEngineInstance();
      const conf = engine.getConference();
      const track = this.audio;
      if (track && !track.isMuted?.()) {
        try {
          await track.mute();
        } catch {
          /* track may already be gone */
        }
      }
      this.mute = true;
      this.speaking = false;
      this.audioError = false;
      // Release the device so the OS mic indicator turns off (soft-mute leaves capture open).
      this.audio = undefined;
      await nextTick();
      await releaseLocalMediaTracks(
        uniqueTracks([track, ...getConferenceLocalAudioTracks(conf, this.screenshareAudio)]),
        conf,
      );
      unlockMediaPlaybackNow(engine);
      engine.refreshRemoteAudio?.();
    },
    async toggleCamera() {
      if (this.cameraOff) {
        await this.enableCamera();
        return;
      }
      await this.disableCamera();
    },
    async enableCamera() {
      const features = useSessionFeaturesStore();
      if (features.isLocalCameraLocked) {
        features.setStageMessage('Your camera is locked by a moderator.');
        return;
      }
      const engine = getMediaEngineInstance();
      if (this.video && this.videoType === 'camera') {
        if (this.video.isMuted()) await this.video.unmute();
        this.cameraOff = false;
        this.videoError = false;
        return;
      }
      try {
        const tracks = await engine.createLocalTracks(['video']);
        const created = tracks.find((t) => t.getType() === 'video');
        if (!created) return;
        const conf = engine.getConference();
        if (engine.isJoined()) {
          try {
            await releaseLocalMediaTracks(getConferenceLocalVideoTracks(conf), conf);
            await engine.addLocalTrack(created);
          } catch {
            disposeJitsiTrack(created);
            return;
          }
        }
        disposeJitsiTrack(this.video);
        this.video = markRaw(created);
        this.videoType = 'camera';
        this.cameraOff = false;
        this.videoError = false;
      } catch {
        this.videoError = true;
        /* user denied or device unavailable */
      }
    },
    async disableCamera() {
      const engine = getMediaEngineInstance();
      const conf = engine.getConference();
      const track = this.video;
      const tracksToRelease = uniqueTracks([track, ...getConferenceLocalVideoTracks(conf)]);
      // Capture OS tracks before LocalUser detach clears Jitsi's stream pointers.
      const rawTracks = collectTracksForRelease(tracksToRelease);
      this.cameraOff = true;
      this.video = undefined;
      this.videoType = 'camera';
      this.videoError = false;
      await nextTick();
      await waitForMediaElementDetach();
      await releaseLocalMediaTracks(tracksToRelease, conf);
      stopMediaStreamTracks(rawTracks);
    },
    async stopAllLocalMedia() {
      const engine = getMediaEngineInstance();
      await releaseLocalMediaTracks([this.audio, this.video, this.screenshare, this.screenshareAudio], engine.getConference());
      this.audio = undefined;
      this.video = undefined;
      this.screenshare = undefined;
      this.screenshareAudio = undefined;
      this.videoType = 'camera';
      this.speaking = false;
      this.cameraOff = true;
      this.mute = true;
      this.audioError = false;
      this.videoError = false;
    },
  },
});
