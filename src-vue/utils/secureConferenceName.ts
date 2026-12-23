export function secureConferenceName(
  name: string | undefined,
  prefix: string | undefined = undefined,
  defaultPrefix = 'lms'
): string {
  if (!name) throw new Error('no Conference Name was provided');
  // Jitsi room names must be lowercase, but LoungeMesh room names are case-sensitive.
  // Escape every character outside [a-z0-9-] so distinct rooms never share a call.
  const n = name.replace(/[^a-z0-9-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);
  return prefix ? prefix + n : defaultPrefix + n;
}
