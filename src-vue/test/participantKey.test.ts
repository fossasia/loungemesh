import { afterEach, describe, expect, it, vi } from 'vitest';
import { openParticipantKey, sealParticipantKey } from '../../server/src/integration/participantKey.js';

describe('participant key', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('opens only for the room and call ID it was issued for', () => {
    const key = sealParticipantKey('account-1', 'demo', 'aaaa1111');
    expect(openParticipantKey(key, 'demo', 'aaaa1111')).toBe('account-1');
    expect(openParticipantKey(key, 'demo', 'bbbb2222')).toBeNull();
    expect(openParticipantKey(key, 'other', 'aaaa1111')).toBeNull();
  });

  it('hides the account and rejects altered or malformed keys', () => {
    const key = sealParticipantKey('account-1', 'demo', 'aaaa1111');
    expect(Buffer.from(key, 'base64url').toString('latin1')).not.toContain('account-1');
    const altered = Buffer.from(key, 'base64url');
    altered[altered.length - 1] ^= 1;
    for (const bad of [altered.toString('base64url'), key.slice(0, 20), '', undefined, 42]) {
      expect(openParticipantKey(bad, 'demo', 'aaaa1111')).toBeNull();
    }
  });

  it('needs its own secret in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', '');
    expect(() => sealParticipantKey('account-1', 'demo', 'aaaa1111')).toThrow('JWT_SECRET');
  });
});
