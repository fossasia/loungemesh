import * as Y from 'yjs';

const NOTES_CHUNK_SIZE = 8000;

export function notesDocumentHasContent(ydoc: Y.Doc): boolean {
  return ydoc.getXmlFragment('default').length > 0;
}

/** Replace the shared notes document with plain paragraphs from markdown. */
export function seedNotesDocument(ydoc: Y.Doc, markdown: string): void {
  const fragment = ydoc.getXmlFragment('default');
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const paragraphs = lines.map((line) => {
    const paragraph = new Y.XmlElement('paragraph');
    if (line) {
      const text = new Y.XmlText();
      text.insert(0, line);
      paragraph.insert(0, [text]);
    }
    return paragraph;
  });
  ydoc.transact(() => {
    if (fragment.length) fragment.delete(0, fragment.length);
    fragment.insert(0, paragraphs);
  }, 'remote');
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

let yjsTransferSeq = 0;

function nextYjsTransferId(): string {
  yjsTransferSeq += 1;
  return `${Date.now().toString(36)}-${yjsTransferSeq}`;
}

function sendYjsBase64Chunks(
  engine: { sendCommand: (name: string, value: string) => void },
  base64: string,
): void {
  const transferId = nextYjsTransferId();
  const total = Math.max(1, Math.ceil(base64.length / NOTES_CHUNK_SIZE));
  engine.sendCommand('notes', JSON.stringify({ action: 'yjs_begin', total, transferId }));
  for (let index = 0, offset = 0; index < total; index += 1, offset += NOTES_CHUNK_SIZE) {
    engine.sendCommand('notes', JSON.stringify({
      action: 'yjs_chunk',
      index,
      data: base64.slice(offset, offset + NOTES_CHUNK_SIZE),
      transferId,
    }));
  }
}

export function broadcastYjsState(
  engine: { sendCommand: (name: string, value: string) => void },
  ydoc: Y.Doc,
): void {
  const state = Y.encodeStateAsUpdate(ydoc);
  sendYjsBase64Chunks(engine, uint8ArrayToBase64(state));
}

export function broadcastYjsUpdate(
  engine: { sendCommand: (name: string, value: string) => void },
  update: Uint8Array,
): void {
  const base64 = uint8ArrayToBase64(update);
  if (base64.length > NOTES_CHUNK_SIZE) {
    sendYjsBase64Chunks(engine, base64);
    return;
  }
  engine.sendCommand('notes', JSON.stringify({ action: 'yjs_update', update: base64 }));
}
