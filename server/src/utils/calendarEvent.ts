/**
 * Identifies a meeting in calendar files. Calendar apps match events by UID, so it must stay the same in
 * every email and feed response. The sequence grows with each edit, which marks the newer version.
 */
export function calendarEventIdentity(meeting: { id: string; createdAt: Date; updatedAt: Date }): {
  uid: string;
  sequence: number;
} {
  const editedAfterMs = meeting.updatedAt.getTime() - meeting.createdAt.getTime();
  return {
    uid: `${meeting.id}@loungemesh`,
    sequence: Math.max(0, Math.floor(editedAfterMs / 1000)),
  };
}
