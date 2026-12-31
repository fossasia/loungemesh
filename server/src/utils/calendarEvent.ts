const MAX_SEQUENCE = 2 ** 31 - 1;

/**
 * Identifies a meeting in calendar files. Calendar apps match events by UID, so it must stay the same in
 * every email and feed response. The sequence grows with each edit, which marks the newer version. It counts
 * tenths of a second, so quick edits differ and the value stays within the 32-bit limit for over six years.
 */
export function calendarEventIdentity(meeting: { id: string; createdAt: Date; updatedAt: Date }): {
  uid: string;
  sequence: number;
} {
  const editedAfterMs = meeting.updatedAt.getTime() - meeting.createdAt.getTime();
  return {
    uid: `${meeting.id}@loungemesh`,
    sequence: Math.min(MAX_SEQUENCE, Math.max(0, Math.floor(editedAfterMs / 100))),
  };
}
