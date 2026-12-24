import { describe, it, expect, vi } from 'vitest';
import { joinFromEnterPage } from './enterPageJoin';

vi.mock('@/utils/resumeMediaPlayback', () => ({
  unlockMediaPlaybackNow: vi.fn(),
}));

describe('joinFromEnterPage', () => {
  it.each([
    ['team#design', '/session/team%23design'],
    ['q&a?today', '/session/q%26a%3Ftoday'],
    ['org/team', '/session/org%2Fteam'],
  ])('encodes session name %s into %s', async (conferenceName, expectedPath) => {
    const push = vi.fn().mockResolvedValue(undefined);
    const router = { push } as any;
    const conference = { conferenceName } as any;
    const local = {} as any;
    const engine = {} as any;
    const ensureTracks = vi.fn().mockResolvedValue(undefined);

    await joinFromEnterPage(local, engine, conference, router, ensureTracks);

    expect(push).toHaveBeenCalledWith(expectedPath);
  });
});
