import { describe, expect, it } from 'vitest';
import { getFullEmojiIndex } from './emojiMart';
import { getReactionEmojiIndex } from './reactionEmojiMart';

describe('emojiMart', () => {
  it('keeps independent full and human-expression reaction indexes', () => {
    const full = getFullEmojiIndex();
    const reaction = getReactionEmojiIndex();

    expect(full).toBe(getFullEmojiIndex());
    expect(reaction).toBe(getReactionEmojiIndex());
    expect(reaction).not.toBe(full);

    expect(full.hasEmoji('rocket')).toBe(true);
    expect(reaction.hasEmoji('grinning')).toBe(true);
    expect(reaction.hasEmoji('face_with_symbols_on_mouth')).toBe(true);
    for (const excluded of ['smiling_imp', 'skull', 'heart', 'rocket']) {
      expect(reaction.hasEmoji(excluded)).toBe(false);
    }
  });
});
