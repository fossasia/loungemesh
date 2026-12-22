import crypto from 'node:crypto';
import { Request, Response } from 'express';
import ics from 'ics';
import { prisma } from '../config/db.js';

function isValidFeedToken(provided: unknown, expected: string | null | undefined): boolean {
  if (typeof provided !== 'string' || !provided || !expected) {
    return false;
  }
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function buildFeedUrl(req: Request, userId: string, token: string): string {
  const configuredOrigin = process.env.LOUNGEMESH_PUBLIC_URL?.trim().replace(/\/+$/, '');
  const origin = configuredOrigin || `${req.protocol || 'http'}://${req.headers.host || 'localhost:8780'}`;
  return `${origin}/api/calendar/feed/${userId}.ics?token=${encodeURIComponent(token)}`;
}

export function createCalendarHandlers(db = prisma) {
  async function getCalendarFeedUrl(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      let user = await db.user.findUnique({
        where: { id: userId },
        select: { id: true, calendarFeedToken: true },
      });

      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      if (!user.calendarFeedToken) {
        user = await db.user.update({
          where: { id: userId },
          data: { calendarFeedToken: crypto.randomUUID() },
          select: { id: true, calendarFeedToken: true },
        });
      }

      return res.json({
        feedUrl: buildFeedUrl(req, user.id, user.calendarFeedToken),
        token: user.calendarFeedToken,
      });
    } catch (err) {
      console.error('Get calendar feed URL error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  async function rotateCalendarFeedToken(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const newToken = crypto.randomUUID();
      const user = await db.user.update({
        where: { id: userId },
        data: { calendarFeedToken: newToken },
        select: { id: true, calendarFeedToken: true },
      });

      return res.json({
        feedUrl: buildFeedUrl(req, user.id, user.calendarFeedToken),
        token: user.calendarFeedToken,
      });
    } catch (err) {
      console.error('Rotate calendar feed token error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  async function getIcsFeed(req: Request, res: Response) {
    const userId = req.params.userId as string;
    const token = req.query.token;

    if (!userId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    if (typeof token !== 'string' || !token) {
      return res.status(401).json({ error: 'Calendar feed token is required' });
    }

    try {
      const user = await db.user.findUnique({
        where: { id: userId },
      });

      if (!user || !isValidFeedToken(token, user.calendarFeedToken)) {
        return res.status(401).json({ error: 'Invalid calendar feed token' });
      }

      const meetings = await db.meeting.findMany({
        where: {
          hostId: userId,
          isScheduled: true,
        },
      });

      const events: ics.EventAttributes[] = [];

      for (const meet of meetings) {
        if (!meet.startTime || !meet.endTime) continue;

        const start = meet.startTime;
        const end = meet.endTime;
        const durationMs = end.getTime() - start.getTime();
        const durationMin = Math.max(1, Math.floor(durationMs / 60000));

        const host = req.headers.host || 'localhost:8780';
        const event: ics.EventAttributes = {
          title: meet.title,
          description: `Join LoungeMesh Spatial Meet: http://${host}/session/${meet.roomName}`,
          url: `http://${host}/session/${meet.roomName}`,
          start: [
            start.getUTCFullYear(),
            start.getUTCMonth() + 1,
            start.getUTCDate(),
            start.getUTCHours(),
            start.getUTCMinutes(),
          ],
          duration: { minutes: durationMin },
        };

        if (meet.recurrence && meet.recurrence !== 'NONE') {
          event.recurrenceRule = `FREQ=${meet.recurrence}`;
        }

        events.push(event);
      }

      if (events.length === 0) {
        // Return empty valid calendar
        res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="calendar.ics"');
        return res.send('BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//LoungeMesh//Calendar Feed//EN\nEND:VCALENDAR');
      }

      const { error, value } = ics.createEvents(events);

      if (error) {
        console.error('Error creating ICS events:', error);
        return res.status(500).json({ error: 'Failed to generate calendar' });
      }

      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="meetings_${user.displayName.replace(/\s+/g, '_')}.ics"`);
      return res.send(value);
    } catch (err) {
      console.error('ICS feed error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  return { getCalendarFeedUrl, rotateCalendarFeedToken, getIcsFeed };
}

export const { getCalendarFeedUrl, rotateCalendarFeedToken, getIcsFeed } = createCalendarHandlers();