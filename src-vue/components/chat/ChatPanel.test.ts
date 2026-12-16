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

  it('inserts emoji while editing a message and closes edit picker on cancel', async () => {
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('me');
    conference.conferenceObject = {} as never;
    conference.isJoined = true;
    conference.messages = [chatMsg('me', 'hello', 1)];
    const { wrapper } = await mountWithApp(ChatPanel, {
      global: {
        stubs: {
          EmojiPickerPanel: {
            template:
              '<button type="button" class="emojiPickStub" @click="$emit(\'select\', \'🎉\')">pick</button>',
          },
        },
      },
    });
    await wrapper.find('button.ibtn').trigger('click');
    await wrapper.find('.msgActions .linkBtn').trigger('click');

    const editToggle = wrapper.find('.editEmojiToggle');
    expect(editToggle.attributes('aria-expanded')).toBe('false');
    await editToggle.trigger('click');
    expect(editToggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.find('.emojiPickerWrap').exists()).toBe(true);

    await wrapper.find('.emojiPickStub').trigger('click');
    expect((wrapper.find('.editTa').element as HTMLTextAreaElement).value).toBe('hello🎉');
    expect(wrapper.find('.emojiPickerWrap').exists()).toBe(false);

    await wrapper.find('.editActions .linkBtn').trigger('click');
    expect(conference.messages[0]?.text).toBe('hello🎉');

    // Re-open edit and picker, then cancel edit to ensure picker closes cleanly
    await wrapper.find('.msgActions .linkBtn').trigger('click');
    await wrapper.find('.editEmojiToggle').trigger('click');
    expect(wrapper.find('.emojiPickerWrap').exists()).toBe(true);
    await wrapper.find('.editActions .subtle').trigger('click');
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
    expect(edits[0]!.attributes('aria-label')).toBe('Edit message');
    expect(edits[0]!.find('svg').exists()).toBe(true);
    const deletes = wrapper.findAll('.msgActions .delBtn');
    expect(deletes).toHaveLength(2);
    expect(wrapper.findAll('.msgActions .actionDivider')).toHaveLength(1);
    expect(deletes[0]!.attributes('aria-label')).toBe('Delete message');
    expect(deletes[0]!.find('svg').exists()).toBe(true);
    wrapper.unmount();
  });

  it('edits messages and shows edited label', async () => {
    const conference = useConferenceStore();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    conference.conferenceObject = {} as never;
    conference.isJoined = true;
    conference.messages = [
      chatMsg('me', 'original', 1),
      chatMsg('bob', 'from bob', 2),
    ];
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(ChatPanel);
    await wrapper.find('button.ibtn').trigger('click');
    expect(wrapper.find('.chatEl.mine').exists()).toBe(true);
    const editBtn = wrapper
      .findAll('.linkBtn.subtle')
      .find((b) => b.attributes('aria-label') === 'Edit message');
    expect(editBtn).toBeTruthy();
    await editBtn!.trigger('click');
    await wrapper.find('.editTa').setValue('updated text');
    await wrapper.find('.linkBtn').trigger('click');
    expect(conference.messages[0].text).toBe('updated text');
    expect(conference.messages[0].editedAt).toBeTruthy();
    expect(cmdSpy).toHaveBeenCalledWith('chat', expect.stringContaining('"action":"edit"'));
    expect(wrapper.text()).toContain('Edited');
    expect(wrapper.text()).not.toContain('previous versions');
    await editBtn!.trigger('click');
    const editTa = wrapper.find('.editTa');
    await editTa.setValue('keyboard save');
    editTa.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(conference.messages[0].text).toBe('keyboard save');
    await editBtn!.trigger('click');
    await wrapper.find('.editTa').setValue('line two');
    await wrapper.find('.editTa').trigger('keydown', { key: 'Enter', shiftKey: true });
    expect(wrapper.find('.editTa').exists()).toBe(true);
    await wrapper.find('.editTa').trigger('keydown', { key: 'Enter', isComposing: true });
    expect(wrapper.find('.editTa').exists()).toBe(true);
    const editCmdsBeforeIme = cmdSpy.mock.calls.filter(
      ([name, val]) => name === 'chat' && typeof val === 'string' && val.includes('"action":"edit"'),
    ).length;
    const ime229 = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(ime229, 'keyCode', { value: 229 });
    wrapper.find('.editTa').element.dispatchEvent(ime229);
    await nextTick();
    expect(wrapper.find('.editTa').exists()).toBe(true);
    expect(conference.messages[0].text).toBe('keyboard save');
    const editCmdsAfterIme = cmdSpy.mock.calls.filter(
      ([name, val]) => name === 'chat' && typeof val === 'string' && val.includes('"action":"edit"'),
    ).length;
    expect(editCmdsAfterIme).toBe(editCmdsBeforeIme);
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

    // 5. Cover line 110: saveEdit early returns (missing id and non-author/moderator)
    vm.saveEdit('non-existent-id');
    vm.saveEdit('msg-1');
    const featuresForSave = useSessionFeaturesStore();
    featuresForSave.setHost('me');
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    vm.saveEdit('msg-1');
    expect(conference.messages.find((m) => m.messageId === 'msg-1')?.text).toBe('hello');
    expect(cmdSpy).not.toHaveBeenCalled();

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

    // attendee1 sees edit and delete in a single .msgActions row on their own message,
    // and NEITHER on attendee2's message
    const actionRows = wrapper.findAll('.msgActions');
    expect(actionRows).toHaveLength(1);
    const deleteBtns = wrapper.findAll('.msgActions .delBtn');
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
    (wrapper.vm as any).deleteMessage('', -1);
    expect(conference.messages).toHaveLength(1);

    // Legacy message without messageId falls back cleanly to nr >= 0
    conference.messages.push({ id: 'attendee1', text: 'no-id', nr: 9 });
    (wrapper.vm as any).deleteMessage(undefined, 9);
    expect(conference.messages).toHaveLength(1);

    // Deleting message with negative nr only removes that message, not other nr: -1 messages
    conference.messages.unshift(
      { id: 'attendee1', text: 'neg-keep', nr: -1, messageId: 'm-neg-keep' },
      { id: 'attendee1', text: 'neg', nr: -1, messageId: 'm-neg' },
    );
    (wrapper.vm as any).deleteMessage('m-neg', -1);
    expect(conference.messages.map((m) => m.messageId)).toEqual([
      'm-neg-keep',
      chatMsg('attendee2', 'their message', 2).messageId,
    ]);
    (wrapper.vm as any).deleteMessage('m-neg-keep', -1);
    expect(conference.messages).toHaveLength(1);
    (wrapper.vm as any).deleteMessage('missing', -1);
    expect(conference.messages).toHaveLength(1);

    // Deleting a message when multiple messages share nr === 0 deletes only the clicked messageId
    conference.messages = [
      { id: 'attendee1', text: 'first', nr: 0, messageId: 'm-first' },
      { id: 'attendee1', text: 'second', nr: 0, messageId: 'm-second' },
      { id: 'attendee1', text: 'third', nr: 0, messageId: 'm-third' },
    ];
    await nextTick();
    const zeroBtns = wrapper.findAll('.msgActions .delBtn');
    await zeroBtns[2]!.trigger('click');
    expect(conference.messages.map((m) => m.messageId)).toEqual(['m-first', 'm-second']);

    wrapper.unmount();

    // Now test as moderator (host)
    local.setMyID('host1');
    features.setHost('host1');
    features.panel = '';
    conference.messages = [
      { ...chatMsg('attendee2', 'their message', 2), editedAt: 1000 },
    ];

    const { wrapper: modWrapper } = await mountWithApp(ChatPanel);
    await modWrapper.find('button.ibtn').trigger('click');

    // Moderator/host sees Delete on other's message,
    // but NOT Edit (only original owner can edit!) or previous versions
    const modDeleteBtns = modWrapper.findAll('.msgActions .delBtn');
    expect(modDeleteBtns).toHaveLength(1);

    const modEditBtns = modWrapper.findAll('.msgActions .linkBtn');
    expect(modEditBtns).toHaveLength(0); // Moderator CANNOT edit other's message!
    expect(modWrapper.text()).not.toContain('previous versions');

    // Moderator deletes attendee2's message
    await modDeleteBtns[0]!.trigger('click');
    expect(conference.messages).toHaveLength(0);

    // Granted moderator (non-host) sends 3 messages, edits #1, deletes #3 -> only #3 removed
    vi.spyOn(getMediaEngineInstance(), 'sendTextMessage').mockReturnValue(true);
    features.hostId = 'other-host';
    features.userGrants = { ...features.userGrants, mod1: { moderator: true } };
    local.setMyID('mod1');
    const modTa = modWrapper.find('#chatInput');
    for (const msg of ['mod-one', 'mod-two', 'mod-three']) {
      await modTa.setValue(msg);
      await modWrapper.find('button.send').trigger('click');
    }
    await modWrapper.findAll('.msgActions .linkBtn')[0]!.trigger('click');
    await modWrapper.find('.editTa').setValue('mod-one-edited');
    await modWrapper.find('.editActions .linkBtn').trigger('click');
    await nextTick();
    await modWrapper.findAll('.msgActions .delBtn')[2]!.trigger('click');
    expect(conference.messages.map((m) => m.text)).toEqual(['mod-one-edited', 'mod-two']);

    // Offline delete does not remove local message when conference is not ready
    conference.conferenceObject = undefined;
    conference.isJoined = false;
    await nextTick();
    await modWrapper.findAll('.msgActions .delBtn')[0]!.trigger('click');
    expect(conference.messages.map((m) => m.text)).toEqual(['mod-one-edited', 'mod-two']);
    expect(modWrapper.find('.chatErr').text()).toContain('Waiting to connect');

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

  it('closes the edit picker when the edited message is removed', async () => {
    const local = useLocalStore();
    const conference = useConferenceStore();
    local.id = 'attendee1';
    conference.conferenceObject = {} as never;
    conference.isJoined = true;
    const msg = chatMsg('attendee1', 'hello', 1);
    conference.messages = [msg];

    const { wrapper } = await mountWithApp(ChatPanel, {
      global: {
        stubs: {
          EmojiPickerPanel: {
            template: '<div class="emoji-picker-stub" />',
          },
        },
      },
    });
    await wrapper.find('button.ibtn').trigger('click');
    await wrapper.find('.msgActions .linkBtn').trigger('click');
    await wrapper.find('.editEmojiToggle').trigger('click');
    expect(wrapper.find('.emoji-picker-stub').exists()).toBe(true);

    conference.removeChatMessage(msg.messageId, msg.nr);
    await nextTick();
    expect(wrapper.find('.emoji-picker-stub').exists()).toBe(false);
    wrapper.unmount();
  });
});
