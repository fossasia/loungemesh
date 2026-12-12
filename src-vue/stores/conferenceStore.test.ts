import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { setActivePinia, createPinia } from 'pinia';
import { spheresOverlap } from '@/constants/pan';
import { useLocalStore } from './localStore';
import { useConferenceStore } from './conferenceStore';
describe('conferenceStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('initialises with default state', () => {
    const store = useConferenceStore();
    expect(store.isJoined).toBe(false);
    expect(store.isJoining).toBe(false);
    expect(store.users).toEqual({});
    expect(store.messages).toEqual([]);
  });

  it('addUser creates a user with defaults', () => {
    const store = useConferenceStore();
    store.setUserAvatarSize('missing', 200);
    store.addUser('u1');
    expect(store.users['u1']).toMatchObject({
      id: 'u1',
      mute: false,
      volume: 1,
      avatarSize: 200,
      pos: { x: 2900, y: 2900 },
      properties: {},
    });
    store.setUserAvatarSize('u1', Number.NaN);
    expect(store.users.u1.avatarSize).toBe(200);
    store.setUserAvatarSize('u1', 240.4);
    expect(store.users.u1.avatarSize).toBe(240);
    store.setUserAvatarSize('u1', 10);
    expect(store.users.u1.avatarSize).toBe(160);
  });

  it('addUser merges extra user data', () => {
    const store = useConferenceStore();
    store.addUser('u2', { _displayName: 'Alice' });
    expect((store.users['u2'] as { user?: unknown }).user).toMatchObject({ _displayName: 'Alice' });
  });

  it('removeUser deletes the entry', () => {
    const store = useConferenceStore();
    store.addUser('u3');
    store.removeUser('u3');
    expect(store.users['u3']).toBeUndefined();
  });

  it('updateUserPosition mutates pos in place', () => {
    const store = useConferenceStore();
    store.addUser('u4');
    store.updateUserPosition('u4', { x: 100, y: 200 });
    expect(store.users['u4'].pos).toEqual({ x: 100, y: 200 });
  });

  it('updateUserPosition is a no-op for unknown user', () => {
    const store = useConferenceStore();
    expect(() => store.updateUserPosition('ghost', { x: 1, y: 2 })).not.toThrow();
  });

  it('patchUser is a no-op for an unknown user', () => {
    const store = useConferenceStore();
    const epochBefore = store.usersEpoch;
    store.patchUser('ghost', { mute: true });
    expect(store.users.ghost).toBeUndefined();
    expect(store.usersEpoch).toBe(epochBefore);
  });

  it('addUser keeps an existing entry when re-added without a display name', () => {
    const store = useConferenceStore();
    store.addUser('u9', { _displayName: 'Dana' });
    store.addUser('u9');
    expect(store.users.u9.user?._displayName).toBe('Dana');
    expect(Object.keys(store.users)).toHaveLength(1);
  });

  it('clearUserTrack, removeUser and updateUserDisplayName ignore unknown or blank input', () => {
    const store = useConferenceStore();
    expect(() => store.clearUserTrack('ghost', 'video')).not.toThrow();
    expect(() => store.removeUser('ghost')).not.toThrow();
    store.addUser('u10', { _displayName: 'Eve' });
    store.updateUserDisplayName('u10', '   ');
    store.updateUserDisplayName('ghost', 'Frank');
    expect(store.users.u10.user?._displayName).toBe('Eve');
  });

  it('setConferenceName updates the name', () => {
    const store = useConferenceStore();
    store.setConferenceName('my-room');
    expect(store.conferenceName).toBe('my-room');
  });

  it('setDisplayName updates display name', () => {
    const store = useConferenceStore();
    store.setDisplayName('Alice');
    expect(store.displayName).toBe('Alice');
  });

  it('setUserTrack ignores muted camera video', () => {
    const store = useConferenceStore();
    store.addUser('u-muted-vid');
    store.setUserTrack('u-muted-vid', 'video', {
      getType: () => 'video',
      isMuted: () => true,
      videoType: 'camera',
    } as never);
    expect(store.users['u-muted-vid'].video).toBeUndefined();
  });

  it('setUserTrack replaces user entry for reactivity', () => {
    const store = useConferenceStore();
    store.addUser('u6');
    const epochBefore = store.usersEpoch;
    const before = store.users.u6;
    store.setUserTrack('u6', 'video', {
      getType: () => 'video',
      isMuted: () => false,
      videoType: 'camera',
    } as never);
    expect(store.usersEpoch).toBeGreaterThan(epochBefore);
    expect(store.users.u6).not.toBe(before);
    expect(store.users.u6.video).toBeTruthy();
  });

  it('setUserTrack is a no-op for an unknown user', () => {
    const store = useConferenceStore();
    const epochBefore = store.usersEpoch;
    store.setUserTrack('ghost', 'audio', {
      getType: () => 'audio',
      isMuted: () => false,
    } as never);
    expect(store.users.ghost).toBeUndefined();
    expect(store.usersEpoch).toBe(epochBefore);
  });

  it('clearUserTrack removes media from a user', () => {
    const store = useConferenceStore();
    store.addUser('u7');
    store.setUserTrack('u7', 'video', {
      getType: () => 'video',
      isMuted: () => false,
      videoType: 'camera',
    } as never);
    store.clearUserTrack('u7', 'video');
    expect(store.users.u7.video).toBeUndefined();
  });

  it('setUserTrack and clearUserTrack handle screenshare desktop tracks separately', () => {
    const store = useConferenceStore();
    store.addUser('u-screen');
    const track = {
      getType: () => 'video',
      isMuted: () => false,
      videoType: 'desktop',
    } as never;
    store.setUserTrack('u-screen', 'video', track);
    expect(store.users['u-screen'].screenshare).toBe(track);
    expect(store.users['u-screen'].video).toBeUndefined();

    store.clearUserTrack('u-screen', 'screenshare');
    expect(store.users['u-screen'].screenshare).toBeUndefined();
  });

  it('setUserTrack handles muted screenshare by clearing screenshare', () => {
    const store = useConferenceStore();
    store.addUser('u-screen-mute');
    store.users['u-screen-mute'].screenshare = { getType: () => 'video' } as never;
    store.setUserTrack('u-screen-mute', 'video', {
      getType: () => 'video',
      isMuted: () => true,
      videoType: 'desktop',
    } as never);
    expect(store.users['u-screen-mute'].screenshare).toBeUndefined();
  });

  it('clearUserTrack removes audio and unmutes the user', () => {
    const store = useConferenceStore();
    store.addUser('u8');
    store.setUserTrack('u8', 'audio', {
      getType: () => 'audio',
      isMuted: () => true,
    } as never);
    expect(store.users.u8.audio).toBeTruthy();
    expect(store.users.u8.mute).toBe(true);
    store.clearUserTrack('u8', 'audio');
    expect(store.users.u8.audio).toBeUndefined();
    expect(store.users.u8.mute).toBe(false);
  });

  it('updateUserDisplayName updates remote user label', () => {
    const store = useConferenceStore();
    store.addUser('u2', { _displayName: 'Alice' });
    store.updateUserDisplayName('u2', 'Bob');
    expect(store.users.u2.user?._displayName).toBe('Bob');
  });

  it('addUser avoids overlapping the local sphere', () => {
    const store = useConferenceStore();
    const local = useLocalStore();
    local.setMyID('me');
    local.pos = { x: 2900, y: 2900 };
    store.addUser('remote');
    expect(spheresOverlap(local.pos, store.users.remote.pos)).toBe(false);
  });

  it('addUser refreshes display name when user already exists', () => {
    const store = useConferenceStore();
    store.addUser('u2', { _displayName: 'Alice' });
    store.addUser('u2', { _displayName: 'Carol' }, 'uk_readded');
    expect(store.users.u2.user?._displayName).toBe('Carol');
    expect(store.users.u2.userKey).toBe('uk_readded');
    expect(Object.keys(store.users)).toHaveLength(1);
  });

  it('sendTextMessage delegates to media engine', () => {
    const store = useConferenceStore();
    const spy = vi.spyOn(getMediaEngineInstance(), 'sendTextMessage').mockReturnValue(true);
    expect(store.sendTextMessage('hello')).toBe(true);
    expect(spy).toHaveBeenCalledWith('hello');
    spy.mockRestore();
  });

  it('ingests chat messages and replaces optimistic sends', () => {
    const store = useConferenceStore();
    store.appendChatMessage({
      id: 'me',
      text: 'hi',
      nr: -1,
      messageId: 'm-local',
    });
    store.ingestChatMessage('me', 'hi', 42);
    expect(store.messages[0]).toMatchObject({ id: 'me', text: 'hi', nr: 42 });
    store.ingestChatMessage('me', 'hi', 42);
    expect(store.messages).toHaveLength(1);
    store.editChatMessage(store.messages[0].messageId, 'edited', 99);
    expect(store.messages[0].text).toBe('edited');
    store.ingestChatMessage('other', 'yo', 43);
    expect(store.messages).toHaveLength(2);
  });

  it('ingests wire-encoded chat ids for remote clients', async () => {
    const store = useConferenceStore();
    const { encodeChatWireText } = await import('@/utils/chatWireFormat');
    store.ingestChatMessage('peer', encodeChatWireText('shared-id', 'hello'), 7);
    store.ingestChatMessage('peer', encodeChatWireText('shared-id', 'hello'), 8);
    expect(store.messages).toHaveLength(1);
    expect(store.messages[0]).toMatchObject({
      id: 'peer',
      text: 'hello',
      nr: 7,
      messageId: 'shared-id',
    });
    store.appendChatMessage({
      id: 'me',
      text: 'queued',
      nr: -5,
      messageId: 'local-wire',
    });
    store.ingestChatMessage('me', encodeChatWireText('local-wire', 'queued'), 11);
    expect(store.messages).toHaveLength(2);
    expect(store.messages[1]).toMatchObject({ nr: 11, text: 'queued' });

    // Distinct wire IDs with same author/text and nr = -1 are not collapsed
    store.ingestChatMessage('peer', encodeChatWireText('hist-1', 'same'), -1);
    store.ingestChatMessage('peer', encodeChatWireText('hist-2', 'same'), -1);
    expect(store.messages.filter((m) => m.text === 'same')).toHaveLength(2);

    // Deleted legacy or wire-ID messages cannot be re-ingested
    const legacy = store.messages[0];
    store.removeChatMessage('hist-1');
    store.ingestChatMessage('peer', encodeChatWireText('hist-1', 'same'), -1);
    expect(store.messages.some((m) => m.messageId === 'hist-1')).toBe(false);

    store.ingestChatMessage('legacy-peer', 'legacy-text', 20);
    const legacyId = store.messages.find((m) => m.text === 'legacy-text')!.messageId!;
    store.removeChatMessage(legacyId);
    store.ingestChatMessage('legacy-peer', 'legacy-text', 20);
    expect(store.messages.some((m) => m.text === 'legacy-text')).toBe(false);

    // Unencoded live message with nr = -1 is appended
    store.ingestChatMessage('peer', 'plain-live', -1);
    expect(store.messages.some((m) => m.text === 'plain-live')).toBe(true);

    // Pending owner delete is cleared on explicit removeChatMessage and ignored when empty
    store.recordPendingOwnerDelete('', 'peer');
    store.recordPendingOwnerDelete('pend-1', 'peer');
    store.removeChatMessage('pend-1');
    expect(store.pendingOwnerDeletes['pend-1']).toBeUndefined();

    // Multiple pending deletes for the same messageId preserve all senders across arrival order
    store.recordPendingOwnerDelete('pend-multi', 'author-a');
    store.recordPendingOwnerDelete('pend-multi', 'other-b');
    store.recordPendingOwnerDelete('pend-multi', 'author-a');
    expect(store.pendingOwnerDeletes['pend-multi']).toEqual(['author-a', 'other-b']);
    store.ingestChatMessage('author-a', encodeChatWireText('pend-multi', 'deleted post'), 30);
    expect(store.messages.some((m) => m.messageId === 'pend-multi')).toBe(false);
    expect(store.pendingOwnerDeletes['pend-multi']).toBeUndefined();

    // Delayed post from a different author is not blocked by another participant's pending delete
    store.recordPendingOwnerDelete('pend-other', 'other-b');
    store.ingestChatMessage('author-c', encodeChatWireText('pend-other', 'valid post'), 31);
    expect(store.messages.some((m) => m.messageId === 'pend-other')).toBe(true);
    expect(legacy.messageId).toBe('shared-id');
  });

  it('leaveConference resets state', () => {
    const store = useConferenceStore();
    store.addUser('u5');
    store.isJoined = true;
    store.messages = [{ id: 'u5', text: 'hi', nr: 1 }];
    store.deletedMessageIds = ['d1'];
    store.pendingOwnerDeletes = { p1: ['u5'] };
    store.leaveConference();
    expect(store.isJoined).toBe(false);
    expect(store.users).toEqual({});
    expect(store.messages).toEqual([]);
    expect(store.deletedMessageIds).toEqual([]);
    expect(store.pendingOwnerDeletes).toEqual({});
  });

  it('handles screenshareAudio track actions', () => {
    const store = useConferenceStore();
    store.addUser('u_test');
    const mockTrack = { getType: () => 'audio' } as any;
    store.setUserTrack('u_test', 'screenshareAudio', mockTrack);
    expect(store.users['u_test'].screenshareAudio).toBe(mockTrack);

    store.clearUserTrack('u_test', 'screenshareAudio');
    expect(store.users['u_test'].screenshareAudio).toBeUndefined();
  });

  it('removes chat messages by messageId and nr', () => {
    const store = useConferenceStore();
    store.messages = [
      { id: 'u1', text: 'm1', nr: 1, messageId: 'msg-1' },
      { id: 'u2', text: 'm2', nr: 2, messageId: 'msg-2' },
      { id: 'u3', text: 'm3', nr: 3, messageId: 'msg-3' },
    ];
    store.removeChatMessage('msg-1');
    expect(store.messages).toHaveLength(2);
    expect(store.messages[0].messageId).toBe('msg-2');

    store.removeChatMessage('', 2);
    expect(store.messages).toHaveLength(1);
    expect(store.messages[0].messageId).toBe('msg-3');

    store.removeChatMessage('non-existent');
    expect(store.messages).toHaveLength(1);

    store.messages = [
      { id: 'u1', text: 'first', nr: -1, messageId: 'live-1' },
      { id: 'u2', text: 'second', nr: -1, messageId: 'live-2' },
    ];
    store.removeChatMessage('non-existent', -1);
    expect(store.messages).toHaveLength(2);
    store.removeChatMessage('live-1', -1);
    expect(store.messages).toHaveLength(1);
    expect(store.messages[0].messageId).toBe('live-2');

    store.messages = [
      { id: 'u1', text: 'zero-a', nr: 0, messageId: 'z-1' },
      { id: 'u1', text: 'zero-b', nr: 0, messageId: 'z-2' },
    ];
    store.removeChatMessage('missing-z', 0);
    store.removeChatMessage('', -1);
    expect(store.messages.map((m) => m.messageId)).toEqual(['z-1', 'z-2']);
  });

  it('deduplicates users by session userKey', () => {
    const store = useConferenceStore();
    store.dedupeUserByKey('new_u', '');
    store.addUser('old_u', { _displayName: 'Bob' }, 'uk_123');
    expect(store.users['old_u']).toBeDefined();

    store.dedupeUserByKey('new_u', 'uk_999');
    expect(store.users['old_u']).toBeDefined();

    store.dedupeUserByKey('new_u', 'uk_123');
    expect(store.users['old_u']).toBeUndefined();
  });

  it('records user heartbeats', () => {
    const store = useConferenceStore();
    store.addUser('u_hb');
    const before = store.users['u_hb'].lastSeen ?? 0;
    store.recordUserHeartbeat('non_existent');
    store.recordUserHeartbeat('u_hb');
    expect(store.users['u_hb'].lastSeen).toBeGreaterThanOrEqual(before);
  });

  it('reconciles users against live participant list', () => {
    const store = useConferenceStore();
    store.addUser('u_live');
    store.addUser('u_dead');
    store.reconcileUsers(['u_live']);
    expect(store.users['u_live']).toBeDefined();
    expect(store.users['u_dead']).toBeUndefined();
    store.reconcileUsers(['u_live']);
    expect(store.users['u_live']).toBeDefined();
  });

  it('prunes stale users past the heartbeat timeout', () => {
    const store = useConferenceStore();
    store.addUser('u_fresh');
    store.addUser('u_stale');
    store.users['u_stale'].lastSeen = Date.now() - 60000;
    store.pruneStaleUsers(30000);
    expect(store.users['u_fresh']).toBeDefined();
    expect(store.users['u_stale']).toBeUndefined();
    store.pruneStaleUsers(30000);
    expect(store.users['u_fresh']).toBeDefined();

    store.addUser('u_stale_preserved');
    store.users['u_stale_preserved'].lastSeen = Date.now() - 60000;
    store.pruneStaleUsers(30000, ['u_stale_preserved']);
    expect(store.users['u_stale_preserved']).toBeDefined();
  });

  it('moves a track cleanly when videoType transitions between camera and desktop without clobbering separate tracks', () => {
    const store = useConferenceStore();
    store.addUser('u-transition');

    const morphTrack = {
      getType: () => 'video',
      isMuted: () => false,
      videoType: 'camera' as 'camera' | 'desktop',
      getSourceName: () => 'u-transition-v0',
    };
    store.setUserTrack('u-transition', 'video', morphTrack as never);
    expect(store.users['u-transition'].video).toBe(morphTrack);
    expect(store.users['u-transition'].screenshare).toBeUndefined();

    // Same track updates from camera -> desktop (e.g. XMPP SourceInfo arrived)
    morphTrack.videoType = 'desktop';
    store.setUserTrack('u-transition', 'video', morphTrack as never);
    expect(store.users['u-transition'].screenshare).toBe(morphTrack);
    expect(store.users['u-transition'].video).toBeUndefined();

    // Separate camera track added alongside active screenshare keeps both
    const separateCam = {
      getType: () => 'video',
      isMuted: () => false,
      videoType: 'camera' as const,
      getSourceName: () => 'u-transition-v0',
    };
    store.setUserTrack('u-transition', 'video', separateCam as never);
    expect(store.users['u-transition'].video).toBe(separateCam);
    expect(store.users['u-transition'].screenshare).toBe(morphTrack);

    // Muting separateCam while screenshare is active clears video, not screenshare
    store.setUserTrack(
      'u-transition',
      'video',
      Object.assign(separateCam, { isMuted: () => true }) as never,
    );
    expect(store.users['u-transition'].video).toBeUndefined();
    expect(store.users['u-transition'].screenshare).toBe(morphTrack);

    // Separate desktop track added while separateCam is active keeps separateCam
    const freshCam = {
      getType: () => 'video',
      isMuted: () => false,
      videoType: 'camera' as const,
      getSourceName: () => 'u-transition-v0',
    };
    const separateDesktop = {
      getType: () => 'video',
      isMuted: () => false,
      videoType: 'desktop' as const,
      getSourceName: () => 'u-transition-v1',
    };
    store.clearUserTrack('u-transition', 'screenshare');
    store.setUserTrack('u-transition', 'video', freshCam as never);
    store.setUserTrack('u-transition', 'video', separateDesktop as never);
    expect(store.users['u-transition'].video).toBe(freshCam);
    expect(store.users['u-transition'].screenshare).toBe(separateDesktop);

    // Same track morphing from desktop -> camera clears screenshare
    store.clearUserTrack('u-transition', 'video');
    const revertTrack = {
      getType: () => 'video',
      isMuted: () => false,
      videoType: 'desktop' as 'camera' | 'desktop',
      getSourceName: () => 'u-transition-v0',
    };
    store.setUserTrack('u-transition', 'video', revertTrack as never);
    revertTrack.videoType = 'camera';
    store.setUserTrack('u-transition', 'video', revertTrack as never);
    expect(store.users['u-transition'].video).toBe(revertTrack);
    expect(store.users['u-transition'].screenshare).toBeUndefined();

    // Muting screenshare whose videoType reverted still clears screenshare via identity check
    revertTrack.videoType = 'desktop';
    store.setUserTrack('u-transition', 'video', revertTrack as never);
    revertTrack.videoType = 'camera';
    revertTrack.isMuted = () => true;
    store.setUserTrack('u-transition', 'video', revertTrack as never);
    expect(store.users['u-transition'].screenshare).toBeUndefined();
  });
});
