import { defineComponent, h } from 'vue';
import type { EmojiIndex } from 'emoji-mart-vue-fast/src';

type PickerComponent = typeof import('@/components/ui/EmojiPickerPanel.vue')['default'];

async function loadPickerWithIndex(loadIndex: () => Promise<EmojiIndex>): Promise<PickerComponent> {
  const [{ default: Panel }, emojiIndex] = await Promise.all([
    import('@/components/ui/EmojiPickerPanel.vue'),
    loadIndex(),
  ]);
  return defineComponent({
    name: 'EmojiPickerPanelWithIndex',
    inheritAttrs: false,
    emits: ['select'],
    setup(_, { attrs, emit }) {
      return () =>
        h(Panel, {
          ...attrs,
          emojiIndex,
          onSelect: (emoji: string) => emit('select', emoji),
        });
    },
  }) as unknown as PickerComponent;
}

/** Lazy-load meeting reactions picker with expression-only emojis. */
export function loadReactionEmojiPickerPanel() {
  return loadPickerWithIndex(() =>
    import('@/utils/reactionEmojiMart').then((m) => m.getReactionEmojiIndex()),
  );
}

/** Lazy-load chat emoji picker with the full emoji-mart dataset. */
export function loadFullEmojiPickerPanel() {
  return loadPickerWithIndex(() =>
    import('@/utils/emojiMart').then((m) => m.getFullEmojiIndex()),
  );
}
