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
} from './chatMessage';

describe('chatMessage', () => {
  it('creates and edits messages', () => {
    const msg = createChatMessage('u1', 'hello', 1, 'm1');
    expect(msg.messageId).toBe('m1');
    expect(applyChatEdit([msg], { messageId: 'missing' }, 'x', 1)).toEqual([msg]);
    const bare = { id: 'u1', text: 'hi', nr: 2, messageId: 'm2' };
    const editedBare = applyChatEdit([bare], { messageId: 'm2' }, 'hi2', 2000);
    expect(editedBare[0].text).toBe('hi2');
    const edited = applyChatEdit([msg], { messageId: 'm1' }, 'hello again', 1000);
    expect(edited[0].text).toBe('hello again');
    expect(edited[0].editedAt).toBe(1000);
    expect(applyChatEdit(edited, { messageId: 'm1' }, 'hello again', 1000)).toBe(edited);
  });

  it('formats edited time and author styling', () => {
    const dtfSpy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function MockDateTimeFormat() {
      return { format: () => '3:00 PM' } as Intl.DateTimeFormat;
    });
    expect(formatEditedAt(0)).toBe('3:00 PM');
    expect(dtfSpy).toHaveBeenCalledWith(undefined, { timeStyle: 'short' });
    expect(chatAuthorHue('abc')).toBeGreaterThanOrEqual(0);
    expect(chatAuthorStyle('abc')).toEqual({ color: expect.stringContaining('hsl') });
    expect(canEditChatMessage(createChatMessage('u1', 'x', 1), 'u1')).toBe(true);
    expect(canEditChatMessage(createChatMessage('u1', 'x', 1), 'u2')).toBe(false);
    expect(canEditChatMessage(createChatMessage('u1', 'x', 1), '')).toBe(false);

    const messages = [createChatMessage('u1', 'x', 1)];
    expect(canApplyChatEdit(messages, messages[0].messageId, 'u1')).toBe(false);
    expect(canApplyChatEdit(messages, messages[0].messageId, 'u1', undefined, 'u1')).toBe(true);
    expect(canApplyChatEdit(messages, messages[0].messageId, 'u1', undefined, 'u2')).toBe(false);
    expect(canApplyChatEdit(messages, messages[0].messageId, 'u1', undefined, '')).toBe(false);
    expect(canApplyChatEdit(messages, messages[0].messageId, '', undefined, 'u1')).toBe(false);
    expect(canApplyChatEdit(messages, messages[0].messageId, 'u2', undefined, 'u2')).toBe(false);
    expect(canApplyChatEdit(messages, 'missing', 'u1', undefined, 'u1')).toBe(false);
    expect(canApplyChatEdit(messages, 'sender-uuid', 'u1', 1, 'u1')).toBe(true);
    expect(canApplyChatEdit(messages, 'sender-uuid', 'u2', 1, 'u2')).toBe(false);

    expect(canDeleteChatMessage(createChatMessage('u1', 'x', 1), 'u1', false)).toBe(true);
    expect(canDeleteChatMessage(createChatMessage('u1', 'x', 1), 'u2', false)).toBe(false);
    expect(canDeleteChatMessage(createChatMessage('u1', 'x', 1), 'u2', true)).toBe(true);
    expect(canDeleteChatMessage(createChatMessage('u1', 'x', 1), '', true)).toBe(false);
  });

  it('handles idx < 0 branch in applyChatEdit', () => {
    const msg = createChatMessage('u1', 'hello', 1, 'm1');
    const messages = [msg];
    // Live messages without explicit messageId get unique ids instead of colliding on m--1-*
    const liveA = createChatMessage('u1', 'a', -1);
    const liveB = createChatMessage('u1', 'b', -1);
    expect(liveA.messageId).not.toBe(liveB.messageId);
    // Repeated nonnegative sequence numbers with distinct text do not collide
    const nrZeroA = createChatMessage('u1', 'first', 0);
    const nrZeroB = createChatMessage('u1', 'second', 0);
    expect(nrZeroA.messageId).not.toBe(nrZeroB.messageId);
    expect(findChatMessage([liveA, liveB], { messageId: '', nr: -1, authorId: 'u1' })).toBeUndefined();
    expect(findChatMessage([createChatMessage('u1', 'x', 2)], { messageId: '', nr: 2, authorId: 'u1' })?.text).toBe('x');

    // Mock messages.indexOf to return -1 to simulate defensive fallback
    Object.defineProperty(messages, 'indexOf', { value: () => -1 });
    expect(applyChatEdit(messages, { messageId: 'm1' }, 'new text', 1000)).toBe(messages);
  });
});
