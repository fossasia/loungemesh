import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { loadFullEmojiPickerPanel, loadReactionEmojiPickerPanel } from './loadEmojiPickerPanel';

const reactionIndex = { kind: 'reaction' };
const fullIndex = { kind: 'full' };

vi.mock('@/utils/reactionEmojiMart', () => ({ getReactionEmojiIndex: () => reactionIndex }));
vi.mock('@/utils/emojiMart', () => ({ getFullEmojiIndex: () => fullIndex }));
vi.mock('emoji-mart-vue-fast/src', () => ({
  Picker: {
    name: 'Picker',
    props: ['data'],
    emits: ['select'],
    template:
      '<button type="button" class="pickerStub" @click="$emit(\'select\', { native: \'😀\' })">pick</button>',
  },
  EmojiIndex: class MockEmojiIndex {},
}));
vi.mock('emoji-mart-vue-fast/css/emoji-mart.css', () => ({}));

describe('loadEmojiPickerPanel', () => {
  it('loads reaction and full emoji pickers with their respective indexes', async () => {
    const ReactionPicker = await loadReactionEmojiPickerPanel();
    const reactionWrapper = mount(ReactionPicker, {
      props: { layout: 'popover' },
      attachTo: document.body,
    });
    expect(reactionWrapper.findComponent({ name: 'Picker' }).props('data')).toEqual(reactionIndex);
    await reactionWrapper.find('.pickerStub').trigger('click');
    expect(reactionWrapper.emitted('select')?.[0]).toEqual(['😀']);
    reactionWrapper.unmount();

    const FullPicker = await loadFullEmojiPickerPanel();
    const fullWrapper = mount(FullPicker, { attachTo: document.body });
    expect(fullWrapper.findComponent({ name: 'Picker' }).props('data')).toEqual(fullIndex);
    fullWrapper.unmount();
  });
});
