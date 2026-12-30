import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, cache, prismaMock } = vi.hoisted(() => {
  const db = { users: [] as any[], meeting: null as any };
  const cache = new Map<string, string>();
  const findUser = async ({ where }: any) => db.users.find((u) => u.id === where.id || u.email === where.email) ?? null;
  return {
    db,
    cache,
    prismaMock: {
      user: { findUnique: vi.fn(findUser), findFirst: vi.fn(findUser) },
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
    setEx: vi.fn(async (key: string, _ttl: number, value: string) => cache.set(key, value)),
  },
}));

const api = await import('../../server/src/controllers/meetingController.js');

const host = { id: '11111111-1111-4111-8111-111111111111', email: 'host@example.com' };
const alice = { id: '22222222-2222-4222-8222-222222222222', email: 'alice@example.com' };
const mallory = { id: '33333333-3333-4333-8333-333333333333', email: 'mallory@example.com' };
const accessKey = 'meeting:state:demo:access';

async function send(handler: (req: any, res: any) => unknown, user: unknown, body: unknown = {}) {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (code: number) => Object.assign(res, { statusCode: code });
  res.json = (payload: unknown) => Object.assign(res, { body: payload });
  await handler({ params: { roomName: 'demo' }, body, user, headers: {} }, res);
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
