import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/config/db.js';
import { getUpcomingMeetings } from '../src/controllers/meetingController.js';

function stubProp(t: test.TestContext, obj: object, key: string, value: unknown) {
  const prev = Object.getOwnPropertyDescriptor(obj, key);
  Object.defineProperty(obj, key, { value, configurable: true, writable: true });
  t.after(() => {
    if (prev) Object.defineProperty(obj, key, prev);
    else delete (obj as any)[key];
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

  stubProp(t, prisma, '$queryRaw', async (strings: TemplateStringsArray, ...values: unknown[]) => {
    sqlStrings = strings.join('?');
    sqlValues = values;
    return [{ id: 'm-1' }];
  });
  stubProp(t, prisma, 'meeting', {
    findMany: async (args: any) => {
      assert.deepEqual(args.where, { id: { in: ['m-1'] } });
      return [meeting];
    },
  });

  const res = makeRes();
  await getUpcomingMeetings({ user: { id: 'invitee-1', email: 'Alice@Example.com' } } as any, res as any);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, [meeting]);
  assert.match(sqlStrings, /LOWER\(BTRIM\(g\)\)/i);
  assert.ok(sqlValues.includes('invitee-1'));
  assert.ok(sqlValues.includes('alice@example.com'));
});

test('getUpcomingMeetings returns [] without calling findMany when no rows match', async (t) => {
  let findManyCalled = false;
  stubProp(t, prisma, '$queryRaw', async () => []);
  stubProp(t, prisma, 'meeting', {
    findMany: async () => {
      findManyCalled = true;
      return [];
    },
  });

  const res = makeRes();
  await getUpcomingMeetings({ user: { id: 'invitee-1', email: 'Alice@Example.com' } } as any, res as any);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, []);
  assert.equal(findManyCalled, false);
});
