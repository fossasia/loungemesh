import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db.js';
import { redisClient } from '../config/redis.js';
import { decryptToken, encryptToken } from '../utils/crypto.js';
import { OAuth2Client } from 'google-auth-library';
import { sendLiveMeetingInvitation, sendMeetingInvitation } from '../utils/mailer.js';
import { Capability, LoungeMeshRole, normalizeRole } from '../integration/roles.js';
import {
  MAX_MEETING_DURATION_MS,
  computeRoomEndsAtMs,
  parseOptionalDate,
  resolveOccurrenceWindow,
  validateMeetingWindow,
} from '../utils/meetingLimit.js';

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_REDIRECT_URI = 'http://localhost:8780/api/auth/google/callback';

// Helper to get authorized Google Access Token
async function getGoogleAccessToken(userId: string, req?: Request): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { googleToken: true },
  });

  if (!user || !user.googleToken) return null;

  try {
    const tokens = JSON.parse(decryptToken(user.googleToken));
    if (!tokens.refresh_token) {
      // If no refresh token, we only have the access token which might expire
      return tokens.access_token || null;
    }

    let redirectUri = GOOGLE_REDIRECT_URI;
    if (req) {
      const proto = (req.headers['x-forwarded-proto'] as string) || 'http';
      const host = req.headers.host || 'localhost:8780';
      redirectUri = `${proto}://${host}/api/auth/google/callback`;
    }
    const client = new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, redirectUri);
    client.setCredentials(tokens);

    // GetAccessToken will auto-refresh if expired
    const response = await client.getAccessToken();
    const activeAccessToken = response.token;

    if (activeAccessToken && activeAccessToken !== tokens.access_token) {
      // Save refreshed tokens
      const updatedTokens = { ...tokens, access_token: activeAccessToken };
      await prisma.user.update({
        where: { id: userId },
        data: { googleToken: encryptToken(JSON.stringify(updatedTokens)) },
      });
    }

    return activeAccessToken || null;
  } catch (err) {
    console.error('Error refreshing Google token:', err);
    return null;
  }
}

// Helper to convert simple Markdown to HTML for Google Calendar
function markdownToHtml(md: string): string {
  if (!md) return '';
  return md
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^### (.*$)/gim, '<h3>$1</h3>')
    .replace(/^## (.*$)/gim, '<h2>$1</h2>')
    .replace(/^# (.*$)/gim, '<h1>$1</h1>')
    .replace(/\*\*\*(.*?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/__(.*?)__/g, '<strong>$1</strong>')
    .replace(/_(.*?)_/g, '<em>$1</em>')
    .replace(/`(.*?)`/g, '<code>$1</code>')
    .replace(/^\> (.*$)/gim, '<blockquote>$1</blockquote>')
    .replace(/\[(.*?)\]\((.*?)\)/g, '<a href="$2">$1</a>')
    .replace(/\n/g, '<br />');
}

// Helper: Sanitize meeting configuration to prevent exposing joinPin or internal fields
function lobbyFormValue(value: unknown): 'name' | 'details' {
  return value === 'details' ? 'details' : 'name';
}

function sanitizeMeetingConfig(configs: any, enforceLimit?: boolean) {
  if (!configs) return null;
  return {
    lobbyEnabled: !!configs.lobbyEnabled,
    lobbyForm: lobbyFormValue(configs.lobbyForm),
    stagePromotionEnabled: configs.stagePromotionEnabled !== undefined ? configs.stagePromotionEnabled : true,
    allowParticipantRecording: !!configs.allowParticipantRecording,
    notesTemplate: configs.notesTemplate || '',
    enforceLimit: enforceLimit !== undefined ? !!enforceLimit : !!configs.enforceLimit,
  };
}

// ponytail: bounded in-memory fallback when Redis is down (single-process only; swap for Redis cluster if multi-instance).
const liveStartFallback = new Map<string, { value: number; expiresAtMs: number }>();
const MAX_LIVE_START_FALLBACK_ENTRIES = 1000;

function setLiveStartFallback(key: string, value: number, nowMs: number) {
  if (liveStartFallback.size >= MAX_LIVE_START_FALLBACK_ENTRIES) {
    for (const [k, entry] of liveStartFallback) {
      if (entry.expiresAtMs <= nowMs) liveStartFallback.delete(k);
    }
    if (liveStartFallback.size >= MAX_LIVE_START_FALLBACK_ENTRIES) {
      const oldestKey = liveStartFallback.keys().next().value;
      if (oldestKey !== undefined) liveStartFallback.delete(oldestKey);
    }
  }
  liveStartFallback.set(key, { value, expiresAtMs: nowMs + 86400_000 });
}

async function getOrInitLiveStartMs(
  roomName: string,
  nowMs: number,
  occStartMs: number | null,
  meetingId?: string | null,
  createIfMissing = false,
): Promise<number | null> {
  if (occStartMs !== null && nowMs <= occStartMs - MAX_MEETING_DURATION_MS) return occStartMs;

  const scope = meetingId ? `${roomName}:${meetingId}` : roomName;
  const key = occStartMs !== null ? `meeting:state:${scope}:liveStart:${occStartMs}` : `meeting:state:${scope}:liveStart`;

  const cached = liveStartFallback.get(key);
  const validFallback = cached && cached.expiresAtMs > nowMs ? cached.value : null;

  try {
    if (createIfMissing) {
      const seedValue = validFallback ?? nowMs;
      await redisClient.set(key, String(seedValue), { NX: true, EX: 86400 });
    }
    const parsed = Number(await redisClient.get(key));
    if (Number.isFinite(parsed) && parsed > 0) {
      setLiveStartFallback(key, parsed, nowMs);
      return parsed;
    }
  } catch (err) {
    console.error('Live start timestamp Redis error:', err);
  }
  if (validFallback !== null) return validFallback;
  if (!createIfMissing) {
    return null;
  }
  setLiveStartFallback(key, nowMs, nowMs);
  return nowMs;
}

async function computeMeetingTiming(
  meeting: { id: string; isScheduled: boolean; startTime: Date | null; endTime: Date | null; recurrence: string | null; enforceLimit: boolean } | null,
  roomName: string,
  nowMs: number,
  createIfMissing = false,
): Promise<{ serverNowMs: number; endsAtMs: number | null; enforceLimit: boolean }> {
  const occStartMs =
    meeting?.isScheduled && meeting.startTime && meeting.endTime
      ? resolveOccurrenceWindow(meeting.startTime, meeting.endTime, meeting.recurrence, nowMs).occStartMs
      : null;
  const liveStartedAtMs = await getOrInitLiveStartMs(roomName, nowMs, occStartMs, meeting?.id, createIfMissing);
  const endsAtMs = computeRoomEndsAtMs(meeting, liveStartedAtMs, nowMs);
  return {
    serverNowMs: nowMs,
    endsAtMs,
    enforceLimit: !!meeting?.enforceLimit,
  };
}

// Helper: Sync Event to Google Calendar (Create or Update)
async function syncGoogleCalendarEvent(
  userId: string,
  meeting: { title: string; description?: string | null; roomName: string; startTime: Date; endTime: Date; recurrence?: string | null; guestEmails?: string[]; moderatorEmails?: string[] },
  existingEventId?: string | null,
  req?: Request
): Promise<string | null> {
  const host = req?.headers.host || 'localhost:8780';
  const accessToken = await getGoogleAccessToken(userId, req);
  if (!accessToken) return null;

  const joinLinkHtml = `<p><strong>Join LoungeMesh Spatial Meet:</strong> <a href="http://${host}/session/${meeting.roomName}">http://${host}/session/${meeting.roomName}</a></p>`;
  const descHtml = meeting.description ? markdownToHtml(meeting.description) : '';
  const finalDescription = descHtml ? `${descHtml}<br /><br />${joinLinkHtml}` : joinLinkHtml;

  const eventPayload: any = {
    summary: meeting.title,
    description: finalDescription,
    start: {
      dateTime: meeting.startTime.toISOString(),
      timeZone: 'UTC',
    },
    end: {
      dateTime: meeting.endTime.toISOString(),
      timeZone: 'UTC',
    },
    recurrence: meeting.recurrence && meeting.recurrence !== 'NONE' 
      ? [`RRULE:FREQ=${meeting.recurrence}`] 
      : undefined,
  };

  const allEmails = [...(meeting.guestEmails || []), ...(meeting.moderatorEmails || [])];
  if (allEmails.length > 0) {
    eventPayload.attendees = allEmails.map(email => ({ email }));
  }

  try {
    const url = existingEventId
      ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${existingEventId}?sendUpdates=all`
      : 'https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all';

    const method = existingEventId ? 'PUT' : 'POST';

    const response = await fetch(url, {
      method,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(eventPayload),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Google Calendar API error: ${response.status} - ${errText}`);
    }

    const eventData = (await response.json()) as { id: string };
    return eventData.id;
  } catch (err) {
    console.error('Failed to sync Google Calendar event:', err);
    return null;
  }
}

// Helper: Delete Event from Google Calendar
async function deleteGoogleCalendarEvent(userId: string, eventId: string, req?: Request) {
  const accessToken = await getGoogleAccessToken(userId, req);
  if (!accessToken) return;

  try {
    const response = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}?sendUpdates=all`,
      {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
        },
      }
    );

    if (!response.ok && response.status !== 404) {
      const errText = await response.text();
      console.error(`Google Calendar deletion failed: ${response.status} - ${errText}`);
    }
  } catch (err) {
    console.error('Error deleting Google Calendar event:', err);
  }
}

// ── Controllers ──────────────────────────────────────────────────────────────

export async function createMeeting(req: Request, res: Response) {
  const { 
    title, 
    roomName, 
    isScheduled, 
    startTime, 
    endTime, 
    enforceLimit,
    recurrence, 
    syncGoogleCal, 
    guestEmails,
    attendeeEmails,
    moderatorEmails,
    lobbyEnabled,
    stagePromotionEnabled,
    allowParticipantRecording,
    roomDefaults,
    description,
    lobbyForm,
  } = req.body;

  if (!title || !roomName) {
    return res.status(400).json({ error: 'Title and roomName are required' });
  }

  const hostId = req.user?.id;
  if (!hostId) {
    return res.status(401).json({ error: 'Unauthorized: Account required to create meeting' });
  }

  const start = parseOptionalDate(startTime);
  if (start === undefined) {
    return res.status(400).json({ error: 'Invalid startTime' });
  }
  const end = parseOptionalDate(endTime);
  if (end === undefined) {
    return res.status(400).json({ error: 'Invalid endTime' });
  }
  const spanError = validateMeetingWindow(start, end, !!isScheduled);
  if (spanError) {
    return res.status(400).json({ error: spanError });
  }
  try {
    const guests = mergeEmailLists(attendeeEmails ?? guestEmails);
    const moderators = mergeEmailLists(moderatorEmails);

    const existing = await prisma.meeting.findUnique({ where: { roomName } });
    if (existing) {
      return res.status(400).json({ error: 'Room name already in use' });
    }

    // Create the meeting and default configurations
    const meeting = await prisma.meeting.create({
      data: {
        title,
        roomName,
        isScheduled: !!isScheduled,
        startTime: start,
        endTime: end,
        enforceLimit: Boolean(isScheduled && enforceLimit),
        recurrence: recurrence || 'NONE',
        description: description || null,
        guestEmails: guests,
        moderatorEmails: moderators,
        hostId,
        configs: {
          create: {
            lobbyEnabled: lobbyEnabled !== undefined ? !!lobbyEnabled : true,
            lobbyForm: lobbyFormValue(lobbyForm),
            stagePromotionEnabled: stagePromotionEnabled !== undefined ? !!stagePromotionEnabled : true,
            allowParticipantRecording: allowParticipantRecording !== undefined ? !!allowParticipantRecording : false,
            roomDefaults: roomDefaults ? JSON.stringify(roomDefaults) : undefined,
          },
        },
      },
      include: {
        configs: true,
      },
    });

    // Sync to Google Calendar if requested
    if (isScheduled && start && end && syncGoogleCal && req.user) {
      const eventId = await syncGoogleCalendarEvent(hostId, {
        title,
        description: description || null,
        roomName,
        startTime: start,
        endTime: end,
        recurrence,
        guestEmails: guests,
        moderatorEmails: moderators,
      }, null, req);

      if (eventId) {
        await prisma.meeting.update({
          where: { id: meeting.id },
          data: { googleEventId: eventId },
        });
        meeting.googleEventId = eventId;
      }
    }

    // Send SMTP invitation emails to guests if calendar sync was not completed
    if (isScheduled && start && end && guests.length > 0 && !meeting.googleEventId) {
      const hostUser = await prisma.user.findUnique({ where: { id: hostId } });
      await sendMeetingInvitation({
        title,
        roomName,
        startTime: start,
        endTime: end,
        recurrence: recurrence || 'NONE',
        guestEmails: guests,
        hostName: hostUser?.displayName || 'Host',
        hostEmail: hostUser?.email || 'noreply@loungemesh.com',
        hostHeader: req.headers.host || 'localhost:8780',
      });
    }

    // Cache meeting configuration in Redis
    if (meeting.configs) {
      const cacheKey = `meeting:config:${roomName}`;
      await redisClient.set(cacheKey, JSON.stringify(sanitizeMeetingConfig(meeting.configs, meeting.enforceLimit)));
    }

    return res.status(201).json(meeting);
  } catch (err) {
    console.error('Create meeting error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getUpcomingMeetings(req: Request, res: Response) {
  const hostId = req.user!.id;
  const normalizedEmail = req.user!.email.trim().toLowerCase();
  const now = new Date();

  try {
    const meetings = await prisma.$transaction(
      async (tx) => {
        const matched = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "Meeting"
          WHERE "isScheduled" = true
            AND ("startTime" >= ${now} OR ("recurrence" IS NOT NULL AND "recurrence" <> 'NONE'))
            AND (
              "hostId" = ${hostId}
              OR (
                ${normalizedEmail} <> ''
                AND (
                  EXISTS (SELECT 1 FROM unnest("guestEmails") AS g(email) WHERE LOWER(BTRIM(g.email, E' \t\r\n\v\f')) = ${normalizedEmail})
                  OR EXISTS (SELECT 1 FROM unnest("moderatorEmails") AS m(email) WHERE LOWER(BTRIM(m.email, E' \t\r\n\v\f')) = ${normalizedEmail})
                )
              )
            )
        `;

        if (matched.length === 0) {
          return [];
        }

        return tx.meeting.findMany({
          where: { id: { in: matched.map((row) => row.id) } },
          select: {
            id: true,
            title: true,
            roomName: true,
            hostId: true,
            isScheduled: true,
            startTime: true,
            endTime: true,
            recurrence: true,
            description: true,
            guestEmails: true,
            moderatorEmails: true,
            googleEventId: true,
            configs: {
              select: {
                lobbyEnabled: true,
                lobbyForm: true,
                stagePromotionEnabled: true,
                allowParticipantRecording: true,
                notesTemplate: true,
                userGrants: true,
              },
            },
          },
          orderBy: {
            startTime: 'asc',
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    return res.json(meetings);
  } catch (err) {
    console.error('Get upcoming meetings error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function updateMeeting(req: Request, res: Response) {
  const id = req.params.id as string;
  const {
    title,
    startTime,
    endTime,
    enforceLimit,
    recurrence,
    guestEmails,
    attendeeEmails,
    moderatorEmails,
    lobbyEnabled,
    stagePromotionEnabled,
    allowParticipantRecording,
    roomDefaults,
    syncGoogleCal,
    description,
    lobbyForm,
  } = req.body;

  try {
    const meeting = await prisma.meeting.findUnique({
      where: { id },
      include: { configs: true },
    });

    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    let isModerator = false;
    if (meeting.configs?.userGrants) {
      try {
        const grants = JSON.parse(meeting.configs.userGrants);
        if (grants[req.user!.id]?.moderator) {
          isModerator = true;
        }
      } catch (err) {
        console.error('Error parsing userGrants in updateMeeting:', err);
      }
    }

    if (meeting.hostId !== req.user!.id && !isModerator) {
      return res.status(403).json({ error: 'Forbidden: Only the host or moderators can modify this meeting' });
    }

    const start = startTime !== undefined ? parseOptionalDate(startTime) : meeting.startTime;
    if (start === undefined) {
      return res.status(400).json({ error: 'Invalid startTime' });
    }
    const end = endTime !== undefined ? parseOptionalDate(endTime) : meeting.endTime;
    if (end === undefined) {
      return res.status(400).json({ error: 'Invalid endTime' });
    }
    const spanError = validateMeetingWindow(start, end, meeting.isScheduled);
    if (spanError) {
      return res.status(400).json({ error: spanError });
    }

    const nextEnforceLimit = enforceLimit !== undefined
      ? (meeting.isScheduled ? Boolean(enforceLimit) : false)
      : undefined;
    const rec = recurrence !== undefined ? recurrence : meeting.recurrence;
    const attendeeInput = attendeeEmails ?? guestEmails;
    const guests = Array.isArray(attendeeInput) ? mergeEmailLists(attendeeInput) : meeting.guestEmails;
    const moderators = Array.isArray(moderatorEmails) ? mergeEmailLists(moderatorEmails) : meeting.moderatorEmails;

    const updated = await prisma.meeting.update({
      where: { id },
      data: {
        title: title || meeting.title,
        startTime: start,
        endTime: end,
        enforceLimit: nextEnforceLimit,
        recurrence: rec,
        description: description !== undefined ? description : meeting.description,
        guestEmails: guests,
        moderatorEmails: moderators,
        configs: {
          upsert: {
            update: {
              lobbyEnabled: lobbyEnabled !== undefined ? !!lobbyEnabled : undefined,
              lobbyForm: lobbyForm !== undefined ? lobbyFormValue(lobbyForm) : undefined,
              stagePromotionEnabled: stagePromotionEnabled !== undefined ? !!stagePromotionEnabled : undefined,
              allowParticipantRecording: allowParticipantRecording !== undefined ? !!allowParticipantRecording : undefined,
              roomDefaults: roomDefaults ? JSON.stringify(roomDefaults) : undefined,
            },
            create: {
              lobbyEnabled: lobbyEnabled !== undefined ? !!lobbyEnabled : true,
              lobbyForm: lobbyFormValue(lobbyForm),
              stagePromotionEnabled: stagePromotionEnabled !== undefined ? !!stagePromotionEnabled : true,
              allowParticipantRecording: allowParticipantRecording !== undefined ? !!allowParticipantRecording : false,
              roomDefaults: roomDefaults ? JSON.stringify(roomDefaults) : JSON.stringify({ notes: false, whiteboard: false, poll: false, moderator: false }),
            }
          }
        }
      },
    });

    // Invalidate Redis caches
    const cacheKeyConfig = `meeting:config:${meeting.roomName}`;
    const cacheKeyConfigState = `meeting:state:${meeting.roomName}:config`;
    const cacheKeyAccess = `meeting:state:${meeting.roomName}:access`;
    await redisClient.del(cacheKeyConfig);
    await redisClient.del(cacheKeyConfigState);
    await redisClient.del(cacheKeyAccess);

    // Sync updates to Google Calendar
    let finalGoogleEventId = updated.googleEventId;
    if (updated.isScheduled && start && end) {
      if (syncGoogleCal === true || (syncGoogleCal === undefined && meeting.googleEventId)) {
        const eventId = await syncGoogleCalendarEvent(
          meeting.hostId,
          {
            title: updated.title,
            description: updated.description,
            roomName: updated.roomName,
            startTime: start,
            endTime: end,
            recurrence: rec,
            guestEmails: guests,
            moderatorEmails: moderators,
          },
          meeting.googleEventId,
          req
        );
        if (eventId && eventId !== meeting.googleEventId) {
          finalGoogleEventId = eventId;
          await prisma.meeting.update({
            where: { id },
            data: { googleEventId: eventId },
          });
        }
      } else if (syncGoogleCal === false && meeting.googleEventId) {
        await deleteGoogleCalendarEvent(meeting.hostId, meeting.googleEventId, req);
        finalGoogleEventId = null;
        await prisma.meeting.update({
          where: { id },
          data: { googleEventId: null },
        });
      }
    }

    // Send SMTP invitation updates to guests if calendar sync was not used
    const allInviteEmails = [...guests, ...moderators];
    if (updated.isScheduled && start && end && allInviteEmails.length > 0 && !finalGoogleEventId) {
      const hostUser = await prisma.user.findUnique({ where: { id: meeting.hostId } });
      await sendMeetingInvitation({
        title: updated.title,
        roomName: updated.roomName,
        startTime: start,
        endTime: end,
        recurrence: rec || 'NONE',
        guestEmails: allInviteEmails,
        hostName: hostUser?.displayName || 'Host',
        hostEmail: hostUser?.email || 'noreply@loungemesh.com',
        hostHeader: req.headers.host || 'localhost:8780',
      });
    }

    const resultMeeting = finalGoogleEventId !== updated.googleEventId
      ? { ...updated, googleEventId: finalGoogleEventId }
      : updated;
    return res.json(resultMeeting);
  } catch (err) {
    console.error('Update meeting error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function cancelMeeting(req: Request, res: Response) {
  const id = req.params.id as string;

  try {
    const meeting = await prisma.meeting.findUnique({
      where: { id },
      include: { configs: true },
    });

    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    let isModerator = false;
    if (meeting.configs?.userGrants) {
      try {
        const grants = JSON.parse(meeting.configs.userGrants);
        if (grants[req.user!.id]?.moderator) {
          isModerator = true;
        }
      } catch (err) {
        console.error('Error parsing userGrants in cancelMeeting:', err);
      }
    }

    if (meeting.hostId !== req.user!.id && !isModerator) {
      return res.status(403).json({ error: 'Forbidden: Only the host or moderators can cancel this meeting' });
    }

    // Delete from Google Calendar if synced
    if (meeting.googleEventId) {
      await deleteGoogleCalendarEvent(meeting.hostId, meeting.googleEventId, req);
    }

    // Clear configs cache (liveStart keys are scoped by meeting.id so they cannot collide)
    await redisClient.del([`meeting:config:${meeting.roomName}`, `meeting:state:${meeting.roomName}:liveStart`]);

    // Delete from database
    await prisma.meeting.delete({
      where: { id },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('Cancel meeting error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

// ── Meeting Configurations & Roles (Cashed via Redis) ───────────────────────

function sameEmail(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function emailInList(list: string[] | null | undefined, email?: string | null): boolean {
  if (!email || !list?.length) return false;
  const needle = email.trim().toLowerCase();
  return list.some((item) => item.trim().toLowerCase() === needle);
}

// Helper to determine role of a user in a meeting from the host account and email lists.
async function resolveMeetingRoleForUser(
  meeting: {
    hostId: string;
    moderatorEmails: string[];
    host?: { email: string } | null;
    configs?: { userGrants?: string | null } | null;
  },
  userId?: string,
): Promise<LoungeMeshRole> {
  if (!userId) return 'attendee';
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });
  if (!user?.email) return 'attendee';
  if (sameEmail(user.email, meeting.host?.email) || meeting.hostId === userId) return 'host';
  if (meeting.configs?.userGrants) {
    const grants = JSON.parse(meeting.configs.userGrants);
    if (grants[userId]?.moderator) {
      return 'moderator';
    }
  }
  if (emailInList(meeting.moderatorEmails, user.email)) {
    return 'moderator';
  }
  return 'attendee';
}

async function getMeetingRoleForUser(roomName: string, userId?: string): Promise<LoungeMeshRole> {
  if (!userId) return 'attendee';
  try {
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
      include: { configs: true, host: { select: { email: true } } },
    });
    if (!meeting) return 'attendee';
    return resolveMeetingRoleForUser(meeting, userId);
  } catch (err) {
    console.error('Error in getMeetingRoleForUser:', err);
    return 'attendee';
  }
}

async function authorizePrivilegedRoomAction(
  req: Request,
  res: Response,
  roomName: string,
  requiredCap: Capability,
  forbiddenMessage: string,
) {
  const meeting = await prisma.meeting.findUnique({
    where: { roomName },
    include: { configs: true, host: { select: { email: true } } },
  });
  if (!meeting) {
    if (!req.user && !req.access) {
      res.status(401).json({ error: 'Authentication required' });
      return null;
    }
    // Redis-only rooms have no persisted Meeting row or host/moderator record to authorize against.
    res.status(404).json({ error: 'Meeting not found' });
    return null;
  }

  if (meeting.eventyayEventSlug) {
    const access = req.access;
    if (access && access.room === roomName && access.caps.includes(requiredCap)) {
      return meeting;
    }
    res.status(403).json({ error: 'forbidden', required: requiredCap });
    return null;
  }

  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }

  const callerRole = await resolveMeetingRoleForUser(meeting, req.user.id);
  if (callerRole !== 'host' && callerRole !== 'moderator') {
    res.status(403).json({ error: forbiddenMessage });
    return null;
  }

  return meeting;
}

function invitationForEmail(
  email: string | null | undefined,
  meeting: { host?: { email: string } | null; guestEmails: string[]; moderatorEmails: string[] },
): boolean {
  if (!email) return false;
  return (
    sameEmail(email, meeting.host?.email) ||
    emailInList(meeting.guestEmails, email) ||
    emailInList(meeting.moderatorEmails, email)
  );
}

function mergeEmailLists(...lists: Array<string[] | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const normalized = item.trim().toLowerCase();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

export async function getMeetingRole(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  try {
    const [meeting, rawRuntimeInvites] = await Promise.all([
      prisma.meeting.findUnique({
        where: { roomName },
        select: {
          hostId: true,
          guestEmails: true,
          moderatorEmails: true,
          eventyayEventSlug: true,
          host: { select: { email: true } },
        },
      }),
      redisClient.get(`meeting:state:${roomName}:invites`),
    ]);
    const runtimeInvites: string[] = rawRuntimeInvites ? JSON.parse(rawRuntimeInvites) : [];
    if (!meeting) {
      const isAdHocInvited = emailInList(runtimeInvites, req.user?.email);
      return res.json({
        role: 'attendee',
        hostId: null,
        hostEmail: null,
        isInvited: isAdHocInvited,
        moderatorEmails: [],
        guestEmails: mergeEmailLists(runtimeInvites),
      });
    }

    const mergedGuestEmails = mergeEmailLists(meeting.guestEmails, runtimeInvites);

    // For Eventyay-linked meets, role is determined solely by the validated grant session
    if (meeting.eventyayEventSlug) {
      if (req.access && req.access.room === roomName) {
        return res.json({
          role: normalizeRole(req.access.role),
          hostId: meeting.hostId,
          hostEmail: meeting.host?.email || null,
          isInvited: !req.access.sub?.startsWith('guest:'),
          moderatorEmails: meeting.moderatorEmails,
          guestEmails: mergedGuestEmails,
        });
      }
      return res.json({
        role: 'attendee',
        hostId: meeting.hostId,
        hostEmail: meeting.host?.email || null,
        isInvited: false,
        moderatorEmails: meeting.moderatorEmails,
        guestEmails: mergedGuestEmails,
      });
    }

    const role = await getMeetingRoleForUser(roomName, req.user?.id);
    const isInvited = invitationForEmail(req.user?.email, {
      ...meeting,
      guestEmails: mergedGuestEmails,
    });
    return res.json({
      role,
      hostId: meeting.hostId,
      hostEmail: meeting.host?.email || null,
      isInvited,
      moderatorEmails: meeting.moderatorEmails,
      guestEmails: mergedGuestEmails,
    });
  } catch (err) {
    console.error('Get meeting role error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}


export async function getMeetingConfig(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:config:${roomName}`;

  try {
    // Check Redis config cache
    const cached = await redisClient.get(cacheKey);
    if (cached) {
      return res.json(sanitizeMeetingConfig(JSON.parse(cached)));
    }

    const meeting = (await prisma.meeting.findUnique({
      where: { roomName },
      include: { configs: true },
    })) as any;

    if (!meeting || !meeting.configs) {
      return res.status(404).json({ error: 'Config not found' });
    }

    const publicConfig = sanitizeMeetingConfig(meeting.configs, meeting.enforceLimit);

    // Cache in Redis
    await redisClient.set(cacheKey, JSON.stringify(publicConfig));

    return res.json(publicConfig);
  } catch (err) {
    console.error('Get meeting config error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function updateMeetingConfig(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const { lobbyEnabled, lobbyForm, stagePromotionEnabled, allowParticipantRecording, notesTemplate } = req.body;

  try {
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
    });

    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    const anonUser = await prisma.user.findFirst({
      where: { email: 'anonymous@loungemesh.local' },
    });

    const isAnonymousMeeting = anonUser && meeting.hostId === anonUser.id;

    if (!isAnonymousMeeting) {
      const role = await getMeetingRoleForUser(roomName, req.user?.id);
      if (role !== 'host' && role !== 'moderator') {
        return res.status(403).json({ error: 'Forbidden: Only the host or a moderator can update config' });
      }
    }

    const updatedConfig = await prisma.meetingConfig.upsert({
      where: { meetingId: meeting.id },
      update: {
        lobbyEnabled: lobbyEnabled !== undefined ? lobbyEnabled : undefined,
        lobbyForm: lobbyForm !== undefined ? lobbyFormValue(lobbyForm) : undefined,
        stagePromotionEnabled: stagePromotionEnabled !== undefined ? stagePromotionEnabled : undefined,
        allowParticipantRecording: allowParticipantRecording !== undefined ? allowParticipantRecording : undefined,
        notesTemplate: notesTemplate !== undefined ? notesTemplate : undefined,
      },
      create: {
        meetingId: meeting.id,
        lobbyEnabled: !!lobbyEnabled,
        lobbyForm: lobbyFormValue(lobbyForm),
        stagePromotionEnabled: stagePromotionEnabled !== undefined ? stagePromotionEnabled : true,
        allowParticipantRecording: !!allowParticipantRecording,
        notesTemplate: notesTemplate !== undefined ? notesTemplate : null,
      },
    });

    // Sync Redis cache
    const publicConfig = sanitizeMeetingConfig(updatedConfig, meeting.enforceLimit);
    const cacheKey = `meeting:config:${roomName}`;
    await redisClient.set(cacheKey, JSON.stringify(publicConfig));

    return res.json(publicConfig);
  } catch (err) {
    console.error('Update config error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function addSessionLog(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const { eventType, details } = req.body;

  try {
    const meeting = await prisma.meeting.findUnique({ where: { roomName } });
    if (!meeting) return res.status(404).json({ error: 'Meeting not found' });

    const log = await prisma.sessionLog.create({
      data: {
        meetingId: meeting.id,
        eventType,
        details: details ? JSON.stringify(details) : null,
      },
    });

    return res.status(201).json(log);
  } catch (err) {
    console.error('Add session log error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getWhiteboardState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:state:${roomName}:whiteboard`;
  try {
    const rawStrokes = await redisClient.get(cacheKey);
    const strokes = rawStrokes ? JSON.parse(rawStrokes) : [];
    return res.json({ strokes });
  } catch (err) {
    console.error('Get whiteboard state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function addWhiteboardStroke(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const { stroke } = req.body;
  if (!stroke) {
    return res.status(400).json({ error: 'Missing stroke payload' });
  }
  const cacheKey = `meeting:state:${roomName}:whiteboard`;
  try {
    const rawStrokes = await redisClient.get(cacheKey);
    const strokes = rawStrokes ? JSON.parse(rawStrokes) : [];
    strokes.push(stroke);
    await redisClient.setEx(cacheKey, 86400, JSON.stringify(strokes));
    return res.json({ success: true });
  } catch (err) {
    console.error('Add whiteboard stroke error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function clearWhiteboardState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:state:${roomName}:whiteboard`;
  try {
    const meeting = await authorizePrivilegedRoomAction(
      req,
      res,
      roomName,
      'moderate',
      'Forbidden: Only the host or a moderator can clear the whiteboard',
    );
    if (!meeting) return;
    await redisClient.del(cacheKey);
    return res.json({ success: true });
  } catch (err) {
    console.error('Clear whiteboard state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getNotesState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:state:${roomName}:notes`;
  try {
    let notes = await redisClient.get(cacheKey);
    if (notes === null) {
      const meeting = await prisma.meeting.findUnique({
        where: { roomName },
        include: { configs: true },
      });
      notes = meeting?.configs?.sharedNotes || '';
      await redisClient.setEx(cacheKey, 86400, notes);
    }
    return res.json({ notes });
  } catch (err) {
    console.error('Get notes state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function updateNotesState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const { notes } = req.body;
  if (notes === undefined) {
    return res.status(400).json({ error: 'Missing notes payload' });
  }
  const cacheKey = `meeting:state:${roomName}:notes`;
  try {
    await redisClient.setEx(cacheKey, 86400, notes);
    const meeting = await prisma.meeting.findUnique({ where: { roomName } });
    if (meeting) {
      await prisma.meetingConfig.upsert({
        where: { meetingId: meeting.id },
        update: { sharedNotes: notes },
        create: { meetingId: meeting.id, sharedNotes: notes },
      });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('Update notes state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

const DEFAULT_ENABLED_FEATURES = {
  chat: true,
  notes: true,
  whiteboard: true,
  poll: true,
  stage: true,
};

export async function getAccessState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:state:${roomName}:access`;
  try {
    const raw = await redisClient.get(cacheKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!parsed.enabledFeatures) {
        parsed.enabledFeatures = { ...DEFAULT_ENABLED_FEATURES };
      }
      return res.json(parsed);
    }
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
      include: { configs: true },
    });
    let defaults = null;
    let enabledFeatures = { ...DEFAULT_ENABLED_FEATURES };
    if (meeting?.configs?.roomDefaults) {
      try {
        const parsedDefaults = JSON.parse(meeting.configs.roomDefaults);
        if (parsedDefaults?.enabledFeatures) {
          enabledFeatures = { ...DEFAULT_ENABLED_FEATURES, ...parsedDefaults.enabledFeatures };
          defaults = parsedDefaults.defaults ?? null;
        } else {
          defaults = parsedDefaults;
        }
      } catch {
        defaults = null;
      }
    }
    const grants = meeting?.configs?.userGrants ? JSON.parse(meeting.configs.userGrants) : {};
    const access = { defaults, grants, enabledFeatures };
    await redisClient.setEx(cacheKey, 86400, JSON.stringify(access));
    return res.json(access);
  } catch (err) {
    console.error('Get access state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function updateAccessDefaults(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const { defaults, enabledFeatures } = req.body;
  if (!defaults && !enabledFeatures) {
    return res.status(400).json({ error: 'Missing defaults or enabledFeatures payload' });
  }
  try {
    const meeting = await prisma.meeting.findUnique({ where: { roomName } });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    const anonUser = await prisma.user.findFirst({
      where: { email: 'anonymous@loungemesh.local' },
    });

    const isAnonymousMeeting = anonUser && meeting.hostId === anonUser.id;

    if (!isAnonymousMeeting) {
      const role = await getMeetingRoleForUser(roomName, req.user?.id);
      if (role !== 'host') {
        return res.status(403).json({ error: 'Forbidden: Only the host can update room defaults or enabled features' });
      }
    }

    const cacheKey = `meeting:state:${roomName}:access`;
    const raw = await redisClient.get(cacheKey);
    const access = raw ? JSON.parse(raw) : { defaults: null, grants: {}, enabledFeatures: { ...DEFAULT_ENABLED_FEATURES } };
    if (defaults !== undefined) {
      access.defaults = defaults;
    }
    if (enabledFeatures !== undefined) {
      access.enabledFeatures = { ...DEFAULT_ENABLED_FEATURES, ...enabledFeatures };
    }
    await redisClient.setEx(cacheKey, 86400, JSON.stringify(access));
    if (meeting) {
      const dbPayload = JSON.stringify({ defaults: access.defaults, enabledFeatures: access.enabledFeatures });
      await prisma.meetingConfig.upsert({
        where: { meetingId: meeting.id },
        update: { roomDefaults: dbPayload },
        create: { meetingId: meeting.id, roomDefaults: dbPayload },
      });
    }
    return res.json({ success: true, access });
  } catch (err) {
    console.error('Update access defaults error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function updateAccessGrants(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const { userId, grants } = req.body;
  if (!userId || !grants) {
    return res.status(400).json({ error: 'Missing userId or grants payload' });
  }
  try {
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
      include: { configs: true },
    });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    const anonUser = await prisma.user.findFirst({
      where: { email: 'anonymous@loungemesh.local' },
    });

    const isAnonymousMeeting = anonUser && meeting.hostId === anonUser.id;
    let callerRole: LoungeMeshRole = 'attendee';

    if (!isAnonymousMeeting) {
      callerRole = await getMeetingRoleForUser(roomName, req.user?.id);
      if (callerRole !== 'host' && callerRole !== 'moderator') {
        return res.status(403).json({ error: 'Forbidden: Only the host or a moderator can update access grants' });
      }
    }

    // Only host can grant moderator role
    if (grants.moderator === true && callerRole !== 'host' && !isAnonymousMeeting) {
      return res.status(403).json({ error: 'Forbidden: Only the host can grant moderator privileges' });
    }

    const cacheKey = `meeting:state:${roomName}:access`;
    let access: any;
    const raw = await redisClient.get(cacheKey);
    if (raw) {
      access = JSON.parse(raw);
    } else {
      let defaults = null;
      let enabledFeatures = { ...DEFAULT_ENABLED_FEATURES };
      if (meeting?.configs?.roomDefaults) {
        try {
          const parsed = JSON.parse(meeting.configs.roomDefaults);
          if (parsed?.enabledFeatures) {
            enabledFeatures = { ...DEFAULT_ENABLED_FEATURES, ...parsed.enabledFeatures };
            defaults = parsed.defaults;
          } else {
            defaults = parsed;
          }
        } catch {}
      }
      const grantsDb = meeting?.configs?.userGrants ? JSON.parse(meeting.configs.userGrants) : {};
      access = { defaults, grants: grantsDb, enabledFeatures };
    }

    const enabled = access.enabledFeatures || DEFAULT_ENABLED_FEATURES;
    // Check if any granted feature is disabled by host room-wide
    for (const [feat, val] of Object.entries(grants)) {
      if (feat !== 'moderator' && val === true && (enabled as Record<string, boolean>)[feat] === false) {
        return res.status(403).json({
          error: `Forbidden: Cannot grant "${feat}" because it is disabled by the host for this room`,
          feature: feat,
        });
      }
    }

    access.grants = access.grants || {};
    access.grants[userId] = grants;
    await redisClient.setEx(cacheKey, 86400, JSON.stringify(access));
    if (meeting) {
      await prisma.meetingConfig.upsert({
        where: { meetingId: meeting.id },
        update: { userGrants: JSON.stringify(access.grants) },
        create: { meetingId: meeting.id, userGrants: JSON.stringify(access.grants) },
      });
    }
    return res.json({ success: true, access });
  } catch (err) {
    console.error('Update access grants error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getRoleSnapshot(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  try {
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
      select: { hostId: true, eventyayEventSlug: true, configs: true },
    });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    let role: 'host' | 'moderator' | 'attendee' = 'attendee';
    const userId = req.user?.id || (req.access?.sub) || 'anonymous';
    if (meeting.eventyayEventSlug) {
      if (req.access && req.access.room === roomName) {
        role = normalizeRole(req.access.role) as any;
      }
    } else {
      role = (await getMeetingRoleForUser(roomName, req.user?.id)) as any;
    }

    const accessKey = `meeting:state:${roomName}:access`;
    const raw = await redisClient.get(accessKey);
    let enabledFeatures = { ...DEFAULT_ENABLED_FEATURES };
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed.enabledFeatures) {
          enabledFeatures = { ...DEFAULT_ENABLED_FEATURES, ...parsed.enabledFeatures };
        }
      } catch {}
    } else if (meeting.configs?.roomDefaults) {
      try {
        const parsed = JSON.parse(meeting.configs.roomDefaults);
        if (parsed?.enabledFeatures) {
          enabledFeatures = { ...DEFAULT_ENABLED_FEATURES, ...parsed.enabledFeatures };
        }
      } catch {}
    }

    const exp = Math.floor(Date.now() / 1000) + 120;
    const token = jwt.sign(
      { sub: userId, room: roomName, role, enabledFeatures },
      process.env.JWT_SECRET || 'fallback-jwt-secret-for-dev',
      { expiresIn: '120s' }
    );
    return res.json({ token, role, enabledFeatures, exp });
  } catch (err) {
    console.error('getRoleSnapshot error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getPollState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:state:${roomName}:poll`;
  try {
    const raw = await redisClient.get(cacheKey);
    if (raw) {
      return res.json({ poll: JSON.parse(raw) });
    }
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
      include: { configs: true },
    });
    const poll = meeting?.configs?.activePoll ? JSON.parse(meeting.configs.activePoll) : null;
    if (poll) {
      await redisClient.setEx(cacheKey, 86400, JSON.stringify(poll));
    }
    return res.json({ poll });
  } catch (err) {
    console.error('Get poll state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

function buildVoterChoiceMap(options: any[]): Map<string, string> | null {
  const choices = new Map<string, string>();
  for (const option of options) {
    if (option.voters === undefined) continue;
    if (!Array.isArray(option.voters)) return null;
    for (const voterId of option.voters) {
      if (typeof voterId !== 'string' || !voterId.trim()) return null;
      if (choices.has(voterId)) return null;
      choices.set(voterId, option.id);
    }
  }
  return choices;
}

function applySingleAttendeeVote(
  existingPoll: any,
  incomingPoll: any,
  allowedVoterIds: Set<string>,
): any | null {
  if (!existingPoll || typeof existingPoll !== 'object' || !incomingPoll || typeof incomingPoll !== 'object') {
    return null;
  }
  if (allowedVoterIds.size === 0) return null;
  if (existingPoll.open !== true || incomingPoll.open !== true) return null;
  if (typeof existingPoll.id !== 'string' || existingPoll.id !== incomingPoll.id) return null;
  if (typeof existingPoll.question !== 'string' || existingPoll.question !== incomingPoll.question) return null;
  if (!Array.isArray(existingPoll.options) || !Array.isArray(incomingPoll.options)) return null;
  if (existingPoll.options.length === 0 || existingPoll.options.length !== incomingPoll.options.length) return null;

  const existingIds = new Set<string>();
  const existingById = new Map<string, any>();
  for (const opt of existingPoll.options) {
    if (!opt || typeof opt !== 'object' || typeof opt.id !== 'string' || typeof opt.label !== 'string') {
      return null;
    }
    if (existingIds.has(opt.id)) return null;
    existingIds.add(opt.id);
    existingById.set(opt.id, opt);
  }

  const incomingIds = new Set<string>();
  for (const opt of incomingPoll.options) {
    if (!opt || typeof opt !== 'object' || typeof opt.id !== 'string' || typeof opt.label !== 'string') {
      return null;
    }
    const prev = existingById.get(opt.id);
    if (!prev || incomingIds.has(opt.id) || opt.label !== prev.label) return null;
    if (!Array.isArray(opt.voters) || opt.votes !== opt.voters.length) return null;
    incomingIds.add(opt.id);
  }

  const prevChoices = buildVoterChoiceMap(existingPoll.options);
  const nextChoices = buildVoterChoiceMap(incomingPoll.options);
  if (!prevChoices || !nextChoices) return null;

  // Only consider changes to verified caller voter IDs; missing voters from a stale client snapshot are preserved.
  const changedVoters = new Set<string>();
  for (const [voterId, optionId] of nextChoices.entries()) {
    if (prevChoices.get(voterId) !== optionId) {
      if (!allowedVoterIds.has(voterId)) return null;
      changedVoters.add(voterId);
    }
  }
  if (changedVoters.size > 1) return null;

  // Merge the caller's verified vote onto the authoritative existing poll.
  const mergedChoices = new Map(prevChoices);
  for (const voterId of changedVoters) {
    mergedChoices.set(voterId, nextChoices.get(voterId)!);
  }

  return {
    ...existingPoll,
    options: existingPoll.options.map((opt: any) => {
      const voters = [...mergedChoices.entries()]
        .filter(([, optionId]) => optionId === opt.id)
        .map(([voterId]) => voterId);
      return { ...opt, voters, votes: voters.length };
    }),
  };
}

export async function updatePollState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const poll = req.body?.poll;
  const cacheKey = `meeting:state:${roomName}:poll`;
  try {
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
      include: { configs: true, host: { select: { email: true } } },
    });
    if (!meeting) {
      if (!req.user && !req.access) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      // Redis-only rooms have no persisted Meeting row or host/moderator record to authorize against.
      return res.status(404).json({ error: 'Meeting not found' });
    }

    let canManagePoll = false;
    if (meeting.eventyayEventSlug) {
      const access = req.access;
      if (!access || access.room !== roomName) {
        return res.status(403).json({ error: 'forbidden', required: 'poll_manage' });
      }
      canManagePoll = access.caps.includes('poll_manage');
    } else {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const callerRole = await resolveMeetingRoleForUser(meeting, req.user.id);
      canManagePoll = callerRole === 'host' || callerRole === 'moderator';
    }

    if (!poll) {
      if (!canManagePoll) {
        return res.status(403).json(
          meeting.eventyayEventSlug
            ? { error: 'forbidden', required: 'poll_manage' }
            : { error: 'Forbidden: Only the host or a moderator can manage polls' },
        );
      }
      return res.status(400).json({ error: 'Missing poll payload' });
    }

    let pollToPersist = poll;
    if (!canManagePoll) {
      const rawExisting = await redisClient.get(cacheKey);
      const existingPoll = rawExisting
        ? JSON.parse(rawExisting)
        : meeting.configs?.activePoll
          ? JSON.parse(meeting.configs.activePoll)
          : null;
      const callerVoterIds = new Set<string>();
      if (meeting.eventyayEventSlug && req.access?.sub) {
        callerVoterIds.add(req.access.sub);
      } else if (req.user) {
        if (req.user.id) callerVoterIds.add(req.user.id);
        if (req.user.email) callerVoterIds.add(req.user.email);
      }
      const votedPoll = applySingleAttendeeVote(existingPoll, poll, callerVoterIds);
      if (!votedPoll) {
        return res.status(403).json(
          meeting.eventyayEventSlug
            ? { error: 'forbidden', required: 'poll_manage' }
            : { error: 'Forbidden: Only the host or a moderator can manage polls' },
        );
      }
      pollToPersist = votedPoll;
    }

    await redisClient.setEx(cacheKey, 86400, JSON.stringify(pollToPersist));
    await prisma.meetingConfig.upsert({
      where: { meetingId: meeting.id },
      update: { activePoll: JSON.stringify(pollToPersist) },
      create: { meetingId: meeting.id, activePoll: JSON.stringify(pollToPersist) },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('Update poll state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function clearPollState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:state:${roomName}:poll`;
  try {
    const meeting = await authorizePrivilegedRoomAction(
      req,
      res,
      roomName,
      'poll_manage',
      'Forbidden: Only the host or a moderator can manage polls',
    );
    if (!meeting) return;
    await redisClient.del(cacheKey);
    await prisma.meetingConfig.upsert({
      where: { meetingId: meeting.id },
      update: { activePoll: null },
      create: { meetingId: meeting.id, activePoll: null },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('Clear poll state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getBackgroundState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:state:${roomName}:background`;
  try {
    const cached = await redisClient.get(cacheKey);
    if (cached !== null) {
      return res.json({ gridBackgroundUrl: cached });
    }
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
      include: { configs: true },
    });
    const gridBackgroundUrl = meeting?.configs?.gridBackgroundUrl || '';
    await redisClient.setEx(cacheKey, 86400, gridBackgroundUrl);
    return res.json({ gridBackgroundUrl });
  } catch (err) {
    console.error('Get background state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function updateBackgroundState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const gridBackgroundUrl = req.body?.gridBackgroundUrl;
  const cacheKey = `meeting:state:${roomName}:background`;
  try {
    const meeting = await authorizePrivilegedRoomAction(
      req,
      res,
      roomName,
      'moderate',
      'Forbidden: Only the host or a moderator can update the room background',
    );
    if (!meeting) return;
    if (typeof gridBackgroundUrl !== 'string') {
      return res.status(400).json({ error: 'Missing gridBackgroundUrl payload' });
    }
    await redisClient.setEx(cacheKey, 86400, gridBackgroundUrl);
    await prisma.meetingConfig.upsert({
      where: { meetingId: meeting.id },
      update: { gridBackgroundUrl },
      create: { meetingId: meeting.id, gridBackgroundUrl },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('Update background state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function clearBackgroundState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const cacheKey = `meeting:state:${roomName}:background`;
  try {
    const meeting = await authorizePrivilegedRoomAction(
      req,
      res,
      roomName,
      'moderate',
      'Forbidden: Only the host or a moderator can clear the room background',
    );
    if (!meeting) return;
    await redisClient.del(cacheKey);
    await prisma.meetingConfig.upsert({
      where: { meetingId: meeting.id },
      update: { gridBackgroundUrl: null },
      create: { meetingId: meeting.id, gridBackgroundUrl: null },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('Clear background state error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

const INVITE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function inviteMeetingAttendees(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  const rawInput = req.body?.emails ?? req.body?.email;
  const rawList: string[] = Array.isArray(rawInput)
    ? rawInput.map((item) => String(item || ''))
    : typeof rawInput === 'string'
      ? rawInput.split(/[,\s;]+/)
      : [];

  const validEmails = mergeEmailLists(rawList).filter((email) => INVITE_EMAIL_REGEX.test(email));
  if (validEmails.length === 0) {
    return res.status(400).json({ error: 'At least one valid email address is required' });
  }

  try {
    const meeting = await prisma.meeting.findUnique({
      where: { roomName },
      include: {
        configs: true,
        host: { select: { email: true, displayName: true } },
      },
    });

    const invitesKey = `meeting:state:${roomName}:invites`;
    const rawRuntimeInvites = await redisClient.get(invitesKey);
    const runtimeInvites: string[] = rawRuntimeInvites ? JSON.parse(rawRuntimeInvites) : [];

    const protoHeader = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
    const hostHeader = req.headers.host || 'localhost:8780';

    if (meeting) {
      if (!meeting.eventyayEventSlug) {
        const anonUser = await prisma.user.findFirst({
          where: { email: 'anonymous@loungemesh.local' },
        });
        const isAnonymousMeeting = Boolean(anonUser && meeting.hostId === anonUser.id);
        if (!isAnonymousMeeting) {
          const callerRole = await getMeetingRoleForUser(roomName, req.user?.id);
          if (callerRole !== 'host' && callerRole !== 'moderator') {
            return res
              .status(403)
              .json({ error: 'Forbidden: Only the host or a moderator can invite attendees' });
          }
        }
      }

      const newlyAdded = validEmails.filter(
        (email) =>
          !sameEmail(email, meeting.host?.email) &&
          !emailInList(meeting.moderatorEmails, email) &&
          !emailInList(meeting.guestEmails, email) &&
          !emailInList(runtimeInvites, email),
      );

      const mergedGuests = mergeEmailLists(meeting.guestEmails, runtimeInvites, validEmails).filter(
        (email) => !sameEmail(email, meeting.host?.email) && !emailInList(meeting.moderatorEmails, email),
      );

      if (newlyAdded.length > 0) {
        await prisma.meeting.update({
          where: { id: meeting.id },
          data: { guestEmails: mergedGuests },
        });
      }
      await redisClient.setEx(invitesKey, 86400, JSON.stringify(mergedGuests));

      const recipientsToNotify = newlyAdded.length > 0 ? newlyAdded : validEmails;
      const inviterName =
        req.user?.displayName || req.access?.name || meeting.host?.displayName || 'Host';
      const inviterEmail =
        req.user?.email || meeting.host?.email || 'noreply@loungemesh.com';

      let emailSent = false;
      if (meeting.isScheduled && meeting.startTime && meeting.endTime) {
        if (meeting.googleEventId) {
          await syncGoogleCalendarEvent(
            meeting.hostId,
            {
              title: meeting.title,
              description: meeting.description,
              roomName: meeting.roomName,
              startTime: meeting.startTime,
              endTime: meeting.endTime,
              recurrence: meeting.recurrence,
              guestEmails: mergedGuests,
              moderatorEmails: meeting.moderatorEmails,
            },
            meeting.googleEventId,
            req,
          );
          emailSent = true;
        } else {
          await sendMeetingInvitation({
            title: meeting.title,
            roomName: meeting.roomName,
            startTime: meeting.startTime,
            endTime: meeting.endTime,
            recurrence: meeting.recurrence || 'NONE',
            guestEmails: recipientsToNotify,
            hostName: inviterName,
            hostEmail: inviterEmail,
            hostHeader,
            protocol: protoHeader,
          });
          emailSent = true;
        }
      } else {
        emailSent = await sendLiveMeetingInvitation({
          title: meeting.title || roomName,
          roomName: meeting.roomName,
          guestEmails: recipientsToNotify,
          inviterName,
          inviterEmail,
          hostHeader,
          protocol: protoHeader,
        });
      }

      return res.json({
        success: true,
        addedEmails: newlyAdded,
        guestEmails: mergedGuests,
        emailSent,
      });
    }

    // Ad-hoc room without a persisted Meeting record
    const mergedAdHoc = mergeEmailLists(runtimeInvites, validEmails);
    await redisClient.setEx(invitesKey, 86400, JSON.stringify(mergedAdHoc));

    let emailSent = false;
    if (req.user || req.access) {
      emailSent = await sendLiveMeetingInvitation({
        title: roomName,
        roomName,
        guestEmails: validEmails,
        inviterName: req.user?.displayName || req.access?.name || 'Host',
        inviterEmail: req.user?.email || 'noreply@loungemesh.com',
        hostHeader,
        protocol: protoHeader,
      });
    }

    return res.json({
      success: true,
      addedEmails: validEmails.filter((email) => !emailInList(runtimeInvites, email)),
      guestEmails: mergedAdHoc,
      emailSent,
    });
  } catch (err) {
    console.error('Invite meeting attendees error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export async function getRoomInitialState(req: Request, res: Response) {
  const roomName = req.params.roomName as string;
  try {
    const meetingPromise = prisma.meeting.findUnique({
      where: { roomName },
      include: { configs: true, host: { select: { email: true } } },
    });

    const wbPromise = redisClient.get(`meeting:state:${roomName}:whiteboard`);
    const notesPromise = redisClient.get(`meeting:state:${roomName}:notes`);
    const accessPromise = redisClient.get(`meeting:state:${roomName}:access`);
    const pollPromise = redisClient.get(`meeting:state:${roomName}:poll`);
    const bgPromise = redisClient.get(`meeting:state:${roomName}:background`);
    const invitesPromise = redisClient.get(`meeting:state:${roomName}:invites`);

    const [meeting, rawWb, rawNotes, rawAccess, rawPoll, rawBg, rawInvites] = await Promise.all([
      meetingPromise,
      wbPromise,
      notesPromise,
      accessPromise,
      pollPromise,
      bgPromise,
      invitesPromise,
    ]);

    const runtimeInvites: string[] = rawInvites ? JSON.parse(rawInvites) : [];
    const mergedGuestEmails = mergeEmailLists(meeting?.guestEmails, runtimeInvites);

    let role: 'host' | 'moderator' | 'attendee' = 'attendee';
    const hostId: string | null = meeting ? meeting.hostId : null;
    const hostEmail: string | null = meeting?.host?.email || null;
    let isInvited = false;

    if (meeting) {
      if (meeting.eventyayEventSlug) {
        if (req.access && req.access.room === roomName) {
          role = normalizeRole(req.access.role) as any;
          isInvited = !req.access.sub?.startsWith('guest:');
        }
      } else {
        role = (await getMeetingRoleForUser(roomName, req.user?.id)) as any;
        isInvited = invitationForEmail(req.user?.email, {
          ...meeting,
          guestEmails: mergedGuestEmails,
        });
      }
    } else {
      isInvited = emailInList(mergedGuestEmails, req.user?.email);
    }

    const config = sanitizeMeetingConfig(meeting?.configs, meeting?.enforceLimit);

    const nowMs = Date.now();
    const timing = await computeMeetingTiming(meeting, roomName, nowMs, false);
    const strokes = rawWb ? JSON.parse(rawWb) : [];
    let notes = rawNotes;
    if (notes === null) {
      notes = meeting?.configs?.sharedNotes || '';
    }

    let access: any = null;
    if (rawAccess) {
      access = JSON.parse(rawAccess);
      if (!access.enabledFeatures) {
        access.enabledFeatures = { ...DEFAULT_ENABLED_FEATURES };
      }
    } else {
      let defaults = null;
      let enabledFeatures = { ...DEFAULT_ENABLED_FEATURES };
      if (meeting?.configs?.roomDefaults) {
        try {
          const parsedDefaults = JSON.parse(meeting.configs.roomDefaults);
          if (parsedDefaults?.enabledFeatures) {
            enabledFeatures = { ...DEFAULT_ENABLED_FEATURES, ...parsedDefaults.enabledFeatures };
            defaults = parsedDefaults.defaults ?? null;
          } else {
            defaults = parsedDefaults;
          }
        } catch {
          defaults = null;
        }
      }
      const grants = meeting?.configs?.userGrants ? JSON.parse(meeting.configs.userGrants) : {};
      access = { defaults, grants, enabledFeatures };
    }

    const poll = rawPoll
      ? JSON.parse(rawPoll)
      : meeting?.configs?.activePoll
      ? JSON.parse(meeting.configs.activePoll)
      : null;

    const gridBackgroundUrl =
      rawBg !== null ? rawBg : meeting?.configs?.gridBackgroundUrl || '';

    return res.json({
      role: { role, hostId, hostEmail, isInvited, moderatorEmails: meeting?.moderatorEmails ?? [], guestEmails: mergedGuestEmails },
      config,
      whiteboard: { strokes },
      notes: { notes },
      access,
      poll: { poll },
      background: { gridBackgroundUrl },
      timing,
    });
  } catch (err) {
    console.error('getRoomInitialState error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

async function respondWithRoomTiming(req: Request, res: Response, createIfMissing: boolean, label: string) {
  const roomName = req.params.roomName as string;
  try {
    const meeting = await prisma.meeting.findUnique({ where: { roomName } });
    const timing = await computeMeetingTiming(meeting, roomName, Date.now(), createIfMissing);
    return res.json(timing);
  } catch (err) {
    console.error(`${label} error:`, err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export function getRoomTiming(req: Request, res: Response) {
  return respondWithRoomTiming(req, res, false, 'getRoomTiming');
}

export function ensureRoomTiming(req: Request, res: Response) {
  return respondWithRoomTiming(req, res, true, 'ensureRoomTiming');
}


