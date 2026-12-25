export const MAX_MEETING_DURATION_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const EARLY_JOIN_WINDOW_MS = 30 * 60 * 1000;

/** Parse an optional date input; returns undefined when invalid. */
export function parseOptionalDate(value: unknown): Date | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : new Date(value.getTime());
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  if (typeof value !== 'string') return undefined;
  const d = new Date(value);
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

/** Reject a scheduled startTime in the past, while allowing unchanged edits or recurring series with upcoming occurrences. */
export function validateFutureStartTime(
  start: Date | null,
  isScheduled: boolean,
  existingStart: Date | null = null,
  nowMs = Date.now(),
  end: Date | null = null,
  recurrence: string | null | undefined = null,
): string | null {
  if (!isScheduled || !start) return null;
  if (existingStart && start.getTime() === existingStart.getTime()) return null;
  const kind = (recurrence || 'NONE').toUpperCase();
  if (kind === 'DAILY' || kind === 'WEEKLY' || kind === 'MONTHLY' || kind === 'YEARLY') {
    // Recurring series have no end date, so validate that an occurrence window resolves cleanly.
    const { occEndMs } = resolveOccurrenceWindow(start, end ?? start, kind, nowMs);
    if (Number.isFinite(occEndMs)) return null;
  }
  if (start.getTime() <= nowMs) return 'Please choose a date and time in the future.';
  return null;
}

function occurrenceAtStepUtc(baseMs: number, kind: string, step: number): number | null {
  if (step <= 0) return baseMs;
  const d = new Date(baseMs);
  if (kind === 'DAILY') {
    d.setUTCDate(d.getUTCDate() + step);
    return d.getTime();
  }
  if (kind === 'WEEKLY') {
    d.setUTCDate(d.getUTCDate() + step * 7);
    return d.getTime();
  }
  const origDay = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (kind === 'YEARLY' ? step * 12 : step));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  if (origDay > lastDay) return null;
  d.setUTCDate(origDay);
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

  const admissionNowMs = nowMs + EARLY_JOIN_WINDOW_MS;
  if (admissionNowMs < baseMs) {
    return { occStartMs: baseMs, occEndMs: baseMs + durationMs };
  }

  let step = 0;
  const b = new Date(baseMs);
  const c = new Date(admissionNowMs);
  if (kind === 'DAILY') step = Math.floor((admissionNowMs - baseMs) / DAY_MS) - 1;
  else if (kind === 'WEEKLY') step = Math.floor((admissionNowMs - baseMs) / (7 * DAY_MS)) - 1;
  else if (kind === 'MONTHLY') step = (c.getUTCFullYear() - b.getUTCFullYear()) * 12 + (c.getUTCMonth() - b.getUTCMonth()) - 2;
  else step = c.getUTCFullYear() - b.getUTCFullYear() - 2;
  step = Math.max(0, step);

  let occStartMs = baseMs;
  while (true) {
    const candidate = occurrenceAtStepUtc(baseMs, kind, step);
    if (candidate !== null) {
      if (candidate > admissionNowMs) break;
      occStartMs = candidate;
    }
    step++;
  }
  return { occStartMs, occEndMs: occStartMs + durationMs };
}

/** Compute the effective room close timestamp in epoch milliseconds, or null when unscheduled and not yet live. */
export function computeRoomEndsAtMs(
  meeting: { isScheduled: boolean; startTime: Date | null; endTime: Date | null; recurrence: string | null; enforceLimit: boolean } | null,
  liveStartedAtMs: number | null,
  nowMs: number,
): number | null {
  if (!meeting?.isScheduled || !meeting.startTime || !meeting.endTime) {
    return liveStartedAtMs === null ? null : liveStartedAtMs + MAX_MEETING_DURATION_MS;
  }
  const { occStartMs, occEndMs } = resolveOccurrenceWindow(meeting.startTime, meeting.endTime, meeting.recurrence, nowMs);
  const scheduleCapMs = occStartMs + MAX_MEETING_DURATION_MS;
  const hardCapMs =
    liveStartedAtMs === null
      ? scheduleCapMs
      : Math.min(liveStartedAtMs + MAX_MEETING_DURATION_MS, scheduleCapMs);
  return meeting.enforceLimit ? Math.min(hardCapMs, occEndMs) : hardCapMs;
}
