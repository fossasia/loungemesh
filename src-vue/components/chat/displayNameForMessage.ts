export type ChatUserRecord = { user?: { _displayName?: string }; userKey?: string };

export type DisplayNameOptions = {
  userKey?: string;
  localUserKey?: string;
  senderName?: string;
};

/** Resolve the label shown above a chat message for a participant id. */
export function displayNameForMessage(
  id: string,
  localId: string,
  users: Record<string, ChatUserRecord | undefined>,
  options?: DisplayNameOptions,
): string {
  if (id && localId && id === localId) {
    return 'You';
  }
  if (options?.userKey && options?.localUserKey && options.userKey === options.localUserKey) {
    return 'You';
  }
  const name = users[id]?.user?._displayName?.trim();
  if (name) return name;
  if (options?.userKey) {
    for (const user of Object.values(users)) {
      if (user?.userKey === options.userKey) {
        const matched = user.user?._displayName?.trim();
        if (matched) return matched;
      }
    }
  }
  return options?.senderName?.trim() || 'Guest';
}
