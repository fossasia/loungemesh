<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useLocalStore } from '@/stores/localStore';
import AppIcon from '@/components/ui/AppIcon.vue';

const DISMISS_KEY = 'loungemesh:dismissOrientationPrompt';
const AUTO_DISMISS_MS = 6000;

const local = useLocalStore();
const isPortraitMobile = ref(false);
const dismissed = ref(readDismissed());
let autoDismissTimer: number | undefined;

function clearAutoDismiss() {
  if (autoDismissTimer !== undefined) {
    window.clearTimeout(autoDismissTimer);
    autoDismissTimer = undefined;
  }
}

function readDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

function dismiss() {
  clearAutoDismiss();
  dismissed.value = true;
  try {
    window.sessionStorage.setItem(DISMISS_KEY, '1');
  } catch {
    /* ignore unavailable storage */
  }
}

function updateOrientation() {
  isPortraitMobile.value = window.innerWidth <= 768 && window.innerHeight > window.innerWidth;
  if (isPortraitMobile.value && !dismissed.value) {
    if (autoDismissTimer === undefined) {
      autoDismissTimer = window.setTimeout(dismiss, AUTO_DISMISS_MS);
    }
  } else {
    clearAutoDismiss();
  }
}

const visible = computed(() => isPortraitMobile.value && !dismissed.value);

const hasBackground = computed(() => Boolean(local.backgroundBounds));

onMounted(() => {
  updateOrientation();
  window.addEventListener('resize', updateOrientation);
  window.addEventListener('orientationchange', updateOrientation);
});

onBeforeUnmount(() => {
  clearAutoDismiss();
  window.removeEventListener('resize', updateOrientation);
  window.removeEventListener('orientationchange', updateOrientation);
});
</script>

<template>
  <Transition name="orient-fade">
    <div
      v-if="visible"
      class="orientationPrompt"
      role="status"
      aria-live="polite"
      data-testid="orientation-prompt"
    >
      <div class="orientationCard">
        <div class="orientationIcon" aria-hidden="true">
          <AppIcon name="rotate-cw" :size="20" />
        </div>
        <div class="orientationText">
          <strong class="orientationTitle">Better in landscape</strong>
          <p class="orientationDesc">
            {{
              hasBackground
                ? 'Rotate your phone to see more of the room.'
                : 'Rotate your phone for more space in the meeting.'
            }}
          </p>
        </div>
        <button
          type="button"
          class="orientationDismiss"
          data-testid="orientation-dismiss-btn"
          aria-label="Dismiss orientation hint"
          @click="dismiss"
        >
          <AppIcon name="close" :size="16" />
        </button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.orientationPrompt {
  position: fixed;
  top: max(56px, calc(env(safe-area-inset-top, 0px) + 50px));
  left: 50%;
  transform: translateX(-50%);
  width: min(366px, calc(100vw - 20px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)));
  z-index: 6200;
  pointer-events: auto;
  font-family: var(--font-body);
}

.orientationCard {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.97);
  color: var(--color-mono10, #1e2240);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border: 1px solid rgba(226, 232, 240, 0.95);
  box-shadow: 0 12px 32px -4px rgba(30, 34, 64, 0.14), 0 2px 6px rgba(15, 23, 42, 0.05);
  text-align: left;
}

.orientationIcon {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 9999px;
  background: rgba(59, 130, 246, 0.12);
  color: var(--color-blue100, #3b82f6);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.orientationText {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.orientationTitle {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--color-mono10, #1e2240);
}

.orientationDesc {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.35;
  color: var(--color-mono40, #64748b);
}

.orientationDismiss {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--color-mono40, #64748b);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease;
}

.orientationDismiss:hover {
  background: rgba(148, 163, 184, 0.16);
  color: var(--color-mono10, #1e2240);
}

.orient-fade-enter-active,
.orient-fade-leave-active {
  transition: opacity 200ms ease, transform 200ms ease;
}

.orient-fade-enter-from,
.orient-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}
</style>
