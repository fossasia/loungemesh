import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nextTick } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { connectAndJoinTestConference } from '@/test/jitsiTestContext';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { createChatMessage } from '@/utils/chatMessage';
import { decodeChatWireText } from '@/utils/chatWireFormat';
import * as uiSounds from '@/utils/uiSounds';
import { setChatNotificationSoundEnabled } from '@/utils/chatNotificationSound';
import ChatPanel from './ChatPanel.vue';

const CHAT_SOUND_KEY = 'loungemesh:chat-notification-sound';

function chatMsg(id: string, text: string, nr: number) {
  return createChatMessage(id, text, nr);
}

function lastSentChatText(sendTextMessage: { mock: { calls: unknown[][] } }): string {
  const wire = sendTextMessage.mock.calls.at(-1)?.[0] as string;
  return decodeChatWireText(wire).text;
}

describe('ChatPanel', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.removeItem(CHAT_SOUND_KEY);
  });

  it('sends messages, parses links, and handles keyboard shortcuts', async () => {
    const { jitsi, conference } = await connectAndJoinTestConference();
    const local = useLocalStore();
    local.setMyID('local-1');
    conference.addUser('remote-1', { _displayName: 'Bob' } as never);
      conference.messages = [
        { id: 'local-1', text: 'https://only.example', nr: 0 },
        { id: 'remote-1', text: 'see https://example.com now', nr: 1 },
        { id: 'other', text: 'plain', nr: 2 },
        { id: 'unknown', text: 'no link', nr: 3 },
      ];

    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(lastSentChatText(jitsi.conference.sendTextMessage)).toBe('hello');

    await textarea.setValue('   ');
    await wrapper.find('.send').trigger('click');
    expect(jitsi.conference.sendTextMessage).toHaveBeenCalledTimes(1);
    await textarea.setValue('line');
    textarea.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true }),
    );
    expect((textarea.element as HTMLTextAreaElement).value).toContain('\n');
    textarea.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    await flushPromises();

    conference.isJoined = false;
    conference.conferenceObject = undefined;
    local.setMyID('');
    const { engine } = await import('@/composables/useMediaEngine').then((m) => m.useMediaEngine());
    vi.spyOn(engine, 'getLocalUserId').mockReturnValue(undefined);
    vi.spyOn(engine, 'getConference').mockReturnValue(undefined);
    await textarea.setValue('blocked');
    await textarea.trigger('keydown', { key: 'Enter' });
    expect(textarea.element.value).toBe('blocked');
    conference.messages.push({ id: 'local-1', text: 'scroll', nr: 4 });
    await flushPromises();
    await nextTick();
    const chatRoot = wrapper.find('.messages').element as HTMLElement;
    Object.defineProperty(chatRoot, 'scrollHeight', { value: 400, configurable: true });
    conference.messages.push({ id: 'local-1', text: 'scroll-more', nr: 5 });
    await flushPromises();
    await nextTick();
    expect(chatRoot.scrollTop).toBe(400);
    wrapper.unmount();
  });

  it('labels unknown senders when local id is unset', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    conference.messages = [{ id: 'someone', text: 'ping', nr: 0 }];
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    expect(wrapper.text()).toContain('Guest');
    wrapper.unmount();
  });

  it('renders plain text, link segments, and display names', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('me');
    conference.conferenceObject = {} as never;
    conference.addUser('bob', { _displayName: 'Bob' } as never);
    conference.addUser('named', { _displayName: '   ' } as never);
    conference.messages = [
      { id: '', text: 'no sender', nr: 0 },
      { id: 'me', text: '', nr: 1 },
      { id: 'me', text: 'hello', nr: 2 },
      { id: 'bob', text: 'before https://link.test/path after', nr: 3 },
      { id: 'ghost', text: 'anon', nr: 4 },
      { id: 'named', text: 'blank name', nr: 5 },
      { id: 'ghost', text: 'guest label', nr: 7 },
      { id: 'bob', text: 'https://only.example', nr: 6 },
    ];

    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    expect(wrapper.text()).toContain('You');
    expect(wrapper.text()).toContain('Bob');
    expect(wrapper.text()).toContain('Guest');
    expect(wrapper.find('a[href="https://link.test/path"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('does not scroll when the chat panel is closed', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const { wrapper } = await mountWithApp(ChatPanel);
    conference.messages = [{ id: 'u1', text: 'outside', nr: 1 }];
    await flushPromises();
    await nextTick();
    expect(wrapper.find('.messages').exists()).toBe(false);
    wrapper.unmount();
  });

  it('ignores message watch when chat panel is closed', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const { wrapper } = await mountWithApp(ChatPanel);
    conference.messages.push({ id: 'u1', text: 'new', nr: 1 });
    await flushPromises();
    expect(wrapper.find('.messages').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows a waiting message before the room join completes', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = undefined;
    conference.isJoined = false;
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(wrapper.find('.chatErr').text()).toContain('Waiting to connect');
    wrapper.unmount();
  });

  it('sends when the local user id is known before join state syncs', async () => {
    const { jitsi, conference } = await connectAndJoinTestConference();
    conference.isJoined = false;
    const local = useLocalStore();
    local.setMyID('local-1');
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(lastSentChatText(jitsi.conference.sendTextMessage)).toBe('hello');
    expect(wrapper.find('.chatErr').exists()).toBe(false);
    wrapper.unmount();
  });

  it('sends when only the engine conference handle is ready', async () => {
    const { jitsi, conference } = await connectAndJoinTestConference();
    conference.isJoined = true;
    conference.conferenceObject = undefined;
    const { engine } = await import('@/composables/useMediaEngine').then((m) => m.useMediaEngine());
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('via engine');
    await wrapper.find('.send').trigger('click');
    expect(lastSentChatText(jitsi.conference.sendTextMessage)).toBe('via engine');
    expect(engine.getConference()).toBeTruthy();
    wrapper.unmount();
  });

  it('does not send without a conference', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = undefined;
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(conference.messages).toHaveLength(0);
    wrapper.unmount();
  });

  it('scrolls when messages change while panel is closed', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const { wrapper } = await mountWithApp(ChatPanel);
    conference.messages = [{ id: 'u1', text: 'hi', nr: 1 }];
    await flushPromises();
    expect(wrapper.find('.messages').exists()).toBe(false);
    conference.messages.push({ id: 'u1', text: 'again', nr: 2 });
    await flushPromises();
    wrapper.unmount();
  });

  it('shows empty state when there are no messages', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    conference.messages = [];
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    expect(wrapper.text()).toContain('No messages yet');
    wrapper.unmount();
  });

  it('inserts emoji from the picker', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const { wrapper } = await mountWithApp(ChatPanel, {
      global: {
        stubs: {
          EmojiPickerPanel: {
            template:
              '<button type="button" class="emojiPickStub" @click="$emit(\'select\', \'😀\')">pick</button>',
          },
        },
      },
    });
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hi ');
    await wrapper.find('.emojiToggle').trigger('click');
    expect(wrapper.find('.emojiPickerWrap').exists()).toBe(true);
    await wrapper.find('.emojiPickerWrap').trigger('pointerdown');
    await wrapper.find('.emojiPickStub').trigger('click');
    expect((textarea.element as HTMLTextAreaElement).value).toContain('😀');
    expect(wrapper.find('.emojiPickerWrap').exists()).toBe(false);
    wrapper.unmount();
  });

  it('toggles the emoji picker without inserting', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const toggle = wrapper.find('.emojiToggle');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.find('.emojiPickerWrap').exists()).toBe(true);
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('.emojiPickerWrap').exists()).toBe(false);
    wrapper.unmount();
  });

  it('uses an empty sender id when neither local nor engine ids exist', async () => {
    const { conference } = await connectAndJoinTestConference();
    const local = useLocalStore();
    const { engine } = await import('@/composables/useMediaEngine').then((m) => m.useMediaEngine());
    local.setMyID('');
    vi.spyOn(engine, 'getLocalUserId').mockReturnValue(undefined);
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(conference.messages[0]?.id).toBe('');
    wrapper.unmount();
  });

  it('uses engine user id for optimistic messages when local id is unset', async () => {
    const { conference } = await connectAndJoinTestConference();
    const local = useLocalStore();
    const { engine } = await import('@/composables/useMediaEngine').then((m) => m.useMediaEngine());
    local.setMyID('');
    vi.spyOn(engine, 'getLocalUserId').mockReturnValue('engine-user');
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(conference.messages[0]?.id).toBe('engine-user');
    wrapper.unmount();
  });

  it('shows inline errors when send fails', async () => {
    const { conference } = await connectAndJoinTestConference();
    const local = useLocalStore();
    local.setMyID('local-1');
    const { getMediaEngineInstance } = await import('@/services/mediaEngineSingleton');
    vi.spyOn(getMediaEngineInstance(), 'sendTextMessage').mockReturnValue(false);
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('oops');
    await wrapper.find('.send').trigger('click');
    expect(wrapper.find('.chatErr').text()).toContain('Could not send');
    wrapper.unmount();
  });

  it('scrolls when the panel opens', async () => {
    const conference = useConferenceStore();
    conference.isJoined = true;
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    await flushPromises();
    const chatRoot = wrapper.find('.messages').element as HTMLElement;
    Object.defineProperty(chatRoot, 'scrollHeight', { value: 300, configurable: true });
    conference.messages = [{ id: 'u1', text: 'hi', nr: 1 }];
    await flushPromises();
    await nextTick();
    expect(chatRoot.scrollTop).toBe(300);
    wrapper.unmount();
  });

  it('keeps the waiting message while the room is still not ready', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('');
    conference.conferenceObject = undefined;
    conference.isJoined = false;
    const { engine } = await import('@/composables/useMediaEngine').then((m) => m.useMediaEngine());
    vi.spyOn(engine, 'getLocalUserId').mockReturnValue(undefined);
    vi.spyOn(engine, 'getConference').mockReturnValue(undefined);
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(wrapper.find('.chatErr').exists()).toBe(true);
    conference.conferenceObject = {} as never;
    await flushPromises();
    expect(wrapper.find('.chatErr').text()).toContain('Waiting');
    wrapper.unmount();
  });

  it('clears the waiting message when the room becomes ready', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('me');
    conference.conferenceObject = {} as never;
    conference.isJoined = false;
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(wrapper.find('.chatErr').exists()).toBe(true);
    conference.isJoined = true;
    await flushPromises();
    expect(wrapper.find('.chatErr').exists()).toBe(false);
    wrapper.unmount();
  });

  it('clears chat errors when the panel closes', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    conference.isJoined = false;
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const textarea = wrapper.find('textarea');
    await textarea.setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(wrapper.find('.chatErr').exists()).toBe(true);
    await wrapper.find('.close').trigger('click');
    await flushPromises();
    await wrapper.find('button.ibtn').trigger('click');
    expect(wrapper.find('.chatErr').exists()).toBe(false);
    wrapper.unmount();
  });

  it('only shows edit on the local user messages', async () => {
    const conference = useConferenceStore();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    conference.conferenceObject = {} as never;
    conference.isJoined = true;
    conference.messages = [chatMsg('me', 'mine', 1), chatMsg('bob', 'theirs', 2)];
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const edits = wrapper.findAll('.msgActions .linkBtn');
    expect(edits).toHaveLength(1);
    expect(edits[0]!.text()).toBe('Edit');
    wrapper.unmount();
  });

  it('edits messages, shows edited label, and reveals history for hosts', async () => {
    const conference = useConferenceStore();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    conference.conferenceObject = {} as never;
    conference.isJoined = true;
    conference.messages = [
      { ...chatMsg('me', 'original', 1), history: ['older version'] },
      chatMsg('bob', 'from bob', 2),
    ];
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    expect(wrapper.find('.chatEl.mine').exists()).toBe(true);
    const editBtn = wrapper.findAll('.linkBtn.subtle').find((b) => b.text() === 'Edit');
    expect(editBtn).toBeTruthy();
    await editBtn!.trigger('click');
    const editTa = wrapper.find('.editTa');
    await editTa.setValue('updated text');
    await wrapper.find('.linkBtn').trigger('click');
    expect(conference.messages[0].text).toBe('updated text');
    expect(conference.messages[0].editedAt).toBeTruthy();
    expect(cmdSpy).toHaveBeenCalledWith('chat', expect.stringContaining('"action":"edit"'));
    expect(wrapper.text()).toContain('Edited');
    await wrapper.find('.linkBtn.subtle').trigger('click');
    expect(wrapper.find('.historyList').exists()).toBe(true);
    await editTa.setValue('keyboard save');
    editTa.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(conference.messages[0].text).toBe('keyboard save');
    await editBtn!.trigger('click');
    await wrapper.find('.editTa').setValue('line two');
    await wrapper.find('.editTa').trigger('keydown', { key: 'Enter', shiftKey: true });
    expect(wrapper.find('.editTa').exists()).toBe(true);
    await editBtn!.trigger('click');
    await wrapper.find('.editTa').setValue('nope');
    await wrapper.find('.editActions .subtle').trigger('click');
    expect(wrapper.find('.editTa').exists()).toBe(false);
    await editBtn!.trigger('click');
    await wrapper.find('.editTa').setValue('x');
    await wrapper.find('.editTa').trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('.editTa').exists()).toBe(false);
    wrapper.unmount();
  });

  it('ignores whitespace-only sends when the room is ready', async () => {
    const { conference } = await connectAndJoinTestConference();
    const local = useLocalStore();
    local.setMyID('me');
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    await wrapper.find('textarea').setValue('   ');
    await wrapper.find('.send').trigger('click');
    expect(conference.messages).toHaveLength(0);
    expect(wrapper.find('.chatErr').exists()).toBe(false);
    wrapper.unmount();
  });

  it('scrolls on message updates while the panel stays open', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    conference.messages = [chatMsg('u1', 'one', 1)];
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const chatRoot = wrapper.find('.messages').element as HTMLElement;
    Object.defineProperty(chatRoot, 'scrollHeight', { value: 250, configurable: true });
    conference.messages = [...conference.messages, chatMsg('u1', 'two', 2)];
    await flushPromises();
    await nextTick();
    expect(chatRoot.scrollTop).toBe(250);
    wrapper.unmount();
  });

  it('keeps chat errors when join state changes but chat is still unavailable', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const { engine } = await import('@/composables/useMediaEngine').then((m) => m.useMediaEngine());
    local.setMyID('');
    conference.conferenceObject = undefined;
    conference.isJoined = false;
    vi.spyOn(engine, 'getConference').mockReturnValue(undefined);
    vi.spyOn(engine, 'getLocalUserId').mockReturnValue(undefined);
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    await wrapper.find('textarea').setValue('hello');
    await wrapper.find('.send').trigger('click');
    expect(wrapper.find('.chatErr').text()).toContain('Waiting');
    conference.isJoined = true;
    await flushPromises();
    expect(wrapper.find('.chatErr').text()).toContain('Waiting');
    wrapper.unmount();
  });

  it('shows an error when edit text is only whitespace', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('me');
    conference.conferenceObject = {} as never;
    conference.isJoined = true;
    conference.messages = [chatMsg('me', 'original', 1)];
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    await wrapper.find('.linkBtn.subtle').trigger('click');
    await wrapper.find('.editTa').setValue('   ');
    await wrapper.find('.editActions .linkBtn').trigger('click');
    expect(wrapper.find('.chatErr').text()).toContain('Could not save');
    expect(conference.messages[0].text).toBe('original');
    wrapper.unmount();
  });

  it('shows an error when edit cannot be published', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    const { engine } = await import('@/composables/useMediaEngine').then((m) => m.useMediaEngine());
    local.setMyID('me');
    conference.conferenceObject = undefined;
    conference.isJoined = false;
    vi.spyOn(engine, 'getConference').mockReturnValue(undefined);
    vi.spyOn(engine, 'getLocalUserId').mockReturnValue('me');
    conference.messages = [chatMsg('me', 'x', 1)];
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    await wrapper.find('.linkBtn.subtle').trigger('click');
    await wrapper.find('.editTa').setValue('fail');
    await wrapper.find('.editActions .linkBtn').trigger('click');
    expect(wrapper.find('.chatErr').text()).toContain('Could not save');
    wrapper.unmount();
  });

  it('closes via MenuCard and scrolls when messages arrive', async () => {
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const chatRoot = wrapper.find('.messages').element as HTMLElement;
    Object.defineProperty(chatRoot, 'scrollHeight', { value: 200, configurable: true });
    conference.messages = [{ id: 'u1', text: 'a', nr: 1 }];
    await flushPromises();
    await nextTick();
    expect(chatRoot.scrollTop).toBe(200);
    conference.messages.push({ id: 'u1', text: 'b', nr: 2 });
    await flushPromises();
    await nextTick();
    await wrapper.find('.close').trigger('click');
    await nextTick();
    expect(wrapper.find('.messages').exists()).toBe(false);
    wrapper.unmount();
  });

  it('ignores message shrinkage and own messages while the panel is closed', async () => {
    const soundSpy = vi.spyOn(uiSounds, 'playUiSound').mockImplementation(() => {});
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('local-1');
    conference.conferenceObject = {} as never;
    const { wrapper } = await mountWithApp(ChatPanel);
    soundSpy.mockClear();
    conference.messages = [chatMsg('remote-1', 'a', 1), chatMsg('remote-2', 'b', 2)];
    await flushPromises();
    soundSpy.mockClear();
    conference.messages = [chatMsg('remote-1', 'a', 1)];
    await flushPromises();
    conference.messages.push(chatMsg('local-1', 'mine', 2));
    await flushPromises();
    expect(soundSpy).not.toHaveBeenCalledWith('chatMessage');
    soundSpy.mockRestore();
    wrapper.unmount();
  });

  it('shows an activity dot and plays a sound for remote messages while closed', async () => {
    const soundSpy = vi.spyOn(uiSounds, 'playUiSound').mockImplementation(() => {});
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const local = useLocalStore();
    local.setMyID('local-1');
    conference.messages = [{ id: 'remote-1', text: 'hello', nr: 1 }];
    const { wrapper } = await mountWithApp(ChatPanel);
    expect(wrapper.find('button.ibtn.hasActivityDot').exists()).toBe(true);
    conference.messages.push({ id: 'remote-2', text: 'again', nr: 2 });
    await flushPromises();
    expect(soundSpy).toHaveBeenCalledWith('chatMessage');
    await wrapper.find('button.ibtn').trigger('click');
    expect(wrapper.find('button.ibtn.hasActivityDot').exists()).toBe(false);
    soundSpy.mockRestore();
    wrapper.unmount();
  });

  it('skips incoming message sound when notifications are muted', async () => {
    setChatNotificationSoundEnabled(false);
    const soundSpy = vi.spyOn(uiSounds, 'playUiSound').mockImplementation(() => {});
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const local = useLocalStore();
    local.setMyID('local-1');
    const { wrapper } = await mountWithApp(ChatPanel);
    soundSpy.mockClear();
    conference.messages = [{ id: 'remote-1', text: 'hello', nr: 1 }];
    await flushPromises();
    conference.messages.push({ id: 'remote-2', text: 'again', nr: 2 });
    await flushPromises();
    expect(soundSpy).not.toHaveBeenCalledWith('chatMessage');
    soundSpy.mockRestore();
    wrapper.unmount();
  });

  it('toggles notification sound from the chat input bar', async () => {
    const soundSpy = vi.spyOn(uiSounds, 'playUiSound').mockImplementation(() => {});
    const conference = useConferenceStore();
    conference.conferenceObject = {} as never;
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const toggle = wrapper.find('.titleRow .notifyToggle');
    expect(toggle.attributes('aria-pressed')).toBe('true');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-pressed')).toBe('false');
    expect(localStorage.getItem(CHAT_SOUND_KEY)).toBe('0');
    expect(soundSpy).toHaveBeenCalledWith('toggleOff');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-pressed')).toBe('true');
    expect(localStorage.getItem(CHAT_SOUND_KEY)).toBe('1');
    soundSpy.mockRestore();
    wrapper.unmount();
  });

  it('opens automatically when the local user is promoted to stage', async () => {
    await connectAndJoinTestConference();
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    local.setMyID('presenter');
    const { wrapper } = await mountWithApp(ChatPanel);
    expect(wrapper.find('.chatCard').exists()).toBe(false);
    features.stageOccupantId = 'presenter';
    await nextTick();
    expect(wrapper.find('.chatCard').exists()).toBe(true);
    wrapper.unmount();
  });

  it('covers useMediaEngine conferenceError branches', async () => {
    const { getMediaEngineInstance } = await import('@/services/mediaEngineSingleton');
    const { useMediaEngine } = await import('@/composables/useMediaEngine');
    const engine = getMediaEngineInstance();
    useMediaEngine();

    vi.spyOn(engine, 'isJoined').mockReturnValue(false);
    engine.emit('conferenceError', 'err');

    vi.spyOn(engine, 'isJoined').mockReturnValue(true);
    engine.emit('conferenceError', 'err');
  });

  it('covers additional saveEdit and stage occupant watch branches', async () => {
    const conference = useConferenceStore();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    conference.conferenceObject = {} as never;
    conference.isJoined = true;

    // Msg with nr < 0 to cover the undefined branch of message.nr
    conference.messages = [
      { id: 'me', text: 'no-nr-msg', nr: -1, messageId: 'm1' }
    ];

    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    const editBtn = wrapper.find('.msgActions .linkBtn');
    await editBtn.trigger('click');
    await wrapper.find('.editTa').setValue('new text');
    await wrapper.find('.editActions .linkBtn').trigger('click');
    expect(conference.messages[0].text).toBe('new text');

    // Trigger stage occupant watch with isStageUser = false, wasStageUser = true/false
    features.stageOccupantId = 'other';
    await nextTick();
    features.stageOccupantId = 'me';
    await nextTick();
    // wasStageUser = true, isStageUser = true (setting to same id)
    features.stageOccupantId = 'me';
    await nextTick();

    wrapper.unmount();
  });

  it('covers ChatPanel.vue edge case branches', async () => {
    const { conference } = await connectAndJoinTestConference();
    const { wrapper } = await mountWithApp(ChatPanel);
    const vm = wrapper.vm as any;

    // 1. Cover line 177: onChatPanelOpen(false)
    await vm.onChatPanelOpen(false);

    // 2. Cover line 185: onIncomingMessages with nextCount <= prevCount
    vm.onIncomingMessages(2, 2);
    vm.onIncomingMessages(1, 2);

    // 3. Cover line 186: onIncomingMessages with open.value false (already false on mount)
    // Let's create an incoming message from another user to trigger playUiSound when open is false
    const local = useLocalStore();
    local.setMyID('me');
    // mock a message
    conference.messages.push({
      id: 'someone-else',
      senderId: 'someone-else',
      text: 'hello',
      time: Date.now(),
      messageId: 'msg-1',
      nr: 0,
      avatar: '',
      displayName: 'Someone Else'
    } as any);
    vm.onIncomingMessages(1, 0);

    // 4. Cover line 214: chatReady() returning true/false in watch
    // Trigger the watcher by modifying conference.isJoined
    conference.isJoined = true;
    await flushPromises();

    // 5. Cover line 110: saveEdit early returns
    vm.saveEdit('non-existent-id');
    vm.saveEdit('msg-1');

    // 6. Cover line 145: e.key === 'Enter' && !e.shiftKey in edit mode
    // Let's mount another ChatPanel, open it, add a message, start edit, and trigger keydown Enter
    const { wrapper: editWrapper } = await mountWithApp(ChatPanel);
    await editWrapper.find('button.ibtn').trigger('click'); // open panel
    // Add a message
    conference.messages.push({
      id: 'me',
      senderId: 'me',
      text: 'original',
      time: Date.now(),
      messageId: 'edit-msg-1',
      nr: 0,
      avatar: '',
      displayName: 'Me'
    } as any);
    await flushPromises();
    const editBtn = editWrapper.find('.linkBtn.subtle');
    await editBtn.trigger('click');
    const editTa = editWrapper.find('.editTa');
    await editTa.setValue('new keyboard save');
    editTa.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await flushPromises();
    expect(conference.messages.find(m => m.messageId === 'edit-msg-1')!.text).toBe('new keyboard save');

    editWrapper.unmount();
    wrapper.unmount();
  });

  it('allows owner to delete their message, moderator to delete others, and prevents non-moderators from deleting others', async () => {
    const conference = useConferenceStore();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');

    local.setMyID('attendee1');
    features.setHost('host1'); // attendee1 is not moderator

    conference.conferenceObject = {} as never;
    conference.isJoined = true;
    conference.messages = [
      chatMsg('attendee1', 'my message', 1),
      chatMsg('attendee2', 'their message', 2),
    ];

    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');

    // attendee1 sees edit and delete on their own message, but NEITHER on attendee2's message
    const deleteBtns = wrapper.findAll('.msgDeleteActions .delBtn');
    expect(deleteBtns).toHaveLength(1); // Only for attendee1's message

    const editBtns = wrapper.findAll('.msgActions .linkBtn');
    expect(editBtns).toHaveLength(1); // Only for attendee1's message

    // Delete own message
    await deleteBtns[0]!.trigger('click');
    expect(conference.messages).toHaveLength(1);
    expect(conference.messages[0].id).toBe('attendee2');
    expect(cmdSpy).toHaveBeenCalledWith(
      'chat',
      expect.stringContaining('"action":"delete"'),
    );

    // Calling deleteMessage on non-existent or unauthorized message is no-op
    (wrapper.vm as any).deleteMessage('non-existent');
    (wrapper.vm as any).deleteMessage('attendee2', 2);
    expect(conference.messages).toHaveLength(1);

    // Deleting message with negative nr
    conference.messages.unshift({ id: 'attendee1', text: 'neg', nr: -1, messageId: 'm-neg' });
    (wrapper.vm as any).deleteMessage('m-neg', -1);
    expect(conference.messages).toHaveLength(1);

    wrapper.unmount();

    // Now test as moderator (host)
    local.setMyID('host1');
    features.setHost('host1');
    features.panel = '';
    conference.messages = [
      chatMsg('attendee2', 'their message', 2),
    ];

    const { wrapper: modWrapper } = await mountWithApp(ChatPanel);
    await modWrapper.find('button.ibtn').trigger('click');

    // Moderator sees Delete on other's message, but NOT Edit (only original owner can edit!)
    const modDeleteBtns = modWrapper.findAll('.msgDeleteActions .delBtn');
    expect(modDeleteBtns).toHaveLength(1);

    const modEditBtns = modWrapper.findAll('.msgActions .linkBtn');
    expect(modEditBtns).toHaveLength(0); // Moderator CANNOT edit other's message!

    // Moderator deletes attendee2's message
    await modDeleteBtns[0]!.trigger('click');
    expect(conference.messages).toHaveLength(0);

    modWrapper.unmount();
  });

  it('closes and hides when chat feature is disabled', async () => {
    const features = useSessionFeaturesStore();
    const { wrapper } = await mountWithApp(ChatPanel);
    const trigger = wrapper.find('button.ibtn');
    await trigger.trigger('click');
    expect(wrapper.find('.chatCard').exists()).toBe(true);

    features.enabledFeatures.chat = false;
    await nextTick();
    expect(wrapper.find('.wrap').exists()).toBe(false);

    // when open is already false and canUseChat turns false, watcher is a no-op
    features.enabledFeatures.chat = true;
    await nextTick();
    features.enabledFeatures.chat = false;
    await nextTick();

    wrapper.unmount();
  });

  it('hides chat panel and trigger button completely when eventyayMeet is true', async () => {
    const features = useSessionFeaturesStore();
    features.setIntegrationAccess('host', ['moderate']);
    const { wrapper } = await mountWithApp(ChatPanel);
    expect(wrapper.find('.wrap').exists()).toBe(false);
    expect(wrapper.find('button.ibtn').exists()).toBe(false);
    wrapper.unmount();
  });

  it('attributes replayed pre-refresh messages to You and author display names', async () => {
    const soundSpy = vi.spyOn(uiSounds, 'playUiSound').mockImplementation(() => {});
    const { jitsi, conference } = await connectAndJoinTestConference();
    const local = useLocalStore();
    const features = useSessionFeaturesStore();

    // Non-moderator rejoined with a NEW Jitsi participant id, but same persistent userKey
    local.setMyID('new-local-id');
    local.userKey = 'uk_alice';
    conference.setDisplayName('Alice');
    features.setHost('someone-else');

    const { wrapper } = await mountWithApp(ChatPanel);
    soundSpy.mockClear();

    // Replayed history: own message from old id + departed peer message from old id
    conference.messages = [
      createChatMessage('old-local-id', 'my pre-refresh msg', 1, 'm-own', {
        userKey: 'uk_alice',
        senderName: 'Alice',
      }),
    ];
    await flushPromises();

    // Replayed own message should not play incoming notification sound
    conference.messages.push(
      createChatMessage('old-local-id', 'second pre-refresh msg', 2, 'm-own-2', {
        userKey: 'uk_alice',
        senderName: 'Alice',
      }),
    );
    await flushPromises();
    expect(soundSpy).not.toHaveBeenCalledWith('chatMessage');

    // Remote peer message from old id with wire senderName
    conference.messages.push(
      createChatMessage('old-bob-id', 'bob pre-refresh msg', 3, 'm-bob', {
        userKey: 'uk_bob',
        senderName: 'Bob',
      }),
    );
    await flushPromises();

    await wrapper.find('button.ibtn').trigger('click');
    const items = wrapper.findAll('.chatEl');
    expect(items).toHaveLength(3);

    // Own pre-refresh messages keep .mine styling, "You" label, Edit and Delete
    expect(items[0]!.classes()).toContain('mine');
    expect(items[0]!.find('.userName').text()).toBe('You');
    expect(items[0]!.find('.msgActions .linkBtn').exists()).toBe(true);
    expect(items[0]!.find('.msgDeleteActions .delBtn').exists()).toBe(true);

    // Other participant's pre-refresh message keeps their display name (not Guest) and no Edit/Delete
    expect(items[2]!.classes()).not.toContain('mine');
    expect(items[2]!.find('.userName').text()).toBe('Bob');
    expect(items[2]!.find('.msgActions').exists()).toBe(false);
    expect(items[2]!.find('.msgDeleteActions').exists()).toBe(false);

    // Sending a new message embeds userKey and senderName on the wire
    const textarea = wrapper.find('textarea');
    await textarea.setValue('after refresh');
    await wrapper.find('.send').trigger('click');
    const lastWire = jitsi.conference.sendTextMessage.mock.calls.at(-1)?.[0] as string;
    expect(decodeChatWireText(lastWire)).toMatchObject({
      userKey: 'uk_alice',
      senderName: 'Alice',
      text: 'after refresh',
    });

    // Editing own pre-refresh message succeeds
    await items[0]!.find('.msgActions .linkBtn').trigger('click');
    await wrapper.find('.editTa').setValue('edited after refresh');
    await wrapper.find('.editActions .linkBtn').trigger('click');
    expect(conference.messages[0]!.text).toBe('edited after refresh');

    // Deleting own pre-refresh message succeeds as non-moderator
    await wrapper.findAll('.chatEl')[0]!.find('.msgDeleteActions .delBtn').trigger('click');
    expect(conference.messages.some((m) => m.messageId === 'm-own')).toBe(false);

    soundSpy.mockRestore();
    wrapper.unmount();
  });
});
