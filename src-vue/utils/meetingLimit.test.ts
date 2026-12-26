import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  MAX_MEETING_DURATION_MS,
  formatRemainingTime,
  getMeetingLimitStatus,
  resolveScheduledOccurrence,
} from './meetingLimit';

describe('meetingLimit', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats remaining time as minutes+seconds or seconds', () => {
    expect(formatRemainingTime(125_000)).toBe('2m 05s');
    expect(formatRemainingTime(9_200)).toBe('10s');
    expect(formatRemainingTime(-500)).toBe('0s');
  });

  it('computes meeting limit status phases', () => {
    expect(getMeetingLimitStatus(1000, 1000)).toEqual({ phase: 'ended', remainingMs: 0, nextCheckMs: 0 });
    expect(getMeetingLimitStatus(60_000, 10_000)).toEqual({ phase: 'warning', remainingMs: 50_000, nextCheckMs: 1000 });
    expect(getMeetingLimitStatus(3_600_000, 0)).toEqual({
      phase: 'ok',
      remainingMs: 3_600_000,
      nextCheckMs: 2_700_000,
    });
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    expect(getMeetingLimitStatus(10_000)).toEqual({ phase: 'ended', remainingMs: 0, nextCheckMs: 0 });
  });

  it('returns null for missing or invalid startTime / endTime windows', () => {
    expect(resolveScheduledOccurrence(null, null, 'NONE', 0)).toBeNull();
    expect(resolveScheduledOccurrence('not-a-date', null, 'NONE', 0)).toBeNull();
    expect(resolveScheduledOccurrence('2026-12-23T10:00:00.000Z', 'bad-end', 'NONE', 0)).toBeNull();
    expect(
      resolveScheduledOccurrence(
        '2026-12-23T10:00:00.000Z',
        '2026-12-23T10:00:00.000Z',
        'NONE',
        Date.parse('2026-12-23T10:00:00.000Z'),
      ),
    ).toBeNull();
  });

  it('resolves single scheduled meetings including null endTime fallback and default nowMs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T10:30:00.000Z'));

    const activeDefaultNow = resolveScheduledOccurrence(
      '2026-12-23T10:00:00.000Z',
      '2026-12-23T11:00:00.000Z',
      null,
    );
    expect(activeDefaultNow?.inProgress).toBe(true);

    const legacyNullEnd = resolveScheduledOccurrence(
      '2026-12-23T09:00:00.000Z',
      null,
      'NONE',
      Date.parse('2026-12-23T16:59:59.000Z'),
    );
    expect(legacyNullEnd).toEqual({
      occStartMs: Date.parse('2026-12-23T09:00:00.000Z'),
      occEndMs: Date.parse('2026-12-23T09:00:00.000Z') + MAX_MEETING_DURATION_MS,
      inProgress: true,
    });

    const ended = resolveScheduledOccurrence(
      '2026-12-23T09:00:00.000Z',
      '2026-12-23T10:00:00.000Z',
      'NONE',
      Date.parse('2026-12-23T10:00:00.000Z'),
    );
    expect(ended?.inProgress).toBe(false);
  });

  it('resolves DAILY, WEEKLY, MONTHLY, and YEARLY recurring occurrences', () => {
    // Future recurring meeting before first occurrence
    const beforeFirst = resolveScheduledOccurrence(
      '2026-12-25T10:00:00.000Z',
      '2026-12-25T11:00:00.000Z',
      'DAILY',
      Date.parse('2026-12-23T10:00:00.000Z'),
    );
    expect(beforeFirst).toEqual({
      occStartMs: Date.parse('2026-12-25T10:00:00.000Z'),
      occEndMs: Date.parse('2026-12-25T11:00:00.000Z'),
      inProgress: false,
    });

    // WEEKLY occurrence in progress two weeks later
    const weeklyActive = resolveScheduledOccurrence(
      '2026-12-01T10:00:00.000Z',
      '2026-12-01T11:00:00.000Z',
      'WEEKLY',
      Date.parse('2026-12-15T10:45:00.000Z'),
    );
    expect(weeklyActive).toEqual({
      occStartMs: Date.parse('2026-12-15T10:00:00.000Z'),
      occEndMs: Date.parse('2026-12-15T11:00:00.000Z'),
      inProgress: true,
    });

    // YEARLY occurrence in progress two years later
    const yearlyActive = resolveScheduledOccurrence(
      '2024-06-15T10:00:00.000Z',
      '2024-06-15T11:00:00.000Z',
      'YEARLY',
      Date.parse('2026-06-15T10:15:00.000Z'),
    );
    expect(yearlyActive).toEqual({
      occStartMs: Date.parse('2026-06-15T10:00:00.000Z'),
      occEndMs: Date.parse('2026-06-15T11:00:00.000Z'),
      inProgress: true,
    });

    // MONTHLY on 31st skips February
    const monthlySkippedFeb = resolveScheduledOccurrence(
      '2026-01-31T10:00:00.000Z',
      '2026-01-31T11:00:00.000Z',
      'MONTHLY',
      Date.parse('2026-02-28T10:30:00.000Z'),
    );
    expect(monthlySkippedFeb).toEqual({
      occStartMs: Date.parse('2026-03-31T10:00:00.000Z'),
      occEndMs: Date.parse('2026-03-31T11:00:00.000Z'),
      inProgress: false,
    });
  });

  it('matches supported recurrence frequencies case-insensitively and treats unsupported values as single occurrences', () => {
    const lowercaseDaily = resolveScheduledOccurrence(
      '2026-12-20T10:00:00.000Z',
      '2026-12-20T10:30:00.000Z',
      'daily',
      Date.parse('2026-12-23T10:15:00.000Z'),
    );
    expect(lowercaseDaily).toEqual({
      occStartMs: Date.parse('2026-12-23T10:00:00.000Z'),
      occEndMs: Date.parse('2026-12-23T10:30:00.000Z'),
      inProgress: true,
    });

    const unsupported = resolveScheduledOccurrence(
      '2026-12-20T10:00:00.000Z',
      '2026-12-20T10:30:00.000Z',
      'CUSTOM',
      Date.parse('2026-12-23T10:15:00.000Z'),
    );
    expect(unsupported).toEqual({
      occStartMs: Date.parse('2026-12-20T10:00:00.000Z'),
      occEndMs: Date.parse('2026-12-20T10:30:00.000Z'),
      inProgress: false,
    });
  });
});
