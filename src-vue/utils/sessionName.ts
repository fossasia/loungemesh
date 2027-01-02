/**
 * Validates a session (room) name typed by the user.
 *
 * Session names become a single `/session/:id` route segment, so a `/`
 * would split the path and land on the 404 page.
 *
 * @param name - The trimmed session name.
 * @returns An error message to show the user, or `null` when the name is valid.
 */
export function sessionNameError(name: string): string | null {
  if (name.length === 0) return 'Session name is required';
  if (name.includes('/')) return "Session name can't contain /";
  return null;
}
