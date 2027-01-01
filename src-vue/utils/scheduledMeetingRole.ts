export type ScheduledMeetingRole = 'host' | 'moderator' | null;

interface MeetingRoleInput {
  hostId: string;
  moderatorEmails?: string[] | null;
  configs?: { userGrants?: string | null } | null;
}

interface MeetingRoleUser {
  id: string;
  email?: string | null;
}

function hasModeratorGrant(userGrants: string | null | undefined, userId: string): boolean {
  if (!userGrants) return false;
  try {
    return !!JSON.parse(userGrants)?.[userId]?.moderator;
  } catch {
    return false;
  }
}

/**
 * Role of the signed-in user on a scheduled meeting card, matching the server:
 * the host, a moderator promoted during the call (userGrants), or one listed
 * in moderatorEmails when the meeting was scheduled.
 */
export function scheduledMeetingRole(
  meeting: MeetingRoleInput,
  user: MeetingRoleUser | null | undefined,
): ScheduledMeetingRole {
  if (!user?.id) return null;
  if (meeting.hostId === user.id) return 'host';
  if (hasModeratorGrant(meeting.configs?.userGrants, user.id)) return 'moderator';
  const email = user.email?.trim().toLowerCase();
  if (email && meeting.moderatorEmails?.some((item) => item.trim().toLowerCase() === email)) {
    return 'moderator';
  }
  return null;
}
