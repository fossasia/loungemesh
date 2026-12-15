import { describe, expect, it } from 'vitest';
import { displayNameForMessage } from './displayNameForMessage';

describe('displayNameForMessage', () => {
  const users = {
    bob: { user: { _displayName: 'Bob' }, userKey: 'uk_bob' },
    bobNew: { user: { _displayName: 'Bob Renamed' }, userKey: 'uk_bob_rejoined' },
    blank: { user: { _displayName: '   ' }, userKey: 'uk_blank' },
  };

  it('labels the local participant as You', () => {
    expect(displayNameForMessage('me', 'me', users)).toBe('You');
  });

  it('labels pre-refresh messages from the same session userKey as You', () => {
    expect(
      displayNameForMessage('old-me', 'new-me', users, {
        userKey: 'uk_me',
        localUserKey: 'uk_me',
        senderName: 'Alice',
      }),
    ).toBe('You');
  });

  it('uses remote display names when available or matched by userKey', () => {
    expect(displayNameForMessage('bob', 'me', users)).toBe('Bob');
    expect(
      displayNameForMessage('bob-old', 'me', users, {
        userKey: 'uk_bob_rejoined',
        localUserKey: 'uk_me',
        senderName: 'Bob Old',
      }),
    ).toBe('Bob Renamed');
  });

  it('falls back to wire senderName before Guest for departed or unknown participants', () => {
    expect(
      displayNameForMessage('carol-old', 'me', users, {
        userKey: 'uk_carol',
        localUserKey: 'uk_me',
        senderName: 'Carol',
      }),
    ).toBe('Carol');
    expect(
      displayNameForMessage('blank-old', 'me', users, {
        userKey: 'uk_blank',
        localUserKey: 'uk_me',
        senderName: 'Blank Fallback',
      }),
    ).toBe('Blank Fallback');
    expect(displayNameForMessage('ghost', 'me', users)).toBe('Guest');
    expect(displayNameForMessage('blank', 'me', users)).toBe('Guest');
    expect(displayNameForMessage('', 'me', users)).toBe('Guest');
    expect(displayNameForMessage('bob', '', users)).toBe('Bob');
  });
});
