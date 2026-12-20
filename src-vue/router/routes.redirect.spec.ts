import { describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { conferenceNameDefault } from '@/config/jitsiOptions';
import { routes } from '@/router/routes';

// Exercise the real route records without loading the meeting UI during navigation.
vi.mock('@/pages/SessionPage.vue', () => ({ default: {} }));

describe('router bare paths', () => {
  it.each([
    ['/session', 'session'],
    ['/session/', 'session'],
    ['/enter', 'enter'],
    ['/enter/', 'enter'],
    ['/join', 'join'],
    ['/join/', 'join'],
  ])('redirects %s to the default room on %s', async (path, name) => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push(path);
    await router.isReady();
    expect(router.currentRoute.value.name).toBe(name);
    expect(router.currentRoute.value.params.id).toBe(conferenceNameDefault);
  });

  it('navigates to public meet route /m/:event/:room', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/m/my-event/my-room');
    await router.isReady();
    expect(router.currentRoute.value.name).toBe('public-meet');
  });
});
