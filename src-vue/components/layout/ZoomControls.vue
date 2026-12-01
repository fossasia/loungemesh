<script setup lang="ts">
import { useLocalStore } from '@/stores/localStore';
import { applyZoomFactor, clampedPanZoom } from '@/constants/panZoom';
import { viewportChrome, visibleViewport } from '@/constants/pan';
import IconButton from '@/components/ui/IconButton.vue';
import AppIcon from '@/components/ui/AppIcon.vue';

const local = useLocalStore();
const ZOOM_FACTOR = 1.25;

function anchor() {
  const { width, height } = visibleViewport();
  return {
    x: viewportChrome.left + width / 2,
    y: viewportChrome.top + height / 2,
  };
}

function zoomIn() {
  const { x, y } = anchor();
  const minAllowed = local.minAllowedScale();
  const next = applyZoomFactor(local.pan, local.scale, ZOOM_FACTOR, x, y);
  local.setPanZoom(clampedPanZoom(next.pan, next.scale, local.activePanBounds(), minAllowed));
  local.calculateUsersOnScreen();
}

function zoomOut() {
  const { x, y } = anchor();
  const minAllowed = local.minAllowedScale();
  const next = applyZoomFactor(local.pan, local.scale, 1 / ZOOM_FACTOR, x, y);
  local.setPanZoom(clampedPanZoom(next.pan, next.scale, local.activePanBounds(), minAllowed));
  local.calculateUsersOnScreen();
}

function fitView() {
  local.fitOrCenterViewport();
}
</script>

<template>
  <div class="zoomCtl" @pointerdown.stop @wheel.stop @click.stop>
    <IconButton label="Zoom in" ghost @click.stop="zoomIn">
      <template #icon><AppIcon name="plus" /></template>
    </IconButton>
    <IconButton label="Zoom out" ghost @click.stop="zoomOut">
      <template #icon><AppIcon name="minus" /></template>
    </IconButton>
    <IconButton label="Center view" ghost @click.stop="fitView">
      <template #icon><AppIcon name="maximize" :size="18" /></template>
    </IconButton>
  </div>
</template>

<style scoped>
.zoomCtl {
  display: inline-flex;
  flex-direction: column;
  gap: 4px;
  align-items: center;
}
</style>
