import { describe, it, expect, afterEach } from 'vitest';
import {
  localDateInputValue,
  localTimeZoneName,
  parseLocalDateTime,
  scheduleStartError,
} from './scheduleTime';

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

describe('parseLocalDateTime', () => {
  it('reads the values in the local time zone', () => {
    process.env.TZ = 'Asia/Karachi';
    expect(parseLocalDateTime('2026-12-18', '12:00')?.toISOString()).toBe('2026-12-18T07:00:00.000Z');
  });

  it('rejects malformed values', () => {
    expect(parseLocalDateTime('', '12:00')).toBeNull();
    expect(parseLocalDateTime('2026-12-18', '')).toBeNull();
    expect(parseLocalDateTime('18/12/2026', '12:00')).toBeNull();
  });

  it('rejects days that do not exist', () => {
    expect(parseLocalDateTime('2026-02-30', '12:00')).toBeNull();
  });

  it('rejects a time skipped by a daylight saving change', () => {
    process.env.TZ = 'America/New_York';
    // Clocks jump from 02:00 to 03:00 on 8 March 2026.
    expect(parseLocalDateTime('2026-03-08', '02:30')).toBeNull();
    expect(parseLocalDateTime('2026-03-08', '03:30')).not.toBeNull();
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

  it('explains a missing or skipped time', () => {
    expect(scheduleStartError(null, now)).toBe(
      "This date and time doesn't exist in your time zone. Please choose another time.",
    );
  });

  it('defaults to the current time', () => {
    expect(scheduleStartError(new Date(Date.now() + 60_000))).toBeNull();
  });
});

describe('localTimeZoneName', () => {
  it('returns the browser time zone', () => {
    process.env.TZ = 'Asia/Karachi';
    expect(localTimeZoneName()).toBe('Asia/Karachi');
  });
});
