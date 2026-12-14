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
      '<div><button type="button" class="pickerStub" @click="$emit(\'select\', { native: \'😀\' })">pick</button><button type="button" class="pickerStubAlt" @click="$emit(\'select\', { native: \'😂\' })">pick alt</button></div>',
  },
  EmojiIndex: class MockEmojiIndex {},
}));
vi.mock('emoji-mart-vue-fast/css/emoji-mart.css', () => ({}));

describe('loadEmojiPickerPanel', () => {
  it('loads reaction and full emoji pickers with their respective indexes', async () => {
    const ReactionPicker = await loadReactionEmojiPickerPanel();
    expect(ReactionPicker.name).toBe('EmojiPickerPanel');
    const reactionWrapper = mount(ReactionPicker, {
      props: { layout: 'popover' },
      attachTo: document.body,
    });
    expect(reactionWrapper.findComponent({ name: 'Picker' }).props('data')).toBe(reactionIndex);
    await reactionWrapper.find('.pickerStub').trigger('click');
    await reactionWrapper.find('.pickerStubAlt').trigger('click');
    expect(reactionWrapper.emitted('select')).toEqual([['😀'], ['😂']]);
    reactionWrapper.unmount();

    const FullPicker = await loadFullEmojiPickerPanel();
    expect(FullPicker.name).toBe('EmojiPickerPanel');
    const fullWrapper = mount(FullPicker, { attachTo: document.body });
    expect(fullWrapper.findComponent({ name: 'Picker' }).props('data')).toBe(fullIndex);
    await fullWrapper.find('.pickerStubAlt').trigger('click');
    expect(fullWrapper.emitted('select')).toEqual([['😂']]);
    fullWrapper.unmount();
  });
});
