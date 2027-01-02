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

  it('warns but saves a recurring meeting that starts in the past', async () => {
    const wrapper = await mountModal();
    await wrapper.find('#meetDate').setValue(daysFromNow(-1));
    await wrapper.find('form').trigger('submit');
    expect(wrapper.find('.startError').text()).toBe(PAST_ERROR);

    await wrapper.find('#meetRecurrence').setValue('WEEKLY');
    expect(wrapper.find('.startError').exists()).toBe(false);
    expect(wrapper.find('.startWarning').text()).toContain('has passed');
    expect(wrapper.find('#meetDate').attributes('min')).toBeUndefined();

    await wrapper.find('form').trigger('submit');
    await vi.waitFor(() => expect(meetingCalls()).toHaveLength(1));
    const body = JSON.parse(meetingCalls()[0][1].body);
    expect(body.recurrence).toBe('WEEKLY');
    expect(new Date(body.startTime).getTime()).toBeLessThan(Date.now());
    wrapper.unmount();
  });

  it('shows no warning for a recurring meeting in the future', async () => {
    const wrapper = await mountModal();
    await wrapper.find('#meetDate').setValue(daysFromNow(1));
    await wrapper.find('#meetRecurrence').setValue('DAILY');
    expect(wrapper.find('.startWarning').exists()).toBe(false);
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

  describe('date picker minimum', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('moves to the next day after local midnight', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      vi.setSystemTime(new Date(2099, 4, 10, 23, 59, 30));
      const wrapper = await mountModal();
      expect(wrapper.find('#meetDate').attributes('min')).toBe('2099-05-10');

      await vi.advanceTimersByTimeAsync(31_000);
      expect(wrapper.find('#meetDate').attributes('min')).toBe('2099-05-11');
      wrapper.unmount();
    });

    it('refreshes when a suspended tab becomes visible again', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2099, 4, 10, 12, 0));
      const wrapper = await mountModal();
      const visibility = vi.spyOn(document, 'visibilityState', 'get');
      vi.setSystemTime(new Date(2099, 4, 12, 9, 0));

      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      await wrapper.vm.$nextTick();
      expect(wrapper.find('#meetDate').attributes('min')).toBe('2099-05-10');

      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await wrapper.vm.$nextTick();
      expect(wrapper.find('#meetDate').attributes('min')).toBe('2099-05-12');
      wrapper.unmount();
    });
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
      expect(JSON.parse(meetingCalls()[0][1].body).title).toBe('Planning');
      expect(wrapper.find('.startError').exists()).toBe(false);
      wrapper.unmount();
    });

    it('blocks turning a past recurring series into a one-time meeting', async () => {
      const wrapper = await mountModal({ ...started, recurrence: 'WEEKLY' });
      await wrapper.find('#meetRecurrence').setValue('NONE');
      await wrapper.find('form').trigger('submit');
      expect(wrapper.find('.startError').text()).toBe(PAST_ERROR);
      expect(meetingCalls()).toHaveLength(0);
      wrapper.unmount();
    });

    it('sends the stored start instant, not one rebuilt from the local fields', async () => {
      // Seconds are not shown in the form, so a rebuilt start would lose them.
      const storedStart = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 10 * 60_000 + 37_000).toISOString();
      const wrapper = await mountModal({ ...started, startTime: storedStart });
      await wrapper.find('form').trigger('submit');
      await vi.waitFor(() => expect(meetingCalls()).toHaveLength(1));
      expect(JSON.parse(meetingCalls()[0][1].body).startTime).toBe(storedStart);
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
