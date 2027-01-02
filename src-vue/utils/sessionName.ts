/**
 * Validates a session (room) name typed by the user.
 *
 * Session names become a single `/session/:id` route segment, so a `/`
 * would split the path and land on the 404 page, and `.` / `..` would be
 * normalized away as dot segments.
 *
 * @param name - The trimmed session name.
 * @returns An error message to show the user, or `null` when the name is valid.
 */
export function sessionNameError(name: string): string | null {
  if (name.length === 0) return 'Session name is required';
  if (name.includes('/')) return "Session name can't contain /";
  if (name === '.' || name === '..') return "Session name can't be . or ..";
  return null;
}
