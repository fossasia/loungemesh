import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { OAuth2Client } from 'google-auth-library';

process.env.ENCRYPTION_KEY ||= '0'.repeat(64);
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://loungemesh:loungemesh@127.0.0.1:5432/loungemesh?schema=public';

const { prisma } = await import('../src/config/db.js');
const { redisClient } = await import('../src/config/redis.js');
const { createMeeting, getUpcomingMeetings } = await import('../src/controllers/meetingController.js');
const { googleCallback, login, signup } = await import('../src/controllers/authController.js');

let pgAvailable = false;
try {
  await prisma.$queryRaw`SELECT 1`;
  pgAvailable = true;
} catch {
  pgAvailable = false;
}

test.after(async () => {
  await prisma.$disconnect();
  if (redisClient.isOpen) {
    await redisClient.disconnect().catch(() => {});
  }
});

function stubProp(t: test.TestContext, obj: object, key: string, value: unknown) {
  const prev = Object.getOwnPropertyDescriptor(obj, key);
  const prevVal = (obj as any)[key];
  Object.defineProperty(obj, key, { value, configurable: true, writable: true });
  t.after(() => {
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

test('getUpcomingMeetings returns scheduled meeting when invitee email differs only by case', async (t) => {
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
        assert.deepEqual(args.where, { id: { in: ['m-1'] } });
        assert.equal(args.select.joinPin, undefined);
        assert.equal(args.select.configs.select.joinPin, undefined);
        assert.equal(args.select.configs.select.sharedNotes, undefined);
        assert.equal(args.select.configs.select.userGrants, true);
        return [meeting];
      },
    },
  };
  stubProp(t, prisma, '$transaction', async (fn: (client: typeof tx) => Promise<unknown>, opts?: any) => {
    assert.equal(opts?.isolationLevel, Prisma.TransactionIsolationLevel.RepeatableRead);
    return fn(tx);
  });

  const res = makeRes();
  await getUpcomingMeetings({ user: { id: 'invitee-1', email: 'Alice@Example.com' } } as any, res as any);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, [meeting]);
  assert.match(sqlStrings, /LOWER\(BTRIM\(g\.email[^)]*\)\)\s*=\s*\?/i);
  assert.match(sqlStrings, /LOWER\(BTRIM\(m\.email[^)]*\)\)\s*=\s*\?/i);
  assert.ok(sqlValues.includes('invitee-1'));
  assert.ok(sqlValues.includes('alice@example.com'));
});

test('getUpcomingMeetings returns [] without calling findMany when no rows match', async (t) => {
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
  stubProp(t, prisma, '$transaction', async (fn: (client: typeof tx) => Promise<unknown>, opts?: any) => {
    assert.equal(opts?.isolationLevel, Prisma.TransactionIsolationLevel.RepeatableRead);
    return fn(tx);
  });

  const res = makeRes();
  await getUpcomingMeetings({ user: { id: 'invitee-1', email: 'Alice@Example.com' } } as any, res as any);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, []);
  assert.equal(findManyCalled, false);
});

test('getUpcomingMeetings matches legacy mixed-case guestEmails in PostgreSQL', async (t) => {
  if (!pgAvailable) return t.skip('PostgreSQL not reachable');

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const host = await prisma.user.create({
    data: { email: `host-${suffix}@example.com`, displayName: 'Host' },
  });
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

  t.after(async () => {
    await prisma.meeting.deleteMany({ where: { id: meeting.id } });
    await prisma.user.deleteMany({ where: { id: host.id } });
  });

  const matchingRes = makeRes();
  await getUpcomingMeetings(
    { user: { id: `guest-${suffix}`, email: `legacy.guest-${suffix}@example.com` } } as any,
    matchingRes as any,
  );
  assert.equal(matchingRes.statusCode, 200);
  assert.ok((matchingRes.body as any[]).some((m) => m.id === meeting.id));

  const unrelatedRes = makeRes();
  await getUpcomingMeetings(
    { user: { id: `other-${suffix}`, email: `unrelated-${suffix}@example.com` } } as any,
    unrelatedRes as any,
  );
  assert.equal(unrelatedRes.statusCode, 200);
  assert.equal((unrelatedRes.body as any[]).some((m) => m.id === meeting.id), false);
});

test('createMeeting ignores non-string invite entries safely inside try block', async (t) => {
  let createdData: any;
  stubProp(t, prisma, 'meeting', {
    findUnique: async () => null,
    create: async (args: any) => {
      createdData = args.data;
      return { id: 'm-2', ...args.data, configs: null };
    },
  });
  stubProp(t, redisClient, 'set', async () => 'OK');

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

  assert.equal(res.statusCode, 201);
  assert.deepEqual(createdData.guestEmails, ['alice@example.com']);
  assert.deepEqual(createdData.moderatorEmails, ['mod@example.com']);
});

test('login tries raw email first and escapes wildcards in case-insensitive fallback', async (t) => {
  const passwordHash = await bcrypt.hash('secret', 4);
  const queriedUnique: string[] = [];
  let queriedEquals: string | undefined;

  stubProp(t, prisma, 'user', {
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
  assert.equal(spacedRes.statusCode, 200);
  assert.deepEqual(queriedUnique, [' spaced@example.com ']);

  const wildRes = makeRes();
  await login({ body: { email: 'a_b%c@example.com', password: 'secret' } } as any, wildRes as any);
  assert.equal(wildRes.statusCode, 400);
  assert.equal(queriedEquals, 'a\\_b\\%c@example.com');
});

test('googleCallback resolves by googleId first and preserves exact legacy email on duplicate variants', async (t) => {
  const updatedIds: string[] = [];
  const rows = [
    { id: 'u-upper', email: 'Alice@Example.com', googleId: 'g-linked', avatarUrl: null },
    { id: 'u-lower', email: 'alice@example.com', googleId: null, avatarUrl: null },
  ];

  stubProp(t, OAuth2Client.prototype, 'getToken', async () => ({ tokens: { access_token: 'tok' } }) as any);
  stubProp(t, globalThis, 'fetch', async () =>
    ({ ok: true, json: async () => ({ id: 'g-linked', email: 'alice@example.com', name: 'Alice' }) }) as any,
  );
  stubProp(t, redisClient, 'del', async () => 1);
  stubProp(t, prisma, 'user', {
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
  assert.match(res1.redirectUrl, /success=google_linked/);
  assert.deepEqual(updatedIds, ['u-upper']);

  // Unlinked googleId with uppercase Google email should match exact legacy row over lowercase duplicate
  rows[0].googleId = null;
  updatedIds.length = 0;
  stubProp(t, globalThis, 'fetch', async () =>
    ({ ok: true, json: async () => ({ id: 'g-new', email: 'Alice@Example.com', name: 'Alice' }) }) as any,
  );

  const res2 = makeRes();
  await googleCallback({ query: { code: 'abc' }, headers: {}, protocol: 'http' } as any, res2 as any);
  assert.match(res2.redirectUrl, /success=google_linked/);
  assert.deepEqual(updatedIds, ['u-upper']);
});

test('signup preserves raw email during lookup so padded legacy accounts are rejected', async (t) => {
  const queriedUnique: string[] = [];
  let createCalled = false;

  stubProp(t, prisma, 'user', {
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

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, { error: 'Email already registered' });
  assert.deepEqual(queriedUnique, [' Alice@Example.com ']);
  assert.equal(createCalled, false);
});
