import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { useConferenceStore } from '@/stores/conferenceStore';
import { useLocalStore } from '@/stores/localStore';
import { useAuthStore } from '@/stores/authStore';
import { flushPromises } from '@vue/test-utils';
import HomePage from './HomePage.vue';
import { resolveScheduledOccurrence } from '@/utils/meetingLimit';

const { getFullEmojiIndexSpy } = vi.hoisted(() => ({
  getFullEmojiIndexSpy: vi.fn(),
}));

vi.mock('@/utils/emojiMart', () => ({
  getFullEmojiIndex: getFullEmojiIndexSpy,
}));

describe('HomePage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    getFullEmojiIndexSpy.mockClear();
    vi.restoreAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('releases local media on mount', async () => {
    const local = useLocalStore();
    const stopSpy = vi.spyOn(local, 'stopAllLocalMedia');
    const { wrapper } = await mountWithApp(HomePage, { route: '/' });
    expect(stopSpy).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('prompts sign-in when an unsigned user tries to join a room that does not exist yet', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ role: 'attendee', hostId: null, isInvited: false }),
    } as Response);

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('new-room');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(auth.showAuthPrompt).toBe(true);
    expect(push).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('mounts and submits username and session for an existing room', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ role: 'attendee', hostId: 'host-1', isInvited: false }),
    } as Response);

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    expect(wrapper.text()).toContain('LoungeMesh');
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('my-room');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(useConferenceStore().displayName).toBe("Alex's Sphere");
    expect(push).toHaveBeenCalledWith('/session/my-room');
    wrapper.unmount();
  });

  it('ignores stale guest lookup responses after a newer submission', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;

    let resolveFirst!: (val: Response) => void;
    let resolveSecond!: (val: Response) => void;
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r; }));

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('alpha');
    await wrapper.find('form').trigger('submit');

    await inputs[1].setValue('beta');
    await wrapper.find('form').trigger('submit');

    resolveSecond({
      ok: true,
      json: async () => ({ role: 'attendee', hostId: 'host-2', isInvited: false }),
    } as Response);
    await flushPromises();
    expect(push).toHaveBeenCalledWith('/session/beta');

    resolveFirst({
      ok: true,
      json: async () => ({ role: 'attendee', hostId: null, isInvited: false }),
    } as Response);
    await flushPromises();
    expect(auth.showAuthPrompt).toBe(false);
    expect(push).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('invalidates guest lookup on auth change (during json parse) and on unmount (error path)', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;

    let resolveJson!: (val: unknown) => void;
    let rejectErr!: (err: Error) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.includes('/api/meetings/upcoming')) {
        return Promise.resolve({ ok: false, json: async () => [] } as Response);
      }
      if (url.includes('slow-json')) {
        return Promise.resolve({
          ok: true,
          json: () => new Promise((r) => { resolveJson = r; }),
        } as unknown as Response);
      }
      return new Promise((_r, rej) => { rejectErr = rej; });
    });

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('slow-json');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    // Signing in invalidates the in-flight lookup
    auth.isAuthenticated = true;
    await flushPromises();
    resolveJson({ role: 'attendee', hostId: null, isInvited: false });
    await flushPromises();
    expect(auth.showAuthPrompt).toBe(false);
    expect(push).not.toHaveBeenCalled();

    // Error after unmount must be ignored
    auth.isAuthenticated = false;
    await flushPromises();
    const inputs2 = wrapper.findAll('input[type="text"]');
    await inputs2[0].setValue('Alex');
    await inputs2[1].setValue('err-room');
    await wrapper.find('form').trigger('submit');
    wrapper.unmount();
    rejectErr(new Error('network'));
    await flushPromises();
    expect(push).not.toHaveBeenCalled();
  });

  it('falls back to navigating when the room lookup times out', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('timeout-room');
    await wrapper.find('form').trigger('submit');

    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(push).toHaveBeenCalledWith('/session/timeout-room');
    wrapper.unmount();
  });

  describe('signed-in Join Meeting card', () => {
    async function mountSignedIn() {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => [] }));
      const auth = useAuthStore();
      auth.loading = false;
      auth.isAuthenticated = true;
      auth.user = { displayName: 'Alex', email: 'alex@example.com' } as any;
      const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
      const push = vi.spyOn(router, 'push');
      const input = wrapper.find('.cardJoinInput');
      const button = wrapper.find('.cardJoinBtn');
      return { wrapper, push, input, button };
    }

    afterEach(() => vi.unstubAllGlobals());

    it('rejects a slash on click and on Enter, then clears the error on input', async () => {
      const { wrapper, push, input, button } = await mountSignedIn();
      await input.setValue('team/sync');

      await button.trigger('click');
      expect(push).not.toHaveBeenCalled();
      expect(wrapper.find('.cardJoinError').text()).toBe("Session name can't contain /");

      await input.trigger('keyup.enter');
      expect(push).not.toHaveBeenCalled();

      await input.setValue('team-sync');
      expect(wrapper.find('.cardJoinError').exists()).toBe(false);
      wrapper.unmount();
    });

    it('navigates for a valid name on click and on Enter', async () => {
      const { wrapper, push, input, button } = await mountSignedIn();
      await input.setValue('team-sync');

      await button.trigger('click');
      expect(push).toHaveBeenCalledWith('/session/team-sync');

      push.mockClear();
      await input.trigger('keyup.enter');
      expect(push).toHaveBeenCalledWith('/session/team-sync');
      wrapper.unmount();
    });
  });

  it('does not navigate when the guest session name contains a slash', async () => {
    const auth = useAuthStore();
    auth.loading = false;
    auth.isAuthenticated = false;

    const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
    const push = vi.spyOn(router, 'push');
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('team/sync');
    await wrapper.find('form').trigger('submit');
    expect(push).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("Session name can't contain /");
    wrapper.unmount();
  });

  it('preloads the chat-only full emoji index after 2000 ms', async () => {
    const { wrapper } = await mountWithApp(HomePage, { route: '/' });
    expect(getFullEmojiIndexSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(getFullEmojiIndexSpy).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('cancels the emoji preloader timer when unmounted', async () => {
    const { wrapper } = await mountWithApp(HomePage, { route: '/' });
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(2000);
    expect(getFullEmojiIndexSpy).not.toHaveBeenCalled();
  });

  describe('Your upcoming meetings in-progress state', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function setupSignedInUser(meetings: unknown[]) {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => meetings,
      });
      vi.stubGlobal('fetch', fetchMock);
      const auth = useAuthStore();
      auth.loading = false;
      auth.isAuthenticated = true;
      auth.user = { id: 'host-1', displayName: 'Alex', email: 'alex@example.com' } as any;
      return fetchMock;
    }

    it('shows In Progress badge and keeps Join and Link buttons active for an ongoing meeting', async () => {
      vi.setSystemTime(new Date('2026-12-23T10:30:00.000Z'));
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });

      setupSignedInUser([
        {
          id: 'meet-live',
          title: 'Active Sprint Sync',
          roomName: 'active-sprint',
          hostId: 'host-1',
          startTime: '2026-12-23T10:00:00.000Z',
          endTime: '2026-12-23T11:00:00.000Z',
          recurrence: 'NONE',
          guestEmails: ['guest@example.com'],
        },
        {
          id: 'meet-future',
          title: 'Later Review',
          roomName: 'later-review',
          hostId: 'host-1',
          startTime: '2026-12-23T13:00:00.000Z',
          endTime: '2026-12-23T14:00:00.000Z',
          recurrence: 'NONE',
          guestEmails: [],
        },
      ]);

      const { wrapper, router } = await mountWithApp(HomePage, { route: '/' });
      await flushPromises();
      const push = vi.spyOn(router, 'push');

      const cards = wrapper.findAll('.meetingCard');
      expect(cards).toHaveLength(2);

      expect(cards[0].classes()).toContain('in-progress');
      expect(cards[0].find('.statusBadge.inProgress').text()).toBe('In Progress');

      const linkBtn = cards[0].find('button.actionBtn.copy');
      const joinBtn = cards[0].find('button.actionBtn.join');
      expect(linkBtn.exists()).toBe(true);
      expect(joinBtn.exists()).toBe(true);
      expect((linkBtn.element as HTMLButtonElement).disabled).toBe(false);
      expect((joinBtn.element as HTMLButtonElement).disabled).toBe(false);

      await linkBtn.trigger('click');
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/enter/active-sprint'));

      await joinBtn.trigger('click');
      expect(push).toHaveBeenCalledWith('/session/active-sprint');

      expect(cards[1].classes()).not.toContain('in-progress');
      expect(cards[1].find('.statusBadge.inProgress').exists()).toBe(false);
      wrapper.unmount();
    });

    it('transitions a scheduled meeting to In Progress when time crosses startTime on poll tick', async () => {
      vi.setSystemTime(new Date('2026-12-23T09:59:57.000Z'));
      setupSignedInUser([
        {
          id: 'meet-soon',
          title: 'Starting Soon',
          roomName: 'starting-soon',
          hostId: 'host-1',
          startTime: '2026-12-23T10:00:00.000Z',
          endTime: '2026-12-23T10:30:00.000Z',
          recurrence: 'NONE',
        },
      ]);

      const { wrapper } = await mountWithApp(HomePage, { route: '/' });
      await flushPromises();

      expect(wrapper.find('.statusBadge.inProgress').exists()).toBe(false);

      await vi.advanceTimersByTimeAsync(5000);
      await flushPromises();

      expect(wrapper.find('.meetingCard').classes()).toContain('in-progress');
      expect(wrapper.find('.statusBadge.inProgress').text()).toBe('In Progress');
      wrapper.unmount();
    });

    it('handles recurring meetings across active and upcoming occurrences and legacy null endTime', async () => {
      vi.setSystemTime(new Date('2026-12-23T10:15:00.000Z'));
      setupSignedInUser([
        {
          id: 'meet-daily-live',
          title: 'Daily Standup',
          roomName: 'daily-standup',
          hostId: 'host-1',
          startTime: '2026-12-20T10:00:00.000Z',
          endTime: '2026-12-20T10:30:00.000Z',
          recurrence: 'DAILY',
        },
        {
          id: 'meet-daily-upcoming',
          title: 'Afternoon Check-in',
          roomName: 'afternoon-checkin',
          hostId: 'host-1',
          startTime: '2026-12-20T09:00:00.000Z',
          endTime: '2026-12-20T09:30:00.000Z',
          recurrence: 'DAILY',
        },
        {
          id: 'meet-legacy-null-end',
          title: 'Legacy Open Meeting',
          roomName: 'legacy-open',
          hostId: 'host-1',
          startTime: '2026-12-23T09:00:00.000Z',
          endTime: null,
          recurrence: 'NONE',
        },
      ]);

      const { wrapper } = await mountWithApp(HomePage, { route: '/' });
      await flushPromises();

      const cards = wrapper.findAll('.meetingCard');
      expect(cards).toHaveLength(3);
      // Sorted chronologically by resolved occStartMs:
      // 1. Legacy Open Meeting (2026-12-23T09:00Z, inProgress)
      // 2. Daily Standup (2026-12-23T10:00Z, inProgress)
      // 3. Afternoon Check-in (2026-12-24T09:00Z, upcoming)
      expect(cards[0].find('.meetTitle').text()).toBe('Legacy Open Meeting');
      expect(cards[0].find('.statusBadge.inProgress').exists()).toBe(true);
      expect(cards[1].find('.meetTitle').text()).toBe('Daily Standup');
      expect(cards[1].find('.statusBadge.inProgress').exists()).toBe(true);
      expect(cards[2].find('.meetTitle').text()).toBe('Afternoon Check-in');
      expect(cards[2].find('.statusBadge.inProgress').exists()).toBe(false);

      // Verify monthly 31st-of-month edge case via helper directly
      const febCheck = resolveScheduledOccurrence(
        '2026-01-31T10:00:00.000Z',
        '2026-01-31T11:00:00.000Z',
        'MONTHLY',
        Date.parse('2026-02-28T10:30:00.000Z'),
      );
      expect(febCheck?.inProgress).toBe(false);
      expect(febCheck?.occStartMs).toBe(Date.parse('2026-03-31T10:00:00.000Z'));

      const marCheck = resolveScheduledOccurrence(
        '2026-01-31T10:00:00.000Z',
        '2026-01-31T11:00:00.000Z',
        'MONTHLY',
        Date.parse('2026-03-31T10:30:00.000Z'),
      );
      expect(marCheck?.inProgress).toBe(true);
      expect(marCheck?.occStartMs).toBe(Date.parse('2026-03-31T10:00:00.000Z'));

      wrapper.unmount();
    });

    it('sorts recurring and single meetings chronologically by resolved occurrence without mutating startTime', async () => {
      vi.setSystemTime(new Date('2026-12-23T10:00:00.000Z'));
      const payload = [
        {
          id: 'meet-weekly-later',
          title: 'Weekly Sync',
          roomName: 'weekly-sync',
          hostId: 'host-1',
          startTime: '2026-12-18T12:00:00.000Z',
          endTime: '2026-12-18T13:00:00.000Z',
          recurrence: 'WEEKLY', // next occurrence: 2026-12-25T12:00Z
        },
        {
          id: 'meet-single-soon',
          title: 'One-off Review',
          roomName: 'one-off-review',
          hostId: 'host-1',
          startTime: '2026-12-24T09:00:00.000Z',
          endTime: '2026-12-24T10:00:00.000Z',
          recurrence: 'NONE', // occurrence: 2026-12-24T09:00Z
        },
        {
          id: 'meet-daily-earliest',
          title: 'Daily Huddle',
          roomName: 'daily-huddle',
          hostId: 'host-1',
          startTime: '2026-12-20T11:00:00.000Z',
          endTime: '2026-12-20T11:15:00.000Z',
          recurrence: 'DAILY', // next occurrence: 2026-12-23T11:00Z
        },
      ];
      setupSignedInUser(payload);

      const { wrapper } = await mountWithApp(HomePage, { route: '/' });
      await flushPromises();

      const titles = wrapper.findAll('.meetingCard .meetTitle').map((el) => el.text());
      expect(titles).toEqual(['Daily Huddle', 'One-off Review', 'Weekly Sync']);
      expect(payload[0].startTime).toBe('2026-12-18T12:00:00.000Z');
      expect(payload[2].startTime).toBe('2026-12-20T11:00:00.000Z');

      wrapper.unmount();
    });
  });
});
