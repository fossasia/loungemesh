import { describe, it, expect } from 'vitest';
import { scheduledMeetingRole } from './scheduledMeetingRole';

const user = { id: 'u1', email: 'Mod@Example.com' };

describe('scheduledMeetingRole', () => {
  it('returns null without a signed-in user', () => {
    expect(scheduledMeetingRole({ hostId: 'u1' }, null)).toBeNull();
    expect(scheduledMeetingRole({ hostId: 'u1' }, { id: '' })).toBeNull();
  });

  it('returns host for the meeting owner', () => {
    expect(scheduledMeetingRole({ hostId: 'u1', moderatorEmails: ['mod@example.com'] }, user)).toBe('host');
  });

  it('returns moderator for a user promoted during the call', () => {
    const meeting = { hostId: 'h', configs: { userGrants: JSON.stringify({ u1: { moderator: true } }) } };
    expect(scheduledMeetingRole(meeting, user)).toBe('moderator');
  });

  it('returns moderator for a user listed in moderatorEmails, ignoring case and spaces', () => {
    expect(scheduledMeetingRole({ hostId: 'h', moderatorEmails: [' mod@example.com '] }, user)).toBe('moderator');
  });

  it('returns null for an invitee who is not a moderator', () => {
    const meeting = {
      hostId: 'h',
      moderatorEmails: ['other@example.com'],
      configs: { userGrants: JSON.stringify({ u1: { notes: true } }) },
    };
    expect(scheduledMeetingRole(meeting, user)).toBeNull();
    expect(scheduledMeetingRole({ hostId: 'h', moderatorEmails: ['mod@example.com'] }, { id: 'u1' })).toBeNull();
    expect(scheduledMeetingRole({ hostId: 'h', moderatorEmails: null, configs: null }, user)).toBeNull();
  });

  it('ignores malformed userGrants', () => {
    expect(scheduledMeetingRole({ hostId: 'h', configs: { userGrants: '{not json' } }, user)).toBeNull();
    expect(scheduledMeetingRole({ hostId: 'h', configs: { userGrants: 'null' } }, user)).toBeNull();
  });
});
