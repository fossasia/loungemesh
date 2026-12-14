import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma, redisClient } = vi.hoisted(() => ({
  prisma: { meeting: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() } },
  redisClient: { get: vi.fn(), set: vi.fn() },
}));

vi.mock('jsonwebtoken', () => ({ default: {} }));
vi.mock('google-auth-library', () => ({ OAuth2Client: vi.fn() }));
vi.mock('../src/config/db.js', () => ({ prisma }));
vi.mock('../src/config/redis.js', () => ({ redisClient }));
vi.mock('../src/utils/crypto.js', () => ({}));
vi.mock('../src/utils/mailer.js', () => ({}));

import { createMeeting, ensureRoomTiming, getRoomInitialState, getRoomTiming, updateMeeting } from '../src/controllers/meetingController.js';
import { MAX_MEETING_DURATION_MS } from '../src/utils/meetingLimit.js';

async function run(fn: (req: never, res: never) => unknown, req: Record<string, unknown>) {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(c: number) { this.statusCode = c; return this; },
    json(b: unknown) { this.body = b; return this; },
  };
  await fn(req as never, res as never);
  return res;
}

describe('meetingController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('rejects oversized and malformed windows on create and update', async () => {
    const start = new Date('2026-12-15T09:00:00.000Z');
    const over = new Date(start.getTime() + MAX_MEETING_DURATION_MS + 1_000).toISOString();
    const okEnd = new Date(start.getTime() + 3_600_000).toISOString();

    for (const [body, statusCode, error] of [
      [{ title: 'A', roomName: 'r', isScheduled: true, startTime: start.toISOString(), endTime: over }, 400, 'Meeting duration cannot exceed 8 hours'],
      [{ title: 'A', roomName: 'r', isScheduled: true, startTime: { toString: null }, endTime: over }, 400, 'Invalid startTime'],
    ] as const) {
      const res = await run(createMeeting, { user: { id: 'h1' }, body });
      expect(res.statusCode).toBe(statusCode);
      expect(res.body).toEqual({ error });
    }
    expect(prisma.meeting.create).not.toHaveBeenCalled();

    prisma.meeting.findUnique.mockResolvedValueOnce(null);
    prisma.meeting.create.mockResolvedValueOnce({ id: 'm1', configs: {} });
    expect((await run(createMeeting, { user: { id: 'h1' }, body: { title: 'A', roomName: 'r', isScheduled: true, startTime: start.toISOString(), endTime: okEnd } })).statusCode).toBe(201);

    prisma.meeting.findUnique.mockResolvedValue({ id: 'm1', hostId: 'h1', isScheduled: true, startTime: start, endTime: new Date(okEnd) });
    for (const [endTime, error] of [
      [over, 'Meeting duration cannot exceed 8 hours'],
      [{ toString: null }, 'Invalid endTime'],
    ] as const) {
      const res = await run(updateMeeting, { params: { id: 'm1' }, user: { id: 'h1' }, body: { endTime } });
      expect(res.statusCode).toBe(400);
      expect(res.body).toEqual({ error });
    }
    expect(prisma.meeting.update).not.toHaveBeenCalled();
  });

  it('keeps GET timing read-only and seeds recovered Redis from fallback', async () => {
    vi.useFakeTimers();
    const t0 = 1_700_000_000_000;
    const t1 = t0 + 3_600_000;
    prisma.meeting.findUnique.mockResolvedValue(null);

    vi.setSystemTime(t0);
    redisClient.get.mockResolvedValue(null);
    expect((await run(getRoomTiming, { params: { roomName: 'r' } })).body).toEqual({ serverNowMs: t0, endsAtMs: null, enforceLimit: false });
    expect((await run(getRoomInitialState, { params: { roomName: 'r' } })).body).toMatchObject({ timing: { serverNowMs: t0, endsAtMs: null, enforceLimit: false } });
    expect(redisClient.set).not.toHaveBeenCalled();

    redisClient.set.mockRejectedValueOnce(new Error('down'));
    expect((await run(ensureRoomTiming, { params: { roomName: 'r' } })).body).toEqual({ serverNowMs: t0, endsAtMs: t0 + MAX_MEETING_DURATION_MS, enforceLimit: false });

    vi.setSystemTime(t1);
    const store = new Map<string, string>();
    redisClient.set.mockImplementation(async (k: string, v: string) => { if (!store.has(k)) store.set(k, v); });
    redisClient.get.mockImplementation(async (k: string) => store.get(k) ?? null);
    expect((await run(ensureRoomTiming, { params: { roomName: 'r' } })).body).toEqual({ serverNowMs: t1, endsAtMs: t0 + MAX_MEETING_DURATION_MS, enforceLimit: false });
    expect(redisClient.set).toHaveBeenCalledWith('meeting:state:r:liveStart', String(t0), { NX: true, EX: 86400 });
  });
});
