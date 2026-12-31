import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import PollPanel from './PollPanel.vue';

describe('PollPanel', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('blocks duplicate option labels until the host corrects them', async () => {
    useLocalStore().setMyID('host');
    useSessionFeaturesStore().setHost('host');
    const { wrapper } = await mountWithApp(PollPanel);
    await wrapper.find('#poll-question').setValue('Snack?');
    const second = wrapper.findAll('.optionField')[1];
    await second.setValue(' Yes ');
    expect(wrapper.get('.primaryBtn').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.hint').text()).toContain('different');
    await second.setValue('No');
    expect(wrapper.get('.primaryBtn').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('.hint').exists()).toBe(false);
    wrapper.unmount();
  });

  it('creates and ends polls for the host', async () => {
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    vi.spyOn(conference, 'sendTextMessage').mockReturnValue(true);
    const { wrapper } = await mountWithApp(PollPanel);

    await wrapper.find('#poll-question').setValue('Snack?');
    const optionFields = wrapper.findAll('.optionField');
    await optionFields[0].setValue('Yes');
    await optionFields[1].setValue('No');
    await wrapper.find('.primaryBtn').trigger('click');
    expect(features.activePoll?.question).toBe('Snack?');
    expect(cmdSpy).toHaveBeenCalledWith('poll', expect.any(String));

    await wrapper.find('.secondaryBtn').trigger('click');
    expect(features.activePoll).toBeNull();
    wrapper.unmount();
  });

  it('uses plural vote copy for multiple ballots', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('voter');
    features.setHost('host');
    features.setRoomDefault('poll', true);
    features.activePoll = {
      id: 'p1',
      question: 'Snack?',
      options: [
        { id: 'a', label: 'Yes', votes: 1, voters: ['u1'] },
        { id: 'b', label: 'No', votes: 1, voters: ['u2'] },
      ],
      open: true,
    };
    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('2 votes');
    wrapper.unmount();
  });

  it('uses singular vote copy for a single ballot', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('voter');
    features.setHost('host');
    features.setRoomDefault('poll', true);
    features.activePoll = {
      id: 'p1',
      question: 'Snack?',
      options: [{ id: 'a', label: 'Yes', votes: 1, voters: ['other'] }],
      open: true,
    };
    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('1 vote');
    expect(wrapper.text()).not.toContain('1 votes');
    wrapper.unmount();
  });

  it('shows results without hints when voting is closed', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('voter');
    features.setHost('host');
    features.setRoomDefault('poll', true);
    features.activePoll = {
      id: 'p1',
      question: 'Snack?',
      options: [{ id: 'a', label: 'Yes', votes: 1, voters: ['other'] }],
      open: false,
    };
    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('Snack?');
    expect(wrapper.text()).not.toContain('Choose an option below');
    expect(wrapper.text()).not.toContain('You voted');
    wrapper.unmount();
  });

  it('prompts guests to choose an option before voting', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('voter');
    features.setHost('host');
    features.setRoomDefault('poll', true);
    features.activePoll = {
      id: 'p1',
      question: 'Snack?',
      options: [
        { id: 'a', label: 'Yes', votes: 0, voters: [] },
        { id: 'b', label: 'No', votes: 0, voters: [] },
      ],
      open: true,
    };
    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('Choose an option below');
    wrapper.unmount();
  });

  it('votes on an active poll and shows waiting state for guests', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('voter');
    features.setHost('host');
    features.setRoomDefault('poll', true);
    features.activePoll = {
      id: 'p1',
      question: 'Snack?',
      options: [
        { id: 'a', label: 'Yes', votes: 0 },
        { id: 'b', label: 'No', votes: 0 },
      ],
      open: true,
    };
    const { wrapper } = await mountWithApp(PollPanel);
    await wrapper.find('.resultRow').trigger('click');
    expect(features.myPollVote).toBe('a');
    expect(wrapper.text()).toContain('You voted');

    features.activePoll = null;
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('Waiting for the host');
    wrapper.unmount();
  });

  it('shows poll access hints for guests without access', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.setHost('host');
    features.userGrants.guest = { notes: false, whiteboard: false, poll: false };
    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('Ask the host for poll access');

    features.activePoll = {
      id: 'p1',
      question: 'Snack?',
      options: [{ id: 'a', label: 'Yes', votes: 2 }],
      open: true,
    };
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('has not granted poll access');
    expect(wrapper.text()).toContain('Snack?');
    wrapper.unmount();
  });

  it('skips invalid poll creation and duplicate votes', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(PollPanel);

    expect(wrapper.find('.primaryBtn').attributes('disabled')).toBeDefined();
    await wrapper.find('.primaryBtn').trigger('click');
    expect(cmdSpy).not.toHaveBeenCalledWith('poll', expect.any(String));

    await wrapper.findAll('.optionField')[0].setValue('Only');
    await wrapper.findAll('.optionField')[1].setValue('');
    await wrapper.find('.primaryBtn').trigger('click');
    expect(cmdSpy).not.toHaveBeenCalledWith('poll', expect.any(String));

    wrapper.unmount();

    features.activePoll = {
      id: 'p1',
      question: 'Q',
      options: [{ id: 'a', label: 'A', votes: 0 }],
      open: true,
    };
    features.myPollVote = 'a';
    const { wrapper: voteWrapper } = await mountWithApp(PollPanel);
    const calls = cmdSpy.mock.calls.length;
    await voteWrapper.find('.resultRow').trigger('click');
    expect(cmdSpy.mock.calls.length).toBe(calls);
    voteWrapper.unmount();
  });

  it('adds and removes option drafts', async () => {
    const local = useLocalStore();
    local.setMyID('host');
    useSessionFeaturesStore().setHost('host');
    const { wrapper } = await mountWithApp(PollPanel);

    await wrapper.find('.textBtn').trigger('click');
    expect(wrapper.findAll('.optionField')).toHaveLength(3);

    const removeButtons = wrapper.findAll('.iconBtn');
    await removeButtons[removeButtons.length - 1].trigger('click');
    expect(wrapper.findAll('.optionField')).toHaveLength(2);

    const disabledRemove = wrapper.find('.iconBtn');
    expect(disabledRemove.attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('hides poll requests from attendees', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('attendee-1');
    features.setHost('host-1');
    features.eventyayMeet = true;
    features.capabilities = ['notes'];

    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('Waiting for the host or a moderator to start a poll.');
    expect(wrapper.text()).not.toContain('Request a poll');
    expect(wrapper.find('.requestSection').exists()).toBe(false);
    wrapper.unmount();
  });

  it('displays pending requests to moderators with approve and decline actions', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('mod-1');
    features.isVerifiedModerator = true;
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');

    const req = {
      id: 'pr-123',
      question: 'Next speaker?',
      options: ['Sarah', 'David'],
      requesterId: 'attendee-2',
      requesterName: 'Attendee 2',
      createdAt: 1000,
    };
    features.addPollRequest(req);

    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.find('.pendingRequestsSection').exists()).toBe(true);
    expect(wrapper.text()).toContain('Next speaker?');
    expect(wrapper.text()).toContain('Attendee 2 requested:');

    // Approve
    await wrapper.find('.approveBtn').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('poll', expect.any(String));
    expect(cmdSpy).toHaveBeenCalledWith('poll_req', expect.stringContaining('"action":"approve"'));
    wrapper.unmount();

    // Decline in fresh mount
    features.activePoll = null;
    features.addPollRequest(req);
    const { wrapper: wrapper2 } = await mountWithApp(PollPanel);
    await wrapper2.find('.declineBtn').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('poll_req', expect.stringContaining('"action":"reject"'));
    wrapper2.unmount();
  });

  it('lets an attendee cancel a poll request that is already waiting', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('attendee-1');
    features.setHost('host-1');
    features.addPollRequest({
      id: 'mine',
      question: 'Break time?',
      options: ['10 mins', '15 mins'],
      requesterId: 'attendee-1',
      requesterName: 'Attendee',
      createdAt: 1,
    });
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('Poll Request Submitted');
    await wrapper.find('.secondaryBtn').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('poll_req', expect.stringContaining('"action":"cancel"'));
    wrapper.unmount();
  });

  it('lets an attendee wait for a poll without requesting approval', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('attendee-1');
    features.setHost('host-1');
    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('Waiting for the host or a moderator to start a poll.');
    expect(wrapper.find('.requestSection').exists()).toBe(false);
    expect(wrapper.find('#poll-question').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows and dismisses decline notice banner', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('attendee-1');
    features.setHost('host-1');
    features.setRoomDefault('poll', true);
    features.pollRequestNotice = 'Your poll request was declined by a moderator.';

    const { wrapper } = await mountWithApp(PollPanel);
    expect(wrapper.text()).toContain('declined by a moderator');

    await wrapper.find('.dismissBtn').trigger('click');
    expect(features.pollRequestNotice).toBe('');
    wrapper.unmount();
  });
});
