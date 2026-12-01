<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue';
import { computeBackgroundBounds, worldToRoom } from '@/constants/pan';
import { useLoungeBackgroundUrl } from '@/composables/useLoungeBackgroundUrl';
import { useLocalStore } from '@/stores/localStore';

const props = defineProps<{ eventIdentifier?: string }>();

const local = useLocalStore();
const backgroundUrl = useLoungeBackgroundUrl(() => props.eventIdentifier);

watch(
  backgroundUrl,
  (url) => {
    if (!url) {
      local.setBackgroundBounds(null);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  local.setBackgroundBounds(null);
});

function onImageLoad(event: Event) {
  const img = event.target as HTMLImageElement;
  const bounds = computeBackgroundBounds(img.naturalWidth, img.naturalHeight);
  if (!bounds) {
    local.setBackgroundBounds(null);
    return;
  }
  local.setBackgroundBounds(bounds, { autoFit: true });
}

function onImageError() {
  local.setBackgroundBounds(null);
}

const boardStyle = computed(() => {
  const bounds = local.backgroundBounds;
  if (!bounds) {
    return { opacity: '0', width: '0px', height: '0px' };
  }
  const pos = worldToRoom({ x: bounds.x, y: bounds.y }, local.roomBounds);
  return {
    left: `${pos.x}px`,
    top: `${pos.y}px`,
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
    opacity: '1',
  };
});
</script>

<template>
  <img
    v-if="backgroundUrl"
    :src="backgroundUrl"
    class="roomBackgroundBoard"
    :style="boardStyle"
    alt=""
    aria-hidden="true"
    draggable="false"
    decoding="async"
    @load="onImageLoad"
    @error="onImageError"
  />
</template>

<style scoped>
.roomBackgroundBoard {
  position: absolute;
  display: block;
  box-sizing: border-box;
  object-fit: fill;
  border: 1px solid rgba(15, 23, 42, 0.12);
  border-radius: 12px;
  box-shadow: 0 12px 40px rgba(15, 23, 42, 0.1);
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
  z-index: 0;
}
</style>
