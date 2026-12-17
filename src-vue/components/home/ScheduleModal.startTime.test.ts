import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { localDateInputValue } from '@/utils/scheduleTime';
import ScheduleModal, { type ScheduledMeeting } from './ScheduleModal.vue';

const PAST_ERROR = 'Please choose a date and time in the future.';

function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDateInputValue(d);
}

describe('ScheduleModal start time', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  async function mountModal(meeting?: ScheduledMeeting) {
    const { wrapper } = await mountWithApp(ScheduleModal, { props: { meeting } });
    await wrapper.find('#meetTitle').setValue('Planning');
    return wrapper;
  }

  const meetingCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/meetings'));

  it('blocks a new meeting in the past', async () => {
    const wrapper = await mountModal();
    await wrapper.find('#meetDate').setValue(daysFromNow(-1));
    await wrapper.find('form').trigger('submit');

    expect(wrapper.find('.startError').text()).toBe(PAST_ERROR);
    expect(meetingCalls()).toHaveLength(0);

    await wrapper.find('#meetDate').setValue(daysFromNow(1));
    expect(wrapper.find('.startError').exists()).toBe(false);
    wrapper.unmount();
  });

  it('sends a future start as a UTC instant built from local time', async () => {
    const wrapper = await mountModal();
    const date = daysFromNow(2);
    await wrapper.find('#meetDate').setValue(date);
    await wrapper.find('#meetTime').setValue('09:30');
    await wrapper.find('form').trigger('submit');
    await vi.waitFor(() => expect(meetingCalls()).toHaveLength(1));

    const body = JSON.parse(meetingCalls()[0][1].body);
    expect(body.startTime).toBe(new Date(`${date}T09:30`).toISOString());
    wrapper.unmount();
  });

  it('limits the date picker to today or later', async () => {
    const wrapper = await mountModal();
    expect(wrapper.find('#meetDate').attributes('min')).toBe(daysFromNow(0));
    expect(wrapper.find('.timeZoneHint').text()).toContain(Intl.DateTimeFormat().resolvedOptions().timeZone);
    wrapper.unmount();
  });

  describe('editing a meeting that already started', () => {
    const started: ScheduledMeeting = {
      id: 'm1',
      title: 'Standup',
      roomName: 'meet-abc',
      startTime: new Date(Date.now() - 10 * 60_000).toISOString(),
      endTime: new Date(Date.now() + 20 * 60_000).toISOString(),
      recurrence: 'NONE',
      hostId: 'u1',
    };

    it('saves other changes when the start time is unchanged', async () => {
      const wrapper = await mountModal(started);
      await wrapper.find('form').trigger('submit');
      await vi.waitFor(() => expect(meetingCalls()).toHaveLength(1));
      expect(meetingCalls()[0][1].method).toBe('PUT');
      expect(wrapper.find('.startError').exists()).toBe(false);
      wrapper.unmount();
    });

    it('blocks moving the start to another time in the past', async () => {
      const wrapper = await mountModal(started);
      await wrapper.find('#meetDate').setValue(daysFromNow(-3));
      await wrapper.find('form').trigger('submit');
      expect(wrapper.find('.startError').text()).toBe(PAST_ERROR);
      expect(meetingCalls()).toHaveLength(0);
      wrapper.unmount();
    });
  });
});
