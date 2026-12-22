<script setup lang="ts">
defineProps<{
  leftText?: string;
}>();
</script>

<template>
  <div class="footer">
    <div class="left">{{ leftText }}</div>
    <div class="center"><slot /></div>
    <div class="right"><slot name="right" /></div>
    <span class="mobileRowBreak" aria-hidden="true" />
  </div>
</template>

<style scoped>
/* Legacy `Footer` Container from src/components/Footer/Footer.tsx */
.footer {
  position: absolute;
  bottom: 0;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  pointer-events: none;
  z-index: 5000;
  font-family: var(--font-body);
}
.left,
.center,
.right {
  pointer-events: auto;
}
.left {
  margin-left: 12px;
  min-width: 120px;
  text-align: left;
  color: var(--color-text-default);
  font-weight: var(--fw-medium);
}
.center {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin: 10px;
  gap: 10px;
  overflow: visible;
}
.center :deep(button) {
  margin: 0 5px;
}
.right {
  margin-right: 12px;
  min-width: 120px;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
.mobileRowBreak {
  display: none;
}

/* Phone footer: secondary tools on top row, primary call controls on bottom row (thumb height). */
@media (max-width: 768px) {
  .footer {
    display: flex;
    flex-wrap: wrap;
    overflow: visible;
    align-items: center;
    justify-content: center;
    gap: 8px 5px;
    padding: 6px max(4px, env(safe-area-inset-right, 0px)) calc(12px + env(safe-area-inset-bottom, 0px)) max(4px, env(safe-area-inset-left, 0px));
    box-sizing: border-box;
    background: transparent;
  }
  .left {
    display: none;
  }
  .center,
  .right {
    display: contents;
  }
  .mobileRowBreak {
    display: block;
    order: 2;
    flex-basis: 100%;
    height: 0;
  }
  .footer :deep(.toolWrap),
  .footer :deep(.recordGroup),
  .footer :deep(button),
  .footer :deep(select) {
    order: 1;
  }
  .footer :deep(.mobilePrimary),
  .footer :deep([aria-label='Screenshare']),
  .footer :deep(.wrap),
  .footer :deep(.btn-leave-call) {
    order: 3;
  }
  .footer :deep(.recordGroup) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin: 0;
  }
  .footer :deep(button),
  .footer :deep(select) {
    pointer-events: auto;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    width: auto;
    flex: 0 0 auto;
    height: 42px;
    min-width: 42px;
    min-height: 42px;
    padding: 0 8px;
    line-height: 1;
    vertical-align: middle;
  }
  .footer :deep(.ibtn) {
    width: 42px;
    height: 42px;
    padding: 0;
  }
  .footer :deep(.ibtn svg) {
    width: 21px;
    height: 21px;
  }
  .footer :deep(.mobilePrimary),
  .footer :deep([aria-label='Screenshare']),
  .footer :deep(.wrap .ibtn),
  .footer :deep(.btn-leave-call) {
    width: 46px;
    height: 46px;
    min-width: 46px;
    min-height: 46px;
    padding: 0;
    border-radius: 9999px;
  }
  .footer :deep(.mobilePrimary svg),
  .footer :deep([aria-label='Screenshare'] svg),
  .footer :deep(.wrap .ibtn svg),
  .footer :deep(.btn-leave-call svg) {
    width: 23px;
    height: 23px;
  }
}

/* Short landscape phones: single compact transparent row to preserve floorplan space. */
@media (orientation: landscape) and (max-height: 500px) {
  .footer {
    flex-wrap: nowrap;
    overflow-x: auto;
    justify-content: space-between;
    padding: 6px max(8px, env(safe-area-inset-right, 0px)) calc(6px + env(safe-area-inset-bottom, 0px)) max(8px, env(safe-area-inset-left, 0px));
    background: transparent;
  }
  .left {
    display: none;
  }
  .center {
    margin: 2px 8px;
    gap: 6px;
  }
  .right {
    margin-right: 8px;
    min-width: auto;
    gap: 6px;
  }
  .footer :deep(button),
  .footer :deep(select) {
    height: 44px;
    min-width: 44px;
    min-height: 44px;
    padding: 0 8px;
  }
  .footer :deep(.ibtn),
  .footer :deep(.recordBtn),
  .footer :deep(.btn-leave-call) {
    width: 44px;
    height: 44px;
    padding: 0;
  }
}
</style>
