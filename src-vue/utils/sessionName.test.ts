import { describe, it, expect } from 'vitest';
import { sessionNameError } from './sessionName';

describe('sessionNameError', () => {
  it('requires a non-empty name', () => {
    expect(sessionNameError('')).toBe('Session name is required');
  });

  it('rejects names containing a slash', () => {
    expect(sessionNameError('team/sync')).toBe("Session name can't contain /");
  });

  it('rejects dot-segment names', () => {
    expect(sessionNameError('.')).toBe("Session name can't be . or ..");
    expect(sessionNameError('..')).toBe("Session name can't be . or ..");
    expect(sessionNameError('...')).toBeNull();
  });

  it('accepts a plain name', () => {
    expect(sessionNameError('my-room')).toBeNull();
  });
});
