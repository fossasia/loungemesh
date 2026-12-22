import { nextTick } from 'vue';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ScheduleModal, { type ScheduledMeeting } from './ScheduleModal.vue';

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
});