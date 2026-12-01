<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useLocalStore } from '@/stores/localStore';
import { applyZoomFactor, clampedPanZoom } from '@/constants/panZoom';
import { viewportChrome, visibleViewport } from '@/constants/pan';
import {
  AUDIO_RADIUS_STEP,
  DEFAULT_AUDIO_RADIUS,
  MAX_AUDIO_RADIUS,
  MIN_AUDIO_RADIUS,
} from '@/utils/vector';
import IconButton from '@/components/ui/IconButton.vue';
import AppIcon from '@/components/ui/AppIcon.vue';

const local = useLocalStore();
const ZOOM_FACTOR = 1.25;
const showSpherePopover = ref(false);
const controlsRef = ref<HTMLDivElement | null>(null);
const sliderRef = ref<HTMLInputElement | null>(null);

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

function toggleSpherePopover() {
  showSpherePopover.value = !showSpherePopover.value;
}

function onRadiusInput(event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  local.setAudioRadius(value);
}

function resetRadius() {
  local.resetAudioRadius();
  sliderRef.value?.focus();
}

function onDocumentPointerDown() {
  if (!showSpherePopover.value) return;
  showSpherePopover.value = false;
}

function onDocumentKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && showSpherePopover.value) {
    showSpherePopover.value = false;
    const toggleBtn = controlsRef.value?.querySelector(
      '[aria-controls="hearing-sphere-popover"]',
    ) as HTMLElement | null;
    toggleBtn?.focus();
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown);
  document.addEventListener('keydown', onDocumentKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown);
  document.removeEventListener('keydown', onDocumentKeyDown);
});
</script>

<template>
  <div ref="controlsRef" class="zoomCtl" @pointerdown.stop @wheel.stop @click.stop>
    <IconButton label="Zoom in" ghost @click.stop="zoomIn">
      <template #icon><AppIcon name="plus" /></template>
    </IconButton>
    <IconButton label="Zoom out" ghost @click.stop="zoomOut">
      <template #icon><AppIcon name="minus" /></template>
    </IconButton>
    <IconButton label="Center view" ghost @click.stop="fitView">
      <template #icon><AppIcon name="maximize" :size="18" /></template>
    </IconButton>
    <IconButton
      label="Hearing sphere"
      ghost
      :active="showSpherePopover"
      :aria-expanded="showSpherePopover"
      aria-controls="hearing-sphere-popover"
      @click.stop="toggleSpherePopover"
    >
      <template #icon><AppIcon name="radio" :size="18" /></template>
    </IconButton>

    <div
      v-if="showSpherePopover"
      id="hearing-sphere-popover"
      class="spherePopover"
      role="region"
      aria-label="Hearing sphere range"
    >
      <div class="popoverHeader">
        <span class="popoverTitle">Hearing sphere</span>
        <span class="popoverValue">{{ local.audioRadius }}</span>
      </div>
      <input
        ref="sliderRef"
        type="range"
        class="sphereSlider"
        aria-label="Hearing sphere radius"
        :min="MIN_AUDIO_RADIUS"
        :max="MAX_AUDIO_RADIUS"
        :step="AUDIO_RADIUS_STEP"
        :value="local.audioRadius"
        @input="onRadiusInput"
      />
      <div class="popoverFooter">
        <span class="rangeHint">Smaller for booths · Larger for groups</span>
        <button
          v-if="local.audioRadius !== DEFAULT_AUDIO_RADIUS"
          type="button"
          class="resetBtn"
          @click="resetRadius"
        >
          Reset
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.zoomCtl {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  gap: 4px;
  align-items: center;
}
.spherePopover {
  position: absolute;
  left: calc(100% + 10px);
  bottom: 0;
  width: 210px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--line-light, #e2e8f0);
  background: var(--color-bg-card, rgba(255, 255, 255, 0.96));
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-align: left;
  z-index: 6010;
}
.popoverHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.popoverTitle {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-text-default, #0f172a);
}
.popoverValue {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-blue100, #3b82f6);
  font-variant-numeric: tabular-nums;
}
.sphereSlider {
  width: 100%;
  accent-color: var(--color-blue100, #3b82f6);
  cursor: pointer;
}
.popoverFooter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rangeHint {
  font-size: 10.5px;
  color: var(--color-mono40, #64748b);
  line-height: 1.25;
}
.resetBtn {
  border: 1px solid var(--line-light, #cbd5e1);
  border-radius: 6px;
  background: #f8fafc;
  color: var(--color-text-default, #334155);
  font-size: 11px;
  font-weight: 500;
  padding: 2px 7px;
  cursor: pointer;
  flex-shrink: 0;
}
.resetBtn:hover {
  background: #f1f5f9;
}
</style>
