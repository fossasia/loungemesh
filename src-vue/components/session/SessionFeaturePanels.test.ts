import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import * as Y from 'yjs';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import SessionFeaturePanels from './SessionFeaturePanels.vue';

const notesEditorStub = {
  name: 'NotesEditor',
  props: ['modelValue', 'readonly'],
  emits: ['update:modelValue', 'blur'],
  template: `<textarea class="notesTa" :value="modelValue" :readonly="readonly" @input="$emit('update:modelValue', $event.target.value)" @blur="$emit('blur')" />`,
};

async function mountPanels() {
  return mountWithApp(SessionFeaturePanels, {
    global: { stubs: { NotesEditor: notesEditorStub } },
  });
}

describe('SessionFeaturePanels', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
  });

  it('syncs notes for host', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    features.panel = 'notes';
    const { wrapper } = await mountPanels();
    await flushPromises();
    const ta = wrapper.find('.notesTa');
    await ta.setValue('shared text');
    vi.advanceTimersByTime(500);
    expect(features.sharedNotes).toBe('shared text');
    wrapper.unmount();
  });

  it('flushes notes on blur when the draft changed', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    features.panel = 'notes';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await flushPromises();
    const ta = wrapper.find('.notesTa');
    await ta.setValue('blur published');
    await ta.trigger('blur');
    vi.advanceTimersByTime(500);
    expect(features.sharedNotes).toBe('blur published');
    expect(cmdSpy).toHaveBeenCalledWith('notes', expect.any(String));
    wrapper.unmount();
  });

  it('keeps scheduling while the user keeps typing', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    features.panel = 'notes';
    const { wrapper } = await mountPanels();
    const ta = wrapper.find('.notesTa');
    await ta.setValue('first');
    await ta.setValue('second');
    vi.advanceTimersByTime(500);
    expect(features.sharedNotes).toBe('second');
    wrapper.unmount();
  });

  it('does not republish when the scheduled draft equals the shared notes', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    features.sharedNotes = 'same';
    features.panel = 'notes';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await flushPromises();
    await wrapper.find('.notesTa').setValue('same');
    vi.advanceTimersByTime(500);
    expect(cmdSpy).not.toHaveBeenCalledWith('notes', expect.any(String));
    wrapper.unmount();
  });

  it('does not publish when shared notes changed before the debounce fired', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    features.sharedNotes = 'base';
    features.panel = 'notes';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await flushPromises();
    await wrapper.find('.notesTa').setValue('edited');
    features.sharedNotes = 'external';
    vi.advanceTimersByTime(500);
    expect(cmdSpy).not.toHaveBeenCalledWith('notes', expect.stringContaining('edited'));
    wrapper.unmount();
  });

  it('runs moderator flows for host', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    conference.addUser('host', { _displayName: 'Host' } as never);
    conference.addUser('peer', { _displayName: 'Peer' } as never);
    features.panel = 'moderator';
    features.lobbyEnabled = false;
    features.stagePromotionEnabled = false;
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await flushPromises();
    features.lobbyWaiting = [{ id: 'w1', name: 'Waiter' }];
    const roomToggles = wrapper.findAll('.roomToggle input');
    await roomToggles[0].setValue(true);
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"enabled":true'));
    await roomToggles[1].setValue(true);
    expect(cmdSpy).toHaveBeenCalledWith('stage', expect.stringContaining('"stagePromotionEnabled":true'));
    expect(wrapper.find('.lobbyBlock').exists()).toBe(false);
    const peerCard = wrapper
      .findAll('.participantCard')
      .find((row) => row.text().includes('Peer'));
    expect(peerCard).toBeTruthy();
    await peerCard!.find('.pill').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('stage', expect.stringContaining('"action":"invite"'));
    const muteBtn = peerCard!.find('button[title="Mute"]');
    const removeBtn = peerCard!.find('button[title="Remove"]');
    await muteBtn!.trigger('click');
    await removeBtn!.trigger('click');
    const peerGrant = peerCard!.find('.grantCheck input');
    await peerGrant.setValue(false);
    expect(cmdSpy).toHaveBeenCalledWith('access', expect.stringContaining('"userId":"peer"'));
    wrapper.unmount();
  });

  it('hides menu card when whiteboard panel is active', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    const { wrapper } = await mountPanels();
    expect(wrapper.find('.featureCard').exists()).toBe(false);
    wrapper.unmount();
  });

  it('syncs remote notes while the notes panel is open when not editing', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'notes';
    features.sharedNotes = 'local';
    const { wrapper } = await mountPanels();
    features.sharedNotes = 'remote';
    await nextTick();
    await flushPromises();
    expect((wrapper.find('.notesTa').element as HTMLTextAreaElement).value).toBe('remote');
    wrapper.unmount();
  });

  it('does not push notes when the user cannot edit', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.setHost('host');
    features.userGrants.guest = { notes: false, whiteboard: false, poll: false };
    features.panel = 'notes';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    const ta = wrapper.find('.notesTa').element as HTMLTextAreaElement;
    ta.value = 'blocked';
    await wrapper.find('.notesTa').trigger('input');
    vi.advanceTimersByTime(500);
    expect(cmdSpy).not.toHaveBeenCalledWith('notes', expect.any(String));
    wrapper.unmount();
  });

  it('does not publish stale notes when the user only focuses the textarea', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('me');
    features.setHost('me');
    features.panel = 'notes';
    features.sharedNotes = 'latest shared';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await wrapper.find('.notesTa').trigger('focus');
    vi.advanceTimersByTime(500);
    expect(cmdSpy).not.toHaveBeenCalledWith('notes', expect.any(String));
    wrapper.unmount();
  });

  it('applies remote notes while focused without local edits', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'notes';
    features.sharedNotes = 'before';
    const { wrapper } = await mountPanels();
    await wrapper.find('.notesTa').trigger('focus');
    features.sharedNotes = 'after';
    await flushPromises();
    expect((wrapper.find('.notesTa').element as HTMLTextAreaElement).value).toBe('after');
    wrapper.unmount();
  });

  it('shows moderator panel without a lobby queue', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.panel = 'moderator';
    const { wrapper } = await mountPanels();
    expect(wrapper.text()).toContain('Participants');
    expect(wrapper.find('.lobbyBlock').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows reset to template for host when a template is loaded', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.setNotesTemplate('# Agenda');
    features.sharedNotes = 'edited';
    features.panel = 'notes';
    const { wrapper } = await mountPanels();
    expect(wrapper.find('.notesResetBtn').exists()).toBe(true);
    wrapper.unmount();
  });

  it('hides reset to template without a host template', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.panel = 'notes';
    const { wrapper } = await mountPanels();
    expect(wrapper.find('.notesResetBtn').exists()).toBe(false);
    wrapper.unmount();
  });

  it('hides reset to template for non-host participants', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.setHost('host');
    features.setNotesTemplate('# Agenda');
    features.panel = 'notes';
    const { wrapper } = await mountPanels();
    expect(wrapper.find('.notesResetBtn').exists()).toBe(false);
    wrapper.unmount();
  });

  it('resets shared notes to the host template and broadcasts', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.setNotesTemplate('# Agenda');
    features.sharedNotes = 'edited';
    features.panel = 'notes';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await flushPromises();
    await wrapper.find('.notesResetBtn').trigger('click');
    expect(features.sharedNotes).toBe('# Agenda');
    expect((wrapper.find('.notesTa').element as HTMLTextAreaElement).value).toBe('# Agenda');
    const commands = cmdSpy.mock.calls
      .filter(([name]) => name === 'notes')
      .map(([, raw]) => JSON.parse(raw as string));
    const begin = commands.find((c) => c.action === 'yjs_begin');
    expect(begin).toEqual({ action: 'yjs_begin', total: 1, transferId: expect.any(String) });
    wrapper.unmount();
  });

  it('resets shared notes to template without RangeError for a 160 KiB Yjs template', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    const largeTemplate = 'd'.repeat(160 * 1024);
    features.setNotesTemplate(largeTemplate);
    features.sharedNotes = 'old content';
    features.ydoc.getXmlFragment('default').insert(0, [new Y.XmlText('old content')]);
    features.panel = 'notes';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    try {
      await flushPromises();
      await wrapper.find('.notesResetBtn').trigger('click');

      const commands = cmdSpy.mock.calls
        .filter(([name]) => name === 'notes')
        .map(([, raw]) => JSON.parse(raw as string));
      const begin = commands.find((c) => c.action === 'yjs_begin');
      const chunks = commands.filter((c) => c.action === 'yjs_chunk');
      expect(begin.total).toBeGreaterThan(1);
      expect(chunks).toHaveLength(begin.total);
      for (const chunk of chunks) {
        expect(chunk.data.length).toBeLessThanOrEqual(8000);
      }

      const encoded = chunks
        .sort((a, b) => a.index - b.index)
        .map((c) => c.data)
        .join('');
      const binary = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
      const targetDoc = new Y.Doc();
      Y.applyUpdate(targetDoc, binary);
      expect(targetDoc.getXmlFragment('default').toString()).toBe(
        `<paragraph>${largeTemplate}</paragraph>`,
      );
    } finally {
      cmdSpy.mockRestore();
      wrapper.unmount();
    }
  });

  it('syncs notes draft when remote notes change', async () => {
    const local = useLocalStore();
    local.setMyID('me');
    const features = useSessionFeaturesStore();
    features.setHost('me');
    features.panel = 'poll';
    const { wrapper } = await mountPanels();
    features.sharedNotes = 'updated remotely';
    await flushPromises();
    features.panel = 'notes';
    await flushPromises();
    expect((wrapper.find('.notesTa').element as HTMLTextAreaElement).value).toBe(
      'updated remotely',
    );
    wrapper.unmount();
  });

  it('uses an empty title for unknown panels', async () => {
    const features = useSessionFeaturesStore();
    (features as { panel: string }).panel = 'unknown';
    const { wrapper } = await mountPanels();
    expect(wrapper.find('.title').text()).toBe('');
    wrapper.unmount();
  });

  it('closes from the panel header', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'moderator';
    const { wrapper } = await mountPanels();
    await wrapper.find('.close').trigger('click');
    expect(features.panel).toBe('');
    wrapper.unmount();
  });

  it('hides menu card for reactions and poll panels', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'reactions';
    const { wrapper } = await mountPanels();
    expect(wrapper.find('.featureCard').exists()).toBe(false);
    features.panel = 'poll';
    await flushPromises();
    expect(wrapper.find('.featureCard').exists()).toBe(false);
    wrapper.unmount();
  });

  it('blocks promotion when the stage is occupied', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.stagePromotionEnabled = true;
    features.stageOccupantId = 'on-stage';
    conference.addUser('host', { _displayName: 'Host' } as never);
    conference.addUser('peer', { _displayName: 'Peer' } as never);
    features.panel = 'moderator';
    const { wrapper } = await mountPanels();
    await wrapper
      .findAll('.participantCard')
      .find((row) => row.text().includes('Peer'))!
      .find('.pill')
      .trigger('click');
    expect(features.stageMessage).toContain('occupied');
    wrapper.unmount();
  });

  it('shows participant id when display name is missing', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    conference.addUser('plain-id');
    features.panel = 'moderator';
    const { wrapper } = await mountPanels();
    expect(wrapper.text()).toContain('plain-id');
    wrapper.unmount();
  });

  it('allows the host to demote stage user or cancel invite', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    conference.addUser('host', { _displayName: 'Host' } as never);
    conference.addUser('peer', { _displayName: 'Peer' } as never);
    features.panel = 'moderator';
    features.stageOccupantId = 'peer';

    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await flushPromises();

    const peerCard = wrapper
      .findAll('.participantCard')
      .find((row) => row.text().includes('Peer'));
    expect(peerCard).toBeTruthy();
    
    const demoteBtn = peerCard!.find('.pill.subtle');
    expect(demoteBtn.text()).toBe('Remove presenter');
    await demoteBtn.trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('stage', expect.stringContaining('"action":"demote"'));

    wrapper.unmount();
  });

  it('covers remaining edge case branches of SessionFeaturePanels.vue', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.panel = 'notes';

    const { wrapper } = await mountPanels();
    await flushPromises();
    // 2. Cover watch(panel) when panel is not notes
    features.panel = 'moderator';
    await flushPromises();

    // 3. Cover promoteUser branches on line 170
    // Get the vm instance
    const vm = wrapper.vm as any;
    // We want result.ok is true
    features.stageOccupantId = '';
    features.stagePromotionEnabled = true;
    const conference = useConferenceStore();
    conference.addUser('peer1', { _displayName: 'Peer 1' } as never);
    await flushPromises();
    vm.promoteUser('peer1');

    // We want result.ok is false (stage is already occupied)
    features.stageOccupantId = 'peer1';
    vm.promoteUser('peer2');
    expect(features.stageMessage).toContain('occupied');

    wrapper.unmount();
  });

  it('renders distinct moderator view without host room settings or grant tables', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('mod1');
    features.setHost('host1');
    features.userGrants['mod1'] = { moderator: true };
    features.userGrants['mod2'] = { moderator: true };
    conference.addUser('host1', { _displayName: 'Host User' } as never);
    conference.addUser('mod1', { _displayName: 'Mod User' } as never);
    conference.addUser('mod2', { _displayName: 'Other Mod' } as never);
    conference.addUser('attendee1', { _displayName: 'Attendee User' } as never);
    features.panel = 'moderator';

    const { wrapper } = await mountPanels();
    await flushPromises();

    expect(wrapper.find('.title').text()).toBe('Moderator Controls');
    expect(wrapper.text()).toContain('Room appearance');
    expect(wrapper.text()).toContain('Notes template');
    expect(wrapper.text()).not.toContain('What people in the lobby enter');
    expect(wrapper.text()).not.toContain('Room features');
    expect(wrapper.text()).not.toContain('Allow presenter promotion');
    expect(wrapper.text()).not.toContain('Allow participant recording');
    expect(wrapper.text()).not.toContain('Whiteboard & Notes Review');
    expect(wrapper.find('.grantTable').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Default permissions');

    // Host user card cannot be muted or kicked by moderator
    const hostCard = wrapper.findAll('.participantCard').find((c) => c.text().includes('Host User'));
    expect(hostCard).toBeTruthy();
    expect(hostCard!.find('button[title="Mute"]').exists()).toBe(false);
    expect(hostCard!.find('button[title="Remove"]').exists()).toBe(false);

    const selfCard = wrapper.findAll('.participantCard').find((c) => c.text().includes('You'));
    expect(selfCard!.find('button[title="Mute"]').exists()).toBe(false);
    const otherModCard = wrapper.findAll('.participantCard').find((c) => c.text().includes('Other Mod'));
    expect(otherModCard!.find('button[title="Mute"]').exists()).toBe(false);
    expect(otherModCard!.find('button[title="Remove"]').exists()).toBe(false);

    // Attendee card can be muted and kicked by moderator
    const attendeeCard = wrapper.findAll('.participantCard').find((c) => c.text().includes('Attendee User'));
    expect(attendeeCard).toBeTruthy();
    expect(attendeeCard!.find('button[title="Mute"]').exists()).toBe(true);
    expect(attendeeCard!.find('button[title="Remove"]').exists()).toBe(true);

    wrapper.unmount();
  });

  it('renders read-only participants view for attendees', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('attendee1');
    features.setHost('host1');
    conference.addUser('host1', { _displayName: 'Host User' } as never);
    conference.addUser('attendee1', { _displayName: 'Attendee User' } as never);
    features.panel = 'participants';

    const { wrapper } = await mountPanels();
    await flushPromises();

    expect(wrapper.find('.title').text()).toBe('Participants');
    expect(wrapper.find('.grantTable').exists()).toBe(false);
    expect(wrapper.find('.modActions').exists()).toBe(false);
    expect(wrapper.findAll('.participantCard').length).toBe(2);

    features.panel = 'moderator';
    await flushPromises();
    expect(wrapper.find('button[title="Mute"]').exists()).toBe(false);
    expect(wrapper.find('button[title="Remove"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Allow presenter promotion');

    wrapper.unmount();
  });

  it('handles notes moderation queue in notes panel and moderator panel', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');

    local.setMyID('host');
    features.setHost('host');
    features.panel = 'notes';

    features.pendingModerationChanges = [
      {
        id: 'notes-mod-1',
        type: 'notes',
        authorId: 'guest-1',
        authorName: 'Guest 1',
        payload: 'Guest note edit',
        timestamp: Date.now(),
      },
    ];

    const { wrapper } = await mountPanels();
    await flushPromises();

    // Notes moderation queue in notes panel
    const queue = wrapper.find('[data-testid="notes-mod-queue"]');
    expect(queue.exists()).toBe(true);
    expect(queue.text()).toContain('Guest 1');

    await queue.find('.btnAccept').trigger('click');
    expect(features.pendingModerationChanges).toHaveLength(0);
    expect(features.sharedNotes).toBe('Guest note edit');

    // Reject in notes panel
    features.pendingModerationChanges = [
      {
        id: 'notes-mod-2',
        type: 'notes',
        authorId: 'guest-2',
        authorName: 'Guest 2',
        payload: 'Another note edit',
        timestamp: Date.now(),
      },
    ];
    await flushPromises();
    const queue2 = wrapper.find('[data-testid="notes-mod-queue"]');
    await queue2.find('.btnReject').trigger('click');
    expect(features.pendingModerationChanges).toHaveLength(0);

    // Switch to moderator panel
    features.panel = 'moderator';
    features.pendingModerationChanges = [
      {
        id: 'mod-change-3',
        type: 'whiteboard',
        authorId: 'guest-3',
        authorName: 'Guest 3',
        payload: { id: 's3' },
        timestamp: Date.now(),
      },
    ];
    await flushPromises();

    const modList = wrapper.find('[data-testid="mod-queue-list"]');
    expect(modList.exists()).toBe(true);
    expect(modList.text()).toContain('Whiteboard');
    expect(modList.text()).toContain('Guest 3');

    await modList.find('.btnAccept').trigger('click');
    expect(features.pendingModerationChanges).toHaveLength(0);

    wrapper.unmount();
  });

  it('publishes an attendee notes edit without waiting for approval', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');

    local.setMyID('guest');
    features.setHost('host'); // guest is attendee
    features.setRoomDefault('notes', true);
    features.panel = 'notes';

    const { wrapper } = await mountPanels();
    await flushPromises();

    const ta = wrapper.find('.notesTa');
    await ta.setValue('Attendee draft edit');
    vi.advanceTimersByTime(500);

    expect(cmdSpy).toHaveBeenCalledWith('notes', expect.any(String));
    expect(features.pendingModerationChanges).toHaveLength(0);
    expect(features.sharedNotes).toContain('Attendee draft edit');

    wrapper.unmount();
  });

  it('supports disable camera, mic/camera locks, accurate moderator badges, and moderator stage promotion', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    const engine = getMediaEngineInstance();
    const cmdSpy = vi.spyOn(engine, 'sendCommand');

    local.setMyID('mod-user');
    features.setHost('host-user');
    features.isVerifiedModerator = true;
    features.stagePromotionEnabled = true;
    features.moderatorEmails = ['emailmod@example.com'];

    conference.addUser('host-user', { _displayName: 'Host User' } as never);
    conference.addUser('email-mod', { _displayName: 'Email Mod' } as never);
    conference.users['email-mod'].email = 'emailmod@example.com';
    conference.addUser('attendee-1', { _displayName: 'Attendee One' } as never);
    conference.users['attendee-1'].video = { getType: () => 'video' } as never;

    features.panel = 'moderator';
    const { wrapper } = await mountPanels();
    await flushPromises();

    // Email-invited moderator is badged as Moderator (never Attendee)
    const emailModCard = wrapper.findAll('.participantCard').find((c) => c.text().includes('Email Mod'));
    expect(emailModCard).toBeTruthy();
    expect(emailModCard!.text()).toContain('Moderator');
    expect(emailModCard!.text()).not.toContain('Attendee');

    // Moderator sees Make Presenter, Mute, Disable camera, Remove, Lock mic, and Lock cam for attendee
    const attCard = wrapper.findAll('.participantCard').find((c) => c.text().includes('Attendee One'));
    expect(attCard).toBeTruthy();
    const promoteBtn = attCard!.findAll('button').find((b) => b.text().includes('Make Presenter'));
    expect(promoteBtn).toBeTruthy();
    await promoteBtn!.trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('stage', expect.stringContaining('"action":"invite"'));

    const disableCamBtn = attCard!.find('button[title="Disable camera"]');
    expect(disableCamBtn.exists()).toBe(true);
    await disableCamBtn.trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('mod', expect.stringContaining('"action":"camera_off"'));

    const lockMicBtn = attCard!.findAll('button.lockChip').find((b) => b.text().includes('Lock mic'));
    const lockCamBtn = attCard!.findAll('button.lockChip').find((b) => b.text().includes('Lock cam'));
    expect(lockMicBtn).toBeTruthy();
    expect(lockCamBtn).toBeTruthy();

    await lockMicBtn!.trigger('click');
    expect(features.mediaLocks['attendee-1']?.mic).toBe(true);
    await lockCamBtn!.trigger('click');
    expect(features.mediaLocks['attendee-1']?.camera).toBe(true);

    wrapper.unmount();
  });

  it('shows Participants tab in moderator panel without invite or share controls', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();

    local.setMyID('mod-user');
    features.setHost('host-user');
    features.isVerifiedModerator = true;
    features.panel = 'moderator';

    const { wrapper } = await mountWithApp(SessionFeaturePanels, {
      route: '/session/design-sync',
      global: { stubs: { NotesEditor: notesEditorStub } },
    });
    await flushPromises();

    // Switch between People and Room tabs
    const tabs = wrapper.findAll('.settingsTab');
    await tabs[1].trigger('click');
    expect(features.moderatorTab).toBe('people');
    await tabs[0].trigger('click');
    expect(features.moderatorTab).toBe('room');
    await tabs[1].trigger('click');

    expect(wrapper.text()).toContain('Participants');
    expect(wrapper.find('[data-testid="people-add-btn"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="people-share-btn"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="people-invite-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="people-share-card"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('hides chat and poll from participant permission chips when eventyayMeet is true', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const conference = useConferenceStore();
    local.setMyID('host');
    features.setIntegrationAccess('host', ['moderate', 'notes', 'whiteboard'], {
      chat: true,
      poll: true,
      notes: true,
      whiteboard: true,
    });
    expect(features.enabledFeatures.chat).toBe(true);
    expect(features.enabledFeatures.poll).toBe(true);

    conference.addUser('attendee1', { _displayName: 'Attendee User' } as never);

    features.panel = 'moderator';
    features.moderatorTab = 'room';
    const { wrapper } = await mountPanels();
    await flushPromises();

    expect(wrapper.find('[aria-label="Default permissions"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Feature access');

    features.moderatorTab = 'people';
    await nextTick();

    const userGroup = wrapper.find('[aria-label="Permissions for Attendee User"]');
    expect(userGroup.exists()).toBe(true);
    const userLabels = userGroup.findAll('.chipLabel').map((el) => el.text());
    expect(userLabels).not.toContain('Chat');
    expect(userLabels).not.toContain('Polls');
    expect(userLabels).toContain('Notes');
    expect(userLabels).toContain('Board');

    conference.removeUser('attendee1');
    wrapper.unmount();
  });

  it('gives a normal host per-participant chips and no Feature access card', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    conference.addUser('host', { _displayName: 'Host' } as never);
    conference.addUser('peer', { _displayName: 'Peer' } as never);
    features.panel = 'moderator';
    features.moderatorTab = 'room';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await flushPromises();

    expect(wrapper.text()).not.toContain('Feature access');
    expect(wrapper.text()).not.toContain('Default permissions for new participants');
    expect(wrapper.find('[aria-label="Default permissions"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Room features');

    features.moderatorTab = 'people';
    await nextTick();

    const peerGroup = wrapper.find('[aria-label="Permissions for Peer"]');
    expect(peerGroup.exists()).toBe(true);
    expect(peerGroup.findAll('.chipLabel').map((el) => el.text())).toEqual([
      'Notes',
      'Board',
      'Polls',
      'Moderator',
      'Chat',
    ]);
    expect(wrapper.find('[aria-label="Permissions for Host"]').exists()).toBe(false);

    cmdSpy.mockClear();
    const notesChip = peerGroup
      .findAll('.grantCheck')
      .find((chip) => chip.text().includes('Notes'));
    await notesChip!.find('input').setValue(false);

    expect(features.userGrants.peer).toEqual({ notes: false });
    const accessCalls = cmdSpy.mock.calls.filter(([name]) => name === 'access');
    expect(accessCalls).toHaveLength(1);
    expect(JSON.parse(accessCalls[0][1] as string)).toEqual({
      userId: 'peer',
      grants: { notes: false },
      email: '',
    });

    cmdSpy.mockRestore();
    wrapper.unmount();
  });

  it('lets Room features disable a feature room-wide and drops its participant chip', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    conference.addUser('host', { _displayName: 'Host' } as never);
    conference.addUser('peer', { _displayName: 'Peer' } as never);
    features.panel = 'moderator';
    features.moderatorTab = 'room';
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountPanels();
    await flushPromises();

    const notesRow = wrapper
      .findAll('.featureRow')
      .find((row) => row.text().includes('Shared Notes'));
    expect(notesRow).toBeTruthy();
    await notesRow!.find('.featureToggleBtn').trigger('click');
    await wrapper.find('.applyConfirmBtn').trigger('click');

    expect(features.enabledFeatures.notes).toBe(false);
    expect(cmdSpy).toHaveBeenCalledWith('config', expect.stringContaining('"notes":false'));

    features.moderatorTab = 'people';
    await nextTick();
    const peerLabels = wrapper
      .find('[aria-label="Permissions for Peer"]')
      .findAll('.chipLabel')
      .map((el) => el.text());
    expect(peerLabels).not.toContain('Notes');
    expect(peerLabels).toContain('Board');

    cmdSpy.mockRestore();
    wrapper.unmount();
  });
});

