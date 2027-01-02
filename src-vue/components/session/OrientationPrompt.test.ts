import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { useLocalStore } from '@/stores/localStore';
import OrientationPrompt from './OrientationPrompt.vue';

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true, writable: true });
  window.dispatchEvent(new Event('resize'));
}

describe('OrientationPrompt', () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;

  beforeEach(() => {
    setActivePinia(createPinia());
    window.sessionStorage.clear();
  });

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: originalHeight, configurable: true, writable: true });
    vi.restoreAllMocks();
  });

  it('shows on mobile portrait and hides on landscape or desktop', async () => {
    setViewport(390, 844);
    const { wrapper } = await mountWithApp(OrientationPrompt);
    expect(wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Better in landscape');

    setViewport(844, 390);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(false);

    setViewport(1440, 900);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(false);

    wrapper.unmount();
  });

  it('shows floorplan-specific copy when a background is attached', async () => {
    setViewport(390, 844);
    const local = useLocalStore();
    local.setBackgroundBounds({ x: 0, y: 0, width: 3200, height: 1800 });
    const { wrapper } = await mountWithApp(OrientationPrompt);
    expect(wrapper.text()).toContain('Better in landscape');
    expect(wrapper.text()).toContain('see more of the room');
    wrapper.unmount();
  });

  it('dismisses for the current session', async () => {
    setViewport(390, 844);
    const { wrapper } = await mountWithApp(OrientationPrompt);
    await wrapper.find('[data-testid="orientation-dismiss-btn"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(false);
    expect(window.sessionStorage.getItem('loungemesh:dismissOrientationPrompt')).toBe('1');
    wrapper.unmount();

    const remount = await mountWithApp(OrientationPrompt);
    expect(remount.wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(false);
    remount.wrapper.unmount();
  });

  it('handles unavailable sessionStorage gracefully', async () => {
    setViewport(390, 844);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { wrapper } = await mountWithApp(OrientationPrompt);
    expect(wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(true);
    await wrapper.find('[data-testid="orientation-dismiss-btn"]').trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('auto-dismisses after timeout in portrait and keeps a single timer on resize', async () => {
    vi.useFakeTimers();
    setViewport(390, 844);
    const { wrapper } = await mountWithApp(OrientationPrompt);
    expect(wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(true);
    setViewport(380, 844);
    await wrapper.vm.$nextTick();
    vi.advanceTimersByTime(6000);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="orientation-prompt"]').exists()).toBe(false);
    expect(window.sessionStorage.getItem('loungemesh:dismissOrientationPrompt')).toBe('1');
    wrapper.unmount();
    vi.useRealTimers();
  });
});
