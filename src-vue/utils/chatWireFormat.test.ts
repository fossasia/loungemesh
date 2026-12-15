import { describe, expect, it } from 'vitest';
import { decodeChatWireText, encodeChatWireText } from './chatWireFormat';

describe('chatWireFormat', () => {
  it('round-trips message ids without changing display text', () => {
    const wire = encodeChatWireText('uuid-1', 'hello world');
    expect(decodeChatWireText(wire)).toEqual({ messageId: 'uuid-1', text: 'hello world' });
  });

  it('round-trips author metadata and handles special characters', () => {
    const wire = encodeChatWireText('uuid-2', 'hi\nthere', {
      userKey: 'uk_alice',
      senderName: 'Alice\u2063B',
    });
    expect(decodeChatWireText(wire)).toEqual({
      messageId: 'uuid-2',
      userKey: 'uk_alice',
      senderName: 'Alice\u2063B',
      text: 'hi\nthere',
    });

    const onlyKey = encodeChatWireText('uuid-3', 'ping', { userKey: 'uk_bob', senderName: '   ' });
    expect(decodeChatWireText(onlyKey)).toEqual({
      messageId: 'uuid-3',
      userKey: 'uk_bob',
      text: 'ping',
    });

    const onlyName = encodeChatWireText('uuid-4', 'pong', { senderName: 'Carol' });
    expect(decodeChatWireText(onlyName)).toEqual({
      messageId: 'uuid-4',
      senderName: 'Carol',
      text: 'pong',
    });
  });

  it('falls back safely on malformed or incomplete json headers', () => {
    expect(decodeChatWireText('\u2063lm:{not-json}\u2063body')).toEqual({
      messageId: '{not-json}',
      text: 'body',
    });
    expect(decodeChatWireText('\u2063lm:{"uk":"uk_1"}\u2063body')).toEqual({
      messageId: '{"uk":"uk_1"}',
      text: 'body',
    });
    expect(decodeChatWireText('\u2063lm:{"id":"m1","uk":123,"n":456}\u2063body')).toEqual({
      messageId: 'm1',
      text: 'body',
    });
  });

  it('passes through plain text without metadata', () => {
    expect(decodeChatWireText('legacy message')).toEqual({ text: 'legacy message' });
  });
});
