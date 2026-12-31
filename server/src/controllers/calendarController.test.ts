import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarHandlers } from './calendarController.js';

function createMockRes() {
  const headers = new Map<string, string>();
  const res: any = {
    statusCode: 200,
    body: undefined as unknown,
    headers,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
    send(payload: unknown) {
      res.body = payload;
      return res;
    },
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
  };
  return res;
}

describe('calendarController', () => {
  let calls: { fn: string; args: unknown[] }[];
  let mockDb: any;
  let handlers: ReturnType<typeof createCalendarHandlers>;

  beforeEach(() => {
    calls = [];
    mockDb = {
      user: {
        findUnique: async (...args: unknown[]) => {
          calls.push({ fn: 'user.findUnique', args });
          return {
            id: 'user-123',
            displayName: 'Alice Smith',
            calendarFeedToken: 'secret-token-abc',
          };
        },
        update: async (...args: unknown[]) => {
          calls.push({ fn: 'user.update', args });
          const payload = args[0] as { data?: { calendarFeedToken?: string } };
          return {
            id: 'user-123',
            calendarFeedToken: payload?.data?.calendarFeedToken ?? 'rotated-token-2',
          };
        },
      },
      meeting: {
        findMany: async (...args: unknown[]) => {
          calls.push({ fn: 'meeting.findMany', args });
          return [
            {
              id: 'meet-1',
              title: 'Confidential Board Sync',
              roomName: 'board-room-99',
              hostId: 'user-123',
              isScheduled: true,
              startTime: new Date('2026-12-01T10:00:00.000Z'),
              endTime: new Date('2026-12-01T11:00:00.000Z'),
              recurrence: 'NONE',
            },
          ];
        },
      },
    };
    handlers = createCalendarHandlers(mockDb);
  });

  it('rejects unauthenticated requests when token query parameter is missing', async () => {
    const req: any = {
      params: { userId: 'user-123' },
      query: {},
      headers: { host: 'localhost:8780' },
    };
    const res = createMockRes();

    await handlers.getIcsFeed(req, res);

    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { error: 'Calendar feed token is required' });
    assert.equal(calls.length, 0);
  });

  it('rejects requests with an invalid token with 401', async () => {
    const req: any = {
      params: { userId: 'user-123' },
      query: { token: 'secret-token-xyz' },
      headers: { host: 'localhost:8780' },
    };
    const res = createMockRes();

    await handlers.getIcsFeed(req, res);

    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { error: 'Invalid calendar feed token' });
    assert.equal(calls.filter((c) => c.fn === 'meeting.findMany').length, 0);
  });

  it('returns ICS feed when a valid calendarFeedToken is provided', async () => {
    const req: any = {
      params: { userId: 'user-123' },
      query: { token: 'secret-token-abc' },
      headers: { host: 'meet.example.com' },
    };
    const res = createMockRes();

    await handlers.getIcsFeed(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
    assert.ok(String(res.body).includes('BEGIN:VCALENDAR'));
    assert.ok(String(res.body).includes('SUMMARY:Confidential Board Sync'));
    assert.ok(String(res.body).includes('http://meet.example.com/session/board-room-99'));
  });

  it('returns tokenized feed URL for authenticated user and rotates token on request', async () => {
    const prevPublicUrl = process.env.LOUNGEMESH_PUBLIC_URL;
    delete process.env.LOUNGEMESH_PUBLIC_URL;

    try {
      mockDb.user.findUnique = async () => ({
        id: 'user-123',
        calendarFeedToken: 'initial-token-1',
      });

      const getReq: any = {
        user: { id: 'user-123' },
        protocol: 'https',
        headers: { host: 'meet.example.com' },
      };
      const getRes = createMockRes();

      await handlers.getCalendarFeedUrl(getReq, getRes);

      assert.equal(getRes.statusCode, 200);
      assert.deepEqual(getRes.body, {
        feedUrl: 'https://meet.example.com/api/calendar/feed/user-123.ics?token=initial-token-1',
        token: 'initial-token-1',
      });

      const rotateRes = createMockRes();
      await handlers.rotateCalendarFeedToken(getReq, rotateRes);

      assert.equal(rotateRes.statusCode, 200);
      const updateCall = calls.find((c) => c.fn === 'user.update');
      const persistedToken = (updateCall?.args[0] as { data?: { calendarFeedToken?: string } })?.data?.calendarFeedToken;
      assert.ok(persistedToken && persistedToken !== 'initial-token-1');
      assert.deepEqual(rotateRes.body, {
        feedUrl: `https://meet.example.com/api/calendar/feed/user-123.ics?token=${persistedToken}`,
        token: persistedToken,
      });

      process.env.LOUNGEMESH_PUBLIC_URL = 'https://calendar.example/';
      const configuredRes = createMockRes();
      await handlers.getCalendarFeedUrl(getReq, configuredRes);

      assert.equal(configuredRes.statusCode, 200);
      assert.deepEqual(configuredRes.body, {
        feedUrl: 'https://calendar.example/api/calendar/feed/user-123.ics?token=initial-token-1',
        token: 'initial-token-1',
      });
    } finally {
      if (prevPublicUrl === undefined) {
        delete process.env.LOUNGEMESH_PUBLIC_URL;
      } else {
        process.env.LOUNGEMESH_PUBLIC_URL = prevPublicUrl;
      }
    }
  });
});