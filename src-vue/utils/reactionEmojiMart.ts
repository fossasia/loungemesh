import data from '@/utils/reactionEmojis.json';
import { EmojiIndex } from 'emoji-mart-vue-fast/src';

let reactionEmojiIndex: EmojiIndex | null = null;

/** Shared human-expression emoji index for meeting reactions; created on first use. */
export function getReactionEmojiIndex(): EmojiIndex {
  if (!reactionEmojiIndex) reactionEmojiIndex = new EmojiIndex(data);
  return reactionEmojiIndex;
}
