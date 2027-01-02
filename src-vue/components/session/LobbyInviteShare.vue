<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import {
  buildSessionShareUrl,
  canNativeShareLink,
  COPY_TIMEOUT_MS,
  copyMeetingShareLink,
  inviteAttendeesToSession,
  nativeShareMeetingLink,
  syncEmailInputAriaInvalid,
} from '@/utils/sessionInviteShare';

const props = defineProps<{ roomName: string }>();

const features = useSessionFeaturesStore();
const engine = getMediaEngineInstance();

const activePane = ref<'' | 'add' | 'share'>('');
const inviteInput = ref('');
const inviteFormEl = ref<HTMLFormElement | null>(null);
const inviteInputEl = ref<HTMLInputElement | null>(null);
const inviteSubmitting = ref(false);
const inviteError = ref('');
const inviteSuccess = ref('');
const shareLinkCopied = ref(false);
const copyFailed = ref(false);
const shareInput = ref<HTMLInputElement | null>(null);
let copyAttempt = 0;
let copyTimer: number | undefined;

const shareMeetingUrl = computed(() => buildSessionShareUrl(props.roomName));
const canShareNative = computed(() => canNativeShareLink());

async function togglePane(pane: 'add' | 'share') {
  activePane.value = activePane.value === pane ? '' : pane;
  inviteError.value = '';
  inviteSuccess.value = '';
  if (activePane.value === 'add') {
    await nextTick();
    inviteInputEl.value?.focus();
  }
}

function onInviteEmailInput(event: Event) {
  const target = event.target as HTMLInputElement;
  target.setCustomValidity('');
  inviteError.value = '';
  inviteSuccess.value = '';
  syncEmailInputAriaInvalid(target);
}

function onInviteEmailBlur(event: Event) {
  syncEmailInputAriaInvalid(event.target as HTMLInputElement);
}

async function onSubmitInvite() {
  inviteError.value = '';
  inviteSuccess.value = '';
  const submittedInput = inviteInput.value;
  inviteSubmitting.value = true;
  const result = await inviteAttendeesToSession(props.roomName, submittedInput, engine);
  inviteSubmitting.value = false;
  const inputMatchesSubmission = inviteInput.value === submittedInput;
  if (!result.ok) {
    if (inputMatchesSubmission) {
      inviteError.value = result.message;
      if (inviteInputEl.value) {
        inviteInputEl.value.setCustomValidity(result.message);
        syncEmailInputAriaInvalid(inviteInputEl.value, true);
        inviteInputEl.value.focus();
      }
    }
    return;
  }
  if (inputMatchesSubmission) {
    inviteInput.value = '';
    inviteFormEl.value?.reset();
    if (inviteInputEl.value) {
      inviteInputEl.value.setCustomValidity('');
      syncEmailInputAriaInvalid(inviteInputEl.value, false);
    }
  }
  inviteSuccess.value = result.message;
}

function onShareInputFocus(event: FocusEvent) {
  (event.target as HTMLInputElement).select();
}

function resetCopyFeedback() {
  copyAttempt++;
  window.clearTimeout(copyTimer);
  shareLinkCopied.value = false;
  copyFailed.value = false;
}

watch([activePane, shareMeetingUrl], resetCopyFeedback);
onBeforeUnmount(resetCopyFeedback);

function showManualCopy() {
  copyFailed.value = true;
  shareInput.value?.focus();
  shareInput.value?.select();
}

async function onCopyShareLink() {
  resetCopyFeedback();
  const attempt = copyAttempt;
  const isCurrent = () => attempt === copyAttempt;
  const pendingCopy = copyMeetingShareLink(shareMeetingUrl.value, isCurrent);
  copyTimer = window.setTimeout(() => {
    copyAttempt++;
    showManualCopy();
  }, COPY_TIMEOUT_MS);
  const copied = await pendingCopy;
  if (!isCurrent()) return;
  window.clearTimeout(copyTimer);
  if (copied) {
    shareLinkCopied.value = true;
    copyTimer = window.setTimeout(() => {
      shareLinkCopied.value = false;
    }, 2000);
  } else {
    showManualCopy();
  }
}

async function onNativeShareLink() {
  if ((await nativeShareMeetingLink(props.roomName, shareMeetingUrl.value)) === 'shared') {
    features.setStageMessage('Meeting link shared.');
  }
}
</script>

<template>
  <div class="lobbyInviteShare" data-testid="lobby-invite-share">
    <form
      v-if="activePane === 'add'"
      id="lobby-invite-pane"
      ref="inviteFormEl"
      class="lobbyActionCard"
      data-testid="lobby-invite-form"
      @submit.prevent="onSubmitInvite"
    >
      <label for="session-invite-emails" class="inviteLabel">Invite attendee by email</label>
      <span id="session-invite-hint" class="inviteFieldHint">
        Format: name@example.com (separate multiple emails with commas)
      </span>
      <div class="inviteInputRow">
        <input
          id="session-invite-emails"
          ref="inviteInputEl"
          v-model="inviteInput"
          type="email"
          name="inviteEmails"
          multiple
          required
          autocomplete="email"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="attendee@example.com"
          :aria-describedby="inviteError ? 'session-invite-hint session-invite-error' : 'session-invite-hint'"
          aria-errormessage="session-invite-error"
          class="inviteEmailInput"
          @input="onInviteEmailInput"
          @blur="onInviteEmailBlur"
        />
        <button
          type="submit"
          class="lobbyPill inviteSubmitBtn"
          :disabled="inviteSubmitting"
        >
          {{ inviteSubmitting ? 'Sending…' : 'Send invite' }}
        </button>
      </div>
      <p
        id="session-invite-error"
        class="inviteErrorMsg"
        :class="{ visible: !!inviteError }"
        role="status"
        aria-live="polite"
      >
        {{ inviteError || 'Please enter a valid email address.' }}
      </p>
      <p v-if="inviteSuccess" class="inviteSuccessMsg" role="status" aria-live="polite">
        {{ inviteSuccess }}
      </p>
      <div v-if="features.guestEmails.length" class="invitedListBlock">
        <span class="invitedListLabel">Invited ({{ features.guestEmails.length }})</span>
        <div class="invitedChips">
          <span v-for="guest in features.guestEmails" :key="guest" class="invitedChip">
            {{ guest }}
          </span>
        </div>
      </div>
    </form>

    <div
      v-if="activePane === 'share'"
      id="lobby-share-pane"
      class="lobbyActionCard"
      data-testid="lobby-share-card"
    >
      <label for="session-share-link" class="inviteLabel">Meeting link</label>
      <span class="inviteFieldHint">
        Share this link with attendees so they can join the meeting.
      </span>
      <div class="shareLinkRow">
        <input
          id="session-share-link"
          ref="shareInput"
          type="text"
          inputmode="url"
          name="shareUrl"
          readonly
          :value="shareMeetingUrl"
          class="inviteEmailInput shareUrlInput"
          @focus="onShareInputFocus"
        />
        <button
          type="button"
          class="lobbyPill shareCopyBtn"
          data-testid="lobby-copy-link-btn"
          @click="onCopyShareLink"
        >
          <AppIcon :name="shareLinkCopied ? 'check' : 'copy'" :size="14" />
          <span>{{ shareLinkCopied ? 'Copied!' : 'Copy link' }}</span>
        </button>
        <button
          v-if="canShareNative"
          type="button"
          class="lobbyPill subtle shareNativeBtn"
          data-testid="lobby-native-share-btn"
          @click="onNativeShareLink"
        >
          <AppIcon name="share" :size="14" />
          <span>Share…</span>
        </button>
      </div>
      <p v-if="copyFailed" class="inviteErrorMsg visible" role="alert">
        Couldn't copy the meeting link. Copy it manually from the field above.
      </p>
    </div>

    <div class="lobbyFooterActions">
      <button
        type="button"
        class="lobbyFooterActionBtn"
        :class="{ active: activePane === 'add' }"
        :aria-expanded="activePane === 'add'"
        aria-controls="lobby-invite-pane"
        data-testid="lobby-add-btn"
        @click="togglePane('add')"
      >
        <AppIcon name="user-plus" :size="14" />
        <span>Add</span>
      </button>
      <button
        type="button"
        class="lobbyFooterActionBtn"
        :class="{ active: activePane === 'share' }"
        :aria-expanded="activePane === 'share'"
        aria-controls="lobby-share-pane"
        data-testid="lobby-share-btn"
        @click="togglePane('share')"
      >
        <AppIcon name="share" :size="14" />
        <span>Share</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.lobbyInviteShare {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgba(79, 110, 247, 0.12);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lobbyFooterActions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.lobbyFooterActionBtn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border-radius: 9999px;
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #334155;
  font-size: 12px;
  font-weight: 600;
  font-family: var(--font-body);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.lobbyFooterActionBtn:hover {
  background: #f1f5f9;
  border-color: #94a3b8;
}

.lobbyFooterActionBtn.active {
  background: rgba(59, 130, 246, 0.12);
  border-color: rgba(59, 130, 246, 0.5);
  color: #1d4ed8;
}

.lobbyActionCard {
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.inviteLabel {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-text-default, #0f172a);
}

.inviteFieldHint {
  display: block;
  font-size: 11.5px;
  color: var(--color-mono40, #64748b);
  line-height: 1.35;
}

.inviteInputRow,
.shareLinkRow {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.inviteEmailInput {
  flex: 1 1 180px;
  min-width: 0;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid #cbd5e1;
  background: #fff;
  color: var(--color-text-default, #0f172a);
  font-size: 13px;
  font-family: var(--font-body);
  box-sizing: border-box;
}

.inviteEmailInput:focus-visible {
  outline: 2px solid rgba(59, 130, 246, 0.45);
  outline-offset: 1px;
}

.inviteEmailInput:user-invalid,
.inviteEmailInput.user-invalid-fallback {
  border-color: #dc2626;
  background-color: #fef2f2;
}

.inviteEmailInput:user-valid {
  border-color: #16a34a;
}

.shareUrlInput {
  color: #334155;
  background: #fff;
}

.lobbyPill {
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 500;
  font-family: var(--font-body);
  cursor: pointer;
  background: var(--btn-primary-bg, #3b82f6);
  color: var(--btn-primary-fg, #fff);
  transition: filter 0.15s ease, background-color 0.15s ease;
}

.lobbyPill:hover {
  filter: brightness(0.96);
}

.lobbyPill.subtle {
  background: #f8fafc;
  color: var(--color-text-default, #334155);
  border-color: var(--line-light, #cbd5e1);
}

.lobbyPill.subtle:hover {
  background: #f1f5f9;
}

.inviteSubmitBtn,
.shareCopyBtn,
.shareNativeBtn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  white-space: nowrap;
}

.inviteSubmitBtn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.inviteErrorMsg {
  display: none;
  margin: 0;
  font-size: 11.5px;
  font-weight: 500;
  color: #dc2626;
}

.inviteErrorMsg.visible,
.lobbyActionCard:has(.inviteEmailInput:user-invalid) .inviteErrorMsg {
  display: block;
}

.inviteSuccessMsg {
  margin: 0;
  font-size: 11.5px;
  font-weight: 500;
  color: #15803d;
}

.invitedListBlock {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 2px;
  padding-top: 6px;
  border-top: 1px solid #e2e8f0;
}

.invitedListLabel {
  font-size: 11px;
  font-weight: 600;
  color: #64748b;
}

.invitedChips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.invitedChip {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 9999px;
  background: #eef2ff;
  color: #3730a3;
  border: 1px solid #c7d2fe;
}
</style>
