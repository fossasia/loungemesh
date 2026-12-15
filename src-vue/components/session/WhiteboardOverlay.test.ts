import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';
import { useLocalStore } from '@/stores/localStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import WhiteboardOverlay from './WhiteboardOverlay.vue';
import * as whiteboardCanvas from '@/utils/whiteboardCanvas';

describe('WhiteboardOverlay', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    local.setMyID('host');
    features.setHost('host');
  });

  function mockCanvas() {
    return {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      strokeStyle: '',
      lineWidth: 0,
      lineCap: '',
      lineJoin: '',
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
    };
  }

  it('stops overlay pointer and shell wheel propagation', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
    });
    await flushPromises();
    await wrapper.find('.wbOverlay').trigger('pointerdown');
    await wrapper.find('.wbShell').trigger('wheel');
    wrapper.unmount();
  });

  it('exposes a resize handle and scales the panel', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
      attachTo: document.body,
    });
    await flushPromises();
    const shell = wrapper.find('.wbShell').element as HTMLElement;
    Object.defineProperty(shell, 'clientWidth', { value: 1000, configurable: true });
    Object.defineProperty(shell, 'clientHeight', { value: 800, configurable: true });
    const handle = wrapper.find('.wbResize').element as HTMLElement;
    handle.setPointerCapture = vi.fn();
    handle.releasePointerCapture = vi.fn();
    handle.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, clientX: 200, clientY: 160, bubbles: true }),
    );
    handle.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 0, clientY: 0, bubbles: true }),
    );
    await flushPromises();
    const overlay = wrapper.find('.wbOverlay').element as HTMLElement;
    expect(overlay.style.width).toBe('800px');
    expect(overlay.style.height).toBe('640px');
    expect(overlay.style.left).toBe('100px');
    wrapper.unmount();
  });

  it('drags the panel from the title bar when scaled down', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
      attachTo: document.body,
    });
    await flushPromises();
    const shell = wrapper.find('.wbShell').element as HTMLElement;
    Object.defineProperty(shell, 'clientWidth', { value: 1000, configurable: true });
    Object.defineProperty(shell, 'clientHeight', { value: 800, configurable: true });
    const handle = wrapper.find('.wbResize').element as HTMLElement;
    handle.setPointerCapture = vi.fn();
    handle.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, clientX: 200, clientY: 160, bubbles: true }),
    );
    handle.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 0, clientY: 0, bubbles: true }),
    );
    await flushPromises();
    expect(wrapper.find('.wbChrome').classes()).toContain('draggable');
    const chrome = wrapper.find('.wbChrome').element as HTMLElement;
    chrome.setPointerCapture = vi.fn();
    chrome.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, clientX: 0, clientY: 0, bubbles: true }),
    );
    chrome.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 60, clientY: -30, bubbles: true }),
    );
    await flushPromises();
    const overlay = wrapper.find('.wbOverlay').element as HTMLElement;
    expect(overlay.style.left).toBe('160px');
    expect(overlay.style.top).toBe('50px');
    chrome.releasePointerCapture = vi.fn();
    chrome.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    chrome.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
    handle.releasePointerCapture = vi.fn();
    handle.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    handle.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
    wrapper.unmount();
  });

  it('renders overlay and clears strokes', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const onClose = vi.fn();
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose },
    });
    await flushPromises();
    expect(wrapper.find('.wbOverlay').exists()).toBe(true);
    expect(wrapper.find('.wbCanvas').exists()).toBe(true);
    await wrapper.find('.wbClear').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('wb', JSON.stringify({ action: 'clear' }));
    await wrapper.find('button.ibtn').trigger('click');
    expect(onClose).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('draws and publishes strokes', async () => {
    const features = useSessionFeaturesStore();
    features.setRoomDefault('whiteboard', true);
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
    });
    await flushPromises();
    const canvas = wrapper.find('.wbCanvas').element as HTMLCanvasElement;
    Object.defineProperty(canvas.parentElement, 'clientWidth', { value: 400, configurable: true });
    Object.defineProperty(canvas.parentElement, 'clientHeight', { value: 300, configurable: true });
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    canvas.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 10, clientY: 10, pointerId: 1, bubbles: true }),
    );
    canvas.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 30, clientY: 30, pointerId: 1, bubbles: true }),
    );
    canvas.dispatchEvent(
      new PointerEvent('pointerup', { clientX: 30, clientY: 30, pointerId: 1, bubbles: true }),
    );
    expect(cmdSpy).toHaveBeenCalledWith('wb', expect.stringContaining('stroke'));
    wrapper.unmount();
  });

  it('renders read-only canvas for guests without access', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.setHost('host');
    features.userGrants.guest = { notes: false, whiteboard: false, poll: false };
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
    });
    await flushPromises();
    expect(wrapper.find('.wbCanvas').classes()).toContain('readonly');
    expect(wrapper.find('.wbClear').exists()).toBe(false);
    expect(wrapper.find('.wbFloatingTools').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows pen tools and publishes the selected pen settings', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
    });
    await flushPromises();
    expect(wrapper.find('.wbFloatingTools').exists()).toBe(true);
    await wrapper.find('.wbColorTrigger').trigger('click');
    await wrapper.find('button.wbPreset[title="Red"]').trigger('click');
    await wrapper.find('.wbPenTrigger').trigger('click');
    await wrapper.findAll('.wbPenOption')[2].trigger('click');
    const canvas = wrapper.find('.wbCanvas').element as HTMLCanvasElement;
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    canvas.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 10, clientY: 10, pointerId: 1, bubbles: true }),
    );
    canvas.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 30, clientY: 30, pointerId: 1, bubbles: true }),
    );
    canvas.dispatchEvent(
      new PointerEvent('pointerup', { clientX: 30, clientY: 30, pointerId: 1, bubbles: true }),
    );
    expect(cmdSpy).toHaveBeenCalledWith(
      'wb',
      expect.stringMatching(/"color":"#dc2626".*"width":8/),
    );
    wrapper.unmount();
  });

  it('continues stroke on pointermove', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
    });
    await flushPromises();
    const canvas = wrapper.find('.wbCanvas').element as HTMLCanvasElement;
    canvas.setPointerCapture = vi.fn();
    canvas.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 8, clientY: 8, pointerId: 6, bubbles: true }),
    );
    canvas.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 16, clientY: 16, pointerId: 6, bubbles: true }),
    );
    wrapper.unmount();
  });

  it('discards a canceled stroke and lets the next pointer draw', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const send = vi.spyOn(getMediaEngineInstance(), 'sendCommand');
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
    });
    await flushPromises();
    const canvas = wrapper.find('.wbCanvas').element as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1280, 720));
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    const pointer = (type: string, pointerId: number, clientX: number) => {
      canvas.dispatchEvent(new PointerEvent(type, { pointerId, clientX, clientY: 5, bubbles: true }));
    };

    pointer('pointerdown', 7, 5);
    pointer('pointermove', 7, 15);
    pointer('pointercancel', 7, 15);
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(7);
    expect(features.whiteboardStrokes).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();

    pointer('pointerdown', 8, 20);
    pointer('pointercancel', 9, 40);
    pointer('pointermove', 8, 30);
    pointer('pointerup', 8, 30);
    expect(features.whiteboardStrokes).toHaveLength(1);
    expect(features.whiteboardStrokes[0].points.map((p) => p.x)).toEqual([20, 30]);
    expect(send).toHaveBeenCalledExactlyOnceWith('wb', expect.stringContaining('stroke'));
    wrapper.unmount();
  });

  it('ignores invalid pointer mapping', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    vi.spyOn(whiteboardCanvas, 'clientToCanvasPoint').mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
    });
    await flushPromises();
    const canvas = wrapper.find('.wbCanvas').element as HTMLCanvasElement;
    canvas.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 1, clientY: 1, pointerId: 4, bubbles: true }),
    );
    vi.mocked(whiteboardCanvas.clientToCanvasPoint).mockRestore();
    wrapper.unmount();
  });

  it('displays pending whiteboard changes queue and allows moderator to accept or reject', async () => {
    const features = useSessionFeaturesStore();
    features.panel = 'whiteboard';
    features.pendingModerationChanges = [
      {
        id: 'wb-mod-1',
        type: 'whiteboard',
        authorId: 'guest-1',
        authorName: 'Guest',
        payload: { id: 's-1', color: '#000', width: 2, points: [] },
        timestamp: Date.now(),
      },
    ];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvas() as never);
    const { wrapper } = await mountWithApp(WhiteboardOverlay, {
      props: { onClose: () => {} },
    });
    await flushPromises();

    const queue = wrapper.find('[data-testid="wb-mod-queue"]');
    expect(queue.exists()).toBe(true);
    expect(queue.text()).toContain('Guest');

    const acceptBtn = queue.find('.btnAccept');
    await acceptBtn.trigger('click');
    expect(features.pendingModerationChanges).toHaveLength(0);

    // Now test reject
    features.pendingModerationChanges = [
      {
        id: 'wb-mod-2',
        type: 'whiteboard',
        authorId: 'guest-2',
        authorName: 'Guest 2',
        payload: { id: 's-2', color: '#000', width: 2, points: [] },
        timestamp: Date.now(),
      },
    ];
    await flushPromises();
    const queue2 = wrapper.find('[data-testid="wb-mod-queue"]');
    const rejectBtn = queue2.find('.btnReject');
    await rejectBtn.trigger('click');
    expect(features.pendingModerationChanges).toHaveLength(0);

    wrapper.unmount();
  });
});
