import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import express from '../../server/node_modules/express';
import cookieParser from '../../server/node_modules/cookie-parser';
import jwt from '../../server/node_modules/jsonwebtoken';

process.env.ENCRYPTION_KEY ||= '0'.repeat(64);
process.env.JWT_SECRET ||= 'fallback-jwt-secret-for-dev';
process.env.DATABASE_URL ||= 'postgresql://loungemesh:loungemesh@127.0.0.1:5432/loungemesh?schema=public';

vi.mock('../../server/src/config/redis.js', () => ({
  redisClient: {
    isOpen: false,
    get: vi.fn(async () => null),
    set: vi.fn(async () => 'OK'),
    setEx: vi.fn(async () => 'OK'),
    del: vi.fn(async () => 1),
    disconnect: vi.fn(async () => {}),
  },
}));

const { prisma } = await import('../../server/src/config/db.js');
const { redisClient } = await import('../../server/src/config/redis.js');
const {
  updatePollState,
  clearPollState,
  updateBackgroundState,
  clearBackgroundState,
  clearWhiteboardState,
} = await import('../../server/src/controllers/meetingController.js');
const { parseAccessSession, signAccess, ACCESS_COOKIE } = await import('../../server/src/integration/access.js');
const { default: meetingRoutes } = await import('../../server/src/routes/meetingRoutes.js');

const cleanups: Array<() => void> = [];

afterEach(() => {
  vi.clearAllMocks();
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function stubProp(obj: object, key: string, value: unknown) {
  const prev = Object.getOwnPropertyDescriptor(obj, key);
  const prevVal = (obj as any)[key];
  Object.defineProperty(obj, key, { value, configurable: true, writable: true });
  cleanups.push(() => {
    if (prev && (prev.value !== undefined || prev.get || prev.set)) {
      Object.defineProperty(obj, key, prev);
    } else if (prevVal !== undefined) {
      const restored = typeof prevVal === 'function' ? prevVal.bind(obj) : prevVal;
      Object.defineProperty(obj, key, { value: restored, configurable: true, writable: true });
    } else {
      delete (obj as any)[key];
    }
  });
}

function makeRes() {
  return {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
}

function makeStandaloneMeeting(overrides: Record<string, any> = {}) {
  return {
    id: 'meeting-1',
    roomName: 'room-1',
    hostId: 'host-1',
    moderatorEmails: ['mod@example.com'],
    guestEmails: ['attendee@example.com'],
    eventyayEventSlug: null,
    host: { email: 'host@example.com' },
    configs: {
      userGrants: JSON.stringify({ 'granted-mod': { moderator: true } }),
      roomDefaults: null,
    },
    ...overrides,
  };
}

function stubAuthDb(meeting: any, usersById: Record<string, { id: string; email: string }>, anonUser: any = null) {
  const upsertCalls: any[] = [];
  stubProp(prisma, 'meeting', {
    findUnique: vi.fn(async ({ where }: any) => (meeting && where?.roomName === meeting.roomName ? meeting : null)),
  });
  stubProp(prisma, 'user', {
    findFirst: vi.fn(async ({ where }: any) => {
      if (where?.email === 'anonymous@loungemesh.local') return anonUser;
      return null;
    }),
    findUnique: vi.fn(async ({ where }: any) => (where?.id ? usersById[where.id] ?? null : null)),
  });
  stubProp(prisma, 'meetingConfig', {
    upsert: vi.fn(async (args: any) => {
      upsertCalls.push(args);
      return args;
    }),
  });
  return { upsertCalls };
}

describe('meeting poll, background, and whiteboard-clear authorization', () => {
  const privilegedActions = [
    {
      name: 'updatePollState (POST /state/:roomName/poll)',
      handler: updatePollState,
      body: { poll: { id: 'p1', question: 'Q?', options: [{ id: 'a', label: 'A', votes: 0 }], open: true } },
      expectedRedisCall: 'setEx' as const,
      expectedCap: 'poll_manage',
    },
    {
      name: 'clearPollState (DELETE /state/:roomName/poll)',
      handler: clearPollState,
      body: undefined,
      expectedRedisCall: 'del' as const,
      expectedCap: 'poll_manage',
    },
    {
      name: 'updateBackgroundState (POST /state/:roomName/background)',
      handler: updateBackgroundState,
      body: { gridBackgroundUrl: 'https://example.com/bg.png' },
      expectedRedisCall: 'setEx' as const,
      expectedCap: 'moderate',
    },
    {
      name: 'clearBackgroundState (DELETE /state/:roomName/background)',
      handler: clearBackgroundState,
      body: undefined,
      expectedRedisCall: 'del' as const,
      expectedCap: 'moderate',
    },
    {
      name: 'clearWhiteboardState (POST /state/:roomName/whiteboard/clear)',
      handler: clearWhiteboardState,
      body: undefined,
      expectedRedisCall: 'del' as const,
      expectedCap: 'moderate',
    },
  ];

  it.each(privilegedActions)('$name rejects unauthenticated requests without mutating Redis or DB', async ({
    handler,
    body,
  }) => {
    const meeting = makeStandaloneMeeting();
    const { upsertCalls } = stubAuthDb(meeting, {});
    const res = makeRes();

    await handler({ params: { roomName: 'room-1' }, body } as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Authentication required' });
    expect(redisClient.setEx).not.toHaveBeenCalled();
    expect(redisClient.del).not.toHaveBeenCalled();
    expect(upsertCalls).toHaveLength(0);
  });

  it.each(privilegedActions)('$name rejects unauthenticated requests even for nonexistent rooms', async ({
    handler,
    body,
  }) => {
    const { upsertCalls } = stubAuthDb(null, {});
    const res = makeRes();

    await handler({ params: { roomName: 'missing-room' }, body } as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Authentication required' });
    expect(redisClient.setEx).not.toHaveBeenCalled();
    expect(redisClient.del).not.toHaveBeenCalled();
    expect(upsertCalls).toHaveLength(0);
  });

  it.each(privilegedActions)('$name returns 404 for authenticated user on nonexistent room', async ({
    handler,
    body,
  }) => {
    const { upsertCalls } = stubAuthDb(null, { 'user-1': { id: 'user-1', email: 'user@example.com' } });
    const res = makeRes();

    await handler(
      { params: { roomName: 'missing-room' }, body, user: { id: 'user-1', email: 'user@example.com' } } as any,
      res as any,
    );

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: 'Meeting not found' });
    expect(redisClient.setEx).not.toHaveBeenCalled();
    expect(redisClient.del).not.toHaveBeenCalled();
    expect(upsertCalls).toHaveLength(0);
  });

  it.each(privilegedActions)('$name rejects authenticated attendee with 403 and leaves state intact', async ({
    handler,
    body,
  }) => {
    const meeting = makeStandaloneMeeting();
    const { upsertCalls } = stubAuthDb(meeting, {
      'att-1': { id: 'att-1', email: 'attendee@example.com' },
    });
    const res = makeRes();

    await handler(
      { params: { roomName: 'room-1' }, body, user: { id: 'att-1', email: 'attendee@example.com' } } as any,
      res as any,
    );

    expect(res.statusCode).toBe(403);
    expect((res.body as any).error).toMatch(/Forbidden/i);
    expect(redisClient.setEx).not.toHaveBeenCalled();
    expect(redisClient.del).not.toHaveBeenCalled();
    expect(upsertCalls).toHaveLength(0);
  });

  it.each(privilegedActions)('$name allows meeting host', async ({
    handler,
    body,
    expectedRedisCall,
  }) => {
    const meeting = makeStandaloneMeeting();
    stubAuthDb(meeting, {
      'host-1': { id: 'host-1', email: 'host@example.com' },
    });
    const res = makeRes();

    await handler(
      { params: { roomName: 'room-1' }, body, user: { id: 'host-1', email: 'host@example.com' } } as any,
      res as any,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(redisClient[expectedRedisCall]).toHaveBeenCalledTimes(1);
  });

  it.each(privilegedActions)('$name allows moderator listed in moderatorEmails (case-insensitive)', async ({
    handler,
    body,
    expectedRedisCall,
  }) => {
    const meeting = makeStandaloneMeeting();
    stubAuthDb(meeting, {
      'mod-1': { id: 'mod-1', email: 'MOD@Example.com' },
    });
    const res = makeRes();

    await handler(
      { params: { roomName: 'room-1' }, body, user: { id: 'mod-1', email: 'MOD@Example.com' } } as any,
      res as any,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(redisClient[expectedRedisCall]).toHaveBeenCalledTimes(1);
  });

  it.each(privilegedActions)('$name allows moderator via userGrants', async ({
    handler,
    body,
    expectedRedisCall,
  }) => {
    const meeting = makeStandaloneMeeting();
    stubAuthDb(meeting, {
      'granted-mod': { id: 'granted-mod', email: 'granted@example.com' },
    });
    const res = makeRes();

    await handler(
      { params: { roomName: 'room-1' }, body, user: { id: 'granted-mod', email: 'granted@example.com' } } as any,
      res as any,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(redisClient[expectedRedisCall]).toHaveBeenCalledTimes(1);
  });

  it.each(privilegedActions)('$name rejects unauthenticated and attendee callers on anonymous@loungemesh.local meeting', async ({
    handler,
    body,
    expectedRedisCall,
  }) => {
    const anonUser = { id: 'anon-1', email: 'anonymous@loungemesh.local' };
    const meeting = makeStandaloneMeeting({ hostId: 'anon-1', host: { email: 'anonymous@loungemesh.local' } });
    const { upsertCalls } = stubAuthDb(
      meeting,
      {
        'att-1': { id: 'att-1', email: 'attendee@example.com' },
        'mod-1': { id: 'mod-1', email: 'mod@example.com' },
      },
      anonUser,
    );

    const unauthRes = makeRes();
    await handler({ params: { roomName: 'room-1' }, body } as any, unauthRes as any);
    expect(unauthRes.statusCode).toBe(401);
    expect(unauthRes.body).toEqual({ error: 'Authentication required' });

    const attRes = makeRes();
    await handler(
      { params: { roomName: 'room-1' }, body, user: { id: 'att-1', email: 'attendee@example.com' } } as any,
      attRes as any,
    );
    expect(attRes.statusCode).toBe(403);
    expect(redisClient.setEx).not.toHaveBeenCalled();
    expect(redisClient.del).not.toHaveBeenCalled();
    expect(upsertCalls).toHaveLength(0);

    const modRes = makeRes();
    await handler(
      { params: { roomName: 'room-1' }, body, user: { id: 'mod-1', email: 'mod@example.com' } } as any,
      modRes as any,
    );
    expect(modRes.statusCode).toBe(200);
    expect(modRes.body).toEqual({ success: true });
    expect(redisClient[expectedRedisCall]).toHaveBeenCalledTimes(1);
  });

  it.each(privilegedActions)('$name returns 500 when user role lookup throws instead of downgrading to 403', async ({
    handler,
    body,
  }) => {
    const meeting = makeStandaloneMeeting();
    stubAuthDb(meeting, {});
    stubProp(prisma, 'user', {
      findUnique: vi.fn(async () => {
        throw new Error('DB connection lost');
      }),
    });
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    cleanups.push(() => consoleErrorSpy.mockRestore());

    const res = makeRes();
    await handler(
      { params: { roomName: 'room-1' }, body, user: { id: 'host-1', email: 'host@example.com' } } as any,
      res as any,
    );

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
    expect(redisClient.setEx).not.toHaveBeenCalled();
    expect(redisClient.del).not.toHaveBeenCalled();
  });

  describe('attendee poll vote persistence', () => {
    const activePoll = {
      id: 'p1',
      question: 'Lunch?',
      open: true,
      options: [
        { id: 'o0', label: 'Pizza', votes: 1, voters: ['voter-existing'] },
        { id: 'o1', label: 'Sushi', votes: 0, voters: [] },
      ],
    };

    it('allows standalone attendee to persist a single vote on an existing open poll (Redis)', async () => {
      const meeting = makeStandaloneMeeting();
      const { upsertCalls } = stubAuthDb(meeting, {
        'att-1': { id: 'att-1', email: 'attendee@example.com' },
      });
      (redisClient.get as any).mockResolvedValueOnce(JSON.stringify(activePoll));

      const votedPoll = {
        ...activePoll,
        options: [
          { id: 'o0', label: 'Pizza', votes: 1, voters: ['voter-existing'] },
          { id: 'o1', label: 'Sushi', votes: 1, voters: ['att-1'] },
        ],
      };

      const res = makeRes();
      await updatePollState(
        { params: { roomName: 'room-1' }, body: { poll: votedPoll }, user: { id: 'att-1', email: 'attendee@example.com' } } as any,
        res as any,
      );

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ success: true });
      expect(redisClient.setEx).toHaveBeenCalledWith(
        'meeting:state:room-1:poll',
        86400,
        JSON.stringify(votedPoll),
      );
      expect(upsertCalls).toHaveLength(1);
    });

    it('falls back to DB activePoll when Redis cache is empty for attendee vote', async () => {
      const meeting = makeStandaloneMeeting({
        configs: {
          userGrants: null,
          roomDefaults: null,
          activePoll: JSON.stringify(activePoll),
        },
      });
      stubAuthDb(meeting, {
        'att-1': { id: 'att-1', email: 'attendee@example.com' },
      });
      (redisClient.get as any).mockResolvedValueOnce(null);

      const votedPoll = {
        ...activePoll,
        options: [
          { id: 'o0', label: 'Pizza', votes: 2, voters: ['voter-existing', 'att-1'] },
          { id: 'o1', label: 'Sushi', votes: 0, voters: [] },
        ],
      };

      const res = makeRes();
      await updatePollState(
        { params: { roomName: 'room-1' }, body: { poll: votedPoll }, user: { id: 'att-1', email: 'attendee@example.com' } } as any,
        res as any,
      );

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ success: true });
      expect(redisClient.setEx).toHaveBeenCalledTimes(1);
    });

    it('rejects attendee poll replacement, closing, voter removal, and vote inflation with 403', async () => {
      const meeting = makeStandaloneMeeting();
      const { upsertCalls } = stubAuthDb(meeting, {
        'att-1': { id: 'att-1', email: 'attendee@example.com' },
      });

      const invalidPayloads = [
        // Replaced poll id / question
        { ...activePoll, id: 'p2', question: 'Hijacked?' },
        // Closed poll
        { ...activePoll, open: false },
        // Modified option label
        {
          ...activePoll,
          options: [
            { id: 'o0', label: 'Hacked', votes: 1, voters: ['voter-existing'] },
            { id: 'o1', label: 'Sushi', votes: 0, voters: [] },
          ],
        },
        // Spoofing another voter's identity
        {
          ...activePoll,
          options: [
            { id: 'o0', label: 'Pizza', votes: 1, voters: ['voter-existing'] },
            { id: 'o1', label: 'Sushi', votes: 1, voters: ['someone-else'] },
          ],
        },
        // Changing existing voter's choice to another option
        {
          ...activePoll,
          options: [
            { id: 'o0', label: 'Pizza', votes: 0, voters: [] },
            { id: 'o1', label: 'Sushi', votes: 1, voters: ['voter-existing'] },
          ],
        },
        // Inflated vote count mismatching voters array
        {
          ...activePoll,
          options: [
            { id: 'o0', label: 'Pizza', votes: 99, voters: ['voter-existing'] },
            { id: 'o1', label: 'Sushi', votes: 0, voters: [] },
          ],
        },
        // Added multiple voters at once
        {
          ...activePoll,
          options: [
            { id: 'o0', label: 'Pizza', votes: 1, voters: ['voter-existing'] },
            { id: 'o1', label: 'Sushi', votes: 2, voters: ['voter-a', 'voter-b'] },
          ],
        },
      ];

      for (const payload of invalidPayloads) {
        (redisClient.get as any).mockResolvedValueOnce(JSON.stringify(activePoll));
        const res = makeRes();
        await updatePollState(
          { params: { roomName: 'room-1' }, body: { poll: payload }, user: { id: 'att-1', email: 'attendee@example.com' } } as any,
          res as any,
        );
        expect(res.statusCode).toBe(403);
      }

      // Voting on a closed existing poll
      (redisClient.get as any).mockResolvedValueOnce(JSON.stringify({ ...activePoll, open: false }));
      const closedRes = makeRes();
      await updatePollState(
        {
          params: { roomName: 'room-1' },
          body: {
            poll: {
              ...activePoll,
              open: false,
              options: [
                { id: 'o0', label: 'Pizza', votes: 1, voters: ['voter-existing'] },
                { id: 'o1', label: 'Sushi', votes: 1, voters: ['voter-att-1'] },
              ],
            },
          },
          user: { id: 'att-1', email: 'attendee@example.com' },
        } as any,
        closedRes as any,
      );
      expect(closedRes.statusCode).toBe(403);
      expect(redisClient.setEx).not.toHaveBeenCalled();
      expect(upsertCalls).toHaveLength(0);
    });

    it('preserves existing voters when an attendee submits from a stale client snapshot', async () => {
      const meeting = makeStandaloneMeeting();
      stubAuthDb(meeting, {
        'att-1': { id: 'att-1', email: 'attendee@example.com' },
      });
      (redisClient.get as any).mockResolvedValueOnce(JSON.stringify(activePoll));

      const staleSnapshot = {
        ...activePoll,
        options: [
          { id: 'o0', label: 'Pizza', votes: 0, voters: [] },
          { id: 'o1', label: 'Sushi', votes: 1, voters: ['att-1'] },
        ],
      };

      const res = makeRes();
      await updatePollState(
        { params: { roomName: 'room-1' }, body: { poll: staleSnapshot }, user: { id: 'att-1', email: 'attendee@example.com' } } as any,
        res as any,
      );

      expect(res.statusCode).toBe(200);
      expect(redisClient.setEx).toHaveBeenCalledWith(
        'meeting:state:room-1:poll',
        86400,
        JSON.stringify({
          ...activePoll,
          options: [
            { id: 'o0', label: 'Pizza', votes: 1, voters: ['voter-existing'] },
            { id: 'o1', label: 'Sushi', votes: 1, voters: ['att-1'] },
          ],
        }),
      );
    });

    it('allows Eventyay attendee in same room to vote but rejects poll replacement and wrong room', async () => {
      const meeting = makeStandaloneMeeting({ eventyayEventSlug: 'summit-2026' });
      stubAuthDb(meeting, {});

      const votedPoll = {
        ...activePoll,
        options: [
          { id: 'o0', label: 'Pizza', votes: 1, voters: ['voter-existing'] },
          { id: 'o1', label: 'Sushi', votes: 1, voters: ['u1'] },
        ],
      };

      // Same-room attendee vote -> 200
      (redisClient.get as any).mockResolvedValueOnce(JSON.stringify(activePoll));
      const okRes = makeRes();
      await updatePollState(
        {
          params: { roomName: 'room-1' },
          body: { poll: votedPoll },
          access: { sub: 'u1', name: 'Att', room: 'room-1', role: 'attendee', caps: ['notes'] },
        } as any,
        okRes as any,
      );
      expect(okRes.statusCode).toBe(200);

      // Same-room attendee replacing poll -> 403
      (redisClient.get as any).mockResolvedValueOnce(JSON.stringify(activePoll));
      const replaceRes = makeRes();
      await updatePollState(
        {
          params: { roomName: 'room-1' },
          body: { poll: { ...activePoll, id: 'p2', question: 'New poll?' } },
          access: { sub: 'u1', name: 'Att', room: 'room-1', role: 'attendee', caps: ['notes'] },
        } as any,
        replaceRes as any,
      );
      expect(replaceRes.statusCode).toBe(403);
      expect(replaceRes.body).toEqual({ error: 'forbidden', required: 'poll_manage' });

      // Wrong-room attendee vote -> 403
      const wrongRoomRes = makeRes();
      await updatePollState(
        {
          params: { roomName: 'room-1' },
          body: { poll: votedPoll },
          access: { sub: 'u1', name: 'Att', room: 'other-room', role: 'attendee', caps: ['notes'] },
        } as any,
        wrongRoomRes as any,
      );
      expect(wrongRoomRes.statusCode).toBe(403);
    });
  });

  it.each(privilegedActions)('$name enforces Eventyay room and capability scope', async ({
    handler,
    body,
    expectedRedisCall,
    expectedCap,
  }) => {
    const meeting = makeStandaloneMeeting({ eventyayEventSlug: 'summit-2026' });
    stubAuthDb(meeting, {});

    // Attendee without required capability
    const attendeeRes = makeRes();
    await handler(
      {
        params: { roomName: 'room-1' },
        body,
        access: { sub: 'u1', name: 'Att', room: 'room-1', role: 'attendee', caps: ['notes', 'whiteboard'] },
      } as any,
      attendeeRes as any,
    );
    expect(attendeeRes.statusCode).toBe(403);
    expect(attendeeRes.body).toEqual({ error: 'forbidden', required: expectedCap });

    // Token scoped to another room
    const wrongRoomRes = makeRes();
    await handler(
      {
        params: { roomName: 'room-1' },
        body,
        access: { sub: 'u2', name: 'Host', room: 'other-room', role: 'host', caps: [expectedCap] },
      } as any,
      wrongRoomRes as any,
    );
    expect(wrongRoomRes.statusCode).toBe(403);

    // Valid Eventyay host/moderator session for this room
    const okRes = makeRes();
    await handler(
      {
        params: { roomName: 'room-1' },
        body,
        access: { sub: 'u2', name: 'Host', room: 'room-1', role: 'host', caps: [expectedCap] },
      } as any,
      okRes as any,
    );
    expect(okRes.statusCode).toBe(200);
    expect(okRes.body).toEqual({ success: true });
    expect(redisClient[expectedRedisCall]).toHaveBeenCalledTimes(1);
  });

  it('validates payloads after authorization passes', async () => {
    const meeting = makeStandaloneMeeting();
    stubAuthDb(meeting, { 'host-1': { id: 'host-1', email: 'host@example.com' } });

    const pollRes = makeRes();
    await updatePollState(
      { params: { roomName: 'room-1' }, body: {}, user: { id: 'host-1', email: 'host@example.com' } } as any,
      pollRes as any,
    );
    expect(pollRes.statusCode).toBe(400);
    expect(pollRes.body).toEqual({ error: 'Missing poll payload' });

    const bgRes = makeRes();
    await updateBackgroundState(
      {
        params: { roomName: 'room-1' },
        body: { gridBackgroundUrl: 123 },
        user: { id: 'host-1', email: 'host@example.com' },
      } as any,
      bgRes as any,
    );
    expect(bgRes.statusCode).toBe(400);
    expect(bgRes.body).toEqual({ error: 'Missing gridBackgroundUrl payload' });
  });

  it('enforces authorization through full Express meetingRoutes middleware stack', async () => {
    const meeting = makeStandaloneMeeting({ roomName: 'route-room' });
    stubAuthDb(meeting, {
      'host-1': { id: 'host-1', email: 'host@example.com' },
      'att-1': { id: 'att-1', email: 'attendee@example.com' },
    });

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use((req: any, _res: any, next: any) => {
      const token = req.cookies?.token;
      if (token) {
        const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { userId: string; email: string };
        req.user = { id: decoded.userId, email: decoded.email, displayName: 'Test' };
      }
      next();
    });
    app.use(parseAccessSession);
    app.use('/api/meetings', meetingRoutes);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => {
      server.close();
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}/api/meetings`;

    const attCookie = `token=${jwt.sign({ userId: 'att-1', email: 'attendee@example.com' }, process.env.JWT_SECRET!)}`;
    const hostCookie = `token=${jwt.sign({ userId: 'host-1', email: 'host@example.com' }, process.env.JWT_SECRET!)}`;

    // 1. Unauthenticated caller -> 401
    const unauthPoll = await fetch(`${baseUrl}/state/route-room/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ poll: { id: 'p1', question: 'Q', options: [], open: true } }),
    });
    expect(unauthPoll.status).toBe(401);

    const unauthBg = await fetch(`${baseUrl}/state/route-room/background`, {
      method: 'DELETE',
    });
    expect(unauthBg.status).toBe(401);

    // 2. Attendee -> 403
    const attPoll = await fetch(`${baseUrl}/state/route-room/poll`, {
      method: 'DELETE',
      headers: { Cookie: attCookie },
    });
    expect(attPoll.status).toBe(403);

    const attBg = await fetch(`${baseUrl}/state/route-room/background`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: attCookie },
      body: JSON.stringify({ gridBackgroundUrl: 'https://evil.example/bg.png' }),
    });
    expect(attBg.status).toBe(403);

    const attWbClear = await fetch(`${baseUrl}/state/route-room/whiteboard/clear`, {
      method: 'POST',
      headers: { Cookie: attCookie },
    });
    expect(attWbClear.status).toBe(403);

    // 3. Host -> 200
    const hostPoll = await fetch(`${baseUrl}/state/route-room/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: hostCookie },
      body: JSON.stringify({ poll: { id: 'p1', question: 'Q', options: [], open: true } }),
    });
    expect(hostPoll.status).toBe(200);

    const hostBg = await fetch(`${baseUrl}/state/route-room/background`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: hostCookie },
      body: JSON.stringify({ gridBackgroundUrl: 'https://example.com/bg.png' }),
    });
    expect(hostBg.status).toBe(200);

    // 4. Eventyay route check via lm_access cookie
    meeting.eventyayEventSlug = 'ev-slug';
    const attAccessCookie = `${ACCESS_COOKIE}=${signAccess({
      sub: 'ey-att',
      name: 'Att',
      room: 'route-room',
      role: 'attendee',
      caps: ['notes', 'whiteboard'],
    })}`;
    const eyAttRes = await fetch(`${baseUrl}/state/route-room/background`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: attAccessCookie },
      body: JSON.stringify({ gridBackgroundUrl: 'https://evil.example/bg.png' }),
    });
    expect(eyAttRes.status).toBe(403);

    const modAccessCookie = `${ACCESS_COOKIE}=${signAccess({
      sub: 'ey-mod',
      name: 'Mod',
      room: 'route-room',
      role: 'moderator',
      caps: ['moderate', 'poll_manage'],
    })}`;
    const eyModRes = await fetch(`${baseUrl}/state/route-room/poll`, {
      method: 'DELETE',
      headers: { Cookie: modAccessCookie },
    });
    expect(eyModRes.status).toBe(200);
  });
});
