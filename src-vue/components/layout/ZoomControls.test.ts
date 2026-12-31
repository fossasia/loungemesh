import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { viewportChrome, visibleViewport } from '@/constants/pan';
import { useLocalStore } from '@/stores/localStore';
import { DEFAULT_AUDIO_RADIUS } from '@/utils/vector';
import ZoomControls from './ZoomControls.vue';

describe('ZoomControls', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('zooms in and zooms out', async () => {
    const local = useLocalStore();
    const start = local.scale;
    const { wrapper } = await mountWithApp(ZoomControls);
    const buttons = wrapper.findAll('button.ibtn');
    expect(wrapper.find('[aria-label="Center view"]').exists()).toBe(false);
    await buttons[0].trigger('click');
    expect(local.scale).toBeGreaterThan(start);
    const mid = local.scale;
    await buttons[1].trigger('click');
    expect(local.scale).toBeLessThan(mid);
    wrapper.unmount();
  });

  it('fits the viewport when clicking Fit view', async () => {
    const local = useLocalStore();
    const fitSpy = vi.spyOn(local, 'fitOrCenterViewport');
    const { wrapper } = await mountWithApp(ZoomControls);
    await wrapper.find('[aria-label="Fit view"]').trigger('click');
    expect(fitSpy).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('keeps the zoom anchor when a floorplan caps the scale', async () => {
    const local = useLocalStore();
    local.setBackgroundBounds({ x: 0, y: 0, width: 8000, height: 8000 }, { autoFit: false });
    const max = local.maxAllowedScale();
    local.setPanZoom({ pan: { x: 40, y: 20 }, scale: max * 0.9 });
    const { width, height } = visibleViewport();
    const ax = viewportChrome.left + width / 2;
    const ay = viewportChrome.top + height / 2;
    const worldAt = () => ({
      x: (ax - local.pan.x) / local.scale,
      y: (ay - local.pan.y) / local.scale,
    });
    const before = worldAt();
    const { wrapper } = await mountWithApp(ZoomControls);
    await wrapper.find('[aria-label="Zoom in"]').trigger('click');
    expect(local.scale).toBeCloseTo(max, 5);
    const after = worldAt();
    expect(after.x).toBeCloseTo(before.x, 4);
    expect(after.y).toBeCloseTo(before.y, 4);
    wrapper.unmount();
  });

  it('opens hearing sphere popover, adjusts radius, preserves focus on reset and Escape, and dismisses', async () => {
    const local = useLocalStore();
    const { wrapper } = await mountWithApp(ZoomControls, { attachTo: document.body });
    const sphereBtn = wrapper.find('[aria-label="Hearing sphere"]');
    await sphereBtn.trigger('click');
    expect(wrapper.find('#hearing-sphere-popover').exists()).toBe(true);

    expect(wrapper.find('.popoverValue').text()).toBe('100%');

    const slider = wrapper.find('.sphereSlider');
    await slider.setValue('170');
    expect(local.audioRadius).toBe(850);
    expect(wrapper.find('.popoverValue').text()).toBe('170%');

    const resetBtn = wrapper.find('.resetBtn');
    expect(resetBtn.exists()).toBe(true);
    await resetBtn.trigger('click');
    expect(local.audioRadius).toBe(DEFAULT_AUDIO_RADIUS);
    expect(document.activeElement).toBe(slider.element);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('#hearing-sphere-popover').exists()).toBe(true);

    const editor = document.createElement('input');
    document.body.append(editor);
    try {
      editor.focus();
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...ime }));
        await wrapper.vm.$nextTick();
        expect(document.activeElement).toBe(editor);
        expect(wrapper.find('#hearing-sphere-popover').exists()).toBe(true);
      }
    } finally {
      editor.remove();
    }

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
