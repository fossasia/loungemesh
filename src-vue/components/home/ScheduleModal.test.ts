import { nextTick } from 'vue';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ScheduleModal, { type ScheduledMeeting } from './ScheduleModal.vue';
import { useAuthStore } from '@/stores/authStore';

vi.mock('@/components/session/NotesEditor.vue', () => ({
  default: {
    name: 'NotesEditor',
    props: ['modelValue', 'placeholder'],
    template: '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
}));

function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('ScheduleModal', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
    vi.stubGlobal('localStorage', createLocalStorageMock());
  });

  it('offers durations up to 8 hours with Enforce limit off by default', () => {
    const wrapper = mount(ScheduleModal);
    const options = wrapper.findAll('#meetDuration option').map((o) => Number(o.element.getAttribute('value') ?? (o.element as HTMLOptionElement).value));
    expect(options).toContain(15);
    expect(options).toContain(480);
    expect(Math.max(...options)).toBe(480);

    const enforceCheckbox = wrapper.find('#meetEnforceLimit').element as HTMLInputElement;
    expect(enforceCheckbox.checked).toBe(false);
  });

  it('submits enforceLimit and duration up to 8 hours on create', async () => {
    const auth = useAuthStore();
    auth.user = null;
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchSpy);

    const future = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const futureDate = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-${String(future.getDate()).padStart(2, '0')}`;

    const wrapper = mount(ScheduleModal);
    await wrapper.find('#meetTitle').setValue('All-day Workshop');
    await wrapper.find('#meetDate').setValue(futureDate);
    await wrapper.find('#meetTime').setValue('09:00');
    await wrapper.find('#meetDuration').setValue('480');
    await wrapper.find('#meetEnforceLimit').setValue(true);
    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/meetings',
      expect.objectContaining({
        method: 'POST',
      }),
    );
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.enforceLimit).toBe(true);
    const diffMs = new Date(body.endTime).getTime() - new Date(body.startTime).getTime();
    expect(diffMs).toBe(8 * 60 * 60 * 1000);
  });

  it('preserves enforceLimit when editing an existing meeting and rejects > 8h', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchSpy);

    const meeting: ScheduledMeeting = {
      id: 'm-1',
      title: 'Sync',
      roomName: 'sync-room',
      startTime: '2026-12-10T10:00:00.000Z',
      endTime: '2026-12-10T11:00:00.000Z',
      enforceLimit: true,
      recurrence: 'NONE',
      hostId: 'h-1',
    };

    const wrapper = mount(ScheduleModal, { props: { meeting } });
    await flushPromises();
    expect((wrapper.find('#meetEnforceLimit').element as HTMLInputElement).checked).toBe(true);

    // Force invalid >8h duration via component vm and verify submission is blocked
    (wrapper.vm as unknown as { duration: number }).duration = 600;
    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('cannot exceed 8 hours');

    // Valid edit preserves enforceLimit via PUT
    (wrapper.vm as unknown as { duration: number }).duration = 60;
    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();
    expect(fetchSpy).toHaveBeenCalledWith('/api/meetings/m-1', expect.objectContaining({ method: 'PUT' }));
    const putBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(putBody.enforceLimit).toBe(true);
  });

  it('includes a custom duration option when editing a non-standard saved duration', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchSpy);

    const meeting: ScheduledMeeting = {
      id: 'm-2',
      title: 'Custom Sync',
      roomName: 'custom-sync',
      startTime: '2026-12-10T10:00:00.000Z',
      endTime: '2026-12-10T10:37:00.000Z',
      enforceLimit: true,
      recurrence: 'NONE',
      hostId: 'h-1',
    };

    const wrapper = mount(ScheduleModal, { props: { meeting } });
    await flushPromises();

    const options = wrapper.findAll('#meetDuration option').map((o) => o.attributes('value'));
    expect(options).toContain('37');
    expect((wrapper.find('#meetDuration').element as HTMLSelectElement).value).toBe('37');

    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();
    const putBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(new Date(putBody.endTime).getTime() - new Date(putBody.startTime).getTime()).toBe(37 * 60 * 1000);
  });

  it('initializes lobbyForm from meeting.configs and omits room config overrides on title-only edit', async () => {
    localStorage.setItem(
      'loungemesh:meeting_defaults',
      JSON.stringify({
        lobbyForm: 'name',
        lobbyEnabled: true,
        stagePromotionEnabled: true,
        allowParticipantRecording: false,
        roomDefaults: { notes: true, whiteboard: true, poll: true },
      }),
    );

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    vi.stubGlobal('fetch', fetchMock);

    const meeting: ScheduledMeeting = {
      id: 'meet-123',
      title: 'Original Title',
      roomName: 'room-abc',
      startTime: '2026-12-01T10:00:00.000Z',
      endTime: '2026-12-01T10:30:00.000Z',
      recurrence: 'NONE',
      hostId: 'host-1',
      configs: {
        lobbyForm: 'details',
      },
    };

    const wrapper = mount(ScheduleModal, {
      props: { meeting },
      global: {
        stubs: { NotesEditor: true },
      },
    });

    await nextTick();

    const lobbySelect = wrapper.find('#lobbyFormSelect').element as HTMLSelectElement;
    expect(lobbySelect.value).toBe('details');

    await wrapper.find('#meetTitle').setValue('Updated Title');
    await wrapper.find('form').trigger('submit.prevent');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/meetings/meet-123');
    expect(options.method).toBe('PUT');

    const body = JSON.parse(options.body);
    expect(body.title).toBe('Updated Title');
    expect(body.lobbyForm).toBe('details');
    expect(body).not.toHaveProperty('lobbyEnabled');
    expect(body).not.toHaveProperty('stagePromotionEnabled');
    expect(body).not.toHaveProperty('allowParticipantRecording');
    expect(body).not.toHaveProperty('roomDefaults');

    wrapper.unmount();
  });

  it('sends localStorage meeting defaults when creating a new meeting', async () => {
    localStorage.setItem(
      'loungemesh:meeting_defaults',
      JSON.stringify({
        lobbyForm: 'details',
        lobbyEnabled: false,
        stagePromotionEnabled: false,
        allowParticipantRecording: true,
        roomDefaults: { notes: true, whiteboard: false, poll: true },
      }),
    );

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    vi.stubGlobal('fetch', fetchMock);

    const wrapper = mount(ScheduleModal, {
      global: {
        stubs: { NotesEditor: true },
      },
    });

    await wrapper.find('#meetTitle').setValue('New Sync');
    await wrapper.find('form').trigger('submit.prevent');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/meetings');
    expect(options.method).toBe('POST');

    const body = JSON.parse(options.body);
    expect(body.lobbyForm).toBe('details');
    expect(body.lobbyEnabled).toBe(false);
    expect(body.stagePromotionEnabled).toBe(false);
    expect(body.allowParticipantRecording).toBe(true);
    expect(body.roomDefaults).toEqual({
      notes: true,
      whiteboard: false,
      poll: true,
      moderator: false,
    });

    wrapper.unmount();
  });

  it('defaults lobbyForm to name instead of localStorage when editing a meeting without configs', async () => {
    localStorage.setItem(
      'loungemesh:meeting_defaults',
      JSON.stringify({
        lobbyForm: 'details',
      }),
    );

    const meeting: ScheduledMeeting = {
      id: 'meet-456',
      title: 'Meeting Without Configs',
      roomName: 'room-def',
      startTime: '2026-12-01T10:00:00.000Z',
      endTime: '2026-12-01T10:30:00.000Z',
      recurrence: 'NONE',
      hostId: 'host-1',
      configs: null,
    };

    const wrapper = mount(ScheduleModal, {
      props: { meeting },
      global: {
        stubs: { NotesEditor: true },
      },
    });

    await nextTick();

    const lobbySelect = wrapper.find('#lobbyFormSelect').element as HTMLSelectElement;
    expect(lobbySelect.value).toBe('name');

    wrapper.unmount();
  });

  it('sets min date to today, shows user timezone, and blocks scheduling in the past', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchSpy);

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;

    const wrapper = mount(ScheduleModal);
    expect(wrapper.find('#meetDate').attributes('min')).toBe(todayStr);
    const expectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
    expect(wrapper.text()).toContain(expectedTz);

    await wrapper.find('#meetTitle').setValue('Past Sync');
    await wrapper.find('#meetDate').setValue(yesterdayStr);
    await wrapper.find('#meetTime').setValue('10:00');
    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(wrapper.find('[role="alert"]').text()).toBe('Please choose a date and time in the future.');
    expect(wrapper.find('.custom-tooltip').exists()).toBe(false);

    wrapper.unmount();
  });

  it('allows editing an already-started meeting when start time is unchanged, but blocks changing it to the past', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchSpy);

    const pastStart = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const pastEnd = new Date(pastStart.getTime() + 30 * 60 * 1000);
    const differentPastDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const differentPastDateStr = `${differentPastDate.getFullYear()}-${String(differentPastDate.getMonth() + 1).padStart(2, '0')}-${String(differentPastDate.getDate()).padStart(2, '0')}`;

    const pastMeeting: ScheduledMeeting = {
      id: 'meet-started',
      title: 'Started Meeting',
      roomName: 'started-room',
      startTime: pastStart.toISOString(),
      endTime: pastEnd.toISOString(),
      recurrence: 'NONE',
      hostId: 'host-1',
    };

    const wrapper = mount(ScheduleModal, { props: { meeting: pastMeeting } });
    await flushPromises();

    // Unchanged past date omits `min` so native form validation doesn't block saving
    expect(wrapper.find('#meetDate').attributes('min')).toBeUndefined();

    await wrapper.find('#meetTitle').setValue('Updated Started Meeting');
    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const unchangedBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(unchangedBody.startTime).toBe(pastStart.toISOString());

    // Changing the start time to another past date restores `min` and must be rejected
    await wrapper.find('#meetDate').setValue(differentPastDateStr);
    expect(wrapper.find('#meetDate').attributes('min')).toBeDefined();
    await wrapper.find('form').trigger('submit.prevent');
    await flushPromises();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[role="alert"]').text()).toBe('Please choose a date and time in the future.');

    wrapper.unmount();
  });
});
