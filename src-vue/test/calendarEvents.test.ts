import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, sendMail } = vi.hoisted(() => ({
  prismaMock: {
    meeting: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
  },
  sendMail: vi.fn(async (_message: { to: string; icalEvent: { content: string } }) => {}),
}));

vi.mock('../../server/src/config/db.js', () => ({ prisma: prismaMock }));
vi.mock('../../server/src/config/redis.js', () => ({
  redisClient: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => 'OK'),
    setEx: vi.fn(async () => 'OK'),
    del: vi.fn(async () => 1),
  },
}));
vi.mock('../../server/node_modules/nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));

// The mailer reads its SMTP settings when it is first imported.
vi.stubEnv('SMTP_HOST', 'smtp.example.com');
vi.stubEnv('SMTP_USER', 'user');
vi.stubEnv('SMTP_PASS', 'pass');

const { createMeeting, inviteMeetingAttendees, updateMeeting } = await import(
  '../../server/src/controllers/meetingController.js'
);
const { getIcsFeed } = await import('../../server/src/controllers/calendarController.js');
const { calendarEventIdentity } = await import('../../server/src/utils/calendarEvent.js');

const host = { id: 'host-1', email: 'host@example.com', displayName: 'Host' };
const createdAt = new Date('2027-01-01T10:00:00.000Z');
const meeting = {
  id: 'm-1',
  title: 'Design review',
  roomName: 'design-review',
  hostId: host.id,
  host,
  isScheduled: true,
  startTime: new Date('2027-01-05T04:30:00.000Z'),
  endTime: new Date('2027-01-05T05:00:00.000Z'),
  recurrence: 'NONE',
  description: null,
  guestEmails: ['guest@example.com'],
  moderatorEmails: [],
  googleEventId: null,
  eventyayEventSlug: null,
  configs: null,
  createdAt,
  updatedAt: createdAt,
};

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn(), send: vi.fn(), setHeader: vi.fn() };
  res.status.mockReturnValue(res);
  return res;
}

function field(ics: string, name: string): string | undefined {
  return ics.match(new RegExp(`^${name}:(.*)$`, 'm'))?.[1].trim();
}

function lastEmailedFile(): string {
  return sendMail.mock.calls.at(-1)![0].icalEvent.content;
}

async function readFeed(): Promise<string> {
  const res = makeRes();
  await getIcsFeed({ params: { userId: host.id }, headers: {} } as never, res as never);
  return res.send.mock.calls[0][0];
}

describe('calendar event identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue(host);
    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.meeting.findMany.mockResolvedValue([meeting]);
    prismaMock.meeting.create.mockResolvedValue(meeting);
    prismaMock.meeting.update.mockImplementation(async ({ data }) => ({
      ...meeting,
      ...data,
      updatedAt: new Date(createdAt.getTime() + 90_000),
    }));
  });

  afterAll(() => vi.unstubAllEnvs());

  it('keeps the UID and raises the sequence when a meeting is edited', async () => {
    prismaMock.meeting.findUnique.mockResolvedValue(null);
    const body = {
      title: meeting.title,
      roomName: meeting.roomName,
      isScheduled: true,
      startTime: meeting.startTime.toISOString(),
      endTime: meeting.endTime.toISOString(),
      guestEmails: meeting.guestEmails,
    };
    await createMeeting({ body, user: host, headers: {} } as never, makeRes() as never);
    const first = lastEmailedFile();

    prismaMock.meeting.findUnique.mockResolvedValue(meeting);
    await updateMeeting(
      { params: { id: meeting.id }, body: { title: 'Moved' }, user: host, headers: {} } as never,
      makeRes() as never,
    );
    const second = lastEmailedFile();

    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(field(first, 'UID')).toBe('m-1@loungemesh');
    expect(field(second, 'UID')).toBe(field(first, 'UID'));
    expect(field(first, 'SEQUENCE')).toBe('0');
    expect(field(second, 'SEQUENCE')).toBe('900');
  });

  it('uses the same UID for people invited later', async () => {
    prismaMock.meeting.findUnique.mockResolvedValue(meeting);
    await inviteMeetingAttendees(
      { params: { roomName: meeting.roomName }, body: { emails: ['late@example.com'] }, user: host, headers: {} } as never,
      makeRes() as never,
    );
    expect(sendMail.mock.calls.map(([message]) => message.to)).toEqual(['late@example.com']);
    expect(field(lastEmailedFile(), 'UID')).toBe('m-1@loungemesh');
    // The invitation changed the guest list, so it must not carry the version from before that.
    expect(field(lastEmailedFile(), 'SEQUENCE')).toBe('900');
  });

  it('keeps the host as organizer when a moderator sends the invitation', async () => {
    const moderator = { id: 'mod-1', email: 'mod@example.com', displayName: 'Mod' };
    prismaMock.meeting.findUnique.mockResolvedValue({ ...meeting, moderatorEmails: [moderator.email] });
    prismaMock.user.findUnique.mockResolvedValue(moderator);
    await inviteMeetingAttendees(
      { params: { roomName: meeting.roomName }, body: { emails: ['late@example.com'] }, user: moderator, headers: {} } as never,
      makeRes() as never,
    );
    const organizer = lastEmailedFile().replace(/\r?\n[ \t]/g, '').match(/^ORGANIZER.*$/m)![0];
    expect(organizer).toContain('host@example.com');
    expect(organizer).not.toContain('mod@example.com');
  });

  it('sends the same version again to someone who is already invited', async () => {
    const saved = { ...meeting, guestEmails: ['late@example.com'], updatedAt: new Date(createdAt.getTime() + 90_000) };
    prismaMock.meeting.findUnique.mockResolvedValue(saved);
    await inviteMeetingAttendees(
      { params: { roomName: meeting.roomName }, body: { emails: ['late@example.com'] }, user: host, headers: {} } as never,
      makeRes() as never,
    );
    expect(prismaMock.meeting.update).not.toHaveBeenCalled();
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(field(lastEmailedFile(), 'SEQUENCE')).toBe('900');
  });

  it('sends the new time when the host reschedules while someone is being invited', async () => {
    prismaMock.meeting.findUnique.mockResolvedValue(meeting);
    prismaMock.meeting.update.mockResolvedValueOnce({
      ...meeting,
      title: 'Moved',
      startTime: new Date('2027-01-05T06:30:00.000Z'),
      endTime: new Date('2027-01-05T07:00:00.000Z'),
      updatedAt: new Date(createdAt.getTime() + 90_000),
    });
    await inviteMeetingAttendees(
      { params: { roomName: meeting.roomName }, body: { emails: ['late@example.com'] }, user: host, headers: {} } as never,
      makeRes() as never,
    );
    const file = lastEmailedFile();
    expect([field(file, 'SEQUENCE'), field(file, 'SUMMARY'), field(file, 'DTSTART')]).toEqual(['900', 'Moved', '20270105T063000Z']);
  });

  it('returns the same UID on every calendar feed request', async () => {
    expect(field(await readFeed(), 'UID')).toBe('m-1@loungemesh');
    expect(field(await readFeed(), 'UID')).toBe('m-1@loungemesh');
  });

  it('gives two edits within the same second different sequences', () => {
    const at = (ms: number) => calendarEventIdentity({ ...meeting, updatedAt: new Date(createdAt.getTime() + ms) }).sequence;
    expect(at(90_900)).toBeGreaterThan(at(90_100));
    expect(at(100 * 365 * 86_400_000)).toBe(2 ** 31 - 1);
  });

  it('never returns a negative sequence', () => {
    expect(calendarEventIdentity({ ...meeting, updatedAt: new Date(createdAt.getTime() - 5000) }).sequence).toBe(0);
  });
});
