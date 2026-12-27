export const MAX_MEETING_DURATION_MINUTES = 480;
export const WARNING_LEAD_MS = 15 * 60 * 1000;
const MAX_TIMEOUT_DELAY_MS = 2_000_000_000;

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
