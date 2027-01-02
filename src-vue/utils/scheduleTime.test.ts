import { describe, it, expect, afterEach } from 'vitest';
import { localDateInputValue, scheduleStartError } from './scheduleTime';

const originalTz = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalTz;
});

describe('localDateInputValue', () => {
  it('uses the local calendar day, not the UTC day', () => {
    process.env.TZ = 'Asia/Karachi';
    // 20:30 UTC on the 17th is already the 18th in Karachi (UTC+5).
    expect(localDateInputValue(new Date('2026-12-17T20:30:00Z'))).toBe('2026-12-18');
  });

  it('zero-pads month and day', () => {
    expect(localDateInputValue(new Date(2027, 0, 5))).toBe('2027-01-05');
  });
});

describe('scheduleStartError', () => {
  const now = new Date('2026-12-18T10:15:42Z');

  it('rejects a start in the past', () => {
    expect(scheduleStartError(new Date('2026-12-18T10:14:00Z'), now)).toBe(
      'Please choose a date and time in the future.',
    );
  });

  it('allows the current minute and any later time', () => {
    expect(scheduleStartError(new Date('2026-12-18T10:15:00Z'), now)).toBeNull();
    expect(scheduleStartError(new Date('2026-12-19T09:00:00Z'), now)).toBeNull();
  });

  it('defaults to the current time', () => {
    expect(scheduleStartError(new Date(Date.now() + 60_000))).toBeNull();
  });
});
