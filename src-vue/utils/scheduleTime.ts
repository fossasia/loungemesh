/** `YYYY-MM-DD` in local time, not UTC. */
export function localDateInputValue(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Error for a past start; the current minute is allowed. */
export function scheduleStartError(start: Date, now: Date = new Date()): string | null {
  const startOfThisMinute = Math.floor(now.getTime() / 60_000) * 60_000;
  if (start.getTime() < startOfThisMinute) return 'Please choose a date and time in the future.';
  return null;
}
