/** Invisible separator used to prefix chat wire payloads without showing in UI. */
const WIRE_SEP = '\u2063';

const WIRE_PREFIX = new RegExp(`^${WIRE_SEP}lm:([^${WIRE_SEP}]+)${WIRE_SEP}(.*)$`, 's');

export type ChatWireMeta = {
  userKey?: string;
  senderName?: string;
};

export type DecodedChatWire = {
  messageId?: string;
  userKey?: string;
  senderName?: string;
  text: string;
};

/** Embed a stable message id and optional author metadata in the XMPP chat body. */
export function encodeChatWireText(messageId: string, text: string, meta?: ChatWireMeta): string {
  const userKey = meta?.userKey?.trim() || '';
  const senderName = meta?.senderName?.trim() || '';
  if (!userKey && !senderName) {
    return `${WIRE_SEP}lm:${messageId}${WIRE_SEP}${text}`;
  }
  const payload = JSON.stringify({
    id: messageId,
    ...(userKey ? { uk: userKey } : {}),
    ...(senderName ? { n: senderName } : {}),
  }).replaceAll(WIRE_SEP, '\\u2063');
  return `${WIRE_SEP}lm:${payload}${WIRE_SEP}${text}`;
}

/** Strip wire metadata from an incoming chat body. */
export function decodeChatWireText(wire: string): DecodedChatWire {
  const match = wire.match(WIRE_PREFIX);
  if (!match) return { text: wire };
  const rawHeader = match[1];
  const text = match[2];
  if (rawHeader.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawHeader) as { id?: unknown; uk?: unknown; n?: unknown };
      if (typeof parsed.id === 'string' && parsed.id) {
        const userKey = typeof parsed.uk === 'string' ? parsed.uk.trim() : '';
        const senderName = typeof parsed.n === 'string' ? parsed.n.trim() : '';
        return {
          messageId: parsed.id,
          ...(userKey ? { userKey } : {}),
          ...(senderName ? { senderName } : {}),
          text,
        };
      }
    } catch {
      /* fall through to legacy header */
    }
  }
  return { messageId: rawHeader, text };
}
