export const MAX_MEETING_DURATION_MINUTES = 480;
export const MAX_MEETING_DURATION_MS = MAX_MEETING_DURATION_MINUTES * 60 * 1000;
export const WARNING_LEAD_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TIMEOUT_DELAY_MS = 2_000_000_000;

export interface ScheduledOccurrenceWindow {
  occStartMs: number;
  occEndMs: number;
  inProgress: boolean;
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

/** Resolve the active (in-progress) or next occurrence window for a scheduled meeting. */
export function resolveScheduledOccurrence(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  recurrence: string | null | undefined,
  nowMs = Date.now(),
): ScheduledOccurrenceWindow | null {
  const startMs = startTime ? Date.parse(startTime) : Number.NaN;
  if (!Number.isFinite(startMs)) return null;

  let durationMs = MAX_MEETING_DURATION_MS;
  if (endTime) {
    const parsedEndMs = Date.parse(endTime);
    if (!Number.isFinite(parsedEndMs)) return null;
    durationMs = parsedEndMs - startMs;
    if (durationMs <= 0) return null;
  }

  const kind = (recurrence || 'NONE').toUpperCase();
  if (kind !== 'DAILY' && kind !== 'WEEKLY' && kind !== 'MONTHLY' && kind !== 'YEARLY') {
    const occEndMs = startMs + durationMs;
    return {
      occStartMs: startMs,
      occEndMs,
      inProgress: nowMs >= startMs && nowMs < occEndMs,
    };
  }

  const occDurationMs = Math.min(durationMs, MAX_MEETING_DURATION_MS);
  if (nowMs < startMs) {
    return {
      occStartMs: startMs,
      occEndMs: startMs + occDurationMs,
      inProgress: false,
    };
  }

  let step = 0;
  const b = new Date(startMs);
  const c = new Date(nowMs);
  if (kind === 'DAILY') step = Math.floor((nowMs - startMs) / DAY_MS) - 1;
  else if (kind === 'WEEKLY') step = Math.floor((nowMs - startMs) / (7 * DAY_MS)) - 1;
  else if (kind === 'MONTHLY') step = (c.getUTCFullYear() - b.getUTCFullYear()) * 12 + (c.getUTCMonth() - b.getUTCMonth()) - 2;
  else step = c.getUTCFullYear() - b.getUTCFullYear() - 2;
  step = Math.max(0, step);

  let prevOccStartMs = startMs;
  let nextOccStartMs = startMs;
  while (true) {
    const candidate = occurrenceAtStepUtc(startMs, kind, step);
    if (candidate !== null) {
      if (candidate > nowMs) {
        nextOccStartMs = candidate;
        break;
      }
      prevOccStartMs = candidate;
    }
    step++;
  }

  if (nowMs < prevOccStartMs + occDurationMs) {
    return {
      occStartMs: prevOccStartMs,
      occEndMs: prevOccStartMs + occDurationMs,
      inProgress: true,
    };
  }

  return {
    occStartMs: nextOccStartMs,
    occEndMs: nextOccStartMs + occDurationMs,
    inProgress: false,
  };
}

/** Format remaining milliseconds into a concise countdown string. */
export function formatRemainingTime(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`;
}

/** Determine current limit phase and next timer delay in milliseconds. */
export function getMeetingLimitStatus(
  deadlineClientMs: number,
  nowMs = Date.now(),
): { phase: 'ok' | 'warning' | 'ended'; remainingMs: number; nextCheckMs: number } {
  const remainingMs = deadlineClientMs - nowMs;
  if (remainingMs <= 0) return { phase: 'ended', remainingMs: 0, nextCheckMs: 0 };
  if (remainingMs <= WARNING_LEAD_MS) return { phase: 'warning', remainingMs, nextCheckMs: 1000 };
  return {
    phase: 'ok',
    remainingMs,
    nextCheckMs: Math.min(remainingMs - WARNING_LEAD_MS, MAX_TIMEOUT_DELAY_MS),
  };
}
