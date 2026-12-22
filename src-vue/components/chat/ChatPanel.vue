<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onUnmounted, ref, watch } from 'vue';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import { useMediaEngine } from '@/composables/useMediaEngine';
import { isChatReady } from '@/utils/chatConferenceReady';
import { createChatMessage } from '@/utils/chatMessage';
import {
  canDeleteChatMessage,
  canEditChatMessage,
  chatAuthorStyle,
  formatEditedAt,
} from '@/utils/chatMessage';
import IconButton from '@/components/ui/IconButton.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import MenuCard from '@/components/common/MenuCard.vue';
import { splitMessage } from './splitMessage';
import { displayNameForMessage } from './displayNameForMessage';
import {
  addEmojiToInput,
  commitChatEdit,
  commitChatSend,
  handleChatKeydown,
  scrollChatToBottom,
} from './chatPanelActions';
import { loadFullEmojiPickerPanel } from '@/components/ui/loadEmojiPickerPanel';

const EmojiPickerPanel = defineAsyncComponent(loadFullEmojiPickerPanel);
import {
  isChatNotificationSoundEnabled,
  setChatNotificationSoundEnabled,
} from '@/utils/chatNotificationSound';
import { playUiSound } from '@/utils/uiSounds';
import { bindKeyboardInset } from '@/utils/chatKeyboardInset';

const conference = useConferenceStore();
const local = useLocalStore();
const features = useSessionFeaturesStore();
const { engine, joined: engineJoined } = useMediaEngine();
const open = computed({
  get: () => features.panel === 'chat',
  set: (val) => {
    features.panel = val ? 'chat' : '';
  },
});
const chatSeenCount = ref(0);
const chatRoot = ref<HTMLElement | null>(null);
const inputEl = ref<HTMLTextAreaElement | null>(null);
const editInputEl = ref<HTMLTextAreaElement | null>(null);
const chatError = ref('');
const editingId = ref<string | null>(null);
const editDraft = ref('');
const chatSoundOn = ref(isChatNotificationSoundEnabled());
const emojiPickerTarget = ref<'composer' | 'edit' | null>(null);
onUnmounted(bindKeyboardInset(document.documentElement));

const localUserId = computed(() => local.id || engine.getLocalUserId() || '');

const hasUnreadChat = computed(
  () => !open.value && conference.messages.length > chatSeenCount.value,
);

function markChatSeen() {
  chatSeenCount.value = conference.messages.length;
}

function chatReady() {
  return isChatReady(
    conference.conferenceObject,
    engine.getConference(),
    conference.isJoined,
    engineJoined.value,
    localUserId.value,
  );
}

function sendMessage() {
  const el = inputEl.value as HTMLTextAreaElement;
  const senderId = localUserId.value;
  const result = commitChatSend(
    el.value,
    chatReady(),
    (text) => conference.sendTextMessage(text),
    (text, messageId) => {
      conference.appendChatMessage(createChatMessage(senderId, text, -Date.now(), messageId));
      el.value = '';
      chatError.value = '';
      emojiPickerTarget.value = null;
      playUiSound('send');
    },
  );
  if (!result.ok && result.reason === 'not_ready') {
    chatError.value = 'Waiting to connect to the room…';
  }
  if (!result.ok && result.reason === 'send_failed') {
    chatError.value = 'Could not send message. Try again.';
  }
}

function startEdit(messageId: string, text: string) {
  editingId.value = messageId;
  editDraft.value = text;
  emojiPickerTarget.value = null;
}

function cancelEdit() {
  editingId.value = null;
  editDraft.value = '';
  if (emojiPickerTarget.value === 'edit') {
    emojiPickerTarget.value = null;
  }
}

function saveEdit(messageId: string) {
  const message = conference.messages.find((m) => m.messageId === messageId);
  if (!message || !canEditChatMessage(message, localUserId.value)) return;

  const result = commitChatEdit(
    editDraft.value,
    chatReady(),
    (id, text, editedAt) => {
      conference.editChatMessage(id, text, editedAt, message.nr, message.id);
      engine.sendCommand(
        'chat',
        JSON.stringify({
          action: 'edit',
          messageId: id,
          text,
          editedAt,
          editorId: localUserId.value,
          nr: message.nr >= 0 ? message.nr : undefined,
        }),
      );
    },
    messageId,
  );
  if (!result.ok) {
    chatError.value = 'Could not save edit.';
    return;
  }
  chatError.value = '';
  cancelEdit();
}

function deleteMessage(messageId?: string, nr?: number) {
  const message = messageId
    ? conference.messages.find((m) => m.messageId === messageId)
    : nr !== undefined && nr >= 0
      ? conference.messages.find((m) => m.nr === nr)
      : undefined;
  if (!message || !canDeleteChatMessage(message, localUserId.value, features.canModerate)) {
    return;
  }
  if (!chatReady()) {
    chatError.value = 'Waiting to connect to the room…';
    return;
  }
  const targetId = message.messageId || '';
  const targetNr = !targetId && message.nr >= 0 ? message.nr : undefined;
  conference.removeChatMessage(targetId, targetNr);
  engine.sendCommand(
    'chat',
    JSON.stringify({
      action: 'delete',
      messageId: targetId || undefined,
      nr: targetNr,
      senderId: localUserId.value,
    }),
  );
  chatError.value = '';
}

function onEditKeydown(e: KeyboardEvent, messageId: string) {
  if (e.key === 'Escape') {
    e.preventDefault();
    cancelEdit();
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    saveEdit(messageId);
  }
}

function onKeydown(e: KeyboardEvent) {
  const el = inputEl.value as HTMLTextAreaElement;
  handleChatKeydown(e, el, sendMessage);
}

function toggleEmojiPicker(target: 'composer' | 'edit') {
  emojiPickerTarget.value = emojiPickerTarget.value === target ? null : target;
}

function onEmojiPick(emoji: string) {
  if (emojiPickerTarget.value === 'edit') {
    addEmojiToInput(editInputEl.value, emoji, (next) => {
      editDraft.value = next;
    });
  } else {
    addEmojiToInput(inputEl.value, emoji);
  }
  emojiPickerTarget.value = null;
}

function toggleChatSound() {
  chatSoundOn.value = !chatSoundOn.value;
  setChatNotificationSoundEnabled(chatSoundOn.value);
  playUiSound(chatSoundOn.value ? 'toggleOn' : 'toggleOff');
}

async function scrollChatIfOpen() {
  await nextTick();
  scrollChatToBottom(chatRoot.value);
}

async function onChatPanelOpen(isOpen: boolean) {
  if (!isOpen) {
    cancelEdit();
    emojiPickerTarget.value = null;
    return;
  }
  markChatSeen();
  chatError.value = '';
  await nextTick();
  scrollChatToBottom(chatRoot.value);
}

function onIncomingMessages(nextCount: number, prevCount: number) {
  if (nextCount <= prevCount) return;
  if (open.value) {
    markChatSeen();
    void scrollChatIfOpen();
    return;
  }
  const latest = conference.messages[nextCount - 1];
  if (latest && latest.id !== localUserId.value && chatSoundOn.value) {
    playUiSound('chatMessage');
  }
}

watch(() => conference.messages.length, onIncomingMessages);
watch(
  () => editingId.value !== null && !conference.messages.some((m) => m.messageId === editingId.value),
  (removed) => {
    if (removed) cancelEdit();
  },
);
watch(open, onChatPanelOpen);
watch(
  () => features.stageOccupantId === local.id,
  async (isStageUser, wasStageUser) => {
    if (!isStageUser || wasStageUser) return;
    open.value = true;
    markChatSeen();
    chatError.value = '';
    await nextTick();
    scrollChatToBottom(chatRoot.value);
    inputEl.value?.focus();
  },
);
watch(
  () => [conference.isJoined, engineJoined.value, conference.conferenceObject],
  () => {
    if (chatReady()) chatError.value = '';
  },
);
watch(
  () => features.canUseChat,
  (canChat) => {
    if (!canChat && open.value) {
      open.value = false;
    }
  },
);

defineExpose({ open, deleteMessage });
</script>

<template>
  <div v-if="features.canUseChat" class="wrap">
    <Teleport to="body">
      <MenuCard
        v-if="open"
        title="Chat"
        class="chatCard"
        :onClose="() => (open = false)"
      >
      <template #afterTitle>
        <button
          type="button"
          class="notifyToggle"
          :title="chatSoundOn ? 'Mute message sounds' : 'Unmute message sounds'"
          :aria-label="chatSoundOn ? 'Mute message sounds' : 'Unmute message sounds'"
          :aria-pressed="chatSoundOn"
          @click="toggleChatSound"
        >
          <AppIcon :name="chatSoundOn ? 'bell' : 'bell-off'" :size="18" />
        </button>
      </template>

      <div ref="chatRoot" class="messages">
        <p v-if="!conference.messages.length" class="empty">No messages yet.</p>
        <div
          v-for="message in conference.messages"
          :key="message.messageId || `${message.id}-${message.nr}`"
          class="chatEl"
          :class="{ mine: message.id === localUserId, editing: editingId === message.messageId }"
        >
          <div class="bubble">
            <div class="userName" :style="chatAuthorStyle(message.id)">
              {{ displayNameForMessage(message.id, localUserId, conference.users) }}
            </div>

            <div v-if="editingId === message.messageId" class="editBox">
              <textarea
                :ref="
                  (el) => {
                    editInputEl = el as HTMLTextAreaElement | null;
                  }
                "
                v-model="editDraft"
                class="editTa"
                aria-label="Edit message"
                rows="2"
                @keydown="onEditKeydown($event, message.messageId)"
              />
              <div class="editActions">
                <button type="button" class="linkBtn" @click="saveEdit(message.messageId)">
                  Save
                </button>
                <button type="button" class="linkBtn subtle" @click="cancelEdit">Cancel</button>
                <button
                  type="button"
                  class="editEmojiToggle"
                  title="Insert emoji"
                  aria-label="Insert emoji for edit"
                  :aria-expanded="emojiPickerTarget === 'edit'"
                  @click="toggleEmojiPicker('edit')"
                >
                  <AppIcon name="smile" :size="16" aria-hidden="true" />
                </button>
              </div>
            </div>

            <template v-else>
              <span class="msgText">
                <template v-for="(seg, i) in splitMessage(message.text)" :key="i">
                  <a
                    v-if="seg.href"
                    :href="seg.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    >{{ seg.text }}</a
                  >
                  <span v-else>{{ seg.text }}</span>
                </template>
              </span>
              <div
                v-if="
                  message.editedAt ||
                  canDeleteChatMessage(message, localUserId, features.canModerate)
                "
                class="bubbleMeta"
              >
                <p v-if="message.editedAt" class="edited">
                  Edited {{ formatEditedAt(message.editedAt) }}
                </p>
                <div
                  v-if="canDeleteChatMessage(message, localUserId, features.canModerate)"
                  class="msgActions"
                >
                  <template v-if="canEditChatMessage(message, localUserId)">
                    <button
                      type="button"
                      class="linkBtn subtle iconAction"
                      title="Edit message"
                      aria-label="Edit message"
                      @click="startEdit(message.messageId, message.text)"
                    >
                      <AppIcon name="pencil" :size="14" aria-hidden="true" />
                    </button>
                    <span class="actionDivider" aria-hidden="true" />
                  </template>
                  <button
                    type="button"
                    class="delBtn iconAction"
                    title="Delete message"
                    aria-label="Delete message"
                    @click="deleteMessage(message.messageId, message.nr)"
                  >
                    <AppIcon name="trash" :size="14" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>

      <div v-if="emojiPickerTarget !== null" class="emojiPickerWrap" @pointerdown.stop>
        <EmojiPickerPanel @select="onEmojiPick" />
      </div>

      <p v-if="chatError" class="chatErr" role="alert">{{ chatError }}</p>

      <div class="input">
        <button
          type="button"
          class="emojiToggle"
          title="Insert emoji"
          aria-label="Insert emoji"
          :aria-expanded="emojiPickerTarget === 'composer'"
          @click="toggleEmojiPicker('composer')"
        >
          <AppIcon name="smile" :size="19" />
        </button>
        <label for="chatInput" class="sr-only">Message</label>
        <textarea
          ref="inputEl"
          id="chatInput"
          class="ta"
          rows="1"
          placeholder="Message…"
          @keydown="onKeydown"
        />
        <button
          type="button"
          class="send"
          title="Send message"
          aria-label="Send message"
          @click="sendMessage"
        >
          <AppIcon name="send" :size="16" />
        </button>
      </div>
      </MenuCard>
    </Teleport>

    <IconButton
      label="Chat"
      :highlight="open"
      :activity-dot="hasUnreadChat"
      sound="panel"
      @click="open = !open"
    >
      <template #icon><AppIcon name="chat" /></template>
    </IconButton>
  </div>
</template>

<style scoped>
.wrap {
  position: relative;
  display: inline-flex;
}
.chatCard {
  --chat-inset: 16px;
  --chat-bottom: max(
    88px + env(safe-area-inset-bottom, 0px),
    var(--lm-keyboard-inset, 0px) + 8px
  );
  --chat-avail-h: calc(100dvh - var(--chat-bottom) - 12px - env(safe-area-inset-top, 0px));
  right: var(--chat-inset);
  bottom: var(--chat-bottom);
  width: min(400px, calc(100vw - var(--chat-inset) * 2));
  height: min(720px, var(--chat-avail-h));
  max-height: var(--chat-avail-h);
  overflow: hidden;
}
.chatCard :deep(.header) {
  flex-shrink: 0;
  padding: 10px 14px 8px;
}
.chatCard :deep(.content) {
  padding: 8px 12px 12px;
}
@media (max-width: 768px) {
  .chatCard {
    --chat-inset: 8px;
    --chat-bottom: max(
      112px + env(safe-area-inset-bottom, 0px),
      var(--lm-keyboard-inset, 0px) + 8px
    );
    left: var(--chat-inset);
    width: auto;
    height: min(62dvh, var(--chat-avail-h));
  }
}
.messages {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 2px;
  margin-bottom: 8px;
}
.empty {
  margin: auto;
  padding: 20px 12px;
  text-align: center;
  color: var(--color-mono40);
  font-size: var(--fs-small);
}
.chatEl {
  display: flex;
  min-width: 0;
}
.chatEl.mine {
  justify-content: flex-end;
}
.bubble {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  max-width: 85%;
  padding: 6px 10px;
  border-radius: 12px;
  background: var(--color-bg-card);
  border: 1px solid var(--line-light);
  text-align: left;
  box-sizing: border-box;
}
.chatEl.mine .bubble {
  background: var(--color-mono95);
  border-color: var(--color-mono80);
}
.chatEl.editing .bubble {
  width: 100%;
  max-width: 100%;
}
.userName {
  font-size: 0.72rem;
  line-height: 1.15;
  font-weight: var(--fw-bold);
}
.msgText {
  color: var(--color-text-default);
  font-size: 0.9rem;
  line-height: 1.35;
  white-space: pre-wrap;
  overflow-wrap: break-word;
}
.msgText a {
  color: var(--color-text-primary);
  overflow-wrap: anywhere;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.bubbleMeta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 4px 10px;
  margin-top: 2px;
}
.edited {
  margin: 0;
  font-size: 0.7rem;
  color: var(--color-mono40);
  font-style: italic;
}
.msgActions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  margin-left: auto;
}
.actionDivider {
  width: 1px;
  height: 12px;
  background: var(--color-mono60);
  flex-shrink: 0;
}
.linkBtn,
.delBtn {
  border: none;
  background: transparent;
  padding: 1px 4px;
  border-radius: var(--radius-sm);
  font-family: var(--font-body);
  font-size: 0.7rem;
  font-weight: var(--fw-bold);
  cursor: pointer;
  line-height: 1.2;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.linkBtn {
  color: var(--color-text-primary);
}
.linkBtn.subtle {
  color: var(--color-mono30);
  font-weight: var(--fw-medium);
}
.linkBtn:hover {
  background: var(--btn-default-bg-hover);
  color: var(--color-text-primary);
}
.delBtn {
  color: var(--color-text-warning);
  font-weight: var(--fw-medium);
}
.iconAction {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 3px;
}
.delBtn:hover {
  background: color-mix(in srgb, var(--color-red100) 12%, transparent);
}
@media (pointer: coarse) {
  .linkBtn,
  .delBtn {
    min-height: 28px;
    padding: 3px 6px;
  }
  .iconAction {
    min-width: 28px;
    min-height: 28px;
  }
}
.editBox {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.editTa {
  width: 100%;
  min-width: 0;
  max-height: 160px;
  box-sizing: border-box;
  border: 1.5px solid var(--line-default);
  border-radius: var(--radius-sm);
  padding: 6px 8px;
  background: var(--color-mono100);
  color: var(--color-text-default);
  font-family: var(--font-body);
  font-size: var(--fs-body);
  line-height: 1.4;
  resize: vertical;
  overflow-y: auto;
}
.editTa:focus-visible {
  outline: none;
  border-color: var(--color-blue100);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-blue100) 18%, transparent);
}
.editActions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.editEmojiToggle {
  margin-left: auto;
  border: none;
  background: transparent;
  width: 26px;
  height: 26px;
  padding: 0;
  cursor: pointer;
  color: var(--color-mono40);
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.editEmojiToggle:hover {
  background: var(--btn-default-bg-hover);
  color: var(--color-blue100);
}
.editEmojiToggle[aria-expanded='true'] {
  color: var(--color-blue100);
  background: color-mix(in srgb, var(--color-blue100) 14%, transparent);
}
.editEmojiToggle:focus-visible {
  outline: 2px solid var(--color-blue100);
  outline-offset: 2px;
}
.emojiPickerWrap {
  width: 100%;
  min-width: 0;
  min-height: 0;
  margin-bottom: 10px;
  flex: 0 1 auto;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}
.emojiPickerWrap :deep(.loungeEmojiPicker),
.emojiPickerWrap :deep(.emoji-mart) {
  min-height: 0;
  max-height: min(320px, 42dvh);
}
.emojiPickerWrap :deep(.emoji-mart-scroll) {
  min-height: 0;
}
.emojiToggle {
  border: none;
  background: transparent;
  width: 30px;
  height: 30px;
  padding: 0;
  cursor: pointer;
  color: var(--color-mono40);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-bottom: 1px;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.emojiToggle:hover {
  background: var(--btn-default-bg-hover);
  color: var(--color-blue100);
}
.emojiToggle[aria-expanded='true'] {
  color: var(--color-blue100);
  background: var(--color-mono95);
}
.chatErr {
  flex-shrink: 0;
  margin: 0 0 6px;
  font-size: var(--fs-small);
  color: var(--color-text-warning);
}
.input {
  flex-shrink: 0;
  display: flex;
  flex-direction: row;
  align-items: flex-end;
  border-radius: 20px;
  min-height: 40px;
  background: var(--input-bg);
  border: 1.5px solid var(--color-mono80);
  padding: 3px 5px 3px 8px;
  gap: 6px;
  box-sizing: border-box;
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease;
}
.input:focus-within {
  background: var(--color-mono100);
  border-color: var(--color-blue100);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-blue100) 16%, transparent);
}
.notifyToggle {
  border: none;
  background: transparent;
  width: 28px;
  height: 28px;
  padding: 0;
  margin-left: 2px;
  cursor: pointer;
  color: var(--color-mono30);
  border-radius: var(--radius-round);
  display: flex;
  align-items: center;
  justify-content: center;
}
.notifyToggle:hover {
  background: var(--btn-default-bg-hover);
  color: var(--color-mono10);
}
.notifyToggle[aria-pressed='true'] {
  color: var(--color-blue100);
}
.ta {
  flex: 1;
  min-width: 0;
  resize: none;
  margin: 0;
  padding: 5px 4px 4px;
  border: none;
  outline: none;
  font-family: var(--font-body);
  font-size: var(--fs-body);
  line-height: 1.35;
  color: var(--color-text-default);
  background: transparent;
  max-height: 110px;
  box-sizing: border-box;
}
.ta::placeholder {
  color: var(--color-mono40);
}
.send {
  border: none;
  background: var(--btn-primary-bg);
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 50%;
  cursor: pointer;
  color: var(--btn-primary-fg);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-bottom: 1px;
  transition: filter 0.15s ease, transform 0.15s ease;
}
.send:hover {
  filter: brightness(0.92);
  transform: translateY(-1px);
}
.send:active {
  transform: translateY(0) scale(0.96);
}
.notifyToggle:focus-visible,
.emojiToggle:focus-visible,
.send:focus-visible,
.linkBtn:focus-visible,
.delBtn:focus-visible {
  outline: 2px solid var(--color-blue100);
  outline-offset: 2px;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
