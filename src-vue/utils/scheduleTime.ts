/** `YYYY-MM-DD` in local time, not UTC. */
export function localDateInputValue(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Local Date from input values, or `null` if invalid or skipped by daylight saving. */
export function parseLocalDateTime(date: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const [year, month, day, hours, minutes] = [d[1], d[2], d[3], t[1], t[2]].map(Number);
  const result = new Date(year, month - 1, day, hours, minutes);
  if (
    result.getFullYear() !== year ||
    result.getMonth() !== month - 1 ||
    result.getDate() !== day ||
    result.getHours() !== hours ||
    result.getMinutes() !== minutes
  ) {
    return null;
  }
  return result;
}

/** Error for a past or invalid start; the current minute is allowed. */
export function scheduleStartError(start: Date | null, now: Date = new Date()): string | null {
  if (!start) return "This date and time doesn't exist in your time zone. Please choose another time.";
  const startOfThisMinute = Math.floor(now.getTime() / 60_000) * 60_000;
  if (start.getTime() < startOfThisMinute) return 'Please choose a date and time in the future.';
  return null;
}

/** Browser time zone, e.g. "Asia/Karachi". */
export function localTimeZoneName(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
