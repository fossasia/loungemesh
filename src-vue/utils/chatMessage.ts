import type { ChatMessage } from '@/stores/conferenceStore';

/** Stable hue for a participant id (chat author color). */
export function chatAuthorHue(userId: string): number {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 360;
}

export function chatAuthorStyle(userId: string): { color: string } {
  return { color: `hsl(${chatAuthorHue(userId)}, 55%, 38%)` };
}

/** Format edited timestamp in the viewer's local timezone. */
export function formatEditedAt(editedAt: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(editedAt));
}

export function isOwnChatMessage(
  message: Pick<ChatMessage, 'id' | 'userKey'>,
  localUserId: string,
  localUserKey = '',
): boolean {
  if (localUserId && message.id === localUserId) return true;
  return Boolean(localUserKey && message.userKey && message.userKey === localUserKey);
}

export function canEditChatMessage(
  message: ChatMessage,
  localUserId: string,
  localUserKey = '',
): boolean {
  return !!localUserId && isOwnChatMessage(message, localUserId, localUserKey);
}

export function canDeleteChatMessage(
  message: ChatMessage,
  localUserId: string,
  canModerate: boolean,
  localUserKey = '',
): boolean {
  if (!localUserId) return false;
  if (canModerate) return true;
  return isOwnChatMessage(message, localUserId, localUserKey);
}

export type ChatMessageRef = {
  messageId: string;
  nr?: number;
  authorId?: string;
  authorUserKey?: string;
};

export function findChatMessage(
  messages: ChatMessage[],
  ref: ChatMessageRef,
): ChatMessage | undefined {
  const byId = messages.find((m) => m.messageId === ref.messageId);
  if (byId) return byId;
  if (ref.nr == null || (!ref.authorId && !ref.authorUserKey)) return undefined;
  return messages.find(
    (m) =>
      m.nr === ref.nr &&
      (m.id === ref.authorId ||
        Boolean(ref.authorUserKey && m.userKey && m.userKey === ref.authorUserKey)),
  );
}

export function canApplyChatEdit(
  messages: ChatMessage[],
  messageId: string,
  editorId: string,
  nr?: number,
  editorUserKey?: string,
): boolean {
  const message = findChatMessage(messages, {
    messageId,
    nr,
    authorId: editorId,
    authorUserKey: editorUserKey,
  });
  return !!message && isOwnChatMessage(message, editorId, editorUserKey);
}

export function applyChatEdit(
  messages: ChatMessage[],
  ref: ChatMessageRef,
  text: string,
  editedAt: number,
): ChatMessage[] {
  const current = findChatMessage(messages, ref);
  if (!current) return messages;
  const idx = messages.indexOf(current);
  if (idx < 0) return messages;
  if (current.text === text) return messages;
  const history = [...(current.history ?? []), current.text];
  const next = [...messages];
  next[idx] = { ...current, text, editedAt, history };
  return next;
}

export function createChatMessage(
  senderId: string,
  text: string,
  nr: number,
  messageId?: string,
  meta?: { userKey?: string; senderName?: string },
): ChatMessage {
  return {
    id: senderId,
    text,
    nr,
    messageId: messageId ?? `m-${nr}-${senderId}`,
    history: [],
    ...(meta?.userKey ? { userKey: meta.userKey } : {}),
    ...(meta?.senderName ? { senderName: meta.senderName } : {}),
  };
}
