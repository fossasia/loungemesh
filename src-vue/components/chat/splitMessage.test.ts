import { describe, expect, it } from 'vitest';
import { splitMessage } from './splitMessage';

describe('splitMessage', () => {
  it('returns plain text when there are no links', () => {
    expect(splitMessage('hello world')).toEqual([{ text: 'hello world' }]);
  });

  it('returns a fallback segment for empty input', () => {
    expect(splitMessage('')).toEqual([{ text: '' }]);
  });

  it('parses a link-only message', () => {
    expect(splitMessage('https://only.example')).toEqual([
      { text: 'https://only.example', href: 'https://only.example' },
    ]);
  });

  it('leaves sentence punctuation outside links without dropping any text', () => {
    const message = 'See (https://example.org/guide), then https://example.org/notes.';
    expect(splitMessage(message)).toEqual([
      { text: 'See (' },
      { text: 'https://example.org/guide', href: 'https://example.org/guide' },
      { text: '), then ' },
      { text: 'https://example.org/notes', href: 'https://example.org/notes' },
      { text: '.' },
    ]);
  });

  it('keeps balanced parentheses and punctuation inside the URL', () => {
    const url = 'https://example.org/wiki/Topic_(part_1.2,3)';
    expect(splitMessage(`(${url})`)).toEqual([
      { text: '(' },
      { text: url, href: url },
      { text: ')' },
    ]);
    expect(splitMessage(url)).toEqual([{ text: url, href: url }]);
  });

  it('keeps a balanced suffix after an unmatched closing parenthesis in the path', () => {
    const url = 'https://example.org/a)(b)';
    expect(splitMessage(url)).toEqual([{ text: url, href: url }]);
    expect(splitMessage(`(${url}).`)).toEqual([
      { text: '(' },
      { text: url, href: url },
      { text: ').' },
    ]);
  });

  it('separates closing quotes and punctuation from the link', () => {
    const url = "https://example.org/O'Connor";
    expect(splitMessage(`"${url}." and “${url},”`)).toEqual([
      { text: '"' },
      { text: url, href: url },
      { text: '." and “' },
      { text: url, href: url },
      { text: ',”' },
    ]);
  });

  it('leaves a scheme followed only by punctuation as plain text', () => {
    expect(splitMessage('Try https://...')).toEqual([{ text: 'Try https://...' }]);
  });

  it('parses leading text, a link, and trailing text', () => {
    expect(splitMessage('before https://link.test/path after')).toEqual([
      { text: 'before ' },
      { text: 'https://link.test/path', href: 'https://link.test/path' },
      { text: ' after' },
    ]);
  });
});
