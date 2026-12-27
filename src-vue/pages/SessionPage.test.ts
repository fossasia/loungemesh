import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { connectAndJoinTestConference } from '@/test/jitsiTestContext';
import { useLocalStore } from '@/stores/localStore';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import AppIcon from '@/components/ui/AppIcon.vue';
import SessionPage from './SessionPage.vue';
import { playUiSound } from '@/utils/uiSounds';
import { getMediaEngineInstance } from '@/services/mediaEngineSingleton';

vi.mock('@/utils/uiSounds', () => ({
  playUiSound: vi.fn(),
  resetUiSoundsForTests: vi.fn(),
}));

vi.mock('@/components/screenshare/SharedScreens.vue', () => ({
  __esModule: true,
  __v_isVNode: false,
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'SharedScreens',
  __name: 'SharedScreens',
  default: {
    name: 'SharedScreens',
    template: '<div class="shared-screens-mock" />',
  },
}));

vi.mock('@/components/chat/ChatPanel.vue', () => ({
  __esModule: true,
  __v_isVNode: false,
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'ChatPanel',
  __name: 'ChatPanel',
  default: {
    name: 'ChatPanel',
    template: '<div class="chat-stub" />',
  },
}));

vi.mock('@/components/stage/StagePresentation.vue', () => ({
  __esModule: true,
  __v_isVNode: false,
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'StagePresentation',
  __name: 'StagePresentation',
  default: {
    name: 'StagePresentation',
    template: '<div class="stage-presentation-stub" />',
  },
}));

vi.mock('@/components/session/SessionTools.vue', () => ({
  __esModule: true,
  __v_isVNode: false,
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'SessionTools',
  __name: 'SessionTools',
  default: {
    name: 'SessionTools',
    template: '<div class="session-tools-stub" />',
  },
}));

vi.mock('@/components/session/SessionFeaturePanels.vue', () => ({
  __esModule: true,
  __v_isVNode: false,
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'SessionFeaturePanels',
  __name: 'SessionFeaturePanels',
  default: {
    name: 'SessionFeaturePanels',
    template: '<div class="session-panels-stub" />',
  },
}));

vi.mock('@/components/session/LobbyOverlay.vue', () => ({
  __esModule: true,
  __v_isVNode: false,
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'LobbyOverlay',
  __name: 'LobbyOverlay',
  default: {
    name: 'LobbyOverlay',
    template: '<div />',
  },
}));

vi.mock('@/components/session/WhiteboardOverlay.vue', () => ({
  __esModule: true,
  __v_isVNode: false,
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'WhiteboardOverlay',
  __name: 'WhiteboardOverlay',
  default: {
    name: 'WhiteboardOverlay',
    template: '<div />',
  },
}));

vi.mock('@/components/stage/StagePreviewDialog.vue', () => ({
  __esModule: true,
  __v_isVNode: false,
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'StagePreviewDialog',
  __name: 'StagePreviewDialog',
  default: {
    name: 'StagePreviewDialog',
    template: '<button class="stage-preview-dialog-stub" @click="$emit(\'close\')">Close Dialog</button>',
  },
}));

/** Stub async SessionPage children so imports do not finish after test teardown. */
const sessionStubs = {
  LocalStoreLogic: { template: '<div />' },
  JitsiConnection: { template: '<div />' },
  PanWrapper: { template: '<div><slot /></div>' },
  Room: { template: '<div><slot /></div>' },
  RemoteUsers: { template: '<div />' },
  LocalUser: { template: '<div />' },
  ScreenshareButton: { template: '<div />' },
  StagePresentation: { template: '<div class="stage-presentation-stub" />' },
  ZoomControls: { template: '<div class="zoom-stub" />' },
  SessionTools: { template: '<div class="session-tools-stub" />' },
  SessionFeaturePanels: { template: '<div class="session-panels-stub" />' },
  LobbyOverlay: { template: '<div />' },
  ChatPanel: { template: '<div class="chat-stub" />' },
  WhiteboardOverlay: { template: '<div />' },
};

describe('SessionPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const features = useSessionFeaturesStore();
    features.configLoaded = true;
    features.lobbyEnabled = false;
  });

  afterEach(async () => {
    await flushPromises();
  });

  it('hides shared screens while stage mode is active', async () => {
    const features = useSessionFeaturesStore();
    features.stageOccupantId = 'presenter';
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    expect(wrapper.find('.shared-screens-mock').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the stage view for everyone, including the occupant', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('presenter');
    features.stageOccupantId = 'presenter';
    local.onStage = true;
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    expect(wrapper.find('.stage-presentation-stub').exists()).toBe(true);
    wrapper.unmount();

    local.setMyID('viewer');
    features.stageOccupantId = 'presenter';
    const audience = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    expect(audience.wrapper.find('.stage-presentation-stub').exists()).toBe(true);
    audience.wrapper.unmount();
  });

  it('hides moderator control for non-host participants', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('guest');
    features.setHost('host');
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: {
        stubs: {
          ...sessionStubs,
          ChatPanel: { template: '<div class="chat-stub" />' },
          StagePresentation: { template: '<div />' },
          SessionTools: { template: '<div />' },
          SessionFeaturePanels: { template: '<div />' },
          LobbyOverlay: { template: '<div />' },
        },
      },
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="Moderator"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows moderator control to the right of chat for hosts', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: {
        stubs: {
          ...sessionStubs,
          ChatPanel: { template: '<div class="chat-stub" />' },
          StagePresentation: { template: '<div />' },
          SessionTools: { template: '<div />' },
          SessionFeaturePanels: { template: '<div />' },
          LobbyOverlay: { template: '<div />' },
        },
      },
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="Moderator"]').exists()).toBe(true);
    await wrapper.find('[aria-label="Moderator"]').trigger('click');
    expect(features.panel).toBe('moderator');
    wrapper.unmount();
  });

  it('dismisses the host leave dialog on cancel', async () => {
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    local.setMyID('host');
    features.setHost('host');
    const { wrapper, router } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    const push = vi.spyOn(router, 'push');
    await wrapper.find('.btn-leave-call').trigger('click');
    expect(wrapper.find('.leaveCard').exists()).toBe(true);
    await wrapper.find('.leaveCard .btn.cancel').trigger('click');
    await flushPromises();
    expect(wrapper.find('.leaveCard').exists()).toBe(false);
    expect(push).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('shows mic state and leaves session', async () => {
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    local.setMyID('host');
    local.mute = false;
    local.onStage = true;
    features.isVerifiedHost = true;
    features.setHost('host');

    const { wrapper, router } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: {
        stubs: {
          ...sessionStubs,
          ChatPanel: { template: '<div />' },
          StagePresentation: { template: '<div />' },
          SessionTools: { template: '<div />' },
          SessionFeaturePanels: { template: '<div />' },
          LobbyOverlay: { template: '<div />' },
        },
      },
    });
    await flushPromises();
    expect(features.isHost).toBe(true);
    expect(wrapper.findAllComponents(AppIcon).length).toBeGreaterThan(0);

    const push = vi.spyOn(router, 'push');
    const stopSpy = vi.spyOn(local, 'stopAllLocalMedia');
    await wrapper.find('[aria-label="Mute"]').trigger('click');
    await wrapper.find('.btn-leave-call').trigger('click');
    await flushPromises();
    await wrapper.find('.leaveCard .btn.leave').trigger('click');
    expect(stopSpy).toHaveBeenCalled();
    await flushPromises();
    expect(push).toHaveBeenCalledWith('/');
    wrapper.unmount();
    await flushPromises();
  });

  it('marks intentional leave before disconnect and still navigates if teardown throws', async () => {
    const { useReconnectStore } = await import('@/stores/reconnectStore');
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    const reconnect = useReconnectStore();
    features.setHost('someone-else');

    const { wrapper, router } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();

    const push = vi.spyOn(router, 'push');
    vi.spyOn(local, 'stopAllLocalMedia').mockRejectedValueOnce(new Error('device release error'));
    const engine = getMediaEngineInstance();
    vi.spyOn(engine, 'leaveRoom').mockImplementationOnce(() => {
      throw new Error('leaveRoom failed');
    });

    await wrapper.find('.btn-leave-call').trigger('click');
    await flushPromises();

    expect(reconnect.isIntentionalLeave).toBe(true);
    engine.emit('disconnected');
    expect(reconnect.phase).toBe('online');
    expect(push).toHaveBeenCalledWith('/');

    wrapper.unmount();
    await flushPromises();
  });

  it('leaves immediately for non-host participants without the dialog', async () => {
    await connectAndJoinTestConference();
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    features.setHost('someone-else');
    const { wrapper, router } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    const push = vi.spyOn(router, 'push');
    const stopSpy = vi.spyOn(local, 'stopAllLocalMedia');
    await wrapper.find('.btn-leave-call').trigger('click');
    expect(wrapper.find('.leaveCard').exists()).toBe(false);
    expect(stopSpy).toHaveBeenCalled();
    await flushPromises();
    expect(push).toHaveBeenCalledWith('/');
    wrapper.unmount();
    await flushPromises();
  });

  it('shows recording controls in the footer and leave export for hosts', async () => {
    const local = useLocalStore();
    local.setMyID('host');
    useSessionFeaturesStore().setHost('host');
    const savedRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
    const savedCapture = HTMLCanvasElement.prototype.captureStream;
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = function MockRecorder() {} as never;
    HTMLCanvasElement.prototype.captureStream = function () {
      return {} as MediaStream;
    } as never;

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="Record session"]').exists()).toBe(true);
    expect(wrapper.find('.qualityPicker').exists()).toBe(true);
    await wrapper.find('.btn-leave-call').trigger('click');
    await flushPromises();
    const recordingExport = wrapper
      .findAll('.leaveCard .export')
      .find((btn) => btn.text().includes('Recording'));
    expect(recordingExport?.find('.ext').text()).toBe('.mp4');
    wrapper.unmount();

    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = savedRecorder;
    if (savedCapture) HTMLCanvasElement.prototype.captureStream = savedCapture;
    else delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream;
  });


  it('handles missing route id param', async () => {
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/session/:id?', name: 'session-opt', component: SessionPage, props: true }],
    });
    await router.push('/session');
    await router.isReady();
    const { wrapper } = await mountWithApp(SessionPage, {
      router,
      props: { id: '' },
      global: { stubs: sessionStubs },
    });
    expect(wrapper.exists()).toBe(true);
    wrapper.unmount();
  });

  it('toggles camera from the footer control', async () => {
    const local = useLocalStore();
    local.cameraOff = false;
    const toggleSpy = vi.spyOn(local, 'toggleCamera').mockResolvedValue(undefined);
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    await wrapper.find('[aria-label="Turn off camera"]').trigger('click');
    expect(toggleSpy).toHaveBeenCalled();
    wrapper.unmount();
    await flushPromises();
  });

  it('shows camera-on label when camera is off', async () => {
    const local = useLocalStore();
    local.cameraOff = true;
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="Turn on camera"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows unmute label when muted', async () => {
    const local = useLocalStore();
    local.mute = true;
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: {
        stubs: {
          ...sessionStubs,
          ChatPanel: { template: '<div />' },
          StagePresentation: { template: '<div />' },
          SessionTools: { template: '<div />' },
          SessionFeaturePanels: { template: '<div />' },
          LobbyOverlay: { template: '<div />' },
        },
      },
    });
    await flushPromises();
    expect(wrapper.html()).toContain('Unmute');
    wrapper.unmount();
  });

  it('falls back to props id when route param is missing', async () => {
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/session/:id?', name: 'session-opt', component: SessionPage, props: true }],
    });
    await router.push('/session');
    await router.isReady();
    const { wrapper } = await mountWithApp(SessionPage, {
      router,
      props: { id: 'props-room' },
      global: {
        stubs: {
          ...sessionStubs,
          Room: { props: ['identifier'], template: '<div class="room-id">{{ identifier }}</div>' },
        },
      },
    });
    await flushPromises();
    expect(wrapper.find('.room-id').text()).toBe('props-room');
    wrapper.unmount();
  });

  it('passes route id into the room', async () => {
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/test-room',
      props: { id: 'test-room' },
      global: {
        stubs: {
          ...sessionStubs,
          Room: { props: ['identifier'], template: '<div class="room-id">{{ identifier }}</div>' },
        },
      },
    });
    await flushPromises();
    expect(wrapper.find('.room-id').text()).toBe('test-room');
    wrapper.unmount();
  });

  it('closes the whiteboard overlay from the session page', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.panel = 'whiteboard';
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: {
        stubs: {
          ...sessionStubs,
          ChatPanel: { template: '<div />' },
          StagePresentation: { template: '<div />' },
          WhiteboardOverlay: {
            props: ['onClose'],
            template: '<button class="wb-close" @click="onClose()">Close</button>',
          },
        },
      },
    });
    await flushPromises();
    await wrapper.find('.wb-close').trigger('click');
    expect(features.panel).toBe('');
    wrapper.unmount();
  });

  it('resets viewport when route id changes', async () => {
    const local = useLocalStore();
    const resetSpy = vi.spyOn(local, 'resetViewportForRoom');
    const { wrapper, router } = await mountWithApp(SessionPage, {
      route: '/session/room-a',
      props: { id: 'room-a' },
      global: {
        stubs: {
          ChatPanel: { template: '<div />' },
          StagePresentation: { template: '<div />' },
          ...sessionStubs,
        },
      },
    });
    await flushPromises();
    await router.push('/session/room-b');
    await flushPromises();
    expect(resetSpy).toHaveBeenCalled();
    resetSpy.mockRestore();
    wrapper.unmount();
  });

  it('plays persistent invitation sound when stageInvitationPending is true', async () => {
    vi.mocked(playUiSound).mockClear();
    vi.useFakeTimers();

    const features = useSessionFeaturesStore();
    features.stageInvitationPending = false;

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();

    expect(playUiSound).not.toHaveBeenCalled();

    features.stageInvitationPending = true;
    await flushPromises();

    expect(playUiSound).toHaveBeenLastCalledWith('stageInvite');
    expect(playUiSound).toHaveBeenCalledTimes(1);

    // Fast-forward time
    vi.advanceTimersByTime(4000);
    expect(playUiSound).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(4000);
    expect(playUiSound).toHaveBeenCalledTimes(3);

    features.stageInvitationPending = false;
    await flushPromises();

    vi.advanceTimersByTime(4000);
    expect(playUiSound).toHaveBeenCalledTimes(3); // should stop playing

    vi.useRealTimers();
    wrapper.unmount();
  });

  it('renders stageToast when stageMessage is set', async () => {
    const features = useSessionFeaturesStore();
    features.stageMessage = 'Stage message toast text';
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    const toast = wrapper.find('.stageToast');
    expect(toast.exists()).toBe(true);
    expect(toast.text()).toBe('Stage message toast text');
    
    // Clear it
    features.stageMessage = '';
    await flushPromises();
    expect(wrapper.find('.stageToast').exists()).toBe(false);
    wrapper.unmount();
  });

  it('loads async components when not stubbed', async () => {
    const features = useSessionFeaturesStore();
    // Enable stage presentation, whiteboard, and stage preview dialog to trigger all loaders
    features.stageOccupantId = 'someone';
    features.panel = 'whiteboard';
    features.stageInvitationPending = true;

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: {
        stubs: {
          LocalStoreLogic: true,
          JitsiConnection: true,
          PanWrapper: true,
          Room: true,
          RemoteUsers: true,
          LocalUser: true,
          ScreenshareButton: true,
          ChatPanel: true,
        }
      }
    });
    await flushPromises();
    wrapper.unmount();
  });

  it('covers all LeaveDialog event handlers and stageBtn toggle on SessionPage', async () => {
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    local.setMyID('host');
    features.setHost('host');

    // Mock URL object creation APIs
    const createObjectURL = window.URL.createObjectURL;
    const revokeObjectURL = window.URL.revokeObjectURL;
    window.URL.createObjectURL = vi.fn(() => 'blob:url');
    window.URL.revokeObjectURL = vi.fn();

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();

    // 1. Trigger stageBtn click
    features.stageInvitationPending = true;
    await flushPromises();
    expect(wrapper.vm.showStagePreviewDialog).toBe(true);
    await wrapper.find('.stageBtn').trigger('click');
    expect(wrapper.vm.showStagePreviewDialog).toBe(false);
    await wrapper.find('.stageBtn').trigger('click');
    expect(wrapper.vm.showStagePreviewDialog).toBe(true);

    // 2. Show LeaveDialog
    await wrapper.find('.btn-leave-call').trigger('click');
    await flushPromises();

    const leaveDialog = wrapper.findComponent({ name: 'LeaveDialog' });
    expect(leaveDialog.exists()).toBe(true);

    // 3. Emit all event handlers
    leaveDialog.vm.$emit('export-notes');
    leaveDialog.vm.$emit('export-whiteboard');
    leaveDialog.vm.$emit('export-recording');
    leaveDialog.vm.$emit('toggle-recording', '720p');
    leaveDialog.vm.$emit('update:quality', '480p');
    leaveDialog.vm.$emit('cancel');

    await flushPromises();
    wrapper.unmount();

    // Restore URL mocks
    window.URL.createObjectURL = createObjectURL;
    window.URL.revokeObjectURL = revokeObjectURL;
  });

  it('covers remaining template logic (StagePreviewDialog close, stage presentation, panel backdrop click, and record settings)', async () => {
    const local = useLocalStore();
    const features = useSessionFeaturesStore();

    // Set up state. stageInvitationPending=true with isLocalStageOccupant=false triggers showStagePreviewDialog=true.
    local.setMyID('host');
    features.setHost('host');
    local.onStage = false;
    features.stageOccupantId = '';
    features.stageInvitationPending = false;
    features.panel = 'moderator'; // renders panelBackdrop

    // Mock MediaRecorder support for SessionRecordButton
    const savedRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
    const savedCapture = HTMLCanvasElement.prototype.captureStream;
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = function MockRecorder() {} as never;
    HTMLCanvasElement.prototype.captureStream = function () {
      return {} as MediaStream;
    } as never;

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: {
        stubs: {
          ...sessionStubs,
          StagePreviewDialog: {
            template: '<button class="stage-preview-dialog-stub" @click="$emit(\'close\')">Close Dialog</button>'
          }
        }
      },
    });
    await flushPromises();

    // Trigger watcher to show StagePreviewDialog
    features.stageInvitationPending = true;
    await flushPromises();

    // Verify backdrop exists and click it to dismiss panel
    const backdrop = wrapper.find('.panelBackdrop');
    expect(backdrop.exists()).toBe(true);
    await backdrop.trigger('click');
    expect(features.panel).toBe('');

    // Click close on StagePreviewDialog stub to emit close event
    const dialogCloseBtn = wrapper.find('.stage-preview-dialog-stub');
    expect(dialogCloseBtn.exists()).toBe(true);
    await dialogCloseBtn.trigger('click');
    expect(wrapper.vm.showStagePreviewDialog).toBe(false);

    // Set stage mode active to render StagePresentation
    local.onStage = true;
    features.stageOccupantId = 'host';
    await flushPromises();
    expect(wrapper.find('.stage-presentation-stub').exists()).toBe(true);

    // Verify SessionRecordButton is rendered and interact with it
    const recordBtn = wrapper.find('[aria-label="Record session"]');
    expect(recordBtn.exists()).toBe(true);
    await recordBtn.trigger('click'); // triggers @toggle

    const select = wrapper.find('.qualityPicker');
    expect(select.exists()).toBe(true);
    (select.element as HTMLSelectElement).value = '480p';
    await select.trigger('change'); // triggers v-model update
    expect(wrapper.vm.selectedQuality).toBe('480p');

    wrapper.unmount();
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = savedRecorder;
    if (savedCapture) HTMLCanvasElement.prototype.captureStream = savedCapture;
    else delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream;
  });

  it('renders single lobby waiting-room menu for host/moderator and handles admit/deny', async () => {
    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    features.lobbyWaiting = [
      { id: 'guest-1', name: 'Bob', email: 'bob@example.com', reason: 'To present' }
    ];

    const cmdSpy = vi.spyOn(getMediaEngineInstance(), 'sendCommand');

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();

    // Floating banner must not duplicate Admit/Deny controls
    expect(wrapper.find('.gmeetLobbyBanner').exists()).toBe(false);

    // Click trigger to open dropdown
    const trigger = wrapper.find('.lobbyMenuBtn');
    expect(trigger.exists()).toBe(true);
    expect(trigger.classes()).toContain('hasWaiters');
    expect(wrapper.find('.lobbyBadge').text()).toBe('1');
    await trigger.trigger('click');

    // Check dropdown render
    const dropdown = wrapper.find('.lobbyDropdownCard');
    expect(dropdown.exists()).toBe(true);
    expect(dropdown.text()).toContain('Bob');
    expect(dropdown.text()).toContain('bob@example.com');
    expect(dropdown.text()).toContain('To present');

    // Click Admit
    await dropdown.find('.btnAdmit').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"action":"approve"'));
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"id":"guest-1"'));

    // Reset lobby wait for reject test
    features.lobbyWaiting = [
      { id: 'guest-2', name: 'Alice' }
    ];
    await flushPromises();

    // Click Deny
    await wrapper.find('.btnDeny').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"action":"reject"'));
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"id":"guest-2"'));

    // Test dropdown admit all when multiple waiters exist
    features.lobbyWaiting = [
      { id: 'guest-3', name: 'Charlie' },
      { id: 'guest-4', name: 'Dave' },
    ];
    await flushPromises();
    expect(wrapper.find('.gmeetLobbyBanner').exists()).toBe(false);
    const dropdownAdmitAll = wrapper.find('.btnDropdownAdmitAll');
    expect(dropdownAdmitAll.exists()).toBe(true);
    await dropdownAdmitAll.trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"id":"guest-3"'));
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"id":"guest-4"'));

    // Test dropdown empty state when no waiters
    features.lobbyWaiting = [];
    await flushPromises();
    expect(wrapper.find('.lobbyEmptyState').exists()).toBe(true);

    // Test moderator role badge
    features.setHost('someone-else');
    features.isVerifiedHost = false;
    features.isVerifiedModerator = true;
    await flushPromises();
    expect(wrapper.find('.headerRoleBadge .badgeInner.mod').exists()).toBe(true);

    wrapper.unmount();
  });

  it('shows participants control for attendee and toggles participants panel', async () => {
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    local.setMyID('guest');
    features.setHost('host');

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();

    const participantsBtn = wrapper.find('[aria-label="Participants"]');
    expect(participantsBtn.exists()).toBe(true);
    await participantsBtn.trigger('click');
    expect(features.panel).toBe('participants');

    wrapper.unmount();
  });

  it('renders pending moderation banner and approves/rejects changes', async () => {
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    local.setMyID('host');
    features.setHost('host');

    features.pendingModerationChanges = [
      {
        id: 'mod-1',
        type: 'whiteboard',
        authorId: 'guest-1',
        authorName: 'Guest 1',
        payload: { id: 's1', points: [] },
        timestamp: Date.now(),
      },
      {
        id: 'mod-2',
        type: 'notes',
        authorId: 'guest-2',
        authorName: 'Guest 2',
        payload: 'test notes',
        timestamp: Date.now(),
      },
    ];

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();

    const banner = wrapper.find('[data-testid="mod-pending-banner"]');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('Whiteboard');
    expect(banner.text()).toContain('Guest 1');

    const acceptBtn = banner.find('.btnAccept');
    await acceptBtn.trigger('click');
    expect(features.pendingModerationChanges).toHaveLength(1);

    const rejectBtn = banner.find('.btnReject');
    await rejectBtn.trigger('click');
    expect(features.pendingModerationChanges).toHaveLength(0);

    wrapper.unmount();
  });

  it('reflects locked mic and camera states on footer controls, header status pill, and role sync', async () => {
    const local = useLocalStore();
    const features = useSessionFeaturesStore();
    const conference = useConferenceStore();
    const engine = getMediaEngineInstance();
    const propSpy = vi.spyOn(engine, 'setLocalParticipantProperty');
    const cmdSpy = vi.spyOn(engine, 'sendCommand');

    local.setMyID('guest-1');
    features.setHost('host-1');
    features.configLoaded = false;

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();

    // Header shows Connecting… before configLoaded or while joining, In lobby when blocked, and hides Attendee badge once open
    features.configLoaded = false;
    await flushPromises();
    expect(wrapper.find('.headerRoleBadge .badgeInner.connecting').text()).toContain('Connecting');

    features.configLoaded = true;
    features.lobbyEnabled = true;
    await flushPromises();
    expect(wrapper.find('.headerRoleBadge .badgeInner.lobby').text()).toContain('In lobby');

    features.lobbyEnabled = false;
    conference.isJoined = false;
    conference.isJoining = true;
    await flushPromises();
    expect(wrapper.find('.headerRoleBadge .badgeInner.connecting').text()).toContain('Connecting');

    conference.isJoining = false;
    conference.isJoined = true;
    await flushPromises();
    expect(wrapper.find('.headerRoleBadge').exists()).toBe(false);
    expect(propSpy).toHaveBeenCalledWith('role', 'attendee');

    // Active unlocked camera and mic vs moderator-locked camera and mic
    local.cameraOff = false;
    local.mute = false;
    await flushPromises();
    expect(wrapper.find('[aria-label="Turn off camera"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="Mute"]').exists()).toBe(true);

    features.setMediaLock('guest-1', { mic: true, camera: true });
    await flushPromises();
    expect(wrapper.find('[aria-label="Camera locked"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="Mic locked"]').exists()).toBe(true);

    // Host admission with controlEmail populated attaches email
    local.setMyID('host-1');
    features.hostEmail = 'host@example.com';
    features.lobbyWaiting = [{ id: 'w1', name: 'Waiter 1' }];
    await flushPromises();
    await wrapper.find('.lobbyMenuBtn').trigger('click');
    await wrapper.find('.lobbyDropdownCard .btnAdmit').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"email":"host@example.com"'));

    features.lobbyWaiting = [{ id: 'w2', name: 'Waiter 2' }];
    await flushPromises();
    await wrapper.find('.lobbyDropdownCard .btnDeny').trigger('click');
    expect(cmdSpy).toHaveBeenCalledWith('lobby', expect.stringContaining('"id":"w2"'));

    wrapper.unmount();
  });

  it('exposes Lobby menu with Add and Share controls inside the lobby for host and moderators, hidden from attendees', async () => {
    const local = useLocalStore();
    const features = useSessionFeaturesStore();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    // Attendee does not see lobby menu or invite/share controls
    local.setMyID('guest-1');
    features.setHost('host-1');
    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="quick-add-attendee-btn"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quick-share-link-btn"]').exists()).toBe(false);
    expect(wrapper.find('.lobbyMenuBtn').exists()).toBe(false);

    // Moderator sees only the Lobby button in the top-right bar, with Add and Share inside the lobby dropdown
    features.isVerifiedModerator = true;
    await flushPromises();
    expect(wrapper.find('[data-testid="quick-add-attendee-btn"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="quick-share-link-btn"]').exists()).toBe(false);

    const lobbyBtn = wrapper.find('.lobbyMenuBtn');
    expect(lobbyBtn.exists()).toBe(true);
    await lobbyBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(true);
    expect(wrapper.find('[data-testid="lobby-add-btn"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="lobby-share-btn"]').exists()).toBe(true);

    // Clicking Add inside the lobby expands the invite form without opening Moderator Controls
    await wrapper.find('[data-testid="lobby-add-btn"]').trigger('click');
    await flushPromises();
    expect(features.panel).toBe('');
    expect(wrapper.find('[data-testid="lobby-invite-form"]').exists()).toBe(true);

    // Clicking Share inside the lobby expands the share card and copies the meeting link
    await wrapper.find('[data-testid="lobby-share-btn"]').trigger('click');
    await flushPromises();
    expect(features.panel).toBe('');
    expect(wrapper.find('[data-testid="lobby-share-card"]').exists()).toBe(true);
    await wrapper.find('[data-testid="lobby-copy-link-btn"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/session/loungemesh'));

    // Closing and reopening the Lobby dropdown resets the expanded action pane
    await lobbyBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(false);

    // Pointerdown outside while closed is a no-op
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(false);

    await lobbyBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(true);
    expect(wrapper.find('[data-testid="lobby-invite-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="lobby-share-card"]').exists()).toBe(false);

    // Clicking inside the lobby dropdown keeps it open
    await wrapper.find('[data-testid="lobby-add-btn"]').trigger('click');
    await flushPromises();
    wrapper.find('.lobbyDropdownCard').element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(true);
    expect(wrapper.find('[data-testid="lobby-invite-form"]').exists()).toBe(true);

    // Clicking anywhere outside the lobby dropdown closes it and unmounts the pane
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(false);

    // Pressing Escape inside the lobby menu closes it too
    await lobbyBtn.trigger('click');
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(true);
    await wrapper.find('.lobbyMenuContainer').trigger('keydown.esc');
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(false);

    // Pointerdown after role demotion unmounts lobbyMenuRef hits the optional-chaining guard cleanly
    await lobbyBtn.trigger('click');
    await flushPromises();
    features.isVerifiedModerator = false;
    await flushPromises();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await flushPromises();
    expect(wrapper.find('.lobbyDropdownCard').exists()).toBe(false);

    wrapper.unmount();
  });

  it('resolves room name from store fallback when route param and prop are empty', async () => {
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/session/:id?', name: 'session-opt', component: SessionPage, props: true }],
    });
    await router.push('/session');
    await router.isReady();

    const features = useSessionFeaturesStore();
    features.isVerifiedModerator = true;
    features.currentRoomName = 'fallback-room';

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { mount } = await import('@vue/test-utils');
    const { getActivePinia } = await import('pinia');
    const wrapper = mount(SessionPage, {
      props: { id: '' },
      global: {
        plugins: [getActivePinia()!, router],
        stubs: {
          teleport: true,
          LocalStoreLogic: true,
          JitsiConnection: true,
          ...sessionStubs,
        },
      },
    });
    await flushPromises();
    await wrapper.find('.lobbyMenuBtn').trigger('click');
    await flushPromises();
    await wrapper.find('[data-testid="lobby-share-btn"]').trigger('click');
    await flushPromises();
    await wrapper.find('[data-testid="lobby-copy-link-btn"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/session/fallback-room'));
    wrapper.unmount();
  });

  it('shows 15-minute warning banner with remaining time and closes room at 8h / scheduled limit', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const local = useLocalStore();
    const conf = useConferenceStore();
    const features = useSessionFeaturesStore();

    const stopMediaSpy = vi.spyOn(local, 'stopAllLocalMedia').mockResolvedValue();
    const leaveConfSpy = vi.spyOn(conf, 'leaveConference');

    const { wrapper, router } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });
    const pushSpy = vi.spyOn(router, 'push').mockResolvedValue();

    // More than 15m remaining -> no warning banner
    features.meetingEnforceLimit = false;
    features.meetingDeadlineMs = now + 16 * 60 * 1000;
    await flushPromises();
    expect(wrapper.find('[data-testid="meeting-limit-banner"]').exists()).toBe(false);

    // Advance 1 minute -> enters 15-minute warning window
    await vi.advanceTimersByTimeAsync(60 * 1000);
    await flushPromises();
    const banner = wrapper.find('[data-testid="meeting-limit-banner"]');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('15m 00s');

    // Advance 14m 59s -> 1s left
    await vi.advanceTimersByTimeAsync(14 * 60 * 1000 + 59 * 1000);
    await flushPromises();
    expect(wrapper.find('[data-testid="meeting-limit-banner"]').text()).toContain('1s');

    // Advance final 1s -> closes room for everyone and shows 8-hour limit notice
    await vi.advanceTimersByTimeAsync(1000);
    await flushPromises();
    expect(stopMediaSpy).toHaveBeenCalled();
    expect(leaveConfSpy).toHaveBeenCalled();
    const endedScreen = wrapper.find('[data-testid="meeting-ended-screen"]');
    expect(endedScreen.exists()).toBe(true);
    expect(endedScreen.text()).toContain('8-hour time limit');

    // Return Home routes to /
    await wrapper.find('[data-testid="btn-limit-home"]').trigger('click');
    expect(pushSpy).toHaveBeenCalledWith('/');

    wrapper.unmount();
    vi.useRealTimers();
  });

  it('closes immediately for enforced scheduled limit when past deadline or on visibility wake', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    vi.spyOn(local, 'stopAllLocalMedia').mockResolvedValue();

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });

    // Scheduled enforced limit 30s away
    features.meetingEnforceLimit = true;
    features.meetingDeadlineMs = now + 30_000;
    await flushPromises();
    expect(wrapper.find('[data-testid="meeting-limit-banner"]').exists()).toBe(true);

    // Dismissing the warning hides the banner without stopping auto-close
    await wrapper.find('[data-testid="meeting-limit-dismiss"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="meeting-limit-banner"]').exists()).toBe(false);

    // Simulate laptop sleep past deadline, then visibilitychange -> visible
    vi.setSystemTime(now + 60_000);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();

    const endedScreen = wrapper.find('[data-testid="meeting-ended-screen"]');
    expect(endedScreen.exists()).toBe(true);
    expect(endedScreen.text()).toContain('scheduled time limit');

    // Double close guard & visibilitychange while ended is a no-op
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();

    // Navigating to a new session ID resets the ended screen
    await wrapper.setProps({ id: 'next-room' });
    await flushPromises();
    expect(wrapper.find('[data-testid="meeting-ended-screen"]').exists()).toBe(false);

    // Periodic timing refresh interval fires when active
    const refreshSpy = vi.spyOn(features, 'refreshMeetingTiming').mockResolvedValue();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(refreshSpy).toHaveBeenCalledWith('next-room');

    wrapper.unmount();
    vi.useRealTimers();
  });

  it('keeps recording download available on the meeting-ended screen', async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const savedRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
    const savedAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;
    const savedCapture = HTMLCanvasElement.prototype.captureStream;
    const savedCtx = HTMLCanvasElement.prototype.getContext;
    (globalThis as { AudioContext?: unknown }).AudioContext = class MockAudioContext {
      createMediaStreamDestination() { return { stream: { getAudioTracks: () => [] } }; }
      createMediaStreamSource() { return { connect: () => {} }; }
      close() { return Promise.resolve(); }
    } as never;
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = class MockRecorder {
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      state = 'inactive';
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['rec'], { type: 'video/mp4' }) });
        this.onstop?.();
      }
    } as never;
    HTMLCanvasElement.prototype.captureStream = function () {
      return { getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    } as never;
    HTMLCanvasElement.prototype.getContext = function () {
      return { fillRect: () => {}, drawImage: () => {}, fillText: () => {} } as unknown as CanvasRenderingContext2D;
    } as never;

    const features = useSessionFeaturesStore();
    const local = useLocalStore();
    local.setMyID('host');
    features.setHost('host');
    vi.spyOn(local, 'stopAllLocalMedia').mockResolvedValue();

    const { wrapper } = await mountWithApp(SessionPage, {
      route: '/session/loungemesh',
      props: { id: 'loungemesh' },
      global: { stubs: sessionStubs },
    });

    await wrapper.find('.btn-leave-call').trigger('click');
    await flushPromises();
    const leaveDialog = wrapper.findComponent({ name: 'LeaveDialog' });
    leaveDialog.vm.$emit('toggle-recording', '720p');
    leaveDialog.vm.$emit('cancel');
    await flushPromises();

    features.meetingDeadlineMs = now + 1000;
    await vi.advanceTimersByTimeAsync(1000);
    await flushPromises();

    const downloadBtn = wrapper.find('[data-testid="btn-limit-download-recording"]');
    expect(downloadBtn.exists()).toBe(true);
    await downloadBtn.trigger('click');
    await flushPromises();

    wrapper.unmount();
    vi.useRealTimers();
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = savedRecorder;
    (globalThis as { AudioContext?: unknown }).AudioContext = savedAudioContext;
    if (savedCapture) HTMLCanvasElement.prototype.captureStream = savedCapture;
    else delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream;
    HTMLCanvasElement.prototype.getContext = savedCtx;
  });
});


