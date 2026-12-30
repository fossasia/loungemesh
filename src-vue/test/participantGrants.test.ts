import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, cache, prismaMock } = vi.hoisted(() => {
  const db = { users: [] as any[], meeting: null as any };
  const cache = new Map<string, string>();
  const findUser = async ({ where }: any) => db.users.find((u) => u.id === where.id || u.email === where.email) ?? null;
  return {
    db,
    cache,
    prismaMock: {
      user: {
        findUnique: vi.fn(findUser),
        findFirst: vi.fn(findUser),
        findMany: vi.fn(async ({ where }: any) => db.users.filter((u) => where.id.in.includes(u.id))),
      },
      meeting: { findUnique: vi.fn(async () => structuredClone(db.meeting)) },
      meetingConfig: { upsert: vi.fn(async ({ update }: any) => Object.assign(db.meeting.configs, update)) },
      $transaction: vi.fn(async () => [structuredClone(db.meeting)]),
    },
  };
});

vi.mock('../../server/src/config/db.js', () => ({ prisma: prismaMock }));
vi.mock('../../server/src/config/redis.js', () => ({
  redisClient: {
    get: vi.fn(async (key: string) => cache.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => cache.set(key, value)),
    del: vi.fn(async (key: string) => Number(cache.delete(key))),
    setEx: vi.fn(async (key: string, _ttl: number, value: string) => cache.set(key, value)),
  },
}));

const api = await import('../../server/src/controllers/meetingController.js');
const { redisClient } = await import('../../server/src/config/redis.js');

const host = { id: '11111111-1111-4111-8111-111111111111', email: 'host@example.com' };
const alice = { id: '22222222-2222-4222-8222-222222222222', email: 'alice@example.com', displayName: 'Alice' };
const mallory = { id: '33333333-3333-4333-8333-333333333333', email: 'mallory@example.com' };
const accessKey = 'meeting:state:demo:access';

async function send(handler: (req: any, res: any) => unknown, user: unknown, body: unknown = {}) {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (code: number) => Object.assign(res, { statusCode: code });
  res.json = (payload: unknown) => Object.assign(res, { body: payload });
  await handler({ params: { roomName: 'demo', id: 'm-1' }, body, user, headers: {} }, res);
  return res as { statusCode: number; body: any };
}
const register = async (user: unknown, callId: string) => (await send(api.registerParticipant, user, { callId })).body;
const grant = (user: unknown, userId: string, participantKey: unknown, grants: Record<string, boolean>) =>
  send(api.updateAccessGrants, user, { userId, participantKey, grants });
const roleOf = async (user: unknown) => (await send(api.getMeetingRole, user)).body.role;

describe('permissions granted during a call', () => {
  beforeEach(() => {
    cache.clear();
    db.users = [host, alice, mallory];
    db.meeting = {
      id: 'm-1', roomName: 'demo', hostId: host.id, host, eventyayEventSlug: null, guestEmails: [], moderatorEmails: [],
      isScheduled: false, startTime: null, endTime: null, recurrence: null, enforceLimit: false,
      configs: { roomDefaults: null, userGrants: null },
    };
  });

  it('makes a promoted participant a moderator on the server', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    expect(await roleOf(alice)).toBe('attendee');
    expect((await grant(host, 'aaaa1111', participantKey, { moderator: true })).statusCode).toBe(200);
    expect(await roleOf(alice)).toBe('moderator');
    await grant(host, 'aaaa1111', participantKey, { moderator: false });
    expect(await roleOf(alice)).toBe('attendee');
  });

  it('returns saved permissions when the person rejoins with a new call ID', async () => {
    const { participantKey, grants } = await register(alice, 'aaaa1111');
    expect(grants).toEqual({});
    await grant(host, 'aaaa1111', participantKey, { notes: false });
    expect((await register(alice, 'bbbb2222')).grants).toEqual({ notes: false });
  });

  it('ignores a key that was issued for another call ID', async () => {
    const fromMallory = await register(mallory, 'cccc3333');
    await grant(host, 'aaaa1111', fromMallory.participantKey, { moderator: true });
    await grant(host, 'aaaa1111', 'unknown-key', { moderator: true });
    await grant(host, 'aaaa1111', { not: 'a string' }, { moderator: true });
    expect(await roleOf(mallory)).toBe('attendee');
  });

  it('demotes a moderator who stops sending a valid key', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    expect((await grant(host, 'aaaa1111', participantKey, { moderator: true })).body.savedToAccount).toBe(true);
    await grant(host, 'aaaa1111', 'tampered-key-that-is-long-enough-to-look-real-1234567890', { moderator: false });
    expect(await roleOf(alice)).toBe('attendee');
    expect((await grant(host, 'bbbb2222', undefined, { moderator: false })).body.savedToAccount).toBe(false);
  });

  it('lets the host remove a saved moderator who rejoined without a key', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    await grant(host, 'aaaa1111', participantKey, { moderator: true, notes: false });
    cache.clear();
    await grant(host, 'bbbb2222', undefined, { moderator: false });
    expect(await roleOf(alice)).toBe('moderator');

    const { moderators } = (await send(api.getSavedModerators, host)).body;
    expect(moderators).toEqual([{ id: expect.any(String), name: 'Alice' }]);
    expect(JSON.stringify(moderators)).not.toContain(alice.id);
    expect((await send(api.removeSavedModerator, host, { id: moderators[0].id })).statusCode).toBe(200);

    expect(await roleOf(alice)).toBe('attendee');
    expect((await send(api.getSavedModerators, host)).body.moderators).toEqual([]);
    expect((await register(alice, 'cccc3333')).grants).toEqual({ moderator: false, notes: false });
    for (const change of [api.updateMeeting, api.cancelMeeting]) expect((await send(change, alice, { title: 'x' })).statusCode).toBe(403);
  });

  it('also demotes the current call ID when a saved moderator is removed', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    await grant(host, 'aaaa1111', participantKey, { moderator: true });
    const [{ id }] = (await send(api.getSavedModerators, host)).body.moderators;
    await send(api.removeSavedModerator, host, { id });
    expect((await send(api.getAccessState, mallory)).body.grants).toEqual({ aaaa1111: { moderator: false } });
  });

  it('keeps the list of saved moderators for the host', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    await grant(host, 'aaaa1111', participantKey, { moderator: true });
    for (const handler of [api.getSavedModerators, api.removeSavedModerator]) expect((await send(handler, alice)).statusCode).toBe(403);
    expect((await send(api.removeSavedModerator, host, { id: participantKey })).statusCode).toBe(400);
    db.meeting = null;
    for (const handler of [api.getSavedModerators, api.removeSavedModerator]) expect((await send(handler, host)).statusCode).toBe(404);
  });

  it('does not bring back a revoked role when the cache cannot be refilled', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { participantKey } = await register(alice, 'aaaa1111');
    await grant(host, 'aaaa1111', participantKey, { moderator: true });
    vi.mocked(redisClient.setEx).mockRejectedValueOnce(new Error('redis down'));
    expect((await grant(host, 'aaaa1111', participantKey, { moderator: false })).statusCode).toBe(200);
    await grant(host, 'dddd4444', undefined, { notes: false });
    expect(await roleOf(alice)).toBe('attendee');
    logged.mockRestore();
  });

  it('accepts only true or false for known permissions, and only for call IDs', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    await grant(host, 'aaaa1111', participantKey, { moderator: true });
    for (const grants of [{ moderator: 1 }, { notes: 'yes' }, { admin: true }, null, 'notes'] as any[]) {
      expect((await grant(alice, 'aaaa1111', participantKey, grants)).statusCode).toBe(400);
    }
    expect((await grant(alice, mallory.id, undefined, { notes: false })).statusCode).toBe(400);
    expect((await send(api.registerParticipant, alice, { callId: mallory.id })).statusCode).toBe(400);
  });

  it('keeps every change when several arrive at once', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    await Promise.all([
      grant(host, 'aaaa1111', participantKey, { moderator: true }),
      grant(host, 'cccc3333', undefined, { notes: false }),
      send(api.updateAccessDefaults, host, { enabledFeatures: { poll: false } }),
      send(api.getAccessState, mallory),
      grant(host, 'dddd4444', undefined, { whiteboard: false }),
    ]);
    const { body } = await send(api.getAccessState, mallory);
    expect(Object.keys(body.grants).sort()).toEqual(['aaaa1111', 'cccc3333', 'dddd4444']);
    expect(body.enabledFeatures.poll).toBe(false);
    expect(body.accounts).toBeUndefined();
    expect(await roleOf(alice)).toBe('moderator');
  });

  it('leaves the cache alone when the database rejects a change, then accepts the next one', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    prismaMock.meetingConfig.upsert.mockRejectedValueOnce(new Error('database down'));
    expect((await grant(host, 'aaaa1111', undefined, { notes: false })).statusCode).toBe(500);
    expect(cache.has(accessKey)).toBe(false);
    expect((await grant(host, 'aaaa1111', undefined, { notes: false })).statusCode).toBe(200);
    logged.mockRestore();
  });

  it('refuses to grant a tool that is off for the whole room', async () => {
    await send(api.updateAccessDefaults, host, { enabledFeatures: { poll: false } });
    const res = await grant(host, 'aaaa1111', undefined, { poll: true });
    expect([res.statusCode, res.body.feature]).toEqual([403, 'poll']);
  });

  it('does not let a moderator remove another moderator', async () => {
    const first = await register(alice, 'aaaa1111');
    const second = await register(mallory, 'cccc3333');
    await grant(host, 'aaaa1111', first.participantKey, { moderator: true });
    await grant(host, 'cccc3333', second.participantKey, { moderator: true });
    await grant(alice, 'cccc3333', second.participantKey, { moderator: false, notes: false });
    expect(await roleOf(mallory)).toBe('moderator');
    expect((await register(mallory, 'dddd4444')).grants).toEqual({ moderator: true, notes: false });
  });

  it('keeps permissions when a room feature changes after the cache has expired', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    await grant(host, 'aaaa1111', participantKey, { moderator: true });
    cache.delete(accessKey);
    await send(api.updateAccessDefaults, host, { enabledFeatures: { poll: false } });
    await grant(host, 'eeee5555', undefined, { notes: false });
    expect(await roleOf(alice)).toBe('moderator');
  });

  it('does not reveal account IDs to other participants', async () => {
    const { participantKey } = await register(alice, 'aaaa1111');
    const saved = await grant(host, 'aaaa1111', participantKey, { notes: false });
    const visible = { aaaa1111: { notes: false } };
    expect(saved.body.access.grants).toEqual(visible);
    expect((await send(api.getAccessState, mallory)).body.grants).toEqual(visible);
    expect((await send(api.getRoomInitialState, mallory)).body.access.grants).toEqual(visible);
    cache.delete(accessKey);
    expect((await send(api.getAccessState, mallory)).body.grants).toEqual(visible);
    expect((await send(api.getUpcomingMeetings, mallory)).body[0].configs.userGrants).toBeNull();
    expect(JSON.parse((await send(api.getUpcomingMeetings, alice)).body[0].configs.userGrants)).toEqual({ [alice.id]: { notes: false } });
  });

  it('rejects a missing call ID or meeting', async () => {
    expect((await send(api.registerParticipant, alice, {})).statusCode).toBe(400);
    db.meeting = null;
    expect((await send(api.registerParticipant, alice, { callId: 'aaaa1111' })).statusCode).toBe(404);
  });
});
