-- Jitsi room names are case-insensitive; store meeting room names lowercase.
-- Rooms that differ only in case already share one call. The first of each group
-- (an already-lowercase row, else the oldest) gets the lowercase name; the others
-- keep their data under a unique "-<id>" suffix.
WITH ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY lower("roomName")
    ORDER BY ("roomName" = lower("roomName")) DESC, "createdAt", id
  ) AS rn
  FROM "Meeting"
)
UPDATE "Meeting" m
SET "roomName" = lower(m."roomName") || CASE WHEN r.rn > 1 THEN '-' || m.id ELSE '' END
FROM ranked r
WHERE m.id = r.id AND m."roomName" <> lower(m."roomName");
