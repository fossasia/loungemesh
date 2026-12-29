import { afterEach, describe, expect, it, vi } from 'vitest';
import jwt from '../node_modules/jsonwebtoken/index.js';

vi.mock('../src/config/db.js', () => ({ prisma: {} }));
vi.mock('../src/config/redis.js', () => ({ redisClient: {} }));

import { currentSession } from '../src/integration/controller.js';

function createMockRes() {
  let statusCode = 200;
  let body: unknown;
  return {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
    getStatus: () => statusCode,
    getBody: () => body as Record<string, unknown>,
  };
}

describe('integration currentSession', () => {
  const originalSecret = process.env.JITSI_APP_SECRET;
  const originalAppId = process.env.JITSI_APP_ID;
  const originalDomain = process.env.XMPP_DOMAIN;

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.JITSI_APP_SECRET;
    else process.env.JITSI_APP_SECRET = originalSecret;
    if (originalAppId === undefined) delete process.env.JITSI_APP_ID;
    else process.env.JITSI_APP_ID = originalAppId;
    if (originalDomain === undefined) delete process.env.XMPP_DOMAIN;
    else process.env.XMPP_DOMAIN = originalDomain;
  });

  it('returns 401 when req.access is missing', () => {
    const res = createMockRes();
    currentSession({} as never, res as never);
    expect(res.getStatus()).toBe(401);
    expect(res.getBody()).toEqual({ error: 'no_session' });
  });

  it('returns a fresh Jitsi JWT alongside existing session fields when JITSI_APP_SECRET is set', () => {
    process.env.JITSI_APP_SECRET = 'test-jitsi-secret';
    process.env.JITSI_APP_ID = 'loungemesh-test';
    process.env.XMPP_DOMAIN = 'meet.test';

    const res = createMockRes();
    currentSession(
      {
        access: {
          sub: 'u-1',
          name: 'Alice Moderator',
          room: 'lms-ev-1',
          role: 'moderator',
          caps: ['moderate', 'notes'],
          features: { notes: true, whiteboard: true },
        },
      } as never,
      res as never,
    );

    expect(res.getStatus()).toBe(200);
    const body = res.getBody();
    expect(body.role).toBe('moderator');
    expect(body.capabilities).toEqual(['moderate', 'notes']);
    expect(body.features).toEqual({ notes: true, whiteboard: true });
    expect(body.room).toBe('lms-ev-1');
    expect(body.name).toBe('Alice Moderator');
    expect(typeof body.jwt).toBe('string');

    const decoded = jwt.verify(body.jwt as string, 'test-jitsi-secret') as Record<string, any>;
    expect(decoded.room).toBe('lms-ev-1');
    expect(decoded.aud).toBe('loungemesh-test');
    expect(decoded.iss).toBe('loungemesh-test');
    expect(decoded.sub).toBe('meet.test');
    expect(decoded.context.user.name).toBe('Alice Moderator');
    expect(decoded.context.user.moderator).toBe(true);
  });

  it('sets moderator=false for attendee role', () => {
    process.env.JITSI_APP_SECRET = 'test-jitsi-secret';
    const res = createMockRes();
    currentSession(
      {
        access: {
          sub: 'u-2',
          name: 'Bob Attendee',
          room: 'lms-ev-2',
          role: 'attendee',
          caps: ['notes'],
        },
      } as never,
      res as never,
    );

    expect(res.getStatus()).toBe(200);
    const body = res.getBody();
    const decoded = jwt.verify(body.jwt as string, 'test-jitsi-secret') as Record<string, any>;
    expect(decoded.context.user.moderator).toBe(false);
  });

  it('returns jwt: null when JITSI_APP_SECRET is unset', () => {
    delete process.env.JITSI_APP_SECRET;
    const res = createMockRes();
    currentSession(
      {
        access: {
          sub: 'u-3',
          name: 'Carol',
          room: 'lms-ev-3',
          role: 'host',
          caps: ['moderate', 'settings'],
        },
      } as never,
      res as never,
    );

    expect(res.getStatus()).toBe(200);
    expect(res.getBody().jwt).toBeNull();
  });
});
