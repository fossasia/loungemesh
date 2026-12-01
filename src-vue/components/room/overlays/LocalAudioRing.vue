<script setup lang="ts">
import { useLocalStore } from '@/stores/localStore';

const local = useLocalStore();
</script>

<template>
  <div
    class="ring"
    :style="{ width: `${local.audioRadius * 2}px`, height: `${local.audioRadius * 2}px` }"
    aria-hidden="true"
  />
</template>

<style scoped>
/* Hearing range circle for proximity audio (ring around local user) */
.ring {
  position: absolute;
  left: 50%;
  top: 100px;
  transform: translate(-50%, -50%);
  box-sizing: border-box;
  border-radius: 50%;
  border: 5px solid var(--line-dark);
  opacity: 1;
  pointer-events: none;
  z-index: 0;
  transition: width 120ms ease, height 120ms ease;
}
</style>
