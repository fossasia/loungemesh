import data from 'emoji-mart-vue-fast/data/all.json';
import { EmojiIndex } from 'emoji-mart-vue-fast/src';

let fullEmojiIndex: EmojiIndex | null = null;

/** Shared full emoji index for chat; created on first use. */
export function getFullEmojiIndex(): EmojiIndex {
  if (!fullEmojiIndex) fullEmojiIndex = new EmojiIndex(data);
  return fullEmojiIndex;
}
