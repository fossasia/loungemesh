import { describe, it, expect, beforeEach, vi } from 'vitest';
import { nextTick } from 'vue';
import { setActivePinia, createPinia } from 'pinia';
import { flushPromises } from '@vue/test-utils';
import { mountWithApp } from '@/test/mountApp';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import { useLocalStore } from '@/stores/localStore';
import { computeBackgroundBounds } from '@/constants/pan';
import RoomBackground from './RoomBackground.vue';

describe('RoomBackground', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('renders nothing without a background URL and clears bounds', async () => {
    const local = useLocalStore();
    local.setBackgroundBounds({ x: 1000, y: 1000, width: 1000, height: 1000 });
    const { wrapper } = await mountWithApp(RoomBackground);
    expect(wrapper.find('.roomBackgroundBoard').exists()).toBe(false);
    expect(local.backgroundBounds).toBeNull();
    wrapper.unmount();
  });

  it('computes invariant world bounds on image load and auto-fits viewport', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    features.gridBackgroundUrl = 'data:image/webp;base64,diagram';
    const { wrapper } = await mountWithApp(RoomBackground);
    const img = wrapper.find('.roomBackgroundBoard');
    expect(img.exists()).toBe(true);
    expect(img.attributes('style')).toContain('opacity: 0');

    Object.defineProperty(img.element, 'naturalWidth', { value: 1600, configurable: true });
    Object.defineProperty(img.element, 'naturalHeight', { value: 900, configurable: true });
    await img.trigger('load');
    await nextTick();

    const expected = computeBackgroundBounds(1600, 900)!;
    expect(local.backgroundBounds).toEqual(expected);
    expect(img.attributes('style')).toContain(`width: ${expected.width}px`);
    expect(img.attributes('style')).toContain(`height: ${expected.height}px`);
    expect(img.attributes('style')).toContain('opacity: 1');
    wrapper.unmount();
    expect(local.backgroundBounds).toBeNull();
  });

  it('clears background bounds on image error or zero natural dimensions', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    features.gridBackgroundUrl = 'data:image/png;base64,bad';
    const { wrapper } = await mountWithApp(RoomBackground);
    const img = wrapper.find('.roomBackgroundBoard');

    Object.defineProperty(img.element, 'naturalWidth', { value: 0, configurable: true });
    Object.defineProperty(img.element, 'naturalHeight', { value: 0, configurable: true });
    await img.trigger('load');
    expect(local.backgroundBounds).toBeNull();

    Object.defineProperty(img.element, 'naturalWidth', { value: 1000, configurable: true });
    Object.defineProperty(img.element, 'naturalHeight', { value: 1000, configurable: true });
    await img.trigger('load');
    expect(local.backgroundBounds).not.toBeNull();

    await img.trigger('error');
    expect(local.backgroundBounds).toBeNull();
    wrapper.unmount();
  });

  it('loads optional Eventyay event background into the world board', async () => {
    vi.stubEnv('VITE_EVENTYAY_API_BASE', 'https://api.eventyay.test');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ data: { attributes: { 'bg-img-url': 'https://cdn.test/booth.png' } } }),
        { status: 200 },
      ),
    );
    const { wrapper } = await mountWithApp(RoomBackground, {
      props: { eventIdentifier: 'evt-42' },
    });
    await flushPromises();
    expect(wrapper.find('.roomBackgroundBoard').attributes('src')).toBe('https://cdn.test/booth.png');
    fetchSpy.mockRestore();
    vi.unstubAllEnvs();
    wrapper.unmount();
  });
});
