import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import * as Y from 'yjs';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { encodeNotesForWire } from '@/utils/notesSync';
import { broadcastYjsUpdate } from '@/utils/notesYjsSync';
import { useSessionFeaturesStore } from './sessionFeaturesStore';
import { useAuthStore } from '@/stores/authStore';

describe('sessionFeaturesStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
  });

  it('tracks host and lobby state', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    features.configLoaded = true;
    local.setMyID('host');
    features.setHost('host');
    features.approveLobby('host');
    expect(features.isHost).toBe(true);
    expect(features.isLobbyBlocked).toBe(false);

    features.lobbyEnabled = true;
    local.setMyID('guest');
    features.localLobbyPending = true;
    expect(features.isLobbyBlocked).toBe(true);

    features.approveLobby('guest');
    features.localLobbyPending = false;
    expect(features.isLobbyBlocked).toBe(false);
  });

  it('checks isLobbyBlocked when local.id is empty', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    features.configLoaded = true;
    features.lobbyEnabled = true;
    features.setHost('some-host');
    local.setMyID('');

    features.localLobbyPending = true;
    expect(features.isLobbyBlocked).toBe(true);

    features.localLobbyPending = false;
    expect(features.isLobbyBlocked).toBe(true);

    features.configLoaded = false;
    expect(features.isLobbyBlocked).toBe(true);
  });

  it('allows invited or host/moderator users to bypass the lobby, but blocks uninvited users', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    features.configLoaded = true;
    features.lobbyEnabled = true;
    features.setHost('real-host');
    local.setMyID('guest');
    
    // Uninvited is blocked
    features.isInvited = false;
    expect(features.isLobbyBlocked).toBe(true);

    // Invited bypasses
    features.isInvited = true;
    expect(features.isLobbyBlocked).toBe(false);
  });

  it('prevents non-authorized users from toggling restricted panels', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.setHost('real-host');
    features.isVerifiedHost = false;
    features.isVerifiedModerator = false;

    features.panel = '';
    features.togglePanel('poll');
    expect(features.panel).toBe('poll');

    features.togglePanel('moderator');
    expect(features.panel).toBe('poll');

    features.userGrants.guest = { notes: false, whiteboard: false, poll: false, moderator: false };

    features.panel = '';
    features.togglePanel('notes');
    expect(features.panel).toBe('');
    features.togglePanel('whiteboard');
    expect(features.panel).toBe('');
    features.togglePanel('poll');
    expect(features.panel).toBe('');
  });

  it('manages reactions, polls, and panels', () => {
    const features = useSessionFeaturesStore();
    features.setReaction('u1', '👍');
    expect(features.userReactions.u1?.emoji).toBe('👍');
    vi.advanceTimersByTime(2500);
    expect(features.userReactions.u1).toBeUndefined();

    const poll = {
      id: 'p1',
      question: 'Q',
      options: [{ id: 'a', label: 'A', votes: 0 }],
      open: true,
    };
    features.applyPoll(poll);
    expect(features.activePoll?.id).toBe('p1');
    features.myPollVote = 'a';
    features.applyPoll({ ...poll, options: [{ id: 'a', label: 'A', votes: 1 }] });
    expect(features.myPollVote).toBe('a');
    features.applyPoll({ ...poll, id: 'p2' });
    expect(features.myPollVote).toBe('');
    features.applyPoll(null);
    expect(features.activePoll).toBeNull();

    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.togglePanel('poll');
    expect(features.panel).toBe('poll');
    features.togglePanel('poll');
    expect(features.panel).toBe('');
  });

  it('does not block the host when lobby is on', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.configLoaded = true;
    features.lobbyEnabled = true;
    expect(features.isLobbyBlocked).toBe(false);
  });

  it('skips expiry when the reaction timestamp changed', () => {
    const features = useSessionFeaturesStore();
    features.setReaction('u1', '👍');
    features.userReactions.u1!.at = 999;
    vi.advanceTimersByTime(2500);
    expect(features.userReactions.u1?.emoji).toBe('👍');
  });

  it('stores whiteboard strokes', () => {
    const features = useSessionFeaturesStore();
    const stroke = {
      id: 's1',
      color: '#000',
      width: 2,
      points: [{ x: 0, y: 0 }],
    };
    features.addWhiteboardStroke(stroke);
    expect(features.whiteboardStrokes[0]?.id).toBe('s1');
    features.clearWhiteboard();
    expect(features.whiteboardStrokes).toEqual([]);
  });

  it('treats a joiner without a verified host email as an attendee', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('first');
    features.resetHostForJoin();
    features.pendingHostClaim = false;
    expect(features.isHost).toBe(false);
    expect(features.canUseNotes).toBe(true);
    features.userGrants.first = { notes: false };
    expect(features.canUseNotes).toBe(false);
    expect(features.lobbyEnabled).toBe(true);
  });

  it('repeats lobby approval and the mapped host announcement', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const engine = { sendCommand: vi.fn() };
    local.setMyID('guest');
    features.configLoaded = true;
    features.lobbyEnabled = true;
    features.isInvited = true;
    features.resendSessionIdentity(engine);
    expect(engine.sendCommand).toHaveBeenCalledWith(
      'lobby',
      JSON.stringify({ action: 'approve', id: 'guest' }),
    );
    expect(engine.sendCommand).not.toHaveBeenCalledWith('host', expect.any(String));

    features.isVerifiedHost = true;
    features.hostEmail = 'ada@example.com';
    engine.sendCommand.mockClear();
    features.resendSessionIdentity(engine);
    expect(engine.sendCommand).toHaveBeenCalledWith(
      'host',
      expect.stringContaining('"email":"ada@example.com"'),
    );
    local.setMyID('');
    engine.sendCommand.mockClear();
    features.resendSessionIdentity(engine);
    expect(engine.sendCommand).not.toHaveBeenCalled();
    local.setMyID('guest');
    features.eventyayMeet = true;
    features.resendSessionIdentity(engine);
    expect(engine.sendCommand).not.toHaveBeenCalledWith('host', expect.any(String));
  });

  it('writes the notes template into the document and repeats grants', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const engine = { sendCommand: vi.fn() };
    local.setMyID('host');
    expect(features.publishNotesTemplate(engine)).toBe(false);
    features.seedNotesDocumentIfEmpty();
    features.sharedNotes = 'Late note';
    features.seedNotesDocumentIfEmpty();
    features.seedNotesDocumentIfEmpty();
    features.isVerifiedHost = true;
    features.setHost('host');
    features.setNotesTemplate('# Agenda');
    features.isVerifiedHost = false;
    local.setMyID('mod');
    features.userGrants.mod = { moderator: true };
    expect(features.publishNotesTemplate(engine)).toBe(true);
    features.isVerifiedHost = true;
    local.setMyID('host');
    features.setHost('host');
    expect(features.publishNotesTemplate(engine)).toBe(true);
    expect(engine.sendCommand).toHaveBeenCalledWith('notes', expect.stringContaining('yjs_begin'));
    features.userGrants.guest = { notes: false };
    engine.sendCommand.mockClear();
    features.resendSessionIdentity(engine);
    expect(engine.sendCommand).toHaveBeenCalledWith('access', expect.stringContaining('"notes":false'));
    features.isVerifiedHost = false;
    features.isVerifiedModerator = true;
    engine.sendCommand.mockClear();
    features.resendSessionIdentity(engine);
    expect(engine.sendCommand).toHaveBeenCalledWith('access', expect.stringContaining('"notes":false'));
    expect(engine.sendCommand).not.toHaveBeenCalledWith('host', expect.any(String));
  });

  it('claims host on join after resetHostForJoin', () => {
    const features = useSessionFeaturesStore();
    features.resetHostForJoin();
    expect(features.pendingHostClaim).toBe(true);
    expect(features.isHost).toBe(false);
  });

  it('preserves host on reconnect in resetHostForJoin', () => {
    const features = useSessionFeaturesStore();
    features.hostId = 'host-123';
    features.pendingHostClaim = false;
    features.resetHostForJoin({ isReconnect: true });
    expect(features.hostId).toBe('host-123');
    expect(features.pendingHostClaim).toBe(false);
  });

  it('resets host state when leaving', () => {
    const features = useSessionFeaturesStore();
    features.setHost('host');
    features.panel = 'poll';
    features.resetForLeave();
    expect(features.hostId).toBe('');
    expect(features.panel).toBe('');
  });

  it('gates notes and whiteboard panels for non-host participants', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.setHost('host');
    features.togglePanel('notes');
    expect(features.panel).toBe('notes');
    features.panel = '';
    features.togglePanel('whiteboard');
    expect(features.panel).toBe('whiteboard');
    features.userGrants.guest = { notes: false, whiteboard: false };
    features.panel = '';
    features.togglePanel('notes');
    expect(features.panel).toBe('');
    features.togglePanel('whiteboard');
    expect(features.panel).toBe('');
    expect(features.canClearWhiteboard).toBe(false);
    local.setMyID('host');
    expect(features.canClearWhiteboard).toBe(true);
  });

  it('applies per-user access updates', () => {
    const features = useSessionFeaturesStore();
    features.applyAccessUpdate({
      defaults: { notes: true, whiteboard: false, poll: false },
    });
    expect(features.roomDefaults.notes).toBe(true);
    features.applyAccessUpdate({
      userId: 'u2',
      grants: { poll: true },
    });
    expect(features.grantsForUser('u2').poll).toBe(true);
    features.setHost('host');
    expect(features.grantsForUser('').notes).toBe(true);
    expect(features.grantsForUser('host').notes).toBe(true);
  });

  it('keeps later room defaults when a join sync sends empty per-user grants', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.setHost('host');
    features.applyAccessUpdate({
      defaults: { notes: false, whiteboard: false, poll: false, moderator: false, chat: true },
      userId: 'guest',
      grants: {},
    });
    features.applyAccessUpdate({
      defaults: { notes: true, whiteboard: true, poll: true, moderator: false, chat: true },
    });
    expect(features.userGrants.guest).toBeUndefined();
    expect(features.canUseNotes).toBe(true);
    expect(features.canUseWhiteboard).toBe(true);
    expect(features.canUsePoll).toBe(true);
  });

  it('dedupes lobby waiters', () => {
    const features = useSessionFeaturesStore();
    features.addLobbyWaiter({ id: 'g1', name: 'Guest' });
    features.addLobbyWaiter({ id: 'g1', name: 'Guest' });
    expect(features.lobbyWaiting).toHaveLength(1);
    features.approveLobby('g1');
    expect(features.lobbyWaiting).toHaveLength(0);
  });

  it('rejects lobby waiters', () => {
    const features = useSessionFeaturesStore();
    features.addLobbyWaiter({ id: 'g1', name: 'Guest' });
    expect(features.lobbyWaiting).toHaveLength(1);
    features.rejectLobby('g1');
    expect(features.lobbyWaiting).toHaveLength(0);
  });

  it('tracks unread poll activity', () => {
    const features = useSessionFeaturesStore();
    features.isVerifiedHost = true;
    features.bumpPollActivity();
    expect(features.hasUnreadPoll).toBe(true);
    features.togglePanel('poll');
    expect(features.hasUnreadPoll).toBe(false);
  });

  it('marks poll seen when activity bumps while the poll panel is open', () => {
    const features = useSessionFeaturesStore();
    features.panel = 'poll';
    features.pollActivitySeq = 4;
    features.pollSeenSeq = 1;
    features.bumpPollActivity();
    expect(features.pollSeenSeq).toBe(4);
    expect(features.pollActivitySeq).toBe(4);
  });

  it('no-ops syncMyPollVoteFromPoll when no poll is active', () => {
    const features = useSessionFeaturesStore();
    features.myPollVote = 'a';
    features.activePoll = null;
    features.syncMyPollVoteFromPoll();
    expect(features.myPollVote).toBe('a');
  });

  it('does not sync myPollVote without a local participant id', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('');
    features.activePoll = {
      id: 'p1',
      question: 'Q',
      options: [{ id: 'a', label: 'A', votes: 1, voters: ['guest'] }],
      open: true,
    };
    features.myPollVote = 'a';
    features.syncMyPollVoteFromPoll();
    expect(features.myPollVote).toBe('a');
  });

  it('syncs ballots when voter lists are present on other options', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.activePoll = {
      id: 'p1',
      question: 'Q',
      options: [
        { id: 'a', label: 'A', votes: 1 },
        { id: 'b', label: 'B', votes: 1, voters: ['other'] },
      ],
      open: true,
    };
    features.myPollVote = 'a';
    features.syncMyPollVoteFromPoll();
    expect(features.myPollVote).toBe('');
  });

  it('does not sync myPollVote without voter tracking or a matching ballot', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    features.activePoll = {
      id: 'p1',
      question: 'Q',
      options: [{ id: 'a', label: 'A', votes: 1 }],
      open: true,
    };
    features.myPollVote = 'a';
    features.syncMyPollVoteFromPoll();
    expect(features.myPollVote).toBe('a');

    local.setMyID('guest');
    features.activePoll = {
      id: 'p1',
      question: 'Q',
      options: [{ id: 'a', label: 'A', votes: 1, voters: ['other'] }],
      open: true,
    };
    features.myPollVote = 'a';
    features.syncMyPollVoteFromPoll();
    expect(features.myPollVote).toBe('');
  });

  it('merges poll votes and syncs the local ballot', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('voter');
    const poll = {
      id: 'p1',
      question: 'Q',
      options: [
        { id: 'a', label: 'A', votes: 0, voters: [] as string[] },
        { id: 'b', label: 'B', votes: 0, voters: [] as string[] },
      ],
      open: true,
    };
    features.applyPoll(poll);
    features.applyPoll({
      ...poll,
      options: [
        { id: 'a', label: 'A', votes: 1, voters: ['other'] },
        { id: 'b', label: 'B', votes: 0, voters: [] },
      ],
    });
    expect(features.activePoll?.options.find((o) => o.id === 'a')?.votes).toBe(1);
    features.applyPoll({
      ...poll,
      options: [
        { id: 'a', label: 'A', votes: 1, voters: ['other'] },
        { id: 'b', label: 'B', votes: 1, voters: ['voter'] },
      ],
    });
    expect(features.activePoll?.options.find((o) => o.id === 'b')?.votes).toBe(1);
    expect(features.myPollVote).toBe('b');
  });

  it('tracks unread notes and whiteboard activity', () => {
    const features = useSessionFeaturesStore();
    features.setRoomDefault('notes', true);
    features.setRoomDefault('whiteboard', true);
    features.bumpNotesActivity();
    expect(features.hasUnreadNotes).toBe(true);
    features.togglePanel('notes');
    expect(features.hasUnreadNotes).toBe(false);

    features.bumpWhiteboardActivity();
    expect(features.hasUnreadWhiteboard).toBe(true);
    features.togglePanel('whiteboard');
    expect(features.hasUnreadWhiteboard).toBe(false);
  });

  it('marks notes seen when activity bumps while the notes panel is open', () => {
    const features = useSessionFeaturesStore();
    features.setRoomDefault('notes', true);
    features.panel = 'notes';
    features.notesActivitySeq = 5;
    features.notesSeenSeq = 2;
    features.bumpNotesActivity();
    expect(features.notesSeenSeq).toBe(5);
    expect(features.notesActivitySeq).toBe(5);
  });

  it('marks whiteboard seen when activity bumps while the whiteboard panel is open', () => {
    const features = useSessionFeaturesStore();
    features.setRoomDefault('whiteboard', true);
    features.panel = 'whiteboard';
    features.whiteboardActivitySeq = 3;
    features.whiteboardSeenSeq = 1;
    features.bumpWhiteboardActivity();
    expect(features.whiteboardSeenSeq).toBe(3);
    expect(features.whiteboardActivitySeq).toBe(3);
  });

  it('applies notes template only for host when notes are empty', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.setNotesTemplate('# Agenda');
    expect(features.applyNotesTemplateIfNeeded()).toBe(true);
    expect(features.sharedNotes).toBe('# Agenda');
    expect(features.applyNotesTemplateIfNeeded()).toBe(false);

    features.sharedNotes = '';
    local.setMyID('guest');
    features.setHost('host');
    expect(features.applyNotesTemplateIfNeeded()).toBe(false);

    features.sharedNotes = '';
    local.setMyID('mod');
    features.userGrants.mod = { moderator: true };
    expect(features.applyNotesTemplateIfNeeded()).toBe(true);
  });

  it('resets shared notes to the host template on demand', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.setNotesTemplate('# Agenda');
    features.sharedNotes = 'edited notes';
    const before = features.notesActivitySeq;
    expect(features.resetSharedNotesToTemplate()).toBe(true);
    expect(features.sharedNotes).toBe('# Agenda');
    expect(features.notesActivitySeq).toBeGreaterThan(before);

    local.setMyID('guest');
    features.setHost('host');
    features.sharedNotes = 'guest edit';
    expect(features.resetSharedNotesToTemplate()).toBe(false);

    local.setMyID('mod');
    features.userGrants.mod = { moderator: true };
    expect(features.resetSharedNotesToTemplate()).toBe(true);
    expect(features.sharedNotes).toBe('# Agenda');

    local.setMyID('host');
    features.setHost('host');
    features.clearNotesTemplate();
    expect(features.resetSharedNotesToTemplate()).toBe(false);
  });

  it('manages and clears host room settings properties', () => {
    const features = useSessionFeaturesStore();
    features.hostSettingsSessionId = 'room-1';
    features.setGridBackgroundUrl('data:test');
    features.setNotesTemplate('# Notes');
    expect(features.gridBackgroundUrl).toBe('data:test');
    expect(features.notesTemplate).toBe('# Notes');

    features.clearGridBackground();
    features.clearNotesTemplate();
    expect(features.gridBackgroundUrl).toBe('');
    expect(features.notesTemplate).toBe('');
  });

  it('records session id when loading settings', () => {
    const features = useSessionFeaturesStore();
    features.loadPersistedHostSettings('room-2');
    expect(features.hostSettingsSessionId).toBe('room-2');
  });

  it('skips loading persisted settings for empty session ids', () => {
    const features = useSessionFeaturesStore();
    features.hostSettingsSessionId = 'keep';
    features.loadPersistedHostSettings('');
    expect(features.hostSettingsSessionId).toBe('keep');
  });

  it('reassembles chunked shared notes with markdown', () => {
    const features = useSessionFeaturesStore();
    const encoded = encodeNotesForWire('# Title\n\n- item & <tag>');
    features.applyNotesCommand({ action: 'begin', total: 1 });
    features.applyNotesCommand({ action: 'chunk', index: 0, data: encoded });
    expect(features.sharedNotes).toBe('# Title\n\n- item & <tag>');
    features.applyNotesCommand({ action: 'clear' });
    expect(features.sharedNotes).toBe('');
  });

  it('ignores orphan notes chunks and missing chunk indices', () => {
    const features = useSessionFeaturesStore();
    features.applyNotesCommand({ action: 'chunk', index: 0, data: encodeNotesForWire('orphan') });
    expect(features.sharedNotes).toBe('');

    features.applyNotesCommand({ action: 'begin', total: 2 });
    features.applyNotesCommand({ action: 'chunk', index: 0, data: encodeNotesForWire('a') });
    features.applyNotesCommand({ action: 'chunk', index: 2, data: encodeNotesForWire('c') });
    expect(features.sharedNotes).toBe('a');
  });

  it('updates room background commands on reload or clear', async () => {
    vi.useRealTimers();
    const features = useSessionFeaturesStore();
    
    const fetchSpy = vi.fn().mockImplementation(() =>
      Promise.resolve({
        json: () => Promise.resolve({ backgroundUrl: 'data:image/jpeg;base64,abc' }),
      } as Response)
    );
    vi.stubGlobal('fetch', fetchSpy);

    const originalLocation = window.location;
    delete (window as any).location;
    window.location = { pathname: '/room/room-name' } as any;

    features.applyRoomBackgroundCommand({ action: 'reload' });
    
    await new Promise<void>((resolve) => setTimeout(resolve, 50));

    expect(fetchSpy).toHaveBeenCalledWith('/api/meetings/state/room-name/background', {
      cache: 'no-store',
    });
    expect(features.gridBackgroundUrl).toBe('data:image/jpeg;base64,abc');

    features.applyRoomBackgroundCommand({ action: 'clear' });
    expect(features.gridBackgroundUrl).toBe('');

    vi.unstubAllGlobals();
    window.location = originalLocation;
  });

  it('verifies default empty state on join reset', () => {
    const features = useSessionFeaturesStore();
    features.resetForLeave();
    expect(features.gridBackgroundUrl).toBe('');
    expect(features.notesTemplate).toBe('');
  });

  it('detects stage mode from occupant id, property fallback, or local onStage', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const conference = useConferenceStore();

    expect(features.isStageModeActive).toBe(false);
    expect(features.isLocalStageOccupant).toBe(false);

    features.stageOccupantId = 'presenter';
    expect(features.isStageModeActive).toBe(true);

    local.setMyID('presenter');
    expect(features.isLocalStageOccupant).toBe(true);

    features.stageOccupantId = '';
    local.onStage = true;
    expect(features.isStageModeActive).toBe(true);
    expect(features.isLocalStageOccupant).toBe(true);

    local.onStage = false;
    conference.addUser('remote');
    conference.users.remote.properties = { onStage: 'true' };
    expect(features.isStageModeActive).toBe(true);
    expect(features.isLocalStageOccupant).toBe(false);
  });

  it('manages stage message and its timeout', () => {
    const features = useSessionFeaturesStore();
    
    // Empty message does not start timeout
    features.setStageMessage('');
    expect(features.stageMessage).toBe('');
    
    // Setting message starts timeout
    features.setStageMessage('Hello Stage');
    expect(features.stageMessage).toBe('Hello Stage');
    
    // Wait less than 4000ms
    vi.advanceTimersByTime(2000);
    expect(features.stageMessage).toBe('Hello Stage');
    
    // Wait the rest, it should clear
    vi.advanceTimersByTime(2000);
    expect(features.stageMessage).toBe('');
    
    // Setting message and overriding it before timeout
    features.setStageMessage('Msg 1');
    vi.advanceTimersByTime(2000);
    features.setStageMessage('Msg 2');
    // After another 2000ms (original 4000ms mark), Msg 2 should still be there because message !== original message
    vi.advanceTimersByTime(2000);
    expect(features.stageMessage).toBe('Msg 2');
    
    // Wait remaining for second message
    vi.advanceTimersByTime(2000);
    expect(features.stageMessage).toBe('');
  });

  it('respects meetingExists for host checks', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('my-id');
    
    // A link join does not make the first person host.
    features.meetingExists = false;
    features.hostId = '';
    expect(features.isHost).toBe(false);
    
    features.hostId = 'my-id';
    expect(features.isHost).toBe(true);
    
    features.hostId = 'other-id';
    expect(features.isHost).toBe(false);

    // With meetingExists: true
    features.meetingExists = true;
    features.hostId = '';
    expect(features.isHost).toBe(false); // Guest cannot steal host
    
    features.hostId = 'my-id';
    expect(features.isHost).toBe(true);
    
    features.hostId = 'other-id';
    expect(features.isHost).toBe(false);
  });

  it('covers isHost and isModerator role getters', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host-id');

    // Case 1: isVerifiedHost is true
    features.isVerifiedHost = true;
    expect(features.isHost).toBe(true);
    expect(features.isModerator).toBe(true);
    expect(features.isAttendee).toBe(false);
    expect(features.userRole).toBe('host');

    // Case 2: isVerifiedHost is false, isVerifiedModerator is true
    features.meetingExists = true;
    features.hostId = 'other-host';
    features.isVerifiedHost = false;
    features.isVerifiedModerator = true;
    expect(features.isHost).toBe(false);
    expect(features.isModerator).toBe(true);
    expect(features.isAttendee).toBe(false);
    expect(features.userRole).toBe('moderator');

    // Case 3: both verified are false, hostId is my local id
    features.isVerifiedModerator = false;
    features.hostId = 'host-id';
    expect(features.isModerator).toBe(true);
    expect(features.isAttendee).toBe(false);

    // Case 4: eventyayMeet is true, verified is false -> isModerator returns false even if hostId matches
    features.eventyayMeet = true;
    expect(features.isModerator).toBe(false);
    expect(features.isAttendee).toBe(true);
    expect(features.userRole).toBe('attendee');
  });

  it('returns false for isHost while fetching config', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('my-id');
    features.hostId = 'my-id';
    features.isFetchingConfig = true;
    expect(features.isHost).toBe(false);
  });

  it('evaluates capability-based getters when eventyayMeet is active', () => {
    const features = useSessionFeaturesStore();
    features.eventyayMeet = true;
    features.stagePromotionEnabled = true;

    // With specific capabilities
    features.capabilities = ['whiteboard', 'poll_manage', 'moderate'];
    expect(features.canUseNotes).toBe(false);
    expect(features.canUseChat).toBe(true);
    expect(features.canUseWhiteboard).toBe(true);
    expect(features.canUsePoll).toBe(true);
    expect(features.canPromoteToStage).toBe(true);
    expect(features.canClearWhiteboard).toBe(true);

    // Without moderate capability
    features.capabilities = ['notes'];
    expect(features.canUseNotes).toBe(true);
    expect(features.canUseWhiteboard).toBe(false);
    expect(features.canUsePoll).toBe(false);
    expect(features.canPromoteToStage).toBe(false);
    expect(features.canClearWhiteboard).toBe(false);

    // Empty capabilities falls back to localGrants
    features.capabilities = [];
    features.roomDefaults.whiteboard = true;
    features.roomDefaults.poll = true;
    expect(features.canUseWhiteboard).toBe(true);
    expect(features.canUsePoll).toBe(true);

    // isReviewer getter
    features.eventyayRole = 'reviewer';
    expect(features.isReviewer).toBe(true);
    features.eventyayRole = 'moderator';
    expect(features.isReviewer).toBe(true);
    features.eventyayRole = 'attendee';
    expect(features.isReviewer).toBe(false);
  });

  it('manages poll requests and evaluates poll request getters', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('attendee-1');

    // Host cannot request poll
    features.isVerifiedHost = true;
    expect(features.canRequestPoll).toBe(false);
    expect(features.canManagePoll).toBe(true);
    expect(features.canAccessPoll).toBe(true);

    // Moderator cannot request poll
    features.isVerifiedHost = false;
    features.isVerifiedModerator = true;
    expect(features.canRequestPoll).toBe(false);
    expect(features.canManagePoll).toBe(true);

    // Regular attendee in eventyay can request poll
    features.isVerifiedModerator = false;
    features.eventyayMeet = true;
    features.capabilities = ['notes'];
    expect(features.canRequestPoll).toBe(true);
    expect(features.canManagePoll).toBe(false);
    expect(features.canAccessPoll).toBe(true);

    features.capabilities = ['poll_manage'];
    expect(features.canManagePoll).toBe(true);
    features.capabilities = ['moderate'];
    expect(features.canManagePoll).toBe(true);

    // Guest in a standard room can request a poll until it is revoked
    features.setHost('other-host');
    features.eventyayMeet = false;
    features.capabilities = [];
    expect(features.canRequestPoll).toBe(true);
    expect(features.canAccessPoll).toBe(true);
    features.userGrants['attendee-1'] = { poll: false };
    expect(features.canRequestPoll).toBe(false);
    expect(features.canAccessPoll).toBe(false);
    features.userGrants['attendee-1'] = { poll: true };
    expect(features.canRequestPoll).toBe(true);
    expect(features.canAccessPoll).toBe(true);

    // Adding and removing poll requests
    const req1 = {
      id: 'pr-1',
      question: 'Topic?',
      options: ['Tech', 'Design'],
      requesterId: 'attendee-1',
      requesterName: 'Attendee 1',
      createdAt: 1000,
    };
    features.addPollRequest(req1);
    features.addPollRequest(req1); // duplicate ignored
    expect(features.pendingPollRequests).toHaveLength(1);
    expect(features.myPendingPollRequest?.id).toBe('pr-1');

    // Matching by myPendingPollRequestId
    local.setMyID('someone-else');
    expect(features.myPendingPollRequest).toBeUndefined();
    features.myPendingPollRequestId = 'pr-1';
    expect(features.myPendingPollRequest?.id).toBe('pr-1');

    features.removePollRequest('pr-1');
    expect(features.pendingPollRequests).toHaveLength(0);
    expect(features.myPendingPollRequestId).toBe('');

    // Clear poll requests
    features.addPollRequest(req1);
    features.myPendingPollRequestId = 'pr-1';
    features.pollRequestNotice = 'Notice';
    features.clearPollRequests();
    expect(features.pendingPollRequests).toHaveLength(0);
    expect(features.myPendingPollRequestId).toBe('');
    expect(features.pollRequestNotice).toBe('');
  });

  it('manages whiteboard and notes moderation changes with auto-approval and manual review', () => {
    vi.useFakeTimers();
    const features = useSessionFeaturesStore();
    const local = useLocalStore();

    // canModerate getter tests
    local.setMyID('u-host');
    features.setHost('u-host');
    expect(features.canModerate).toBe(true);

    local.setMyID('u-guest');
    expect(features.canModerate).toBe(false);

    features.eventyayMeet = true;
    features.capabilities = ['moderate'];
    expect(features.canModerate).toBe(true);

    features.capabilities = ['chat'];
    expect(features.canModerate).toBe(false);
    features.eventyayMeet = false;
    features.capabilities = [];

    // Mock engine
    const mockEngine = { sendCommand: vi.fn() };

    // 1. Whiteboard change with 15s auto-approval
    const stroke = { id: 's1', color: '#000', width: 2, points: [{ x: 10, y: 10 }, { x: 20, y: 20 }] };
    features.addModerationChange({
      id: 'mc-wb-1',
      type: 'whiteboard',
      authorId: 'u-guest',
      authorName: 'Guest',
      payload: stroke,
      timestamp: Date.now(),
    }, mockEngine);

    // Duplicate ignored
    features.addModerationChange({
      id: 'mc-wb-1',
      type: 'whiteboard',
      authorId: 'u-guest',
      authorName: 'Guest',
      payload: stroke,
      timestamp: Date.now(),
    }, mockEngine);
    expect(features.pendingModerationChanges).toHaveLength(1);

    // Advance 15s -> auto-approves
    vi.advanceTimersByTime(15000);
    expect(features.pendingModerationChanges).toHaveLength(0);
    expect(features.whiteboardStrokes).toHaveLength(1);
    expect(features.whiteboardStrokes[0].id).toBe('s1');

    // 2. Notes change with manual approval
    features.addModerationChange({
      id: 'mc-notes-1',
      type: 'notes',
      authorId: 'u-guest',
      authorName: 'Guest',
      payload: 'Updated notes',
      timestamp: Date.now(),
    }, mockEngine);
    expect(features.pendingModerationChanges).toHaveLength(1);

    features.approveModerationChange('mc-notes-1', mockEngine);
    expect(features.pendingModerationChanges).toHaveLength(0);
    expect(features.sharedNotes).toBe('Updated notes');
    expect(mockEngine.sendCommand).toHaveBeenCalledWith(
      'mod_change',
      JSON.stringify({ action: 'approve', id: 'mc-notes-1' }),
    );

    // Approve unknown id does nothing
    features.approveModerationChange('unknown-id', mockEngine);

    // 3. Notes change with rejection
    features.addModerationChange({
      id: 'mc-notes-2',
      type: 'notes',
      authorId: 'u-guest',
      authorName: 'Guest',
      payload: 'Rejected text',
      timestamp: Date.now(),
    }, mockEngine);
    expect(features.pendingModerationChanges).toHaveLength(1);

    features.rejectModerationChange('mc-notes-2', mockEngine);
    expect(features.pendingModerationChanges).toHaveLength(0);
    expect(features.sharedNotes).toBe('Updated notes'); // still previous notes
    expect(mockEngine.sendCommand).toHaveBeenCalledWith(
      'mod_change',
      JSON.stringify({ action: 'reject', id: 'mc-notes-2' }),
    );

    // Reject unknown id does nothing
    features.rejectModerationChange('unknown-id', mockEngine);

    // 4. clearAllModerationTimers and resetForLeave
    features.addModerationChange({
      id: 'mc-wb-3',
      type: 'whiteboard',
      authorId: 'u-guest',
      authorName: 'Guest',
      payload: stroke,
      timestamp: Date.now(),
    });
    expect(features.pendingModerationChanges).toHaveLength(1);
    features.clearAllModerationTimers();
    expect(features.pendingModerationChanges).toHaveLength(0);

    // resetForLeave also clears timers and Eventyay state
    features.addModerationChange({
      id: 'mc-wb-4',
      type: 'whiteboard',
      authorId: 'u-guest',
      authorName: 'Guest',
      payload: stroke,
      timestamp: Date.now(),
    });
    features.setIntegrationAccess('moderator', ['moderate']);
    expect(features.eventyayMeet).toBe(true);
    expect(features.capabilities).toEqual(['moderate']);

    features.resetForLeave();
    expect(features.pendingModerationChanges).toHaveLength(0);
    expect(features.eventyayMeet).toBe(false);
    expect(features.eventyayRole).toBe('');
    expect(features.capabilities).toEqual([]);
    expect(features.isInvited).toBe(false);

    vi.useRealTimers();
  });

  it('enables and disables features via setFeatureEnabled and applyConfigUpdate', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const conference = useConferenceStore();
    const engine = { sendCommand: vi.fn() };

    features.isVerifiedHost = true;
    features.panel = 'notes';
    await features.setFeatureEnabled('notes', false, engine);
    expect(features.enabledFeatures.notes).toBe(false);
    expect(features.panel).toBe('');
    expect(engine.sendCommand).toHaveBeenCalledWith('config', expect.stringContaining('"notes":false'));

    // Non-host does not broadcast config
    engine.sendCommand.mockClear();
    features.isVerifiedHost = false;
    features.eventyayMeet = true; // ensure isHost returns false
    await features.setFeatureEnabled('notes', true, engine);
    expect(engine.sendCommand).not.toHaveBeenCalled();
    features.eventyayMeet = false;
    features.isVerifiedHost = true;

    // stage disabling clears stage occupant
    local.setMyID('stager');
    conference.addUser('stager');
    features.stageOccupantId = 'stager';
    expect(features.isStageModeActive).toBe(true);
    await features.setFeatureEnabled('stage', false, engine);
    expect(features.stageOccupantId).toBe('');

    // applyConfigUpdate updates all fields and closes panels when disabled
    features.panel = 'whiteboard';
    features.applyConfigUpdate({
      allowParticipantRecording: true,
      lobbyEnabled: true,
      stagePromotionEnabled: false,
      enabledFeatures: {
        whiteboard: false,
        poll: false,
        chat: false,
      },
    });
    expect(features.allowParticipantRecording).toBe(true);
    expect(features.lobbyEnabled).toBe(true);
    expect(features.stagePromotionEnabled).toBe(false);
    expect(features.enabledFeatures.whiteboard).toBe(false);
    expect(features.panel).toBe('');

    features.panel = 'poll';
    features.applyConfigUpdate({ enabledFeatures: { poll: false } });
    expect(features.panel).toBe('');

    features.panel = 'chat';
    features.applyConfigUpdate({ enabledFeatures: { chat: false } });
    expect(features.panel).toBe('');

    features.panel = 'notes';
    features.applyConfigUpdate({ enabledFeatures: { notes: false } });
    expect(features.panel).toBe('');

    // setFeatureEnabled with enabled: true and no engine
    await features.setFeatureEnabled('notes', true);
    expect(features.enabledFeatures.notes).toBe(true);

    // chat panel gating when chat is disabled
    features.enabledFeatures.chat = false;
    features.panel = '';
    features.togglePanel('chat');
    expect(features.panel).toBe('');

    // isModerator check for host
    local.setMyID('my-host-id');
    features.setHost('my-host-id');
    features.isVerifiedHost = false;
    features.isVerifiedModerator = false;
    expect(features.isModerator).toBe(true);

    // feature getters when features are disabled room-wide
    features.enabledFeatures = {
      poll: false,
      whiteboard: false,
      notes: false,
      stage: false,
      chat: false,
    };
    expect(features.canUsePoll).toBe(false);
    expect(features.canRequestPoll).toBe(false);
    expect(features.canManagePoll).toBe(false);
    expect(features.canAccessPoll).toBe(false);
    expect(features.canClearWhiteboard).toBe(false);
    expect(features.canUseWhiteboard).toBe(false);
    expect(features.canUseNotes).toBe(false);
    expect(features.canPromoteToStage).toBe(false);
    expect(features.canUseChat).toBe(false);
  });

  it('gives an attendee a room feature back when it is turned on again, ignoring room defaults', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('attendee');
    features.setHost('host');
    features.applyAccessUpdate({
      defaults: { notes: false, whiteboard: false, poll: false, moderator: false, chat: true },
    });
    expect(features.isHost || features.isModerator).toBe(false);

    features.applyConfigUpdate({ enabledFeatures: { notes: false, whiteboard: false, poll: false } });
    expect([features.canUseNotes, features.canUseWhiteboard, features.canUsePoll]).toEqual([
      false,
      false,
      false,
    ]);

    features.applyConfigUpdate({ enabledFeatures: { notes: true, whiteboard: true, poll: true } });
    expect([features.canUseNotes, features.canUseWhiteboard, features.canUsePoll]).toEqual([
      true,
      true,
      true,
    ]);

    features.applyAccessUpdate({ userId: 'attendee', grants: { notes: false } });
    expect(features.canUseNotes).toBe(false);
    expect(features.canUseWhiteboard).toBe(true);
  });

  it('evaluates moderator resolution, media locks, room name resolution, and chunked background assembly', () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    const conference = useConferenceStore();

    // resolveRoomName priority
    expect(features.resolveRoomName()).toBe('');
    features.hostSettingsSessionId = 'settings-room';
    expect(features.resolveRoomName()).toBe('settings-room');
    features.currentRoomName = 'active-room';
    expect(features.resolveRoomName()).toBe('active-room');

    // isParticipantModerator checks grants, participant properties, and moderatorEmails
    expect(features.isParticipantModerator('')).toBe(false);
    features.userGrants.u1 = { moderator: true };
    expect(features.isParticipantModerator('u1')).toBe(true);

    conference.addUser('u2');
    conference.users.u2.properties = { role: 'moderator' };
    expect(features.isParticipantModerator('u2')).toBe(true);

    conference.addUser('u3');
    expect(features.isParticipantModerator('u3')).toBe(false);
    conference.users.u3.email = 'Mod@Example.com';
    features.moderatorEmails = ['', 'mod@example.com'];
    expect(features.isParticipantModerator('u3')).toBe(true);
    conference.users.u3.email = 'guest@example.com';
    expect(features.isParticipantModerator('u3')).toBe(false);

    // setMediaLock and local lock getters
    features.setMediaLock('', { mic: true });
    expect(features.mediaLocks).toEqual({});

    local.setMyID('guest-1');
    features.setHost('host-1');
    expect(features.isLocalMicLocked).toBe(false);
    expect(features.isLocalCameraLocked).toBe(false);

    features.setMediaLock('guest-1', { mic: true });
    expect(features.isLocalMicLocked).toBe(true);
    expect(features.isLocalCameraLocked).toBe(false);

    features.setMediaLock('guest-1', { camera: true });
    expect(features.isLocalMicLocked).toBe(true);
    expect(features.isLocalCameraLocked).toBe(true);

    // Hosts and moderators are never locally locked
    features.isVerifiedModerator = true;
    expect(features.isLocalMicLocked).toBe(false);
    expect(features.isLocalCameraLocked).toBe(false);
    features.isVerifiedModerator = false;

    features.setMediaLock('guest-1', { mic: false });
    expect(features.mediaLocks['guest-1']).toEqual({ mic: false, camera: true });
    features.setMediaLock('guest-1', { camera: false });
    expect(features.mediaLocks['guest-1']).toBeUndefined();

    // Chunked room background assembly
    features.applyRoomBackgroundCommand({ action: 'chunk', index: 0, data: 'ignored' });
    expect(features.gridBackgroundUrl).toBe('');

    features.applyRoomBackgroundCommand({ action: 'begin', total: 2 });
    features.applyRoomBackgroundCommand({ action: 'chunk', index: 0, data: 'data:image/' });
    expect(features.gridBackgroundUrl).toBe('');
    // Out-of-range index hits missing-part fallback when length reaches total
    features.applyRoomBackgroundCommand({ action: 'chunk', index: 5, data: 'extra' });
    expect(features.gridBackgroundUrl).toBe('data:image/');

    features.applyRoomBackgroundCommand({ action: 'begin', total: 2 });
    features.applyRoomBackgroundCommand({ action: 'chunk', index: 0, data: 'data:image/png;' });
    features.applyRoomBackgroundCommand({ action: 'chunk', index: 1, data: 'base64,abc' });
    expect(features.gridBackgroundUrl).toBe('data:image/png;base64,abc');

    // isParticipantHost checks hostId, properties.role === 'host', and hostEmail
    expect(features.isParticipantHost('')).toBe(false);
    features.setHost('host-jid');
    expect(features.isParticipantHost('host-jid')).toBe(true);

    conference.addUser('eventyay-host');
    conference.users['eventyay-host'].properties = { role: 'host' };
    expect(features.isParticipantHost('eventyay-host')).toBe(true);

    conference.addUser('email-host');
    expect(features.isParticipantHost('email-host')).toBe(false);
    conference.users['email-host'].email = 'Owner@Example.com';
    features.hostEmail = 'owner@example.com';
    expect(features.isParticipantHost('email-host')).toBe(true);
    conference.users['email-host'].email = 'other@example.com';
    expect(features.isParticipantHost('email-host')).toBe(false);
    expect(features.isParticipantHost('missing-user')).toBe(false);
  });

  it('opens moderator people panes and admits invited attendee emails locally and remotely', async () => {
    const { useAuthStore } = await import('@/stores/authStore');
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const local = useLocalStore();
    const auth = useAuthStore();

    local.setMyID('guest-1');
    features.setHost('host-1');

    // addInvitedEmails deduplicates against hostEmail/moderatorEmails/guestEmails and approves matching users
    features.hostEmail = 'host@example.com';
    features.moderatorEmails = ['mod@example.com'];
    conference.addUser('remote-invited');
    conference.users['remote-invited'].email = 'guest@example.com';
    conference.addUser('remote-no-email');

    auth.user = { id: 'u1', email: 'guest@example.com', name: 'Guest' } as never;
    features.localLobbyPending = true;

    const added = features.addInvitedEmails([
      '  ',
      'HOST@example.com',
      'Guest@Example.com',
      'guest@example.com',
    ]);
    expect(added).toEqual(['guest@example.com']);
    expect(features.guestEmails).toEqual(['guest@example.com']);
    expect(features.lobbyApproved['remote-invited']).toBe(true);
    expect(features.isInvited).toBe(true);
    expect(features.localLobbyPending).toBe(false);
    expect(features.lobbyApproved['guest-1']).toBe(true);

    // Local authenticated user without local.id still marks isInvited without throwing
    local.setMyID('');
    auth.user = { id: 'u2', email: 'second@example.com', name: 'Second' } as never;
    expect(features.addInvitedEmails(['second@example.com'])).toEqual(['second@example.com']);

    features.resetForLeave();
    expect(features.moderatorTab).toBe('room');
    expect(features.guestEmails).toEqual([]);
  });

  it('preserves eventyay integration role when fetchRoomConfigAndRole resolves room state', async () => {
    setActivePinia(createPinia());
    const features = useSessionFeaturesStore();

    // User joined via Eventyay as attendee
    features.setIntegrationAccess('attendee', ['notes', 'speak']);
    expect(features.eventyayMeet).toBe(true);
    expect(features.isVerifiedHost).toBe(false);
    expect(features.isVerifiedModerator).toBe(false);

    // Mock /api/meetings/state/:room/init returning host role from an internal meeting owner
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          role: {
            role: 'host',
            hostId: 'internal-host-id',
            hostEmail: 'host@example.com',
            isInvited: true,
          },
          config: {
            allowParticipantRecording: false,
            lobbyEnabled: false,
          },
        }),
      }),
    );

    await features.fetchRoomConfigAndRole('test-room');

    // Role MUST remain attendee and not get elevated to host
    expect(features.isVerifiedHost).toBe(false);
    expect(features.isVerifiedModerator).toBe(false);
    expect(features.isHost).toBe(false);
    expect(features.hostId).toBe('internal-host-id');
  });

  it('preserves eventyay integration role during fallback endpoint fetch', async () => {
    setActivePinia(createPinia());
    const features = useSessionFeaturesStore();

    features.setIntegrationAccess('attendee', ['notes', 'speak']);

    // Mock init failure, then individual endpoints succeed
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/init')) {
          return { ok: false };
        }
        if (url.includes('/role/')) {
          return {
            ok: true,
            json: async () => ({
              role: 'host',
              hostId: 'internal-host-id',
              hostEmail: 'host@example.com',
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({}),
        };
      }),
    );

    await features.fetchRoomConfigAndRole('test-room');

    expect(features.isVerifiedHost).toBe(false);
    expect(features.isVerifiedModerator).toBe(false);
    expect(features.isHost).toBe(false);
  });

  it('disables native LoungeMesh chat and polls for Eventyay instances by default', async () => {
    setActivePinia(createPinia());
    const features = useSessionFeaturesStore();

    features.setIntegrationAccess('host', ['moderate', 'notes', 'whiteboard']);
    expect(features.eventyayMeet).toBe(true);
    expect(features.enabledFeatures.chat).toBe(false);
    expect(features.enabledFeatures.poll).toBe(false);
    expect(features.canUseChat).toBe(false);
    expect(features.canAccessPoll).toBe(false);
    expect(features.canRequestPoll).toBe(false);
    expect(features.canManagePoll).toBe(false);

    // spatial_chat does NOT enable text chat
    features.setIntegrationAccess('attendee', ['speak'], { notes: true, whiteboard: true, spatial_chat: true });
    expect(features.enabledFeatures.chat).toBe(false);
    expect(features.enabledFeatures.poll).toBe(false);
    expect(features.canUseChat).toBe(false);
    expect(features.enabledFeatures.notes).toBe(true);
    expect(features.enabledFeatures.whiteboard).toBe(true);

    // Explicit feature overrides from grant
    features.setIntegrationAccess('attendee', ['speak'], { chat: true, poll: true });
    expect(features.enabledFeatures.chat).toBe(true);
    expect(features.enabledFeatures.poll).toBe(true);
    expect(features.canUseChat).toBe(true);
    expect(features.canAccessPoll).toBe(true);

    // In eventyayMeet, hosts and moderators cannot toggle or enable chat/poll
    features.setIntegrationAccess('host', ['moderate']);
    await features.setFeatureEnabled('chat', true);
    expect(features.enabledFeatures.chat).toBe(false);
    await features.setFeatureEnabled('poll', true);
    expect(features.enabledFeatures.poll).toBe(false);

    features.setRoomDefault('chat', true);
    expect(features.roomDefaults.chat).not.toBe(true);
    features.setRoomDefault('poll', true);
    expect(features.roomDefaults.poll).not.toBe(true);

    features.setUserGrant('u1', 'chat', true);
    expect(features.userGrants['u1']?.chat).not.toBe(true);
    features.setUserGrant('u1', 'poll', true);
    expect(features.userGrants['u1']?.poll).not.toBe(true);

    // Config update preserves explicit overrides or default suppression
    features.applyConfigUpdate({ enabledFeatures: { chat: true, poll: true } });
    expect(features.enabledFeatures.chat).toBe(false);
    expect(features.enabledFeatures.poll).toBe(false);

    features.setIntegrationAccess('attendee', ['speak'], { chat: true, poll: true });
    features.applyConfigUpdate({ enabledFeatures: { chat: false, poll: false } });
    expect(features.enabledFeatures.chat).toBe(true);
    expect(features.enabledFeatures.poll).toBe(true);

    features.resetForLeave();
    expect(features.eventyayFeatures).toBeNull();
  });

  it('loads and resets meeting limit timing from /init and fallback /config', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000);
    setActivePinia(createPinia());
    const features = useSessionFeaturesStore();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          role: { role: 'host', hostId: 'h1', isInvited: true },
          config: { lobbyEnabled: false, enforceLimit: true },
          timing: { serverNowMs: 1_000, endsAtMs: 5_000, enforceLimit: true },
        }),
      }),
    );

    await features.fetchRoomConfigAndRole('room-a');
    expect(features.meetingEnforceLimit).toBe(true);
    expect(features.meetingDeadlineMs).toBe(6_000);

    // Omitting serverNowMs anchors to current Date.now()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          role: { role: 'host', hostId: 'h1', isInvited: true },
          timing: { endsAtMs: 8_000, enforceLimit: false },
        }),
      }),
    );
    await features.fetchRoomConfigAndRole('room-a');
    expect(features.meetingDeadlineMs).toBe(8_000);
    expect(features.meetingEnforceLimit).toBe(false);

    // Fallback /config + /timing path populates enforceLimit and meetingDeadlineMs
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/init')) return { ok: false };
        if (url.includes('/config/')) return { ok: true, json: async () => ({ enforceLimit: true }) };
        if (url.includes('/timing')) return { ok: true, json: async () => ({ serverNowMs: 1_000, endsAtMs: 9_000, enforceLimit: true }) };
        return { ok: true, json: async () => ({}) };
      }),
    );
    features.resetHostForJoin();
    expect(features.meetingDeadlineMs).toBeNull();
    await features.fetchRoomConfigAndRole('room-a');
    expect(features.meetingEnforceLimit).toBe(true);
    expect(features.meetingDeadlineMs).toBe(10_000);

    // Fallback when /timing fails leaves meetingDeadlineMs null
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/init')) return { ok: false };
        if (url.includes('/config/')) return { ok: true, json: async () => ({ enforceLimit: true }) };
        if (url.includes('/timing')) return Promise.reject(new Error('network'));
        return { ok: true, json: async () => ({}) };
      }),
    );
    features.resetHostForJoin();
    await features.fetchRoomConfigAndRole('room-a');
    expect(features.meetingDeadlineMs).toBeNull();

    // refreshMeetingTiming updates deadline for matching room and ignores mismatches / errors
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ serverNowMs: 1_000, endsAtMs: 12_000, enforceLimit: true }),
      }),
    );
    await features.refreshMeetingTiming('room-a');
    expect(features.meetingDeadlineMs).toBe(13_000);
    await features.refreshMeetingTiming('other-room');
    expect(features.meetingDeadlineMs).toBe(13_000);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await features.refreshMeetingTiming('room-a');
    expect(features.meetingDeadlineMs).toBe(13_000);

    features.currentRoomName = '';
    await features.refreshMeetingTiming();

    // Stale room response during /init is ignored
    let resolveStaleInit!: (value: unknown) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/room-old/init')) {
          return new Promise((resolve) => {
            resolveStaleInit = resolve;
          });
        }
        return Promise.resolve({ ok: false });
      }),
    );
    const oldPromise = features.fetchRoomConfigAndRole('room-old');
    features.currentRoomName = 'room-new';
    resolveStaleInit({
      ok: true,
      json: async () => ({
        role: { role: 'host', hostId: 'h1', isInvited: true },
        timing: { serverNowMs: 1_000, endsAtMs: 99_000, enforceLimit: true },
      }),
    });
    await oldPromise;
    expect(features.meetingDeadlineMs).toBe(13_000);

    // Stale room response after json() and in fallback path is also ignored
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => {
          features.currentRoomName = 'room-newer';
          return {
            role: { role: 'host', hostId: 'h1', isInvited: true },
            timing: { serverNowMs: 1_000, endsAtMs: 77_000, enforceLimit: true },
          };
        },
      }),
    );
    await features.fetchRoomConfigAndRole('room-mid');
    expect(features.meetingDeadlineMs).toBe(13_000);

    let resolveFallback!: (value: unknown) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/init')) return Promise.resolve({ ok: false });
        if (url.includes('/timing')) {
          return new Promise((resolve) => {
            resolveFallback = resolve;
          });
        }
        return Promise.resolve({ ok: false });
      }),
    );
    const fallbackPromise = features.fetchRoomConfigAndRole('room-fb');
    await Promise.resolve();
    await Promise.resolve();
    features.currentRoomName = 'room-other';
    resolveFallback({ ok: true, json: async () => ({ serverNowMs: 1_000, endsAtMs: 55_000, enforceLimit: true }) });
    await fallbackPromise;
    expect(features.meetingDeadlineMs).toBe(13_000);

    features.resetForLeave();
    expect(features.meetingEnforceLimit).toBe(false);
    expect(features.meetingDeadlineMs).toBeNull();
    expect(features.needsLiveStartInit).toBe(false);
    vi.useRealTimers();
  });

  it('establishes fallback live start only after joining and retries if POST fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000);
    setActivePinia(createPinia());
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();

    // Early returns when room is missing, init is not needed, or participant has not joined
    await features.ensureMeetingTiming();
    features.currentRoomName = 'room-fb';
    await features.ensureMeetingTiming();
    features.needsLiveStartInit = true;
    await features.ensureMeetingTiming();

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/init')) return { ok: false };
      if (url.includes('/timing') && init?.method === 'POST') {
        return { ok: true, json: async () => ({ serverNowMs: 1_000, endsAtMs: 29_800, enforceLimit: false }) };
      }
      if (url.includes('/timing')) {
        return { ok: true, json: async () => ({ serverNowMs: 1_000, endsAtMs: null, enforceLimit: false }) };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    // Fallback when not yet joined keeps deadline null and never POSTs /timing
    await features.fetchRoomConfigAndRole('room-fb');
    expect(features.needsLiveStartInit).toBe(true);
    expect(features.meetingDeadlineMs).toBeNull();
    await features.refreshMeetingTiming('room-fb');
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(false);

    // Joining triggers POST /timing and fixes the deadline
    conference.isJoined = true;
    await features.refreshMeetingTiming('room-fb');
    expect(features.needsLiveStartInit).toBe(false);
    expect(features.meetingDeadlineMs).toBe(30_800);
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(1);

    // Subsequent refresh uses read-only GET /timing
    await features.refreshMeetingTiming('room-fb');
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(1);

    // Failed POST restores needsLiveStartInit so refresh retries POST
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/init')) return { ok: false };
        if (url.includes('/timing') && init?.method === 'POST') return { ok: false };
        if (url.includes('/timing')) return { ok: true, json: async () => ({ serverNowMs: 1_000, endsAtMs: null, enforceLimit: false }) };
        return { ok: true, json: async () => ({}) };
      }),
    );
    features.resetHostForJoin();
    await features.fetchRoomConfigAndRole('room-retry');
    await Promise.resolve();
    expect(features.needsLiveStartInit).toBe(true);

    // Stale room during failed POST does not mutate the new room's needsLiveStartInit
    let rejectPost!: () => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise((_, reject) => {
            rejectPost = () => reject(new Error('offline'));
          }),
      ),
    );
    const stalePost = features.ensureMeetingTiming('room-retry');
    features.currentRoomName = 'room-next';
    features.needsLiveStartInit = false;
    rejectPost();
    await stalePost;
    expect(features.needsLiveStartInit).toBe(false);

    // /init with unknown start (endsAtMs: null) also waits until joined to POST /timing
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/init')) return { ok: true, json: async () => ({ role: { role: 'host' }, timing: { serverNowMs: 1_000, endsAtMs: null, enforceLimit: false } }) };
        if (url.includes('/timing') && init?.method === 'POST') return { ok: true, json: async () => ({ serverNowMs: 1_000, endsAtMs: 29_800, enforceLimit: false }) };
        return { ok: true, json: async () => ({}) };
      }),
    );
    conference.isJoined = false;
    features.resetHostForJoin();
    await features.fetchRoomConfigAndRole('room-init');
    expect(features.needsLiveStartInit).toBe(true);
    expect(features.meetingDeadlineMs).toBeNull();
    conference.isJoined = true;
    await features.ensureMeetingTiming('room-init');
    expect(features.needsLiveStartInit).toBe(false);
    expect(features.meetingDeadlineMs).toBe(30_800);

    vi.useRealTimers();
  });

  it('chunks 160 KiB incremental Yjs updates and round-trips cleanly without RangeError', () => {
    const features = useSessionFeaturesStore();
    features.setRoomDefault('notes', true);
    const engine = { sendCommand: vi.fn() };
    features.setupYjsSync(engine);

    const largeText = 'c'.repeat(160 * 1024);
    expect(() => {
      features.ydoc.transact(() => {
        features.ydoc.getXmlFragment('default').insert(0, [new Y.XmlText(largeText)]);
      });
    }).not.toThrow();

    const commands = engine.sendCommand.mock.calls
      .filter(([name]) => name === 'notes')
      .map(([, raw]) => JSON.parse(raw as string));
    const begin = commands.find((c) => c.action === 'yjs_begin');
    const chunks = commands.filter((c) => c.action === 'yjs_chunk');
    expect(commands.some((c) => c.action === 'yjs_update')).toBe(false);
    expect(begin.total).toBeGreaterThan(1);
    expect(chunks).toHaveLength(begin.total);
    for (const chunk of chunks) {
      expect(chunk.data.length).toBeLessThanOrEqual(8000);
    }

    setActivePinia(createPinia());
    const receiver = useSessionFeaturesStore();
    for (const cmd of commands) {
      receiver.applyYjsCommand(cmd);
    }
    expect(receiver.ydoc.getXmlFragment('default').toString()).toBe(largeText);

    // Small incremental edit still sends a single yjs_update command
    setActivePinia(createPinia());
    const smallSender = useSessionFeaturesStore();
    smallSender.setRoomDefault('notes', true);
    const smallEngine = { sendCommand: vi.fn() };
    smallSender.setupYjsSync(smallEngine);
    smallSender.ydoc.transact(() => {
      smallSender.ydoc.getXmlFragment('default').insert(0, [new Y.XmlText('hello')]);
    });
    expect(smallEngine.sendCommand).toHaveBeenCalledTimes(1);
    const smallPayload = JSON.parse(smallEngine.sendCommand.mock.calls[0]![1] as string);
    expect(smallPayload.action).toBe('yjs_update');

    setActivePinia(createPinia());
    const smallReceiver = useSessionFeaturesStore();
    smallReceiver.applyYjsCommand(smallPayload);
    expect(smallReceiver.ydoc.getXmlFragment('default').toString()).toBe('hello');
  });

  it('isolates interleaved chunked Yjs transfers by sender and transferId and ignores invalid chunks', () => {
    const textA = 'a'.repeat(160 * 1024);
    const textB = 'b'.repeat(160 * 1024);
    const docA = new Y.Doc();
    docA.getXmlFragment('default').insert(0, [new Y.XmlText(textA)]);
    const docB = new Y.Doc();
    docB.getXmlFragment('default').insert(0, [new Y.XmlText(textB)]);

    const sendA = vi.fn();
    const sendB = vi.fn();
    broadcastYjsUpdate({ sendCommand: sendA }, Y.encodeStateAsUpdate(docA));
    broadcastYjsUpdate({ sendCommand: sendB }, Y.encodeStateAsUpdate(docB));
    const cmdsA = sendA.mock.calls.map(([, raw]) => JSON.parse(raw as string));
    const cmdsB = sendB.mock.calls.map(([, raw]) => JSON.parse(raw as string));

    setActivePinia(createPinia());
    const receiver = useSessionFeaturesStore();

    // Invalid begin and orphan/out-of-range chunks are ignored
    receiver.applyYjsCommand({ action: 'yjs_begin', total: 0, transferId: 'bad' }, 'peer-a');
    receiver.applyYjsCommand({ action: 'yjs_chunk', index: 0, data: 'abc', transferId: 'unknown' }, 'peer-a');
    receiver.applyYjsCommand(cmdsA[0], 'peer-a');
    receiver.applyYjsCommand({ action: 'yjs_chunk', index: 999, data: 'bad', transferId: cmdsA[0].transferId }, 'peer-a');

    // Interleave peer-a and peer-b begin/chunk commands
    receiver.applyYjsCommand(cmdsB[0], 'peer-b');
    const maxLen = Math.max(cmdsA.length, cmdsB.length);
    for (let i = 1; i < maxLen; i += 1) {
      if (i < cmdsA.length) receiver.applyYjsCommand(cmdsA[i], 'peer-a');
      if (i < cmdsB.length) receiver.applyYjsCommand(cmdsB[i], 'peer-b');
    }

    expect(receiver.yjsAssemblies).toEqual({});
    const merged = receiver.ydoc.getXmlFragment('default').toString();
    expect(merged.length).toBe(textA.length + textB.length);
    expect(merged === textA + textB || merged === textB + textA).toBe(true);

    // Same sender with two overlapping distinct transferIds also stay isolated
    const docC = new Y.Doc();
    docC.getXmlFragment('default').insert(0, [new Y.XmlText('c'.repeat(160 * 1024))]);
    const docD = new Y.Doc();
    docD.getXmlFragment('default').insert(0, [new Y.XmlText('d'.repeat(160 * 1024))]);
    const sendC = vi.fn();
    const sendD = vi.fn();
    broadcastYjsUpdate({ sendCommand: sendC }, Y.encodeStateAsUpdate(docC));
    broadcastYjsUpdate({ sendCommand: sendD }, Y.encodeStateAsUpdate(docD));
    const cmdsC = sendC.mock.calls.map(([, raw]) => JSON.parse(raw as string));
    const cmdsD = sendD.mock.calls.map(([, raw]) => JSON.parse(raw as string));

    setActivePinia(createPinia());
    const sameSenderReceiver = useSessionFeaturesStore();
    sameSenderReceiver.applyYjsCommand(cmdsC[0], 'peer-a');
    sameSenderReceiver.applyYjsCommand(cmdsD[0], 'peer-a');
    const maxCD = Math.max(cmdsC.length, cmdsD.length);
    for (let i = 1; i < maxCD; i += 1) {
      if (i < cmdsC.length) sameSenderReceiver.applyYjsCommand(cmdsC[i], 'peer-a');
      if (i < cmdsD.length) sameSenderReceiver.applyYjsCommand(cmdsD[i], 'peer-a');
    }
    expect(sameSenderReceiver.yjsAssemblies).toEqual({});
    const mergedCD = sameSenderReceiver.ydoc.getXmlFragment('default').toString();
    expect(mergedCD.length).toBe(320 * 1024);
    expect(
      mergedCD === 'c'.repeat(160 * 1024) + 'd'.repeat(160 * 1024) ||
        mergedCD === 'd'.repeat(160 * 1024) + 'c'.repeat(160 * 1024),
    ).toBe(true);

    // resetForLeave clears incomplete assemblies
    sameSenderReceiver.applyYjsCommand({ action: 'yjs_begin', total: 2, transferId: 'pending' }, 'peer-z');
    expect(Object.keys(sameSenderReceiver.yjsAssemblies)).toHaveLength(1);
    sameSenderReceiver.resetForLeave();
    expect(sameSenderReceiver.yjsAssemblies).toEqual({});
  });
});
