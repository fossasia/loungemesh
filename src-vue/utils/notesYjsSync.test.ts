import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  broadcastYjsState,
  notesDocumentHasContent,
  seedNotesDocument,
  uint8ArrayToBase64,
} from './notesYjsSync';

describe('notesYjsSync', () => {
  it('seeds paragraphs and reports whether the document has content', () => {
    const ydoc = new Y.Doc();
    expect(notesDocumentHasContent(ydoc)).toBe(false);
    seedNotesDocument(ydoc, 'Hello\r\n\nWorld');
    expect(notesDocumentHasContent(ydoc)).toBe(true);
    const fragment = ydoc.getXmlFragment('default');
    expect(fragment.length).toBe(3);
    expect(fragment.get(0).toString()).toContain('Hello');
  });

  it('broadcasts the document as chunked yjs commands', () => {
    const ydoc = new Y.Doc();
    seedNotesDocument(ydoc, 'Agenda');
    const sendCommand = vi.fn();
    broadcastYjsState({ sendCommand }, ydoc);
    expect(sendCommand).toHaveBeenCalledWith('notes', expect.stringContaining('"action":"yjs_begin"'));
    expect(sendCommand).toHaveBeenCalledWith('notes', expect.stringContaining('"action":"yjs_chunk"'));
  });

  it('encodes empty, full byte-range, and 160 KiB Uint8Arrays without RangeError', () => {
    expect(uint8ArrayToBase64(new Uint8Array(0))).toBe('');

    const allBytes = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) {
      allBytes[i] = i;
    }
    const decodedAll = atob(uint8ArrayToBase64(allBytes));
    expect(decodedAll.length).toBe(256);
    for (let i = 0; i < 256; i += 1) {
      expect(decodedAll.charCodeAt(i)).toBe(i);
    }

    const largeBytes = new Uint8Array(160 * 1024);
    for (let i = 0; i < largeBytes.length; i += 1) {
      largeBytes[i] = i % 256;
    }
    const decodedLarge = atob(uint8ArrayToBase64(largeBytes));
    expect(decodedLarge.length).toBe(largeBytes.length);
    let mismatchIndex = -1;
    for (let i = 0; i < largeBytes.length; i += 1) {
      if (decodedLarge.charCodeAt(i) !== largeBytes[i]) {
        mismatchIndex = i;
        break;
      }
    }
    expect(mismatchIndex).toBe(-1);
  });

  it('broadcasts a 160 KiB Yjs document in multiple chunks and round-trips cleanly', () => {
    const largeText = 'a'.repeat(160 * 1024);
    const ydoc = new Y.Doc();
    seedNotesDocument(ydoc, largeText);
    const sendCommand = vi.fn();

    expect(() => broadcastYjsState({ sendCommand }, ydoc)).not.toThrow();

    const commands = sendCommand.mock.calls.map(([, raw]) => JSON.parse(raw as string));
    const begin = commands.find((c) => c.action === 'yjs_begin');
    const chunks = commands.filter((c) => c.action === 'yjs_chunk');
    expect(begin.total).toBeGreaterThan(1);
    expect(chunks).toHaveLength(begin.total);

    const encoded = chunks
      .sort((a, b) => a.index - b.index)
      .map((c) => c.data)
      .join('');
    const binary = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
    const targetDoc = new Y.Doc();
    Y.applyUpdate(targetDoc, binary);
    expect(targetDoc.getXmlFragment('default').toString()).toContain(largeText);
  });
});
