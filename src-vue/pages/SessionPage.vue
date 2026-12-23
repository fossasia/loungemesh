<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import JitsiConnection from '@/components/runtime/JitsiConnection.vue';
import LocalStoreLogic from '@/components/runtime/LocalStoreLogic.vue';
import PanWrapper from '@/components/layout/PanWrapper.vue';
import Room from '@/components/room/Room.vue';
import FooterBar from '@/components/layout/FooterBar.vue';
import IconButton from '@/components/ui/IconButton.vue';
import RemoteUsers from '@/components/room/RemoteUsers.vue';
import LocalUser from '@/components/room/LocalUser.vue';
import AppHeader from '@/components/layout/AppHeader.vue';
import ErrorHandler from '@/components/common/ErrorHandler.vue';
import ConnectionBanner from '@/components/common/ConnectionBanner.vue';
import { defineAsyncComponent } from 'vue';
import ScreenshareButton from '@/components/footer/ScreenshareButton.vue';
import SharedScreens from '@/components/screenshare/SharedScreens.vue';
import { demoteFromStage, applyStagePromote, broadcastStageLayout } from '@/utils/sessionStage';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';

const ChatPanel = defineAsyncComponent(() => import('@/components/chat/ChatPanel.vue'));
const StagePresentation = defineAsyncComponent(
  () => import('@/components/stage/StagePresentation.vue'),
);
const SessionTools = defineAsyncComponent(() => import('@/components/session/SessionTools.vue'));
const SessionFeaturePanels = defineAsyncComponent(
  () => import('@/components/session/SessionFeaturePanels.vue'),
);
const LobbyOverlay = defineAsyncComponent(() => import('@/components/session/LobbyOverlay.vue'));
const OrientationPrompt = defineAsyncComponent(
  () => import('@/components/session/OrientationPrompt.vue'),
);
const WhiteboardOverlay = defineAsyncComponent(
  () => import('@/components/session/WhiteboardOverlay.vue'),
);
const StagePreviewDialog = defineAsyncComponent(
  () => import('@/components/stage/StagePreviewDialog.vue'),
);
import { useLocalStore } from '@/stores/localStore';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import { useReconnectStore } from '@/stores/reconnectStore';
import { useMediaEngine } from '@/composables/useMediaEngine';
import { formatRemainingTime, getMeetingLimitStatus } from '@/utils/meetingLimit';
import AppIcon from '@/components/ui/AppIcon.vue';
import StatusScreen from '@/components/common/StatusScreen.vue';
import { sessionIdentifier } from '@/utils/sessionIdentifier';
import LeaveDialog from '@/components/session/LeaveDialog.vue';
import LobbyInviteShare from '@/components/session/LobbyInviteShare.vue';
import SessionRecordButton from '@/components/session/SessionRecordButton.vue';
import { useSessionRecorder } from '@/composables/useSessionRecorder';
import { useSessionRecording } from '@/composables/useSessionRecording';
import { useSessionExport } from '@/composables/useSessionExport';
import { makeRecorderSources } from '@/utils/sessionRecorderSources';
import { playUiSound } from '@/utils/uiSounds';
import { minScale, preferredRoomScale } from '@/constants/pan';

/** Absorbs `props: true` route param so it is not forwarded as a stray DOM attribute (multi-root page). */
/* v8 ignore next */
const props = defineProps<{ id: string }>();

const route = useRoute();
const identifier = computed(() =>
  sessionIdentifier(route.params.id ?? props.id),
);

const local = useLocalStore();
const conf = useConferenceStore();
const features = useSessionFeaturesStore();
const reconnectStore = useReconnectStore();
const { disconnect, leaveRoom, engine } = useMediaEngine();
const router = useRouter();

// Pinia can preserve pan/zoom across navigations; force a deterministic recenter per session.
watch(
  [() => identifier.value, () => route.query.zoom],
  () => {
    /* v8 ignore next 6 */
    const shouldZoomOut =
      route.query.zoom === 'out' ||
      route.query.zoom === 'min' ||
      (typeof window !== 'undefined' && window.self !== window.top && route.query.zoom !== 'in');
    const targetScale = shouldZoomOut ? minScale : preferredRoomScale();
    local.resetViewportForRoom(targetScale);
  },
  { immediate: true },
);

watch(
  () => props.id,
  (id) => {
    if (id) conf.setConferenceName(id);
  },
  { immediate: true },
);

const sessionId = computed(() => String(route.params.id ?? props.id ?? ''));
const roomOpen = computed(() => features.configLoaded && !features.isLobbyBlocked);
const { exportNotes, exportNotesRtf, exportWhiteboard, exportRecording } = useSessionExport(() => sessionId.value);

const recorder = useSessionRecorder(makeRecorderSources(local, conf));
const recording = useSessionRecording(recorder, exportRecording);
const selectedQuality = ref<'720p' | '480p'>('720p');

const showLeaveDialog = ref(false);
const showLobbyDropdown = ref(false);
const lobbyMenuRef = ref<HTMLElement | null>(null);

function onDocumentPointerDown(event: PointerEvent) {
  if (showLobbyDropdown.value && !lobbyMenuRef.value?.contains(event.target as Node)) {
    showLobbyDropdown.value = false;
  }
}

function approve(entryId: string) {
  const email = features.controlEmail();
  engine.sendCommand(
    'lobby',
    JSON.stringify({ action: 'approve', id: entryId, ...(email ? { email } : {}) }),
  );
  features.approveLobby(entryId);
}

function reject(entryId: string) {
  const email = features.controlEmail();
  engine.sendCommand(
    'lobby',
    JSON.stringify({ action: 'reject', id: entryId, ...(email ? { email } : {}) }),
  );
  features.rejectLobby(entryId);
}

watch(
  () => [conf.isJoined, features.userRole] as const,
  ([joined, role]) => {
    if (!joined) return;
    engine.setLocalParticipantProperty('role', role);
  },
  { immediate: true },
);

function admitAll() {
  const waiters = [...features.lobbyWaiting];
  for (const w of waiters) {
    approve(w.id);
  }
}

function requestLeave() {
  playUiSound('tap');
  if (features.isHost) {
    showLeaveDialog.value = true;
    return;
  }
  void doLeave();
}

function runBestEffortSync(fn: () => void) {
  try {
    fn();
  } catch {
    // Best-effort teardown; intentional leave must still finish remaining cleanup and navigate
  }
}

async function teardownSessionMedia() {
  showLeaveDialog.value = false;
  reconnectStore.setIntentionalLeave(true);
  try {
    await recording.stopIfRecording();
  } catch {
    // Best-effort teardown
  }
  runBestEffortSync(() => {
    if (features.stageOccupantId === local.id) {
      demoteFromStage(engine, local.id);
    }
    local.setOnStage(false);
    engine.setLocalParticipantProperty('onStage', false);
  });
  // Await track release so the camera LED turns off before navigating away
  try {
    await local.stopAllLocalMedia();
  } catch {
    // Best-effort teardown
  }
  runBestEffortSync(() => leaveRoom());
  runBestEffortSync(() => conf.leaveConference());
  runBestEffortSync(() => disconnect());
}

async function exitSessionRoute() {
  if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
    window.parent.postMessage({ source: 'loungemesh', action: 'leave', event: 'hangup', type: 'hangup' }, '*');
  } else {
    await router.push('/');
  }
}

async function doLeave() {
  await teardownSessionMedia();
  await exitSessionRoute();
}

const meetingEndedByLimit = ref(false);
const meetingEndedMessage = ref('');
const meetingLimitWarningMs = ref<number | null>(null);
const limitWarningDismissed = ref(false);
let limitTimer: ReturnType<typeof setTimeout> | undefined;

const meetingLimitWarningText = computed(() =>
  meetingLimitWarningMs.value === null
    ? ''
    : `This meeting will end in ${formatRemainingTime(meetingLimitWarningMs.value)}.`,
);

async function closeForTimeLimit() {
  if (meetingEndedByLimit.value) return;
  clearTimeout(limitTimer);
  limitTimer = undefined;
  meetingLimitWarningMs.value = null;
  meetingEndedMessage.value = features.meetingEnforceLimit
    ? 'This meeting reached its scheduled time limit and has ended for everyone.'
    : 'This meeting reached the 8-hour time limit and has ended for everyone.';
  meetingEndedByLimit.value = true;
  reconnectStore.setIntentionalLeave(true);
  reconnectStore.setRetryAction(undefined);
  await teardownSessionMedia();
}

function evaluateMeetingLimit() {
  clearTimeout(limitTimer);
  limitTimer = undefined;
  if (features.meetingDeadlineMs === null || meetingEndedByLimit.value) return;
  const status = getMeetingLimitStatus(features.meetingDeadlineMs);
  if (status.phase === 'ended') {
    void closeForTimeLimit();
    return;
  }
  meetingLimitWarningMs.value = status.phase === 'warning' ? status.remainingMs : null;
  limitTimer = setTimeout(evaluateMeetingLimit, status.nextCheckMs);
}

watch(
  () => features.meetingDeadlineMs,
  (deadlineMs) => {
    clearTimeout(limitTimer);
    limitTimer = undefined;
    limitWarningDismissed.value = false;
    if (deadlineMs === null) {
      meetingLimitWarningMs.value = null;
      return;
    }
    evaluateMeetingLimit();
  },
  { immediate: true },
);

watch(
  () => props.id,
  () => {
    clearTimeout(limitTimer);
    limitTimer = undefined;
    meetingEndedByLimit.value = false;
    meetingEndedMessage.value = '';
    meetingLimitWarningMs.value = null;
    limitWarningDismissed.value = false;
  },
);

async function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    if (!meetingEndedByLimit.value) {
      await features.refreshMeetingTiming(props.id);
    }
    evaluateMeetingLimit();
  }
}

const showStagePreviewDialog = ref(false);

let stageInviteInterval: ReturnType<typeof setInterval> | undefined;

watch(
  () => [features.stageInvitationPending, features.isLocalStageOccupant] as const,
  ([pending, isOccupant]) => {
    if (pending && !isOccupant) {
      showStagePreviewDialog.value = true;
    } else if (!pending && !isOccupant) {
      showStagePreviewDialog.value = false;
    }
  }
);

watch(
  () => [features.stageInvitationPending, features.isLocalStageOccupant, showStagePreviewDialog.value] as const,
  ([pending, isOccupant, dialogOpen]) => {
    if (stageInviteInterval) {
      clearInterval(stageInviteInterval);
      stageInviteInterval = undefined;
    }
    if (pending && !isOccupant && dialogOpen) {
      playUiSound('stageInvite');
      stageInviteInterval = setInterval(() => {
        playUiSound('stageInvite');
      }, 4000);
    }
  },
  { immediate: true }
);

let handReminderInterval: any;
let timingRefreshInterval: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  document.addEventListener('visibilitychange', onVisibilityChange);
  timingRefreshInterval = setInterval(() => {
    if (!meetingEndedByLimit.value) {
      void features.refreshMeetingTiming(props.id);
    }
  }, 5 * 60 * 1000);
  handReminderInterval = setInterval(() => {
    const hasRemoteHand = Object.values(conf.users).some(u => 
      u.properties?.handRaised === true || u.properties?.handRaised === 'true'
    );
    if (hasRemoteHand) {
      playUiSound('handRaise');
    }
  }, 15000);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  clearTimeout(limitTimer);
  limitTimer = undefined;
  if (timingRefreshInterval) {
    clearInterval(timingRefreshInterval);
  }
  if (stageInviteInterval) {
    clearInterval(stageInviteInterval);
  }
  if (handReminderInterval) {
    clearInterval(handReminderInterval);
  }
});
</script>

<template>
  <div class="sessionRoot" :data-session-id="props.id">
  <StatusScreen
    v-if="meetingEndedByLimit"
    title="Meeting Ended"
    :message="meetingEndedMessage"
    icon="clock"
    tone="warning"
    data-testid="meeting-ended-screen"
  >
    <button
      v-if="recording.hasRecording.value"
      type="button"
      class="btnLimitDownload"
      data-testid="btn-limit-download-recording"
      @click="recording.downloadRecording"
    >
      Download Recording
    </button>
    <button
      type="button"
      class="btnLimitHome"
      data-testid="btn-limit-home"
      @click="exitSessionRoute"
    >
      Return Home
    </button>
  </StatusScreen>
  <template v-else>
  <ConnectionBanner />
  <ErrorHandler />
  <AppHeader />
  <JitsiConnection />
  <LocalStoreLogic />
  <StatusScreen
    v-if="!features.configLoaded"
    title="Joining…"
    message="Checking who can enter this meeting."
    icon="user"
  />
  <LobbyOverlay />
  <OrientationPrompt v-if="roomOpen" />
  <PanWrapper v-if="roomOpen">
    <Room :identifier="identifier">
      <RemoteUsers />
      <LocalUser />
    </Room>
  </PanWrapper>
  <SharedScreens v-if="roomOpen && !features.isStageModeActive" />
  <SessionFeaturePanels v-if="roomOpen" />
  <WhiteboardOverlay
    v-if="roomOpen && features.panel === 'whiteboard'"
    :on-close="() => (features.panel = '')"
  />
  <StagePreviewDialog
    v-if="showStagePreviewDialog"
    @close="showStagePreviewDialog = false"
  />
  <StagePresentation
    v-if="features.isStageModeActive"
    mode="audience"
  />
  <p v-if="features.stageMessage" class="stageToast" role="status">{{ features.stageMessage }}</p>
  <div
    v-if="meetingLimitWarningText && !limitWarningDismissed"
    class="meetingLimitBanner"
    role="status"
    aria-live="polite"
    data-testid="meeting-limit-banner"
  >
    <AppIcon name="clock" :size="15" />
    <span>{{ meetingLimitWarningText }}</span>
    <button
      type="button"
      class="meetingLimitClose"
      aria-label="Dismiss meeting end warning"
      data-testid="meeting-limit-dismiss"
      @click="limitWarningDismissed = true"
    >
      <AppIcon name="close" :size="14" />
    </button>
  </div>

  <!-- Top Moderation Changes Banner -->
  <div
    v-if="features.canModerate && features.pendingModerationChanges.length > 0"
    class="modPendingBanner"
    data-testid="mod-pending-banner"
  >
    <div
      v-for="item in features.pendingModerationChanges"
      :key="item.id"
      class="modPendingItem"
    >
      <div class="modPendingText">
        <span>Pending <strong>{{ item.type === 'whiteboard' ? 'Whiteboard' : 'Notes' }}</strong> from <strong>{{ item.authorName }}</strong></span>
        <span class="modPendingTimer">(Auto-approves in 15s)</span>
      </div>
      <div class="modPendingButtons">
        <button
          type="button"
          class="btnAccept"
          @click="features.approveModerationChange(item.id, engine)"
        >
          Accept
        </button>
        <button
          type="button"
          class="btnReject"
          @click="features.rejectModerationChange(item.id, engine)"
        >
          Reject
        </button>
      </div>
    </div>
  </div>

  <!-- Top-right Host & Moderator Lobby Menu -->
  <div
    v-if="features.isHost || features.isModerator"
    ref="lobbyMenuRef"
    class="lobbyMenuContainer"
    @keydown.esc="showLobbyDropdown = false"
  >
    <button
      type="button"
      class="lobbyMenuBtn"
      :class="{ hasWaiters: features.lobbyWaiting.length > 0 }"
      :aria-expanded="showLobbyDropdown"
      aria-label="Lobby queue"
      @click="showLobbyDropdown = !showLobbyDropdown"
      title="Lobby Queue"
    >
      <AppIcon name="user" :size="16" />
      <span class="lobbyBtnLabel">Lobby</span>
      <span v-if="features.lobbyWaiting.length > 0" class="lobbyBadge">
        {{ features.lobbyWaiting.length }}
      </span>
    </button>
    <div v-if="showLobbyDropdown" class="lobbyDropdownCard">
      <div class="lobbyDropdownHeader">
        <h3>Waiting Room</h3>
        <div class="lobbyHeaderMeta">
          <span class="lobbyCount">{{ features.lobbyWaiting.length }} waiting</span>
          <button
            v-if="features.lobbyWaiting.length > 1"
            type="button"
            class="btnDropdownAdmitAll"
            @click="admitAll"
          >
            Admit all
          </button>
        </div>
      </div>
      <div class="lobbyDropdownBody">
        <div v-if="features.lobbyWaiting.length === 0" class="lobbyEmptyState">
          No one is waiting in the lobby.
        </div>
        <div
          v-else
          v-for="w in features.lobbyWaiting"
          :key="w.id"
          class="lobbyDropdownRow"
        >
          <div class="lobbyUserAvatar">
            {{ w.name.slice(0, 2).toUpperCase() }}
          </div>
          <div class="lobbyUserInfo">
            <div class="lobbyUserMain">
              <strong class="lobbyUserName">{{ w.name }}</strong>
              <span v-if="w.email" class="lobbyUserEmail" :title="w.email">{{ w.email }}</span>
            </div>
            <p v-if="w.reason" class="lobbyUserReason">"{{ w.reason }}"</p>
          </div>
          <div class="lobbyDropdownActions">
            <button
              type="button"
              class="btnAdmit"
              title="Admit"
              @click="approve(w.id)"
            >
              Admit
            </button>
            <button
              type="button"
              class="btnDeny"
              title="Deny"
              @click="reject(w.id)"
            >
              Deny
            </button>
          </div>
        </div>
      </div>
      <LobbyInviteShare :room-name="sessionId || features.resolveRoomName()" />
    </div>
  </div>
  <Transition name="fade">
    <div
      v-if="features.panel && features.panel !== 'whiteboard' && features.panel !== 'notes' && features.panel !== 'chat'"
      class="panelBackdrop"
      @click="features.panel = ''"
    />
  </Transition>
  <FooterBar v-if="roomOpen">
    <SessionTools />
    <IconButton
      class="mobilePrimary"
      :label="features.isLocalCameraLocked ? 'Camera locked' : local.cameraOff ? 'Turn on camera' : 'Turn off camera'"
      :title="features.isLocalCameraLocked ? 'Camera locked by a moderator' : undefined"
      :warning="local.cameraOff || features.isLocalCameraLocked"
      :error="local.videoError || features.isLocalCameraLocked"
      :sound="local.cameraOff ? 'toggleOn' : 'toggleOff'"
      @click="local.toggleCamera()"
    >
      <template #icon>
        <AppIcon :name="features.isLocalCameraLocked ? 'lock' : local.cameraOff ? 'video-off' : 'video'" />
      </template>
    </IconButton>
    <IconButton
      class="mobilePrimary"
      :label="features.isLocalMicLocked ? 'Mic locked' : local.mute ? 'Unmute' : 'Mute'"
      :title="features.isLocalMicLocked ? 'Microphone locked by a moderator' : undefined"
      :warning="local.mute || features.isLocalMicLocked"
      :error="local.audioError || features.isLocalMicLocked"
      :sound="local.mute ? 'toggleOn' : 'toggleOff'"
      @click="local.toggleMute()"
    >
      <template #icon>
        <AppIcon :name="features.isLocalMicLocked ? 'lock' : local.mute ? 'mic-off' : 'mic'" />
      </template>
    </IconButton>
    <ScreenshareButton />
    <IconButton
      v-if="features.stageInvitationPending || features.isLocalStageOccupant"
      label="Presenter Settings"
      :active="showStagePreviewDialog"
      :warning="features.stageInvitationPending"
      class="stageBtn"
      :class="{ animatePulse: features.stageInvitationPending }"
      @click="showStagePreviewDialog = !showStagePreviewDialog"
    >
      <template #icon>
        <AppIcon name="stage" />
      </template>
    </IconButton>
    <SessionRecordButton
      v-if="(features.isHost || features.isModerator || features.allowParticipantRecording) && recorder.isSupported"
      :is-recording="recorder.isRecording.value"
      v-model:quality="selectedQuality"
      @toggle="recording.toggleRecording(selectedQuality)"
    />
    <button type="button" class="btn-leave-call mobilePrimary" aria-label="Leave call" title="Leave call" @click="requestLeave">
      <AppIcon name="log-out" :size="21" class="leaveIcon" />
      <span class="leaveLabel">Leave Call</span>
    </button>
    <template #right>
      <IconButton
        v-if="features.isHost || features.isModerator"
        label="Moderator"
        :active="features.panel === 'moderator'"
        sound="panel"
        :title="features.isHost ? 'Host Controls & Settings' : 'Moderator Controls'"
        @click="features.togglePanel('moderator')"
      ><template #icon><AppIcon :name="features.isHost ? 'settings' : 'shield'" /></template></IconButton>
      <IconButton
        v-else
        label="Participants"
        :active="features.panel === 'participants'"
        sound="panel"
        title="View Participants"
        @click="features.togglePanel('participants')"
      ><template #icon><AppIcon name="user" /></template></IconButton>
      <ChatPanel />
    </template>
  </FooterBar>
  <LeaveDialog
    v-if="showLeaveDialog"
    :is-host="features.isHost"
    :is-recording="recorder.isRecording.value"
    :recording-supported="recorder.isSupported"
    :has-recording="recording.hasRecording.value"
    v-model:quality="selectedQuality"
    @cancel="showLeaveDialog = false"
    @leave="doLeave"
    @export-notes="exportNotes"
    @export-notes-rtf="exportNotesRtf"
    @export-whiteboard="exportWhiteboard"
    @export-recording="recording.downloadRecording"
    @toggle-recording="recording.toggleRecording(selectedQuality)"
  />
  </template>
  </div>
</template>

<style scoped>
.meetingLimitBanner {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 10065;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.96);
  color: #1c1917;
  font-size: var(--fs-small);
  font-weight: 700;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  pointer-events: auto;
}

.meetingLimitClose {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: none;
  background: transparent;
  color: #1c1917;
  cursor: pointer;
  opacity: 0.75;
  transition: opacity 0.15s ease;
}

.meetingLimitClose:hover {
  opacity: 1;
}

.btnLimitDownload {
  width: 100%;
  background: var(--bg-tertiary, #2d3139);
  color: var(--text-primary, #f4f4f5);
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.14));
  padding: 14px;
  border-radius: 10px;
  font-weight: 600;
  cursor: pointer;
  margin-bottom: 10px;
}

.btnLimitHome {
  width: 100%;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-fg);
  border: none;
  padding: 14px;
  font-size: var(--fs-body);
  font-weight: var(--fw-bold);
  border-radius: var(--radius-round);
  cursor: pointer;
}
.stageToast {
  position: fixed;
  top: 64px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 10060;
  margin: 0;
  padding: 10px 16px;
  border-radius: var(--radius-sm);
  background: rgba(15, 23, 42, 0.92);
  color: #fff;
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  pointer-events: none;
}

@media (max-width: 768px) {
  .stageToast {
    top: 56px;
    left: 8px;
    right: 8px;
    max-width: none;
  }
  .gmeetLobbyBanner {
    top: 8px;
    flex-wrap: wrap;
    justify-content: center;
    border-radius: 16px;
    padding: 8px;
    gap: 8px;
  }
}

.lobbyMenuContainer {
  position: fixed;
  top: 14px;
  right: 18px;
  z-index: 6000;
}

.lobbyMenuBtn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-radius: 20px;
  border: 1px solid var(--line-light, #cbd5e1);
  background: var(--btn-default-bg, #ffffff);
  color: var(--color-text-default, #1e293b);
  font-family: var(--font-body);
  font-size: 0.85rem;
  font-weight: var(--fw-medium, 500);
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
  transition: all 0.2s ease;
  position: relative;
}

.lobbyMenuBtn:hover {
  background: var(--btn-default-bg-hover, #f8fafc);
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}

.btn-leave-call {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.leaveIcon {
  display: none;
}

@media (max-width: 1024px), (orientation: landscape) and (max-height: 500px) {
  .btn-leave-call .leaveIcon {
    display: block;
  }
  .btn-leave-call .leaveLabel {
    display: none;
  }
}

.lobbyMenuBtn.hasWaiters {
  border-color: rgba(79, 110, 247, 0.3);
  animation: lobbyPulse 2.5s infinite;
}

@media (max-width: 768px) {
  .lobbyMenuContainer {
    top: max(10px, env(safe-area-inset-top, 0px));
    right: max(10px, env(safe-area-inset-right, 0px));
  }
  .hostQuickBar {
    gap: 6px;
    align-items: center;
  }
  .quickActionBtn,
  .lobbyMenuBtn {
    box-sizing: border-box;
    width: 32px;
    height: 32px;
    padding: 0;
    gap: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 9999px;
  }
  .lobbyMenuBtn.hasWaiters {
    width: auto;
    padding: 0 9px;
  }
  .quickActionLabel,
  .lobbyBtnLabel {
    display: none;
  }
}

@media (orientation: landscape) and (max-height: 500px) {
  .lobbyMenuContainer {
    top: max(8px, env(safe-area-inset-top, 0px));
    right: max(10px, env(safe-area-inset-right, 0px));
  }
  .quickActionBtn,
  .lobbyMenuBtn {
    box-sizing: border-box;
    height: 32px;
    padding: 0 11px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
}

@keyframes lobbyPulse {
  0%, 100% { box-shadow: 0 2px 8px rgba(79, 110, 247, 0.1); }
  50% { box-shadow: 0 2px 14px rgba(79, 110, 247, 0.25); border-color: rgba(79, 110, 247, 0.5); }
}

.lobbyBadge {
  background: #fa5252;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 10px;
  min-width: 14px;
  text-align: center;
  line-height: 1;
}

.lobbyDropdownCard {
  position: absolute;
  right: 0;
  top: calc(100% + 8px);
  width: min(360px, calc(100vw - 24px));
  max-height: calc(100vh - 80px);
  overflow-y: auto;
  background: rgba(255, 255, 255, 0.98);
  border: 1px solid rgba(79, 110, 247, 0.15);
  border-radius: 16px;
  box-shadow: 0 20px 40px -10px rgba(30, 34, 64, 0.18), 0 5px 15px -3px rgba(30, 34, 64, 0.05);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  padding: 16px;
  box-sizing: border-box;
  animation: dropdownFadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes dropdownFadeIn {
  from { opacity: 0; transform: translateY(-8px) scale(0.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

.lobbyDropdownHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid rgba(79, 110, 247, 0.1);
  padding-bottom: 10px;
  margin-bottom: 12px;
}

.lobbyDropdownHeader h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: #1e2240;
}

.lobbyCount {
  font-size: 11px;
  font-weight: 600;
  color: #6970a0;
  background: #f1f5f9;
  padding: 2px 8px;
  border-radius: 20px;
}

.lobbyDropdownBody {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 280px;
  overflow-y: auto;
  padding-right: 2px;
}

.lobbyEmptyState {
  text-align: center;
  color: #6970a0;
  font-size: 13px;
  padding: 24px 0;
  font-weight: 500;
}

.lobbyDropdownRow {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid #f1f5f9;
}

.lobbyDropdownRow:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.lobbyUserAvatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: #e0e7ff;
  color: #4f6ef7;
  font-size: 12px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.lobbyUserInfo {
  flex: 1;
  min-width: 0;
}

.lobbyUserMain {
  display: flex;
  flex-direction: column;
}

.lobbyUserName {
  font-size: 13px;
  color: #1e2240;
  font-weight: 600;
}

.lobbyUserEmail {
  font-size: 11px;
  color: #6970a0;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}

.lobbyUserReason {
  font-size: 11px;
  color: #6970a0;
  font-style: italic;
  margin: 4px 0 0;
  background: #f8fafc;
  padding: 4px 6px;
  border-radius: 6px;
}

.lobbyDropdownActions {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex-shrink: 0;
}

.btnAdmit {
  background: #10b981;
  color: #fff;
  border: none;
  padding: 4px 8px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.15s;
}

.btnAdmit:hover {
  background: #059669;
}

.btnDeny {
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  color: #475569;
  padding: 4px 8px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s;
}

.btnDeny:hover {
  background: #e2e8f0;
  border-color: #cbd5e1;
  color: #fa5252;
}

@media (max-width: 768px) {
  .stageToast {
    top: 56px;
  }
}

.panelBackdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.25);
  z-index: 4400;
  pointer-events: auto;
  backdrop-filter: blur(2px);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

@keyframes pulseBtn {
  0% { transform: scale(1); box-shadow: 0 0 0 0 rgba(59, 130, 246, 0.7); }
  70% { transform: scale(1.05); box-shadow: 0 0 0 10px rgba(59, 130, 246, 0); }
  100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(59, 130, 246, 0); }
}

.animatePulse {
  animation: pulseBtn 2s infinite;
  background: var(--btn-primary-bg) !important;
  color: var(--btn-primary-fg) !important;
}

.btnDropdownAdmitAll {
  padding: 3px 10px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 9999px;
  border: 1px solid rgba(34, 197, 94, 0.4);
  background: rgba(34, 197, 94, 0.15);
  color: #4ade80;
  cursor: pointer;
  transition: all 0.15s;
}

.btnDropdownAdmitAll:hover {
  background: #22c55e;
  color: #ffffff;
}

.lobbyHeaderMeta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.modPendingBanner {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 100;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 500px;
  width: calc(100vw - 32px);
  pointer-events: auto;
}
.modPendingItem {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: rgba(255, 255, 255, 0.95);
  border: 1px solid var(--line-dark, rgba(0, 0, 0, 0.15));
  border-radius: 8px;
  padding: 8px 14px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
  backdrop-filter: blur(8px);
}
.modPendingText {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--color-text-default, #1e293b);
}
.modPendingTimer {
  font-size: 11px;
  color: var(--color-mono40, #64748b);
}
.modPendingButtons {
  display: flex;
  gap: 6px;
}
.btnAccept {
  background: #10b981;
  color: #fff;
  border: none;
  border-radius: 4px;
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.btnAccept:hover {
  background: #059669;
}
.btnReject {
  background: #ef4444;
  color: #fff;
  border: none;
  border-radius: 4px;
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.btnReject:hover {
  background: #dc2626;
}
</style>
