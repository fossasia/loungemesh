import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { useLocalStore } from '@/stores/localStore';
import { DEFAULT_AUDIO_RADIUS } from '@/utils/vector';
import ZoomControls from './ZoomControls.vue';

describe('ZoomControls', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('zooms in, zooms out, and centers view', async () => {
    const local = useLocalStore();
    const start = local.scale;
    const { wrapper } = await mountWithApp(ZoomControls);
    const buttons = wrapper.findAll('button.ibtn');
    await buttons[0].trigger('click');
    expect(local.scale).toBeGreaterThan(start);
    const mid = local.scale;
    await buttons[1].trigger('click');
    expect(local.scale).toBeLessThan(mid);

    local.setPanZoom({ pan: { x: 0, y: 0 }, scale: 2 });
    const panBefore = { ...local.pan };
    await buttons[2].trigger('click');
    expect(local.scale).not.toBe(2);
    expect(local.pan).not.toEqual(panBefore);
    wrapper.unmount();
  });

  it('opens hearing sphere popover, adjusts radius, preserves focus on reset and Escape, and dismisses', async () => {
    const local = useLocalStore();
    const { wrapper } = await mountWithApp(ZoomControls, { attachTo: document.body });
    const sphereBtn = wrapper.find('[aria-label="Hearing sphere"]');
    await sphereBtn.trigger('click');
    expect(wrapper.find('#hearing-sphere-popover').exists()).toBe(true);

    const slider = wrapper.find('.sphereSlider');
    await slider.setValue('850');
    expect(local.audioRadius).toBe(850);

    const resetBtn = wrapper.find('.resetBtn');
    expect(resetBtn.exists()).toBe(true);
    await resetBtn.trigger('click');
    expect(local.audioRadius).toBe(DEFAULT_AUDIO_RADIUS);
    expect(document.activeElement).toBe(slider.element);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('#hearing-sphere-popover').exists()).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('#hearing-sphere-popover').exists()).toBe(false);
    expect(document.activeElement).toBe(sphereBtn.element);

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    await sphereBtn.trigger('click');
    expect(wrapper.find('#hearing-sphere-popover').exists()).toBe(true);
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('#hearing-sphere-popover').exists()).toBe(false);
    wrapper.unmount();
  });

  it('stops pointer, wheel, and click propagation on the control strip', async () => {
    const parent = document.createElement('div');
    const onParentPointerDown = vi.fn();
    const onParentWheel = vi.fn();
    const onParentClick = vi.fn();
    parent.addEventListener('pointerdown', onParentPointerDown);
    parent.addEventListener('wheel', onParentWheel);
    parent.addEventListener('click', onParentClick);
    document.body.appendChild(parent);

    const { wrapper } = await mountWithApp(ZoomControls, { attachTo: parent });
    const strip = wrapper.find('.zoomCtl');
    await strip.trigger('pointerdown');
    await strip.trigger('wheel');
    await strip.trigger('click');
    expect(onParentPointerDown).not.toHaveBeenCalled();
    expect(onParentWheel).not.toHaveBeenCalled();
    expect(onParentClick).not.toHaveBeenCalled();
    wrapper.unmount();
    parent.remove();
  });

  it('stops pointer, wheel, and click propagation on the control strip', async () => {
    const parent = document.createElement('div');
    const onParentPointerDown = vi.fn();
    const onParentWheel = vi.fn();
    const onParentClick = vi.fn();
    parent.addEventListener('pointerdown', onParentPointerDown);
    parent.addEventListener('wheel', onParentWheel);
    parent.addEventListener('click', onParentClick);
    document.body.appendChild(parent);

    const { wrapper } = await mountWithApp(ZoomControls, { attachTo: parent });
    const strip = wrapper.find('.zoomCtl');
    await strip.trigger('pointerdown');
    await strip.trigger('wheel');
    await strip.trigger('click');
    expect(onParentPointerDown).not.toHaveBeenCalled();
    expect(onParentWheel).not.toHaveBeenCalled();
    expect(onParentClick).not.toHaveBeenCalled();
    wrapper.unmount();
    parent.remove();
  });
});
