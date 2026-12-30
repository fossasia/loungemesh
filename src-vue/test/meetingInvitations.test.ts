import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, sendMeetingInvitation } = vi.hoisted(() => ({
  prismaMock: {
    meeting: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    user: { findUnique: vi.fn() },
  },
  sendMeetingInvitation: vi.fn(async () => {}),
}));

vi.mock('../../server/src/config/db.js', () => ({ prisma: prismaMock }));
vi.mock('../../server/src/config/redis.js', () => ({
  redisClient: { get: vi.fn(async () => null), set: vi.fn(async () => 'OK'), del: vi.fn(async () => 1) },
}));
vi.mock('../../server/src/utils/mailer.js', () => ({
  sendMeetingInvitation,
  sendLiveMeetingInvitation: vi.fn(async () => true),
}));

const { createMeeting, updateMeeting } = await import('../../server/src/controllers/meetingController.js');

const host = { id: 'host-1', email: 'host@example.com', displayName: 'Host' };
const window = { startTime: '2027-01-05T04:30:00.000Z', endTime: '2027-01-05T05:00:00.000Z' };

function makeRes() {
  const res = { statusCode: 200, status: vi.fn(), json: vi.fn() };
  res.status.mockImplementation((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json.mockReturnValue(res);
  return res;
}

async function schedule(body: Record<string, unknown>) {
  const res = makeRes();
  const req = { body: { title: 'Design review', roomName: 'design-review', isScheduled: true, ...window, ...body }, user: host, headers: {} };
  await createMeeting(req as never, res as never);
  return res;
}

function emailedTo(): unknown {
  return sendMeetingInvitation.mock.calls.map((call) => (call as unknown as [{ guestEmails: string[] }])[0].guestEmails);
}

describe('meeting invitation emails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue(host);
    prismaMock.meeting.findUnique.mockResolvedValue(null);
    prismaMock.meeting.create.mockImplementation(async ({ data }) => ({
      ...data,
      id: 'm-1',
      googleEventId: null,
      configs: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
  });

  it('emails guests and moderators when a meeting is scheduled', async () => {
    const res = await schedule({ guestEmails: ['guest@example.com'], moderatorEmails: ['mod@example.com'] });
    expect(res.statusCode).toBe(201);
    expect(emailedTo()).toEqual([['guest@example.com', 'mod@example.com']]);
  });

  it('emails moderators when no guests are invited', async () => {
    await schedule({ moderatorEmails: ['mod@example.com'] });
    expect(emailedTo()).toEqual([['mod@example.com']]);
  });

  it('sends one email to someone listed as both guest and moderator', async () => {
    await schedule({ guestEmails: ['Both@example.com'], moderatorEmails: ['both@example.com'] });
    expect(emailedTo()).toEqual([['both@example.com']]);
  });

  it('sends nothing when nobody is invited', async () => {
    await schedule({});
    expect(emailedTo()).toEqual([]);
  });

  it('emails each person once when a meeting is edited', async () => {
    const saved = {
      id: 'm-1', title: 'Design review', roomName: 'design-review', hostId: host.id, isScheduled: true,
      startTime: new Date(window.startTime), endTime: new Date(window.endTime), recurrence: 'NONE', description: null,
      guestEmails: ['guest@example.com', 'both@example.com'], moderatorEmails: ['both@example.com', 'mod@example.com'],
      googleEventId: null, configs: null, createdAt: new Date(), updatedAt: new Date(),
    };
    prismaMock.meeting.findUnique.mockResolvedValue(saved);
    prismaMock.meeting.update.mockImplementation(async ({ data }) => ({ ...saved, ...data }));
    const res = makeRes();
    await updateMeeting({ params: { id: 'm-1' }, body: { title: 'Moved' }, user: host, headers: {} } as never, res as never);
    expect(res.statusCode).toBe(200);
    expect(emailedTo()).toEqual([['guest@example.com', 'both@example.com', 'mod@example.com']]);
  });
});
