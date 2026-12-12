import { describe, expect, it, vi } from 'vitest';
import {
  applyChatEdit,
  canApplyChatEdit,
  canDeleteChatMessage,
  canEditChatMessage,
  chatAuthorHue,
  chatAuthorStyle,
  createChatMessage,
  findChatMessage,
  formatEditedAt,
  isOwnChatMessage,
} from './chatMessage';

describe('chatMessage', () => {
  it('creates and edits messages with history', () => {
    const msg = createChatMessage('u1', 'hello', 1, 'm1');
    expect(msg.messageId).toBe('m1');
    expect(applyChatEdit([msg], { messageId: 'missing' }, 'x', 1)).toEqual([msg]);
    const bare = { id: 'u1', text: 'hi', nr: 2, messageId: 'm2' };
    const editedBare = applyChatEdit([bare], { messageId: 'm2' }, 'hi2', 2000);
    expect(editedBare[0].history).toEqual(['hi']);
    const edited = applyChatEdit([msg], { messageId: 'm1' }, 'hello again', 1000);
    expect(edited[0].text).toBe('hello again');
    expect(edited[0].history).toEqual(['hello']);
    expect(applyChatEdit(edited, { messageId: 'm1' }, 'hello again', 1000)).toBe(edited);
  });

  it('formats edited time and author styling', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function MockDateTimeFormat() {
      return { format: () => 'Jan 1, 2025, 3:00 PM' } as Intl.DateTimeFormat;
    });
    expect(formatEditedAt(0)).toBe('Jan 1, 2025, 3:00 PM');
    expect(chatAuthorHue('abc')).toBeGreaterThanOrEqual(0);
    expect(chatAuthorStyle('abc')).toEqual({ color: expect.stringContaining('hsl') });
    expect(canEditChatMessage(createChatMessage('u1', 'x', 1), 'u1')).toBe(true);
    expect(canEditChatMessage(createChatMessage('u1', 'x', 1), 'u2')).toBe(false);
    expect(canEditChatMessage(createChatMessage('u1', 'x', 1), '')).toBe(false);

    const messages = [createChatMessage('u1', 'x', 1)];
    expect(canApplyChatEdit(messages, messages[0].messageId, 'u1')).toBe(true);
    expect(canApplyChatEdit(messages, messages[0].messageId, 'u2')).toBe(false);
    expect(canApplyChatEdit(messages, 'missing', 'u1')).toBe(false);
    expect(canApplyChatEdit(messages, 'sender-uuid', 'u1', 1)).toBe(true);
    expect(canApplyChatEdit(messages, 'sender-uuid', 'u2', 1)).toBe(false);

    expect(canDeleteChatMessage(createChatMessage('u1', 'x', 1), 'u1', false)).toBe(true);
    expect(canDeleteChatMessage(createChatMessage('u1', 'x', 1), 'u2', false)).toBe(false);
    expect(canDeleteChatMessage(createChatMessage('u1', 'x', 1), 'u2', true)).toBe(true);
    expect(canDeleteChatMessage(createChatMessage('u1', 'x', 1), '', true)).toBe(false);

    // Post-refresh ownership via persistent userKey
    const preRefreshMsg = createChatMessage('old-id', 'before refresh', 5, 'm-pre', {
      userKey: 'uk_alice',
      senderName: 'Alice',
    });
    expect(preRefreshMsg.userKey).toBe('uk_alice');
    expect(preRefreshMsg.senderName).toBe('Alice');
    expect(isOwnChatMessage(preRefreshMsg, 'new-id', 'uk_alice')).toBe(true);
    expect(isOwnChatMessage(preRefreshMsg, 'new-id', 'uk_other')).toBe(false);
    expect(canEditChatMessage(preRefreshMsg, 'new-id', 'uk_alice')).toBe(true);
    expect(canEditChatMessage(preRefreshMsg, 'new-id', 'uk_other')).toBe(false);
    expect(canEditChatMessage(preRefreshMsg, '', 'uk_alice')).toBe(false);
    expect(canDeleteChatMessage(preRefreshMsg, 'new-id', false, 'uk_alice')).toBe(true);
    expect(canDeleteChatMessage(preRefreshMsg, 'new-id', false, 'uk_other')).toBe(false);
    expect(canApplyChatEdit([preRefreshMsg], 'sender-uuid', 'new-id', 5, 'uk_alice')).toBe(true);
    expect(canApplyChatEdit([preRefreshMsg], 'sender-uuid', 'new-id', 5, 'uk_other')).toBe(false);
    expect(findChatMessage([preRefreshMsg], { messageId: 'missing', nr: 5 })).toBeUndefined();
  });

  it('handles idx < 0 branch in applyChatEdit', () => {
    const msg = createChatMessage('u1', 'hello', 1, 'm1');
    const messages = [msg];
    // Mock messages.indexOf to return -1 to simulate defensive fallback
    Object.defineProperty(messages, 'indexOf', { value: () => -1 });
    expect(applyChatEdit(messages, { messageId: 'm1' }, 'new text', 1000)).toBe(messages);
  });
});
