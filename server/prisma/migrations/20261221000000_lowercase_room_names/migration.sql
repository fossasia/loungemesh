-- Jitsi room names are case-insensitive; store meeting room names lowercase.
UPDATE "Meeting" SET "roomName" = lower("roomName") WHERE "roomName" <> lower("roomName");
