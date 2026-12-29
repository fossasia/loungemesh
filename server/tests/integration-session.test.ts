import { afterEach, describe, expect, it, vi } from 'vitest';
import jwt from '../node_modules/jsonwebtoken/index.js';

vi.mock('../src/config/db.js', () => ({ prisma: {} }));
vi.mock('../src/config/redis.js', () => ({ redisClient: {} }));

import { currentSession } from '../src/integration/controller.js';
import { ACCESS_COOKIE } from '../src/integration/access.js';

function createMockRes() {
  let statusCode = 200;
  let body: unknown;
  const cookies: Array<{ name: string; value: string; opts: unknown }> = [];
  return {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
    cookie(name: string, value: string, opts: unknown) {
      cookies.push({ name, value, opts });
      return this;
    },
    getStatus: () => statusCode,
    getBody: () => body as Record<string, unknown>,
    getCookies: () => cookies,
  };
}

describe('integration currentSession', () => {
  const originalSecret = process.env.JITSI_APP_SECRET;
  const originalAppId = process.env.JITSI_APP_ID;
  const originalDomain = process.env.XMPP_DOMAIN;
  const originalPublicUrl = process.env.LOUNGEMESH_PUBLIC_URL;

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.JITSI_APP_SECRET;
    else process.env.JITSI_APP_SECRET = originalSecret;
    if (originalAppId === undefined) delete process.env.JITSI_APP_ID;
    else process.env.JITSI_APP_ID = originalAppId;
    if (originalDomain === undefined) delete process.env.XMPP_DOMAIN;
    else process.env.XMPP_DOMAIN = originalDomain;
    if (originalPublicUrl === undefined) delete process.env.LOUNGEMESH_PUBLIC_URL;
    else process.env.LOUNGEMESH_PUBLIC_URL = originalPublicUrl;
  });

  it('returns 401 when req.access is missing', () => {
    const res = createMockRes();
    currentSession({} as never, res as never);
    expect(res.getStatus()).toBe(401);
    expect(res.getBody()).toEqual({ error: 'no_session' });
  });

  it('returns a fresh Jitsi JWT preserving avatar, renews expires_at, and slides lm_access cookie', () => {
    vi.useFakeTimers();
    try {
      const nowMs = 1_700_000_000_000;
      vi.setSystemTime(nowMs);
      process.env.JITSI_APP_SECRET = 'test-jitsi-secret';
      process.env.JITSI_APP_ID = 'loungemesh-test';
      process.env.XMPP_DOMAIN = 'meet.test';

      const beforeSec = Math.floor(nowMs / 1000);
      const maxExp = beforeSec + 6 * 3600;
      const res = createMockRes();
      currentSession(
        {
          headers: {},
          access: {
            sub: 'u-1',
            name: 'Alice Moderator',
            avatar: 'https://example.com/alice.png',
            room: 'lms-ev-1',
            role: 'moderator',
            caps: ['moderate', 'notes'],
            maxExp,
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
      expect(typeof body.expires_at).toBe('string');
      expect(new Date(body.expires_at as string).getTime()).toBeGreaterThan(nowMs + 7000_000);

      const decoded = jwt.verify(body.jwt as string, 'test-jitsi-secret') as Record<string, any>;
      expect(decoded.room).toBe('lms-ev-1');
      expect(decoded.aud).toBe('loungemesh-test');
      expect(decoded.iss).toBe('loungemesh-test');
      expect(decoded.sub).toBe('meet.test');
      expect(decoded.context.user.name).toBe('Alice Moderator');
      expect(decoded.context.user.avatar).toBe('https://example.com/alice.png');
      expect(decoded.context.user.moderator).toBe(true);
      // Jitsi JWT expires in 1h (3600s), well before the 2h lm_access cookie.
      expect(decoded.exp - decoded.iat).toBe(3600);

      const cookies = res.getCookies();
      expect(cookies).toHaveLength(1);
      expect(cookies[0].name).toBe(ACCESS_COOKIE);
      const cookiePayload = jwt.decode(cookies[0].value) as Record<string, any>;
      expect(cookiePayload.avatar).toBe('https://example.com/alice.png');
      expect(cookiePayload.role).toBe('moderator');
      expect(cookiePayload.room).toBe('lms-ev-1');
      expect(cookiePayload.maxExp).toBe(maxExp);
      expect(cookiePayload.exp - cookiePayload.iat).toBe(7200);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses to renew jwt or cookie once maxExp is reached', () => {
    process.env.JITSI_APP_SECRET = 'test-jitsi-secret';
    const pastMaxExp = Math.floor(Date.now() / 1000) - 10;
    const res = createMockRes();
    currentSession(
      {
        headers: {},
        access: {
          sub: 'u-6',
          name: 'Expired Mod',
          room: 'lms-ev-6',
          role: 'moderator',
          caps: ['moderate'],
          maxExp: pastMaxExp,
        },
      } as never,
      res as never,
    );

    expect(res.getStatus()).toBe(200);
    expect(res.getBody().jwt).toBeNull();
    expect(res.getCookies()).toHaveLength(0);
  });

  it('caps signed exp and returned expires_at strictly at maxExp across sub-second boundaries', () => {
    vi.useFakeTimers();
    try {
      const nowMs = 1_700_000_000_999;
      vi.setSystemTime(nowMs);
      process.env.JITSI_APP_SECRET = 'test-jitsi-secret';
      const maxExp = Math.floor(nowMs / 1000) + 900;
      const res = createMockRes();
      currentSession(
        {
          headers: {},
          access: {
            sub: 'u-7',
            name: 'Ending Soon',
            room: 'lms-ev-7',
            role: 'host',
            caps: ['moderate', 'settings'],
            maxExp,
          },
        } as never,
        res as never,
      );

      expect(res.getStatus()).toBe(200);
      const body = res.getBody();
      expect(new Date(body.expires_at as string).getTime()).toBeLessThanOrEqual(maxExp * 1000);

      const decoded = jwt.verify(body.jwt as string, 'test-jitsi-secret') as Record<string, any>;
      expect(decoded.exp).toBe(maxExp);

      const cookiePayload = jwt.decode(res.getCookies()[0].value) as Record<string, any>;
      expect(cookiePayload.exp).toBe(maxExp);
      expect(cookiePayload.maxExp).toBe(maxExp);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sets moderator=false for attendee role', () => {
    process.env.JITSI_APP_SECRET = 'test-jitsi-secret';
    const res = createMockRes();
    currentSession(
      {
        headers: {},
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
    expect(decoded.context.user.avatar).toBe('');
  });

  it('returns jwt when Origin matches LOUNGEMESH_PUBLIC_URL', () => {
    process.env.JITSI_APP_SECRET = 'test-jitsi-secret';
    process.env.LOUNGEMESH_PUBLIC_URL = 'https://lounge.example.com';

    const res = createMockRes();
    currentSession(
      {
        headers: {
          origin: 'https://lounge.example.com',
          host: 'lounge.example.com',
          'x-forwarded-proto': 'https',
        },
        access: {
          sub: 'u-4',
          name: 'Dana',
          room: 'lms-ev-4',
          role: 'host',
          caps: ['moderate', 'settings'],
        },
      } as never,
      res as never,
    );

    expect(res.getStatus()).toBe(200);
    expect(typeof res.getBody().jwt).toBe('string');
    expect(res.getCookies()).toHaveLength(1);
  });

  it('returns jwt when Origin matches comma-separated X-Forwarded-Proto without LOUNGEMESH_PUBLIC_URL', () => {
    delete process.env.LOUNGEMESH_PUBLIC_URL;
    process.env.JITSI_APP_SECRET = 'test-jitsi-secret';

    const res = createMockRes();
    currentSession(
      {
        headers: {
          origin: 'https://lounge.example.com',
          host: 'lounge.example.com',
          'x-forwarded-proto': 'https, http',
        },
        access: {
          sub: 'u-8',
          name: 'Proxy User',
          room: 'lms-ev-8',
          role: 'attendee',
          caps: ['notes'],
        },
      } as never,
      res as never,
    );

    expect(res.getStatus()).toBe(200);
    expect(typeof res.getBody().jwt).toBe('string');
    expect(res.getCookies()).toHaveLength(1);
  });

  it('omits jwt, expires_at, and cookie rotation for cross-origin requests', () => {
    process.env.JITSI_APP_SECRET = 'test-jitsi-secret';
    process.env.LOUNGEMESH_PUBLIC_URL = 'https://lounge.example.com';

    const res = createMockRes();
    currentSession(
      {
        headers: {
          origin: 'https://evil.eventyay.com',
          host: 'lounge.example.com',
          'x-forwarded-proto': 'https',
        },
        access: {
          sub: 'u-5',
          name: 'Eve Target',
          room: 'lms-ev-5',
          role: 'moderator',
          caps: ['moderate'],
        },
      } as never,
      res as never,
    );

    expect(res.getStatus()).toBe(200);
    const body = res.getBody();
    expect(body).toEqual({
      role: 'moderator',
      capabilities: ['moderate'],
      features: undefined,
      room: 'lms-ev-5',
      name: 'Eve Target',
    });
    expect('jwt' in body).toBe(false);
    expect('expires_at' in body).toBe(false);
    expect(res.getCookies()).toHaveLength(0);
  });

  it('returns jwt: null and skips cookie rotation when JITSI_APP_SECRET is unset', () => {
    delete process.env.JITSI_APP_SECRET;
    const res = createMockRes();
    currentSession(
      {
        headers: {},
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
    expect(res.getCookies()).toHaveLength(0);
  });
});
