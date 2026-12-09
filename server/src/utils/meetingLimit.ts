export const MAX_MEETING_DURATION_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse an optional date input; returns undefined when invalid. */
export function parseOptionalDate(value: unknown): Date | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(String(value));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Validate meeting start/end window against the 8-hour maximum cap. */
export function validateMeetingWindow(start: Date | null, end: Date | null, isScheduled: boolean): string | null {
  if (isScheduled && (!start || !end)) return 'Scheduled meetings require startTime and endTime';
  if (Boolean(start) !== Boolean(end)) return 'Both startTime and endTime are required when specifying a meeting window';
  if (!start || !end) return null;
  const spanMs = end.getTime() - start.getTime();
  if (spanMs <= 0) return 'End time must be after start time';
  if (spanMs > MAX_MEETING_DURATION_MS) return 'Meeting duration cannot exceed 8 hours';
  return null;
}

function stepRecurrenceUtc(baseMs: number, kind: string, count: number): number {
  if (count <= 0) return baseMs;
  const d = new Date(baseMs);
  if (kind === 'DAILY') {
    d.setUTCDate(d.getUTCDate() + count);
    return d.getTime();
  }
  if (kind === 'WEEKLY') {
    d.setUTCDate(d.getUTCDate() + count * 7);
    return d.getTime();
  }
  const origDay = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (kind === 'YEARLY' ? count * 12 : count));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(origDay, lastDay));
  return d.getTime();
}

/** Resolve the active or next occurrence [occStartMs, occEndMs] for a scheduled meeting. */
export function resolveOccurrenceWindow(
  startTime: Date,
  endTime: Date,
  recurrence: string | null | undefined,
  nowMs: number,
): { occStartMs: number; occEndMs: number } {
  const baseMs = startTime.getTime();
  const durationMs = Math.min(Math.max(endTime.getTime() - baseMs, 0), MAX_MEETING_DURATION_MS);
  const kind = (recurrence || 'NONE').toUpperCase();
  if (kind !== 'DAILY' && kind !== 'WEEKLY' && kind !== 'MONTHLY' && kind !== 'YEARLY') {
    return { occStartMs: baseMs, occEndMs: baseMs + durationMs };
  }

  const cutoffMs = nowMs - MAX_MEETING_DURATION_MS;
  let step = 0;
  if (cutoffMs > baseMs) {
    const b = new Date(baseMs);
    const c = new Date(cutoffMs);
    if (kind === 'DAILY') step = Math.floor((cutoffMs - baseMs) / DAY_MS) - 1;
    else if (kind === 'WEEKLY') step = Math.floor((cutoffMs - baseMs) / (7 * DAY_MS)) - 1;
    else if (kind === 'MONTHLY') step = (c.getUTCFullYear() - b.getUTCFullYear()) * 12 + (c.getUTCMonth() - b.getUTCMonth()) - 1;
    else step = c.getUTCFullYear() - b.getUTCFullYear() - 1;
    step = Math.max(0, step);
  }

  let occStartMs = stepRecurrenceUtc(baseMs, kind, step);
  while (occStartMs + MAX_MEETING_DURATION_MS <= nowMs) {
    occStartMs = stepRecurrenceUtc(baseMs, kind, ++step);
  }
  return { occStartMs, occEndMs: occStartMs + durationMs };
}

/** Compute the effective room close timestamp in epoch milliseconds. */
export function computeRoomEndsAtMs(
  meeting: { isScheduled: boolean; startTime: Date | null; endTime: Date | null; recurrence: string | null; enforceLimit: boolean } | null,
  liveStartedAtMs: number,
  nowMs: number,
): number {
  const liveCapMs = liveStartedAtMs + MAX_MEETING_DURATION_MS;
  if (!meeting?.isScheduled || !meeting.startTime || !meeting.endTime) return liveCapMs;
  const { occStartMs, occEndMs } = resolveOccurrenceWindow(meeting.startTime, meeting.endTime, meeting.recurrence, nowMs);
  const hardCapMs = Math.min(liveCapMs, occStartMs + MAX_MEETING_DURATION_MS);
  return meeting.enforceLimit ? Math.min(hardCapMs, occEndMs) : hardCapMs;
}
