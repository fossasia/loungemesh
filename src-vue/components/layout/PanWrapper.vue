<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useLocalStore } from '@/stores/localStore';
import { applyZoomStep, clampedPanZoom, panForZoomAtPoint, wheelScaleDelta } from '@/constants/panZoom';
import ZoomControls from '@/components/layout/ZoomControls.vue';

const localStore = useLocalStore();
const isPanning = ref(false);
const wrapperRef = ref<HTMLDivElement | null>(null);

const translateStyle = computed(() => {
  const { pan } = localStore;
  return {
    transform: `translate(${pan.x}px, ${pan.y}px)`,
    transformOrigin: '0 0',
  };
});

const scaleStyle = computed(() => {
  const { scale } = localStore;
  return {
    transform: `scale(${scale})`,
    transformOrigin: '0 0',
  };
});

type PointerPoint = { x: number; y: number };
const activePointers = new Map<number, PointerPoint>();
let startX = 0;
let startY = 0;
let startPanX = 0;
let startPanY = 0;
let pinchStartDist = 0;
let pinchStartScale = 1;
let pinchLastMid: PointerPoint | null = null;

function distanceBetween(a: PointerPoint, b: PointerPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function midpointBetween(a: PointerPoint, b: PointerPoint): PointerPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function beginSinglePointerPan(pt: PointerPoint) {
  startX = pt.x;
  startY = pt.y;
  startPanX = localStore.pan.x;
  startPanY = localStore.pan.y;
  pinchStartDist = 0;
  pinchLastMid = null;
}

function beginPinch(a: PointerPoint, b: PointerPoint) {
  pinchStartDist = Math.max(1, distanceBetween(a, b));
  pinchStartScale = localStore.scale;
  pinchLastMid = midpointBetween(a, b);
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return !!target.closest('button, a, input, textarea, select, .zoomCtl, .ibtn');
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0 || isInteractiveTarget(e.target)) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  isPanning.value = true;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  if (activePointers.size === 1) {
    beginSinglePointerPan({ x: e.clientX, y: e.clientY });
  } else if (activePointers.size === 2) {
    const [a, b] = Array.from(activePointers.values());
    beginPinch(a, b);
  }
}

function onPointerMove(e: PointerEvent) {
  if (!isPanning.value || !activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size >= 2 && pinchLastMid) {
    const [a, b] = Array.from(activePointers.values());
    const dist = Math.max(1, distanceBetween(a, b));
    const mid = midpointBetween(a, b);
    const translatedPan = {
      x: localStore.pan.x + (mid.x - pinchLastMid.x),
      y: localStore.pan.y + (mid.y - pinchLastMid.y),
    };
    const nextScale = pinchStartScale * (dist / pinchStartDist);
    const minAllowed = localStore.minAllowedScale();
    const maxAllowed = localStore.maxAllowedScale();
    const zoomed = panForZoomAtPoint(
      translatedPan,
      localStore.scale,
      nextScale,
      mid.x,
      mid.y,
      minAllowed,
      maxAllowed,
    );
    localStore.setPanZoom(
      clampedPanZoom(zoomed.pan, zoomed.scale, localStore.activePanBounds(), minAllowed, maxAllowed),
    );
    pinchLastMid = mid;
    void nextTick(() => localStore.calculateUsersOnScreen());
    return;
  }

  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  localStore.setPanZoom({ pan: { x: startPanX + dx, y: startPanY + dy }, scale: localStore.scale });
  localStore.calculateUsersOnScreen();
}

function onPointerUp(e: PointerEvent) {
  activePointers.delete(e.pointerId);
  if (activePointers.size >= 2) {
    const [a, b] = Array.from(activePointers.values());
    beginPinch(a, b);
    return;
  }
  if (activePointers.size === 1) {
    const remaining = Array.from(activePointers.values())[0];
    beginSinglePointerPan(remaining);
    return;
  }
  isPanning.value = false;
  pinchStartDist = 0;
  pinchLastMid = null;
}

function onWheel(e: WheelEvent) {
  if (isInteractiveTarget(e.target)) return;
  e.preventDefault();
  const step = wheelScaleDelta(e);
  const minAllowed = localStore.minAllowedScale();
  const maxAllowed = localStore.maxAllowedScale();
  const next = applyZoomStep(
    localStore.pan,
    localStore.scale,
    step,
    e.clientX,
    e.clientY,
    minAllowed,
    maxAllowed,
  );
  localStore.setPanZoom(clampedPanZoom(next.pan, next.scale, localStore.activePanBounds(), minAllowed, maxAllowed));
  localStore.calculateUsersOnScreen();
}

onMounted(() => {
  localStore.calculateUsersOnScreen();
});
</script>

<template>
  <ZoomControls class="zoomCorner" />
  <div
    ref="wrapperRef"
    class="panRoot"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @wheel="onWheel"
  >
    <div class="panTranslate" :class="{ panning: isPanning }" :style="translateStyle">
      <div class="panScale" :class="{ panning: isPanning }" :style="scaleStyle">
        <slot />
      </div>
    </div>
  </div>
</template>

<style scoped>
.panRoot {
  position: fixed;
  inset: 0;
  overflow: hidden;
  touch-action: none;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  background-color: var(--color-mono95);
  text-align: left;
}
.panTranslate {
  position: relative;
  z-index: 1;
  width: 1px;
  height: 1px;
  display: inline-flex;
  transition: transform 220ms cubic-bezier(0.25, 0.1, 0.25, 1);
}
.panScale {
  width: 1px;
  height: 1px;
  cursor: grab;
  display: inline-flex;
  transition: transform 220ms cubic-bezier(0.25, 0.1, 0.25, 1);
}
.panTranslate.panning,
.panScale.panning {
  transition: none;
}
.panScale:active {
  cursor: grabbing;
}
.zoomCorner {
  position: fixed;
  left: 14px;
  bottom: 96px;
  z-index: 4700;
  pointer-events: auto;
}

@media (max-width: 768px) {
  .zoomCorner {
    left: max(10px, env(safe-area-inset-left, 0px));
    bottom: calc(136px + env(safe-area-inset-bottom, 0px));
  }
}

@media (max-width: 375px) {
  .zoomCorner {
    bottom: calc(182px + env(safe-area-inset-bottom, 0px));
  }
}

@media (orientation: landscape) and (max-height: 500px) {
  .zoomCorner {
    left: max(10px, env(safe-area-inset-left, 0px));
    bottom: calc(72px + env(safe-area-inset-bottom, 0px));
  }
}
</style>
