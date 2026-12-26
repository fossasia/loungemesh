import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import bcrypt from '../../server/node_modules/bcrypt';
import { Prisma } from '../../server/node_modules/@prisma/client';
import { OAuth2Client } from '../../server/node_modules/google-auth-library';

process.env.ENCRYPTION_KEY ||= '0'.repeat(64);
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://loungemesh:loungemesh@127.0.0.1:5432/loungemesh?schema=public';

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
const { createMeeting, getUpcomingMeetings } = await import('../../server/src/controllers/meetingController.js');
const { googleCallback, login, signup } = await import('../../server/src/controllers/authController.js');

let pgAvailable = false;
try {
  await prisma.$queryRaw`SELECT 1`;
  pgAvailable = true;
} catch {
  pgAvailable = false;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

afterAll(async () => {
  await prisma.$disconnect();
  if (redisClient.isOpen) {
    await redisClient.disconnect().catch(() => {});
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
    redirectUrl: '',
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    cookie() {
      return this;
    },
    redirect(url: string) {
      this.redirectUrl = url;
      return this;
    },
  };
}

describe('upcomingMeetings & auth email normalization', () => {
  it('getUpcomingMeetings returns scheduled meeting when invitee email differs only by case', async () => {
    let sqlStrings = '';
    let sqlValues: unknown[] = [];
    const meeting = {
      id: 'm-1',
      title: 'Design Sync',
      roomName: 'design-sync',
      hostId: 'host-1',
      guestEmails: ['alice@example.com'],
      moderatorEmails: [],
      configs: null,
    };

    const tx = {
      $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        sqlStrings = strings.join('?');
        sqlValues = values;
        return [{ id: 'm-1' }];
      },
      meeting: {
        findMany: async (args: any) => {
          expect(args.where).toEqual({ id: { in: ['m-1'] } });
          expect(args.select.joinPin).toBeUndefined();
          expect(args.select.configs.select.joinPin).toBeUndefined();
          expect(args.select.configs.select.sharedNotes).toBeUndefined();
          expect(args.select.configs.select.userGrants).toBe(true);
          return [meeting];
        },
      },
    };
    stubProp(prisma, '$transaction', async (fn: (client: typeof tx) => Promise<unknown>, opts?: any) => {
      expect(opts?.isolationLevel).toBe(Prisma.TransactionIsolationLevel.RepeatableRead);
      return fn(tx);
    });

    const res = makeRes();
    await getUpcomingMeetings({ user: { id: 'invitee-1', email: 'Alice@Example.com' } } as any, res as any);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([meeting]);
    expect(sqlStrings).toMatch(/LOWER\(BTRIM\(g\.email[^)]*\)\)\s*=\s*\?/i);
    expect(sqlStrings).toMatch(/LOWER\(BTRIM\(m\.email[^)]*\)\)\s*=\s*\?/i);
    expect(sqlValues).toContain('invitee-1');
    expect(sqlValues).toContain('alice@example.com');
  });

  it('getUpcomingMeetings returns [] without calling findMany when no rows match', async () => {
    let findManyCalled = false;
    const tx = {
      $queryRaw: async () => [],
      meeting: {
        findMany: async () => {
          findManyCalled = true;
          return [];
        },
      },
    };
    stubProp(prisma, '$transaction', async (fn: (client: typeof tx) => Promise<unknown>, opts?: any) => {
      expect(opts?.isolationLevel).toBe(Prisma.TransactionIsolationLevel.RepeatableRead);
      return fn(tx);
    });

    const res = makeRes();
    await getUpcomingMeetings({ user: { id: 'invitee-1', email: 'Alice@Example.com' } } as any, res as any);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
    expect(findManyCalled).toBe(false);
  });

  it('getUpcomingMeetings keeps in-progress single meetings via COALESCE(endTime, startTime + 8h) > now while keeping recurring meetings', async () => {
    let sqlStrings = '';
    let sqlValues: unknown[] = [];
    const nowBefore = Date.now();
    const inProgressMeeting = {
      id: 'm-active',
      title: 'Ongoing Sync',
      roomName: 'ongoing-sync',
      hostId: 'host-1',
      isScheduled: true,
      startTime: new Date(nowBefore - 15 * 60_000),
      endTime: new Date(nowBefore + 45 * 60_000),
      recurrence: 'NONE',
      description: null,
      guestEmails: [],
      moderatorEmails: [],
      googleEventId: null,
      configs: null,
    };

    const tx = {
      $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        sqlStrings = strings.join('?');
        sqlValues = values;
        return [{ id: 'm-active' }];
      },
      meeting: {
        findMany: async (args: any) => {
          expect(args.where).toEqual({ id: { in: ['m-active'] } });
          return [inProgressMeeting];
        },
      },
    };
    stubProp(prisma, '$transaction', async (fn: (client: typeof tx) => Promise<unknown>, opts?: any) => {
      expect(opts?.isolationLevel).toBe(Prisma.TransactionIsolationLevel.RepeatableRead);
      return fn(tx);
    });

    const res = makeRes();
    await getUpcomingMeetings({ user: { id: 'host-1', email: 'host@example.com' } } as any, res as any);
    const nowAfter = Date.now();

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([inProgressMeeting]);

    const normalizedSql = sqlStrings.replace(/\s+/g, ' ');
    expect(normalizedSql).toContain(
      `AND ( "startTime" >= ? OR COALESCE("endTime", "startTime" + interval '8 hours') > ? OR UPPER("recurrence") IN ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY') )`,
    );

    const startNow = sqlValues[0] as Date;
    const endNow = sqlValues[1] as Date;
    expect(startNow).toBeInstanceOf(Date);
    expect(endNow).toBeInstanceOf(Date);
    expect(startNow.getTime()).toBe(endNow.getTime());
    expect(startNow.getTime()).toBeGreaterThanOrEqual(nowBefore);
    expect(startNow.getTime()).toBeLessThanOrEqual(nowAfter);
  });

  it.skipIf(!pgAvailable)('getUpcomingMeetings retains in-progress single meetings, legacy null-endTime meetings within 8h, and recurring meetings in PostgreSQL', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const host = await prisma.user.create({
      data: { email: `host-active-${suffix}@example.com`, displayName: 'Host' },
    });
    const createdIds: string[] = [];

    try {
      const now = Date.now();
      const inProgress = await prisma.meeting.create({
        data: {
          title: `In Progress ${suffix}`,
          roomName: `in-progress-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(now - 15 * 60_000),
          endTime: new Date(now + 45 * 60_000),
          recurrence: 'NONE',
        },
      });
      createdIds.push(inProgress.id);

      const ended = await prisma.meeting.create({
        data: {
          title: `Ended ${suffix}`,
          roomName: `ended-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(now - 120 * 60_000),
          endTime: new Date(now - 60 * 60_000),
          recurrence: 'NONE',
        },
      });
      createdIds.push(ended.id);

      const legacyActive = await prisma.meeting.create({
        data: {
          title: `Legacy Active ${suffix}`,
          roomName: `legacy-active-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(now - 60 * 60_000),
          endTime: null,
          recurrence: 'NONE',
        },
      });
      createdIds.push(legacyActive.id);

      const legacyExpired = await prisma.meeting.create({
        data: {
          title: `Legacy Expired ${suffix}`,
          roomName: `legacy-expired-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(now - 9 * 3600_000),
          endTime: null,
          recurrence: 'NONE',
        },
      });
      createdIds.push(legacyExpired.id);

      const recurring = await prisma.meeting.create({
        data: {
          title: `Recurring ${suffix}`,
          roomName: `recurring-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(now - 24 * 3600_000),
          endTime: new Date(now - 23 * 3600_000),
          recurrence: 'DAILY',
        },
      });
      createdIds.push(recurring.id);

      const legacyFutureNullEnd = await prisma.meeting.create({
        data: {
          title: `Legacy Future Null End ${suffix}`,
          roomName: `legacy-future-null-end-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(now + 12 * 3600_000),
          endTime: null,
          recurrence: 'NONE',
        },
      });
      createdIds.push(legacyFutureNullEnd.id);

      const recurringLowercase = await prisma.meeting.create({
        data: {
          title: `Recurring Lowercase ${suffix}`,
          roomName: `recurring-lower-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(now - 24 * 3600_000),
          endTime: new Date(now - 23 * 3600_000),
          recurrence: 'daily',
        },
      });
      createdIds.push(recurringLowercase.id);

      const unsupportedRecurrence = await prisma.meeting.create({
        data: {
          title: `Unsupported Recurrence ${suffix}`,
          roomName: `unsupported-recurrence-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(now - 24 * 3600_000),
          endTime: new Date(now - 23 * 3600_000),
          recurrence: 'CUSTOM',
        },
      });
      createdIds.push(unsupportedRecurrence.id);

      const res = makeRes();
      await getUpcomingMeetings(
        { user: { id: host.id, email: host.email } } as any,
        res as any,
      );

      expect(res.statusCode).toBe(200);
      const ids = (res.body as Array<{ id: string }>).map((m) => m.id);
      expect(ids).toContain(inProgress.id);
      expect(ids).toContain(legacyActive.id);
      expect(ids).toContain(legacyFutureNullEnd.id);
      expect(ids).toContain(recurring.id);
      expect(ids).toContain(recurringLowercase.id);
      expect(ids).not.toContain(ended.id);
      expect(ids).not.toContain(legacyExpired.id);
      expect(ids).not.toContain(unsupportedRecurrence.id);
    } finally {
      if (createdIds.length > 0) {
        await prisma.meeting.deleteMany({ where: { id: { in: createdIds } } });
      }
      await prisma.user.deleteMany({ where: { id: host.id } });
    }
  });

  it.skipIf(!pgAvailable)('getUpcomingMeetings matches legacy mixed-case guestEmails in PostgreSQL', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const host = await prisma.user.create({
      data: { email: `host-${suffix}@example.com`, displayName: 'Host' },
    });
    let meetingId: string | undefined;

    try {
      const meeting = await prisma.meeting.create({
        data: {
          title: `PG Case Test ${suffix}`,
          roomName: `pg-case-${suffix}`,
          hostId: host.id,
          isScheduled: true,
          startTime: new Date(Date.now() + 3600_000),
          endTime: new Date(Date.now() + 7200_000),
          recurrence: 'NONE',
          guestEmails: [`\tLegacy.Guest-${suffix}@Example.com\n`],
          moderatorEmails: [],
        },
      });
      meetingId = meeting.id;

      const matchingRes = makeRes();
      await getUpcomingMeetings(
        { user: { id: `guest-${suffix}`, email: `legacy.guest-${suffix}@example.com` } } as any,
        matchingRes as any,
      );
      expect(matchingRes.statusCode).toBe(200);
      expect((matchingRes.body as any[]).some((m) => m.id === meeting.id)).toBe(true);

      const unrelatedRes = makeRes();
      await getUpcomingMeetings(
        { user: { id: `other-${suffix}`, email: `unrelated-${suffix}@example.com` } } as any,
        unrelatedRes as any,
      );
      expect(unrelatedRes.statusCode).toBe(200);
      expect((unrelatedRes.body as any[]).some((m) => m.id === meeting.id)).toBe(false);
    } finally {
      if (meetingId) {
        await prisma.meeting.deleteMany({ where: { id: meetingId } });
      }
      await prisma.user.deleteMany({ where: { id: host.id } });
    }
  });

  it('createMeeting ignores non-string invite entries safely inside try block', async () => {
    let createdData: any;
    stubProp(prisma, 'meeting', {
      findUnique: async () => null,
      create: async (args: any) => {
        createdData = args.data;
        return { id: 'm-2', ...args.data, configs: null };
      },
    });
    stubProp(redisClient, 'set', async () => 'OK');

    const res = makeRes();
    await createMeeting(
      {
        user: { id: 'host-1', email: 'host@example.com' },
        headers: {},
        body: {
          title: 'Sync',
          roomName: 'sync-room',
          isScheduled: false,
          guestEmails: [123, ' Alice@Example.com '],
          moderatorEmails: [{ bad: true }, 'Mod@Example.com'],
        },
      } as any,
      res as any,
    );

    expect(res.statusCode).toBe(201);
    expect(createdData.guestEmails).toEqual(['alice@example.com']);
    expect(createdData.moderatorEmails).toEqual(['mod@example.com']);
  });

  it('login tries raw email first and escapes wildcards in case-insensitive fallback', async () => {
    const passwordHash = await bcrypt.hash('secret', 4);
    const queriedUnique: string[] = [];
    let queriedEquals: string | undefined;

    stubProp(prisma, 'user', {
      findUnique: async ({ where }: any) => {
        queriedUnique.push(where.email);
        if (where.email === ' spaced@example.com ') {
          return { id: 'u-spaced', email: ' spaced@example.com ', passwordHash, displayName: 'Spaced', avatarUrl: null };
        }
        return null;
      },
      findFirst: async ({ where }: any) => {
        queriedEquals = where.email.equals;
        return null;
      },
    });

    const spacedRes = makeRes();
    await login({ body: { email: ' spaced@example.com ', password: 'secret' } } as any, spacedRes as any);
    expect(spacedRes.statusCode).toBe(200);
    expect(queriedUnique).toEqual([' spaced@example.com ']);

    const wildRes = makeRes();
    await login({ body: { email: 'a_b%c@example.com', password: 'secret' } } as any, wildRes as any);
    expect(wildRes.statusCode).toBe(400);
    expect(queriedEquals).toBe('a\\_b\\%c@example.com');
  });

  it('googleCallback resolves by googleId first and preserves exact legacy email on duplicate variants', async () => {
    const updatedIds: string[] = [];
    const rows = [
      { id: 'u-upper', email: 'Alice@Example.com', googleId: 'g-linked', avatarUrl: null },
      { id: 'u-lower', email: 'alice@example.com', googleId: null, avatarUrl: null },
    ];

    stubProp(OAuth2Client.prototype, 'getToken', async () => ({ tokens: { access_token: 'tok' } }) as any);
    stubProp(globalThis, 'fetch', async () =>
      ({ ok: true, json: async () => ({ id: 'g-linked', email: 'alice@example.com', name: 'Alice' }) }) as any,
    );
    stubProp(redisClient, 'del', async () => 1);
    stubProp(prisma, 'user', {
      findUnique: async ({ where }: any) =>
        rows.find((r) => (where.googleId ? r.googleId === where.googleId : r.email === where.email)) ?? null,
      findFirst: async () => null,
      update: async ({ where, data }: any) => {
        updatedIds.push(where.id);
        return { ...rows.find((r) => r.id === where.id)!, ...data };
      },
    });

    const res1 = makeRes();
    await googleCallback({ query: { code: 'abc' }, headers: {}, protocol: 'http' } as any, res1 as any);
    expect(res1.redirectUrl).toMatch(/success=google_linked/);
    expect(updatedIds).toEqual(['u-upper']);

    // Unlinked googleId with uppercase Google email should match exact legacy row over lowercase duplicate
    rows[0].googleId = null;
    updatedIds.length = 0;
    stubProp(globalThis, 'fetch', async () =>
      ({ ok: true, json: async () => ({ id: 'g-new', email: 'Alice@Example.com', name: 'Alice' }) }) as any,
    );

    const res2 = makeRes();
    await googleCallback({ query: { code: 'abc' }, headers: {}, protocol: 'http' } as any, res2 as any);
    expect(res2.redirectUrl).toMatch(/success=google_linked/);
    expect(updatedIds).toEqual(['u-upper']);
  });

  it('signup preserves raw email during lookup so padded legacy accounts are rejected', async () => {
    const queriedUnique: string[] = [];
    let createCalled = false;

    stubProp(prisma, 'user', {
      findUnique: async ({ where }: any) => {
        queriedUnique.push(where.email);
        if (where.email === ' Alice@Example.com ') {
          return { id: 'u-padded', email: ' Alice@Example.com ' };
        }
        return null;
      },
      findFirst: async () => null,
      create: async () => {
        createCalled = true;
        return {};
      },
    });

    const res = makeRes();
    await signup({ body: { email: ' Alice@Example.com ', password: 'secret', displayName: 'Alice' } } as any, res as any);

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: 'Email already registered' });
    expect(queriedUnique).toEqual([' Alice@Example.com ']);
    expect(createCalled).toBe(false);
  });
});
