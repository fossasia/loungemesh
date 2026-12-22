import { describe, expect, it } from 'vitest';
import { secureConferenceName } from './secureConferenceName';

describe('secureConferenceName', () => {
  it('keeps lowercase names and prefixes them', () => {
    expect(secureConferenceName('meet-abc123', 'cms')).toBe('cmsmeet-abc123');
  });

  it('uses default prefix when none provided', () => {
    expect(secureConferenceName('hallway')).toBe('lmshallway');
  });

  it('escapes capitals and symbols into a lowercase name', () => {
    const name = secureConferenceName('My-Room!');
    expect(name).toBe('lms_4d_y-_52_oom_21_');
    expect(name).toBe(name.toLowerCase());
  });

  it('gives distinct room names distinct conferences', () => {
    const names = ['meet-abc', 'MEET-ABC', 'team_a', 'team.a', 'teama', 'team_5f_a'];
    expect(new Set(names.map((n) => secureConferenceName(n))).size).toBe(names.length);
  });

  it('throws when name is missing', () => {
    expect(() => secureConferenceName(undefined)).toThrow('no Conference Name');
  });
});
